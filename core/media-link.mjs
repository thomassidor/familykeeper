// Photos and other files the GEDCOM names, put on their people when the file comes after the tree is kept
// in the database. (When the files are there first, the import finds them itself: importers/gedcom/media-files.mjs.)
//
// A GEDCOM names a file as the program that wrote it knew it: "photos/anna.jpg", but as often
// "C:\Users\Anna\Pictures\anna.jpg" or "file:///home/anna/anna.jpg". So a file is found by the GEDCOM's own
// path when that is relative, else by its name: the file in media/ with the same name and the most folders
// in common. Two that fit equally well are left alone, unless they are the same picture.
//
//   mediaNamed(db)                what the tree names: { named, here, missing: [{ kind, owner, file }] }
//   linkMedia(db, { actor })      link what can be found; { named, here, linked, missing, unclear: [file] }

import { dbVfs } from './vfs.mjs';
import { relativeFile } from '../importers/gedcom/media-files.mjs';
import { isStored, changeTree } from './tree-store.mjs';

const norm = (s) => s.normalize('NFC').toLowerCase();

/** The parts of a path as a GEDCOM may write it, folders first; null for a web address or nothing. */
export function namedParts(url) {
  let f = String(url || '').trim();
  if (!f || /^(https?|ftp|data):/i.test(f)) return null;
  if (/^file:/i.test(f)) { f = f.replace(/^file:\/*/i, ''); try { f = decodeURIComponent(f); } catch { /* as it is */ } }
  const parts = f.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..');
  return parts.length ? parts : null;
}

/** The entries of the stored tree that name a file, as [{ kind, owner, m, parts }]. */
function entries(db) {
  if (!isStored(db)) return [];
  return db.raw.prepare('SELECT owner_kind kind, owner_id owner, data FROM tree_media ORDER BY owner_kind, owner_id, pos').all()
    .map((r) => { const m = JSON.parse(r.data); return { kind: r.kind, owner: r.owner, m, parts: m.origin === 'upload' ? null : namedParts(m.url) }; })
    .filter((x) => x.parts);
}

export function mediaNamed(db) {
  const all = entries(db);
  const missing = all.filter((x) => !x.m.local).map((x) => ({ kind: x.kind, owner: x.owner, file: x.m.url }));
  return { named: all.length, here: all.length - missing.length, missing };
}

/** A function from a file as the GEDCOM names it to { path } in the data folder, { unclear: true } or null. */
function finder(vfs) {
  const byName = new Map();
  for (const p of vfs.paths()) {
    if (!p.startsWith('media/') || /^media\/(removed|uploads)\//.test(p)) continue;
    const parts = p.split('/').map(norm);
    const name = parts.at(-1);
    (byName.get(name) || byName.set(name, []).get(name)).push({ path: p, parts });
  }
  return (url, parts) => {
    const rel = relativeFile(url);
    const exact = rel && [`media/${rel}`, rel].find((r) => vfs.size(r) > 0);
    if (exact) return { path: exact };
    const want = parts.map(norm);
    const found = (byName.get(want.at(-1)) || []).map((c) => {
      let n = 0;
      while (n < want.length && n < c.parts.length && want.at(-1 - n) === c.parts.at(-1 - n)) n++;
      return { ...c, n };
    }).sort((a, b) => b.n - a.n || a.path.length - b.path.length);
    const best = found.filter((c) => c.n === found[0].n);
    if (!best.length) return null;
    if (new Set(best.map((c) => vfs.meta(c.path)?.sha256)).size > 1) return { unclear: true };
    return { path: best[0].path };
  };
}

export function linkMedia(db, { actor = 'cli' } = {}) {
  const todo = entries(db).filter((x) => !x.m.local);
  const unclear = new Set();
  const hits = new Map();   // "person:I1" -> Map(the entry's id -> path)
  if (todo.length) {
    const find = finder(dbVfs(db));
    for (const x of todo) {
      const f = find(x.m.url, x.parts);
      if (f?.unclear) unclear.add(x.m.url);
      if (!f?.path) continue;
      const k = `${x.kind}:${x.owner}`;
      (hits.get(k) || hits.set(k, new Map()).get(k)).set(x.m.url, f.path);
    }
  }
  let linked = 0;
  if (hits.size) {
    changeTree(db, actor, (ed) => {
      for (const [k, paths] of hits) {
        const at = k.indexOf(':');
        const kind = k.slice(0, at), owner = k.slice(at + 1);
        const x = kind === 'person' ? ed.person(owner) : ed.family(owner);
        ed.putMedia(kind, owner, x.media.map((m) => {
          if (m.local || m.origin === 'upload' || !paths.has(m.url)) return m;
          linked++;
          return { ...m, local: paths.get(m.url) };
        }));
      }
      ed.audit('media.link', 'media', null, { files: linked });
    });
  }
  const now = mediaNamed(db);
  return { named: now.named, here: now.here, linked, missing: now.missing.map((x) => x.file), unclear: [...unclear] };
}
