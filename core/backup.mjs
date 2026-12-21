// Backup and restore of the database file (and, by storage mode, its media).
//
// backup uses VACUUM INTO: a consistent copy even while the server is running and writing,
// including what is still in the write-ahead log. Copying the .fkdb file by hand while the
// server runs can miss recent changes.
//
// Media (core/media-store.mjs): inline media is inside the one file. Sidecar media is copied the same
// way to <backup>.media.fkdb. Folder media is listed in <backup>.media.json; with `withMedia` the files
// the target folder does not have yet are copied there (they never change, so a folder backup is
// incremental).

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, SCHEMA_VERSION } from './db.mjs';
import { mediaStore, storagePaths } from './media-store.mjs';

const sqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Write a backup of `db` to `file`. noSecrets: leave out sign-in code hashes and the session secret. */
export function backup(db, file, { noSecrets = false, force = false, withMedia = null } = {}) {
  file = path.resolve(file);
  const out = storagePaths(file);
  const manifest = `${out.sidecar.replace(/\.fkdb$/, '')}.json`;
  const store = mediaStore(db);
  const counts = Object.fromEntries(db.raw.prepare('SELECT store, COUNT(*) n FROM blobs GROUP BY store').all().map((r) => [r.store, r.n]));
  for (const f of [file, counts.sidecar ? out.sidecar : null, counts.folder ? manifest : null].filter(Boolean)) {
    if (fs.existsSync(f)) {
      if (!force) throw new Error(`${f} exists already (use --force to replace it)`);
      fs.rmSync(f);
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db.raw.exec(`VACUUM INTO ${sqlString(file)}`);
  if (noSecrets) {
    const c = new DatabaseSync(file);
    c.exec('DELETE FROM secrets; UPDATE users SET code_lookup = NULL, code_hash = NULL, calendar_key = NULL, password_hash = NULL, setup_lookup = NULL, setup_hash = NULL, setup_expires_at = NULL; VACUUM;');
    c.close();
  }
  const media = { mode: store.mode };
  if (counts.sidecar) {
    const side = new DatabaseSync(store.paths().sidecar);
    try { side.exec(`VACUUM INTO ${sqlString(out.sidecar)}`); } finally { side.close(); }
    media.sidecar = out.sidecar;
  }
  if (counts.folder) {
    const list = store.shas('folder');
    fs.writeFileSync(manifest, JSON.stringify({ folder: store.paths().folder, files: list }, null, 1));
    media.manifest = manifest;
    media.folderFiles = list.length;
    if (withMedia) {
      let copied = 0, kept = 0, bytes = 0;
      for (const { sha256: sha, size } of list) {
        const to = path.join(path.resolve(withMedia), sha.slice(0, 2), sha);
        if (fs.existsSync(to) && fs.statSync(to).size === size) { kept++; continue; }
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(store.folderFile(sha), to);
        copied++; bytes += size;
      }
      Object.assign(media, { withMedia: path.resolve(withMedia), copied, kept, bytes });
    }
  }
  return { ...check(file), media };
}

/** Integrity and schema check of a database file, without changing it. */
export function check(file) {
  const c = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = c.prepare('PRAGMA integrity_check').get().integrity_check;
    const hasMig = c.prepare("SELECT 1 FROM sqlite_master WHERE name = 'schema_migrations'").get();
    const version = hasMig ? c.prepare('SELECT MAX(version) v FROM schema_migrations').get().v : 0;
    const n = (t) => { try { return c.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n; } catch { return null; } };
    return {
      file, bytes: fs.statSync(file).size, integrity, version,
      counts: { files: n('files'), blobs: n('blobs'), photo_tags: n('photo_tags'), photo_dates: n('photo_dates'), dating_runs: n('dating_runs'), secrets: n('secrets') },
    };
  } finally { c.close(); }
}

/**
 * Put a backup in place as the database `target`. Stop the server first.
 * The backup is checked, copied, and migrated forward if it is from an older version.
 */
export function restore(from, target, { force = false } = {}) {
  from = path.resolve(from); target = path.resolve(target);
  if (from === target) throw new Error('backup and target are the same file');
  const info = check(from);
  if (info.integrity !== 'ok') throw new Error(`the backup failed its integrity check: ${info.integrity}`);
  if (info.version > SCHEMA_VERSION) throw new Error(`the backup has schema version ${info.version}; this familykeeper knows up to ${SCHEMA_VERSION}`);
  if (fs.existsSync(target) && !force) throw new Error(`${target} exists (use --force to replace it; stop the server first)`);
  for (const ext of ['', '-wal', '-shm']) fs.rmSync(target + ext, { force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(from, target);
  // sidecar media travels with the backup; folder media stays where it is (check --media verifies it)
  const side = storagePaths(from).sidecar;
  if (fs.existsSync(side)) {
    const t = storagePaths(target).sidecar;
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(t + ext, { force: true });
    fs.copyFileSync(side, t);
  }
  openDb(target).close();   // applies any newer migrations
  return check(target);
}
