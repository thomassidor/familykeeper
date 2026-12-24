// Notes about the tree (core/research/tree-notes.mjs): each leads to an answer somebody can give, or stays with the
// person's research, and is gone from the page once it is settled. On the demo family, with made-up notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { applyPlan, tidyBrief } from '../core/research/review.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { crossCheck } from '../core/research/crosscheck.mjs';
import { treeNotes, sortNotes } from '../core/research/tree-notes.mjs';
import { tmpdir } from './helpers.mjs';

function setup() {
  const db = openDb(path.join(tmpdir('notes'), 'demo.fkdb'));
  loadDemo(db); storeTree(db, { actor: 'cli' });
  db.raw.exec("DELETE FROM proposals; DELETE FROM research_leads");
  const tree = JSON.parse(treeJson(db).json);
  // six people nobody of whom is a parent, child or partner of another
  const near = (id) => new Set([...tree.people[id].childOf || [], ...tree.people[id].spouseIn || []]);
  const free = [];
  for (const id of Object.keys(tree.people)) if (free.length < 6 && free.every((x) => ![...near(x)].some((f) => near(id).has(f)))) free.push(id);
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'A branch', question: 'Who?', status: 'active' });
  const note = (ids, text) => ({ ids, note: text });
  applyChanges(db, [{ path: 'research/made-up.json', bytes: JSON.stringify({ group: 'made-up', researchedAt: '2026-01-02', people: {}, duplicatesInTree: [
    note([free[0], free[1]], 'Two records of one person?'), note([free[2], free[3]], 'Perhaps the same.'), note([free[4]], 'The register gives another nickname.'), note([free[5]], 'The place looks wrong.'), note([free[4]], 'Read at full size.'), note([free[5]], 'An old doubt.')] }) }], { actor: 'cli', action: 'test' });
  return { db, free, open: () => treeNotes(db).map((n) => n.id) };
}

