// Who a face most likely is (server/likely-names.mjs), and what people said about it (core/face-answers.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { createService } from '../server/service.mjs';
import { createLikely, measure } from '../server/likely-names.mjs';
import { buildCase, systemPrompt } from '../server/dating/analyze.mjs';
import { revert } from '../core/revert.mjs';
import { tmpdir } from './helpers.mjs';

// a small family: Ann and Bo, their children Cat (1900) and Dan (1930), and Eve, a friend
const P = { A: ['Ann Berg', 'F', 1875, 1950], B: ['Bo Berg', 'M', 1870, 1940], C: ['Cat Berg', 'F', 1900, 1980], D: ['Dan Berg', 'M', 1930, null], E: ['Eve Dahl', 'F', 1901, 1990] };
function made(photos, tagRows = {}, dates = {}, answers = new Map()) {
  const life = (id) => P[id] && { id, name: P[id][0], sex: P[id][1], birth: P[id][2], death: P[id][3] };
  const fam = { F1: { id: 'F1', husband: 'B', wife: 'A', children: ['C', 'D'] } };
  const catalog = { list: () => photos, people: () => ({ A: {}, B: {}, C: { childOf: ['F1'] }, D: { childOf: ['F1'] }, E: {} }), families: () => fam, life, albums: () => [],
    familiesAsParent: (id) => (['A', 'B'].includes(id) ? [{ id: 'F1', parents: ['B', 'A'], children: [life('C'), life('D')] }] : []) };
  const o = { catalog, tags: (k) => tagRows[k] || [], dating: (k) => dates[k] || null, answers };
  return { ...o, likely: createLikely(o) };
}
const photo = (key, sourceTagged = [], x = {}) => ({ key, local: `${key}.jpg`, title: null, album: null, sourceTagged, ...x });
const face = { x: 0.1, y: 0.1, w: 0.2, h: 0.2, status: 'confirmed', person_id: null, label: null, note: null };
const ids = (r) => r.names.map((n) => n.id);

test('the names that came with the photo come first, then family; the wrong sex and age go down', () => {
  const { likely } = made([photo('p', ['A', 'B'])], {}, { p: { status: 'dated', estimate: { year: 1910, from: 1908, to: 1912 } } });
  const woman = likely.forFace({ key: 'p', face: { ...face, label: 'Woman/girl about 30–40' } });
  assert.equal(woman.names[0].id, 'A');
  assert.deepEqual(woman.names[0].reasons[0], { why: 'named' });
  assert.ok(woman.strong);
  const girl = likely.forFace({ key: 'p', face: { ...face, label: 'Woman/girl about 9–11' } }, 9);
  assert.ok(ids(girl).includes('C'));
  assert.equal(girl.names.find((n) => n.id === 'C').reasons[0].ofName, 'Ann Berg', 'and why: her child');
  assert.ok(!ids(girl).includes('D'), 'born twenty years later');
});

test('only a date somebody decided rules anyone out', () => {
  const at = (status) => made([photo('p', ['D'])], {}, { p: { status, estimate: { year: 1910, from: 1910, to: 1910 } } }).likely.forFace({ key: 'p', face }, 9);
  assert.ok(ids(at('dated')).includes('D'), 'an estimate may be wrong');
  assert.ok(!ids(at('manual')).includes('D'));
});

test('someone on another face, or said not to be it, is not offered; other photos and captions help', () => {
  const placed = { ...face, x: 0.6, person_id: 'A' };
  assert.ok(!ids(made([photo('p', ['A', 'B'])], { p: [placed] }).likely.forFace({ key: 'p', face })).includes('A'));
  const no = new Map([['p', [{ ...face, x: 0.12, answer: 'no', person: 'B', actor: 'user:1' }]]]);
  assert.ok(!ids(made([photo('p', ['A', 'B'])], {}, {}, no).likely.forFace({ key: 'p', face })).includes('B'), 'also when the box moved a little');
  const often = made([photo('p', ['C']), photo('q', ['C', 'E']), photo('r', ['C', 'E'])]).likely.forFace({ key: 'p', face }, 9);
  assert.deepEqual(often.names.find((n) => n.id === 'E').reasons[0], { why: 'together', n: 2, of: 'C', ofName: 'Cat Berg' });
  assert.equal(made([photo('p', [], { title: 'Eve Dahl at the fair' })]).likely.forFace({ key: 'p', face }).names[0].id, 'E');
  // the same picture twice is no evidence about itself
  assert.deepEqual(ids(made([photo('p', ['C']), photo('copy', ['C', 'E'], { local: 'p.jpg' })]).likely.forFace({ key: 'p', face }, 9)).filter((x) => x === 'E'), []);
});

