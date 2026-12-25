// Scheduled backups (core/backup-schedule.mjs): a dated copy in backup.dir, checked, the oldest pruned,
// each one in the audit log; when one is due, when backups are stale, and what a failure leaves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { backupToDir, backupState, backupName, listScheduled } from '../core/backup-schedule.mjs';
import { check } from '../core/backup.mjs';
import { mediaStore } from '../core/media-store.mjs';
import { tmpdir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function demo(name) {
  const dir = tmpdir(name);
  const db = openDb(path.join(dir, 'family.fkdb'));
  loadDemo(db);
  return { dir, db };
}

test('a backup goes into the folder with a dated name, is checked, and the oldest beyond keep go', () => {
  const { dir, db } = demo('bs-prune');
  const out = path.join(dir, 'backups');
  const t0 = new Date(2026, 0, 1, 3, 0, 0);
  const names = [];
  for (let i = 0; i < 4; i++) {
    const r = backupToDir(db, { dir: out, keep: 2, now: new Date(t0.getTime() + i * 86400e3) });
    assert.equal(r.integrity, 'ok');
    names.push(path.basename(r.file));
  }
  assert.equal(names[0], 'family-20260101-030000.fkdb');
  assert.deepEqual(listScheduled(db, out).map((x) => x.name), names.slice(2));
  assert.equal(check(path.join(out, names[3])).integrity, 'ok');
  // a file that is not one of ours is never pruned
  fs.writeFileSync(path.join(out, 'notes.txt'), 'keep me');
  backupToDir(db, { dir: out, keep: 1, now: new Date(t0.getTime() + 9 * 86400e3) });
  assert.ok(fs.existsSync(path.join(out, 'notes.txt')));
  const rows = db.raw.prepare("SELECT detail FROM audit_log WHERE action = 'backup.scheduled' ORDER BY id").all().map((r) => JSON.parse(r.detail));
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[2].pruned, [names[0]]);
});

test('due when the last scheduled backup is older than the schedule; stale and warned about otherwise', () => {
  const { dir, db } = demo('bs-due');
  const now = new Date(2026, 5, 1, 12);
  let st = backupState(db, { now });
  assert.equal(st.configured, false);
  assert.equal(st.due, false, 'nothing is scheduled without backup.dir');
  assert.match(st.warning, /No backups are scheduled/);

  db.setSetting('backup.dir', path.join(dir, 'b'));
  db.setSetting('backup.everyHours', '6');
  st = backupState(db, { now });
  assert.equal(st.due, true);
  assert.match(st.warning, /no backup yet/);
  backupToDir(db, { now });
  // read back as the audit log stores it: real time, so the next check is "now"
  st = backupState(db, { now: new Date() });
  assert.equal(st.due, false);
  assert.equal(st.stale, false);
  assert.equal(st.warning, null);
  assert.equal(st.last.action, 'backup.scheduled');
  st = backupState(db, { now: new Date(Date.now() + 7 * 3600e3) });
  assert.equal(st.due, true);
  st = backupState(db, { now: new Date(Date.now() + 13 * 3600e3) });
  assert.equal(st.stale, true);
  assert.match(st.warning, /longer ago than the schedule/);
});

test('a failed backup is logged, warned about, and tried again after an hour', () => {
  const { dir, db } = demo('bs-fail');
  // a file where the folder should be: the folder cannot be made
  const blocker = path.join(dir, 'not-a-folder');
  fs.writeFileSync(blocker, 'x');
  db.setSetting('backup.dir', path.join(blocker, 'sub'));
  assert.throws(() => backupToDir(db));
  const st = backupState(db);
  assert.match(st.warning, /failed/);
  assert.equal(st.due, false, 'not again at once');
  assert.equal(backupState(db, { now: new Date(Date.now() + 2 * 3600e3) }).due, true);
});

test('backupName sorts by time', () => {
  assert.equal(backupName('/x/my-tree.fkdb', new Date(2026, 11, 20, 9, 5, 7)), 'my-tree-20261220-090507.fkdb');
});

test('familykeeper backup --to-dir and --scheduled write a backup; status shows it', () => {
  const { dir, db } = demo('bs-cli');
  db.setSetting('backup.dir', 'scheduled');   // relative to the database
  db.close();
  const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), ...a, '--db', path.join(dir, 'family.fkdb')], { encoding: 'utf8' });
  assert.match(run('backup', '--to-dir', path.join(dir, 'other'), '--keep', '3'), /backup written: .*other/);
  assert.match(run('backup', '--scheduled'), /backup written: .*scheduled/);
  assert.equal(fs.readdirSync(path.join(dir, 'scheduled')).filter((n) => n.endsWith('.fkdb')).length, 1);
  const status = run('status');
  assert.match(status, /backups +every 24 h to .*scheduled, keeping 14/);
  assert.match(status, /last .*backup\.scheduled/);
});

test('a backup that fails leaves no file that looks like one, and pushes out no good one', (t) => {
  const { dir, db } = demo('bs-half'), out = path.join(dir, 'backups'), day = (n) => new Date(2026, 0, n, 3, 0, 0);
  mediaStore(db).move('folder');
  for (const n of [1, 2]) backupToDir(db, { dir: out, keep: 3, now: day(n) });
  const good = listScheduled(db, out).map((x) => x.name);
  fs.rmSync(path.join(out, 'media'), { recursive: true });
  t.mock.method(fs, 'copyFileSync', () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); });
  for (const n of [3, 4, 5, 6]) assert.throws(() => backupToDir(db, { dir: out, keep: 3, now: day(n) }), /no space/);
  t.mock.restoreAll();
  assert.deepEqual(fs.readdirSync(out).filter((n) => n !== 'media' && !n.endsWith('.json')), good);
  backupToDir(db, { dir: out, keep: 3, now: day(7) });
  assert.equal(listScheduled(db, out).length, 3);
  // what a run that was cut off left goes with the next one
  const cut = path.join(out, 'family-20260101-040000.fkdb.part');
  fs.writeFileSync(cut, 'x');
  fs.utimesSync(cut, day(1), day(1));
  backupToDir(db, { dir: out, keep: 3, now: day(8) });
  assert.equal(fs.existsSync(cut), false);
});

test('a missing media file is told, and does not stop the backup', () => {
  const { dir, db } = demo('bs-missing'), out = path.join(dir, 'backups'), store = mediaStore(db);
  store.move('folder');
  fs.rmSync(store.folderFile(store.shas('folder')[0].sha256));
  const r = backupToDir(db, { dir: out, keep: 3 });
  assert.equal(r.media.missing.length, 1);
  assert.match(backupState(db).warning, /1 media file\(s\) are missing/);
});
