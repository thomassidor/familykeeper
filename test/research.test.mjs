// The research orchestrator, on a made-up family and a fake archive served from this process
// (127.0.0.1). No real archive or web site is contacted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { fetchForTask, ToolError, privateIp, imageAddress, scriptData, closeRenderer } from '../core/research/fetcher.mjs';
import { mediaStore } from '../core/media-store.mjs';
import { callTool } from '../core/research/tools.mjs';
import { serveMcp } from '../core/research/mcp.mjs';
import { runTask } from '../core/research/runner-api.mjs';
import { installAgents } from '../core/research/agents.mjs';
import { tmpdir, apiClient } from './helpers.mjs';

// the sub-agents start_round requires, in a folder of their own
process.env.FAMILYKEEPER_AGENTS_DIR = tmpdir('agents');
installAgents(process.env.FAMILYKEEPER_AGENTS_DIR);
import { shortTitle } from '../core/text.mjs';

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
0 @I2@ INDI
1 NAME Bo /Example/
1 SEX M
1 BIRT
2 DATE 1848
1 FAMS @F1@
0 @I3@ INDI
1 NAME Carl /Example/
1 SEX M
1 BIRT
2 DATE 1875
1 FAMC @F1@
0 @I4@ INDI
1 NAME Dana /Example/
1 SEX F
1 BIRT
2 DATE 1990
0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I1@
1 CHIL @I3@
0 TRLR
`;

// ---------- the fake archive ----------
let server, base, png;
const hits = [];
before(async () => {
  png = await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 230, g: 220, b: 200 } } }).png().toBuffer();
  server = http.createServer((req, res) => {
    hits.push({ url: req.url, at: Date.now(), ua: req.headers['user-agent'] });
    if (req.url.startsWith('/record/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<html><head><title>Parish book ${req.url.slice(8)}</title><script>bad()</script></head><body><main>
        <h1>Baptisms 1875</h1><table><tr><td>No. 12</td><td>Carl, son of Bo Example and Anna</td></tr></table>
        <a href="/scan/12.png">Scan</a> <img src="/scan/12.png" alt="page 12"></main></body></html>`);
    }
    if (req.url.startsWith('/scan/')) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }
    if (req.url === '/refuse') { res.writeHead(429, { 'Content-Type': 'text/plain' }); return res.end('Too Many Requests'); }
    if (req.url === '/env.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end('window.env = { CAPTCHA_KEY: "x", retry: "too many requests" };'); }
    if (req.url === '/captcha') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<p>Unusual traffic from your network. Please solve the CAPTCHA.</p>'); }
    if (req.url === '/checks') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html><head><title>High Load - Verifying Browser</title><script>document.cookie = "x=1"</script></head><body><p>One moment.</p></body></html>'); }
    if (req.url === '/book.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.7 made up'); }
    if (req.url === '/login') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<main><form><input name="u"><input type="password" name="p"></form></main>'); }
    if (req.url === '/canary') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<main>Results: Example, parish of Demo</main>'); }
    // a menu the page fills from data in a script, as many archive pages do
    if (req.url === '/menu') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<html><head><title>Church books</title>
        <script>(function(w,d){w.dataLayer=w.dataLayer||[];w.dataLayer.push({'gtm.start':1});})(window,document);</script>
        <script type="application/ld+json">{"@type":"Collection","name":"Church books"}</script></head>
        <body><h1>Church books</h1><input id="parish"><div id="books"></div>
        <script>
          var data = [
            {"County":"Demo County", "Parish":"Ålby Sogn", "Id":1001},
            {"County":"Demo County", "Parish":"Bækby Sogn", "Id":1002},
            {"County":"Other County", "Parish":"Cedar Sogn", "Id":1003}];
          var apiUrl = '/api/books';
          function show(id) { $('#books').load('/menu/books/' + id); }
        </script></body></html>`);
    }
    if (req.url === '/api/books?id=1002') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('[{"key":5001,"title":"1850 F - 1890 F"}]'); }
    if (req.url === '/form') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html><head><script src="https://www.google.com/recaptcha/api.js"></script><script>var captchaKey = "x";</script></head><body><p>Search the register</p></body></html>'); }
    if (req.url === '/viewer') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<main><div id="canvas"></div></main>'); }
    if (req.url === '/app') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><body><div id="root"></div><script>document.getElementById("root").innerHTML = "<h1>Burials 1901</h1><p>Anna Example, aged 51</p>";</script></body></html>');
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/** A demo database: the family, a source for the fake archive, a plan with three leads. */
function demo({ interval = 0.4, perTask = 4, parallel = 2 } = {}) {
  const dir = tmpdir('research');
  const db = openDb(path.join(dir, 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  db.setSetting('research.allowPrivateHosts', '1');   // the fake archive is on this machine
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo parish archive', url: `${base}/`, domains: ['127.0.0.1'], policy: { minIntervalSec: interval, maxPerTask: perTask, maxParallelTasks: parallel, cooldownSec: 0, dailyCap: 100 } });
  S.upsertSource(db, { id: 'owner-site', name: 'Owner-only site', domains: ['owner.example'], access: 'owner' });
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', question: 'Where was Carl baptised?', people: ['I1', 'I2', 'I3'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'carl-baptism', title: "Carl Example's baptism", state: 'ready', priority: 1, where: `Demo parish archive (127.0.0.1), baptisms 1875`, people: ['I3'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'anna-death', title: "Anna Example's death", state: 'ready', priority: 2, where: 'Demo parish archive (127.0.0.1)', people: ['I1'] }, 1);
  S.upsertLead(db, 'example-branch', { id: 'owner-only', title: 'Needs the owner', state: 'ready', priority: 1, where: 'owner.example', people: ['I2'] }, 2);
  return { db, dir };
}

// ---------- tests ----------

test('the old plan.json and log.json become rows; their bytes stay in the import history', () => {
  const { db } = demo();
  const v = dbVfs(db);
  v.write('research/plan.json', JSON.stringify({ goal: 'g', lines: [{ id: 'l1', title: 'Line one' }], areas: [{ id: 'a1', line: 'l1', kind: 'person', title: 'Area', status: 'active', leads: [
    { id: 'x1', title: 'Look in Arkivalieronline', state: 'ready', priority: 1, where: 'arkivalieronline.rigsarkivet.dk' },
    { id: 'x2', title: 'Wait', state: 'waiting', waitUntil: '2030-01-01' }] }] }));
  v.write('research/log.json', JSON.stringify({ status: { state: 'paused', since: '2026-12-19', note: 'n' },
    archives: [{ name: 'Arkivalieronline', url: 'https://arkivalieronline.rigsarkivet.dk/', state: 'ok', rules: '30 s' },
      { name: 'Geneteka', url: 'https://geneteka.genealodzy.pl/', state: 'blocked', rules: 'Retry no earlier than 2026-12-20.' },
      { name: 'Geni', url: 'https://www.geni.com/', state: 'off-limits' }],
    treeFixes: [{ title: 'Fix one', people: ['I1'], state: 'applied', applied: '2026-12-18' }], decisions: [{ date: '2026-12-18', text: 'd' }], events: [{ date: '2026-12-18', text: 'e' }] }));
  S.importLegacyResearch(db.raw);
  assert.equal(S.getLead(db, 'x1').state, 'ready');
  assert.equal(S.getLead(db, 'x2').waitUntil, '2030-01-01');
  assert.deepEqual(S.leadSources(db, 'x1'), ['arkivalieronline']);
  assert.equal(S.getSource(db, 'arkivalieronline').policy.minIntervalSec, 30);
  assert.equal(S.getSource(db, 'geneteka').state, 'blocked');
  assert.equal(S.getSource(db, 'geneteka').blocked_until.slice(0, 10), '2026-12-20');
  assert.equal(S.getSource(db, 'geni').access, 'forbidden');
  assert.equal(db.setting('research.paused'), '1');
  assert.equal(S.listProposals(db).find((p) => p.kind === 'tree-fix').state, 'approved');
  assert.equal(v.exists('research/plan.json'), false);
  const hist = db.raw.prepare("SELECT sha256 FROM imports WHERE kind = 'research.legacy'").all();
  assert.equal(hist.length, 2);
  for (const h of hist) assert.ok(db.raw.prepare('SELECT 1 FROM blobs WHERE sha256 = ?').get(h.sha256), 'old bytes kept');
  db.close();
});

test('pacing holds when several agents fetch at once, and the per-task limit stops a task', async () => {
  const { db } = demo({ interval: 0.4, perTask: 3, parallel: 2 });
  const r = await O.startRound(db, { max: 2 });
  assert.deepEqual(r.tasks.map((t) => t.lead), ['carl-baptism', 'anna-death']);
  const [a, b] = r.tasks.map((t) => t.id);
  hits.length = 0;
  // five requests fired together by two tasks: each is sent at least 0.4 s after the one before.
  // The times are the slots the pacer claimed (when each request was sent); when they arrive at the
  // archive also depends on how busy the machine is, so that is not what is measured.
  const go = (task, n) => fetchForTask(db, { taskId: task, url: `${base}/record/${n}` });
  await Promise.all([go(a, 1), go(b, 2), go(a, 3), go(b, 4), go(a, 5)]);
  assert.equal(hits.length, 5);
  const sent = db.raw.prepare('SELECT at FROM source_requests ORDER BY at').all().map((r) => Date.parse(r.at));
  assert.equal(sent.length, 5);
  for (let i = 1; i < sent.length; i++) assert.ok(sent[i] - sent[i - 1] >= 400, `requests ${i - 1} and ${i} sent only ${sent[i] - sent[i - 1]} ms apart`);
  assert.match(hits[0].ua, /familykeeper-research/);
  // task a has used its 3 requests
  await assert.rejects(go(a, 6), (e) => e instanceof ToolError && e.stop && /used its 3 requests/.test(e.message));
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ?').get(a).n, 3);
  db.close();
});

test('a refusal blocks the source at once; the tasks record what they have and go on elsewhere', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 2 });
  const [a, b] = r.tasks.map((t) => t.id);
  await assert.rejects(fetchForTask(db, { taskId: a, url: `${base}/refuse` }), (e) => !e.stop && /refused[\s\S]*First record what you have found/.test(e.message));
  assert.equal(S.getSource(db, 'demo-archive').state, 'blocked');
  assert.match((await callTool(db, 'record_note', { task_id: a, kind: 'data_note', text: 'Read before the block.' })).text, /Recorded|Noted/);
  await assert.rejects(fetchForTask(db, { taskId: b, url: `${base}/record/2` }), /blocked until/, 'nor for the other task');
  assert.notEqual(O.getTask(db, b).status, 'stopped');
  assert.ok(S.listProposals(db, 'open').some((p) => p.kind === 'source-review' && /refused/.test(p.title)));
  // nothing more reaches the archive
  hits.length = 0;
  await assert.rejects(fetchForTask(db, { url: `${base}/record/1` }), /blocked/);
  assert.equal(hits.length, 0);
  db.close();
});

test('a page that says "too many requests" or shows a CAPTCHA counts as a refusal; a login page is reported', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  const login = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/login` });
  assert.match(login.text, /asks for a password/);
  const form = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/form` });
  assert.ok(!form.isError, 'a page whose scripts mention a CAPTCHA is no refusal');
  const env = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/env.js`, format: 'source' });
  assert.ok(!env.isError, 'nor is a script that names one');
  const c = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/captcha` });
  assert.ok(c.isError && !c.stop, 'the task goes on without this archive');
  assert.equal(S.getSource(db, 'demo-archive').state, 'blocked');
  db.close();
});

test('a page that checks the browser before it lets it in counts as a refusal', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const c = await callTool(db, 'fetch_page', { task_id: r.tasks[0].id, url: `${base}/checks` });
  assert.ok(c.isError);
  assert.match(c.text, /the page says “Verifying Browser”/);
  assert.equal(S.getSource(db, 'demo-archive').state, 'blocked');
  db.close();
});

test('looking for a word in a PDF says that nothing was searched, not that the word is not there', async () => {
  const { db } = demo();
  const id = (await O.startRound(db, { max: 1 })).tasks[0].id;
  const r = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/book.pdf`, find: 'Sample' });
  assert.match(r.text, /is a PDF[\s\S]*Nothing was searched for "Sample"/);
  assert.doesNotMatch(r.text, /No line contains/);
  assert.match((await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12`, find: 'Zebra' })).text, /No line contains "Zebra"/);
  db.close();
});

test('forbidden, owner-only and local addresses are refused without a request', async () => {
  const { db } = demo();
  let calls = 0;
  const spy = async () => { calls++; throw new Error('should not be called'); };
  await assert.rejects(fetchForTask(db, { url: 'https://www.geni.com/people/x/1', fetchImpl: spy }), /off limits/);
  await assert.rejects(fetchForTask(db, { url: 'https://owner.example/record', fetchImpl: spy }), /only searched by the owner/);
  await assert.rejects(fetchForTask(db, { url: 'file:///etc/passwd', fetchImpl: spy }), /Only http/);
  db.setSetting('research.allowPrivateHosts', '0');
  await assert.rejects(fetchForTask(db, { url: `${base}/record/1`, fetchImpl: spy }), /Local network/);
  await assert.rejects(fetchForTask(db, { url: 'http://localhost:5181/api/admin/data', fetchImpl: spy }), /Local network/);
  // the same machine and the LAN spelled as IPv6: IPv4-mapped (URL writes it in hex), IPv4-compatible,
  // NAT64, unique local, link-local
  for (const host of ['[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[0:0:0:0:0:ffff:c0a8:101]', '[::7f00:1]', '[64:ff9b::a00:1]', '[fd00::1]', '[fe80::1]', '[::1]', '0x7f.1']) {
    await assert.rejects(fetchForTask(db, { url: `http://${host}:5181/api/admin/data`, fetchImpl: spy }), /Local network/, host);
  }
  assert.equal(calls, 0);
  assert.equal(privateIp('8.8.8.8'), false);
  assert.equal(privateIp('::ffff:808:808'), false, 'a public address written IPv4-mapped');
  assert.equal(privateIp('2606:4700::1111'), false);
  db.close();
});

