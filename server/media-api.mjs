// Photos, films, recordings and documents added on a person's page (contributors and admins;
// core/media-edit.mjs):
//
//   PUT    /api/media?name=&caption=&date=&people=I1,I2   the file's bytes as the body: store it and put
//                                                      it on those people. A JPEG's camera date is used
//                                                      when no date is given.
//                                                      A photo may name nobody; &album=<id> puts it in an album.
//   PATCH  /api/media?id=<path>     { caption?, date?, people? }   change it (whoever uploaded it, or an admin)
//   DELETE /api/media?id=<path>     take it off the tree (the file is kept under media/removed/, so it can be undone)
//
//   POST   /api/albums   { title, about? }             make an album (core/albums.mjs)
//   PATCH  /api/albums/<id>  { title?, about?, add?, remove? }   add and remove: photo ids
//   DELETE /api/albums/<id>

import { changeTree, readTree, isStored } from '../core/tree-store.mjs';
import { uploadKind, uploadPath, addMedia, updateMedia, removeMedia, mediaEntry, mayChangeMedia } from '../core/media-edit.mjs';
import { addAlbum, updateAlbum, removeAlbum } from '../core/albums.mjs';
import { exif } from './exif.mjs';

export function createMediaApi({ svc, json, readJson }) {
  /** /api/albums… */
  async function albumsApi(req, res, parts, who) {
    const m = req.method, db = svc.db;
    if (!isStored(db)) return json(res, 409, { error: 'Albums are made on the site once the tree is kept in the database (familykeeper tree store).' });
    if (m === 'POST' && parts.length === 1) {
      const b = (await readJson(req)) || {};
      const album = changeTree(db, who.actor, (ed) => addAlbum(ed, who, b));
      svc.invalidate();
      return json(res, 200, { album });
    }
    if (parts.length !== 2) return null;
    if (m === 'PATCH') {
      const b = (await readJson(req)) || {};
      const change = Object.fromEntries(['title', 'about', 'add', 'remove'].filter((k) => k in b).map((k) => [k, b[k]]));
      const r = changeTree(db, who.actor, (ed) => updateAlbum(ed, who, parts[1], change, { known: (key) => Boolean(svc.catalog.get(key)) }));
      svc.invalidate();
      return json(res, 200, r);
    }
    if (m === 'DELETE') {
      const r = changeTree(db, who.actor, (ed) => removeAlbum(ed, who, parts[1]));
      svc.invalidate();
      return json(res, 200, r);
    }
    return null;
  }
  return async function mediaApi(req, res, query, who, parts = ['media']) {
    if (parts[0] === 'albums') return albumsApi(req, res, parts, who);
    const m = req.method, db = svc.db, vfs = svc.vfs;
    if (!isStored(db)) return json(res, 409, { error: 'Files are added on the site once the tree is kept in the database (familykeeper tree store).' });
    if (m === 'PUT') {
      const name = String(query.get('name') || '').slice(0, 200);
      const kind = uploadKind(name);
      if (!kind) return json(res, 415, { error: `"${name || 'This file'}" is not a kind of file the site takes: photos (jpg, png, gif, webp), films (mp4, mov, webm), sound (mp3, m4a, wav, ogg) or documents (pdf, txt).` });
      const people = String(query.get('people') || '').split(',').map((s) => s.trim()).filter(Boolean);
      // the people must be there before the bytes are read
      const missing = readTree(db, (ed) => people.filter((id) => !ed.person(id)));
      if (missing.length) return json(res, 400, { error: `There is no person ${missing[0]} in the tree.` });
      if (!people.length && kind !== 'photo') return json(res, 400, { error: 'Say whose it is: people=<id>,…' });
      const maxBytes = (Number(db.setting('storage.maxUploadMB')) || 4096) * 1048576;
      if (Number(req.headers['content-length']) > maxBytes) return json(res, 413, { error: `The file is larger than ${maxBytes / 1048576} MB.` });
      const up = await vfs.store.putStream(req, { maxBytes });
      if (!up.size) { vfs.store.dropOrphans(); return json(res, 400, { error: 'The file is empty.' }); }
      const path = uploadPath(name, up.sha);
      let cameraDate = null;
      if (kind === 'photo' && /\.jpe?g$/i.test(name)) cameraDate = exif(vfs.store.get(up.sha))?.taken || null;
      let entry;
      try {
        changeTree(db, who.actor, (ed) => {
          vfs.link(path, up.sha);
          entry = addMedia(ed, path, { name, kind, caption: query.get('caption') || '', date: query.get('date') || '', cameraDate, by: who.name, actor: who.actor }, people);
          if (query.get('album')) updateAlbum(ed, who, query.get('album'), { add: [path] });
        });
      } catch (e) { vfs.store.dropOrphans(); throw e; }
      svc.invalidate();
      return json(res, 200, { entry });
    }
    const id = String(query.get('id') || '');
    if (!id) return json(res, 400, { error: 'Which file: ?id=<path>' });
    const current = readTree(db, (ed) => mediaEntry(ed, id));
    if (!current) return json(res, 404, { error: 'That file is not on the tree.' });
    if (!mayChangeMedia(current, who)) return json(res, 403, { error: 'Only whoever added this file, or an admin, can change or remove it.' });
    if (m === 'PATCH') {
      const b = (await readJson(req)) || {};
      const change = Object.fromEntries(['caption', 'date', 'people'].filter((k) => k in b).map((k) => [k, b[k]]));
      const r = changeTree(db, who.actor, (ed) => updateMedia(ed, id, change));
      svc.invalidate();
      return json(res, 200, r);
    }
    if (m === 'DELETE') {
      const r = changeTree(db, who.actor, (ed) => removeMedia(ed, vfs, id));
      svc.invalidate();
      return json(res, 200, r);
    }
    return null;
  };
}
