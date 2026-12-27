// Who is drawn where in the tree with suggestions (site/js/suggested-tree.js), on a made-up family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestedTree } from '../site/js/suggested-tree.js';

// oskar + anna -> jacob, mary; jacob's own family: ida and a child without another parent; far: somebody not related
const TREE = () => ({
  people: Object.fromEntries(Object.entries({ oskar: ['M', [], ['A']], anna: ['F', [], ['A']], jacob: ['M', ['A'], ['B']], mary: ['F', ['A'], []], ida: ['F', ['B'], []], far: ['M', [], []], alone: ['F', [], []] })
    .map(([id, [sex, childOf, spouseIn]]) => [id, { id, sex, name: { full: id }, childOf, spouseIn }])),
  families: { A: { id: 'A', husband: 'oskar', wife: 'anna', children: ['jacob', 'mary'], events: [] }, B: { id: 'B', husband: 'jacob', wife: null, children: ['ida'], events: [] } },
  merged: { old: 'far' },
});
const rel = (as, name, sex, more = {}) => ({ relative: { as, id: null, name, sex, born: null, died: null, same: false, ...more }, families: [] });
/** items: { <id>: [person, change, view, payload] } */
const build = (items, tree = TREE()) => {
  const proposals = Object.entries(items).map(([id, [person, , , payload]]) => ({ id: Number(id), kind: 'tree-fix', payload: { person, ...payload } }));
  return suggestedTree(tree, { proposals, views: Object.fromEntries(Object.entries(items).map(([id, [person, change, view]]) => [id, { people: [person], change, certainty: { level: 'sure' }, ...view }])) });
};
const familyOf = (c, id) => c.families[c.people[id].childOf[0]];

test('a found parent takes the free place, and brothers and sisters share one', () => {
  const tree = TREE(); tree.families.A.husband = null; tree.people.oskar.spouseIn = [];
  const { charts: [c], left } = build({ 1: ['jacob', rel('parent', 'Óskar Quill', 'M')], 2: ['mary', rel('parent', 'Oskar Quill', 'M')] }, tree);
  assert.deepEqual([c.fresh, left], [1, 0]);
  assert.deepEqual(c.people['new:1'].items, [1, 2], 'one card with both items');
  assert.equal(familyOf(c, 'jacob').husband, 'new:1');
  assert.deepEqual(familyOf(c, 'jacob').news, ['new:1'], 'only the link to the new one is new');
  assert.equal(tree.families.A.husband, null, 'the tree itself is not changed');
});

test('a second father gets a family of his own, and does not take the place of the first', () => {
  const { charts: [c] } = build({ 1: ['jacob', rel('parent', 'Peter', 'M')] });
  assert.equal(c.people.jacob.childOf.length, 2);
  assert.equal(c.families.A.husband, 'oskar');
});

test('a line of ancestors past the tree is drawn to its end, in whatever order it came', () => {
  const { charts: [c], left } = build({ 1: ['anna', rel('parent', 'Hans', 'M'), { on: { waits: 3 } }], 3: ['anna', rel('parent', 'Else', 'F'), { on: { waits: 5 } }], 5: ['anna', rel('parent', 'Jens', 'M')] });
  assert.deepEqual([c.root, c.fresh, left], ['anna', 3, 0]);
  assert.equal(familyOf(c, 'new:3').husband, 'new:1');
  assert.equal(familyOf(c, 'new:5').wife, 'new:3');
});

test('a child joins the family its record speaks of, and is with the one parent when nobody knows', () => {
  const asks = { families: [{ id: 'A' }] };
  const { charts: [c] } = build({ 1: ['oskar', { ...rel('child', 'Emil', 'M'), ...asks }, { hints: { pick: 'A' } }], 2: ['oskar', { ...rel('child', 'Otto', 'M'), ...asks }], 3: ['oskar', { ...rel('child', 'Eva', 'F'), ...asks }] });
  assert.ok(c.families.A.children.includes('new:1'));
  const own = familyOf(c, 'new:2');
  assert.deepEqual([own.husband, own.wife, own.children], ['oskar', null, ['new:2', 'new:3']]);
});