test('pausing stops new rounds and tells running tasks to finish', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  db.setSetting('research.paused', '1');
  await assert.rejects(O.startRound(db), /paused/);
  const res = await callTool(db, 'fetch_page', { task_id: r.tasks[0].id, url: `${base}/record/1` });
  assert.ok(res.isError && res.stop && /paused/.test(res.text));
  db.close();
});

test('a lead whose only source is owner-only waits; living people are not researched', async () => {
  const { db } = demo();
  const sel = O.selectLeads(db, { max: 5 });
  assert.ok(!sel.take.some((x) => x.lead.id === 'owner-only'));
  assert.match(sel.skipped.find((x) => x.lead.id === 'owner-only').reason, /only the owner/);
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  const p = await callTool(db, 'get_person', { person_id: 'I4' });
  assert.match(p.text, /MAY BE LIVING/);
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/1` });
  const f = await callTool(db, 'record_finding', { task_id: id, person_id: 'I4', title: 'x', kind: 'fact', confidence: 'possible', sources: [{ url: `${base}/record/1` }] });
  assert.ok(f.isError && /may be living/.test(f.text));
  db.close();
});

test('a finding citing a page the task never fetched is flagged', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/1` });
  const ok = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptism', kind: 'event', confidence: 'confirmed', sources: [{ title: 'Parish book', url: `${base}/record/1#entry` }] });
  assert.doesNotMatch(ok.text, /WARNING/);
  const bad = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Census', kind: 'event', confidence: 'probable', sources: [{ title: 'Census', url: `${base}/census/1880` }] });
  assert.match(bad.text, /WARNING: not fetched/);
  const staged = O.staging(db, id).filter((s) => s.kind === 'finding');
  assert.equal(staged[0].payload.finding.unverifiedSources, undefined);
  assert.deepEqual(staged[1].payload.finding.unverifiedSources, [`${base}/census/1880`]);
  // an image fetched by its own address may be cited by its viewer address
  db.raw.prepare("INSERT INTO source_requests (task_id, source_id, kind, url, at, status) VALUES (?, 'x', 'image', ?, ?, 200)").run(id, 'https://api.rigsarkivet.dk/ao/v1/images/222333', new Date().toISOString());
  const viewer = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Burial', kind: 'event', confidence: 'confirmed', sources: [{ url: 'https://arkivalieronline.rigsarkivet.dk/da/billedviser?bsid=111#111,222333' }] });
  assert.doesNotMatch(viewer.text, /WARNING/);
  const other = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Burial', kind: 'event', confidence: 'confirmed', sources: [{ url: 'https://arkivalieronline.rigsarkivet.dk/da/billedviser?bsid=111#111,222334' }] });
  assert.match(other.text, /WARNING: not fetched/, 'another image of the same volume is not covered');
  // a scan the site had already was opened without a request
  const kept = (sha) => db.raw.prepare("INSERT INTO research_staging (task_id, kind, payload, sha256, created_at) VALUES (?, 'image', ?, ?, ?)").run(id, JSON.stringify({ name: `s${sha}.jpg`, url: `${base}/scan/${sha}` }), sha, new Date().toISOString());
  kept('7'); kept(null);
  const scan = (n) => callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Marriage', kind: 'event', confidence: 'probable', sources: [{ url: `${base}/scan/${n}` }] });
  assert.doesNotMatch((await scan(7)).text, /WARNING/);
  assert.match((await scan(null)).text, /WARNING: not fetched/, 'one that is only noted was not seen');
  const none = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'No source', kind: 'event', confidence: 'possible', sources: [] });
  assert.ok(none.isError);
  db.close();
});

