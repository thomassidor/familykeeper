// Interactive pedigree/descendant chart centred on one person.
// Ancestors above, the person with siblings (left) and spouses (right) in the
// middle row, descendants (with their spouses) below. Cards are HTML; lines are SVG.

import { html, raw, t, formatDate } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import { personPick, bindPersonPick } from '../person-pick.js';
import { endedBy } from '../days.js';
import { rounded, lanes, n1 } from '../tree-layout.js';

// card sizes and the room between them: on a phone the cards stand upright, so that twice as many fit side by side
const WIDE = { W: 176, H: 68, GX: 16, GY: 64 }, UPRIGHT = { W: 100, H: 108, GX: 12, GY: 56 };
const onPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 640px)').matches);

const stored = (k, d) => { const v = localStorage.getItem(k); return v != null && /^\d+$/.test(v) ? Number(v) : d; };
const state = {
  up: stored('tree.up', 3),
  down: stored('tree.down', 2),
  siblings: localStorage.getItem('tree.siblings') !== '0',
};

// ---------------- layout ----------------
// Coordinates are card centres. Somebody who married more than once stands between the first two they married; the line
// to a third goes under the cards. The children of each marriage are together, under their own line.
export function layout(centerId, { upright = false } = {}) {
  const { W, H, GX, GY } = upright ? UPRIGHT : WIDE, SLOT = W + GX, ROW = H + GY;
  const center = D.person(centerId);
  // lines: { pts, ended }, the points a line goes through; ended: the divorce, when it is the line of a couple who divorced
  const out = { nodes: [], lines: [] };

  const parentsOf = (p) => { const { father, mother } = D.parents(p); return [father, mother].filter(Boolean); };
  const famsOf = (p) => D.spouseFamilies(p).map((f) => ({ f, spouse: D.spouseIn(f, p), kids: D.childrenOf(f) }));

  // From a point between or under the parents to each child, turning halfway between the rows (`turn` off it).
  function connect(col, fromX, fromY, childXs, yBot, turn = 0) {
    const busY = yBot - H / 2 - GY / 2 - turn;
    for (const cx of childXs) col.lines.push({ pts: [[fromX, fromY], [fromX, busY], [cx, busY], [cx, yBot - H / 2]] });
  }
  /** The line between two parents, and where the line to their children starts: [x, y]. */
  function couple(col, xs, y, family) {
    const first = xs[0], last = xs[xs.length - 1];
    if (xs.length < 2) return [first, y + H / 2];
    col.lines.push({ pts: [[first + W / 2, y], [last - W / 2, y]], ended: endedBy(family) });
    return [(first + last) / 2, y];
  }

  // ----- ancestors -----
  const wUpMemo = new Map();
  function wUp(p, g) {
    const key = `${p.id}:${g}`;
    if (wUpMemo.has(key)) return wUpMemo.get(key);
    const ps = g < state.up ? parentsOf(p) : [];
    const w = ps.length ? ps.reduce((s, x) => s + wUp(x, g + 1), 0) : 1;
    wUpMemo.set(key, w);
    return w;
  }
  // Places p's ancestors (not p) in a block starting at `left`; returns p's x.
  function placeAnc(col, p, g, left) {
    const ps = g < state.up ? parentsOf(p) : [];
    if (!ps.length) return left + W / 2;
    let c = left; const xs = [];
    const y = -(g + 1) * ROW;
    for (const par of ps) {
      const px = placeAnc(col, par, g + 1, c);
      col.nodes.push({ p: par, x: px, y, role: 'ancestor' });
      xs.push(px);
      c += wUp(par, g + 1) * SLOT;
    }
    const mid = (xs[0] + xs[xs.length - 1]) / 2;
    if (g > 0) connect(col, ...couple(col, xs, y, D.parents(p).family), [mid], y + ROW);
    return mid;
  }

  // ----- descendants -----
  const wDownMemo = new Map();
  function wDown(p, depth) {
    const key = `${p.id}:${depth}`;
    if (wDownMemo.has(key)) return wDownMemo.get(key);
    const fams = famsOf(p);
    const unit = 1 + fams.filter((x) => x.spouse).length;
    let kids = 0;
    if (depth < state.down) for (const fm of fams) for (const k of fm.kids) kids += wDown(k, depth + 1);
    const w = Math.max(unit, kids);
    wDownMemo.set(key, w);
    return w;
  }
  // Places p, spouses and descendants in a block starting at `left`; returns the places of p and the spouses, from left to right.
  function placeDesc(col, p, depth, left, y, role) {
    const w = wDown(p, depth), fams = famsOf(p), married = fams.filter((x) => x.spouse);
    const before = married.length > 1 ? [married[0]] : [], after = married.slice(before.length);
    const unitLeft = left + ((w - 1 - married.length) * SLOT) / 2 + W / 2, px = unitLeft + before.length * SLOT;
    col.nodes.push({ p, x: px, y, role });
    const inOrder = [...before, ...fams.filter((x) => !x.spouse), ...after];
    const total = depth < state.down ? inOrder.reduce((s, fm) => s + fm.kids.reduce((t, k) => t + wDown(k, depth + 1), 0), 0) : 0;
    let c = left + ((w - total) * SLOT) / 2;
    const families = inOrder.map((fm) => {
      let from = [px, y + H / 2];
      if (fm.spouse) {
        const at = after.indexOf(fm), sx = at < 0 ? px - SLOT : px + (at + 1) * SLOT, ended = endedBy(fm.f);
        col.nodes.push({ p: fm.spouse, x: sx, y, role: role === 'center' ? 'spouse' : 'inlaw' });
        if (at < 1) from = couple(col, at < 0 ? [sx, px] : [px, sx], y, fm.f);
        else {
          // under the cards between them, each marriage a little lower
          const low = y + H / 2 + 8 * at, foot = px + 12 * at;
          col.lines.push({ pts: [[foot, y + H / 2], [foot, low], [sx, low], [sx, y + H / 2]], ended });
          from = [sx - SLOT / 2, low];
        }
      }
      const xs = total ? fm.kids.map((k) => { const kx = placeDesc(col, k, depth + 1, c, y + ROW, 'descendant').x; c += wDown(k, depth + 1) * SLOT; return kx; }) : [];
      return { from, xs };
    }).filter((f) => f.xs.length);
    const lane = lanes(families.map(({ from, xs }) => ({ lo: Math.min(from[0], ...xs), hi: Math.max(from[0], ...xs) })), 4);
    families.forEach(({ from, xs }, i) => connect(col, ...from, xs, y + ROW, (lane[i] - Math.max(...lane) / 2) * 11));
    return { x: px, first: unitLeft, last: unitLeft + married.length * SLOT };
  }

  // ----- middle row: centre + spouses + descendants, with the centre at 0 -----
  const mid = placeDesc(out, center, 0, 0, 0, 'center');
  for (const n of out.nodes) n.x -= mid.x;
  for (const l of out.lines) l.pts = l.pts.map(([x, y]) => [x - mid.x, y]);
  const first = mid.first - mid.x, last = mid.last - mid.x;

  // the siblings of the parents shown (by birth, or the set chosen above): the older ones left, the younger ones right;
  // more than three are small cards in columns, so that the family stays on the screen
  const mf = D.mainParentFamily(center);
  const sibs = !state.siblings ? [] : mf && D.parentKind(center, mf.id) !== 'birth' ? D.childrenOf(mf).filter((x) => x.id !== center.id) : D.siblings(center).full;
  const inOrder = D.sortByBirth([center, ...sibs]), older = inOrder.slice(0, inOrder.indexOf(center)), younger = inOrder.slice(older.length + 1);
  const small = sibs.length > 3, rowsN = small ? (upright ? 3 : 2) : 1, sh = small ? (H - (rowsN - 1) * 6) / rowsN : H;
  const landings = [[0, 0]];   // where the line from the parents ends: [x, top]; a third value: from the left, at this height
  const put = (list, side) => list.forEach((s, i) => {
    const colN = Math.floor(i / rowsN), cols = Math.ceil(list.length / rowsN), at = side < 0 ? first - (cols - colN) * SLOT : last + (colN + 1) * SLOT, y = -H / 2 + sh / 2 + (i % rowsN) * (sh + 6);
    out.nodes.push({ p: s, x: at, y, role: 'sibling', ...(small ? { small: sh } : {}) });
    landings.push(small ? [at, y, true] : [at, 0]);
  });
  put(older, -1); put(younger, 1);

  // ----- ancestors, over the centre -----
  const ps = state.up > 0 ? parentsOf(center) : [];
  if (ps.length) {
    const tmp = { nodes: [], lines: [] };
    let c = 0; const xs = [];
    for (const par of ps) {
      const px = placeAnc(tmp, par, 1, c);
      tmp.nodes.push({ p: par, x: px, y: -ROW, role: 'ancestor' });
      xs.push(px);
      c += wUp(par, 1) * SLOT;
    }
    const from = couple(tmp, xs, -ROW, D.parents(center).family);
    // over the middle of the brothers and sisters, but never far from the one in the centre
    const lo = Math.min(...landings.map((l) => l[0])), hi = Math.max(...landings.map((l) => l[0]));
    const delta = Math.max(-SLOT / 2, Math.min(SLOT / 2, (lo + hi) / 2)) - from[0];
    for (const n of tmp.nodes) out.nodes.push({ ...n, x: n.x + delta });
    for (const l of tmp.lines) out.lines.push({ ...l, pts: l.pts.map(([x, y]) => [x + delta, y]) });
    const busY = -H / 2 - GY / 2, fx = from[0] + delta;
    for (const [x, y, beside] of landings) {
      const spine = x - W / 2 - GX / 2;
      out.lines.push({ pts: beside ? [[fx, from[1]], [fx, busY], [spine, busY], [spine, y], [x - W / 2, y]] : [[fx, from[1]], [fx, busY], [x, busY], [x, -H / 2]] });
    }
  }

  const ended = out.lines.filter((l) => l.ended), d = (l) => rounded(l.pts);
  const marks = ended.map((l) => { const a = l.pts.length > 2 ? l.pts.slice(1, 3) : l.pts; return { x: n1((a[0][0] + a[1][0]) / 2), y: n1(a[0][1]), divorce: l.ended }; });
  return { nodes: out.nodes, lines: out.lines.filter((l) => !l.ended).map(d), divorced: ended.map(d), marks, W, H };
}

