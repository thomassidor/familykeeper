// Image cloud: browse the family's history visually. Each person with photos (and every
// direct ancestor) is a cluster: their portrait in the middle, photos and key events
// around it. Clusters drift left to right through time, the father's side above and
// the mother's side below, with lines for family ties. Bigger means more significant.

import { html, raw, plural, t, th } from '../util.js';
import * as D from '../data.js';
import { openLightbox } from '../lightbox.js';
import { setupPanZoom } from './tree.js';
import * as Hs from '../history.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const state = { direct: localStorage.getItem('cloud.direct') === '1' };
let cache = new Map(), cacheVersion = null;

function build(directOnly) {
  if (cacheVersion !== D.version()) { cache = new Map(); cacheVersion = D.version(); }
  if (cache.has(directOnly)) return cache.get(directOnly);
  const photos = Hs.collectPhotos();
  const events = Hs.collectEvents();

  // ----- who gets a cluster -----
  const photosBy = new Map();
  for (const ph of photos) (photosBy.get(ph.owner.id) || photosBy.set(ph.owner.id, []).get(ph.owner.id)).push(ph);
  const isMember = (p) => p && !D.isPrivate(p) && (photosBy.has(p.id) || Hs.isDirect(p.id)) && (!directOnly || Hs.isDirect(p.id));
  const members = D.allPeople().filter(isMember);
  const memberSet = new Set(members.map((p) => p.id));
  // photos of people who are not shown go to the first tagged person who is
  for (const [owner, list] of [...photosBy]) {
    if (memberSet.has(owner)) continue;
    for (const ph of list) {
      const alt = ph.people.find((id) => memberSet.has(id));
      if (alt) (photosBy.get(alt) || photosBy.set(alt, []).get(alt)).push(ph);
    }
    photosBy.delete(owner);
  }
  const eventsBy = new Map();
  for (const e of events) {
    if (e.weight < 2) continue;
    const id = e.people.find((x) => memberSet.has(x));
    if (id) (eventsBy.get(id) || eventsBy.set(id, []).get(id)).push(e);
  }

  // ----- each cluster: portrait in the middle, items spiralling out -----
  const clusters = members.map((p) => {
    // the portrait in the middle is the primary photo: don't repeat it around the edge
    const face = D.primaryPhoto(p);
    const phs = (photosBy.get(p.id) || []).filter((ph) => ph.m !== face || ph.people.length > 1).sort((a, b) => b.weight - a.weight);
    const evs = (eventsBy.get(p.id) || []).sort((a, b) => b.weight - a.weight).slice(0, 6);
    const direct = Hs.isDirect(p.id);
    const findings = arr(p.research?.findings).length;
    const sig = 1 + (direct ? 1.2 : 0) + Math.min(1.5, phs.length * 0.15) + Math.min(1, findings * 0.05) + (p.id === D.rootId() ? 1 : 0);
    const portrait = Math.round(46 + sig * 24);
    const items = [
      ...phs.map((ph) => ({ kind: 'photo', ph, s: Math.round(Math.min(220, 60 + (ph.weight - 1) * 34)) })),
      ...evs.map((e) => ({ kind: 'event', e, s: Math.round(Math.min(124, 22 + e.weight * 12)) })),
    ].sort((a, b) => b.s - a.s);
    const placed = [{ x: 0, y: 0, r: portrait / 2 + 18 }]; // room for the name under the portrait
    for (const it of items) {
      const r = it.kind === 'photo' ? it.s * 0.62 : it.s / 2;
      for (let t = 0; t < 4000; t++) {
        const ang = t * 0.5, rad = portrait / 2 + r + 4 + t * 1.1;
        const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad * 0.85;
        if (placed.every((q) => Math.hypot(q.x - x, q.y - y) >= q.r + r + 5)) { it.x = x; it.y = y; placed.push({ x, y, r }); break; }
      }
    }
    const radius = Math.max(...placed.map((q) => Math.hypot(q.x, q.y) + q.r)) + 6;
    const by = D.birthEvent(p)?.date?.year;
    const yrs = [...phs.filter((ph) => ph.estimated !== 'lifetime').map((ph) => ph.yf), ...evs.map((e) => e.yf)];
    const year = by ? by + 20 : yrs.length ? yrs.reduce((s, v) => s + v, 0) / yrs.length : 1900;
    return { p, items, portrait, radius, year, direct, side: Hs.sideOf(p.id), photoCount: phs.length + (face ? 1 : 0) };
  });
  const idx = new Map(clusters.map((c, i) => [c.p.id, i]));

  // ----- ties between clusters: nearest clusters through the family graph -----
  const links = [];
  const linkSet = new Set();
  const neighbours = (p) => {
    const out = [];
    for (const f of D.parentFamilies(p)) for (const id of [f.husband, f.wife]) if (id) out.push([id, 'parent']);
    for (const f of D.spouseFamilies(p)) {
      const s = D.spouseIn(f, p); if (s) out.push([s.id, 'spouse']);
      for (const c of arr(f.children)) out.push([c, 'child']);
    }
    return out;
  };
  for (const c of clusters) {
    const seen = new Set([c.p.id]);
    let frontier = [[c.p.id, null]];
    for (let depth = 1; depth <= 3 && frontier.length; depth++) {
      const next = [];
      for (const [id, first] of frontier) {
        for (const [n, rel] of neighbours(D.person(id))) {
          if (seen.has(n) || !D.person(n)) continue;
          seen.add(n);
          if (idx.has(n)) {
            const key = [c.p.id, n].sort().join('|');
            if (!linkSet.has(key)) { linkSet.add(key); links.push({ a: idx.get(c.p.id), b: idx.get(n), rel: first || rel, depth }); }
          } else next.push([n, first || rel]);
        }
      }
      frontier = next;
    }
  }

  const hasNear = new Set();
  for (const l of links) if (l.depth === 1) { hasNear.add(l.a); hasNear.add(l.b); }
  const kept = links.filter((l) => l.depth === 1 || !hasNear.has(l.a) || !hasNear.has(l.b));
  links.length = 0; links.push(...kept);

  // ----- force layout -----
  const scale = Hs.makeTimeScale(clusters.map((c) => c.year), { start: Math.floor(Math.min(...clusters.map((c) => c.year))) - 5, end: Hs.NOW_YEAR, base: 46, empty: 0.2 });
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const nodes = clusters.map((c) => ({ c, x: scale.x(c.year), y: c.side * 500 + (rnd() - 0.5) * 400, vx: 0, vy: 0, tx: scale.x(c.year), ty: c.side * 500 }));
  const TICKS = 500;
  // the grid for separate(): cells about as big as two clusters of the usual size
  const radii = nodes.map((n) => n.c.radius).sort((a, b) => a - b);
  const grid = { maxR: radii.at(-1) || 1, cell: 2 * (radii[radii.length >> 1] || 1) + 22 };
  for (let tick = 0; tick < TICKS; tick++) {
    const alpha = 1 - tick / TICKS;
    // time pulls hard on x (older to the left); the family side pulls gently on y
    for (const n of nodes) { n.vx += (n.tx - n.x) * (0.03 + 0.05 * alpha); n.vy += (n.ty - n.y) * 0.004 * alpha; }
    for (const l of links) {
      const a = nodes[l.a], b = nodes[l.b];
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const want = a.c.radius + b.c.radius + 40 * l.depth;
      const f = ((d - want) / d) * 0.03 * alpha / l.depth;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const n of nodes) { n.x += n.vx; n.y += n.vy; n.vx *= 0.55; n.vy *= 0.55; }
    for (let pass = 0; pass < 2; pass++) separate(nodes, grid);
  }

  const minX = Math.min(...nodes.map((n) => n.x - n.c.radius)) - 80, maxX = Math.max(...nodes.map((n) => n.x + n.c.radius)) + 80;
  const minY = Math.min(...nodes.map((n) => n.y - n.c.radius)) - 90, maxY = Math.max(...nodes.map((n) => n.y + n.c.radius)) + 60;
  // time guides: label the years that sit under the clusters
  const guides = [];
  let last = -1e9;
  for (let y = Math.ceil(scale.start / 10) * 10; y <= scale.end; y += 10) {
    const x = scale.x(y);
    const step = y % 100 === 0 ? 0 : y % 50 === 0 ? 120 : y % 25 === 0 ? 240 : 360;
    if (x - last >= step && x - last >= 300) { guides.push({ x, y }); last = x; }
  }
  const out = { nodes, links, guides, box: { minX, maxX, minY, maxY }, photos: photos.length };
  cache.set(directOnly, out);
  return out;
}

