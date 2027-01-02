// Lines of ancestors that reach past the tree: a finding can add a parent to a person who is not in the tree yet, but
// whom another finding adds. So research can go on from a parent it found to that parent's parents
// before the family has said yes to the first, and the family answers for the whole line at once.
//
// There is no store of its own for these people. A tree fix says `on: <finding id>` (or `on: #<tree fix>`) in its
// payload: its change is made to the person that one adds. payload.person stays somebody in the tree: the one the line hangs on.
//
//   addsSomebody(change)        does it add somebody new, as a parent or child?
//   whoIs(db, finding)          the person a finding adds: { person } once in the tree, { waits: <proposal> } while the
//                               family has not answered, { gone: true } when they said no or it is not stored
//   subjectOfFix(db, payload)   the same for whom a tree fix changes: the person of the tree, or the one its `on` adds
//   refsOf(fixes)               what `on` can name each of these fixes by: its number, and its finding
//   anchorOf(db, finding)       the person in the tree a line hangs on, through every link below it
//   linesOf(proposals)          the open tree fixes that hang together: [{ root, steps: [{ id, on, depth }] }]
//   lineBelow(db, id)           what has to be approved first for a tree fix, the nearest to the tree first
//   newNames(db, people)        who waits to be added near these people, for a researcher's brief

import * as S from './store.mjs';
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { relativeLike } from '../tree-edit.mjs';
import { versionsOf, withinOf } from './versions.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const P = (s) => { try { return JSON.parse(s); } catch { return null; } };
export const addsSomebody = (c) => Boolean(c?.relative && c.relative.person && typeof c.relative.person === 'object');
const named = (p) => [p?.given, p?.surname].filter(Boolean).join(' ');

/**
 * What `on` can name a fix by, among these fixes: its own number (#12), and its finding. A finding means the fix made
 * from it as it was recorded; when there is none, the first step a line was drawn with from it (a finding can name
 * both parents, and each is a step then: only the number tells them apart). Map of name -> fix.
 */
export function refsOf(fixes) {
  const out = new Map(), steps = new Map();
  for (const p of fixes.filter((x) => addsSomebody(x.payload?.change)).sort((a, b) => a.id - b.id)) {
    out.set(`#${p.id}`, p);
    const f = p.payload.finding, into = p.payload.step ? steps : out;
    if (f && !into.has(f)) into.set(f, p);
  }
  for (const [f, p] of steps) if (!out.has(f)) out.set(f, p);
  return out;
}

