// Where people stand in the trees (site/js/tree-layout.js for a whole tree, layout() in site/js/views/tree.js for the
// one around a person): no card over another, parents over their children, no two families' lines on top of each other.
// On made-up families, drawn at random but the same each time.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage ||= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
const D = await import('../site/js/data.js');
const { layoutOf, rounded, lanes, W, H } = await import('../site/js/tree-layout.js');
const { layout } = await import('../site/js/views/tree.js');
const { linesOf } = await import('../site/js/suggested-tree.js');

/** A tree to fill in: person(sex, year) and family(husband, wife, children) give ids. */
function family() {
  const people = {}, families = {};
  let n = 0, m = 0;
  const person = (sex, year, id = `p${++n}`) => { people[id] = { id, sex, name: { full: id, given: id }, childOf: [], spouseIn: [], events: [], ...(year ? { birth: { type: 'birth', date: { year } } } : {}) }; return id; };
  const child = (f, c) => { families[f].children.push(c); people[c].childOf.push(f); };
  const couple = (husband, wife, children = []) => {
    const id = `f${++m}`;
    families[id] = { id, husband, wife, children: [], events: [] };
    for (const p of [husband, wife]) if (p) people[p].spouseIn.push(id);
    for (const c of children) child(id, c);
    return id;
  };
  return { people, families, person, couple, child };
}

/** Ancestors of one person for `up` generations, each couple with other children who have families of their own. */
function large(seed, up, most) {
  let s = seed;
  const r = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const t = family(), count = () => Object.keys(t.people).length;
  const down = (id, left) => {
    const { sex, birth: { date: { year } } } = t.people[id];
    if (!left || year > 1990 || count() > most || r() < 0.3) return;
    for (let i = r() < 0.15 ? 2 + Math.floor(r() * 2) : 1; i > 0; i--) {
      const other = t.person(sex === 'M' ? 'F' : 'M', year + 2), f = sex === 'M' ? t.couple(id, other) : t.couple(other, id);
      if (r() < 0.15) t.couple(t.person('M', year - 28), t.person('F', year - 26), [other, t.person('F', year + 4)]);   // married in, with a family
      for (let k = Math.floor(r() * 5); k > 0; k--) { const c = t.person(r() < 0.5 ? 'M' : 'F', year + 24 + k * 2); t.child(f, c); down(c, left - 1); }
    }
  };
  const root = t.person('F', 1985);
  let row = [root];
  for (let g = 0; g < up; g++) row = row.flatMap((id) => {
    const { year } = t.people[id].birth.date;
    if (g > 2 && r() < 0.25) return [];
    const h = t.person('M', year - 32), w = t.person('F', year - 28), f = t.couple(h, w, [id]);
    for (let k = Math.floor(r() * 6); k > 0; k--) { const c = t.person(r() < 0.5 ? 'M' : 'F', year - 7 + k * 2); t.child(f, c); down(c, Math.min(g + 1, 4)); }
    return [h, w];
  });
  // some who were not related marry, in any generation, and some are in no family at all
  const ids = Object.keys(t.people);
  for (let i = 0; i < 4; i++) { const a = ids[Math.floor(r() * ids.length)], b = ids[Math.floor(r() * ids.length)]; if (a !== b) t.couple(a, b, [t.person('F', 1950)]); }
  t.person('M', 1900); t.person('F');
  t.couple(null, null, [t.person('M', 1890), t.person('F', 1893), t.person('M', 1896)]);
  return { ...t, root };
}

