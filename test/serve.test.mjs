// How the server serves the site: live from the database by default (a change shows at once), or a
// built dist/ with --static.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';
// personal sign-in codes, made with the test database
let viewerCode, adminCode;

async function demoDb(name) {
  const dir = tmpdir(name);
  const dbFile = path.join(dir, 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const auth = createAuth(db);
  viewerCode = (await auth.addUser({ name: 'Test Viewer', role: 'viewer' })).code;
  adminCode = (await auth.addUser({ name: 'Test Admin', role: 'admin' })).code;
  db.close();
  return { dir, dbFile };
}

test('serve without flags reads the tree from the database: a change shows at once', async (t) => {
  const { dir, dbFile } = await demoDb('serve-live');
  // a built site lying around is not what the default serves
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<p>old build</p>');
  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'demo.fkdb', dist: 'dist' }));
  const s = await startServer(dbFile, [], { cwd: dir });
  t.after(() => s.stop());
  assert.match(s.output(), /live/);
  const admin = await signIn(s.base, adminCode);
  const me = await (await fetch(`${s.base}/api/me`, { headers: { Cookie: admin } })).json();
  assert.equal(me.live, true);
  assert.equal(me.canEdit, true);
  const tree = async () => (await (await fetch(`${s.base}/data/tree.json`, { headers: { Cookie: admin } })).json());
  const before = await tree();
  const r = await fetch(`${s.base}/api/people/I1`, { method: 'PUT', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { nickname: 'Live' } }) });
  assert.equal(r.status, 200);
  const after = await tree();
  assert.notEqual(before.people.I1.name.nickname, 'Live');
  assert.equal(after.people.I1.name.nickname, 'Live');
  const status = await (await fetch(`${s.base}/api/admin/data`, { headers: { Cookie: admin } })).json();
  assert.equal(status.site.mode, 'live');

  // the change can be undone from the person's history, and then it is marked as undone
  const hist = async () => (await (await fetch(`${s.base}/api/people/I1/history`, { headers: { Cookie: admin } })).json()).history;
  const row = (await hist()).find((x) => x.action === 'person.update');
  assert.equal(row.canUndo, true);
  const u = await fetch(`${s.base}/api/revert/${row.id}`, { method: 'POST', headers: { Cookie: admin } });
  assert.equal(u.status, 200);
  assert.notEqual((await tree()).people.I1.name.nickname, 'Live');
  const marked = (await hist()).find((x) => x.id === row.id);
  assert.ok(marked.undoneBy);
  assert.equal(marked.canUndo, false);
  assert.equal((await fetch(`${s.base}/api/revert/${row.id}`, { method: 'POST', headers: { Cookie: admin } })).status, 409);
  const viewer = await signIn(s.base, viewerCode);
  assert.equal((await fetch(`${s.base}/api/revert/${row.id}`, { method: 'POST', headers: { Cookie: viewer } })).status, 403);
});

test('serve --static needs a build and serves it', async (t) => {
  const { dir, dbFile } = await demoDb('serve-static');
  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'demo.fkdb', dist: 'dist' }));
  await assert.rejects(startServer(dbFile, ['--static'], { cwd: dir }), /no built site/);
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<p>the build</p>');
  const s = await startServer(dbFile, ['--static'], { cwd: dir });
  t.after(() => s.stop());
  assert.match(s.output(), /--static/);
  const admin = await signIn(s.base, adminCode);
  assert.equal((await (await fetch(`${s.base}/api/me`, { headers: { Cookie: admin } })).json()).live, false);
  assert.match(await (await fetch(`${s.base}/`, { headers: { Cookie: admin } })).text(), /the build/);
});
