// Lines of ancestors past the tree: a parent of somebody who is not in the tree yet, but waits for a yes. The demo
// family and made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { applyChanges } from '../core/imports.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { crossCheck } from '../core/research/crosscheck.mjs';
import { whoIs, linesOf, newNames } from '../core/research/lines.mjs';
import { lineMaterial, applySteps } from '../core/research/draw-lines.mjs';
import sharp from 'sharp';
import { queueReadings } from '../core/research/review.mjs';
import { callTool } from '../core/research/tools.mjs';
import { tmpdir } from './helpers.mjs';

const tree = (db) => JSON.parse(treeJson(db).json);
const look = (db) => { const t = tree(db); return queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: t.merged || {}, proposals: S.listProposals(db, 'open') }).views; };
const parentsOf = (db, id) => { const t = tree(db); return t.people[id].childOf.flatMap((f) => [t.families[f].husband, t.families[f].wife]).filter(Boolean); };
const state = (db, id) => S.getProposal(db, id).state;
const refused = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

const src = [{ title: 'Baptisms', url: 'https://example.org/301' }];
const FINDINGS = [
  { id: 'g1-f1', title: 'The father is Oswin Quarrel', kind: 'relative', confidence: 'confirmed', relative: { name: 'Oswin Quarrel', relation: 'father' }, quote: 'son of Oswin Quarrel, miller', sources: src },
  { id: 'g1-f2', title: 'Oswin Quarrel was baptised in 1770', kind: 'relative', confidence: 'probable', relative: { name: 'Tobias Quarrel', relation: 'grandfather' }, entry: 'Oswin', quote: 'Oswin, son of Tobias Quarrel and Wenna Pask', sources: src },
  { id: 'g1-f3', title: 'Tobias Quarrel was the son of Jory Quarrel', kind: 'relative', confidence: 'probable', relative: { name: 'Jory Quarrel', relation: 'great-grandfather' }, entry: 'Tobias', quote: 'Tobias, son of Jory Quarrel', sources: src },
  { id: 'g1-f4', title: 'Perhaps Jory was a son of Cador Quarrel', kind: 'relative', confidence: 'possible', relative: { name: 'Cador Quarrel', relation: 'ancestor' }, quote: 'Cador Quarrel, aged 70', sources: src },
];
const parent = (given, surname, sex, birthDate) => ({ relative: { as: 'parent', person: { given, surname, sex, ...(birthDate ? { birthDate } : {}) } } });

/** The demo tree in the database, somebody in it without parents, an area about them, and the findings above. */
function stored(name) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const t = tree(db), who = Object.keys(t.people).find((id) => !t.people[id].childOf?.length && t.people[id].isDeceased);
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', summary: 'Found ancestors.', people: { [who]: { findings: FINDINGS } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  S.upsertArea(db, { id: 'mill', title: 'The mill', people: [who] });
  return { db, who };
}
const steps = (who) => [
  { id: 'a', on: who, person: { given: 'Oswin', surname: 'Quarrel', sex: 'M', birthDate: '1770' }, finding: 'g1-f1', quote: 'son of Oswin Quarrel', because: 'The baptism names the father.' },
  { id: 'b', on: 'a', person: { given: 'Tobias', surname: 'Quarrel', sex: 'M' }, finding: 'g1-f2', quote: 'son of Tobias Quarrel and Wenna Pask', because: 'His own baptism names both parents.' },
  { id: 'c', on: 'a', person: { given: 'Wenna', surname: 'Pask', sex: 'F' }, finding: 'g1-f2', quote: 'son of Tobias Quarrel and Wenna Pask', because: 'His own baptism names both parents.' },
  { id: 'd', on: 'b', person: { given: 'Jory', surname: 'Quarrel', sex: 'M' }, finding: 'g1-f3', quote: 'Tobias, son of Jory Quarrel', because: 'The baptism names the father.' },
];

