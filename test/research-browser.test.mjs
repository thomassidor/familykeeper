// The research browser: the passes the site signs, the round that uses it, and the browser itself on a small website
// served from this process. The parts with a browser are skipped where there is none (FAMILYKEEPER_BROWSER names one).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { newKey, signPass, passChecker } from '../core/browser/pass.mjs';
import { startEgress } from '../core/browser/egress.mjs';
import { startService, newToken, hashToken } from '../core/browser/service.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { ownBrowserKey } from '../core/research/fetcher.mjs';
import { callTool } from '../core/research/tools.mjs';
import { AGENTS, installAgents } from '../core/research/agents.mjs';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { tmpdir } from './helpers.mjs';

process.env.FAMILYKEEPER_AGENTS_DIR = tmpdir('agents');
installAgents(process.env.FAMILYKEEPER_AGENTS_DIR);

test('a pass is good for one page, once, for a short time, and only from the site whose key the browser has', () => {
  const { key, publicKey } = newKey(), check = passChecker(publicKey);
  assert.match(publicKey, /^[\w-]{43}$/);
  const pass = signPass(key, { task: 7, url: 'https://archive.example/a?b=1', domains: ['archive.example'] });
  assert.deepEqual(check(pass), { task: 7, url: 'https://archive.example/a?b=1', domains: ['archive.example'] });
  assert.throws(() => check(pass), /used already/);
  assert.throws(() => check(signPass(key, { task: 7, url: 'https://archive.example/' }, { ms: -1 })), /run out/);
  assert.throws(() => check(signPass(newKey().key, { task: 7, url: 'https://archive.example/' })), /not a pass/);
  const [body, sig] = signPass(key, { task: 7, url: 'https://archive.example/' }).split('.');
  const other = Buffer.from(Buffer.from(body, 'base64url').toString().replace('archive.example', 'another.example')).toString('base64url');
  assert.throws(() => check(`${other}.${sig}`), /not a pass/);
  for (const x of ['', null, 'x', 'a.b.c', `${body}.`]) assert.throws(() => check(x), /not a pass/);
});

// ---------- the site's side ----------

function family() {
  const db = openDb(tmpdir('own-browser') + '/family.fkdb', { create: true });
  dbVfs(db).write('sources/family.ged', Buffer.from('0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Anna /Example/\n1 BIRT\n2 DATE 1850\n1 DEAT\n2 DATE 1901\n0 TRLR\n'));
  const site = (id, access) => S.upsertSource(db, { id, name: `The ${id}`, url: `https://${id}.example/`, domains: [`${id}.example`], access, state: 'ok', policy: { minIntervalSec: 0, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100 } });
  site('signedin', 'owner'); site('elsewhere', 'login');
  S.upsertArea(db, { id: 'a', title: 'Area' });
  for (const id of ['signedin', 'elsewhere']) S.upsertLead(db, 'a', { id: `lead-${id}`, title: `Find the baptism of Anna in the ${id}`, where: `The ${id}`, people: ['I1'], state: 'ready', priority: 2 });
  db.setSetting('research.allowPrivateHosts', '1');
  return db;
}

