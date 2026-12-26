// The cross-check of the needs-you queue (core/research/crosscheck.mjs): what is answered already leaves the
// list, with its reason, and can be put back. On the demo family, with made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { covers, repeats, crossCheck, sameQuestions, undoCrossCheck, crossChecked, sameLead } from '../core/research/crosscheck.mjs';
import { applyPlan, tidyBrief } from '../core/research/review.mjs';
import { callTool } from '../core/research/tools.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const BAPTISM = { id: 'g1-f2', title: 'Baptism of George Hartwell', kind: 'event', eventType: 'baptism', confidence: 'confirmed', date: { raw: '12 December 1875', iso: '1875-12-12' }, place: 'Hillside', sources: [{ title: 'Baptisms', url: 'https://example.org/301' }] };

function stored(name, { mode = 'manual', file = path.join(tmpdir(name), 'demo.fkdb') } = {}) {
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', people: { I9: { findings: [BAPTISM] } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  // the demo family's own plan and queue are left out: these tests make theirs
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas']) db.raw.exec(`DELETE FROM ${t}`);
  db.setSetting('research.mode', mode);
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'The Hartwells', question: 'Who?', status: 'active' });
  S.upsertLead(db, 'a', { id: 'will', title: 'The will of Thomas Hartwell, 1914', state: 'ready', priority: 1, people: ['I1'] });
  S.upsertLead(db, 'a', { id: 'census', title: 'George Hartwell in the 1901 census', state: 'done', priority: 2, people: ['I9'] });
  return db;
}
const add = (db, kind, payload, title = 'An item') => S.addProposal(db, { kind, title, payload });
const lead = (db, title, more = {}) => add(db, 'new-lead', { area: 'a', title, why: 'Because.', from: 'g1', people: [], ...more }, `New lead: ${title}`);
const reading = (db, r, finding = 'g1-f2') => db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, reading, result, created_at) VALUES (1, 'g1', ?, 'I9', 'x.jpg', 'done', ?, '{}', '2026-01-01')").run(finding, JSON.stringify({ found: true, ...r }));
const rules = (r) => Object.fromEntries(r.items.map((x) => [x.id, x.rule]));
const state = (db, id) => S.getProposal(db, id).state;
const people = (db) => { const t = JSON.parse(treeJson(db).json); return JSON.stringify([Object.values(t.people).map(({ research, ...p }) => p), t.families]); };

test('a plan change the plan has, and a tree fix the tree has, are answered; the rest waits', () => {
  const db = stored('cc-same');
  const t = JSON.parse(treeJson(db).json);
  const died = t.people.I1.death.date.iso;
  const f = Object.values(t.families).find((x) => x.husband && x.wife);
  const done = add(db, 'lead-state', { lead: 'census', state: 'done' }), other = add(db, 'lead-state', { lead: 'will', state: 'done' });
  S.setLeadState(db, 'will', 'ready');
  S.upsertLead(db, 'a', { id: 'later', title: 'Later', state: 'waiting', waitUntil: '2030-01-01' });
  const until = add(db, 'lead-state', { lead: 'later', state: 'waiting', waitUntil: '2031-01-01' });
  const has = add(db, 'tree-fix', { person: 'I1', change: { fields: { deathDate: died } } });
  const wed = add(db, 'tree-fix', { person: f.husband, change: { spouse: f.wife } });
  const part = add(db, 'tree-fix', { person: 'I1', change: { fields: { deathDate: died, occupation: 'Lighthouse keeper' } } });
  const empty = add(db, 'tree-fix', { person: 'I1', change: { fields: {} } }), unknown = add(db, 'tree-fix', { person: 'I1', change: { fields: { shoeSize: '9' } } });
  const words = add(db, 'tree-fix', { person: 'I1', conflict: 'The year is wrong.' }), ask = add(db, 'question', { question: 'Who?' });
  const was = people(db);

  const dry = crossCheck(db, { dryRun: true });
  assert.deepEqual(rules(dry), { [done]: 'state-already', [has]: 'tree-has-it', [wed]: 'tree-has-it' });
  assert.equal(S.listProposals(db, 'open').length, 10, 'a dry run stores nothing');
  assert.deepEqual(rules(crossCheck(db, { by: 'admin' })), rules(dry));
  for (const id of [other, until, part, empty, unknown, words, ask]) assert.equal(state(db, id), 'open');
  const p = S.getProposal(db, has);
  assert.deepEqual([p.state, p.decided_by, p.note, p.payload.crosscheck.by], ['withdrawn', 'crosscheck', 'Cross-check: the tree says this already.', 'admin']);
  const log = db.raw.prepare("SELECT * FROM audit_log WHERE action = 'research.crosscheck' AND entity_id = ?").get(String(has));
  assert.deepEqual([log.actor, JSON.parse(log.detail).reason], ['crosscheck', 'the tree says this already']);
  assert.match(S.listEvents(db, 1)[0].text, /3 item\(s\) answered already, 0 plan change/);
  assert.equal(people(db), was, 'the tree is never touched');
  assert.equal(O.unconfirmed(db).length, 0, 'nothing for the owner to confirm');
  assert.deepEqual(crossCheck(db).items, []);
});

