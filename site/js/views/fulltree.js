// The whole tree at once: every person in a row for their generation, couples side
// by side, children under their parents. Pan and zoom like the tree chart.

import { html, raw, plural, t } from '../util.js';
import * as D from '../data.js';
import { setupPanZoom, divorceMarks, divorceKey } from './tree.js';
import { layoutOf, W, H } from '../tree-layout.js';
import { toTiles, tileStyle, tileView } from '../tiles.js';
import { isDirect, directLine, lineOf } from '../history.js';

let cached = null;

function computeLayout() {
  if (cached?.version !== D.version()) cached = { ...layoutOf({ ...D, root: D.rootId() }), version: D.version() };
  return cached;
}

/** The lines between the people of `line` (lineOf) and their parents, in every generation, as one path. */
export const lineage = (paths, line) => paths.map((p) => [...p.to].filter(([id]) => line.has(id)).map(([, d]) => d).join('')).join('');

/** A generation's name, counted from the person the tree starts from (g = 0). */
function genName(g) {
  if (g === 0) return t('{name}\'s generation', { name: D.givenName(D.person(D.rootId())).split(' ')[0] || t('Root') });
  if (g === -1) return t('Parents'); if (g === -2) return t('Grandparents'); if (g === -3) return t('Great-grandparents');
  if (g < -3) return t('{n}× great-grandparents', { n: -g - 2 });
  if (g === 1) return t('Children'); if (g === 2) return t('Grandchildren');
  return t('{n}× great-grandchildren', { n: g - 2 });
}
const bornText = (ys) => (ys.length === 2 ? t('born {from}–{to}', { from: ys[0], to: ys[1] }) : ys.length ? t('born {year}', { year: ys[0] }) : '');

function card(n, tile) {
  const p = n.p;
  const ph = D.isPrivate(p) ? null : D.primaryPhoto(p);
  const sex = p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u';
  const cls = [`ftcard sex-${sex}`, isDirect(p.id) ? 'direct' : '', p.id === D.rootId() ? 'root' : '', ph ? '' : 'no-photo'].filter(Boolean).join(' ');
  return html`<a class="${cls}" href="#/person/${encodeURIComponent(p.id)}" data-id="${p.id}"
    style="left:${Math.round(n.x - W / 2) - tile.x}px;top:${Math.round(n.y - H / 2) - tile.y}px" aria-label="${D.displayName(p)}${D.lifeYears(p) ? ', ' + D.lifeYears(p) : ''}">
    <img data-src="${ph ? D.portraitUrl(p, ph, 'sm') : D.silhouette(p)}" alt="" decoding="async" width="44" height="44">
    <span class="tcard-text"><span class="tcard-name">${D.displayName(p)}</span><span class="tcard-years">${D.lifeYears(p)}</span></span></a>`;
}

// The page once built, kept while the tree stays the same: coming back to it re-attaches it (where it
// was left) instead of building a few thousand elements again.
let built = null;

export function renderFullTree(app) {
  const key = `${D.version()}|${D.locale()}`;
  if (built?.key !== key || !built.section) built = { key, ...buildFullTree(app) };
  else app.replaceChildren(built.section);
  built.reset();
}

