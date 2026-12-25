// The facts of the start page (site/js/facts.js): what is counted from the tree, which findings are told, and that
// another one comes each time. Made-up people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyFacts, pickFact, toldFacts } from '../site/js/facts.js';

const on = (raw) => { const [y, m, d] = raw.split('-').map(Number); return { date: { raw, year: y, month: m || null, day: d || null } }; };
const someone = (id, given, birth, death, more = {}) => ({ id, name: { given, surname: 'Quarrel' }, birth: birth && on(birth), death: death && on(death), childOf: [], spouseIn: [], ...more });
const of = (facts, kind) => facts.filter((f) => f.kind === kind);

function family() {
  const people = {}, add = (...x) => { const p = someone(...x); people[p.id] = p; return p.id; };
  add('A', 'Oswin', '1840-03-02', '1933-03-01', { spouseIn: ['F1'] });
  add('B', 'Edda', '1845-06-10', '1938-06-10', { spouseIn: ['F1'] });
  const kids = ['1870-01-01', '1872-01-01', '1874-01-01', '1876-01-01', '1878-01-01', '1880-05-05', '1880-05-06', '1896-03-02'].map((d, i) => add(`K${i}`, ['Tom', 'Ann', 'Tom', 'Ann', 'Tom', 'Tom', 'Ann', 'Tom'][i], d, null));
  return { people, families: { F1: { id: 'F1', husband: 'A', wife: 'B', children: kids, events: [{ type: 'marriage', ...on('1868-09-01') }] } } };
}

test('what is remarkable is counted from exact dates', () => {
  const facts = familyFacts(family());
  assert.deepEqual(of(facts, 'age').map((f) => [f.people[0], f.n, f.most || false]), [['A', 92, false], ['B', 93, true]], 'the day before a birthday is a year less');
  assert.deepEqual(of(facts, 'marriage').map((f) => [f.people, f.n]), [[['A', 'B'], 64]], 'until the first of them died');
  assert.deepEqual(of(facts, 'children').map((f) => f.n), [8]);
  assert.deepEqual(of(facts, 'twins').map((f) => [f.people, f.year]), [[['K5', 'K6'], 1880]]);
  assert.deepEqual(of(facts, 'birthday').map((f) => [f.people, f.month, f.day]), [[['A', 'K7'], 3, 2]]);
  assert.deepEqual(of(facts, 'late').map((f) => [f.people, f.n]), [[['A', 'K7'], 56]]);
  assert.deepEqual(of(facts, 'name').map((f) => [f.name, f.n]), [['Tom', 5]]);
});

test('guesses, hidden people, a divorce and adopted children give no facts', () => {
  const t = family();
  t.people.A.birth.date.raw = 'ABT 1840';
  t.people.B.redacted = true;
  t.families.F1.events.push({ type: 'divorce' });
  assert.deepEqual(familyFacts(t).map((f) => f.kind), ['twins', 'name']);
  const u = family();
  u.people.K7.parentKinds = { F1: 'adopted' };
  assert.deepEqual([...of(familyFacts(u), 'late'), ...of(familyFacts(u), 'birthday'), ...of(familyFacts(u), 'children')], []);
  assert.deepEqual(familyFacts({ people: {}, families: {} }), []);
});

test('a finding is told only with a sentence of its own, at least probable and not marked as wrong', () => {
  const t = family(), f = (id, more) => ({ id, title: 'Licence, 1861', confidence: 'probable', tell: 'He had a licence to keep bees.', ...more });
  t.people.A.research = { findings: [f('g-f1'), f('g-f2', { tell: undefined }), f('g-f3', { confidence: 'possible' }), f('g-f4', { rejected: { at: '2026-01-01' } })] };
  assert.deepEqual(toldFacts(t).map((x) => [x.finding, x.text, x.confidence]), [['g-f1', 'He had a licence to keep bees.', 'probable']]);
  t.people.A.redacted = true;
  assert.deepEqual(toldFacts(t), []);
});

test('another one comes each time, and what is written comes most', () => {
  const facts = [{ id: 'told:1', kind: 'told' }, { id: 'told:2', kind: 'told' }, { id: 'age:1', kind: 'age' }];
  assert.equal(pickFact([], []), null);
  assert.equal(pickFact(facts, ['told:1', 'age:1'], () => 0.99).id, 'told:2');
  assert.equal(pickFact(facts, [], () => 0).kind, 'told');
  assert.equal(pickFact(facts, [], () => 0.9).kind, 'age');
  for (let i = 0; i < 20; i++) assert.notEqual(pickFact(facts, ['told:1', 'told:2', 'age:1']).id, 'age:1', 'not the one shown last');
  assert.equal(pickFact([facts[0]], ['told:1']).id, 'told:1');
});
