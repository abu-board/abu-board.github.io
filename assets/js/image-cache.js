import { api } from "./access.js?classroom=5";

async function decode(blob) {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class ImageCache {
  constructor(onReady) {
    this.onReady = onReady;
    this.entries = new Map();
    window.addEventListener("online", () => this.retry());
  }

  get(src) {
    if (!src) return null;
    const existing = this.entries.get(src);
    if (existing) return existing.image || null;
    this.start(src);
    return null;
  }

  start(src, localFile) {
    const entry = {src, status: "loading", attempts: 0};
    this.entries.set(src, entry);
    if (localFile) {
      this.display(entry, localFile).catch(() => this.fetch(entry));
    } else if (this.requestInline?.(src)) {
      // Don't wait indefinitely for a missing frame or an older server.
      entry.timer = setTimeout(() => this.fetch(entry), 1500);
    } else {
      this.fetch(entry);
    }
  }

  async receive({src, data, mime, preview}) {
    const entry = this.entries.get(src);
    if (!entry || entry.status === "ready") return;
    if (data) {
      try {
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        await this.display(entry, new Blob([bytes], {type:mime}), preview);
      } catch { /* use the original file below */ }
    }
    if (!entry.controller) this.fetch(entry);
  }

  async display(entry, blob, preview = false) {
    const image = await decode(blob);
    if (entry.status === "ready" || this.entries.get(entry.src) !== entry) return;
    entry.image = image;
    if (!preview) {
      clearTimeout(entry.timer);
      entry.status = "ready";
      entry.controller?.abort();
    }
    this.onReady?.(entry.src);
  }

  async fetch(entry) {
    if (entry.status === "ready" || entry.controller || this.entries.get(entry.src) !== entry) return;
    clearTimeout(entry.timer);
    const controller = entry.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), entry.attempts ? 20000 : 8000);
    try {
      const response = await api(entry.src, {signal: controller.signal});
      if (!response.ok) throw Error();
      await this.display(entry, await response.blob());
    } catch {
      if (entry.status === "ready") return;
      if (++entry.attempts < 4) {
        entry.timer = setTimeout(() => this.fetch(entry), 500 * 2 ** (entry.attempts - 1));
      } else {
        entry.status = "error";
        this.onReady?.(entry.src);
      }
    } finally {
      clearTimeout(timeout);
      entry.controller = null;
    }
  }

  retry() {
    for (const [src, entry] of this.entries) {
      if (entry.status === "error") this.start(src);
      else if (entry.status !== "ready" && !entry.image) this.requestInline?.(src);
    }
  }

  status(src) {
    return this.entries.get(src)?.status || "idle";
  }
}
