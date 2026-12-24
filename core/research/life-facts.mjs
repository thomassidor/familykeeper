// Builds each person's structured occupations and residences, called by merge-research.mjs
// after the research findings are attached. Re-run safe: both lists are rebuilt every time.
//
// Inputs:
//   - the imported tree's events of type occupation (value = title) and residence (address / place)
//   - research findings with a `facts` array (format in core/research/brief.md):
//       { type: 'occupation', person, name, title, original?, former?, place?, date | from/to }
//       { type: 'residence',  person, name, place, address?, date | from/to }
//     `person` may be someone other than the person the finding is filed under (a parent named
//     in a child's baptism), so facts are collected across all findings. A name instead of an id: fact-person.mjs.
//
// Output, on every person who has any (sorted by first year, undated last):
//   p.occupations = [{ title, originals[], places[], former, from, to, years[], confidence, sources[], privateDetails? }]
//   p.residences  = [{ place, addresses[], from, to, years[], confidence, sources[], privateDetails? }]
//   from / to / years are years (integers); sources[] = { origin: <the import's system>|'research', date, findingId,
//   group, foundOn, title, url, confidence }, one per record the entry rests on.

import { primarySystemOf } from '../tree-shape.mjs';
import { fold, PARISH_RE, PLACE_WORDS_RE } from '../text.mjs';
import { factPeople } from './fact-person.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const yearOf = (d) => {
  if (!d) return null;
  if (Number.isInteger(d.year)) return d.year;
  const m = String(d.iso || d.raw || '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? +m[1] : null;
};
// "Brookfield, Hillside parish" and "Brookfield" are the same home; "Hillside parish" = "Hillside"
const PARISH = PLACE_WORDS_RE;
const firstPart = (s) => String(s || '').split(',')[0];
// "Millbrook (lot 26)" -> "millbrook"; "aa" = "å" (the old Scandinavian spelling)
const placeKey = (s) => fold(firstPart(s).replace(/\(.*?\)/g, '').replace(PARISH, '')).replace(/aa/g, 'a');
const isParishOnly = (s) => new RegExp(PARISH_RE.source, 'i').test(firstPart(s));
// a house number or street is its own home: "house no. 12 (or 14)" and "house no. 12" match on the first number
const addrKey = (a) => { if (!a) return ''; const n = String(a).match(/\d+/); return n ? n[0] : fold(a); };
const RANK = { confirmed: 3, probable: 2, possible: 1 };
const best = (a, b) => ((RANK[b] || 0) > (RANK[a] || 0) ? b : a);
const tidyPlace = (s) => {
  const t = String(s || '').trim();
  // GEDCOM places are often in capitals ("SPRINGFIELD"): give them normal case for display
  return t && t === t.toUpperCase() && /[A-ZÆØÅ]{3}/.test(t)
    ? t.toLowerCase().replace(/(^|[\s,(/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : t;
};

export function buildLifeFacts(tree, { alias = (id) => id } = {}) {
  const obs = new Map();   // person id -> [{kind, ...}]
  const add = (id, o) => { if (!tree.people[id]) return false; (obs.get(id) || obs.set(id, []).get(id)).push(o); return true; };
  for (const p of Object.values(tree.people)) { delete p.occupations; delete p.residences; }

  // 1. the imported tree's events
  const system = primarySystemOf(tree);
  const label = system === 'geni' ? 'Geni' : tree.meta?.sourceName || tree.meta?.sourceSystem || 'GEDCOM';
  for (const p of Object.values(tree.people)) {
    const seen = new Set();
    for (const e of arr(p.events)) {
      if (!e || !['occupation', 'residence'].includes(e.type)) continue;
      const sig = JSON.stringify([e.type, e.value, e.place, e.placeLabel, e.date?.raw]);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const src = { origin: system, date: e.date?.raw || null, iso: e.date?.iso || null, title: `${label} profile`, url: p.geniUrl || p.links?.find((l) => l.system === system)?.url || null };
      const y = yearOf(e.date);
      if (e.type === 'occupation' && e.value) add(p.id, { kind: 'occupation', title: e.value, places: e.place ? [e.place] : [], from: y, to: null, years: y ? [y] : [], src });
      if (e.type === 'residence') {
        const place = e.placeLabel || e.place || [e.address?.city, e.address?.country].filter(Boolean).join(', ');
        if (place) add(p.id, { kind: 'residence', place, addresses: e.address?.street ? [e.address.street] : [], from: y, to: null, years: y ? [y] : [], src });
      }
    }
  }

  // 2. research facts
  let facts = 0, unlinked = 0;
  for (const p of Object.values(tree.people)) {
    for (const f of arr(p.research?.findings)) {
      for (const x of arr(f.facts)) {
        if (!x || !['occupation', 'residence'].includes(x.type)) continue;
        const ids = factPeople(tree, p, f, x, { alias });
        if (!ids.length) { unlinked++; continue; }   // somebody who is not in the tree, or no telling who
        const d = x.date || (x.from || x.to ? null : f.date);
        const from = yearOf(x.from) ?? yearOf(d), to = yearOf(x.to) ?? (x.from ? null : yearOf(d));
        const src = {
          origin: 'research', date: (x.date || f.date)?.raw || null, iso: (x.date || x.from || f.date)?.iso || null, findingId: f.id, group: f.group, foundOn: p.id,
          title: f.title, url: arr(f.sources)[0]?.url || null, sourceTitle: arr(f.sources)[0]?.title || null, confidence: f.confidence || null,
        };
        const years = [...new Set([from, to].filter(Number.isInteger))];
        const base = { from, to, years, src, privateDetails: !!(x.privateDetails || f.privateDetails) };
        for (const id of ids) {
          const ok = x.type === 'occupation'
            ? x.title && add(id, { ...base, kind: 'occupation', title: x.title, original: x.original, former: !!x.former, places: x.place ? [x.place] : [] })
            : x.place && add(id, { ...base, kind: 'residence', place: x.place, addresses: x.address ? [x.address] : [] });
          if (ok) facts++;
        }
      }
    }
  }

  // 3. group per person: same occupation title, or same home (first part of the place + address)
  let people = 0;
  for (const [id, list] of obs) {
    const groups = { occupation: new Map(), residence: new Map() };
    // "Brookfeld (Brookfield)" says both spellings are one place: map the bracketed name onto the main one
    const same = new Map();
    for (const o of list) {
      const m = o.kind === 'residence' && firstPart(o.place).match(/^(.*?)\s*\(([^)]*[A-Za-zÆØÅæøå][^)]*)\)\s*$/);
      if (m && !/\d/.test(m[2])) same.set(placeKey(m[2]), placeKey(m[1]));
    }
    // an "address" that is only the farm's own name ("Hillfarm cottages" at Hillfarm) is the same home
    const homeKey = (o) => {
      const k0 = placeKey(o.place), k = same.get(k0) || k0;
      let ak = addrKey(o.addresses[0]);
      if (ak && !/\d/.test(ak) && ak.replace(/aa/g, 'a').includes(k)) ak = '';
      return `${k}|${ak}`;
    };
    for (const o of list) {
      const key = o.kind === 'occupation' ? fold(o.title) : homeKey(o);
      const g = groups[o.kind].get(key);
      if (!g) {
        groups[o.kind].set(key, o.kind === 'occupation'
          ? { title: o.title, originals: o.original ? [o.original] : [], places: [...o.places], former: o.former || false, from: o.from, to: o.to, years: o.former ? [] : [...o.years], formerYears: o.former ? [...o.years] : [], confidence: o.src.confidence || null, sources: [o.src], allPrivate: o.privateDetails }
          : { place: tidyPlace(o.place), parishOnly: isParishOnly(o.place), addresses: [...o.addresses], from: o.from, to: o.to, years: [...o.years], confidence: o.src.confidence || null, sources: [o.src], allPrivate: o.privateDetails });
        continue;
      }
      // prefer the research wording over the import's, and the longer (more precise) place name
      if (o.kind === 'occupation') {
        if (o.original && !g.originals.includes(o.original)) g.originals.push(o.original);
        for (const pl of o.places) if (!g.places.some((q) => placeKey(q) === placeKey(pl))) g.places.push(pl);
        if (!o.former) g.former = false;
        if (o.former) g.formerYears.push(...o.years); else g.years = [...new Set([...g.years, ...o.years])];
      } else {
        if (o.src.origin === 'research' && String(o.place).length > String(g.place).length) g.place = tidyPlace(o.place);
        for (const a of o.addresses) if (!g.addresses.includes(a)) g.addresses.push(a);
        if (!isParishOnly(o.place)) g.parishOnly = false;
        g.years = [...new Set([...g.years, ...o.years])];
      }
      g.sources.push(o.src);
      g.confidence = best(g.confidence, o.src.confidence);
      g.allPrivate = g.allPrivate && o.privateDetails;
    }
    // "Hillside parish" on its own is the one farm we know of in that parish, if there is exactly one
    for (const [k, g] of groups.residence) {
      if (!g.parishOnly || g.addresses.length) continue;
      const word = k.split('|')[0];
      const hits = [...groups.residence].filter(([k2, g2]) => k2 !== k && !g2.parishOnly && fold(g2.place).split(' ').includes(word));
      if (hits.length !== 1) continue;
      const h = hits[0][1];
      h.years = [...new Set([...h.years, ...g.years])];
      h.sources.push(...g.sources);
      h.confidence = best(h.confidence, g.confidence);
      h.allPrivate = h.allPrivate && g.allPrivate;
      groups.residence.delete(k);
    }
    const finish = (g) => {
      // "former stockman" in a death entry says nothing about when: its year counts only if that is all we have
      if (g.formerYears) { if (!g.years.length) g.years = [...new Set(g.formerYears)]; delete g.formerYears; }
      delete g.parishOnly;
      g.years.sort((a, b) => a - b);
      g.from = g.years[0] ?? null;
      g.to = g.years.length ? g.years[g.years.length - 1] : null;
      // the same record is often cited by several findings (a baptism and a summary): keep it once,
      // preferring the finding filed on this person's own page, then the better-rated one
      const byRec = new Map();
      for (const src of g.sources) {
        const k = src.origin !== 'research' ? `${src.origin}|${src.date}` : `${src.date || src.findingId}`;
        const prev = byRec.get(k);
        const score = (x) => (x.foundOn === id ? 10 : 0) + (RANK[x.confidence] || 0);
        if (!prev || score(src) > score(prev)) byRec.set(k, src);
      }
      const sk = (x) => x.iso || String(yearOf({ raw: x.date }) ?? '9999');
      g.sources = [...byRec.values()].sort((a, b) => sk(a).localeCompare(sk(b)));
      if (g.allPrivate) g.privateDetails = true;
      delete g.allPrivate;
      if (g.originals && !g.originals.length) delete g.originals;
      if (g.addresses && !g.addresses.length) delete g.addresses;
      if (g.places && !g.places.length) delete g.places;
      if (g.former === false) delete g.former;
      return g;
    };
    const order = (a, b) => (a.from ?? 9999) - (b.from ?? 9999) || (a.to ?? 9999) - (b.to ?? 9999);
    const p = tree.people[id];
    const occ = [...groups.occupation.values()].map(finish).sort(order);
    const res = [...groups.residence.values()].map(finish).sort(order);
    if (occ.length) p.occupations = occ;
    if (res.length) p.residences = res;
    people++;
  }
  return { facts, unlinked, people };
}