test('a relative proposed again with more about them takes the place of the older item; other people and dates do not', () => {
  const tf = (id, person, relative, more = {}) => ({ id, payload: { person, confidence: 'confirmed', change: { relative: { as: 'parent', person: relative } }, ...more } });
  const carl = { given: 'Carl Martin', surname: 'Sample', sex: 'M' };
  const full = { given: 'Carl Martinus', surname: 'Sample', sex: 'M', birthDate: '1850-05-05', birthPlace: 'Milton' };
  assert.ok(covers(tf(2, 'I1', full), tf(1, 'I1', carl)));
  assert.ok(!covers(tf(2, 'I1', carl), tf(1, 'I1', full)), 'a newer one that says less');
  assert.ok(!covers(tf(2, 'I2', full), tf(1, 'I1', carl)), 'of somebody else');
  assert.ok(!covers(tf(2, 'I1', full), tf(1, 'I1', { ...carl, birthDate: '1851' })), 'another date');
  assert.ok(!covers(tf(2, 'I1', { ...full, given: 'Peter' }), tf(1, 'I1', carl)), 'another name');
  assert.ok(!covers(tf(2, 'I1', full, { confidence: 'possible' }), tf(1, 'I1', carl)), 'less sure');
  const fields = (id, f) => ({ id, payload: { person: 'I1', change: { fields: f } } });
  assert.ok(covers(fields(2, { birthDate: '1900-01-02', birthPlace: 'Milton' }), fields(1, { birthDate: '1900-01-02' })));
  assert.ok(!covers(fields(2, { birthDate: '1900-01-03' }), fields(1, { birthDate: '1900-01-02' })));

  assert.ok(!covers(fields(2, { birthDate: '1900-01-03' }), fields(1, {})), 'an empty one stays');

  // the same date made more exact says as much and more; the other way round, or another year, does not
  for (const rough of ['1850', 'about 1850', '1850-05']) {
    assert.ok(covers(tf(2, 'I1', full), tf(1, 'I1', { ...carl, birthDate: rough })), rough);
    assert.ok(!covers(tf(2, 'I1', { ...carl, birthDate: rough }), tf(1, 'I1', full)), `${rough}, newer`);
    assert.ok(covers(fields(2, { birthDate: '1850-05-05' }), fields(1, { birthDate: rough })));
  }
  assert.ok(!covers(tf(2, 'I1', full), tf(1, 'I1', { ...carl, birthDate: 'about 1849' })), 'an estimate a year off is for the owner');
  assert.ok(!covers(tf(2, 'I1', full), tf(1, 'I1', { ...carl, birthDate: 'before 1850' })));
  const wed = (id, marriage, spouse = { given: 'Ada', surname: 'Sample', sex: 'F' }) => ({ id, payload: { person: 'I1', change: { spouse, marriage } } });
  assert.ok(covers(wed(2, { date: '1870-03-02', place: 'Milton' }), wed(1, { date: '1870' })));
  assert.ok(!covers(wed(2, { date: '1870-03-02' }), wed(1, { date: '1870', place: 'Milton' })), 'the place is missing');
  assert.ok(!covers(wed(2, { date: '1870-03-02' }, { given: 'Eva', surname: 'Sample', sex: 'F' }), wed(1, { date: '1870' })));

  const db = stored('cc-again');
  const father = (person) => add(db, 'tree-fix', { person: 'I1', change: { relative: { as: 'parent', person } } }, `Father ${person.given}`);
  const old = father(carl), now = father(full);
  assert.deepEqual(rules(crossCheck(db)), { [old]: 'like-item' });
  assert.deepEqual([S.getProposal(db, old).state, S.getProposal(db, now).state], ['withdrawn', 'open']);
  db.close();
});

