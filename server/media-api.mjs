// Photos, films, recordings and documents added on a person's page (contributors and admins;
// core/media-edit.mjs):
//
//   PUT    /api/media?name=&caption=&date=&people=I1,I2   the file's bytes as the body: store it and put
//                                                      it on those people. A JPEG's camera date is used
//                                                      when no date is given.
//                                                      A photo may name nobody; &album=<id> puts it in an album.
//   PATCH  /api/media?id=<path>     { caption?, date?, people? }   change it (contributors and admins)
//   DELETE /api/media?id=<path>     take it off the tree (whoever uploaded it, or an admin; the file is kept under media/removed/, so it can be undone)
//
//   POST   /api/albums   { title, about? }             make an album (core/albums.mjs)
//   PATCH  /api/albums/<id>  { title?, about?, add?, remove? }   add and remove: photo ids
//   DELETE /api/albums/<id>
//
// A viewer's photos wait for a contributor (core/offers.mjs):
//   PUT    /api/offers?name=&caption=&date=&people=   the photo's bytes: everyone signed in
//   GET    /api/offers              { items }          those waiting: a viewer's own, or all for who decides
//   POST   /api/offers/<id>  { add: true, caption?, date?, people? } | { add: false, answer? }   contributors and admins

import { changeTree, readTree, isStored } from '../core/tree-store.mjs';
import { uploadKind, uploadPath, addMedia, updateMedia, removeMedia, mediaEntry, mayCorrectMedia, mayRemoveMedia } from '../core/media-edit.mjs';
import { addAlbum, updateAlbum, removeAlbum } from '../core/albums.mjs';
import { photographChanges } from '../core/research/photographs.mjs';
import { applyChanges } from '../core/imports.mjs';
import { MAX_OFFER_BYTES, addOffer, openOffers, acceptOffer, declineOffer, mayStillOffer } from '../core/offers.mjs';
import { mailLater } from './talk-api.mjs';
import { exif } from './exif.mjs';

const fromResearch = (id) => /^research\//.test(String(id));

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
      const r = changeTree(db, who.actor, (ed) => updateAlbum(ed, who, parts[1], change, { known: (key) => !fromResearch(key) && Boolean(svc.catalog.get(key)) }));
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
  /** /api/offers… */
  async function offersApi(req, res, query, who, parts) {
    const m = req.method, db = svc.db, vfs = svc.vfs, helps = who.role !== 'viewer';
    if (!who.userId || who.guest) return json(res, 403, { error: 'A guest cannot send photos.' });
    if (m === 'GET' && parts.length === 1) return json(res, 200, { items: openOffers(db, { actor: helps ? null : who.actor }) });
    if (!isStored(db)) return json(res, 409, { error: 'Files are added on the site once the tree is kept in the database (familykeeper tree store).' });
    if (m === 'PUT' && parts.length === 1) {
      const name = String(query.get('name') || '').slice(0, 200);
      if (uploadKind(name) !== 'photo') return json(res, 415, { error: `"${name || 'This file'}" is not a photo (jpg, png, gif or webp).` });
      const people = [...new Set(String(query.get('people') || '').split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 100);
      const missing = readTree(db, (ed) => people.filter((id) => !ed.person(id)));
      if (missing.length) return json(res, 400, { error: `There is no person ${missing[0]} in the tree.` });
      mayStillOffer(db, who);
      if (Number(req.headers['content-length']) > MAX_OFFER_BYTES) return json(res, 413, { error: `The photo is larger than ${MAX_OFFER_BYTES / 1048576} MB.` });
      const up = await vfs.store.putStream(req, { maxBytes: MAX_OFFER_BYTES });
      if (!up.size) { vfs.store.dropOrphans(); return json(res, 400, { error: 'The file is empty.' }); }
      try { return json(res, 200, { id: addOffer(db, vfs, who, { name, sha: up.sha, caption: query.get('caption') || '', date: query.get('date') || '', people }) }); }
      catch (e) { vfs.store.dropOrphans(); throw e; }
    }
    if (m === 'POST' && parts.length === 2) {
      if (!helps) return json(res, 403, { error: 'Only contributors and admins can add photos.' });
      const b = (await readJson(req)) || {};
      if (!b.add) { mailLater(db, declineOffer(db, vfs, who, parts[1], { answer: b.answer })); return json(res, 200, { ok: true }); }
      const o = openOffers(db).find((x) => x.id === Number(parts[1])), sha = o && vfs.meta(o.path)?.sha256;
      const cameraDate = sha && /\.jpe?g$/i.test(o.name) ? exif(vfs.store.get(sha))?.taken || null : null;
      const r = acceptOffer(db, vfs, who, parts[1], { caption: b.caption, date: b.date, people: b.people, cameraDate });
      svc.invalidate();
      mailLater(db, r.notice);
      return json(res, 200, { entry: r.entry });
    }
    return null;
  }
  return async function mediaApi(req, res, query, who, parts = ['media']) {
    if (parts[0] === 'offers') return offersApi(req, res, query, who, parts);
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
    // a picture the research keeps: whether it is shown among the photos is all there is to change
    if (fromResearch(id)) {
      if (m !== 'PATCH' || !mayCorrectMedia(who)) return json(res, 403, { error: 'Only contributors and admins can change a file.' });
      const b = (await readJson(req)) || {};
      if (typeof b.photograph !== 'boolean') return json(res, 400, { error: 'A picture from the research belongs to its finding: only whether it is shown among the photos can be changed.' });
      const changes = photographChanges(vfs, id, b.photograph);
      if (!changes.length) return json(res, 404, { error: 'The research has no such picture.' });
      applyChanges(db, changes, { actor: who.actor, action: b.photograph ? 'research.photo.add' : 'research.photo.remove' });
      svc.invalidate();
      return json(res, 200, { photograph: b.photograph });
    }
    const current = readTree(db, (ed) => mediaEntry(ed, id));
    if (!current) return json(res, 404, { error: 'That file is not on the tree.' });
    if (m === 'PATCH') {
      if (!mayCorrectMedia(who)) return json(res, 403, { error: 'Only contributors and admins can change a file.' });
      const b = (await readJson(req)) || {};
      const change = Object.fromEntries(['caption', 'date', 'people'].filter((k) => k in b).map((k) => [k, b[k]]));
      const r = changeTree(db, who.actor, (ed) => updateMedia(ed, id, change));
      svc.invalidate();
      return json(res, 200, r);
    }
    if (m === 'DELETE') {
      if (!mayRemoveMedia(current, who)) return json(res, 403, { error: 'Only whoever added this file, or an admin, can remove it.' });
      const r = changeTree(db, who.actor, (ed) => removeMedia(ed, vfs, id));
      svc.invalidate();
      return json(res, 200, r);
    }
    return null;
  };
}
