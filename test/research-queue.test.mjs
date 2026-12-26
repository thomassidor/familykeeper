// The needs-you queue: what each item is about (core/research/queue.mjs), and what the owner's answers do
// besides being recorded. On the demo family, with made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { fieldsOf } from '../core/person-fields.mjs';
import { revert } from '../core/revert.mjs';
import { queueViews, certaintyOf } from '../core/research/queue.mjs';
import { callTool } from '../core/research/tools.mjs';
import { planBrief } from '../core/research/review.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const FINDINGS = {
  I1: [{ id: 'g1-f1', title: 'Burial of Thomas Hartwell', kind: 'event', eventType: 'burial', confidence: 'confirmed', date: { raw: '30 July 1914', iso: '1914-07-30' }, quote: 'd. 26th inst.',
    images: [{ file: 'images/g1/burial.jpg', caption: 'Burial register' }, { file: 'images/g1/gone.jpg' }], unverifiedSources: ['https://example.org/x'], sources: [{ title: 'Burials', url: 'https://example.org/212', accessed: '2026-01-01' }] }],
  I9: [{ id: 'g1-f2', title: 'Baptism of George Hartwell', kind: 'event', eventType: 'baptism', confidence: 'confirmed', date: { raw: '12 December 1875', iso: '1875-12-12' }, sources: [{ title: 'Baptisms', url: 'https://example.org/301' }] }],
};
function stored(name, file = path.join(tmpdir(name), 'demo.fkdb')) {
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  applyChanges(db, [
    { path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', summary: 'Found the burial.', people: Object.fromEntries(Object.entries(FINDINGS).map(([id, findings]) => [id, { findings }])) }) },
    { path: 'research/images/g1/burial.jpg', bytes: Buffer.from('jpg') },
  ], { actor: 'agent:task-1', action: 'research.import' });
  return db;
}
const tree = (db) => JSON.parse(treeJson(db).json);
/** The tree without its research and its build facts: what an answer must not touch. */
const family = (db) => { const t = tree(db); return JSON.stringify([Object.entries(t.people).map(([id, { research, ...p }]) => [id, p]), t.families]); };
const add = (db, kind, payload, title = 'An agent’s working title') => S.addProposal(db, { kind, title, payload });
const look = (db, extra = []) => { const t = tree(db); return queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: t.merged || {}, proposals: [...S.listProposals(db, 'open'), ...extra] }); };
const finding = (db, id) => Object.values(dbVfs(db).json('research/g1.json').people).flatMap((p) => p.findings).find((f) => f.id === id);

test('an item shows who it is about, the record, and the tree next to it, however its text was written', () => {
  const db = stored('queue-views');
  const fix = add(db, 'tree-fix', { person: 'I1', finding: 'g1-f1', group: 'g1', conflict: 'tree.json I1 has 28 JUL', change: { fields: { deathDate: '1914-07-26', occupation: fieldsOf(tree(db).people.I1).occupation } } });
  const wed = add(db, 'tree-fix', { person: 'I8', change: { spouse: { given: 'Edwin', surname: 'Pascoe', sex: 'M', birthDate: 'about 1867', deathDate: '1899-02-03' }, marriage: { date: '1896-09-12', place: 'Bristol' } } });
  const old = add(db, 'tree-fix', { people: ['I1', 'nobody'] }, 'Two records for one man');
  const lost = add(db, 'check-finding', { person: 'I9', finding: 'g1-f9', group: '../secrets' });
  const { views, cards } = look(db);

  assert.deepEqual(cards.I1.name, 'Thomas Hartwell');
  assert.equal(cards.I1.died, 1914);
  assert.ok(cards.I1.partners[0].married && cards.I1.children.includes('George'));
  assert.ok(cards.I9.parents.includes('Thomas Hartwell'));
  assert.equal(cards.nobody, undefined);

  assert.deepEqual([views[wed].change.spouse.born.year, views[wed].change.spouse.died.iso], [1867, '1899-02-03']);
  const v = views[fix];
  const date = v.change.fields.find((x) => x.field === 'deathDate');
  assert.deepEqual([date.from.iso, date.to.iso, date.same], ['1914-07-28', '1914-07-26', false]);
  assert.equal(v.change.fields.find((x) => x.field === 'occupation').same, true);
  assert.equal(v.change.same, false);
  assert.equal(v.finding.quote, 'd. 26th inst.');
  assert.equal(v.finding.notOpened, true);
  assert.deepEqual(v.finding.images.map((x) => x.local), ['research/images/g1/burial.jpg'], 'a picture that is not stored is left out');

  assert.deepEqual([views[wed].change.spouse.name, views[wed].change.spouse.same, views[wed].change.families], ['Edwin Pascoe', false, []]);
  assert.deepEqual([views[wed].change.marriage.from, views[wed].change.marriage.to.date.iso], [null, '1896-09-12']);
  assert.deepEqual([views[old].people, views[old].change, views[old].finding], [['I1', 'nobody'], null, null]);
  assert.equal(views[lost].finding, null, 'a group name is never a path');
});

