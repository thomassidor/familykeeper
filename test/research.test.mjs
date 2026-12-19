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
import { fetchForTask, ToolError, privateIp } from '../core/research/fetcher.mjs';
import { callTool } from '../core/research/tools.mjs';
import { serveMcp } from '../core/research/mcp.mjs';
import { runTask } from '../core/research/runner-api.mjs';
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
    if (req.url === '/captcha') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<p>Unusual traffic from your network. Please solve the CAPTCHA.</p>'); }
    if (req.url === '/login') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<main><form><input name="u"><input type="password" name="p"></form></main>'); }
    if (req.url === '/canary') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<main>Results: Example, parish of Demo</main>'); }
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

test('a refusal blocks the source and stops every task that uses it', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 2 });
  const [a, b] = r.tasks.map((t) => t.id);
  await assert.rejects(fetchForTask(db, { taskId: a, url: `${base}/refuse` }), (e) => e.stop && /refused/.test(e.message));
  assert.equal(S.getSource(db, 'demo-archive').state, 'blocked');
  assert.equal(O.getTask(db, a).status, 'stopped');
  assert.equal(O.getTask(db, b).status, 'stopped', 'the other task on the same archive stops too');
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
  const c = await callTool(db, 'fetch_page', { task_id: id, url: `${base}/captcha` });
  assert.ok(c.isError && c.stop);
  assert.equal(S.getSource(db, 'demo-archive').state, 'blocked');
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
  const none = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'No source', kind: 'event', confidence: 'possible', sources: [] });
  assert.ok(none.isError);
  db.close();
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
  const f = await c.call('record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { raw: '1875', iso: '1875' }, confidence: 'confirmed',
    conflictsWith: 'The tree has no baptism.', images: ['1875-baptism-carl.jpg'], sources: [{ title: 'Demo parish book 1875', url: `${base}/record/12`, citation: 'No. 12' }] });
  assert.match(f.content[0].text, /Recorded carl-baptism-f1/);
  await c.call('record_no_result', { task_id: id, source: 'Demo parish archive', query: 'Carl Example confirmation 1889' });
  const q = await c.call('ask_owner', { task_id: id, question: 'Do you have Carl\'s confirmation certificate?' });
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

test('approving proposals changes the plan; autonomous mode applies plan changes at once', async () => {
  const { db } = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await callTool(db, 'finish_task', { task_id: id, summary: 'Nothing found.', open_questions: ['Try the 1880 census.'] });
  const lead = S.listProposals(db, 'open').find((p) => p.kind === 'lead-state');
  O.decide(db, lead.id, true, { by: 'test' });
  assert.equal(S.getLead(db, 'carl-baptism').state, 'done');
  const nl = S.listProposals(db, 'open').find((p) => p.kind === 'new-lead');
  O.decide(db, nl.id, true, { by: 'test' });
  assert.ok(S.listLeads(db).some((l) => l.title === 'Try the 1880 census.' && l.state === 'ready'));
  assert.throws(() => O.decide(db, nl.id, false), /approved already/);
  assert.ok(db.auditLog(20).some((a) => a.action === 'research.proposal.approve'));

  db.setSetting('research.mode', 'autonomous');
  const r2 = await O.startRound(db, { max: 1 });
  await callTool(db, 'finish_task', { task_id: r2.tasks[0].id, summary: 'Done.' });
  assert.equal(S.getLead(db, r2.tasks[0].lead).state, 'done');
  db.close();
});

test('the built-in runner drives an agent through the tools, logs cost and transcript, and stops at the budget', async () => {
  const { db } = demo();
  // a stand-in for the Claude API: a scripted researcher
  const seen = [];
  const script = (id) => [
    [{ type: 'text', text: 'Looking in the parish book.' }, { type: 'tool_use', id: 'u1', name: 'fetch_page', input: { url: `${base}/record/12` } }],
    [{ type: 'tool_use', id: 'u2', name: 'record_finding', input: { person_id: 'I3', title: 'Baptised 1875', kind: 'event', confidence: 'confirmed', sources: [{ title: 'Parish book', url: `${base}/record/12` }] } }],
    [{ type: 'tool_use', id: 'u3', name: 'finish_task', input: { summary: 'Found the baptism.' } }],
  ];
  const client = (steps, usage = { input_tokens: 1000, output_tokens: 200 }) => ({ beta: { messages: { create: async (p) => {
    seen.push(JSON.parse(JSON.stringify(p)));
    const content = steps.shift() || [{ type: 'text', text: 'done' }];
    return { content, usage, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
  } } } });
  const r = await O.startRound(db, { max: 2, runner: 'api' });
  const [a, b] = r.tasks.map((t) => t.id);
  const t = await runTask(db, a, { client: client(script(a)) });
  assert.equal(t.status, 'done');
  assert.equal(t.result.findings, 1);
  assert.ok(t.cost_usd > 0);
  assert.ok(t.transcript_sha);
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
  await callTool(db, 'finish_task', { task_id: r.tasks[0].id, summary: 'x' });
  assert.match(O.selectLeads(db).skipped.find((x) => x.lead.id === 'carl-baptism').reason, /waits for your decision/);
  O.decide(db, S.listProposals(db, 'open').find((p) => p.kind === 'lead-state').id, false, { by: 'test' });
  assert.ok(O.selectLeads(db).take.some((x) => x.lead.id === 'carl-baptism'));
  db.close();
});
