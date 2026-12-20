import { layers } from "./ink-weights.js?ink=1";

function unpack([size, scale, packed]) {
  const bytes = atob(packed);
  const values = new Float32Array(bytes.length / 2);
  for (let i = 0; i < values.length; i++) {
    const raw = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
    values[i] = ((raw << 16) >> 16) * scale;
  }
  return { size, values };
}

// Dense network with SiLU hidden layers. Decode only on the first enabled stroke.
export function makePredictor(model) {
  let weights;
  return input => {
    weights ??= model.map(unpack);
    let x = input;
    for (const layer of weights) {
      const { size, values } = layer;
      const out = new Float32Array(size);
      for (let i = 0, k = 0; i < size; i++) {
        let sum = values[size * x.length + i];
        for (let j = 0; j < x.length; j++) sum += values[k++] * x[j];
        out[i] = layer === weights.at(-1) ? sum : sum / (1 + Math.exp(-sum));
      }
      x = out;
    }
    return x;
  };
}

export const predictInk = makePredictor(layers);

export function denoiseWindow(points) {
  const x = points.reduce((s, p) => s + p.x, 0) / points.length;
  const y = points.reduce((s, p) => s + p.y, 0) / points.length;
  const radius = Math.sqrt(points.reduce((s, p) =>
    s + (p.x - x) ** 2 + (p.y - y) ** 2, 0) / points.length);
  if (!(radius > 1e-6)) return points;
  const input = points.flatMap(p => [(p.x - x) / radius, (p.y - y) / radius]);
  const output = predictInk(input);
  const error = Math.sqrt(output.reduce((s, v, i) => s + (v - input[i]) ** 2, 0) / points.length);
  if (!Number.isFinite(error)) return points;
  // Limit changes to unusual shapes, including parts of diagrams.
  const blend = Math.min(1, 0.26 / Math.max(0.01, error));
  return points.map((p, i) => ({
    x: p.x + (output[i * 2] - input[i * 2]) * radius * blend,
    y: p.y + (output[i * 2 + 1] - input[i * 2 + 1]) * radius * blend,
  }));
}
