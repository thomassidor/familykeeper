// Memories about a person and comments on a photo (core/memories.mjs). Everyone signed in:
//
//   GET    /api/memories?person=<id> | ?photo=<media key>   { items, canWrite, needName }
//   POST   /api/memories   { person | photo, body, name? }  name: when signed in with a shared code
//   PATCH  /api/memories/<id>   { body }                    the author, or an admin
//   DELETE /api/memories/<id>                               the author, or an admin (it can be undone)
//
// A person merged into another (Duplicates) keeps their memories: they show on the person kept.

import { memoriesFor, shownMemory, addMemory, editMemory, removeMemory, memoryRow } from '../core/memories.mjs';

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
      return json(res, 200, { items: rows.map((r) => shownMemory(db, r, who)), canWrite: true, needName: Boolean(who.shared) });
    }
    if (parts.length === 1 && m === 'POST') {
      const b = (await readJson(req)) || {};
      const kind = b.person ? 'person' : b.photo ? 'photo' : null;
      const subject = String(b.person || b.photo || '');
      if (!kind) return json(res, 400, { error: 'Say who or which photo it is about.' });
      if (kind === 'person' && !svc.catalog.life(subject)) return json(res, 404, { error: `There is no person ${subject} in the tree.` });
      if (kind === 'photo' && !svc.catalog.get(subject)) return json(res, 404, { error: 'There is no such photo.' });
      const id = addMemory(db, who, { kind, subject, body: b.body, name: b.name, label: label(kind, subject) });
      return json(res, 200, { item: shownMemory(db, memoryRow(db, id), who) });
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
