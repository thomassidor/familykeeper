// The security pass: the real server, started on a demo database, probed from outside.
// Sign-in and its rate limit, tampered and outdated cookies, roles, path traversal, cross-site
// requests, upload limits, secrets in admin answers, and the headers every answer carries.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let VIEWER, ADMIN, viewerId;
let server, base, dbFile;

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

before(async () => {
  dbFile = path.join(tmpdir('security'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  const auth = createAuth(db);
  const v = await auth.addUser({ name: 'Vic', role: 'viewer' });
  [VIEWER, viewerId] = [v.code, v.user.id];
  ADMIN = (await auth.addUser({ name: 'Ada', role: 'admin' })).code;
  db.setSetting('storage.maxUploadMB', '1');
  db.close();
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), 'serve', '--dev', '--db', dbFile, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error('the server did not start')), 20000);
    server.stdout.on('data', (d) => { if (String(d).includes('familykeeper at')) { clearTimeout(t); ok(); } });
    server.on('exit', (c) => fail(new Error(`the server stopped (${c})`)));
  });
});
after(() => server?.kill());

const req = (p, { cookie, method = 'GET', headers = {}, body } = {}) => fetch(base + p, {
  method, redirect: 'manual', body,
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body && typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...headers },
});
async function signIn(code) {
  const r = await req('/api/login', { method: 'POST', body: JSON.stringify({ code }) });
  assert.equal(r.status, 200, `sign in with ${code === ADMIN ? 'the admin' : 'the viewer'} code`);
  return r.headers.get('set-cookie').split(';')[0];
}

test('signed out: the site sends you to the sign-in page and the data is closed', async () => {
  assert.equal((await req('/')).status, 302);
  assert.equal((await req('/')).headers.get('location'), '/login.html');
  assert.equal((await req('/login.html')).status, 200);
  for (const p of ['/data/tree.json', '/data/site.json', '/data/places.json', '/api/admin/places', '/data/media/video/lake-erie-1962.mp4', '/js/app.js', '/api/overlay', '/api/admin/data']) {
    assert.ok([401, 403].includes((await req(p)).status), `${p} is closed`);
  }
  assert.deepEqual(await (await req('/api/me')).json(), { role: null });
});

test('signed out: /healthz answers for a health check and says nothing else', async () => {
  const r = await req('/healthz');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok\n');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal((await req('/healthz', { method: 'HEAD' })).status, 200);
  for (const p of ['/healthz/', '/healthz.json', '/api/healthz']) assert.ok([401, 404].includes((await req(p)).status), `${p} is closed`);
});

test('signed out: the sign-in page gets its fonts, and only the font files are open', async () => {
  const font = await req('/fonts/cormorant-garamond-latin-wght-normal.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  for (const p of ['/fonts/OFL-hanken-grotesk.txt', '/fonts/%2e%2e/css/styles.css', '/fonts/..%2fjs/app.js', '/css/styles.css', '/img/mark.svg']) {
    assert.ok([401, 403, 404].includes((await req(p)).status), `${p} is closed`);
  }
});

test('the cookie is HttpOnly and SameSite; a tampered cookie is refused', async () => {
  const r = await req('/api/login', { method: 'POST', body: JSON.stringify({ code: VIEWER }) });
  const set = r.headers.get('set-cookie');
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=(Lax|Strict)/);
  const cookie = set.split(';')[0];
  assert.equal((await req('/data/tree.json', { cookie })).status, 200);
  const [name, value] = cookie.split('=');
  const flipped = value.slice(0, -1) + (value.at(-1) === 'a' ? 'b' : 'a');
  assert.equal((await req('/data/tree.json', { cookie: `${name}=${flipped}` })).status, 401, 'a changed signature');
  // a viewer cookie rewritten to say admin, with the old signature
  const [body, sig] = value.split('.');
  const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace('viewer', 'admin')).toString('base64url');
  assert.notEqual((await req('/api/admin/data', { cookie: `${name}=${forged}.${sig}` })).status, 200, 'a forged role');
});

test('a viewer reads the site but not the admin pages', async () => {
  const cookie = await signIn(VIEWER);
  assert.equal((await req('/data/tree.json', { cookie })).status, 200);
  assert.equal((await req('/api/admin/data', { cookie })).status, 403);
  assert.equal((await req('/api/admin/data/file?path=sources/family.ged', { cookie })).status, 403);
  assert.equal((await req('/api/admin/data/file?path=x.txt', { cookie, method: 'PUT', body: 'x' })).status, 403);
});

