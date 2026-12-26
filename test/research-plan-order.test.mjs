// Research that needs less of the owner: the planner's priorities, merges and tidying, the log of pages read,
// answers given together, scheduled rounds, test queries, and usage reported from another machine. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree, changeTree } from '../core/tree-store.mjs';
import { updatePerson } from '../core/tree-edit.mjs';
import { treeJson } from '../core/materialize.mjs';
import { applyChanges } from '../core/imports.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { applyPlan, tidyBrief, queueReadings } from '../core/research/review.mjs';
import { crossCheck } from '../core/research/crosscheck.mjs';
import { findPages, pagesFor } from '../core/research/pages.mjs';
import { testQueries } from '../core/research/test-query.mjs';
import { runCanary, unescaped } from '../core/research/fetcher.mjs';
import { usageReport } from '../core/research/usage.mjs';
import { callTool } from '../core/research/tools.mjs';
import { installAgents } from '../core/research/agents.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const BIN = path.join(import.meta.dirname, '..', 'bin', 'familykeeper.mjs');
process.env.FAMILYKEEPER_AGENTS_DIR = tmpdir('agents');
installAgents(process.env.FAMILYKEEPER_AGENTS_DIR);

const indi = (id, name, born, died) => `0 @${id}@ INDI\n1 NAME ${name}\n1 BIRT\n2 DATE ${born}\n1 DEAT\n2 DATE ${died}\n`;
const GED = `0 HEAD\n1 CHAR UTF-8\n${indi('I1', 'Anna /Example/', 1850, 1901)}${indi('I2', 'Bo /Example/', 1848, 1899)}${indi('I3', 'Carl /Example/', 1875, 1940)}0 TRLR\n`;

