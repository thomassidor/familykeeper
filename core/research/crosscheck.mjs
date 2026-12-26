// The cross-check of the needs-you queue: plain rules, no model, that take off the list what the tree,
// the plan or a second reading has answered already. It runs after a round (when the round closes, when
// its last second reading is in, and when the planner has answered) and on demand (`familykeeper
// research crosscheck`). It never changes the tree.
//
//   crossCheck(db, { by, dryRun, roundId })   the items it answers: [{ id, kind, title, state, rule, reason, … }]
//   afterRound(db, roundId)                   the same, logged instead of thrown when it fails
//   undoCrossCheck(db, id, { by })            put an item back: it waits for the owner again, and the
//                                             cross-check leaves it alone from then on
//   crossChecked(db)                          what it answered lately, for the page
//   sameQuestions(db, pairs, { roundId })     questions the planner says ask the same: one stays, the other leaves the list
//
// The rules, each kept on the item (payload.crosscheck.rule) with what it rests on:
//   state-already   a lead-state whose lead has that state
//   tree-has-it     a tree-fix whose whole change the tree has
//   like-item       a tree-fix that a newer one for the same person says too, with as much or more about them (a
//                   date made more exact counts: "about 1868", then 1868-08-28); or one like the one just approved
//   (and a same-person whose two are one person by now, or were said to be two on Admin → Duplicates)
//   line-cut        a tree-fix for somebody another item would have added, when that one was turned down (lines.mjs)
//   finding-gone    a check-finding whose finding is no longer stored
//   reading-agrees  a check-finding whose finding a second reading of its image backs up
//   other-page      a check-finding whose image does not show its entry: research looks for the right page (originals.mjs)
//   no-name-needed  a check-finding only because the page does not name the person, of a context finding
//   like-lead       a new-lead like a lead in the plan, like-item: like one that waits already
//   applied         in autonomous mode, a new-lead or lead-state from before it was on: applied, as that
//                   mode does with new ones
//   same-question   a question another one that waits asks too (the planner says which); the answer counts for both
//   findings-answer a lead, a question or a suggested lead that findings answer (compare.mjs: Claude reads, code checks)
//   overtaken       such a lead-state when the lead's state was decided again after it was proposed
// An answered item is 'withdrawn' (nobody has to decide it), one that was applied 'approved'.

import { dbVfs } from '../vfs.mjs';
import { similarText } from '../text.mjs';
import { treeJson } from '../materialize.mjs';
import { policy } from './policy.mjs';
import { queueViews } from './queue.mjs';
import { sameName } from '../tree-edit.mjs';
import * as S from './store.mjs';
import * as O from './orchestrator.mjs';
import { dismissedPairs, pairKey } from '../merge-people.mjs';
import { settleNotes } from './tree-notes.mjs';
import { compareReading, readFor, norm } from './review.mjs';
import { finer, datesApart } from './opinion.mjs';
import { subjectKey, subjectOfFix } from './lines.mjs';
import { planOriginals, planRightPages } from './originals.mjs';

export const ACTOR = 'crosscheck';
const now = () => new Date().toISOString();
const P = (s) => { try { return JSON.parse(s); } catch { return null; } };
const arr = (x) => (Array.isArray(x) ? x : []);

export const REASON = {
  'state-already': (x) => `the lead is ${x.leadState} already`,
  'tree-has-it': () => 'the tree says this already',
  'finding-gone': () => 'the finding is no longer stored',
  'line-cut': () => 'the person it is about was not added to the tree',
  'reading-other': (x) => `second reading ${x.reading} read the day of another event in the record, which says nothing against it`,
  'reading-agrees': (x) => `second reading ${x.reading} of its image agrees (${x.compared.join(', ')})`,
  'other-page': (x) => `its image does not show the entry, and the lead ${x.lead} looks for the right page`,
  'no-name-needed': () => 'it is about the place or the time, so its page need not name the person',
  'like-lead': (x) => `like the lead "${x.like.title}" (${x.like.id})`,
  'like-item': (x) => `like #${x.like.id}, which waits already: "${x.like.title}"`,
  'findings-answer': (x) => `answered by ${x.basis.map((b) => b.finding).join(', ')}`,
  'same-question': (x) => `#${x.like.id} asks the same: "${x.like.title}"`,
  applied: () => 'plan changes apply at once in autonomous mode',
  overtaken: () => "the lead's state was decided again later",
};