// ---------------- the mark of a divorce ----------------
// Two strokes across the couple's line, on a small disc: on top of the cards, since the gap between two cards is
// narrower than the mark. The same in every tree (fulltree.js, suggested-tree.js).
const strokes = (x, y) => `M${x - 4.5} ${y + 5}L${x - 0.5} ${y - 5}M${x + 0.5} ${y + 5}L${x + 4.5} ${y - 5}`;
const divorceText = (e) => (e?.date ? t('divorced {date}', { date: formatDate(e.date) }) : t('divorced'));
/** The marks of the divorces, as a layer over the cards. marks: [{ x, y, divorce }], in the places of the cards. */
export const divorceMarks = (marks, { w, h, ox, oy }) => (!marks.length ? '' : html`<svg class="tree-marks" width="${w}" height="${h}" aria-hidden="true">
  <g transform="translate(${ox} ${oy})">${marks.map((m) => html`<g class="tree-divorce"><title>${divorceText(m.divorce)}</title><circle cx="${m.x}" cy="${m.y}" r="9.5"/><path d="${strokes(m.x, m.y)}"/></g>`)}</g></svg>`);
/** What the mark means, in a corner of the tree: only when the tree on the screen has one. */
export const divorceKey = (marks) => (!marks.length ? '' : html`<p class="tree-key"><svg class="tree-marks" width="22" height="22" aria-hidden="true"><g class="tree-divorce"><circle cx="11" cy="11" r="9.5"/><path d="${strokes(11, 11)}"/></g></svg> ${t('Divorced')}</p>`);

