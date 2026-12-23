// Photos, films, recordings and documents added on the site (server/media-api.mjs) and changed or
// removed later. A file is one entry in the `media` list of every person it names (the same entry,
// with the same id: its path in the data folder), so changing who is in it adds or removes entries.
//
//   uploadKind(name)                      photo | video | audio | document, or null for a file not taken
//   uploadPath(name, sha)                 where an upload is kept: media/uploads/ab/abcdef012345-name.jpg
//   addMedia(ed, vfs, entry, people)      put a stored file on those people; audit media.add
//   updateMedia(ed, id, change)           caption, date, who is in it; audit media.update
// A photo nobody is named in yet is on no one: its entry is in the tree's `loosePhotos` (core/albums.mjs)
// until someone is named. Other files belong to somebody.
//
//   removeMedia(ed, vfs, id)              take it off everyone; the file moves to media/removed/; audit media.delete
//   undoMedia(ed, vfs, row)               put back what a media.* row changed (core/revert.mjs)
//
// Removed files are kept (under media/removed/), so a removal can be undone; `familykeeper files rm`
// takes them away for good.

import { parseDate } from './person-fields.mjs';
import { bad, nameOf } from './tree-edit.mjs';

/** File types taken from uploads, by extension. Nothing that a browser would run (html, svg, js). */
const UPLOAD_TYPES = {
  jpg: 'photo', jpeg: 'photo', png: 'photo', gif: 'photo', webp: 'photo',
  mp4: 'video', m4v: 'video', mov: 'video', webm: 'video', ogv: 'video',
  mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio',
  pdf: 'document', txt: 'document',
};
const extOf = (name) => (String(name || '').toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';
export const uploadKind = (name) => UPLOAD_TYPES[extOf(name)] || null;

export function uploadPath(name, sha) {
  const ext = extOf(name);
  const base = String(name || 'file').replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'file';
  return `media/uploads/${sha.slice(0, 2)}/${sha.slice(0, 12)}-${base}.${ext}`;
}
const removedPath = (p) => `media/removed/${p.replace(/^media\//, '')}`;
const LIMIT = { caption: 2000, date: 100 };

/** The people and families whose media lists have the entry `id`, with the entry and its place. */
function holders(ed, id) {
  const loose = (ed.doc('loosePhotos') || []).findIndex((m) => m?.id === id);
  return [...ed.mediaHolders(id).map(({ kind, owner }) => {
    const x = kind === 'person' ? ed.person(owner) : ed.family(owner);
    const pos = (x?.media || []).findIndex((m) => m?.id === id);
    return pos < 0 ? null : { kind, owner, pos, entry: x.media[pos] };
  }).filter(Boolean), ...(loose < 0 ? [] : [{ kind: 'loose', owner: null, pos: loose, entry: ed.doc('loosePhotos')[loose] }])];
}
const people = (hs) => hs.filter((h) => h.kind === 'person').map((h) => h.owner);
const put = (ed, kind, owner, fn) => {
  if (kind === 'loose') { const l = fn(ed.doc('loosePhotos') || []); ed.setDoc('loosePhotos', l.length ? l : undefined); return; }
  const x = kind === 'person' ? ed.person(owner) : ed.family(owner);
  ed.putMedia(kind, owner, fn(x.media || []));
};
function cleanText(v, k) {
  const s = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (s.length > LIMIT[k]) throw bad(`The ${k} can be at most ${LIMIT[k]} characters.`);
  return s;
}
function dateOf(v) {
  const s = cleanText(v, 'date');
  if (!s) return null;
  try { return { ...parseDate(s), origin: 'site' }; } catch (e) { throw bad(`The date: ${e.message}`); }
}
function checkPeople(ed, list, kind) {
  const ids = [...new Set((Array.isArray(list) ? list : []).map(String).filter(Boolean))];
  if (!ids.length && kind !== 'photo') throw bad('Say whose it is: at least one person.');
  if (ids.length > 100) throw bad('At most 100 people on one file.');
  for (const id of ids) if (!ed.person(id)) throw bad(`There is no person ${id} in the tree.`, 404);
  return ids;
}

/**
 * Put the stored file `path` on `peopleIds`. info: { name, kind, caption, date, takenFromCamera, by, actor }.
 * Returns the entry.
 */
export function addMedia(ed, path, info, peopleIds) {
  const ids = checkPeople(ed, peopleIds, info.kind);
  if (holders(ed, path).length) throw bad('That file is on the tree already.', 409);
  const caption = cleanText(info.caption, 'caption');
  const taken = dateOf(info.date) || (info.cameraDate ? { ...parseDate(info.cameraDate.slice(0, 10)), origin: 'camera' } : null);
  const entry = {
    id: path, local: path, url: path.replace(/^media\//, ''), kind: info.kind, format: extOf(path),
    title: caption.split('\n')[0].slice(0, 200) || String(info.name || '').replace(/\.[^.]*$/, ''),
    ...(caption ? { caption } : {}), ...(taken ? { taken } : {}), tagged: ids, origin: 'upload',
    uploadedBy: info.by || null, uploadedByActor: info.actor || null, uploadedAt: new Date().toISOString(),
    ...(info.name ? { fileName: String(info.name).slice(0, 200) } : {}),
  };
  for (const id of ids) put(ed, 'person', id, (m) => [...m, entry]);
  if (!ids.length) put(ed, 'loose', null, (m) => [...m, entry]);
  ed.audit('media.add', 'media', path, { title: entry.title, kind: entry.kind, people: ids, names: ids.map((x) => nameOf(ed.person(x))), entry });
  return entry;
}

/** Who may correct what a file shows, when it is from and who is in it: contributors and admins. Each change is logged and can be undone. */
export const mayCorrectMedia = (who) => who?.role === 'contributor' || who?.role === 'admin';
/** Who may take a file off the site: an admin, or whoever uploaded it. */
export const mayRemoveMedia = (entry, who) => Boolean(entry && who && (who.role === 'admin' || (entry.origin === 'upload' && entry.uploadedByActor && entry.uploadedByActor === who.actor)));

/** The entry `id` as it is now (from the first person or family that has it), or null. */
export const mediaEntry = (ed, id) => holders(ed, id)[0]?.entry || null;

/** Change the caption, date or people of `id`. change: { caption?, date?, people? }. */
export function updateMedia(ed, id, change, { reverts = null, exact = null } = {}) {
  const hs = holders(ed, id);
  if (!hs.length) throw bad('That file is not on the tree.', 404);
  const before = hs[0].entry, peopleBefore = people(hs);
  let after;
  if (exact) after = exact;
  else {
    after = { ...before };
    // only what was changed: a caption or date sent back as shown stays as it is stored
    if ('caption' in change && cleanText(change.caption, 'caption') !== (before.caption || before.title || '')) {
      const c = cleanText(change.caption, 'caption');
      if (c) { after.caption = c; after.title = c.split('\n')[0].slice(0, 200); } else { delete after.caption; }
    }
    if ('date' in change && cleanText(change.date, 'date') !== (before.taken?.raw || '')) { const d = dateOf(change.date); if (d) after.taken = d; else delete after.taken; }
  }
  const ids = 'people' in change ? checkPeople(ed, change.people, before.kind || 'photo') : peopleBefore;
  after.tagged = ids;
  if (JSON.stringify(before) === JSON.stringify(after) && JSON.stringify(ids) === JSON.stringify(peopleBefore)) return { id, unchanged: true };
  const loose = !ids.length && !hs.some((h) => h.kind === 'family');
  for (const h of hs) {
    if (h.kind === 'loose' ? !loose : h.kind === 'person' && !ids.includes(h.owner)) put(ed, h.kind, h.owner, (m) => m.filter((x) => x?.id !== id));
    else put(ed, h.kind, h.owner, (m) => m.map((x) => (x?.id === id ? after : x)));
  }
  for (const pid of ids) if (!peopleBefore.includes(pid)) put(ed, 'person', pid, (m) => [...m, after]);
  if (loose && !hs.some((h) => h.kind === 'loose')) put(ed, 'loose', null, (m) => [...m, after]);
  ed.audit('media.update', 'media', id, { title: after.title, before, after, peopleBefore, people: ids, names: ids.map((x) => nameOf(ed.person(x))), ...(reverts ? { reverts } : {}) });
  return { id, entry: after };
}

/** Take `id` off everyone and move its file to media/removed/ (kept, so this can be undone). */
export function removeMedia(ed, vfs, id, { reverts = null } = {}) {
  const hs = holders(ed, id);
  if (!hs.length) throw bad('That file is not on the tree.', 404);
  for (const h of hs) put(ed, h.kind, h.owner, (m) => m.filter((x) => x?.id !== id));
  const entry = hs[0].entry;
  let moved = null;
  if (entry.local && vfs.exists(entry.local) && !otherUse(ed, entry.local, id)) {
    moved = removedPath(entry.local);
    vfs.link(moved, vfs.meta(entry.local).sha256);
    vfs.remove(entry.local);
  }
  ed.audit('media.delete', 'media', id, { title: entry.title, entry, holders: hs.map(({ kind, owner, pos }) => ({ kind, owner, pos })), moved, names: people(hs).map((x) => nameOf(ed.person(x))), ...(reverts ? { reverts } : {}) });
  return { id, removed: hs.length };
}
// another entry (a different id) that shows the same file: then the file stays where it is
const otherUse = (ed, local, id) => ed.mediaHolders(null, local).some((h) => h.id !== id);

/** Put back what a media.* audit row changed. */
export function undoMedia(ed, vfs, row, { reverts }) {
  const d = row.detail || {};
  const id = row.entity_id;
  const now = holders(ed, id);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changedSince = () => bad(`"${d.title || id}" was changed again after this change. Undo the later change first.`, 409);
  if (row.action === 'media.add') {
    if (!now.length) throw bad(`"${d.title || id}" is not on the tree any more.`, 404);
    if (!same(now[0].entry, d.entry) || !same(people(now).sort(), [...d.people].sort())) throw changedSince();
    return removeMedia(ed, vfs, id, { reverts });
  }
  if (row.action === 'media.update') {
    if (!now.length) throw bad(`"${d.title || id}" is not on the tree any more.`, 404);
    if (!same(now[0].entry, d.after)) throw changedSince();
    return updateMedia(ed, id, { people: d.peopleBefore }, { reverts, exact: { ...d.before } });
  }
  if (row.action === 'media.delete') {
    if (now.length) throw bad(`"${d.title || id}" is on the tree again already.`, 409);
    if (d.moved) {
      if (!vfs.exists(d.moved)) throw bad(`The file of "${d.title || id}" is gone (it was taken away for good).`, 409);
      vfs.link(d.entry.local, vfs.meta(d.moved).sha256);
      vfs.remove(d.moved);
    }
    for (const h of d.holders || []) {
      if (h.kind !== 'loose' && !(h.kind === 'person' ? ed.person(h.owner) : ed.family(h.owner))) continue;
      put(ed, h.kind, h.owner, (m) => { const out = [...m]; out.splice(Math.min(h.pos, out.length), 0, d.entry); return out; });
    }
    ed.audit('media.add', 'media', id, { title: d.title, kind: d.entry.kind, people: people(d.holders || []), names: d.names, entry: d.entry, restored: true, reverts });
    return { id };
  }
  throw bad('This kind of change cannot be undone here.');
}
