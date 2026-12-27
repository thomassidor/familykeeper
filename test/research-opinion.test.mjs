// The opinion of plain rules on each tree fix (core/research/opinion.mjs): it is stored and shown, and decides
// nothing. On the demo family, with made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree } from '../core/tree-store.mjs';
import { updatePerson } from '../core/tree-edit.mjs';
import { applyChanges } from '../core/imports.mjs';
import { refreshOpinions, opinionReport, reportText, dateValue, datesApart } from '../core/research/opinion.mjs';
import { compareReading, queueReadings, recordReading } from '../core/research/review.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const src = (n, title = 'A record') => [{ title, url: `https://example.org/${n}` }];
// George Hartwell (I9), born 24 November 1875: the tree is made to say only 1875
const BORN = '1875-11-24';
const SCAN = { id: 'g1-f1', title: 'Baptism of George Hartwell', kind: 'event', eventType: 'baptism', confidence: 'confirmed', date: { raw: '12 December 1875', iso: '1875-12-12' }, place: 'Hillside', sources: src(301), change: { fields: { birthDate: BORN } } };
const INDEX = { id: 'g1-f2', title: 'Birth of George Hartwell in an index', kind: 'event', eventType: 'birth', confidence: 'confirmed', date: { raw: '24 November 1875', iso: BORN }, sources: src(302) };
const CENSUS = { id: 'g1-f3', title: '1921 census: George Hartwell, station master, born 24 November 1875', kind: 'event', eventType: 'census', confidence: 'probable', date: { raw: '1921', iso: '1921' }, sources: src(303) };
const ENTRY = { found: true, name: 'George Hartwell', event: 'birth and baptism', date: { raw: '24 Nov. 1875', iso: BORN }, otherDates: [{ what: 'baptism', iso: '1875-12-12' }] };

const put = (db, group, findings, person = 'I9') => applyChanges(db, [{ path: `research/${group}.json`, bytes: JSON.stringify({ group, people: { [person]: { findings } } }) }], { actor: 'agent:task-1', action: 'research.import' });
function stored(name, findings = [SCAN, INDEX, CENSUS], { birth = '1875', file = path.join(tmpdir(name), 'demo.fkdb') } = {}) {
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  changeTree(db, 'cli', (ed) => updatePerson(ed, 'I9', { birthDate: birth }));
  put(db, 'g1', findings);
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas']) db.raw.exec(`DELETE FROM ${t}`);
  return db;
}
const fix = (db, change = { fields: { birthDate: BORN } }, more = {}) => S.addProposal(db, { kind: 'tree-fix', title: 'A fix', payload: { person: 'I9', finding: 'g1-f1', group: 'g1', change, ...more } });
const reading = (db, r = ENTRY, finding = 'g1-f1') => db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, reading, result, created_at, read_at) VALUES (1, 'g1', ?, 'I9', 'x.jpg', 'done', ?, '{}', '2026-01-01', '2026-01-01')").run(finding, JSON.stringify(r));
const opinion = (db, id) => { refreshOpinions(db, { strict: true }); return S.getProposal(db, id).payload.opinion; };
const people = (db) => { const t = JSON.parse(treeJson(db).json); return JSON.stringify([Object.values(t.people).map(({ research, ...p }) => p), t.families]); };
/** The reasons on the birth date for these findings and this reading. */
function reasons(name, findings, { read = ENTRY, birth, value = BORN, before = () => {} } = {}) {
  const db = stored(name, findings, { birth });
  if (read) reading(db, read);
  before(db);
  const o = opinion(db, fix(db, { fields: { birthDate: value } }));
  db.close();
  assert.equal(o.sure, o.parts[0].reasons.length === 0);
  return o.parts[0].reasons;
}

test('two separate records, a second reading and nothing against it: certain, and nothing is decided', () => {
  const db = stored('op-sure');
  reading(db);
  const was = people(db), id = fix(db);
  const o = opinion(db, id);
  o.parts[0].findings.sort();
  assert.deepEqual([o.sure, o.parts], [true, [{ part: 'birthDate', to: BORN, sure: true, reasons: [], records: 2, findings: ['g1-f1', 'g1-f2', 'g1-f3'], readings: [1] }]]);
  assert.equal(S.getProposal(db, id).state, 'open');
  assert.equal(people(db), was, 'the tree is as it was');
  assert.equal(refreshOpinions(db), 0, 'the same opinion is not written again');
  db.close();
});

