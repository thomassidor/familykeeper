// What is written on the site, in its other languages (core/languages.mjs): what waits under Research → To review,
// the findings, life stories, captions, albums and occupations, and the research plan. A translation is kept beside the text and never in
// its place: the rules that judge a finding read its words (opinion.mjs), and the next researcher reads what was
// written. It belongs to the exact text it is of, so when that changes, the new text is shown, until it is
// translated too. Texts about people who may be living are left out where the research may not read about them.
//
//   untranslated(db, { kind, language, max })   what still has none: { items: [{ kind, language, about, texts: { "da-<id>": text } }], left (texts) }
//   countUntranslated(db)     how many texts have none
//   saveTranslations(db, list, { by })   [{ id, text }] -> { saved, refused: [{ id, why }] }
//   translator(db, language)  (text) => its translation, or the text itself
//   treeTranslations(db, tree, language)   { text: translation } for the texts in this tree (data/texts-<language>.json)
//   mapProposal, mapFinding, mapLead, mapArea (x, f)   a copy with f used on each text the page shows

import { createHash } from 'node:crypto';
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { fold } from '../text.mjs';
import { siteLanguages, guessLanguage } from '../languages.mjs';
import { mapTreeTexts } from '../../site/js/tree-texts.js';
import { policy, personBlocked } from './policy.mjs';
import { unasked } from './review.mjs';
import * as S from './store.mjs';
import { rolesFor, suggestedRoles } from '../roles.mjs';
import { photoNotes } from '../photo-notes.mjs';

const FIELDS = { 'tree-fix': ['conflict', 'why', 'note', 'reason'], 'same-person': ['why'], question: ['question', 'why', 'where', 'steps'], 'check-finding': ['title', 'why'] };
// what waits about the plan itself, on Admin → Research runs; translated with the plan
const PLAN_FIELDS = { 'new-lead': ['title', 'where', 'why'], 'lead-state': ['why'] };
export const KINDS = [...Object.keys(FIELDS), 'help', 'role', 'finding', 'story', 'photo', 'word', 'open', 'plan'];

const idOf = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const each = (v, f) => (typeof v === 'string' ? (v.trim() ? f(v) : v) : Array.isArray(v) ? v.map((x) => each(x, f)) : v);
const pick = (o, keys, f) => (o ? { ...o, ...Object.fromEntries(keys.filter((k) => o[k]).map((k) => [k, each(o[k], f)])) } : o);
export const mapFinding = (x, f) => pick(x, ['title', 'description', 'conflictsWith'], f);
export const mapLead = (x, f) => pick(x, ['title', 'how', 'where', 'why', 'stateNote', 'plannerNote', 'comparedNote'], f);
export const mapArea = (x, f) => pick(x, ['title', 'question', 'summary', 'established'], f);
export function mapProposal(p, f) {
  const x = p.payload, keys = FIELDS[p.kind] || PLAN_FIELDS[p.kind];
  if (!x || !keys) return p;
  return { ...p, payload: { ...pick(x, keys, f), ...(Array.isArray(x.also) ? { also: x.also.map((y) => pick(y, ['question'], f)) } : {}), ...(x.reading ? { reading: pick(x.reading, ['notes'], f) } : {}) } };
}

const saved = (db, language) => new Map(db.raw.prepare('SELECT id, text FROM translations WHERE language = ?').all(language).map((r) => [r.id, r.text]));
export function translator(db, language) {
  const have = saved(db, language);
  return have.size ? (s) => have.get(idOf(s)) ?? s : (s) => s;
}

export function treeTranslations(db, tree, language) {
  const say = translator(db, language), out = {};
  mapTreeTexts(tree, (s) => { const to = say(s); if (to !== s) out[s] = to; return s; });
  return out;
}