/**
 * Push overlapping clusters apart, mostly up and down so the left-to-right time order survives.
 * Clusters are put in a grid; each is compared only with those in the cells within reach of an
 * overlap (its radius + the largest radius), in the same order as comparing every pair (i < j): the
 * same result as comparing them all, but for a pair brought together by the pushes within this
 * pass, which the next pass sees.
 */
function separate(nodes, grid) {
  const n = nodes.length;
  // a few hundred clusters are quicker compared pair by pair than through the grid (whose cells a
  // large cluster must look through many of); the grid pays off past that
  if (n < GRID_FROM) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) push(nodes, i, j);
    return;
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of nodes) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  // never more cells than a few per cluster, however far apart they have drifted
  const cell = Math.max(grid.cell, Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / (4 * n + 64)));
  const W = Math.floor((x1 - x0) / cell) + 1, H = Math.floor((y1 - y0) / cell) + 1;
  // the clusters by cell (a counting sort, so each cell lists its clusters in index order)
  const cellOf = new Int32Array(n), start = new Int32Array(W * H + 1), items = new Int32Array(n);
  for (let i = 0; i < n; i++) { const c = Math.floor((nodes[i].x - x0) / cell) * H + Math.floor((nodes[i].y - y0) / cell); cellOf[i] = c; start[c + 1]++; }
  for (let c = 0; c < W * H; c++) start[c + 1] += start[c];
  const fill = start.slice(0, W * H);
  for (let i = 0; i < n; i++) items[fill[cellOf[i]]++] = i;
  const near = [];
  for (let i = 0; i < n; i++) {
    near.length = 0;
    const reach = Math.ceil((nodes[i].c.radius + grid.maxR + 22) / cell);
    const gx = Math.floor(cellOf[i] / H), gy = cellOf[i] % H;
    for (let x = Math.max(0, gx - reach); x <= Math.min(W - 1, gx + reach); x++) {
      for (let y = Math.max(0, gy - reach); y <= Math.min(H - 1, gy + reach); y++) {
        const c = x * H + y;
        for (let k = start[c]; k < start[c + 1]; k++) if (items[k] > i) near.push(items[k]);
      }
    }
    near.sort((a, b) => a - b);
    for (const j of near) push(nodes, i, j);
  }
}
const GRID_FROM = 400;
/** Clusters i and j (i < j) moved apart when they overlap. */
function push(nodes, i, j) {
  const a = nodes[i], b = nodes[j];
  const dx = b.x - a.x, dy = b.y - a.y;
  const min = a.c.radius + b.c.radius + 22;
  if (dx > min || dx < -min || dy > min || dy < -min) return;
  const d = Math.hypot(dx, dy) || 0.01;
  if (d < min) {
    const p = (min - d) / d / 2;
    const py = Math.abs(dy) < 1 ? (i % 2 ? 1 : -1) * min * 0.02 : 0;
    a.x -= dx * p * 0.35; b.x += dx * p * 0.35;
    a.y -= dy * p * 1.3 + py; b.y += dy * p * 1.3 + py;
  }
}

