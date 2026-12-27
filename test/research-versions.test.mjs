// Tree fixes that answer the same question are one item: the same father proposed again, the parents of somebody who
// waits in two versions, and two answers of which the tree can hold one. The demo family and made-up findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { versionsOf } from '../core/research/versions.mjs';
import { newNames } from '../core/research/lines.mjs';
import { tmpdir } from './helpers.mjs';

const parent = (given, surname, sex, more = {}) => ({ relative: { as: 'parent', person: { given, surname, sex, ...more } } });
const fix = (id, change, more = {}) => ({ id, payload: { person: 'I1', confidence: 'probable', change, ...more } });
const ids = (fixes) => versionsOf(fixes).map((v) => [v.ids, v.others]);

test('the parents of somebody who waits in two versions are the parents of one person', () => {
  const fixes = [
    fix(1, parent('Oswin', 'Quarrel', 'M'), { finding: 'a-f1' }), fix(2, parent('Oswin', 'Quarrel', 'M', { birthDate: '1770' }), { finding: 'b-f1' }),
    fix(3, parent('Tobias', 'Quarrel', 'M'), { on: 'a-f1', finding: 'a-f2' }), fix(4, parent('Tobias', 'Quarrel', 'M', { birthDate: 'about 1740' }), { on: '#2', finding: 'b-f2' }),
    fix(5, parent('Jory', 'Quarrel', 'M'), { on: 'a-f2' }), fix(6, parent('Jory', 'Quarrel', 'M', { deathDate: '1790' }), { on: 'b-f2' }),
  ];
  assert.deepEqual(ids(fixes), [[[2, 1], []], [[4, 3], []], [[6, 5], []]], 'all the way up');
  assert.deepEqual(ids([fix(1, parent('Oswin', 'Quarrel', 'M')), fix(2, parent('Oswin', 'Pask Quarrel', 'M'))]), [[[2, 1], []]], 'a name with less in it');
});

test('two fathers, or two birth places, are one item with a choice; two children and two trades are not', () => {
  const two = [fix(1, parent('Oswin', 'Quarrel', 'M'), { confidence: 'confirmed' }), fix(2, parent('Cador', 'Pask', 'M', { birthDate: '1770' })), fix(3, parent('Wenna', 'Pask', 'F'))];
  assert.deepEqual(ids(two), [[[1, 2], [2]]], 'the surest first, and the mother apart');
  const place = (id, birthPlace, more = {}) => fix(id, { fields: { birthPlace, ...more } });
  assert.deepEqual(ids([place(1, 'Millbrook'), place(2, 'Hillside', { birthDate: '1770' }), place(3, 'Hillside')]), [[[2, 3, 1], [1]]]);
  assert.deepEqual(ids([fix(1, { fields: { occupation: 'Smith' } }), fix(2, { fields: { occupation: 'Baker' } })]), []);
  const child = (id, given) => fix(id, { relative: { as: 'child', person: { given, surname: 'Quarrel', sex: 'M' } } });
  assert.deepEqual(ids([child(1, 'Oswin'), child(2, 'Cador')]), []);
});

test('an answer that others hang on takes the other one in; with people on both, each stands alone and says so', () => {
  const a = fix(1, parent('Oswin', 'Quarrel', 'M'), { finding: 'a-f1' }), b = fix(2, parent('Cador', 'Pask', 'M'), { finding: 'b-f1', confidence: 'confirmed' });
  const onA = fix(3, parent('Tobias', 'Quarrel', 'M'), { on: 'a-f1' }), onB = fix(4, parent('Denzil', 'Pask', 'M'), { on: 'b-f1' });
  assert.deepEqual(ids([a, b, onA]), [[[1, 2], [2]]]);
  assert.deepEqual(versionsOf([a, b, onA, onB]).map((v) => [v.ids, v.elsewhere]), [[[1], [2]], [[2], [1]]], 'the two grandfathers are not two answers');
});

