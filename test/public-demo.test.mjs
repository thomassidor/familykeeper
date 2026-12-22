// The public demo (`familykeeper demo`): anyone looks around as a guest, and nothing can be changed. The real
// server, under a path, probed from outside. Then an ordinary site under a path, where people do sign in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo, addDemoLife, freshenDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUEST = 'ft_guest=1';
let demo, site, realDb, demoDir, ADMIN, VIEWER;

before(async () => {
  // a family's own database, named in every way a server finds one: the demo must not look at it
  realDb = path.join(tmpdir('own-family'), 'own.fkdb');
  const db = openDb(realDb);
  loadDemo(db);
  db.setSetting('site.title', 'Our own family');
  const auth = createAuth(db);
  ADMIN = (await auth.addUser({ name: 'Ada', role: 'admin' })).code;
  VIEWER = (await auth.addUser({ name: 'Vic', role: 'viewer' })).code;
  db.close();
  demoDir = tmpdir('demo-tmp');
  [demo, site] = await Promise.all([
    startServer(realDb, ['--base', '/demo'], { command: 'demo', env: { FAMILYKEEPER_DB: realDb, TMPDIR: demoDir, TEMP: demoDir, TMP: demoDir } }),
    startServer(realDb, [], { env: { BASE_PATH: '/family/' } }),
  ]);
});
after(() => { demo?.stop(); site?.stop(); });

const ask = (s, p, { cookie, method = 'GET', headers = {}, body } = {}) => fetch(s.base + p, {
  method, redirect: 'manual', body: body && JSON.stringify(body),
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
});
const demoDb = () => path.join(demoDir, fs.readdirSync(demoDir).find((f) => f.startsWith('familykeeper-demo-')), 'demo.fkdb');

