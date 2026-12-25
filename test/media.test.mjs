// The switchable media store: chunks, ranges, streaming, moves between inline/sidecar/folder with every
// hash checked, backups per mode (folder backups copy only new files), gc. Made-up files only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { openDb } from '../core/db.mjs';
import { dbVfs, sha256 } from '../core/vfs.mjs';
import { mediaStore, CHUNK } from '../core/media-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { backup, restore } from '../core/backup.mjs';
import { applyChanges } from '../core/imports.mjs';
import { tmpdir } from './helpers.mjs';

const GED = '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Anna /Example/\n1 BIRT\n2 DATE 1850\n0 TRLR\n';
const big = crypto.randomBytes(9 * CHUNK + 12345);     // over the 8 MB chunk threshold
const small = Buffer.from('a small photo');

function fresh() {
  const dir = tmpdir('media');
  const db = openDb(path.join(dir, 'm.fkdb'));
  const v = dbVfs(db);
  v.write('sources/family.ged', GED);
  v.write('media/photos/a.jpg', small);
  v.write('media/video/home.mp4', big);
  return { dir, db, v, store: mediaStore(db) };
}
const collect = async (s) => { const parts = []; for await (const c of s) parts.push(c); return Buffer.concat(parts); };

test('large files are kept in chunks; ranges and streams read only what is asked', async () => {
  const { db, v, store } = fresh();
  assert.equal(store.info(sha256(big)).store, 'chunks');
  assert.equal(store.info(sha256(small)).store, 'inline');
  assert.ok(v.read('media/video/home.mp4').equals(big));
  const a = CHUNK - 10, b = 3 * CHUNK + 20;                     // across chunk boundaries
  assert.ok(store.read(sha256(big), a, b).equals(big.subarray(a, b + 1)));
  assert.ok((await collect(v.stream('media/video/home.mp4', { start: a, end: b }))).equals(big.subarray(a, b + 1)));
  assert.ok((await collect(v.stream('media/video/home.mp4'))).equals(big));
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM blob_chunks').get().n, 10);
  db.close();
});

test('media moves inline → sidecar → folder → inline with every hash checked and the tree unchanged', async () => {
  const { dir, db, v, store } = fresh();
  const tree0 = treeJson(db).hash;
  const files = v.paths().map((p) => [p, sha256(v.read(p))]);
  for (const target of ['sidecar', 'folder', 'inline']) {
    const r = store.move(target);
    assert.equal(r.moved, 3, `${target}: three blobs moved`);
    const c = store.check();
    assert.ok(c.ok, `${target}: ${JSON.stringify(c.bad)}`);
    assert.equal(store.mode, target);
    for (const [p, h] of files) assert.equal(sha256(v.read(p)), h, `${target}: ${p}`);
    assert.equal(treeJson(db).hash, tree0, `${target}: tree unchanged`);
    if (target === 'folder') assert.ok(fs.existsSync(path.join(dir, 'm.media', sha256(big).slice(0, 2), sha256(big))));
    if (target === 'sidecar') assert.ok(fs.existsSync(path.join(dir, 'm.media.fkdb')));
  }
  assert.equal(store.info(sha256(big)).store, 'chunks');
  assert.equal(store.move('inline').moved, 0, 'running it again moves nothing');
  // nothing left behind in the other stores
  assert.deepEqual(store.gc(), { sidecar: 0, folder: 0, chunks: 0 });
  db.close();
});

test('a move stopped half-way leaves every file readable and finishes when run again', () => {
  const { db, v, store } = fresh();
  let calls = 0;
  assert.throws(() => store.move('folder', { batch: 1, onProgress: () => { if (++calls === 1) throw new Error('power cut'); } }), /power cut/);
  const where = db.raw.prepare('SELECT store, COUNT(*) n FROM blobs GROUP BY store').all();
  assert.ok(where.length > 1, 'mixed: some moved, some not');
  assert.ok(v.read('media/video/home.mp4').equals(big));
  assert.ok(store.check().ok);
  assert.equal(store.move('folder').moved, 2);
  assert.ok(store.check().ok);
  db.close();
});

