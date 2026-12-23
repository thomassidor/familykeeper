// Memories about a person and comments on a photo (core/memories.mjs). Everyone signed in:
//
//   GET    /api/memories?person=<id> | ?photo=<media key>   { items, canWrite }
//   POST   /api/memories   { person | photo, body, replyTo? }   replyTo: the id of the one it answers
//   PUT    /api/memories/voice?person=|photo=&seconds=&replyTo=   told by voice: the recording as the body
//                                                           (words with it are added with PATCH: an address is no place for them)
//   GET    /api/memories/search?q=<words>                   { items }: with the name of who or what each is about
//   PATCH  /api/memories/<id>   { body }                    the author, or an admin
//   DELETE /api/memories/<id>                               the author, or an admin (it can be undone)
//
// A person merged into another (Duplicates) keeps their memories: they show on the person kept.

import { aboutComment } from '../core/notices.mjs';
import { mailLater } from './talk-api.mjs';
import { VOICE_TYPES, audioShown, memoriesFor, searchMemories, shownMemory, addMemory, editMemory, removeMemory, memoryRow } from '../core/memories.mjs';

const MAX_VOICE = 50 * 1048576;

export function createMemoriesApi({ svc, json, readJson }) {
  const label = (kind, subject) => (kind === 'person' ? svc.catalog.life(subject)?.name || subject : svc.catalog.get(subject)?.title || subject);
  // the ids merged into `id`, following chains (a merged into b, b into id)
  const aliasesOf = (id) => {
    const merged = svc.catalog.merged();
    const out = [id];
    for (let grew = true; grew;) {
      grew = false;
      for (const [from, to] of Object.entries(merged)) if (out.includes(to) && !out.includes(from)) { out.push(from); grew = true; }
    }
    return out;
  };
  return async function memoriesApi(req, res, parts, query, who) {
    const m = req.method, db = svc.db;
    if (parts.length === 1 && m === 'GET') {
      const person = query.get('person'), photo = query.get('photo');
      if (!person && !photo) return json(res, 400, { error: 'Say whose memories: ?person=<id> or ?photo=<key>.' });
      const rows = person ? memoriesFor(db, 'person', aliasesOf(person)) : memoriesFor(db, 'photo', [photo]);
      return json(res, 200, { items: rows.map((r) => shownMemory(db, r, who)), canWrite: !who.guest });
    }
    if (parts[1] === 'search' && m === 'GET') {
      const items = searchMemories(db, query.get('q')).map((r) => {
        let subject = r.subject;
        const merged = svc.catalog.merged();
        if (r.subject_kind === 'person') for (let i = 0; i < 50 && merged[subject]; i++) subject = merged[subject];
        return { ...shownMemory(db, { ...r, subject }, who), label: label(r.subject_kind, subject), there: Boolean(r.subject_kind === 'person' ? svc.catalog.life(subject) : svc.catalog.get(subject)) };
      }).filter((x) => x.there);
      return json(res, 200, { items });
    }
    const voice = parts.length === 2 && parts[1] === 'voice' && m === 'PUT';
    if ((parts.length === 1 && m === 'POST') || voice) {
      const b = voice ? Object.fromEntries(query) : (await readJson(req)) || {};
      const kind = b.person ? 'person' : b.photo ? 'photo' : null;
      const subject = String(b.person || b.photo || '');
      if (!kind) return json(res, 400, { error: 'Say who or which photo it is about.' });
      if (kind === 'person' && !svc.catalog.life(subject)) return json(res, 404, { error: `There is no person ${subject} in the tree.` });
      if (kind === 'photo' && !svc.catalog.get(subject)) return json(res, 404, { error: 'There is no such photo.' });
      let told = {};
      if (voice) {
        const ext = VOICE_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
        if (!ext) return json(res, 415, { error: 'That is not a sound file the site takes (webm, m4a, mp3, ogg or wav).' });
        if (Number(req.headers['content-length']) > MAX_VOICE) return json(res, 413, { error: `The recording is larger than ${MAX_VOICE / 1048576} MB.` });
        const up = await svc.vfs.store.putStream(req, { maxBytes: MAX_VOICE });
        if (!up.size) { svc.vfs.store.dropOrphans(); return json(res, 400, { error: 'The recording is empty.' }); }
        const audio = `media/voice/${new Date().getUTCFullYear()}-${up.sha.slice(0, 24)}.${ext}`;
        svc.vfs.link(audio, up.sha);
        told = { audio, seconds: Math.min(86400, Math.max(0, Math.round(Number(b.seconds) || 0))) || null };
      }
      let id;
      try { id = addMemory(db, who, { kind, subject, body: voice ? '' : b.body, label: label(kind, subject), replyTo: b.replyTo ?? null, ...told }); }
      catch (e) { if (told.audio && !audioShown(db, told.audio, 'admin')) svc.vfs.remove(told.audio); throw e; }
      const row = memoryRow(db, id);
      mailLater(db, aboutComment(db, who, row, { label: label(kind, subject), addedBy: kind === 'photo' ? svc.catalog.get(subject).uploadedByActor : null }));
      return json(res, 200, { item: shownMemory(db, row, who) });
    }
    if (parts.length === 2) {
      const r = memoryRow(db, parts[1]);
      if (!r || r.deleted_at) return json(res, 404, { error: 'That memory is not there any more.' });
      if (m === 'PATCH') {
        const b = (await readJson(req)) || {};
        editMemory(db, who, r.id, b.body, { label: label(r.subject_kind, r.subject) });
        return json(res, 200, { item: shownMemory(db, memoryRow(db, r.id), who) });
      }
      if (m === 'DELETE') {
        removeMemory(db, who, r.id, { label: label(r.subject_kind, r.subject) });
        return json(res, 200, { ok: true });
      }
    }
    return null;
  };
}