/** Everything the review page shows in the researchers' words: [{ kind, about, texts: Map(id -> text) }]. */
function waiting(db, people) {
  const vfs = dbVfs(db), docs = new Map();
  const doc = (g) => { if (!docs.has(g)) { let j = null; try { j = /^[a-z0-9-]+$/i.test(g || '') ? vfs.json(`research/${g}.json`) : null; } catch { /* gone */ } docs.set(g, j); } return docs.get(g); };
  const names = (ids) => [...new Set(ids)].map((id) => people[id]?.name?.full).filter(Boolean).slice(0, 4).join(', ');
  const out = [];
  const add = (kind, ids, walk) => { const texts = new Map(); walk((s) => { texts.set(idOf(s), s); return s; }); if (texts.size) out.push({ kind, about: names(ids), texts }); };
  for (const p of S.listProposals(db, 'open').filter((y) => FIELDS[y.kind])) {
    const x = p.payload || {}, lead = p.kind === 'question' && x.lead ? S.getLead(db, x.lead) : null;
    const f = x.finding && Object.values(doc(x.group)?.people || {}).flatMap((y) => y.findings || []).find((y) => y.id === x.finding);
    add(p.kind, [x.person, ...(Array.isArray(x.people) ? x.people : []), ...(lead?.people || [])], (keep) => { mapFinding(f, keep); mapProposal(p, keep); pick(lead, ['title'], keep); });
  }
  // roles in world events; one that only admins see is not sent to anybody
  for (const r of [...suggestedRoles(db), ...rolesFor(db)]) add('role', [r.person], (keep) => pick(r, ['what', 'why'], keep));
  for (const l of unasked(db)) add('help', l.people || [], (keep) => mapLead(l, keep));
  return out;
}

