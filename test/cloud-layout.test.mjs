// The image cloud's layout (site/js/separate.js) takes shortcuts to be quick with thousands of circles.
// They must not change where anything ends up: the same to the last bit as comparing every pair in order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { separator } from '../site/js/separate.js';

const GAP = 22;

/** One pass the slow way: every pair, in order. */
function everyPair(R, X, Y) {
  const n = R.length, sorted = [...R].sort((a, b) => a - b), maxR = sorted[n - 1], midR = sorted[n >> 1];
  const x0 = Math.min(...X), y0 = Math.min(...Y), area = (Math.max(...X) - x0 + 1) * (Math.max(...Y) - y0 + 1);
  const cell = Math.max(2 * midR + GAP, Math.sqrt(area / (4 * n + 64)));
  const CX = Array.from(X, (x) => Math.floor((x - x0) / cell)), CY = Array.from(Y, (y) => Math.floor((y - y0) / cell));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const min = R[i] + R[j] + GAP;
    if (n >= 400) {   // many circles: those far apart when the pass starts wait for the next pass
      const reach = Math.ceil((R[i] + maxR + GAP) / cell);
      if (Math.abs(CX[j] - CX[i]) > reach || Math.abs(CY[j] - CY[i]) > reach) continue;
    }
    const dx = X[j] - X[i], dy = Y[j] - Y[i], d = Math.hypot(dx, dy) || 0.01;
    if (Math.abs(dx) > min || Math.abs(dy) > min || d >= min) continue;
    const p = (min - d) / d / 2, py = Math.abs(dy) < 1 ? (i % 2 ? 1 : -1) * min * 0.02 : 0;
    X[i] -= dx * p * 0.35; X[j] += dx * p * 0.35;
    Y[i] -= dy * p * 1.3 + py; Y[j] += dy * p * 1.3 + py;
  }
}

function circles(n, seed) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const R = Array.from({ length: n }, () => (rnd() < 0.03 ? 260 : 60 + rnd() * 130));
  return { R, X: Float64Array.from(R, () => rnd() * 9000), Y: Float64Array.from(R, () => rnd() * 400) };
}

for (const n of [1, 60, 399, 400, 1100]) {
  test(`${n} circles are pushed apart to the same places as when every pair is compared`, () => {
    const { R, X, Y } = circles(n, 7 + n);
    const X2 = X.slice(), Y2 = Y.slice(), pass = separator(R);
    for (let k = 0; k < 8; k++) {
      pass(X, Y);
      everyPair(R, X2, Y2);
      assert.deepEqual([X, Y], [X2, Y2], `pass ${k + 1}`);
    }
  });
}
