// Every change to the data folder goes through here: the command line, the import commands,
// research import and the admin page. Each change is
//   1. checked (core/validate.mjs) against the folder as it will be afterwards,
//   2. previewed (dryRun) or applied in one transaction,
//   3. reported: what it did to the tree (core/impact.mjs),
//   4. written to the audit log, and imports to the import history.

import fs from 'node:fs';
import path from 'node:path';
import { dbVfs, overlayVfs, cleanRel, sha256 } from './vfs.mjs';
import { validateFile, kindOf } from './validate.mjs';
import { preview, withImpact } from './impact.mjs';
import { gedcomToTree } from '../importers/gedcom/gedcom.mjs';
import { storedInfo, isStored, isEmptyStart, dropEmptyStart, startEmptyTree, storeTree } from './tree-store.mjs';
import { linkMedia } from './media-link.mjs';

// files that only feed the import pipeline: once the tree is kept in the database they change nothing
const IMPORT_ONLY = (kind) => kind && kind !== 'json' && kind !== 'research-group';

export class ChangeRejected extends Error {
  /** final: --force does not store it either */
  constructor(errors, warnings = [], { final = false } = {}) {
    super(`Not stored:\n  ${errors.join('\n  ')}`);
    this.errors = errors; this.warnings = warnings; this.final = final;
  }
}

/**
 * changes: [{ path, bytes } | { path, remove: true }]
 * Returns { report, warnings, written, removed, dryRun }. Throws ChangeRejected when a check fails.
 * options.settings: settings to set in the same transaction (e.g. pipeline.gedcom).
 * options.before(db) / options.after(db): extra work inside the transaction, before and after the
 *   file changes (import history rows).
 * options.report: false when nobody reads what it did to the tree. The tree is then not built here (three
 *   times, with the comparison) but on the next read; the files are checked all the same.
 */
export function applyChanges(db, changes, { actor = 'cli', action = 'files.put', dryRun = false, settings = {}, before = null, after = null, force = false, report: wanted = true } = {}) {
  const norm = changes.map((c) => {
    const p = cleanRel(c.path);
    if (!p) throw new ChangeRejected([`bad path: ${c.path}`]);
    if (c.remove) return { path: p, remove: true };
    if (c.sha) {
      // bytes streamed into the store already (large media); only files without a check may come this way
      if (kindOf(p)) throw new ChangeRejected([`${p}: this kind of file is checked, so it must be sent whole`]);
      const info = dbVfs(db).store.info(c.sha);
      if (!info) throw new ChangeRejected([`${p}: the uploaded bytes are missing`]);
      return { path: p, sha: c.sha, size: info.size };
    }
    return { path: p, bytes: Buffer.isBuffer(c.bytes) ? c.bytes : Buffer.from(String(c.bytes), 'utf8') };
  });
  // an empty start nobody has added to: a GEDCOM import fills it, and the tree is kept in the database again
  const fillsEmpty = isEmptyStart(db) && norm.some((c) => !c.remove && IMPORT_ONLY(kindOf(c.path)));
  if (fillsEmpty && dryRun) {
    // the same check, on the database as the import would find it; put back whatever happens
    db.raw.exec('SAVEPOINT empty_start');
    try { dropEmptyStart(db); return applyChanges(db, changes, { actor, action, dryRun, settings, force }); }
    finally { db.raw.exec('ROLLBACK TO empty_start; RELEASE empty_start'); }
  }
  if (fillsEmpty) {
    const was = storedInfo(db);
    dropEmptyStart(db);
    try {
      const r = applyChanges(db, changes, { actor, action, dryRun, settings, before, after, force });
      const kept = storeTree(db, { actor });
      db.audit(actor, 'tree.store', 'tree', null, { people: kept.people, families: kept.families, fromEmptyStart: was.at });
      return { ...r, stored: kept, media: linkMedia(db, { actor }) };
    } catch (e) {
      if (!storedInfo(db)) startEmptyTree(db, { actor: was.by });
      throw e;
    }
  }
  const stored = storedInfo(db);
  if (stored) {
    const refused = norm.filter((c) => !c.remove && IMPORT_ONLY(kindOf(c.path))).map((c) => `${c.path}: the tree is kept in the database since ${stored.at.slice(0, 10)}, so this file would no longer change it. Add and change people on their pages on the site instead.`);
    if (refused.length) throw new ChangeRejected(refused, [], { final: true });
  }
  const store = dbVfs(db).store;
  const shaOf = (c) => c.sha || sha256(c.bytes);
  const opts = settings['pipeline.gedcom'] ? { gedcom: settings['pipeline.gedcom'] } : {};
  const change = (ov) => {
    for (const c of norm) {
      if (c.remove) ov.remove(c.path);
      else if (c.sha) ov.link(c.path, { sha256: c.sha, size: c.size, read: () => store.get(c.sha) });
      else ov.write(c.path, c.bytes);
    }
  };
  const compared = wanted || dryRun;
  const pv = compared ? preview(db, change, opts) : { vfs: overlayVfs(dbVfs(db)) };
  if (!compared) change(pv.vfs);

  const errors = [], warnings = [];
  for (const c of norm) {
    if (c.remove || c.sha) continue;
    const r = validateFile(c.path, c.bytes, { vfs: pv.vfs });
    errors.push(...r.errors.map((e) => `${c.path}: ${e}`));
    warnings.push(...r.warnings.map((w) => `${c.path}: ${w}`));
  }
  if (errors.length && !force) throw new ChangeRejected(errors, warnings);
  // only what really changes: same bytes are not a write, a missing file is not a removal
  const vfs = dbVfs(db);
  const written = norm.filter((c) => !c.remove && vfs.meta(c.path)?.sha256 !== shaOf(c)).map((c) => c.path);
  const removed = norm.filter((c) => c.remove && vfs.exists(c.path)).map((c) => c.path);
  if (dryRun) return { report: pv.report, warnings, written, removed, dryRun: true };

  const write = () => {
    before?.(db);
    for (const c of norm) {
      const before = vfs.meta(c.path);
      if (c.remove) {
        if (vfs.remove(c.path)) db.audit(actor, `${action}.remove`, 'file', c.path, { sha256: before?.sha256 });
      } else if (before?.sha256 !== shaOf(c)) {
        const sha = c.sha ? vfs.link(c.path, c.sha) : vfs.write(c.path, c.bytes);
        db.audit(actor, action, 'file', c.path, { sha256: sha, size: c.size ?? c.bytes.length, previous: before?.sha256 || null });
      }
    }
    for (const [k, v] of Object.entries(settings)) {
      if (db.setting(k) !== v) { db.audit(actor, 'settings.set', 'setting', k, { from: db.setting(k), to: v }); db.setSetting(k, v); }
    }
    after?.(db);
    db.audit(actor, `${action}.done`, null, null, { written, removed, files: norm.length });
  };
  const report = compared ? withImpact(db, write).report : void db.transaction(write);
  return { report, warnings, written, removed, dryRun: false };
}

