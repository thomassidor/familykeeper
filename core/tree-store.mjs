// The tree kept in the database: people, families, who belongs to which family, events and photos as
// rows (tables in core/db.mjs, migration 6). Once a tree is stored here it is the tree: it is changed
// on the site (server/people.mjs), and the imported files (GEDCOM, adapters, enrichment, external
// trees, additions, corrections) no longer build it. They stay in the data folder as the record of
// where the tree came from.
//
// What is stored is the tree as the import pipeline built it, without what is worked out from the
// research files on every build (core/research/merge.mjs attachResearch: findings, data notes,
// occupations and residences, photo dates). buildFromStore puts the tree back together from the rows
// and attaches the research again, so the site reads the same tree.json as before.
//
//   person   tree_people (data: everything else), tree_events (birth and death are events: p.birth is
//            the first birth event), tree_media, tree_members (p.childOf, p.spouseIn)
//   family   tree_families, tree_members (husband, wife, children), tree_events, tree_media
//   tree     tree_meta: meta, albums, corrections and any other part of the document; stored (when and
//            by whom the tree moved in), revision (raised by every change)
//
// A change made on the site sets updated_at / updated_by (and created_* for a new row); the tree then
// shows p.edited = { at, by } and p.addedBy = { at, by } with the name of whoever made it.

import { dbVfs } from './vfs.mjs';
import { buildTree, roundTrip } from './pipeline.mjs';
import { pipelineOptions } from './materialize.mjs';
import { attachResearch, clearResearch } from './research/merge.mjs';
import { finishTree } from './tree-shape.mjs';
import { expandAlbums } from './albums.mjs';
import { cutoffFor } from './research/policy.mjs';

const OWN_TABLES = ['id', 'events', 'media', 'childOf', 'spouseIn', 'birth', 'death', 'edited', 'addedBy'];
const FAMILY_TABLES = ['id', 'husband', 'wife', 'children', 'events', 'media', 'addedBy'];
const RESEARCH_TOP = ['people', 'families', 'research'];

const nowIso = () => new Date().toISOString();
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** JSON with object keys sorted: two trees are the same when these are equal. */
export const canonical = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));

/** Where two values first differ ('people.I1.name.given'), or null. */
export function firstDiff(x, y, p = '') {
  if (x === y) return null;
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null || Array.isArray(x) !== Array.isArray(y)) return p || '(top)';
  if (Array.isArray(x) && x.length !== y.length) return `${p}.length`;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) { const d = firstDiff(x[k], y[k], p ? `${p}.${k}` : k); if (d) return d; }
  return null;
}

// ---------- reading ----------

function metaValue(db, key) {
  const r = db.raw.prepare('SELECT value FROM tree_meta WHERE key = ?').get(key);
  return r ? JSON.parse(r.value) : undefined;
}

/** { at, by, people, families } when the tree is kept in the database, else null. */
export function storedInfo(db) {
  try { return metaValue(db, 'stored') || null; } catch { return null; }
}
export const isStored = (db) => Boolean(storedInfo(db));
export const treeRevision = (db) => metaValue(db, 'revision') || 0;

/** The names the tree shows for who made a change: users by id, the command line, and the shared codes
 *  older versions had (changes made with them still carry their names). */
function actorNames(db) {
  const names = new Map([['admin', 'Shared admin code'], ['viewer', 'Shared viewer code'], ['cli', 'Command line'], ['server', 'The server']]);
  for (const u of db.raw.prepare('SELECT id, name FROM users').all()) names.set(`user:${u.id}`, u.name);
  return (a) => (a ? names.get(a) || (/^cli:./.test(a) ? `${a.slice(4)} (command line)` : a) : null);
}

const stamps = (row, nameOf) => ({
  ...(row.created_by ? { addedBy: { at: row.created_at, by: nameOf(row.created_by) } } : {}),
  ...(row.updated_by ? { edited: { at: row.updated_at, by: nameOf(row.updated_by) } } : {}),
});

function personFrom(row, events, media, members, nameOf) {
  const p = { id: row.id, ...JSON.parse(row.data) };
  p.events = events;
  p.birth = roundTrip(events.find((e) => e.type === 'birth') || null);
  p.death = roundTrip(events.find((e) => e.type === 'death') || null);
  p.media = media;
  p.childOf = members.filter((m) => m.role === 'child').map((m) => m.family_id);
  p.spouseIn = members.filter((m) => m.role !== 'child').map((m) => m.family_id);
  return Object.assign(p, stamps(row, nameOf));
}

