// Accessible photo lightbox using <dialog>.
// A photo opens at once as its medium-size copy (often already loaded by the page it was opened
// from), then the large copy takes its place when it has loaded: on the live server a large
// thumbnail (?thumb=lg), on a built site the original. The photos either side are loaded ahead.
import { html, t } from './util.js';
import * as D from './data.js';

let dlg, items = [], index = 0, opener = null, openerFor = null;
let showing = 0;            // goes up with each photo shown: a late load for an earlier one is ignored
let ahead = [];             // the neighbours being loaded ahead (kept so they are not dropped)

const PROBE = { local: 'probe.jpg' };
/** The live server makes copies of photos on request; a built site has only its md thumbnails. */
const liveThumbs = () => D.thumbUrl(PROBE, 'sm') !== D.mediaUrl(PROBE);

/**
 * The copies of an item's photo: `low` to show at once (or null), `high` to show when loaded and
 * `original` to link to. Items may carry the photo itself (`m`); else it is worked out from `src`.
 */
function sources(it) {
  const original = it.src || null;
  if (it.variants) return it.variants;
  let m = it.m && D.mediaUrl(it.m) === original ? it.m : null;
  if (!m && original?.startsWith(D.DATA_BASE) && !original.includes('?')) m = { local: original.slice(D.DATA_BASE.length) };
  if (!m) return (it.variants = { low: null, high: original, original });
  const low = D.thumbUrl(m, 'md');
  const live = !m.thumb && liveThumbs() && low !== original;
  // ?thumb=lg: 1600 px on the longest side (a server without it answers with the original)
  const high = live ? `${original}?thumb=lg` : original;
  return (it.variants = { low: low !== high ? low : null, high, original });
}

function preload(i) {
  const it = items[(i + items.length) % items.length];
  if (!it) return null;
  const im = new Image();
  im.decoding = 'async';
  im.src = sources(it).high;
  return im;
}

function ensure() {
  if (dlg) return;
  dlg = document.createElement('dialog');
  dlg.className = 'lightbox';
  dlg.setAttribute('aria-label', t('Photo viewer'));
  dlg.innerHTML = String(html`
    <figure><div class="lb-stage"><img alt=""><div class="lb-boxes"></div></div><figcaption></figcaption></figure>
    <button type="button" class="lb-btn lb-close" aria-label="${t('Close')}">×</button>
    <button type="button" class="lb-btn lb-names" aria-pressed="false" title="${t('Show who is who')}" hidden>${t('Names')}</button>
    <button type="button" class="lb-btn lb-prev" aria-label="${t('Previous photo')}">‹</button>
    <button type="button" class="lb-btn lb-next" aria-label="${t('Next photo')}">›</button>`);
  document.body.append(dlg);
  dlg.querySelector('.lb-close').addEventListener('click', () => dlg.close());
  const namesBtn = dlg.querySelector('.lb-names');
  const setNames = (on) => {
    namesBtn.setAttribute('aria-pressed', String(on));
    dlg.querySelector('.lb-stage').classList.toggle('show-names', on);
    try { localStorage.setItem('lb.names', on ? '1' : ''); } catch { /* private mode */ }
  };
  namesBtn.addEventListener('click', () => setNames(namesBtn.getAttribute('aria-pressed') !== 'true'));
  setNames(localStorage.getItem('lb.names') === '1');
  // hovering a name in the caption highlights that person in the photo
  const hl = (e, on) => {
    const a = e.target.closest?.('figcaption a[data-person]');
    if (!a) return;
    dlg.querySelectorAll(`.lb-box[data-person="${CSS.escape(a.dataset.person)}"]`).forEach((b) => b.classList.toggle('hl', on));
  };
  dlg.addEventListener('mouseover', (e) => hl(e, true));
  dlg.addEventListener('mouseout', (e) => hl(e, false));
  dlg.addEventListener('focusin', (e) => hl(e, true));
  dlg.addEventListener('focusout', (e) => hl(e, false));
  dlg.querySelector('.lb-prev').addEventListener('click', () => show(index - 1));
  dlg.querySelector('.lb-next').addEventListener('click', () => show(index + 1));
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.tagName === 'FIGURE') dlg.close();
    if (e.target.closest('figcaption a[href^="#/"], .lb-box[href^="#/"]')) { opener = null; dlg.close(); } // follow link to a person
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  });
  dlg.addEventListener('close', () => { showing++; ahead = []; const el = opener && openerFor?.(index); (el?.offsetParent ? el : opener)?.focus?.(); });
  window.addEventListener('hashchange', () => { if (dlg.open) { opener = null; dlg.close(); } });
  // swipe on touch screens
  let sx = null;
  dlg.addEventListener('pointerdown', (e) => { sx = e.target.closest?.('.lb-talk') ? null : e.clientX; });
  dlg.addEventListener('pointerup', (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) > 50) show(index + (dx < 0 ? 1 : -1));
  });
}

