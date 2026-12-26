import { PollingConnection } from "./polling.js";
import { socketBase, hello, closed, selectRelay } from "./access.js?classroom=5";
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
    this.ready = false;
    const chunks = [];
    const receive = payload => {
      if (socket !== this.socket) return;
      if (payload.type === "asset") {
        this.onAsset?.(payload);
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
        this.onStatus(socket instanceof PollingConnection ? "reserve" : "online");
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
        this.pending.delete(payload.op_id);
        this.onError(payload.message || "Ошибка синхронизации");
      }

    };
    const disconnected = code => {
      if (socket !== this.socket) return;
      clearTimeout(this.watchdog);
      this.socket = null;
      this.ready = false;
      if (code === 4003) {
        this.closedByUser = true;
        closed("Доступ закрыт. Попросите новую ссылку.");
      } else if (socket instanceof PollingConnection) {
        this.failures = 0;
      } else {
        this.failures = performance.now() - started > 60000 ? 1 : (this.failures || 0) + 1;
      }
      this.onStatus("offline");
      if (!this.closedByUser) this.scheduleReconnect();
    };
    const started = performance.now();
    const useHttp = this.failures >= 2;
    selectRelay(useHttp);
    const socket = this.socket = useHttp
      ? new PollingConnection(this.boardId, this.profile, receive, disconnected)
      : new WebSocket(socketBase + "/ws/" + this.boardId);
    if (useHttp) {
      socket.start();
      return;
    }

    // Some mobile networks leave a dead socket OPEN for tens of seconds.
    // Watch actual progress, allowing a large snapshot to arrive in chunks.
    const watch = (timeout, probing = false) => {
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => {
        if (socket !== this.socket || this.closedByUser) return;
        if (this.ready && !probing && socket.readyState === WebSocket.OPEN) {
          socket.send('{"type":"ping"}');
          watch(5000, true);
          return;
        }
        this.failures = 1;
        disconnected(1006);
        socket.close();
      }, timeout);
    };
    socket.binaryType = "arraybuffer";
    watch(6500);
    socket.addEventListener("open", () => {
      if (socket === this.socket && !this.closedByUser) socket.send(hello(this.clientId, this.profile));
    });
    socket.addEventListener("message", message => {
      if (socket !== this.socket) return;
      watch(7000);
      if (message.data instanceof ArrayBuffer) {
        chunks.push(new DataView(message.data));
        return;
      }
      receive(JSON.parse(message.data));
    });
    socket.addEventListener("close", event => disconnected(event.code));
  }

  requestImage(src) {
    if (!this.ready || this.socket instanceof PollingConnection || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({type:"asset.get", src}));
    return true;
  }

  transmit(event) {
    if (this.socket instanceof PollingConnection) this.socket.send(event);
    else this.socket.send(JSON.stringify(event));
  }

  send(event) {
    if (event.type !== "ping") this.pending.set(event.op_id, event);
    if (this.ready && this.socket?.readyState === WebSocket.OPEN) this.transmit(event);
  }

  pendingEvents() {
    return [...this.pending.values()].map((event) => cloneJson(event));
  }

  flushPending() {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    for (const event of this.pending.values()) this.transmit(event);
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
    clearTimeout(this.watchdog);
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
