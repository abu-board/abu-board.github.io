import { matchForm } from "./pen-style.js?ink=1";
import { denoiseWindow } from "./neural-ink.js?ink=2";

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const median = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// Resample by distance, not time. A slow corner may have dozens of Pencil
// samples while a fast part of the very same letter only has two.
function sample(points, arc, count) {
  const result = [];
  let i = 1;
  for (let j = 0; j <= count; j++) {
    const s = arc.at(-1) * j / count;
    while (i < arc.length - 1 && arc[i] < s) i++;
    const t = (s - arc[i - 1]) / (arc[i] - arc[i - 1] || 1);
    result.push({ x: mix(points[i - 1].x, points[i].x, t), y: mix(points[i - 1].y, points[i].y, t) });
  }
  return result;
}

// Adjacent pen passes forming a closed counter must stay together.
// Spread the correction to nearby samples so the seam is smooth.
function protectLoops(raw, line, step) {
  const corrections = line.map(() => ({ x: 0, y: 0, weight: 0 }));
  for (let i = 0; i < line.length; i++) {
    for (let j = i + 7; j < Math.min(line.length, i + 50); j++) {
      const gap = distance(raw[i], raw[j]);
      if (gap > step * 1.15 || distance(line[i], line[j]) <= gap + step * 0.18) continue;
      const dx = (line[j].x - line[i].x - raw[j].x + raw[i].x) / 2;
      const dy = (line[j].y - line[i].y - raw[j].y + raw[i].y) / 2;
      for (let k = -3; k <= 3; k++) {
        const w = 0.5 + 0.5 * Math.cos(Math.PI * k / 4);
        for (const [index, sign] of [[i + k, 1], [j + k, -1]]) {
          const c = corrections[index];
          if (!c) continue;
          c.x += sign * dx * w;
          c.y += sign * dy * w;
          c.weight += w;
        }
      }
    }
  }
  corrections.forEach((c, i) => {
    line[i].x += c.x / Math.max(1, c.weight);
    line[i].y += c.y / Math.max(1, c.weight);
  });
}

// Regularize the body of connected handwriting without bringing ascenders
// or descenders onto the same line.
function alignWord(line, height) {
  const turns = [];
  let extreme = 0, sign = 0;
  for (let i = 1; i < line.length; i++) {
    const dy = line[i].y - line[extreme].y;
    if (sign && sign * dy >= 0) extreme = i;
    else if (Math.abs(dy) > height * 0.2) {
      if (sign) turns.push({ i: extreme, sign });
      sign = Math.sign(dy);
      extreme = i;
    }
  }
  if (turns.length < 4) return;
  const anchors = [{ i: 0, shift: 0 }];
  for (const turn of turns) {
    const value = line[turn.i].y;
    const peers = turns.filter(t => t.sign === turn.sign &&
      Math.abs(line[t.i].y - value) < height * 0.36).map(t => line[t.i].y);
    const target = peers.length < 2 ? value : median(peers);
    anchors.push({ i: turn.i, shift: clamp(target - value, -0.22 * height, 0.22 * height) });
  }
  anchors.push({ i: line.length - 1, shift: 0 });
  for (let j = 1; j < anchors.length; j++) {
    const a = anchors[j - 1], b = anchors[j];
    for (let i = a.i; i < b.i; i++) {
      const t = (i - a.i) / (b.i - a.i);
      line[i].y += mix(a.shift, b.shift, t * t * (3 - 2 * t));
    }
  }
}