test('a menu a page fills with JavaScript: its script data and addresses show, find picks lines out, source shows the page; reading on costs nothing', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  const page = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/menu` });
  assert.match(page.text, /## Data in the page's scripts/);
  assert.match(page.text, /### data[\s\S]*"Parish":"Bækby Sogn", "Id":1002/);
  assert.match(page.text, /"@type":"Collection"/, 'JSON blocks are shown');
  assert.doesNotMatch(page.text, /gtm\.start/, 'trackers are left out');
  assert.match(page.text, new RegExp(`- ${base}/api/books`), 'the addresses the scripts use');
  assert.match(page.text, new RegExp(`- ${base}/menu/books/`));
  const n = db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ?').get(id).n;
  const found = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/menu`, find: 'baekby sogn' });
  assert.match(found.text, /1 line\(s\) contain/);
  assert.match(found.text, /\d+: .*"Id":1002/);
  assert.doesNotMatch(found.text, /Cedar/);
  const src = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/menu`, format: 'source' });
  assert.match(src.text, /<input id="parish">/);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ?').get(id).n, n, 'find and format use the page already fetched');
  const json = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/api/books?id=1002` });
  assert.match(json.text, /"key": 5001/);
  // script data, alone
  const d = scriptData('<script>var x = {"a": "}", b: [1, 2, {"c": "//not a comment"}]}; var y = [1];</script><script src="/x.js"></script>', 'https://example.org/');
  assert.deepEqual(d.blocks.map((b) => b.name), ['x'], 'short literals are left out');
  assert.ok(d.blocks[0].text.endsWith('"//not a comment"}]}'), 'brackets and slashes inside strings do not end the literal');
  db.close();
});

