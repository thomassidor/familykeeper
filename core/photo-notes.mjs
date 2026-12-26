// What the AI wrote about somebody it sees in a photo: kept on the suggested tag as one line ("likely: the only woman of
// that age, her daughter P3 is younger · looks about 16–25"), told here in parts, so the page can say it in the
// reader's language. P3 is the AI's own word for a person in the case it was given: put back to the name.
//
//   readNote(tag, { refs, tree })      { sure: 'certain' | 'likely' | 'guess' | 'unknown', how, age } or null for a note somebody else wrote
//   photoNotes(db, tree)               the reasons that wait for a check: [{ people: [ids], text }] (research/translate.mjs)

import { nameOf } from './tree-edit.mjs';

const NOTE = /^(certain|likely|guess|unknown)(?:: ([\s\S]*?))?(?: · looks about ([\d–]+))?$/;

export function readNote(tag, { refs = null, tree = {} } = {}) {
  const m = tag?.source === 'ai' ? NOTE.exec(tag.note || '') : null;
  if (!m) return null;
  const called = (ref) => { const id = refs?.[ref]; return id ? nameOf(tree.people?.[tree.merged?.[id] || id]) || null : null; };
  // "Anna (P3)" has the name already
  const how = (m[2] || '').replace(/(\p{Lu}[\p{L}'-]+) \((P\d+)\)/gu, (all, word, ref) => (called(ref)?.split(' ').includes(word) ? word : all))
    .replace(/\bP\d+\b/g, (ref) => called(ref) || ref);
  return { sure: m[1], how: how || null, age: m[3] || null };
}

export function photoNotes(db, tree) {
  const tags = db.allTags().filter((t) => t.source === 'ai' && t.status === 'suggested' && t.note);
  if (!tags.length) return [];
  const runs = db.latestRuns(), out = [];
  for (const t of tags) {
    const refs = runs.get(t.media_key)?.observations?.refs || null, text = readNote(t, { refs, tree })?.how;
    if (text) out.push({ people: [...new Set([t.person_id, ...(String(t.note).match(/\bP\d+\b/g) || []).map((r) => refs?.[r])].filter(Boolean))], text });
  }
  return out;
}