test('a new partner for the only parent of children asks whose they are; a fix the tree has already says so', () => {
  const db = stored('queue-family');
  const t = tree(db);
  const [fid, f] = Object.entries(t.families).find(([, x]) => x.husband && x.wife && x.children?.length);
  const already = add(db, 'tree-fix', { person: f.husband, change: { spouse: f.wife } });
  const second = add(db, 'tree-fix', { person: f.husband, change: { spouse: { given: 'Ada', surname: 'North', sex: 'F' } } });
  const v = look(db).views;
  assert.equal(v[already].change.same, true);
  assert.deepEqual(v[second].change.families, [], 'both parents are known');
  delete f.wife;
  const alone = queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, proposals: S.listProposals(db, 'open') }).views[second];
  assert.deepEqual(alone.change.families.map((x) => [x.id, x.children.length]), [[fid, f.children.length]]);
});

test('a finding the owner calls wrong is marked as wrong, and the family tree stays as it was', () => {
  const db = stored('queue-wrong');
  const was = family(db);
  const x = { person: 'I9', finding: 'g1-f2', group: 'g1' };
  O.decide(db, add(db, 'check-finding', x), true, { by: 'admin' });
  assert.equal(finding(db, 'g1-f2').rejected, undefined, 'right: nothing to mark');
  const r = O.decide(db, add(db, 'check-finding', x), false, { by: 'admin' });
  assert.match(r.hint, /marked as wrong/);
  assert.equal(finding(db, 'g1-f2').rejected.by, 'admin');
  assert.ok(tree(db).people.I9.research.findings.find((f) => f.id === 'g1-f2').rejected, 'the person page knows');
  assert.equal(finding(db, 'g1-f1').rejected, undefined, 'only that one');
  assert.equal(family(db), was);
  // one whose finding is gone is only recorded
  assert.equal(O.decide(db, add(db, 'check-finding', { ...x, finding: 'gone' }), false, { by: 'admin' }).state, 'rejected');
});

