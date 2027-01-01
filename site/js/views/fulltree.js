// The whole tree at once: every person in a row for their generation, couples side
// by side, children under their parents. Pan and zoom like the tree chart.

import { html, raw, plural, t } from '../util.js';
import * as D from '../data.js';
import { setupPanZoom, divorceMarks, divorceKey } from './tree.js';
import { endedBy } from '../days.js';
import { toTiles, tileStyle, tileView } from '../tiles.js';
import { isDirect, directLine, lineOf } from '../history.js';

export const W = 100, H = 108;
const GX = 10, GY = 80, UNIT_GAP = 22, SGAP = 10;
const SLOT = W + GX;
const arr = (x) => (Array.isArray(x) ? x : []);
const birthYear = (p) => D.birthEvent(p)?.date?.year ?? null;

let cached = null;

function computeLayout() {
  if (cached?.version !== D.version()) cached = { ...layoutOf({ ...D, root: D.rootId() }), version: D.version() };
  return cached;
}

/**
 * Places for the people of a tree: { nodes, paths, marks, labels, minX, gens }. `G` is the tree, asked as data.js is: root (a
 * person's id), person, allPeople, allFamilies, parentFamilies, spouseFamilies and spouseIn. So a part of the tree, or
 * one with people who are not in it yet, is drawn like the whole (suggested-tree.js).
 * A path: { id, d, ids, couple, to }; couple: the line between the parents, to: child -> the line from the parents to that child alone.
 * A mark: { x, y, divorce }, on the middle of the line of a couple who divorced (tree.js divorceMarks).
 */