test('each thing that is missing is a reason', () => {
  const r = (name, findings, more) => reasons(`op-${name}`, findings, more);
  assert.deepEqual(r('one', [SCAN, INDEX]), ['one-record'], 'a scan and an index of one birth are one record');
  assert.deepEqual(r('page', [SCAN, { ...CENSUS, sources: src(301) }]), ['one-record'], 'so are two findings from one page');
  assert.deepEqual(r('weak', [SCAN, { ...CENSUS, confidence: 'possible' }]), ['one-record']);
  assert.deepEqual(r('unopened', [SCAN, { ...CENSUS, unverifiedSources: ['https://example.org/303'] }]), ['one-record']);
  assert.deepEqual(r('rejected', [SCAN, { ...CENSUS, rejected: { at: '2026-01-01' } }]), ['one-record']);
  assert.deepEqual(r('doubted', [SCAN, INDEX, CENSUS], { before: (db) => S.addProposal(db, { kind: 'check-finding', title: 'Check', payload: { person: 'I9', finding: 'g1-f3' } }) }), ['one-record']);
  assert.deepEqual(r('conflict', [SCAN, CENSUS, { ...CENSUS, id: 'g1-f4', title: '1901 census: George, born 3 May 1874', confidence: 'possible', sources: src(304) }]), ['conflict'], 'a weak finding is enough to doubt');
  assert.deepEqual(r('order', [{ ...SCAN, date: { iso: '1875-11-01' } }, CENSUS]), ['conflict'], 'baptised before the birth');
  assert.deepEqual(r('noread', [SCAN, CENSUS], { read: null }), ['no-reading']);
  assert.deepEqual(r('silent', [SCAN, CENSUS], { read: { found: true, name: 'George Hartwell', event: 'baptism', date: { iso: '1875-12-12' } } }), ['reading-silent']);
  assert.deepEqual(r('differs', [SCAN, CENSUS], { read: { ...ENTRY, event: 'birth', date: { iso: '1875-11-21' } } }), ['reading-differs']);
  assert.deepEqual(r('notfound', [SCAN, CENSUS], { read: { found: false } }), ['reading-differs']);
  assert.deepEqual(r('someone', [SCAN, CENSUS], { read: { ...ENTRY, name: 'Ulla Testdatter' } }), ['reading-differs']);
});

test('only an empty field, or the same date made more precise', () => {
  const all = [SCAN, CENSUS];
  assert.deepEqual(reasons('op-empty', all, { birth: '' }), []);
  assert.deepEqual(reasons('op-about', all, { birth: 'about 1875' }), []);
  assert.deepEqual(reasons('op-month', all, { birth: '1875-11' }), []);
  assert.deepEqual(reasons('op-other', all, { birth: '1874' }), ['replaces']);
  assert.deepEqual(reasons('op-day', all, { birth: '1875-11-23' }), ['replaces']);
  assert.deepEqual(reasons('op-before', all, { birth: 'before 1875' }), ['replaces']);
});

test('never for a partner, a marriage or someone who may be living', () => {
  const db = stored('op-never');
  reading(db);
  const o = opinion(db, fix(db, { fields: { birthDate: BORN }, spouse: { given: 'Ada', surname: 'North', sex: 'F' }, marriage: { date: '1900' } }));
  assert.deepEqual([o.sure, o.parts.map((x) => [x.part, x.reasons])], [false, [['birthDate', []], ['spouse', ['family']], ['marriage', ['family']]]]);
  changeTree(db, 'cli', (ed) => updatePerson(ed, 'I9', { deathDate: '', deathPlace: '', deceased: false }));
  assert.deepEqual(opinion(db, fix(db)).parts[0].reasons, ['living']);
  db.close();
});

test('what a relative, or another person in a title, is said to be born is not theirs', () => {
  const son = { ...CENSUS, id: 'g1-f5', kind: 'relative', eventType: null, title: 'His son Fred, born 24 November 1875', relative: { name: 'Fred Hartwell', relation: 'son' }, sources: src(305) };
  assert.deepEqual(reasons('op-son', [SCAN, son]), ['one-record']);
  assert.deepEqual(reasons('op-kin', [SCAN, CENSUS, { ...CENSUS, id: 'g1-f6', title: '1911 census: George with his wife born 3 May 1880', sources: src(306) }]), []);
});

test('dates are read as the archives write them', () => {
  assert.deepEqual(dateValue({ raw: 'about 1867' }), { iso: '1867', loose: true });
  assert.deepEqual(dateValue('1875-04-20, Hillside parish'), { iso: '1875-04-20', loose: false });
  assert.equal(dateValue({ raw: '14 Juni' }), null);
  assert.equal(dateValue(null), null);
});

