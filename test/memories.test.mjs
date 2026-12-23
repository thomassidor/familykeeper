// Memories about a person and comments on a photo (core/memories.mjs, /api/memories).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree, changeTree } from '../core/tree-store.mjs';
import { mergePeople } from '../core/merge-people.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

test('memories: anyone signed in writes, the author or an admin changes, removal can be undone', async (t) => {
  const file = path.join(tmpdir('memories'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  const admin = (await auth.addUser({ name: 'Ada', role: 'admin' })).code;
  const vera = (await auth.addUser({ name: 'Vera', role: 'viewer' })).code;
  const carl = (await auth.addUser({ name: 'Carl', role: 'contributor' })).code;
  // written with the shared viewer code older versions had: the name the writer gave is kept
  db.raw.prepare("INSERT INTO memories (subject_kind, subject, body, author_actor, author_name, created_at) VALUES ('person', 'I1', 'He sang\nevery Sunday.', 'viewer', 'Aunt May', '2020-01-01T00:00:00.000Z')").run();
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const [v, c, a] = [await signIn(s.base, vera), await signIn(s.base, carl), await signIn(s.base, admin)];
  const call = async (p, cookie, method = 'GET', body) => {
    const r = await fetch(`${s.base}${p}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };

  assert.equal((await fetch(`${s.base}/api/memories?person=I1`)).status, 401);
  let r = await call('/api/memories?person=I1', v);
  assert.deepEqual(r.body.items.map((x) => [x.author, x.canChange]), [['Aunt May', false]], 'an older memory keeps the name given with it');
  assert.equal((await call('/api/memories?person=I1', a)).body.items[0].canChange, false, 'nobody else changes the words, an admin neither');
  assert.equal((await call('/api/memories?person=I1', a)).body.items[0].canRemove, true, 'an admin may remove it');
  r = await call('/api/memories', v, 'POST', { person: 'I1', body: '  I remember  \r\nhis hat. ', name: 'Someone else' });
  assert.equal(r.status, 200);
  const vm = r.body.item;
  assert.equal(vm.body, 'I remember\nhis hat.');
  assert.equal(vm.author, 'Vera', 'the author is who signed in, whatever name is sent');
  assert.equal(vm.canChange, true);
  assert.equal((await call('/api/memories', v, 'POST', { person: 'NOPE', body: 'x' })).status, 404);
  assert.equal((await call('/api/memories', v, 'POST', { person: 'I1', body: '   ' })).status, 400);

  // only the author changes it, and undoes that; an admin may remove it
  assert.equal((await call(`/api/memories/${vm.id}`, a, 'PATCH', { body: 'no' })).status, 403);
  assert.equal((await call(`/api/memories/${vm.id}`, c, 'PATCH', { body: 'no' })).status, 403);
  assert.equal((await call(`/api/memories/${vm.id}`, v, 'PATCH', { body: 'I remember his grey hat.' })).body.item.edited != null, true);
  assert.equal((await call(`/api/memories/${vm.id}`, a, 'DELETE')).status, 200);
  r = await call('/api/memories?person=I1', c);
  assert.deepEqual(r.body.items.map((x) => x.author), ['Aunt May']);

  // her own changes, with what she can undo: a viewer undoes what she wrote
  const mine = (await call('/api/me/changes', v)).body.log;
  assert.deepEqual(mine.map((x) => [x.action, x.canUndo]), [['memory.edit', true], ['memory.add', true]]);
  assert.equal((await call(`/api/revert/${mine[0].id}`, c, 'POST')).status, 403);

  // the admin undoes the removal from the log
  const db2 = openDb(file);
  const del = db2.raw.prepare("SELECT id FROM audit_log WHERE action = 'memory.delete'").get().id;
  const edit = db2.raw.prepare("SELECT detail FROM audit_log WHERE action = 'memory.edit'").get();
  assert.equal(JSON.parse(edit.detail).before, 'I remember\nhis hat.');
  db2.close();
  assert.equal((await call(`/api/revert/${del}`, c, 'POST')).status, 403, 'not Carl\'s memory');
  assert.equal((await call(`/api/revert/${del}`, a, 'POST')).status, 200);
  r = await call('/api/memories?person=I1', v);
  assert.deepEqual(r.body.items.map((x) => x.body), ['He sang\nevery Sunday.', 'I remember his grey hat.']);

  // comments on a photo
  const key = 'media/photos/hartwell-family-1880.jpg';
  assert.equal((await call('/api/memories', c, 'POST', { photo: key, body: 'Taken in the garden.' })).status, 200);
  assert.equal((await call('/api/memories', c, 'POST', { photo: 'media/nope.jpg', body: 'x' })).status, 404);
  assert.equal((await call(`/api/memories?photo=${encodeURIComponent(key)}`, v)).body.items.length, 1);
});

test('memories follow a person merged into another', async () => {
  const file = path.join(tmpdir('memories-merge'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { addMemory, memoriesFor } = await import('../core/memories.mjs');
  addMemory(db, { actor: 'user:1', name: 'Vera', role: 'viewer' }, { kind: 'person', subject: 'I9', body: 'Kind and funny.' });
  changeTree(db, 'cli', (ed) => mergePeople(ed, 'I8', 'I9', {}));
  db.close();
  const s = await startServer(file);
  try {
    const { createAuth } = await import('../server/auth.mjs');
    const db3 = openDb(file); const { code } = await createAuth(db3).addUser({ name: 'Vera', role: 'viewer' }); db3.close();
    const cookie = await signIn(s.base, code);
    const r = await (await fetch(`${s.base}/api/memories?person=I8`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(r.items.map((x) => x.body), ['Kind and funny.']);
    const db4 = openDb(file);
    assert.equal(memoriesFor(db4, 'person', ['I8']).length, 0, 'stored on the old id');
    db4.close();
  } finally { await s.stop(); }
});
