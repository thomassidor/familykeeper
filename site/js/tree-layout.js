// Where everybody stands in a whole family tree (views/fulltree.js, views/suggested-tree.js): a row per generation,
// couples side by side, parents over their children, and no two families' lines on top of each other.
//
// Each couple is set over the families of its children, which are as close as the people in them allow (a tidy tree). Whoever
// married in and has parents in the tree too takes that family along, on their own side. So it starts at the root and
// goes up and out: the father's family to the left, the mother's to the right.
// No browser and no texts in here, so it is tested alone.

import * as D from './data.js';
import { endedBy } from './days.js';

export const W = 100, H = 108;
const GX = 10, SLOT = W + GX;
const SIBLINGS = 22, FAMILIES = 36;           // room between brothers and sisters, and between people of two families
const LANE = 12, UNDER = 26, OVER = 22;       // between two lines, and from the lines to the cards above and below them
const arr = (x) => (Array.isArray(x) ? x : []);
const birthYear = (p) => D.birthEvent(p)?.date?.year ?? null;
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;

// ---------------- lines ----------------
export const n1 = (v) => Math.round(v * 10) / 10;
/** A line through the points, with round corners: where a line turns it is round, where two cross they go straight on. */
export function rounded(pts, r = 7) {
  const p = pts.filter((q, i) => !i || Math.abs(q[0] - pts[i - 1][0]) > 0.05 || Math.abs(q[1] - pts[i - 1][1]) > 0.05);
  let d = `M${n1(p[0][0])} ${n1(p[0][1])}`;
  for (let i = 1; i < p.length; i++) {
    const [x, y] = p[i], [px, py] = p[i - 1], next = p[i + 1];
    if (!next || (px === x && next[0] === x) || (py === y && next[1] === y)) { d += `L${n1(x)} ${n1(y)}`; continue; }
    const a = Math.hypot(x - px, y - py), b = Math.hypot(next[0] - x, next[1] - y), c = Math.min(r, a / 2, b / 2);
    d += `L${n1(x - ((x - px) / a) * c)} ${n1(y - ((y - py) / a) * c)}Q${n1(x)} ${n1(y)} ${n1(x + ((next[0] - x) / b) * c)} ${n1(y + ((next[1] - y) / b) * c)}`;
  }
  return d;
}

/**
 * A lane for each of these lines, [{ lo, hi }] -> [lane], so that two that pass each other are never at the same height.
 * Lane 0 is the lowest. Lines that also say where they come from above and go to below, { from, to: [x] }, are put in the
 * order in which the fewest cross; else a short line goes under a long one.
 */
export function lanes(spans, room = 14) {
  const meets = (a, b) => a.lo < b.hi + room && b.lo < a.hi + room, within = (x, s) => x > s.lo + 1 && x < s.hi - 1;
  const crossed = (low, high) => (within(low.from, high) ? 1 : 0) + high.to.filter((x) => within(x, low)).length;
  const length = (i) => spans[i].hi - spans[i].lo, out = spans.map(() => 0);
  const near = spans.map((a, i) => spans.flatMap((b, j) => (i !== j && meets(a, b) ? [[j, a.to && b.to ? crossed(a, b) - crossed(b, a) : 0]] : [])));
  const cost = near.map((n) => n.reduce((sum, [, c]) => sum + c, 0));   // of being under all of them that have no lane yet
  const todo = new Set(spans.keys());
  while (todo.size) {
    let i = -1;
    for (const k of todo) if (i < 0 || cost[k] < cost[i] || (cost[k] === cost[i] && length(k) < length(i))) i = k;
    todo.delete(i);
    const taken = new Set();
    let lane = 0;
    for (const [j, c] of near[i]) {
      if (todo.has(j)) { cost[j] += c; continue; }   // (what j would have paid for being under this one: -c)
      taken.add(out[j]);
      if (c) lane = Math.max(lane, out[j] + 1);
    }
    while (taken.has(lane)) lane++;
    out[i] = lane;
  }
  return out;
}

/**
 * The people of some marriages side by side: a husband left of his wife, and somebody who married more than once
 * between the first two they married. Further ones come after them, so not everyone is beside who they married.
 */
