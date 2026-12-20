import { forms, layers } from "./pen-forms.js?ink=1";
import { makePredictor } from "./neural-ink.js?ink=2";

export const predictForm = makePredictor(layers);

function normalize(line) {
  const x = line.reduce((s, p) => s + p.x, 0) / line.length;
  const y = line.reduce((s, p) => s + p.y, 0) / line.length;
  const centered = line.flatMap(p => [p.x - x, p.y - y]);
  const scale = Math.sqrt(centered.reduce((s, v) => s + v * v, 0) / line.length);
  return centered.map(v => v / (scale || 1));
}

function classify(line) {
  const input = normalize(line);
  const logits = predictForm(input);
  const peak = Math.max(...logits);
  const id = logits.indexOf(peak);
  const probability = 1 / logits.reduce((s, v) => s + Math.exp(v - peak), 0);
  const shape = forms[id];
  const error = Math.sqrt(input.reduce((s, v, i) => s + (shape[i] / 1000 - v) ** 2, 0) / 32);
  return { id, shape, error, probability, score: error + 0.1 * (1 - probability) };
}

// Classify the movement in either direction. Reject uncertain matches and
// require geometric agreement as softmax alone cannot detect unseen shapes.
export function matchForm(line) {
  const forward = classify(line);
  const backward = classify(line.slice().reverse());
  // Only let a reversed gesture win on close agreement. A reversed
  // open curve can otherwise turn a handwritten capital into an S.
  const best = backward.score + 0.06 < forward.score && backward.error < 0.29
    ? backward : forward;
  if (!(best.error < 0.375 && (best.probability > 0.52 || best.error < 0.24))) return null;
  const form = Array.from({ length: 32 }, (_, i) => ({
    x: best.shape[2 * i] / 1000,
    y: best.shape[2 * i + 1] / 1000,
  }));
  return best === forward ? form : form.reverse();
}