test('fetch_image turns a known viewer address into its image address; a web page is not kept as an image', async () => {
  assert.equal(imageAddress('https://arkivalieronline.rigsarkivet.dk/da/billedviser?bsid=111#111,222333'), 'https://api.rigsarkivet.dk/ao/v1/images/222333');
  assert.equal(imageAddress('https://arkivalieronline.rigsarkivet.dk/en/billedviser?epid=9#111,222333'), 'https://api.rigsarkivet.dk/ao/v1/images/222333');
  assert.equal(imageAddress(`${base}/scan/1.png`), `${base}/scan/1.png`, 'other addresses stay');
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  const bad = await callTool(db, 'fetch_image', { task_id: id, url: `${base}/viewer`, name: 'page.jpg' });
  assert.ok(bad.isError);
  assert.match(bad.text, /is a web page .*not an image. Open it with fetch_page/);
  db.close();
});

test('with the browser on, researchers claim each page: limits hold, sign-in sources open, forbidden ones stay closed, visits can be cited, a refusal blocks', async () => {
  const { db } = demo({ interval: 0.3 });
  let r = await O.startRound(db, { max: 1 });
  let id = r.tasks[0].id;
  const off = await callTool(db, 'browser_visit', { task_id: id, url: `${base}/record/1` });
  assert.ok(off.isError && /research\.browser is off/.test(off.text));
  assert.doesNotMatch(db.raw.prepare('SELECT brief_md FROM research_tasks WHERE id = ?').get(id).brief_md, /## The browser/);
  O.stopTask(db, id); O.closeRound(db, r.round);

  db.setSetting('research.browser', '1');
  S.upsertSource(db, { ...S.getSource(db, 'owner-site'), policy: { minIntervalSec: 0.3, maxPerTask: 10, maxParallelTasks: 1, cooldownSec: 0, dailyCap: 100 } });
  // a lead whose only source needs the owner's sign-in is taken now, by Claude Code (not by the API runner)
  assert.ok(O.selectLeads(db, { max: 5 }).take.some((x) => x.lead.id === 'owner-only'));
  assert.ok(!O.selectLeads(db, { max: 5, runner: 'api' }).take.some((x) => x.lead.id === 'owner-only'));
  r = await O.startRound(db, { max: 3 });
  const t = r.tasks.find((x) => x.lead === 'owner-only');
  id = t.id;
  const brief = (await callTool(db, 'get_task', { task_id: id })).text;
  assert.match(brief, /## The browser/);
  assert.match(brief, /browser_visit/);
  assert.match(brief, /Wait for its answer before you open the page/);
  assert.match(brief, /Owner-only site.*Needs the owner's sign-in: read it only in the browser/);

  // the fetch tools still cannot read a sign-in site; the browser can, page by page, paced
  const fetched = await callTool(db, 'fetch_page', { task_id: id, url: 'https://owner.example/record/7' });
  assert.ok(fetched.isError && /Open it in the browser instead/.test(fetched.text));
  const t0 = Date.now();
  const v1 = await callTool(db, 'browser_visit', { task_id: id, url: 'https://owner.example/record/7' });
  const v2 = await callTool(db, 'browser_visit', { task_id: id, url: 'https://owner.example/record/8' });
  assert.match(v1.text, /Go ahead/);
  assert.ok(!v2.isError);
  assert.ok(Date.now() - t0 >= 280, 'the second visit waited for the source\'s interval');
  const geni = await callTool(db, 'browser_visit', { task_id: id, url: 'https://www.geni.com/people/x/1' });
  assert.ok(geni.isError && /off limits/.test(geni.text));

  const f = await callTool(db, 'record_finding', { task_id: id, person_id: 'I2', title: 'Seen in the browser', kind: 'fact', confidence: 'probable', sources: [{ title: 'Record 7', url: 'https://owner.example/record/7' }] });
  assert.doesNotMatch(f.text, /WARNING/, 'a visited page can be cited');

  // signed out: it waits for the owner, who is asked once, and the answer opens it again
  const out = { task_id: id, url: 'https://owner.example/login', what: 'a sign-in page', signed_out: true };
  assert.match((await callTool(db, 'report_block', out)).text, /waits until the owner has signed in again/);
  const asked = S.signInQuestion(db, 'owner-site');
  await callTool(db, 'report_block', out);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM proposals WHERE json_extract(payload, '$.signIn') = 'owner-site'").get().n, 1, 'asked once');
  assert.match((await callTool(db, 'browser_visit', { task_id: id, url: 'https://owner.example/record/9' })).text, /signed out in the browser/);
  assert.match(O.sourceRoom(db, S.getSource(db, 'owner-site'), { browser: true }).why, /signed out/);
  O.decide(db, asked, true, { by: 'owner', note: 'Done' });
  assert.equal(S.getSource(db, 'owner-site').state, 'ok');
  assert.equal(O.sourceRoom(db, S.getSource(db, 'owner-site'), { browser: true }).why, null);

  const blocked = await callTool(db, 'report_block', { task_id: id, url: 'https://owner.example/record/9', what: 'a CAPTCHA' });
  assert.ok(!blocked.stop);
  assert.equal(S.getSource(db, 'owner-site').state, 'blocked');
  assert.match((await callTool(db, 'browser_visit', { task_id: id, url: 'https://owner.example/record/9' })).text, /is blocked/);
  assert.notEqual(O.getTask(db, id).status, 'stopped');

  // the round's prompts name the browser
  const status = await callTool(db, 'research_status', {});
  assert.match(status.text, /browser on/);
  db.close();
});

test('a page that builds itself with JavaScript can be rendered in a headless browser, under the same rules', async (t) => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  const plain = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/app` });
  assert.doesNotMatch(plain.text, /Burials 1901/);
  const res = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/app`, render: true });
  if (res.isError && /not available/.test(res.text)) { db.close(); return t.skip(res.text); }
  try {
    assert.ok(!res.isError, res.text);
    assert.match(res.text, /# Burials 1901/);
    assert.match(res.text, /Anna Example, aged 51/);
    const rows = db.raw.prepare("SELECT kind, status FROM source_requests WHERE task_id = ? AND url LIKE '%/app'").all(id);
    assert.deepEqual(rows.map((x) => x.kind), ['page', 'render']);
    const rec = await callTool(db, 'record_finding', { task_id: id, person_id: 'I1', title: 'Burial', kind: 'event', confidence: 'possible', sources: [{ url: `${base}/app` }] });
    assert.doesNotMatch(rec.text, /WARNING/);
  } finally {
    await closeRenderer();
    db.close();
  }
});

// a minimal MCP client over in-memory streams
function mcpClient(db) {
  const input = new PassThrough(), output = new PassThrough();
  const done = serveMcp(db, { input, output });
  let buf = '', id = 0;
  const waiting = new Map();
  output.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(msg.id)?.(msg); waiting.delete(msg.id); }
  });
  const request = (method, params = {}) => new Promise((resolve) => { const n = ++id; waiting.set(n, resolve); input.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  const call = async (name, args = {}) => (await request('tools/call', { name, arguments: args })).result;
  return { request, call, close: async () => { input.end(); await done; }, notify: (method) => input.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`) };
}

test('a whole round from Claude Code over MCP: brief, fetch, image, findings, proposals, report; nothing outside the database', async () => {
  const { db, dir } = demo();
  const before = fs.readdirSync(dir).sort();
  const c = mcpClient(db);
  const init = await c.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'familykeeper');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  c.notify('notifications/initialized');
  const names = (await c.request('tools/list')).result.tools.map((t) => t.name);
  for (const n of ['start_round', 'get_task', 'fetch_page', 'fetch_image', 'record_finding', 'finish_task', 'ask_owner']) assert.ok(names.includes(n), n);
  assert.ok(!names.some((n) => /web_fetch|shell|bash/.test(n)));
  assert.equal((await c.request('nope/nothing')).error.code, -32601);

  const start = await c.call('start_round', { max_tasks: 1 });
  const id = Number(start.content[0].text.match(/## Task (\d+)/)[1]);
  const brief = (await c.call('get_task', { task_id: id })).content[0].text;
  assert.match(brief, /Carl Example/);
  assert.match(brief, /Demo parish archive/);
  assert.match(brief, /may be living/i);
  assert.equal(O.getTask(db, id).status, 'running');

  const page = (await c.call('fetch_page', { task_id: id, url: `${base}/record/12` })).content[0].text;
  assert.match(page, /Carl, son of Bo Example and Anna/);
  assert.match(page, new RegExp(`\\(${base}/scan/12.png\\)`.replace(/[.]/g, '\\.')));
  assert.doesNotMatch(page, /bad\(\)/);
  const img = await c.call('fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1875-baptism-carl.png', crop: { left: 0, top: 0, width: 0.5, height: 0.5 } });
  assert.equal(img.content[1].type, 'image');
  assert.match(img.content[0].text, /1875-baptism-carl\.jpg/);
  // view "none" only keeps it (nothing for the model to look at); "small" gives a smaller copy
  const kept = await c.call('fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1875-baptism-carl-page.png', view: 'none' });
  assert.equal(kept.content.length, 1);
  assert.match(kept.content[0].text, /Kept as 1875-baptism-carl-page\.png/);
  const small = await c.call('fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1875-baptism-carl-small.png', view: 'small' });
  assert.equal(small.content[1].type, 'image');
  assert.equal((await c.call('fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: 'x.png', view: 'huge' })).isError, true);
  const f = await c.call('record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { raw: '1875', iso: '1875' }, confidence: 'confirmed',
    conflictsWith: 'The tree has no baptism.', images: ['1875-baptism-carl.jpg'], sources: [{ title: 'Demo parish book 1875', url: `${base}/record/12`, citation: 'No. 12' }] });
  assert.match(f.content[0].text, /Recorded carl-baptism-f1/);
  await c.call('record_no_result', { task_id: id, source: 'Demo parish archive', query: 'Carl Example confirmation 1889' });
  const q = await c.call('ask_owner', { task_id: id, question: 'Do you have Carl\'s confirmation certificate?', only: 'has', steps: ['Look among the family papers.', 'Photograph both sides.'] });
  assert.match(q.content[0].text, /Asked/);
  const fin = await c.call('finish_task', { task_id: id, summary: 'Carl was baptised in 1875.', open_questions: ['Find his confirmation in 1889.'] });
  assert.equal(fin.isError, false, fin.content[0].text);

  // stored in the database as a research group, checked like any other
  const v = dbVfs(db);
  const g = v.json('research/carl-baptism.json');
  assert.equal(g.people['I3'].findings[0].id, 'carl-baptism-f1');
  assert.equal(g.people['I3'].findings[0].images[0].file, 'images/carl-baptism/1875-baptism-carl.jpg');
  assert.ok(v.exists('research/images/carl-baptism/1875-baptism-carl.jpg'));
  assert.match(v.text('research/carl-baptism.md'), /Baptised 1875/);
  const tree = JSON.parse((await import('../core/materialize.mjs')).treeJson(db).json);
  assert.equal(tree.people['I3'].research.findings[0].title, 'Baptised 1875');
  // proposals: the conflict, the lead, the open question as a new lead, the question for the owner
  const kinds = S.listProposals(db, 'open').map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['lead-state', 'new-lead', 'question', 'tree-fix']);
  assert.equal(S.getLead(db, 'carl-baptism').state, 'ready', 'manual mode: the plan changes only on approval');
  // the round closed by itself
  const round = db.raw.prepare('SELECT * FROM research_rounds WHERE id = ?').get(O.getTask(db, id).round_id);
  assert.equal(round.status, 'done');
  assert.match(round.report_md, /1 finding/);
  assert.equal((await c.call('get_task', { task_id: id })).isError, true);
  await c.close();
  // nothing was written next to the database but its own files
  assert.deepEqual(fs.readdirSync(dir).filter((f) => !/^demo\.fkdb(-wal|-shm)?$/.test(f) && !before.includes(f)), []);
  db.close();
});

test('without sub-agents (claude.ai over the remote endpoint): a round is one task, done in the conversation; readings and the plan go to new conversations', async () => {
  const { db } = demo();
  db.setSetting('research.browser', '1');
  const ctx = { remote: true, subAgents: false, actor: 'agent:claude-ai', runner: 'claude-ai', agentsDir: tmpdir('no-agents') };
  const status = await callTool(db, 'research_status', {}, ctx);
  assert.doesNotMatch(status.text, /familykeeper research agents/, 'the server cannot see the agents of a remote session');
  const start = await callTool(db, 'start_round', { max_tasks: 3 }, ctx);
  assert.equal(start.isError, undefined, start.text);
  assert.match(start.text, /Do this task yourself, now, in this conversation: call get_task with task_id (\d+)/);
  assert.doesNotMatch(start.text, /sub-agent|subagent_type/);
  const id = Number(start.text.match(/task_id (\d+)/)[1]);
  const task = O.getTask(db, id);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM research_tasks WHERE round_id = ?').get(task.round_id).n, 1);
  assert.equal(task.runner, 'claude-ai');
  assert.doesNotMatch(task.brief_md, /Claude in Chrome/, 'claude.ai has no browser of the owner\'s');
  await callTool(db, 'get_task', { task_id: id }, ctx);
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` }, ctx);
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { raw: '1875', iso: '1875' }, confidence: 'confirmed',
    sources: [{ title: 'Demo parish book 1875', url: `${base}/record/12`, citation: 'No. 12' }] }, ctx);
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Carl was baptised in 1875.' }, ctx);
  const v = await callTool(db, 'verify_round', {}, ctx);
  assert.equal(v.isError, undefined, v.text);
  assert.match(v.text, /new conversation: "Call the familykeeper tool plan_round with round_id \d+/);
  assert.doesNotMatch(v.text, /subagent_type/);
  // with sub-agents (Claude Code anywhere), the round runs in parallel and the prompt names the agents to use
  const code = { remote: true, subAgents: true, actor: 'agent:claude-code', runner: 'claude-code' };
  const next = await callTool(db, 'start_round', {}, code);
  assert.match(next.text, /Round \d+ started/, next.text);
  assert.match(next.text, /subagent_type "familykeeper-researcher-browser"/);
  assert.match(next.text, /familykeeper research agents/);
  db.close();
});

