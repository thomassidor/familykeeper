// Horizontal timeline: scroll through time. Photos in a strip along the top, the time
// axis along the bottom, every dated event stacked just above the axis, and world
// history just above the events. Both parts scroll sideways together. In crowded years the photos are piled higher
// than their strip: it moves up through them by dragging, by Shift + scroll, or with the button that says how many are above.

import { html, raw, t, tn } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import { packLanes } from '../lanes.js';
import { openLightbox } from '../lightbox.js';
import * as Hs from '../history.js';
import { busiestYear } from '../life.js';
import { personPick, bindPersonPick } from '../person-pick.js';

const AXIS_H = 46, LANE = 22, HIST_LANE = 26, PAD = 40;
const CHUNK = 800;   // px of timeline put into the page at a time
const CATS = ['birth', 'death', 'marriage', 'life'];
// the filter chips (history.js CAT_LABEL), in the site's language
const CAT_TEXT = { birth: N_('Births & baptisms'), death: N_('Deaths & burials'), marriage: N_('Marriages'), life: N_('Work, homes & records') };

const state = {
  zoom: Number(localStorage.getItem('tl.zoom')) || 1,
  cats: new Set((localStorage.getItem('tl.cats') || CATS.join(',')).split(',').filter((c) => CATS.includes(c))),
  direct: localStorage.getItem('tl.direct') === '1',
  undated: localStorage.getItem('tl.undated') !== '0',
  world: localStorage.getItem('tl.world') !== '0',
  split: Number(localStorage.getItem('tl.split')) || 0,   // how much of the height the photos have, in %; 0 = as it comes
};
const save = () => {
  localStorage.setItem('tl.zoom', String(state.zoom));
  localStorage.setItem('tl.cats', [...state.cats].join(','));
  localStorage.setItem('tl.direct', state.direct ? '1' : '0');
  localStorage.setItem('tl.undated', state.undated ? '1' : '0');
  localStorage.setItem('tl.world', state.world ? '1' : '0');
  if (state.split) localStorage.setItem('tl.split', String(state.split)); else localStorage.removeItem('tl.split');
};

const textWidth = (text, px = 6.1) => text.length * px;
const overlaps = (a0, a1, b0, b1, gap = 0) => a0 < b1 + gap && b0 < a1 + gap;

// an event's icon and text, the same at every zoom and filter: made once per event
const inner = new WeakMap();
function evInner(e) {
  let h = inner.get(e);
  if (h == null) {
    h = String(html`<span class="tl-icon" aria-hidden="true">${e.icon}</span><span class="sr-only">${e.label}: </span><span class="tl-ev-text">${e.who}</span>${e.research ? html`<span class="tl-check" aria-label="${t('checked in records')}">✓</span>` : ''}`);
    inner.set(e, h);
  }
  return raw(h);
}


const LANES = 40;        // in a tile of events

