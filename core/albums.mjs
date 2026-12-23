// Photos nobody is named in yet, and albums made on the site. Both are parts of the stored tree's document
// (tree_meta): `loosePhotos`, the entries of files that are on nobody, and `siteAlbums`, albums that name
// their photos by id, wherever those are (on people, families, in an imported album, or loose). The tree the
// site reads has them as one more album set, tree.albums.site (expandAlbums), so every page that shows
// photo albums shows these too.
//
//   expandAlbums(tree)                      tree.loosePhotos + tree.siteAlbums -> tree.albums.site
//   addAlbum(ed, who, { title, about })     -> album      audit album.add
//   updateAlbum(ed, who, id, change)        { title?, about?, add?: [photo id], remove?: [photo id] }   audit album.update
//   removeAlbum(ed, who, id)                the album only; its photos stay   audit album.delete
//   undoAlbum(ed, row, opts)                put back what an album.* row changed (core/revert.mjs)
//
// Every contributor puts photos in an album or takes them out; its name and text are changed, and it is
// removed, by whoever made it or an admin.

import { mediaId } from './tree-shape.mjs';
import { bad } from './tree-edit.mjs';

export const SITE_SET = 'site';
export const LOOSE = 'loose';
const LIMIT = { title: 120, about: 2000 };
const MAX_PHOTOS = 5000;

export function expandAlbums(tree) {
  const loose = tree.loosePhotos || [], own = tree.siteAlbums || [];
  delete tree.loosePhotos; delete tree.siteAlbums;
  if (!loose.length && !own.length) return tree;
  const byId = new Map();
  if (own.length) {
    const add = (m) => { const id = mediaId(m); if (id && !byId.has(id)) byId.set(id, m); };
    for (const x of [...Object.values(tree.people || {}), ...Object.values(tree.families || {})]) (x.media || []).forEach(add);
    for (const set of Object.values(tree.albums || {})) for (const a of set?.albums || []) (a.photos || []).forEach(add);
    loose.forEach(add);
  }
  tree.albums = { ...(tree.albums || {}), [SITE_SET]: { albums: [
    ...own.map(({ photos, ...a }) => ({ ...a, photos: (photos || []).map((id) => byId.get(id)).filter(Boolean).map((m) => ({ ...m })) })),
    ...(loose.length ? [{ id: LOOSE, photos: loose }] : []),
  ] } };
  return tree;
}

const text = (v, k) => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').trim();
  if (s.length > LIMIT[k]) throw bad(k === 'title' ? `The name of an album can be at most ${LIMIT[k]} characters.` : `The text about an album can be at most ${LIMIT[k]} characters.`);
  return s;
};
const all = (ed) => ed.doc('siteAlbums') || [];
const store = (ed, list) => ed.setDoc('siteAlbums', list.length ? list : undefined);
const mayChange = (a, who) => who.role === 'admin' || (a.byActor && a.byActor === who.actor);

export function addAlbum(ed, who, { title, about = '' }) {
  const list = all(ed);
  const t = text(title, 'title');
  if (!t) throw bad('Give the album a name.');
  if (list.some((a) => a.title.toLowerCase() === t.toLowerCase())) throw bad(`There is an album called "${t}" already.`, 409);
  // not the number of an album that was removed: the log still speaks of it
  const n = (ed.doc('siteAlbumSeq') || 0) + 1;
  ed.setDoc('siteAlbumSeq', n);
  const about_ = text(about, 'about');
  const album = { id: `a${n}`, title: t, ...(about_ ? { about: about_ } : {}), by: who.name || null, byActor: who.actor, at: new Date().toISOString(), photos: [] };
  store(ed, [...list, album]);
  ed.audit('album.add', 'album', album.id, { title: t, album });
  return album;
}

export function updateAlbum(ed, who, id, change, { known = () => true } = {}) {
  const list = all(ed), i = list.findIndex((a) => a.id === id);
  if (i < 0) throw bad('That album is not there any more.', 404);
  const before = list[i], after = { ...before };
  if ('title' in change || 'about' in change) {
    if (!mayChange(before, who)) throw bad('Only whoever made this album, or an admin, can change its name and text.', 403);
    if ('title' in change) {
      after.title = text(change.title, 'title');
      if (!after.title) throw bad('Give the album a name.');
      if (list.some((a) => a.id !== id && a.title.toLowerCase() === after.title.toLowerCase())) throw bad(`There is an album called "${after.title}" already.`, 409);
    }
    if ('about' in change) { const s = text(change.about, 'about'); if (s) after.about = s; else delete after.about; }
  }
  const ids = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  const add = ids(change.add), remove = new Set(ids(change.remove));
  for (const k of add) if (!known(k)) throw bad('There is no such photo.', 404);
  after.photos = [...new Set([...before.photos, ...add])].filter((k) => !remove.has(k));
  if (after.photos.length > MAX_PHOTOS) throw bad(`An album can have at most ${MAX_PHOTOS} photos.`);
  if (JSON.stringify(before) === JSON.stringify(after)) return { album: before, unchanged: true };
  store(ed, list.map((a, k) => (k === i ? after : a)));
  ed.audit('album.update', 'album', id, { title: after.title, before, after });
  return { album: after };
}

export function removeAlbum(ed, who, id) {
  const list = all(ed), album = list.find((a) => a.id === id);
  if (!album) throw bad('That album is not there any more.', 404);
  if (!mayChange(album, who)) throw bad('Only whoever made this album, or an admin, can remove it.', 403);
  store(ed, list.filter((a) => a.id !== id));
  ed.audit('album.delete', 'album', id, { title: album.title, album, at: list.indexOf(album) });
  return { id };
}

export function undoAlbum(ed, row, { reverts }) {
  const d = row.detail || {}, id = row.entity_id;
  const list = all(ed), now = list.find((a) => a.id === id);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changedSince = () => bad(`The album "${d.title || id}" was changed again after this change. Undo the later change first.`, 409);
  if (row.action === 'album.delete') {
    if (now) throw bad(`The album "${d.title || id}" is there again already.`, 409);
    const next = [...list];
    next.splice(Math.min(d.at ?? next.length, next.length), 0, d.album);
    store(ed, next);
    ed.audit('album.add', 'album', id, { title: d.title, album: d.album, restored: true, reverts });
    return;
  }
  if (!now) throw bad(`The album "${d.title || id}" is not there any more.`, 404);
  if (!same(now, row.action === 'album.add' ? d.album : d.after)) throw changedSince();
  if (row.action === 'album.add') {
    store(ed, list.filter((a) => a.id !== id));
    ed.audit('album.delete', 'album', id, { title: d.title, album: now, at: list.indexOf(now), reverts });
  } else {
    store(ed, list.map((a) => (a.id === id ? d.before : a)));
    ed.audit('album.update', 'album', id, { title: d.before.title, before: now, after: d.before, reverts });
  }
}
