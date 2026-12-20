// Memories about a person and comments on a photo. Everyone signed in writes them (viewers too; with
// a shared code they give their name). The author changes or removes their own; admins any. Removing
// keeps the row (deleted_at), so it can be undone from the change log.
//
//   memoriesFor(db, kind, subjects)        the live ones, oldest first
//   recentMemories(db, { since, limit })   newest first, for "What's new"
//   addMemory(db, who, { kind, subject, body, name, label }, opts)   -> id
//   editMemory(db, who, id, body, opts) / removeMemory(db, who, id, opts) / restoreMemory(db, id, actor, opts)
//   mayChangeMemory(row, who)
//
// Audit: memory.add / memory.edit / memory.delete / memory.restore, entity 'memory', with the subject,
// its label (a name or a photo title) and the text, so the change log can show and undo it.

import { bad } from './tree-edit.mjs';

export const MAX_MEMORY = 5000;
const KINDS = new Set(['person', 'photo']);
const now = () => new Date().toISOString();
const cleanBody = (body) => {
  const b = String(body ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!b) throw bad('Write something first.');
  if (b.length > MAX_MEMORY) throw bad(`Keep it under ${MAX_MEMORY} characters.`);
  return b;
};

export const memoryRow = (db, id) => db.raw.prepare('SELECT * FROM memories WHERE id = ?').get(Number(id)) || null;

/** The author's name for showing: the name given with a shared code, or the user's name now. */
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
    at: r.created_at, edited: r.updated_at || null, mine: Boolean(who && !who.shared && r.author_actor === who.actor),
    canChange: mayChangeMemory(r, who),
  };
}

/** The author (a personal sign-in, not a shared code: those are many people) or an admin. */
export const mayChangeMemory = (r, who) => Boolean(who && (who.role === 'admin' || (!who.shared && r.author_actor === who.actor)));

export function memoriesFor(db, kind, subjects) {
  const list = [...new Set([].concat(subjects).filter(Boolean).map(String))];
  if (!list.length) return [];
  return db.raw.prepare(`SELECT * FROM memories WHERE subject_kind = ? AND deleted_at IS NULL AND subject IN (${list.map(() => '?').join(',')}) ORDER BY created_at, id`).all(kind, ...list);
}

export function recentMemories(db, { since = null, limit = 50 } = {}) {
  return since
    ? db.raw.prepare('SELECT * FROM memories WHERE deleted_at IS NULL AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT ?').all(since, limit)
    : db.raw.prepare('SELECT * FROM memories WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?').all(limit);
}

/** Counts of live memories per subject of one kind: Map(subject -> n). */
export function memoryCounts(db, kind) {
  return new Map(db.raw.prepare('SELECT subject, COUNT(*) n FROM memories WHERE subject_kind = ? AND deleted_at IS NULL GROUP BY subject').all(kind).map((r) => [r.subject, r.n]));
}

export function addMemory(db, who, { kind, subject, body, name = null, label = null }, opts = {}) {
  if (!KINDS.has(kind)) throw bad('A memory is about a person or a photo.');
  if (!subject) throw bad('Say who or which photo it is about.');
  const text = cleanBody(body);
  let author = who.shared ? String(name || '').trim().slice(0, 80) : who.name || null;
  if (who.shared && !author) throw bad('Give your name, so the family knows who wrote it.');
  const at = now();
  const id = Number(db.raw.prepare('INSERT INTO memories (subject_kind, subject, body, author_actor, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(kind, String(subject), text, who.actor, author, at).lastInsertRowid);
  db.audit(who.actor, 'memory.add', 'memory', String(id), { kind, subject: String(subject), label, body: text, author, ...(opts.reverts ? { reverts: opts.reverts } : {}) });
  return id;
}

export function editMemory(db, who, id, body, { label = null, reverts = null } = {}) {
  const r = memoryRow(db, id);
  if (!r || r.deleted_at) throw bad('That memory is not there any more.', 404);
  if (!reverts && !mayChangeMemory(r, who)) throw bad('Only the person who wrote it, or an admin, can change it.', 403);
  const text = cleanBody(body);
  if (text === r.body) return false;
  db.raw.prepare('UPDATE memories SET body = ?, updated_at = ? WHERE id = ?').run(text, now(), r.id);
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

export function restoreMemory(db, id, actor, { reverts = null } = {}) {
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
