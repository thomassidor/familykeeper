// The data folder as an interface, so the same code reads it from disk or from the database.
//
//   exists(rel)  size(rel)  read(rel) -> Buffer|null  text(rel)  json(rel)  list(dir) -> names
//   write(rel, data)   (disk and overlay only)
//
// Paths are relative, with forward slashes ("research/plan.json"). list() returns the immediate
// children of a folder (files and sub-folders), sorted with nameOrder so every implementation
// and every operating system gives the same order.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mediaStore } from './media-store.mjs';

/** NTFS-like order (case-insensitive by upper case, then ordinal): what the pipeline was built with. */
export const nameOrder = (a, b) => {
  const A = a.toUpperCase(), B = b.toUpperCase();
  return A < B ? -1 : A > B ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

/** Normalise a relative path; null if it is absolute or climbs out of the folder. */
export function cleanRel(rel) {
  const s = String(rel ?? '').replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!s || s.startsWith('/') || /^[a-z]:/i.test(s)) return null;
  const n = path.posix.normalize(s);
  if (n === '.' || n.startsWith('../') || n === '..') return null;
  return n.replace(/\/+$/, '');
}

function helpers(base) {
  return {
    ...base,
    text(rel) { const b = base.read(rel); return b == null ? null : b.toString('utf8'); },
    json(rel) { const t = this.text(rel); return t == null ? null : JSON.parse(t); },
  };
}

/** The data folder on disk: for the tests and the scripts of a private copy. */
export function diskVfs(root) {
  root = path.resolve(root);
  const abs = (rel) => { const r = cleanRel(rel); return r == null ? null : path.join(root, r); };
  return helpers({
    kind: 'disk',
    root,
    exists(rel) { const a = abs(rel); return Boolean(a && fs.existsSync(a)); },
    size(rel) { const a = abs(rel); try { return a ? fs.statSync(a).size : -1; } catch { return -1; } },
    read(rel) { const a = abs(rel); try { return a ? fs.readFileSync(a) : null; } catch { return null; } },
    list(dir) {
      const a = dir ? abs(dir) : root;
      try { return fs.readdirSync(a).sort(nameOrder); } catch { return []; }
    },
    write(rel, data) {
      const a = abs(rel);
      if (!a) throw new Error(`bad path: ${rel}`);
      fs.mkdirSync(path.dirname(a), { recursive: true });
      fs.writeFileSync(a, data);
    },
  });
}

/** Writes kept in memory on top of another folder (the pipeline's generated files). */
export function overlayVfs(base) {
  const mem = new Map();
  const removed = new Set();    // files taken away in the overlay (for previews of a replace)
  // a value is bytes, or { sha256, size, read } for bytes already in a store (a streamed upload)
  const get = (rel) => { const v = mem.get(cleanRel(rel)); return v && !Buffer.isBuffer(v) ? v.read() : v; };
  const sizeOf = (rel) => { const v = mem.get(cleanRel(rel)); return v == null ? null : Buffer.isBuffer(v) ? v.length : v.size; };
  const gone = (rel) => { const r = cleanRel(rel); return removed.has(r) && !mem.has(r); };
  return helpers({
    kind: `overlay(${base.kind})`,
    written: mem,
    removed,
    exists: (rel) => !gone(rel) && (mem.has(cleanRel(rel)) || base.exists(rel)),
    size: (rel) => (gone(rel) ? -1 : sizeOf(rel) ?? base.size(rel)),
    read: (rel) => (gone(rel) ? null : get(rel) ?? base.read(rel)),
    meta(rel) {
      if (gone(rel)) return null;
      const v = mem.get(cleanRel(rel));
      if (v == null) return base.meta?.(rel) ?? null;
      return { path: cleanRel(rel), size: sizeOf(rel), sha256: Buffer.isBuffer(v) ? sha256(v) : v.sha256, mime: mimeOf(rel) };
    },
    list(dir) {
      const d = cleanRel(dir) ?? '';
      const names = new Set(base.list(dir));
      for (const k of mem.keys()) {
        if (d && !k.startsWith(d + '/')) continue;
        names.add(k.slice(d ? d.length + 1 : 0).split('/')[0]);
      }
      for (const n of [...names]) if (gone(d ? `${d}/${n}` : n)) names.delete(n);
      return [...names].sort(nameOrder);
    },
    write(rel, data) {
      const r = cleanRel(rel);
      if (r == null) throw new Error(`bad path: ${rel}`);
      mem.set(r, Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'));
    },
    /** Bytes that are already stored elsewhere, read only when someone asks. */
    link(rel, ref) {
      const r = cleanRel(rel);
      if (r == null) throw new Error(`bad path: ${rel}`);
      mem.set(r, ref);
    },
    remove(rel) { const r = cleanRel(rel); if (r == null) return false; mem.delete(r); removed.add(r); return true; },
  });
}

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.pdf': 'application/pdf', '.json': 'application/json',
  '.md': 'text/markdown', '.htm': 'text/html', '.html': 'text/html', '.txt': 'text/plain', '.ged': 'text/plain', '.svg': 'image/svg+xml',
};
const mimeOf = (rel) => MIME[path.extname(rel).toLowerCase()] || 'application/octet-stream';
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * The data folder inside the database: `files` (path -> sha) over `blobs` (sha -> bytes).
 * `db` is the handle from core/db.mjs.
 */
