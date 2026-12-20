// How two people in the tree are related: by blood (through birth and adoptive parents), or by
// marriage one step away (a relative's spouse, a spouse's relative). Words in English, from the
// first person's side: relationship(a, b).words is what b is to a ("second cousin once removed").
// In Danish the words are built from the path instead (see "Danish" below), because Danish names the
// side ("farfar", "moster") and often says it through a relative ("din fars fætter").
import * as D from './data.js';
import { t, language } from './i18n.js';

const BLOOD = new Set(['birth', 'adopted']);
const MAX_UP = 40;

/** Map(id -> { d: generations up from `id`, via: the child it was reached through }). */
function ancestors(id) {
  const out = new Map([[id, { d: 0, via: null }]]);
  const queue = [id];
  while (queue.length) {
    const x = queue.shift();
    const p = D.person(x), d = out.get(x).d;
    if (d >= MAX_UP) continue;
    for (const f of D.parentFamilies(p)) {
      if (!BLOOD.has(D.parentKind(p, f.id))) continue;
      for (const pid of [f.husband, f.wife]) if (pid && D.person(pid) && !out.has(pid)) { out.set(pid, { d: d + 1, via: x }); queue.push(pid); }
    }
  }
  return out;
}

const pick = (p, m, f, n) => (p?.sex === 'M' ? m : p?.sex === 'F' ? f : n);
const greats = (n) => (n <= 0 ? '' : n === 1 ? 'great-' : n === 2 ? 'great-great-' : `${n}× great-`);
const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinal = (n) => ORD[n] || `${n}th`;
const TIMES = ['', 'once', 'twice', 'three times'];
const times = (n) => TIMES[n] || `${n} times`;

/** What someone `up` generations above a common ancestor's line and `down` below it is called: b's word. */
export function bloodWord(up, down, b, half = false) {
  if (!up && !down) return 'yourself';
  if (!up) return down === 1 ? pick(b, 'son', 'daughter', 'child') : `${greats(down - 2)}${pick(b, 'grandson', 'granddaughter', 'grandchild')}`;
  if (!down) return up === 1 ? pick(b, 'father', 'mother', 'parent') : `${greats(up - 2)}${pick(b, 'grandfather', 'grandmother', 'grandparent')}`;
  if (up === 1 && down === 1) return `${half ? 'half-' : ''}${pick(b, 'brother', 'sister', 'sibling')}`;
  if (up === 1) return `${half ? 'half-' : ''}${greats(down - 2)}${pick(b, 'nephew', 'niece', 'nephew or niece')}`;
  if (down === 1) return `${half ? 'half-' : ''}${greats(up - 2)}${pick(b, 'uncle', 'aunt', 'uncle or aunt')}`;
  const removed = Math.abs(up - down);
  return `${half ? 'half ' : ''}${ordinal(Math.min(up, down) - 1)} cousin${removed ? ` ${times(removed)} removed` : ''}`;
}

/** By blood: { up, down, path: [a … common ancestor … b], ancestor, half, words } or null. */
export function bloodRelation(aId, bId) {
  if (!D.person(aId) || !D.person(bId)) return null;
  const A = ancestors(aId), B = ancestors(bId);
  let best = null;
  for (const [id, a] of A) {
    const b = B.get(id);
    if (!b) continue;
    const s = a.d + b.d;
    if (!best || s < best.s || (s === best.s && a.d < best.up)) best = { id, s, up: a.d, down: b.d };
  }
  if (!best) return null;
  const line = (M, from) => { const out = []; for (let x = from; x; x = M.get(x).via) out.push(x); return out; };   // ancestor → … → the person
  const upLine = line(A, best.id).reverse();   // a → … → ancestor
  const downLine = line(B, best.id);           // ancestor → … → b
  const path = [...upLine, ...downLine.slice(1)];
  // half: the two lines leave the common ancestor through different families (another partner)
  let half = false;
  if (best.up && best.down) {
    const ca = D.person(best.id);
    const famOf = (child) => D.spouseFamilies(ca).find((f) => (f.children || []).includes(child))?.id;
    half = famOf(upLine.at(-2)) !== famOf(downLine[1]);
  }
  const rel = { kind: 'blood', up: best.up, down: best.down, path, ancestor: best.id, half, words: bloodWord(best.up, best.down, D.person(bId), half) };
  return language() === 'da' ? withDa(rel, daBlood(best.up, best.down, path, half)) : rel;
}

