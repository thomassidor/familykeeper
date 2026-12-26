// What a finding keeps of what was read: the whole page beside a crop, the words of a page that is gone or was
// read only in a browser, and a check that never blocks an archive. A made-up family and a fake archive on 127.0.0.1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { noResults } from '../core/research/fetcher.mjs';
import { callTool } from '../core/research/tools.mjs';
import { verifyFindings, queueReadings, readingJob } from '../core/research/review.mjs';
import { tmpdir } from './helpers.mjs';

const GED = `0 HEAD
1 CHAR UTF-8
0 @I3@ INDI
1 NAME Carl /Example/
1 SEX M
1 BIRT
2 DATE 1875
1 DEAT
2 DATE 1940
0 TRLR
`;
const RECORD = '<main><h1>Baptisms 1875</h1><p>No. 12: Carl, son of Bo Example and Anna, baptised 2 May 1875.</p></main>';
const SHELL = '<html><body><form><input name="search_lastname" value="Example"></form><table><tr><th>Name</th></tr><tbody></tbody></table></body></html>';

let server, base, scan, gone = false;
const hits = [];
before(async () => {
  scan = await sharp({ create: { width: 3600, height: 2400, channels: 3, background: '#ddd' } }).png().toBuffer();
  server = http.createServer((req, res) => {
    hits.push(req.url);
    const page = (html) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); };
    if (req.url === '/scan/12.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(scan); }
    if (req.url === '/same-address') return page(gone ? '<main><h1>Search</h1><p>Your session has ended.</p></main>' : RECORD);
    if (req.url === '/map') return page('<main><h1>Demo village</h1><p>A village on a map.</p></main>');
    if (req.url === '/record/12' && !gone) return page(RECORD);
    if (req.url.startsWith('/index?')) return page(SHELL);
    if (req.url.startsWith('/decoy?')) return page(SHELL.replace('<tbody></tbody>', '<tr><td>Nowhere</td></tr>'));
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/** A running task; source: the id of the archive, whose pack may have a rule for made-up results. */
async function task(source = 'demo-archive') {
  gone = false;
  const db = openDb(path.join(tmpdir('research-evidence'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  db.setSetting('research.allowPrivateHosts', '1');
  db.setSetting('research.browser', '1');
  S.upsertSource(db, { id: source, name: 'Demo archive', url: `${base}/`, domains: ['127.0.0.1'], policy: { minIntervalSec: 0.05, maxPerTask: 50, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 200 } });
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', people: ['I3'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'carl-baptism', title: "Carl Example's baptism", state: 'ready', priority: 1, where: 'Demo archive (127.0.0.1)', people: ['I3'] }, 0);
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id, group = O.getTask(db, id).group_id;
  const call = async (name, args = {}) => { const x = await callTool(db, name, { task_id: id, ...args }); assert.ok(!x.isError, x.text); return x.text; };
  const finding = (url, more = {}, src = {}) => call('record_finding', { person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { iso: '1875-05-02' }, quote: 'Carl, son of Bo Example and Anna', confidence: 'confirmed', sources: [{ title: 'Parish book', url, ...src }], ...more });
  const finish = () => call('finish_task', { outcome: 'answered', summary: 'Found it.' });
  const stored = () => dbVfs(db).json(`research/${group}.json`).people.I3.findings;
  return { db, id, round: r.round, group, call, finding, finish, stored };
}
const counts = (v) => Object.fromEntries(['ok', 'scans', 'shown', 'browser', 'flagged', 'unreachable', 'signIn'].map((k) => [k, Array.isArray(v[k]) ? v[k].length : v[k]]).filter(([, n]) => n));

test('a crop keeps the whole page beside it, once, and the second reader can look at it', async () => {
  const { db, id, round, group, call, finding, finish, stored } = await task();
  const image = (name, crop) => call('fetch_image', { url: `${base}/scan/12.png`, name, ...(crop ? { crop } : {}), view: 'none' });
  assert.match(await image('carl.png', { left: 0, top: 0.4, width: 0.9, height: 0.1 }), /Kept as carl\.jpg .*the whole page is kept too/);
  await image('carl-2.jpg', { left: 0, top: 0.5, width: 0.9, height: 0.1 });
  assert.doesNotMatch(await image('whole.png'), /whole page is kept/);
  assert.equal(O.staging(db, id).filter((r) => r.kind === 'page').length, 1, 'two crops of one page keep it once');
  assert.ok((await callTool(db, 'fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: 'carl-page.jpg' })).isError, 'its name is taken');
  await finding(`${base}/scan/12.png`, { images: ['carl.jpg', 'carl-2.jpg'] });
  await finish();

  const [one, two] = stored()[0].images;
  assert.equal(one.page, `images/${group}/carl-page.jpg`);
  assert.equal(two.page, one.page);
  const kept = await sharp(dbVfs(db).read(`research/${one.page}`)).metadata();
  assert.deepEqual([kept.width, kept.height], [3000, 2000], 'a copy of at most 3000 px');
  assert.equal(JSON.parse(treeJson(db).json).people.I3.research.findings[0].images[0].pageLocal, `research/${one.page}`);

  const [reading] = queueReadings(db, { round });
  assert.match((await readingJob(db, reading.id)).text, /cut from a larger page/);
  assert.match((await readingJob(db, reading.id, { page: true })).text, /the whole page/);
  assert.ok((await readingJob(db, reading.id, { page: true, crop: { left: 0, top: 0, width: 0.5, height: 0.2 } })).image);
  db.close();
});

test('a page that backed up its finding when it was read still counts when it is gone, or shows something else', async () => {
  const { db, round, call, finding, finish, stored } = await task();
  for (const p of ['/record/12', '/same-address']) await call('fetch_page', { url: `${base}${p}` });
  await finding(`${base}/record/12`);
  await finding(`${base}/same-address`);
  await finding(`${base}/same-address`, { title: 'Wrong year', date: { iso: '1857' }, quote: 'born in the poorhouse' }, { shown: '2020-01-01' });
  await finish();
  assert.deepEqual(stored().map((f) => Boolean(f.sources[0].shown)), [true, true, false], 'compared by code; a researcher cannot say so');
  assert.deepEqual(counts(await verifyFindings(db, { round })), { ok: 2, flagged: 1 });
  gone = true;
  const v = await verifyFindings(db, { round });
  assert.deepEqual(counts(v), { shown: 2, flagged: 1 });
  assert.equal(v.flagged[0].title, 'Wrong year');
  db.close();
});

test('a page read only in a browser is not opened again, and nothing is held against its finding', async () => {
  const { db, round, call, finding, finish, stored } = await task();
  const url = `${base}/index?search_lastname=Example`;
  await call('browser_visit', { url });
  await finding(url, {}, { text: 'Baptisms 1875. No. 12: Carl, son of Bo Example and Anna' });
  await finding(url, { title: 'Without its words' });
  await finish();
  assert.match(stored()[0].sources[0].text, /^Baptisms 1875/);
  const asked = hits.length;
  const v = await verifyFindings(db, { round });
  assert.equal(hits.length, asked);
  assert.deepEqual(counts(v), { browser: 2 });
  assert.deepEqual(v.browser.map((x) => x.text), [true, false]);
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding').length, 0);
  const said = (await callTool(db, 'verify_round', { round_id: round })).text;
  assert.match(said, /2 read only in a browser/);
  assert.match(said, /Without its words\): read only in a browser, and keeps neither/);
  db.close();
});

test('an empty results page blocks nothing; made-up results still do, but never from the check', async () => {
  assert.ok(noResults(SHELL));
  assert.ok(!noResults(SHELL.replace('<tbody></tbody>', '<tr><td>Nowhere</td></tr>')));
  // the whole page in one cell, its search form too: the form's words are no result, a row below it is
  const inCell = (rows) => `<html><body><table><tr><td>Back <form>Area: Person: <input name="search_lastname"> <label>Exact</label></form> Catalogue, <table>${rows}</table></td></tr></table></body></html>`;
  assert.ok(noResults(inCell('')));
  assert.ok(!noResults(inCell('<tr><td>Nowhere</td></tr>')));
  assert.ok(!noResults('{"data":[["Nowhere"]]}'), 'data is not a page');

  const { db, id, round, call, finding, finish } = await task('geneteka');   // a source whose pack has the rule
  const empty = `${base}/index?search_lastname=Example`, decoy = `${base}/decoy?search_lastname=Example`;
  await call('fetch_page', { url: empty });
  assert.equal(S.getSource(db, 'geneteka').state, 'ok');
  // the address was read as text before it began to make things up
  db.raw.prepare("INSERT INTO source_requests (source_id, task_id, url, kind, at, status) VALUES ('geneteka', ?, ?, 'page', ?, 200)").run(id, decoy, new Date().toISOString());
  await finding(decoy);
  await finding(empty, { title: 'On the empty page' });
  await finish();
  const v = await verifyFindings(db, { round });
  assert.deepEqual(counts(v), { unreachable: 2 }, 'it says nothing either way');
  assert.equal(S.getSource(db, 'geneteka').state, 'ok');
  db.close();

  const other = await task('geneteka');
  const r = await callTool(other.db, 'fetch_page', { task_id: other.id, url: decoy });
  assert.ok(r.isError && !r.stop);
  assert.match(r.text, /likely made-up data[\s\S]*go on with the other sources/);
  assert.match(r.text, /It showed "Nowhere"/);
  assert.equal(S.getSource(other.db, 'geneteka').state, 'blocked');
  other.db.close();
});

test('a site that refuses again soon after its break is left alone longer, and the owner has one item about it', async () => {
  const { db, id } = await task('geneteka');
  const decoy = `${base}/decoy?search_lastname=Example`;
  const items = () => S.listProposals(db, 'open').filter((p) => p.kind === 'source-review' && p.payload.until);
  // the break ends (hoursAgo), and the next request is refused too
  const again = async (hoursAgo = 1) => {
    const [p] = items(), until = new Date(Date.now() - hoursAgo * 3600e3).toISOString();
    if (p) { S.setProposalPayload(db, p.id, { ...p.payload, until }); S.setSourceState(db, 'geneteka', 'blocked', { blockedUntil: until }); }
    const r = await callTool(db, 'fetch_page', { task_id: id, url: decoy });
    assert.match(r.text, /likely made-up data/);
    assert.equal(items().length, 1);
    const left = (Date.parse(S.getSource(db, 'geneteka').blocked_until) - Date.now()) / 3600e3;
    assert.ok(Math.abs(left - items()[0].payload.hours) < 0.1);
    return items()[0].payload.hours;
  };
  const hours = [];
  for (let i = 0; i < 6; i++) hours.push(await again());
  assert.deepEqual(hours, [6, 12, 24, 48, 72, 72]);
  assert.equal(await again(30), 6, 'after a day without a refusal it starts over');
  db.close();
});

test('a finding on a page behind a sign-in is not held against a map that shows only the village', async () => {
  const { db, round, group, call, finish } = await task();
  S.upsertSource(db, { id: 'owners', name: 'Owner-only site', domains: ['owner.example'], access: 'owner', policy: { minIntervalSec: 0 } });
  const book = 'https://owner.example/book/12';
  await call('browser_visit', { url: book });
  await call('fetch_page', { url: `${base}/map` });
  await call('record_finding', { person_id: 'I3', title: 'Baptised in the village', kind: 'event', eventType: 'baptism', date: { iso: '1875-05-02' }, quote: 'Carl, son of Bo', confidence: 'probable', sources: [{ title: 'Parish book', url: book }, { title: 'Map', url: `${base}/map` }] });
  await finish();
  const check = () => S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding').length;
  S.addProposal(db, { kind: 'check-finding', title: 'x', payload: { finding: Object.values(dbVfs(db).json(`research/${group}.json`).people).flatMap((p) => p.findings)[0].id, missing: ['quote'] } });
  assert.deepEqual(counts(await verifyFindings(db, { round })), { signIn: 1 });
  assert.equal(check(), 0, 'and one asked before goes');
  db.close();
});
