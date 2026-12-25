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

/** What a backup or a restore is still writing. */
export const PART = '.part';
/** What a restore replaces, until the restored one is whole. */
const OLD = '.old';
const sqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * Write a backup of `db` to `file`. noSecrets: leave out sign-in code hashes and the session secret. Everything is
 * written beside it as *.part and only gets its own name when all of it is there and checked, so a file with a backup's
 * name is a whole one, and a backup it replaces stays until then. A media file that is missing in the folder does not stop
 * it: media.missing lists them.
 */
export function backup(db, file, { noSecrets = false, force = false, withMedia = null } = {}) {
  file = path.resolve(file);
  const out = storagePaths(file);
  const manifest = `${out.sidecar.replace(/\.fkdb$/, '')}.json`;
  const store = mediaStore(db);
  const counts = Object.fromEntries(db.raw.prepare('SELECT store, COUNT(*) n FROM blobs GROUP BY store').all().map((r) => [r.store, r.n]));
  const files = [file, counts.sidecar ? out.sidecar : null, counts.folder ? manifest : null].filter(Boolean);
  for (const f of files) if (fs.existsSync(f) && !force) throw new Error(`${f} exists already (use --force to replace it)`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clear = () => { for (const f of files) for (const ext of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${f}${PART}${ext}`, { force: true }); };
  clear();
  try {
    const main = `${file}${PART}`;
    db.raw.exec(`VACUUM INTO ${sqlString(main)}`);
    if (noSecrets) {
      const c = new DatabaseSync(main);
      try { c.exec('DELETE FROM secrets; UPDATE users SET code_lookup = NULL, code_hash = NULL, calendar_key = NULL, password_hash = NULL, setup_lookup = NULL, setup_hash = NULL, setup_expires_at = NULL; VACUUM;'); } finally { c.close(); }
    }
    const media = { mode: store.mode };
    if (counts.sidecar) {
      const side = new DatabaseSync(store.paths().sidecar);
      try { side.exec(`VACUUM INTO ${sqlString(`${out.sidecar}${PART}`)}`); } finally { side.close(); }
      media.sidecar = out.sidecar;
    }
    if (counts.folder) {
      const list = store.shas('folder');
      fs.writeFileSync(`${manifest}${PART}`, JSON.stringify({ folder: store.paths().folder, files: list }, null, 1));
      media.manifest = manifest;
      media.folderFiles = list.length;
      if (withMedia) Object.assign(media, copyMedia(store, list, path.resolve(withMedia)));
    }
    const info = check(main);
    if (info.integrity !== 'ok') throw new Error(`the backup failed its integrity check: ${info.integrity}`);
    for (const f of files) fs.renameSync(`${f}${PART}`, f);
    return { ...info, file, media };
  } catch (e) { clear(); throw e; }
}

/** Copy the media files a folder does not have yet: { withMedia, copied, kept, bytes, missing? }. */
function copyMedia(store, list, dir) {
  let copied = 0, kept = 0, bytes = 0;
  const missing = [];
  for (const { sha256: sha, size } of list) {
    const to = path.join(dir, sha.slice(0, 2), sha);
    if (fs.existsSync(to) && fs.statSync(to).size === size) { kept++; continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try { fs.copyFileSync(store.folderFile(sha), to); }
    catch (e) {
      if (e.code !== 'ENOENT') { fs.rmSync(to, { force: true }); throw e; }
      missing.push(sha);
      continue;
    }
    copied++; bytes += size;
  }
  return { withMedia: dir, copied, kept, bytes, ...(missing.length ? { missing } : {}) };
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
 * The backup is checked, copied beside the target, and migrated forward if it is from an older version. What is there now
 * is moved aside meanwhile, and put back when anything fails. warnings: media the backup should have come with.
 */
export function restore(from, target, { force = false } = {}) {
  from = path.resolve(from); target = path.resolve(target);
  if (from === target) throw new Error('backup and target are the same file');
  const info = check(from);
  if (info.integrity !== 'ok') throw new Error(`the backup failed its integrity check: ${info.integrity}`);
  if (info.version > SCHEMA_VERSION) throw new Error(`the backup has schema version ${info.version}; this familykeeper knows up to ${SCHEMA_VERSION}`);
  if (fs.existsSync(target) && !force) throw new Error(`${target} exists (use --force to replace it; stop the server first)`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // sidecar media travels with the backup; folder media stays where it is (check --media verifies it)
  const side = storagePaths(from).sidecar, pairs = [[from, target], ...(fs.existsSync(side) ? [[side, storagePaths(target).sidecar]] : [])];
  const ALL = ['', '-wal', '-shm'], drop = (f) => { for (const ext of ALL) fs.rmSync(f + ext, { force: true }); };
  const move = (a, b) => { drop(b); for (const ext of ALL) if (fs.existsSync(a + ext)) fs.renameSync(a + ext, b + ext); };
  const placed = [];
  try {
    for (const [a, b] of pairs) fs.copyFileSync(a, `${b}${PART}`);
    for (const [, b] of pairs) {
      const had = fs.existsSync(b);
      if (had) move(b, `${b}${OLD}`);
      placed.push([b, had]);
      fs.renameSync(`${b}${PART}`, b);
    }
    openDb(target).close();   // applies any newer migrations
    const done = check(target);
    if (done.integrity !== 'ok') throw new Error(`the restored database failed its integrity check: ${done.integrity}`);
    for (const [b] of placed) drop(`${b}${OLD}`);
    return { ...done, warnings: missingMedia(target) };
  } catch (e) {
    for (const [, b] of pairs) fs.rmSync(`${b}${PART}`, { force: true });
    for (const [b, had] of placed) { if (had) move(`${b}${OLD}`, b); else drop(b); }
    throw e;
  }
}

/** What a restored database says it has beside it, and has not: sentences for whoever restored it. */
function missingMedia(file) {
  const db = openDb(file);
  try {
    const store = mediaStore(db), n = (s) => store.shas(s).length, out = [];
    if (n('sidecar') && !fs.existsSync(store.paths().sidecar)) out.push(`The backup's media file was not beside it (${path.basename(storagePaths('<backup>.fkdb').sidecar)}): ${n('sidecar')} photo(s) and other files are missing until it is put at ${store.paths().sidecar}.`);
    const gone = store.shas('folder').filter(({ sha256 }) => !fs.existsSync(store.folderFile(sha256))).length;
    if (gone) out.push(`${gone} media file(s) are not in ${store.paths().folder}: copy them there from the backup's media folder.`);
    return out;
  } finally { db.close(); }
}