// Photos start as the small copy; a photo shown bigger on screen than that is made for (zoomed in)
// is changed to the medium one (see renderCloud). Seen from far out, photos are not shown at all.
const small = (m) => D.thumbUrl(m, 'sm');

function clusterHtml(n, i) {
  const c = n.c, p = c.p;
  const ph = D.primaryPhoto(p);
  const sex = p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u';
  return html`<div class="cl-cluster${c.direct ? ' direct' : ''}" data-i="${i}" style="left:${Math.round(n.x)}px;top:${Math.round(n.y)}px">
    <span class="cl-halo" style="width:${c.radius * 2}px;height:${c.radius * 2}px"></span>
    ${c.items.map((it, j) => it.kind === 'photo'
      ? html`<button type="button" class="cl-photo${it.ph.direct ? ' direct' : ''}${it.ph.record ? ' record' : ''}${it.ph.range ? ` est est-${it.ph.estimated}` : ''}" data-j="${j}" style="left:${Math.round(it.x - it.s / 2)}px;top:${Math.round(it.y - it.s / 2)}px;width:${it.s}px;height:${it.s}px"
          title="${D.displayName(it.ph.owner)}${it.ph.takenRaw ? ` · ${it.ph.takenRaw}${it.ph.range ? ` ${t('(estimated, not confirmed)')}` : ''}` : ''}"><img src="${small(it.ph.m)}" data-s="${it.s}" alt="${t('Photo of {name}', { name: D.displayName(it.ph.owner) })}" loading="lazy" decoding="async">${it.ph.range && it.s >= 44 ? html`<span class="est-corner" aria-hidden="true">≈</span>` : ''}</button>`
      : html`<a class="cl-event cat-${it.e.cat}${it.e.research ? ' res' : ''}" href="${it.e.href}" style="left:${Math.round(it.x - it.s / 2)}px;top:${Math.round(it.y - it.s / 2)}px;width:${it.s}px;height:${it.s}px;font-size:${(it.s / 64).toFixed(2)}rem" title="${Hs.eventText(it.e)}">
          <span class="cl-ev-icon" aria-hidden="true">${it.e.icon}</span><span class="cl-ev-label">${t(it.e.label)}</span><span class="cl-ev-year">${it.e.date.year}</span></a>`)}
    <a class="cl-person sex-${sex}" href="#/person/${encodeURIComponent(p.id)}" style="width:${c.portrait}px;height:${c.portrait}px;left:${-c.portrait / 2}px;top:${-c.portrait / 2}px">
      ${ph ? html`<img src="${D.portraitUrl(p, ph, 'sm')}" data-s="${c.portrait}" alt="" loading="lazy" decoding="async">` : html`<img src="${D.silhouette(p)}" alt="" loading="lazy" decoding="async">`}
      <span class="cl-name">${D.displayName(p)}<span>${D.lifeYears(p)}</span></span></a>
  </div>`;
}

