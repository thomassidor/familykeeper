// Memories about a person and comments on a photo. Everyone signed in writes them (viewers too). The
// author changes or removes their own; admins any. Removing
// keeps the row (deleted_at), so it can be undone from the change log.
//
//   memoriesFor(db, kind, subjects)        the live ones, oldest first
//   addMemory(db, who, { kind, subject, body, label, audio, seconds }, opts)   -> id; audio: the path of a recording,
//                                          and then the text may be empty
//   editMemory(db, who, id, body, opts) / removeMemory(db, who, id, opts)
//
// Audit: memory.add / memory.edit / memory.delete / memory.restore, entity 'memory', with the subject,
// its label (a name or a photo title) and the text, so the change log can show and undo it.

import { bad } from './tree-edit.mjs';
import { fold } from './text.mjs';

const MAX_MEMORY = 5000;
/** The kinds of recording a browser makes, or a phone sends. */
export const VOICE_TYPES = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'm4a', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav' };
const KINDS = new Set(['person', 'photo']);
const now = () => new Date().toISOString();
const cleanBody = (body, { optional = false } = {}) => {
  const b = String(body ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!b && !optional) throw bad('Write something first.');
  if (b.length > MAX_MEMORY) throw bad(`Keep it under ${MAX_MEMORY} characters.`);
  return b;
};

export const memoryRow = (db, id) => db.raw.prepare('SELECT * FROM memories WHERE id = ?').get(Number(id)) || null;

/** The author's name for showing: the user's name now, or the name kept with it (older memories
 *  written with a shared code had the writer's name typed in). */
function authorOf(db, r) {
  if (r.author_actor.startsWith('user:')) {
    const u = db.raw.prepare('SELECT name FROM users WHERE id = ?').get(Number(r.author_actor.slice(5)));
    return u?.name || r.author_name || 'Someone';
  }
  return r.author_name || 'Someone';
}

export function shownMemory(db, r, who = null) {
  return {
    id: r.id, kind: r.subject_kind, subject: r.subject, body: r.body, author: authorOf(db, r),
    at: r.created_at, edited: r.updated_at || null, mine: Boolean(who && r.author_actor === who.actor),
    canChange: mayChangeMemory(r, who), replyTo: r.reply_to || null,
    ...(r.audio ? { audio: r.audio, seconds: r.audio_seconds || null } : {}),
  };
}

/** May this recording be played: is it of a memory that is shown? An admin may play a removed one, to decide on putting it back. */
export const audioShown = (db, path, role) => Boolean(db.raw.prepare(`SELECT 1 FROM memories WHERE audio = ? ${role === 'admin' ? '' : 'AND deleted_at IS NULL'} LIMIT 1`).get(path));

/** The author or an admin. */
const mayChangeMemory = (r, who) => Boolean(who && (who.role === 'admin' || r.author_actor === who.actor));

export function memoriesFor(db, kind, subjects) {
  const list = [...new Set([].concat(subjects).filter(Boolean).map(String))];
  if (!list.length) return [];
  return db.raw.prepare(`SELECT * FROM memories WHERE subject_kind = ? AND deleted_at IS NULL AND subject IN (${list.map(() => '?').join(',')}) ORDER BY created_at, id`).all(kind, ...list);
}