// Split long cursive words into overlapping windows of 32 equidistant
// samples. Cross-fade at interior boundaries, keeping the pen pressure.
export function refineHandwriting(points, zoom = 1, strength = 1) {
  if (!strength || points.length < 4 || points.length > 20000) return points;
  const arc = [0];
  for (let i = 1; i < points.length; i++) {
    arc.push(arc.at(-1) + distance(points[i - 1], points[i]));
  }
  const length = arc.at(-1);
  const px = 1 / Math.max(0.01, zoom || 1);
  if (!Number.isFinite(length) || length < 2 * px) return points;
  const { height, width } = bounds(points);
  const span = Math.max(width, height);
  if (span < 1 * px) return points;
  const chord = distance(points[0], points.at(-1));
  if (length / span > 40) return points;
  const axis = span > 15 * px && Math.min(width, height) < 0.09 * span && chord > span * 0.92;
  const cursive = width > 1.85 * height && length > 1.65 * width;
  const windowSize = cursive ? clamp(2.4 * height, 26 * px, 80 * px)
                             : clamp(4.5 * height, 48 * px, 220 * px);
  const count = axis ? 1 : clamp(Math.ceil(2 * length / windowSize) - 1, 1, 64);
  const steps = 31 + (count - 1) * 16;
  const raw = sample(points, arc, steps);
  const line = [];
  for (let w = 0; w < count; w++) {
    const offset = w * 16;
    const segment = denoiseWindow(raw.slice(offset, offset + 32));
    segment.forEach((p, j) => {
      const i = offset + j;
      const t = (j + 1) / 16;
      line[i] = !line[i] ? p : { x: mix(line[i].x, p.x, t), y: mix(line[i].y, p.y, t) };
    });
  }
  if (axis && length < chord * 1.25) {
    // A long ruler stroke should never acquire a new curve.
    for (let j = 0; j <= steps; j++) {
      line[j].x = mix(points[0].x, points.at(-1).x, j / steps);
      line[j].y = mix(points[0].y, points.at(-1).y, j / steps);
    }
  }
  const tiny = length < 9 * px;
  if (tiny) {
    for (let j = 0; j <= steps; j++) {
      for (const key of ["x", "y"]) {
        const chordPoint = mix(points[0][key], points.at(-1)[key], j / steps);
        line[j][key] = mix(line[j][key], chordPoint, 0.45);
      }
    }
  } else {
    if (width > height * 1.25 && !axis) alignWord(line, height);
    if (!axis) {
      protectLoops(raw, line, length / steps);
      // A returning tail may finish just short of the starting point.
      // Keep that gap from widening into an open hook.
      if (chord < span * 0.28 && distance(line[0], line.at(-1)) > chord) {
        for (let k = 0; k < 6; k++) {
          const t = (1 - k / 6) ** 2;
          for (const index of [k, steps - k]) {
            line[index].x = mix(line[index].x, raw[index].x, t);
            line[index].y = mix(line[index].y, raw[index].y, t);
          }
        }
      }
    }
  }
  const limit = Math.min(12 * px, span * 0.24, cursive ? 0.21 * height : Infinity);
  return points.map((p, i) => {
    if (tiny && (!i || i === points.length - 1)) return p;
    const f = arc[i] / length * steps;
    const j = Math.min(steps - 1, Math.floor(f));
    const dx = mix(line[j].x, line[j + 1].x, f - j) - p.x;
    const dy = mix(line[j].y, line[j + 1].y, f - j) - p.y;
    const amount = strength * Math.min(1, limit / (Math.hypot(dx, dy) || 1));
    return { ...p, x: p.x + amount * dx, y: p.y + amount * dy };
  });
}

function bounds(points) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    left = Math.min(left, p.x);
    top = Math.min(top, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { left, right, top, bottom, height: bottom - top, width: right - left };
}