export function renderTimeline(app, params) {
  const allEvents = Hs.collectEvents();
  const allPhotos = Hs.collectPhotos();
  const years = [...allEvents.map((e) => e.yf), ...allPhotos.filter((p) => p.estimated !== 'lifetime').map((p) => p.yf)];
  const start = Math.floor(Math.min(...years)) - 3;
  const end = Hs.NOW_YEAR + 1;

  app.innerHTML = String(html`
  <section class="tl-page" aria-labelledby="tl-title">
    <div class="tree-toolbar tl-toolbar">
      <div class="tree-title">
        <h1 id="tl-title" tabindex="-1">${t('Timeline')}</h1>
        <span class="tl-now" aria-live="polite"><strong class="tl-year"></strong> <span class="tl-era muted"></span></span>
        <span class="zoom-btns" role="group" aria-label="${t('Zoom')}">
          <button type="button" class="btn btn-icon" data-zoom="out" aria-label="${t('Zoom out')}">−</button>
          <button type="button" class="btn btn-icon" data-zoom="in" aria-label="${t('Zoom in')}">+</button>
        </span>
      </div>
      <div class="tree-controls">
        <span class="tl-filters" role="group" aria-label="${t('Show')}">
          ${CATS.map((c) => html`<button type="button" class="chip cat-${c}" data-cat="${c}" aria-pressed="${state.cats.has(c)}"><span class="tl-dot"></span>${t(CAT_TEXT[c] || Hs.CAT_LABEL[c])}</button>`)}
          <button type="button" class="chip cat-world" data-opt="world" aria-pressed="${state.world}"><span class="tl-dot"></span>${t('World history')}</button>
          <button type="button" class="chip" data-opt="undated" aria-pressed="${state.undated}">${t('Undated photos')}</button>
          <button type="button" class="chip" data-opt="direct" aria-pressed="${state.direct}">${t('Direct line only')}</button>
          <span class="tl-line"></span>
        </span>
      </div>
      <label class="tl-range"><span class="sr-only">${t('Jump to year')}</span><input type="range" min="${start}" max="${end}" step="1" value="${start}"></label>
    </div>
    <div class="tl-wrap">
      <div class="tl-photo-wrap"><div class="tl-photos" tabindex="0" aria-label="${t('Photos')}"><div class="tl-photo-stage"></div></div>
        <span class="tl-more"><button type="button" class="btn btn-small" data-up hidden></button> <button type="button" class="btn btn-small" data-down hidden>${t('Back down')}</button></span>
        <div class="tl-split" role="separator" tabindex="0" aria-orientation="horizontal" aria-valuemin="10" aria-valuemax="90" aria-label="${t('The line between photos and events')}" title="${t('Drag to give the photos or the events more room. Double-click puts it back.')}"></div></div>
      <div class="tl-scroll" tabindex="0" aria-label="${t('Timeline of events. Scroll or drag sideways to move through time.')}">
        <div class="tl-stage"></div>
      </div>
      <div class="tl-cursor" aria-hidden="true"></div>
    </div>
    <p class="tree-hint muted">${t('Scroll or drag to move through time (Shift + scroll: up and down, also in the photos). Quiet years are squeezed: the axis is dashed there.')}
      ${t('Bold = your direct line, marriages and big moves · ✓ checked in the records · ≈ estimated photo date · dashed photo = undated.')}</p>
  </section>`);

  const photoBox = app.querySelector('.tl-photos');
  const photoStage = app.querySelector('.tl-photo-stage');
  const scroller = app.querySelector('.tl-scroll');
  const stage = app.querySelector('.tl-stage');
  const yearEl = app.querySelector('.tl-year');
  const eraEl = app.querySelector('.tl-era');
  const range = app.querySelector('.tl-range input');
  let scale = null;
  let photoList = [];
  let shown = new Map();       // chunk number → its elements in the page
  let fillChunks = () => {};

  // whose direct line is shown, beside its chip while that is on
  function drawLine() {
    const box = app.querySelector('.tl-line'), who = Hs.lineChoice();
    box.innerHTML = state.direct ? String(personPick(D.displayName(D.person(who)))) : '';
    if (state.direct) bindPersonPick(box, { chosen: who, choose: (id) => { Hs.chooseLine(id); drawLine(); draw(centerYear()); } });
  }

  let aboveAt = () => 0;       // how many of them start above a height
  let rise = 0;                // how far up through the photos the strip is, in px
  let reach = 0;               // the height up to which the photos are in the page
  let pileAt = () => 0;        // how high they are piled between two places
  function draw(centerYear) {
    const line = state.direct ? Hs.straightLine(Hs.lineChoice()) : null;
    const inLine = (x) => !line || x.people.some((id) => line.has(id));
    const evs = allEvents.filter((e) => state.cats.has(e.cat) && inLine(e));
    const phs = allPhotos.filter((p) => (state.undated || p.estimated !== 'lifetime') && inLine(p));
    scale = Hs.makeTimeScale([...evs.map((e) => e.yf), ...phs.map((p) => p.yf)], { start, end, base: 42 * state.zoom });
    const X = (yf) => scale.x(yf) + PAD;
    const width = scale.total + PAD * 2;

    // ----- events, stacked in lanes above the axis -----
    const evItems = evs.map((e) => {
      const big = e.weight >= 4;
      const text = e.who;
      const x0 = X(e.yf) - 8;
      return { e, text, big, x0, x1: x0 + Math.min(240, 34 + textWidth(text, big ? 6.6 : 6.1) + (e.research ? 12 : 0)) };
    }).sort((a, b) => a.x0 - b.x0);
    const evLanes = packLanes(evItems);
    const evTop = (x0, x1) => {
      let top = 0;
      evItems.forEach((it, k) => { if (overlaps(it.x0, it.x1, x0, x1)) top = Math.max(top, 4 + (evLanes[k] + 1) * LANE); });
      return top;
    };

    // ----- world history, just above the events beneath it -----
    const hist = [];
    if (state.world) {
      const items = Hs.worldHistory().filter((h) => (h.to ?? h.from) >= start && h.from <= end).map((h) => {
        const x0 = X(h.from), x1 = h.to ? X(h.to + 1) : x0;
        return { h, x0, x1, bx1: Math.max(x1, x0 + 40 + textWidth(`${h.title} ${h.from}–${h.to || ''}`, 6.4)) };
      }).sort((a, b) => a.x0 - b.x0);
      for (const it of items) {
        let y = evTop(it.x0, it.bx1) + 8;
        for (let moved = true; moved;) {
          moved = false;
          for (const q of hist) if (overlaps(q.x0, q.bx1, it.x0, it.bx1, 10) && overlaps(q.y, q.y + HIST_LANE, y, y + HIST_LANE)) { y = q.y + HIST_LANE; moved = true; }
        }
        hist.push({ ...it, y });
      }
    }
    const contentH = Math.max(evTop(-1e9, 1e9), ...hist.map((q) => q.y + HIST_LANE)) + 10;

    // ----- photos: a strip on top; biggest first, each as low as it fits -----
    const bandH = photoBox.clientHeight;
    const limit = bandH - 8;
    const placed = [];
    const phItems = phs.map((p) => ({ p, s: Math.round(Math.min(150, 58 + (p.weight - 1) * 24)) }))
      .sort((a, b) => b.s - a.s || a.p.yf - b.p.yf);
    // placed photos by stretch of the strip, so a new one is only checked against its neighbours
    const BIN = 200, bins = new Map();
    const binsOf = (l, r) => { const out = []; for (let b = Math.floor(l / BIN); b <= Math.floor(r / BIN); b++) out.push(b); return out; };
    // the placed photos near a stretch, from the top down
    const nearby = (l, r) => {
      const near = new Set();
      for (const b of binsOf(l - 6, r + 6)) for (const i of bins.get(b) || []) near.add(i);
      return [...near].map((i) => placed[i]).filter((q) => overlaps(q.l, q.r, l, r, 6)).sort((a, b) => a.y - b.y);
    };
    const lowest = (around, l, r, s) => {
      let y = 14;
      for (const q of around) {
        if (q.y >= y + s + 6) break;   // it fits above this one, and so above the rest
        if (y < q.y + q.s + 6 && overlaps(q.l, q.r, l, r, 6)) y = q.y + q.s + 6;
      }
      return y;
    };
    for (const it of phItems) {
      const cx = X(it.p.yf);
      let best = null;
      // every place tried below is within 1.3 sizes of the middle: look up the neighbours once
      const around = nearby(cx - 1.3 * it.s, cx + 1.3 * it.s);
      // shrink a photo before letting it spill out of the strip
      for (const f of [1, 0.8, 0.62, 0.48]) {
        const s = Math.max(40, Math.round(it.s * f));
        for (const dx of [0, -0.4, 0.4, -0.8, 0.8]) {
          const l = cx - s / 2 + dx * s, r = l + s;
          const y = lowest(around, l, r, s);
          if (!best || (y + s <= limit && (best.y + best.s > limit || y < best.y - 4))) best = { l, r, y, s };
        }
        if (best.y + best.s <= limit) break;
      }
      for (const b of binsOf(best.l, best.r)) (bins.get(b) || bins.set(b, []).get(b)).push(placed.length);
      placed.push({ ...best, p: it.p, cx });
    }
    const pile = Math.max(0, ...placed.map((q) => q.y + q.s)) + 14;
    pileAt = (lo, hi) => Math.max(0, ...placed.filter((q) => q.r > lo && q.l < hi).map((q) => q.y + q.s)) + 14;
    aboveAt = (lo, hi, top) => placed.filter((q) => q.r > lo && q.l < hi && q.y + q.s * 0.6 > top).length;
    photoList = [...placed].sort((a, b) => a.p.yf - b.p.yf);
    const listIndex = new Map(photoList.map((q, i) => [q, i]));

    // ----- axis -----
    const ticks = [];
    let lastLabel = -1e9;
    for (let y = start; y <= end; y++) {
      const w = scale.yearWidth(y);
      // round steps only (1, 5, 10, 25, 50, 100 years), so the labels read as a scale even where
      // quiet stretches of time are squeezed
      const step = [1, 5, 10, 25, 50, 100].find((st) => st * w >= 56) || 100;
      const x = X(y);
      const major = y % 10 === 0;
      if (w >= 3 || major) ticks.push(html`<line x1="${x}" x2="${x}" y1="0" y2="${major ? 12 : 6}" class="${major ? 'major' : ''}"/>`);
      if (y % step === 0 && x - lastLabel >= 48) { ticks.push(html`<text x="${x}" y="30">${y}</text>`); lastLabel = x; }
    }
    // squeezed stretches of time are drawn dashed
    const segs = [];
    let segStart = start, sparse = scale.yearWidth(start) < scale.base * 0.4;
    for (let y = start + 1; y <= end + 1; y++) {
      const s = y > end ? !sparse : scale.yearWidth(y) < scale.base * 0.4;
      if (s !== sparse) { segs.push(html`<line class="${sparse ? 'sparse' : ''}" x1="${X(segStart)}" x2="${X(y)}" y1="0.5" y2="0.5"/>`); segStart = y; sparse = s; }
    }

    // ----- the elements: only the stretch of time on screen (and half a screen either side) is in the
    // page; the rest is added in chunks as it scrolls near (fillChunks) and taken out when far away
    const chunks = new Map();
    const chunk = (c) => chunks.get(c) || chunks.set(c, { ev: [], ph: [], mk: [] }).get(c);
    evItems.forEach((it, i) => chunk(Math.floor(it.x0 / CHUNK)).ev.push(i));
    placed.forEach((q) => chunk(Math.floor(q.l / CHUNK)).ph.push(q));
    for (const e of evs) chunk(Math.floor(X(e.yf) / CHUNK)).mk.push(e);
    const photoTitle = (q) => `${q.p.record ? (q.p.m.caption || q.p.record.title) : D.displayName(q.p.owner)}${q.p.range ? ` · ${t('{date} (estimated, not confirmed)', { date: q.p.takenRaw })}` : q.p.takenRaw ? ` · ${q.p.takenRaw}` : ` · ${t('undated, shown within their lifetime')}`}`;
    const stemsHtml = (list) => html`${list.map((q) => html`<span class="tl-stem" style="left:${q.cx}px;height:${q.y}px"></span>`)}`;
    const photosHtml = (list) => html`${list.map((q) => html`
      <button type="button" class="tl-photo${q.p.estimated === 'lifetime' ? ' estimated' : ''}${q.p.range ? ` est est-${q.p.estimated}` : ''}${q.p.record ? ' record' : ''}${q.p.direct ? ' direct' : ''}" data-i="${listIndex.get(q)}"
        style="left:${Math.round(q.l)}px;bottom:${q.y}px;width:${q.s}px;height:${q.s}px" title="${photoTitle(q)}">
        <img src="${D.thumbUrl(q.p.m, D.thumbSize(q.s))}" alt="${t('Photo of {name}', { name: D.displayName(q.p.owner) })}" decoding="async">
        ${q.p.range ? html`<span class="est-corner" aria-hidden="true">≈</span><span class="tl-range" aria-hidden="true" style="left:${Math.round(X(q.p.range.from) - q.l - 3)}px;width:${Math.max(4, Math.round(X(q.p.range.to + 1) - X(q.p.range.from)))}px;bottom:${-q.y + 1}px"></span>` : ''}</button>`)}`;
    const eventHtml = (left, bottom) => (i) => { const it = evItems[i]; return html`<a class="tl-ev cat-${it.e.cat}${it.big ? ' big' : ''}${it.e.research ? ' res' : ''}" href="${it.e.href}"
          style="left:${Math.round(it.x0) - left}px;bottom:${4 + evLanes[i] * LANE - bottom}px;max-width:${Math.round(it.x1 - it.x0)}px" title="${Hs.eventText(it.e)}">${evInner(it.e)}</a>`; };
    // where events are stacked higher than the screen: in tiles of some lanes each, laid out only near it (.tile.off)
    const eventsHtml = (list, c) => {
      const tiles = [];
      for (const i of list) (tiles[Math.floor(evLanes[i] / LANES)] ||= []).push(i);
      return html`${tiles.map((l, k) => html`<div class="tile off" data-k="${k}" style="left:${c * CHUNK}px;bottom:${k * LANES * LANE}px;width:${CHUNK}px;height:${LANES * LANE}px">${l.map(eventHtml(c * CHUNK, k * LANES * LANE))}</div>`)}`;
    };
    const marksHtml = (list) => html`${list.map((e) => html`<line class="mark cat-${e.cat}" x1="${X(e.yf)}" x2="${X(e.yf)}" y1="-6" y2="0"/>`)}`;

    photoStage.style.width = `${width}px`;
    photoStage.style.height = `${pile}px`;   // at least as high as the strip (styles.css)
    reach = 0;
    photoStage.innerHTML = '<div class="tl-layer tl-stems"></div><div class="tl-layer tl-phs"></div>';
    stage.style.width = `${width}px`;
    stage.innerHTML = String(html`
      <div class="tl-content" style="height:${contentH}px">
        ${hist.map((h) => html`<div class="tl-hist${h.h.to ? ' span' : ''}" style="left:${h.x0}px;width:${Math.max(2, h.x1 - h.x0)}px;bottom:${h.y}px" title="${h.h.from}${h.h.to ? `–${h.h.to}` : ''}: ${h.h.title}${h.h.text ? `. ${h.h.text}` : ''}">
          <span>${h.h.title} <span class="muted">${h.h.from}${h.h.to ? `–${h.h.to}` : ''}</span></span></div>`)}
        <div class="tl-layer tl-evs"></div>
      </div>
      <svg class="tl-axis" width="${width}" height="${AXIS_H}" aria-hidden="true"><g transform="translate(0 8)">${segs}${ticks}<g class="tl-marks"></g></g></svg>`);
    const layers = { stems: photoStage.querySelector('.tl-stems'), phs: photoStage.querySelector('.tl-phs'), evs: stage.querySelector('.tl-evs'), mk: stage.querySelector('.tl-marks') };
    const SVGNS = 'http://www.w3.org/2000/svg';
    shown = new Map();
    // in crowded years photos are stacked far above the strip: they come into the page as it moves up to them
    const inStrip = (q) => q.y < reach;
    const more = () => {
      if (photoBox.clientHeight + rise + 40 <= reach) return;
      reach = photoBox.clientHeight + rise + 40 + (rise ? bandH : 0);
      for (const [c, els] of shown) els[1].innerHTML = String(photosHtml(chunks.get(c).ph.filter(inStrip)));
    };
    fillChunks = (lo, hi, top, height) => {
      more();
      const c0 = Math.floor(lo / CHUNK), c1 = Math.floor(hi / CHUNK);
      for (const [c, els] of shown) if (c < c0 - 1 || c > c1 + 1) { for (const el of els) el.remove(); shown.delete(c); }
      for (let c = c0; c <= c1; c++) {
        if (shown.has(c) || !chunks.has(c)) continue;
        const { ev, ph, mk } = chunks.get(c);
        const els = [document.createElement('div'), document.createElement('div'), document.createElement('div'), document.createElementNS(SVGNS, 'g')];
        els.forEach((el) => el.setAttribute('class', 'tl-chunk'));
        els[0].innerHTML = String(stemsHtml(ph));
        els[1].innerHTML = String(photosHtml(ph.filter(inStrip)));
        els[2].innerHTML = String(eventsHtml(ev, c));
        els[3].innerHTML = String(marksHtml(mk));
        // in time order in the page, so the Tab key goes through them in order
        const after = [...shown.keys()].filter((k) => k > c).sort((x, y) => x - y)[0];
        [layers.stems, layers.phs, layers.evs, layers.mk].forEach((layer, k) => layer.insertBefore(els[k], after == null ? null : shown.get(after)[k]));
        shown.set(c, els);
      }
      // the tiles of events on screen, and half a screen above and below: from how far up the bottom of the screen is
      const up = Math.max(height, contentH + AXIS_H) - top - height - AXIS_H;
      const k0 = Math.floor((up - height / 2) / (LANES * LANE)), k1 = Math.floor((up + 1.5 * height) / (LANES * LANE));
      for (const els of shown.values()) for (const el of els[2].children) el.classList.toggle('off', el.dataset.k < k0 || el.dataset.k > k1);
    };

    // keep the same year in the middle of the screen
    scroller.scrollLeft = centerYear == null ? 0 : X(centerYear) - scroller.clientWidth / 2;
    scroller.scrollTop = scroller.scrollHeight;
    sync();
  }

  function centerYear() { return scale.yearAt(scroller.scrollLeft + scroller.clientWidth / 2 - PAD); }
  function sync() {
    // read first, change after: asking where things are makes the browser lay out what was added
    const { scrollLeft: left, scrollTop: top, clientWidth: w, clientHeight: h } = scroller;
    const y = Math.floor(centerYear());
    photoBox.scrollLeft = left;
    // up through the photos no further than they are piled here
    const low = pileAt(left, left + w), band = photoBox.clientHeight;
    rise = Math.max(0, Math.min(rise, low - band));
    photoBox.scrollTop = photoBox.scrollHeight - band - rise;
    const above = aboveAt(left, left + w, band + rise), up = app.querySelector('[data-up]');
    up.hidden = !above; if (above) up.textContent = `↑ ${tn(above, '{n} more photo above', '{n} more photos above')}`;
    app.querySelector('[data-down]').hidden = rise < 5;
    fillChunks(left - w / 2, left + 1.5 * w, top, h);
    yearEl.textContent = String(y);
    eraEl.textContent = Hs.worldHistory().filter((h) => h.to && h.from <= y && y <= h.to).map((h) => h.title).join(' · ');
    eraEl.title = eraEl.textContent;
    range.value = String(y);
  }
  let raf = 0;
  scroller.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(sync); });
  range.addEventListener('input', () => {
    scroller.scrollLeft = scale.x(Number(range.value) + 0.5) + PAD - scroller.clientWidth / 2;
  });

  // the wheel moves through time; Shift + wheel moves the events up and down
  const onWheel = (e) => {
    if (e.ctrlKey) return;
    if (e.shiftKey) { e.preventDefault(); scroller.scrollTop += e.deltaY || e.deltaX; return; }
    e.preventDefault();
    scroller.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  };
  scroller.addEventListener('wheel', onWheel, { passive: false });
  const move2 = (up) => { rise = Math.max(0, rise + up); sync(); };
  photoBox.addEventListener('wheel', (e) => {
    if (!e.shiftKey || e.ctrlKey) return onWheel(e);
    e.preventDefault(); move2(-(e.deltaY || e.deltaX));
  }, { passive: false });
  const glide = (to) => {   // the button: smoothly, so it is seen where the photos went
    const from = rise, t0 = performance.now(), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = (now) => { const k = calm ? 1 : Math.min(1, (now - t0) / 250); rise = Math.max(0, from + (to - from) * k * (2 - k)); sync(); if (k < 1 && photoBox.isConnected) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  app.querySelector('[data-up]').addEventListener('click', () => glide(rise + photoBox.clientHeight * 0.8));
  app.querySelector('[data-down]').addEventListener('click', () => glide(0));
  photoBox.addEventListener('keydown', (e) => {
    const by = { ArrowUp: [0, 80], ArrowDown: [0, -80], ArrowLeft: [-80, 0], ArrowRight: [80, 0] }[e.key];
    if (!by || e.target !== photoBox) return;
    e.preventDefault(); scroller.scrollLeft += by[0]; if (by[1]) move2(by[1]);
  });
  // a photo reached with the Tab key scrolls the strip by itself: go along
  photoBox.addEventListener('focusin', (e) => {
    if (e.target === photoBox) return;
    rise = Math.max(0, photoBox.scrollHeight - photoBox.clientHeight - photoBox.scrollTop);
    if (Math.abs(photoBox.scrollLeft - scroller.scrollLeft) > 1) scroller.scrollLeft = photoBox.scrollLeft; else sync();
  });

  // drag to move with a mouse (touch scrolls natively); the photo strip follows
  let drag = null, dragged = false;
  const down = (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, l: scroller.scrollLeft, t: scroller.scrollTop, r: rise, el: e.currentTarget, touch: e.pointerType !== 'mouse' }; dragged = false;
  };
  const move = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    if (drag.touch && drag.el === scroller) return; // native scrolling handles touch on the events
    if (!dragged) { dragged = true; drag.el.setPointerCapture(e.pointerId); drag.el.classList.add('dragging'); }
    scroller.scrollLeft = drag.l - dx;
    if (drag.el === scroller) scroller.scrollTop = drag.t - dy;
    else if (Math.abs(dy) > 5) { rise = Math.max(0, drag.r + dy); sync(); }
  };
  const up = () => { if (drag) drag.el.classList.remove('dragging'); drag = null; setTimeout(() => { dragged = false; }, 0); };
  for (const el of [scroller, photoBox]) {
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); } }, true);
  }

  photoStage.addEventListener('click', (e) => {
    const b = e.target.closest('.tl-photo');
    if (!b || dragged) return;
    // captions and boxes are made only for the photos actually shown
    const items = photoList.map((q) => ({ src: q.p.src, m: q.p.m, title: D.displayName(q.p.owner), caption: () => String(Hs.captionFor(q.p)), boxes: () => (q.p.m ? D.boxesFor(q.p.m) : []) }));
    openLightbox(items, Number(b.dataset.i), b, { openerFor: (i) => photoStage.querySelector(`.tl-photo[data-i="${i}"]`) });
  });

  // filters and zoom
  app.querySelectorAll('.tl-filters .chip').forEach((b) => b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    if (b.dataset.cat) { if (on) state.cats.add(b.dataset.cat); else state.cats.delete(b.dataset.cat); }
    else state[b.dataset.opt] = on;
    if (b.dataset.opt === 'direct') drawLine();
    save();
    draw(centerYear());
  }));
  const zoom = (f) => {
    const cy = centerYear();
    state.zoom = Math.max(0.25, Math.min(8, state.zoom * f));
    save();
    draw(cy);
  };
  app.querySelector('[data-zoom=in]').addEventListener('click', () => zoom(1.5));
  app.querySelector('[data-zoom=out]').addEventListener('click', () => zoom(1 / 1.5));
  scroller.addEventListener('keydown', (e) => {
    if (e.key === '+' || e.key === '=') zoom(1.5);
    else if (e.key === '-') zoom(1 / 1.5);
  });

  drawLine();
  app.querySelector('.tl-photo-wrap').style.flexBasis = state.split ? `${state.split}%` : '';
  const y0 = Number(params?.get('y'));
  // without a year asked for: where the family has the most to show, not at the first lone baptism
  draw(y0 >= start && y0 <= end ? y0 : busiestYear(years));
  // the line between photos and events: dragged, moved with the arrow keys, or put back with a double click
  const split = app.querySelector('.tl-split'), top = split.parentElement, wrap = top.parentElement;
  let splitting = null;
  const place = () => {
    top.style.flexBasis = state.split ? `${state.split}%` : '';
    split.setAttribute('aria-valuenow', String(Math.round(100 * top.offsetHeight / wrap.offsetHeight)));
  };
  const splitTo = (px) => {
    const all = wrap.offsetHeight;
    state.split = Math.round(1000 * Math.max(96, Math.min(all - 128, px)) / all) / 10;
    place(); sync();
  };
  split.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); split.focus({ preventScroll: true }); split.setPointerCapture(e.pointerId);
    splitting = { y: e.clientY, h: top.offsetHeight };
    split.classList.add('dragging');
  });
  split.addEventListener('pointermove', (e) => { if (splitting) splitTo(splitting.h + e.clientY - splitting.y); });
  const letGo = () => { if (!splitting) return; splitting = null; split.classList.remove('dragging'); save(); relay(); };
  split.addEventListener('pointerup', letGo);
  split.addEventListener('pointercancel', letGo);
  split.addEventListener('dblclick', () => { state.split = 0; place(); save(); relay(); });
  split.addEventListener('keydown', (e) => {
    const by = { ArrowUp: -40, ArrowDown: 40 }[e.key];
    if (by) splitTo(top.offsetHeight + by); else if (e.key === 'Home') splitTo(0); else if (e.key === 'End') splitTo(1e6); else return;
    e.preventDefault(); save();
  });

  // the photo strip's height depends on the window and on that line: lay out again when it changes size
  let lastH = photoBox.clientHeight;
  function relay() {
    if (Math.abs(photoBox.clientHeight - lastH) <= 20) { sync(); return; }
    lastH = photoBox.clientHeight;
    const low = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;   // the events stay where they were
    draw(centerYear());
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - low;
  }
  const ro = new ResizeObserver(() => {
    if (!photoBox.isConnected) { ro.disconnect(); return; }
    if (!splitting) relay();   // while it is dragged the strip only opens and closes
  });
  ro.observe(photoBox);
  place();
}