test('an agent’s answer has no effect until the owner confirms it, or takes the decision back', () => {
  const db = stored('queue-agent');
  const x = { person: 'I9', finding: 'g1-f2', group: 'g1' };
  const a = add(db, 'check-finding', x), b = add(db, 'check-finding', x);
  for (const id of [a, b]) O.decide(db, id, false, { by: 'agent:reviewer', note: 'Another George.' });
  assert.equal(finding(db, 'g1-f2').rejected, undefined);
  assert.throws(() => O.reopenDecision(db, a, { by: 'agent:reviewer' }), /Only the owner/);
  O.reopenDecision(db, a, { by: 'admin' });
  assert.deepEqual([S.getProposal(db, a).state, S.getProposal(db, a).decided_by, S.getProposal(db, a).payload.reopened.decidedBy], ['open', null, 'agent:reviewer']);
  assert.throws(() => O.reopenDecision(db, a, { by: 'admin' }), /not an agent's decision/);
  O.confirmDecision(db, b, { by: 'admin' });
  assert.equal(finding(db, 'g1-f2').rejected.by, 'admin');

  S.upsertSource(db, { id: 'site', name: 'Site', domains: ['example.org'], state: 'new' });
  O.decide(db, add(db, 'source-review', { source: 'site' }), false, { by: 'autonomous' });
  assert.notEqual(S.getSource(db, 'site').access, 'forbidden');

  // a fix an agent applied: the change with the values from before; it is undone in the change log, not here
  const c = add(db, 'tree-fix', { person: 'I1', change: { fields: { deathDate: '1914-07-26' } } });
  O.decide(db, c, true, { by: 'agent:reviewer' });
  const seen = () => look(db, O.unconfirmed(db)).views[c].changed;
  assert.deepEqual([seen().fields.map((f) => [f.field, f.from.iso, f.to.iso]), seen().undone], [[['deathDate', '1914-07-28', '1914-07-26']], false]);
  assert.throws(() => O.reopenDecision(db, c, { by: 'admin' }), /change log/);
  const row = db.raw.prepare("SELECT id FROM audit_log WHERE action = 'person.update' ORDER BY id DESC LIMIT 1").get();
  revert(db, row.id, { actor: 'admin', role: 'admin' });
  assert.equal(seen().undone, true);
});

test('a website the owner says no to is off limits; one they allow is no longer new', () => {
  const db = stored('queue-source');
  for (const id of ['good', 'bad']) S.upsertSource(db, { id, name: id, url: `https://${id}.example.org/`, domains: [`${id}.example.org`], state: 'new', policy: { perTask: 3 } });
  O.decide(db, add(db, 'source-review', { source: 'good' }), true, { by: 'admin' });
  O.decide(db, add(db, 'source-review', { source: 'bad' }), false, { by: 'admin' });
  assert.equal(S.getSource(db, 'good').state, 'ok');
  assert.equal(S.getSource(db, 'bad').access, 'forbidden');
  assert.equal(S.getSource(db, 'bad').policy.perTask, 3, 'its limits are kept');
});

test('what the owner writes reaches the next brief and the planner, and is not asked again', async () => {
  const db = stored('queue-answer');
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'The Hartwells', question: 'Who?', status: 'active', people: ['I1'] });
  S.upsertArea(db, { id: 'b', kind: 'branch', title: 'The Vargas', question: 'Who?', status: 'active', people: ['I3'] });
  S.upsertLead(db, 'a', { id: 'will', title: 'The will of Thomas Hartwell', state: 'ready', priority: 1, people: ['I1'] });
  S.upsertLead(db, 'b', { id: 'varga', title: 'The baptism of Ferenc Varga', state: 'ready', priority: 2, people: ['I3'] });
  const ask = (question, lead) => add(db, 'question', { question, lead }, question);
  O.decide(db, ask('Who kept the diary of Thomas Hartwell?', 'will'), true, { by: 'admin', note: 'My aunt has it.\nIt starts in 1880.' });
  O.decide(db, ask('Is there a photograph of the shop?', null), false, { by: 'admin' });
  O.decide(db, ask('Did the family own land in Szeged?', 'varga'), true, { by: 'agent:x', note: 'An agent wrote this.' });
  S.setLeadFields(db, 'will', { ownerNote: 'I ordered a copy.', ownerNoteAt: '2026-01-02' });

  const brief = (id) => O.writeBrief(db, { taskId: 1, lead: S.getLead(db, id), group: `g-${id}` });
  assert.match(brief('will'), /What the owner told us[\s\S]*I ordered a copy\.[\s\S]*Who kept the diary[\s\S]*My aunt has it\. It starts in 1880\./);
  assert.doesNotMatch(brief('varga'), /What the owner told us/, 'not in another area, and never an agent’s words');

  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  assert.equal(r.tasks[0].lead, 'will');
  assert.match(planBrief(db, r.round).text, /owner answered[\s\S]*My aunt has it/);
  const open = () => S.listProposals(db, 'open').filter((p) => p.kind === 'question').length;
  const say = async (question, more = {}) => { return (await callTool(db, 'ask_owner', { task_id: id, question, only: 'knows', ...more })).text; };
  assert.match(await say('Who kept Thomas Hartwell’s diary?'), /Not asked[\s\S]*My aunt has it/);
  assert.match(await say('Is there any photograph of the shop?'), /cannot help/);
  assert.equal(open(), 0);
  assert.match(await say('Who kept the second diary of Thomas Hartwell?', { different: true }), /Asked/);
  assert.equal(open(), 1);
});