test('places: a viewer reads where they are; only an admin changes them, and the map sees the change', async () => {
  const viewer = await signIn(VIEWER);
  const json = await (await req('/data/places.json', { cookie: viewer })).json();
  assert.deepEqual(json.places['Toledo, Ohio, USA'], [41.6528, -83.5379, 'town']);
  assert.equal((await req('/api/admin/places', { cookie: viewer })).status, 403);
  assert.equal((await req('/api/admin/places/Toledo%2C%20Ohio%2C%20USA', { cookie: viewer, method: 'PUT', body: JSON.stringify({ lat: 1, lon: 1 }) })).status, 403);
  const admin = await signIn(ADMIN);
  const list = await (await req('/api/admin/places', { cookie: admin })).json();
  assert.equal(list.summary.waiting, 0);
  assert.ok(list.places.find((p) => p.name === 'Toledo, Ohio, USA').types.birth > 0);
  assert.equal((await req('/api/admin/places/Toledo%2C%20Ohio%2C%20USA', { cookie: admin, method: 'PUT', body: JSON.stringify({ lat: 99, lon: 1 }) })).status, 400);
  const put = await req('/api/admin/places/Toledo%2C%20Ohio%2C%20USA', { cookie: admin, method: 'PUT', body: JSON.stringify({ lat: 41.66, lon: -83.55, kind: 'town' }) });
  assert.equal(put.status, 200);
  assert.deepEqual((await (await req('/data/places.json', { cookie: viewer })).json()).places['Toledo, Ohio, USA'], [41.66, -83.55, 'town']);
  assert.equal((await req('/api/admin/places/Toledo%2C%20Ohio%2C%20USA', { cookie: admin, method: 'DELETE' })).status, 200);
  assert.equal((await (await req('/data/places.json', { cookie: viewer })).json()).places['Toledo, Ohio, USA'], undefined);
  assert.equal((await req('/api/admin/places/geocode', { cookie: admin, method: 'POST', body: JSON.stringify({ scope: 'everything' }) })).status, 400);
});

test('changing a code signs out everyone who used the old one', async () => {
  const cookie = await signIn(VIEWER);
  assert.equal((await req('/data/tree.json', { cookie })).status, 200);
  const db = openDb(dbFile);
  VIEWER = createAuth(db).resetCode(viewerId).code;   // a new code: a new session version
  db.close();
  assert.equal((await req('/data/tree.json', { cookie })).status, 401);
  assert.equal((await req('/data/tree.json', { cookie: await signIn(VIEWER) })).status, 200, 'the new code signs in');
});

test('paths outside the site and the data folder are refused', async () => {
  const cookie = await signIn(ADMIN);
  const probes = ['/../package.json', '/%2e%2e/package.json', '/js/..%2f..%2fpackage.json', '/data/../../package.json',
    '/data/..%2f..%2fpackage.json', '/data/%2e%2e%2f%2e%2e%2fpackage.json', '/js/%5c..%5c..%5cpackage.json', '/data/C:%5cWindows%5cwin.ini'];
  for (const p of probes) {
    const r = await req(p, { cookie });
    const text = r.status === 200 ? await r.text() : '';
    assert.ok(!text.includes('"dependencies"'), `${p} must not serve package.json (${r.status})`);
  }
  for (const p of ['../package.json', '/etc/passwd', 'C:\\Windows\\win.ini', '..\\..\\package.json']) {
    const r = await req(`/api/admin/data/file?path=${encodeURIComponent(p)}`, { cookie });
    assert.ok(r.status >= 400, `admin file read of ${p} is refused (${r.status})`);
  }
});

