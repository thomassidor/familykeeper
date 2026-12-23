// Photos a viewer sends: they wait outside the tree until a contributor or an admin puts them on it, or leaves
// them out. The file is kept under media/waiting/ (served to its sender and to those who decide, never built into a
// site); accepted, it becomes an ordinary upload (core/media-edit.mjs) in the sender's name.
//
//   addOffer(db, vfs, who, { name, sha, caption, date, people })   -> id
//   openOffers(db, { actor })     oldest first; actor: only theirs
//   acceptOffer(db, vfs, who, id, { caption, date, people, cameraDate })   -> { entry, notice }
//   declineOffer(db, vfs, who, id, { answer })                     -> notice; the file goes to media/removed/
//   mayStillOffer(db, who)        throws when many of theirs wait already

import { bad } from './tree-edit.mjs';
import { changeTree } from './tree-store.mjs';
import { addMedia, uploadPath } from './media-edit.mjs';
import { notify } from './notices.mjs';

export const MAX_OFFER_BYTES = 40 * 1048576;
const MAX_OPEN = 60;
const now = () => new Date().toISOString();
const row = (db, id) => {
  const o = db.raw.prepare('SELECT * FROM offers WHERE id = ?').get(Number(id));
  if (!o) throw bad('There is no such photo waiting.', 404);
  if (o.status !== 'open') throw bad('Someone has answered this one already.', 409);
  return o;
};

export function mayStillOffer(db, who) {
  if (db.raw.prepare("SELECT COUNT(*) n FROM offers WHERE author_actor = ? AND status = 'open'").get(who.actor).n >= MAX_OPEN) throw bad('Many of your photos still wait for an answer. Send more once they have been looked at.', 429);
}

export function addOffer(db, vfs, who, { name, sha, caption = '', date = '', people = [] }) {
  const path = uploadPath(name, sha).replace('media/uploads/', 'media/waiting/');
  if (vfs.exists(uploadPath(name, sha)) || vfs.exists(path)) throw bad('That photo is on the site already, or waiting.', 409);
  vfs.link(path, sha);
  const id = Number(db.raw.prepare(`INSERT INTO offers (path, name, caption, date, people, author_actor, author_name, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`)
    .run(path, name, String(caption).trim().slice(0, 2000) || null, String(date).trim().slice(0, 100) || null, JSON.stringify(people), who.actor, who.name || null, now()).lastInsertRowid);
  db.audit(who.actor, 'offer.add', 'offer', String(id), { title: caption || name });
  return id;
}

export const openOffers = (db, { actor = null } = {}) => db.raw.prepare(`SELECT o.*, u.name user_name FROM offers o LEFT JOIN users u ON o.author_actor = 'user:' || u.id
    WHERE o.status = 'open' ${actor ? 'AND o.author_actor = ?' : ''} ORDER BY o.id`).all(...(actor ? [actor] : []))
  .map((o) => ({ id: o.id, path: o.path, name: o.name, caption: o.caption || '', date: o.date || '', people: JSON.parse(o.people || '[]'), author: o.user_name || o.author_name || 'Someone', at: o.created_at }));
export const offerCount = (db) => db.raw.prepare("SELECT COUNT(*) n FROM offers WHERE status = 'open'").get().n;
/** Who sent the waiting file `path`, or null. */
export const offeredBy = (db, path) => db.raw.prepare("SELECT author_actor a FROM offers WHERE path = ? AND status = 'open'").get(path)?.a || null;

const answered = (db, who, o, status, answer = null) => db.raw.prepare('UPDATE offers SET status = ?, answer = ?, answered_by = ?, answered_at = ? WHERE id = ?').run(status, answer, who.actor, now(), o.id);
const writer = (o) => /^user:(\d+)$/.exec(o.author_actor)?.[1];

export function acceptOffer(db, vfs, who, id, { caption, date, people, cameraDate = null } = {}) {
  const o = row(db, id), sha = vfs.meta(o.path)?.sha256;
  if (!sha) throw bad('The file is gone.', 404);
  const path = uploadPath(o.name, sha);
  let entry, notice;
  changeTree(db, who.actor, (ed) => {
    vfs.link(path, sha);
    entry = addMedia(ed, path, { name: o.name, kind: 'photo', caption: caption ?? o.caption ?? '', date: date ?? o.date ?? '', cameraDate,
      by: o.author_name, actor: o.author_actor }, people ?? JSON.parse(o.people || '[]').filter((x) => ed.person(x)));
    vfs.remove(o.path);
    answered(db, who, o, 'added');
    notice = writer(o) ? notify(db, writer(o), { kind: 'photo-added', from: who, subjectKind: 'photo', subject: path, label: entry.title }) : null;
  });
  return { entry, notice };
}

export function declineOffer(db, vfs, who, id, { answer = '' } = {}) {
  const o = row(db, id), sha = vfs.meta(o.path)?.sha256, text = String(answer ?? '').trim().slice(0, 1000) || null;
  db.raw.exec('BEGIN');
  try {
    if (sha) vfs.link(o.path.replace('media/waiting/', 'media/removed/waiting/'), sha);
    vfs.remove(o.path);
    answered(db, who, o, 'declined', text);
    db.audit(who.actor, 'offer.decline', 'offer', String(o.id), { title: o.caption || o.name, author: o.author_name, answer: text });
    const n = writer(o) ? notify(db, writer(o), { kind: 'photo-kept', from: who, subjectKind: 'photo', subject: o.path, label: o.caption || o.name, text }) : null;
    db.raw.exec('COMMIT');
    return n;
  } catch (e) { db.raw.exec('ROLLBACK'); throw e; }
}
