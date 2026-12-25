// Where file bytes live. Everything else reaches bytes only by content hash (sha256), so the bytes can
// move between stores without touching any other table.
//
//   storage.media = inline   (default) the blobs table of the main database; files over 8 MB in 1 MB chunks
//                   sidecar  a second database next to the main one: <name>.media.fkdb
//                   folder   a content-addressed folder next to the database: <name>.media/ab/abcdef…
//
// The main database's `blobs` table is the index in every mode: one row per hash with its size and
// `store` (inline | chunks | sidecar | folder), so a move can stop half-way and go on later, and every
// referenced file can be checked (`check`). Writes go to the active mode.
//
// Deleting: rows nothing refers to are removed with the change that orphaned them (`dropOrphans`, in
// the same transaction); bytes in the sidecar or folder are removed later by `gc`, so a rolled-back
// transaction never loses bytes.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';

export const MODES = ['inline', 'sidecar', 'folder'];
export const CHUNK = 1024 * 1024;
const CHUNK_ABOVE = 8 * 1024 * 1024;
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const toBuf = (u8) => (u8 == null ? null : Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
const HEX = /^[0-9a-f]{64}$/;

/** Tables that refer to blobs: a blob no row refers to may be removed. */
const BLOB_REFS = [
  'SELECT sha256 FROM files',
  'SELECT sha256 FROM imports WHERE sha256 IS NOT NULL',
  'SELECT sha256 FROM research_staging WHERE sha256 IS NOT NULL',
  'SELECT transcript_sha FROM research_tasks WHERE transcript_sha IS NOT NULL',
];

export function storagePaths(dbFile, settingFolder = null) {
  const base = dbFile.replace(/\.fkdb$/i, '').replace(/\.db$/i, '');
  return { sidecar: `${base}.media.fkdb`, folder: settingFolder ? path.resolve(path.dirname(dbFile), settingFolder) : `${base}.media` };
}

const stores = new WeakMap();
/** The media store of a database handle (core/db.mjs). */
export function mediaStore(db) {
  if (!stores.has(db)) stores.set(db, createStore(db));
  return stores.get(db);
}

/** Close the sidecar connection of a handle, if one is open. */
export function closeStore(db) { stores.get(db)?.close(); stores.delete(db); }

function createStore(db) {
  const raw = db.raw;
  const paths = () => storagePaths(db.file, db.setting('storage.folder'));
  let side = null;
  const sidecar = (create = false) => {
    if (side) return side;
    const f = paths().sidecar;
    if (!create && !fs.existsSync(f)) throw new Error(`The media database ${f} is missing. Restore it next to the main database (or set storage.media back after restoring).`);
    side = new DatabaseSync(f);
    side.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS blobs (sha256 TEXT PRIMARY KEY, size INTEGER NOT NULL, chunked INTEGER NOT NULL DEFAULT 0, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS blob_chunks (sha256 TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (sha256, n));`);
    return side;
  };
  const folderFile = (sha) => path.join(paths().folder, sha.slice(0, 2), sha);

  const st = {
    info: raw.prepare('SELECT sha256, size, store FROM blobs WHERE sha256 = ?'),
    data: raw.prepare('SELECT data FROM blobs WHERE sha256 = ?'),
    chunks: raw.prepare('SELECT n, data FROM blob_chunks WHERE sha256 = ? AND n BETWEEN ? AND ? ORDER BY n'),
    insert: raw.prepare('INSERT INTO blobs (sha256, size, data, store) VALUES (?, ?, ?, ?)'),
    setStore: raw.prepare("UPDATE blobs SET store = ?, data = CASE WHEN ? = 'inline' THEN ? ELSE x'' END WHERE sha256 = ?"),
    putChunk: raw.prepare('INSERT OR REPLACE INTO blob_chunks (sha256, n, data) VALUES (?, ?, ?)'),
    delChunks: raw.prepare('DELETE FROM blob_chunks WHERE sha256 = ?'),
    delRow: raw.prepare('DELETE FROM blobs WHERE sha256 = ?'),
  };

  const mode = () => (MODES.includes(db.setting('storage.media')) ? db.setting('storage.media') : 'inline');

  // ---- writing bytes into one store (the row is handled by the caller) ----
  function writeTo(where, sha, buf) {
    if (where === 'inline') {
      if (buf.length > CHUNK_ABOVE) {
        for (let n = 0, o = 0; o < buf.length; n++, o += CHUNK) st.putChunk.run(sha, n, buf.subarray(o, o + CHUNK));
        return 'chunks';
      }
      return 'inline';
    }
    if (where === 'sidecar') {
      const s = sidecar(true);
      if (!s.prepare('SELECT 1 FROM blobs WHERE sha256 = ?').get(sha)) {
        if (buf.length > CHUNK_ABOVE) {
          s.exec('BEGIN');
          try {
            const put = s.prepare('INSERT OR REPLACE INTO blob_chunks (sha256, n, data) VALUES (?, ?, ?)');
            for (let n = 0, o = 0; o < buf.length; n++, o += CHUNK) put.run(sha, n, buf.subarray(o, o + CHUNK));
            s.prepare("INSERT INTO blobs (sha256, size, chunked, data) VALUES (?, ?, 1, x'')").run(sha, buf.length);
            s.exec('COMMIT');
          } catch (e) { s.exec('ROLLBACK'); throw e; }
        } else s.prepare('INSERT INTO blobs (sha256, size, chunked, data) VALUES (?, ?, 0, ?)').run(sha, buf.length, buf);
      }
      return 'sidecar';
    }
    if (where === 'folder') {
      const f = folderFile(sha);
      if (!fs.existsSync(f) || fs.statSync(f).size !== buf.length) {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        const tmp = `${f}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, f);
      }
      return 'folder';
    }
    throw new Error(`unknown store ${where}`);
  }

  // ---- reading a byte range [start, end] (inclusive) ----
  function readRange(row, start, end) {
    const { sha256: sha, size, store } = row;
    if (size === 0) return Buffer.alloc(0);
    end = Math.min(end ?? size - 1, size - 1);
    if (store === 'inline') return toBuf(st.data.get(sha).data).subarray(start, end + 1);
    if (store === 'chunks' || store === 'sidecar') {
      if (store === 'sidecar') {
        const s = sidecar();
        const r = s.prepare('SELECT chunked, size FROM blobs WHERE sha256 = ?').get(sha);
        if (!r) throw new Error(`missing in the media database: ${sha}`);
        if (!r.chunked) return toBuf(s.prepare('SELECT data FROM blobs WHERE sha256 = ?').get(sha).data).subarray(start, end + 1);
        const rows = s.prepare('SELECT n, data FROM blob_chunks WHERE sha256 = ? AND n BETWEEN ? AND ? ORDER BY n').all(sha, Math.floor(start / CHUNK), Math.floor(end / CHUNK));
        return sliceChunks(rows, start, end);
      }
      return sliceChunks(st.chunks.all(sha, Math.floor(start / CHUNK), Math.floor(end / CHUNK)), start, end);
    }
    if (store === 'folder') {
      const f = folderFile(sha);
      const fd = fs.openSync(f, 'r');
      try {
        const buf = Buffer.alloc(end - start + 1);
        fs.readSync(fd, buf, 0, buf.length, start);
        return buf;
      } finally { fs.closeSync(fd); }
    }
    throw new Error(`unknown store ${store}`);
  }
  function sliceChunks(rows, start, end) {
    const first = Math.floor(start / CHUNK);
    const buf = Buffer.concat(rows.map((r) => toBuf(r.data)));
    if (rows.length !== Math.floor(end / CHUNK) - first + 1) throw new Error('chunks missing');
    return buf.subarray(start - first * CHUNK, end - first * CHUNK + 1);
  }

  function removeBytes(row) {
    if (row.store === 'chunks') st.delChunks.run(row.sha256);
    if (row.store === 'sidecar') { const s = sidecar(); s.prepare('DELETE FROM blob_chunks WHERE sha256 = ?').run(row.sha256); s.prepare('DELETE FROM blobs WHERE sha256 = ?').run(row.sha256); }
    if (row.store === 'folder') fs.rmSync(folderFile(row.sha256), { force: true });
  }

  const store = {
    get mode() { return mode(); },
    paths,
    info: (sha) => st.info.get(sha) || null,
    has: (sha) => Boolean(st.info.get(sha)),
    /** All bytes of a blob, or null. */
    get(sha) { const r = st.info.get(sha); return r ? readRange(r, 0, r.size - 1) : null; },
    /** Bytes start..end (inclusive). */
    read(sha, start = 0, end = null) { const r = st.info.get(sha); return r ? readRange(r, start, end ?? r.size - 1) : null; },
    /** A readable stream of start..end, read a chunk at a time. */
    stream(sha, { start = 0, end = null } = {}) {
      const r = st.info.get(sha);
      if (!r) return null;
      const last = Math.min(end ?? r.size - 1, r.size - 1);
      let pos = start;
      return new Readable({
        read() {
          if (pos > last || r.size === 0) return this.push(null);
          const to = Math.min(last, pos + CHUNK - 1 - (pos % CHUNK));
          try { this.push(readRange(r, pos, to)); pos = to + 1; } catch (e) { this.destroy(e); }
        },
      });
    },
    /** Store bytes (in the active mode); returns the hash. Existing hashes are not written again. */
    put(buf) {
      buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      const sha = sha256(buf);
      if (st.info.get(sha)) return sha;
      const where = writeTo(mode(), sha, buf);
      st.insert.run(sha, buf.length, where === 'inline' ? buf : Buffer.alloc(0), where);
      return sha;
    },
    /**
     * Store a stream without holding it in memory (hashing while writing). maxBytes: refuse larger ones.
     * Small streams end up the same as put().
     */
    async putStream(input, { maxBytes = Infinity } = {}) {
      const hash = crypto.createHash('sha256');
      const tmpDir = path.join(path.dirname(db.file), '.familykeeper-upload');
      fs.mkdirSync(tmpDir, { recursive: true });
      const tmp = path.join(tmpDir, `${process.pid}-${crypto.randomUUID()}`);
      const out = fs.createWriteStream(tmp);
      // a full disk or a missing right comes as an event: without a listener it would end the process
      const failed = new Promise((_, no) => out.once('error', (e) => no(['ENOSPC', 'EDQUOT'].includes(e.code) ? Object.assign(new Error('There is no room left on the server for this file.'), { status: 507 }) : e)));
      failed.catch(() => {});
      let size = 0;
      try {
        for await (const chunk of input) {
          size += chunk.length;
          if (size > maxBytes) throw Object.assign(new Error(`larger than ${Math.round(maxBytes / 1048576)} MB`), { status: 413 });
          hash.update(chunk);
          if (out.errored) await failed;
          if (!out.write(chunk)) await Promise.race([failed, new Promise((r) => out.once('drain', r))]);
        }
        await Promise.race([failed, new Promise((r) => out.end((e) => { if (!e) r(); }))]);
        const sha = hash.digest('hex');
        if (!st.info.get(sha)) {
          const m = mode();
          if (m === 'folder') {
            const f = folderFile(sha);
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.renameSync(tmp, f);
            st.insert.run(sha, size, Buffer.alloc(0), 'folder');
          } else {
            // inline / sidecar: copied in a chunk at a time
            const fd = fs.openSync(tmp, 'r');
            try {
              const readAt = (o, n) => { const b = Buffer.alloc(Math.min(n, size - o)); fs.readSync(fd, b, 0, b.length, o); return b; };
              if (size <= CHUNK_ABOVE) { this.put(readAt(0, size)); }
              else if (m === 'inline') {
                raw.exec('SAVEPOINT up');
                try { for (let n = 0, o = 0; o < size; n++, o += CHUNK) st.putChunk.run(sha, n, readAt(o, CHUNK)); st.insert.run(sha, size, Buffer.alloc(0), 'chunks'); raw.exec('RELEASE up'); }
                catch (e) { raw.exec('ROLLBACK TO up'); raw.exec('RELEASE up'); throw e; }
              } else {
                const s = sidecar(true);
                s.exec('BEGIN');
                try {
                  const put = s.prepare('INSERT OR REPLACE INTO blob_chunks (sha256, n, data) VALUES (?, ?, ?)');
                  for (let n = 0, o = 0; o < size; n++, o += CHUNK) put.run(sha, n, readAt(o, CHUNK));
                  s.prepare("INSERT OR IGNORE INTO blobs (sha256, size, chunked, data) VALUES (?, ?, 1, x'')").run(sha, size);
                  s.exec('COMMIT');
                } catch (e) { s.exec('ROLLBACK'); throw e; }
                st.insert.run(sha, size, Buffer.alloc(0), 'sidecar');
              }
            } finally { fs.closeSync(fd); }
          }
        }
        return { sha, size };
      } finally {
        out.destroy();
        fs.rmSync(tmp, { force: true });
      }
    },
    /** Hash the stored bytes and compare. */
    verify(sha) {
      const r = st.info.get(sha);
      if (!r) return { ok: false, reason: 'no such blob' };
      try {
        const h = crypto.createHash('sha256');
        let n = 0;
        for (let o = 0; o < r.size; o += CHUNK) { const b = readRange(r, o, Math.min(r.size - 1, o + CHUNK - 1)); h.update(b); n += b.length; }
        if (n !== r.size) return { ok: false, reason: `size ${n}, expected ${r.size}` };
        return h.digest('hex') === sha ? { ok: true } : { ok: false, reason: 'hash differs' };
      } catch (e) { return { ok: false, reason: e.code === 'ENOENT' ? 'file missing' : e.message }; }
    },
    /** Remove rows nothing refers to (inline bytes and chunks go with them; sidecar/folder bytes wait for gc). */
    dropOrphans() {
      const rows = raw.prepare(`SELECT sha256, store FROM blobs WHERE ${BLOB_REFS.map((q) => `sha256 NOT IN (${q})`).join(' AND ')}`).all();
      for (const r of rows) { if (r.store === 'chunks') st.delChunks.run(r.sha256); st.delRow.run(r.sha256); }
      return rows.length;
    },
    /** Remove one blob, its bytes too, when nothing refers to it any more. Returns whether it went. */
    drop(sha) {
      const row = raw.prepare(`SELECT sha256, store FROM blobs WHERE sha256 = ? AND ${BLOB_REFS.map((q) => `sha256 NOT IN (${q})`).join(' AND ')}`).get(sha);
      if (!row) return false;
      if (row.store === 'chunks') st.delChunks.run(sha);
      st.delRow.run(sha);
      if (row.store === 'sidecar' || row.store === 'folder') removeBytes(row);
      return true;
    },
    /** Bytes in the sidecar or folder that no row points to there: removed. */
    gc() {
      const at = (where) => new Set(raw.prepare('SELECT sha256 FROM blobs WHERE store = ?').all(where).map((r) => r.sha256));
      const out = { sidecar: 0, folder: 0, chunks: 0 };
      const inChunks = at('chunks');
      for (const r of raw.prepare('SELECT DISTINCT sha256 FROM blob_chunks').all()) if (!inChunks.has(r.sha256)) { st.delChunks.run(r.sha256); out.chunks++; }
      if (fs.existsSync(paths().sidecar)) {
        const keep = at('sidecar'); const s = sidecar();
        for (const r of s.prepare('SELECT sha256 FROM blobs').all()) if (!keep.has(r.sha256)) { removeBytes({ sha256: r.sha256, store: 'sidecar' }); out.sidecar++; }
      }
      const dir = paths().folder;
      if (fs.existsSync(dir)) {
        const keep = at('folder');
        for (const sub of fs.readdirSync(dir)) {
          const d = path.join(dir, sub);
          if (!/^[0-9a-f]{2}$/.test(sub) || !fs.statSync(d).isDirectory()) continue;
          for (const f of fs.readdirSync(d)) {
            if (HEX.test(f) && keep.has(f)) continue;
            fs.rmSync(path.join(d, f), { force: true }); out.folder++;
          }
        }
      }
      return out;
    },
    /**
     * Move every blob to `target` (inline | sidecar | folder): copy, verify the copy's hash, switch the row,
     * then remove the old bytes. Safe to stop and run again. New writes go to the target from the start.
     */
    move(target, { onProgress = () => {}, batch = 50 } = {}) {
      if (!MODES.includes(target)) throw new Error(`storage is one of ${MODES.join(', ')}`);
      db.setSetting('storage.media', target);
      const want = target === 'inline' ? ['inline', 'chunks'] : [target];
      const todo = raw.prepare(`SELECT sha256, size, store FROM blobs WHERE store NOT IN (${want.map(() => '?').join(',')}) ORDER BY sha256`).all(...want);
      let moved = 0, bytes = 0;
      for (let i = 0; i < todo.length; i += batch) {
        for (const row of todo.slice(i, i + batch)) {
          const buf = readRange(row, 0, row.size - 1);
          if (sha256(buf) !== row.sha256) throw new Error(`${row.sha256} is damaged in its current store (${row.store}); nothing more was moved`);
          const where = writeTo(target, row.sha256, buf);
          const bad = () => new Error(`the copy of ${row.sha256} in ${where} does not match; nothing more was moved`);
          if (where !== 'inline' && sha256(readRange({ ...row, store: where }, 0, row.size - 1)) !== row.sha256) throw bad();
          raw.exec('BEGIN IMMEDIATE');
          try {
            st.setStore.run(where, where, where === 'inline' ? buf : Buffer.alloc(0), row.sha256);
            // inline bytes live in the row itself: read them back before the switch is committed
            if (where === 'inline' && sha256(readRange({ ...row, store: where }, 0, row.size - 1)) !== row.sha256) throw bad();
            raw.exec('COMMIT');
          } catch (e) { raw.exec('ROLLBACK'); throw e; }
          if (row.store !== where) removeBytes(row);
          moved++; bytes += row.size;
        }
        onProgress({ moved, total: todo.length, bytes });
      }
      return { moved, bytes, target };
    },
    /** Every referenced file has its bytes, and they match their hash. */
    check({ onProgress = () => {} } = {}) {
      const missingRows = raw.prepare('SELECT f.path, f.sha256 FROM files f LEFT JOIN blobs b ON b.sha256 = f.sha256 WHERE b.sha256 IS NULL').all();
      const rows = raw.prepare('SELECT sha256 FROM blobs ORDER BY sha256').all();
      const bad = [];
      rows.forEach((r, i) => { const v = store.verify(r.sha256); if (!v.ok) bad.push({ sha256: r.sha256, reason: v.reason }); if (i % 100 === 0) onProgress(i, rows.length); });
      const byStore = Object.fromEntries(raw.prepare('SELECT store, COUNT(*) n, COALESCE(SUM(size), 0) bytes FROM blobs GROUP BY store').all().map((r) => [r.store, { n: r.n, bytes: r.bytes }]));
      return { ok: !bad.length && !missingRows.length, total: rows.length, bad, missingRows, byStore, mode: mode() };
    },
    summary() {
      return { mode: mode(), paths: paths(), byStore: Object.fromEntries(raw.prepare('SELECT store, COUNT(*) n, COALESCE(SUM(size), 0) bytes FROM blobs GROUP BY store').all().map((r) => [r.store, { n: r.n, bytes: r.bytes }])) };
    },
    /** Hashes in the folder or sidecar (for backups). */
    shas(where) { return raw.prepare('SELECT sha256, size FROM blobs WHERE store = ?').all(where); },
    folderFile,
    close() { side?.close(); side = null; },
  };
  return store;
}
