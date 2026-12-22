import test from 'node:test';
import assert from 'node:assert/strict';
import { packLanes } from '../site/js/lanes.js';

test('events go in the lowest free lane, however many lanes there are', () => {
  /** The same the slow way: every lane tried from the bottom. */
  const slow = (items, gap) => {
    const ends = [];
    return items.map((it) => {
      let lane = ends.findIndex((e) => e + gap <= it.x0);
      if (lane < 0) lane = ends.length;
      ends[lane] = it.x1;
      return lane;
    });
  };
  let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (const [n, width] of [[0, 1], [1, 1], [17, 1], [60, 4000], [3000, 9000], [3000, 200000]]) {
    const items = Array.from({ length: n }, () => { const x0 = rnd() * width; return { x0, x1: x0 + 30 + rnd() * 210 }; }).sort((a, b) => a.x0 - b.x0);
    const lanes = packLanes(items, 5);
    assert.deepEqual(lanes, slow(items, 5));
    if (n === 3000 && width === 9000) assert.ok(Math.max(...lanes) > 32, 'enough lanes to make room for more twice');
  }
});