test('a round with the research browser takes only sites the owner is signed in to there, and gives a pass for each page', async () => {
  const db = family();
  await assert.rejects(O.startRound(db, { browser: 'own' }), /research\.ownBrowser/);
  db.setSetting('research.ownBrowser', '1');
  db.setSetting('research.ownBrowserSites', 'https://www.signedin.example/, other.example');
  db.setSetting('research.browser', '1');   // the owner's Chrome, on another computer
  assert.deepEqual(O.selectLeads(db, { max: 5 }).take.map((x) => x.lead.id).sort(), ['lead-elsewhere', 'lead-signedin'], 'the owner\'s Chrome reads both, as before');
  assert.deepEqual(O.selectLeads(db, { max: 5, browser: 'none' }).take, []);

  const status = (await callTool(db, 'research_status', {})).text;
  assert.ok(status.includes(ownBrowserKey(db)) && /Signed in there: signedin\.example, other\.example/.test(status));
  const start = await callTool(db, 'start_round', { max_tasks: 5, browser: 'own' });
  assert.match(start.text, /familykeeper-researcher-own-browser/, start.text);
  assert.doesNotMatch(start.text, /Claude in Chrome/);
  const tasks = db.raw.prepare('SELECT * FROM research_tasks').all();
  assert.deepEqual(tasks.map((t) => [t.lead_id, t.browser]), [['lead-signedin', 'own']]);
  const task_id = tasks[0].id, brief = (await callTool(db, 'get_task', { task_id })).text;
  assert.match(brief, /You have the research browser/);
  assert.doesNotMatch(brief, /Claude in Chrome/);

  const visit = await callTool(db, 'browser_visit', { task_id, url: 'https://signedin.example/book?page=4' });
  const pass = /^pass: (\S+)$/m.exec(visit.text)?.[1];
  assert.deepEqual(passChecker(ownBrowserKey(db))(pass), { task: task_id, url: 'https://signedin.example/book?page=4', domains: ['signedin.example'] });
  const no = await callTool(db, 'browser_visit', { task_id, url: 'https://elsewhere.example/tree' });
  assert.ok(no.isError && /has not signed in to it in the research browser/.test(no.text), no.text);
  assert.ok(!/^pass:/m.test(no.text));

  await callTool(db, 'report_block', { task_id, url: 'https://signedin.example/login', what: 'a sign-in page', signed_out: true });
  const asked = db.raw.prepare("SELECT payload FROM proposals WHERE id = ?").get(S.signInQuestion(db, 'signedin'));
  assert.match(JSON.parse(asked.payload).question, /in the research browser/);
  db.close();
});

test('a round without a browser says so; the key for passes is a secret', async () => {
  const db = family();
  db.setSetting('research.browser', '1');
  S.upsertSource(db, { ...S.getSource(db, 'signedin'), access: 'open' });
  const r = await O.startRound(db, { browser: 'none', max: 1 });
  const no = await callTool(db, 'browser_visit', { task_id: r.tasks[0].id, url: 'https://signedin.example/x' });
  assert.match(no.text, /This round has no browser/);
  ownBrowserKey(db);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM settings WHERE key = 'research.ownBrowserKey'").get().n, 0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM secrets WHERE key = 'research.ownBrowserKey'").get().n, 1);
  const own = AGENTS['familykeeper-researcher-own-browser'].tools;
  assert.ok(own.includes('mcp__familykeeper-browser__open') && !own.some((t) => /sign_in_page|forget|claude-in-chrome|Bash|WebFetch/.test(t)));
  db.close();
});

// ---------- the browser ----------

let site, base, got = [];
before(async () => {
  site = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      got.push(`${req.method} ${req.headers.host.split(':')[0]}${req.url}${body ? ` ${body}` : ''}`);
      const html = (h) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(`<!doctype html><title>Test</title>${h}`); };
      const port = req.socket.localPort;
      if (req.url === '/away') { res.writeHead(302, { Location: `http://localhost:${port}/other` }); return res.end(); }
      if (req.url === '/moved') { res.writeHead(302, { Location: '/book' }); return res.end(); }
      if (req.url === '/login') return html('<form method=post action=/in><input name=u aria-label=Name><input name=p type=password aria-label=Password><button>Sign in</button></form>');
      if (req.url === '/form') return html('<form method=post action=/result><input name=q aria-label="Family name"><button>Search</button></form>');
      if (req.url === '/result') return html(`<h1>Result for ${body.replace(/[^\w=]/g, '')}</h1>`);
      if (req.url === '/script') return html('<h1>Here</h1><script>setTimeout(() => { location.href = "/hidden"; }, 50)</script>');
      if (req.url === '/long') return html(`<p>${'A line of the register. '.repeat(1500)}The last entry: Oswin Quarrel. ${'More lines. '.repeat(200)}</p>`);
      return html(`<h1>Book ${req.url}</h1><a href="/page/5">Next page</a> <a href="/tab" target=_blank>In a new tab</a><img alt=scan width=200 height=100 src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`);
    });
  });
  await new Promise((r) => site.listen(0, r));
  base = `http://127.0.0.1:${site.address().port}`;
});
after(() => { site.close(); site.closeAllConnections(); });

test('the browser\'s way out leads to websites only, not to the home network', async () => {
  const out = await startEgress();
  const via = (path, connect) => new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: out.port, ...(connect ? { method: 'CONNECT', path } : { path }) });
    req.on('response', (r) => { r.resume(); resolve(r.statusCode); }).on('connect', (r, s) => { s.destroy(); resolve(r.statusCode); }).on('error', () => resolve('cut')).end();
  });
  got = [];
  assert.equal(await via(`${base}/`), 403);
  for (const h of ['127.0.0.1:443', '192.168.1.1:80', '[::1]:443', 'localhost:443', '10.0.0.5:22']) assert.equal(await via(h, true), 403, h);
  assert.deepEqual(got, []);
  await out.close();
});

