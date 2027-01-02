// The tree, built from the files in the database and kept there as a cache. Once the tree is kept
// in the database itself (core/tree-store.mjs), it is put together from its rows instead, with the
// research attached from the files.
//
// inputsHash covers every file (path + content hash), the pipeline settings, the pipeline
// version and the source code that builds the tree (so an upgrade rebuilds it), so any change to
// an input rebuilds the tree on the next read and nothing else does.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT } from './config.mjs';
import { dbVfs } from './vfs.mjs';
import { buildTree, PIPELINE_VERSION } from './pipeline.mjs';
import { adapterSignature, adapters } from './adapters.mjs';
import { isStored, treeRevision, buildFromStore } from './tree-store.mjs';

/** A hash of the code the tree is built with: core/, importers/, packs/ and the loaded adapters. */
const CODE = (() => {
  const h = crypto.createHash('sha256');
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else if (/\.(mjs|js|json)$/.test(e.name)) h.update(`${path.relative(APP_ROOT, abs)}\n`).update(fs.readFileSync(abs));
    }
  };
  for (const d of ['core', 'importers', 'packs']) walk(path.join(APP_ROOT, d));
  for (const a of adapters()) walk(a.dir);
  return h.digest('hex').slice(0, 16);
})();

const PIPELINE_SETTING = (k) => k.startsWith('pipeline.') || k.startsWith('tree.') || k.startsWith('privacy.');

const KEY = 'tree';

/**
 * Something that changes whenever the database may have: SQLite's data_version (another connection
 * wrote) and total_changes() (this one did), plus the year and the adapters, the other inputs that
 * are not files. Null when the database cannot say, and the hash is then worked out every time.
 */
const stampStmts = new WeakMap();
function changeStamp(db) {
  try {
    let st = stampStmts.get(db);
    if (!st) stampStmts.set(db, st = { dv: db.raw.prepare('PRAGMA data_version'), tc: db.raw.prepare('SELECT total_changes() AS n') });
    return `${Object.values(st.dv.get() || {})[0]}:${st.tc.get()?.n}:${new Date().getFullYear()}:${adapterSignature()}`;
  } catch { return null; }
}

// The hash reads every file row: kept until the database changes, as it is asked for on every read
// of the tree (the photo catalogue asks for it many times for one page).
const hashMemo = new WeakMap();

export function inputsHash(db) {
  const stamp = changeStamp(db);
  const m = hashMemo.get(db);
  if (stamp != null && m?.stamp === stamp) return m.hash;
  const hash = computeInputsHash(db);
  if (stamp != null) hashMemo.set(db, { stamp, hash });
  return hash;
}

function computeInputsHash(db) {
  const h = crypto.createHash('sha256');
  // the year: living heuristics count back from it
  h.update(`pipeline ${PIPELINE_VERSION}\ncode ${CODE}\nadapters ${adapterSignature()}\nyear ${new Date().getFullYear()}\n`);
  for (const [k, v] of Object.entries(db.settings())) if (PIPELINE_SETTING(k)) h.update(`setting ${k}=${v}\n`);
  if (isStored(db)) h.update(`stored revision ${treeRevision(db)}\n`);
  for (const r of db.raw.prepare('SELECT path, sha256 FROM files ORDER BY path').all()) h.update(`${r.path} ${r.sha256}\n`);
  return h.digest('hex');
}

/** Pipeline options stored in settings: pipeline.gedcom, pipeline.adapters (JSON list), and every
 *  pipeline.* / tree.* setting for the steps and adapters that read their own. */
export function pipelineOptions(db) {
  const s = db.settings();
  let adapters = null;
  try { adapters = s['pipeline.adapters'] ? JSON.parse(s['pipeline.adapters']) : null; } catch { throw new Error('setting pipeline.adapters is not a JSON list'); }
  return {
    gedcom: s['pipeline.gedcom'] || undefined,
    adapters,
    settings: Object.fromEntries(Object.entries(s).filter(([k]) => PIPELINE_SETTING(k))),
  };
}

