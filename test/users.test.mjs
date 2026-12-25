// Users, roles and the change log, through the real server on a demo database whose tree is kept in
// the database: personal codes, what each role may do, adding and editing people, and that every
// change names who made it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { backup } from '../core/backup.mjs';
import { mediaStore, closeStore } from '../core/media-store.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { startServer, tmpdir } from './helpers.mjs';

let server, base, dbFile;
const codes = {};

before(async () => {
  dbFile = path.join(tmpdir('users'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  storeTree(db);
  const auth = createAuth(db);
  for (const [name, role] of [['Vera', 'viewer'], ['Carl', 'contributor'], ['Cleo', 'contributor'], ['Ada', 'admin']]) codes[name] = (await auth.addUser({ name, role }, 'test')).code;
  db.close();
  server = await startServer(dbFile, ['--dev']);
  base = server.base;
});
after(() => server?.stop());

const req = (p, { cookie, method = 'GET', body, headers = {} } = {}) => fetch(base + p, {
  method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
});
// a wrong code makes its address wait, so each of those comes from one of its own (127.0.0.1 is a trusted proxy)
let away = 0;
const elsewhere = () => ({ 'X-Forwarded-For': `198.51.100.${++away}` });
async function signIn(code) {
  const r = await req('/api/login', { method: 'POST', body: { code } });
  assert.equal(r.status, 200, 'signs in');
  return r.headers.get('set-cookie').split(';')[0];
}
const jsonOf = async (r) => ({ status: r.status, body: await r.json() });

test('an upgraded database drops the shared codes older versions had, and their sessions are refused', async () => {
  const file = path.join(tmpdir('users-unit'), 'u.fkdb');
  let db = openDb(file);
  createAuth(db);
  // as an older version left it: a shared admin code, and no migration 11 (or later) yet
  db.raw.exec("INSERT INTO secrets (key, value, updated_at) VALUES ('code_admin', 'salt:hash', 'x'), ('code_admin_version', '3', 'x'); DELETE FROM schema_migrations WHERE version >= 11;");
  const secret = db.setting('session_secret');
  db.close();
  db = openDb(file);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM secrets WHERE key LIKE 'code%'").get().n, 0, 'the shared codes are gone');
  assert.equal(db.setting('session_secret'), secret, 'other secrets stay');
  // a session cookie of the shared admin code, signed with the right key, signs in no one
  const body = `admin.${Date.now() + 864e5}.3`;
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  assert.equal(createAuth(db).principalFromRequest({ headers: { cookie: `ft_session=${body}.${sig}` } }), null);
  assert.equal(createAuth(db).hasAdmin(), false);
  await createAuth(db).addUser({ name: 'Admin', role: 'admin' });
  assert.equal(createAuth(db).hasAdmin(), true);
  db.close();
});

test('codes and sessions made before keeperkit still work, and no secret column reaches the browser', async () => {
  const db = openDb(path.join(tmpdir('users-carry-over'), 'u.fkdb'));
  const secret = (createAuth(db), db.setting('session_secret'));
  // a user and a session the way server/auth.mjs made them before it used keeperkit
  const code = 'k7mq-2xpa-ftc9', norm = 'k7mq2xpaftc9', salt = crypto.randomBytes(16).toString('hex');
  const lookup = crypto.createHmac('sha256', secret).update(`user-code:${norm}`).digest('hex');
  const h = `${salt}:${crypto.scryptSync(norm, salt, 32).toString('hex')}`;
  const id = Number(db.raw.prepare("INSERT INTO users (name, role, code_lookup, code_hash, session_version, created_at, calendar_key, email) VALUES ('Old Ada', 'admin', ?, ?, 4, 'x', 'cal-key-secret-123', 'ada@example.com')").run(lookup, h).lastInsertRowid);
  const body = `u${id}.${Date.now() + 864e5}.4`;
  const cookie = `ft_session=${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;

  const auth = createAuth(db);
  assert.equal((await auth.signIn(code.toUpperCase()))?.name, 'Old Ada');
  assert.deepEqual(auth.principalFromRequest({ headers: { cookie } }), { role: 'admin', setup: false, userId: id, name: 'Old Ada', actor: `user:${id}`, login: null, hasPassword: false, hasCode: true, person: null, claim: null, reviewLine: null, rights: [] });
  const shown = JSON.stringify([auth.listUsers(), auth.getUser(id)]);
  for (const secretValue of ['cal-key-secret-123', 'ada@example.com', h.slice(0, 20), lookup]) assert.equal(shown.includes(secretValue), false, secretValue);
  // the new columns are left out of a shareable backup too
  db.raw.prepare("UPDATE users SET password_hash = 'scrypt:x', setup_lookup = 'l', setup_hash = 'h' WHERE id = ?").run(id);
  const out = path.join(tmpdir('users-carry-over-backup'), 'b.fkdb');
  backup(db, out, { noSecrets: true });
  const b = openDb(out);
  assert.deepEqual({ ...b.raw.prepare('SELECT code_hash, calendar_key, password_hash, setup_lookup, setup_hash FROM users WHERE id = ?').get(id) },
    { code_hash: null, calendar_key: null, password_hash: null, setup_lookup: null, setup_hash: null });
  b.close();
  db.close();
});

test('a personal code signs in as that person, typed in any case and with or without dashes', async () => {
  const cookie = await signIn(codes.Carl.toUpperCase().replace(/-/g, ' '));
  const me = await (await req('/api/me', { cookie })).json();
  assert.equal(me.name, 'Carl');
  assert.equal(me.role, 'contributor');
  // one character off (a code may end in any letter, so pick one it does not end in)
  const wrong = codes.Carl.slice(0, -1) + (codes.Carl.endsWith('x') ? 'y' : 'x');
  assert.equal((await req('/api/login', { method: 'POST', body: { code: wrong }, headers: elsewhere() })).status, 401);
});

test('what each role may do', async () => {
  const vera = await signIn(codes.Vera), carl = await signIn(codes.Carl), ada = await signIn(codes.Ada);
  assert.equal((await req('/data/tree.json', { cookie: vera })).status, 200);
  assert.equal((await req('/data/tree.json', { cookie: carl })).status, 200);
  assert.equal((await req('/api/people/I1', { cookie: vera })).status, 403, 'a viewer cannot open the edit form');
  assert.equal((await req('/api/people', { cookie: vera, method: 'POST', body: { fields: { given: 'X' } } })).status, 403);
  assert.equal((await req('/api/people/I1', { cookie: carl })).status, 200, 'a contributor can');
  assert.equal((await (await req('/api/me', { cookie: vera })).json()).canEdit, false);
  assert.equal((await (await req('/api/me', { cookie: carl })).json()).canEdit, true);
  assert.equal((await req('/api/admin/users', { cookie: vera })).status, 403, 'a viewer is no admin');
  assert.equal((await req('/api/admin/users', { cookie: carl })).status, 403, 'a contributor is no admin');
  assert.equal((await req('/api/admin/log', { cookie: carl })).status, 403);
  assert.equal((await req('/api/admin/users', { cookie: ada })).status, 200);
});

test('adding a child, changing details, family links, and the history names who did it', async () => {
  const carl = await signIn(codes.Carl), cleo = await signIn(codes.Cleo), ada = await signIn(codes.Ada);
  const add = await jsonOf(await req('/api/people', { cookie: carl, method: 'POST', body: {
    fields: { given: 'Rosa', surname: 'Hartwell', sex: 'F', birthDate: '2 March 1885', birthPlace: 'Bristol' },
    relation: { to: 'I1', as: 'child' },
  } }));
  assert.equal(add.status, 200, JSON.stringify(add.body));
  const id = add.body.id;
  assert.match(id, /^P-/);
  let tree = await (await req('/data/tree.json', { cookie: carl })).json();
  const rosa = tree.people[id];
  assert.equal(rosa.name.full, 'Rosa Hartwell');
  assert.equal(rosa.birth.date.iso, '1885-03-02');
  assert.equal(rosa.addedBy.by, 'Carl');
  assert.ok(rosa.childOf.some((f) => [tree.families[f].husband, tree.families[f].wife].includes('I1')), 'a child of I1');

  const edit = await jsonOf(await req(`/api/people/${id}`, { cookie: carl, method: 'PUT', body: { fields: { birthDate: '1886', about: 'Kept the shop.' } } }));
  assert.equal(edit.status, 200);
  assert.deepEqual(Object.keys(edit.body.changes).sort(), ['about', 'birthDate']);
  assert.equal((await req(`/api/people/${id}`, { cookie: carl, method: 'PUT', body: { fields: { birthDate: 'soon' } } })).status, 400);
  assert.equal((await req(`/api/people/${id}`, { cookie: carl, method: 'PUT', body: { fields: { given: '', surname: ' ' } } })).status, 400, 'no one is left without a name');

  // an imported person: changed in place, and the tree says who changed them
  assert.equal((await req('/api/people/I1', { cookie: carl, method: 'PUT', body: { fields: { nickname: 'Tom' } } })).status, 200);
  tree = await (await req('/data/tree.json', { cookie: carl })).json();
  assert.equal(tree.people.I1.name.nickname, 'Tom');
  assert.equal(tree.people.I1.edited.by, 'Carl');

  // linking someone already in the tree as a partner, then taking the link out again
  const info = await (await req('/api/people/I7', { cookie: carl })).json();
  const link = await jsonOf(await req('/api/people', { cookie: carl, method: 'POST', body: { existing: 'I6', relation: { to: 'I7', as: 'partner' } } }));
  assert.equal(link.status, 200, JSON.stringify(link.body));
  const after = await (await req('/api/people/I6', { cookie: carl })).json();
  const l = after.links.find((x) => x.family === link.body.family);
  assert.match(l.label, /^partner of /);
  assert.equal((await req(`/api/people/I6/links/${link.body.family}/${l.role}`, { cookie: carl, method: 'DELETE' })).status, 200);
  tree = await (await req('/data/tree.json', { cookie: carl })).json();
  assert.equal(tree.families[link.body.family], undefined, 'the family left with one person went');
  assert.equal((await (await req('/api/people/I7', { cookie: carl })).json()).links.length, info.links.length);

  // removing: not someone else's addition, not an imported person; yes for whoever added them or an admin
  assert.equal((await req(`/api/people/${id}`, { cookie: cleo, method: 'DELETE' })).status, 403);
  assert.equal((await req('/api/people/I2', { cookie: carl, method: 'DELETE' })).status, 403);
  assert.equal((await (await req(`/api/people/${id}`, { cookie: carl })).json()).canDelete, true);
  const { history } = await (await req(`/api/people/${id}/history`, { cookie: carl })).json();
  assert.deepEqual(history.map((h) => h.action), ['person.update', 'person.add']);
  assert.ok(history.every((h) => h.actorName === 'Carl'));
  assert.deepEqual(history[0].detail.changes.birthDate, { from: '1885-03-02', to: '1886' });
  assert.equal((await req(`/api/people/${id}`, { cookie: carl, method: 'DELETE' })).status, 200);
  tree = await (await req('/data/tree.json', { cookie: carl })).json();
  assert.equal(tree.people[id], undefined);
  const removed = (await (await req(`/api/admin/log?person=${id}`, { cookie: ada })).json()).log.find((r) => r.action === 'person.delete');
  assert.equal(removed.detail.person.name.full, 'Rosa Hartwell', 'the log keeps what was removed');
});

test('no one is linked as their own ancestor, or as a parent in the family they are a child in', async () => {
  const carl = await signIn(codes.Carl);
  const link = (existing, to, as) => req('/api/people', { cookie: carl, method: 'POST', body: { existing, relation: { to, as } } });
  // I1 is a grandparent of I25 (F1 → I7 → F4 → I25)
  for (const [existing, to, as] of [['I25', 'I1', 'parent'], ['I7', 'I1', 'parent'], ['I1', 'I25', 'child'], ['I1', 'I25', 'sibling'], ['I7', 'I25', 'child']]) {
    const r = await jsonOf(await link(existing, to, as));
    assert.equal(r.status, 400, `${existing} as ${as} of ${to}`);
    assert.match(r.body.error, /descendant|ancestor/);
  }
  // I19 married into the family: I25 as a child of I19's family with I9 (F5) is not a loop
  const ok = await link('I25', 'I19', 'child');
  assert.equal(ok.status, 200, 'a second family for someone, with no loop');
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
  assert.equal((await req('/api/login', { method: 'POST', body: { code: made.body.code }, headers: elsewhere() })).status, 401, 'the code no longer works');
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
  assert.equal((await req('/api/login', { method: 'POST', body: { code: codes.Vera }, headers: elsewhere() })).status, 401);
  codes.Vera = r.code;
  await signIn(codes.Vera);
});

test('there are no shared codes to set or turn off', async () => {
  const ada = await signIn(codes.Ada);
  const me = await (await req('/api/me', { cookie: ada })).json();
  assert.deepEqual([me.role, me.name, 'shared' in me], ['admin', 'Ada', false]);
  assert.equal('shared' in (await (await req('/api/admin/users', { cookie: ada })).json()), false);
  assert.equal((await req('/api/admin/users/shared/admin/off', { cookie: ada, method: 'POST', body: {} })).status, 404);
  assert.equal((await req('/api/admin/data/codes', { cookie: ada, method: 'POST', body: { role: 'viewer', code: 'abcdef' } })).status, 404);
});

test('the change log names everyone, filters by who and by kind, and holds no codes', async () => {
  const ada = await signIn(codes.Ada);
  // a change on the admin pages, made by Ada
  assert.equal((await req('/api/admin/data/settings/site.title', { cookie: ada, method: 'PUT', body: { value: 'The demo family' } })).status, 200);
  // a list with a slip in it is refused, and what was there stays
  const bad = await req('/api/admin/data/settings/site.historyPacks', { cookie: ada, method: 'PUT', body: { value: '["world",]' } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /not written right/);
  assert.equal((await req('/api/admin/data/settings/site.historyPacks', { cookie: ada, method: 'PUT', body: { value: '["world"]' } })).status, 200);
  const { log, actors } = await (await req('/api/admin/log?limit=500', { cookie: ada })).json();
  const names = new Set(log.map((r) => r.actorName));
  for (const n of ['Carl', 'Ada']) assert.ok(names.has(n), `${n} is in the log`);
  for (const a of ['person.add', 'person.update', 'person.link', 'person.unlink', 'person.delete', 'settings.set', 'user.add', 'user.update', 'user.disable', 'user.code.reset', 'auth.signin']) {
    assert.ok(log.some((r) => r.action === a), `${a} is logged`);
  }
  assert.equal(log.find((r) => r.action === 'settings.set').actorName, 'Ada', 'admin-page changes name who made them');
  assert.ok(!log.some((r) => r.action.endsWith('.done')), 'no summary rows');
  const adaId = actors.find((a) => a.name === 'Ada').actor;
  const mine = await (await req(`/api/admin/log?actor=${encodeURIComponent(adaId)}&action=user.`, { cookie: ada })).json();
  assert.ok(mine.log.length && mine.log.every((r) => r.actorName === 'Ada' && r.action.startsWith('user.')));
  const text = JSON.stringify(log);
  for (const c of Object.values(codes)) assert.ok(!text.includes(c), 'no code in the log');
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

test('a downloaded backup leaves no media copies behind, and the page says when media is not in it', async () => {
  const ada = await signIn(codes.Ada);
  const cache = path.join(path.dirname(dbFile), '.familykeeper-cache');
  const leftovers = () => (fs.existsSync(cache) ? fs.readdirSync(cache).filter((f) => f.startsWith('backup-')) : []);
  // media moved to a sidecar database next to the main one
  const db = openDb(dbFile);
  mediaStore(db).move('sidecar');
  closeStore(db);
  db.close();
  // on a slow machine the move takes longer than the server keeps a quiet connection open: let fetch see it closed
  await new Promise((ok) => setTimeout(ok, 100));
  const status = await (await req('/api/admin/data', { cookie: ada })).json();
  assert.equal(status.media.mode, 'sidecar');
  assert.ok(status.media.outside.n > 0, 'the page knows media is outside the database file');
  const r = await req('/api/admin/data/backup', { cookie: ada });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-media-not-included'), String(status.media.outside.n));
  await r.arrayBuffer();
  for (let i = 0; i < 50 && leftovers().length; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.deepEqual(leftovers(), [], 'the temporary backup and its sidecar copy are removed');
});

test('a contributor can be given the care of the tree, or the research, and nothing else', async () => {
  const [ada, cleo, vera] = [await signIn(codes.Ada), await signIn(codes.Cleo), await signIn(codes.Vera)];
  const users = (await (await req('/api/admin/users', { cookie: ada })).json()).users;
  const id = users.find((u) => u.name === 'Cleo').id, vid = users.find((u) => u.name === 'Vera').id;
  const give = (who, rights) => req(`/api/admin/users/${who}`, { cookie: ada, method: 'PATCH', body: { rights } });
  const get = async (c, p) => (await req(`/api/admin/${p}`, { cookie: c })).status;
  const all = ['duplicates', 'places', 'photos', 'status', 'research', 'users', 'data', 'log'];
  const seen = async (c) => { const out = []; for (const p of all) if (await get(c, p) === 200) out.push(p); return out; };

  assert.deepEqual(await seen(cleo), []);
  assert.equal((await req(`/api/admin/users/${id}`, { cookie: cleo, method: 'PATCH', body: { rights: ['tree'] } })).status, 403, 'nobody gives it to themselves');
  assert.equal((await give(id, ['tree', 'nonsense'])).status, 200);
  assert.deepEqual(await seen(cleo), ['duplicates', 'places', 'photos', 'status']);
  assert.equal((await (await req('/api/admin/status', { cookie: cleo })).json()).backups, undefined, 'the backups are the admins\' business');
  assert.deepEqual((await (await req('/api/me', { cookie: cleo })).json()).rights, ['tree']);

  // a photo date they set is theirs to undo
  const [ph] = await (await req('/api/admin/photos', { cookie: cleo })).json();
  assert.equal((await req(`/api/admin/photos/${encodeURIComponent(ph.key)}/date`, { cookie: cleo, method: 'PUT', body: { year: 1931 } })).status, 200);
  const set = (await (await req('/api/me/changes', { cookie: cleo })).json()).log.find((x) => x.action === 'photo.date.set');
  assert.equal(set.canUndo, true);
  assert.equal((await req(`/api/revert/${set.id}`, { cookie: cleo, method: 'POST' })).status, 200);

  await give(id, ['research']);
  assert.deepEqual(await seen(cleo), ['status', 'research']);
  for (const p of ['mode', 'budget', 'sources/x']) assert.equal((await req(`/api/admin/research/${p}`, { cookie: cleo, method: 'PUT', body: { mode: 'autonomous' } })).status, 403, p);

  // it goes with being a contributor
  await give(vid, ['tree', 'research']);
  assert.deepEqual(await seen(vera), []);
  await give(id, []);
  assert.deepEqual(await seen(cleo), []);

  // the tree as a file is for every contributor
  const ged = await req('/api/export.ged', { cookie: cleo });
  assert.equal(ged.status, 200);
  assert.match(await ged.text(), /^\uFEFF?0 HEAD/);
  assert.equal((await req('/api/export.ged', { cookie: vera })).status, 403);
});

test('the owner cannot be shut out by another admin, and hands the site on', async () => {
  const ada = await signIn(codes.Ada);
  const users = async (c) => (await (await req('/api/admin/users', { cookie: c })).json());
  const id = (await users(ada)).users.find((u) => u.name === 'Ada').id;
  assert.deepEqual((await users(ada)).users.filter((u) => u.owner).map((u) => u.name), ['Ada'], 'the first admin');
  const bo = (await jsonOf(await req('/api/admin/users', { cookie: ada, method: 'POST', body: { name: 'Bo', role: 'admin', login: 'bo' } }))).body;
  const boCookie = (await req('/api/login', { method: 'POST', body: { code: bo.setupCode } })).headers.get('set-cookie').split(';')[0];
  const set = await req('/api/me/sign-in', { cookie: boCookie, method: 'PUT', body: { login: 'bo', password: 'a long enough one' } });
  assert.equal(set.status, 200);
  const b = set.headers.get('set-cookie').split(';')[0];
  for (const [p, method, body] of [['', 'PATCH', { role: 'viewer' }], ['', 'PATCH', { login: 'mine' }], ['/disable', 'POST', {}], ['/reset-sign-in', 'POST', { login: 'x' }], ['/reset-code', 'POST', {}], ['/make-owner', 'POST', {}]]) {
    assert.equal((await req(`/api/admin/users/${id}${p}`, { cookie: b, method, body })).status, 403, `${method} ${p}`);
  }
  assert.equal((await req('/api/admin/users/sign-out-everyone', { cookie: b, method: 'POST', body: {} })).status, 403);

  // only the owner takes the sign-in secrets along; without asking for them they are not in the download
  assert.equal((await req('/api/admin/data/backup?secrets=1', { cookie: b })).status, 403);
  const plain = await req('/api/admin/data/backup', { cookie: b });
  assert.match(plain.headers.get('content-disposition'), /no-secrets/);
  await plain.arrayBuffer();

  // handed on: Bo is the owner, Ada can be turned off
  assert.equal((await req(`/api/admin/users/${bo.user.id}/make-owner`, { cookie: ada, method: 'POST', body: {} })).status, 200);
  assert.deepEqual((await users(b)).users.filter((u) => u.owner).map((u) => u.name), ['Bo']);
  const took = await req('/api/admin/data/backup?secrets=1', { cookie: b });
  assert.equal(took.status, 200);
  await took.arrayBuffer();

  // a new key: every other session, personal code and calendar link ends, and the owner stays signed in
  const vera = await signIn(codes.Vera);
  const cal = (await (await req('/api/me/account', { cookie: vera })).json()).calendar;
  assert.equal((await req(cal)).status, 200);
  const all = await req('/api/admin/users/sign-out-everyone', { cookie: b, method: 'POST', body: {} });
  assert.equal(all.status, 200);
  assert.ok((await all.json()).lost.some((u) => u.name === 'Vera'), 'who has no password needs a new invitation');
  const again = all.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await req('/api/me', { cookie: again })).json()).name, 'Bo');
  for (const c of [vera, ada, b]) assert.equal((await (await req('/api/me', { cookie: c })).json()).role, null);
  assert.equal((await req(cal)).status, 404);
  assert.equal((await req('/api/login', { method: 'POST', body: { code: codes.Vera }, headers: elsewhere() })).status, 401);
  assert.equal((await req('/api/login', { method: 'POST', body: { login: 'bo', password: 'a long enough one' }, headers: elsewhere() })).status, 200, 'a password still works');
});
