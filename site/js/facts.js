// Short facts about the family for the start page, from a tree document (tree.json: people, families): one is shown at a
// time, another one each time. No DOM: the start page puts them in words.
//
//   familyFacts(tree)     [{ id, kind, people, … }]
//     told         a finding of the research with something to tell: a sentence written for it (`tell`), its confidence
//     age          somebody who lived to be 90 or more; most: nobody in the tree got older
//     marriage     a couple married for 50 years or more; most: nobody longer
//     children     a couple with eight children or more; most: nobody had more
//     twins        two of the same parents born on the same day or the day after
//     birthday     a parent and a child with the same birthday
//     late         somebody whose child was born when they were 55 or more
//     grandchildren  somebody who lived to see ten or more of their grandchildren born; most: nobody saw more
//     name         a first name that five or more have; only the most common one
//   pickFact(facts, seen, random)   one that was not shown lately; what somebody wrote comes twice as often as a count
//
// Only dates with a day that are not a guess are counted from, and only parents by birth.

import { birthOf, deathOf, divorced, exactDay, marriageOf } from './days.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const values = (x) => Object.values(x || {});
const DAY = 864e5;
const utc = (d) => { const x = new Date(0); x.setUTCFullYear(d.year, d.month - 1, d.day); return x.getTime(); };
/** Whole years from one day to another. */
const yearsBetween = (a, b) => b.year - a.year - (b.month < a.month || (b.month === a.month && b.day < a.day) ? 1 : 0);
/** Marks the highest of a kind, when nobody shares it. */
const mostOf = (list) => {
  const top = Math.max(...list.map((x) => x.n));
  const best = list.filter((x) => x.n === top);
  return list.map((x) => (best.length === 1 && x === best[0] && list.length > 1 ? { ...x, most: true } : x));
};

/** Findings with a sentence for the start page: only what is at least probable, and that nobody marked as wrong. */
export function toldFacts(tree) {
  return values(tree.people).filter((p) => !p.redacted).flatMap((p) => arr(p.research?.findings)
    .filter((f) => typeof f?.tell === 'string' && f.tell.trim() && !f.rejected && ['confirmed', 'probable'].includes(f.confidence))
    .map((f) => ({ id: `told:${f.id}`, kind: 'told', people: [p.id], finding: f.id, text: f.tell.trim(), confidence: f.confidence })));
}

export function familyFacts(tree) {
  const people = tree?.people || {}, out = [];
  const shown = (id) => (people[id] && !people[id].redacted ? people[id] : null);
  const born = (p) => { const d = birthOf(p)?.date; return p && exactDay(d) ? d : null; };
  const died = (p) => { const d = deathOf(p)?.date; return p && exactDay(d) ? d : null; };
  const byBirth = (id, f) => (people[id]?.parentKinds?.[f.id] || 'birth') === 'birth';
  const families = values(tree?.families);

  const ages = [];
  for (const p of values(people)) {
    if (p.redacted || !born(p) || !died(p)) continue;
    const n = yearsBetween(born(p), died(p));
    if (n >= 90 && n <= 115) ages.push({ id: `age:${p.id}`, kind: 'age', people: [p.id], n });
  }
  const marriages = [], children = [];
  for (const f of families) {
    const pair = [f.husband, f.wife].map(shown), kids = arr(f.children).filter((id) => people[id] && byBirth(id, f));
    const both = pair.every(Boolean) ? pair.map((p) => p.id) : null;
    const wed = marriageOf(f)?.date;
    if (both && exactDay(wed) && !divorced(f) && pair.every(died)) {
      const n = Math.min(...pair.map((p) => yearsBetween(wed, died(p))));
      if (n >= 50 && n <= 90) marriages.push({ id: `marriage:${f.id}`, kind: 'marriage', people: both, n });
    }
    if (both && kids.length >= 8) children.push({ id: `children:${f.id}`, kind: 'children', people: both, n: kids.length });
    const dated = kids.map(shown).filter((p) => born(p)).sort((a, b) => utc(born(a)) - utc(born(b)));
    dated.forEach((p, i) => {
      const next = dated[i + 1];
      if (next && utc(born(next)) - utc(born(p)) <= DAY) out.push({ id: `twins:${p.id}`, kind: 'twins', people: [p.id, next.id], year: born(p).year });
      for (const q of pair) {
        const a = q && born(q), b = born(p);
        if (!a) continue;
        if (a.month === b.month && a.day === b.day) out.push({ id: `birthday:${q.id}:${p.id}`, kind: 'birthday', people: [q.id, p.id], month: b.month, day: b.day });
        const n = yearsBetween(a, b);
        if (n >= 55 && n <= 85) out.push({ id: `late:${q.id}:${p.id}`, kind: 'late', people: [q.id, p.id], n });
      }
    });
  }
  const grand = [];
  for (const p of values(people)) {
    if (p.redacted || !died(p)) continue;
    const kidsOf = (id) => arr(people[id]?.spouseIn).flatMap((fid) => { const f = tree.families?.[fid]; return f ? arr(f.children).filter((c) => byBirth(c, f)) : []; });
    const end = utc(died(p));
    const n = new Set(kidsOf(p.id).flatMap(kidsOf).filter((id) => born(people[id]) && utc(born(people[id])) <= end)).size;
    if (n >= 10) grand.push({ id: `grandchildren:${p.id}`, kind: 'grandchildren', people: [p.id], n });
  }
  out.push(...mostOf(ages), ...mostOf(marriages), ...mostOf(children), ...mostOf(grand));

  const names = new Map();
  for (const p of values(people)) {
    const first = p.redacted ? '' : String(p.name?.given || '').trim().split(/\s+/)[0];
    if (/^\p{L}{2,}$/u.test(first)) names.set(first, (names.get(first) || 0) + 1);
  }
  const top = [...names].sort((a, b) => b[1] - a[1]);
  if (top.length > 1 && top[0][1] >= 5 && top[0][1] > top[1][1]) out.push({ id: `name:${top[0][0]}`, kind: 'name', people: [], name: top[0][0], n: top[0][1] });

  return [...toldFacts(tree), ...out];
}

/** One of the facts that is not in `seen` (ids, the latest last); when all have been shown, any but the latest. */
export function pickFact(facts, seen = [], random = Math.random) {
  if (!facts.length) return null;
  const was = new Set(seen), last = seen[seen.length - 1];
  let left = facts.filter((f) => !was.has(f.id));
  if (!left.length) left = facts.length > 1 ? facts.filter((f) => f.id !== last) : facts;
  const told = left.filter((f) => f.kind === 'told'), counted = left.filter((f) => f.kind !== 'told');
  const from = told.length && counted.length ? (random() < 2 / 3 ? told : counted) : left;
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))];
}