test('a baptism entry that gives the birth date backs a proposed birth date', () => {
  const george = { name: { given: 'George', surname: 'Hartwell' } };
  const only = { found: true, name: 'George Hartwell', date: { iso: BORN } };
  assert.deepEqual(compareReading(SCAN, george, only).differs, []);
  assert.match(compareReading({ ...SCAN, change: undefined }, george, only).differs.join(), /the date/, 'without the proposal it is another date than the baptism');
  assert.match(compareReading(SCAN, george, { ...only, date: { iso: '1875-10-02' } }).differs.join(), /the date/);
});

test('findings behind tree fixes that wait are read first, from earlier rounds too', () => {
  const db = stored('op-queue', []);
  const im = (name) => { applyChanges(db, [{ path: `research/images/${name}.jpg`, bytes: Buffer.from(name) }], { actor: 'agent:task-1', action: 'research.import' }); return [{ file: `images/${name}.jpg` }]; };
  const task = (round, group) => db.raw.prepare("INSERT INTO research_tasks (round_id, group_id, status) VALUES (?, ?, 'done')").run(round, group);
  for (const n of [1, 2, 3]) db.raw.prepare("INSERT INTO research_rounds (id, status, started_at) VALUES (?, 'done', '2026-01-01')").run(n);
  put(db, 'old', [{ ...SCAN, id: 'old-f1', images: im('a') }, { ...INDEX, id: 'old-f2', images: im('b') }]);
  put(db, 'mid', [{ ...SCAN, id: 'mid-f1', images: im('c') }]);
  put(db, 'new', [{ ...SCAN, id: 'new-f1', images: im('d') }, { ...INDEX, id: 'new-f2', images: im('e') }]);
  task(1, 'old'); task(2, 'mid'); task(3, 'new');
  assert.deepEqual(queueReadings(db, { round: 2 }).map((r) => r.finding), ['mid-f1']);
  fix(db, undefined, { finding: 'mid-f1', group: 'mid' });
  const old = fix(db, undefined, { finding: 'old-f1', group: 'old' });
  assert.deepEqual(queueReadings(db, { round: 3, max: 2 }).map((r) => [r.finding, r.earlier]), [['mid-f1', true], ['old-f1', true]], 'the one never read moves here; old-f2 has no fix');
  assert.equal(queueReadings(db, { round: 3, max: 2 }).length, 2, 'the limit holds for the round');
  assert.deepEqual(queueReadings(db, { round: 3 }).map((r) => r.finding).sort(), ['mid-f1', 'new-f1', 'new-f2', 'old-f1']);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM research_readings').get().n, 4, 'each once');

  // the reading changes the opinion by itself
  assert.ok(opinion(db, old).parts[0].reasons.includes('no-reading'));
  const id = queueReadings(db, { round: 3 }).find((r) => r.finding === 'old-f1').id;
  recordReading(db, id, ENTRY);
  assert.ok(!S.getProposal(db, old).payload.opinion.parts[0].reasons.some((r) => r.includes('reading')));
  db.close();
});

test('the opinion of the moment stays with a decision, and only the owner’s decisions are counted', () => {
  const db = stored('op-report');
  reading(db);
  const yes = fix(db);
  O.decide(db, yes, true, { by: 'admin' });
  assert.equal(S.getProposal(db, yes).payload.opinion.sure, true, 'worked out before the decision, not after');
  assert.equal(refreshOpinions(db), 0);
  const no = fix(db, { fields: { occupation: 'Lighthouse keeper' } }), agent = fix(db, { fields: { nickname: 'Geo' } }), words = fix(db, null, { conflict: 'The year is wrong.' });
  O.decide(db, no, false, { by: 'admin' });
  O.decide(db, agent, true, { by: 'cli:Claude (approved by the owner)' });
  O.decide(db, words, false, { by: 'admin' });
  const count = (r) => [r.owner.fixes, r.owner.whole.sure.approved, r.owner.whole.unsure.rejected, r.agent.fixes, r.noChange];
  assert.deepEqual(count(opinionReport(db)), [2, 1, 1, 1, 1]);
  assert.match(reportText(opinionReport(db)), /certain of 1, and 1 of them were approved as proposed \(100%\)[\s\S]*Not counted: 1 decided by an agent/);
  O.confirmDecision(db, agent, { by: 'cli:Owner' });
  assert.deepEqual(count(opinionReport(db)), [3, 1, 1, 0, 1]);

  // decided before there were opinions: worked out from what was known then, only when asked
  for (const id of [yes, no]) db.raw.prepare("UPDATE proposals SET payload = json_remove(payload, '$.opinion') WHERE id = ?").run(id);
  assert.deepEqual([opinionReport(db).owner.fixes, opinionReport(db).noOpinion], [1, 2]);
  const row = opinionReport(db, { past: true }).rows.find((r) => r.id === yes);
  assert.deepEqual([row.then, row.sure, row.outcome], [true, true, 'approved'], 'the tree said 1875 then');
  assert.ok(!S.getProposal(db, yes).payload.opinion, 'and not stored');
  db.close();
});