const spousesOf = (id) => D.spouseFamilies(D.person(id)).map((f) => D.spouseIn(f, D.person(id))).filter(Boolean).map((p) => p.id);
const possessive = (p) => `${pick(p, 'husband', 'wife', 'partner')}'s`;

/**
 * How b is related to a: { kind: 'self' | 'blood' | 'spouse' | 'in-law', words, path: [ids from a to b],
 * … }, or null when the tree knows no relationship.
 */
export function relationship(aId, bId) {
  const a = D.person(aId), b = D.person(bId);
  if (!a || !b) return null;
  if (aId === bId) return { kind: 'self', words: 'yourself', path: [aId] };
  const blood = bloodRelation(aId, bId);
  if (blood) return blood;
  const da = language() === 'da';
  if (spousesOf(aId).includes(bId)) {
    const rel = { kind: 'spouse', words: pick(b, 'husband', 'wife', 'partner'), path: [aId, bId] };
    return da ? withDa(rel, daNp(daSpouse(b))) : rel;
  }
  const options = [];
  // b is the spouse of a's relative r
  for (const r of spousesOf(bId)) {
    const rel = bloodRelation(aId, r);
    if (!rel || rel.up + rel.down === 0) continue;
    const special = rel.up === 0 && rel.down === 1 ? pick(b, 'son-in-law', 'daughter-in-law', 'child-in-law')
      : rel.up === 1 && rel.down === 1 ? pick(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law')
      : rel.up === 1 && rel.down === 0 ? pick(b, 'stepfather', 'stepmother', 'step-parent')
      : null;
    const opt = { kind: 'in-law', words: special || `${pick(b, 'husband', 'wife', 'partner')} of {your} ${rel.words}`, path: [...rel.path, bId], cost: rel.up + rel.down + 1, via: r };
    options.push(da ? withDa(opt, daSpouseOf(rel, b)) : opt);
  }
  // b is a relative of a's spouse s
  for (const s of spousesOf(aId)) {
    const rel = bloodRelation(s, bId);
    if (!rel || rel.up + rel.down === 0) continue;
    const special = rel.up === 1 && rel.down === 0 ? pick(b, 'father-in-law', 'mother-in-law', 'parent-in-law')
      : rel.up === 1 && rel.down === 1 ? pick(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law')
      : rel.up === 0 && rel.down === 1 ? pick(b, 'stepson', 'stepdaughter', 'stepchild')
      : null;
    const opt = { kind: 'in-law', words: special || `${possessive(D.person(s))} ${rel.words}`, path: [aId, ...rel.path], cost: rel.up + rel.down + 1, via: s };
    options.push(da ? withDa(opt, daOfSpouse(rel, D.person(s), b)) : opt);
  }
  options.sort((x, y) => x.cost - y.cost);
  return options[0] || null;
}

/** One step of a path, for showing: what `to` is to `from` ("father", "daughter", "wife"; Danish "far" …). */
export function stepWord(fromId, toId) {
  const from = D.person(fromId), to = D.person(toId);
  const da = language() === 'da';
  if (D.parentFamilies(from).some((f) => f.husband === toId || f.wife === toId)) return da ? pick(to, 'far', 'mor', 'forælder') : pick(to, 'father', 'mother', 'parent');
  if (D.parentFamilies(to).some((f) => f.husband === fromId || f.wife === fromId)) return da ? pick(to, 'søn', 'datter', 'barn') : pick(to, 'son', 'daughter', 'child');
  return da ? daSpouse(to) : pick(to, 'husband', 'wife', 'partner');
}
/** One step of a path with the name of the one it starts from: "father of Thomas", Danish "Thomas' far". */
export function stepOf(fromId, toId, name) {
  return language() === 'da' ? `${gen(name)} ${stepWord(fromId, toId)}` : `${stepWord(fromId, toId)} of ${name}`;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The relationship said from `owner`'s side (a name), or from yours (owner null): "your niece", "the wife of Thomas’s nephew". */
function phrase(rel, owner) {
  if (rel.da) return rel.words.replace('{your}', owner == null ? (rel.da.g === 'n' ? 'dit' : 'din') : gen(owner));
  const own = owner == null ? 'your' : `${owner}’s`;
  return rel.words.includes('{your}') ? `the ${rel.words.replace('{your}', own)}` : `${own} ${rel.words}`;
}

/** For a person page: what this person is to you ("Your second cousin", "Husband of your niece"). */
export function toYou(rel) {
  if (!rel) return null;
  if (rel.kind === 'self') return t('This is you');
  if (rel.da) return cap(phrase(rel, null));
  return rel.words.includes('{your}') ? cap(rel.words.replace('{your}', 'your')) : `Your ${rel.words}`;
}

/** A sentence: what b is to you ("Alice is your daughter."). */
export function yourSentence(rel, bName) {
  if (rel.kind === 'self') return t('This is you.');
  return t('{name} is {words}.', { name: bName, words: phrase(rel, null) });
}

/** A sentence: what b is to a, by name ("Alice is Thomas's daughter"). */
export function describe(rel, aName, bName) {
  if (!rel) return t('The tree knows no relationship between {a} and {b}.', { a: aName, b: bName });
  if (rel.kind === 'self') return t('{a} and {b} are the same person.', { a: aName, b: bName });
  return t('{name} is {words}.', { name: bName, words: phrase(rel, aName) });
}

// ---------- Danish ----------
// A Danish phrase is { text, g, chain }. text has {your} where "din"/"dit" or a name's genitive goes;
// g is the gender of the word right after {your} ('n' takes "dit": barn, barnebarn …; 'c' "din");
// chain: the text is a plain chain of genitives ("{your} fars fætter"), so one more can go on its end
// ("{your} fars fætters kone"); otherwise a word goes in front ("kone til {your} fætter i 2. led").

const gen = (s) => (/[sxz]$/i.test(s) ? `${s}'` : `${s}s`);
const oneWord = (s) => !/\s/.test(s);
const daNp = (word) => ({ text: `{your} ${word}`, g: /barn$/.test(word.split(' ')[0]) ? 'n' : 'c', chain: oneWord(word) });
/** `head` (a word) of the one `whose` names: "{your} fars fætter", or "søn af {your} fætter i 2. led". */
const daOf = (head, whose, prep = 'af') => (whose.chain
  ? { text: `${gen(whose.text)} ${head}`, g: whose.g, chain: oneWord(head) }
  : { text: `${head} ${prep} ${whose.text}`, g: whose.g, chain: false });
const withDa = (rel, da) => ({ ...rel, words: da.text, da });

const daSpouse = (p) => pick(p, 'mand', 'kone', 'ægtefælle');
const daSib = (p, half) => `${half ? 'halv' : ''}${pick(p, 'bror', 'søster', 'søskende')}`;
function daCousin(p, n, half) {
  const w = half ? pick(p, 'halvfætter', 'halvkusine', 'halvfætter eller halvkusine') : pick(p, 'fætter', 'kusine', 'fætter eller kusine');
  return n > 1 ? `${w} i ${n}. led` : w;
}
/** The ancestor k generations up the path (path[k]), from path[0]: far, farmor, oldefar, tipoldefar … */
function daUp(k, path) {
  const p = D.person(path[k]);
  if (k === 1) return pick(p, 'far', 'mor', 'forælder');
  if (k === 2) {
    const side = pick(D.person(path[1]), 'far', 'mor', null), w = pick(p, 'far', 'mor', null);
    return side && w ? side + w : `bedste${w || 'forælder'}`;
  }
  if (k <= 6) return `${'tip-'.repeat(Math.max(0, k - 4))}${k >= 4 ? 'tip' : ''}olde${pick(p, 'far', 'mor', 'forælder')}`;
  return `${pick(p, 'forfader', 'formoder', 'ane')} ${k} generationer tilbage`;
}
/** A descendant k generations down: søn, barnebarn, oldebarn, tipoldebarn … */
function daDown(k, p) {
  if (k === 1) return pick(p, 'søn', 'datter', 'barn');
  if (k <= 6) return `${'tip-'.repeat(Math.max(0, k - 4))}${k >= 4 ? 'tip' : ''}${k >= 3 ? 'olde' : 'barne'}barn`;
  return `efterkommer ${k} generationer frem`;
}
/** By blood, the Danish for what path.at(-1) is to path[0]. */
function daBlood(up, down, path, half) {
  const b = D.person(path.at(-1));
  if (!up && !down) return { text: 'dig selv', g: 'c', chain: false };
  if (!down) return daNp(daUp(up, path));
  if (!up) return daNp(daDown(down, b));
  if (up === 1 && down === 1) return daNp(daSib(b, half));
  if (up === 1) {   // a sibling's child, grandchild …
    if (!half && down === 2) return daNp(pick(b, 'nevø', 'niece', 'nevø eller niece'));
    if (!half && down === 3) return daNp(pick(b, 'grandnevø', 'grandniece', 'grandnevø eller grandniece'));
    return daOf(daDown(down - 1, b), daNp(daSib(D.person(path[2]), half)));
  }
  if (down === 1) {   // a parent's, grandparent's … brother or sister
    if (!half && up === 2) {
      const side = pick(D.person(path[1]), 'far', 'mor', null);
      const w = side === 'far' ? pick(b, 'farbror', 'faster', null) : side === 'mor' ? pick(b, 'morbror', 'moster', null) : pick(b, 'onkel', 'tante', null);
      if (w) return daNp(w);
      return side ? daOf('søskende', daNp(side)) : daNp('onkel eller tante');
    }
    if (!half && up === 3) return daNp(pick(b, 'grandonkel', 'grandtante', 'grandonkel eller grandtante'));
    return daOf(daSib(b, half), daNp(daUp(up - 1, path)));
  }
  // cousins; across generations said through the relative between: "din fars fætter", "din kusines søn"
  if (up === down) return daNp(daCousin(b, up - 1, half));
  if (up > down) return daOf(daCousin(b, down - 1, half), daNp(daUp(up - down, path)));
  return daOf(daDown(down - up, b), daNp(daCousin(D.person(path[2 * up]), up - 1, half)));
}
/** b is married to your relative (rel): svigersøn, svoger, stedmor, or "{your} nieces mand". */
function daSpouseOf(rel, b) {
  const special = rel.up === 0 && rel.down === 1 ? pick(b, 'svigersøn', 'svigerdatter', 'svigerbarn')
    : rel.up === 1 && rel.down === 1 ? pick(b, 'svoger', 'svigerinde', 'svoger eller svigerinde')
    : rel.up === 1 && rel.down === 0 ? pick(b, 'stedfar', 'stedmor', 'stedforælder')
    : null;
  return special ? daNp(special) : daOf(daSpouse(b), rel.da, 'til');
}
/** b is a relative (rel) of your spouse s: svigerfar, svoger, steddatter, or "{your} kones fætter". */
function daOfSpouse(rel, s, b) {
  const special = rel.up === 1 && rel.down === 0 ? pick(b, 'svigerfar', 'svigermor', 'svigerforælder')
    : rel.up === 1 && rel.down === 1 ? pick(b, 'svoger', 'svigerinde', 'svoger eller svigerinde')
    : rel.up === 0 && rel.down === 1 ? pick(b, 'stedsøn', 'steddatter', 'stedbarn')
    : null;
  return special ? daNp(special) : { text: rel.da.text.replace('{your}', `{your} ${gen(daSpouse(s))}`), g: 'c', chain: rel.da.chain };
}
