// A divorced couple in the trees (site/js/views/tree.js, fulltree.js, and the tree with suggestions that is laid out
// by fulltree.js): their line is not the line of a couple who are together. On a made-up family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endedBy } from '../site/js/days.js';

const ev = (type, year) => ({ type, ...(year ? { date: { year } } : {}) });

test('what counts as a divorce', () => {
  assert.equal(endedBy({ events: [ev('marriage', 1950)] }), null, 'married');
  assert.equal(endedBy({ events: [] }), null, 'never married');
  assert.equal(endedBy(null), null);
  assert.equal(endedBy({ events: [ev('marriage', 1950), ev('divorce', 1960)] }).date.year, 1960, 'with a date');
  assert.ok(endedBy({ events: [ev('marriage', 1950), ev('divorce')] }), 'without a date');
  assert.ok(endedBy({ events: [ev('divorce')] }), 'a divorce alone');
  assert.equal(endedBy({ events: [ev('marriage', 1950), ev('divorce', 1960), ev('marriage', 1965)] }), null, 'married each other again');
  assert.equal(endedBy({ events: [ev('marriage', 1950), ev('divorce', 1960), ev('marriage', 1965), ev('divorce', 1970)] }).date.year, 1970, 'and divorced again');
});

// otto + vera (divorced 1960) -> kai;  otto + ruth (married 1962) -> lena;  vera's parents emil + dora (divorced, no date);
// otto's parents hans (died 1950) + greta, married;  kai + mia, never married -> noa
const TREE = () => {
  const fams = {
    A: ['otto', 'vera', ['kai'], [ev('marriage', 1950), ev('divorce', 1960)]],
    B: ['otto', 'ruth', ['lena'], [ev('marriage', 1962)]],
    C: ['emil', 'dora', ['vera'], [ev('divorce')]],
    D: ['hans', 'greta', ['otto'], [ev('marriage', 1920)]],
    E: ['kai', 'mia', ['noa'], []],
  };
  const sexes = { otto: 'M', vera: 'F', ruth: 'F', emil: 'M', dora: 'F', hans: 'M', greta: 'F', kai: 'M', mia: 'F', lena: 'F', noa: 'F' };
  const people = Object.fromEntries(Object.entries(sexes).map(([id, sex]) => [id, { id, sex, name: { full: id, given: id }, childOf: [], spouseIn: [], events: [] }]));
  people.hans.events.push(ev('death', 1950));
  const families = {};
  for (const [id, [husband, wife, children, events]] of Object.entries(fams)) {
    families[id] = { id, husband, wife, children, events };
    people[husband].spouseIn.push(id); people[wife].spouseIn.push(id);
    for (const c of children) people[c].childOf.push(id);
  }
  return { people, families, root: 'kai' };
};

test('the trees mark the divorced couples, and nobody else', async () => {
  const store = new Map();
  globalThis.localStorage ||= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(JSON.stringify(TREE())) : new Response('{}'));
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const { layout, divorceMarks, divorceKey } = await import('../site/js/views/tree.js');
    const { layoutOf } = await import('../site/js/views/fulltree.js');
    const between = (nodes, m, a, b) => {
      const [l, r] = [a, b].map((id) => nodes.find((n) => n.p.id === id)).sort((p, q) => p.x - q.x);
      return l.y === r.y && m.y === l.y && m.x > l.x && m.x < r.x;
    };

    // the tree of one person: kai's parents and his mother's parents are divorced; his father's parents and he himself are not
    let t = layout('kai');
    assert.equal(t.marks.length, 2);
    assert.ok(t.marks.some((m) => between(t.nodes, m, 'otto', 'vera') && m.divorce.date.year === 1960));
    assert.ok(t.marks.some((m) => between(t.nodes, m, 'emil', 'dora') && !m.divorce.date), 'a divorce without a date');
    assert.equal(t.divorced.length, 2, 'their two lines are apart from the others');
    assert.ok(t.lines.length > 2);
    for (const d of t.divorced) assert.ok(!t.lines.includes(d));

    // married again: the first wife is marked, the second is not
    t = layout('otto');
    assert.equal(t.marks.length, 1);
    const [otto, vera, ruth] = ['otto', 'vera', 'ruth'].map((id) => t.nodes.find((n) => n.p.id === id));
    assert.ok(vera.x < ruth.x && otto.x < vera.x, 'otto, vera, ruth side by side');
    assert.ok(between(t.nodes, t.marks[0], 'otto', 'vera'));

    assert.ok(t.nodes.some((n) => n.p.id === 'greta'), 'his parents are above him: a widow is not divorced');

    // a couple who never married: as before
    assert.deepEqual(layout('noa').marks.filter((m) => between(layout('noa').nodes, m, 'kai', 'mia')), []);
    assert.deepEqual(layout('lena').divorced, [], 'a tree without a divorce has no dashed line');

    // the whole tree: the same two couples
    const full = layoutOf({ ...D, root: 'kai' });
    assert.equal(full.marks.length, 2);
    assert.deepEqual(full.marks.map((m) => m.divorce.date?.year ?? null).sort(), [1960, null]);
    assert.ok(full.marks.some((m) => between(full.nodes, m, 'emil', 'dora')));
    assert.equal(full.paths.length, 5, 'every family still has its lines');

    // drawn: a mark for each, with what it means; nothing at all in a tree without a divorce
    const svg = String(divorceMarks(full.marks, { w: 100, h: 100, ox: 0, oy: 0 }));
    assert.equal(svg.match(/class="tree-divorce"/g).length, 2);
    assert.match(svg, /<title>divorced 1960<\/title>/);
    assert.match(svg, /<title>divorced<\/title>/);
    assert.match(String(divorceKey(full.marks)), /Divorced/);
    assert.equal(String(divorceMarks([], { w: 1, h: 1, ox: 0, oy: 0 })), '');
    assert.equal(String(divorceKey([])), '');
  } finally { globalThis.fetch = realFetch; }
});
