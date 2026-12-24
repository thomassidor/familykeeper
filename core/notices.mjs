// What someone in the family has said to somebody else on the site: an answer to their memory or comment, a
// comment on a photo they added or wrote about, a question asked to them ("Do you know who this is?"), and the
// answer to a change they suggested. Each is a row in `notices`, for one user, shown under "For you" on What's
// new until it is seen, and sent by e-mail to those who asked for that (users.notify).
//
//   notify(db, userId, { kind, from, subjectKind, subject, label, text })   -> id, or null (yourself, a user turned off)
//   noticesFor(db, userId, { limit })     newest first; one about a memory or comment that was removed is left out
//   unseen(db, userId)                    how many
//   markSeen(db, userId)
//   aboutComment(db, who, row, opts)      the notices a new memory or comment gives (server/memories-api.mjs)
//   ask(db, who, { to, photo | person, text, label })
//   mailNotice(db, id, send)              the e-mail for one, when it is wanted
//
// kind: reply, comment, ask, answer (a suggestion was followed) or kept (it was not), photo-added or photo-kept (a photo they sent)

import { bad } from './tree-edit.mjs';
import { mailSettings, sendMail } from './smtp.mjs';
import { mailWords } from './mail-words.mjs';

const now = () => new Date().toISOString();
const userOf = (actor) => Number(/^user:(\d+)$/.exec(actor || '')?.[1]) || null;
const MAX_TEXT = 1000, MAX_ASKS_A_DAY = 30;

