// Signing in with a user name and a password, through the real server on a demo database: an admin
// adds someone with a user name and gets a setup code; with it they can only choose their password;
// then the user name and password sign them in. Someone who still has a personal code chooses a user
// name and password on Your account, and the code stops working. An admin can start someone's
// sign-in over.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let server, base, dbFile, adminCode, oldCode;

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

before(async () => {
  dbFile = path.join(tmpdir('password-sign-in'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  const auth = createAuth(db);
  adminCode = (await auth.addUser({ name: 'Ada', role: 'admin' })).code;
  oldCode = (await auth.addUser({ name: 'Olga', role: 'viewer' })).code;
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

const req = (p, { cookie, method = 'GET', body, headers = {} } = {}) => fetch(base + p, {
  method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
});
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
// each try from an address of its own (127.0.0.1 is a trusted proxy): a wrong one makes its address wait, which
// test/sign-in-limit.test.mjs is about
let from = 0;
async function login(body) {
  const r = await req('/api/login', { method: 'POST', body, headers: { 'X-Forwarded-For': `198.51.100.${++from}` } });
  return { status: r.status, body: await r.json(), cookie: cookieOf(r) };
}

test('a new user: a setup code lets them choose a password and nothing else; then the user name and password sign in', async () => {
  const admin = (await login({ code: adminCode })).cookie;
  const added = await (await req('/api/admin/users', { cookie: admin, method: 'POST', body: { name: 'Nina', login: 'nina', role: 'viewer' } })).json();
  assert.equal(added.code, null);
  assert.match(added.setupCode, /\S{6,}/);
  assert.ok(Date.parse(added.expiresAt) > Date.now() + 20 * 36e5, 'good for about a day');
  assert.equal(added.user.login, 'nina');
  assert.equal(added.user.hasPassword, false);
  assert.ok(added.user.setupUntil);

  // the setup code's session: /api/me says so, and every page and API is closed
  const s = await login({ code: added.setupCode });
  assert.equal(s.status, 200);
  assert.equal(s.body.setup, true);
  assert.equal(s.body.role, null);
  assert.deepEqual(await (await req('/api/me', { cookie: s.cookie })).json(), { role: null, setup: { name: 'Nina', login: 'nina' } });
  for (const p of ['/data/tree.json', '/api/me/account', '/api/whats-new', '/api/admin/users', '/']) {
    assert.ok([302, 401, 403].includes((await req(p, { cookie: s.cookie })).status), `${p} is closed to a setup session`);
  }

  // too short a password is refused; a good one signs this browser in for real
  assert.equal((await req('/api/me/sign-in', { cookie: s.cookie, method: 'PUT', body: { password: 'short' } })).status, 400);
  const set = await req('/api/me/sign-in', { cookie: s.cookie, method: 'PUT', body: { password: 'a long enough password' } });
  assert.equal(set.status, 200);
  const nina = cookieOf(set);
  assert.equal((await req('/data/tree.json', { cookie: nina })).status, 200);
  assert.equal((await req('/data/tree.json', { cookie: s.cookie })).status, 401, 'the setup session is over');

  // the setup code works once
  assert.equal((await login({ code: added.setupCode })).status, 401);
  // the user name and password; the user name in any case; a wrong password
  const ok = await login({ login: 'Nina', password: 'a long enough password' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.role, 'viewer');
  assert.equal(ok.body.hasPassword, true);
  const bad = await login({ login: 'nina', password: 'not the password' });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, 'That user name and password do not match.');
  assert.equal((await login({ login: 'nobody', password: 'a long enough password' })).status, 401);

  // the change log has who chose a password, never the password
  const log = await (await req('/api/admin/log?action=user.sign-in', { cookie: admin })).json();
  assert.equal(log.log[0].detail.login, 'nina');
  assert.doesNotMatch(JSON.stringify(log), /a long enough password/);
});

test('someone with a personal code chooses a user name and password; the code then stops working', async () => {
  const c = await login({ code: oldCode });
  assert.equal(c.status, 200);
  assert.equal(c.body.hasPassword, false, 'the sign-in page sends them to Your account');
  const acct = await (await req('/api/me/account', { cookie: c.cookie })).json();
  assert.equal(acct.hasPassword, false);
  assert.equal(acct.hasCode, true);

  assert.equal((await req('/api/me/sign-in', { cookie: c.cookie, method: 'PUT', body: { login: 'olga' } })).status, 400, 'a password is needed');
  const r = await req('/api/me/sign-in', { cookie: c.cookie, method: 'PUT', body: { login: 'olga', password: 'olga has a password' } });
  assert.equal(r.status, 200);
  const olga = cookieOf(r);
  assert.equal((await req('/data/tree.json', { cookie: olga })).status, 200, 'this browser stays signed in');
  assert.equal((await req('/data/tree.json', { cookie: c.cookie })).status, 401, 'other sessions end');
  assert.equal((await login({ code: oldCode })).status, 401, 'the code no longer works');
  assert.equal((await login({ login: 'olga', password: 'olga has a password' })).status, 200);

  // a new password needs the current one
  const wrong = await req('/api/me/sign-in', { cookie: olga, method: 'PUT', body: { current: 'guess', password: 'another long password' } });
  assert.equal(wrong.status, 403);
  const changed = await req('/api/me/sign-in', { cookie: olga, method: 'PUT', body: { current: 'olga has a password', password: 'another long password' } });
  assert.equal(changed.status, 200);
  assert.equal((await login({ login: 'olga', password: 'olga has a password' })).status, 401);
  assert.equal((await login({ login: 'olga', password: 'another long password' })).status, 200);
  // a user name someone else has is refused
  const taken = await req('/api/me/sign-in', { cookie: cookieOf(changed), method: 'PUT', body: { current: 'another long password', login: 'nina' } });
  assert.equal(taken.status, 409);
});

test('an admin starts someone\'s sign-in over: the old password stops working, a new setup code works', async () => {
  const admin = (await login({ code: adminCode })).cookie;
  const users = (await (await req('/api/admin/users', { cookie: admin })).json()).users;
  const olga = users.find((u) => u.name === 'Olga');
  assert.equal(olga.login, 'olga');
  assert.equal(olga.hasPassword, true);
  assert.equal(olga.hasCode, false);
  const r = await (await req(`/api/admin/users/${olga.id}/reset-sign-in`, { cookie: admin, method: 'POST', body: {} })).json();
  assert.match(r.setupCode, /\S{6,}/);
  assert.equal(r.signedOut, false);
  assert.equal((await login({ login: 'olga', password: 'another long password' })).status, 401);
  const s = await login({ code: r.setupCode });
  assert.equal(s.body.setup, true);

  // someone without a user name needs one first; given with the reset, it is kept
  const noName = (await (await req('/api/admin/users', { cookie: admin, method: 'POST', body: { name: 'Pia', role: 'viewer' } })).json()).user;
  assert.equal((await req(`/api/admin/users/${noName.id}/reset-sign-in`, { cookie: admin, method: 'POST', body: {} })).status, 400);
  const given = await (await req(`/api/admin/users/${noName.id}/reset-sign-in`, { cookie: admin, method: 'POST', body: { login: 'pia' } })).json();
  assert.equal(given.user.login, 'pia');
  // admin answers never carry a hash
  assert.doesNotMatch(JSON.stringify(await (await req('/api/admin/users', { cookie: admin })).json()), /scrypt|password_hash|setup_hash/);
});

test('the command line adds someone with a user name and prints a setup code', () => {
  const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), ...a, '--db', dbFile], { encoding: 'utf8' });
  const out = run('user', 'add', 'Rolf', 'Quillby', '--login', 'rolf', '--role', 'contributor');
  assert.match(out, /Rolf Quillby signs in once with this setup code and chooses a password for the user name rolf/);
  assert.match(run('user', 'list'), /contributor\s+Rolf Quillby {2}\(setup code until/);
});

test('password checks take turns: one address sending many at once is told to try again in a moment', async () => {
  const db = openDb(path.join(tmpdir('password-turns'), 'demo.fkdb'));
  const auth = createAuth(db);
  // an unknown user name is checked against a stand-in hash, so it takes its turn as well
  const tries = Array.from({ length: 4 }, () => auth.signIn({ login: 'bo', password: 'not the password' }, { key: '10.0.0.9' }));
  const done = await Promise.allSettled(tries);
  const busy = done.filter((r) => r.status === 'rejected');
  assert.ok(busy.length >= 2, 'at most 2 from one address');
  for (const r of busy) {
    assert.equal(r.reason.code, 'busy');
    assert.equal(r.reason.status, 503);
    assert.match(r.reason.message, /Try again in a moment/);
  }
  // another address still gets its turn
  assert.equal(await auth.signIn({ login: 'bo', password: 'not the password' }, { key: '10.0.0.10' }), null);
  db.close();
});
