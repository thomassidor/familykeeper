// Planning from what the tree lacks: which blank a lead would fill, the direct ancestors nobody looks for, chains that
// lead nowhere, and the share of stories. Made-up people; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { applyChanges } from '../core/imports.mjs';
import { storeTree } from '../core/tree-store.mjs';
import * as S from '../core/research/store.mjs';
import { setFocus } from '../core/research/focus.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { applyPlan, tidyBrief, planBrief } from '../core/research/review.mjs';
import { saveLead, leadText } from '../core/research/leads.mjs';
import { gapContext, checkFills, leadKind, blanks, followUps, settleLeads, storyTurn } from '../core/research/gaps.mjs';
import { tmpdir } from './helpers.mjs';

const indi = (id, name, born, died, more = '') => `0 @${id}@ INDI\n1 NAME ${name}\n1 BIRT\n2 DATE ${born}\n1 DEAT\n2 DATE ${died}\n${more}`;
const GED = `0 HEAD\n1 CHAR UTF-8\n${indi('I1', 'Cara /Quarrel/', '3 MAR 1900', '1970', '1 FAMC @F1@\n')}${indi('I2', 'Bo /Quarrel/', '1870', '4 MAY 1940', '1 FAMS @F1@\n1 FAMC @F2@\n')}${indi('I3', 'Edda /Pask/', 'ABT 1872', '1950', '1 FAMS @F1@\n')}${indi('I4', 'Oswin /Quarrel/', '1840', '1901', '1 FAMS @F2@\n')}${indi('I5', 'Jory /Penhale/', '1841', '1899')}
0 @F1@ FAM\n1 HUSB @I2@\n1 WIFE @I3@\n1 CHIL @I1@\n0 @F2@ FAM\n1 HUSB @I4@\n1 CHIL @I2@\n0 TRLR\n`.replace(/\n+/g, '\n');

