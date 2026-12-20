// The colour map under Map: OpenFreeMap's vector tiles drawn by MapLibre (site/vendor/maplibre), in the
// look of ./style.js, which leaves out what does not help to find a place. It answers to the same calls as
// the tile map in ./slippy.js, so the page draws on it the same way:
//
//   const map = await createVectorMap(el, { onDraw(ctx, map), onClick(x, y, event), onHover(x, y) })
//   map.project(lat, lon) -> [x, y] · map.setView(lat, lon, zoom) · map.fitBounds(bounds, opts)
//   map.redraw() · map.zoom · map.width · map.height · map.destroy()
//
// Zoom levels are the tile map's (MapLibre's own are one less: its tiles are 512 pixels). It goes out no
// further than zoom 3, a third of the world across: OpenFreeMap's data has no water below that. Where the browser
// cannot draw it (no WebGL), the tile map is made instead. The viewer's browser fetches the map data and the
// lettering from tiles.openfreemap.org, which sees their address and the area they look at.

import { mapFrame, createMap } from './slippy.js';
import { baseStyle } from './style.js';

const VENDOR = new URL('../../vendor/maplibre/', import.meta.url);
const Z = 1;
export const ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · '
  + '© <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> · '
  + '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

const isDark = () => {
  const th = document.documentElement.dataset.theme;
  return th ? th === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

let lib = null;
async function maplibre() {
  if (!lib) {
    lib = import(new URL('maplibre-gl.mjs', VENDOR).href).then((ml) => {
      ml.setWorkerUrl(new URL('maplibre-gl-worker.mjs', VENDOR).href);
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = new URL('maplibre-gl.css', VENDOR).href;
      document.head.append(css);
      return ml;
    });
  }
  return lib;
}

export async function createVectorMap(el, { minZoom = 3, maxZoom = 17, onDraw = () => {}, onClick = null, onHover = null, label = '' } = {}) {
  let ml, gl;
  try {
    ml = await maplibre();
    mapFrame(el, { layer: 'sm-gl', attribution: ATTRIBUTION, label });
    gl = new ml.Map({
      container: el.querySelector('.sm-gl'), style: baseStyle(isDark()), center: [10, 50], zoom: minZoom - Z, minZoom: minZoom - Z, maxZoom: maxZoom - Z,
      attributionControl: false, keyboard: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    });
  } catch (err) {
    console.warn('The colour map cannot be drawn here; the tile map instead.', err);
    el.innerHTML = '';
    el.className = el.className.replace(/\bsm\S*/g, '').trim();
    return createMap(el, { onDraw, onClick, onHover, label });
  }
  gl.touchZoomRotate.disableRotation();
  // the element around it is the focusable map (keys below), not MapLibre's canvas
  gl.getCanvas().removeAttribute('tabindex');
  gl.getCanvas().setAttribute('aria-hidden', 'true');

  const canvas = el.querySelector('.sm-canvas');
  const ctx = canvas.getContext('2d');
  let frame = 0, dead = false;

  const api = {
    get zoom() { return gl.getZoom() + Z; },
    get width() { return el.clientWidth; },
    get height() { return el.clientHeight; },
    el, canvas,
    project(lat, lon) { const p = gl.project([lon, lat]); return [p.x, p.y]; },
    unproject(x, y) { const ll = gl.unproject([x, y]); return { lat: ll.lat, lon: ll.lng }; },
    setView(lat, lon, z = api.zoom) { gl.jumpTo({ center: [lon, lat], zoom: z - Z }); draw(); },
    fitBounds([[s, w], [n, e]], { padding = 40, maxZoom: mz = 12, animate = true } = {}) {
      const pad = Math.max(0, Math.min(padding, el.clientWidth / 2 - 10, el.clientHeight / 2 - 10));
      gl.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom: mz - Z, animate, duration: animate ? 650 : 0 });
      draw();
    },
    zoomBy(d) { gl.zoomTo(gl.getZoom() + d, { duration: 250 }); },
    redraw() { if (!frame && !dead) frame = requestAnimationFrame(draw); },
    destroy() { dead = true; cancelAnimationFrame(frame); themeWatch.disconnect(); dark.removeEventListener('change', restyle); gl.remove(); },
  };

  // the caller's drawing, on its own canvas over the map, after every frame of the map
  function draw() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (dead || !el.isConnected) return;
    const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    onDraw(ctx, api);
  }
  gl.on('render', draw);

  // pointer: MapLibre pans and zooms; a click or a hover goes to the caller
  if (onClick) gl.on('click', (e) => onClick(e.point.x, e.point.y, e.originalEvent));
  if (onHover) {
    gl.on('mousemove', (e) => onHover(e.point.x, e.point.y, e.originalEvent));
    gl.getCanvas().addEventListener('mouseleave', (e) => onHover(null, null, e));
  }
  gl.on('dragstart', () => el.classList.add('dragging'));
  gl.on('dragend', () => el.classList.remove('dragging'));
  el.querySelector('.sm-zoom').addEventListener('click', (e) => {
    const b = e.target.closest('[data-z]');
    if (b) api.zoomBy(Number(b.dataset.z));
  });
  el.addEventListener('keydown', (e) => {
    if (e.target !== el) return;
    const k = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] }[e.key];
    if (k) { e.preventDefault(); gl.panBy(k, { duration: 150 }); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); api.zoomBy(1); }
    else if (e.key === '-' || e.key === '_') { e.preventDefault(); api.zoomBy(-1); }
  });

  // the light or the dark map, after the site's theme
  let shownDark = isDark();
  const restyle = () => { if (isDark() !== shownDark) { shownDark = isDark(); gl.setStyle(baseStyle(shownDark)); } api.redraw(); };
  const themeWatch = new MutationObserver(restyle);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const dark = matchMedia('(prefers-color-scheme: dark)');
  dark.addEventListener('change', restyle);

  return api;
}