test('shortTitle: the first sentence, or a cut at a whole word, never after an abbreviation', () => {
  assert.equal(shortTitle('  Short   one. '), 'Short one.');
  const t = shortTitle(`Add Peter Smith (b. 3 May 1801, d. 1870) to the tree as Mary's first husband and the boy's stepfather in St. John's. ${'More words here. '.repeat(10)}`);
  assert.equal(t, "Add Peter Smith (b. 3 May 1801, d. 1870) to the tree as Mary's first husband and the boy's stepfather in St. John's.");
  const cut = shortTitle('word '.repeat(60));
  assert.ok(cut.length <= 140 && cut.endsWith('word…'), cut);
});

test('approving proposals changes the plan; autonomous mode applies plan changes at once', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/1` });   // searched, and found nothing
  const long = `Read the 1887 marriage of Carl and Anna (b. 2 Mar 1856, St. Mary's parish), with the witnesses and remarks, to settle her parents. Then look for their first child.`;
  await callTool(db, 'finish_task', { task_id: id, summary: 'Nothing found.', open_questions: ['Try the 1880 census.', long, 'Where did Anna Example live as a widow?'] });
  const askedOf = (start) => S.listProposals(db, 'open').find((p) => p.kind === 'new-lead' && p.payload.title.startsWith(start)).payload.people;
  assert.deepEqual([askedOf('Try the 1880'), askedOf('Where did Anna')], [['I3'], ['I1']], 'about whom the question names, else the people of the lead');
  // a long question: its first sentence is the title, and the whole question is kept in why
  const longLead = S.listProposals(db, 'open').find((p) => p.kind === 'new-lead' && p.payload.title.startsWith('Read the 1887'));
  assert.equal(longLead.payload.title, long.slice(0, long.indexOf(' Then')));
  assert.ok(longLead.payload.why.startsWith(long));
  const lead = S.listProposals(db, 'open').find((p) => p.kind === 'lead-state');
  O.decide(db, lead.id, true, { by: 'test' });
  assert.equal(S.getLead(db, 'carl-baptism').state, 'done');
  const nl = S.listProposals(db, 'open').find((p) => p.kind === 'new-lead' && p.payload.title === 'Try the 1880 census.');
  O.decide(db, nl.id, true, { by: 'test' });
  assert.ok(S.listLeads(db).some((l) => l.title === 'Try the 1880 census.' && l.state === 'ready'));
  O.decide(db, longLead.id, true, { by: 'test' });
  assert.ok(S.listLeads(db).some((l) => l.title === longLead.payload.title && l.why.startsWith(long)));
  assert.throws(() => O.decide(db, nl.id, false), /approved already/);
  assert.ok(db.auditLog(20).some((a) => a.action === 'research.proposal.approve'));

  db.setSetting('research.mode', 'autonomous');
  const r2 = await O.startRound(db, { max: 1 });
  await fetchForTask(db, { taskId: r2.tasks[0].id, url: `${base}/record/2` });
  await callTool(db, 'finish_task', { task_id: r2.tasks[0].id, summary: 'Done.' });
  assert.equal(S.getLead(db, r2.tasks[0].lead).state, 'done');
  db.close();
});

