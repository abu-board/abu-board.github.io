import { combinedBounds, normalizeRect, parseItemKey, rectsIntersect, strokeBounds } from "./board-geometry.js?classroom=5";
import { ImageCache } from "./image-cache.js?classroom=5";

export class CanvasRenderer {
  constructor(canvas, state, boardId) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.state = state;
    this.dpr = Math.max(1, window.devicePixelRatio || 1);
    this.view = this.loadView(boardId);
    this.boardId = boardId;
    this.renderHandle = null;
    this.onViewChange = null;
    this.selectionKeys = new Set();
    this.marquee = null;
    this.cropOverlay = null;

    this.imageCache = new ImageCache(() => {
      this.invalidateBase();
      this.requestRender();
    });

    this.baseCanvas = document.createElement("canvas");
    this.baseCtx = this.baseCanvas.getContext("2d");
    this.baseDirty = true;
    this.cachedBaseGeneration = -1;
    this.cachedBaseView = null;

    this.followHandle = null;
    this.followTarget = null;
    this.followLastTimestamp = null;
    this.followTimeConstant = 340;
    this.prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement);
    this.resize();
  }

  setViewChangeListener(listener) {
    this.onViewChange = typeof listener === "function" ? listener : null;
    this.emitViewChange();
  }

  emitViewChange() { this.onViewChange?.({ ...this.view }); }

  setSelection(keys) {
    this.selectionKeys = new Set(keys || []);
    this.requestRender();
  }

  setMarquee(rect) {
    this.marquee = rect ? normalizeRect(rect) : null;
    this.requestRender();
  }

  setCropOverlay(overlay) {
    this.cropOverlay = overlay?.rect
      ? { objectId: String(overlay.objectId), rect: normalizeRect(overlay.rect) }
      : null;
    this.requestRender();
  }

  loadView(boardId) {
    try {
      const raw = JSON.parse(localStorage.getItem(`local-board:view:${boardId}`) || "null");
      if (raw && Number.isFinite(raw.zoom)) {
        return { x: Number(raw.x) || 0, y: Number(raw.y) || 0, zoom: clamp(Number(raw.zoom) || 1, 0.2, 5) };
      }
    } catch (_) {}
    return { x: 0, y: 0, zoom: 1 };
  }

  saveView() { localStorage.setItem(`local-board:view:${this.boardId}`, JSON.stringify(this.view)); }

  resize() {
    this.cancelFollowAnimation();
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.dpr = Math.max(1, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(rect.width * this.dpr));
    const pixelHeight = Math.max(1, Math.round(rect.height * this.dpr));
    this.canvas.width = pixelWidth;
    this.canvas.height = pixelHeight;
    // Keep an extra strip of real board content on every side while following.
    // Limit the extra memory on high-DPI screens, falling back to exact redraws.
    const extra = clamp((Math.sqrt(8_000_000 / (pixelWidth * pixelHeight)) - 1) / 2, 0, 0.15);
    this.padX = Math.floor(pixelWidth * extra);
    this.padY = Math.floor(pixelHeight * extra);
    this.baseCanvas.width = pixelWidth + 2 * this.padX;
    this.baseCanvas.height = pixelHeight + 2 * this.padY;
    this.canvas.style.width = `${rect.width}px`;
    this.canvas.style.height = `${rect.height}px`;
    this.invalidateBase();
    this.render();
    this.emitViewChange();
  }

  getViewportSize() { return { width: this.canvas.width / this.dpr, height: this.canvas.height / this.dpr }; }
  invalidateBase() { this.baseDirty = true; }

  requestRender() {
    if (this.renderHandle !== null) return;
    this.renderHandle = requestAnimationFrame(() => {
      this.renderHandle = null;
      this.render();
    });
  }

  render({ showSelection = true } = {}) {
    let transform = this.baseTransform();
    const ink = this.state.lastInk;
    if (!this.baseDirty && transform && ink?.generation === this.cachedBaseGeneration + 1 &&
        ink.generation === this.state.baseGeneration) {
      this.drawStrokeTo(this.baseCtx, ink.stroke, this.cachedBaseView);
      this.cachedBaseGeneration = ink.generation;
    }
    if (this.baseDirty || this.cachedBaseGeneration !== this.state.baseGeneration || !transform) {
      this.rebuildBase();
      transform = { scale: 1, x: -this.padX, y: -this.padY };
    }
    const ctx = this.ctx;
    ctx.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y);
    ctx.drawImage(this.baseCanvas, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const stroke of this.state.strokes.values()) {
      if (!stroke.complete) this.drawStrokeTo(ctx, stroke);
    }
    if (showSelection) this.drawSelectionOverlay(ctx);
  }

  baseTransform() {
    const cached = this.cachedBaseView;
    if (!cached) return null;
    const scale = this.view.zoom / cached.zoom;
    if (scale < 0.72 || scale > 1.38) return null;
    const x = (this.view.x - cached.x * scale) * this.dpr - this.padX * scale;
    const y = (this.view.y - cached.y * scale) * this.dpr - this.padY * scale;
    // Test coverage in device pixels before drawing, including off-centre zoom.
    if (x > 0 || y > 0 || x + this.baseCanvas.width * scale < this.canvas.width ||
        y + this.baseCanvas.height * scale < this.canvas.height) return null;
    return { scale, x, y };
  }

  rebuildBase() {
    const width = this.baseCanvas.width / this.dpr;
    const height = this.baseCanvas.height / this.dpr;
    const ctx = this.baseCtx;
    const paddedView = {
      x: this.view.x + this.padX / this.dpr,
      y: this.view.y + this.padY / this.dpr,
      zoom: this.view.zoom,
    };
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawGridTo(ctx, width, height, paddedView);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, this.padX, this.padY);
    const visible = {
      x: (-paddedView.x - 2) / paddedView.zoom,
      y: (-paddedView.y - 2) / paddedView.zoom,
      width: (width + 4) / paddedView.zoom,
      height: (height + 4) / paddedView.zoom,
    };
    for (const object of this.state.listObjects()) {
      if (rectsIntersect(visible, object)) this.drawObjectTo(ctx, object);
    }
    for (const stroke of this.state.listStrokes()) {
      if (!stroke.complete) continue;
      const bounds = strokeBounds(stroke);
      if (bounds && rectsIntersect(visible, bounds)) this.drawStrokeTo(ctx, stroke);
    }
    this.baseDirty = false;
    this.cachedBaseGeneration = this.state.baseGeneration;
    this.cachedBaseView = { ...this.view };
  }

  drawGridTo(ctx, width, height, view) {
    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    const spacing = 28 * view.zoom;
    if (spacing >= 10) {
      const startX = ((view.x % spacing) + spacing) % spacing;
      const startY = ((view.y % spacing) + spacing) % spacing;
      ctx.fillStyle = "#d6d3d1";
      const radius = clamp(view.zoom, 0.7, 1.15);
      for (let x = startX; x < width; x += spacing) {
        for (let y = startY; y < height; y += spacing) {
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  drawObjectTo(ctx, object) {
    if (object.kind !== "image") return;
    const topLeft = this.worldToScreen(object);
    const width = object.width * this.view.zoom;
    const height = object.height * this.view.zoom;
    const image = this.imageCache.get(object.src);
    ctx.save();
    if (image) {
      const naturalWidth = Math.max(1, image.naturalWidth || image.width || 1);
      const naturalHeight = Math.max(1, image.naturalHeight || image.height || 1);
      const cropX = clamp(Number(object.crop_x ?? 0), 0, 1);
      const cropY = clamp(Number(object.crop_y ?? 0), 0, 1);
      const cropWidth = clamp(Number(object.crop_width ?? 1), 0.01, 1 - cropX);
      const cropHeight = clamp(Number(object.crop_height ?? 1), 0.01, 1 - cropY);
      ctx.drawImage(
        image,
        cropX * naturalWidth,
        cropY * naturalHeight,
        cropWidth * naturalWidth,
        cropHeight * naturalHeight,
        topLeft.x,
        topLeft.y,
        width,
        height,
      );
    } else {
      ctx.fillStyle = "#f5f5f4";
      ctx.strokeStyle = "#d6d3d1";
      ctx.lineWidth = 1;
      ctx.fillRect(topLeft.x, topLeft.y, width, height);
      ctx.strokeRect(topLeft.x, topLeft.y, width, height);
      if (width > 100 && height > 24) {
        const failed = this.imageCache.status(object.src) === "error";
        ctx.fillStyle = "#57534e";
        ctx.font = "14px system-ui";
        ctx.textAlign = "center";
        ctx.fillText(failed ? "Сбой загрузки · обновите страницу" : "Загрузка изображения…",
          topLeft.x + width / 2, topLeft.y + height / 2 + 5, width - 12);
      }
    }
    ctx.restore();
  }

  drawStrokeTo(ctx, stroke, view = this.view) {
    const screen = p => ({ x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y });
    const points = stroke.points || [];
    if (!points.length) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0.1, Math.min(1, Number(stroke.opacity ?? 1)));
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const pressure = averagePressure(points);
    const pressureFactor = stroke.pointer_type === "pen" ? clamp(0.68 + pressure * 0.75, 0.72, 1.25) : 1;
    const width = Math.max(1, stroke.width * view.zoom * pressureFactor);
    if (points.length === 1) {
      const p = screen(points[0]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, width / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    const first = screen(points[0]);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < points.length - 1; i += 1) {
      const p = screen(points[i]);
      const next = screen(points[i + 1]);
      ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
    }
    const last = screen(points[points.length - 1]);
    ctx.lineTo(last.x, last.y);
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
  }

  drawSelectionOverlay(ctx) {
    ctx.save();
    if (this.marquee) {
      const start = this.worldToScreen({ x: this.marquee.x, y: this.marquee.y });
      const width = this.marquee.width * this.view.zoom;
      const height = this.marquee.height * this.view.zoom;
      ctx.fillStyle = "rgba(37,99,235,.08)";
      ctx.strokeStyle = "rgba(37,99,235,.75)";
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.fillRect(start.x, start.y, width, height);
      ctx.strokeRect(start.x, start.y, width, height);
    }

    const bounds = combinedBounds(this.state, this.selectionKeys);
    if (bounds) {
      const start = this.worldToScreen(bounds);
      const width = bounds.width * this.view.zoom;
      const height = bounds.height * this.view.zoom;
      ctx.strokeStyle = "#2563eb";
      ctx.fillStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([]);
      ctx.strokeRect(start.x, start.y, width, height);
      const single = this.selectionKeys.size === 1 ? parseItemKey([...this.selectionKeys][0]) : null;
      if (single?.kind === "object" && !this.cropOverlay) {
        for (const [x, y] of [[start.x, start.y], [start.x + width, start.y], [start.x, start.y + height], [start.x + width, start.y + height]]) {
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    if (this.cropOverlay) this.drawCropOverlay(ctx);
    ctx.restore();
  }

  drawCropOverlay(ctx) {
    const object = this.state.getObject(this.cropOverlay.objectId);
    const crop = this.cropOverlay.rect;
    if (!object || !crop) return;
    const objectStart = this.worldToScreen(object);
    const objectWidth = object.width * this.view.zoom;
    const objectHeight = object.height * this.view.zoom;
    const cropStart = this.worldToScreen(crop);
    const cropWidth = crop.width * this.view.zoom;
    const cropHeight = crop.height * this.view.zoom;
    const objectRight = objectStart.x + objectWidth;
    const objectBottom = objectStart.y + objectHeight;
    const cropRight = cropStart.x + cropWidth;
    const cropBottom = cropStart.y + cropHeight;

    ctx.save();
    ctx.fillStyle = "rgba(17,24,39,.42)";
    ctx.fillRect(objectStart.x, objectStart.y, objectWidth, Math.max(0, cropStart.y - objectStart.y));
    ctx.fillRect(objectStart.x, cropBottom, objectWidth, Math.max(0, objectBottom - cropBottom));
    ctx.fillRect(objectStart.x, cropStart.y, Math.max(0, cropStart.x - objectStart.x), cropHeight);
    ctx.fillRect(cropRight, cropStart.y, Math.max(0, objectRight - cropRight), cropHeight);

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.strokeRect(cropStart.x, cropStart.y, cropWidth, cropHeight);
    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cropStart.x, cropStart.y, cropWidth, cropHeight);

    const midX = cropStart.x + cropWidth / 2;
    const midY = cropStart.y + cropHeight / 2;
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#2563eb";
    for (const [x, y] of [
      [cropStart.x, cropStart.y], [midX, cropStart.y], [cropRight, cropStart.y],
      [cropRight, midY], [cropRight, cropBottom], [midX, cropBottom],
      [cropStart.x, cropBottom], [cropStart.x, midY],
    ]) {
      ctx.beginPath();
      ctx.rect(x - 4.5, y - 4.5, 9, 9);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return { x: (x - this.view.x) / this.view.zoom, y: (y - this.view.y) / this.view.zoom };
  }

  worldToScreen(point) { return { x: point.x * this.view.zoom + this.view.x, y: point.y * this.view.zoom + this.view.y }; }

  smoothPanBy(dx, dy, { timeConstant = 340 } = {}) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return false;
    return this.smoothViewTo({ x: this.view.x + dx, y: this.view.y + dy, zoom: this.view.zoom }, { timeConstant });
  }

  smoothFocusWorldPoint(point, { zoom = this.view.zoom, screenX = null, screenY = null, timeConstant = 340 } = {}) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const { width, height } = this.getViewportSize();
    const targetZoom = clamp(Number(zoom) || this.view.zoom, 0.2, 5);
    const desiredX = Number.isFinite(screenX) ? screenX : width * 0.5;
    const desiredY = Number.isFinite(screenY) ? screenY : height * 0.48;
    return this.smoothViewTo({ x: desiredX - point.x * targetZoom, y: desiredY - point.y * targetZoom, zoom: targetZoom }, { timeConstant });
  }

  smoothViewTo(target, { timeConstant = 340 } = {}) {
    if (!target) return false;
    const next = { x: Number(target.x), y: Number(target.y), zoom: clamp(Number(target.zoom) || this.view.zoom, 0.2, 5) };
    if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) return false;
    const positionDistance = Math.hypot(next.x - this.view.x, next.y - this.view.y);
    const zoomDistance = Math.abs(Math.log(next.zoom / this.view.zoom));
    if (positionDistance < 0.5 && zoomDistance < 0.002) return false;
    this.followTarget = next;
    this.followTimeConstant = clamp(Number(timeConstant) || 340, 80, 1200);
    if (this.prefersReducedMotion) {
      this.view = { ...next };
      this.followTarget = null;
      this.invalidateBase();
      this.requestRender();
      this.saveView();
      this.emitViewChange();
      return true;
    }
    if (this.followHandle === null) {
      this.followLastTimestamp = null;
      this.followHandle = requestAnimationFrame((timestamp) => this.stepFollow(timestamp));
    }
    return true;
  }

  stepFollow(timestamp) {
    this.followHandle = null;
    if (!this.followTarget) return;
    const previous = this.followLastTimestamp ?? timestamp - 16.67;
    const dt = clamp(timestamp - previous, 8, 50);
    this.followLastTimestamp = timestamp;
    const alpha = 1 - Math.exp(-dt / this.followTimeConstant);
    this.view.x += (this.followTarget.x - this.view.x) * alpha;
    this.view.y += (this.followTarget.y - this.view.y) * alpha;
    this.view.zoom += (this.followTarget.zoom - this.view.zoom) * alpha;
    const afterX = this.followTarget.x - this.view.x;
    const afterY = this.followTarget.y - this.view.y;
    const afterZoom = Math.abs(Math.log(this.followTarget.zoom / this.view.zoom));
    if (Math.hypot(afterX, afterY) < 0.55 && afterZoom < 0.0015) {
      this.view = { ...this.followTarget };
      this.followTarget = null;
      this.followLastTimestamp = null;
      this.invalidateBase();
      this.renderFollowFrame();
      this.saveView();
      this.emitViewChange();
      return;
    }
    this.emitViewChange();
    this.renderFollowFrame();
    this.followHandle = requestAnimationFrame((nextTimestamp) => this.stepFollow(nextTimestamp));
  }

  renderFollowFrame() {
    if (this.renderHandle !== null) {
      cancelAnimationFrame(this.renderHandle);
      this.renderHandle = null;
    }
    this.render();
  }

  cancelFollowAnimation() {
    const wasAnimating = this.followHandle !== null || this.followTarget !== null;
    if (this.followHandle !== null) cancelAnimationFrame(this.followHandle);
    this.followHandle = null;
    this.followTarget = null;
    this.followLastTimestamp = null;
    if (wasAnimating) {
      this.invalidateBase();
      this.requestRender();
    }
  }

  panBy(dx, dy) {
    this.cancelFollowAnimation();
    this.view.x += dx;
    this.view.y += dy;
    this.requestRender();
    this.emitViewChange();
  }

  zoomAt(clientX, clientY, newZoom) {
    this.cancelFollowAnimation();
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const before = this.screenToWorld(clientX, clientY);
    this.view.zoom = clamp(newZoom, 0.2, 5);
    this.view.x = sx - before.x * this.view.zoom;
    this.view.y = sy - before.y * this.view.zoom;
    this.invalidateBase();
    this.requestRender();
    this.emitViewChange();
  }

  resetZoom() {
    const rect = this.canvas.getBoundingClientRect();
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1);
    this.saveView();
  }

  resetView() {
    this.cancelFollowAnimation();
    this.view = { x: 0, y: 0, zoom: 1 };
    this.saveView();
    this.invalidateBase();
    this.requestRender();
    this.emitViewChange();
  }

  exportPng() {
    this.invalidateBase();
    this.render({ showSelection: false });
    const anchor = document.createElement("a");
    anchor.href = this.canvas.toDataURL("image/png");
    anchor.download = `local-board-${this.boardId}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
    anchor.click();
    this.requestRender();
  }
}

function averagePressure(points) {
  return points.reduce((sum, point) => sum + Number(point.pressure ?? 0.5), 0) / points.length;
}
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
