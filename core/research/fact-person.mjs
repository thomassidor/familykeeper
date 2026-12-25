// Whom a fact (a job or a home) in a finding is about. It should name them by id; researchers also write the name the
// record gives, or a word like "father". This finds who that is among the people next to the one the finding is about,
// and only when a single one fits: anybody else is left out rather than guessed.
import { fold } from '../text.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const SELF = new Set(['self', 'person', 'subject', 'the person', 'himself', 'herself']);
const PARENT = { father: 'M', mother: 'F' }, PARTNER = { husband: 'M', wife: 'F', spouse: null };
// spellings of one name: Jacob and Jakob, Smith and Smitt, Christian and Kristian, Aage and Åge
const spell = (w) => w.replace(/ph/g, 'f').replace(/th/g, 't').replace(/ch|ck|c/g, 'k').replace(/w/g, 'v').replace(/aa/g, 'a').replace(/(.)\1/g, '$1');
const words = (s) => fold(s).split(' ').filter((w) => w.length > 1).map(spell);
const yearOf = (d) => d?.year ?? (Number(String(d?.iso || d?.raw || '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[1]) || null);

/** The given name first in one of the person's names, with one of their surnames: the least that says it is them. whole: the name must end with that surname ("Anna Croft Mills" is not Anna Croft). */
export function named(p, name, { whole = false } = {}) {
  const read = words(name);
  if (read.length < 2) return false;
  const all = [p?.name, ...arr(p?.otherNames)].filter(Boolean).map((n) => (typeof n === 'string' ? { full: n } : n));
  const given = new Set(all.map((n) => words(n.given || n.full)[0]).filter(Boolean));
  const last = new Set(all.flatMap((n) => [...words(n.surname), ...words(n.marriedSurname), ...(n.surname ? [] : words(n.full).slice(-1))]));
  return given.has(read[0]) && (whole ? last.has(read.at(-1)) : read.slice(1).some((w) => last.has(w)));
}

/** Can a text that gives these years be about the person? Not when all are before their birth or more than a century after their death (a year in it may be a book's). */
function fitsYears(p, text) {
  const years = (String(text).match(/(?<!\d)(?:1[0-9]{3}|20[0-9]{2})(?!\d)/g) || []).map(Number);
  const born = yearOf(p.birth?.date), died = yearOf(p.death?.date);
  if (!years.length || !(born || died)) return true;
  return years.some((y) => y >= (born ?? died - 100) - 1 && y <= (died ?? born + 100) + 100);
}

/** Everyone next to somebody in the tree: Map(id -> 'self' | 'parent' | 'partner' | 'child' | 'sibling'). */
function near(tree, id) {
  const out = new Map([[id, 'self']]), add = (x, as) => { if (x && tree.people[x] && !out.has(x)) out.set(x, as); };
  const all = Object.values(tree.families || {});
  for (const f of all) {
    const parents = [f.husband, f.wife], children = arr(f.children);
    if (parents.includes(id)) { parents.forEach((x) => add(x, 'partner')); children.forEach((x) => add(x, 'child')); }
    if (children.includes(id)) { parents.forEach((x) => add(x, 'parent')); children.forEach((x) => add(x, 'sibling')); }
  }
  return out;
}

/**
 * The people a text names in full ("Frederik Example"), as ids. ids: whom it was written about; somebody next to them is
 * meant before a namesake elsewhere in the tree, and a name two people share is left out rather than guessed. Somebody
 * elsewhere needs more to be meant: the surname last in the name, and a life that fits the years the text gives.
 */
export function peopleNamed(tree, text, ids) {
  const close = [...new Set(arr(ids).filter((id) => tree.people[id]).flatMap((id) => [...near(tree, id).keys()]))], out = new Set();
  for (const run of String(text || '').match(/\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)+/gu) || []) {
    const w = run.replace(/['’]s\b/g, '').split(/\s+/);
    for (let i = 0; i < w.length - 1; i++) {
      const name = w.slice(i).join(' '), who = (list, whole) => list.filter((id) => named(tree.people[id], name, { whole }));
      const here = who(close, false), found = here.length ? here : who(Object.keys(tree.people), true).filter((id) => fitsYears(tree.people[id], text));
      if (found.length === 1) out.add(found[0]);
    }
  }
  return [...out];
}

/**
 * The people a fact is about, as ids: [] when they are not in the tree, or it is not certain who is meant. person: whom
 * the finding is about. Two people ("A and B", "parents") are only taken for a home, as a job is one person's.
 */
export function factPeople(tree, person, finding, fact, { alias = (id) => id } = {}) {
  const said = String(fact?.person || '').trim();
  if (!said) return [];
  if (tree.people[alias(said)]) return [alias(said)];
  const kin = near(tree, person.id), rel = finding.relative?.inTreeId;
  if (rel && tree.people[rel] && !kin.has(rel)) kin.set(rel, 'relative');
  const when = yearOf(fact.date) ?? yearOf(fact.from) ?? yearOf(finding.date);
  // nobody has a home before they are born, or a job as a small child
  const lived = (id) => { const born = yearOf(tree.people[id].birth?.date), died = yearOf(tree.people[id].death?.date); return !when || (!(born && when < born + (fact.type === 'occupation' ? 10 : 0)) && !(died && when > died + 1)); };
  const only = (list) => { const l = list.filter(lived); return l.length === 1 ? l : []; };
  const byName = (name, as = null) => only([...kin].filter(([id, k]) => (!as || k === as.kind) && (!as?.sex || tree.people[id].sex === as.sex) && named(tree.people[id], name)).map(([id]) => id));
  const roleOf = (w) => (w in PARENT ? { kind: 'parent', sex: PARENT[w] } : w in PARTNER ? { kind: 'partner', sex: PARTNER[w] } : null);
  const one = (text) => {
    const word = fold(text), as = String(fact.name || '').trim();
    if (SELF.has(word)) return !finding.entry && lived(person.id) ? [person.id] : [];
    const role = roleOf(word);
    // "father" alone: with a name beside it that has to fit; without one, only an entry about the person themselves says whose
    if (role) return as && words(as).length > 1 ? byName(as, role) : !finding.entry && ['birth', 'baptism'].includes(finding.eventType) && role.kind === 'parent' ? only([...kin].filter(([id, k]) => k === 'parent' && tree.people[id].sex === role.sex).map(([id]) => id)) : [];
    const m = text.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
    return byName(m ? m[1] : text, m ? roleOf(fold(m[2])) : null);
  };
  if (fold(said) === 'parents') return fact.type === 'residence' && !finding.entry && ['birth', 'baptism'].includes(finding.eventType) ? [...kin].filter(([id, k]) => k === 'parent' && lived(id)).map(([id]) => id) : [];
  const parts = said.split(/\s+(?:and|og|und|&)\s+/i);
  if (parts.length > 1) return fact.type === 'residence' ? [...new Set(parts.flatMap(one))] : [];
  return one(said);
}