// ---------------- rendering ----------------
function card(n, W, H) {
  const p = n.p, h = n.small || H;
  const ph = D.isPrivate(p) ? null : D.primaryPhoto(p);
  const img = ph ? D.portraitUrl(p, ph, 'sm') : D.silhouette(p);
  const sex = p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u';
  const name = `${D.displayName(p)}${D.lifeYears(p) ? ', ' + D.lifeYears(p) : ''}`;
  const label = n.role === 'center' ? t('{name} (selected — open profile)', { name }) : name;
  return html`<a class="tcard sex-${sex} role-${n.role}${ph ? '' : ' no-photo'}${n.small ? ' small' : ''}" href="#/tree/${encodeURIComponent(p.id)}"
    data-id="${p.id}" style="left:${n.x - W / 2}px;top:${n.y - h / 2}px${n.small ? raw(`;height:${n.small}px`) : ''}" aria-label="${label}">
    <img src="${img}" alt="" loading="lazy" decoding="async" width="48" height="48">
    <span class="tcard-text"><span class="tcard-name">${D.displayName(p)}</span>
    <span class="tcard-years">${D.lifeYears(p)}</span></span></a>`;
}

// a set of parents (data.js PARENT_WORDS), in the site's language
const SET_WORD = { birth: N_('Parents'), adopted: N_('Adoptive parents'), step: N_('Step-parents'), foster: N_('Foster parents') };