export function layoutOf(G) {
  const rootId = G.root;

  // ----- generation of every person, by walking out from the root -----
  const gen = new Map([[rootId, 0]]);
  const found = [rootId];
  for (let qi = 0; qi < found.length; qi++) {
    const id = found[qi], p = G.person(id), g = gen.get(id);
    const nb = [];
    for (const f of G.spouseFamilies(p)) {
      const s = G.spouseIn(f, p); if (s) nb.push([s.id, g]);
      for (const c of arr(f.children)) nb.push([c, g + 1]);
    }
    for (const f of G.parentFamilies(p)) {
      for (const pid of [f.husband, f.wife]) if (pid) nb.push([pid, g - 1]);
      for (const c of arr(f.children)) nb.push([c, g]);
    }
    for (const [n, ng] of nb) if (G.person(n) && !gen.has(n)) { gen.set(n, ng); found.push(n); }
  }
  // anyone not connected to the root: place by birth year next to the closest generation
  const loose = G.allPeople().filter((p) => !gen.has(p.id));
  if (loose.length) {
    const med = new Map();
    for (const [id, g] of gen) { const y = birthYear(G.person(id)); if (y) (med.get(g) || med.set(g, []).get(g)).push(y); }
    const genYears = [...med].map(([g, ys]) => [g, ys.sort((a, b) => a - b)[ys.length >> 1]]);
    for (const p of loose) {
      const y = birthYear(p) ?? 1900;
      const best = genYears.reduce((b, c) => (Math.abs(c[1] - y) < Math.abs(b[1] - y) ? c : b), genYears[0] || [0, y]);
      gen.set(p.id, best[0]); found.push(p.id);
    }
  }
  const order = new Map(found.map((id, i) => [id, i]));

  // ----- stacks: unmarried, childless siblings go in a column under their parents -----
  const stackOf = new Map();
  for (const f of G.allFamilies()) {
    const kids = arr(f.children).filter((c) => G.person(c) && !arr(G.person(c).spouseIn).length && !stackOf.has(c));
    const g = gen.get(kids[0]);
    const same = kids.filter((c) => gen.get(c) === g);
    if (same.length < 2) continue;
    same.sort((a, b) => (birthYear(G.person(a)) ?? 9999) - (birthYear(G.person(b)) ?? 9999));
    const st = { members: same };
    for (const c of same) stackOf.set(c, st);
  }

  // ----- units: a person and their spouses in the same generation, or a stack -----
  const spousesOf = (id) => G.spouseFamilies(G.person(id)).map((f) => G.spouseIn(f, G.person(id))).filter((s) => s && gen.get(s.id) === gen.get(id)).map((s) => s.id);
  const unitOf = new Map();
  const units = [];
  for (const id of found) {
    if (unitOf.has(id)) continue;
    if (stackOf.has(id)) {
      const ms = stackOf.get(id).members;
      const cols = ms.length > 4 ? 2 : 1, rowsN = Math.ceil(ms.length / cols);
      const u = { members: ms, g: gen.get(id), x: 0, stack: { cols, rowsN } };
      u.width = cols * SLOT - GX; u.height = rowsN * H + (rowsN - 1) * SGAP;
      u.minBirth = Math.min(...ms.map((m) => birthYear(G.person(m)) ?? 9999));
      u.seq = Math.min(...ms.map((m) => order.get(m)));
      for (const m of ms) unitOf.set(m, u);
      units.push(u);
      continue;
    }
    const comp = []; const st = [id]; const seen = new Set([id]);
    while (st.length) { const x = st.pop(); comp.push(x); for (const s of spousesOf(x)) if (!seen.has(s)) { seen.add(s); st.push(s); } }
    const u = { members: orderMembers(comp, spousesOf, G), g: gen.get(id), x: 0 };
    u.width = u.members.length * SLOT - GX; u.height = H;
    u.minBirth = Math.min(...u.members.map((m) => birthYear(G.person(m)) ?? 9999));
    u.seq = Math.min(...u.members.map((m) => order.get(m)));
    for (const m of u.members) unitOf.set(m, u);
    units.push(u);
  }
  // centre of a member relative to its unit's left edge, and its row within a stack
  const offX = (u, id) => { const i = u.members.indexOf(id); return (u.stack ? Math.floor(i / u.stack.rowsN) : i) * SLOT + W / 2; };
  const offRow = (u, id) => (u.stack ? u.members.indexOf(id) % u.stack.rowsN : 0);
  const cx = (id) => { const u = unitOf.get(id); return u.x + offX(u, id); };

  // links between units in neighbouring rows
  for (const u of units) {
    u.up = []; u.down = [];
    for (const m of u.members) {
      const p = G.person(m);
      for (const f of G.parentFamilies(p)) {
        const ps = [f.husband, f.wife].filter((x) => unitOf.get(x)?.g === u.g - 1);
        if (ps.length) u.up.push({ member: m, parents: ps });
      }
      for (const f of G.spouseFamilies(p)) {
        if (f.husband && f.wife && m !== (unitOf.get(f.husband) === u ? f.husband : f.wife)) continue; // count each family once per unit
        const kids = arr(f.children).filter((c) => unitOf.get(c)?.g === u.g + 1);
        const ps = [f.husband, f.wife].filter((x) => unitOf.get(x) === u);
        if (kids.length) u.down.push({ parents: ps, kids });
      }
    }
  }

  // ----- rows and ordering (barycentre sweeps) -----
  const gens = [...new Set(units.map((u) => u.g))].sort((a, b) => a - b);
  const rows = new Map(gens.map((g) => [g, units.filter((u) => u.g === g).sort((a, b) => a.seq - b.seq)]));
  const pack = (row) => { let x = 0; for (const u of row) { u.x = x; x += u.width + UNIT_GAP; } };
  for (const row of rows.values()) pack(row);
  const bary = (u, dir) => {
    const xs = [];
    if (dir === 'up') for (const l of u.up) for (const p of l.parents) xs.push(cx(p) - offX(u, l.member) + u.width / 2);
    else for (const l of u.down) for (const k of l.kids) xs.push(cx(k));
    return xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null;
  };
  const sortRow = (g, dir) => {
    const row = rows.get(g);
    const keyed = row.map((u) => ({ u, b: bary(u, dir) ?? u.x + u.width / 2 }));
    keyed.sort((a, b) => a.b - b.b || a.u.minBirth - b.u.minBirth);
    rows.set(g, keyed.map((k) => k.u));
    pack(rows.get(g));
  };
  for (let it = 0; it < 6; it++) {
    for (const g of gens.slice(1)) sortRow(g, 'up');
    for (const g of gens.slice(0, -1).reverse()) sortRow(g, 'down');
  }
  for (const g of gens.slice(1)) sortRow(g, 'up');

  // ----- x positions: pull each unit toward its parents / children, keep order -----
  const desired = (u, dir) => {
    const ds = [];
    if (dir !== 'down') for (const l of u.up) {
      const pc = l.parents.reduce((s, p) => s + cx(p), 0) / l.parents.length;
      ds.push(pc - offX(u, l.member));
    }
    if (dir !== 'up') for (const l of u.down) {
      const kc = l.kids.reduce((s, k) => s + cx(k), 0) / l.kids.length;
      const anchor = l.parents.reduce((s, p) => s + offX(u, p), 0) / l.parents.length;
      ds.push(kc - anchor);
    }
    return ds.length ? { d: ds.reduce((s, v) => s + v, 0) / ds.length, w: ds.length } : { d: u.x, w: 0.05 };
  };
  const placeRow = (row, dir) => {
    const blocks = [];
    for (const u of row) {
      const { d, w } = desired(u, dir);
      let b = { items: [{ u, d, w, off: 0 }], width: u.width };
      const pos = (blk) => blk.items.reduce((s, it) => s + it.w * (it.d - it.off), 0) / blk.items.reduce((s, it) => s + it.w, 0);
      b.pos = pos(b);
      while (blocks.length) {
        const prev = blocks[blocks.length - 1];
        if (prev.pos + prev.width + UNIT_GAP <= b.pos) break;
        blocks.pop();
        const shift = prev.width + UNIT_GAP;
        b = { items: [...prev.items, ...b.items.map((it) => ({ ...it, off: it.off + shift }))], width: shift + b.width };
        b.pos = pos(b);
      }
      blocks.push(b);
    }
    for (const b of blocks) for (const it of b.items) it.u.x = b.pos + it.off;
  };
  // Start from the widest generation packed tight, then place the rows above it over
  // their children and the rows below it under their parents. One pass outward only:
  // iterating up and down lets small offsets feed on each other and spread the tree.
  const rowWidth = (g) => rows.get(g).reduce((s, u) => s + u.width + UNIT_GAP, 0);
  const anchor = gens.reduce((best, g) => (rowWidth(g) > rowWidth(best) ? g : best), gens[0]);
  const ai = gens.indexOf(anchor);
  pack(rows.get(anchor));
  for (let i = ai - 1; i >= 0; i--) placeRow(rows.get(gens[i]), 'down');
  for (let i = ai + 1; i < gens.length; i++) placeRow(rows.get(gens[i]), 'up');

  // ----- nodes and lines -----
  // rows are as tall as their tallest stack
  const rowTop = new Map(); const rowH = new Map();
  let yAcc = 0;
  for (const g of gens) { const h = Math.max(H, ...rows.get(g).map((u) => u.height)); rowTop.set(g, yAcc); rowH.set(g, h); yAcc += h + GY; }
  const yOf = (g) => rowTop.get(g) + H / 2;
  const nodes = [];
  for (const u of units) for (const m of u.members) {
    nodes.push({ p: G.person(m), x: u.x + offX(u, m), y: yOf(u.g) + offRow(u, m) * (H + SGAP), g: u.g, stacked: Boolean(u.stack) });
  }
  const pos = new Map(nodes.map((n) => [n.p.id, n]));
  const paths = [], marks = [];
  G.allFamilies().forEach((f, fi) => {
    const ps = [f.husband, f.wife].map((id) => pos.get(id)).filter(Boolean);
    const kids = arr(f.children).map((id) => pos.get(id)).filter(Boolean);
    let d = '', couple = '';
    let ax, ay;
    const to = new Map();   // child -> the line from the parents to that child alone
    if (ps.length === 2 && ps[0].y === ps[1].y && Math.abs(ps[0].x - ps[1].x) <= SLOT + 1) {
      const [l, r] = ps[0].x < ps[1].x ? ps : [ps[1], ps[0]];
      d += `M${l.x + W / 2} ${l.y}H${r.x - W / 2}`;
      ax = (l.x + r.x) / 2; ay = l.y;
    } else if (ps.length) {
      const lowest = ps.reduce((a, b) => (b.y > a.y ? b : a));
      ax = ps.reduce((s, p) => s + p.x, 0) / ps.length; ay = lowest.y + H / 2;
      if (ps.length === 2) for (const p of ps) d += `M${p.x} ${p.y + H / 2}V${ay + 8}`;
      if (ps.length === 2) { d += `M${Math.min(ps[0].x, ps[1].x)} ${ay + 8}H${Math.max(ps[0].x, ps[1].x)}`; ay += 8; }
    }
    couple = d;
    if (ps.length === 2 && endedBy(f)) marks.push({ x: ax, y: ay, divorce: endedBy(f) });
    if (kids.length && ax != null) {
      const top = Math.min(...kids.map((k) => k.y - H / 2));
      const busY = Math.max(ay + 10, top - GY / 2 + ((fi % 3) - 1) * 7);
      const lo = Math.min(ax, ...kids.map((k) => k.x)), hi = Math.max(ax, ...kids.map((k) => k.x));
      d += `M${ax} ${ay}V${busY}`;
      if (hi - lo > 0.5) d += `M${lo} ${busY}H${hi}`;
      const spines = new Map();
      for (const k of kids) {
        if (!k.stacked) { d += `M${k.x} ${busY}V${k.y - H / 2}`; to.set(k.p.id, `${couple}M${ax} ${ay}V${busY}H${k.x}V${k.y - H / 2}`); continue; }
        const sx = k.x - W / 2 - 7;
        to.set(k.p.id, `${couple}M${ax} ${ay}V${busY}H${sx}V${k.y}H${k.x - W / 2}`);
        const sp = spines.get(sx) || { top: k.y, bottom: k.y }; sp.bottom = Math.max(sp.bottom, k.y); spines.set(sx, sp);
        d += `M${sx} ${k.y}H${k.x - W / 2}`;
      }
      for (const [sx, sp] of spines) {
        d += `M${Math.min(sx, lo)} ${busY}H${Math.max(sx, hi)}M${sx} ${busY}V${sp.bottom}`;
      }
    }
    if (d) paths.push({ id: f.id, d, ids: [f.husband, f.wife, ...arr(f.children)].filter(Boolean), couple, to });
  });

  // row labels (their words are put in when the page is drawn, in the site's language)
  const minX = Math.min(...nodes.map((n) => n.x)) - W / 2;
  const labels = gens.map((g) => {
    const ys = nodes.filter((n) => n.g === g && !D.isPrivate(n.p)).map((n) => birthYear(n.p)).filter(Boolean).sort((a, b) => a - b);
    const years = ys.length >= 2 ? [ys[Math.floor(ys.length * 0.1)], ys[Math.ceil(ys.length * 0.9) - 1]] : ys.length ? [ys[0]] : [];
    return { g, y: yOf(g), h: rowH.get(g), years, count: nodes.filter((n) => n.g === g).length };
  });

  return { nodes, paths, marks, labels, minX, gens };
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

function orderMembers(ids, spousesOf, G) {
  if (ids.length === 1) return ids;
  const P = ids.map(G.person);
  if (ids.length === 2) return P[0].sex === 'F' && P[1].sex === 'M' ? [ids[1], ids[0]] : ids;
  const set = new Set(ids);
  const deg = (id) => spousesOf(id).filter((s) => set.has(s)).length;
  const hub = [...ids].sort((a, b) => deg(b) - deg(a))[0];
  const sp = spousesOf(hub).filter((s) => set.has(s));
  const out = [sp[0], hub, ...sp.slice(1)];
  for (const id of ids) if (!out.includes(id)) out.push(id);
  return out;
}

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
  const LABEL_W = 60;
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const left = minX - LABEL_W - 40, right = Math.max(...xs) + W / 2 + 60;
  const top = Math.min(...ys) - H / 2 - 50, bottom = Math.max(...ys) + H / 2 + 50;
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
      <div class="ft-gens" aria-hidden="true">${labels.map((l) => html`<div class="ft-label" data-y="${l.y - H / 2}" data-h="${l.h}">
      <strong>${genName(l.g)}</strong><span>${[bornText(l.years), plural(l.count, 'person', 'people')].filter(Boolean).join(' · ')}</span></div>`)}</div>
      <div class="tree-canvas" style="width:${cw}px;height:${ch}px">
        <div class="ft-rows" style="transform:translate(${ox}px,${oy}px)">${labels.map((l) => html`
          <div class="ft-row" style="top:${l.y - H / 2 - GY / 2 + 4}px;left:${minX - LABEL_W}px;width:${right - minX + LABEL_W - 40}px;height:${l.h + GY - 8}px"></div>`)}</div>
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
  const genEls = [...app.querySelectorAll('.ft-gens .ft-label')].map((el) => ({ el, y: Number(el.dataset.y), h: Number(el.dataset.h), tiny: null, height: {} }));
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
    start: rootNode ? { ...home, k: 0.8 } : 'fit', minK: 0.03, fitPadLeft: 190,
    onZoom: (k, tx, ty) => {
      showTiles(k, tx, ty);
      const far = k < 0.45;
      if (far !== wasFar) { page.classList.toggle('far', far); wasFar = far; }
      // the lines of ancestors stay thick enough to follow with the whole tree on the screen
      const w = Math.max(3.2, Math.round(2 / k));
      if (w !== lineW) { lineW = w; for (const el of lineEls) el.style.strokeWidth = w; }
      // keep the generation labels beside their rows, at a readable size
      let below = -1e9;
      for (const g of genEls) {
        const top = ty + (g.y + oy) * k, h = g.h * k;
        const tiny = h < 40, lh = labelHeight(g, tiny);
        if (tiny !== g.tiny) { g.el.classList.toggle('tiny', tiny); g.tiny = tiny; }
        const y = Math.round(Math.min(Math.max(top, 6), top + h - lh));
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