function familyFrom(row, events, media, members, nameOf) {
  const f = { id: row.id, ...JSON.parse(row.data) };
  f.husband = members.find((m) => m.role === 'husband')?.person_id || null;
  f.wife = members.find((m) => m.role === 'wife')?.person_id || null;
  f.children = members.filter((m) => m.role === 'child').sort((a, b) => a.family_pos - b.family_pos).map((m) => m.person_id);
  f.events = events;
  f.media = media;
  const st = stamps(row, nameOf);
  if (st.addedBy) f.addedBy = st.addedBy;
  return f;
}

const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) (m.get(r[key]) || m.set(r[key], []).get(r[key])).push(r);
  return m;
};

/** The stored tree (without research), put together from the rows. */
function loadStoredTree(db) {
  const raw = db.raw;
  const nameOf = actorNames(db);
  const ev = groupBy(raw.prepare('SELECT owner_kind || \':\' || owner_id k, data FROM tree_events ORDER BY owner_kind, owner_id, pos').all(), 'k');
  const md = groupBy(raw.prepare('SELECT owner_kind || \':\' || owner_id k, data FROM tree_media ORDER BY owner_kind, owner_id, pos').all(), 'k');
  const members = raw.prepare('SELECT * FROM tree_members ORDER BY person_id, person_pos').all();
  const byPerson = groupBy(members, 'person_id'), byFamily = groupBy(members, 'family_id');
  const rows = (k, m) => (m.get(k) || []).map((r) => JSON.parse(r.data));

  const tree = {};
  for (const r of raw.prepare('SELECT key, value FROM tree_meta').all()) {
    if (r.key.startsWith('doc.')) tree[r.key.slice(4)] = JSON.parse(r.value);
  }
  tree.people = {};
  for (const r of raw.prepare('SELECT * FROM tree_people ORDER BY rowid').all()) {
    tree.people[r.id] = personFrom(r, rows(`person:${r.id}`, ev), rows(`person:${r.id}`, md), byPerson.get(r.id) || [], nameOf);
  }
  tree.families = {};
  for (const r of raw.prepare('SELECT * FROM tree_families ORDER BY rowid').all()) {
    tree.families[r.id] = familyFrom(r, rows(`family:${r.id}`, ev), rows(`family:${r.id}`, md), byFamily.get(r.id) || [], nameOf);
  }
  delete tree.siteAlbumSeq;
  return expandAlbums(tree);
}

/**
 * The tree for the site: the stored rows, the research attached from the files in `vfs` (the
 * database's folder, or an overlay of it for a preview), and the source-neutral fields.
 * Same return shape as buildTree.
 */
export function buildFromStore(db, vfs, { now = new Date(), settings = {} } = {}) {
  const tree = loadStoredTree(db);
  const r = attachResearch(tree, { vfs, livingCutoff: cutoffFor(settings['privacy.assumeDeceasedAfterYears'], now) });
  finishTree(tree, { root: settings['tree.rootPerson'] || null });
  const log = [`stored tree (revision ${treeRevision(db)}): ${Object.keys(tree.people).length} people, ${Object.keys(tree.families).length} families`, ...r.summary];
  return { tree: roundTrip(tree), log, warnings: r.warnings, generated: new Map() };
}

// ---------- writing ----------

