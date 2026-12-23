// What people said about a face in a photo: it is this person, it is not this person, or they don't know. A new look
// by the AI makes new boxes, so an answer belongs to a place in a photo, not to a tag: it counts for any box
// that covers the same face.
//
//   recordAnswer(db, tag, { answer: 'yes' | 'no' | 'unknown', person, actor, name })
//   takeBack(db, tag, actor)        their last answer about it, taken away; returns it
//   answersFor(db, key)              the answers of a photo
//   aboutFace(answers, box)          those about one face
//   forgetNo(db, key, box, person)   somebody named them there after all, or undid the no

const now = () => new Date().toISOString();

/** How much two boxes ({ x, y, w, h } as fractions) cover each other: 0 to 1. */
export function overlap(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return i / (a.w * a.h + b.w * b.h - i || 1);
}
export const sameFace = (a, b) => a?.x != null && b?.x != null && overlap(a, b) > 0.3;

/** One answer each: a new one by the same person about the same face replaces the last, but every no is kept. */
export function recordAnswer(db, tag, { answer, person = null, actor, name = null }) {
  if (tag?.x == null) return;
  for (const a of aboutFace(answersFor(db, tag.media_key), tag)) {
    if (a.actor === actor && (answer === 'no' ? a.person === person : a.answer !== 'no' || a.person === person)) db.raw.prepare('DELETE FROM face_answers WHERE id = ?').run(a.id);
  }
  db.raw.prepare('INSERT INTO face_answers (media_key, x, y, w, h, answer, person_id, actor, name, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tag.media_key, tag.x, tag.y, tag.w, tag.h, answer, answer === 'unknown' ? null : person, actor, name, now());
}
export function takeBack(db, tag, actor) {
  const last = aboutFace(answersFor(db, tag.media_key), tag).filter((a) => a.actor === actor).pop() || null;
  if (last) db.raw.prepare('DELETE FROM face_answers WHERE id = ?').run(last.id);
  return last;
}
const view = (r) => ({ id: r.id, key: r.media_key, x: r.x, y: r.y, w: r.w, h: r.h, answer: r.answer, person: r.person_id, actor: r.actor, name: r.name, at: r.at });
export const answersFor = (db, key) => db.raw.prepare('SELECT * FROM face_answers WHERE media_key = ? ORDER BY id').all(key).map(view);
/** Every answer, by photo. */
export function allAnswers(db) {
  const m = new Map();
  for (const r of db.raw.prepare('SELECT * FROM face_answers ORDER BY id').all()) (m.get(r.media_key) || m.set(r.media_key, []).get(r.media_key)).push(view(r));
  return m;
}
export const aboutFace = (answers, box) => answers.filter((a) => sameFace(a, box));
/** The people who are not on this face, as somebody said so. */
export const notThem = (answers, box) => new Set(aboutFace(answers, box).filter((a) => a.answer === 'no').map((a) => a.person));
export function forgetNo(db, key, box, person) {
  for (const a of aboutFace(answersFor(db, key), box)) if (a.answer === 'no' && a.person === person) db.raw.prepare('DELETE FROM face_answers WHERE id = ?').run(a.id);
}
