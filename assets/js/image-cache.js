import { api } from "./access.js?classroom=5";
export class ImageCache {
  constructor(onReady) {
    this.onReady = onReady;
    this.entries = new Map();
  }

  get(src) {
    if (!src) return null;
    const existing = this.entries.get(src);
    if (existing) return existing.status === "ready" ? existing.image : null;

    const image = new Image();
    const entry = { image, status: "loading" };
    this.entries.set(src, entry);
    image.decoding = "async";
    image.onload = () => {
      entry.status = "ready";
      this.onReady?.(src);
    };
    image.onerror = () => {
      entry.status = "error";
      this.onReady?.(src);
    };
    api(src).then(async response => {
      if (!response.ok) throw Error();
      const url = URL.createObjectURL(await response.blob());
      const release = () => URL.revokeObjectURL(url);
      image.addEventListener("load", release, {once:true});
      image.addEventListener("error", release, {once:true});
      image.src = url;
    }).catch(() => image.onerror());
    return null;
  }

  status(src) {
    return this.entries.get(src)?.status || "idle";
  }
}