test('a value the owner corrected is not agreement', () => {
  const db = stored('op-corrected');
  reading(db);
  const id = fix(db);
  O.decide(db, id, true, { by: 'admin', change: { fields: { birthDate: '1875-11-25' } } });
  const r = opinionReport(db);
  assert.deepEqual([r.owner.whole.sure.approved, r.owner.whole.sure.changed], [0, 1]);
  db.close();
});

test('a failure never stops what asked for the opinion', () => {
  const db = stored('op-fails');
  const id = fix(db);
  db.raw.exec("CREATE TEMP TRIGGER broken BEFORE UPDATE ON proposals WHEN NEW.state = 'open' BEGIN SELECT RAISE(ABORT, 'broken'); END");
  assert.equal(refreshOpinions(db), 0);
  assert.match(S.listEvents(db, 1)[0].text, /opinion on tree fixes failed: broken/);
  assert.throws(() => refreshOpinions(db, { strict: true }), /broken/);
  assert.equal(O.decide(db, id, false, { by: 'admin' }).state, 'rejected');
  db.close();
});

test('the site and the command line show it', async (t) => {
  const file = path.join(tmpdir('op-site'), 'demo.fkdb');
  const db = stored(null, undefined, { file });
  reading(db);
  const id = fix(db);
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, code);
  const d = await (await fetch(`${srv.base}/api/admin/research`, { headers: { Cookie } })).json();
  assert.equal(d.orchestrator.proposals.find((p) => p.id === id).payload.opinion.sure, true);
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'bin', 'familykeeper.mjs'), 'research', 'opinions', '--db', file], { encoding: 'utf8' });
  assert.match(out, /1 tree fix\(es\) with an opinion wait for you[\s\S]*birthDate 1875-11-24: certain \(2 records and a second reading\)[\s\S]*0 tree fix\(es\) you decided or confirmed/);
});

test('one reading of a household counts for everybody it names, and only for them', () => {
  const db = stored('op-household', []);
  applyChanges(db, [{ path: 'research/images/h.jpg', bytes: Buffer.from('h') }], { actor: 'agent:task-1', action: 'research.import' });
  db.raw.prepare("INSERT INTO research_rounds (id, status, started_at) VALUES (1, 'done', '2026-01-01')").run();
  db.raw.prepare("INSERT INTO research_tasks (round_id, group_id, status) VALUES (1, 'one', 'done')").run();
  const at = (id, entry, more = {}) => ({ ...CENSUS, id, entry, title: `Census: ${entry}`, sources: src(305), images: [{ file: 'images/h.jpg' }], ...more });
  put(db, 'one', [at('one-f1', 'Amos Hartwell'), at('one-f2', 'Philippa Hartwell'), at('one-f3', 'Silas Hartwell'), at('one-f4', 'Agnes Hartwell', { date: { raw: '1 January 1700', iso: '1700-01-01' } })]);
  const open = () => queueReadings(db, { round: 1 }).map((r) => [r.finding, r.with.sort()]).sort();
  assert.deepEqual(open(), [['one-f1', ['one-f2', 'one-f3']], ['one-f4', []]], 'a record of another day is read by itself');
  recordReading(db, queueReadings(db, { round: 1 })[0].id, { found: true, name: 'Amos Hartwell', event: 'census', date: CENSUS.date, relatives: [{ name: 'Filippa Hartwell', relation: 'wife' }, { name: 'Edith Hartwell', relation: 'daughter' }] });
  assert.deepEqual(open(), [['one-f3', []], ['one-f4', []]], 'the wife it names is settled; a surname alone settles nobody');
  db.close();
});

