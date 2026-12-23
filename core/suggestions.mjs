// "Something wrong?": what someone who reads the site says should be different about a person or a photo.
// Everyone signed in writes them; they wait on To do until a contributor or an admin has dealt with them
// (`done`) or left things as they are (`declined`), with a few words back if they like, which the writer sees
// under "For you" (core/notices.mjs). Nothing in the tree changes by itself.
//
//   addSuggestion(db, who, { kind: 'person' | 'photo', subject, body, label })   -> id
//   openSuggestions(db)          oldest first
//   answerSuggestion(db, who, id, { status: 'done' | 'declined', answer })   -> the notice for the writer, or null

import { bad } from './tree-edit.mjs';
import { notify } from './notices.mjs';

const MAX = 3000, MAX_OPEN = 50;
const now = () => new Date().toISOString();

export function addSuggestion(db, who, { kind, subject, body, label = null }) {
  if (!['person', 'photo'].includes(kind) || !subject) throw bad('Say who or which photo it is about.');
  const text = String(body ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw bad('Write what is wrong, or missing.');
  if (text.length > MAX) throw bad(`Keep it under ${MAX} characters.`);
  if (db.raw.prepare("SELECT COUNT(*) n FROM suggestions WHERE author_actor = ? AND status = 'open'").get(who.actor).n >= MAX_OPEN) throw bad('Many of your suggestions still wait for an answer. Send more when they have been looked at.', 429);
  const id = Number(db.raw.prepare("INSERT INTO suggestions (subject_kind, subject, label, body, author_actor, author_name, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')")
    .run(kind, String(subject), label, text, who.actor, who.name || null, now()).lastInsertRowid);
  db.audit(who.actor, 'suggestion.add', 'suggestion', String(id), { kind, subject: String(subject), label, body: text });
  return id;
}

export const openSuggestions = (db) => db.raw.prepare(`SELECT s.*, u.name user_name FROM suggestions s LEFT JOIN users u ON s.author_actor = 'user:' || u.id
    WHERE s.status = 'open' ORDER BY s.id`).all()
  .map((s) => ({ id: s.id, kind: s.subject_kind, subject: s.subject, label: s.label, body: s.body, author: s.user_name || s.author_name || 'Someone', at: s.created_at }));
export const openCount = (db) => db.raw.prepare("SELECT COUNT(*) n FROM suggestions WHERE status = 'open'").get().n;

export function answerSuggestion(db, who, id, { status, answer = '' }) {
  if (!['done', 'declined'].includes(status)) throw bad('Say whether it is done or left as it is.');
  const s = db.raw.prepare('SELECT * FROM suggestions WHERE id = ?').get(Number(id));
  if (!s) throw bad('There is no such suggestion.', 404);
  if (s.status !== 'open') throw bad('Someone has answered this one already.', 409);
  const text = String(answer ?? '').trim().slice(0, MAX) || null;
  db.raw.prepare('UPDATE suggestions SET status = ?, answer = ?, answered_by = ?, answered_at = ? WHERE id = ?').run(status, text, who.actor, now(), s.id);
  db.audit(who.actor, 'suggestion.answer', 'suggestion', String(s.id), { kind: s.subject_kind, subject: s.subject, label: s.label, body: s.body, status, answer: text });
  const writer = /^user:(\d+)$/.exec(s.author_actor)?.[1];
  return writer ? notify(db, writer, { kind: status === 'done' ? 'answer' : 'kept', from: who, subjectKind: s.subject_kind, subject: s.subject, label: s.label, text: text || s.body }) : null;
}