/** The ones with every word of `q` in them (as the site's search compares), newest first. */
export function searchMemories(db, q, { limit = 50 } = {}) {
  const words = fold(String(q || '').slice(0, 200)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length || (words.length === 1 && words[0].length < 2)) return [];
  const out = [];
  for (const r of db.raw.prepare('SELECT * FROM memories WHERE deleted_at IS NULL ORDER BY id DESC').iterate()) {
    const hay = ` ${fold(r.body).replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
    if (words.every((w) => hay.includes(w.length >= 3 ? w : ` ${w}`))) out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

export function addMemory(db, who, { kind, subject, body, label = null, replyTo = null, audio = null, seconds = null }, opts = {}) {
  if (!KINDS.has(kind)) throw bad('A memory is about a person or a photo.');
  if (!subject) throw bad('Say who or which photo it is about.');
  const text = cleanBody(body, { optional: Boolean(audio) });
  // an answer to an answer belongs to the one that started it
  const to = replyTo == null ? null : memoryRow(db, replyTo);
  if (replyTo != null && (!to || to.deleted_at || to.subject_kind !== kind)) throw bad('What you are answering is not there any more.', 404);
  const author = who.name || null;
  const at = now();
  const id = Number(db.raw.prepare('INSERT INTO memories (subject_kind, subject, body, author_actor, author_name, created_at, reply_to, audio, audio_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(kind, String(subject), text, who.actor, author, at, to ? to.reply_to || to.id : null, audio, audio ? seconds : null).lastInsertRowid);
  db.audit(who.actor, 'memory.add', 'memory', String(id), { kind, subject: String(subject), label, body: text, author, ...(audio ? { audio } : {}), ...(to ? { replyTo: to.reply_to || to.id } : {}), ...(opts.reverts ? { reverts: opts.reverts } : {}) });
  return id;
}

export function editMemory(db, who, id, body, { label = null, reverts = null } = {}) {
  const r = memoryRow(db, id);
  if (!r || r.deleted_at) throw bad('That memory is not there any more.', 404);
  if (!reverts && !mayChangeMemory(r, who)) throw bad('Only the person who wrote it, or an admin, can change it.', 403);
  const text = cleanBody(body, { optional: Boolean(r.audio) });
  if (text === r.body) return false;
  // the first words put with a recording are not an edit
  db.raw.prepare('UPDATE memories SET body = ?, updated_at = ? WHERE id = ?').run(text, r.audio && !r.body && !r.updated_at ? null : now(), r.id);
  db.audit(who.actor, 'memory.edit', 'memory', String(r.id), { kind: r.subject_kind, subject: r.subject, label, before: r.body, after: text, author: authorOf(db, r), ...(reverts ? { reverts } : {}) });
  return true;
}

export function removeMemory(db, who, id, { label = null, reverts = null } = {}) {
  const r = memoryRow(db, id);
  if (!r || r.deleted_at) throw bad('That memory was removed already.', 404);
  if (!reverts && !mayChangeMemory(r, who)) throw bad('Only the person who wrote it, or an admin, can remove it.', 403);
  db.raw.prepare('UPDATE memories SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(now(), who.actor, r.id);
  db.audit(who.actor, 'memory.delete', 'memory', String(r.id), { kind: r.subject_kind, subject: r.subject, label, body: r.body, author: authorOf(db, r), ...(reverts ? { reverts } : {}) });
}

function restoreMemory(db, id, actor, { reverts = null } = {}) {
  const r = memoryRow(db, id);
  if (!r) throw bad('That memory is gone.', 404);
  if (!r.deleted_at) throw bad('That memory is shown already.', 409);
  db.raw.prepare('UPDATE memories SET deleted_at = NULL, deleted_by = NULL WHERE id = ?').run(r.id);
  db.audit(actor, 'memory.restore', 'memory', String(r.id), { kind: r.subject_kind, subject: r.subject, body: r.body, author: authorOf(db, r), ...(reverts ? { reverts } : {}) });
}

/** Undo one logged memory change (core/revert.mjs). */
export function undoMemory(db, row, actor, opts, lines) {
  const d = row.detail || {};
  const r = memoryRow(db, row.entity_id);
  if (!r) throw bad('That memory is gone.', 404);
  const who = { actor, role: 'admin' };
  if (row.action === 'memory.add' || row.action === 'memory.restore') {
    if (r.deleted_at) throw bad('That memory was removed already.', 409);
    removeMemory(db, who, r.id, { label: d.label, ...opts });
    lines.push('Removed the memory again.');
  } else if (row.action === 'memory.delete') {
    restoreMemory(db, r.id, actor, opts);
    lines.push('Put the memory back.');
  } else if (row.action === 'memory.edit') {
    if (r.deleted_at) throw bad('That memory was removed since.', 409);
    if (r.body !== d.after) throw bad('That memory was changed again after this change. Undo the later change first.', 409);
    editMemory(db, who, r.id, d.before, { label: d.label, ...opts });
    lines.push('Put the earlier text back.');
  }
}