// ---------- GEDCOM ----------

/**
 * Replace the GEDCOM import. The new file becomes sources/<name>; other .ged files leave the data
 * folder (their bytes stay, referenced by the import history). Corrections, additions, research,
 * photo tags and dates are kept: they attach by id, and the report shows what no longer attaches.
 */
export function importGedcom(db, { name, bytes, actor = 'cli', dryRun = false }) {
  name = path.basename(String(name || 'export.ged')).replace(/[^\w.\- ]+/g, '_');
  if (!/\.ged$/i.test(name)) name += '.ged';
  const target = `sources/${name}`;
  const vfs = dbVfs(db);
  const others = vfs.list('sources').filter((f) => /\.ged$/i.test(f) && `sources/${f}` !== target).map((f) => `sources/${f}`);
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  let stats = null;
  const said = [];   // what the file had wrong, or the site has no place for
  try {
    const t = gedcomToTree(buf, { source: name, warn: (w) => said.push(w) });
    stats = { people: Object.keys(t.people).length, families: Object.keys(t.families).length };
  } catch (e) { throw new ChangeRejected([`${target}: could not be read as GEDCOM: ${e.message}`]); }
  const sha = sha256(buf);
  const r = applyChanges(db, [{ path: target, bytes: buf }, ...others.map((p) => ({ path: p, remove: true }))], {
    actor, action: 'import.gedcom', dryRun, settings: { 'pipeline.gedcom': target },
    // a history row for each file being replaced, written first so its bytes are kept
    before: (d) => { for (const p of others) { const m = vfs.meta(p); if (m) d.recordImport('gedcom.replaced', { label: path.basename(p), path: p, sha256: m.sha256, actor }); } },
    after: (d) => d.recordImport('gedcom', { label: name, path: target, sha256: sha, actor, stats }),
  });
  return { ...r, warnings: [...said, ...r.warnings], stats, replaced: others };
}

// ---------- folders: captures, photos ----------

export function walkDir(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walkDir(abs, base, out);
    else if (e.isFile()) out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out.sort();
}

/**
 * Put a folder from disk into the data folder under `prefix`. replace: also remove files under
 * `prefix` that the folder no longer has (for a new capture of the same source).
 */
export function importFolder(db, dir, prefix, { kind = 'folder', replace = false, actor = 'cli', dryRun = false, filter = () => true, label = null }) {
  const p = cleanRel(prefix);
  if (!p) throw new ChangeRejected([`bad folder: ${prefix}`]);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new ChangeRejected([`no folder ${dir}`]);
  const files = walkDir(dir).filter(filter);
  // a photo or film goes into the store one at a time, never the whole folder in memory; the files that are
  // checked (kindOf) are few and small
  const store = dbVfs(db).store;
  const changes = files.map((rel) => {
    const to = `${p}/${rel}`, bytes = fs.readFileSync(path.join(dir, rel));
    return kindOf(cleanRel(to) || to) ? { path: to, bytes } : { path: to, sha: store.put(bytes) };
  });
  if (replace) {
    const keep = new Set(changes.map((c) => c.path));
    for (const old of dbVfs(db).paths().filter((x) => x.startsWith(`${p}/`) && !keep.has(x))) changes.push({ path: old, remove: true });
  }
  let r;
  try {
    r = applyChanges(db, changes, {
      actor, action: `import.${kind}`, dryRun,
      after: (d) => d.recordImport(kind, { label: label || path.basename(path.resolve(dir)), path: p, actor, stats: { files: files.length } }),
    });
  } catch (e) { store.dropOrphans(); throw e; }
  if (dryRun) { store.dropOrphans(); return r; }
  // photos that come after the tree find their people now (before it, the import finds them)
  return isStored(db) ? { ...r, media: linkMedia(db, { actor }) } : r;
}

export const IMAGE = /\.(jpe?g|png|gif|bmp|webp|tiff?)$/i;