/** The tree fix that adds the person of a finding: the one that waits or was approved before one that was turned down. */
export function fixOf(db, finding) {
  if (/^#\d+$/.test(finding || '')) { const p = S.getProposal(db, Number(finding.slice(1))); return p?.kind === 'tree-fix' && addsSomebody(p.payload?.change) ? { id: p.id, state: p.state, payload: p.payload } : null; }
  const rows = db.raw.prepare("SELECT id, state, payload FROM proposals WHERE kind = 'tree-fix' AND json_extract(payload, '$.finding') = ? ORDER BY id").all(String(finding || ''))
    .map((r) => ({ id: r.id, state: r.state, payload: P(r.payload) || {} })).filter((r) => addsSomebody(r.payload.change));
  // among those that wait, the one the page hangs a line on (refsOf)
  const of = (state) => refsOf(rows.filter((r) => r.state === state)).get(String(finding)) || null;
  return of('open') || of('approved') || rows.at(-1) || null;
}

/** The stored finding itself, or null. */
function findingOf(db, id) {
  const group = String(id || '').replace(/-f\d+$/, ''), file = `research/${group}.json`, vfs = dbVfs(db);
  if (!/^[a-z0-9-]+$/i.test(group) || !vfs.exists(file)) return null;
  for (const [person, p] of Object.entries(vfs.json(file)?.people || {})) { const f = arr(p.findings).find((x) => x.id === id); if (f) return { person, f }; }
  return null;
}

export function whoIs(db, finding, { tree = null, seen = new Set() } = {}) {
  if (seen.has(finding)) return { gone: true };
  seen.add(finding);
  const fix = fixOf(db, finding);
  tree ||= JSON.parse(treeJson(db).json);
  const get = { person: (id) => tree.people[id] || null, family: (id) => tree.families[id] || null };
  if (fix?.state === 'open') {
    // a parent who came into the tree another way (another version of the same finding was approved) is there already
    const r = fix.payload.change.relative, base = r.as === 'parent' && subjectOfFix(db, fix.payload, { tree, seen: new Set(seen) }).person;
    const there = base && relativeLike(get, tree.people[base], 'parent', r.person);
    return there ? { person: there.id } : { waits: fix };
  }
  const alias = (id) => (tree.people[id] ? id : tree.merged?.[id]);
  const there = alias(fix?.payload.applied?.relative) || alias(findingOf(db, finding)?.f.relative?.inTreeId);
  if (there) return { person: there };
  // the family added them by hand, or the tree had them already
  const base = fix && fix.state !== 'rejected' && subjectOfFix(db, fix.payload, { tree, seen: new Set(seen) }).person;
  const like = base && relativeLike(get, tree.people[base], fix.payload.change.relative.as, fix.payload.change.relative.person);
  if (like) return { person: like.id };
  // another finding says the same with more in it, and that one stayed on the list
  const other = fix?.state === 'withdrawn' && fix.payload.crosscheck?.like?.id && S.getProposal(db, fix.payload.crosscheck.like.id);
  return other?.payload?.finding ? whoIs(db, other.payload.finding, { tree, seen }) : { gone: true };
}

export function subjectOfFix(db, payload, opts = {}) {
  if (payload?.on) return whoIs(db, payload.on, opts);
  const tree = opts.tree || JSON.parse(treeJson(db).json), id = payload?.person;
  const person = tree.people[id] ? id : tree.merged?.[id];
  return person ? { person } : { gone: true };
}

export function anchorOf(db, finding, seen = new Set()) {
  if (seen.has(finding)) return null;
  seen.add(finding);
  const fix = fixOf(db, finding)?.payload || null;
  return fix?.on ? anchorOf(db, fix.on, seen) : fix?.person || findingOf(db, finding)?.person || null;
}

/** What a tree fix is about, as one word: two are about the same person only when this is the same. */
export const subjectKey = (x) => (x?.on ? `on ${x.on}` : String(x?.person || ''));

/**
 * kept: what the page shows as one item with another is that one (Map of id -> id, withinOf in versions.mjs). hidden: the
 * fixes that stand inside another as another answer. waits(p): is the person it hangs on still to be added?
 */
export function linesOf(proposals, kept = new Map(), { hidden = new Set(), waits = () => true } = {}) {
  const all = proposals.filter((p) => p.kind === 'tree-fix' && p.state === 'open').sort((a, b) => a.id - b.id), open = all.filter((p) => !kept.has(p.id) && !hidden.has(p.id)), byId = new Map(all.map((p) => [p.id, p]));
  const adds = new Map([...refsOf(all)].map(([ref, p]) => [ref, byId.get(kept.get(p.id)) || p]));
  const above = new Map();   // the id of a fix -> those that hang on the person it adds
  for (const p of open) { const base = p.payload?.on && waits(p) && adds.get(p.payload.on); if (base) (above.get(base.id) || above.set(base.id, []).get(base.id)).push(p); }
  const out = [], used = new Set();
  const walk = (p, on, depth, steps) => {
    if (used.has(p.id)) return;
    used.add(p.id);
    steps.push({ id: p.id, on, depth });
    for (const q of above.get(p.id) || []) walk(q, p.id, depth + 1, steps);
  };
  // a line starts at a fix that hangs on nothing open and that something hangs on
  for (const p of open) {
    if ((p.payload?.on && waits(p) && adds.has(p.payload.on)) || !above.has(p.id)) continue;
    const steps = [];
    walk(p, null, 0, steps);
    out.push({ root: p.id, steps });
  }
  return out;
}

export function lineBelow(db, id) {
  const out = [];
  let x = S.getProposal(db, id)?.payload;
  while (x?.on) {
    const { waits } = whoIs(db, x.on);
    if (!waits || waits.id === id || out.some((p) => p.id === waits.id)) break;
    out.unshift(waits);
    x = waits.payload;
  }
  return out;
}

/** The people who wait to be added in a line from one of these people, each once, in the version that says the most: { id, finding, name, as, of, born, died, confidence }. */
export function newNames(db, people, cap = 40) {
  const near = new Set(people), open = S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix' && near.has(p.payload?.person) && addsSomebody(p.payload.change));
  const byRef = new Map([...refsOf(open)].map(([ref, p]) => [ref, p.payload]));
  // research goes on from one version, not from each of them
  const within = withinOf(versionsOf(S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix')));
  return open.filter((p) => !within.has(p.id)).slice(0, cap).map(({ id, payload: x }) => {
    const r = x.change.relative, below = x.on && byRef.get(x.on);
    return { id, finding: x.finding || null, name: named(r.person), as: r.as, of: below ? named(below.change.relative.person) : x.person, onFinding: x.on || null, born: r.person.birthDate || null, died: r.person.deathDate || null, confidence: x.confidence || null };
  });
}