test('findings about ancestors past the tree become one line, approved from the tree upwards', async () => {
  const { db, who } = stored('lines-approve');
  assert.match(lineMaterial(db, 'mill').text, /\[g1-f3\] \(probable\).*great-grandfather Jory Quarrel/);
  const r = applySteps(db, 'mill', steps(who));
  assert.deepEqual(r.rejected, []);
  const [a, b, c, d] = r.proposals.map((p) => p.id);
  const views = look(db);
  assert.deepEqual(views[a].line, [{ id: a, on: null, depth: 0 }, { id: b, on: a, depth: 1 }, { id: d, on: b, depth: 2 }, { id: c, on: a, depth: 1 }]);
  assert.equal(views[d].lineOf, a);
  assert.deepEqual(views[d].on, { waits: b, name: 'Tobias Quarrel' });
  assert.equal(views[d].change.relative.name, 'Jory Quarrel');
  assert.ok(views[d].stamp, 'it can be approved with the ones before it');
  refused(() => O.decide(db, d, true, { by: 'admin' }), /Tobias Quarrel is not in the tree yet. Say yes to that first/);

  // the whole line in one go, with the stamps the page had
  const done = await O.decideTogether(db, [a, b, c, d].map((id) => ({ id, stamp: views[id].stamp })), { by: 'admin' });
  assert.deepEqual(done.left, []);
  const names = (ids) => ids.map((id) => tree(db).people[id].name.full).sort();
  const [oswin] = parentsOf(db, who);
  assert.deepEqual(names([oswin]), ['Oswin Quarrel']);
  assert.deepEqual(names(parentsOf(db, oswin)), ['Tobias Quarrel', 'Wenna Pask'], 'both parents in one family');
  const tobias = parentsOf(db, oswin).find((id) => tree(db).people[id].name.given === 'Tobias');
  assert.equal(tree(db).people[oswin].childOf.length, 1);
  assert.deepEqual(names(parentsOf(db, tobias)), ['Jory Quarrel']);
  // a step hangs on the person in the tree from now on
  assert.deepEqual(whoIs(db, `#${b}`), { person: tobias });
});

test('a yes part of the way leaves the rest on the list, and a no takes what hangs on it along', () => {
  const { db, who } = stored('lines-part');
  const [a, b, c, d] = applySteps(db, 'mill', steps(who)).proposals.map((p) => p.id);
  O.decide(db, a, true, { by: 'admin' });
  const views = look(db);
  assert.equal(views[b].on.person, parentsOf(db, who)[0]);
  assert.deepEqual(views[b].people, parentsOf(db, who), 'shown with the person it is about, not the one nearest in the tree before');
  assert.deepEqual(views[b].line.map((s) => s.id), [b, d], 'what is left is a line of its own');
  assert.equal(views[c].line, undefined);
  O.decide(db, b, false, { by: 'admin' });
  assert.equal(state(db, d), 'withdrawn');
  assert.equal(S.getProposal(db, d).payload.crosscheck.rule, 'line-cut');
  assert.equal(state(db, c), 'open', 'the mother has nothing to do with it');
});

test('somebody the owner added by hand carries the line on', () => {
  const { db, who } = stored('lines-hand');
  const [a, b] = applySteps(db, 'mill', steps(who)).proposals.map((p) => p.id);
  O.decide(db, a, true, { by: 'admin', apply: false });   // "yes, but I'll correct it myself"
  assert.ok(whoIs(db, `#${a}`).gone, 'nobody is there yet');
  O.proposeChange(db, { person: who, change: parent('Oswin', 'Quarrel', 'M', '1770'), by: 'admin' });
  const mine = S.listProposals(db, 'open').find((p) => p.payload.person === who && !p.payload.step);
  O.decide(db, mine.id, true, { by: 'admin' });
  assert.ok(whoIs(db, `#${a}`).person);
  O.decide(db, b, true, { by: 'admin' });
  assert.equal(parentsOf(db, parentsOf(db, who)[0]).length, 1);
});