const treeOf = ({ people, families, root }) => {
  const person = (id) => people[id] || null, of = (ids) => ids.map((id) => families[id]);
  return { root, person, allPeople: () => Object.values(people), allFamilies: () => Object.values(families), parentFamilies: (p) => of(p.childOf), spouseFamilies: (p) => of(p.spouseIn),
    spouseIn: (f, p) => person(f.husband === p.id ? f.wife : f.husband) };
};
const places = (nodes) => new Map(nodes.map((n) => [n.p.id, n]));
const noneOverlap = (nodes, w, hOf) => {
  for (const a of nodes) for (const b of nodes) {
    if (a === b) break;
    assert.ok(Math.abs(a.x - b.x) >= w || Math.abs(a.y - b.y) >= (hOf(a) + hOf(b)) / 2, `${a.p.id} and ${b.p.id} stand apart`);
  }
};
/** The level parts of a line, [{ y, from, lo, hi }]. */
function levels(d) {
  const out = [];
  let x = 0, y = 0;
  for (const [, c, v] of d.matchAll(/([MLHQ])([-\d. ]+)/g)) {
    const ns = v.trim().split(' ').map(Number), [nx, ny] = c === 'H' ? [ns[0], y] : ns.slice(-2);
    if ((c === 'L' || c === 'H') && ny === y && nx !== x) out.push({ y, from: x, lo: Math.min(x, nx), hi: Math.max(x, nx) });
    [x, y] = [nx, ny];
  }
  return out;
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
for (const seed of SEEDS) test(`a whole tree, made up at random (${seed}): everybody once, no card over another, parents over their children`, () => {
  const t = large(seed, 5, 260), { nodes, paths } = layoutOf(treeOf(t)), at = places(nodes);
  assert.equal(nodes.length, Object.keys(t.people).length);
  assert.equal(at.size, nodes.length);
  assert.ok(nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)));
  noneOverlap(nodes, W, () => H);

  let families = 0, over = 0;
  for (const f of Object.values(t.families)) {
    const ps = [f.husband, f.wife].filter(Boolean).map((id) => at.get(id)), xs = f.children.map((id) => at.get(id).x);
    if (!ps.length || !xs.length) continue;
    const x = ps.reduce((sum, p) => sum + p.x, 0) / ps.length;
    families++; if (x >= Math.min(...xs) - W && x <= Math.max(...xs) + W) over++;
  }
  assert.ok(over / families > 0.85, `${over} of ${families} couples over their children`);

  // two families' lines are never on top of each other where they run to the side
  const runs = paths.flatMap((p) => levels(p.d).filter((l) => l.hi - l.lo > 15).map((l) => ({ ...l, id: p.id }))).sort((a, b) => a.y - b.y);
  for (const a of runs) for (const b of runs) if (a.id < b.id && a.y === b.y) assert.ok(a.hi <= b.lo || b.hi <= a.lo, `${a.id} and ${b.id} have lines of their own`);
});

test('a family with nobody married in from elsewhere: each couple exactly over the middle of their children, oldest left', () => {
  const t = family(), g = (y) => t.person('M', y), w = (y) => t.person('F', y);
  const a = g(1900), b = w(1902), kids = [g(1925), w(1928), g(1931)], more = [w(1950), g(1953), g(1956), w(1959)];
  const f = t.couple(a, b, [kids[2], kids[0], kids[1]]), f2 = t.couple(kids[0], w(1927), more);
  const at = places(layoutOf(treeOf({ ...t, root: kids[0] })).nodes), x = (id) => at.get(id).x;
  assert.ok(x(kids[0]) < x(kids[1]) && x(kids[1]) < x(kids[2]));
  const { wife } = t.families[f2];
  assert.ok(Math.abs((x(a) + x(b)) / 2 - (x(kids[0]) + x(kids[2])) / 2) < 1);
  assert.ok(Math.abs((x(kids[0]) + x(wife)) / 2 - (x(more[0]) + x(more[3])) / 2) < 1);
  assert.deepEqual(new Set(kids.map((k) => at.get(k).y)).size, 1, 'unmarried or not, they are in one row');
  assert.ok(t.families[f]);
});

test('married more than once: between the first two, and a line of their own to the third', () => {
  const t = family(), he = t.person('M', 1900), wives = [1902, 1905, 1910].map((y) => t.person('F', y)), kids = [1925, 1935, 1945].map((y) => t.person('F', y));
  const fs = wives.map((w, i) => t.couple(he, w, [kids[i]]));
  const { nodes, paths } = layoutOf(treeOf({ ...t, root: he })), at = places(nodes), x = (id) => at.get(id).x;
  assert.ok(x(wives[0]) < x(he) && x(he) < x(wives[1]) && x(wives[1]) < x(wives[2]));
  const third = paths.find((p) => p.id === fs[2]);
  assert.ok(levels(third.couple)[0].y > at.get(he).y + H / 2, 'under the cards');
  assert.ok(x(kids[0]) < x(kids[1]) && x(kids[1]) < x(kids[2]), 'the children of each marriage in the order of the marriages');
});

