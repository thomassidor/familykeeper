// Findings that rest only on a typed copy of a record: never sure, said on the card, and the look at the original is
// planned by itself (core/research/originals.mjs). On the demo family, with made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { planOriginals, planRightPages } from '../core/research/originals.mjs';
import { afterRound } from '../core/research/crosscheck.mjs';
import { treeJson } from '../core/materialize.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { certaintyOf, queueViews } from '../core/research/queue.mjs';
import { callTool } from '../core/research/tools.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir } from './helpers.mjs';

const COPY = [{ title: 'Census of 1880 (transcription)', url: 'https://ddd.dda.dk/asp/alle_opl.asp', citation: 'entry 12' }];
const finding = (n, title, more = {}) => ({ id: `g1-f${n}`, title, kind: 'relative', confidence: 'confirmed', sources: COPY, ...more });
const FINDINGS = [finding(1, 'George had a son, Osbert'), finding(2, 'George had a son, Edwin'),
  finding(3, 'George had a son, Hubert', { sources: [...COPY, { title: 'The scan', url: 'https://example.org/scan' }] }), finding(4, 'George may have had a son, Cuthbert', { confidence: 'possible' })];

function stored(name, mode = 'autonomous') {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', people: { I9: { findings: FINDINGS } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas', 'research_tasks']) db.raw.exec(`DELETE FROM ${t}`);
  db.setSetting('research.mode', mode);
  for (const x of S.KNOWN_SOURCES.filter((y) => y.pack === 'dk')) S.upsertSource(db, { ...x, state: 'ok' });
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'The Hartwells', question: 'Who?', status: 'active' });
  S.upsertLead(db, 'a', { id: 'sons', title: 'The sons of George Hartwell', state: 'done', priority: 2, people: ['I9'] });
  return db;
}
const task = (db, status = 'done') => Number(db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, status) VALUES (NULL, 'sons', 'g1', ?)").run(status).lastInsertRowid);
const fix = (db, n, given) => S.addProposal(db, { kind: 'tree-fix', title: FINDINGS[n - 1].title, payload: { person: 'I9', finding: `g1-f${n}`, group: 'g1', confidence: FINDINGS[n - 1].confidence, change: { relative: { as: 'child', person: { given, surname: 'Hartwell', sex: 'M' } } } } });

test('which findings rest only on a typed copy', () => {
  const db = stored('orig-which');
  assert.ok(S.restsOnCopy(db, FINDINGS[0]));
  assert.ok(!S.restsOnCopy(db, FINDINGS[2]), 'another page backs it up');
  assert.ok(!S.restsOnCopy(db, { ...FINDINGS[0], images: [{ file: 'x.jpg' }] }), 'a picture is kept');
  assert.ok(!S.restsOnCopy(db, { ...FINDINGS[0], pendingImages: [{ file: 'x.jpg' }] }), 'a picture is on its way');
  assert.ok(!S.restsOnCopy(db, { sources: [{ citation: 'Parish register, 1880' }] }), 'no address to tell by');
  assert.ok(!S.restsOnCopy(db, { sources: [{ url: 'https://www.danishfamilysearch.com/churchbook/sogn1/churchlisting2/opslag3' }] }), 'a page with the scan');
  assert.ok(S.restsOnCopy(db, { sources: [{ url: 'https://www.danishfamilysearch.com/cid123' }] }));

  const c = certaintyOf({ ...FINDINGS[0], copyOnly: true });
  assert.deepEqual([c.level, c.claimed, c.checks[0].code, c.checks.some((x) => x.code === 'no-image')], ['strong', 'strong', 'copy-only', false], 'never sure, also when it was recorded as that');
  assert.equal(certaintyOf({ ...FINDINGS[3], copyOnly: true }).level, 'unsure');
});

test('the original is planned once, for all of a person at a time, and moved up when the plan asks for it already', () => {
  const db = stored('orig-plan');
  task(db);
  S.upsertLead(db, 'a', { id: 'edwin', title: 'When was Edwin Hartwell baptised?', state: 'ready', priority: 3, from: 'g1', people: [] });
  const [a, b, c, d] = [fix(db, 1, 'Osbert'), fix(db, 2, 'Edwin'), fix(db, 3, 'Hubert'), fix(db, 4, 'Cuthbert')];
  const r = planOriginals(db);
  assert.deepEqual([r.planned.length, r.raised], [1, ['edwin']]);
  assert.equal(S.getLead(db, 'edwin').priority, 2);
  const lead = S.getLead(db, r.planned[0]);
  assert.deepEqual([lead.area, lead.state, lead.priority, lead.people], ['a', 'ready', 2, ['I9']]);
  assert.match(lead.why, /Osbert/);
  assert.doesNotMatch(lead.why, /Edwin|Hubert|Cuthbert/);
  assert.deepEqual([a, b, c, d].map((id) => S.getProposal(db, id).payload.original?.lead || null), [lead.id, 'edwin', null, null]);
  const t = JSON.parse(treeJson(db).json), { views } = queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, proposals: S.listProposals(db, 'open') });
  assert.deepEqual(views[a].certainty.checks[0], { code: 'copy-only', sign: '!', planned: true });
  assert.deepEqual(planOriginals(db), { planned: [], raised: [], dropped: [] }, 'not again');

  // turned down: nobody has to look for it, but a lead that was there before stays
  O.decide(db, a, false, { by: 'admin' });
  O.decide(db, b, false, { by: 'admin' });
  assert.deepEqual(planOriginals(db).dropped, [lead.id]);
  assert.deepEqual([S.getLead(db, lead.id).state, S.getLead(db, 'edwin').state], ['dropped', 'ready']);
});