test('a step that does not hold is set aside, with all that hangs on it', () => {
  const { db, who } = stored('lines-weak');
  const [a, b, , d] = steps(who);
  const r = applySteps(db, 'mill', [
    { ...a, id: 'x', quote: 'son of somebody else' }, { ...b, on: 'x' }, a,
    { ...a, id: 'again' }, { ...b, person: { given: 'Tobias', surname: 'Penhale' } },
    { id: 'p', on: 'a', person: { given: 'Cador', surname: 'Quarrel' }, finding: 'g1-f4', quote: 'Cador Quarrel, aged 70', because: 'The name fits.' }, { ...d, because: '' },
  ]);
  assert.equal(r.proposals.length, 1);
  const why = r.rejected.join('\n');
  for (const re of [/x: quote is not in g1-f1/, /b: on: x is no step before/, /again: it waits already/, /does not name Tobias Penhale \(it lacks penhale\)/, /p: what is only possible adds nobody/, /d: because is missing/]) assert.match(why, re);
});

test('a researcher goes on from somebody found in the same task, or waiting from an earlier one', async () => {
  const { db, who } = stored('lines-task');
  const [a] = applySteps(db, 'mill', steps(who).slice(0, 1)).proposals.map((p) => p.id);
  S.upsertLead(db, 'mill', { id: 'older', title: 'The parents of Oswin Quarrel', people: [who], where: 'Baptisms' });
  assert.deepEqual(newNames(db, [who]).map((w) => [w.id, w.name, w.as, w.of]), [[a, 'Oswin Quarrel', 'parent', who]]);
  db.raw.prepare("INSERT INTO research_rounds (id, status, trigger, runner, mode, started_at) VALUES (1, 'running', 'manual', 'claude-code', 'confirm', ?)").run(new Date().toISOString());
  db.raw.prepare("INSERT INTO research_tasks (id, round_id, lead_id, group_id, status, started_at) VALUES (1, 1, 'older', 'older-1', 'running', ?)").run(new Date().toISOString());
  assert.match(O.writeBrief(db, { taskId: 1, lead: S.getLead(db, 'older'), group: 'older-1' }), new RegExp(`\`#${a}\` Oswin Quarrel, born 1770: parent of `));
  const record = (more) => callTool(db, 'record_finding', { task_id: 1, person_id: who, kind: 'relative', confidence: 'probable', entry: 'Oswin', sources: src, ...more });
  const first = await record({ title: 'Oswin was a son of Tobias Quarrel', on: String(a), change: parent('Tobias', 'Quarrel', 'M') });
  assert.match(first.text, new RegExp(`Recorded older-1-f1, on the person #${a} adds`), 'the number does without its #');
  assert.match((await record({ title: 'Tobias was a son of Jory Quarrel', on: 'older-1-f1', change: parent('Jory', 'Quarrel', 'M') })).text, /Recorded older-1-f2, on the person older-1-f1 adds/);
  const found = (id, on, given) => ({ id, on, title: id, confidence: 'probable', change: parent(given, 'Quarrel', 'M') });
  dbVfs(db).write('research/line.md', '# line\n'); dbVfs(db).write('research/line.json', JSON.stringify({ people: { [who]: { findings: [found('line-f1', undefined, 'Oswin'), found('line-f2', 'line-f1', 'Tobias'), found('line-f3', '#7', 'Jory')] } } }));
  assert.match((await callTool(db, 'get_group', { group: 'line' })).text, /line-f2: Tobias Quarrel is a parent of Oswin Quarrel, whom line-f1 adds\n- line-f3: Jory Quarrel is a parent of the person #7 adds/);
  assert.match((await record({ title: 'x', on: 'older-1-f1', change: { fields: { birthDate: '1740' } } })).text, /adds a new parent, and nothing else/);
  assert.match((await record({ title: 'x', on: 'nobody-f1', change: parent('Jory', 'Quarrel', 'M') })).text, /adds nobody who waits/);
  // what others hang on stays until they are taken back
  assert.match((await callTool(db, 'withdraw_record', { task_id: 1, id: 'older-1-f1', reason: 'Another Oswin.' })).text, /older-1-f2 hangs on the person older-1-f1 adds/);
  assert.match((await record({ title: 'Oswin again', replaces: 'older-1-f1' })).text, /Keep that person in its change/);
  assert.match((await record({ title: 'x', replaces: 'older-1-f1', on: 'older-1-f2', change: parent('Tobias', 'Quarrel', 'M') })).text, /cannot hang on itself/);
  O.finishTask(db, 1, { outcome: 'answered', summary: 'Two generations.' });
  const lines = linesOf(S.listProposals(db, 'open'));
  assert.deepEqual(lines.map((l) => l.steps.length), [3]);
  assert.ok(!crossCheck(db, { dryRun: true }).items.some((x) => x.rule === 'line-cut'));
});

test('a second reading looks for the person whose parents the entry names, not the one the finding is filed on', async () => {
  const { db, who } = stored('lines-reading');
  const img = await sharp({ create: { width: 60, height: 60, channels: 3, background: '#887755' } }).jpeg().toBuffer();
  dbVfs(db).write('research/g1-img/death.jpg', img);
  const doc = dbVfs(db).json('research/g1.json');
  // no entry is named in this one, as in older findings
  doc.people[who].findings.push({ id: 'g1-f5', title: 'The death of 1820', kind: 'event', eventType: 'death', confidence: 'confirmed', quote: 'Oswin Quarrel, son of Tobias Quarrel and Wenna Pask', sources: src, images: [{ file: 'g1-img/death.jpg' }] });
  dbVfs(db).write('research/g1.json', JSON.stringify(doc));
  const [a, b] = steps(who);
  assert.equal(applySteps(db, 'mill', [a, { ...b, finding: 'g1-f5' }]).proposals.length, 2);
  const round = Number(db.raw.prepare("INSERT INTO research_rounds (status, trigger, runner, mode, started_at) VALUES ('done', 'manual', 'claude-code', 'autonomous', '2026-01-01')").run().lastInsertRowid);
  // read before, by a reader who was asked for the wrong person: once more, by the right name
  const old = Number(db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, reading, result, created_at) VALUES (0, 'g1', 'g1-f5', ?, 'g1-img/death.jpg', 'done', '{\"found\":false}', '{\"agree\":false,\"differs\":[\"not found\"]}', '2026-01-01')").run(who).lastInsertRowid);
  assert.deepEqual(queueReadings(db, { round }).map((r) => r.id), [old]);
  assert.match((await callTool(db, 'get_reading', { reading_id: old })).text, /Find the entry about \*\*Oswin Quarrel\*\*/);
  await callTool(db, 'record_reading', { reading_id: old, found: false });
  assert.deepEqual(queueReadings(db, { round }), [], 'asked by the right name, and only once');
});

test('a parent hung on a finding whose person a drawn step adds joins that line, and is added with it', async () => {
  const { db, who } = stored('lines-step-finding');
  const [a] = applySteps(db, 'mill', steps(who).slice(0, 1)).proposals.map((p) => p.id);
  // a later researcher names Oswin by the finding that adds him, not by the number of his step
  const b = O.proposeChange(db, { on: 'g1-f1', finding: 'g1-f2', change: parent('Tobias', 'Quarrel', 'M'), by: 'agent:task-2' }).id;
  const c = O.proposeChange(db, { on: `#${b}`, finding: 'g1-f3', change: parent('Jory', 'Quarrel', 'M'), by: 'agent:task-2' }).id;
  const views = look(db);
  assert.deepEqual(views[b].on, { waits: a, name: 'Oswin Quarrel' });
  assert.deepEqual(views[a].line, [{ id: a, on: null, depth: 0 }, { id: b, on: a, depth: 1 }, { id: c, on: b, depth: 2 }], 'one line from the tree up, not one that starts above a gap');
  assert.equal(views[b].line, undefined);
  assert.deepEqual(newNames(db, [who]).map((w) => [w.name, w.of]).sort(), [['Jory Quarrel', 'Tobias Quarrel'], ['Oswin Quarrel', who], ['Tobias Quarrel', 'Oswin Quarrel']]);
  const done = await O.decideTogether(db, [a, b, c].map((id) => ({ id, stamp: views[id].stamp })), { by: 'admin' });
  assert.deepEqual(done.left, []);
  assert.equal(done.done.length, 3);
  const [oswin] = parentsOf(db, who), [tobias] = parentsOf(db, oswin);
  assert.equal(tree(db).people[parentsOf(db, tobias)[0]].name.full, 'Jory Quarrel');
});

test('a line that hangs on somebody outside it says whom, and the answer says why nobody was added', async () => {
  const { db, who } = stored('lines-gap');
  const [a, b, , d] = applySteps(db, 'mill', steps(who)).proposals.map((p) => p.id);
  // a list without the first step (a reviewer's, say): what is left starts above the tree
  const t = tree(db), open = S.listProposals(db, 'open').filter((p) => p.id !== a);
  const { views } = queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: t.merged || {}, proposals: open });
  assert.deepEqual(views[b].line.map((s) => s.id), [b, d]);
  assert.deepEqual(views[b].on, { waits: a, name: 'Oswin Quarrel' }, 'the page offers no yes for the line, and names who comes first');
  const r = await O.decideTogether(db, [b, d].map((id) => ({ id, stamp: views[id].stamp })), { by: 'admin' });
  assert.deepEqual(r.done, []);
  assert.deepEqual(r.left.map((x) => [x.id, x.why]), [[b, `Oswin Quarrel is not in the tree yet. Say yes to that first (#${a}).`], [d, `Tobias Quarrel is not in the tree yet. Say yes to that first (#${b}).`]]);
  assert.equal(parentsOf(db, who).length, 0);
});