function demo({ mode = 'supervised' } = {}) {
  const db = openDb(path.join(tmpdir('research-order'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  db.setSetting('research.mode', mode);
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo parish archive', url: 'https://archive.example.org/', domains: ['archive.example.org'], policy: { minIntervalSec: 1, maxPerTask: 10, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100 } });
  S.upsertArea(db, { id: 'branch', kind: 'branch', title: 'The Example family', people: ['I1', 'I2', 'I3'] }, 0);
  const lead = (id, title, more) => S.upsertLead(db, 'branch', { id, title, state: 'ready', priority: 3, where: 'Demo parish archive (archive.example.org)', ...more });
  lead('a', "Carl Example's baptism in 1875", { people: ['I3'], why: 'It names his parents.' });
  lead('b', 'Find the 1875 baptism entry of Carl Example', { people: ['I1'], why: 'It names the godparents.', priority: 2 });
  lead('c', 'Which of the two dates should the tree have?', { people: ['I2'] });
  return db;
}
const state = (db, id) => S.getLead(db, id).state;
const PLAN = { merges: [{ lead: 'b', into: 'a' }], priorities: [{ lead: 'a', priority: 1 }, { lead: 'nope', priority: 1 }], leadStates: [{ lead: 'c', state: 'needs-human', why: 'Only the owner can decide.' }] };

test('the planner puts right whom a lead is about', async () => {
  const db = demo();
  const r = applyPlan(db, null, { leadPeople: [{ lead: 'b', people: ['I3'] }, { lead: 'a', people: ['I3'] }, { lead: 'c', people: ['I9'] }, { lead: 'nope', people: ['I1'] }] }, { tidy: true });
  assert.deepEqual([r.relinked, r.proposals], [['b'], []], 'only what changes, and nothing to decide');
  assert.match(r.rejected.join('; '), /people of c: not in the tree: I9; people of nope: no such lead/);
  assert.deepEqual([S.getLead(db, 'b').people, S.getLead(db, 'c').people], [['I3'], ['I2']]);
  // the tidying planner sees leads with names only: the brief gives the ids, and a name that is one person's will do
  assert.match(tidyBrief(db).text, /\n### People of the tree the open leads[^\n]*\nI2: Bo Example \(1848–1899\)\nI3: Carl Example \(1875–1940\)\n\n/, 'nobody else');
  assert.deepEqual(applyPlan(db, null, { leadPeople: [{ lead: 'c', people: ['Anna Example', 'I2'] }] }, { tidy: true }).relinked, ['c']);
  assert.deepEqual(S.getLead(db, 'c').people, ['I1', 'I2']);
  // a client that shows the tool as it was before
  S.setLeadFields(db, 'c', { people: ['I2'] });
  const old = await callTool(db, 'propose_plan', { tidy: true, leadStates: [{ lead: 'c', state: 'ready', why: 'People: {"people":["I1","I2"]}' }] });
  assert.match(old.text, /Put right whom 1 lead\(s\) are about/);
  assert.deepEqual(S.getLead(db, 'c').people, ['I1', 'I2']);
  db.close();
});

test('of several people with one name, the planner is told their ids and years', () => {
  const db = demo();
  dbVfs(db).write('sources/family.ged', GED.replace('0 TRLR', `${indi('I4', 'Carl /Example/', 1790, 1850)}0 TRLR`));
  assert.match(tidyBrief(db).text, /\nI3: Carl Example \(1875–1940\)\nI4: Carl Example \(1790–1850\)\n/);
  const r = applyPlan(db, null, { leadPeople: [{ lead: 'b', people: ['Carl Example', 'Nobody Known'] }] }, { tidy: true });
  assert.deepEqual([r.relinked, S.getLead(db, 'b').people], [[], ['I1']]);
  assert.match(r.rejected.join(), /not in the tree: Nobody Known; 2 people are called Carl Example, give the id: I3 Carl Example \(1875–1940\), I4 Carl Example \(1790–1850\)/);
  db.close();
});

test('the planner says which archive a lead needs, when the lead names none', async () => {
  const db = demo();
  S.upsertSource(db, { id: 'other', name: 'Harbour archive', url: 'https://harbour.example.org/', domains: ['harbour.example.org'], state: 'ok' });
  S.upsertLead(db, 'branch', { id: 'd', title: 'Does the entry on page 101 say Milton?', state: 'ready', priority: 2, people: ['I2'], where: 'page 101' });
  const text = tidyBrief(db).text;
  assert.match(text, /name no archive[^\n]*\n\{"lead":"d"[^\n]*\n\n### The archives:[^\n]*Harbour archive \(harbour\.example\.org\)/);
  const r = applyPlan(db, null, { archives: [{ lead: 'd', where: 'the parish office' }, { lead: 'a', where: 'Demo parish archive' }, { lead: 'nope', where: 'Harbour archive' }] }, { tidy: true });
  assert.equal(r.placed.length, 0);
  assert.match(r.rejected.join('; '), /none of the archives listed[\s\S]*names one already[\s\S]*no such lead/);
  assert.match((await callTool(db, 'propose_plan', { tidy: true, archives: [{ lead: 'd', where: 'Harbour archive, marriages 1914' }] })).text, /archive is noted on 1 lead/);
  assert.equal(S.getLead(db, 'd').where, 'page 101; Harbour archive, marriages 1914');
  assert.deepEqual(S.leadNeeds(db, 'd'), { ids: ['other'], by: 'named' });
  // a second archive that has the same record is noted beside the first, also on a lead for someday
  S.upsertSource(db, { id: 'copies', name: 'Copy house', url: 'https://copies.example.org/', domains: ['copies.example.org'], state: 'ok' });
  S.setLeadState(db, 'd', 'someday');
  assert.deepEqual(applyPlan(db, null, { archives: [{ lead: 'd', where: 'Copy house, the same book' }] }, { tidy: true }).placed, ['d']);
  assert.deepEqual(S.leadNeeds(db, 'd').ids.sort(), ['copies', 'other']);
  assert.match(applyPlan(db, null, { archives: [{ lead: 'd', where: 'Copy house' }] }, { tidy: true }).rejected.join(), /names one already/);
  S.setLeadState(db, 'd', 'ready');
  assert.doesNotMatch(tidyBrief(db).text, /name no archive/);
  db.close();
});

test('a lead can need a site that is not among the archives, by its address', async () => {
  const db = demo();
  S.upsertLead(db, 'branch', { id: 'd', title: 'Does the entry on page 101 say Milton?', state: 'ready', priority: 2, people: ['I2'], where: 'page 101' });
  assert.match(tidyBrief(db).text, /name no archive[^\n]*give its address[^\n]*\n\{"lead":"d"/);
  const r = applyPlan(db, null, { archives: [{ lead: 'd', where: 'Harbour Books' }] }, { tidy: true });
  assert.match(r.rejected.join(), /none of the archives listed \(for another site, give its address/);
  assert.deepEqual(applyPlan(db, null, { archives: [{ lead: 'd', where: 'Harbour Books (books.example.net), registers 1870' }] }, { tidy: true }).placed, ['d']);
  assert.deepEqual(S.leadNeeds(db, 'd'), { ids: [], by: 'elsewhere' });
  assert.doesNotMatch(tidyBrief(db).text, /name no archive/, 'it is not asked for again');
  db.close();
  for (const x of ['see example.org', 'www.example.co.uk, vol. 2', '(example.com)']) assert.ok(S.givesAddress(x), x);
  for (const x of ['', 'page 101', 'scan.pdf and 12-3.jpg', 'St.Mary, vol.2', 'f.eks. here', 'me@example.org']) assert.ok(!S.givesAddress(x), x);
});

test('a session that read the tools before an update gives the archives as lead states', async () => {
  const db = demo();
  S.upsertSource(db, { id: 'other', name: 'Harbour archive', url: 'https://harbour.example.org/', domains: ['harbour.example.org'], state: 'ok' });
  S.upsertLead(db, 'branch', { id: 'd', title: 'Does the entry on page 101 say Milton?', state: 'ready', priority: 2, people: ['I2'], where: 'page 101' });
  assert.match((await callTool(db, 'plan_round', { tidy: true })).text, /If the tool shows you no archives[^\n]*leadStates/);
  const { text } = await callTool(db, 'propose_plan', { tidy: true, leadStates: [{ lead: 'd', state: 'ready', why: 'Archive: Harbour archive, marriages 1914' }, PLAN.leadStates[0]] });
  assert.match(text, /archive is noted on 1 lead/);
  assert.equal(S.getLead(db, 'd').where, 'page 101; Harbour archive, marriages 1914');
  assert.equal(S.getLead(db, 'd').state, 'ready');
  assert.doesNotMatch(text, /Set aside/);
  // or it sends the list it does not know as text
  S.upsertLead(db, 'branch', { id: 'e', title: 'Who lived at the mill?', state: 'ready', priority: 2, people: ['I2'], where: 'page 7' });
  assert.match((await callTool(db, 'propose_plan', { tidy: true, archives: JSON.stringify([{ lead: 'e', where: 'Harbour archive, census 1880' }]) })).text, /archive is noted on 1 lead/);
  db.close();
});

test('in autonomous mode the planner merges leads, sets priorities and hands the owner what is not research', () => {
  const db = demo({ mode: 'autonomous' });
  const r = applyPlan(db, null, { ...PLAN, newLeads: [{ area: 'branch', title: 'Not asked for', why: 'x' }], questions: [{ question: 'Not asked for either?' }] }, { tidy: true });
  assert.deepEqual([r.merged, r.ranked], [['b'], ['a']]);
  assert.match(r.rejected.join(), /priority of nope: no such lead/);
  const a = S.getLead(db, 'a');
  assert.equal(a.priority, 1);
  assert.deepEqual(a.people, ['I3', 'I1']);
  assert.match(a.why, /names his parents[\s\S]*names the godparents/);
  assert.deepEqual([state(db, 'b'), state(db, 'c')], ['dropped', 'needs-human']);
  assert.match(S.getLead(db, 'b').stateNote, /the same as the lead "Carl Example's baptism in 1875"/);
  assert.equal(S.listLeads(db).length, 3, 'tidying adds no leads');
  assert.equal(S.listProposals(db, 'open').length, 0);
  assert.equal(O.selectLeads(db).take[0].lead.id, 'a');
  db.close();
});

test('otherwise the changes wait: one item per merge and one for all priorities, and approving makes them', () => {
  const db = demo();
  applyPlan(db, null, PLAN, { tidy: true });
  assert.deepEqual([state(db, 'b'), S.getLead(db, 'a').priority], ['ready', 3], 'nothing changed yet');
  const open = () => S.listProposals(db, 'open');
  assert.deepEqual(open().map((p) => p.kind).sort(), ['lead-order', 'lead-state', 'lead-state']);
  // the same answer again repeats nothing; a newer order takes up the one that waits
  applyPlan(db, null, { ...PLAN, priorities: [{ lead: 'c', priority: 2 }] }, { tidy: true });
  assert.equal(open().length, 3);
  const order = open().find((p) => p.kind === 'lead-order');
  assert.deepEqual(order.payload.order.map((o) => [o.lead, o.to]).sort(), [['a', 1], ['c', 2]]);
  O.decide(db, order.id, true, { by: 'owner' });
  assert.deepEqual(['a', 'c'].map((x) => S.getLead(db, x).priority), [1, 2]);
  const merge = open().find((p) => p.payload.sameAs);
  O.decide(db, merge.id, true, { by: 'owner' });
  assert.equal(state(db, 'b'), 'dropped');
  assert.deepEqual(S.getLead(db, 'a').people, ['I3', 'I1']);
  assert.equal(S.getLead(db, 'a').priority, 1, 'a merge never lowers a priority');
  db.close();
});

test('a merge that makes no sense is set aside', () => {
  const db = demo({ mode: 'autonomous' });
  S.setLeadState(db, 'c', 'dropped');
  const r = applyPlan(db, null, { merges: [{ lead: 'a', into: 'a' }, { lead: 'a', into: 'x' }, { lead: 'a', into: 'c' }, { lead: 'a', into: 'b' }, { lead: 'b', into: 'a' }] }, { tidy: true });
  assert.deepEqual(r.merged, ['a']);
  assert.equal(r.rejected.length, 4);
  assert.equal(state(db, 'b'), 'ready');
  db.close();
});

test('after a round, new leads get the priority the planner gives, and the whole plan is due after some rounds', async () => {
  const db = demo({ mode: 'autonomous' });
  db.setSetting('research.tidyEveryRounds', '1');
  const started = await callTool(db, 'start_round', { max_tasks: 1 });
  assert.match(started.text, /plan_round with tidy: true/, 'the session is told to have the plan put in order');
  const round = O.runningRound(db).id, task = O.roundTasks(db, round)[0].id;
  await callTool(db, 'finish_task', { task_id: task, summary: 'Nothing yet.' });
  assert.equal(O.tidyDue(db), true);
  applyPlan(db, round, { newLeads: [{ area: 'branch', title: 'Burial of Bo Example in 1899', why: 'The book is online.', priority: 1 }] });
  assert.equal(S.listLeads(db).find((l) => /Burial/.test(l.title)).priority, 1);

  const brief = (await callTool(db, 'plan_round', { tidy: true })).text;
  assert.match(brief, /Answer only with the propose_plan tool/);
  assert.match(brief, /"id":"c"[^\n]*"priority":3[^\n]*"Bo Example"/);
  assert.equal((await callTool(db, 'propose_plan', {})).isError, true, 'a round, or tidy');
  assert.match((await callTool(db, 'propose_plan', { tidy: true, merges: [{ lead: 'b', into: 'a' }] })).text, /1 lead\(s\) merged/);
  assert.equal(O.tidyDue(db), false, 'done for now');
  db.setSetting('research.tidyEveryRounds', '0');
  assert.equal(O.tidyDue(db, { counting: 100 }), false);
  assert.ok(tidyBrief(db).system.length > 500);
  db.close();
});

test('the cross-check leaves a merge that waits to the owner', () => {
  const db = demo();
  applyPlan(db, null, { merges: [{ lead: 'b', into: 'a' }] }, { tidy: true });
  db.setSetting('research.mode', 'autonomous');
  assert.equal(crossCheck(db).items.length, 0);
  assert.equal(state(db, 'b'), 'ready');
  db.close();
});

test('pages read for one person are in the brief of the next, with the names seen on them', async () => {
  const db = demo();
  S.upsertLead(db, 'branch', { id: 'bo', title: 'Burial of Bo Example at Bækby 1899', state: 'ready', priority: 3, where: 'archive.example.org', people: ['I2'] });
  const one = await O.startRound(db, { max: 1 });
  const id = one.tasks[0].id;
  assert.match((await callTool(db, 'get_task', { task_id: id })).text, /surnames[\s\S]*Example/);
  assert.equal((await callTool(db, 'record_pages', { task_id: id, source: 'Demo parish archive', book: ' ', pages: '1', complete: true })).isError, true);
  const rec = await callTool(db, 'record_pages', { task_id: id, source: 'Demo parish archive', book: 'Bækby burials 1890-1900', pages: '12-40', years: '1895-1899', url: 'https://archive.example.org/book/7', complete: true, names: [{ name: 'Bo Exempel', what: 'burial 1899', page: '33' }] });
  const ref = rec.text.match(/pages-\d+/)[0];
  await callTool(db, 'record_pages', { task_id: id, source: 'Demo parish archive', book: 'Bækby burials 1890-1900', pages: '12-41', years: '1895-1899', url: 'https://archive.example.org/book/7', complete: true, names: [{ name: 'Bo Exempel', what: 'burial 1899', page: '33' }], replaces: ref });
  await callTool(db, 'record_pages', { task_id: id, source: 'Demo parish archive', book: 'A mistake', pages: '1', complete: false });
  const wrong = O.staging(db, id).find((r) => r.payload.book === 'A mistake').id;
  assert.ok(!(await callTool(db, 'withdraw_record', { task_id: id, id: `pages-${wrong}`, reason: 'another book' })).isError);
  await callTool(db, 'finish_task', { task_id: id, summary: 'Read the book.' });

  const group = dbVfs(db).json(`research/${one.tasks[0].group}.json`);
  assert.deepEqual(group.pagesRead.map((p) => p.pages), ['12-41']);
  assert.match(dbVfs(db).text(`research/${one.tasks[0].group}.md`), /## Pages read[\s\S]*Bo Exempel/);
  assert.equal(findPages(db, 'Bækby exempel').n, 1);
  assert.match((await callTool(db, 'find_pages', { find: 'burials 1890' })).text, /read: Demo parish archive, Bækby burials 1890-1900, pages 12-41/);
  assert.match((await callTool(db, 'find_pages', { find: 'nowhere' })).text, /Nothing noted/);
  const src = [S.getSource(db, 'demo-archive')];
  assert.equal(pagesFor(db, S.getLead(db, 'bo'), src).length, 1);
  assert.equal(pagesFor(db, S.getLead(db, 'bo'), [{ ...src[0], id: 'other', name: 'Other archive', domains: ['other.example.org'] }]).length, 0, 'only the archives the lead uses');
  for (const l of ['a', 'b', 'c']) S.setLeadState(db, l, 'done');
  const two = await O.startRound(db, { max: 1 });
  assert.equal(two.tasks[0].lead, 'bo');
  assert.match(O.getTask(db, two.tasks[0].id).brief_md, /read for other people[\s\S]*Bækby burials 1890-1900[\s\S]*Bo Exempel \(burial 1899\) p\. 33/);
  db.close();
});

test('a finding of a record without its image says that nobody can read it again', async () => {
  const db = demo();
  const id = (await O.startRound(db, { max: 1 })).tasks[0].id;
  const f = { task_id: id, person_id: 'I3', title: 'Baptism of Carl Example', kind: 'event', event_type: 'baptism', confidence: 'probable', date: '1875-05-02', sources: [{ title: 'Baptisms', url: 'https://archive.example.org/12' }], description: 'His baptism.' };
  assert.match((await callTool(db, 'record_finding', f)).text, /keeps no image/);
  assert.doesNotMatch((await callTool(db, 'record_finding', { ...f, title: 'Perhaps his baptism', confidence: 'possible' })).text, /keeps no image/);
  db.close();
});

// ---------- the owner's answers together ----------

const BORN = '1875-11-24';
const src = (n) => [{ title: 'A record', url: `https://example.org/${n}` }];
function certain(file = path.join(tmpdir('research-certain'), 'demo.fkdb')) {
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  changeTree(db, 'cli', (ed) => updatePerson(ed, 'I9', { birthDate: '1875' }));
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', people: { I9: { findings: [
    { id: 'g1-f1', title: 'Baptism of George Hartwell', kind: 'event', eventType: 'baptism', confidence: 'confirmed', date: { raw: '12 December 1875', iso: '1875-12-12' }, sources: src(1), change: { fields: { birthDate: BORN } } },
    { id: 'g1-f2', title: 'Birth of George Hartwell in an index', kind: 'event', eventType: 'birth', confidence: 'confirmed', date: { raw: '24 November 1875', iso: BORN }, sources: src(2) },
    { id: 'g1-f3', title: '1921 census: George Hartwell, born 24 November 1875', kind: 'event', eventType: 'census', confidence: 'probable', date: { raw: '1921', iso: '1921' }, sources: src(3) }] } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas']) db.raw.exec(`DELETE FROM ${t}`);
  db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, reading, result, created_at, read_at) VALUES (1, 'g1', 'g1-f1', 'I9', 'x.jpg', 'done', ?, '{}', '2026-01-01', '2026-01-01')")
    .run(JSON.stringify({ found: true, name: 'George Hartwell', event: 'birth and baptism', date: { raw: '24 Nov. 1875', iso: BORN }, otherDates: [{ what: 'baptism', iso: '1875-12-12' }] }));
  const fix = (change, more) => S.addProposal(db, { kind: 'tree-fix', title: 'A fix', payload: { person: 'I9', finding: 'g1-f1', group: 'g1', change, ...more } });
  return { db, sure: fix({ fields: { birthDate: BORN } }), unsure: fix({ fields: { occupation: 'Station master' } }) };
}
const born = (db) => JSON.parse(treeJson(db).json).people.I9.birth.date.iso;

test('the owner makes the certain tree fixes together; the others wait, and an agent cannot', async () => {
  const { db, sure, unsure } = certain();
  await assert.rejects(O.decideCertain(db, { by: 'agent:claude-code' }), /Only the owner/);
  assert.deepEqual((await O.decideCertain(db, { by: 'owner', dryRun: true })).done.map((x) => x.id), [sure]);
  assert.equal(S.getProposal(db, sure).state, 'open', 'a dry run stores nothing');
  // an opinion that is out of date does not count: it is worked out again first
  db.raw.prepare("UPDATE proposals SET payload = json_set(payload, '$.opinion', json('{\"sure\":true,\"parts\":[]}')) WHERE id = ?").run(unsure);
  const r = await O.decideCertain(db, { by: 'owner', ids: [sure, unsure] });
  assert.deepEqual([r.done.map((x) => x.id), r.left.map((x) => x.id)], [[sure], [unsure]]);
  assert.deepEqual([S.getProposal(db, sure).state, S.getProposal(db, sure).decided_by, S.getProposal(db, unsure).state], ['approved', 'owner', 'open']);
  assert.equal(born(db), BORN);
  db.close();
});

test('the owner confirms what an agent decided together; an agent confirms nothing', () => {
  const { db, sure, unsure } = certain();
  for (const id of [sure, unsure]) O.decide(db, id, false, { by: 'agent:claude-code' });
  assert.equal(O.confirmDecisions(db, [sure, unsure], { by: 'agent:claude-code' }).done.length, 0);
  const r = O.confirmDecisions(db, [sure, unsure, 999], { by: 'owner' });
  assert.deepEqual([r.done, r.left.map((x) => x.id)], [[sure, unsure], [999]]);
  assert.equal(O.unconfirmed(db).length, 0);
  db.close();
});

test('the site and the command line do both', async (t) => {
  const file = path.join(tmpdir('research-certain-site'), 'demo.fkdb');
  const { db, sure, unsure } = certain(file);
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();
  const cli = (...a) => execFileSync(process.execPath, [BIN, 'research', ...a, '--db', file], { encoding: 'utf8' });
  assert.match(cli('approve', '--certain', '--dry-run'), new RegExp(`#${sure} [\\s\\S]*1 tree fix\\(es\\)[^\\n]*would be approved`));
  assert.match(cli('schedule'), /start_round with scheduled: true/);
  assert.match(cli('pages', 'nowhere'), /Nothing noted/);

  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, code);
  const post = (what, body, headers = { Cookie }) => fetch(`${srv.base}/api/admin/research/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await post('certain', { ids: [sure] }, {})).status, 401, 'signed in only');
  assert.equal((await post('certain', {})).status, 400, 'never without saying which');
  const r = await (await post('certain', { ids: [sure, unsure] })).json();
  assert.deepEqual([r.done.map((x) => x.id), r.left.map((x) => x.id)], [[sure], [unsure]]);
  const c = await (await post('confirm', { ids: [unsure] })).json();
  assert.deepEqual([c.done, c.left.length], [[], 1], 'nothing an agent decided');
});

// ---------- rounds that start by themselves ----------

test('a scheduled round keeps to the mode and the plan limit', async () => {
  const db = demo({ mode: 'manual' });
  const start = (x) => callTool(db, 'start_round', { scheduled: true, max_tasks: 1, ...x });
  assert.match((await start()).text, /manual mode/);
  db.setSetting('research.mode', 'supervised');
  db.setSetting('research.planLimitPercent', '80');
  assert.match((await start({ plan_used_percent: 80 })).text, /80% of the Claude plan's usage limit is used/);
  assert.equal(O.runningRound(db), null);
  assert.ok(!(await start({ plan_used_percent: 79 })).isError);
  assert.equal(db.raw.prepare('SELECT trigger FROM research_rounds').get().trigger, 'schedule');
  db.setSetting('site.url', 'https://family.example.org/');
  db.setSetting('research.remote', '1');
  assert.match(O.overview(db).schedulePrompt, /https:\/\/family\.example\.org\/mcp/);
  db.close();
});

test('how many second readings a round gets is a setting', () => {
  const { db } = certain();
  db.setSetting('research.readingsPerRound', '0');
  assert.deepEqual(queueReadings(db, { round: 1 }), []);
  db.close();
});

// ---------- an archive that needs a test query ----------

test('a search with a known answer is suggested, and a test that fails is tried again a day later', async () => {
  const db = demo();
  const server = http.createServer((q, r) => r.end('<p>Example, Carl, son of Bo and Margrethe</p>'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  db.setSetting('research.allowPrivateHosts', '1');
  S.upsertSource(db, { id: 'index', name: 'Demo index', url: base, domains: ['127.0.0.1'], state: 'blocked', canary: { url: null }, policy: { minIntervalSec: 0.1, maxPerTask: 10, maxParallelTasks: 1, cooldownSec: 0, dailyCap: 100 } });
  const url = `${base}/search?surname=Example&name=Carl`;
  const f = (id, more) => ({ id, title: `Baptism ${id}`, kind: 'event', confidence: 'confirmed', quote: 'Carl Example, son of Bo and Margrethe', sources: [{ url }], ...more });
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', people: { I3: { findings: [f('g1-f1'), f('g1-f2', { sources: [{ url: `${base}/page/1` }] }), f('g1-f3', { confidence: 'possible', sources: [{ url: `${url}&x=1` }] })] } } }) }], { actor: 'cli', action: 'research.import' });
  // a search the finding cites for somebody else, and one whose title names more people than the search does
  const wed = `${base}/search?surname=Example&name=Bo`;
  applyChanges(db, [{ path: 'research/g2.json', bytes: JSON.stringify({ group: 'g2', people: { I2: { findings: [{ id: 'g2-f1', title: 'Marriage of Bo Example and Irena Wiśniewska', kind: 'event', confidence: 'confirmed', quote: 'Bonem Exemplum', sources: [{ url: wed }, { url: `${base}/search?surname=Example&name=Hedvig` }] }] } } }) }], { actor: 'cli', action: 'research.import' });
  const [first, q, ...none] = testQueries(db, S.getSource(db, 'index'));
  assert.deepEqual([first.url, first.mustMatch], [wed, ['Irena', 'Wiśniewska']], 'the names in its title before a quote');
  assert.equal(unescaped('Wi\\u015bniewska &oacute; &#322; &oslash; &amp;'), 'Wiśniewska ó ł ø &amp;');
  assert.deepEqual([q.url, q.mustMatch, none.length], [url, ['Margrethe'], 0], 'words the search itself does not name');
  assert.equal(O.overview(db).sources.find((s) => s.id === 'index').testQueries.length, 2);

  S.upsertSource(db, { ...S.getSource(db, 'index'), canary: { url: q.url, mustMatch: ['Nobody'] } });
  assert.equal((await runCanary(db, S.getSource(db, 'index'))).ok, false);
  const s = S.getSource(db, 'index');
  assert.ok(s.state === 'blocked' && Date.parse(s.blocked_until) > Date.now() + 80e6);
  S.upsertSource(db, { ...s, blocked_until: null, canary: { url: q.url, mustMatch: q.mustMatch } });
  await O.startRound(db, { max: 1 });
  assert.equal(S.getSource(db, 'index').state, 'ok', 'a round tries the test query first');
  server.close();
  db.close();
});

// ---------- what a round elsewhere used ----------

test('usage reported from another machine is stored for the tasks it belongs to', async () => {
  const db = demo();
  const id = (await O.startRound(db, { max: 1 })).tasks[0].id;
  await callTool(db, 'get_task', { task_id: id });
  const at = new Date().toISOString(), dir = tmpdir('transcripts');
  fs.mkdirSync(path.join(dir, 's', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 's', 'subagents', 'agent-a.jsonl'), JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: at, message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't', name: 'mcp__familykeeper__get_task', input: { task_id: id } }], usage: { input_tokens: 10, output_tokens: 1000 } } }));
  const printed = execFileSync(process.execPath, [BIN, 'research', 'usage', '--report', '--tasks', String(id), '--transcripts', dir, '--db', path.join(dir, 'none.fkdb')], { encoding: 'utf8' });
  assert.equal(fs.existsSync(path.join(dir, 'none.fkdb')), false, 'no database is opened');
  const report = JSON.parse(printed);
  assert.deepEqual(report, usageReport(dir, { tasks: [id] }));
  const out = await callTool(db, 'record_usage', { report: [...report, { ...report[0], task: 999 }, { ...report[0], byModel: { 'not a model': {} } }] });
  assert.match(out.text, /recorded for 1 task[\s\S]*left out task 999: no such task[\s\S]*names no model/);
  const t = O.getTask(db, id);
  assert.equal(t.usage.output_tokens, 1000);
  assert.ok(t.cost_usd > 0);
  await callTool(db, 'record_usage', { report });
  assert.equal(O.getTask(db, id).usage.output_tokens, 1000, 'set, not added');
  db.close();
});