// Rebuild the upper and lower turns of connected cursive along two
// writing lines. Preserve the outer loops of ascenders and descenders.
function cursiveBand(points, height) {
  const turns = [];
  let direction = 0, last = 0;
  for (let i = 1; i < points.length; i++) {
    const d = points[i].y - points[last].y;
    if (direction && direction * d >= 0) last = i;
    else if (Math.abs(d) > 0.21 * height) {
      if (direction) turns.push({ index: last, side: direction });
      direction = Math.sign(d);
      last = i;
    }
  }
  if (turns.length < 5) return points;
  const level = side => median(turns.filter(t => t.side === side).map(t => points[t.index].y));
  const top = level(-1), bottom = level(1);
  if (bottom - top < height * 0.28) return points;
  const anchors = [{ index: 0, shift: 0 }];
  for (const { index, side } of turns) {
    const baseline = side < 0 ? top : bottom;
    const dy = baseline - points[index].y;
    const shift = (Math.abs(dy) < 0.29 * height ? dy * 0.94 : 0) + side * height * 0.052;
    anchors.push({ index, shift });
  }
  anchors.push({ index: points.length - 1, shift: 0 });
  let k = 1;
  return points.map((p, i) => {
    while (i > anchors[k].index) k++;
    const a = anchors[k - 1], b = anchors[k];
    const t = (i - a.index) / (b.index - a.index);
    return { x: p.x, y: p.y + mix(a.shift, b.shift, t * t * (3 - 2 * t)) };
  });
}

// A small handwritten delta often starts slightly below the apex.
// Require both base corners and a path following all three sides.
function triangle(line, box, length) {
  const { width, height, left, top } = box;
  if (width < height * 0.6 || width > height * 1.8 ||
      length < 2.4 * height || length > 4.8 * height) return null;
  const xy = line.map(p => ({ x: (p.x - left) / width, y: (p.y - top) / height }));
  const nearTip = p => p.y < 0.36 && Math.abs(p.x - 0.5) < 0.32;
  if (!nearTip(xy[0]) || !nearTip(xy.at(-1))) return null;
  const first = xy.findIndex(p => p.y > 0.78 && p.x < 0.16);
  const last = xy.findIndex(p => p.y > 0.78 && p.x > 0.84);
  if (first < 0 || last < 0) return null;
  const sign = first < last ? 1 : -1;
  const tip = xy.reduce((a, b) => a.y < b.y ? a : b).x;
  if (!xy.every(p => p.y > 0.74 ||
      Math.abs(Math.abs(p.x - mix(tip, 0.5, p.y)) - p.y / 2) < 0.21)) return null;
  return line.map((_, i) => {
    const t = i / (line.length - 1) * 3;
    if (t <= 1) return { x: -0.55 * sign * t, y: t };
    if (t <= 2) return { x: 1.1 * sign * (t - 1.5), y: 1 };
    return { x: 0.55 * sign * (3 - t), y: 3 - t };
  });
}

// When a single oval is drawn through more than a full turn, the endpoints
// are unreliable. Fit only if travel and area also agree with an ellipse.
function oval(line, box, length) {
  const { width, height, left, top } = box;
  const r = length / (Math.PI * (width + height) / 2);
  if (width < 0.44 * height || width > 1.65 * height || r < 0.85 || r > 1.33) return null;
  let area = 0;
  for (let i = 0; i < line.length; i++) {
    const a = line[i], b = line[(i + 1) % line.length];
    area += (a.x - left) * (b.y - top) - (b.x - left) * (a.y - top);
  }
  if (Math.abs(area) < 1.22 * width * height || distance(line[0], line.at(-1)) > height * 0.43) return null;
  const start = Math.atan2((line[0].y - top) / height - 0.5, (line[0].x - left) / width - 0.5);
  return line.map((_, i) => {
    const angle = start + Math.sign(area) * Math.PI * 2 * i / (line.length - 1);
    return { x: 0.74 * Math.cos(angle), y: Math.sin(angle) };
  });
}