test('each kind of note leads somewhere, and a settled one is gone', () => {
  const { db, free: [a, b, c, d, e], open } = setup();
  assert.match(tidyBrief(db).text, /Notes about the tree, not sorted yet[\s\S]*made-up#0/);
  const r = sortNotes(db, [
    { note: 'made-up#0', is: 'same-person', people: [a, b], why: 'The same name and year.' }, { note: 'made-up#1', is: 'same-person', people: [c, d] },
    { note: 'made-up#2', is: 'correction', person: e, change: { fields: { nickname: 'Bo' } }, why: 'The register says so.' },
    { note: 'made-up#3', is: 'lead', area: 'a', title: 'Find where they were born', where: 'The parish register' },
    { note: 'made-up#4', is: 'explains' }, { note: 'made-up#5', is: 'solved' },
    { note: 'made-up#0', is: 'explains' }, { note: 'nowhere#1', is: 'explains' },
  ]);
  assert.deepEqual([r.sorted, r.proposals.length, r.rejected.length], [6, 4, 2]);
  assert.deepEqual(S.listProposals(db, 'open').map((p) => p.kind).sort(), ['new-lead', 'same-person', 'same-person', 'tree-fix']);
  assert.deepEqual(open(), ['made-up#0', 'made-up#1', 'made-up#2', 'made-up#3', 'made-up#4'], 'the solved one is gone');
  assert.doesNotMatch(tidyBrief(db).text, /not sorted yet/);

  const [same, apart, fix] = r.proposals, tree = JSON.parse(treeJson(db).json);
  const v = queueViews(db, { vfs: dbVfs(db), people: tree.people, families: tree.families, proposals: [S.getProposal(db, same)] }).views[same];
  assert.deepEqual([v.pair.keep.id, v.pair.other.id].sort(), [a, b].sort());
  assert.throws(() => O.decide(db, same, true, { by: 'agent:planner' }), /for the family to say/);
  assert.throws(() => O.decide(db, same, true, { by: 'user:1', keep: c }), /one of the two/);

  const take = Object.fromEntries(v.pair.differ.map((x) => [x.part, 'keep']));
  const done = O.decide(db, same, true, { by: 'user:1', keep: v.pair.keep.id, take });
  assert.equal(done.applied.lines.length, 1);
  let now = JSON.parse(treeJson(db).json);
  assert.deepEqual([Boolean(now.people[v.pair.keep.id]), Boolean(now.people[v.pair.other.id])], [true, false]);
  O.decide(db, apart, false, { by: 'user:1' });
  now = JSON.parse(treeJson(db).json);
  assert.ok(now.people[c] && now.people[d]);
  O.decide(db, fix, true, { by: 'user:1' });
  assert.deepEqual(open(), ['made-up#3', 'made-up#4'], 'answered: gone; the lead and the explanation stay');
  assert.equal(dbVfs(db).json('research/made-up.json').duplicatesInTree[1].resolved, 'They are two different people.');
  // the lead: gone when it is finished
  O.decide(db, r.proposals[3], true, { by: 'user:1' });
  assert.deepEqual(open(), ['made-up#3', 'made-up#4']);
  S.setLeadState(db, S.listLeads(db)[0].id, 'done');
  sortNotes(db, []); O.decide(db, S.addProposal(db, { kind: 'new-lead', title: 'x', payload: {} }), false, { by: 'user:1' });
  assert.deepEqual(open(), ['made-up#4']);
  db.close();
});

test('two who were made one, or said to be two, on another page leave the list', () => {
  const { db, free: [a, b] } = setup();
  const [id] = sortNotes(db, [{ note: 'made-up#0', is: 'same-person', people: [a, b] }]).proposals;
  assert.deepEqual(crossCheck(db, { dryRun: true }).items, []);
  db.raw.prepare("INSERT INTO tree_meta (key, value) VALUES ('notDuplicates', ?)").run(JSON.stringify([[a, b].sort().join('|')]));
  assert.deepEqual(crossCheck(db).items.map((x) => [x.id, x.rule]), [[id, 'tree-has-it']]);
  db.close();
});

test('a lead that only waits for the owner becomes a question they can answer, and goes on once they did', () => {
  const { db } = setup();
  for (const id of ['one', 'two', 'three']) S.upsertLead(db, 'a', { id, title: `Prove ${id}`, state: 'needs-human', priority: 2, people: [] });
  assert.match(tidyBrief(db).text, /cannot tell what to do[\s\S]*Prove one/);
  // a client with the old list of fields gives both as lead states
  const r = applyPlan(db, null, { asks: [{ lead: 'one', question: 'Do you have the old letter?', only: 'has', steps: ['Look in the box.', 'Take a photo of it.'] }, { lead: 'gone', question: 'Is it so?', only: 'knows' }],
    leadStates: [{ lead: 'two', state: 'ready', why: `Ask: ${JSON.stringify({ question: 'Who is it named after?', only: 'knows' })}` }, { lead: 'made-up#4', state: 'ready', why: 'Note: {"is":"explains"}' }] }, { tidy: true });
  assert.deepEqual([r.proposals.length, r.rejected.length], [2, 1]);
  assert.equal(treeNotes(db).find((n) => n.id === 'made-up#4').sorted.as, 'explains');
  O.decide(db, r.proposals[0], true, { by: 'user:1', note: 'Yes, here it is.' });
  O.decide(db, r.proposals[1], false, { by: 'user:1' });
  assert.deepEqual(['one', 'two', 'three'].map((id) => S.getLead(db, id).state), ['ready', 'blocked', 'needs-human']);
  db.close();
});

test('a note can need several corrections, and the planner is told what form they have', () => {
  const { db, free, open } = setup(), e = free[4];
  assert.match(tidyBrief(db).text, /an object and never text[\s\S]*fields: \{ birthDate[\s\S]*as: "parent" or "child"/);
  const r = sortNotes(db, [
    { note: 'made-up#2', is: 'correction', person: e, change: 'another nickname' },
    { note: 'made-up#2', is: 'correction', person: e, change: { fields: { nickname: 'Bo' } } },
    { note: 'made-up#2', is: 'correction', person: e, change: { relative: { as: 'child', person: { given: 'Tilda', surname: 'Quill', sex: 'F' } } } },
    { note: 'made-up#2', is: 'explains' }]);
  assert.deepEqual([r.sorted, r.proposals.length, r.rejected.length], [1, 2, 2]);
  O.decide(db, r.proposals[0], true, { by: 'user:1' }); sortNotes(db, []);
  assert.ok(open().includes('made-up#2'), 'the second correction still waits');
  O.decide(db, r.proposals[1], false, { by: 'user:1' });
  assert.ok(!open().includes('made-up#2'));
  db.close();
});
