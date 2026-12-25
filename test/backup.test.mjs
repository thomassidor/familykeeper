import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, SCHEMA_VERSION } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { backup, restore, check } from '../core/backup.mjs';
import { mediaStore } from '../core/media-store.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir } from './helpers.mjs';

async function sample() {
  const dir = tmpdir('backup');
  const db = openDb(path.join(dir, 'live.fkdb'));
  dbVfs(db).write('media/photos/p.jpg', Buffer.from([0xff, 0xd8, 1, 2, 3]));
  dbVfs(db).write('corrections.json', '{"corrections":[]}');
  db.addTag('p1', { person_id: 'I1', x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
  const { code } = await createAuth(db).addUser({ name: 'Ada', role: 'admin' });
  return { dir, db, code };
}

test('backup -> restore gives back the same data, while the source stays open', async () => {
  const { dir, db, code } = await sample();
  const info = backup(db, path.join(dir, 'b.fkdb'));
  assert.equal(info.integrity, 'ok');
  assert.equal(info.counts.files, 2);
  dbVfs(db).write('after-backup.json', '{}');          // not in the backup
  const r = restore(path.join(dir, 'b.fkdb'), path.join(dir, 'restored.fkdb'));
  assert.equal(r.integrity, 'ok');
  const back = openDb(path.join(dir, 'restored.fkdb'));
  const v = dbVfs(back);
  assert.deepEqual([...v.read('media/photos/p.jpg')], [0xff, 0xd8, 1, 2, 3]);
  assert.equal(v.exists('after-backup.json'), false);
  assert.equal(back.allTags().length, 1);
  assert.equal((await createAuth(back).signIn(code))?.role, 'admin', 'sign-in codes survive');
  back.close(); db.close();
});

test('--no-secrets leaves out the code hashes and the session secret', async () => {
  const { dir, db } = await sample();
  const info = backup(db, path.join(dir, 'shareable.fkdb'), { noSecrets: true });
  assert.equal(info.counts.secrets, 0);
  assert.equal(info.counts.files, 2);
  db.close();
});

test('backup and restore refuse to overwrite without force', async () => {
  const { dir, db } = await sample();
  backup(db, path.join(dir, 'b.fkdb'));
  assert.throws(() => backup(db, path.join(dir, 'b.fkdb')), /exists/);
  assert.throws(() => restore(path.join(dir, 'b.fkdb'), path.join(dir, 'live.fkdb')), /exists/);
  backup(db, path.join(dir, 'b.fkdb'), { force: true });
  db.close();
});

test('restore refuses a damaged file', async () => {
  const { dir, db } = await sample();
  db.close();
  const bad = path.join(dir, 'bad.fkdb');
  fs.writeFileSync(bad, 'not a database');
  assert.throws(() => restore(bad, path.join(dir, 'x.fkdb')));
  assert.equal(fs.existsSync(path.join(dir, 'x.fkdb')), false);
});

test('a database from an older schema is migrated on restore', () => {
  const dir = tmpdir('oldschema');
  const { DatabaseSync } = await_sqlite();
  const old = new DatabaseSync(path.join(dir, 'family.db'));
  old.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO settings VALUES ('session_secret', 'abc'), ('code_admin', 'salt:hash'), ('other', 'x');`);
  old.close();
  const r = restore(path.join(dir, 'family.db'), path.join(dir, 'new.fkdb'));
  assert.equal(r.version, SCHEMA_VERSION);
  const db = openDb(path.join(dir, 'new.fkdb'));
  assert.equal(db.setting('session_secret'), 'abc');
  assert.deepEqual(Object.keys(db.settings()), ['other'], 'secrets moved out of settings');
  assert.equal(check(path.join(dir, 'new.fkdb')).counts.secrets, 1, 'the shared admin code is dropped');
  db.close();
});

import { createRequire } from 'node:module';
function await_sqlite() { return createRequire(import.meta.url)('node:sqlite'); }

test('a restore that fails puts back what was there', async (t) => {
  const { dir, db } = await sample();
  backup(db, path.join(dir, 'b.fkdb'));
  dbVfs(db).write('after-backup.json', '{}');
  db.close();
  const live = path.join(dir, 'live.fkdb'), has = () => { const d = openDb(live); try { return dbVfs(d).exists('after-backup.json'); } finally { d.close(); } };
  t.mock.method(fs, 'copyFileSync', () => { throw new Error('no space left on device'); });
  assert.throws(() => restore(path.join(dir, 'b.fkdb'), live, { force: true }), /no space/);
  t.mock.restoreAll();
  assert.equal(has(), true);
  // fails once the copy is in place
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (a, b) => { if (String(a).endsWith('.part')) throw new Error('cannot rename'); return rename(a, b); });
  assert.throws(() => restore(path.join(dir, 'b.fkdb'), live, { force: true }), /cannot rename/);
  t.mock.restoreAll();
  assert.equal(has(), true);
  assert.deepEqual(restore(path.join(dir, 'b.fkdb'), live, { force: true }).warnings, []);
  assert.equal(has(), false);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => /\.(part|old)/.test(n)), []);
});

test('a restore says when the media did not come with it', async () => {
  const { dir, db } = await sample();
  mediaStore(db).move('sidecar');
  const b = path.join(dir, 'b.fkdb'), info = backup(db, b);
  fs.rmSync(info.media.sidecar);
  assert.match(restore(b, path.join(dir, 'sub', 'r.fkdb')).warnings.join(), /2 photo/);
  db.close();
});