// Derive a writing band from completed strokes to the left. Never modify
// earlier strokes or take a baseline from a different author's writing.
function band(stroke, recent, box) {
  const peers = [];
  for (const other of recent.slice(-14)) {
    if (!other || other.id === stroke.id || other.author_id !== stroke.author_id ||
        other.color !== stroke.color || other.width !== stroke.width ||
        other.opacity < 1 || other.points.length < 4) continue;
    const b = bounds(other.points);
    if (b.height < box.height * 0.63 || b.height > box.height * 1.56 ||
        b.width > 6 * b.height || b.right > box.left + 0.12 * box.height ||
        b.right < box.left - 4.2 * box.height || Math.abs(b.top - box.top) > 0.48 * box.height ||
        Math.abs(b.bottom - box.bottom) > 0.48 * box.height) continue;
    peers.push(b);
  }
  if (!peers.length) return box;
  const bottom = median(peers.map(b => b.bottom));
  const size = median(peers.map(b => b.height));
  const height = clamp(size, box.height * 0.77, box.height * 1.3);
  const top = clamp(bottom - height, box.top - box.height * 0.3, box.top + box.height * 0.3);
  return { ...box, top, height, bottom: top + height };
}

// A clean master supplies curvature. Keep the writer's scale, position,
// pressure and some of the original path. Long unknown joins stay freehand.
function lettering(stroke, recent, result, box) {
  const { points } = stroke;
  const { width, height } = box;
  const arc = [0];
  for (let i = 1; i < points.length; i++) arc.push(arc.at(-1) + distance(points[i - 1], points[i]));
  const length = arc.at(-1);
  if (!Number.isFinite(length) || !length || length / height > 22 || width > height * 8) return result;
  const ratio = width / height;
  const target = ratio > 0.24 && width < height * 4 ? band(stroke, recent, box) : box;
  // A second pass over a stem often completes a letter (e.g. rho).
  // Keep the connection point instead of independently resizing the loop.
  const prev = recent.at(-1);
  if (prev && prev.author_id === stroke.author_id && prev.color === stroke.color &&
      prev.width === stroke.width && prev.opacity === stroke.opacity && prev.points.length > 3) {
    const stem = bounds(prev.points);
    if (stem.height > 1.65 * height && stem.width < stem.height * 0.58 &&
        box.left < stem.right + stroke.width && box.right > stem.left &&
        Math.abs(box.top - stem.top) < height * 0.7) {
      return result.map((p, i) => ({
        ...p, x: mix(p.x, points[i].x, 0.55), y: mix(p.y, points[i].y, 0.55),
      }));
    }
  }
  const line = sample(points, arc, 31);
  const master = triangle(line, box, length) || oval(line, box, length) || (points.length >= 7 && ratio > 0.18 && ratio < 3.2 &&
    length > 1.13 * Math.max(width, height) && length < 6.3 * height
    ? matchForm(line) : null);
  const connected = !master && ratio > 1.45 && length > 2.1 * width;
  const curve = master || (connected ? cursiveBand(result, height) : result);
  const shape = bounds(curve);
  if (shape.height < 0.0001) return result;
  const lift = connected ? 1.09 : master && ratio > 1.05 ? 1.09 : 1;
  const scale = lift * target.height / shape.height;
  const sc = master ? clamp(scale, width * 0.68 / shape.width, width * 1.21 / shape.width)
                    : width / (shape.width || 1);
  const center = (box.left + box.right) / 2;
  const slant = master ? 0.28 : ratio < 0.22 ? 0.09 : connected ? 0.24 : 0.14;
  const fitted = curve.map(p => {
    const y = (p.y - shape.top) * scale - (lift - 1) * target.height / 2;
    return {
      x: center + (p.x - (shape.left + shape.right) / 2) * sc + (target.height / 2 - y) * slant,
      y: target.top + y,
    };
  });
  const clean = master ? sample(fitted, fitted.map((_, i) => i), points.length - 1) : fitted;
  if (clean.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return result;
  return points.map((p, i) => ({
    ...p, x: clean[i].x, y: clean[i].y,
  }));
}

// Compare only preceding marks from the same pen and line. Do not rewrite
// earlier strokes, subscripts, highlighters or another participant's ink.
export function refineStroke(stroke, recent = [], strength = 1) {
  const { points, source_zoom: zoom = 1 } = stroke;
  if (!strength || stroke.opacity < 1 || points.length < 4 || points.length > 20000) return points;
  const result = refineHandwriting(points, zoom, strength);
  const box = bounds(points);
  const pen = Math.max(stroke.width, 1 / zoom);
  const { height, width } = box;
  const longest = Math.max(height, width);
  const shortest = Math.min(height, width);
  if (longest > 5 * pen && shortest < Math.max(longest * 0.06, Math.min(longest * 0.12, pen * 2.5)) &&
      distance(points[0], points.at(-1)) > 0.9 * longest &&
      points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0) < longest * 1.6) {
    const axis = width > height ? "y" : "x";
    const middle = axis === "x" ? (box.left + box.right) / 2 : (box.top + box.bottom) / 2;
    return result.map(p => ({ ...p, [axis]: mix(p[axis], middle, strength) }));
  }
  if (strength >= 1 && height >= 2.4 * pen && height * zoom <= 100) {
    return lettering(stroke, recent, result, box);
  }
  if (height < 4 * pen || height * zoom > 105 || width < 0.26 * height || width > 4 * height) return result;
  const peers = [];
  for (const prev of recent.slice(-14)) {
    if (!prev || prev === stroke || prev.id === stroke.id || prev.author_id !== stroke.author_id ||
        prev.opacity < 1 || prev.color !== stroke.color || prev.width !== stroke.width || prev.points.length < 4) continue;
    const b = bounds(prev.points);
    if (b.height < 0.66 * height || b.height > 1.48 * height ||
        b.width < 0.24 * b.height || b.width > 4 * b.height ||
        b.right > box.left + height * 0.13 || b.right < box.left - 5 * height ||
        Math.abs(b.bottom - box.bottom) > height * 0.38 ||
        Math.abs(b.top - box.top) > height * 0.43) continue;
    peers.push(b);
  }
  if (peers.length < 2) return result;
  const smoothed = bounds(result);
  if (!smoothed.height) return result;
  const baseline = median(peers.map(b => b.bottom));
  const size = median(peers.map(b => b.height));
  const move = clamp(baseline - smoothed.bottom, -0.21 * height, 0.21 * height) * strength * 0.9;
  const scale = 1 + clamp(size / smoothed.height - 1, -0.18, 0.18) * strength * 0.85;
  return result.map(p => ({ ...p, y: smoothed.bottom + move + (p.y - smoothed.bottom) * scale }));
}

