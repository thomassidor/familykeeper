// Research from Claude anywhere, through the real server on a demo database: /mcp is off until research.remote
// is on; then Claude registers, an admin allows it on Admin → Connect (signing in first if need be), the token
// it gets runs the research tools, and the app is listed on Admin → Users until it is disconnected. Only an
// admin can connect one, and an app stops working when its admin is no longer one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import http from 'node:http';
import sharp from 'sharp';
import * as S from '../core/research/store.mjs';
import { startServer, tmpdir } from './helpers.mjs';

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
let server, base, codes, dbFile;

before(async () => {
  dbFile = path.join(tmpdir('connect'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  const auth = createAuth(db);
  codes = {
    ada: (await auth.addUser({ name: 'Ada', role: 'admin' })).code,
    bea: (await auth.addUser({ name: 'Bea', role: 'admin' })).code,
    vic: (await auth.addUser({ name: 'Vic', role: 'viewer' })).code,
  };
  server = await startServer(dbFile);
  base = server.base;
  db.setSetting('site.url', base);   // the server reads it at each request
  db.close();
});
after(() => server?.stop());

const req = (p, { cookie, token, method = 'GET', body, form, headers = {} } = {}) => fetch(base + p, {
  method, redirect: 'manual',
  body: form ? new URLSearchParams(form) : body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
});
async function signIn(code) {
  const r = await req('/api/login', { method: 'POST', body: { code } });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}
const admin = (cookie, p, opts = {}) => req(p, { cookie, ...opts, headers: { Origin: base, ...(opts.headers || {}) } });
const rpc = (token, method, params = {}, id = 1) => req('/mcp', { token, method: 'POST', body: { jsonrpc: '2.0', id, method, params }, headers: { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' } });

/** Claude's side of connecting, with `cookie` allowing it (or `allow: false` declining). Returns the token answer. */
async function connect(cookie, { allow = true, name = 'Claude' } = {}) {
  const reg = await req('/oauth/register', { method: 'POST', body: { client_name: name, redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] } });
  assert.equal(reg.status, 201);
  const client = await reg.json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'st', scope: 'research', resource: `${base}/mcp` });
  const go = await req(`/oauth/authorize?${q}`, { cookie });
  assert.equal(go.status, 302);
  const id = decodeURIComponent(go.headers.get('location').match(/#\/admin\/connect\/(.+)$/)[1]);
  const answer = await (await admin(cookie, `/api/admin/connect/${encodeURIComponent(id)}`, { method: 'POST', body: { allow } })).json();
  const back = new URL(answer.redirect);
  assert.equal(back.origin + back.pathname, CALLBACK);
  assert.equal(back.searchParams.get('state'), 'st');
  if (!allow) return { error: back.searchParams.get('error') };
  const tok = await req('/oauth/token', { method: 'POST', form: { grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri: CALLBACK, client_id: client.client_id, code_verifier: verifier, resource: `${base}/mcp` } });
  assert.equal(tok.status, 200);
  return { ...await tok.json(), client_id: client.client_id };
}

test('off until research.remote is on: no /mcp, no OAuth; Admin → Users says how to turn it on', async () => {
  assert.equal((await rpc(null, 'initialize')).status, 404);
  assert.equal((await req('/.well-known/oauth-protected-resource/mcp')).status, 401, 'the site\'s own answer: sign in first');
  const ada = await signIn(codes.ada);
  const c = await (await admin(ada, '/api/admin/connections')).json();
  assert.equal(c.on, false);
  assert.equal(c.problem, 'off');
  const set = await admin(ada, '/api/admin/data/settings/research.remote', { method: 'PUT', body: { value: '1' } });
  assert.ok(set.status < 300, `settings: ${set.status} ${await set.text()}`);
  const on = await (await admin(ada, '/api/admin/connections')).json();
  assert.equal(on.on, true);
  assert.equal(on.url, `${base}/mcp`);
});

test('Claude connects: the metadata, a 401 that names it, sign-in first, the admin allows it, then the tools answer', async () => {
  const meta = await (await req('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(meta.resource, `${base}/mcp`);
  assert.deepEqual(meta.authorization_servers, [base]);
  const as = await (await req('/.well-known/oauth-authorization-server')).json();
  assert.equal(as.issuer, base);
  assert.ok(as.scopes_supported.includes('research'));
  const none = await rpc(null, 'initialize');
  assert.equal(none.status, 401);
  assert.match(none.headers.get('www-authenticate'), /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/mcp"/);

  // not signed in: the sign-in page, which goes on to the connect page
  const reg = await (await req('/oauth/register', { method: 'POST', body: { client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' } })).json();
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: CALLBACK, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' });
  const anon = await req(`/oauth/authorize?${q}`);
  assert.equal(anon.status, 302);
  assert.match(anon.headers.get('location'), /^\/login\.html#\/admin\/connect\/[\w.-]+$/);
  const ada = await signIn(codes.ada);
  const id = decodeURIComponent(anon.headers.get('location').split('/').pop());
  const view = await (await admin(ada, `/api/admin/connect/${id}`)).json();
  assert.equal(view.client.name, 'Claude');
  assert.equal(view.client.redirectHost, 'claude.ai');
  assert.equal(view.scopes[0].name, 'research');
  // a viewer cannot answer it, and another site cannot post the answer
  const vic = await signIn(codes.vic);
  assert.equal((await admin(vic, `/api/admin/connect/${id}`, { method: 'POST', body: { allow: true } })).status, 403);
  assert.equal((await admin(ada, `/api/admin/connect/${id}`, { method: 'POST', body: { allow: true }, headers: { Origin: 'https://evil.example' } })).status, 403);

  const t = await connect(ada);
  assert.match(t.access_token, /\S{20,}/);
  assert.ok(t.refresh_token);
  const init = await (await rpc(t.access_token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } })).json();
  assert.equal(init.result.serverInfo.name, 'familykeeper');
  const tools = (await (await rpc(t.access_token, 'tools/list', {}, 2)).json()).result.tools.map((x) => x.name);
  for (const n of ['research_status', 'start_round', 'get_task', 'fetch_page', 'finish_task', 'get_person', 'list_leads', 'save_lead']) assert.ok(tools.includes(n), n);
  const status = await (await rpc(t.access_token, 'tools/call', { name: 'research_status', arguments: {} }, 3)).json();
  assert.equal(status.result.isError, false);
  assert.match(status.result.content[0].text, /Research is/);
  assert.match(status.result.content[0].text, /one task, done in this conversation/);

  // listed on Admin → Users, and the change log says who allowed it
  const apps = (await (await admin(ada, '/api/admin/connections')).json()).apps;
  assert.equal(apps.length, 1);
  assert.equal(apps[0].name, 'Claude');
  assert.equal(apps[0].by, 'Ada');
  assert.equal(apps[0].redirectHost, 'claude.ai');
  const log = (await (await admin(ada, '/api/admin/log?action=connect.allow')).json()).log;
  assert.equal(log[0].actorName, 'Ada');

  // disconnected: the token stops working at once
  assert.equal((await admin(ada, `/api/admin/connections/${apps[0].id}/disconnect`, { method: 'POST', body: {} })).status, 200);
  assert.equal((await rpc(t.access_token, 'tools/list')).status, 401);
  assert.equal((await (await admin(ada, '/api/admin/connections')).json()).apps.length, 0);
});

test('declined: Claude gets access_denied; an expired or answered request says so', async () => {
  const ada = await signIn(codes.ada);
  assert.equal((await connect(ada, { allow: false })).error, 'access_denied');
  const r = await admin(ada, '/api/admin/connect/nothing-like-this');
  assert.equal(r.status, 404);
  assert.match((await r.json()).error, /expired|answered/);
});

test('an app is allowed for a year at most, however often it renews its access', async () => {
  const ada = await signIn(codes.ada);
  const refresh = (t) => req('/oauth/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.client_id, resource: `${base}/mcp` } });
  const t = await connect(ada);
  const app = (await (await admin(ada, '/api/admin/connections')).json()).apps[0];
  const allowed = (days) => {
    const db = openDb(dbFile);
    db.raw.prepare('UPDATE oauth_grants SET created_at = ? WHERE id = ?').run(new Date(Date.now() - days * 864e5).toISOString(), app.id);
    db.close();
  };
  allowed(364);
  const r = await refresh(t);
  assert.equal(r.status, 200);
  const t2 = { ...await r.json(), client_id: t.client_id };
  assert.equal((await rpc(t2.access_token, 'tools/list')).status, 200);
  allowed(366);
  const late = await refresh(t2);
  assert.equal(late.status, 400);
  assert.equal((await late.json()).error, 'invalid_grant');
  assert.equal((await rpc(t2.access_token, 'tools/list')).status, 401);
  assert.equal((await (await admin(ada, '/api/admin/connections')).json()).apps.length, 0);
});

test('a PDF that a site sends as a download is shown to the owner\'s Chrome by this site, and only to it', async () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
  let asked = 0;
  const archive = http.createServer((rq, rs) => { asked++; rs.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="article.pdf"' }); rs.end(pdf); });
  await new Promise((done) => archive.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${archive.address().port}/article/download/12/34`;
  const db = openDb(dbFile);
  try {
    for (const [k, v] of [['research.remote', '1'], ['research.allowPrivateHosts', '1'], ['research.browser', '1'], ['research.ownBrowser', '1']]) db.setSetting(k, v);
    S.upsertSource(db, { id: 'journal', name: 'The journal', url: 'http://127.0.0.1/', domains: ['127.0.0.1'], access: 'open', state: 'ok', policy: { minIntervalSec: 0, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100 } });
    const round = db.raw.prepare("INSERT INTO research_rounds (started_at, status) VALUES (?, 'running')").run(new Date().toISOString()).lastInsertRowid;
    const task = (browser) => Number(db.raw.prepare("INSERT INTO research_tasks (round_id, status, browser, started_at, last_tool_at) VALUES (?, 'running', ?, ?, ?)").run(round, browser, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
    const ada = await signIn(codes.ada), t = await connect(ada, { name: 'Claude Code' });
    const fetchPage = async (task_id) => (await (await rpc(t.access_token, 'tools/call', { name: 'fetch_page', arguments: { task_id, url } }, 9)).json()).result.content[0].text;

    const mine = await fetchPage(task(null));
    const link = /^(http\S+\/reading\/\S+\.pdf)$/m.exec(mine)?.[1];
    assert.ok(link?.startsWith(`${base}/reading/`), mine);
    assert.ok(mine.includes(`cite the file's own address (${url})`));
    const shown = await fetch(link);   // no cookie: the address is the key
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('content-type'), 'application/pdf');
    assert.equal(shown.headers.get('content-disposition'), 'inline');
    assert.deepEqual(Buffer.from(await shown.arrayBuffer()), pdf);
    assert.equal(asked, 1, 'the archive was asked once');
    assert.equal((await fetch(`${base}/reading/${'A'.repeat(22)}.pdf`)).status, 404);

    for (const other of ['own', 'none']) {
      const text = await fetchPage(task(other));
      assert.match(text, /which this tool cannot read\. If your brief allows the browser, open it there \(browser_visit first\) and read it on screen; otherwise leave an open question that names it\.$/);
      assert.doesNotMatch(text, /reading/);
    }

    // the research browser sends a picture of what it shows to an address made for it, without a sign-in; the archive is not asked
    const own = task('own'), tool = async (name, args) => (await (await rpc(t.access_token, 'tools/call', { name, arguments: { task_id: own, ...args } }, 9)).json()).result.content[0].text;
    await tool('browser_visit', { url });
    const keep = /^keep: (\S+)$/m.exec(await tool('fetch_image', { url, name: 'page.jpg', from_browser: true }))[1];
    const to = JSON.parse(Buffer.from(keep.split('.')[0], 'base64url').toString()).u, before = asked;
    assert.ok(to.startsWith(`${base}/shown/`), to);
    const jpeg = await sharp({ create: { width: 600, height: 300, channels: 3, background: '#ddd' } }).jpeg().toBuffer();
    const post = (address) => fetch(address, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg });
    assert.equal((await fetch(to)).status, 401, 'nothing is shown there');
    const done = await post(to);
    assert.deepEqual([done.status, /^Kept as page\.jpg \(600×300\)/.test(await done.text())], [200, true]);
    const twice = await post(to);
    assert.deepEqual([twice.status, /used already/.test(await twice.text())], [404, true]);
    assert.equal((await post(`${base}/shown/${'A'.repeat(22)}`)).status, 404);
    const late = JSON.parse(Buffer.from(/^keep: (\S+)$/m.exec(await tool('fetch_image', { url, name: 'late.jpg', from_browser: true }))[1].split('.')[0], 'base64url').toString()).u;
    db.raw.prepare("UPDATE research_tasks SET status = 'done' WHERE id = ?").run(own);
    assert.equal((await post(late)).status, 409, 'the task has ended');
    assert.equal(asked, before);
    for (const x of (await (await admin(ada, '/api/admin/connections')).json()).apps) await admin(ada, `/api/admin/connections/${x.id}/disconnect`, { method: 'POST', body: {} });
  } finally { db.close(); archive.close(); }
});

test('an app stops working when its admin is no longer one; a reset sign-in ends their apps', async () => {
  const ada = await signIn(codes.ada);
  const bea = await signIn(codes.bea);
  const t = await connect(bea, { name: 'Claude Code' });
  assert.equal((await rpc(t.access_token, 'tools/list')).status, 200);
  const users = (await (await admin(ada, '/api/admin/users')).json()).users;
  const beaId = users.find((u) => u.name === 'Bea').id;
  assert.equal((await admin(ada, `/api/admin/users/${beaId}`, { method: 'PATCH', body: { role: 'viewer' } })).status, 200);
  assert.equal((await rpc(t.access_token, 'tools/list')).status, 401);
  assert.equal((await (await admin(ada, '/api/admin/connections')).json()).apps.length, 0);

  const t2 = await connect(ada);
  assert.equal((await rpc(t2.access_token, 'tools/list')).status, 200);
  const adaId = users.find((u) => u.name === 'Ada').id;
  const reset = await admin(ada, `/api/admin/users/${adaId}/reset-sign-in`, { method: 'POST', body: { login: 'ada' } });
  assert.equal(reset.status, 200);
  assert.equal((await rpc(t2.access_token, 'tools/list')).status, 401);
});