test('the site: the queue comes with its cards, a lead goes back with the owner’s words, an agent’s decision goes back to the queue', async (t) => {
  const file = path.join(tmpdir('queue-site'), 'demo.fkdb');
  const db = stored(null, file);
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'The Hartwells', question: 'Who?', status: 'active', people: ['I1'] });
  S.upsertLead(db, 'a', { id: 'will', title: 'The will', state: 'needs-human', priority: 1, people: ['I2'] });
  const back = add(db, 'check-finding', { person: 'I9', finding: 'g1-f2', group: 'g1' });
  O.decide(db, back, false, { by: 'agent:reviewer' });
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, code);
  const call = async (p, method = 'GET', body = null) => { const r = await fetch(`${srv.base}/api/admin/research${p}`, { method, headers: { Cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return [r.status, await r.json()]; };
  const [status, d] = await call('');
  assert.equal(status, 200);
  assert.ok(d.queue.cards.I2, 'the people of a lead that needs the owner');
  assert.equal(d.queue.views[back].finding.id, 'g1-f2');
  assert.equal((await call(`/proposals/${back}/reopen`, 'POST', {}))[1].state, 'open');
  assert.equal((await call(`/proposals/${back}/reopen`, 'POST', {}))[0], 409);
  const [, lead] = await call('/leads/will', 'PUT', { state: 'ready', answer: '  The copy came. ' });
  assert.deepEqual([lead.state, lead.ownerNote], ['ready', 'The copy came.']);
});

test('the limits on Admin → Research runs are saved together, or not at all, and each change is in the log', async (t) => {
  const file = path.join(tmpdir('queue-limits'), 'demo.fkdb');
  const db = stored('queue-limits', file);
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  const { code } = await auth.addUser({ name: 'Owner', role: 'admin' });
  const { code: viewer } = await auth.addUser({ name: 'Viewer', role: 'viewer' });
  db.close();
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, code);
  const put = async (body, cookie = Cookie) => { const r = await fetch(`${srv.base}/api/admin/research/budget`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json().catch(() => null)]; };
  const now = async () => (await (await fetch(`${srv.base}/api/admin/research`, { headers: { Cookie } })).json()).orchestrator;

  const [status, budget] = await put({ requestsPerDay: 1500, requestsPerRound: 300 });
  assert.deepEqual([status, budget.requestsPerDay, budget.requestsPerRound], [200, 1500, 300]);
  assert.deepEqual([(await now()).budget.requestsPerDay, (await now()).requests.limit], [1500, 1500], 'the next round goes by it');
  for (const bad of [{ requestsPerRound: 0 }, { requestsPerRound: 2.5 }, { tasksPerRound: 'many' }, { requestsPerDay: 1e9 }, { mode: 5 }]) assert.equal((await put({ requestsPerDay: 900, ...bad }))[0], 400, JSON.stringify(bad));
  assert.equal((await now()).budget.requestsPerDay, 1500, 'nothing of a refused change is saved');
  assert.equal((await put({ requestsPerDay: 5 }, await signIn(srv.base, viewer)))[0], 403);

  const log = openDb(file);
  t.after(() => log.close());
  assert.deepEqual(log.raw.prepare("SELECT entity_id FROM audit_log WHERE entity_id LIKE 'research.budget%'").all().map((x) => x.entity_id), ['research.budget.requestsPerDay'], 'a value that stays the same is no change');
});