test('new files go to the active store; streamed writes never need the whole file in memory', async () => {
  const { db, v, store } = fresh();
  for (const mode of ['folder', 'sidecar', 'inline']) {
    store.move(mode);
    const data = crypto.randomBytes(8 * CHUNK + 7);
    const up = await store.putStream(Readable.from([data.subarray(0, 100), data.subarray(100)]));
    assert.equal(up.sha, sha256(data));
    applyChanges(db, [{ path: `media/video/${mode}.mp4`, sha: up.sha }], { actor: 'test', action: 'files.upload' });
    assert.ok(v.read(`media/video/${mode}.mp4`).equals(data));
    assert.equal(store.info(up.sha).store, mode === 'inline' ? 'chunks' : mode);
  }
  await assert.rejects(store.putStream(Readable.from([crypto.randomBytes(2048)]), { maxBytes: 1024 }), /larger than/);
  assert.throws(() => applyChanges(db, [{ path: 'corrections.json', sha: sha256(small) }]), /must be sent whole/);
  assert.ok(store.check().ok);
  db.close();
});

test('a missing media file is reported, never taken for an empty archive', () => {
  const { db, store } = fresh();
  store.move('folder');
  fs.rmSync(store.folderFile(sha256(small)));
  const c = store.check();
  assert.equal(c.ok, false);
  assert.equal(c.bad[0].reason, 'file missing');
  db.close();
});

test('backups per mode: sidecar travels with the backup; a folder backup copies only new files', () => {
  const { dir, db, v, store } = fresh();
  // sidecar
  store.move('sidecar');
  const b1 = backup(db, path.join(dir, 'bk', 'side.fkdb'));
  assert.ok(fs.existsSync(b1.media.sidecar));
  const target = path.join(dir, 'restored', 'r.fkdb');
  restore(b1.file, target);
  const r = openDb(target);
  assert.ok(dbVfs(r).read('media/video/home.mp4').equals(big));
  assert.ok(mediaStore(r).check().ok);
  r.close();
  // folder, with an incremental media copy
  store.move('folder');
  const media = path.join(dir, 'bk', 'media');
  const b2 = backup(db, path.join(dir, 'bk', 'f1.fkdb'), { withMedia: media });
  assert.equal(b2.media.copied, 3);
  v.write('media/photos/new.jpg', Buffer.from('one more photo'));
  const b3 = backup(db, path.join(dir, 'bk', 'f2.fkdb'), { withMedia: media });
  assert.equal(b3.media.copied, 1, 'only the new file');
  assert.equal(b3.media.kept, 3);
  assert.ok(fs.existsSync(b3.media.manifest));
  db.close();
});

test('removing a file drops its row at once; the bytes in a folder wait for gc', () => {
  const { db, v, store } = fresh();
  store.move('folder');
  const f = store.folderFile(sha256(small));
  applyChanges(db, [{ path: 'media/photos/a.jpg', remove: true }], { actor: 'test' });
  assert.equal(store.has(sha256(small)), false);
  assert.ok(fs.existsSync(f), 'kept until gc');
  assert.equal(store.gc().folder, 1);
  assert.ok(!fs.existsSync(f));
  assert.ok(v.read('media/video/home.mp4').equals(big));
  db.close();
});

test('a full disk refuses the upload and leaves the program running', async (t) => {
  const dir = tmpdir('full-disk'), db = openDb(path.join(dir, 'f.fkdb')), store = mediaStore(db), make = fs.createWriteStream;
  t.mock.method(fs, 'createWriteStream', (f) => { const s = make(f); s._write = (c, e, cb) => cb(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })); s._writev = null; return s; });
  const parts = async function* () { for (let i = 0; i < 20; i++) { yield Buffer.alloc(70000, i); await new Promise((r) => setImmediate(r)); } };
  await assert.rejects(store.putStream(parts()), (e) => e.status === 507 && /no room left/.test(e.message));
  await assert.rejects(store.putStream([Buffer.from('small')]), (e) => e.status === 507);
  t.mock.restoreAll();
  assert.equal((await store.putStream(parts())).size, 1400000);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.familykeeper-upload')), []);
  db.close();
});