function sideBySide(ids, spousesOf, G) {
  if (ids.length === 1) return ids;
  if (ids.length === 2) return G.person(ids[0]).sex === 'F' && G.person(ids[1]).sex === 'M' ? [ids[1], ids[0]] : ids;
  const all = new Set(ids), of = (id) => spousesOf(id).filter((s) => all.has(s));
  const hub = [...ids].sort((a, b) => of(b).length - of(a).length)[0], seen = new Set([hub]);
  const arm = (id, out = []) => { if (id && !seen.has(id)) { seen.add(id); out.push(id); for (const s of of(id)) arm(s, out); } return out; };
  const [first, ...rest] = of(hub), left = arm(first).reverse();
  return [...left, hub, ...rest.flatMap((id) => arm(id))];
}

/**
 * Rows in which every parent is above their children and couples are side by side, from the first guess in `gen`. Where
 * relatives of different generations married, the way to somebody is longer along one line than along the other: the longest
 * counts, so somebody may be more than one row above a child.
 */
function settleRows(G, gen) {
  const fams = G.allFamilies().map((f) => ({ ps: [f.husband, f.wife].filter((id) => gen.has(id)), kids: arr(f.children).filter((id) => gen.has(id)) }));
  const line = new Set([G.root]);   // the root's ancestors keep their rows; whoever hangs on them follows
  for (const id of line) for (const f of G.parentFamilies(G.person(id))) for (const p of [f.husband, f.wife]) if (gen.has(p)) line.add(p);
  /** One try: couples in one row (`apart`: except these). Gives the rows, or null when no rows fit. */
  const fit = (apart) => {
    const group = new Map([...gen.keys()].map((id) => [id, { g: gen.get(id), ids: [id] }]));
    for (const { ps: [a, b] } of fams) {
      if (!b || apart(a, b)) continue;
      const x = group.get(a), y = group.get(b);
      if (x !== y) { x.g = Math.min(x.g, y.g); for (const id of y.ids) { x.ids.push(id); group.set(id, x); } }
    }
    const all = [...new Set(group.values())], held = new Set([...line].map((id) => group.get(id)));
    for (const x of all) { x.over = new Set(); x.under = new Set(); }
    for (const { ps, kids } of fams) for (const p of ps) for (const c of kids) { group.get(p).under.add(group.get(c)); group.get(c).over.add(group.get(p)); }
    for (let round = 0, moved = true; moved; round++) {
      if (round > all.length + 5) return null;
      moved = false;
      for (const x of all) {
        let g = Math.min(x.g, ...[...x.under].map((u) => u.g - 1));
        if (!held.has(x) && x.over.size) g = Math.min(g, Math.max(...[...x.over].map((o) => o.g)) + 1);
        if (g < x.g) { x.g = g; moved = true; }
      }
    }
    return group;
  };
  // a couple is only apart when one of them comes from the other, or when nothing else fits
  const from = (id, other) => { const seen = new Set([id]); for (const x of seen) for (const f of G.parentFamilies(G.person(x))) for (const p of [f.husband, f.wife]) if (gen.has(p)) seen.add(p); return seen.has(other); };
  const group = fit(() => false) || fit((a, b) => from(a, b) || from(b, a)) || fit(() => true);
  if (group) for (const id of gen.keys()) gen.set(id, group.get(id).g);
}

/**
 * Places for the people of a tree: { nodes, paths, marks, labels, minX, gens }. `G` is the tree, asked as data.js is: root (a
 * person's id), person, allPeople, allFamilies, parentFamilies, spouseFamilies and spouseIn. So a part of the tree, or
 * one with people who are not in it yet, is drawn like the whole (suggested-tree.js).
 * A path: { id, d, ids, couple, to }; couple: the line between the parents, to: child -> the line from the parents to that child alone.
 * A mark: { x, y, divorce }, on the middle of the line of a couple who divorced (tree.js divorceMarks).
 * A label: { g, y, h, gap, years, count }; y: the middle of the row, h: its height, gap: the room above it.
 */