test('one verdict on how certain an item is, and what speaks for and against it', () => {
  const f = { confidence: 'confirmed', images: [{}], sources: [{ url: 'https://a' }, { url: 'https://a' }, { url: 'https://b' }] };
  const codes = (c) => c.checks.map((x) => `${x.sign}${x.code}`);
  const agrees = { agree: true, compared: ['date', 'name'] }, differs = { agree: false, differs: ['the year'] };

  let c = certaintyOf(f, {}, agrees);
  assert.deepEqual([c.level, codes(c)], ['sure', ['+reading-agrees', '-sources']]);
  assert.deepEqual([c.checks[0].what, c.checks[1].n], [['date', 'name'], 2], 'a source named twice is one');
  assert.deepEqual(codes(certaintyOf(f, {}, { agree: true, compared: [] })), ['-reading-silent', '-sources'], 'agreeing on nothing is no support');
  assert.deepEqual(codes(certaintyOf(f)), ['-no-reading', '-sources']);
  assert.deepEqual(codes(certaintyOf({ ...f, images: [] })), ['-no-image', '-sources']);

  // a check that found something wrong goes before the researcher's rating, which is still told
  c = certaintyOf(f, {}, differs);
  assert.deepEqual([c.level, c.claimed, codes(c)[0]], ['doubt', 'sure', '!reading-differs']);
  assert.equal(codes(certaintyOf(f, {}, { agree: false, unreadable: true }))[0], '!reading-missing');
  assert.equal(certaintyOf(f, { missing: ['name'] }).level, 'doubt');
  assert.equal(certaintyOf(f, { missing: ['name'] }, agrees).level, 'sure', 'a scan the page check could not read, read by a second reader');
  const opinion = (reasons, records, part = 'birthDate') => ({ opinion: { parts: [{ part, reasons, records }] } });
  assert.deepEqual([certaintyOf(f, opinion(['conflict'], 2), agrees).level, codes(certaintyOf(f, opinion([], 2), agrees))], ['doubt', ['+reading-agrees', '+records']]);
  assert.deepEqual(codes(certaintyOf(f, opinion(['family'], 0, 'relative'), agrees)), ['+reading-agrees', '-sources'], 'the rules count no records for a relative');

  assert.deepEqual(codes(certaintyOf(f, opinion(['reading-silent'], 1), agrees)), ['-reading-partly', '-records'], 'the same record, but not the value for the tree');
  c = certaintyOf(f, opinion(['reading-differs'], 1), agrees);
  assert.deepEqual([c.level, codes(c)], ['doubt', ['!reading-differs', '-records']]);

  // weak sources are said, and do not make a doubt of what was called unsure
  c = certaintyOf({ confidence: 'possible', secondaryOnly: true, notOpened: true });
  assert.deepEqual([c.level, codes(c)], ['unsure', ['!trees-only', '!not-opened', '-no-image']]);
  assert.equal(certaintyOf(null, {}), null, 'nothing to go by');

  // on the queue: from the stored second reading, the latest one
  const db = stored('queue-certainty');
  const fix = add(db, 'tree-fix', { person: 'I1', finding: 'g1-f1', group: 'g1', change: { fields: { deathDate: '1914-07-26' } } });
  const lead = add(db, 'question', { question: 'Who?' });
  const read = (r) => db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, result, created_at) VALUES (1, 'g1', 'g1-f1', 'I1', 'x', 'done', ?, '')").run(JSON.stringify(r));
  read(differs);
  assert.equal(look(db).views[fix].certainty.level, 'doubt');
  read(agrees);
  assert.equal(look(db).views[fix].certainty.level, 'sure');
  assert.equal(look(db).views[lead].certainty, undefined, 'a question has none');
});

test('a child whose other parent is not said, and somebody like one in the tree, are approved together with the answer', async () => {
  const db = stored('queue-asks'), t0 = tree(db);
  const [id, f] = Object.entries(t0.people).map(([x, p]) => [x, t0.families[p.spouseIn?.[0]], p]).find(([, f, p]) => p.spouseIn?.length === 1 && f?.husband && f.wife && f.children?.length);
  const child = (given, more = {}) => add(db, 'tree-fix', { person: id, confidence: 'confirmed', change: { relative: { as: 'child', person: { given, surname: 'Quill', sex: 'F' } }, ...more } });
  const namesake = fieldsOf(t0.people[f.husband === id ? f.wife : f.husband]);
  const one = child('Ada'), two = child('Bea'), apart = child('Cleo', { family: 'new' }), wrong = child('Dora'), silent = child('Edna'), third = child('Fay'), fourth = child('Gwen'), last = child('Hope');
  const like = add(db, 'tree-fix', { person: id, confidence: 'confirmed', change: { family: f.id, relative: { as: 'child', person: { given: namesake.given, surname: namesake.surname, sex: 'F' } } } });
  const { views } = look(db), item = (x, more = {}) => ({ id: x, stamp: views[x].stamp, ...more });
  assert.deepEqual([one, apart, like].map((x) => views[x].asks), [['family'], ['family'], ['alike']]);
  const r = await O.decideTogether(db, [item(one, { family: f.id }), item(two, { family: f.id }), item(wrong, { family: 'F999' }), item(silent), item(apart, { family: 'new' }), item(third, { family: f.id }), item(fourth, { family: 'new' }), item(like)], { by: 'user:1' });
  assert.deepEqual(r.done.map((x) => x.id), [one, two, apart, third], 'the second child too, though the first is in the family by then');
  assert.deepEqual(r.left.map((x) => [x.id, x.why]), [wrong, silent, fourth, like].map((x) => [x, 'it asks something first']), 'a second one outside the tree may belong with the first');
  const now = tree(db), called = (fam) => fam.children.map((c) => now.people[c].name.given);
  assert.ok(called(now.families[f.id]).includes('Ada') && called(now.families[f.id]).includes('Bea') && !called(now.families[f.id]).includes('Cleo'));
  assert.equal((await O.decideTogether(db, [item(like, { other: true })], { by: 'user:1' })).done.length, 1);
  const cleo = look(db).views[fourth].change.families.find((x) => !x.partner);
  assert.equal((await O.decideTogether(db, [item(fourth, { family: cleo.id }), item(last, { family: 'other' })], { by: 'user:1' })).done.length, 2);
  const then = tree(db), solo = then.people[id].spouseIn.map((x) => then.families[x]).filter((x) => !(x.husband && x.wife)).map((x) => x.children.length);
  assert.deepEqual(solo.sort(), [1, 2], 'one with the first, one in a family of her own');
});

