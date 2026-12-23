// Photos, films and documents added on the site (core/media-edit.mjs, server/media-api.mjs): the
// upload, the camera date, who may change or remove it, the file kept on removal, and undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree, readTree } from '../core/tree-store.mjs';
import { uploadKind, uploadPath } from '../core/media-edit.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';
// personal sign-in codes, made with the test database
let viewerCode, adminCode;

// a tiny JPEG with an EXIF capture date (2019:08:03 14:22:10)
function jpegWithDate() {
  const tiff = Buffer.alloc(64);
  tiff.write('II', 0, 'ascii'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);                               // IFD0: one entry, the EXIF pointer
  tiff.writeUInt16LE(0x8769, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  tiff.writeUInt16LE(1, 26);                              // EXIF IFD: DateTimeOriginal
  tiff.writeUInt16LE(0x9003, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(20, 32); tiff.writeUInt32LE(44, 36);
  tiff.writeUInt32LE(0, 40);
  const date = Buffer.from('2019:08:03 14:22:10\0', 'ascii');
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff.subarray(0, 44), date]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff, 0xda, 0, 2, 0xff, 0xd9])]);
}

test('what is taken, and where it is kept', () => {
  assert.equal(uploadKind('Grandma 1952.JPG'), 'photo');
  assert.equal(uploadKind('wedding.mov'), 'video');
  assert.equal(uploadKind('letter.pdf'), 'document');
  assert.equal(uploadKind('page.html'), null);
  assert.equal(uploadKind('logo.svg'), null);
  assert.equal(uploadPath('Bedstemor på Ærø.JPG', 'ab'.repeat(32)), 'media/uploads/ab/abababababab-bedstemor-pa-r.jpg');
});

