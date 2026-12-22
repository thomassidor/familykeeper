// Pushes overlapping circles apart: the image cloud's clusters (views/cloud.js), which it does a
// thousand times for one layout. No DOM: tested in test/cloud-layout.test.mjs.

const GAP = 22;
// a few hundred clusters are quicker compared pair by pair than through the grid (whose cells a
// large cluster must look through many of); the grid pays off past that
const GRID_FROM = 400;
// how far a cluster may be pushed before the clusters in reach of it are looked up again
const SLACK = 200;

/**
 * separator(radii) -> pass(X, Y), which moves the centres (Float64Arrays) of overlapping circles
 * apart, mostly up and down so the left-to-right time order survives.
 *
 * Circles are put in a grid; each is compared only with those in the cells within reach of an
 * overlap (its radius + the largest radius), in the same order as comparing every pair (i < j): the
 * same result as comparing them all, but for a pair brought together by the pushes within this
 * pass, which the next pass sees.
 */
export function separator(radii) {
  const n = radii.length, R = Float64Array.from(radii);
  const sorted = Float64Array.from(R).sort();
  const maxR = sorted[n - 1] || 1;
  // cells about as big as two circles of the usual size
  const usual = 2 * (sorted[n >> 1] || 1) + GAP;
  const cellOf = new Int32Array(n), items = new Int32Array(n), near = new Int32Array(n);

  return (X, Y) => {
    /** Circles i and j (i < j) moved apart when they overlap. */
    const push = (i, j) => {
      const dx = X[j] - X[i], dy = Y[j] - Y[i];
      const min = R[i] + R[j] + GAP;
      if (dx > min || dx < -min || dy > min || dy < -min) return;
      const d = Math.hypot(dx, dy) || 0.01;
      if (d < min) {
        const p = (min - d) / d / 2;
        const py = Math.abs(dy) < 1 ? (i % 2 ? 1 : -1) * min * 0.02 : 0;
        X[i] -= dx * p * 0.35; X[j] += dx * p * 0.35;
        Y[i] -= dy * p * 1.3 + py; Y[j] += dy * p * 1.3 + py;
      }
    };
    if (n < GRID_FROM) {
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) push(i, j);
      return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); }
    // never more cells than a few per circle, however far apart they have drifted
    const cell = Math.max(usual, Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / (4 * n + 64)));
    const W = Math.floor((x1 - x0) / cell) + 1, H = Math.floor((y1 - y0) / cell) + 1;
    // the circles by cell (a counting sort, so each cell lists its circles in index order)
    const start = new Int32Array(W * H + 1);
    for (let i = 0; i < n; i++) { const c = Math.floor((X[i] - x0) / cell) * H + Math.floor((Y[i] - y0) / cell); cellOf[i] = c; start[c + 1]++; }
    for (let c = 0; c < W * H; c++) start[c + 1] += start[c];
    const fill = start.slice(0, W * H);
    for (let i = 0; i < n; i++) items[fill[cellOf[i]]++] = i;

    for (let i = 0; i < n; i++) {
      const reach = Math.ceil((R[i] + maxR + GAP) / cell);
      const gx = Math.floor(cellOf[i] / H), gy = cellOf[i] % H;
      const gx0 = Math.max(0, gx - reach), gx1 = Math.min(W - 1, gx + reach);
      const gy0 = Math.max(0, gy - reach), gy1 = Math.min(H - 1, gy + reach);
      // Of those in reach, only the ones that may overlap: a circle j is not moved before its turn,
      // so it is enough to allow for how far i itself is pushed; past that, look again from there.
      for (let after = i, again = true; again;) {
        again = false;
        const xi = X[i], yi = Y[i], min = R[i] + GAP + SLACK;
        let count = 0;
        for (let x = gx0; x <= gx1; x++) {
          for (let k = start[x * H + gy0], end = start[x * H + gy1 + 1]; k < end; k++) {
            const j = items[k];
            if (j <= after) continue;
            const m = min + R[j], dx = X[j] - xi, dy = Y[j] - yi;
            if (dx > m || dx < -m || dy > m || dy < -m) continue;
            // kept in index order as they come (there are only a few)
            let at = count++;
            while (at > 0 && near[at - 1] > j) { near[at] = near[at - 1]; at--; }
            near[at] = j;
          }
        }
        for (let q = 0; q < count; q++) {
          push(i, near[q]);
          if (Math.abs(X[i] - xi) >= SLACK || Math.abs(Y[i] - yi) >= SLACK) { after = near[q]; again = true; break; }
        }
      }
    }
  };
}