test('findings that show the same entry share a reading; one it does not back up gets a reader of its own', () => {
  const db = stored('op-shared', []);
  applyChanges(db, ['a', 'b'].map((n) => ({ path: `research/images/${n}.jpg`, bytes: Buffer.from(n) })), { actor: 'agent:task-1', action: 'research.import' });
  db.raw.prepare("INSERT INTO research_rounds (id, status, started_at) VALUES (1, 'done', '2026-01-01')").run();
  db.raw.prepare("INSERT INTO research_tasks (round_id, group_id, status) VALUES (1, 'one', 'done')").run();
  const images = [{ file: 'images/a.jpg' }], rel = (id, name) => ({ ...CENSUS, id, kind: 'relative', eventType: null, date: null, place: null, title: `His father ${name}`, relative: { name, relation: 'father' }, sources: src(305), images });
  put(db, 'one', [rel('one-f1', 'Amos Hartwell'), { ...SCAN, id: 'one-f2', images }, rel('one-f3', 'Silas Croft'), { ...SCAN, id: 'one-f4', images: [{ file: 'images/b.jpg' }] }, { ...SCAN, id: 'one-f5', entry: 'Edith Pell', images }]);
  const open = () => queueReadings(db, { round: 1 }).map((r) => [r.finding, r.with.sort()]).sort();
  assert.deepEqual(open(), [['one-f2', ['one-f1', 'one-f3', 'one-f5']], ['one-f4', []]], 'the event is read, and another image is not shared');
  recordReading(db, queueReadings(db, { round: 1 }).find((r) => r.finding === 'one-f2').id, { ...ENTRY, relatives: [{ name: 'Amos Hartwell', relation: 'father' }] });
  assert.deepEqual(open(), [['one-f3', []], ['one-f4', []], ['one-f5', []]], 'the father it names is settled; the other, and somebody it does not name, are not');
  const row = (id) => db.raw.prepare('SELECT id, status, result FROM research_readings WHERE finding = ?').get(id);
  assert.deepEqual([row('one-f1').status, JSON.parse(row('one-f1').result).agree, JSON.parse(row('one-f1').result).shared], ['done', true, row('one-f2').id]);
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding').length, 0, 'nobody is asked about the one that is still to be read');
  db.close();
});

test('before and after say on which side a date is, not that it is close', () => {
  for (const [a, b, apart] of [
    ['before 1712', '1699', false], ['before 1712', '1712', false], ['before 1712', '1719', true], ['before 1712', 'before 1699', false],
    ['before 9 April 1712', '1712-03-20', false], ['before 9 April 1712', '1712-06-11', true], ['before 1712', 'about 1713', false],
    ['after 1709', '1724', false], ['after 1709', '1699', true], ['after 1709', 'before 1712', false], ['after 1719', 'before 1712', true],
  ]) {
    assert.equal(datesApart(a, b), apart, `${a} / ${b}`);
    assert.equal(datesApart(b, a), apart, `${b} / ${a}`);
  }
});

// what is kept between two calls needs a Node that tells whether a transaction runs (core/change-stamp.mjs)
const KEEPS = (() => { const db = openDb(path.join(tmpdir('op-keeps'), 'demo.fkdb')), r = db.raw.isTransaction === false; db.close(); return r; })();
/** How many times the table of sources is read while f runs. */
function sourceReads(db, f) {
  const prepare = db.raw.prepare;
  let n = 0;
  db.raw.prepare = function (sql) { if (/FROM sources ORDER/.test(sql)) n++; return prepare.call(this, sql); };
  try { f(); } finally { delete db.raw.prepare; }
  return n;
}

test('many findings do not read the sources again for each address', { skip: !KEEPS }, () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ ...INDEX, id: `g1-f${i + 10}`, sources: src(400 + i) }));
  const db = stored('op-many', [SCAN, INDEX, CENSUS, ...many]);
  reading(db);
  fix(db);
  const n = sourceReads(db, () => assert.equal(refreshOpinions(db, { strict: true }), 1));
  assert.ok(n > 0 && n <= 3, `read ${n} times`);
  db.close();
});

test('opinions are worked out again when something was written, and only then', { skip: !KEEPS }, () => {
  const db = stored('op-again');
  reading(db);
  const id = fix(db);
  assert.equal(refreshOpinions(db), 1);
  assert.equal(refreshOpinions(db), 0);
  assert.equal(sourceReads(db, () => refreshOpinions(db)), 0, 'nothing is read for what stands');
  const was = S.getProposal(db, id).payload.opinion;
  assert.equal(was.sure, true);
  db.raw.exec('DELETE FROM research_readings');
  assert.equal(refreshOpinions(db), 1);
  assert.equal(S.getProposal(db, id).payload.opinion.sure, false);
  db.close();
});