test('a suggested lead like one in the plan or on the list is answered; other people or years make it another', () => {
  const db = stored('cc-like');
  const like = lead(db, 'Thomas Hartwell: the will, 1914', { people: ['I1'] });
  const son = lead(db, 'The will of Thomas Hartwell, 1914', { people: ['I2'] });
  const first = lead(db, 'Burial of Edith Hartwell in Hillside'), second = lead(db, 'Edith Hartwell burial, Hillside parish');
  const year = lead(db, 'George Hartwell in the 1911 census', { people: ['I9'] });
  const r = crossCheck(db);
  assert.deepEqual(rules(r), { [like]: 'like-lead', [second]: 'like-item' });
  assert.equal(r.items[0].like.id, 'will');
  assert.equal(r.items[1].like.id, first);
  for (const id of [son, first, year]) assert.equal(state(db, id), 'open');
  assert.equal(sameLead({ title: 'What became of Ada, Ben and Cora North?' }, { title: 'Add the children Ada, Ben and Cora North, born in Hillside, to the tree under their parents' }), false, 'all words of a short title in a long one is not enough');
});

test('in autonomous mode what waited from before goes into the plan, once, and the newest word on a lead counts', () => {
  const db = stored('cc-auto', { mode: 'autonomous' });
  db.setSetting('research.droppedTopics', 'horoscopes');
  S.upsertLead(db, 'a', { id: 'ship', title: 'The ship', state: 'ready' });
  const old = add(db, 'lead-state', { lead: 'will', state: 'done' }), now = add(db, 'lead-state', { lead: 'will', state: 'needs-human' });
  const stale = add(db, 'lead-state', { lead: 'ship', state: 'done' });
  db.raw.prepare("UPDATE proposals SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(stale);
  db.audit('admin', 'research.lead.state', 'lead', 'ship', { state: 'ready' });
  const fresh = lead(db, 'Burial of Edith Hartwell in Hillside', { people: ['I2'] }), twin = lead(db, 'Edith Hartwell burial in Hillside', { people: ['I2'] });
  const nowhere = lead(db, 'The shop in Bristol', { area: 'gone' }), dropped = lead(db, 'Family horoscopes');
  const fix = add(db, 'tree-fix', { person: 'I1', change: { fields: { deathDate: '1914-07-26' } } });
  const r = crossCheck(db);
  assert.deepEqual(rules(r), { [old]: 'overtaken', [now]: 'applied', [stale]: 'overtaken', [fresh]: 'applied', [twin]: 'like-item' });
  assert.deepEqual([state(db, now), state(db, old), state(db, fresh)], ['approved', 'withdrawn', 'approved']);
  assert.deepEqual([S.getLead(db, 'will').state, S.getLead(db, 'ship').state], ['needs-human', 'ready']);
  const made = S.getLead(db, `g1-q${fresh}`);
  assert.deepEqual([made.title, made.state, made.people], ['Burial of Edith Hartwell in Hillside', 'ready', ['I2']]);
  for (const id of [nowhere, dropped, fix]) assert.equal(state(db, id), 'open', 'no area, a dropped topic, or a tree fix: the owner’s');
});

test('a finding check ends when its finding is gone, or when a second reading backs it up with more than the name', () => {
  const db = stored('cc-reading');
  const x = { person: 'I9', finding: 'g1-f2', group: 'g1', missing: ['quote'] };
  const gone = add(db, 'check-finding', { ...x, finding: 'g1-f9' }), nameless = add(db, 'check-finding', { person: 'I9' }), check = add(db, 'check-finding', x);
  assert.deepEqual(rules(crossCheck(db)), { [gone]: 'finding-gone' });
  reading(db, { name: 'George Hartwell' });
  assert.deepEqual(crossCheck(db).items, [], 'the reader was told the name');
  reading(db, { name: 'George Hartwell', date: { iso: '1876-12-12' } });
  assert.deepEqual(crossCheck(db).items, [], 'it differs');
  reading(db, { name: 'Geo. Hartwell', date: { iso: '1875-12-12' } });
  const r = crossCheck(db);
  assert.deepEqual([rules(r), r.items[0].compared], [{ [check]: 'reading-agrees' }, ['date', 'name']]);
  assert.equal(state(db, nameless), 'open');
});

test('a check only for a missing name ends when the finding is about the place or the time', () => {
  const db = stored('cc-context');
  const about = [{ id: 'g2-f1', title: 'The mill, 1922', kind: 'context', date: { iso: '1922' } }, { id: 'g2-f2', title: 'The mill again', kind: 'context', date: { iso: '1922' } }, { id: 'g2-f3', title: 'Worked at the mill', kind: 'fact', date: { iso: '1922' } }]
    .map((f) => ({ ...f, confidence: 'probable', sources: [{ title: 'Local archive', url: 'https://example.org/mill' }] }));
  applyChanges(db, [{ path: 'research/g2.json', bytes: JSON.stringify({ group: 'g2', people: { I9: { findings: about } } }) }], { actor: 'agent:task-2', action: 'research.import' });
  const [name, year, fact] = [['g2-f1', ['name']], ['g2-f2', ['name', 'year']], ['g2-f3', ['name']]].map(([finding, missing]) => add(db, 'check-finding', { person: 'I9', group: 'g2', finding, missing }));
  assert.deepEqual(rules(crossCheck(db)), { [name]: 'no-name-needed' });
  for (const id of [year, fact]) assert.equal(state(db, id), 'open');
  db.close();
});

test('an item put back stays with the owner, and the plan is as it was', () => {
  const db = stored('cc-undo', { mode: 'autonomous' });
  S.setLeadState(db, 'will', 'waiting', { waitUntil: '2030-01-01', note: 'The archive is closed.' });
  const st = add(db, 'lead-state', { lead: 'will', state: 'done' }), nl = lead(db, 'Burial of Edith Hartwell'), used = lead(db, 'The shop in Bristol');
  const same = add(db, 'lead-state', { lead: 'census', state: 'done' });
  crossCheck(db);
  assert.equal(crossChecked(db).length, 4);
  for (const id of [st, nl, same]) undoCrossCheck(db, id, { by: 'admin' });
  const will = S.getLead(db, 'will');
  assert.deepEqual([will.state, will.waitUntil, will.stateNote], ['waiting', '2030-01-01', 'The archive is closed.']);
  assert.ok(!S.getLead(db, `g1-q${nl}`));
  assert.deepEqual([S.getProposal(db, st).state, S.getProposal(db, st).decided_by, S.getProposal(db, st).payload.crosscheck.undone.by], ['open', null, 'admin']);
  assert.deepEqual(crossCheck(db).items, [], 'and is not answered again');
  assert.throws(() => undoCrossCheck(db, st, { by: 'admin' }), /not answered by the cross-check/);
  assert.equal(O.decide(db, nl, true, { by: 'admin' }).state, 'approved', 'the owner answers it');
  assert.ok(S.getLead(db, `g1-q${nl}`));
  // a lead the research has taken since is not pulled from under it
  db.raw.prepare("INSERT INTO research_tasks (lead_id, status) VALUES (?, 'done')").run(`g1-q${used}`);
  assert.throws(() => undoCrossCheck(db, used, { by: 'admin' }), /in the plan instead/);
  assert.equal(state(db, used), 'approved');
});

test('it runs by itself when a round closes and when the planner has answered; a failure never loses the round', async () => {
  const db = stored('cc-round');
  const done = add(db, 'lead-state', { lead: 'census', state: 'done' });
  const r = await O.startRound(db, { max: 1 });
  O.closeRound(db, r.round);
  assert.equal(state(db, done), 'withdrawn');
  const again = add(db, 'lead-state', { lead: 'census', state: 'done' });
  applyPlan(db, r.round, {});
  assert.equal(state(db, again), 'withdrawn');
  const last = add(db, 'lead-state', { lead: 'census', state: 'done' });
  db.raw.exec("CREATE TEMP TRIGGER broken BEFORE UPDATE ON proposals BEGIN SELECT RAISE(ABORT, 'broken'); END");
  applyPlan(db, r.round, {});
  assert.equal(state(db, last), 'open');
  assert.match(S.listEvents(db, 1)[0].text, /cross-check failed: broken/);
});

test('the site and the command line: run it, see what it answered, put one back', async (t) => {
  const file = path.join(tmpdir('cc-site'), 'demo.fkdb');
  const db = stored(null, { file });
  const a = add(db, 'lead-state', { lead: 'census', state: 'done' }), b = lead(db, 'Thomas Hartwell: the will, 1914', { people: ['I1'] });
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();
  const fk = (...args) => execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'bin', 'familykeeper.mjs'), 'research', ...args, '--db', file], { encoding: 'utf8' });
  assert.match(fk('crosscheck', '--dry-run'), /2 item\(s\) would be taken off the queue; 0 left\. Dry run/);
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, code);
  const call = async (p, method = 'GET', body = null) => { const r = await fetch(`${srv.base}/api/admin/research${p}`, { method, headers: { Cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return [r.status, await r.json()]; };
  assert.equal((await call('/crosscheck', 'POST', { dryRun: true }))[1].items.length, 2);
  assert.equal((await call(''))[1].orchestrator.proposals.length, 2);
  assert.equal((await call('/crosscheck', 'POST', {}))[1].items.length, 2);
  const [, d] = await call('');
  assert.deepEqual([d.orchestrator.proposals.length, d.orchestrator.crosschecked.map((p) => p.id).sort()], [0, [a, b].sort()]);
  assert.ok(d.queue.cards.I1, 'with who it is about');
  assert.equal((await call(`/proposals/${b}/reopen`, 'POST', {}))[1].state, 'open');
  assert.equal((await call(`/proposals/${b}/reopen`, 'POST', {}))[0], 409);
  assert.match(fk('crosscheck', '--undo', String(a)), /waits in the queue again/);
  assert.match(fk('crosscheck'), /Nothing in the queue is answered already/);
});

test('two questions that ask the owner the same become one, whose answer counts for both; the other can be put back', () => {
  const db = stored('cc-questions');
  S.upsertArea(db, { id: 'b', kind: 'branch', title: 'The Okafors', question: 'Who?', status: 'active' });
  S.upsertLead(db, 'b', { id: 'ship', title: 'The passenger list of 1890', state: 'ready', priority: 1, people: ['I9'] });
  const ask = (question, lead, more = {}) => add(db, 'question', { question, lead, only: 'pay', ...more }, question);
  const general = ask('Do you have a paid account at the Example Archive?', 'will'), one = ask('Would you pay for the entry of 1903 at the Example Archive?', 'ship');
  const begun = ask('Who is on the picture from Bristol?', 'will', { files: [{ file: 'x.jpg' }] }), other = ask('What was the shop called?', 'will');
  assert.match(tidyBrief(db).text, new RegExp(`"id":${one},"question":"Would you pay`));

  const r = applyPlan(db, null, { sameQuestions: [{ question: one, as: general }, { question: general, as: other }, { question: begun, as: other }, { question: other, as: other }, { question: 9999, as: other }] }, { tidy: true });
  assert.deepEqual(r.sameQuestions, [one]);
  assert.deepEqual(r.rejected.map((x) => x.split(': ')[1]), ['another question was taken into it', 'the owner has begun to answer it', 'it is the same one', 'no such question']);
  assert.equal(state(db, one), 'withdrawn');
  assert.deepEqual(crossChecked(db).map((p) => [p.id, p.payload.crosscheck.rule, p.payload.crosscheck.like.id]), [[one, 'same-question', general]]);
  assert.deepEqual(S.getProposal(db, general).payload.also, [{ id: one, question: 'Would you pay for the entry of 1903 at the Example Archive?', lead: 'ship' }]);

  // the answer reaches the research of both
  O.decide(db, general, true, { by: 'user:1', note: 'Yes, since May.' });
  assert.deepEqual(S.answeredQuestions(db)[0].leads, ['will', 'ship']);

  // put back, it is a question of its own again, and is not taken off a second time
  const db2 = stored('cc-questions-back'), [a, b] = ['Do you have an account there?', 'Would you pay there?'].map((q) => add(db2, 'question', { question: q, lead: 'will' }, q));
  assert.deepEqual(sameQuestions(db2, [{ question: b, as: a }]).done, [b]);
  undoCrossCheck(db2, b, { by: 'admin' });
  assert.deepEqual([state(db2, b), S.getProposal(db2, a).payload.also], ['open', []]);
  assert.match(sameQuestions(db2, [{ question: b, as: a }]).rejected[0], /put it back/);
});

test('the planner sees which pictures a question shows, so that two about one picture become one', () => {
  const db = stored('cc-questions-pictures');
  const finding = (id, title, source) => ({ id, title, kind: 'image', confidence: 'confirmed', images: [{ file: `images/${id}.jpg`, source }], sources: [{ title: 'Example Archive', url: 'https://archive.example/photo/7' }] });
  const group = (g, title, source) => ({ path: `research/${g}.json`, bytes: JSON.stringify({ group: g, people: { I9: { findings: [finding(`${g}-f1`, title, source)] } } }) });
  applyChanges(db, [group('parade', 'The photograph of the parade', 'https://archive.example/photo/7'), group('band', 'A picture of the band, about 1912', 'https://archive.example/photo/7/large')], { actor: 'agent:task-1', action: 'research.import' });
  const said = add(db, 'question', { question: 'Do you know anyone in the picture of the parade?', only: 'knows', shows: ['parade-f1'] }, 'a');
  const older = add(db, 'question', { question: 'Who is in the photograph of the band?', only: 'knows', group: 'band' }, 'b');
  add(db, 'question', { question: 'What was the shop called?', only: 'knows', group: 'band' }, 'c');
  const text = tidyBrief(db).text, of = (id) => JSON.parse(text.split('\n').find((l) => l.startsWith(`{"id":${id},"question"`)));
  assert.deepEqual(of(said).pictures, [{ shows: 'The photograph of the parade', from: ['https://archive.example/photo/7'] }]);
  assert.deepEqual(of(older).pictures, [{ shows: 'A picture of the band, about 1912', from: ['https://archive.example/photo/7/large', 'https://archive.example/photo/7'] }]);
  assert.equal(text.match(/"pictures":/g).length, 2);
  assert.match(text, /two that show the same picture and ask who is in it are one question/);
});

test('what the family can answer from memory is not left out for a question that sends them to an archive', () => {
  const db = stored('cc-questions-easy');
  const [knows, pays] = [['Did Ada ever talk about the shop?', 'knows'], ['Can you write to the Example Archive about the shop?', 'pays']].map(([question, only]) => add(db, 'question', { question, only, lead: 'will' }, question));
  assert.match(tidyBrief(db).text, /"question":"Did Ada ever talk about the shop\?","only":"knows"/);
  assert.match(sameQuestions(db, [{ question: knows, as: pays }]).rejected[0], /keep this one/);
  assert.deepEqual(sameQuestions(db, [{ question: pays, as: knows }]).done, [pays]);
});

test('a session that read the tools before an update gives the same questions as leads to merge', async () => {
  const db = stored('cc-questions-old');
  const [a, b] = ['Do you have an account there?', 'Would you pay there?'].map((q) => add(db, 'question', { question: q, lead: 'will' }, q));
  assert.match((await callTool(db, 'plan_round', { tidy: true })).text, /no sameQuestions[^\n]*merges/);
  const { text } = await callTool(db, 'propose_plan', { tidy: true, merges: [{ lead: String(b), into: `#${a}` }, { lead: 'nope', into: 'will' }] });
  assert.match(text, /1 question\(s\) taken off the owner's list/);
  assert.match(text, /merge nope into will: no lead nope/);
  assert.deepEqual([state(db, a), state(db, b)], ['open', 'withdrawn']);
});

test('tree fixes about the same thing are one item, and approving one takes off those with nothing more in them', () => {
  const child = (id, person, more = {}) => ({ id, payload: { person: 'I1', confidence: 'confirmed', change: { relative: { as: 'child', person: { given: 'Peter', surname: 'Hartwell', sex: 'M', ...person } } }, ...more } });
  assert.deepEqual(repeats([child(1, { birthDate: 'about 1866' }), child(2, { birthDate: '1865-12-30', birthPlace: 'Hillside' }), child(3, { given: 'Anna', sex: 'F' })]), [[2, 1]], 'the fullest first');
  assert.deepEqual(repeats([child(1, { birthDate: '1866-02-01' }), child(2, { birthDate: '1869-05-01' })]), [], 'a brother given the name of one who had died');
  const f = (id, fields) => ({ id, payload: { person: 'I1', confidence: 'probable', change: { fields } } });
  assert.deepEqual(repeats([f(1, { deathDate: 'about 1915' }), f(2, { deathDate: '1914-07-27' }), f(3, { occupation: 'Smith' }), f(4, { occupation: 'Baker' })]), [[2, 1]], 'two occupations are two claims');

  const db = stored('cc-repeats');
  const fix = (person, confidence) => add(db, 'tree-fix', { person: 'I9', confidence, change: { relative: { as: 'child', person }, family: 'new' } }, `Child ${person.birthDate}`);
  const peter = { given: 'Osbert', surname: 'Hartwell', sex: 'M' };
  const rough = fix({ ...peter, birthDate: 'about 1906' }, 'confirmed'), exact = fix({ ...peter, birthDate: '1905-12-30' }, 'probable'), more = fix({ ...peter, birthDate: 'about 1906', deathDate: '1950' }, 'possible');
  assert.deepEqual(crossCheck(db).items, [], 'the rules leave all three: which is right is for the owner');
  const t = JSON.parse(treeJson(db).json), { views } = queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, proposals: S.listProposals(db, 'open') });
  assert.deepEqual([views[more].repeats.sort(), views[rough].repeatOf, views[exact].repeatOf], [[rough, exact].sort(), more, more]);
  const done = O.decide(db, exact, true, { by: 'admin', family: 'new' });
  assert.ok(done.applied);
  assert.deepEqual([rough, more].map((id) => state(db, id)), ['withdrawn', 'open'], 'the one that knows a death date stays');
  undoCrossCheck(db, rough, { by: 'admin' });
  assert.equal(state(db, rough), 'open');
});
