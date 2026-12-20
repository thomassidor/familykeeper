// A small web map: OpenStreetMap tiles under a canvas the caller draws on. Drag to move; the wheel, a
// pinch, a double-click, the zoom buttons or + and - to zoom; the arrow keys to move.
//
//   const map = createMap(el, { onDraw(ctx, map), onClick(x, y, event), onHover(x, y) })
//   map.project(lat, lon) -> [x, y] in CSS pixels;  map.unproject(x, y) -> { lat, lon }
//   map.setView(lat, lon, zoom) · map.fitBounds([[south, west], [north, east]], { padding, maxZoom, animate })
//   map.redraw() (draw again on the next frame) · map.zoom · map.destroy()
//
// The tiles are loaded by the viewer's browser from tile.openstreetmap.org, with the site's address as
// referrer (OpenStreetMap's tile policy asks for it); the rest of the site sends no referrer.

import { t } from '../i18n.js';

const TILE = 256;
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lonToX = (lon) => (lon + 180) / 360;
export const latToY = (lat) => {
  const s = Math.sin(clamp(lat, -85.05, 85.05) * Math.PI / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
export const xToLon = (x) => x * 360 - 180;
export const yToLat = (y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y));

/** The parts every map has (also site/js/map/vector.js): the layer the map is drawn in, the caller's canvas,
 *  the zoom buttons and the credits; the element itself is the focusable map. */
export function mapFrame(el, { layer, attribution, label }) {
  el.classList.add('sm');
  el.innerHTML = `<div class="${layer}" aria-hidden="true"></div><canvas class="sm-canvas" aria-hidden="true"></canvas>
    <div class="sm-zoom" role="group" aria-label="${t('Zoom')}"><button type="button" class="btn btn-icon" data-z="1" aria-label="${t('Zoom in')}">+</button><button type="button" class="btn btn-icon" data-z="-1" aria-label="${t('Zoom out')}">−</button></div>
    <div class="sm-attrib">${attribution}</div>`;
  if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
  el.setAttribute('role', 'application');
  el.setAttribute('aria-roledescription', t('map'));
  el.setAttribute('aria-label', label || t('Map'));
}

export function createMap(el, { minZoom = 1, maxZoom = 18, onDraw = () => {}, onClick = null, onHover = null, tileUrl = TILE_URL, label = '' } = {}) {
  mapFrame(el, { layer: 'sm-tiles', attribution: ATTRIBUTION, label });
  const tilesEl = el.querySelector('.sm-tiles');
  const canvas = el.querySelector('.sm-canvas');
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1;
  let cx = 0.5, cy = 0.38, zoom = 3;   // the centre in world units (0–1) and the zoom level
  const tiles = new Map();
  let frame = 0, anim = null, dead = false;

  const W = () => TILE * 2 ** zoom;
  const minZ = () => Math.max(minZoom, Math.log2(Math.max(w, h, 1) / TILE));
  function fix() {
    zoom = clamp(zoom, minZ(), maxZoom);
    const world = W(), hx = w / 2 / world, hy = h / 2 / world;
    cx = hx * 2 >= 1 ? 0.5 : clamp(cx, hx, 1 - hx);
    cy = hy * 2 >= 1 ? 0.5 : clamp(cy, hy, 1 - hy);
  }

  const api = {
    get zoom() { return zoom; },
    get width() { return w; },
    get height() { return h; },
    el, canvas,
    project(lat, lon) { const world = W(); return [(lonToX(lon) - cx) * world + w / 2, (latToY(lat) - cy) * world + h / 2]; },
    unproject(x, y) { const world = W(); return { lat: yToLat(cy + (y - h / 2) / world), lon: xToLon(cx + (x - w / 2) / world) }; },
    setView(lat, lon, z = zoom) { stop(); cx = lonToX(lon); cy = latToY(lat); zoom = z; fix(); api.redraw(); },
    fitBounds(b, opts = {}) {
      const v = viewFor(b, opts);
      if (opts.animate === false) { stop(); [cx, cy, zoom] = [v.cx, v.cy, v.zoom]; fix(); api.redraw(); } else flyTo(v);
    },
    zoomBy(d, x = w / 2, y = h / 2) { animateZoom(zoom + d, x, y); },
    redraw() { if (!frame && !dead) frame = requestAnimationFrame(render); },
    destroy() { dead = true; cancelAnimationFrame(frame); ro.disconnect(); },
  };

  function viewFor([[s, wst], [n, e]], { padding = 40, maxZoom: mz = 12 } = {}) {
    const x0 = lonToX(wst), x1 = lonToX(e), y0 = latToY(n), y1 = latToY(s);
    const dx = Math.max(x1 - x0, 1e-6), dy = Math.max(y1 - y0, 1e-6);
    const z = Math.log2(Math.min((w - padding * 2) / (dx * TILE), (h - padding * 2) / (dy * TILE)));
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, zoom: clamp(Math.min(z, mz), minZ(), maxZoom) };
  }

  // ---------- animation ----------
  function stop() { anim = null; }
  function flyTo(v, ms = 650) {
    const from = { cx, cy, zoom }, t0 = performance.now();
    anim = (t) => {
      const k = clamp((t - t0) / ms, 0, 1), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      cx = from.cx + (v.cx - from.cx) * e; cy = from.cy + (v.cy - from.cy) * e; zoom = from.zoom + (v.zoom - from.zoom) * e;
      fix();
      if (k >= 1) anim = null;
    };
    api.redraw();
  }
  function zoomAround(z, x, y) {
    const world = W(), mx = cx + (x - w / 2) / world, my = cy + (y - h / 2) / world;
    zoom = clamp(z, minZ(), maxZoom);
    const world2 = W();
    cx = mx - (x - w / 2) / world2; cy = my - (y - h / 2) / world2;
    fix();
  }
  function animateZoom(z, x, y, ms = 250) {
    const from = zoom, to = clamp(z, minZ(), maxZoom), t0 = performance.now();
    anim = (t) => {
      const k = clamp((t - t0) / ms, 0, 1);
      zoomAround(from + (to - from) * (1 - (1 - k) ** 3), x, y);
      if (k >= 1) anim = null;
    };
    api.redraw();
  }

  // ---------- drawing ----------
  function resize() {
    w = el.clientWidth; h = el.clientHeight; dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    fix();
    api.redraw();
  }
  function render(t) {
    frame = 0;
    if (dead || !el.isConnected) return;
    if (anim) anim(t);
    drawTiles();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    onDraw(ctx, api);
    if (anim) api.redraw();
  }
  function drawTiles() {
    const z = clamp(Math.round(zoom), 0, maxZoom), n = 2 ** z, world = W(), ts = world / n;
    const ox = w / 2 - cx * world, oy = h / 2 - cy * world;
    const i0 = clamp(Math.floor(-ox / ts), 0, n - 1), i1 = clamp(Math.floor((w - ox) / ts), 0, n - 1);
    const j0 = clamp(Math.floor(-oy / ts), 0, n - 1), j1 = clamp(Math.floor((h - oy) / ts), 0, n - 1);
    const want = new Set();
    let allLoaded = true;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = `${z}/${i}/${j}`;
      want.add(key);
      let tl = tiles.get(key);
      if (!tl) {
        const img = new Image();
        img.alt = ''; img.decoding = 'async'; img.draggable = false;
        img.referrerPolicy = 'strict-origin-when-cross-origin';
        tl = { img, z, i, j, loaded: false };
        img.onload = () => { tl.loaded = true; img.classList.add('in'); api.redraw(); };
        img.onerror = () => { tl.loaded = true; };
        img.src = tileUrl.replace('{z}', z).replace('{x}', i).replace('{y}', j);
        tiles.set(key, tl);
        tilesEl.append(img);
      }
      if (!tl.loaded) allLoaded = false;
    }
    for (const [key, tl] of tiles) {
      const size = world / 2 ** tl.z, x = ox + tl.i * size, y = oy + tl.j * size;
      const visible = x < w && y < h && x + size > 0 && y + size > 0;
      // tiles of another zoom level stay underneath until the new ones are in
      if (!want.has(key) && (allLoaded || !visible || tl.z === z || Math.abs(tl.z - z) > 3)) { tl.img.remove(); tiles.delete(key); continue; }
      const s = tl.img.style;
      s.transform = `translate(${x}px, ${y}px)`;
      s.width = s.height = `${size + 0.5}px`;
      s.zIndex = tl.z === z ? 2 : 1;
    }
  }

  // ---------- pointer, wheel and keys ----------
  const pts = new Map();
  let gesture = null, moved = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.sm-zoom, .sm-attrib')) return;
    stop();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    start();
    if (pts.size === 1) moved = false;
  });
  function start() {
    const r = el.getBoundingClientRect(), p = [...pts.values()];
    if (p.length === 1) gesture = { kind: 'pan', x: p[0].x, y: p[0].y, cx, cy };
    else if (p.length >= 2) {
      const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      gesture = { kind: 'pinch', d, zoom, mx: (p[0].x + p[1].x) / 2 - r.left, my: (p[0].y + p[1].y) / 2 - r.top, cx, cy };
    }
  }
  el.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) {
      if (onHover && e.pointerType === 'mouse') { const r = el.getBoundingClientRect(); onHover(e.clientX - r.left, e.clientY - r.top, e); }
      return;
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = [...pts.values()];
    if (gesture?.kind === 'pan') {
      const dx = p[0].x - gesture.x, dy = p[0].y - gesture.y;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      el.classList.add('dragging');
      cx = gesture.cx - dx / W(); cy = gesture.cy - dy / W(); fix();
    } else if (gesture?.kind === 'pinch' && p.length >= 2) {
      moved = true;
      const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      [cx, cy, zoom] = [gesture.cx, gesture.cy, gesture.zoom];
      zoomAround(gesture.zoom + Math.log2(d / gesture.d), gesture.mx, gesture.my);
    }
    api.redraw();
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    el.classList.remove('dragging');
    if (!pts.size && !moved && e.type === 'pointerup' && onClick) { const r = el.getBoundingClientRect(); onClick(e.clientX - r.left, e.clientY - r.top, e); }
    if (pts.size) start(); else gesture = null;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', (e) => { if (onHover && !pts.size && e.pointerType === 'mouse') onHover(null, null, e); });
  el.addEventListener('wheel', (e) => {
    if (e.target.closest('.sm-attrib')) return;
    e.preventDefault();
    stop();
    const r = el.getBoundingClientRect();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    zoomAround(zoom - clamp(dy, -200, 200) * (e.ctrlKey ? 0.01 : 0.0025), e.clientX - r.left, e.clientY - r.top);
    api.redraw();
  }, { passive: false });
  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('.sm-zoom, .sm-attrib')) return;
    const r = el.getBoundingClientRect();
    animateZoom(Math.round(zoom) + (e.shiftKey ? -1 : 1), e.clientX - r.left, e.clientY - r.top);
  });
  el.querySelector('.sm-zoom').addEventListener('click', (e) => {
    const b = e.target.closest('[data-z]');
    if (b) animateZoom(Math.round(zoom) + Number(b.dataset.z), w / 2, h / 2);
  });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    const step = 80 / W();
    const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (k) { e.preventDefault(); stop(); cx += k[0]; cy += k[1]; fix(); api.redraw(); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); animateZoom(Math.round(zoom) + 1, w / 2, h / 2); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); animateZoom(Math.round(zoom) - 1, w / 2, h / 2); }
  });

  const ro = new ResizeObserver(() => { if (!el.isConnected) { api.destroy(); return; } resize(); });
  ro.observe(el);
  resize();
  return api;
}
