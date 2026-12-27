// Tree fixes that answer the same question, so that the page shows them as one item and nobody has to notice it
// themselves. Two kinds:
//   the same     the same thing said again, with more or other details: the same father, now with a birth date
//   another      another answer, of which the tree can hold one: two fathers of one person, two birth dates or places
//
//   versionsOf(fixes, { subject, sexOf })   [{ ids: [the one to show first, …], others: [ids among them that are another
//                     answer], elsewhere: [ids of other answers that are items of their own, as people hang on both] }]
//        subject(p)   whom a fix is about: a person id, or '#<fix>' for somebody another open fix adds. Without it, that
//                     is worked out from the fixes themselves
//        sexOf(p)     the sex of the parent a fix names by their id in the tree
//   sameMatter(p, q)      do two fixes about one person say the same thing?
//   otherAnswer(p, q)     are they two answers of which the tree can hold one?
//   saysNoMore(q, p)      does p speak about everything q speaks about?
//
// A parent can hang on somebody who waits to be added (payload.on, lines.mjs). When that somebody waits in two versions,
// a father added to the one and a father added to the other are fathers of the same person.

import { fold } from '../text.mjs';
import { sameName } from '../tree-edit.mjs';
import { finer, datesApart } from './opinion.mjs';

const SURE = ['possible', 'probable', 'confirmed'];
const DATE = new Set(['birthDate', 'deathDate', 'date']);
/** What a person has one of. (Two occupations can both be right.) */
const ONE = ['given', 'surname', 'marriedSurname', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace'];
const same = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();
const words = (p) => fold([p?.given, p?.surname].filter(Boolean).join(' ')).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Is one name the other with less in it: Oswin Quarrel, Oswin Pask Quarrel? */
const nameWithin = (a, b) => { const [x, y] = [words(a), words(b)].sort((m, n) => m.length - n.length); return x.length > 1 && x.every((w) => y.includes(w)); };

/** What a change says, as names: birthDate, marriage.date, relative.birthDate … */
export const partsOf = (c) => {
  const out = [...Object.keys(c?.fields || {}), ...(c?.notParents ? ['notParents'] : [])];
  for (const [k, x] of [['marriage', c?.marriage], ['spouse', c?.spouse], ['relative', c?.relative?.person]]) if (x) out.push(k, ...(typeof x === 'object' ? Object.keys(x).filter((y) => x[y]).map((y) => `${k}.${y}`) : []));
  return out;
};

/**
 * Do two tree fixes about one person say the same thing, one with more or other details than the other: the same
 * relative, or the same detail? Not when they contradict each other: another occupation is another claim, and with two
 * dates they may be two people (a child was often given the name of a brother or sister who had died).
 */
export function sameMatter(p, q) {
  const a = p.payload?.change, b = q.payload?.change;
  if (!a || !b) return false;
  const apart = (x, y) => ['birthDate', 'deathDate'].some((k) => datesApart(x[k], y[k]));
  const one = (x, y) => (typeof x === 'string' || typeof y === 'string' ? x === y : sameName(x, y) && !apart(x, y));
  const w = a.notParents, z = b.notParents;
  if (w || z) return Boolean(w && z) && [...w].sort().join() === [...z].sort().join();
  const r = a.relative, s = b.relative;
  if (r || s) {
    if (!r || !s || r.as !== s.as) return false;
    if (one(r.person, s.person)) return true;
    // nobody has two fathers, so there a name with less in it is the same one
    return r.as === 'parent' && typeof r.person === 'object' && typeof s.person === 'object' && (r.person.sex || 'U') === (s.person.sex || 'U') && nameWithin(r.person, s.person) && !apart(r.person, s.person);
  }
  if (a.spouse && b.spouse) return one(a.spouse, b.spouse);
  if (a.spouse || b.spouse || a.marriage || b.marriage) return false;
  const f = a.fields || {}, g = b.fields || {}, both = Object.keys(f).filter((k) => k in g);
  return both.length > 0 && both.every((k) => same(f[k], g[k]) || (DATE.has(k) && f[k] && g[k] && !datesApart(f[k], g[k])));
}

/** Two answers about one person of which the tree can hold one: another father or mother, or another value of what one has one of. */
export function otherAnswer(p, q, sexOf = () => null) {
  if (sameMatter(p, q)) return false;
  const a = p.payload?.change || {}, b = q.payload?.change || {}, r = a.relative, s = b.relative;
  if (r || s) {
    if (r?.as !== 'parent' || s?.as !== 'parent') return false;
    const sex = (x, fix) => (typeof x.person === 'string' ? sexOf(fix) : x.person?.sex), m = sex(r, p);
    return ['M', 'F'].includes(m) && m === sex(s, q);
  }
  const f = a.fields || {}, g = b.fields || {};
  return ONE.some((k) => f[k] && g[k] && !same(f[k], g[k]) && !(DATE.has(k) && !datesApart(f[k], g[k])));
}

/** Does q give only fields that p gives with the same value (p can add a marriage, say)? */
export function allIn(q, p) {
  const { fields, ...rest } = q.payload?.change || {}, has = p.payload?.change?.fields || {}, keys = Object.keys(fields || {});
  return keys.length > 0 && !Object.values(rest).some(Boolean) && keys.every((k) => k in has && same(has[k], fields[k]));
}

/** Is everything q says something p says too, be it with another value? */
export const saysNoMore = (q, p) => { const mine = new Set(partsOf(p.payload?.change)); return partsOf(q.payload?.change).every((k) => mine.has(k)); };

/** Sets that grow together: find(id) is the same for all in one. */
const sets = (ids) => {
  const up = new Map(ids.map((id) => [id, id]));
  const find = (id) => { while (up.get(id) !== id) id = up.get(id); return id; };
  return { find, join: (a, b) => { const x = find(a), y = find(b); if (x === y) return false; up.set(y, x); return true; } };
};

/** Whom each fix is about, from the fixes alone: '#<fix>' when it hangs on somebody one of them adds. */
const fromFixes = (fixes) => {
  const adds = new Map(fixes.filter((p) => p.payload.change.relative && typeof p.payload.change.relative.person === 'object').flatMap((p) => [[`#${p.id}`, p.id], ...(p.payload.finding && !p.payload.step ? [[p.payload.finding, p.id]] : [])]));
  return (p) => (p.payload.on ? (adds.has(p.payload.on) ? `#${adds.get(p.payload.on)}` : `on ${p.payload.on}`) : String(p.payload.person || ''));
};

export function versionsOf(fixes, { subject = null, sexOf = () => null } = {}) {
  const open = fixes.filter((p) => p.payload?.change && !p.payload.applied), byId = new Map(open.map((p) => [p.id, p]));
  const about = subject || fromFixes(open), who = sets(open.map((p) => p.id)), item = sets(open.map((p) => p.id));
  const subjects = new Map(open.map((p) => [p.id, about(p)]));
  const keyOf = (p) => { const s = subjects.get(p.id), id = s?.startsWith('#') ? Number(s.slice(1)) : null; return byId.has(id) ? `#${who.find(id)}` : s; };
  const together = () => { const m = new Map(); for (const p of open) { const k = keyOf(p); if (k) (m.get(k) || m.set(k, []).get(k)).push(p); } return [...m.values()].filter((l) => l.length > 1); };
  // two versions of somebody make one subject of what hangs on them, which can show two more to be the same
  for (let more = true; more;) {
    more = false;
    for (const list of together()) for (const [i, p] of list.entries()) for (const q of list.slice(i + 1)) if (who.find(p.id) !== who.find(q.id) && sameMatter(p, q)) more = who.join(p.id, q.id) || more;
  }
  // somebody else hangs on this answer: it stays an item of its own, or they would seem to belong to the other one
  const held = new Set(open.map((p) => subjects.get(p.id)).filter((s) => s?.startsWith('#')).map((s) => Number(s.slice(1))).filter((id) => byId.has(id)).map((id) => who.find(id)));
  const rival = new Map();
  for (const p of open) item.join(who.find(p.id), p.id);
  for (const list of together()) for (const [i, p] of list.entries()) for (const q of list.slice(i + 1)) {
    if (who.find(p.id) === who.find(q.id) || !otherAnswer(p, q, sexOf)) continue;
    for (const [x, y] of [[p, q], [q, p]]) (rival.get(x.id) || rival.set(x.id, new Set()).get(x.id)).add(y.id);
    const bases = new Set(open.filter((x) => [item.find(p.id), item.find(q.id)].includes(item.find(x.id))).map((x) => who.find(x.id)).filter((x) => held.has(x)));
    if (bases.size < 2) item.join(p.id, q.id);
  }
  const groups = new Map();
  for (const p of open) { const k = item.find(p.id); (groups.get(k) || groups.set(k, []).get(k)).push(p); }
  const sure = (p) => SURE.indexOf(p.payload.confidence), n = (p) => partsOf(p.payload.change).length;
  const fullest = (p, q) => n(q) - n(p) || sure(q) - sure(p) || q.id - p.id;
  // with another answer among them, one that others hang on first (they need it), then the surest
  const best = (p, q) => held.has(who.find(q.id)) - held.has(who.find(p.id)) || sure(q) - sure(p) || fullest(p, q);
  const out = [];
  for (const list of groups.values()) {
    const inside = new Set(list.map((p) => p.id)), elsewhere = [...new Set(list.flatMap((p) => [...(rival.get(p.id) || [])]))].filter((id) => !inside.has(id));
    if (list.length < 2 && !elsewhere.length) continue;
    const mixed = new Set(list.map((p) => who.find(p.id))).size > 1;
    const lead = [...list].sort(mixed ? best : fullest)[0], mine = who.find(lead.id);
    const [first, ...rest] = [...list].sort((p, q) => (who.find(q.id) === mine) - (who.find(p.id) === mine) || fullest(p, q));
    out.push({ ids: [first, ...rest].map((p) => p.id), others: rest.filter((p) => who.find(p.id) !== mine && rival.get(p.id)?.has(first.id)).map((p) => p.id), elsewhere });
  }
  return out;
}

/** The ids of fixes that stand inside another one that says the same, each with that one: Map of id -> id. */
export const withinOf = (versions) => new Map(versions.flatMap(({ ids: [first, ...rest], others }) => rest.filter((id) => !others.includes(id)).map((id) => [id, first])));