test('the built-in runner drives an agent through the tools, logs cost and transcript, and stops at the budget', async () => {
  const { db } = demo();
  // a stand-in for the Claude API: a scripted researcher
  const seen = [];
  const script = () => [
    [{ type: 'text', text: 'Looking in the parish book.' }, { type: 'tool_use', id: 'u1', name: 'fetch_page', input: { url: `${base}/record/12` } }],
    [{ type: 'tool_use', id: 'u2', name: 'record_finding', input: { person_id: 'I3', title: 'Baptised 1875', kind: 'event', confidence: 'confirmed', sources: [{ title: 'Parish book', url: `${base}/record/12` }] } }],
    [{ type: 'tool_use', id: 'u3', name: 'finish_task', input: { summary: 'Found the baptism.' } }],
  ];
  const client = (steps, usage = { input_tokens: 1000, output_tokens: 200 }) => apiClient(async (p) => {
    seen.push(JSON.parse(JSON.stringify(p)));
    const content = steps.shift() || [{ type: 'text', text: 'done' }];
    return { content, usage, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
  });
  const r = await O.startRound(db, { max: 2, runner: 'api' });
  const [a, b] = r.tasks.map((t) => t.id);
  const t = await runTask(db, a, { client: client(script(a)) });
  assert.equal(t.status, 'done');
  assert.equal(t.result.findings, 1);
  assert.ok(t.cost_usd > 0);
  assert.ok(t.transcript_sha);
  assert.equal(JSON.parse(mediaStore(db).get(t.transcript_sha)).messages.length > 3, true);
  assert.equal(mediaStore(db).dropOrphans(), 0, 'only the last copy of the conversation is kept');
  const tools = seen[0].tools;
  assert.ok(tools.some((x) => x.type === 'web_search_20260318' && x.blocked_domains.includes('geni.com')));
  assert.ok(!tools.some((x) => /web_fetch/.test(x.type || '') || x.name === 'get_task'));
  assert.match(seen[0].messages[0].content[0].text, /Carl Example/);
  assert.equal(seen[1].messages.at(-1).content[0].type, 'tool_result');

  // the second task: one turn costs $4, the task budget is $3, so it stops before the next turn
  db.setSetting('research.budget.usdPerTask', '3');
  const steps = [[{ type: 'tool_use', id: 'v1', name: 'fetch_page', input: { url: `${base}/record/2` } }], [{ type: 'tool_use', id: 'v2', name: 'fetch_page', input: { url: `${base}/record/3` } }]];
  const t2 = await runTask(db, b, { client: client(steps, { input_tokens: 1_000_000, output_tokens: 0 }) });
  assert.match(t2.error, /budget/);
  assert.equal(steps.length, 1, 'no second turn');
  assert.equal(db.raw.prepare('SELECT status FROM research_rounds WHERE id = ?').get(r.round).status, 'done');
  db.close();
});

test('a blocked source with a test query comes back only when the query passes', async () => {
  const { db } = demo();
  S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), state: 'blocked', blocked_until: new Date(Date.now() - 1000).toISOString(), canary: { url: `${base}/canary`, mustMatch: ['parish of Demo'] } });
  await assert.rejects(fetchForTask(db, { url: `${base}/record/1` }), /test query/);
  const r = await O.startRound(db, { max: 1 });
  assert.equal(r.checks[0].ok, true);
  assert.equal(S.getSource(db, 'demo-archive').state, 'ok');
  assert.ok(r.round);
  db.close();
});

