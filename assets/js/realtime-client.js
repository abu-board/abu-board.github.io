import { socketBase, hello, closed } from "./access.js?classroom=5";
export class RealtimeClient {
  constructor({ boardId, clientId, profile, onSnapshot, onEvent, onPresence, onStatus, onError }) {
    this.boardId = boardId;
    this.clientId = clientId;
    this.connectionId = clientId;
    this.profile = profile;
    this.onSnapshot = onSnapshot;
    this.onEvent = onEvent;
    this.onPresence = onPresence;
    this.onStatus = onStatus;
    this.onError = onError;
    this.socket = null;
    this.pending = new Map();
    this.retryAttempt = 0;
    this.retryTimer = null;
    this.closedByUser = false;
  }

  connect() {
    if (this.closedByUser || (this.socket && this.socket.readyState !== WebSocket.CLOSED)) return;
    clearTimeout(this.retryTimer);
    this.onStatus("connecting");
    const url = socketBase + "/ws/" + this.boardId;
    const socket = new WebSocket(url);
    this.socket = socket;
    this.ready = false;
    socket.binaryType = "arraybuffer";
    const chunks = [];

    socket.addEventListener("open", () => {
      if (socket !== this.socket || this.closedByUser) return;
      socket.send(hello(this.clientId, this.profile));
    });

    socket.addEventListener("message", (message) => {
      if (socket !== this.socket) return;
      if (message.data instanceof ArrayBuffer) {
        chunks.push(new DataView(message.data));
        return;
      }
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch (_) {
        return;
      }

      if (payload.type === "snapshot") {
        if (payload.format === "xyz64") {
          restoreInk(payload.board.strokes, chunks);
          chunks.length = 0;
        }
        this.connectionId = payload.connection_id || this.clientId;
        this.ready = true;
        this.retryAttempt = 0;
        this.onStatus("online");
        this.onSnapshot(payload.board, this.pendingEvents());
        this.onPresence(payload.participants || 1, payload.roster || []);
        this.flushPending();
      } else if (payload.type === "event") {
        this.onEvent(payload.event, payload.revision, payload.actor_id);
      } else if (payload.type === "ack") {
        this.pending.delete(payload.op_id);
      } else if (payload.type === "presence") {
        this.onPresence(payload.participants || 0, payload.roster || []);
      } else if (payload.type === "error") {
        this.onError(payload.message || "Ошибка синхронизации");
      }
    });

    socket.addEventListener("close", (event) => {
      if (socket !== this.socket) return;
      this.ready = false;
      if (event.code === 4003) {
        this.closedByUser = true;
        closed("Доступ закрыт. Попросите новую ссылку.");
      }
      this.onStatus("offline");
      if (!this.closedByUser) this.scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      if (socket === this.socket) this.onStatus("offline");
    });
  }

  send(event) {
    if (event.type !== "ping") this.pending.set(event.op_id, event);
    if (this.ready && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(event));
  }

  pendingEvents() {
    return [...this.pending.values()].map((event) => cloneJson(event));
  }

  flushPending() {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    for (const event of this.pending.values()) this.socket.send(JSON.stringify(event));
  }

  scheduleReconnect() {
    clearTimeout(this.retryTimer);
    const delay = Math.min(5000, 350 * 2 ** this.retryAttempt);
    this.retryAttempt = Math.min(this.retryAttempt + 1, 5);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  close() {
    this.closedByUser = true;
    clearTimeout(this.retryTimer);
    this.socket?.close();
  }
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}


// Each binary frame contains whole little-endian triples of x, y and pressure.
function restoreInk(strokes, chunks) {
  let index = 0, offset = 0;
  for (const stroke of strokes) {
    stroke.points = new Array(stroke.count);
    for (let i = 0; i < stroke.count; i++) {
      const data = chunks[index];
      stroke.points[i] = {
        x: data.getFloat64(offset, true),
        y: data.getFloat64(offset + 8, true),
        pressure: data.getFloat64(offset + 16, true),
      };
      offset += 24;
      if (offset === data.byteLength) { index++; offset = 0; }
    }
    delete stroke.count;
  }
}