test('while the owner approves the plan, the look at the original is proposed', () => {
  const db = stored('orig-manual', 'manual');
  task(db);
  fix(db, 1, 'Osbert');
  planOriginals(db);
  const p = S.listProposals(db, 'open').find((x) => x.kind === 'new-lead');
  assert.equal(p.payload.priority, 2);
  assert.ok(!S.getLead(db, O.leadIdOf(p)));
  assert.equal(planOriginals(db).planned.length, 0);
});

test('recording a finding from a typed copy says so to the researcher, and is at most probable', async () => {
  const db = stored('orig-record'), id = task(db, 'running');
  const r = await callTool(db, 'record_finding', { task_id: id, person_id: 'I9', title: 'George in the 1880 census', kind: 'event', eventType: 'census', confidence: 'confirmed', sources: COPY });
  assert.match(r.text ?? r.content?.[0]?.text, /typed copy/);
  const row = JSON.parse(db.raw.prepare("SELECT payload FROM research_staging WHERE task_id = ? AND kind = 'finding'").get(id).payload);
  assert.equal(row.finding.confidence, 'probable');
});

test('a kept image that does not show its entry: research looks for the right page, and nobody is asked', () => {
  const check = (db, n, more = {}) => S.addProposal(db, { kind: 'check-finding', title: `Check "${FINDINGS[n - 1].title}"`, payload: { person: 'I9', group: 'g1', finding: `g1-f${n}`, title: FINDINGS[n - 1].title, image: 'x.jpg', secondReading: 7, reading: { found: false, notes: 'Burials of 1883 and 1884 only.' }, differs: ['not found on the image'], ...more } });
  const db = stored('right-page');
  task(db);
  const wrong = check(db, 1), other = check(db, 2, { reading: { found: true, name: 'Edwin Hart' }, differs: ['the name'] }), missing = check(db, 3, { missing: ['quote'] }), view = check(db, 4, { reading: { found: false, picture: true } });
  afterRound(db);
  assert.deepEqual([wrong, other, missing, view].map((id) => S.getProposal(db, id).state), ['withdrawn', 'open', 'open', 'open']);
  const p = S.getProposal(db, wrong), lead = S.getLead(db, p.payload.rightPage.lead);
  assert.deepEqual([p.payload.crosscheck.rule, p.payload.crosscheck.lead], ['other-page', lead.id]);
  assert.deepEqual([lead.area, lead.state, lead.priority, lead.people, lead.title], ['a', 'ready', 2, ['I9'], 'Find the page that shows: George had a son, Osbert']);
  assert.match(lead.why, /g1-f1.*Burials of 1883 and 1884 only\..*Census of 1880/);
  assert.deepEqual(planRightPages(db), [], 'not again');

  // what that lead's research kept does not show it either: now the owner is asked
  db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, status) VALUES (NULL, ?, 'g1', 'done')").run(lead.id);
  const twice = check(db, 2);
  afterRound(db);
  assert.equal(S.getProposal(db, twice).state, 'open');
  db.close();

  // a fact that does not say whose entry it rests on: the reader may have looked for the wrong name
  const facts = stored('right-page-fact');
  task(facts);
  applyChanges(facts, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', people: { I9: { findings: [{ ...FINDINGS[0], kind: 'fact' }, { ...FINDINGS[1], kind: 'fact', entry: 'Edwin Hart' }, { ...FINDINGS[2], kind: 'image' }] } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  const [fact, entry, photo] = [check(facts, 1), check(facts, 2), check(facts, 3)];
  afterRound(facts);
  const titled = (id) => { const l = S.getProposal(facts, id).payload.rightPage?.lead; return l ? S.getLead(facts, l) : null; };
  assert.deepEqual([fact, entry, photo].map((id) => titled(id)?.title.split(':')[0]), ['See whether the kept image shows', 'Find the page that shows', undefined]);
  assert.match(titled(fact).why, /does not say whose entry it rests on, so the image may be the right one/);
  facts.close();

  const own = stored('right-page-manual', 'manual');
  task(own);
  const kept = check(own, 1);
  afterRound(own);
  assert.equal(S.getProposal(own, kept).state, 'open', 'where the owner decides the plan, the owner is asked');
  own.close();
});