const EXE = [process.env.FAMILYKEEPER_BROWSER, '/usr/bin/google-chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((f) => f && fs.existsSync(f)) || null;
const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

async function service(t) {
  if (!EXE) { t.skip('no browser on this machine'); return null; }
  const { key, publicKey } = newKey(), { token, hash } = newToken(), log = [], screenPort = await freePort();
  const s = await startService({ key: publicKey, tokenHash: hash, dir: tmpdir('research-browser'), port: 0, screenPort, host: '127.0.0.1', exe: EXE, headless: true, local: true, log: (x) => log.push(x) });
  t.after(() => s.close());
  const post = (auth, body) => fetch(`http://127.0.0.1:${s.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }) });
  const call = async (name, args = {}) => { const { result } = await (await post(token, { method: 'tools/call', params: { name, arguments: args } })).json(); return { text: result.content[0].text, image: result.content[1], isError: result.isError }; };
  const pass = (path) => signPass(key, { task: 1, url: base + path, domains: ['127.0.0.1'] });
  return { s, call, pass, post, log, screenPort, ref: (text, name) => new RegExp(`${name}"[^\\n]*\\[ref=(\\w+)\\]`).exec(text)?.[1] };
}

test('the research browser opens only what it has a pass for', { timeout: 120_000 }, async (t) => {
  const x = await service(t);
  if (!x) return;
  const { call, pass, post, ref } = x;
  assert.equal((await post(null, { method: 'tools/list' })).status, 401);
  assert.equal((await post('wrong', { method: 'tools/list' })).status, 401);
  got = [];
  assert.match((await call('open', { pass: 'made.up' })).text, /not a pass/);
  assert.deepEqual(got, []);

  const p = await call('open', { pass: pass('/book') });
  assert.match(p.text, /^tab 1: .*\/book/, p.text);
  assert.match(p.text, /Book \/book/);
  // a link, also one that wants a new tab, is stopped and named; a click with a pass follows it
  const stopped = await call('click', { tab: 1, ref: ref(p.text, 'Next page') });
  assert.match(stopped.text, /STOPPED: .*\/page\/5/);
  assert.match((await call('click', { tab: 1, ref: ref(stopped.text, 'In a new tab') })).text, /STOPPED: .*\/tab/);
  assert.deepEqual(got.filter((u) => /page|tab/.test(u)), [], 'nothing reached the site');
  const again = await call('read', { tab: 1 });
  assert.match((await call('click', { tab: 1, ref: ref(again.text, 'Next page'), pass: pass('/page/5') })).text, /Book \/page\/5/);

  // a redirect inside the archive is followed, one to another site is not; nor is a page's own script
  assert.match((await call('open', { pass: pass('/moved'), tab: 1 })).text, /Book \/book/);
  assert.match((await call('open', { pass: pass('/away'), tab: 1 })).text, /STOPPED: .*localhost.*\/other/);
  assert.ok(!got.some((u) => u.includes('/other')));
  assert.match((await call('open', { pass: pass('/script'), tab: 1 })).text, /STOPPED: .*\/hidden/);
  assert.ok(!got.some((u) => u.includes('/hidden')));

  // a form keeps what was filled in: the same button, with a pass
  let f = await call('open', { pass: pass('/form'), tab: 1 });
  f = await call('fill', { tab: 1, fields: [{ ref: ref(f.text, 'Family name'), value: 'Quarrel' }] });
  const held = await call('click', { tab: 1, ref: ref(f.text, 'Search') });
  assert.match(held.text, /STOPPED: .*\/result/);
  assert.match((await call('click', { tab: 1, ref: ref(held.text, 'Search'), pass: pass('/result') })).text, /Result for q=Quarrel/);

  // never a sign-in
  const l = await call('open', { pass: pass('/login'), tab: 1 });
  assert.match(l.text, /signed_out: true/);
  for (const name of ['Name', 'Password']) {
    const r = await call('fill', { tab: 1, fields: [{ ref: ref(l.text, name), value: 'x' }] });
    assert.ok(r.isError && /You never sign in/.test(r.text), r.text);
  }

  const long = await call('open', { pass: pass('/long'), tab: 1 });
  assert.match(long.text, /The page goes on/);
  const found = (await call('read', { tab: 1, find: 'quarrel' })).text;
  assert.ok(/The last entry: Oswin Quarrel/.test(found) && found.length < 2500, `${found.length} characters`);
  const pic = await call('look', { tab: 1 });
  assert.equal(pic.image.mimeType, 'image/jpeg');
  assert.equal(Buffer.from(pic.image.data, 'base64').readUInt16BE(0), 0xffd8);
  const whole = await call('look', { tab: 1, full: true });
  assert.ok(!whole.isError && Buffer.from(whole.image.data, 'base64').length > Buffer.from(pic.image.data, 'base64').length, whole.text);
  await call('close', { tab: 1 });
  assert.match((await call('read', { tab: 1 })).text, /no such tab/);
});

test('the owner signs in on a page that opens once with a code, and nothing typed is logged', { timeout: 120_000 }, async (t) => {
  const x = await service(t);
  if (!x) return;
  const r = await x.call('sign_in_page', { sites: [`${base}/login`], minutes: 5 });
  if (r.isError && /openssl/i.test(r.text)) return t.skip('no openssl on this machine');
  const code = /Code: (\d{8})/.exec(r.text)?.[1];
  assert.ok(code, r.text);
  const at = { host: '127.0.0.1', port: x.screenPort, rejectUnauthorized: false };
  const ask = (o, body) => new Promise((resolve, reject) => https.request({ ...at, ...o }, (res) => { res.resume(); resolve(res); }).on('error', reject).end(body));
  const socket = (cookie, origin = `https://127.0.0.1:${x.screenPort}`) => new Promise((resolve) => {
    https.request({ ...at, path: '/', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), Origin: origin, Cookie: cookie } })
      .on('upgrade', (res, s) => resolve(s)).on('error', () => resolve(null)).end();
  });
  assert.equal((await ask({ path: '/' })).statusCode, 200);
  assert.equal((await ask({ path: '/code', method: 'POST' }, '00000000')).statusCode, 403);
  assert.equal(await socket(`s=${'0'.repeat(64)}`), null, 'no window without the code');
  const ok = await ask({ path: '/code', method: 'POST' }, code);
  const cookie = ok.headers['set-cookie'][0].split(';')[0];
  assert.match(ok.headers['set-cookie'][0], /Secure; HttpOnly; SameSite=Strict/);
  assert.equal((await ask({ path: '/code', method: 'POST' }, code)).statusCode, 403, 'the code works once');
  assert.equal(await socket(cookie, 'https://evil.example'), null, 'only from its own page');

  const s = await socket(cookie);
  const say = (o) => { const d = Buffer.from(JSON.stringify(o)), m = crypto.randomBytes(4); s.write(Buffer.concat([Buffer.from([0x81, 0x80 | d.length]), m, d.map((b, i) => b ^ m[i & 3])])); };
  let seen = 0; s.on('data', (d) => { seen += d.length; });
  got = [];
  say({ size: [800, 600, 1] });
  for (let i = 0; i < 100 && seen < 1000; i++) await new Promise((q) => setTimeout(q, 100));
  assert.ok(seen > 1000, 'a picture of the page came');
  say({ key: 'Tab' }); say({ text: 'anna' }); say({ key: 'Tab' }); say({ text: 'Hush-hush1' }); say({ key: 'Enter' });
  for (let i = 0; i < 80 && !got.some((u) => u.includes('/in ')); i++) await new Promise((q) => setTimeout(q, 100));
  assert.deepEqual(got.filter((u) => u.includes('/in ')), ['POST 127.0.0.1/in u=anna&p=Hush-hush1']);
  say({ done: 1 });
  for (let i = 0; i < 50 && !x.log.some((q) => /closed: you pressed Done/.test(q)); i++) await new Promise((q) => setTimeout(q, 100));
  await new Promise((q) => setTimeout(q, 600));
  await assert.rejects(ask({ path: '/' }), 'the port is closed');
  assert.ok(!x.log.join('\n').match(/anna|Hush|\d{8}/), x.log.join('\n'));
});

test('a token\'s hash is what the service takes', () => { const { token, hash } = newToken(); assert.equal(hashToken(token), hash); });
