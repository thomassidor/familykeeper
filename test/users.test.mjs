// Users, roles and the change log, through the real server on a demo database: personal codes,
// what each role may do, and that every change names who made it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { backup } from '../core/backup.mjs';
import { tmpdir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = 'shared-admin-code';
let server, base, dbFile;
const codes = {};

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

before(async () => {
  dbFile = path.join(tmpdir('users'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  const auth = createAuth(db);
  auth.setCode('admin', ADMIN);
  for (const [name, role] of [['Vera', 'viewer'], ['Carl', 'contributor'], ['Cleo', 'contributor'], ['Ada', 'admin']]) codes[name] = auth.addUser({ name, role }, 'test').code;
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

const req = (p, { cookie, method = 'GET', body } = {}) => fetch(base + p, {
  method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
});
async function signIn(code) {
  const r = await req('/api/login', { method: 'POST', body: { code } });
  assert.equal(r.status, 200, 'signs in');
  return r.headers.get('set-cookie').split(';')[0];
}
const jsonOf = async (r) => ({ status: r.status, body: await r.json() });

test('the shared admin code cannot be turned off while no personal admin account is active', () => {
  const db = openDb(path.join(tmpdir('users-unit'), 'u.fkdb'));
  const auth = createAuth(db);
  auth.setCode('admin', 'some-admin-code');
  assert.throws(() => auth.clearCode('admin'), /personal admin/);
  auth.addUser({ name: 'Admin', role: 'admin' });
  auth.clearCode('admin');
  assert.equal(auth.sharedCodes().admin, false);
  assert.equal(auth.signIn('some-admin-code'), null);
  db.close();
});

test('a personal code signs in as that person, typed in any case and with or without dashes', async () => {
  const cookie = await signIn(codes.Carl.toUpperCase().replace(/-/g, ' '));
  const me = await (await req('/api/me', { cookie })).json();
  assert.equal(me.name, 'Carl');
  assert.equal(me.role, 'contributor');
  // one character off (a code may end in any letter, so pick one it does not end in)
  const wrong = codes.Carl.slice(0, -1) + (codes.Carl.endsWith('x') ? 'y' : 'x');
  assert.equal((await req('/api/login', { method: 'POST', body: { code: wrong } })).status, 401);
});

test('what each role may do', async () => {
  const vera = await signIn(codes.Vera), carl = await signIn(codes.Carl), ada = await signIn(codes.Ada);
  assert.equal((await req('/data/tree.json', { cookie: vera })).status, 200);
  assert.equal((await req('/data/tree.json', { cookie: carl })).status, 200);
  assert.equal((await req('/api/admin/users', { cookie: vera })).status, 403, 'a viewer is no admin');
  assert.equal((await req('/api/admin/users', { cookie: carl })).status, 403, 'a contributor is no admin');
  assert.equal((await req('/api/admin/log', { cookie: carl })).status, 403);
  assert.equal((await req('/api/admin/users', { cookie: ada })).status, 200);
});

test('managing users: codes shown once, roles take effect at once, turning off signs out', async () => {
  const ada = await signIn(codes.Ada);
  const made = await jsonOf(await req('/api/admin/users', { cookie: ada, method: 'POST', body: { name: 'Nils', role: 'viewer' } }));
  assert.equal(made.status, 200);
  assert.match(made.body.code, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  const nils = await signIn(made.body.code);
  assert.equal((await req('/api/admin/log', { cookie: nils })).status, 403);
  assert.equal((await req(`/api/admin/users/${made.body.user.id}`, { cookie: ada, method: 'PATCH', body: { role: 'admin' } })).status, 200);
  assert.equal((await req('/api/admin/log', { cookie: nils })).status, 200, 'the new role, without signing in again');
  assert.equal((await req(`/api/admin/users/${made.body.user.id}/disable`, { cookie: ada, method: 'POST', body: {} })).status, 200);
  assert.equal((await req('/data/tree.json', { cookie: nils })).status, 401, 'signed out');
  assert.equal((await req('/api/login', { method: 'POST', body: { code: made.body.code } })).status, 401, 'the code no longer works');
  const adaId = (await (await req('/api/me', { cookie: ada })).json()).userId;
  assert.equal((await req(`/api/admin/users/${adaId}`, { cookie: ada, method: 'PATCH', body: { role: 'viewer' } })).status, 400, 'not your own role');
  assert.equal((await req(`/api/admin/users/${adaId}/disable`, { cookie: ada, method: 'POST', body: {} })).status, 400, 'not your own account');

  const list = await (await req('/api/admin/users', { cookie: ada })).text();
  assert.ok(!/code_hash|code_lookup/.test(list));
  for (const c of Object.values(codes)) assert.ok(!list.includes(c), 'no code in the list');
});

test('a reset code signs the old sessions out', async () => {
  const ada = await signIn(codes.Ada);
  const vera = await signIn(codes.Vera);
  const { users } = await (await req('/api/admin/users', { cookie: ada })).json();
  const id = users.find((u) => u.name === 'Vera').id;
  const r = await (await req(`/api/admin/users/${id}/reset-code`, { cookie: ada, method: 'POST', body: {} })).json();
  assert.equal((await req('/data/tree.json', { cookie: vera })).status, 401);
  assert.equal((await req('/api/login', { method: 'POST', body: { code: codes.Vera } })).status, 401);
  codes.Vera = r.code;
  await signIn(codes.Vera);
});

test('shared codes: the admin code cannot be turned off without a personal admin, and turning off signs out', async () => {
  const shared = await signIn(ADMIN);
  const me = await (await req('/api/me', { cookie: shared })).json();
  assert.deepEqual([me.role, me.shared, me.name], ['admin', true, 'Shared admin code']);
  const r = await jsonOf(await req('/api/admin/users/shared/admin/off', { cookie: shared, method: 'POST', body: {} }));
  assert.equal(r.status, 200, 'Ada is an active admin');
  assert.equal(r.body.signedOut, true);
  assert.equal((await req('/api/me', { cookie: shared })).status, 200);
  assert.deepEqual(await (await req('/api/me', { cookie: shared })).json(), { role: null });
  assert.equal((await req('/api/login', { method: 'POST', body: { code: ADMIN } })).status, 401);
});

test('the change log names everyone, filters by who and by kind, and holds no codes', async () => {
  const ada = await signIn(codes.Ada);
  // a change on the admin pages, made by Ada
  assert.equal((await req('/api/admin/data/settings/site.title', { cookie: ada, method: 'PUT', body: { value: 'The demo family' } })).status, 200);
  const { log, actors } = await (await req('/api/admin/log?limit=500', { cookie: ada })).json();
  const names = new Set(log.map((r) => r.actorName));
  for (const n of ['Carl', 'Ada', 'Shared admin code']) assert.ok(names.has(n), `${n} is in the log`);
  for (const a of ['settings.set', 'user.add', 'user.update', 'user.disable', 'user.code.reset', 'auth.code.off', 'auth.signin']) {
    assert.ok(log.some((r) => r.action === a), `${a} is logged`);
  }
  assert.equal(log.find((r) => r.action === 'settings.set').actorName, 'Ada', 'admin-page changes name who made them');
  assert.ok(!log.some((r) => r.action.endsWith('.done')), 'no summary rows');
  const adaId = actors.find((a) => a.name === 'Ada').actor;
  const mine = await (await req(`/api/admin/log?actor=${encodeURIComponent(adaId)}&action=user.`, { cookie: ada })).json();
  assert.ok(mine.log.length && mine.log.every((r) => r.actorName === 'Ada' && r.action.startsWith('user.')));
  const text = JSON.stringify(log);
  for (const c of [...Object.values(codes), ADMIN]) assert.ok(!text.includes(c), 'no code in the log');
});

test('a backup without secrets has no personal code hashes either', async () => {
  const db = openDb(dbFile);
  const out = path.join(tmpdir('users-backup'), 'b.fkdb');
  backup(db, out, { noSecrets: true });
  db.close();
  const b = openDb(out);
  assert.equal(b.raw.prepare('SELECT COUNT(*) n FROM users WHERE code_hash IS NOT NULL OR code_lookup IS NOT NULL').get().n, 0);
  assert.ok(b.raw.prepare('SELECT COUNT(*) n FROM users').get().n >= 4, 'the people are kept, for the log');
  b.close();
});