function statements(db) {
  const q = (sql) => db.raw.prepare(sql);
  return {
    putPerson: q(`INSERT INTO tree_people (id, full_name, given, surname, sex, is_deceased, data, created_at, created_by, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, given = excluded.given, surname = excluded.surname, sex = excluded.sex,
        is_deceased = excluded.is_deceased, data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    putFamily: q(`INSERT INTO tree_families (id, data, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    delEvents: q('DELETE FROM tree_events WHERE owner_kind = ? AND owner_id = ?'),
    addEvent: q('INSERT INTO tree_events (owner_kind, owner_id, pos, type, date, year, place, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    delMedia: q('DELETE FROM tree_media WHERE owner_kind = ? AND owner_id = ?'),
    addMedia: q('INSERT INTO tree_media (owner_kind, owner_id, pos, media_id, data) VALUES (?, ?, ?, ?, ?)'),
    addMember: q('INSERT INTO tree_members (family_id, person_id, role, family_pos, person_pos) VALUES (?, ?, ?, ?, ?)'),
    delMember: q('DELETE FROM tree_members WHERE family_id = ? AND person_id = ? AND role = ?'),
    setMeta: q('INSERT INTO tree_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };
}

const yearOf = (d) => (Number.isInteger(d?.year) ? d.year : null);

function writeEvents(st, kind, id, events) {
  st.delEvents.run(kind, id);
  (events || []).forEach((e, i) => st.addEvent.run(kind, id, i, String(e?.type || 'event'), e?.date?.raw ?? e?.date?.iso ?? null, yearOf(e?.date), e?.placeLabel || e?.place || null, JSON.stringify(e)));
}
function writeMedia(st, kind, id, media) {
  st.delMedia.run(kind, id);
  (media || []).forEach((m, i) => st.addMedia.run(kind, id, i, m?.id || null, JSON.stringify(m)));
}

/** The person's own row (not events, photos or families). */
function writePersonRow(st, p, { at, actor, created = false }) {
  const data = without(p, OWN_TABLES);
  st.putPerson.run(p.id, p.name?.full || null, p.name?.given || null, p.name?.surname || null, p.sex || null, p.isDeceased ? 1 : 0,
    JSON.stringify(data), at, created ? actor : null, at, created ? null : actor);
}
function writeFamilyRow(st, f, { at, actor, created = false }) {
  st.putFamily.run(f.id, JSON.stringify(without(f, FAMILY_TABLES)), at, created ? actor : null, at, created ? null : actor);
}

/**
 * Store a whole tree (the move). The research-derived parts are left out. Existing rows are replaced.
 * Returns { people, families, events, media }.
 */
function storeWholeTree(db, tree, { at }) {
  const raw = db.raw;
  for (const t of ['tree_members', 'tree_events', 'tree_media', 'tree_people', 'tree_families', 'tree_meta']) raw.exec(`DELETE FROM ${t}`);
  const t = roundTrip(tree);
  clearResearch(t);
  const st = statements(db);
  let events = 0, media = 0;
  const stamp = { at, actor: null };
  for (const p of Object.values(t.people)) {
    writePersonRow(st, p, stamp);
    writeEvents(st, 'person', p.id, p.events); events += (p.events || []).length;
    writeMedia(st, 'person', p.id, p.media); media += (p.media || []).length;
  }
  for (const f of Object.values(t.families)) {
    writeFamilyRow(st, f, stamp);
    writeEvents(st, 'family', f.id, f.events); events += (f.events || []).length;
    writeMedia(st, 'family', f.id, f.media); media += (f.media || []).length;
  }
  // members: the family's order for children, the person's own order for their families
  const famPos = new Map();
  for (const f of Object.values(t.families)) {
    if (f.husband) famPos.set(`${f.id}|husband|${f.husband}`, 0);
    if (f.wife) famPos.set(`${f.id}|wife|${f.wife}`, 1);
    (f.children || []).forEach((c, i) => famPos.set(`${f.id}|child|${c}`, i));
  }
  for (const p of Object.values(t.people)) {
    let pos = 0;
    for (const fid of p.childOf || []) st.addMember.run(fid, p.id, 'child', famPos.get(`${fid}|child|${p.id}`) ?? 0, pos++);
    for (const fid of p.spouseIn || []) {
      const f = t.families[fid];
      const role = f?.husband === p.id ? 'husband' : 'wife';
      st.addMember.run(fid, p.id, role, famPos.get(`${fid}|${role}|${p.id}`) ?? 0, pos++);
    }
  }
  for (const [k, v] of Object.entries(t)) if (!RESEARCH_TOP.includes(k)) st.setMeta.run(`doc.${k}`, JSON.stringify(v));
  return { people: Object.keys(t.people).length, families: Object.keys(t.families).length, events, media };
}

class StoreMismatch extends Error {}

/**
 * Move the tree into the database: build it from the imported files as now, store it as rows, and
 * check that the rows give back exactly the same tree. Nothing is kept when they do not (or with
 * check: true, which only tries). Files the adapters generate for the research (research/…,
 * photo-dating/…) are kept in the data folder, since the research is still attached from there.
 * Returns { people, families, events, media, generated[], checked: true, kept }.
 */
export function storeTree(db, { actor = 'cli', now = new Date(), check = false } = {}) {
  if (isStored(db)) throw new Error(`The tree is already kept in the database (since ${storedInfo(db).at}).`);
  const opts = pipelineOptions(db);
  const vfs = dbVfs(db);
  const built = buildTree(vfs, { ...opts, now });
  const at = now.toISOString();
  db.raw.exec('BEGIN');
  try {
    const generated = [];
    for (const [rel, bytes] of built.generated) {
      if (!/^(research|photo-dating)\//.test(rel)) continue;
      const before = vfs.meta(rel);
      const sha = vfs.write(rel, bytes);
      if (before?.sha256 !== sha) { generated.push(rel); db.audit(actor, 'tree.store.file', 'file', rel, { sha256: sha, previous: before?.sha256 || null }); }
    }
    const counts = storeWholeTree(db, built.tree, { at });
    const st = statements(db);
    const info = { at, by: actor, ...counts };
    st.setMeta.run('stored', JSON.stringify(info));
    st.setMeta.run('revision', '1');
    // the rows must give back the tree the files built
    const again = buildFromStore(db, dbVfs(db), { ...opts, now });
    const diff = firstDiff(JSON.parse(canonical(built.tree)), JSON.parse(canonical(again.tree)));
    if (diff) throw new StoreMismatch(`The stored tree differs from the built one at ${diff}; nothing was kept.`);
    if (check) { db.raw.exec('ROLLBACK'); return { ...counts, generated, checked: true, kept: false }; }
    db.audit(actor, 'tree.store', 'tree', null, { ...counts, generated });
    db.raw.exec('COMMIT');
    return { ...counts, generated, checked: true, kept: true };
  } catch (e) { db.raw.exec('ROLLBACK'); throw e; }
}

/**
 * Start from nothing: keep an empty tree in the database, so the first person can be added on the site.
 * A GEDCOM may still be imported while nobody has been added (core/imports.mjs: emptyStart).
 */
export function startEmptyTree(db, { actor = 'cli', now = new Date() } = {}) {
  if (isStored(db)) throw new Error(`The tree is already kept in the database (since ${storedInfo(db).at}).`);
  const st = statements(db);
  const at = now.toISOString();
  db.raw.exec('BEGIN');
  try {
    st.setMeta.run('doc.meta', JSON.stringify({ startedEmpty: at }));
    st.setMeta.run('stored', JSON.stringify({ at, by: actor, people: 0, families: 0, events: 0, media: 0, empty: true }));
    st.setMeta.run('revision', '1');
    db.audit(actor, 'tree.start', 'tree', null, { empty: true });
    db.raw.exec('COMMIT');
  } catch (e) { db.raw.exec('ROLLBACK'); throw e; }
  return storedInfo(db);
}

/** An empty start nobody has added to yet: a GEDCOM may still replace it. */
export function isEmptyStart(db) {
  const s = storedInfo(db);
  return Boolean(s?.empty) && !db.raw.prepare('SELECT 1 FROM tree_people LIMIT 1').get() && !db.raw.prepare('SELECT 1 FROM tree_families LIMIT 1').get();
}

/** Undo an untouched empty start, so the tree is built from imported files again (before a GEDCOM import). */
export function dropEmptyStart(db) {
  if (!isEmptyStart(db)) return false;
  db.raw.prepare("DELETE FROM tree_meta WHERE key IN ('stored', 'revision') OR key LIKE 'doc.%'").run();
  return true;
}

// ---------- changing the stored tree ----------

const notStored = () => Object.assign(new Error('The tree is not kept in the database yet: run "familykeeper tree store" first.'), { status: 409 });

/**
 * Change the stored tree in one transaction: fn(editor) reads and writes rows; the revision goes up
 * once. Returns what fn returns. The caller writes the audit row (inside fn, with editor.audit).
 */
export function changeTree(db, actor, fn) {
  if (!isStored(db)) throw notStored();
  const editor = editorFor(db, actor);
  db.raw.exec('BEGIN');
  try {
    const out = fn(editor);
    statements(db).setMeta.run('revision', JSON.stringify(treeRevision(db) + 1));
    db.raw.exec('COMMIT');
    return out;
  } catch (e) { db.raw.exec('ROLLBACK'); throw e; }
}

/** Read the stored tree with the editor's reading methods (person, family, members); nothing is written. */
export function readTree(db, fn) {
  if (!isStored(db)) throw notStored();
  return fn(editorFor(db, null));
}

function editorFor(db, actor) {
  const st = statements(db);
  const raw = db.raw;
  const at = nowIso();
  const nameOf = actorNames(db);
  const q = {
    person: raw.prepare('SELECT * FROM tree_people WHERE id = ?'),
    family: raw.prepare('SELECT * FROM tree_families WHERE id = ?'),
    events: raw.prepare('SELECT data FROM tree_events WHERE owner_kind = ? AND owner_id = ? ORDER BY pos'),
    media: raw.prepare('SELECT data FROM tree_media WHERE owner_kind = ? AND owner_id = ? ORDER BY pos'),
    ofPerson: raw.prepare('SELECT * FROM tree_members WHERE person_id = ? ORDER BY person_pos'),
    ofFamily: raw.prepare('SELECT * FROM tree_members WHERE family_id = ? ORDER BY role, family_pos'),
    maxPersonPos: raw.prepare('SELECT COALESCE(MAX(person_pos), -1) n FROM tree_members WHERE person_id = ?'),
    maxFamilyPos: raw.prepare('SELECT COALESCE(MAX(family_pos), -1) n FROM tree_members WHERE family_id = ? AND role = ?'),
    delPerson: raw.prepare('DELETE FROM tree_people WHERE id = ?'),
    delFamily: raw.prepare('DELETE FROM tree_families WHERE id = ?'),
  };
  const parse = (rows) => rows.map((r) => JSON.parse(r.data));
  const editor = {
    at, actor,
    person(id) {
      const r = q.person.get(id);
      return r ? personFrom(r, parse(q.events.all('person', id)), parse(q.media.all('person', id)), q.ofPerson.all(id), nameOf) : null;
    },
    family(id) {
      const r = q.family.get(id);
      return r ? familyFrom(r, parse(q.events.all('family', id)), parse(q.media.all('family', id)), q.ofFamily.all(id), nameOf) : null;
    },
    /** Write a person's row and events (photos and families are not touched). */
    putPerson(p, { created = false } = {}) {
      writePersonRow(st, p, { at, actor, created });
      writeEvents(st, 'person', p.id, p.events);
    },
    putFamily(f, { created = false } = {}) {
      writeFamilyRow(st, f, { at, actor, created });
      writeEvents(st, 'family', f.id, f.events);
    },
    /** Replace the photos and other media of a person or family. */
    putMedia(kind, id, media) { writeMedia(st, kind, id, media); },
    /** Make `personId` a husband, wife or child in `familyId` (last in the family's and the person's order). */
    link(familyId, personId, role) {
      if (role !== 'child' && q.ofFamily.all(familyId).some((m) => m.role === role)) throw Object.assign(new Error(`That family already has a ${role === 'husband' ? 'husband' : 'wife'}.`), { status: 400 });
      st.addMember.run(familyId, personId, role, q.maxFamilyPos.get(familyId, role).n + 1, q.maxPersonPos.get(personId).n + 1);
    },
    unlink(familyId, personId, role) { return st.delMember.run(familyId, personId, role).changes > 0; },
    members(familyId) { return q.ofFamily.all(familyId); },
    deletePerson(id) {
      st.delEvents.run('person', id); st.delMedia.run('person', id);
      return q.delPerson.run(id).changes > 0;
    },
    deleteFamily(id) {
      st.delEvents.run('family', id); st.delMedia.run('family', id);
      return q.delFamily.run(id).changes > 0;
    },
    /** Remove a family with fewer than two members and no events of its own. Returns true if it went. */
    dropIfEmpty(id) {
      const f = editor.family(id);
      if (!f) return false;
      const n = [f.husband, f.wife, ...f.children].filter(Boolean).length;
      if (n >= 2 || f.events.length || f.media.length) return false;
      return editor.deleteFamily(id);
    },
    /** Move a membership from one person to another in place (same family, role and order). */
    moveMember(familyId, role, from, to) {
      raw.prepare('UPDATE tree_members SET person_id = ?, person_pos = ? WHERE family_id = ? AND role = ? AND person_id = ?')
        .run(to, q.maxPersonPos.get(to).n + 1, familyId, role, from);
    },
    /** Who has the media entry with this id: [{ kind, owner, id }]; or, with `local`, any entry showing that file. */
    mediaHolders(id, local = null) {
      const rows = local
        ? raw.prepare('SELECT DISTINCT owner_kind kind, owner_id owner, media_id id FROM tree_media WHERE data LIKE ?').all(`%${JSON.stringify(local).slice(1, -1)}%`)
          .filter((r) => (r.kind === 'person' ? editor.person(r.owner) : editor.family(r.owner))?.media.some((m) => m?.local === local && (m.id || null) === r.id))
        : raw.prepare('SELECT DISTINCT owner_kind kind, owner_id owner, media_id id FROM tree_media WHERE media_id = ? ORDER BY owner_kind DESC, owner_id').all(id);
      return rows;
    },
    /** The people and families whose photos name `id` in their `tagged` list. */
    taggedIn(id) {
      const like = `%${JSON.stringify(id)}%`;
      return raw.prepare('SELECT DISTINCT owner_kind kind, owner_id id FROM tree_media WHERE data LIKE ?').all(like)
        .filter((r) => (r.kind === 'person' ? editor.person(r.id) : editor.family(r.id))?.media.some((m) => (m.tagged || []).includes(id)));
    },
    /** Point the photo tags (the faces marked on photos) of one person at another. Returns the tag ids. */
    moveTags(from, to, ids = null) {
      const rows = ids ? raw.prepare(`SELECT id FROM photo_tags WHERE person_id = ? AND id IN (${ids.map(() => '?').join(',') || 'NULL'})`).all(from, ...ids)
        : raw.prepare('SELECT id FROM photo_tags WHERE person_id = ?').all(from);
      const upd = raw.prepare('UPDATE photo_tags SET person_id = ? WHERE id = ?');
      for (const r of rows) upd.run(to, r.id);
      return rows.map((r) => r.id);
    },
    /** A part of the tree document (tree_meta doc.<key>), and setting it. */
    doc(key) { const r = raw.prepare('SELECT value FROM tree_meta WHERE key = ?').get(`doc.${key}`); return r ? JSON.parse(r.value) : undefined; },
    setDoc(key, value) {
      if (value === undefined) raw.prepare('DELETE FROM tree_meta WHERE key = ?').run(`doc.${key}`);
      else st.setMeta.run(`doc.${key}`, JSON.stringify(value));
    },
    /**
     * The rows of some people and families exactly as stored (with their events, photos and family
     * memberships), to put back later with restore(): an undo of a change that touches many rows.
     */
    snapshot({ people = [], families = [] }) {
      const rows = (sql, ...a) => raw.prepare(sql).all(...a).map((r) => { const { id: _id, ...rest } = r; return rest; });
      const one = (kind, id) => {
        const row = raw.prepare(`SELECT * FROM tree_${kind === 'person' ? 'people' : 'families'} WHERE id = ?`).get(id);
        return row ? { row: { ...row }, events: rows('SELECT * FROM tree_events WHERE owner_kind = ? AND owner_id = ? ORDER BY pos', kind, id),
          media: rows('SELECT * FROM tree_media WHERE owner_kind = ? AND owner_id = ? ORDER BY pos', kind, id),
          members: raw.prepare(`SELECT * FROM tree_members WHERE ${kind === 'person' ? 'person_id' : 'family_id'} = ? ORDER BY family_id, role, person_id`).all(id).map((r) => ({ ...r })) } : null;
      };
      return { people: Object.fromEntries([...new Set(people)].map((id) => [id, one('person', id)])), families: Object.fromEntries([...new Set(families)].map((id) => [id, one('family', id)])) };
    },
    /** Put back what snapshot() took: the rows of those people and families become exactly those again. */
    restore(snap) {
      const pids = Object.keys(snap.people || {}), fids = Object.keys(snap.families || {});
      for (const id of pids) raw.prepare('DELETE FROM tree_members WHERE person_id = ?').run(id);
      for (const id of fids) raw.prepare('DELETE FROM tree_members WHERE family_id = ?').run(id);
      const put = (kind, id, s) => {
        const table = kind === 'person' ? 'tree_people' : 'tree_families';
        st.delEvents.run(kind, id); st.delMedia.run(kind, id);
        raw.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
        if (!s) return;
        const cols = Object.keys(s.row);
        raw.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => s.row[c]));
        for (const e of s.events) st.addEvent.run(e.owner_kind, e.owner_id, e.pos, e.type, e.date, e.year, e.place, e.data);
        for (const m of s.media) st.addMedia.run(m.owner_kind, m.owner_id, m.pos, m.media_id, m.data);
      };
      for (const id of pids) put('person', id, snap.people[id]);
      for (const id of fids) put('family', id, snap.families[id]);
      const seen = new Set();
      for (const s of [...Object.values(snap.people), ...Object.values(snap.families)]) for (const m of s?.members || []) {
        const k = `${m.family_id}|${m.role}|${m.person_id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        st.addMember.run(m.family_id, m.person_id, m.role, m.family_pos, m.person_pos);
      }
    },
    audit: (action, entity, entityId, detail) => db.audit(actor, action, entity, entityId, detail),
  };
  return editor;
}