const years = (s) => new Set(String(s).match(/\b1[0-9]{3}\b|\b20[0-9]{2}\b/g) || []);
const apart = (a, b) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));

/**
 * Do two leads ask the same? Stricter than when a lead is proposed, as this takes one off the owner's list:
 * most of all their words are the same (similarText, whole), and they are not told apart by what alike titles
 * differ in when they do not ask the same: other people, or other years ("1901 census …", "1911 census …").
 */
export function sameLead(a, b) {
  return similarText(a.title, b.title, { whole: true }) && !apart(new Set(arr(a.people)), new Set(arr(b.people))) && !apart(years(a.title), years(b.title));
}

/** Does the change name something, and only parts the tree can be compared on? (An empty one is not "in the tree already".) */
const comparable = (change, view) => {
  const n = view.fields.length + (view.spouse ? 1 : 0) + (view.marriage ? 1 : 0) + (view.relative ? 1 : 0) + (view.notParents ? 1 : 0);
  return n > 0 && view.fields.length === Object.keys(change.fields || {}).length;
};

const SURE = ['possible', 'probable', 'confirmed'];
const DATE = new Set(['birthDate', 'deathDate', 'date']);
/** Has `all` every value of `part`, or the same date made more exact? */
const has = (all, part) => Object.entries(part || {}).every(([k, v]) => String(all?.[k] ?? '') === String(v ?? '') || (DATE.has(k) && Boolean(v) && finer(v, all?.[k])));
/** Is b the person a is, with as much about them? The names may be spelt a little differently; everything else has to be there. */
function samePersonIn(a, b) {
  if (typeof a === 'string' || typeof b === 'string' || !a || !b) return a === b;
  const { given, surname, about, ...facts } = a;
  return sameName(a, b) && has(b, facts);
}
/** Does tree fix q say all that p does, about the same person, and no less surely? (The same parent, now with a birth date.) */
export function covers(q, p) {
  const a = p.payload, b = q.payload;
  if (subjectKey(a) !== subjectKey(b) || SURE.indexOf(b.confidence) < SURE.indexOf(a.confidence)) return false;
  const { fields, relative, family, spouse, marriage, ...rest } = a.change;
  if (JSON.stringify(rest) !== JSON.stringify(Object.fromEntries(Object.keys(rest).map((k) => [k, b.change[k]]))) || !has(b.change.fields, fields)) return false;
  if ((spouse && !samePersonIn(spouse, b.change.spouse)) || (marriage && !(b.change.marriage && has(b.change.marriage, marriage)))) return false;
  if (!relative) return Object.keys({ ...fields, ...rest }).length > 0 || Boolean(spouse || marriage);   // an empty one is for the owner
  const r = b.change.relative;
  if (r?.as !== relative.as || (family && family !== b.change.family)) return false;
  return samePersonIn(relative.person, r.person);
}

/** What a change says, as names: birthDate, marriage.date, relative.birthDate … */
const partsOf = (c) => {
  const out = [...Object.keys(c?.fields || {}), ...(c?.notParents ? ['notParents'] : [])];
  for (const [k, x] of [['marriage', c?.marriage], ['spouse', c?.spouse], ['relative', c?.relative?.person]]) if (x) out.push(k, ...(typeof x === 'object' ? Object.keys(x).filter((y) => x[y]).map((y) => `${k}.${y}`) : []));
  return out;
};

/**
 * Do two tree fixes say the same thing, one with more or other details than the other: the same relative, or the same
 * detail of the same person? Not when they contradict each other: another occupation is another claim, and with two
 * dates they may be two people (a child was often given the name of a brother or sister who had died).
 */
export function sameMatter(p, q) {
  const a = p.payload, b = q.payload;
  if (!a?.change || !b?.change || subjectKey(a) !== subjectKey(b)) return false;
  const one = (x, y) => (typeof x === 'string' || typeof y === 'string' ? x === y
    : sameName(x, y) && !['birthDate', 'deathDate'].some((k) => datesApart(x[k], y[k])));
  const w = a.change.notParents, z = b.change.notParents;
  if (w || z) return Boolean(w && z) && [...w].sort().join() === [...z].sort().join();
  const r = a.change.relative, s = b.change.relative;
  if (r || s) return Boolean(r && s) && r.as === s.as && one(r.person, s.person);
  if (a.change.spouse && b.change.spouse) return one(a.change.spouse, b.change.spouse);
  if (a.change.spouse || b.change.spouse || a.change.marriage || b.change.marriage) return false;
  const f = a.change.fields || {}, g = b.change.fields || {}, both = Object.keys(f).filter((k) => k in g);
  return both.length > 0 && both.every((k) => String(f[k] ?? '') === String(g[k] ?? '') || (DATE.has(k) && f[k] && g[k] && !datesApart(f[k], g[k])));
}