test('demo: a visitor comes in as a guest without a code, and only under the path', async () => {
  const bare = await ask(demo, '/demo');
  assert.deepEqual([bare.status, bare.headers.get('location')], [302, '/demo/']);
  const start = await ask(demo, '/demo/');
  assert.deepEqual([start.status, start.headers.get('location')], [302, '/demo/login.html']);
  assert.equal((await ask(demo, '/demo/data/tree.json')).status, 401, 'closed until they come in');
  const title = await (await ask(demo, '/demo/api/title')).json();
  assert.equal(title.guest, true);
  assert.notEqual(title.title, 'Our own family', '--db and FAMILYKEEPER_DB are not looked at');
  const r = await ask(demo, '/demo/api/guest', { method: 'POST', body: {} });
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie');
  assert.match(cookie, /^ft_guest=1;/);
  assert.match(cookie, /Path=\/demo\/(;|$)/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  const me = await (await ask(demo, '/demo/api/me', { cookie: GUEST })).json();
  assert.equal(me.role, 'viewer');
  assert.equal(me.guest, true);
  const html = await (await ask(demo, '/demo/', { cookie: GUEST })).text();
  assert.doesNotMatch(html, /(src|href)="\/(?!demo\/)/, 'every address of the page is under the path');
  for (const p of ['data/tree.json', 'data/places.json', 'api/whats-new', 'api/faces', 'api/overlay', 'data/media/photos/sigrid-1921.jpg']) assert.equal((await ask(demo, `/demo/${p}`, { cookie: GUEST })).status, 200, p);
  assert.equal((await ask(demo, '/healthz')).status, 200);
  assert.match((await ask(demo, '/demo/api/logout', { method: 'POST', cookie: GUEST })).headers.get('set-cookie'), /^ft_guest=;.*Path=\/demo\//);
});

test('demo: a guest changes nothing, reaches no admin page, and starts nothing that costs money', async () => {
  // every address in the server's source, so a new one is tried too
  const routes = new Set(['/api/login', '/api/me/sign-in', '/api/me/person', '/api/memories', '/api/faces/1', '/mcp', '/token', '/register', '/authorize', '/api/admin/photos/x/analyze', '/api/admin/places/geocode', '/', '/data/tree.json']);
  for (const f of fs.readdirSync(path.join(ROOT, 'server')).filter((x) => x.endsWith('.mjs'))) {
    for (const [, p] of fs.readFileSync(path.join(ROOT, 'server', f), 'utf8').matchAll(/['"`](\/api\/[a-z/-]+)/g)) routes.add(p);
  }
  routes.delete('/api/guest'); routes.delete('/api/logout');
  assert.ok(routes.size > 15, `${routes.size} addresses`);
  const file = demoDb();
  const dump = () => { const d = openDb(file); try { return Object.fromEntries(d.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(({ name }) => [name, d.raw.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n])); } finally { d.close(); } };
  const was = dump();
  for (const p of routes) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const base of ['/demo', '']) assert.equal((await ask(demo, base + p, { method, cookie: GUEST, body: { password: 'a long new password', name: 'x' } })).status, 403, `${method} ${base}${p}`);
    }
    if (p.startsWith('/api/admin')) assert.ok([403, 404].includes((await ask(demo, `/demo${p}`, { cookie: GUEST })).status), `GET ${p}`);
  }
  assert.equal((await ask(demo, '/demo/api/admin/users', { cookie: GUEST })).status, 403);
  assert.equal((await ask(demo, '/demo/api/admin/data/backup', { cookie: GUEST })).status, 403);
  assert.equal((await ask(demo, '/demo/api/me/account', { cookie: GUEST })).status, 404, 'a guest has no account');
  assert.deepEqual(dump(), was, 'nothing was written');
});

test('demo: no account can be signed in to, with a code, a password or a made-up cookie', async () => {
  const d = openDb(demoDb());
  const users = d.raw.prepare('SELECT * FROM users').all();
  d.close();
  assert.ok(users.length >= 5, 'the relatives who wrote something');
  assert.ok(users.every((u) => u.role !== 'admin' && u.disabled_at && !u.code_hash && !u.code_lookup && !u.password_hash), 'none can sign in, none is an admin');
  assert.equal((await ask(demo, '/demo/api/login', { method: 'POST', body: { code: ADMIN } })).status, 403);
  for (const cookie of ['ft_guest=admin', 'ft_guest=0', 'ft_session=1.admin.x']) assert.equal((await ask(demo, '/demo/data/tree.json', { cookie })).status, 401, cookie);
  assert.doesNotMatch(demo.output(), /code/i, 'no first admin was made');
  assert.equal((await ask(demo, '/demo/api/guest', { method: 'POST', headers: { Origin: 'https://elsewhere.example' }, body: {} })).status, 403, 'another site can\'t');
});

test('an ordinary site knows no guests, also with the demo\'s cookie', async () => {
  assert.equal((await ask(site, '/family/data/tree.json', { cookie: GUEST })).status, 401);
  assert.deepEqual(await (await ask(site, '/family/api/me', { cookie: GUEST })).json(), { role: null });
  assert.ok([401, 403, 404].includes((await ask(site, '/family/api/guest', { method: 'POST', body: {} })).status));
  assert.equal((await (await ask(site, '/family/api/title')).json()).guest, undefined);
});

test('an ordinary site works under a path: the redirects and the sign-in cookies keep to it', async () => {
  assert.equal((await ask(site, '/family/')).headers.get('location'), '/family/login.html');
  const r = await ask(site, '/family/api/login', { method: 'POST', body: { code: VIEWER } });
  assert.equal(r.status, 200);
  const cookies = r.headers.getSetCookie();
  assert.ok(cookies.length >= 1);
  for (const c of cookies) assert.match(c, /Path=\/family\/(;|$)/, c.split('=')[0]);
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  assert.equal((await ask(site, '/family/data/tree.json', { cookie })).status, 200);
  assert.equal((await ask(site, '/familyother/data/tree.json')).status, 401, 'only a whole part of the path counts');
  assert.match((await ask(site, '/family/api/logout', { method: 'POST', cookie })).headers.get('set-cookie'), /Path=\/family\//);
});

test('the browser\'s files use no address from the root of the domain', () => {
  const files = fs.readdirSync(path.join(ROOT, 'site'), { recursive: true }).map(String).filter((f) => /\.(m?js|html|css)$/.test(f) && !/vendor|lib\//.test(f));
  for (const f of files) {
    const s = fs.readFileSync(path.join(ROOT, 'site', f), 'utf8');
    for (const re of [/(?:src|href|action)="\/(?!\/)/, /fetch\(\s*['"`]\/(?!\/)/, /location(?:\.href)?\s*=\s*['"`]\//, /url\(['"]?\/(?!\/)/]) assert.doesNotMatch(s, re, f);
  }
});

test('the demo\'s relatives: what they did is dated from today, in order, and moved along later', () => {
  const db = openDb(path.join(tmpdir('demo-life'), 'demo.fkdb'));
  loadDemo(db);
  const now = new Date('2030-05-20T12:00:00Z');
  const n = addDemoLife(db, { now });
  assert.ok(n.memories >= 5 && n.faces >= 20);
  const at = () => db.raw.prepare("SELECT at FROM audit_log WHERE entity IN ('memory', 'photo_tag') ORDER BY id").all().map((r) => r.at);
  assert.deepEqual(at(), [...at()].sort(), 'the oldest first');
  assert.ok(at().at(-1) < now.toISOString() && at().at(-1) > '2030-05-17');
  freshenDemo(db, { now: new Date('2030-07-20T12:00:00Z') });
  assert.ok(at().at(-1) > '2030-07-17', 'moved along');
  // every person, photo and face they name is there
  const people = JSON.parse(fs.readFileSync(path.join(ROOT, 'demo/life.json'), 'utf8'));
  for (const f of people.faces) {
    assert.ok(db.raw.prepare('SELECT 1 FROM files WHERE path = ?').get(f.photo), f.photo);
    assert.ok(f.box.every((v) => v >= 0 && v <= 1) && f.box[0] + f.box[2] <= 1.001 && f.box[1] + f.box[3] <= 1.001, `${f.photo}: ${f.box}`);
  }
  db.close();
});

test('the demo leaves nothing behind when it stops', async () => {
  const gone = new Promise((ok) => { demo.proc.once('exit', ok); });
  demo.stop();
  await gone;
  // on Windows a program that is stopped this way can't clean up; Ctrl+C there does
  if (process.platform !== 'win32') assert.deepEqual(fs.readdirSync(demoDir).filter((f) => f.startsWith('familykeeper-demo-')), []);
  const d = openDb(realDb);
  assert.equal(d.setting('site.title'), 'Our own family');
  d.close();
});