test('on by a finding that two steps were drawn from is refused: only the number says which parent', () => {
  const { db, who } = stored('lines-two-steps');
  const [, b, c] = applySteps(db, 'mill', steps(who)).proposals.map((p) => p.id);
  refused(() => O.proposeChange(db, { on: 'g1-f2', finding: 'g1-f3', change: parent('Jory', 'Quarrel', 'M'), by: 'agent:task-2' }), new RegExp(`g1-f2 adds 2 people who wait for the family's yes: Tobias Quarrel \\(#${b}\\), Wenna Pask \\(#${c}\\)`));
  assert.ok(O.proposeChange(db, { on: `#${c}`, finding: 'g1-f3', change: parent('Jory', 'Quarrel', 'M'), by: 'agent:task-2' }).id);
});

test('a yes to a whole line builds the tree once for each person it adds, and writes it to the disk once', async () => {
  const { db, who } = stored('lines-builds');
  const ids = [];
  for (const [i, given] of ['Oswin', 'Tobias', 'Jory'].entries()) ids.push(O.proposeChange(db, { ...(i ? { on: `#${ids[i - 1]}` } : { person: who }), finding: `g1-f${i + 1}`, change: parent(given, 'Quarrel', 'M'), by: 'agent:task-2' }).id);
  const views = look(db), prepare = db.raw.prepare;
  let builds = 0, writes = 0;
  db.raw.prepare = function (sql) { if (/SELECT \* FROM tree_people ORDER BY rowid/.test(sql)) builds++; if (/INSERT INTO materialized/.test(sql)) writes++; return prepare.call(this, sql); };
  const r = await O.decideTogether(db, ids.map((id) => ({ id, stamp: views[id].stamp })), { by: 'admin' });
  const after = tree(db);
  delete db.raw.prepare;
  assert.equal(r.done.length, 3);
  assert.equal(builds, 3, 'not again for each helper that looks at it');
  assert.equal(writes, 1);
  // what is stored is the last one, with the marks on the findings
  assert.deepEqual(JSON.parse(db.raw.prepare("SELECT data FROM materialized WHERE key = 'tree'").get().data), after);
  const marks = after.people[who].research.findings.filter((f) => /^g1-f[123]$/.test(f.id)).sort((a, b) => a.id.localeCompare(b.id)).map((f) => after.people[f.relative.inTreeId]?.name.given);
  assert.deepEqual(marks, ['Oswin', 'Tobias', 'Jory']);
});