test('requests that change something from another site are refused', async () => {
  const cookie = await signIn(ADMIN);
  const r = await req('/api/admin/data/file?path=notes/x.txt', { cookie, method: 'PUT', body: 'hello', headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  const ok = await req('/api/admin/data/file?path=notes/x.txt&dryRun=1', { cookie, method: 'PUT', body: 'hello', headers: { Origin: base } });
  assert.equal(ok.status, 200);
});

test('uploads larger than storage.maxUploadMB are refused', async () => {
  const cookie = await signIn(ADMIN);
  const big = Buffer.alloc(1.5 * 1048576, 7);
  const r = await req('/api/admin/data/file?path=media/big.bin', { cookie, method: 'PUT', body: big, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(r.status, 413);
});

test('admin answers never contain the sign-in code hashes or the session secret', async () => {
  const cookie = await signIn(ADMIN);
  const text = await (await req('/api/admin/data', { cookie })).text();
  const db = openDb(dbFile);
  const secrets = [...db.raw.prepare('SELECT value FROM secrets').all().map((r) => String(r.value)),
    ...db.raw.prepare('SELECT code_hash, code_lookup FROM users').all().flatMap((r) => [r.code_hash, r.code_lookup])].filter((v) => v && v.length > 8);
  db.close();
  assert.ok(secrets.length >= 5, 'the session secret and the users\' code hashes');
  for (const s of secrets) assert.ok(!text.includes(s), 'a secret appears in /api/admin/data');
});

test('every answer carries the security headers', async () => {
  for (const p of ['/', '/login.html', '/api/me']) {
    const h = (await req(p)).headers;
    assert.equal(h.get('x-content-type-options'), 'nosniff', p);
    assert.equal(h.get('x-frame-options'), 'DENY', p);
    assert.match(h.get('content-security-policy') || '', /script-src 'self'/, p);
    assert.match(h.get('x-robots-tag') || '', /noindex/, p);
  }
});

/** A request with exactly these headers (fetch would refuse or rewrite some of them). */
const rawReq = (p, { method = 'GET', headers = {}, body = null } = {}) => new Promise((ok, fail) => {
  const r = http.request(base + p, { method, headers }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
  r.on('error', fail);
  r.end(body);
});

test('odd headers are refused, and the server keeps running', async () => {
  // "Origin: null" comes from sandboxed frames and file:// pages
  assert.equal(await rawReq('/api/login', { method: 'POST', headers: { Origin: 'null', 'Content-Type': 'application/json' }, body: '{"code":"x"}' }), 403);
  assert.equal(await rawReq('/api/logout', { method: 'POST', headers: { Origin: 'not a url at all' } }), 403);
  // a cookie whose signature has the right length as a string but not in bytes (a Latin-1 character)
  const sig = `${'a'.repeat(42)}é`;
  assert.equal(await rawReq('/api/me', { headers: { Cookie: `ft_session=viewer.9999999999999.1.${sig}` } }), 200);
  assert.equal(await rawReq('/data/tree.json', { headers: { Cookie: `ft_session=viewer.9999999999999.1.${sig}` } }), 401);
  assert.equal(await rawReq('/api/admin/%E0%A4%A', {}), 400, 'a bad escape before sign-in');
  assert.equal((await req('/api/me')).status, 200, 'still running');
});

test('a photo whose key is a file path opens on the admin photo page', async () => {
  const cookie = await signIn(ADMIN);
  const key = 'media/photos/hartwell-family-1880.jpg';
  const r = await req(`/api/admin/photos/${encodeURIComponent(key)}`, { cookie });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).photo.key, key);
  assert.equal((await req('/api/admin/photos/%E0%A4%A', { cookie })).status, 400, 'a bad escape is a bad request');
});

test('wrong codes sent all at once are counted; behind a proxy each address has its own count', async () => {
  const from = (ip) => ({ 'X-Forwarded-For': ip });
  const answers = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req('/api/login', { method: 'POST', body: JSON.stringify({ code: `parallel-${i}` }), headers: from('203.0.113.5') })));
  const codes = answers.map((r) => r.status);
  assert.ok(codes.filter((c) => c === 401).length <= 10, `at most 10 guesses checked (${codes.filter((c) => c === 401).length})`);
  assert.equal(codes.filter((c) => c === 429).length, 30 - codes.filter((c) => c === 401).length);
  // another wrong one once its wait is over: now it waits two seconds, well past the tries below
  await new Promise((ok) => setTimeout(ok, 1100));
  assert.equal((await req('/api/login', { method: 'POST', body: JSON.stringify({ code: 'wrong' }), headers: from('203.0.113.5') })).status, 401);
  assert.equal((await req('/api/login', { method: 'POST', body: JSON.stringify({ code: VIEWER }), headers: from('203.0.113.5') })).status, 429);
  // the server is on 127.0.0.1, which counts as a trusted proxy by default: another forwarded address,
  // and the proxy itself, are not blocked
  assert.equal((await req('/api/login', { method: 'POST', body: JSON.stringify({ code: VIEWER }), headers: from('203.0.113.6') })).status, 200);
  assert.equal((await req('/api/login', { method: 'POST', body: JSON.stringify({ code: VIEWER }) })).status, 200);
});

test('wrong codes are rate limited', async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await req('/api/login', { method: 'POST', body: JSON.stringify({ code: `wrong-${i}` }) });
  assert.equal(last.status, 429);
});