test('a lead is not taken again while its last task waits for a decision or a task works on it', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  assert.match(O.selectLeads(db).skipped.find((x) => x.lead.id === 'carl-baptism').reason, /working on it/);
  await fetchForTask(db, { taskId: r.tasks[0].id, url: `${base}/record/1` });
  await callTool(db, 'finish_task', { task_id: r.tasks[0].id, summary: 'x' });
  assert.match(O.selectLeads(db).skipped.find((x) => x.lead.id === 'carl-baptism').reason, /waits for your decision/);
  O.decide(db, S.listProposals(db, 'open').find((p) => p.kind === 'lead-state').id, false, { by: 'test' });
  assert.ok(O.selectLeads(db).take.some((x) => x.lead.id === 'carl-baptism'));
  db.close();
});

/** Requests made earlier, at the given ages in hours (outside any task, as a test query would be). */
function pastRequests(db, hours, source = 'demo-archive') {
  for (const h of hours) db.raw.prepare('INSERT INTO source_requests (task_id, source_id, kind, url, at, status) VALUES (NULL, ?, ?, ?, ?, 200)').run(source, 'page', `${base}/old`, new Date(Date.now() - h * 3600e3).toISOString());
}

test('a used-up archive names the time when enough for a task are free, not when the first request is', () => {
  const { db } = demo();
  pastRequests(db, [23, 20, ...Array(28).fill(1)]);   // of 30 a day; a task needs 2, so not before the second is a day old
  S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), policy: { ...S.getSource(db, 'demo-archive').policy, dailyCap: 30 } });
  const s = O.overview(db).sources.find((x) => x.id === 'demo-archive'), inHours = (at) => Math.round((Date.parse(at) - Date.now()) / 3600e3);
  assert.deepEqual([s.requestsLeft, s.needs, inHours(s.freeAt)], [0, 2, 4]);
  const { reason, until } = O.selectLeads(db).skipped.find((x) => x.lead.id === 'carl-baptism');
  assert.match(reason, /used up; enough for a task \(about 2\) are free at/);
  if (until) assert.equal(inHours(until), 4);
  db.close();
});

