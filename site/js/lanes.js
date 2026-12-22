// Packs things along a line into as few lanes as they need: the timeline's events (views/timeline.js).
// No DOM: tested in test/lanes.test.mjs.

/**
 * The lane of each item ({ x0, x1 }, sorted by x0): the lowest one whose last item ended `gap` before it.
 * The lanes are the leaves of a tree that knows, for each half, which end comes first: with hundreds
 * of lanes the lowest free one is found in a few steps, not by trying them all.
 */
export function packLanes(items, gap = 5) {
  let size = 16, first = new Float64Array(2 * size).fill(-Infinity);   // first[1]: of all lanes; the lanes from first[size]
  const set = (lane, end) => {
    let i = size + lane;
    first[i] = end;
    for (i >>= 1; i; i >>= 1) first[i] = Math.min(first[2 * i], first[2 * i + 1]);
  };
  return items.map((it) => {
    const free = (i) => first[i] + gap <= it.x0;
    if (!free(1)) {   // twice as many lanes
      const ends = first.slice(size);
      size *= 2;
      first = new Float64Array(2 * size).fill(-Infinity);
      ends.forEach((end, lane) => set(lane, end));
    }
    let i = 1;
    while (i < size) i = free(2 * i) ? 2 * i : 2 * i + 1;
    set(i - size, it.x1);
    return i - size;
  });
}