test('brothers and sisters whose parents are not in the tree stand together, joined by a line; a family of its own comes in one piece', () => {
  const t = family(), root = t.person('F', 1900), sibs = [1902, 1905].map((y) => t.person('M', y)), f = t.couple(null, null, [root, ...sibs]);
  const h = t.person('M', 1870), w = t.person('F', 1872), c = t.person('M', 1899), g = t.couple(h, w, [c]);
  const { nodes, paths } = layoutOf(treeOf({ ...t, root })), at = places(nodes);
  assert.ok(at.get(sibs[1]).x - at.get(root).x < 3 * W);
  assert.deepEqual([...paths.find((p) => p.id === f).to.keys()].sort(), [root, ...sibs].sort());
  assert.equal(at.get(h).y, at.get(w).y);
  assert.ok(at.get(c).y > at.get(h).y, 'the parents who are not connected are over their child');
  assert.equal(at.get(c).y, at.get(root).y, 'in the row of their time');
  assert.ok(paths.some((p) => p.id === g));
  const people = Object.fromEntries(nodes.map((n) => [n.p.id, n.p])), news = { ...t.families, [f]: { ...t.families[f], news: [] }, [g]: { ...t.families[g], news: [] } };
  assert.equal(linesOf({ people, families: news }, paths).dashed, '', 'nobody is new, so no line is dashed');
});

test('a tree of 2,500 people is laid out fast', () => {
  const t = large(11, 9, 2500), G = treeOf(t), from = performance.now();
  const { nodes } = layoutOf(G);
  assert.ok(nodes.length > 1500);
  assert.ok(performance.now() - from < 3000, `${Math.round(performance.now() - from)} ms`);
});

test('lanes: lines that pass each other get heights of their own, a short one under a long one', () => {
  assert.deepEqual(lanes([{ lo: 0, hi: 100 }, { lo: 20, hi: 40 }, { lo: 200, hi: 300 }]), [1, 0, 0]);
  assert.equal(rounded([[0, 0], [0, 20], [50, 20]]), 'M0 0L0 13Q0 20 7 20L50 20');
  assert.equal(rounded([[0, 0], [0, 20], [0, 50]]), 'M0 0L0 20L0 50', 'straight on');
});

test('the tree around one person', async (ctx) => {
  const realFetch = globalThis.fetch;
  const show = async (t) => { globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(JSON.stringify({ people: t.people, families: t.families, meta: {} })) : new Response('{}')); await D.loadTree(); };
  const check = (id, opts) => { const o = layout(id, opts); noneOverlap(o.nodes, o.W, (n) => n.small || o.H); return places(o.nodes); };
  try {
    await ctx.test('nobody over anybody, whoever is in the middle, also on a phone', async () => {
      const t = large(3, 4, 120);
      await show(t);
      for (const id of Object.keys(t.people)) for (const upright of [false, true]) {
        const o = layout(id, { upright }), twice = new Set(o.nodes.map((n) => n.p.id)).size < o.nodes.length;
        if (!twice) noneOverlap(o.nodes, o.W, (n) => n.small || o.H);
        const me = o.nodes.find((n) => n.role === 'center');
        assert.deepEqual([me.x, me.y], [0, 0]);
      }
    });
    await ctx.test('older brothers and sisters left, younger right; many are small cards, and the parents stay over the person', async () => {
      for (const many of [2, 8]) {
        const t = family(), sibs = Array.from({ length: many + 1 }, (_, i) => t.person('F', 1900 + i * 2)), me = sibs[1], wife = t.person('M', 1899);
        const pa = t.person('M', 1870), ma = t.person('F', 1872);
        t.couple(pa, ma, sibs); t.couple(wife, me, []);
        await show(t);
        for (const upright of [false, true]) {
          const at = check(me, { upright }), x = (id) => at.get(id).x;
          assert.ok(x(sibs[0]) < x(me) && x(me) < x(wife) && x(wife) < x(sibs[2]));
          assert.equal(Boolean(at.get(sibs[2]).small), many > 3);
          assert.ok(Math.abs((x(pa) + x(ma)) / 2) <= layout(me, { upright }).W, 'parents over the person, however many siblings');
        }
      }
    });
    await ctx.test('three marriages: each with its children together, and a line for each at a height of its own', async () => {
      const t = family(), he = t.person('M', 1900), wives = [1902, 1905, 1910].map((y) => t.person('F', y)), kids = wives.map((_, i) => [0, 1].map((k) => t.person('F', 1925 + i * 8 + k)));
      wives.forEach((w, i) => t.couple(he, w, kids[i]));
      await show(t);
      const at = check(he), x = (id) => at.get(id).x, order = kids.flat().map(x);
      assert.ok(x(wives[0]) < 0 && x(wives[1]) > 0 && x(wives[2]) > x(wives[1]));
      assert.deepEqual(order, [...order].sort((a, b) => a - b));
      const { lines } = layout(he), level = lines.flatMap(levels).filter((l) => l.y > 40 && l.hi - l.lo > 15);
      for (const a of level) for (const b of level) if (a.y === b.y && Math.abs(a.from - b.from) > 15) assert.ok(a.hi <= b.lo || b.hi <= a.lo);
    });
  } finally { globalThis.fetch = realFetch; }
});