/** With several sets of parents (by birth, adoptive, step, foster): which the tree follows. */
function parentChoice(p) {
  const fams = D.parentFamilies(p);
  if (fams.length < 2) return '';
  const cur = D.mainParentFamily(p)?.id;
  const label = (f) => `${t(SET_WORD[D.parentKind(p, f.id)] || D.PARENT_WORDS[D.parentKind(p, f.id)][0])}: ${[f.husband, f.wife].map(D.person).filter(Boolean).map((x) => D.givenName(x).split(' ')[0]).join(` ${t('and')} `) || t('unknown')}`;
  return html`<label class="tree-parents">${t('Show')} <select id="t-parents">${fams.map((f) => html`<option value="${f.id}" ${f.id === cur ? raw('selected') : ''}>${label(f)}</option>`)}</select></label>`;
}

// the zoom of the tree on screen: kept when a click centres the tree on someone else
let lastK = null;

export function renderTree(app, id, { refit = false } = {}) {
  const center = D.person(id) || D.person(D.startId());
  // still on the tree page (a person was clicked): keep the zoom; else start from a view that shows it all
  const keepK = !refit && app.querySelector('.tree-page .tree-viewport') && !app.querySelector('.fulltree, .cloud-page') ? lastK : null;
  const upright = onPhone(), { nodes, lines, divorced, marks, W, H } = layout(center.id, { upright });
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const minX = Math.min(...xs) - W, maxX = Math.max(...xs) + W, minY = Math.min(...ys) - H, maxY = Math.max(...ys) + H;
  const ox = -minX, oy = -minY;  // shift everything into positive space

  // as many generations as the tree has; one chosen on a larger tree shows as all of this one
  const most = Math.max(1, D.generations() - 1);
  const opt = (v) => Array.from({ length: most + 1 }, (_, i) => html`<option value="${i}" ${i === Math.min(v, most) ? raw('selected') : ''}>${i}</option>`);

  app.innerHTML = String(html`
  <section class="tree-page${upright ? ' upright' : ''}" aria-labelledby="tree-title">
    <div class="tree-toolbar">
      <div class="tree-title">
        <h1 id="tree-title" tabindex="-1">${D.displayName(center)}</h1>
        <span class="muted">${D.lifeYears(center)}</span>
        <a class="btn btn-small" href="#/person/${encodeURIComponent(center.id)}">${t('Open profile')}</a>
        ${personPick(t('Change person'))}
        ${center.id !== D.startId() ? html`<a class="btn btn-small btn-ghost" href="#/tree">${D.myPerson() ? t('Back to you') : t('Back to {name}', { name: D.givenName(D.person(D.rootId())).split(' ')[0] || t('start') })}</a>` : ''}
        ${parentChoice(center)}
      </div>
      <div class="tree-controls">
        <label><span class="hide-phone">${t('Generations')} </span>${t('up')} <select id="t-up">${opt(state.up)}</select></label>
        <label>${t('down')} <select id="t-down">${opt(state.down)}</select></label>
        <label class="check"><input type="checkbox" id="t-sib" ${state.siblings ? raw('checked') : ''}> ${t('Siblings')}</label>
        <span class="zoom-btns" role="group" aria-label="${t('Zoom')}">
          <button type="button" class="btn btn-icon" data-zoom="out" aria-label="${t('Zoom out')}">−</button>
          <button type="button" class="btn btn-icon" data-zoom="fit" aria-label="${t('Fit to screen')}">⤢</button>
          <button type="button" class="btn btn-icon" data-zoom="in" aria-label="${t('Zoom in')}">+</button>
        </span>
      </div>
    </div>
    <div class="tree-viewport" tabindex="0" aria-label="${t('Family tree chart. Drag or use arrow keys to pan, plus and minus to zoom.')}">
      <div class="tree-canvas" style="width:${maxX - minX}px;height:${maxY - minY}px">
        <svg class="tree-lines" width="${maxX - minX}" height="${maxY - minY}" aria-hidden="true">
          <g transform="translate(${ox} ${oy})"><path d="${lines.join('')}"/><path class="divorced" d="${divorced.join('')}"/></g>
        </svg>
        <div class="tree-cards" style="transform:translate(${ox}px,${oy}px)">${nodes.map((n) => card(n, W, H))}</div>
        ${divorceMarks(marks, { w: maxX - minX, h: maxY - minY, ox, oy })}
      </div>
      ${divorceKey(marks)}
    </div>
    <p class="tree-hint muted">${t('Click a person to centre the tree on them. Click the highlighted person to open their profile.')}</p>
  </section>`);

  bindPersonPick(app, { chosen: center.id, choose: (id) => { location.hash = id === D.startId() ? '#/tree' : `#/tree/${encodeURIComponent(id)}`; } });

  const vp = app.querySelector('.tree-viewport');
  const canvas = app.querySelector('.tree-canvas');
  const centerPos = { x: ox, y: oy }; // centre card position in canvas space
  setupPanZoom(vp, canvas, centerPos, { w: maxX - minX, h: maxY - minY }, {
    start: keepK ? { x: centerPos.x, y: centerPos.y, k: keepK } : 'readable', minK: 0.03, minReadableK: upright ? 0.72 : 0.6,
    onZoom: (k) => { lastK = k; },
  });

  const rerender = () => renderTree(app, center.id, { refit: true });
  app.querySelector('#t-up').addEventListener('change', (e) => { state.up = +e.target.value; localStorage.setItem('tree.up', state.up); rerender(); });
  app.querySelector('#t-down').addEventListener('change', (e) => { state.down = +e.target.value; localStorage.setItem('tree.down', state.down); rerender(); });
  app.querySelector('#t-sib').addEventListener('change', (e) => { state.siblings = e.target.checked; localStorage.setItem('tree.siblings', state.siblings ? '1' : '0'); rerender(); });
  app.querySelector('#t-parents')?.addEventListener('change', (e) => { D.setFollow(center.id, e.target.value); rerender(); });

  // centre card -> profile
  app.querySelector('.tree-cards').addEventListener('click', (e) => {
    const a = e.target.closest('.tcard');
    if (!a) return;
    if (vp.dataset.dragged === '1') { e.preventDefault(); return; }
    if (a.classList.contains('role-center')) { e.preventDefault(); location.hash = `#/person/${encodeURIComponent(a.dataset.id)}`; }
  });
}