export function notify(db, userId, { kind, from, subjectKind, subject, label = null, text = null, memory = null }) {
  const id = Number(userId);
  if (!id || userOf(from.actor) === id) return null;
  if (!db.raw.prepare('SELECT 1 FROM users WHERE id = ? AND disabled_at IS NULL').get(id)) return null;
  return Number(db.raw.prepare('INSERT INTO notices (user_id, at, kind, subject_kind, subject, label, from_actor, from_name, text, memory_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, now(), kind, subjectKind, String(subject), label, from.actor, from.name || null, text == null ? null : String(text).slice(0, MAX_TEXT), memory).lastInsertRowid);
}

export const noticesFor = (db, userId, { limit = 30 } = {}) => db.raw.prepare(`SELECT n.*, u.name user_name, m.body memory_body FROM notices n
    LEFT JOIN users u ON n.from_actor = 'user:' || u.id LEFT JOIN memories m ON m.id = n.memory_id
    WHERE n.user_id = ? AND (n.memory_id IS NULL OR m.deleted_at IS NULL) ORDER BY n.id DESC LIMIT ?`).all(Number(userId), limit)
  .map((n) => ({ id: n.id, at: n.at, kind: n.kind, about: n.subject_kind, subject: n.subject, label: n.label, from: n.user_name || n.from_name || 'Someone', text: n.memory_id ? n.memory_body : n.text, seen: Boolean(n.seen_at) }));
export const unseen = (db, userId) => db.raw.prepare('SELECT COUNT(*) n FROM notices n LEFT JOIN memories m ON m.id = n.memory_id WHERE n.user_id = ? AND n.seen_at IS NULL AND (n.memory_id IS NULL OR m.deleted_at IS NULL)').get(Number(userId)).n;
export const markSeen = (db, userId) => db.raw.prepare('UPDATE notices SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL').run(now(), Number(userId)).changes;

/**
 * Who hears about a new memory or comment (`row` of `memories`): everybody in the conversation it answers; for a photo
 * also whoever added it (`addedBy`, an actor) and everybody who wrote about it; and whoever asked its author
 * about this person or photo. One notice each. Returns the notice ids.
 */
export function aboutComment(db, who, row, { label = null, addedBy = null } = {}) {
  const to = new Map();   // user id -> kind; the first reason counts
  const add = (actor, kind) => { const u = userOf(actor); if (u && !to.has(u)) to.set(u, kind); };
  if (row.reply_to) for (const m of db.raw.prepare('SELECT author_actor a FROM memories WHERE (id = ? OR reply_to = ?) AND deleted_at IS NULL ORDER BY id').all(row.reply_to, row.reply_to)) add(m.a, 'reply');
  for (const n of db.raw.prepare("SELECT from_actor a FROM notices WHERE user_id = ? AND kind = 'ask' AND subject_kind = ? AND subject = ?").all(userOf(who.actor) || 0, row.subject_kind, row.subject)) add(n.a, 'reply');
  if (row.subject_kind === 'photo') {
    add(addedBy, 'comment');
    for (const m of db.raw.prepare("SELECT DISTINCT author_actor a FROM memories WHERE subject_kind = 'photo' AND subject = ? AND deleted_at IS NULL").all(row.subject)) add(m.a, 'comment');
  }
  return [...to].map(([u, kind]) => notify(db, u, { kind, from: who, subjectKind: row.subject_kind, subject: row.subject, label, text: row.body, memory: row.id })).filter(Boolean);
}

/** Ask someone in the family about a photo or a person. */
export function ask(db, who, { to, kind, subject, text, label = null }) {
  const body = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!body) throw bad('Write a question first.');
  if (body.length > MAX_TEXT) throw bad(`Keep it under ${MAX_TEXT} characters.`);
  const user = db.raw.prepare('SELECT id, name FROM users WHERE id = ? AND disabled_at IS NULL').get(Number(to));
  if (!user) throw bad('Choose who to ask.', 404);
  if (user.id === userOf(who.actor)) throw bad('That is you.');
  const mine = db.raw.prepare("SELECT COUNT(*) n FROM notices WHERE kind = 'ask' AND from_actor = ? AND at > ?").get(who.actor, new Date(Date.now() - 864e5).toISOString()).n;
  if (mine >= MAX_ASKS_A_DAY) throw bad('That is many questions for one day. Ask the rest tomorrow.', 429);
  if (db.raw.prepare("SELECT 1 FROM notices WHERE kind = 'ask' AND from_actor = ? AND user_id = ? AND subject_kind = ? AND subject = ? AND seen_at IS NULL").get(who.actor, user.id, kind, String(subject))) {
    throw bad(`You asked ${user.name} about this already, and they have not seen it yet.`, 409);
  }
  const id = notify(db, user.id, { kind: 'ask', from: who, subjectKind: kind, subject, label, text: body });
  db.audit(who.actor, 'ask.send', 'user', String(user.id), { name: user.name, kind, subject: String(subject), label });
  return { id, name: user.name };
}

/** Send one notice by e-mail when mail is set up and its user wants that. Returns whether it was sent. */
export async function mailNotice(db, id, send = sendMail) {
  const mail = mailSettings(db);
  const n = mail && db.raw.prepare('SELECT n.*, u.name to_name, u.email, u.language FROM notices n JOIN users u ON u.id = n.user_id WHERE n.id = ? AND u.notify = 1 AND u.email IS NOT NULL AND u.disabled_at IS NULL').get(Number(id));
  if (!n) return false;
  const W = mailWords(n.language || db.setting('site.locale'));
  const url = (db.setting('site.url') || '').replace(/\/$/, '');
  const from = n.from_name || W.someone, title = db.setting('site.title') || W.familyTree;
  const lines = [W.hello(n.to_name), '', `${W.notice[n.kind](from, n.label)}:`, '', ...String(n.text || '').split('\n').map((l) => `  ${l}`)];
  if (url && n.kind !== 'photo-kept') lines.push('', W.seeIt(`${url}/#/${n.subject_kind}/${encodeURIComponent(n.subject)}`));
  lines.push('', '--', W.why(url));
  await send({ ...mail, to: n.email, subject: W.notice[n.kind](from, n.label), text: lines.join('\n'), fromName: title });
  return true;
}