test('the owner approves the tree fixes they ticked together; what would do something else by then stays', async (t) => {
  const file = path.join(tmpdir('queue-together'), 'demo.fkdb');
  const db = stored('queue-together', file);
  const idle = Object.values(tree(db).people).filter((p) => !fieldsOf(p).occupation), a = idle.find((p) => !p.childOf?.length).id;
  const [b, c] = idle.map((p) => p.id).filter((id) => id !== a);
  const fix = (person, change, confidence = 'confirmed') => add(db, 'tree-fix', { person, change, ...(confidence ? { confidence } : {}) });
  const parent = (given, sex) => ({ relative: { as: 'parent', person: { given, surname: 'Quill', sex } } });
  const father = fix(a, parent('Aron', 'M')), mother = fix(a, parent('Berta', 'F')), other = fix(a, parent('Caspar', 'M'));
  const job = fix(b, { fields: { occupation: 'Baker' } }), job2 = fix(b, { fields: { occupation: 'Miller' } }, 'probable');
  const story = fix(b, { fields: { story: 'A life.' } }), unrated = fix(b, { fields: { nickname: 'Bo' } }, null), later = fix(c, { fields: { occupation: 'Smith' } });
  const all = [father, mother, other, job, job2, story, unrated, later], { views } = look(db);
  assert.deepEqual(all.filter((id) => views[id].stamp), [father, mother, other, job, job2, later], 'a text to read, and one without a rating, are answered one at a time');

  const items = [father, mother, other, job, job2, story].map((id) => ({ id, stamp: views[id].stamp || 'x' }));
  await assert.rejects(O.decideTogether(db, items, { by: 'agent:claude-code' }), /Only the owner/);
  let turns = 0;
  const others = setInterval(() => turns++, 0), r = await O.decideTogether(db, [...items, { id: 99999, stamp: 'x' }], { by: 'user:1' });
  clearInterval(others);
  assert.ok(turns >= 2, `the site answers others between two corrections (${turns})`);
  assert.deepEqual(r.done.map((x) => x.id), [father, mother, job], 'both parents, but not a second father, nor another occupation than the page showed');
  assert.deepEqual(r.left.map((x) => x.id), [other, job2, story, 99999]);
  const now = tree(db), f = now.families[now.people[a].childOf[0]];
  assert.deepEqual([now.people[f.husband].name.given, now.people[f.wife].name.given, fieldsOf(now.people[b]).occupation], ['Aron', 'Berta', 'Baker']);
  assert.deepEqual([S.getProposal(db, father).decided_by, S.getProposal(db, job2).state], ['user:1', 'open']);

  // over the site, with the stamp the page gets
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, code);
  const post = (body, headers = { Cookie }) => fetch(`${srv.base}/api/admin/research/together`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({ items: [{ id: later, stamp: 'x' }] }, {})).status, 401);
  assert.equal((await post({ items: [{ id: later }] })).status, 400, 'never without what the page showed');
  const page = await (await fetch(`${srv.base}/api/admin/research`, { headers: { Cookie } })).json();
  const sent = await (await post({ items: [{ id: later, stamp: page.queue.views[later].stamp }] })).json();
  assert.deepEqual([sent.done.map((x) => x.id), sent.left], [[later], []]);
});