test('over HTTP: contributors add files to people; the uploader or an admin changes and removes them; undo', async (t) => {
  const file = path.join(tmpdir('media-up'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  viewerCode = (await auth.addUser({ name: 'Test Viewer', role: 'viewer' })).code;
  const carl = (await auth.addUser({ name: 'Carl', role: 'contributor' })).code;
  const cleo = (await auth.addUser({ name: 'Cleo', role: 'contributor' })).code;
  adminCode = (await auth.addUser({ name: 'Test Admin', role: 'admin' })).code;
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const [viewer, c1, c2, admin] = [await signIn(s.base, viewerCode), await signIn(s.base, carl), await signIn(s.base, cleo), await signIn(s.base, adminCode)];
  const call = (p, cookie, opts = {}) => fetch(`${s.base}${p}`, { ...opts, headers: { Cookie: cookie, ...(opts.headers || {}) } });
  const up = (cookie, q, body) => call(`/api/media?${new URLSearchParams(q)}`, cookie, { method: 'PUT', body });
  const tree = async () => (await call('/data/tree.json', admin)).json();

  assert.equal((await up(viewer, { name: 'a.jpg', people: 'I1' }, jpegWithDate())).status, 403);
  assert.equal((await up(c1, { name: 'a.html', people: 'I1' }, Buffer.from('<script>'))).status, 415);
  assert.equal((await up(c1, { name: 'a.jpg', people: 'I1,NOPE' }, jpegWithDate())).status, 400);

  const r = await up(c1, { name: 'Picnic.jpg', people: 'I1,I2', caption: 'The picnic' }, jpegWithDate());
  assert.equal(r.status, 200, await r.clone().text());
  const { entry } = await r.json();
  assert.equal(entry.taken.iso, '2019-08-03', 'the camera date, as none was given');
  assert.equal(entry.taken.origin, 'camera');
  assert.equal(entry.uploadedBy, 'Carl');
  let t1 = await tree();
  for (const id of ['I1', 'I2']) assert.ok(t1.people[id].media.some((m) => m.id === entry.id), `on ${id}`);
  const bytes = await call(`/data/${entry.local}`, viewer);
  assert.equal(bytes.status, 200);
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), jpegWithDate());

  // a document with a date given
  const doc = await (await up(c1, { name: 'letter.pdf', people: 'I1', date: '1923' }, Buffer.from('%PDF-1.4 test'))).json();
  assert.equal(doc.entry.kind, 'document');
  assert.equal(doc.entry.taken.iso, '1923');

  // change: someone else's upload, no; the uploader, yes (people too)
  const patch = (cookie, body) => call(`/api/media?id=${encodeURIComponent(entry.id)}`, cookie, { method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  assert.equal((await patch(c2, { caption: 'Mine now' })).status, 200, 'any contributor corrects what a file shows');
  assert.equal((await patch(c1, { caption: 'The picnic by the lake' })).status, 200);
  assert.equal((await patch(c1, { caption: 'The picnic by the lake', people: ['I1', 'I7'] })).status, 200);
  t1 = await tree();
  assert.ok(!t1.people.I2.media.some((m) => m.id === entry.id), 'taken off I2');
  assert.equal(t1.people.I7.media.find((m) => m.id === entry.id).caption, 'The picnic by the lake');
  const hist = (await (await call('/api/people/I2/history', admin)).json()).history;
  assert.ok(hist.some((h) => h.action === 'media.update'), 'I2 sees that the photo was taken off them');

  // remove (an admin may): gone from the tree, the file kept for an undo
  assert.equal((await call(`/api/media?id=${encodeURIComponent(entry.id)}`, admin, { method: 'DELETE' })).status, 200);
  t1 = await tree();
  assert.ok(!t1.people.I1.media.some((m) => m.id === entry.id));
  assert.equal((await call(`/data/${entry.local}`, admin)).status, 404);
  const del = (await (await call('/api/people/I1/history', admin)).json()).history.find((h) => h.action === 'media.delete');
  const kept = `/data/${entry.local.replace('media/', 'media/removed/')}`;
  assert.deepEqual([(await call(kept, admin)).status, (await call(kept, c2)).status], [200, 404], 'only an admin still sees a removed file');
  assert.ok(del.canUndo);
  assert.equal((await call(`/api/revert/${del.id}`, admin, { method: 'POST' })).status, 200);
  t1 = await tree();
  assert.equal(t1.people.I1.media.find((m) => m.id === entry.id).caption, 'The picnic by the lake', 'back as it was');
  assert.equal((await call(`/data/${entry.local}`, admin)).status, 200, 'and its file');
});

test('undoing an upload takes it off again', () => {
  const file = path.join(tmpdir('media-undo'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  return import('../core/tree-store.mjs').then(async ({ changeTree }) => {
    const { addMedia } = await import('../core/media-edit.mjs');
    const { dbVfs } = await import('../core/vfs.mjs');
    const { revert } = await import('../core/revert.mjs');
    const vfs = dbVfs(db);
    changeTree(db, 'cli', (ed) => { vfs.write('media/uploads/aa/x.txt', 'hello'); addMedia(ed, 'media/uploads/aa/x.txt', { name: 'x.txt', kind: 'document', caption: 'A note' }, ['I1']); });
    const id = db.raw.prepare("SELECT id FROM audit_log WHERE action = 'media.add'").get().id;
    revert(db, id, { actor: 'cli', role: 'admin' });
    assert.ok(!readTree(db, (ed) => ed.person('I1')).media.some((m) => m.id === 'media/uploads/aa/x.txt'));
    assert.ok(vfs.exists('media/removed/uploads/aa/x.txt'), 'kept, in case the undo is undone');
  });
});

test('photos nobody is named in, and albums made on the site', async (t) => {
  const file = path.join(tmpdir('albums'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  const code = {};
  for (const [k, role] of [['viewer', 'viewer'], ['carl', 'contributor'], ['cleo', 'contributor'], ['admin', 'admin']]) code[k] = (await auth.addUser({ name: k, role })).code;
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const who = {};
  for (const k of Object.keys(code)) who[k] = await signIn(s.base, code[k]);
  const call = async (as, method, p, body) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(`${s.base}${p}`, { method, headers: { Cookie: who[as], ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? body : body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const site = async () => (await call('admin', 'GET', '/data/tree.json')).body.albums?.site?.albums || [];
  const loose = async () => ((await site()).find((a) => a.id === 'loose')?.photos || []).map((m) => m.id);
  const undo = async (action) => {
    const { body } = await call('admin', 'GET', '/api/admin/log?limit=20');
    const row = body.log.find((r) => r.action === action);
    return call('admin', 'POST', `/api/revert/${row.id}`);
  };
  assert.deepEqual(await site(), []);

  const up = await call('carl', 'PUT', '/api/media?name=who.jpg&caption=On+the+pier', jpegWithDate());
  assert.equal(up.status, 200);
  const id = up.body.entry.id;
  assert.deepEqual(await loose(), [id]);
  assert.equal((await call('carl', 'PUT', '/api/media?name=letter.pdf', Buffer.from('%PDF-1.4'))).status, 400);   // a document is somebody's

  // naming someone puts it on them; taking the last name off makes it loose again
  assert.equal((await call('carl', 'PATCH', `/api/media?id=${encodeURIComponent(id)}`, { people: ['I1'] })).status, 200);
  assert.deepEqual(await loose(), []);
  let tree = (await call('admin', 'GET', '/data/tree.json')).body;
  assert.ok(tree.people.I1.media.some((m) => m.id === id));
  assert.equal((await undo('media.update')).status, 200);
  assert.deepEqual(await loose(), [id]);

  // an album holds photos by id, wherever they are
  const mine = tree.people.I1.media.find((m) => m.id !== id && m.local).id;
  assert.equal((await call('viewer', 'POST', '/api/albums', { title: 'No' })).status, 403);
  const a = (await call('carl', 'POST', '/api/albums', { title: 'The pier' })).body.album;
  assert.equal((await call('cleo', 'POST', '/api/albums', { title: 'the PIER' })).status, 409);
  assert.equal((await call('cleo', 'PATCH', `/api/albums/${a.id}`, { add: [id, mine] })).status, 200);
  assert.equal((await call('cleo', 'PATCH', `/api/albums/${a.id}`, { add: ['nope'] })).status, 404);
  assert.equal((await call('cleo', 'PATCH', `/api/albums/${a.id}`, { title: 'Mine now' })).status, 403);
  const photos = async () => ((await site()).find((x) => x.id === a.id)?.photos || []).map((m) => m.id);
  assert.deepEqual(await photos(), [id, mine]);

  // a removed photo leaves the album, and comes back to it
  assert.equal((await call('carl', 'DELETE', `/api/media?id=${encodeURIComponent(id)}`)).status, 200);
  assert.deepEqual(await photos(), [mine]);
  assert.equal((await undo('media.delete')).status, 200);
  assert.deepEqual([await photos(), await loose()], [[id, mine], [id]]);

  assert.equal((await call('cleo', 'DELETE', `/api/albums/${a.id}`)).status, 403);
  assert.equal((await call('carl', 'DELETE', `/api/albums/${a.id}`)).status, 200);
  assert.deepEqual(await photos(), []);
  assert.equal((await undo('album.delete')).status, 200);
  assert.deepEqual(await photos(), [id, mine]);
  const next = (await call('carl', 'POST', '/api/albums', { title: 'Another' })).body.album;
  assert.notEqual(next.id, a.id);

  const news = (await call('viewer', 'GET', '/api/whats-new?days=2')).body.items;
  assert.equal(news.find((x) => x.kind === 'file').files[0].id, id);
  assert.deepEqual(news.filter((x) => x.kind === 'album').map((x) => x.title).sort(), ['Another', 'The pier']);
});
