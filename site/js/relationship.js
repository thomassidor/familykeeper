// How two people in the tree are related: by blood (through birth and adoptive parents), or by
// marriage one step away (a relative's spouse, a spouse's relative). Words in English, from the
// first person's side: relationship(a, b).words is what b is to a ("second cousin once removed").
import * as D from './data.js';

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
  return { kind: 'blood', up: best.up, down: best.down, path, ancestor: best.id, half, words: bloodWord(best.up, best.down, D.person(bId), half) };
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
  if (spousesOf(aId).includes(bId)) return { kind: 'spouse', words: pick(b, 'husband', 'wife', 'partner'), path: [aId, bId] };
  const options = [];
  // b is the spouse of a's relative r
  for (const r of spousesOf(bId)) {
    const rel = bloodRelation(aId, r);
    if (!rel || rel.up + rel.down === 0) continue;
    const special = rel.up === 0 && rel.down === 1 ? pick(b, 'son-in-law', 'daughter-in-law', 'child-in-law')
      : rel.up === 1 && rel.down === 1 ? pick(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law')
      : rel.up === 1 && rel.down === 0 ? pick(b, 'stepfather', 'stepmother', 'step-parent')
      : null;
    options.push({ kind: 'in-law', words: special || `${pick(b, 'husband', 'wife', 'partner')} of {your} ${rel.words}`, path: [...rel.path, bId], cost: rel.up + rel.down + 1, via: r });
  }
  // b is a relative of a's spouse s
  for (const s of spousesOf(aId)) {
    const rel = bloodRelation(s, bId);
    if (!rel || rel.up + rel.down === 0) continue;
    const special = rel.up === 1 && rel.down === 0 ? pick(b, 'father-in-law', 'mother-in-law', 'parent-in-law')
      : rel.up === 1 && rel.down === 1 ? pick(b, 'brother-in-law', 'sister-in-law', 'sibling-in-law')
      : rel.up === 0 && rel.down === 1 ? pick(b, 'stepson', 'stepdaughter', 'stepchild')
      : null;
    options.push({ kind: 'in-law', words: special || `${possessive(D.person(s))} ${rel.words}`, path: [aId, ...rel.path], cost: rel.up + rel.down + 1, via: s });
  }
  options.sort((x, y) => x.cost - y.cost);
  return options[0] || null;
}

/** One step of a path, for showing: what `to` is to `from` ("father", "daughter", "wife"). */
export function stepWord(fromId, toId) {
  const from = D.person(fromId), to = D.person(toId);
  if (D.parentFamilies(from).some((f) => f.husband === toId || f.wife === toId)) return pick(to, 'father', 'mother', 'parent');
  if (D.parentFamilies(to).some((f) => f.husband === fromId || f.wife === fromId)) return pick(to, 'son', 'daughter', 'child');
  return pick(to, 'husband', 'wife', 'partner');
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/** For a person page: what this person is to you ("Your second cousin", "Husband of your niece"). */
export function toYou(rel) {
  if (!rel) return null;
  if (rel.kind === 'self') return 'This is you';
  return rel.words.includes('{your}') ? cap(rel.words.replace('{your}', 'your')) : `Your ${rel.words}`;
}

/** A sentence: what b is to a, by name ("Alice is Thomas's daughter"). */
export function describe(rel, aName, bName) {
  if (!rel) return `The tree knows no relationship between ${aName} and ${bName}.`;
  if (rel.kind === 'self') return `${aName} and ${bName} are the same person.`;
  const own = `${aName}’s`;
  return rel.words.includes('{your}') ? `${bName} is the ${rel.words.replace('{your}', own)}.` : `${bName} is ${own} ${rel.words}.`;
}
