// A researcher puts right what it recorded: correcting (replaces) and withdrawing (withdraw_record) while
// its task runs, and letters a model escaped twice. A made-up family and a fake archive on 127.0.0.1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { mediaStore } from '../core/media-store.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { callTool, plainLetters } from '../core/research/tools.mjs';
import { queueReadings, verifyFindings } from '../core/research/review.mjs';
import { AGENTS } from '../core/research/agents.mjs';
import { tmpdir } from './helpers.mjs';

const GED = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Anna /Example/
1 SEX F
1 BIRT
2 DATE 1850
1 DEAT
2 DATE 1901
1 FAMS @F1@
0 @I3@ INDI
1 NAME Carl /Example/
1 SEX M
1 BIRT
2 DATE 1874
1 DEAT
2 DATE 1940
1 FAMC @F1@
0 @I6@ INDI
1 NAME Finn /Later/
1 SEX M
1 BIRT
2 DATE 1990
0 @F1@ FAM
1 WIFE @I1@
1 CHIL @I3@
0 TRLR
`;

let server, base;
before(async () => {
  const scan = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 230, g: 220, b: 200 } } }).png().toBuffer();
  server = http.createServer((req, res) => {
    if (req.url === '/scan/12.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(scan); }
    if (req.url !== '/record/12') { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<main><h1>Baptisms 1875</h1><p>No. 12: Carl, son of Anna Example, baptised 2 May 1875.</p></main>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/** A running task that has opened the record, and call(tool, args) for it. */
async function task() {
  const db = openDb(path.join(tmpdir('research-correct'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  db.setSetting('tree.rootPerson', 'I3');
  db.setSetting('research.allowPrivateHosts', '1');
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo parish archive', url: `${base}/`, domains: ['127.0.0.1'], policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 200 } });
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', people: ['I1', 'I3'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'carl-baptism', title: "Carl Example's baptism", state: 'ready', priority: 2, where: 'Demo parish archive (127.0.0.1)', people: ['I3'] }, 0);
  const round = await O.startRound(db, { max: 1 });
  const id = round.tasks[0].id;
  const call = (name, args = {}) => callTool(db, name, { task_id: id, ...args });
  await call('fetch_page', { url: `${base}/record/12` });
  const finding = (more = {}) => call('record_finding', { person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { raw: '2 May 1875', iso: '1875-05-02' }, quote: 'Carl, son of Anna Example', confidence: 'confirmed', sources: [{ title: 'Parish book', url: `${base}/record/12` }], ...more });
  const findings = () => O.staging(db, id).filter((s) => s.kind === 'finding').map((s) => s.payload);
  return { db, id, round: round.round, group: O.getTask(db, id).group_id, call, finding, findings };
}
const ok = (r) => { assert.ok(!r.isError, r.text); return r.text; };

test('a finding is corrected in place, through the same checks as a new one', async () => {
  const { db, call, finding, findings, group } = await task();
  assert.match(ok(await finding({ title: 'Baptised 1857', date: { raw: '1857', iso: '1857' }, conflictsWith: 'The tree says 1874.', change: { fields: { birthDate: '1857' } } })), new RegExp(`^Recorded ${group}-f1\\.`));
  ok(await finding({ title: 'Another' }));
  assert.match(ok(await finding({ replaces: `${group}-f1` })), new RegExp(`^Corrected ${group}-f1\\.`));
  const [one, two] = findings().map((p) => p.finding);
  assert.equal(one.id, `${group}-f1`);
  assert.equal(one.title, 'Baptised 1875');
  assert.equal(one.change, undefined, 'the new version replaces the old one whole');
  assert.equal(one.replaces, undefined);
  assert.equal(two.title, 'Another');

  // refused corrections leave the finding as it was
  const f1 = `${group}-f1`;
  assert.match((await finding({ replaces: f1, sources: [] })).text, /at least one source/);
  assert.match((await finding({ replaces: f1, confidence: 'sure' })).text, /confidence must be one of/);
  assert.match((await finding({ replaces: f1, images: ['none.jpg'] })).text, /Not kept in this task/);
  assert.match((await finding({ replaces: f1, person_id: 'I6' })).text, /Nothing is recorded/, 'someone who may be living');
  assert.deepEqual(findings()[0].finding, one);
  // a page this task did not open is flagged in a correction too
  assert.match(ok(await finding({ replaces: f1, sources: [{ url: `${base}/record/99` }] })), /WARNING: not fetched/);
  assert.equal(findings()[0].finding.unverifiedSources.length, 1);

  // only this task's own findings
  const other = await finding({ replaces: 'someone-else-f1' });
  assert.ok(other.isError);
  assert.match(other.text, new RegExp(`no finding someone-else-f1 \\(it has ${group}-f1, ${group}-f2\\)`));
  const search = ok(await call('record_no_result', { source: 'Archive', query: 'Example' })).match(/search-\d+/)[0];
  assert.ok((await finding({ replaces: search })).isError, 'a search is not a finding');
  assert.equal(findings().length, 2);
  db.close();
});

test('notes and searches have ids and are corrected in place', async () => {
  const { db, id, call } = await task();
  const note = ok(await call('record_note', { kind: 'open_question', text: 'Try the 1860 census.' })).match(/^Recorded as (note-\d+)\.$/)[1];
  const search = ok(await call('record_no_result', { source: 'Demo archive', query: 'Example 1860' })).match(/^Recorded as (search-\d+)\.$/)[1];
  assert.equal(ok(await call('record_note', { kind: 'open_question', text: 'Try the 1880 census.', replaces: note })), `Corrected ${note}.`);
  assert.equal(ok(await call('record_no_result', { source: 'Demo archive', query: 'Example 1880', replaces: search })), `Corrected ${search}.`);
  assert.ok((await call('record_note', { kind: 'context', text: 'x', replaces: search })).isError);
  const s = O.staging(db, id);
  assert.deepEqual(s.filter((x) => x.kind === 'note').map((x) => x.payload), [{ kind: 'open_question', text: 'Try the 1880 census.' }]);
  assert.deepEqual(s.filter((x) => x.kind === 'no_result').map((x) => x.payload.query), ['Example 1880']);
  db.close();
});

test('an image no finding uses is removed for good, also after the task; one a finding shows stays', async () => {
  const { db, id, call, finding, group } = await task();
  const keep = (name, crop) => call('fetch_image', { url: `${base}/scan/12.png`, name, description: 'Names somebody.', view: 'none', ...(crop ? { crop } : {}) });
  const half = (left) => ({ left, top: 0, width: 0.4, height: 0.5 });
  ok(await keep('one.png', half(0))); ok(await keep('two.png', half(0.5))); ok(await keep('shown.png', half(0.2)));
  ok(await finding({ images: ['shown.jpg'] }));
  const shas = () => db.raw.prepare("SELECT json_extract(payload, '$.name') n, sha256 s FROM research_staging WHERE task_id = ? AND sha256 IS NOT NULL").all(id);
  const page = shas().find((x) => x.n === 'one-page.jpg').s;
  const remove = (name, reason = 'It shows what the archive covers.') => call('withdraw_record', { id: name, reason });
  assert.match((await remove('one.jpg', ' ')).text, /Say in reason/);
  assert.match((await remove('none.jpg')).text, /kept no image none\.jpg \(it has one-page\.jpg, one\.jpg/);
  assert.match((await remove('shown.jpg')).text, new RegExp(`The finding ${group}-f1 shows shown\\.jpg`));
  assert.match((await remove('one-page.jpg')).text, /withdraw that, and the page goes too/);
  assert.equal(ok(await remove('one.jpg')), 'Removed one.jpg for good.', 'the page stays for the others');
  assert.ok(mediaStore(db).has(page));
  ok(await call('finish_task', { outcome: 'answered', summary: 'Found the baptism.' }));
  assert.equal(ok(await remove('two.jpg')), 'Removed two.jpg for good.');
  assert.match((await remove('shown.jpg')).text, /shows shown/);
  assert.deepEqual(shas().map((x) => x.n).sort(), ['one-page.jpg', 'shown.jpg']);
  assert.doesNotMatch(JSON.stringify(O.staging(db, id).filter((r) => r.kind === 'withdrawn')), /Names somebody/);
  assert.ok(db.auditLog(20).some((a) => a.action === 'research.image.withdraw'));
  db.close();

  // the last image cut from a page takes the page with it
  const b = await task();
  ok(await b.call('fetch_image', { url: `${base}/scan/12.png`, name: 'only.png', view: 'none', crop: half(0) }));
  assert.equal(ok(await b.call('withdraw_record', { id: 'only.jpg', reason: 'Covered by the archive.' })), 'Removed only.jpg and the whole page only-page.jpg for good.');
  assert.equal(b.db.raw.prepare('SELECT COUNT(*) n FROM research_staging WHERE sha256 IS NOT NULL').get().n, 0);
  b.db.close();
});

test('a withdrawn finding is no result, proposes nothing and is not checked; that it was withdrawn stays', async () => {
  const { db, id, round, group, call, finding } = await task();
  ok(await finding({ title: 'Born 1857', conflictsWith: 'The tree says 1874.', change: { fields: { birthDate: '1857' } } }));
  assert.match((await call('withdraw_record', { id: `${group}-f1`, reason: ' ' })).text, /Say in reason/);
  assert.match(ok(await call('withdraw_record', { id: `${group}-f1`, reason: 'It is another Carl.' })), /^Withdrew/);
  assert.match((await call('withdraw_record', { id: `${group}-f1`, reason: 'Again.' })).text, /was withdrawn/);
  assert.match((await finding({ replaces: `${group}-f1` })).text, /was withdrawn/);
  assert.match(ok(await finding()), new RegExp(`Recorded ${group}-f2\\.`), 'its id is not given again');
  const note = ok(await call('record_note', { kind: 'data_note', ids: ['I1', 'I3'], text: 'The same person?' })).match(/note-\d+/)[0];
  const search = ok(await call('record_no_result', { source: 'Demo archive', query: 'Example 1860' })).match(/search-\d+/)[0];
  ok(await call('withdraw_record', { id: note, reason: 'They are mother and son.' }));
  ok(await call('withdraw_record', { id: search, reason: 'The wrong parish was searched.' }));
  assert.match(ok(await call('finish_task', { outcome: 'answered', summary: 'Found the baptism.' })), /1 finding\(s\)/);

  const json = dbVfs(db).json(`research/${group}.json`);
  assert.deepEqual(json.people.I3.findings.map((f) => f.id), [`${group}-f2`]);
  assert.deepEqual(json.duplicatesInTree, []);
  assert.deepEqual(json.searchedWithoutResult, []);
  assert.deepEqual(json.withdrawn, [
    { id: `${group}-f1`, was: 'finding', title: 'Born 1857', person: 'I3', reason: 'It is another Carl.' },
    { id: note, was: 'note', title: 'The same person?', reason: 'They are mother and son.' },
    { id: search, was: 'no_result', title: 'Demo archive · Example 1860', reason: 'The wrong parish was searched.' },
  ]);
  assert.match(dbVfs(db).text(`research/${group}.md`), /## Withdrawn by the researcher[\s\S]*- Born 1857: It is another Carl\./);
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix').length, 0);
  assert.equal((await verifyFindings(db, { round })).checked, 1);
  assert.equal(queueReadings(db, { round }).length, 0);
  // the task has ended: nothing of it changes any more
  assert.match((await call('withdraw_record', { id: `${group}-f2`, reason: 'Late.' })).text, /has ended/);
  assert.equal(O.staging(db, id).filter((s) => s.kind === 'finding').length, 1);
  db.close();
});

test('the researchers have the tool, and the brief says how to put a mistake right', async () => {
  for (const n of ['familykeeper-researcher', 'familykeeper-researcher-browser']) assert.ok(AGENTS[n].tools.includes('mcp__familykeeper__withdraw_record'), n);
  for (const n of ['familykeeper-reader', 'familykeeper-planner']) assert.ok(!AGENTS[n].tools.includes('mcp__familykeeper__withdraw_record'), n);
  const { db, call } = await task();
  assert.match(ok(await call('get_task')), /`replaces`[\s\S]*withdraw_record/);
  db.close();
});

test('letters escaped twice are stored as the letters; addresses and control characters are left alone', async () => {
  assert.equal(plainLetters('S\\u00f8nder \\u00C5by, za\\u017c\\u00f3\\u0142\\u0107'), 'Sønder Åby, zażółć');
  assert.equal(plainLetters('\\ud83d\\ude00'), '😀');
  assert.equal(plainLetters('half \\ud83d of a pair'), 'half \\ud83d of a pair');
  assert.equal(plainLetters('a\\u0000b\\u000ac\\u0041'), 'a\\u0000b\\u000ac\\u0041');
  assert.equal(plainLetters('https://example.org/?q=\\u00f8'), 'https://example.org/?q=\\u00f8');
  assert.deepEqual(plainLetters({ n: 1, no: null, list: ['\\u00e6'], in: { x: true } }), { n: 1, no: null, list: ['æ'], in: { x: true } });

  const { db, finding, findings } = await task();
  ok(await finding({ place: 'B\\u00e6kby', relative: { name: 'J\\u00f8rgen Example', relation: 'uncle', death: '1900' } }));
  assert.equal(findings()[0].finding.place, 'Bækby');
  assert.equal(findings()[0].finding.relative.name, 'Jørgen Example');
  db.close();
});