/**
 * The tree from the folder `vfs` (the database's, or an overlay of it for a preview): from the stored
 * rows when the tree is kept in the database, else from the imported files. Same shape as buildTree.
 */
export function buildCurrent(db, vfs, opts = {}) {
  const o = { ...pipelineOptions(db), ...opts };
  return isStored(db) ? buildFromStore(db, vfs, o) : buildTree(vfs, o);
}

/**
 * Build the tree now and store it. Returns { json, tree, hash, log, warnings, builtAt }.
 * The stored JSON is compact; the site reads it as it read data/tree.json.
 */
export function materialize(db, { now = new Date() } = {}) {
  const r = build(db, now);
  keep(db, r);
  return r;
}

function build(db, now = new Date()) {
  const hash = inputsHash(db);
  const r = buildCurrent(db, dbVfs(db), { now });
  return { json: JSON.stringify(r.tree), tree: r.tree, hash, log: r.log, warnings: r.warnings, builtAt: now.toISOString() };
}

const keep = (db, { json, hash, log, warnings, builtAt }) => db.raw.prepare(`INSERT INTO materialized (key, inputs_hash, built_at, data, log) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET inputs_hash = excluded.inputs_hash, built_at = excluded.built_at, data = excluded.data, log = excluded.log`)
  .run(KEY, hash, builtAt, json, JSON.stringify({ log, warnings }));

/** Metadata of the stored tree without loading it: { hash, builtAt, log, warnings, fresh }. */
export function treeStatus(db) {
  const row = db.raw.prepare('SELECT inputs_hash, built_at, log FROM materialized WHERE key = ?').get(KEY);
  if (!row) return null;
  const { log, warnings } = JSON.parse(row.log || '{}');
  return { hash: row.inputs_hash, builtAt: row.built_at, log: log || [], warnings: warnings || [], fresh: row.inputs_hash === inputsHash(db) };
}

/**
 * The current tree as JSON text, rebuilt first when an input changed.
 * Keeps the last one in memory per database handle, keyed by the inputs hash.
 */
const memo = new WeakMap();
const holding = new WeakMap();
export function treeJson(db) {
  const hash = inputsHash(db);
  const m = memo.get(db);
  if (m && m.hash === hash) return m;
  const row = db.raw.prepare('SELECT inputs_hash, built_at, data FROM materialized WHERE key = ?').get(KEY);
  let cur;
  if (row && row.inputs_hash === hash) cur = { hash, json: row.data, builtAt: row.built_at };
  else if (holding.get(db)) cur = { ...build(db), unsaved: true };
  else cur = materialize(db);
  // the ETag: the content's own hash (two builds of the same inputs by different code differ)
  cur.etag = crypto.createHash('sha256').update(cur.json).digest('hex').slice(0, 32);
  memo.set(db, cur);
  return cur;
}

/**
 * Several changes one after the other, each of which looks at the tree the one before made: the trees in between are
 * only kept in memory, as writing a large one to the disk takes about as long as building it. The last one is written
 * when fn is done. Whoever reads meanwhile gets the right tree, and if the server stops half-way the next read builds it.
 */
export async function treeHeld(db, fn) {
  holding.set(db, (holding.get(db) || 0) + 1);
  try { return await fn(); } finally {
    holding.set(db, holding.get(db) - 1);
    const m = memo.get(db);
    if (!holding.get(db) && m?.unsaved && m.hash === inputsHash(db)) { keep(db, m); delete m.unsaved; }
  }
}

/**
 * The current tree as an object, for who only reads it: one for all of them, kept until an input changes, as reading
 * the text of a large tree again takes long. Nobody may change it; who wants to, parses the text (treeJson).
 */
export function treeOf(db) {
  const cur = treeJson(db);
  return (cur.tree ||= JSON.parse(cur.json));
}
