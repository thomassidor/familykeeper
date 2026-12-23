// What people say to each other on the site: suggestions, questions and what is there for you.
//
//   GET    /api/notices                 { items }                 what is for the signed-in user
//   POST   /api/notices                                           all of it seen
//   GET    /api/ask                     { people: [{ id, name }] }   who can be asked
//   POST   /api/ask         { to, person | photo, text }          ask someone in the family
//   POST   /api/suggestions { person | photo, body }              everyone signed in
//   GET    /api/suggestions             { items }                 the open ones: contributors and admins
//   PATCH  /api/suggestions/<id> { status: done | declined, answer? }   contributors and admins

import { noticesFor, markSeen, ask, mailNotice } from '../core/notices.mjs';
import { addSuggestion, openSuggestions, answerSuggestion } from '../core/suggestions.mjs';

/** Send the e-mails of new notices, without keeping the answer waiting. */
export function mailLater(db, ids, log = (e) => console.warn(`e-mail: ${e.message}`)) {
  for (const id of [].concat(ids).filter(Boolean)) mailNotice(db, id).catch(log);
}

export function createTalkApi({ svc, auth, json, readJson, livePerson }) {
  /** Who or what a request is about: { kind, subject, label }, or null when it is not on the site. */
  const about = (b) => {
    if (b.person) { const id = livePerson(String(b.person)); return id ? { kind: 'person', subject: id, label: svc.catalog.life(id).name } : null; }
    const ph = b.photo ? svc.catalog.get(String(b.photo)) : null;
    return ph ? { kind: 'photo', subject: ph.key, label: ph.title } : null;
  };
  return async function talkApi(req, res, parts, who) {
    const m = req.method, db = svc.db;
    if (!who.userId || who.guest) return json(res, 403, { error: 'A guest cannot write here.' });
    if (parts[0] === 'notices') {
      if (m === 'GET') return json(res, 200, { items: noticesFor(db, who.userId) });
      if (m === 'POST') return json(res, 200, { seen: markSeen(db, who.userId) });
      return null;
    }
    if (parts[0] === 'ask') {
      if (m === 'GET') return json(res, 200, { people: auth.listUsers().filter((u) => !u.disabledAt && u.id !== who.userId).map((u) => ({ id: u.id, name: u.name })) });
      if (m !== 'POST') return null;
      const b = (await readJson(req)) || {}, x = about(b);
      if (!x) return json(res, 404, { error: 'That person or photo is not on the site.' });
      const r = ask(db, who, { ...x, to: b.to, text: b.text });
      mailLater(db, r.id);
      return json(res, 200, { name: r.name });
    }
    if (m === 'POST' && parts.length === 1) {
      const b = (await readJson(req)) || {}, x = about(b);
      if (!x) return json(res, 404, { error: 'That person or photo is not on the site.' });
      return json(res, 200, { id: addSuggestion(db, who, { ...x, body: b.body }) });
    }
    if (who.role === 'viewer') return json(res, 403, { error: 'Only contributors and admins can answer suggestions.' });
    if (m === 'GET' && parts.length === 1) return json(res, 200, { items: openSuggestions(db) });
    if (m === 'PATCH' && parts.length === 2) {
      mailLater(db, answerSuggestion(db, who, parts[1], (await readJson(req)) || {}));
      return json(res, 200, { ok: true });
    }
    return null;
  };
}