function demo({ mode = 'autonomous' } = {}) {
  const db = openDb(path.join(tmpdir('gaps'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  db.setSetting('tree.rootPerson', 'I1');
  db.setSetting('research.mode', mode);
  storeTree(db, { actor: 'cli' });
  S.upsertArea(db, { id: 'branch', title: 'The Quarrel family', people: ['I1'] }, 0);
  return db;
}
const lead = (db, id, more = {}) => S.upsertLead(db, 'branch', { id, title: `Lead ${id}`, people: ['I4'], why: 'x', ...more });
const state = (db, id) => S.getLead(db, id).state;
/** A finished task of a lead, whose group found something of this confidence about somebody (or nothing). */
let made = 0;
function task(db, leadId, { person = 'I4', confidence = null } = {}) {
  const group = `g${++made}`;
  const round = Number(db.raw.prepare("INSERT INTO research_rounds (status, trigger, runner, mode, started_at) VALUES ('done', 'manual', 'claude-code', 'autonomous', ?)").run(new Date().toISOString()).lastInsertRowid);
  db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, status, started_at, ended_at) VALUES (?, ?, ?, 'done', ?, ?)").run(round, leadId, group, '2020-01-01', '2020-01-01');
  const people = confidence ? { [person]: { findings: [{ id: `${group}-f1`, title: 'Found', kind: 'fact', confidence, sources: [{ title: 'Baptisms', url: 'https://example.org/1' }] }] } } : {};
  applyChanges(db, [{ path: `research/${group}.json`, bytes: JSON.stringify({ group, summary: 'x', people }) }], { actor: 'agent:task-1', action: 'research.import' });
  return { group, round };
}

test('a lead says which blank in the tree it would fill', () => {
  const db = demo(), ctx = gapContext(db);
  assert.deepEqual([...ctx.far].map(([id, n]) => `${id} ${n}`), ['I1 0', 'I2 1', 'I3 1', 'I4 2'], 'the direct ancestors, by how far back');
  assert.equal(checkFills(ctx, ' I4  Parents '), 'I4 parents');
  assert.equal(checkFills(ctx, 'Story'), 'story');
  assert.equal(checkFills(ctx, 'I2 birth'), 'I2 birth', 'a year alone is not the date');
  for (const [bad, re] of [['I4', /a person and one of parents, birth/], ['I4 uncle', /one of parents/], ['I9 parents', /no person I9/], ['I1 parents', /has the parents of Cara Quarrel already.*"I1 doubt"/], ['I2 death', /has the death of Bo Quarrel/], ['#7 parents', /no person #7/]]) assert.throws(() => checkFills(ctx, bad), re);
  const kind = (fills) => leadKind(ctx, { fills });
  assert.deepEqual([kind('I4 parents'), kind('I5 parents'), kind('story'), kind('I2 death'), kind('I2 doubt'), kind('I9 parents'), kind(undefined)], ['tree', 'side', 'story', 'filled', 'tree', null, null]);
  lead(db, 'one', { fills: 'I4 parents' });
  assert.deepEqual(blanks(gapContext(db)).map((b) => [b.id, b.back, b.knows || null, b.open]), [['I2', 1, 'Oswin Quarrel', []], ['I3', 1, null, []], ['I4', 2, null, ['one']]]);
  saveLead(db, { lead: 'one', fills: 'I4 birth' });
  assert.match(leadText(db, 'one'), /fills: I4 birth \(the birth of Oswin Quarrel\)/);
  assert.throws(() => saveLead(db, { lead: 'one', fills: 'I4 hat' }), /one of parents/);
});

test('a chain stops after two follow-ups without anything new, until somebody takes it up again', () => {
  const db = demo();
  lead(db, 'one', { fills: 'I4 parents', state: 'done' });
  const first = task(db, 'one');
  lead(db, 'two', { from: first.group, state: 'done' });   // it follows from the first, and says no more
  const second = task(db, 'two');
  lead(db, 'three', { from: second.group, fills: 'I4 parents' });
  assert.equal(followUps(gapContext(db), S.getLead(db, 'three')), 1);
  assert.deepEqual(settleLeads(db), { filled: [], someday: [], again: [] });
  task(db, 'three');
  assert.deepEqual(settleLeads(db).someday, ['three']);
  assert.match(S.getLead(db, 'three').stateNote, /2 follow-ups in a row/);
  // taken up again, it is counted from there
  S.setLeadState(db, 'three', 'ready');
  assert.deepEqual(settleLeads(db).someday, []);
  task(db, 'three');
  assert.deepEqual(settleLeads(db).someday, []);
  task(db, 'three');
  assert.deepEqual(settleLeads(db).someday, ['three']);
  // something confirmed about the person starts the count anew; about somebody else it does not
  S.setLeadState(db, 'three', 'ready');
  task(db, 'three'); task(db, 'three', { person: 'I5', confidence: 'confirmed' });
  assert.equal(followUps(gapContext(db), S.getLead(db, 'three')), 2);
  task(db, 'three', { confidence: 'confirmed' });
  assert.equal(followUps(gapContext(db), S.getLead(db, 'three')), 0);
  // what the owner put first themselves goes on
  lead(db, 'mine', { fills: 'I4 birth', prioritySet: true, priority: 1 });
  task(db, 'mine'); task(db, 'mine'); task(db, 'mine');
  assert.ok(!settleLeads(db).someday.includes('mine'));
  // nor does one the planner puts first, when it says why after the last task; one stopped before that comes back
  lead(db, 'hope', { people: ['I5'], priority: 1 });
  task(db, 'hope'); task(db, 'hope'); const last = task(db, 'hope');
  S.setLeadFields(db, 'hope', { plannerNote: 'The best candidate so far.', plannerRound: last.round - 1 });
  assert.deepEqual(settleLeads(db).someday, ['hope'], 'said before the last task');
  S.setLeadFields(db, 'hope', { plannerRound: last.round });
  assert.deepEqual(settleLeads(db).again, ['hope']);
  assert.equal(state(db, 'hope'), 'ready');
  assert.deepEqual(settleLeads(db).someday, []);
  // the same for its second ones, in the direction the owner put first only
  lead(db, 'near', { people: ['I5'], priority: 2 });
  task(db, 'near'); task(db, 'near');
  S.setLeadFields(db, 'near', { plannerNote: 'Read the next book.', plannerRound: task(db, 'near').round });
  assert.deepEqual(settleLeads(db).someday, ['near']);
  setFocus(db, ['area:branch'], { by: 'admin' });
  assert.deepEqual(settleLeads(db).again, ['near']);
  // the tree has it by now
  lead(db, 'late', { fills: 'I2 death' });
  assert.deepEqual(settleLeads(db).filled, ['late']);
  assert.equal(state(db, 'late'), 'done');
});

test('stories get their share of the tasks, no more while there is other work, and never stand in the way of none', () => {
  const db = demo();
  const next = (n = 1) => O.selectLeads(db, { max: n }).take.map((x) => x.lead.id);
  lead(db, 'story', { fills: 'story', priority: 1 }); lead(db, 'tree', { fills: 'I4 parents', priority: 3 }); lead(db, 'old', { priority: 2 });
  assert.deepEqual(next(3), ['old', 'tree', 'story'], 'after everything else, whatever its priority');
  for (let i = 0; i < 4; i++) task(db, 'tree', { confidence: 'confirmed' });
  assert.ok(storyTurn(gapContext(db)), 'four of five for the tree: the fifth is a story');
  assert.deepEqual(next(2), ['story', 'old']);
  task(db, 'story');
  assert.ok(!storyTurn(gapContext(db)));
  db.setSetting('research.storyShare', '0');
  for (let i = 0; i < 6; i++) task(db, 'tree', { confidence: 'confirmed' });
  assert.deepEqual(next(), ['old']);
  saveLead(db, { lead: 'story', priority: 1 });
  assert.deepEqual(next(), ['story'], 'the owner set it first');
  S.upsertLead(db, 'branch', { ...S.getLead(db, 'tree'), fills: 'I2 death' });
  assert.equal(O.selectLeads(db).skipped.find((x) => x.lead.id === 'tree').reason, 'the tree has this now');
});

test('the planner sees what the tree lacks and says what each lead is for', () => {
  const db = demo();
  lead(db, 'one', { fills: 'I4 parents', state: 'done' });
  const { round, group } = task(db, 'one', { confidence: 'probable' });
  lead(db, 'asked', { from: group, title: 'Who was the miller?', priority: 3 }); lead(db, 'asked-2', { from: group, title: 'Which farm did they have?', priority: 3 }); lead(db, 'older', { title: 'An older lead' });
  const text = planBrief(db, round).text;
  assert.match(text, /no lead looks for them[^\n]*\n\{"id":"I2","name":"Bo Quarrel"[^\n]*"knownParent":"Oswin Quarrel"\}\n\{"id":"I3"[^\n]*\n\{"id":"I4"[^\n]*"finishedLeads":1\}/);
  assert.match(text, /which blank in the tree they would fill[\s\S]*"lead":"older"/);
  const r = applyPlan(db, round, { leadFills: [{ lead: 'asked', fills: 'I4 parents' }, { lead: 'older', fills: 'I1 parents' }, { lead: 'nope', fills: 'story' }],
    newLeads: [{ area: 'branch', title: "Edda Pask's baptism about 1872", why: 'It names her parents.', fills: 'I3 parents' }, { area: 'branch', title: 'The mill in the war', why: 'x', fills: 'mill' }] });
  assert.deepEqual(r.sorted, ['asked']);
  assert.match(r.rejected.join('\n'), /The mill in the war": fills is "story", or[\s\S]*fills of older: fills: the tree has the parents[\s\S]*fills of nope: no such lead/);
  assert.equal(S.listLeads(db).find((l) => /Edda Pask/.test(l.title)).fills, 'I3 parents');
  assert.deepEqual([state(db, 'asked'), state(db, 'asked-2'), state(db, 'older')], ['ready', 'someday', 'ready'], 'an open question of the round that fills nothing waits');
  assert.match(tidyBrief(db).text, /which blank in the tree they would fill[^\n]*\nolder: I4\n/);
  // a client that shows the tool as it was before
  assert.deepEqual(applyPlan(db, null, { leadStates: [{ lead: 'older', state: 'ready', why: 'Fills: {"fills":"story"}' }] }, { tidy: true }).sorted, ['older']);
});
