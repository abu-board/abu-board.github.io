import { api, selectRelay } from "./access.js?classroom=5";

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// One ordered stream of incoming events and one independent batched writer.
// Unacknowledged edits remain in RealtimeClient across transport changes.
export class PollingConnection {
  constructor(boardId, profile, receive, disconnected) {
    this.path = "/api/boards/" + boardId + "/sync";
    this.profile = profile;
    this.receive = receive;
    this.disconnected = disconnected;
    this.controllers = new Set();
    this.queue = [];
    this.readyState = WebSocket.CONNECTING;
  }

  async request(body, timeout = 10000) {
    const controller = new AbortController();
    this.controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const result = await api(this.path, {
        method: "POST", headers: {"Content-Type": "application/json"},
        signal: controller.signal, body: JSON.stringify({...this.session, ...body}),
      });
      if (!result.ok) throw Object.assign(new Error("Sync"), {status: result.status});
      return result.status === 204 ? {} : await result.json();
    } finally {
      clearTimeout(timer);
      this.controllers.delete(controller);
    }
  }

  async start() {
    try {
      const hello = {open: true, name: this.profile.name, device: this.profile.device};
      let joined;
      if (selectRelay(true)) {
        try {
          joined = await this.request(hello, 9500);
        } catch (error) {
          if (error.status === 403 || this.readyState === WebSocket.CLOSED) throw error;
          selectRelay(false);
        }
      }
      if (!joined) joined = await this.request(hello, 20000);
      const {client, secret, messages} = joined;
      if (this.readyState === WebSocket.CLOSED) return;
      this.session = {client, secret};
      this.readyState = WebSocket.OPEN;
      for (const msg of messages) this.receive(msg);
      while (this.readyState === WebSocket.OPEN) {
        const batch = await this.request({});
        for (const msg of batch.messages) this.receive(msg);
        await delay(150);
      }
    } catch (error) {
      this.fail(error);
    }
  }

  async send(event) {
    if (event.type === "ping") return;
    this.queue.push(event);
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.queue.length && this.readyState === WebSocket.OPEN) {
        await delay(150);
        if (this.readyState !== WebSocket.OPEN) return;
        let size = 0, count = 0;
        for (const e of this.queue) {
          size += JSON.stringify(e).length;
          if (count && (size > 500000 || count === 64)) break;
          count++;
        }
        await this.request({events: this.queue.splice(0, count)});
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.writing = false;
    }
  }

  fail(error) {
    if (this.readyState === WebSocket.CLOSED) return;
    this.close();
    this.disconnected(error.status === 403 ? 4003 : 1006);
  }

  close() {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    for (const controller of this.controllers) controller.abort();
    if (this.session) {
      api(this.path, {method: "POST", keepalive: true,
        body: JSON.stringify({...this.session, close: true})}).catch(() => {});
    }
  }
}