test('the daily request budget: status shows what is used and when a round can start; no round starts that would stop at once', async () => {
  const { db } = demo();
  pastRequests(db, [23, 23, 22, ...Array(12).fill(1)]);   // 15 requests in the last 24 hours
  // a source whose own daily cap is used up waits, and says until when
  S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), policy: { ...S.getSource(db, 'demo-archive').policy, dailyCap: 15 } });
  assert.match(O.selectLeads(db).skipped.find((x) => x.lead.id === 'carl-baptism').reason, /its 15 requests a day are used up; enough for a task \(about 1\) are free at \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
  S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), policy: { ...S.getSource(db, 'demo-archive').policy, dailyCap: 100 } });

  // a budget of 16: one left, and a round needs 2 (an eighth of the budget); the first old request frees in about an hour
  db.setSetting('research.budget.requestsPerDay', '16');
  const b = O.requestBudget(db);
  assert.deepEqual([b.used, b.left, b.need], [15, 1, 2]);
  assert.ok(Math.abs(Date.parse(b.enoughAt) - (Date.now() + 3600e3)) < 60e3, `enoughAt ${b.enoughAt}`);
  const sel = O.selectLeads(db);
  assert.equal(sel.take.length, 0);
  assert.match(sel.skipped.find((x) => x.lead.id === 'carl-baptism').reason, /budget is nearly used up \(1 of 16 left; a round needs 2\); a round can start at/);
  assert.match(sel.skipped.find((x) => x.lead.id === 'owner-only').reason, /only the owner/, 'other reasons stay');
  const r = await O.startRound(db);
  assert.equal(r.round, null);
  assert.match(r.message, /^No round now: the daily request budget/);
  const status = (await callTool(db, 'research_status', {})).text;
  assert.match(status, /Requests in the last 24 hours: 15 of the daily budget of 16 \(1 left; a round needs 2\)\. Enough are free for a round at/);
  assert.match(status, /Next round would take:\n- nothing/);

  // with room for a round, the round starts; at the budget, a request is refused with the time it frees up
  db.setSetting('research.budget.requestsPerDay', '800');
  const round = await O.startRound(db, { max: 2 });
  const [a, c] = round.tasks.map((t) => t.id);
  db.setSetting('research.budget.requestsPerDay', '16');
  await fetchForTask(db, { taskId: a, url: `${base}/record/1` });
  await assert.rejects(fetchForTask(db, { taskId: a, url: `${base}/record/2` }), (e) => e instanceof ToolError && e.stop && /16 requests a day is used up until \d{4}-\d\d-\d\d \d\d:\d\d UTC/.test(e.message));

  // the task that read nothing leaves its lead as it was, with nothing to decide; the other proposes its lead state
  await callTool(db, 'finish_task', { task_id: c, summary: 'Not researched: the budget was used up.', open_questions: ['Repeat this lead.'] });
  await callTool(db, 'finish_task', { task_id: a, summary: 'Read one record.' });
  const proposals = S.listProposals(db, 'open');
  const leadOf = (id) => round.tasks.find((t) => t.id === id).lead;
  assert.equal(proposals.filter((p) => p.payload?.lead === leadOf(c) || p.payload?.from === O.getTask(db, c).group_id).length, 0);
  assert.equal(S.getLead(db, leadOf(c)).state, 'ready');
  assert.ok(proposals.some((p) => p.kind === 'lead-state' && p.payload.lead === leadOf(a)));
  assert.ok(S.listEvents(db).some((e) => /researched nothing/.test(e.text)));
  db.close();
});

test("a source's pause after a round holds for every request of a later round, not within the round, and a test query does not start it", async () => {
  const { db } = demo();
  S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), policy: { ...S.getSource(db, 'demo-archive').policy, cooldownSec: 3600 } });
  pastRequests(db, [0]);   // a test query just now
  assert.ok(O.selectLeads(db).take.some((x) => x.lead.id === 'carl-baptism'), 'a test query does not start the pause');

  const one = await O.startRound(db, { max: 1 });
  const a = one.tasks[0].id;
  await fetchForTask(db, { taskId: a, url: `${base}/record/1` });
  await fetchForTask(db, { taskId: a, url: `${base}/record/2` });   // the round's own requests do not hold it up
  await callTool(db, 'finish_task', { task_id: a, summary: 'x' });
  assert.match(O.selectLeads(db).skipped.find((x) => x.lead.id === 'anna-death').reason, /resting until/);

  // a later round, started for another lead, cannot reach the resting source anyway
  S.upsertLead(db, 'example-branch', { id: 'elsewhere', title: 'Somewhere else', state: 'ready', priority: 1, where: 'a library', people: ['I2'] }, 3);
  const two = await O.startRound(db, { max: 1 });
  assert.deepEqual(two.tasks.map((t) => t.lead), ['elsewhere']);
  await assert.rejects(fetchForTask(db, { taskId: two.tasks[0].id, url: `${base}/record/3` }), (e) => e instanceof ToolError && !e.stop && /rests 60 min after a round, until \d{4}-\d\d-\d\d \d\d:\d\d UTC/.test(e.message));
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ?').get(two.tasks[0].id).n, 0);
  db.close();
});