export function dbVfs(db) {
  const raw = db.raw;
  const st = {
    meta: raw.prepare('SELECT path, sha256, size, mime FROM files WHERE path = ?'),
    // everything under "dir/": from "dir/" up to "dir0" ("0" is the character after "/")
    under: raw.prepare('SELECT path FROM files WHERE path > ? AND path < ?'),
    all: raw.prepare('SELECT path FROM files'),
    putFile: raw.prepare(`INSERT INTO files (path, sha256, size, mime, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET sha256 = excluded.sha256, size = excluded.size, mime = excluded.mime, updated_at = excluded.updated_at`),
    delFile: raw.prepare('DELETE FROM files WHERE path = ?'),
  };
  const store = mediaStore(db);
  return helpers({
    kind: 'db',
    exists: (rel) => Boolean(st.meta.get(cleanRel(rel) ?? '')),
    size: (rel) => st.meta.get(cleanRel(rel) ?? '')?.size ?? -1,
    meta: (rel) => st.meta.get(cleanRel(rel) ?? '') || null,
    read: (rel) => { const m = st.meta.get(cleanRel(rel) ?? ''); return m ? store.get(m.sha256) : null; },
    /** The first `n` bytes of a file (all of a shorter one). */
    head: (rel, n) => { const m = st.meta.get(cleanRel(rel) ?? ''); return m ? store.read(m.sha256, 0, n - 1) : null; },
    /** A stream of the file's bytes start..end (inclusive), a chunk at a time (for media). */
    stream: (rel, range = {}) => { const m = st.meta.get(cleanRel(rel) ?? ''); return m ? store.stream(m.sha256, range) : null; },
    store,
    list(dir) {
      const d = cleanRel(dir) ?? '';
      const rows = d ? st.under.all(d + '/', d + '0') : st.all.all();
      const names = new Set(rows.map((r) => r.path.slice(d ? d.length + 1 : 0).split('/')[0]));
      return [...names].sort(nameOrder);
    },
    /** Every file path, sorted. */
    paths: () => st.all.all().map((r) => r.path).sort(),
    write(rel, data, { mime } = {}) {
      const r = cleanRel(rel);
      if (r == null) throw new Error(`bad path: ${rel}`);
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
      const sha = store.put(buf);
      st.putFile.run(r, sha, buf.length, mime || mimeOf(r), new Date().toISOString());
      return sha;
    },
    /** Point a path at bytes already in the store (a streamed upload). */
    link(rel, sha, { mime } = {}) {
      const r = cleanRel(rel);
      if (r == null) throw new Error(`bad path: ${rel}`);
      const info = store.info(sha);
      if (!info) throw new Error(`no stored bytes ${sha}`);
      st.putFile.run(r, sha, info.size, mime || mimeOf(r), new Date().toISOString());
      return sha;
    },
    remove(rel) { const n = st.delFile.run(cleanRel(rel) ?? '').changes; store.dropOrphans(); return n > 0; },
  });
}