/** The same for the tree, in the order of KINDS; not what is about someone the research may not read about. */
function inTree(db, tree) {
  const pol = policy(db), blocked = new Map(), living = new Set(), items = new Map(), lot = {}, people = tree.people || {};
  const may = (id) => { if (!blocked.has(id)) blocked.set(id, Boolean(people[id] && personBlocked(pol, people[id], tree))); return !blocked.get(id); };
  mapTreeTexts(tree, (s, { kind, people: who, near }) => {
    const id = idOf(s);
    if (!who.every(may)) living.add(id);
    // what belongs together, so that one agent sees it as a whole: a person's findings; captions and words in lots
    const own = kind === 'finding' || kind === 'story' || kind === 'open', key = own ? `${kind} ${who[0] || ''}` : `${kind} ${Math.floor((lot[kind] = (lot[kind] || 0) + 1) / 40)}`;
    if (!items.has(key)) items.set(key, { kind, about: own ? people[who[0]]?.name?.full || '' : '', texts: new Map() });
    items.get(key).texts.set(id, s);
    // a short title is in the language of the text it stands with
    if (!items.get(key).language) items.get(key).language = new Map();
    items.get(key).language.set(id, guessLanguage(s) || guessLanguage(near));
    return s;
  });
  // why the AI thinks a face is somebody, where that waits for a check
  const notes = { kind: 'photo', about: '', texts: new Map() };
  for (const x of photoNotes(db, tree)) if (x.people.every(may)) notes.texts.set(idOf(x.text), x.text);
  if (notes.texts.size) items.set('photo notes', notes);
  for (const x of items.values()) for (const id of living) x.texts.delete(id);
  return [...items.values()].filter((x) => x.texts.size).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

/**
 * The research plan, last in line as only who runs the research sees it: its areas, the leads that are still open and the
 * titles of the others, and what waits about it. Not what is only about people the research may not read about.
 */
function inPlan(db, tree) {
  const pol = policy(db), people = tree.people || {}, out = [], areas = S.listAreas(db);
  const blocked = (ids) => ids.length > 0 && ids.every((id) => people[id] && personBlocked(pol, people[id], tree));
  const add = (ids, walk) => {
    if (blocked(ids)) return;
    const texts = new Map();
    walk((s) => { texts.set(idOf(s), s); return s; });
    // a short title is in the language of the text it stands with
    const near = guessLanguage([...texts.values()].join('\n'));
    if (texts.size) out.push({ kind: 'plan', about: [...new Set(ids)].map((id) => people[id]?.name?.full).filter(Boolean).slice(0, 4).join(', '), texts, language: new Map([...texts].map(([id, s]) => [id, guessLanguage(s) || near])) });
  };
  for (const a of areas) add(a.people || [], (keep) => mapArea(a, keep));
  for (const p of S.listProposals(db, 'open').filter((x) => PLAN_FIELDS[x.kind])) add(p.payload?.people || [], (keep) => mapProposal(p, keep));
  for (const l of S.listLeads(db).sort((x, y) => isShut(x) - isShut(y))) add(l.people || [], (keep) => (isShut(l) ? pick(l, ['title'], keep) : mapLead(l, keep)));
  return out;
}
const isShut = (l) => ['done', 'dropped'].includes(l.state);

const everything = (db) => { const tree = JSON.parse(treeJson(db).json); return [...waiting(db, tree.people), ...inTree(db, tree), ...inPlan(db, tree)]; };

/** What has no translation into each language, a text once: [{ kind, language, about, texts: [[id, text]] }]. */
function missing(db, { kind = null, language = null } = {}) {
  const all = everything(db).filter((w) => !kind || w.kind === kind), out = [];
  const names = new Set(Object.values(JSON.parse(treeJson(db).json).people).flatMap((p) => fold([p.name?.full, p.name?.married, p.name?.nickname].filter(Boolean).join(' ')).split(/[^\p{L}]+/u)));
  // nothing in it to translate: names of people in the tree, numbers
  const words = (s) => fold(s).split(/[^\p{L}]+/u).some((w) => w.length > 1 && !names.has(w));
  for (const to of siteLanguages(db).filter((l) => !language || l === language)) {
    const have = saved(db, to), seen = new Set();
    for (const w of all) {
      const texts = [...w.texts].filter(([id, s]) => !have.has(id) && !seen.has(id) && (w.language?.get(id) || guessLanguage(s)) !== to && words(s));
      texts.forEach(([id]) => seen.add(id));
      if (texts.length) out.push({ kind: w.kind, language: to, about: w.about, texts });
    }
  }
  return out;
}
export const countUntranslated = (db) => missing(db).reduce((n, x) => n + x.texts.length, 0);

export function untranslated(db, { kind = null, language = null, max = 12000 } = {}) {
  const items = [];
  let chars = 0, left = 0;
  for (const w of missing(db, { kind, language })) {
    // someone with many findings gets them in several portions: an answer has room for so much only
    const now = [];
    if (!left) for (const [id, s] of w.texts) {
      if ((items.length || now.length) && chars + s.length > max) break;
      chars += s.length;
      now.push([`${w.language}-${id}`, s]);
    }
    if (now.length) items.push({ kind: w.kind, language: w.language, about: w.about, texts: Object.fromEntries(now) });
    left += w.texts.length - now.length;
  }
  return { items, left };
}

// what a translation must have too: years, the ids of findings in square brackets, and addresses
const KEPT = /(?<!\d)(?:1[4-9]|20)\d\d(?!\d)|\[[^\]\s]+-f\d+\]|https?:\/\/[^\s)<>"]+/g;
export function saveTranslations(db, list, { by = 'agent' } = {}) {
  const texts = new Map(everything(db).flatMap((w) => [...w.texts])), languages = siteLanguages(db), refused = [];
  const put = db.raw.prepare('INSERT INTO translations (id, language, text, by, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id, language) DO UPDATE SET text = excluded.text, by = excluded.by, at = excluded.at');
  let n = 0;
  db.transaction(() => {
    for (const { id, text } of list) {
      const [, language, hash] = /^([a-z]+)-([0-9a-f]+)$/.exec(id) || [];
      const from = languages.includes(language) ? texts.get(hash) : null, to = String(text ?? '').trim();
      const lost = from ? [...new Set(from.match(KEPT) || [])].filter((k) => !to.includes(k)) : [];
      const why = !from ? 'there is no text with this id (any more)' : !to ? 'it is empty' : lost.length ? `it leaves out ${lost.join(', ')}` : to.length > from.length * 2 + 200 ? 'it is much longer than the text: only translate' : null;
      if (why) { refused.push({ id, why }); continue; }
      put.run(hash, language, to, by, new Date().toISOString());
      n++;
    }
    if (n) db.audit(by, 'research.translate', 'research', null, { texts: n });
  });
  return { saved: n, refused };
}
