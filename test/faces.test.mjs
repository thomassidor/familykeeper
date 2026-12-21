// Marking people in photos as a contributor, and "Who is this?" (server: /api/photos, /api/tags,
// /api/faces): contributors name faces, a viewer's answer is a suggestion, and the dating stays admin-only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';
// personal sign-in codes, made with the test database
let viewerCode;

test('contributors mark faces; anyone answers "Who is this?"; a viewer\'s answer waits for a check', async (t) => {
  const file = path.join(tmpdir('faces'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  viewerCode = (await auth.addUser({ name: 'Test Viewer', role: 'viewer' })).code;
  const carl = (await auth.addUser({ name: 'Carl', role: 'contributor' })).code;
  const vera = (await auth.addUser({ name: 'Vera', role: 'viewer' })).code;
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const [c, v] = [await signIn(s.base, carl), await signIn(s.base, vera)];
  const call = (p, cookie, opts = {}) => fetch(`${s.base}${p}`, { ...opts, headers: { Cookie: cookie, 'Content-Type': 'application/json' } });
  const key = 'media/photos/hartwell-family-1880.jpg';
  const P = `/api/photos/${encodeURIComponent(key)}`;

  assert.equal((await call(P, v)).status, 403, 'viewers do not mark faces');
  const detail = await (await call(P, c)).json();
  assert.ok(detail.candidates.length);
  assert.equal((await call(`${P}/date`, c, { method: 'PUT', body: JSON.stringify({ year: 1880 }) })).status, 404, 'no dating here');
  assert.equal((await call(`/api/admin/photos/${encodeURIComponent(key)}/date`, c, { method: 'PUT', body: JSON.stringify({ year: 1880 }) })).status, 403);

  // two faces marked without names
  const add = async (box) => (await (await call(`${P}/tags`, c, { method: 'POST', body: JSON.stringify({ ...box, label: 'a boy' }) })).json()).id;
  const a = await add({ x: 0.1, y: 0.1, w: 0.1, h: 0.15 });
  const b = await add({ x: 0.5, y: 0.1, w: 0.1, h: 0.15 });
  let faces = await (await call('/api/faces', v)).json();
  assert.deepEqual(faces.unnamed.map((f) => f.id).sort(), [a, b].sort());
  assert.equal(faces.canName, false);
  assert.ok(faces.unnamed[0].photo.people.some((p) => p.id === 'I1'));

  // the viewer's answer is a suggestion; the contributor's names it
  assert.equal((await call(`/api/faces/${a}/answer`, v, { method: 'POST', body: JSON.stringify({ person: 'I9' }) })).status, 200);
  assert.equal((await call(`/api/faces/${b}/answer`, c, { method: 'POST', body: JSON.stringify({ person: 'I7' }) })).status, 200);
  assert.equal((await call(`/api/faces/${b}/answer`, v, { method: 'POST', body: JSON.stringify({ person: 'I8' }) })).status, 409, 'named already');
  assert.equal((await call(`/api/faces/${a}/answer`, v, { method: 'POST', body: JSON.stringify({ person: 'NOPE' }) })).status, 400);
  faces = await (await call('/api/faces', c)).json();
  assert.equal(faces.unnamed.length, 0);
  assert.deepEqual(faces.toCheck.map((f) => [f.id, f.person]), [[a, 'I9']]);
  assert.match(faces.toCheck[0].note, /Suggested by Vera/);

  // the contributor checks it, and can undo their own tag change
  assert.equal((await call(`/api/tags/${a}`, c, { method: 'PATCH', body: JSON.stringify({ status: 'confirmed', note: null }) })).status, 200);
  assert.equal((await (await call('/api/faces', c)).json()).toCheck.length, 0);
  const log = await (await call('/api/people/I1/history', c)).json();
  assert.ok(log);
  const db2 = openDb(file);
  const last = db2.raw.prepare("SELECT id FROM audit_log WHERE action = 'photo.tag.update' AND actor LIKE 'user:%' ORDER BY id DESC LIMIT 1").get().id;
  db2.close();
  assert.equal((await call(`/api/revert/${last}`, c, { method: 'POST' })).status, 200, 'a contributor undoes their own tag change');
});