/** Show the photo: the low copy at once, scaled to the size the large one will have, then the large one. */
function showImage(img, it) {
  const my = ++showing;
  const { low, high } = sources(it);
  img.onload = null;
  img.style.width = img.style.height = '';
  img.classList.remove('lb-low');
  const big = new Image();
  big.decoding = 'async';
  big.src = high;
  if (!low || (big.complete && big.naturalWidth)) { img.src = high; return; }
  img.classList.add('lb-low');
  img.onload = () => {
    if (my !== showing || !img.classList.contains('lb-low')) return;
    // as big as the large copy will be shown, so the photo does not jump in size when it comes
    const cs = getComputedStyle(img);
    const mw = parseFloat(cs.maxWidth) || innerWidth, mh = parseFloat(cs.maxHeight) || innerHeight;
    const r = img.naturalWidth / img.naturalHeight || 1;
    const w = Math.min(mw, mh * r);
    img.style.width = `${Math.round(w)}px`; img.style.height = `${Math.round(w / r)}px`;
  };
  img.src = low;
  const swap = () => {
    if (my !== showing) return;
    img.onload = null;
    img.src = high;
    img.style.width = img.style.height = '';
    img.classList.remove('lb-low');
  };
  // a decode can fail on a photo that loaded (a very large one): show it anyway; one that did not
  // load at all (a server without large copies that failed) falls back to the original
  big.decode().then(swap, () => {
    if (big.naturalWidth || high === sources(it).original) swap();
    else if (my === showing) { img.onload = null; img.src = sources(it).original; img.style.width = img.style.height = ''; img.classList.remove('lb-low'); }
  });
}

function show(i) {
  if (!items.length) return;
  index = (i + items.length) % items.length;
  const it = items[index];
  const img = dlg.querySelector('img');
  showImage(img, it);
  img.alt = it.title || '';
  const boxes = typeof it.boxes === 'function' ? it.boxes() : it.boxes || [];
  const pct = (v) => `${(v * 100).toFixed(2)}%`;
  dlg.querySelector('.lb-boxes').innerHTML = String(html`${boxes.map((b) => html`<a class="lb-box" ${b.href ? html`href="${b.href}"` : ''} data-person="${b.person || ''}"
    style="left:${pct(b.x)};top:${pct(b.y)};width:${pct(b.w)};height:${pct(b.h)}"><span class="lb-box-name">${b.name}</span></a>`)}`);
  dlg.querySelector('.lb-names').hidden = !boxes.length;
  // it.caption is pre-escaped HTML built with util.html; fall back to plain title text
  const cap = dlg.querySelector('figcaption');
  const { high, original } = sources(it);
  const full = original && high !== original
    ? String(html`<a class="lb-full" href="${original}" target="_blank" rel="noopener">${t('Full size')} ↗</a>`) : '';
  const counter = `${full}${items.length > 1 ? `<span class="lb-count">${index + 1} / ${items.length}</span>` : ''}`;
  // a caption may be given as a function, so a long list of photos only builds the ones shown
  const caption = typeof it.caption === 'function' ? it.caption() : it.caption;
  if (caption) cap.innerHTML = `${caption}${counter}`;
  else { cap.textContent = it.title || ''; if (counter) cap.insertAdjacentHTML('beforeend', counter); }
  ahead = items.length > 1 ? [preload(index + 1), items.length > 2 ? preload(index - 1) : null] : [];
  // comments on the photo (the live site): photoCaption leaves a place for them
  const talk = cap.querySelector('.lb-talk[data-photo]');
  if (talk) import('./memories.js').then((mm) => mm.mountMemories(talk, { photo: talk.dataset.photo }, { compact: true }));
  dlg.querySelector('.lb-prev').hidden = dlg.querySelector('.lb-next').hidden = items.length < 2;
}

/**
 * Items: { src (the original), m? (the photo, for its thumbnails), title, caption (HTML, or a function
 * returning it), boxes (or a function returning them) }. `from` gets the focus back on close;
 * `opts.openerFor(i)`, when given, the element for the photo shown last.
 */
export function openLightbox(list, start = 0, from = null, opts = {}) {
  ensure();
  items = list; opener = from; openerFor = opts.openerFor || null;
  show(start);
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('.lb-close').focus();
}