export function layoutOf(G) {
  // ----- generation of every person, by walking out from the root -----
  const gen = new Map(), found = [];
  const walk = (start, at) => {
    const from = found.length;
    gen.set(start, at); found.push(start);
    for (let qi = from; qi < found.length; qi++) {
      const id = found[qi], p = G.person(id), g = gen.get(id), nb = [];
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
    return found.slice(from);
  };
  walk(G.root, 0);
  // a family not connected to the root: as a whole, where a birth year in it is closest to those of a generation
  const loose = G.allPeople().filter((p) => !gen.has(p.id));
  if (loose.length) {
    const med = new Map();
    for (const [id, g] of gen) { const y = birthYear(G.person(id)); if (y) (med.get(g) || med.set(g, []).get(g)).push(y); }
    const genYears = [...med].map(([g, ys]) => [g, ys.sort((a, b) => a - b)[ys.length >> 1]]);
    for (const p of loose) {
      if (gen.has(p.id)) continue;
      const some = walk(p.id, 0);
      let best = genYears[0]?.[0] ?? 0, near = Infinity;
      for (const id of some) for (const [g, year] of genYears) {
        const off = Math.abs((birthYear(G.person(id)) ?? Infinity) - year);
        if (off < near) { near = off; best = g - gen.get(id); }
      }
      for (const id of some) gen.set(id, gen.get(id) + best);
    }
  }
  const birth = (id) => birthYear(G.person(id)) ?? 9999;
  settleRows(G, gen);

  // ----- units: a person and their spouses in the same generation -----
  const spousesOf = (id) => G.spouseFamilies(G.person(id)).map((f) => G.spouseIn(f, G.person(id))).filter((s) => s && gen.get(s.id) === gen.get(id)).map((s) => s.id);
  const unitOf = new Map(), units = [];
  const unit = (members, g) => { const u = { g, members, x: 0, width: Math.max(0, members.length * SLOT - GX), placed: false }; units.push(u); return u; };
  for (const id of found) {
    if (unitOf.has(id)) continue;
    const comp = [id];
    for (const x of comp) for (const s of spousesOf(x)) if (!comp.includes(s)) comp.push(s);
    const u = unit(sideBySide(comp, spousesOf, G), gen.get(id));
    for (const m of u.members) unitOf.set(m, u);
  }
  // centre of a member relative to its unit's left edge
  const offX = (u, id) => (u.via ? 0 : u.members.indexOf(id) * SLOT + W / 2);
  const cx = (id) => { const u = unitOf.get(id); return u.x + offX(u, id); };
  // What hangs on what. A family is under the unit of its parents (the lower one of two in different rows), or under a unit with
  // nobody in it where unknown parents would be, so that their children stay together. Children more than a row down hang on a
  // place kept free for the line in each row between. hangs: unit -> [{ f, at: where the line starts, kids: who is on it in the next row }]
  const above = new Map(), links = [];
  const hang = (u, f, at, kids) => {
    u.fams.push({ f, at, kids: kids.sort((a, b) => birth(a) - birth(b)) });
    for (const k of kids) above.set(k, [...(above.get(k) || []), u]);
  };
  for (const u of units) u.fams = [];
  for (const f of G.allFamilies()) {
    const kids = arr(f.children).filter((c) => unitOf.has(c)), ps = [f.husband, f.wife].filter((id) => unitOf.has(id));
    if (!kids.length || (!ps.length && kids.length < 2)) continue;
    const low = Math.max(...ps.map((id) => gen.get(id))), mine = ps.filter((id) => unitOf.get(id) === unitOf.get(ps.find((x) => gen.get(x) === low)));
    let u = ps.length ? unitOf.get(mine[0]) : unit([], Math.min(...kids.map((c) => gen.get(c))) - 1), at = ps.length ? mean(mine.map((p) => offX(u, p))) : 0;
    u.fams ||= [];
    const steps = [];
    for (let g = u.g + 1, rest = kids; rest.length; g++) {
      const here = rest.filter((c) => gen.get(c) <= g); rest = rest.filter((c) => gen.get(c) > g);
      const via = rest.length ? unit([`${f.id} ${g}`], g) : null;
      if (via) { via.via = true; via.width = 0; via.fams = []; unitOf.set(via.members[0], via); }
      hang(u, f, at, via ? [...here, via.members[0]] : here);
      steps.push({ g, from: u, at, kids: u.fams.at(-1).kids, via });
      if (via) { u = via; at = 0; }
    }
    links.push({ f, ps, kids, steps });
  }
  for (const u of units) u.fams.sort((a, b) => a.at - b.at);
  const familiesOf = (u) => u.fams;
  /** Units right above this one without a place yet: [{ member, top }], from left to right. */
  const parentsOf = (u) => u.members.flatMap((member) => (above.get(member) || []).filter((x) => !x.placed).map((top) => ({ member, top })));

  // ----- blocks: units with their places, and how far they reach in each row -----
  const block = (u) => ({ units: [u], lo: new Map([[u.g, u.x]]), hi: new Map([[u.g, u.x + u.width]]) });
  const shift = (b, dx) => { if (!dx) return; for (const u of b.units) u.x += dx; for (const side of [b.lo, b.hi]) for (const [g, x] of side) side.set(g, x + dx); };
  const join = (a, b) => {
    for (const u of b.units) a.units.push(u);
    for (const [g, x] of b.lo) a.lo.set(g, Math.min(a.lo.get(g) ?? Infinity, x));
    for (const [g, x] of b.hi) a.hi.set(g, Math.max(a.hi.get(g) ?? -Infinity, x));
  };
  /** Puts b beside a (side 1: to its right, -1: to its left), as close as the rows they share allow. near: the row where both are siblings. */
  const beside = (a, b, side, near) => {
    const room = (g) => (g === near ? SIBLINGS : FAMILIES), by = [...b.lo.keys()].filter((g) => a.lo.has(g))
      .map((g) => (side > 0 ? a.hi.get(g) - b.lo.get(g) : b.hi.get(g) - a.lo.get(g)) + room(g));
    if (!by.length) by.push((side > 0 ? Math.max(...a.hi.values()) - Math.min(...b.lo.values()) : Math.max(...b.hi.values()) - Math.min(...a.lo.values())) + FAMILIES);
    shift(b, side * Math.max(...by));
  };

  /** Where a unit stands best: the middle of each of its families over the middle of the children. */
  const over = (u) => mean(familiesOf(u).map((f) => { const xs = f.kids.map(cx); return (Math.min(...xs) + Math.max(...xs)) / 2 - f.at; }));
  const free = (u) => !u.placed;

  /** The child units of u without a place yet, in the order of the families and of birth. */
  const childUnits = (u) => [...new Set(familiesOf(u).flatMap((f) => f.kids.map((c) => unitOf.get(c))))].filter(free);

  /**
   * u with everybody under it, and the families of those who married in. via: the member through whom u hangs on the tree;
   * out: the side those families go to (0: the side each of them stands on).
   */
  function family(u, via, out) {
    u.placed = true; u.x = 0;
    const b = below(u);
    for (const { member, top } of parentsOf(u)) {
      if (!free(top)) continue;
      const side = out || (via && u.members.indexOf(member) < u.members.indexOf(via) ? -1 : 1);
      parentsOver(b, member, top, side);
    }
    return b;
  }

  /** u over its children, as one block. */
  function below(u) {
    const kids = childUnits(u);
    if (!kids.length) return block(u);
    for (const k of kids) k.placed = true;
    // those who bring a family of their own stand at the edge, so it comes beside this one and not into it
    const mine = new Set(familiesOf(u).flatMap((f) => f.kids));
    const sideOf = (k) => { const via = k.members.find((m) => mine.has(m)), other = parentsOf(k).find((x) => x.member !== via && x.top !== u); return !other ? 0 : k.members.indexOf(other.member) < k.members.indexOf(via) ? -1 : 1; };
    const sides = new Map(kids.map((k) => [k, sideOf(k)]));
    const blocks = [-1, 0, 1].flatMap((s) => kids.filter((k) => sides.get(k) === s)).map((k) => ({ s: sides.get(k), b: family(k, k.members.find((m) => mine.has(m)), sides.get(k)) }));
    for (let i = 1; i < blocks.length; i++) {
      const before = { units: [], lo: new Map(), hi: new Map() };
      for (const x of blocks.slice(0, i)) join(before, { ...x.b, units: [] });
      beside(before, blocks[i].b, 1, u.g + 1);
    }
    // u goes between the families that came along on both sides, which make room for it
    const reach = (s) => blocks.filter((x) => x.s === s && x.b.lo.has(u.g)).map((x) => x.b);
    const left = Math.max(-Infinity, ...reach(-1).map((b) => b.hi.get(u.g))) + FAMILIES;
    const right = Math.min(Infinity, ...reach(1).map((b) => b.lo.get(u.g))) - FAMILIES;
    u.x = Math.max(left, Math.min(over(u), right - u.width));
    const push = u.x + u.width - right;
    if (push > 0) for (const y of blocks) if (y.s === 1) shift(y.b, push);
    const b = block(u);
    for (const y of blocks) join(b, y.b);
    return b;
  }

  /**
   * The parents of a member of the block, with their other children, on one side of everything that is there already (0: on
   * both sides, the older children left), and then their parents.
   */
  function parentsOver(b, member, top, side) {
    const queue = [{ member, top, side }];
    while (queue.length) {
      const q = queue.pop();
      if (!free(q.top)) continue;
      q.top.placed = q.top.top = true;
      const others = childUnits(q.top), born = birth(q.member);
      const put = (k, s) => { if (!free(k)) return; const via = k.members.find((m) => familiesOf(q.top).some((f) => f.kids.includes(m))), kb = family(k, via, s); beside(b, kb, s, k.g); join(b, kb); };
      if (q.side) for (const k of q.side > 0 ? others : [...others].reverse()) put(k, q.side);
      else {
        const older = (k) => Math.min(...k.members.map(birth)) < born;
        for (const k of others.filter(older).reverse()) put(k, -1);
        for (const k of others.filter((k) => !older(k))) put(k, 1);
      }
      // over its children, but beside who is in that row already
      const g = q.top.g, want = familiesOf(q.top).length ? over(q.top) : cx(q.member) - q.top.width / 2;
      q.top.x = !b.lo.has(g) ? want : q.side < 0 || (!q.side && want < b.lo.get(g)) ? Math.min(want, b.lo.get(g) - FAMILIES - q.top.width) : Math.max(want, b.hi.get(g) + FAMILIES);
      join(b, block(q.top));
      const ups = parentsOf(q.top), both = !q.side && new Set(ups.map((x) => x.member)).size > 1;
      for (const x of q.side > 0 ? [...ups].reverse() : ups) queue.push({ ...x, side: q.side || (both ? (q.top.members.indexOf(x.member) < q.top.members.length / 2 ? -1 : 1) : 0) });
    }
  }

  /** Puts the units of one row as close to where they want to be (d) as their order and the room between them allow; w: who gives way least. */
  const settle = (row) => {
    const runs = [];
    for (const { u, d, w } of row.sort((a, b) => a.d + a.u.width / 2 - b.d - b.u.width / 2)) {
      let r = { us: [{ u, off: 0 }], width: u.width, sum: w * d, w };
      for (let prev = runs.at(-1); prev && prev.sum / prev.w + prev.width + SIBLINGS > r.sum / r.w; prev = runs.at(-1)) {
        runs.pop();
        const by = prev.width + SIBLINGS;
        r = { us: [...prev.us, ...r.us.map((x) => ({ ...x, off: x.off + by }))], width: by + r.width, sum: prev.sum + r.sum - r.w * by, w: prev.w + r.w };
      }
      runs.push(r);
    }
    for (const r of runs) for (const x of r.us) x.u.x = r.sum / r.w + x.off;
  };

  // ----- everybody: first the root's own line, which nothing may pull apart: each couple right over their child. Then the
  // brothers and sisters of each, with all who hang on them, outside of it. Last the families that are not connected -----
  const start = (u) => {
    u.placed = true; u.x = 0;
    const b = below(u), line = [], middle = u.width / 2;
    for (let row = [u]; row.length;) {
      const ups = row.flatMap(parentsOf).filter(({ top }, i, all) => all.findIndex((x) => x.top === top) === i);
      const next = ups.filter(({ top }) => top.g === Math.max(...ups.map((x) => x.top.g)));
      for (const { member, top } of next) { top.placed = top.line = true; top.want = () => cx(member) - (familiesOf(top).find((f) => f.kids.includes(member))?.at ?? top.width / 2); }
      settle(next.map(({ top }) => ({ u: top, d: top.want(), w: 1 })));
      for (const { top, member } of next) { join(b, block(top)); line.push({ top, member }); }
      row = [...row.filter((x) => parentsOf(x).length), ...next.map((x) => x.top)];
    }
    for (const { top, member } of line) {
      const others = childUnits(top), at = top.x + top.width / 2, sides = line.filter((x) => x.top.g === top.g).length > 1;
      const put = (k, side) => { if (!free(k)) return; const kb = family(k, k.members.find((m) => familiesOf(top).some((f) => f.kids.includes(m))), side); beside(b, kb, side, k.g); join(b, kb); };
      const older = (k) => (sides ? at < middle : Math.min(...k.members.map(birth)) < birth(member));
      for (const k of others.filter(older).reverse()) put(k, -1);
      for (const k of others.filter((k) => !older(k))) put(k, 1);
    }
    return b;
  };
  const all = start(unitOf.get(G.root));
  for (const u of units) {
    if (u.placed) continue;
    const b = start(u);
    beside({ lo: new Map([[null, Math.min(...all.lo.values())]]), hi: new Map([[null, Math.max(...all.hi.values())]]) }, b, 1);   // past everybody, in every row
    join(all, b);
  }

  // ----- the couples who were set over others: in the order of their children, as close over them as the row allows -----
  // From the bottom up, as moving a couple only asks something of the row above it. Everybody else holds on to their place.
  for (const g of [...new Set(units.map((u) => u.g))].sort((a, b) => b - a)) {
    settle(units.filter((u) => u.g === g).map((u) => ({ u, d: familiesOf(u).length && !u.line ? over(u) : u.x, w: u.line ? 1000 : u.top ? 1 : 25 })));
  }

  // ----- the lines between the rows: each family in a lane of its own -----
  const gens = [...new Set(units.filter((u) => u.members.length && !u.via).map((u) => u.g))].sort((a, b) => a - b);
  const linked = new Map(links.map((l) => [l.f.id, l])), fams = [];
  for (const f of G.allFamilies()) {
    const ps = [f.husband, f.wife].filter((id) => unitOf.has(id)), same = ps.length === 2 && gen.get(ps[0]) === gen.get(ps[1]), near = same && Math.abs(cx(ps[0]) - cx(ps[1])) <= SLOT + 1;
    fams.push({ f, ps, near, steps: linked.get(f.id)?.steps || [], kids: linked.get(f.id)?.kids || [] });
  }
  // a couple who are not beside each other: their line goes under the cards between them, each at a height of its own
  const under = fams.filter((x) => x.ps.length === 2 && !x.near), downs = new Map();
  for (const x of under) for (const id of x.ps) (downs.get(id) || downs.set(id, []).get(id)).push(x);
  const rowOf = (x) => Math.max(...x.ps.map((id) => gen.get(id)));
  for (const g of new Set(under.map(rowOf))) {
    const here = under.filter((x) => rowOf(x) === g), lane = lanes(here.map(({ ps }) => ({ lo: Math.min(...ps.map(cx)), hi: Math.max(...ps.map(cx)) })));
    here.forEach((x, i) => { x.under = lane[i]; });
  }
  // where the line to some children starts: between the parents, or right over an only child who is as good as there
  const startOf = (st) => { const x = st.from.x + st.at; return st.kids.length === 1 && !st.from.via && Math.abs(cx(st.kids[0]) - x) < 5 ? cx(st.kids[0]) : x; };
  const gapOver = new Map(), laneOf = new Map();   // the room over each row, which the lines to it need
  for (const g of gens) {
    const here = fams.flatMap((x) => x.steps.filter((st) => st.g === g));
    const lane = lanes(here.map((st) => { const from = startOf(st), to = st.kids.map(cx), xs = [from, ...to]; return { lo: Math.min(...xs), hi: Math.max(...xs), from, to }; }));
    here.forEach((st, i) => laneOf.set(st, lane[i]));
    const low = Math.max(0, ...under.filter((x) => rowOf(x) === g - 1).map((x) => x.under + 1));
    gapOver.set(g, UNDER + low * 9 + Math.max(0, ...lane) * LANE + OVER);
  }

  // ----- nodes -----
  const rowTop = new Map();
  let yAcc = 0;
  gens.forEach((g, i) => { if (i) yAcc += gapOver.get(g); rowTop.set(g, yAcc); yAcc += H; });
  const yOf = (g) => rowTop.get(g) + H / 2;
  const nodes = units.filter((u) => !u.via).flatMap((u) => u.members.map((m) => ({ p: G.person(m), x: u.x + offX(u, m), y: yOf(u.g), g: u.g })));
  const pos = new Map(nodes.map((n) => [n.p.id, n]));

  // ----- lines -----
  const paths = [], marks = [];
  for (const x of fams) {
    const { f } = x, ps = x.ps.map((id) => pos.get(id)), kids = x.kids.map((id) => pos.get(id)), to = new Map();
    let couple = '', ax = x.steps.length ? startOf(x.steps[0]) : ps.length ? mean(ps.map((p) => p.x)) : null, ay;
    if (x.near) {
      const [l, r] = ps[0].x < ps[1].x ? ps : [ps[1], ps[0]];
      couple = `M${n1(l.x + W / 2)} ${l.y}H${n1(r.x - W / 2)}`; ay = l.y;
    } else if (ps.length === 2) {
      ay = Math.max(...ps.map((p) => p.y)) + H / 2 + 9 * (x.under + 1);
      const foot = (p) => { const mine = downs.get(p.p.id); return p.x + (mine.indexOf(x) - (mine.length - 1) / 2) * 12; };
      couple = rounded([[foot(ps[0]), ps[0].y + H / 2], [foot(ps[0]), ay], [foot(ps[1]), ay], [foot(ps[1]), ps[1].y + H / 2]], 5);
    } else if (ps.length) ay = ps[0].y + H / 2;
    if (ps.length === 2 && endedBy(f)) marks.push({ x: ax, y: ay, divorce: endedBy(f) });
    if (kids.length) {
      const busY = (st) => rowTop.get(st.g) - OVER - laneOf.get(st) * LANE;
      if (!ps.length) ay = busY(x.steps[0]);   // nobody over them: the line only joins the children
      const pts = [[ax, ay]];
      for (const st of x.steps) {
        const y = busY(st), from = pts.at(-1)[0];
        for (const id of st.kids) if (pos.has(id)) { const k = pos.get(id); to.set(id, couple + rounded([...pts, [from, y], [k.x, y], [k.x, k.y - H / 2]])); }
        if (st.via) pts.push([from, y], [st.via.x, y]);
      }
    }
    const d = couple + [...to.values()].map((t) => t.slice(couple.length)).join('');
    if (d) paths.push({ id: f.id, d, ids: [f.husband, f.wife, ...arr(f.children)].filter(Boolean), couple, to });
  }

  // row labels (their words are put in when the page is drawn, in the site's language)
  const minX = Math.min(...nodes.map((n) => n.x)) - W / 2;
  const labels = gens.map((g) => {
    const here = nodes.filter((n) => n.g === g), ys = here.filter((n) => !D.isPrivate(n.p)).map((n) => birthYear(n.p)).filter(Boolean).sort((a, b) => a - b);
    const years = ys.length >= 2 ? [ys[Math.floor(ys.length * 0.1)], ys[Math.ceil(ys.length * 0.9) - 1]] : ys.length ? [ys[0]] : [];
    return { g, y: yOf(g), h: H, gap: gapOver.get(g), years, count: here.length };
  });
  return { nodes, paths, marks, labels, minX, gens };
}
