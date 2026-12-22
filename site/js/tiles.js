// A large canvas (the full tree, the image cloud) in tiles. Everything stays in the page, for the Tab
// key, for Find and for screen readers, but the browser lays out and paints only the tiles near the
// screen (.tile.off in styles.css), and their pictures load only then: with thousands of
// loading="lazy" pictures the browser would look at each of them on every frame of a pan.

const SIZE = 1000;       // of a tile, in the canvas's own pixels
const AHEAD = 300;       // pixels of the screen around it that are ready before they come into view

/** Things by tile, row by row and left to right: [{ x, y, items: [index] }]. `at(item)` -> [x, y], its middle. */
export function toTiles(list, at, size = SIZE) {
  const tiles = new Map();
  list.forEach((it, i) => {
    const [px, py] = at(it), x = Math.floor(px / size) * size, y = Math.floor(py / size) * size, key = `${x},${y}`;
    (tiles.get(key) || tiles.set(key, { x, y, items: [] }).get(key)).items.push(i);
  });
  return [...tiles.values()].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** The place of a tile, for its style attribute; what is in it is placed from its corner. */
export const tileStyle = (tile, size = SIZE) => `left:${tile.x}px;top:${tile.y}px;width:${size}px;height:${size}px`;

/** Another picture in the place of one: at once, or when its tile comes near the screen. */
export function setPicture(img, src) { if (img.dataset.src || img.closest('.tile.off')) img.dataset.src = src; else img.src = src; }

/**
 * Keeps the tiles near the screen on. `els`: the elements of `tiles`, in the same order; `over`: how far
 * their things reach outside them; ox, oy: where the layer's origin is on the canvas. Returns
 * update(k, x, y), to call with the canvas's transform. A picture waits as <img data-src> until its tile is
 * on; `pictures(k)` is a selector for those shown at this zoom, when some are hidden far out.
 */
export function tileView(vp, tiles, els, { ox = 0, oy = 0, over = 0, size = SIZE, pictures = () => 'img' } = {}) {
  const on = new Uint8Array(tiles.length);
  let w = vp.clientWidth, h = vp.clientHeight, last = null, shown = null;
  const load = (el, which) => { for (const img of el.querySelectorAll(which)) if (img.dataset.src) { img.src = img.dataset.src; delete img.dataset.src; } };
  const update = (k, x, y) => {
    last = [k, x, y];
    const which = pictures(k);
    const pad = over + AHEAD / k;
    const x0 = -x / k - ox - pad, x1 = (w - x) / k - ox + pad, y0 = -y / k - oy - pad, y1 = (h - y) / k - oy + pad;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i], near = t.x < x1 && t.x + size > x0 && t.y < y1 && t.y + size > y0 ? 1 : 0;
      if (near === on[i]) continue;
      on[i] = near;
      els[i].classList.toggle('off', !near);
      if (near) load(els[i], which);
    }
    // zoomed in to where more pictures are shown: those of the tiles already on, too
    if (which !== shown) { shown = which; for (let i = 0; i < tiles.length; i++) if (on[i]) load(els[i], which); }
  };
  // a turned phone or a resized window shows more of the canvas
  new ResizeObserver(() => {
    if (!vp.isConnected || (vp.clientWidth === w && vp.clientHeight === h)) return;
    w = vp.clientWidth; h = vp.clientHeight;
    if (last) update(...last);
  }).observe(vp);
  return update;
}
