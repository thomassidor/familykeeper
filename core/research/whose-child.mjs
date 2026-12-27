// What the tree and the records already say about the questions a tree fix asks with a yes: who a child's other parent
// is, and whether somebody new is the one like them who is in the tree. So the reader sees how likely each answer is and
// why, and need not know it themselves. Plain code, no model; codes only, the page has the words.
//
//   coupleIn(text, given, { child })   the other half of a couple that a finding names: "daughter of Karol Sidor and
//                                      Rozalia Sratwa" gives "Rozalia Sratwa" for Karol; null when it names nobody, or two
//   sameNamed(fields, name)            true, false, or null when it cannot be told: is the name a record gives theirs?
//   hintsOf({ change, view, person, finding, people, families })
//        -> { family: { <family id>|new: { likely, code, … } }, alike: { <person id>: { likely, code, … } }, pick, another }
//             likely   true, false, or null (nothing speaks for or against)
//             pick     the one family that is likely: chosen beforehand on the page
//             another  true when everybody like them in the tree is somebody else for certain
//
// Nothing is decided here: the page shows it, and the family says yes.

import { nameKeys, otherNames, sameFamily, nearKey, wordsOf } from './record-names.mjs';
import { fieldsOf } from '../person-fields.mjs';
import { nameOf } from '../tree-edit.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const NAME = String.raw`\p{Lu}[\p{L}'’.-]+(?:\s+\(?\p{Lu}[\p{L}'’.-]+\)?){0,3}`;
const COUPLE = new RegExp(String.raw`(?<!\p{L})(${NAME})\s+(?:and|&|og|und)\s+(?:(?:his|her)\s+(?:\p{Ll}+\s+)?(?:wife|husband),?\s+)?(${NAME})`, 'gu');
// "and" ties a couple only where the words say so: a child of theirs before it, or something of theirs after it
const BEFORE = /(?<!\p{L})(?:sons?|daughters?|child|children|twins?|baby|parents?|born to)(?!\p{L})[^.;]{0,30}$/iu;
const AFTER = /^\s*(?:had|were (?:the )?(?:parents|married)|married|became (?:the )?parents)(?!\p{L})/iu;
const BY = new RegExp(String.raw`(?<!\p{L})(?:[Ss]ons?|[Dd]aughters?|[Cc]hild|[Cc]hildren)(?:\s+\p{Lu}[\p{L}-]+){0,3}\s+\(?by\s+(${NAME})`, 'gu');

/** Are two words one name: the same sound, or one that stands for the other (Rosalia, Rozalia)? */
const one = (a, b) => a === b || otherNames(a, 'books').includes(b) || sameFamily(a, b);
const close = (a, b) => one(a, b) || (Math.min(a.length, b.length) > 5 && nearKey(a, b) < 2);

export function sameNamed(fields, name) {
  const said = nameKeys(name), given = nameKeys(fields?.given), family = [fields?.surname, fields?.marriedSurname].flatMap((x) => nameKeys(x));
  if (!said.length || !given.length) return null;
  const first = given.some((g) => one(g, said[0]));
  if (!first) return given.some((g) => said.some((s) => close(g, s))) ? null : false;
  if (said.length < 2 || !family.length) return said.length < 2 && family.length ? true : null;
  return said.slice(1).some((s) => family.some((f) => close(f, s))) ? true : null;   // the same first name, but another surname: no telling
}

export function coupleIn(text, given, { child = '' } = {}) {
  const first = nameKeys(given)[0], kid = nameKeys(child)[0], found = [];
  if (!first) return null;
  const clean = (s) => s.replace(/['’]s?$/u, '').replace(/[.()]/g, '').trim();
  const isAnchor = (s) => one(first, nameKeys(s)[0] || '');
  const take = (s) => {
    const name = clean(s), keys = nameKeys(name);
    // "Karol and Maria": the child itself, not the mother
    if (keys.length && !isAnchor(name) && !(keys.length === 1 && kid && one(kid, keys[0]))) found.push(name);
  };
  for (const s of arr(text).map((x) => String(x || ''))) {
    for (const m of s.matchAll(COUPLE)) {
      const after = s.slice(m.index + m[0].length);
      if (!BEFORE.test(s.slice(0, m.index)) && !AFTER.test(after) && !/['’]s?$/u.test(m[2])) continue;
      const [a, b] = [clean(m[1]), clean(m[2])];
      if (isAnchor(a)) take(b); else if (isAnchor(b)) take(a);
    }
    for (const m of s.matchAll(BY)) take(m[1]);
  }
  const best = [...found].sort((a, b) => wordsOf(b).length - wordsOf(a).length)[0];
  if (!best) return null;
  const [g, sur] = [nameKeys(best)[0], nameKeys(best).at(-1)];
  // two names that are not one another's: the finding speaks of two couples
  return found.every((x) => { const k = nameKeys(x); return close(k[0], g) && (k.length < 2 || close(k.at(-1), sur)); }) ? best : null;
}

const year = (p) => p?.birth?.date?.year || null, diedIn = (p) => p?.death?.date?.year || null;
const textsOf = (f) => [f?.title, f?.description];

export function hintsOf({ change, view, person, finding = null, people = {}, families = {} }) {
  const anchor = people[person], rel = view?.relative && !view.relative.same ? view.relative : null;
  if (!anchor || (!rel && !view?.spouse)) return null;
  const out = { family: {}, alike: {} }, me = fieldsOf(anchor);
  const childBorn = rel?.as === 'child' ? rel.born?.year || null : null;
  /** What the records call the other parent of a child who is in the tree already. */
  const saidOf = (id) => {
    const names = arr(people[id]?.research?.findings).map((f) => coupleIn(textsOf(f), me.given, { child: people[id].name?.given })).filter(Boolean);
    return names.sort((a, b) => wordsOf(b).length - wordsOf(a).length)[0] || null;
  };
  const siblings = (fid) => arr(families[fid]?.children).map((id) => ({ id, name: people[id]?.name?.given || nameOf(people[id], id), said: saidOf(id) })).filter((x) => x.said);

  if (arr(view.families).length && rel?.as === 'child') {
    const said = String(change?.otherParent || '').trim() || coupleIn(textsOf(finding), me.given, { child: change?.relative?.person?.given || rel.name });
    const quoted = new Set(nameKeys(finding?.quote));
    const inQuote = (x) => { const [g, s] = [nameKeys(x.given)[0], nameKeys(x.surname)[0]]; return Boolean(g && s) && [g, s].every((k) => [...quoted].some((q) => one(k, q))); };
    for (const f of view.families) {
      const fam = families[f.id], partner = f.partner && people[[fam?.husband, fam?.wife].find((x) => x && x !== person)];
      let hint = null;
      if (partner) {
        const x = fieldsOf(partner), same = said ? sameNamed(x, said) : null, b = year(partner), d = diedIn(partner);
        if (same) hint = { likely: true, code: 'named', name: said };
        else if (same === false) hint = { likely: false, code: 'names-other', name: said };
        else if (childBorn && b && childBorn - b < 13) hint = { likely: false, code: 'too-young', age: childBorn - b, born: b };
        else if (childBorn && b && x.sex === 'F' && childBorn - b > 52) hint = { likely: false, code: 'too-old', age: childBorn - b };
        else if (childBorn && d && childBorn > d + (x.sex === 'F' ? 0 : 1)) hint = { likely: false, code: 'dead', died: d };
        else if (!said && inQuote(x)) hint = { likely: true, code: 'named', name: f.partner };
        else if (!said && change?.family === 'new') hint = { likely: false, code: 'researcher' };
      } else if (said) {
        // the children without another parent in the tree: do their records name the same one?
        const kids = siblings(f.id), agree = kids.filter((k) => sameNamed(split(k.said), said) || sameNamed(split(said), k.said));
        if (agree.length) hint = { likely: true, code: 'same-named', name: [said, agree[0].said].sort((a, b) => b.length - a.length)[0], child: agree[0].name };
        else if (kids.length && kids.every((k) => sameNamed(split(k.said), said) === false)) hint = { likely: false, code: 'sibling-other', name: kids[0].said, child: kids[0].name };
      }
      out.family[f.id] = hint || { likely: null, code: 'silent' };
    }
    const all = Object.values(out.family);
    if (all.some((h) => h.likely)) out.family.new = { likely: false, code: 'silent' };
    else if (said && all.every((h) => h.likely === false)) out.family.new = { likely: true, code: 'not-in-tree', name: said };
    else out.family.new = { likely: null, code: 'silent' };
  } else if (arr(view.families).length && view.spouse) {
    // a new partner of an only parent: do the records of the children name them?
    const them = typeof change?.spouse === 'string' ? fieldsOf(people[view.spouse.id] || {}) : { given: change?.spouse?.given, surname: change?.spouse?.surname, marriedSurname: change?.spouse?.marriedSurname };
    for (const f of view.families) {
      const kids = siblings(f.id).map((k) => ({ ...k, same: sameNamed(them, k.said) })), yes = kids.find((k) => k.same), no = kids.find((k) => k.same === false);
      out.family[f.id] = yes && !no ? { likely: true, code: 'child-names', name: yes.said, child: yes.name } : no && !yes ? { likely: false, code: 'sibling-other', name: no.said, child: no.name } : { likely: null, code: 'silent' };
    }
    const all = Object.values(out.family);
    out.family.new = { likely: all.some((h) => h.likely) ? false : all.length && all.every((h) => h.likely === false) ? true : null, code: 'silent' };
  }
  const likely = Object.entries(out.family).filter(([, h]) => h.likely);
  if (likely.length === 1) out.pick = likely[0][0];

  for (const a of arr(rel?.alike)) {
    const p = people[a.id], parents = [...new Set(arr(p?.childOf).map((x) => families[x]).filter(Boolean).flatMap((f) => [f.husband, f.wife]))].filter((x) => people[x]);
    const who = parents.map((x) => nameOf(people[x], x)), b = year(p), born = rel.born?.year || null, kid = year(anchor);
    const exact = (d) => (d?.year && d.month && d.day ? `${d.year}-${d.month}-${d.day}` : null), days = [exact(p?.birth?.date), exact(rel.born)];
    let hint = { likely: null, code: b || diedIn(p) || who.length ? 'open' : 'nothing-known' };
    if (rel.as === 'child' && parents.length && !parents.includes(person)) hint = { likely: false, code: 'other-parents' };
    else if (rel.as === 'parent' && b && kid && kid - b < 13) hint = { likely: false, code: 'too-young', age: kid - b, born: b };
    else if (days[0] && days[0] === days[1]) hint = { likely: true, code: 'same-day' };
    else if (days[0] && days[1]) hint = { likely: null, code: 'other-day' };
    else if (born && diedIn(p) && diedIn(p) < born) hint = { likely: false, code: 'dead', died: diedIn(p) };
    out.alike[a.id] = { ...hint, parents: who };
  }
  const alike = Object.values(out.alike);
  if (alike.length && alike.every((h) => h.likely === false)) out.another = true;
  return out;
}

/** A name as fields: the last word is the surname. */
function split(name) {
  const w = String(name).trim().split(/\s+/);
  return { given: w.length > 1 ? w.slice(0, -1).join(' ') : w[0] || '', surname: w.length > 1 ? w.at(-1) : '' };
}
