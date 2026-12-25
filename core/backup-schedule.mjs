// Backups on a schedule: a dated copy of the database in a folder (another disk, a synced folder),
// every few hours, the oldest pruned. The server starts one when it is due (server/server.mjs runs
// `familykeeper backup --scheduled` as a child process, so the site keeps answering meanwhile), and
// the same command can run from cron or the Windows Task Scheduler.
//
// Settings: backup.dir (the folder; nothing is scheduled without it), backup.everyHours (default 24),
// backup.keep (how many scheduled backups to keep, default 14). Each backup and each failure is a row
// in the audit log (backup.scheduled / backup.failed), which is also where the last one is read from.

import fs from 'node:fs';
import path from 'node:path';
import { backup } from './backup.mjs';
import { storagePaths } from './media-store.mjs';

const num = (v, d, min = 1) => { const n = Number(v); return Number.isFinite(n) && n >= min ? n : d; };

/** The schedule as the settings give it: { dir, everyHours, keep }. dir is null when not set. */
function backupSettings(db) {
  const dir = (db.setting('backup.dir') || '').trim();
  return { dir: dir ? path.resolve(path.dirname(db.file), dir) : null, everyHours: num(db.setting('backup.everyHours'), 24, 0.25), keep: Math.round(num(db.setting('backup.keep'), 14)) };
}

const pad = (n) => String(n).padStart(2, '0');
/** family-20261220-031500.fkdb: the database's own name and when, so they sort by time. */
export function backupName(dbFile, at = new Date()) {
  const base = path.basename(dbFile).replace(/\.[^.]+$/, '') || 'family';
  return `${base}-${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}.fkdb`;
}
const isScheduledName = (dbFile, name) => {
  const base = path.basename(dbFile).replace(/\.[^.]+$/, '') || 'family';
  return name.startsWith(`${base}-`) && /-\d{8}-\d{6}\.fkdb$/.test(name) && !name.endsWith('.media.fkdb');
};

/** The last backup and the last failure, from the audit log. */
function lastBackups(db) {
  const row = (sql) => {
    const r = db.raw.prepare(sql).get();
    return r ? { at: r.at, actor: r.actor, action: r.action, ...(r.detail ? JSON.parse(r.detail) : {}) } : null;
  };
  return {
    ok: row("SELECT * FROM audit_log WHERE action IN ('backup', 'backup.scheduled', 'backup.download') ORDER BY id DESC LIMIT 1"),
    scheduled: row("SELECT * FROM audit_log WHERE action = 'backup.scheduled' ORDER BY id DESC LIMIT 1"),
    failed: row("SELECT * FROM audit_log WHERE action = 'backup.failed' ORDER BY id DESC LIMIT 1"),
  };
}

/**
 * Where backups stand: { configured, dir, everyHours, keep, last, lastScheduled, failed, due, stale, warning }.
 * due: a scheduled backup should run now. stale: the last backup of any kind is older than twice the
 * schedule (or a week when there is none), or there is none. warning: a sentence for the admin pages.
 */
export function backupState(db, { now = new Date() } = {}) {
  const s = backupSettings(db);
  const l = lastBackups(db);
  const age = (r) => (r ? (now - new Date(r.at)) / 3600e3 : Infinity);
  // a failure after the last scheduled backup waits an hour before the next try
  const failedSince = l.failed && (!l.scheduled || l.failed.at > l.scheduled.at);
  const due = Boolean(s.dir) && age(l.scheduled) >= s.everyHours && !(failedSince && age(l.failed) < 1);
  const limit = s.dir ? s.everyHours * 2 : 24 * 7;
  const stale = age(l.ok) > limit;
  const missing = l.scheduled?.media?.missing || 0;   // how many media files it could not find
  let warning = null;
  if (failedSince) warning = `The last scheduled backup failed (${l.failed.error || 'unknown error'}).`;
  else if (missing) warning = `${missing} media file(s) are missing in the media folder, so the last scheduled backup is without them (familykeeper check --media names them).`;
  else if (!s.dir && stale) warning = 'No backups are scheduled: set backup.dir to a folder on another disk.';
  else if (stale) warning = l.ok ? `The last backup is from ${l.ok.at.slice(0, 16).replace('T', ' ')}, longer ago than the schedule allows.` : 'There is no backup yet.';
  return { configured: Boolean(s.dir), ...s, last: l.ok, lastScheduled: l.scheduled, failed: failedSince ? l.failed : null, due, stale, warning };
}

/** The scheduled backups in `dir`, oldest first: [{ file, name, bytes }]. */
export function listScheduled(db, dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => isScheduledName(db.file, n)).sort()
    .map((name) => ({ name, file: path.join(dir, name), bytes: fs.statSync(path.join(dir, name)).size }));
}

/**
 * Write a scheduled backup into `dir` (default backup.dir), check it, and remove the oldest beyond
 * `keep`. Media in a folder is copied incrementally to <dir>/media. Writes the audit row.
 * Returns { file, bytes, integrity, pruned[], media }. On failure writes backup.failed and throws.
 */
export function backupToDir(db, { dir = null, keep = null, actor = 'server', now = new Date() } = {}) {
  const s = backupSettings(db);
  dir = dir ? path.resolve(dir) : s.dir;
  keep = keep ?? s.keep;
  try {
    if (!dir) throw new Error('no folder: set backup.dir, or give --to-dir');
    fs.mkdirSync(dir, { recursive: true });
    // what a run that was cut off left: never a backup, and only in the way
    for (const n of fs.readdirSync(dir)) if (n.startsWith(`${path.basename(db.file).replace(/\.[^.]+$/, '')}-`) && /\.part(-wal|-shm|-journal)?$/.test(n) && now - fs.statSync(path.join(dir, n)).mtime > 24 * 3600e3) fs.rmSync(path.join(dir, n), { force: true });
    const file = path.join(dir, backupName(db.file, now));
    const r = backup(db, file, { force: true, withMedia: path.join(dir, 'media') });
    const pruned = [];
    const all = listScheduled(db, dir);
    for (const old of all.slice(0, Math.max(0, all.length - keep))) {
      if (old.file === file) continue;
      const side = storagePaths(old.file).sidecar;
      for (const f of [old.file, side, `${side.replace(/\.fkdb$/, '')}.json`]) fs.rmSync(f, { force: true });
      pruned.push(old.name);
    }
    const detail = { file, bytes: r.bytes, integrity: r.integrity, pruned, keep, media: r.media.mode === 'inline' ? undefined : { ...r.media, ...(r.media.missing ? { missing: r.media.missing.length } : {}) } };
    db.audit(actor, 'backup.scheduled', 'file', file, detail);
    return { ...detail, media: r.media };
  } catch (e) {
    db.audit(actor, 'backup.failed', 'file', dir, { dir, error: String(e?.message || e).slice(0, 300) });
    throw e;
  }
}