test('measuring hides the name it looks for', () => {
  const m = measure(made([photo('p', ['A', 'B']), photo('q', [])], { p: [{ ...face, person_id: 'A', source: 'manual' }], q: [{ ...face, person_id: 'E', source: 'ai' }] }));
  assert.deepEqual([m.alone.n, m.others.n, m.which.n], [2, 2, 1]);
  assert.equal(m.which.top3Pct, 100);
  assert.equal(m.alone.first, 0, 'with nothing known, nothing is claimed');
  assert.equal(m.alone.none, 2);
});

test('answers stay: a no is not offered again, a relative is not overruled by the AI, and undoing counts', () => {
  const file = path.join(tmpdir('answers'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db); storeTree(db);
  db.close();
  const svc = createService(file);
  const key = 'media/photos/hartwell-family-1880.jpg';
  const [p1, p2] = svc.catalog.get(key).sourceTagged, other = Object.keys(svc.catalog.people()).find((id) => !svc.catalog.get(key).sourceTagged.includes(id));
  const box = (x) => ({ x, y: 0.1, w: 0.1, h: 0.15 });
  const run = (people) => svc.storeRun(key, { model: 'm', promptVersion: 'v', observations: { refs: { P1: p1, P2: p2 }, people: people.map(([ref, x]) => ({ ref, identification: ref ? 'likely' : 'unknown', how: '', sex: 'unknown', ageMin: null, ageMax: null, boxNorm: box(x) })) } });
  const tags = () => svc.db.tagsFor(key).filter((t) => t.x != null).sort((a, b) => a.x - b.x);
  const carl = { actor: 'user:7', name: 'Carl' }, vera = { actor: 'user:8', name: 'Vera' }, vic = { actor: 'user:9', name: 'Vic' };

  run([['P1', 0.1], [null, 0.5]]);
  assert.deepEqual(tags().map((t) => t.person_id), [p1, null]);
  // no: the name goes, and does not come back with the next look, nor in the list
  svc.answerFace(tags()[0].id, { person: p1, no: true }, carl, true);
  assert.equal(tags()[0].person_id, null);
  const undo = svc.db.auditQuery({ action: 'photo.tag.update' })[0].id;
  // two relatives think it is somebody: the first stays in front, both are shown
  svc.answerFace(tags()[1].id, { person: other }, vera, false);
  svc.answerFace(tags()[1].id, { person: p2 }, vic, false);
  const f = svc.faces({ actor: vera.actor }).toCheck[0];
  assert.deepEqual([f.person, f.answers.map((a) => a.by)], [other, ['Vera', 'Vic']]);
  run([['P1', 0.11], ['P2', 0.51]]);
  assert.deepEqual(tags().map((t) => t.person_id), [null, other], 'the AI looked again');
  assert.ok(!svc.faces().unnamed[0].likely.some((x) => x.id === p1));
  svc.answerFace(tags()[0].id, { unknown: true }, vera, false);
  assert.deepEqual([svc.faces({ actor: vera.actor }).unnamed[0].passed, svc.faces({ actor: vic.actor }).unnamed[0].passed], [true, false]);
  // what the AI is told: a guess is no fact, and what it is not
  const { text } = buildCase(svc.catalog.get(key), svc.ctxFor(svc.catalog.get(key)), { width: 1000, height: 1000 });
  assert.match(text, /this is not P\d+/);
  assert.match(text, /somebody thinks this is P\d+/);
  assert.ok(!systemPrompt().includes('resemblance'));
  // undoing the no puts the name back and forgets the no
  revert(svc.db, undo, { actor: 'user:7', role: 'admin' });
  assert.ok(svc.faces().toCheck.some((x) => x.person === p1));
  // taking back what you said yourself, on the page
  const at = () => tags().map((t) => [t.person_id, t.status]);
  const before = at();
  svc.answerFace(tags()[1].id, { person: p2 }, carl, true);
  svc.takeBackAnswer(tags()[1].id, carl);
  assert.deepEqual(at(), before, 'named, then not');
  svc.takeBackAnswer(tags()[1].id, vic);
  assert.deepEqual(at(), before, 'what others see in front does not change');
  assert.throws(() => svc.takeBackAnswer(tags()[1].id, vic), /not said anything/);
  svc.takeBackAnswer(tags()[1].id, vera);
  assert.deepEqual(at()[1], [null, 'suggested'], 'a viewer takes back a suggestion');
  svc.db.close();
});