// ---------------- pan / zoom ----------------
export function setupPanZoom(vp, canvas, centerPos, size, opts = {}) {
  let { x, y, k } = { x: 0, y: 0, k: 1 };
  const minK = opts.minK ?? 0.15, maxK = opts.maxK ?? 2.5;
  // Wheel and pointer events come faster than the screen draws: change the transform (and run
  // onZoom) at most once a frame.
  let frame = 0;
  const paint = () => { frame = 0; canvas.style.transform = `translate(${x}px,${y}px) scale(${k})`; opts.onZoom?.(k, x, y); };
  const apply = () => { if (!frame) frame = requestAnimationFrame(paint); };
  const clampK = (v) => Math.min(maxK, Math.max(minK, v));

  const centre = () => {
    const r = vp.getBoundingClientRect();
    k = r.width < 600 ? 0.8 : 1;
    x = r.width / 2 - centerPos.x * k;
    y = r.height / 2 - centerPos.y * k;
    apply();
  };
  // all of it when that is still readable; else as much as fits at a readable size, around the centre
  const readable = () => {
    const r = vp.getBoundingClientRect();
    const minRead = opts.minReadableK ?? 0.6;
    const all = Math.min(r.width / size.w, r.height / size.h) * 0.95;
    if (all >= minRead) { k = clampK(Math.min(1, all)); x = (r.width - size.w * k) / 2; y = (r.height - size.h * k) / 2; apply(); return; }
    k = clampK(Math.max(minRead, Math.min(1, (r.height / size.h) * 0.95)));
    x = size.w * k <= r.width ? (r.width - size.w * k) / 2 : r.width / 2 - centerPos.x * k;
    y = size.h * k <= r.height ? (r.height - size.h * k) / 2 : r.height / 2 - centerPos.y * k;
    apply();
  };
  const fit = () => {
    const r = vp.getBoundingClientRect();
    const pad = opts.fitPadLeft || 0;
    k = clampK(Math.min((r.width - pad) / size.w, r.height / size.h) * 0.95);
    x = pad + (r.width - pad - size.w * k) / 2; y = (r.height - size.h * k) / 2;
    apply();
  };
  const zoomAt = (factor, cx, cy) => {
    const nk = clampK(k * factor);
    x = cx - ((cx - x) * nk) / k; y = cy - ((cy - y) * nk) / k; k = nk;
    apply();
  };
  const centerOn = (cx, cy, nk = k) => {
    const r = vp.getBoundingClientRect();
    k = clampK(nk); x = r.width / 2 - cx * k; y = r.height / 2 - cy * k; apply();
  };
  if (opts.start === 'fit') fit();
  else if (opts.start === 'readable') readable();
  else if (opts.start) centerOn(opts.start.x, opts.start.y, opts.start.k ?? 1);
  else centre();
  cancelAnimationFrame(frame); paint();   // the first position at once, so the page never shows unplaced

  vp.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  // With text on the page selected, a drag that starts on it would be the browser's own (of that text), and the tree would stay behind.
  vp.addEventListener('dragstart', (e) => e.preventDefault());

  // pointer drag + pinch
  const pts = new Map();
  let start = null, pinch = null;
  vp.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    vp.dataset.dragged = '0';
    if (pts.size === 1) start = { px: e.clientX, py: e.clientY, x, y };
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k };
    }
  });
  vp.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      const r = vp.getBoundingClientRect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt((pinch.k * d) / pinch.d / k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      vp.dataset.dragged = '1';
      return;
    }
    if (!start) return;
    const dx = e.clientX - start.px, dy = e.clientY - start.py;
    if (vp.dataset.dragged !== '1' && Math.hypot(dx, dy) < 5) return;
    if (vp.dataset.dragged !== '1') { vp.dataset.dragged = '1'; vp.setPointerCapture(e.pointerId); vp.classList.add('dragging'); }
    x = start.x + dx; y = start.y + dy; apply();
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) { start = null; vp.classList.remove('dragging'); setTimeout(() => { vp.dataset.dragged = '0'; }, 0); }
  };
  vp.addEventListener('pointerup', end);
  vp.addEventListener('pointercancel', end);

  vp.addEventListener('keydown', (e) => {
    if (e.target !== vp) return;
    const step = 60;
    const r = vp.getBoundingClientRect();
    const map = { ArrowLeft: () => { x += step; }, ArrowRight: () => { x -= step; }, ArrowUp: () => { y += step; }, ArrowDown: () => { y -= step; },
      '+': () => zoomAt(1.2, r.width / 2, r.height / 2), '=': () => zoomAt(1.2, r.width / 2, r.height / 2),
      '-': () => zoomAt(1 / 1.2, r.width / 2, r.height / 2), '0': opts.start === 'fit' ? fit : opts.start === 'readable' ? readable : centre };
    if (map[e.key]) { e.preventDefault(); map[e.key](); apply(); }
  });

  vp.parentElement.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
    const r = vp.getBoundingClientRect();
    if (b.dataset.zoom === 'in') zoomAt(1.25, r.width / 2, r.height / 2);
    else if (b.dataset.zoom === 'out') zoomAt(0.8, r.width / 2, r.height / 2);
    else fit();
  }));
  const zoom = (factor) => { const r = vp.getBoundingClientRect(); zoomAt(factor, r.width / 2, r.height / 2); };
  return { centerOn, fit, zoom, get k() { return k; } };
}