function buildFullTree(app) {
  const { nodes, paths, marks, labels, minX } = computeLayout();
  const LABEL_W = 60;   // the bands of the rows reach so far left of the first card
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const left = minX - LABEL_W - 40, right = Math.max(...xs) + W / 2 + 60;
  const top = Math.min(...ys) - H / 2 - Math.max(50, labels[0].gap), bottom = Math.max(...ys) + H / 2 + 50;
  const ox = -left, oy = -top, cw = right - left, ch = bottom - top;
  const direct = localStorage.getItem('full.direct') !== '0';
  const tiles = toTiles(nodes, (n) => [n.x, n.y]);

  app.innerHTML = String(html`
  <section class="tree-page fulltree${direct ? ' show-direct' : ''}" aria-labelledby="ft-title">
    <div class="tree-toolbar">
      <div class="tree-title">
        <h1 id="ft-title" tabindex="-1">${t('Full tree')}</h1>
        <span class="muted">${t('{people} in {generations}', { people: plural(nodes.length, 'person', 'people'), generations: plural(labels.length, 'generation') })}</span>
      </div>
      <div class="tree-controls">
        <form class="ft-find" role="search"><label for="ft-q" class="sr-only">${t('Find a person in the tree')}</label>
          <input id="ft-q" type="search" placeholder="${t('Find a person…')}" autocomplete="off"><button class="btn btn-small" type="submit">${t('Find')}</button></form>
        <label class="check"><input type="checkbox" id="ft-direct" ${direct ? raw('checked') : ''}> ${t('Highlight direct line')}</label>
        <span class="zoom-btns" role="group" aria-label="${t('Zoom')}">
          <button type="button" class="btn btn-icon" data-zoom="out" aria-label="${t('Zoom out')}">−</button>
          <button type="button" class="btn btn-icon" data-zoom="fit" aria-label="${t('Show the whole tree')}">⤢</button>
          <button type="button" class="btn btn-icon" data-zoom="in" aria-label="${t('Zoom in')}">+</button>
        </span>
      </div>
    </div>
    <div class="tree-viewport" tabindex="0" aria-label="${t('The whole family tree. Drag or use arrow keys to pan, plus and minus to zoom.')}">
      <div class="ft-gens" aria-hidden="true">${labels.map((l) => html`<div class="ft-label" data-y="${l.y - H / 2}" data-h="${l.h}" data-gap="${l.gap}">
      <strong>${genName(l.g)}</strong><span>${[bornText(l.years), plural(l.count, 'person', 'people')].filter(Boolean).join(' · ')}</span></div>`)}</div>
      <div class="tree-canvas" style="width:${cw}px;height:${ch}px">
        <div class="ft-rows" style="transform:translate(${ox}px,${oy}px)">${labels.map((l) => html`
          <div class="ft-row" style="top:${l.y - H / 2 - l.gap + 12}px;left:${minX - LABEL_W}px;width:${right - minX + LABEL_W - 40}px;height:${l.h + l.gap - 6}px"></div>`)}</div>
        <svg class="tree-lines ft-lines" width="${cw}" height="${ch}" aria-hidden="true">
          <g transform="translate(${ox} ${oy})">${paths.map((p) => html`<path data-f="${p.id}" d="${p.d}"/>`)}<path class="ft-line ft-direct" d="${lineage(paths, directLine())}"/><path class="ft-line ft-lit"/></g>
        </svg>
        <div class="tree-cards" style="transform:translate(${ox}px,${oy}px)">${tiles.map((tile) => html`<div class="tile off" style="${tileStyle(tile)}">${tile.items.map((i) => card(nodes[i], tile))}</div>`)}</div>
        ${divorceMarks(marks, { w: cw, h: ch, ox, oy })}
      </div>
      ${divorceKey(marks)}
    </div>
    <p class="tree-hint muted">${t('Scroll to zoom, drag to move. Point at a person to see their closest family and all their ancestors; click to open their profile.')}</p>
  </section>`);

  const vp = app.querySelector('.tree-viewport');
  const canvas = app.querySelector('.tree-canvas');
  const page = app.querySelector('.fulltree');
  const genEls = [...app.querySelectorAll('.ft-gens .ft-label')].map((el) => ({ el, y: Number(el.dataset.y), h: Number(el.dataset.h), gap: Number(el.dataset.gap), tiny: null, height: {} }));
  // A label's own height, normal or tiny: measured once each, not on every frame of a pan.
  const labelHeight = (g, tiny) => {
    if (g.height[tiny] == null) { g.el.hidden = false; g.el.classList.toggle('tiny', tiny); g.height[tiny] = g.el.offsetHeight; }
    return g.height[tiny];
  };
  const showTiles = tileView(vp, tiles, [...app.querySelectorAll('.tree-cards > .tile')], { ox, oy, over: H });
  let wasFar = null, lineW = 0;
  const lineEls = [...app.querySelectorAll('.ft-line')], litLine = app.querySelector('.ft-lit');
  // start at a readable size around the person the tree starts from; ⤢ shows the whole tree
  const rootNode = nodes.find((n) => n.p.id === D.rootId());
  const home = rootNode ? { x: rootNode.x + ox, y: rootNode.y + oy } : { x: ox, y: oy };
  const pz = setupPanZoom(vp, canvas, home, { w: cw, h: ch }, {
    start: rootNode ? { ...home, k: vp.clientWidth < 600 ? 0.7 : 0.8 } : 'fit', minK: 0.03, fitPadLeft: 190,
    onZoom: (k, tx, ty) => {
      showTiles(k, tx, ty);
      const far = k < 0.45;
      if (far !== wasFar) { page.classList.toggle('far', far); wasFar = far; }
      // the lines of ancestors stay thick enough to follow with the whole tree on the screen
      const w = Math.max(3.2, Math.round(2 / k));
      if (w !== lineW) { lineW = w; for (const el of lineEls) el.style.strokeWidth = w; }
      // the generation labels at a readable size: over their rows, between the cards, when there is room; else beside them
      let below = -1e9;
      for (const g of genEls) {
        const top = ty + (g.y + oy) * k, h = g.h * k;
        const tiny = h < 40, lh = labelHeight(g, tiny);
        if (tiny !== g.tiny) { g.el.classList.toggle('tiny', tiny); g.tiny = tiny; }
        const between = g.gap * k >= lh + 4;
        const y = Math.round(Math.min(Math.max(between ? top - lh - 3 : top, 6), top + h - lh));
        const hide = y < below;         // no room: skip this generation's label
        if (g.el.hidden !== hide) g.el.hidden = hide;
        if (!hide) { g.el.style.transform = `translateY(${y}px)`; below = y + lh + 2; }
      }
    },
  });

  app.querySelector('#ft-direct').addEventListener('change', (e) => {
    page.classList.toggle('show-direct', e.target.checked);
    localStorage.setItem('full.direct', e.target.checked ? '1' : '0');
  });

  // hover: highlight a person's own families, and their ancestors in every generation
  const byPerson = new Map();
  for (const p of paths) for (const id of p.ids) (byPerson.get(id) || byPerson.set(id, []).get(id)).push(p);
  const pathEls = new Map([...app.querySelectorAll('.ft-lines path[data-f]')].map((el) => [el.dataset.f, el]));
  const cardEls = new Map([...app.querySelectorAll('.ftcard')].map((el) => [el.dataset.id, el]));
  // The page's hovering class dims everything else, which restyles the whole tree: it is set when
  // the pointer comes onto a card and taken off when it has left them all (not on every card in
  // between, nor in the gaps between neighbouring cards).
  let lit = [], litId = null, leaving = 0;
  const unlight = () => { for (const el of lit) el.classList.remove('hl'); lit = []; litId = null; litLine.removeAttribute('d'); };
  const clear = () => { clearTimeout(leaving); leaving = 0; unlight(); page.classList.remove('hovering'); };
  // (dragging the tree along keeps them, so the line can be followed off the screen)
  const clearSoon = () => { clearTimeout(leaving); if (vp.dataset.dragged === '1') return; leaving = setTimeout(clear, 120); };
  const light = (id) => {
    clearTimeout(leaving); leaving = 0;
    if (id === litId) return;          // still the same person (the pointer moved onto the photo or name)
    unlight();
    litId = id;
    for (const p of byPerson.get(id) || []) {
      const el = pathEls.get(p.id); if (el) { el.classList.add('hl'); lit.push(el); }
      for (const pid of p.ids) { const c = cardEls.get(pid); if (c) { c.classList.add('hl'); lit.push(c); } }
    }
    const line = lineOf(id);
    litLine.setAttribute('d', lineage(paths, line));
    for (const aid of line) { const c = cardEls.get(aid); if (c && !c.classList.contains('hl')) { c.classList.add('hl'); lit.push(c); } }
    if (!page.classList.contains('hovering')) page.classList.add('hovering');
  };
  const cards = app.querySelector('.tree-cards');
  cards.addEventListener('pointerover', (e) => { const a = e.target.closest('.ftcard'); if (a && vp.dataset.dragged !== '1') light(a.dataset.id); });
  cards.addEventListener('pointerout', (e) => { if (!e.relatedTarget?.closest?.('.ftcard')) clearSoon(); });
  cards.addEventListener('focusin', (e) => { const a = e.target.closest('.ftcard'); if (a) light(a.dataset.id); });
  cards.addEventListener('focusout', (e) => { if (!e.relatedTarget?.closest?.('.ftcard')) clear(); });
  cards.addEventListener('click', (e) => { if (vp.dataset.dragged === '1') e.preventDefault(); });

  // find a person
  app.querySelector('.ft-find').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = app.querySelector('#ft-q').value.trim();
    const hit = q && D.search(q, 1)[0];
    const n = hit && nodes.find((x) => x.p.id === hit.id);
    if (!n) { app.querySelector('#ft-q').setCustomValidity(t('No one by that name')); app.querySelector('#ft-q').reportValidity(); return; }
    app.querySelector('#ft-q').setCustomValidity('');
    pz.centerOn(n.x + ox, n.y + oy, 1);
    const el = cardEls.get(n.p.id);
    light(n.p.id);
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  });
  const q = app.querySelector('#ft-q');
  q.addEventListener('input', (e) => e.target.setCustomValidity(''));
  // back on the page: nothing left lit from the last visit, an empty search
  const reset = () => { clear(); q.value = ''; q.setCustomValidity(''); };
  return { section: page, reset };
}
