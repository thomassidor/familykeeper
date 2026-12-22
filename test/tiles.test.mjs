// The full tree and the image cloud draw only what is near the screen (site/js/tiles.js): with thousands
// of people, a pan must not cost more than with a few.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toTiles, tileView } from '../site/js/tiles.js';

globalThis.ResizeObserver ||= class { observe() {} };

/** Just enough of an element for tileView: a class and the pictures in it. */
function tileEl(pictures) {
  const classes = new Set(['off']);
  const imgs = Array.from({ length: pictures }, (_, i) => ({ dataset: { src: `p${i}` }, src: '' }));
  return { imgs, off: () => classes.has('off'), classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) }, querySelectorAll: () => imgs };
}

test('of 6,000 people only the tiles near the screen are drawn, and only their pictures are fetched', () => {
  const people = Array.from({ length: 6000 }, (_, i) => [(i % 600) * 110 - 30000, Math.floor(i / 600) * 188 - 900]);
  const tiles = toTiles(people, (p) => p);
  assert.deepEqual(tiles.flatMap((t) => t.items).sort((a, b) => a - b), people.map((_, i) => i), 'everyone is in one tile');
  for (const t of tiles) for (const i of t.items) assert.ok(people[i][0] >= t.x && people[i][0] < t.x + 1000 && people[i][1] >= t.y && people[i][1] < t.y + 1000);

  const els = tiles.map((t) => tileEl(t.items.length));
  const update = tileView({ clientWidth: 390, clientHeight: 700, isConnected: true }, tiles, els, { ox: 30050, oy: 950, over: 108 });
  const fetched = () => els.reduce((n, e) => n + e.imgs.filter((x) => x.src).length, 0);
  assert.equal(fetched(), 0);
  update(1, -20000, 0);
  const on = () => tiles.filter((_, i) => !els[i].off());
  assert.ok(on().length >= 1 && on().length <= 6, `${on().length} tiles drawn`);
  assert.ok(fetched() < 400, `${fetched()} pictures`);
  // whoever is on the screen is in a tile that is drawn
  const drawn = new Set(on().flatMap((t) => t.items));
  people.forEach(([x, y], i) => { const sx = x + 30050 - 20000, sy = y + 950; if (sx > -54 && sx < 390 + 54 && sy > -54 && sy < 700 + 54) assert.ok(drawn.has(i), `person ${i} is drawn`); });
  update(1, -40000, 0);
  assert.ok(on().length <= 6, 'the tiles left behind are off again');
  update(0.005, 0, 0);
  assert.equal(on().length, tiles.length, 'zoomed all the way out: everyone');
});