export function renderCloud(app) {
  const data = build(state.direct);
  const { nodes, links, guides, box } = data;
  const ox = -box.minX, oy = -box.minY, cw = box.maxX - box.minX, ch = box.maxY - box.minY;
  const photoCount = nodes.reduce((s, n) => s + n.c.photoCount, 0);
  const curve = (a, b) => {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    return `M${Math.round(a.x)} ${Math.round(a.y)}Q${Math.round(mx - dy * 0.15)} ${Math.round(my + dx * 0.15)} ${Math.round(b.x)} ${Math.round(b.y)}`;
  };

  app.innerHTML = String(html`
  <section class="tree-page cloud-page" aria-labelledby="cl-title">
    <div class="tree-toolbar">
      <div class="tree-title">
        <h1 id="cl-title" tabindex="-1">${t('Image cloud')}</h1>
        <span class="muted">${plural(nodes.length, 'person', 'people')} · ${plural(photoCount, 'photo')}</span>
      </div>
      <div class="tree-controls">
        <span class="cl-legend muted">${th('{father} above, {mother} below · older to the left · bigger = more significant', { father: html`<span class="cl-key side-up">${t("Father's side")}</span>`, mother: html`<span class="cl-key side-down">${t("mother's side")}</span>` })}</span>
        <label class="check"><input type="checkbox" id="cl-direct" ${state.direct ? raw('checked') : ''}> ${t('Direct line only')}</label>
        <span class="zoom-btns" role="group" aria-label="${t('Zoom')}">
          <button type="button" class="btn btn-icon" data-zoom="out" aria-label="${t('Zoom out')}">−</button>
          <button type="button" class="btn btn-icon" data-zoom="fit" aria-label="${t('Show everything')}">⤢</button>
          <button type="button" class="btn btn-icon" data-zoom="in" aria-label="${t('Zoom in')}">+</button>
        </span>
      </div>
    </div>
    <div class="tree-viewport cloud-viewport" tabindex="0" aria-label="${t('Image cloud. Drag or use arrow keys to pan, plus and minus to zoom.')}">
      <div class="tree-canvas" style="width:${cw}px;height:${ch}px">
        <div class="cl-guides" style="transform:translate(${ox}px,${oy}px)">${guides.map((g) => html`
          <div class="cl-guide" style="left:${g.x}px;top:${box.minY}px;height:${ch}px"><span>${g.y}</span><span class="bottom">${g.y}</span></div>`)}</div>
        <svg class="cl-links" width="${cw}" height="${ch}" aria-hidden="true"><g transform="translate(${ox} ${oy})">
          ${links.map((l, i) => html`<path data-a="${l.a}" data-b="${l.b}" class="rel-${l.rel} depth-${l.depth}" d="${curve(nodes[l.a], nodes[l.b])}"/>`)}
        </g></svg>
        <div class="cl-clusters" style="transform:translate(${ox}px,${oy}px)">${nodes.map(clusterHtml)}</div>
      </div>
    </div>
    <p class="tree-hint muted">${t('Scroll to zoom, drag to move. Click a photo to view it, a portrait to open the profile, a bubble to see the event.')}</p>
  </section>`);

  const vp = app.querySelector('.tree-viewport');
  const page = app.querySelector('.cloud-page');
  // the photos still showing the small copy, biggest first: zooming in changes those that have grown
  // past it on screen to the medium copy (each only once; zooming out again keeps what is loaded)
  const photoOf = new Map();
  for (const n of nodes) {
    const face = D.primaryPhoto(n.c.p);
    for (const it of n.c.items) if (it.kind === 'photo') photoOf.set(it, it.ph.m);
    if (face) photoOf.set(n.c, face);
  }
  const smallImgs = [...app.querySelectorAll('.cl-clusters img[data-s]')].map((img) => {
    const cl = nodes[+img.closest('.cl-cluster').dataset.i].c;
    const b = img.closest('.cl-photo');
    const m = b ? photoOf.get(cl.items[+b.dataset.j]) : photoOf.get(cl);
    const url = (size) => (b ? D.thumbUrl(m, size) : D.portraitUrl(cl.p, m, size));
    return { img, s: Number(img.dataset.s), m, url };
  }).filter((x) => x.m && x.url('md') !== x.url('sm')).sort((a, b) => b.s - a.s);
  const grow = (k) => {
    while (smallImgs.length && D.thumbSize(smallImgs[0].s * k) === 'md') {
      const { img, url } = smallImgs.shift();
      img.src = url('md');
    }
  };
  let wasFar = null, wasMid = null;
  // start near the person the tree starts from, close enough to see the photos; ⤢ shows everything
  const rootNode = nodes.find((n) => n.c.p.id === D.rootId());
  const home = rootNode ? { x: rootNode.x + ox, y: rootNode.y + oy } : { x: ox, y: oy };
  setupPanZoom(vp, app.querySelector('.tree-canvas'), home, { w: cw, h: ch }, {
    start: rootNode ? { ...home, k: 0.55 } : 'fit', minK: 0.04, maxK: 3,
    onZoom: (k) => {
      // far out the photos are hidden (.far, styles.css), which also keeps them from loading
      const far = k < 0.35, mid = k >= 0.35 && k < 0.7;
      if (far !== wasFar) { page.classList.toggle('far', far); wasFar = far; }
      if (mid !== wasMid) { page.classList.toggle('mid', mid); wasMid = mid; }
      if (!far) grow(k);
    },
  });

  app.querySelector('#cl-direct').addEventListener('change', (e) => {
    state.direct = e.target.checked;
    localStorage.setItem('cloud.direct', state.direct ? '1' : '0');
    renderCloud(app);
  });

  // hover a cluster: light up its ties
  const clusterEls = [...app.querySelectorAll('.cl-cluster')];
  const tiesOf = clusterEls.map(() => []);
  for (const p of app.querySelectorAll('.cl-links path')) { tiesOf[+p.dataset.a].push(p); tiesOf[+p.dataset.b].push(p); }
  // only what changes is touched: the lit cluster, its ties and the clusters at their other ends
  let lit = [], litI = null;
  const clear = () => { for (const el of lit) el.classList.remove('hl', 'near'); lit = []; litI = null; page.classList.remove('hovering'); };
  const light = (i) => {
    if (i === litI) return;            // still the same cluster
    for (const el of lit) el.classList.remove('hl', 'near');
    lit = [clusterEls[i]]; litI = i;
    clusterEls[i].classList.add('hl');
    for (const p of tiesOf[i]) {
      p.classList.add('hl'); lit.push(p);
      for (const j of [+p.dataset.a, +p.dataset.b]) if (j !== i) { clusterEls[j].classList.add('near'); lit.push(clusterEls[j]); }
    }
    page.classList.add('hovering');
  };
  const layer = app.querySelector('.cl-clusters');
  layer.addEventListener('pointerover', (e) => {
    if (vp.dataset.dragged === '1') return;
    const c = e.target.closest('.cl-cluster'); if (!c) return;
    light(+c.dataset.i);
  });
  layer.addEventListener('pointerleave', clear);
  layer.addEventListener('focusin', (e) => { const c = e.target.closest('.cl-cluster'); if (c) light(+c.dataset.i); });

  layer.addEventListener('click', (e) => {
    if (vp.dataset.dragged === '1') { e.preventDefault(); return; }
    const b = e.target.closest('.cl-photo');
    if (!b) return;
    const c = nodes[+b.closest('.cl-cluster').dataset.i].c;
    const photos = c.items.filter((it) => it.kind === 'photo');
    const items = photos.map((it) => ({ src: it.ph.src, m: it.ph.m, title: D.displayName(it.ph.owner), caption: () => String(Hs.captionFor(it.ph)), boxes: () => (it.ph.m ? D.boxesFor(it.ph.m) : []) }));
    openLightbox(items, photos.indexOf(c.items[+b.dataset.j]), b);
  });
}