/** The demo tree in the database, with somebody in it who has no parents. */
function stored(name) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const t = JSON.parse(treeJson(db).json), who = Object.keys(t.people).find((id) => !t.people[id].childOf?.length && t.people[id].isDeceased);
  const add = (change, more = {}) => S.addProposal(db, { kind: 'tree-fix', title: `${change.relative?.person.given || 'Fields'}`, payload: { person: who, confidence: 'probable', change, ...more } });
  return { db, who, add };
}
const look = (db) => { const t = JSON.parse(treeJson(db).json); return queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: t.merged || {}, proposals: S.listProposals(db, 'open') }).views; };
const state = (db, id) => S.getProposal(db, id).state;

test('approving a version takes off the others, and those of the parents above it', () => {
  const { db, who, add } = stored('versions-line');
  const old = add(parent('Oswin', 'Quarrel', 'M')), now = add(parent('Oswin', 'Quarrel', 'M', { birthDate: '1770' }));
  const above = add(parent('Tobias', 'Quarrel', 'M'), { on: `#${old}` }), again = add(parent('Tobias', 'Quarrel', 'M', { birthDate: 'about 1740' }), { on: `#${now}` });
  const v = look(db);
  assert.deepEqual([v[now].repeats, v[again].repeats, v[now].others], [[old], [above], undefined]);
  assert.deepEqual(v[now].line.map((s) => [s.id, s.on]), [[now, null], [again, now]], 'one line, not two');
  assert.deepEqual(newNames(db, [who]).map((p) => p.id).sort((x, y) => x - y), [now, again], 'research goes on from one of them');
  O.decide(db, now, true, { by: 'admin' });
  assert.deepEqual([old, above, again].map((id) => state(db, id)), ['withdrawn', 'open', 'open']);
  assert.deepEqual(look(db)[again].repeats, [above], 'still one item, now on the person in the tree');
  O.decide(db, again, true, { by: 'admin' });
  assert.equal(state(db, above), 'withdrawn');
});

test('a version with more in it that stays on the list does not hold up its parents', () => {
  const { db, add } = stored('versions-more');
  const more = add(parent('Oswin', 'Quarrel', 'M', { deathDate: '1830' })), less = add(parent('Oswin', 'Quarrel', 'M'));
  const above = add(parent('Tobias', 'Quarrel', 'M'), { on: `#${more}` });
  O.decide(db, less, true, { by: 'admin' });
  assert.equal(state(db, more), 'open', 'it knows when he died');
  O.decide(db, above, true, { by: 'admin' });
  assert.equal(state(db, above), 'approved');
});

test('approving one of two fathers takes the other off the list, and puts nobody above him on the wrong man', () => {
  const { db, add } = stored('versions-choice');
  const one = add(parent('Oswin', 'Quarrel', 'M'), { confidence: 'confirmed' }), other = add(parent('Cador', 'Pask', 'M'));
  const v = look(db);
  assert.deepEqual([v[one].others, v[other].repeatOf], [[other], one]);
  O.decide(db, one, true, { by: 'admin' });
  const p = S.getProposal(db, other);
  assert.deepEqual([p.state, p.payload.crosscheck.rule, p.payload.crosscheck.like], ['withdrawn', 'other-answer', undefined]);

  const b = stored('versions-choice-held');
  const right = b.add(parent('Oswin', 'Quarrel', 'M')), wrong = b.add(parent('Cador', 'Pask', 'M')), above = b.add(parent('Denzil', 'Pask', 'M'), { on: `#${wrong}` });
  O.decide(b.db, right, true, { by: 'admin' });
  assert.deepEqual([state(b.db, wrong), state(b.db, above)], ['open', 'open'], 'somebody hangs on him, so the reader says no themselves');
  const w = look(b.db)[wrong];
  assert.deepEqual([w.change.relative.second, w.stamp], ['Oswin Quarrel', undefined], 'a second father cannot be ticked with others');
});

test('of two birth dates the one not chosen leaves the list, unless it says something else too', () => {
  const { db, add } = stored('versions-dates');
  const a = add({ fields: { birthDate: '1801-02-03' } }), b = add({ fields: { birthDate: '1803-05-06' } }), c = add({ fields: { birthDate: '1803-05-06', occupation: 'Smith' } });
  assert.deepEqual(look(db)[c].others, [a]);
  O.decide(db, a, true, { by: 'admin' });
  assert.deepEqual([state(db, b), state(db, c)], ['withdrawn', 'open']);
});