/**
 * The tree fixes that ask about the same thing, each set with the one that says most first (then the surest, then the
 * newest): [[id, id, …]]. The page shows a set as one item.
 */
export function repeats(fixes) {
  const rank = (p) => [partsOf(p.payload.change).length, SURE.indexOf(p.payload.confidence), p.id];
  const best = [...fixes].filter((p) => p.payload?.change && !p.payload.applied).sort((p, q) => { const a = rank(p), b = rank(q); return b[0] - a[0] || b[1] - a[1] || b[2] - a[2]; });
  const out = [], taken = new Set();
  for (const p of best) {
    if (taken.has(p.id)) continue;
    const like = best.filter((q) => q.id !== p.id && !taken.has(q.id) && sameMatter(p, q));
    if (!like.length) continue;
    out.push([p, ...like].map((q) => { taken.add(q.id); return q.id; }));
  }
  return out;
}

/** Tree fix `id` was approved: the ones about the same thing, with nothing in them that it lacks, need no answer any more. */
export function answerRepeats(db, id) {
  const p = S.getProposal(db, id), mine = new Set(partsOf(p.payload.change)), done = [];
  for (const q of S.listProposals(db, 'open').filter((x) => x.kind === 'tree-fix' && x.id !== p.id && !x.payload?.reopened && !x.payload?.crosscheck?.undone && sameMatter(p, x))) {
    if (!partsOf(q.payload.change).every((k) => mine.has(k))) continue;
    const like = { id: p.id, title: p.title }, reason = `#${p.id} was approved, which is about the same`;
    S.setProposalPayload(db, q.id, { ...q.payload, crosscheck: { rule: 'like-item', at: now(), like } });
    S.decideProposal(db, q.id, 'withdrawn', ACTOR, `Cross-check: ${reason}.`);
    db.audit(ACTOR, 'research.crosscheck', 'proposal', q.id, { kind: q.kind, title: q.title, state: 'withdrawn', rule: 'like-item', reason });
    done.push(q.id);
  }
  return done;
}

/** Tree fix `id` was turned down: what hangs on the person it would have added leaves the list too, all the way up. */
export function cutLine(db, id) {
  const cut = S.getProposal(db, id), done = [];
  if (cut?.kind !== 'tree-fix' || !cut.payload?.finding) return done;
  const tree = P(treeJson(db).json);
  for (let more = true; more;) {
    more = false;
    for (const p of S.listProposals(db, 'open').filter((x) => x.kind === 'tree-fix' && x.payload?.on && subjectOfFix(db, x.payload, { tree }).gone)) {
      S.setProposalPayload(db, p.id, { ...p.payload, crosscheck: { rule: 'line-cut', at: now(), like: { id: cut.id, title: cut.title } } });
      S.decideProposal(db, p.id, 'withdrawn', ACTOR, `Cross-check: ${REASON['line-cut']()}.`);
      db.audit(ACTOR, 'research.crosscheck', 'proposal', p.id, { kind: p.kind, title: p.title, state: 'withdrawn', rule: 'line-cut', reason: REASON['line-cut']() });
      done.push(p.id); more = true;
    }
  }
  return done;
}

/** The leads whose state somebody decided after proposal `p` was made: by hand, or by a later proposal. */
function decidedLater(db, p) {
  const lead = p.payload.lead;
  return Boolean(db.raw.prepare("SELECT 1 FROM audit_log WHERE action = 'research.lead.state' AND entity_id = ? AND at > ? LIMIT 1").get(lead, p.created_at)
    || db.raw.prepare("SELECT 1 FROM proposals WHERE kind = 'lead-state' AND state = 'approved' AND id > ? AND json_extract(payload, '$.lead') = ? LIMIT 1").get(p.id, lead));
}