export function bindHandwriting(button, pencil, notify, choosePen) {
  if (!button) return;
  const key = "local-board:handwriting";
  const levels = document.getElementById("handwritingStrength");
  let saved = false;
  try {
    saved = localStorage.getItem(key) === "on";
    const value = localStorage.getItem(key + ":strength");
    if (levels && ["0.4", "0.72", "1"].includes(value)) levels.value = value;
  } catch { /* private browsing */ }
  function update(enabled) {
    pencil.handwritingEnabled = enabled;
    pencil.handwritingStrength = Number(levels?.value || 1);
    button.classList.toggle("active", enabled);
    button.setAttribute("aria-pressed", String(enabled));
    button.title = enabled ? "Выключить обработку почерка" : "Обработать новые штрихи нейросетью";
    if (levels) levels.hidden = !enabled;
  }
  update(saved);
  button.addEventListener("click", () => {
    update(!pencil.handwritingEnabled);
    if (pencil.handwritingEnabled) choosePen();
    try { localStorage.setItem(key, pencil.handwritingEnabled ? "on" : "off"); } catch { /* session only */ }
    notify(pencil.handwritingEnabled ? "AI-почерк · " + (levels?.selectedOptions[0]?.textContent || "Пропись") + " · для новых штрихов" : "AI-почерк выключен");
  });
  levels?.addEventListener("change", () => {
    update(true);
    try { localStorage.setItem(key + ":strength", levels.value); } catch { /* session only */ }
    notify("Сила обработки изменена для новых штрихов");
  });
}