test('a partner is the other parent only when the records say so', () => {
  const asks = { spouse: { id: null, name: 'Lise', sex: 'F', same: false }, families: [{ id: 'B' }] };
  assert.equal(build({ 1: ['jacob', asks, { hints: { pick: 'B' } }] }).charts[0].families.B.wife, 'new:1');
  const c = build({ 1: ['jacob', asks] }).charts[0];
  assert.equal(c.families.B.wife, null);
  assert.equal(c.people.jacob.spouseIn.length, 2);
});

test('corrections are marks, families that are not close are apart, and what is said twice is one', () => {
  const { charts, left } = build({
    1: ['oskar', { fields: [{ field: 'occupation' }], families: [] }], 2: ['old', { fields: [{ field: 'birthDate' }], families: [] }], 3: ['anna', rel('parent', 'Jens', 'M'), { others: [5], repeats: [4, 5] }],
    4: ['anna', rel('parent', 'Jens', 'M'), { repeatOf: 3 }], 5: ['anna', rel('parent', 'Ole', 'M'), { repeatOf: 3 }], 6: ['nobody', rel('parent', 'X', 'M')], 7: ['anna', rel('parent', 'Y', 'M'), { on: { waits: 99 } }], 8: ['anna', null, { on: { gone: true } }],
  });
  assert.deepEqual(charts.map((c) => [c.root, c.fresh, c.marks]), [['anna', 1, 1], ['far', 0, 1]], 'a merged person is who they are now');
  assert.equal(left, 2);
  assert.ok(charts[0].people['new:3'].choose);
  assert.deepEqual(charts[0].people.oskar.items, [1]);
  assert.equal(charts[0].people.alone, undefined);
});

test('another answer that somebody hangs on has a place of its own', () => {
  const { charts: [c], left } = build({ 3: ['anna', rel('parent', 'Jens', 'M'), { others: [5], repeats: [5] }], 5: ['anna', rel('parent', 'Ole', 'M'), { repeatOf: 3 }], 6: ['anna', rel('parent', 'Per', 'M'), { on: { waits: 5 } }] });
  assert.equal(left, 0);
  assert.equal(familyOf(c, 'new:5').husband, 'new:6');
  assert.deepEqual(c.people['new:5'].items, [3], 'it opens the item it stands in');
});

test('somebody who is in the tree already gets a new link, not a second card', () => {
  const { charts: [c] } = build({ 1: ['far', { ...rel('parent', 'alone', 'F', { id: 'alone' }) }] });
  assert.equal(c.fresh, 0);
  assert.equal(familyOf(c, 'far').wife, 'alone');
  assert.deepEqual([c.people.far.items, c.people.alone.items], [[1], [1]]);
});

test('a long row of families is several charts, each small enough to look through, and nothing is left out', () => {
  const people = {}, families = {}, items = {};
  for (let i = 0; i < 200; i++) { people[`p${i}`] = { id: `p${i}`, sex: 'M', name: { full: `p${i}` }, childOf: i ? [`f${i - 1}`] : [], spouseIn: i < 199 ? [`f${i}`] : [] }; if (i < 199) families[`f${i}`] = { id: `f${i}`, husband: `p${i}`, wife: null, children: [`p${i + 1}`], events: [] }; items[i + 1] = [`p${i}`, i % 2 ? { fields: [], families: [] } : rel('parent', `Mother ${i}`, 'F')]; }
  const { charts, left } = build(items, { people, families, merged: {} });
  assert.equal(left, 0);
  assert.ok(charts.length > 8 && charts.every((c) => c.fresh + c.marks <= 24 && Object.keys(c.people).length < 60), `${charts.length} charts`);
  assert.equal(charts.reduce((n, c) => n + c.fresh, 0), 100);
  assert.deepEqual([...new Set(charts.flatMap((c) => Object.values(c.people).flatMap((p) => p.items)))].length, 200);
});