/** What the rules answer now, oldest item first within each kind. Changes nothing. */
function answers(db) {
  const auto = policy(db).mode === 'autonomous';
  const dropped = policy(db).droppedTopics.map(norm).filter(Boolean);
  // left alone: what somebody put back to decide it themselves
  const open = S.listProposals(db, 'open').filter((p) => p.payload && !p.payload.crosscheck?.undone && !p.payload.reopened).reverse();
  const out = [];
  const answer = (p, rule, more = {}, state = 'withdrawn') => out.push({ id: p.id, kind: p.kind, title: p.title, state, rule, reason: REASON[rule](more), ...more });
  const of = (kind) => open.filter((p) => p.kind === kind);

  // the plan: for each lead its newest item counts, and older ones are overtaken by it
  const newest = new Map(of('lead-state').map((p) => [p.payload.lead, p.id]));
  for (const p of of('lead-state')) {
    const x = p.payload, lead = x.lead && S.getLead(db, x.lead);
    if (!lead) continue;
    if (lead.state === x.state && (x.state !== 'waiting' || (lead.waitUntil || null) === (x.waitUntil || null))) answer(p, 'state-already', { lead: lead.id, leadState: lead.state });
    else if (!auto || x.sameAs) continue;   // merging two leads changes both, which no undo here takes back
    else if (newest.get(x.lead) !== p.id || decidedLater(db, p)) answer(p, 'overtaken', { lead: lead.id });
    else answer(p, 'applied', { lead: lead.id, before: { state: lead.state, waitUntil: lead.waitUntil || null, stateNote: lead.stateNote || null } }, 'approved');
  }

  const leads = S.listLeads(db);
  // everything that waits and stays, whoever put it there; those before an item are what it can repeat
  const waiting = S.listProposals(db, 'open').filter((p) => p.kind === 'new-lead').reverse();
  const gone = new Set();
  const about = (p) => ({ title: p.payload?.title || p.title, people: p.payload?.people });
  for (const p of of('new-lead')) {
    const me = about(p);
    // what the planner says it differs from: leads by id, and proposed ones (#12), also once they are leads
    const differs = new Set(arr(p.payload.differsFrom).flatMap((x) => { const q = /^#\d+$/.test(x) && S.getProposal(db, Number(x.slice(1))); return q ? [x, O.leadIdOf(q)] : [x]; }));
    const same = (id, l) => (differs.has(id) ? norm(l.title) === norm(me.title) : sameLead(l, me));
    const lead = leads.find((l) => same(l.id, l));
    const other = !lead && waiting.find((q) => q.id < p.id && !gone.has(q.id) && same(`#${q.id}`, about(q)));
    if (lead) answer(p, 'like-lead', { like: { id: lead.id, title: lead.title } });
    else if (other) answer(p, 'like-item', { like: { id: other.id, title: about(other).title } });
    else if (auto && p.payload.title && p.payload.area && S.getArea(db, p.payload.area) && !dropped.some((d) => norm(me.title).includes(d))) { answer(p, 'applied', { lead: O.leadIdOf(p) }, 'approved'); continue; }
    else continue;
    gone.add(p.id);
  }

  const pairs = of('same-person');
  if (pairs.length) {
    const tree = P(treeJson(db).json), apartOnes = dismissedPairs(db);
    for (const p of pairs) {
      const [a, b] = p.payload.people.map((id) => (tree.people[id] ? id : tree.merged?.[id] || id));
      if (a === b || !tree.people[a] || !tree.people[b] || apartOnes.includes(pairKey(a, b))) answer(p, 'tree-has-it');
    }
  }

  const fixes = of('tree-fix').filter((p) => p.payload.person && p.payload.change && !p.payload.applied);
  const checks = of('check-finding').filter((p) => p.payload.finding && p.payload.group);
  if (!fixes.length && !checks.length) return out;
  const vfs = dbVfs(db), tree = P(treeJson(db).json);
  const { views } = queueViews(db, { vfs, people: tree.people, families: tree.families, merged: tree.merged || {}, proposals: fixes });
  for (const p of fixes) {
    if (p.payload.on && subjectOfFix(db, p.payload, { tree }).gone) { answer(p, 'line-cut'); continue; }
    const c = views[p.id].change;
    if (c?.same && comparable(p.payload.change, c)) { answer(p, 'tree-has-it'); continue; }
    const newer = fixes.find((q) => q.id > p.id && covers(q, p));
    if (newer) answer(p, 'like-item', { like: { id: newer.id, title: newer.title } });
  }

  for (const p of checks) {
    const x = p.payload, file = `research/${x.group}.json`;
    if (!/^[a-z0-9-]+$/i.test(x.group)) continue;
    const doc = vfs.exists(file) ? P(vfs.text(file)) : { people: {} };
    if (!doc) continue;   // a file that cannot be read says nothing about its findings
    const [person, f] = Object.entries(doc.people || {}).flatMap(([id, y]) => arr(y.findings).map((g) => [id, g])).find(([, g]) => g.id === x.finding) || [];
    if (!f) { answer(p, 'finding-gone', { finding: x.finding }); continue; }
    if (arr(x.basis).length) continue;   // other findings speak against it: no second reading of its own picture settles that
    if (x.rightPage?.lead && S.getLead(db, x.rightPage.lead)) { answer(p, 'other-page', { lead: x.rightPage.lead }); continue; }
    if (f.kind === 'context' && (f.quote || f.date) && !x.secondReading && arr(x.missing).join() === 'name') { answer(p, 'no-name-needed'); continue; }
    // compared again with the finding as it is now; the reader is told the name, so a name alone backs up nothing
    const r = db.raw.prepare("SELECT id, reading FROM research_readings WHERE finding = ? AND group_id = ? AND status = 'done' ORDER BY id DESC LIMIT 1").get(x.finding, x.group);
    const result = r && compareReading(f, readFor(db, f, tree.people[person], tree), P(r.reading));
    if (result?.agree && result.compared.includes('name') && result.compared.length > 1) answer(p, 'reading-agrees', { reading: r.id, compared: result.compared });
    // asked only because a reading of another event was held against it (before the two were told apart)
    else if (result?.agree && result.otherEvent && x.secondReading && !x.readingAgrees && !arr(x.missing).length && !x.looked) answer(p, 'reading-other', { reading: r.id });
  }
  return out;
}

/**
 * Answer what the rules can. by: who asked for it (null: a round did); the decisions are the cross-check's own.
 * dryRun: only say what it would do. Returns { items, dryRun? }.
 */
export function crossCheck(db, { by = null, dryRun = false, roundId = null } = {}) {
  const items = answers(db);
  if (dryRun) return { items, dryRun: true };
  const done = [];
  if (items.length) {
    db.transaction(() => {
      for (const { id, kind, title, state, rule, reason, ...detail } of items) {
        const p = S.getProposal(db, id);
        if (p?.state !== 'open') continue;   // answered in the meantime by somebody else
        if (state === 'approved') O.applyProposal(db, p, ACTOR);
        S.setProposalPayload(db, id, { ...p.payload, crosscheck: { rule, at: now(), ...(by ? { by } : {}), ...detail } });
        S.decideProposal(db, id, state, ACTOR, `Cross-check: ${reason}.`);
        db.audit(ACTOR, 'research.crosscheck', 'proposal', id, { kind, title, state, rule, reason, ...(by ? { by } : {}) });
        done.push({ id, kind, title, state, rule, reason, ...detail });
      }
      const n = (st) => done.filter((x) => x.state === st).length;
      if (done.length) S.logEvent(db, 'crosscheck', `Cross-check of what waits for the owner: ${n('withdrawn')} item(s) answered already, ${n('approved')} plan change(s) applied. ${done.slice(0, 40).map((x) => `#${x.id}: ${x.reason}`).join('; ')}${done.length > 40 ? '; …' : ''}.`, { roundId });
    });
  }
  return { items: done };
}

/** After a round, or a step of its review: a cross-check that fails is logged and never loses the round. */
export function afterRound(db, roundId = null) {
  try { planRightPages(db, { roundId }); const r = crossCheck(db, { roundId }); settleNotes(db); planOriginals(db, { roundId }); return r; } catch (e) {
    S.logEvent(db, 'crosscheck', `The cross-check failed: ${e.message}`, { roundId });
    return { items: [] };
  }
}

/**
 * Questions that wait for the owner and ask the same as another that waits: pairs of { question, as } (ids).
 * The one that stays keeps the other's lead (payload.also), so its answer reaches the research of both. What somebody can
 * answer from memory, or with what is at home, is never left out for one that costs money or a letter to an archive.
 * Returns { done: [id], rejected: [why] }.
 */
export function sameQuestions(db, pairs, { roundId = null } = {}) {
  const done = [], rejected = [], stays = new Set();
  const textOf = (p) => p.payload?.question || p.title;
  db.transaction(() => {
    for (const x of arr(pairs)) {
      const p = S.getProposal(db, Number(x?.question)), into = S.getProposal(db, Number(x?.as));
      const why = p?.kind !== 'question' || into?.kind !== 'question' ? 'no such question' : p.id === into.id ? 'it is the same one' : p.state !== 'open' || into.state !== 'open' ? 'one of them does not wait any more'
        : stays.has(p.id) ? 'another question was taken into it' : p.payload?.crosscheck?.undone ? 'the owner put it back on the list' : arr(p.payload?.files).length ? 'the owner has begun to answer it'
        : into.payload?.only === 'pays' && ['knows', 'has'].includes(p.payload?.only) ? 'the family can answer it from what it knows or has, and the other takes money or a letter to an archive: keep this one' : null;
      if (why) { rejected.push(`question ${x?.question} as ${x?.as}: ${why}`); continue; }
      const like = { id: into.id, title: textOf(into) }, reason = REASON['same-question']({ like });
      const { also, crosscheck, ...rest } = p.payload || {};
      S.setProposalPayload(db, into.id, { ...into.payload, also: [...arr(into.payload?.also), { id: p.id, question: textOf(p), ...(rest.lead ? { lead: rest.lead } : {}) }, ...arr(also)] });
      S.setProposalPayload(db, p.id, { ...p.payload, crosscheck: { rule: 'same-question', at: now(), like } });
      S.decideProposal(db, p.id, 'withdrawn', ACTOR, `Cross-check: ${reason}.`);
      db.audit(ACTOR, 'research.crosscheck', 'proposal', p.id, { kind: p.kind, title: p.title, state: 'withdrawn', rule: 'same-question', reason });
      done.push(p.id); stays.add(into.id);
    }
    if (done.length) S.logEvent(db, 'crosscheck', `${done.length} question(s) to the owner ask the same as another that waits: ${done.map((id) => `#${id}`).join(', ')}.`, { roundId });
  });
  return { done, rejected };
}

export const isCrossChecked = (p) => p?.decided_by === ACTOR && ['approved', 'withdrawn'].includes(p.state);

/** What the cross-check answered in the last `days` days, newest first. */
export function crossChecked(db, { days = 30, limit = 100 } = {}) {
  return db.raw.prepare("SELECT * FROM proposals WHERE decided_by = ? AND state IN ('approved', 'withdrawn') AND decided_at > ? ORDER BY decided_at DESC, id DESC LIMIT ?")
    .all(ACTOR, new Date(Date.now() - days * 86400e3).toISOString(), limit).map((p) => ({ ...p, payload: P(p.payload) }));
}

/** Put an item back in the queue, and the plan as it was before; refused once the lead was worked on or changed. */
export function undoCrossCheck(db, proposalId, { by }) {
  const p = S.getProposal(db, Number(proposalId));
  if (!isCrossChecked(p)) throw new O.OrchestratorError(`Proposal ${proposalId} was not answered by the cross-check.`);
  const c = p.payload.crosscheck;
  db.transaction(() => {
    if (p.state === 'approved') {
      const lead = S.getLead(db, c.lead);
      const changed = db.raw.prepare("SELECT 1 FROM audit_log WHERE action LIKE 'research.lead.%' AND entity_id = ? AND at > ? LIMIT 1").get(c.lead, p.decided_at);
      const used = db.raw.prepare('SELECT 1 FROM research_tasks WHERE lead_id = ? LIMIT 1').get(c.lead);
      if (p.kind === 'new-lead') {
        if (lead && (changed || used || lead.state !== 'ready')) throw new O.OrchestratorError('The research has worked on this lead, or it was changed, since: change it in the plan instead.');
        if (lead) S.deleteLead(db, c.lead);
      } else {
        if (!lead || changed || lead.state !== p.payload.state) throw new O.OrchestratorError("The lead's state was changed again since: change it in the plan instead.");
        S.setLeadState(db, c.lead, c.before.state, { waitUntil: c.before.waitUntil });
        S.setLeadFields(db, c.lead, { stateNote: c.before.stateNote });
      }
    }
    if (c.rule === 'same-question') {
      const into = S.getProposal(db, c.like.id);
      if (into?.payload?.also) S.setProposalPayload(db, into.id, { ...into.payload, also: into.payload.also.filter((x) => x.id !== p.id) });
    }
    S.reopenProposal(db, p.id, { ...p.payload, crosscheck: { ...c, undone: { at: now(), by } } });
    db.audit(by, 'research.crosscheck.undo', 'proposal', p.id, { kind: p.kind, title: p.title, rule: c.rule, state: p.state });
  });
  return S.getProposal(db, p.id);
}
