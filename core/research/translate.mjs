// What waits under Research → To review, in another language than it was written in: after research.language is
// changed, the findings, questions and leads that wait already are still in the old one. A translation is kept
// beside the text and never in its place: the rules that judge a finding read its words (opinion.mjs), and the
// next researcher reads what was written. It belongs to the exact text it is of, so when that changes, the
// new text is shown, until it is translated too.
//
//   untranslated(db, { kind, max })   what still has none: { language, items: [{ kind, about, texts: { <id>: text } }], left }
//   saveTranslations(db, list, { by })   [{ id, text }] -> { saved, refused: [{ id, why }] }
//   translator(db)            (text) => its translation, or the text itself
//   mapProposal, mapFinding, mapLead (x, f)   a copy with f used on each text the page shows

import { createHash } from 'node:crypto';
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { policy } from './policy.mjs';
import { unasked } from './review.mjs';
import * as S from './store.mjs';

const FIELDS = { 'tree-fix': ['conflict', 'why', 'note', 'reason'], 'same-person': ['why'], question: ['question', 'why', 'where', 'steps'], 'check-finding': ['title'] };
export const KINDS = [...Object.keys(FIELDS), 'help'];

const idOf = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const each = (v, f) => (typeof v === 'string' ? (v.trim() ? f(v) : v) : Array.isArray(v) ? v.map((x) => each(x, f)) : v);
const pick = (o, keys, f) => (o ? { ...o, ...Object.fromEntries(keys.filter((k) => o[k]).map((k) => [k, each(o[k], f)])) } : o);
export const mapFinding = (x, f) => pick(x, ['title', 'description', 'conflictsWith'], f);
export const mapLead = (x, f) => pick(x, ['title', 'how', 'where', 'why', 'stateNote', 'plannerNote'], f);
export function mapProposal(p, f) {
  const x = p.payload;
  if (!x || !FIELDS[p.kind]) return p;
  return { ...p, payload: { ...pick(x, FIELDS[p.kind], f), ...(Array.isArray(x.also) ? { also: x.also.map((y) => pick(y, ['question'], f)) } : {}), ...(x.reading ? { reading: pick(x.reading, ['notes'], f) } : {}) } };
}

const saved = (db) => new Map(db.raw.prepare('SELECT id, text FROM translations WHERE language = ?').all(policy(db).language).map((r) => [r.id, r.text]));
export function translator(db) {
  const have = saved(db);
  return have.size ? (s) => have.get(idOf(s)) ?? s : (s) => s;
}

/** Everything the review page shows in the researchers' words: [{ kind, about, texts: Map(id -> text) }]. */
function waiting(db) {
  const vfs = dbVfs(db), people = JSON.parse(treeJson(db).json).people, docs = new Map();
  const doc = (g) => { if (!docs.has(g)) { let j = null; try { j = /^[a-z0-9-]+$/i.test(g || '') ? vfs.json(`research/${g}.json`) : null; } catch { /* gone */ } docs.set(g, j); } return docs.get(g); };
  const names = (ids) => [...new Set(ids)].map((id) => people[id]?.name?.full).filter(Boolean).slice(0, 4).join(', ');
  const out = [];
  const add = (kind, ids, walk) => { const texts = new Map(); walk((s) => { texts.set(idOf(s), s); return s; }); if (texts.size) out.push({ kind, about: names(ids), texts }); };
  for (const p of S.listProposals(db, 'open').filter((y) => FIELDS[y.kind])) {
    const x = p.payload || {}, lead = p.kind === 'question' && x.lead ? S.getLead(db, x.lead) : null;
    const f = x.finding && Object.values(doc(x.group)?.people || {}).flatMap((y) => y.findings || []).find((y) => y.id === x.finding);
    add(p.kind, [x.person, ...(Array.isArray(x.people) ? x.people : []), ...(lead?.people || [])], (keep) => { mapFinding(f, keep); mapProposal(p, keep); pick(lead, ['title'], keep); });
  }
  for (const l of unasked(db)) add('help', l.people || [], (keep) => mapLead(l, keep));
  return out;
}

export function untranslated(db, { kind = null, max = 12000 } = {}) {
  const have = saved(db), seen = new Set(), items = [];
  let chars = 0, left = 0;
  for (const w of waiting(db).filter((y) => !kind || y.kind === kind)) {
    // the same words can stand in two items: they are translated once
    const texts = [...w.texts].filter(([id]) => !have.has(id) && !seen.has(id));
    if (!texts.length) continue;
    texts.forEach(([id]) => seen.add(id));
    const size = texts.reduce((n, [, s]) => n + s.length, 0);
    if (items.length && (left || chars + size > max)) { left++; continue; }
    chars += size;
    items.push({ kind: w.kind, about: w.about, texts: Object.fromEntries(texts) });
  }
  return { language: policy(db).language, items, left };
}

// what a translation must have too: years, the ids of findings in square brackets, and addresses
const KEPT = /(?<!\d)(?:1[4-9]|20)\d\d(?!\d)|\[[^\]\s]+-f\d+\]|https?:\/\/[^\s)<>"]+/g;
export function saveTranslations(db, list, { by = 'agent' } = {}) {
  const texts = new Map(waiting(db).flatMap((w) => [...w.texts])), language = policy(db).language, refused = [];
  const put = db.raw.prepare('INSERT INTO translations (id, language, text, by, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id, language) DO UPDATE SET text = excluded.text, by = excluded.by, at = excluded.at');
  let n = 0;
  db.transaction(() => {
    for (const { id, text } of list) {
      const from = texts.get(id), to = String(text ?? '').trim();
      const lost = from ? [...new Set(from.match(KEPT) || [])].filter((k) => !to.includes(k)) : [];
      const why = !from ? 'no text with this id waits (any more)' : !to ? 'it is empty' : lost.length ? `it leaves out ${lost.join(', ')}` : to.length > from.length * 2 + 200 ? 'it is much longer than the text: only translate' : null;
      if (why) { refused.push({ id, why }); continue; }
      put.run(id, language, to, by, new Date().toISOString());
      n++;
    }
    if (n) db.audit(by, 'research.translate', 'research', language, { texts: n });
  });
  return { saved: n, refused };
}
