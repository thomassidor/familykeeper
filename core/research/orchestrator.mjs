// The research orchestrator: plain code, not an LLM. It picks the work, writes each task's brief,
// enforces limits and budgets (with core/research/fetcher.mjs), turns a finished task into a research
// group and proposals, and keeps the log. Runners (Claude Code over MCP, or the Claude API) only run
// the researcher agents; every agent reaches the web through the tools in core/research/tools.mjs (plus
// web search, and in Claude Code a browser when research.browser is on, each page claimed through them).
//
//   startRound(db)        pick ready leads, create a round and one task per lead (with its brief)
//   finishTask(db, id)    staging -> research/<group>.json + images, checked and stored; proposals
//   closeRound(db, id)    once every task has ended: the round report
//   decide(db, id, …)     approve or reject a proposal (the needs-you queue); an approved tree fix
//                         with a change is made in the tree at once (core/tree-edit.mjs)
//   unconfirmed(db)       tree fixes and findings an agent decided, until the owner confirms them
//                         (confirmDecision): an agent's yes is recorded as one, never as the owner's
//                         or puts them back in the queue (reopenDecision)
//   decideTogether(db, …) the owner approves the tree fixes they ticked on the list, in one go
//   decideCertain(db, …)  the owner approves the tree fixes the plain rules are certain of, in one go
//   tidyDue(db)           is it time for the planner to go through the whole plan?
//                         (what needs no decision any more, crosscheck.mjs takes off the queue)
//                         (each tree fix keeps the plain rules' opinion on it, opinion.mjs, which decides nothing)
//   reapStale(db)         end tasks whose agent stopped calling tools, so their round can close

import { dbVfs } from '../vfs.mjs';
import { shortTitle, similarText } from '../text.mjs';
import { keptFor } from '../change-stamp.mjs';
import { mediaStore } from '../media-store.mjs';
import { treeOf, treeHeld } from '../materialize.mjs';
import { applyChanges, ChangeRejected } from '../imports.mjs';
import { browserOpens, policy, personBlocked, livingCutoff, runFor } from './policy.mjs';
import { isStored, changeTree } from '../tree-store.mjs';
import { mergePeople, dismissPair } from '../merge-people.mjs';
import { applyChange, checkChange, describeChange } from '../tree-edit.mjs';
import { canRender, runCanary, requestUse, requestsBack, requestHistory, silentUntil, utc } from './fetcher.mjs';
import * as S from './store.mjs';
import { focusRank } from './focus.mjs';
import { daySpend } from './usage.mjs';
import { isAgentActor } from './agents.mjs';
import { afterRound, answerRepeats, crossChecked, cutLine } from './crosscheck.mjs';
import { gapContext, leadKind, fillsOf, storyTurn, settleLeads, blanks } from './gaps.mjs';
import { subjectOfFix, addsSomebody, anchorOf, newNames } from './lines.mjs';
import { refreshOpinions } from './opinion.mjs';
import { queueViews } from './queue.mjs';
import { pagesFor, pageLine, surnamesFor } from './pages.mjs';
import { recordsBrief, recordSets, servedBy } from './records.mjs';
import { recordPacks } from './record-packs.mjs';
import { booksBrief } from './books.mjs';
import { needsTestQuery, testQueries } from './test-query.mjs';
import { peopleNamed } from './fact-person.mjs';
import { schedulePrompt } from './schedule.mjs';
import { sortNotes, settleNotes } from './tree-notes.mjs';
import { followUp, findOut } from './follow-up.mjs';
import { WORTH_SHOWING } from './photographs.mjs';

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const P = (s, d = null) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };

export class OrchestratorError extends Error {}

const getTask = (db, id) => { const t = db.raw.prepare('SELECT * FROM research_tasks WHERE id = ?').get(id); return t && { ...t, result: P(t.result), usage: P(t.usage) }; };
export { getTask };
export const runningRound = (db) => db.raw.prepare("SELECT * FROM research_rounds WHERE status = 'running' ORDER BY id DESC LIMIT 1").get() || null;
export const roundTasks = (db, roundId) => db.raw.prepare('SELECT * FROM research_tasks WHERE round_id = ? ORDER BY id').all(roundId).map((t) => ({ ...t, result: P(t.result) }));

// ---------- choosing the work ----------

/**
 * The browser of a round's researchers: 'chrome' (Claude in Chrome, when research.browser is on), 'own' (the research browser,
 * when research.ownBrowser is on and the session that starts the round asked for it) or 'none'. Only Claude Code has one,
 * not the API runner and not claude.ai.
 */
export function browserFor(pol, runner, wanted = null) {
  if (runner !== 'claude-code' || wanted === 'none') return 'none';
  if (wanted === 'own') {
    if (!pol.ownBrowser) throw new OrchestratorError('The research browser is off (the setting research.ownBrowser).');
    return 'own';
  }
  if (wanted === 'chrome' && !pol.browser) throw new OrchestratorError('Claude in Chrome is not part of research here (the setting research.browser is off).');
  return pol.browser ? 'chrome' : 'none';
}
/** The browser of a task: what its round chose; for one from before that was kept, what the settings say. */
export const taskBrowser = (pol, task) => task?.browser || browserFor(pol, task?.runner || 'claude-code');

/** When a source's pause after a round ends (from the last request a task made; a test query does not start it), or null. */
function restUntil(db, s) {
  if (!s.policy.cooldownSec) return null;
  const last = db.raw.prepare('SELECT MAX(at) at FROM source_requests WHERE source_id = ? AND task_id IS NOT NULL').get(s.id).at;
  const until = last ? Date.parse(last) + s.policy.cooldownSec * 1000 : 0;
  return until > Date.now() ? new Date(until).toISOString() : null;
}

// what each task asked of each source, the latest first, and whether it asked no other more; read once for all the sources
const tasksAt = keptFor((db) => {
  const out = new Map();
  for (const { id, n, main } of db.prepare(`SELECT source_id id, n, n = most main FROM (SELECT task_id, source_id, COUNT(*) n, MAX(COUNT(*)) OVER (PARTITION BY task_id) most
    FROM source_requests WHERE task_id IS NOT NULL GROUP BY task_id, source_id) ORDER BY task_id DESC`).all()) (out.get(id) || out.set(id, []).get(id)).push({ n, main });
  return out;
});
/**
 * How many requests a task usually makes to a source: the middle of the last 20 tasks that made most of theirs there (one
 * that only looked something up says nothing of what a lead about it needs); until there are 5, what all but a quarter of
 * those that used it managed with, as most only looked something up; or a fifteenth of its day until 5 have. Never more than a task may make, or a quarter of the day.
 */
export function usualUse(db, s) {
  const all = tasksAt(db).get(s.id) || [];
  const main = all.filter((r) => r.main), few = main.length < 5, n = (few ? all : main).slice(0, 20).map((r) => r.n).sort((a, b) => a - b);
  const { maxPerTask, dailyCap } = s.policy;
  return Math.max(1, Math.min(n.length < 5 ? Math.ceil(dailyCap / 15) : n[few ? Math.floor(n.length * 0.75) : n.length >> 1], maxPerTask, Math.ceil(dailyCap / 4)));
}

/**
 * Can a source be used now? { why, until, passes, need, left, used }: why not (null when it can), until when (null when nobody knows), whether
 * that passes by itself (a pause, a block, a used-up day; not a sign-in), what a task usually needs of it, and its requests
 * of the last 24 hours. browser: the researchers' browser (true or 'chrome', or 'own'), for sources that need a sign-in.
 */
export function sourceRoom(db, s, { browser = false } = {}) {
  const day = requestUse(db, { sourceId: s.id, limit: s.policy.dailyCap });
  const need = usualUse(db, s), base = { need, left: day.left, used: day.used, freeAt: day.freeAt };
  const no = (why, until = null, passes = true) => ({ ...base, why: `${s.name}: ${why}`, until, passes, shut: s.state === 'blocked' || day.left < need });
  if (s.access === 'forbidden' || (s.access !== 'open' && !browserOpens(policy(db), s, browser))) return no(browser === 'own' && s.access !== 'forbidden' ? 'not signed in in the research browser' : s.access === 'owner' ? 'only the owner can search it' : s.access === 'login' ? 'needs a login' : 'off limits', null, false);
  if (s.state === 'blocked' && S.signInQuestion(db, s.id)) return no('signed out; it waits until the owner has signed in again');
  if (s.state === 'blocked' && (!s.blocked_until || Date.parse(s.blocked_until) > Date.now() || s.canary)) return no(`blocked${s.blocked_until ? ` until ${s.blocked_until.slice(0, 10)}` : ''}${s.canary && !s.canary.url ? ' (needs a test query)' : ''}`, s.blocked_until && Date.parse(s.blocked_until) > Date.now() ? s.blocked_until : null);
  const silent = silentUntil(db, s);
  if (silent) return { ...no(`does not answer; tried again from ${utc(silent)}`, silent), shut: true };
  const rest = restUntil(db, s);
  if (rest) { const x = no(`resting until ${rest.slice(11, 16)} UTC`, rest); return { ...x, shut: x.shut || Date.parse(rest) - Date.now() > SOON }; }
  if (!day.left) return no(`its ${s.policy.dailyCap} requests a day are used up${day.freeAt(need) ? `; enough for a task (about ${need}) are free at ${utc(day.freeAt(need))}` : ''}`, day.freeAt(need));
  if (day.left < need) return no(`${day.left} of its ${s.policy.dailyCap} requests a day are left, and a task needs about ${need}; enough are free at ${utc(day.freeAt(need))}`, day.freeAt(need));
  return { ...base, why: null, until: null, passes: true };
}

/**
 * The daily request budget (research.budget.requestsPerDay, over a rolling 24 hours, all sources
 * together): used, left, how many a round needs to be worth starting (an eighth of the day's budget, at
 * most a round's), and when that many are free (enoughAt; null when they are free now).
 */
export function requestBudget(db, pol = policy(db)) {
  const u = requestUse(db, { limit: pol.budget.requestsPerDay });
  const need = Math.max(1, Math.min(pol.budget.requestsPerRound, Math.round(pol.budget.requestsPerDay / 8)));
  return { used: u.used, limit: u.limit, left: u.left, need, enoughAt: u.left >= need ? null : u.freeAt(need) };
}

const budgetReason = (b) => `the daily request budget is ${b.left ? `nearly used up (${b.left} of ${b.limit} left; a round needs ${b.need})` : `used up (${b.limit} in 24 hours)`}${b.enoughAt ? `; a round can start at ${utc(b.enoughAt)}` : ''}`;

/** The root person and their direct ancestors (the line the tree is about). */
export function directLine(tree) {
  const root = tree.meta?.root;
  const out = new Set();
  if (!root || !tree.people[root]) return out;
  const parents = new Map();
  for (const fam of Object.values(tree.families)) for (const c of fam.children || []) parents.set(c, [...(parents.get(c) || []), fam.husband, fam.wife].filter(Boolean));
  const todo = [root];
  while (todo.length) { const id = todo.pop(); if (out.has(id)) continue; out.add(id); todo.push(...(parents.get(id) || [])); }
  return out;
}

const SOON = 5 * 60e3;   // a pause that ends while a task is still reading its brief
const HALF = 0.5;        // an archive with this much of its day used is spared
const GIVES_WAY = 1.5;   // so that it comes after the next priority, and before the one after that
const UNKNOWN = 0.5;     // a lead that names no archive may need one that is short: after the others of its priority

/**
 * The leads a round would take, in order, and why the others wait. Deterministic: the directions the owner put first
 * (focus.mjs; a lead they set to priority 1 themselves comes before those), then priority, then leads
 * about the root person's direct line before side lines, then plan order; and the archives are spread, so that
 * research does not stand still when one is used up:
 * - a lead waits while none of its archives can be used, or has fewer requests left than a task usually needs
 *   (what the round's other tasks will need counts as used);
 * - a lead waits while the archive it is about (the first its title names, or the only one its reason tells to use) is
 *   blocked, signed out, used up for the day or resting for more than a few minutes, whatever else it names: a task is
 *   done long before a pause of an hour ends;
 * - a lead gives way to leads of the next priority when some of its archives cannot be used now, when one that rests
 *   after a round is in this round already, or when all of them have half of their day used.
 * A lead of priority 1 never gives way.
 * Stories (gaps.mjs) come first when they had less than their share of the last tasks (research.storyShare), and after
 * everything else when they had it; one the owner set to priority 1 comes first all the same.
 * without: archives (ids) the round leaves alone. A lead goes ahead with its others, also when it is about the one left out as
 * long as where it looks names another that can be used.
 * Whatever its priority, a lead that a task finished in the last day waits while one of its archives cannot be used
 * for now: what could be done without that archive was done.
 * Returns { take: [{lead, sources}], skipped: [{lead, reason, until}], moreAt }: until, when the reason ends (if known);
 * moreAt, when a round that is not full now could take more.
 */
export function selectLeads(db, { max = null, runner = 'claude-code', browser: wanted = null, without = [] } = {}) {
  const pol = policy(db);
  const browser = browserFor(pol, runner, wanted);
  const limit = max ?? pol.budget.tasksPerRound;
  const tree = treeOf(db);
  const t = today();
  const line = directLine(tree);
  // a lead whose last task waits for the owner's decision is not taken again
  const pending = new Set(db.raw.prepare("SELECT json_extract(payload, '$.lead') l FROM proposals WHERE kind = 'lead-state' AND state = 'open'").all().map((r) => r.l));
  const inRound = new Set(db.raw.prepare("SELECT lead_id FROM research_tasks WHERE status IN ('ready', 'running')").all().map((r) => r.lead_id));
  const justDone = new Set(db.raw.prepare("SELECT lead_id FROM research_tasks WHERE status = 'done' AND ended_at > ?").all(new Date(Date.now() - 864e5).toISOString()).map((r) => r.lead_id));
  const registry = new Map(S.listSources(db).map((s) => [s.id, s])), rooms = new Map();
  const room = (s) => rooms.get(s.id) || rooms.set(s.id, sourceRoom(db, s, { browser })).get(s.id);
  const busy = new Map();   // source -> tasks taken in this selection
  const tasksOn = (s) => busy.get(s.id) || 0;

  const served = servedBy(db);
  const place = focusRank(db), ctx = gapContext(db, { tree }), kind = new Map(ctx.leads.map((l) => [l.id, leadKind(ctx, l)]));
  const candidates = S.listLeads(db).filter((l) => l.state === 'ready' || (l.state === 'waiting' && l.waitUntil && l.waitUntil <= t)).map((lead, pos) => ({ lead, pos, ids: S.leadSources(db, lead.id) })).map(({ lead, pos, ids }) => ({
    lead, pos, place: place(lead), side: (lead.people || []).some((id) => line.has(id)) ? 0 : 1,
    sources: ids.map((id) => registry.get(id)).filter(Boolean), about: S.leadAbout(db, lead),
    kept: served(lead, ids),
    never: (inRound.has(lead.id) ? 'a task is working on it' : null)
      || (kind.get(lead.id) === 'filled' ? 'the tree has this now' : null)
      || (pending.has(lead.id) ? 'its last task waits for your decision (Needs you)' : null)
      || ((lead.people || []).length && lead.people.every((id) => personBlocked(pol, tree.people[id], tree)) ? 'every person in it may be living' : null) }));

  /** As things stand with what is taken: { why, until } it waits, or { rank, usable }. */
  function standing({ lead, sources, never, about, kept }) {
    if (never) return { why: never };
    const state = sources.map((s) => {
      if (without.includes(s.id)) return { s, why: `${s.name}: left out of this round`, until: null, out: true, passes: false, shut: !S.sourcesNamed(db, lead.where || '').some((id) => !without.includes(id) && registry.has(id) && !room(registry.get(id)).why) };
      const r = room(s);
      if (r.why || r.left >= r.need * (tasksOn(s) + 1)) return { s, ...r };
      return { s, ...r, why: `${s.name}: this round's other tasks need the requests it has left today`, until: r.freeAt(Math.min(s.policy.dailyCap, r.need * (tasksOn(s) + 1))) };
    });
    // the census it asks for is kept here: it goes ahead whatever the archives have left, unless that was just looked at
    if (kept && !justDone.has(lead.id)) return { usable: state.filter((x) => !x.why && !kept.instead.includes(x.s.id) && tasksOn(x.s) < x.s.policy.maxParallelTasks).map((x) => x.s), rank: lead.priority };
    // it waits when none of its sources can be used now; else it goes ahead with the ones that can
    const usable = state.filter((x) => !x.why).map((x) => x.s);
    if (sources.length && !usable.length) {
      const ends = state.map((x) => x.until).filter(Boolean).sort();
      return { why: state[0].why, until: ends[0] || null };
    }
    // what it is about cannot be read now: the other archives it names would not answer it
    const shut = state.find((x) => x.s.id === about && x.why && x.shut);
    if (shut) return { why: shut.why, until: shut.until };
    // the rest of it needs the archive that is closed; one that nobody knows the end of is not waited for
    const closed = justDone.has(lead.id) && state.filter((x) => x.why && x.passes && x.until && room(x.s).why).sort((a, b) => (a.until < b.until ? -1 : 1))[0];
    const out = justDone.has(lead.id) && state.find((x) => x.out);
    if (out) return { why: `${out.why}; the rest was looked at in the last day` };
    if (closed) return { why: `${closed.why}; the rest was looked at in the last day`, until: closed.until };
    const full = usable.find((s) => tasksOn(s) >= s.policy.maxParallelTasks);
    if (full) return { why: `${full.name}: ${full.policy.maxParallelTasks} task(s) at once` };
    const halfUsed = (s) => (room(s).used + room(s).need * tasksOn(s)) / s.policy.dailyCap >= HALF;
    const gives = lead.priority > 1 && sources.length > 0
      && (state.some((x) => x.why && x.passes) || usable.some((s) => tasksOn(s) > 0 && s.policy.cooldownSec > 0) || usable.every(halfUsed));
    return { usable, rank: lead.priority + (gives ? GIVES_WAY : lead.priority > 1 && !sources.length ? UNKNOWN : 0) };
  }

  const take = [];
  let left = candidates;
  while (take.length < limit) {
    const turn = storyTurn(ctx, { more: take.map((x) => x.lead).filter((l) => l.fills) }) ? -1 : 1;
    const story = (c) => (c.place < 0 ? -2 : kind.get(c.lead.id) === 'story' ? turn : 0);
    let best = null;
    for (const c of left) {
      const x = standing(c);
      if (x.why) continue;
      if (!best || (story(c) - story(best.c) || c.place - best.c.place || x.rank - best.rank || c.side - best.c.side || c.pos - best.c.pos) < 0) best = { c, ...x };
    }
    if (!best) break;
    take.push({ lead: best.c.lead, sources: best.usable });
    for (const s of best.usable) busy.set(s.id, tasksOn(s) + 1);
    left = left.filter((c) => c !== best.c);
  }
  const skipped = left.map((c) => ({ c, x: standing(c) })).sort((a, b) => a.c.place - b.c.place || a.c.lead.priority - b.c.lead.priority || a.c.side - b.c.side || a.c.pos - b.c.pos)
    .map(({ c, x }) => (x.why ? { lead: c.lead, reason: x.why, until: x.until || null } : { lead: c.lead, reason: 'round is full', until: null }));
  const moreAt = take.length < limit ? skipped.map((x) => x.until).filter(Boolean).sort()[0] || null : null;
  // with too little of the daily request budget left, its tasks would stop at their first request
  const budget = requestBudget(db, pol);
  if (budget.left < budget.need) {
    const reason = budgetReason(budget);
    const wait = [...take.map(({ lead }) => ({ lead, reason })), ...skipped.map((x) => (x.reason === 'round is full' ? { ...x, reason } : x))];
    return { take: [], skipped: wait, budget, moreAt: null };
  }
  return { take, skipped, budget, moreAt };
}

// ---------- briefs ----------

function groupIdFor(db, lead) {
  const vfs = dbVfs(db);
  const used = new Set(db.raw.prepare('SELECT group_id FROM research_tasks WHERE group_id IS NOT NULL').all().map((r) => r.group_id));
  const base = String(lead.id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'lead';
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!used.has(id) && !vfs.exists(`research/${id}.json`)) return id;
  }
}

/** A person's years, for a brief or a list: "1841 – 1902". */
export const lifeOf = (p) => [p.birth?.date?.raw || p.birth?.date?.year, p.death?.date?.raw || p.death?.date?.year].map((x) => x || '?').join(' – ');

function relatives(tree, id) {
  const out = [];
  for (const f of Object.values(tree.families)) {
    const parents = [f.husband, f.wife].filter(Boolean);
    const nm = (pid) => `${tree.people[pid]?.name?.full || pid} (\`${pid}\`)`;
    if ((f.children || []).includes(id)) out.push(`parents: ${parents.map(nm).join(' and ') || 'unknown'}`);
    if (parents.includes(id)) {
      const sp = parents.filter((p) => p !== id);
      const m = (f.events || []).find((e) => e.type === 'marriage');
      out.push(`${sp.length ? `married ${sp.map(nm).join(', ')}` : 'family'}${m?.date?.raw ? ` (${m.date.raw}${m.placeLabel ? `, ${m.placeLabel}` : ''})` : ''}; children: ${(f.children || []).map(nm).join(', ') || 'none known'}`);
    }
  }
  return out;
}

/** What earlier research already read for these people (so the agent does not repeat it). */
function alreadyRead(tree, people, vfs, fromGroup) {
  const lines = new Set();
  for (const id of people) for (const f of tree.people[id]?.research?.findings || []) {
    for (const s of f.sources || []) lines.add(`- ${s.title || 'source'}${s.citation ? `, ${s.citation}` : ''}${s.url ? ` <${s.url}>` : ''} (finding ${f.id}${f.rejected ? `, which the family marked as wrong${f.rejected.note ? `: "${String(f.rejected.note).replace(/\s+/g, ' ').slice(0, 300)}"` : ''}` : ''})`);
  }
  if (fromGroup) {
    const g = vfs.json(`research/${fromGroup}.json`);
    for (const x of g?.searchedWithoutResult || []) lines.add(`- searched without result: ${typeof x === 'string' ? x : [x.source, x.query, x.note].filter(Boolean).join(' · ')}`);
  }
  return [...lines].slice(0, 80);
}

const OWN_BROWSER = `
## The browser

You have the research browser: a Chrome of its own, with the buildbox-browser tools. It is for sites that need the
owner's sign-in (the owner is signed in there) or that the fetch tools cannot read.
- Call **browser_visit** with the address of every page. It waits for the archive's limit, records the visit and
  returns a **pass**, good for that one page, once, for three minutes. Then call **open** with the pass.
  Findings may cite only pages opened so.
- What a page shows comes as text, with a [ref=…] for each link, button and field. **read** gives the rest of a long
  page, **fill** writes in fields, **click** presses something, **look** shows a picture of the page or of one part.
- **Small writing:** call **look** with area: that part of the picture is drawn larger. Do it for every name, date and
  place you read from a scan, rather than reading them from the whole page.
- **Keep what a finding rests on.** When a scan in a viewer (a newspaper page, say) has no image address for fetch_image, show
  the entry large, call **fetch_image** with the page's address and from_browser: true, and give the pass it returns to **look** as
  keep, with area around the entry. That works for a page of a PDF too, and asks the archive for nothing.
- **A PDF** is fetched once and kept while its tab is open: claim and open the file once, then **read** gives the text of
  any page, or with find every place a word is in the whole book, and **look** with page a picture. Its pages need no
  browser_visit of their own. Give the page number in the finding. Its text was often read by a machine, with
  mistakes: try other spellings, and check what you use in the picture. When a file is too large for fetch_page, or
  that gives no text, open it here.
- **A viewer of scans or a map** whose parts have no ref: **act** clicks, scrolls (many viewers zoom with it), drags,
  types and presses keys at places in the picture, and shows how it looks afterwards. Turning to the next image counts
  as a page: call browser_visit with its address (the viewer's own when the address does not change) before you turn
  to it, and give act the pass.
- **A search or a filter that puts new results in the same page** counts as a page too, though nothing stops it: call
  browser_visit with the address of the search page before each one, and give click or act the pass.
- Others use this browser at the same time, and it holds nine pages for all of you. Work in one or two tabs (**open**
  with tab), get a pass only when you are about to open that page, and **close** a tab as soon as you are done with it.
- A click that leads to another page is stopped, and the answer gives the address: call browser_visit with it, then
  open it with the pass, or for a form **click** again with the pass (opening it would lose what you filled in).
- Never sign in or out, create an account, accept terms, solve a CAPTCHA, or change any setting. If a page wants any
  of that, leave it.
- If a site shows a CAPTCHA, "too many requests", a block page or a page that checks your browser ("Verifying
  browser", also when it goes on by itself), call **report_block** and stop using it. If it asks for
  a sign-in, or the browser says the owner is signed out, call **report_block** with signed_out: true: the owner is
  asked to sign in again.
- Prefer fetch_page and fetch_image where they work: they are quicker and keep the images. For a record
  seen only in the browser, quote it in the finding and cite the visited page.
- What you see in the browser is not kept, so nobody can check it. When the page shows a scan that has an
  address of its own (a "Save image" or download link, often at another archive), give that address to
  fetch_image and name the image in the finding. Never pass on an address that needs the sign-in.
- **close** all your tabs before you finish.
`;

const TEMPLATE = (x) => `# Research task ${x.task}: ${x.lead.title}

You are a genealogy researcher working for a family. You have the familykeeper tools, web search to
find pages${x.browser ? `, and a browser (${x.browser === 'own' ? 'the research browser' : 'Claude in Chrome'})` : ''}. Read pages with fetch_page and images with fetch_image${x.browser ? `; use the
browser for what they cannot do (see "The browser" below)` : ''}. The tools enforce each archive's limits; they may
make you wait, and they stop you when a limit is reached or an archive refuses. That is expected: finish
with what you have. Within those limits, use any method that gets you to the records.

Task id: **${x.task}** (give it to every tool). Research group: \`${x.group}\`.

## The question

${x.area ? `Area: **${x.area.title}**${x.area.question ? ` — ${x.area.question}` : ''}\n${x.area.summary ? `\nWhere it stands: ${x.area.summary}\n` : ''}` : ''}
Lead: **${x.lead.title}**
${x.fills ? `- It would fill: ${x.fills}. That comes first; what else the records show is welcome when it costs no extra search.\n` : ''}${x.lead.why ? `- Why: ${x.lead.why}\n` : ''}${x.lead.where ? `- Where: ${x.lead.where}\n` : ''}${x.lead.how ? `- How: ${x.lead.how}\n` : ''}${S.leadNotes(x.lead).map((n) => `- Learnt so far (${S.notedBy(n)}): ${n.note}\n`).join('')}
A date or a pause to wait for, written in the lead, is over: a round takes a lead only when its time has come. Do not
put the search off because of it; the tools stop you where an archive still rests.

## People (ids as in the tree)

${x.people.join('\n') || '- (no particular people: see the lead)'}
${x.waits.length ? `
Found, but not in the tree yet: they wait for the family's yes. To add a parent of one of them, give the number as \`on\` (rule 4):

${x.waits.join('\n')}
` : ''}
Use get_person for everything the tree says about someone, search_tree to find relatives, get_group for
what an earlier research group found.

${x.told.length ? `## What the owner told us\n\nFamily knowledge: a lead to check in the records, not a source to cite.\n\n${x.told.join('\n')}\n\n` : ''}## Already read (do not repeat these searches)

${x.read.join('\n') || '- nothing recorded yet'}
${x.pages.length ? `
Pages of these archives read for other people. Read one again only for what it does not say here:

${x.pages.join('\n')}
` : ''}
## Sources for this lead and their limits (enforced by the tools)

${x.sources.join('\n') || '- none registered: any site you open gets cautious limits (one request every 10 s, 30 per task)'}
${x.records}
## Methods

- A page that looks empty without JavaScript usually has its data in its scripts: fetch_page shows that data
  and the addresses the scripts use, which are often the site's own JSON API (fetch those with fetch_page too).
  Use \`find\` to pick lines out of a long page and \`offset\` to read on: neither costs a request.
- \`format: "source"\` shows a page as received; a site's script files can be read the same way, to see how it
  builds its addresses. ${x.render ? "\`render: true\` runs the page's JavaScript in a headless browser first." : `\`render: true\` does not work here (this machine has no browser of its own), also where a
  note above suggests it: ${x.browser ? 'open a page that needs JavaScript in the browser' : 'leave a page that needs JavaScript as an open question'}.`}
- fetch_image needs an image's own address; for known archives a viewer address works too (see the notes
  under each source above). When an address gives a web page instead, look for the image address in it.
- Every image and page you read stays in your context, and the whole context is read again on every turn.
  Keep an image you have read already (or a crop of it) with fetch_image \`view: "none"\`; for a quick
  look at a page's layout use \`view: "small"\`, then crop the entry you need.
- Before you read a book page by page, ask find_pages what is read of it already. Afterwards note what you read
  with record_pages (the book, the pages, the years), whether or not it had what you looked for, so nobody
  reads it again for somebody else.${x.surnames.length ? ` Note on it each entry you pass that names one of this family's surnames, also
  when it is not the person you look for: ${x.surnames.join(', ')}.` : ''}
- Web search finds pages, indexes, transcriptions and other researchers' work; open what you use with
  fetch_page${x.browser ? ' (or browser_visit and the browser)' : ''} so it can be cited.
${x.browser === 'own' ? OWN_BROWSER : x.browser ? `
## The browser

You may use Claude in Chrome, in a tab of your own (close it when you finish), for sites that need the
owner's sign-in (the owner is already signed in there) or that the fetch tools cannot read.
- Call **browser_visit** with the address before every page you open or navigate to, then open exactly that
  address. It waits for the archive's limit and records the visit; findings may cite only visited pages.
  **Wait for its answer before you open the page**: never send browser_visit and the step that opens the page
  together (in parallel, or in one batch). When it says no, a page sent along with it has opened all the same,
  past the archive's limit.
  Clicking through a site's search counts too: claim each page it leads to. So does turning to the next image in a
  viewer: claim each image before you turn to it, also when the address stays the same.
- Never sign in or out, type a password, create an account, accept terms, solve a CAPTCHA, or change any
  setting. If a page wants any of that, leave it.
- If a site shows a CAPTCHA, "too many requests", a block page or a page that checks your browser ("Verifying
  browser", also when it goes on by itself), call **report_block** and stop using it.
- If a site the owner is signed in to asks for a sign-in, call **report_block** with signed_out: true: the owner
  is asked to sign in again, and no round spends a task on it until then.
- **A PDF:** call fetch_page with its address first. It answers with an address where the browser shows the file: open
  that one, and read it with screenshots (get_page_text sees nothing in a PDF). Many sites send a PDF as a download:
  opened at its own address it is saved on the owner's computer, and you see nothing.
- Prefer fetch_page and fetch_image where they work: they are quicker and keep the images. For a record
  seen only in the browser, quote it in the finding and cite the visited page.
- What you see in the browser is not kept, so nobody can check it. When the page shows a scan that has an
  address of its own (a "Save image" or download link, often at another archive), give that address to
  fetch_image and name the image in the finding. If that archive is resting, the tool notes the scan and it
  is fetched after the round. Never pass on an address that needs the sign-in.
` : ''}
## Rules

1. Research only these people and their direct context. People born ${x.pol.livingCutoffYear} or later without a death record may be living:
   never research or write about them (you may name them as a child or spouse, as the tree does; mark such a
   finding \`privateDetails\`).${x.exceptions}
2. **Cite only what you opened.** Every finding needs at least one source; a source's URL must be a page or
   image you fetched with fetch_page or fetch_image${x.browser ? ' or opened after browser_visit' : ''} in this task. Findings citing anything else are flagged.
   Search engine results are leads, not sources.
3. Confidence: \`confirmed\` (a record clearly matches: name, date, place and a relative), \`probable\`
   (one identifying detail missing), \`possible\` (a lead worth following). Other people's trees and
   compilations (member trees, aggregated profiles) are leads, not records: a finding resting only on them
   is at most \`possible\` and proposes no correction; find the record they rest on.
   A typed copy or an index (a transcribed census, a search result) is not the record either: whoever typed it can
   have misread it. Open the scan it was made from when an archive you may use shows it, keep it with fetch_image,
   and cite both. A finding resting only on a copy is at most \`probable\`; the site plans a look at the original.
4. Same-name traps: say which details tie a record to our person. Report conflicts with the tree in
   \`conflictsWith\`; never "correct" by preference. Corrections are decided by the owner. With a conflict,
   put the correction the record supports in \`change\`, so the owner can approve it in one step:
   \`{ fields: {birthDate, birthPlace, deathDate, deathPlace, given, surname, …}, spouse: <id in the tree> or
   {given, surname, sex, birthDate, birthPlace, deathDate, deathPlace}, marriage: {date, place}, family: "new" }\`, dates as
   1871-03-02, 1871, about 1870, before 1871 or after 1869. With a new spouse, give all you know of them.
   Give \`family: "new"\` with a spouse who is not the parent of the person's children already in the tree
   (a later marriage, for example).
   Somebody the tree has as a parent who is not: \`{ notParents: ["<id>", …] }\`, alone in its change. Only the link goes;
   the right parent, when the tree lacks them, is a finding of their own (below).
   Only what this record shows; leave a field out when the record does not settle it.
   A parent or child the tree does not have: record them as a finding of kind \`relative\`, and when you are at
   least \`probable\` that they belong there, offer them in its \`change\` (no conflict is needed):
   \`{ relative: { as: "parent", person: {given, surname, sex, birthDate, birthPlace, deathDate, deathPlace} } }\`,
   where \`as\` is what they are to the person (parent or child) and \`person\` may be an id in the tree instead.
   When a correction or a relative waits for the owner already, record what you found all the same, with everything
   you know now: the site keeps the fuller one. Do not write in a note which of them to approve.
   Go on from somebody you found, before the family has said yes to them: for a parent of a person whom another finding
   adds, give that finding's id, or the #number in this brief, in \`on\` (person_id stays the person in the tree the line starts from). Each step needs
   its own record that says whose child this is; the same name in the right place and time alone is not enough.
   One relative in each finding. For a child, give \`family: "new"\` when the other parent is not in the tree, and always
   \`otherParent\`, their name, when a record says who it was: the family sees it when they are asked whose child it is.
5. Every finding shows its source. Save every image that belongs to it (record page, gravestone, newspaper, photo, map) with
   fetch_image, and crop the relevant entry of a large page (\`crop\`): the whole page is kept beside it, so the
   year, month and parish written elsewhere on it are not lost. Only images the public may view.
   ${WORTH_SHOWING}
   Where an archive covers part of a page to protect people, keep it only as covered: if you kept a copy that shows
   what is covered, remove it with withdraw_record and its file name, and write nothing of what it showed.
   Of a page with only text that you opened with fetch_page, the site keeps the lines around your \`quote\`: copy the quote from the page as it stands.
   A page with only text, opened in a browser, cannot be opened again by the check after the round: put the
   entry in the source's \`text\`, word for word.
6. Never sign in yourself, solve a CAPTCHA, accept terms, or work around a block or a refusal. If something
   needs the owner (family knowledge, something they have at home, a choice, a record to pay for), use ask_owner.
   Never ask them to open a website, or to find, save or read a record: that is research. What you cannot
   reach now is an open question for a later task.
7. Write in ${x.pol.language}; keep original wording in \`quote\`, with your translation in \`description\`.
   The owner reads what you write on a phone, without knowing the research: \`title\`, \`description\`,
   \`conflictsWith\`, questions, open questions and the summary. Use whole, plain sentences. Name people by
   name, never by id; no file or field names (tree.json, childOf), no finding ids, no unexplained
   abbreviations or archive codes; dates like 26 July 1914. In \`conflictsWith\` say in two or three
   sentences what the tree says, what the record says, and why you trust the record (or do not). A question
   (ask_owner) starts with the one thing you ask, in a sentence of its own; what it is for goes in \`why\`,
   and what they do in \`steps\`, one action in each, every foreign word explained.
   They see only the question: to ask who is in a photograph, record it as a finding with its images and name it in \`shows\`.
8. Record each finding as soon as it is established (record_finding), and each search that found nothing
   (record_no_result). If you are stopped, what you recorded is kept.
   When something you recorded turns out to be wrong, put it right before you finish: record it again,
   whole, with \`replaces\` and its id, or take it back with withdraw_record and say why. Never leave a wrong
   finding with a note asking to disregard it. After finish_task nothing can be changed.
9. End with finish_task: the outcome (answered, partial, not-found or blocked), a 2–4 sentence summary,
   and the open questions as specific next steps, the most useful first (only a few become new leads).
   Begin each with one short question or step, at most 120 characters, that names the person in full: it becomes the
   lead's title. An open question is one that records can answer and that names the archive or site it needs, by the name in this
   brief: a round takes it when that archive can be used. What the owner has to decide or do
   is none: a correction goes in \`change\` of its finding, two people in the tree who may be one in a data_note with \`same\` (their two ids), the rest in ask_owner.
${x.dropped}
## Finding fields (record_finding)

title, kind (event | fact | relative | context | image), eventType (birth, baptism, confirmation, marriage,
death, burial, emigration, immigration, residence, census, occupation, naturalization, military, religion,
other), date {raw, iso}, place, description, quote, relative {name, relation, birth, death, inTreeId},
entry (whose entry the first image shows, or the page when there is no image, as the record writes the name, when it is not the person's or that
relative's own: the child whose baptism names a grandfather, say; a second reader is asked for that entry),
confidence, conflictsWith, change (the correction, see rule 4), on (the finding that adds the person this one is about, see rule 4), privateDetails (true if it mentions details of a possibly living relative),
facts [{type: occupation|residence, person (their id in the tree), name (as written), title, original, place, date}], images [names from
fetch_image], sources [{title, url, repository, citation, accessed}].
${x.familyNotes ? `\n## Notes on sources from this family's earlier research\n\n${x.familyNotes}\n` : ''}`;

export function writeBrief(db, { taskId, lead, group, runner = 'claude-code', browser: wanted = null }) {
  const pol = policy(db);
  const kind = browserFor(pol, runner, wanted), browser = kind === 'none' ? null : kind;
  const tree = treeOf(db);
  const vfs = dbVfs(db);
  const area = lead.area ? S.getArea(db, lead.area) : null;
  const without = S.leftOut(db, { task: taskId });
  const people = (lead.people || []).filter((id) => tree.people[id]).map((id) => {
    const p = tree.people[id];
    const blocked = personBlocked(pol, p, tree);
    return `- \`${id}\` **${p.name?.full || id}** (${lifeOf(p)})${blocked ? ' — MAY BE LIVING: do not research' : ''}\n${relatives(tree, id).map((r) => `  - ${r}`).join('\n')}`;
  });
  const sources = S.leadSources(db, lead.id).map((id) => S.getSource(db, id)).filter(Boolean)
    .map((s) => {
      const howto = S.howtoText(s.id);
      if (without.includes(s.id)) return `- **${s.name}** (${s.domains.join(', ')}): left out of this round. Open nothing there; if the question needs it, leave an open question that names it.`;
      const now = sourceRoom(db, s, { browser });
      return `- **${s.name}** (${s.domains.join(', ')}): ${S.rulesText(s, { browser: browserOpens(pol, s, browser) && browser })}${now.why && now.passes ? `\n  Not when this task was made: ${now.why.slice(s.name.length + 2)}. Use the other sources first; a scan there can be noted with fetch_image.` : ''}${s.notes ? `\n  ${s.notes.split('\n')[0]}` : ''}${howto ? `\n${howto.split('\n').map((l) => `  - ${l}`).join('\n')}` : ''}`;
    });
  const brief = vfs.text('research/BRIEF.md') || '';
  const familyNotes = (brief.match(/## Useful public sources[^\n]*\n([\s\S]*?)(?=\n## |$)/)?.[1] || '').trim();
  const exceptions = pol.exceptions.length ? `\n   Exceptions, from historical records only (never present-day details): ${pol.exceptions.map((e) => `\`${e.person}\`${e.note ? ` (${e.note})` : ''}`).join(', ')}.` : '';
  const dropped = pol.droppedTopics.length ? `10. The owner asked not to pursue: ${pol.droppedTopics.join('; ')}.\n` : '';
  const usable = S.leadSources(db, lead.id).map((id) => S.getSource(db, id)).filter(Boolean);
  const blank = fillsOf({ db, tree }, lead);
  return TEMPLATE({ records: recordsBrief(db) + booksBrief(db), render: canRender(db), fills: !blank || blank.what === 'story' ? null : blank.what === 'doubt' ? `a doubt about what the tree says of ${blank.name}` : `the ${blank.what} of ${blank.name}, which the tree lacks`, task: taskId, lead, group, area, people, pages: pagesFor(db, lead, usable, { skip: lead.from || null }).map(pageLine), surnames: surnamesFor(db, lead, tree), waits: newNames(db, lead.people || []).map((w) => `- \`#${w.id}\` ${w.name}${w.born ? `, born ${w.born}` : ''}${w.died ? `, died ${w.died}` : ''}: ${w.as} of ${w.onFinding ? w.of : tree.people[w.of]?.name?.full || w.of} (${w.confidence || 'not rated'})`), read: alreadyRead(tree, lead.people || [], vfs, lead.from), sources, pol, browser, exceptions, dropped, familyNotes, told: ownerWords(db, lead) });
}

// ---------- rounds ----------

/**
 * Tasks of the running round whose agent has stopped: no tool call (or, not begun, no start) for
 * research.staleTaskMinutes. They are stopped and ended with what they recorded, and the round closes
 * once none is left. Returns the task ids.
 */
export function reapStale(db, { now: at = Date.now() } = {}) {
  const round = runningRound(db);
  if (!round) return [];
  const minutes = policy(db).staleTaskMinutes;
  const out = [];
  for (const t of roundTasks(db, round.id).filter((x) => x.status === 'ready' || x.status === 'running')) {
    const last = Math.max(...[t.last_tool_at, t.started_at, round.started_at].filter(Boolean).map(Date.parse));
    if (at - last < minutes * 60e3) continue;
    stopTask(db, t.id, `no tool call for ${Math.round((at - last) / 60e3)} min: its agent seems to have ended`);
    try { finishTask(db, t.id, { summary: 'Ended by the orchestrator: its agent stopped without finishing.' }); } catch { /* reported in the task */ }
    out.push(t.id);
  }
  if (out.length) S.logEvent(db, 'task', `Task(s) ${out.join(', ')} ended: no tool call for ${minutes} min.`, { roundId: round.id });
  maybeCloseRound(db, round.id);
  return out;
}

export async function startRound(db, { runner = 'claude-code', trigger = 'manual', max = null, actor = 'cli', fetchImpl, planUsed = null, browser: wanted = null, without: names = [] } = {}) {
  const pol = policy(db);
  const without = [...new Set(names.map((n) => S.getSource(db, n)?.id || S.sourcesNamed(db, n)[0] || (() => { throw new OrchestratorError(`There is no archive called "${String(n).slice(0, 80)}" here.`); })()))];
  const browser = browserFor(pol, runner, wanted);
  if (pol.paused) throw new OrchestratorError('Research is paused. Resume it on Admin → Research runs or with: familykeeper research resume');
  if (trigger === 'schedule' && pol.mode === 'manual') throw new OrchestratorError('No round is started by a schedule in manual mode: there an admin starts each one. Change the mode on Admin → Research runs.');
  if (pol.planLimitPercent && planUsed != null && planUsed >= pol.planLimitPercent) throw new OrchestratorError(`No round now: ${planUsed}% of the Claude plan's usage limit is used, and rounds stop at ${pol.planLimitPercent}% (research.planLimitPercent).`);
  reapStale(db);
  const open = runningRound(db);
  if (open) throw new OrchestratorError(`Round ${open.id} is still running. Finish or stop its tasks first (familykeeper research close-round).`);

  // test queries for blocked sources whose block has run out
  const checks = [];
  for (const s of S.listSources(db)) {
    if (s.state === 'blocked' && !S.signInQuestion(db, s.id) && s.canary?.url && !(Date.parse(s.blocked_until) > Date.now())) checks.push({ source: s.id, ...(await runCanary(db, s, { fetchImpl })) });
  }

  S.linkLeads(db);
  settleLeads(db, { by: actor });
  const { take, skipped, budget } = selectLeads(db, { max, runner, browser, without });
  if (!take.length) return { round: null, tasks: [], skipped, checks, budget,
    message: budget.left < budget.need ? `No round now: ${budgetReason(budget)}.` : 'Nothing is ready: every ready lead waits for a source, or the plan has no ready leads.' };

  const roundId = Number(db.raw.prepare('INSERT INTO research_rounds (started_at, mode, trigger, runner, status, without) VALUES (?, ?, ?, ?, ?, ?)').run(now(), pol.mode, trigger, runner, 'running', without.length ? JSON.stringify(without) : null).lastInsertRowid);
  const tasks = [];
  for (const { lead } of take) {
    const group = groupIdFor(db, lead);
    // the model and effort its researcher runs with (the lead's own, else the settings); for Claude Code
    // tasks the model is replaced by the one that ran, once their usage is recorded
    const run = runFor(pol, lead);
    const id = Number(db.raw.prepare('INSERT INTO research_tasks (round_id, lead_id, group_id, runner, model, status, browser) VALUES (?, ?, ?, ?, ?, ?, ?)').run(roundId, lead.id, group, runner, run.model, 'ready', browser).lastInsertRowid);
    const brief = writeBrief(db, { taskId: id, lead, group, runner, browser });
    db.raw.prepare('UPDATE research_tasks SET brief_md = ? WHERE id = ?').run(brief, id);
    tasks.push({ id, lead: lead.id, title: lead.title, group, ...run });
  }
  S.logEvent(db, 'round', `Round ${roundId} started (${trigger}, ${runner}): ${tasks.map((t) => t.lead).join(', ')}.`, { roundId });
  db.audit(actor, 'research.round.start', 'research_round', roundId, { tasks: tasks.map((t) => t.id) });
  return { round: roundId, tasks, skipped, checks, browser, without: without.map((id) => S.getSource(db, id).name) };
}

/** The brief, and mark the task running. */
export function beginTask(db, taskId) {
  const t = getTask(db, taskId);
  if (!t) throw new OrchestratorError(`There is no task ${taskId}.`);
  if (t.status === 'ready') db.raw.prepare("UPDATE research_tasks SET status = 'running', started_at = ? WHERE id = ?").run(now(), taskId);
  return t.brief_md;
}

export function stopTask(db, taskId, reason = 'stopped by the owner') {
  db.raw.prepare("UPDATE research_tasks SET status = 'stopped', error = ?, ended_at = COALESCE(ended_at, ?) WHERE id = ? AND status IN ('ready', 'running')").run(reason, now(), taskId);
}

// ---------- staging -> research group ----------

export const staging = (db, taskId) => db.raw.prepare('SELECT * FROM research_staging WHERE task_id = ? ORDER BY id').all(taskId).map((r) => ({ ...r, payload: P(r.payload) }));

function reportMd(group, summary, s, extra) {
  const lines = [`# ${group}`, '', summary || '', ''];
  const findings = s.filter((r) => r.kind === 'finding');
  if (findings.length) {
    lines.push('## Findings', '');
    for (const { payload: { person, finding: f } } of findings) {
      lines.push(`- **${f.title}** (${f.confidence}) — person \`${person}\`${f.date?.raw ? `, ${f.date.raw}` : ''}${f.place ? `, ${f.place}` : ''}`);
      if (f.description) lines.push(`  ${f.description}`);
      for (const src of f.sources || []) lines.push(`  - ${src.title || 'source'}${src.citation ? `, ${src.citation}` : ''}${src.url ? ` — [link](${src.url})` : ''}${src.credit ? ` (${src.credit})` : ''}`);
      if (f.conflictsWith) lines.push(`  - Differs from the tree: ${f.conflictsWith}`);
      if (f.change) lines.push(`  - Proposed correction: ${describeChange(f.change)}`);
    }
    lines.push('');
  }
  const pages = s.filter((r) => r.kind === 'pages');
  if (pages.length) { lines.push('## Pages read', ''); for (const r of pages) lines.push(pageLine({ read: true, group, ...r.payload, names: r.payload.names || [] })); lines.push(''); }
  const none = s.filter((r) => r.kind === 'no_result');
  if (none.length) { lines.push('## Searched without result', ''); for (const r of none) lines.push(`- ${[r.payload.source, r.payload.query, r.payload.note].filter(Boolean).join(' · ')}`); lines.push(''); }
  const back = s.filter((r) => r.kind === 'withdrawn');
  if (back.length) { lines.push('## Withdrawn by the researcher', '', 'Recorded and then taken back; not results.', ''); for (const { payload: w } of back) lines.push(`- ${w.title}: ${w.reason}`); lines.push(''); }
  const qs = s.filter((r) => r.kind === 'note' && r.payload.kind === 'open_question');
  if (qs.length) { lines.push('## Open questions', ''); for (const r of qs) lines.push(`- ${r.payload.text}`); lines.push(''); }
  if (extra) lines.push('## Notes from the researcher', '', extra, '');
  return lines.join('\n');
}

/**
 * End a task: build research/<group>.json (+ .md, + images) from what it recorded, check and store it,
 * and turn conflicts, open questions and the lead's progress into proposals.
 */
export const OUTCOMES = ['answered', 'partial', 'not-found', 'blocked'];

/**
 * The state a task proposes for its lead: answered or not found → done (what was searched is recorded);
 * partly answered, or stopped by a limit → ready again; blocked (the records need the owner: a sign-in,
 * a paid record, family knowledge) → needs-human. Without an outcome: done, or ready if stopped.
 */
function nextLeadState(outcome, stopped) {
  if (stopped) return { state: 'ready', why: 'stopped early, keep it ready' };
  return ({ answered: { state: 'done', why: 'answered, mark done' }, partial: { state: 'ready', why: 'partly answered, keep it ready' },
    'not-found': { state: 'done', why: 'searched, nothing found, mark done' }, blocked: { state: 'needs-human', why: 'the records need you' } })[outcome]
    || { state: 'done', why: 'mark done' };
}

export function finishTask(db, taskId, { summary = '', openQuestions = [], report = '', outcome = null, actor = null } = {}) {
  const t = getTask(db, taskId);
  if (!t) throw new OrchestratorError(`There is no task ${taskId}.`);
  if (t.status === 'done') return { already: true, ...t.result };
  if (outcome != null && !OUTCOMES.includes(outcome)) throw new OrchestratorError(`outcome is one of ${OUTCOMES.join(', ')}.`);
  const pol = policy(db);
  const lead = t.lead_id ? S.getLead(db, t.lead_id) : null;
  const group = t.group_id;
  // a retry (after the checks refused the results) does not record the same questions twice
  const asked = new Set(staging(db, taskId).filter((r) => r.kind === 'note' && r.payload.kind === 'open_question').map((r) => String(r.payload.text)));
  for (const q of openQuestions) {
    if (asked.has(String(q))) continue;
    asked.add(String(q));
    db.raw.prepare('INSERT INTO research_staging (task_id, kind, payload, created_at) VALUES (?, ?, ?, ?)').run(taskId, 'note', JSON.stringify({ kind: 'open_question', text: String(q) }), now());
  }
  const s = staging(db, taskId);
  const findings = s.filter((r) => r.kind === 'finding');
  const images = s.filter((r) => r.kind === 'image');
  const wholePages = new Map(s.filter((r) => r.kind === 'page').map((r) => [r.payload.name, r.sha256]));   // what the crops were cut from
  const changes = [];

  if (findings.length || s.some((r) => !['image', 'page'].includes(r.kind))) {
    const people = {};
    for (const { payload: { person, finding } } of findings) {
      const named = (finding.images || []).map((name) => images.find((i) => i.payload.name === name)).filter(Boolean);
      const file = (im) => `images/${group}/${im.payload.name}`;
      const f = { ...finding, images: named.filter((im) => im.sha256).map((im) => ({ file: file(im), ...im.payload.meta, ...(wholePages.has(im.payload.page) ? { page: `images/${group}/${im.payload.page}` } : {}) })) };
      // scans noted while their archive was resting: verify_round fetches them (review.mjs, savePendingScans)
      const later = named.filter((im) => !im.sha256).map((im) => ({ file: file(im), fetch: im.payload.later, ...im.payload.meta }));
      if (later.length) f.pendingImages = later;
      (people[person] ||= { narrative: null, findings: [] }).findings.push(f);
    }
    const notes = (k) => s.filter((r) => r.kind === 'note' && r.payload.kind === k).map((r) => r.payload);
    const json = {
      group, researchedAt: today(), summary: summary || null, outcome: outcome || null, task: taskId, lead: t.lead_id, people,
      context: notes('context').map(({ kind, ...c }) => c),
      places: notes('place').map(({ kind, ...p }) => p),
      openQuestions: notes('open_question').map((q) => q.text),
      duplicatesInTree: notes('data_note').map(({ kind, ...d }) => d),
      searchedWithoutResult: s.filter((r) => r.kind === 'no_result').map((r) => r.payload),
    };
    const pagesRead = s.filter((r) => r.kind === 'pages').map((r) => r.payload);
    if (pagesRead.length) json.pagesRead = pagesRead;
    // what the researcher took back, and why (what it said stays in the task's own record)
    const withdrawn = s.filter((r) => r.kind === 'withdrawn').map(({ payload: { id, was, title, person, reason } }) => ({ id, was, title, ...(person ? { person } : {}), reason }));
    if (withdrawn.length) json.withdrawn = withdrawn;
    changes.push({ path: `research/${group}.json`, bytes: JSON.stringify(json, null, 2) });
    changes.push({ path: `research/${group}.md`, bytes: reportMd(group, summary, s, report) });
    const used = new Set(findings.flatMap((r) => r.payload.finding.images || []));
    for (const im of images) if (used.has(im.payload.name)) {
      const bytes = im.sha256 && mediaStore(db).get(im.sha256);
      if (bytes) changes.push({ path: `research/images/${group}/${im.payload.name}`, bytes });
    }
    for (const name of new Set(images.filter((im) => used.has(im.payload.name)).map((im) => im.payload.page).filter((x) => wholePages.has(x)))) {
      const bytes = mediaStore(db).get(wholePages.get(name));
      if (bytes) changes.push({ path: `research/images/${group}/${name}`, bytes });
    }
  }

  let stored = null;
  if (changes.length) {
    try {
      stored = applyChanges(db, changes, {
        actor: actor || `agent:task-${taskId}`, action: 'research.import',
        after: (d) => d.recordImport('research', { label: group, path: `research/${group}.json`, actor: actor || `agent:task-${taskId}`, stats: { findings: findings.length, images: images.length, task: taskId } }),
      });
    } catch (e) {
      const msg = e instanceof ChangeRejected ? e.errors.join('; ') : e.message;
      db.raw.prepare("UPDATE research_tasks SET status = 'failed', error = ?, ended_at = ? WHERE id = ?").run(`could not store the results: ${msg}`.slice(0, 2000), now(), taskId);
      S.logEvent(db, 'task-failed', `Task ${taskId} (${t.lead_id}): results not stored: ${msg}`, { roundId: t.round_id, taskId });
      throw new OrchestratorError(`The results did not pass the checks, so nothing was stored (they are kept in the task): ${msg}`);
    }
  }

  // proposals: the owner decides tree fixes; plan changes apply at once only in autonomous mode
  const auto = pol.mode === 'autonomous';
  for (const { payload: { person, finding } } of findings) {
    if (finding.conflictsWith || finding.change) S.addProposal(db, { kind: 'tree-fix', title: `${finding.title}: ${finding.change?.relative && !finding.conflictsWith ? 'someone to add to the tree' : 'differs from the tree'}`, payload: { person, finding: finding.id, group, conflict: finding.conflictsWith || null, confidence: finding.confidence, ...(finding.change ? { change: finding.change } : {}), ...(finding.on ? { on: finding.on } : {}) }, fromTask: taskId });
  }
  // two people a researcher says may be one: somebody in the family says whether they are
  sortNotes(db, s.filter((r) => r.kind === 'note' && r.payload.kind === 'data_note').flatMap((r, i) => (r.payload.same?.length === 2 ? [{ note: `${group}#${i}`, is: 'same-person', people: r.payload.same }] : [])), { by: actor || `agent:task-${taskId}`, fromTask: taskId });
  refreshOpinions(db);
  // a task that made no request and recorded no finding (a limit stopped it at once) read nothing: its
  // lead stays as it is, ready for a later round, and its notes (which only restate the lead) propose nothing
  // (a search of the records kept here makes no request, but it is research)
  const researched = findings.length > 0 || Boolean(db.raw.prepare('SELECT 1 FROM source_requests WHERE task_id = ? LIMIT 1').get(taskId)) || Boolean(db.raw.prepare("SELECT 1 FROM research_events WHERE task_id = ? AND kind = 'records' LIMIT 1").get(taskId));
  if (lead && !researched) S.logEvent(db, 'task', `Task ${taskId} (${lead.id}) researched nothing; the lead stays ${lead.state}.`, { taskId, roundId: t.round_id });
  if (lead && researched) {
    const { state: next, why } = nextLeadState(outcome, t.status === 'stopped');
    if (next === lead.state) S.logEvent(db, 'task', `Task ${taskId} (${lead.id}): ${why.replace(/, (keep it|mark) \w+$/, '')}; the lead stays ${next}.`, { taskId, roundId: t.round_id });
    else {
      const pid = S.addProposal(db, { kind: 'lead-state', title: `Lead "${lead.title}": ${why}`, payload: { lead: lead.id, state: next, group, outcome: outcome || null }, fromTask: taskId, state: auto ? 'approved' : 'open' });
      if (auto) { S.setLeadState(db, lead.id, next, { note: `round ${t.round_id}, task ${taskId}` }); S.decideProposal(db, pid, 'approved', 'autonomous'); }
    }
    // open questions become new leads, at most research.newLeadsPerTask, and never one like a lead that
    // exists or is proposed already; the others stay in the research group, where the planner reads them
    const known = [...S.listLeads(db).map((l) => l.title), ...S.listProposals(db, 'open').filter((p) => p.kind === 'new-lead').map((p) => p.payload?.title || p.title)];
    let proposed = 0, tree = null;
    const kept = [], about = [...new Set([...(lead.people || []), ...findings.map((f) => f.payload.person)])];
    for (const q of s.filter((r) => r.kind === 'note' && r.payload.kind === 'open_question')) {
      // the title is the question's first sentence (or its start); a question longer than that is kept whole in why
      const text = String(q.payload.text || '').replace(/\s+/g, ' ').trim();
      const title = shortTitle(text);
      if (!title || known.some((k) => similarText(k, title))) continue;
      if (proposed >= pol.newLeadsPerTask) { kept.push(title); continue; }
      proposed++;
      known.push(title);
      // about whom it names, who may be a brother of the lead's people; naming nobody, it is about them
      const named = peopleNamed((tree ||= treeOf(db)), text, about);
      const p = { area: lead.area, title, why: title === text ? `Open question from ${group}` : `${text} (open question from ${group})`, from: group, people: named.length ? named : lead.people || [] };
      const id = S.addProposal(db, { kind: 'new-lead', title: `New lead: ${p.title}`, payload: p, fromTask: taskId, state: auto ? 'approved' : 'open' });
      if (auto) applyProposal(db, S.getProposal(db, id), 'autonomous');
    }
    if (kept.length) S.logEvent(db, 'task', `Task ${taskId} (${lead.id}): ${kept.length} more open question(s) kept in ${group} for the planner, not proposed as leads.`, { taskId, roundId: t.round_id });
  }

  const result = { group, outcome: outcome || null, findings: findings.length, images: images.length, stored: Boolean(stored), report: stored?.report || null, warnings: stored?.warnings || [] };
  db.raw.prepare("UPDATE research_tasks SET status = 'done', ended_at = COALESCE(ended_at, ?), result = ? WHERE id = ?").run(now(), JSON.stringify(result), taskId);
  S.logEvent(db, 'task-done', `Task ${taskId} (${t.lead_id}) finished: ${findings.length} finding(s), ${images.length} image(s)${summary ? `. ${summary}` : ''}`, { roundId: t.round_id, taskId });
  if (t.round_id) maybeCloseRound(db, t.round_id);
  return result;
}

function maybeCloseRound(db, roundId) {
  const open = db.raw.prepare("SELECT COUNT(*) n FROM research_tasks WHERE round_id = ? AND status IN ('ready', 'running')").get(roundId).n;
  if (!open) closeRound(db, roundId);
}

/** End a round: stop what still runs (keeping what it recorded), write the report. */
export function closeRound(db, roundId, { reason = null } = {}) {
  const round = db.raw.prepare('SELECT * FROM research_rounds WHERE id = ?').get(roundId);
  if (!round || round.status !== 'running') return null;
  for (const t of roundTasks(db, roundId).filter((x) => x.status === 'ready' || x.status === 'running')) {
    stopTask(db, t.id, reason || 'the round was closed');
    try { finishTask(db, t.id, { summary: 'Stopped when the round was closed.' }); } catch { /* reported in the task */ }
  }
  const tasks = roundTasks(db, roundId);
  const req = db.raw.prepare('SELECT r.source_id, COUNT(*) n FROM source_requests r JOIN research_tasks t ON t.id = r.task_id WHERE t.round_id = ? GROUP BY r.source_id').all(roundId);
  const md = [`# Round ${roundId}`, '', `Started ${round.started_at.slice(0, 16).replace('T', ' ')} UTC (${round.trigger}, ${round.runner}, ${round.mode} mode).`, '',
    ...tasks.map((t) => `- Task ${t.id} — ${t.lead_id}: ${t.status}${t.result ? `, ${t.result.findings} finding(s), ${t.result.images} image(s) → \`${t.group_id}\`` : ''}${t.error ? ` (${t.error})` : ''}`),
    '', `Requests: ${req.map((r) => `${r.source_id} ${r.n}`).join(', ') || 'none'}.`].join('\n');
  db.raw.prepare("UPDATE research_rounds SET status = 'done', ended_at = ?, usage = ?, report_md = ? WHERE id = ?").run(now(), JSON.stringify({ requests: req }), md, roundId);
  S.logEvent(db, 'round', `Round ${roundId} ended: ${tasks.filter((t) => t.status === 'done').length} of ${tasks.length} task(s) done.`, { roundId });
  afterRound(db, roundId);
  return md;
}

// ---------- the needs-you queue ----------

/** The id of the lead an approved new-lead becomes. */
export const leadIdOf = (p) => `${p.payload?.from || 'lead'}-q${p.id}`;

/** What approving a proposal does to the plan. */
export function applyProposal(db, p, by) {
  const x = p.payload || {};
  if (p.kind === 'lead-state' && x.sameAs && S.getLead(db, x.lead) && S.getLead(db, x.sameAs)) S.mergeLead(db, x.lead, x.sameAs);
  else if (p.kind === 'lead-order') { for (const o of x.order || []) if (S.getLead(db, o.lead)) S.setLeadPriority(db, o.lead, o.to); }
  else if (p.kind === 'lead-state' && x.lead && S.getLead(db, x.lead)) S.setLeadState(db, x.lead, x.state, { waitUntil: x.waitUntil || null, note: `approved by ${by}` });
  if (p.kind === 'new-lead' && x.area && S.getArea(db, x.area)) {
    S.upsertLead(db, x.area, { id: leadIdOf(p), title: x.title, state: 'ready', priority: [1, 2, 3].includes(x.priority) ? x.priority : 3, why: x.why, from: x.from, people: x.people || [], ...(x.fills ? { fills: x.fills } : {}), ...(x.where ? { where: x.where } : {}) }, 999);
  }
  // tree-fix: decide() makes its change in the tree (applyTreeFix)
}

const DRY = Symbol('dry run');

/**
 * Approve or reject a proposal. An approved tree fix with a change (the one given here, else the one
 * the researcher proposed) is made in the tree kept in the database, in the same transaction as the
 * decision, through the same code as the site's edit form; every edit has its own audit row.
 * opts: { by, note, change (a change, core/tree-edit.mjs), apply (false: only record the decision),
 * dryRun (show what it would do; nothing is stored), keep, take (two who are one person: whose record stays, and
 * which details of the other's to take; core/merge-people.mjs) }.
 * family 'unsure': the owner does not know who the other parent is. Then it is made in a family of their own, as with
 * 'new', and a lead finds out (findOut in follow-up.mjs).
 * Returns the proposal, with { applied: { lines, family?, spouse?, relative? } } or { hint } for a tree fix.
 */
export function decide(db, proposalId, approve, opts = {}) {
  const unsure = approve && opts.family === 'unsure';
  const r = decideOne(db, proposalId, approve, unsure ? { ...opts, family: 'new' } : opts);
  if (opts.dryRun || isAgentActor(opts.by || 'admin')) return r;
  if (unsure) {
    const asked = findOut(db, r, 'parent', { by: opts.by || 'admin', child: r.applied?.relative || null });
    return { ...r, asked };
  }
  // what somebody wrote with a no is looked into (follow-up.mjs)
  const lead = followUp(db, r, approve, { by: opts.by || 'admin', note: opts.note });
  return lead ? { ...r, followUp: lead } : r;
}
function decideOne(db, proposalId, approve, { by = 'admin', note = null, change = null, family = null, keep = null, take = null, apply = true, dryRun = false, settle = true } = {}) {
  if (!dryRun) refreshOpinions(db, { id: proposalId });   // the opinion a decision is compared with is the one of that moment
  const p = S.getProposal(db, proposalId);
  if (!p) throw new OrchestratorError(`There is no proposal ${proposalId}.`);
  if (p.state !== 'open') throw new OrchestratorError(`Proposal ${proposalId} is ${p.state} already.`);
  if (p.kind === 'same-person') return samePerson(db, p, approve, { by, note, keep, take, dryRun });
  if (change && !(approve && p.kind === 'tree-fix')) throw new OrchestratorError('A change goes only with approving a tree fix.');
  // family: where the change's spouse or relative goes ('new', or a family id), when the owner says so on approving
  const base = approve && p.kind === 'tree-fix' && apply ? (change || p.payload?.change || null) : null;
  const fix = base && family ? { ...base, family } : base;
  // a child proposed in a family of their own, when the person has children with no other parent in the tree (their
  // brothers and sisters, approved before them, as a rule): the owner says whether they belong together
  const parent = fix?.family === 'new' && !family && !change && fix.relative?.as === 'child' ? p.payload?.person : null;
  if (parent && isStored(db)) {
    const tree = treeOf(db);
    const alone = (tree.people[parent]?.spouseIn || []).find((id) => { const f = tree.families[id]; return f && !(f.husband && f.wife) && f.children?.length; });
    if (alone) throw new OrchestratorError(`${tree.people[parent].name?.full || parent} has children with no other parent in the tree: ${tree.families[alone].children.map((c) => tree.people[c]?.name?.full || c).join(', ')}. Say whether this one belongs with them (family ${alone}) or in a family of their own (family new).`);
  }
  if (family && !fix?.spouse && !fix?.relative) throw new OrchestratorError('A family goes only with approving a tree fix that adds a spouse or a relative.');
  if (fix) {
    try { checkChange(fix); } catch (e) { throw new OrchestratorError(e.message); }
    if (!p.payload?.person) throw new OrchestratorError(`Proposal ${proposalId} names no person, so its change cannot be made.`);
    // in a line past the tree, the person it changes is one that another item adds
    const about = p.payload.on ? subjectOfFix(db, p.payload) : { person: p.payload.person };
    if (about.waits) throw new OrchestratorError(`${nameIn(about.waits.payload.change.relative.person)} is not in the tree yet. Say yes to that first (#${about.waits.id}).`);
    if (about.gone) throw new OrchestratorError('The person it is about was not added to the tree, so nobody can be added to them.');
    if (!isStored(db)) throw new OrchestratorError('The tree is still built from the imported files, so a change cannot be made here: add it to corrections.json, or approve with --no-apply.');
    let applied = null;
    try {
      changeTree(db, by, (ed) => {
        applied = applyChange(ed, about.person, fix, { livingCutoff: livingCutoff(db), why: `research queue #${proposalId}${p.payload.finding ? ` (finding ${p.payload.finding})` : ''}` });
        if (dryRun) throw DRY;
        S.setProposalPayload(db, proposalId, { ...p.payload, change: fix, applied: { at: now(), by, lines: applied.lines, ...(applied.family ? { family: applied.family } : {}), ...(applied.spouse ? { spouse: applied.spouse } : {}), ...(applied.relative ? { relative: applied.relative } : {}) } });
        S.decideProposal(db, proposalId, 'approved', by, note);
        db.audit(by, 'research.proposal.approve', 'proposal', proposalId, { kind: p.kind, title: p.title, change: fix, applied: applied.lines });
      });
    } catch (e) {
      if (e === DRY) return { ...p, dryRun: true, applied };
      if (e.status) throw new OrchestratorError(e.message);
      throw e;
    }
    // before anything reads the tree again: it is built from the findings too, so a mark after that builds it once more
    if (applied.relative && p.payload.finding && !p.payload.step) relativeInTree(db, p.payload.finding, applied.relative, by);
    if (settle) settleNotes(db, { by });
    answerRepeats(db, proposalId);
    return { ...S.getProposal(db, proposalId), applied };
  }
  if (dryRun) return { ...p, dryRun: true, hint: hintFor(p, approve, apply) };
  const effect = answerEffect(db, p, approve, by, note);
  if (approve) applyProposal(db, p, by);
  S.decideProposal(db, proposalId, approve ? 'approved' : 'rejected', by, note);
  db.audit(by, approve ? 'research.proposal.approve' : 'research.proposal.reject', 'proposal', proposalId, { kind: p.kind, title: p.title });
  if (p.kind === 'check-finding') refreshOpinions(db);
  if (['tree-fix', 'new-lead'].includes(p.kind)) settleNotes(db, { by });
  if (p.kind === 'tree-fix' && !approve) cutLine(db, proposalId);
  // a question that stood for a lead of the owner's: answered, the research goes on with it; if they cannot help, it rests
  if (p.kind === 'question' && p.payload?.forLead && S.getLead(db, p.payload.lead)?.state === 'needs-human') S.setLeadState(db, p.payload.lead, approve ? 'ready' : 'blocked', { note: approve ? 'the owner answered' : 'the family cannot help with it' });
  // signed in again: the archive is open to the research
  if (p.kind === 'question' && p.payload?.signIn && approve && S.getSource(db, p.payload.signIn)?.state === 'blocked') S.setSourceState(db, p.payload.signIn, 'ok', { note: 'the owner signed in again' });
  const hint = effect || hintFor(p, approve, apply);
  return { ...S.getProposal(db, proposalId), ...(hint ? { hint } : {}) };
}

/** Two people who may be one: a yes makes them one person (undone from their History), a no is remembered and not asked again. */
function samePerson(db, p, approve, { by, note, keep, take, dryRun }) {
  if (isAgentActor(by)) throw new OrchestratorError('Whether two people are one is for the family to say.');
  if (!isStored(db)) throw new OrchestratorError('The tree is still built from the imported files, so nobody can be merged here.');
  const tree = treeOf(db), alias = (id) => (tree.people[id] ? id : tree.merged?.[id] || id);
  const [a, b] = p.payload.people.map(alias), kept = keep ? alias(keep) : a, other = kept === a ? b : a;
  if (a === b || !tree.people[a] || !tree.people[b]) throw new OrchestratorError('The tree has only one of them now.');
  if (![a, b].includes(kept)) throw new OrchestratorError('keep: one of the two.');
  if (dryRun) return { ...p, dryRun: true };
  try {
    changeTree(db, by, (ed) => {
      if (approve) {
        const names = [kept, other].map((id) => tree.people[id].name?.full || id);
        mergePeople(ed, kept, other, { take: take || {}, why: `research queue #${p.id}` });
        S.setProposalPayload(db, p.id, { ...p.payload, applied: { at: now(), by, lines: [`${names[1]} (${other}) was made one with ${names[0]} (${kept})`] } });
      } else dismissPair(db, a, b, by);
      S.decideProposal(db, p.id, approve ? 'approved' : 'rejected', by, note);
      db.audit(by, approve ? 'research.proposal.approve' : 'research.proposal.reject', 'proposal', p.id, { kind: p.kind, title: p.title });
    });
  } catch (e) { if (e.status) throw new OrchestratorError(e.message); throw e; }
  settleNotes(db, { by });
  const done = S.getProposal(db, p.id);
  return approve ? { ...done, applied: done.payload.applied } : done;
}

/**
 * The relative a finding is about is in the tree now, as `personId`: the finding says so, and they leave the list of
 * new people. finding: its id ("<group>-f<n>"). False when it is not stored, or is not about a new relative.
 */
export function relativeInTree(db, finding, personId, by) {
  const group = String(finding || '').replace(/-f\d+$/, ''), file = `research/${group}.json`;
  const vfs = dbVfs(db);
  const doc = /^[a-z0-9-]+$/i.test(group) && vfs.exists(file) ? vfs.json(file) : null;
  const f = Object.values(doc?.people || {}).flatMap((p) => p.findings || []).find((y) => y.id === finding);
  if (!f?.relative || f.relative.inTreeId) return false;
  f.relative.inTreeId = personId;
  applyChanges(db, [{ path: file, bytes: JSON.stringify(doc, null, 2) }], { actor: by, action: 'research.finding.relative', report: false });
  return true;
}

/**
 * Put a change to the tree in the owner's queue: a correction, or a relative to add. It changes nothing in the tree;
 * the owner approves it there. finding: the finding that supports it, if any: when its own item waits without a
 * worked-out change, that item gets this one. Returns { id, updated }.
 */
export function proposeChange(db, { person, change, why = null, finding = null, on = null, by }) {
  if (on) return proposeOnLine(db, { on, change, why, finding, by });
  try { checkChange(change); } catch (e) { throw new OrchestratorError(e.message); }
  if (!isStored(db)) throw new OrchestratorError('The tree is still built from the imported files, so a change to it cannot be proposed here.');
  let name = person;
  try {
    changeTree(db, by, (ed) => { name = ed.person(person)?.name?.full || person; applyChange(ed, person, change, { livingCutoff: livingCutoff(db) }); throw DRY; });
  } catch (e) {
    // which family it is about is a question the owner answers on approving
    if (e !== DRY && e.asks !== 'family') { if (e.status) throw new OrchestratorError(e.message); throw e; }
  }
  const group = finding ? String(finding).replace(/-f\d+$/, '') : null, file = `research/${group}.json`;
  const vfs = dbVfs(db);
  const doc = finding && /^[a-z0-9-]+$/i.test(group) && vfs.exists(file) ? vfs.json(file) : null;
  const f = Object.values(doc?.people || {}).flatMap((p) => p.findings || []).find((y) => y.id === finding);
  if (finding && !f) throw new OrchestratorError(`There is no finding ${finding}.`);
  const open = S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix' && p.payload?.person === person);
  const same = open.find((p) => JSON.stringify(p.payload.change) === JSON.stringify(change));
  if (same) return { id: same.id, updated: false };
  const isStory = (c) => Object.keys(c || {}).join() === 'fields' && Object.keys(c.fields).join() === 'story';
  // a new version of a life story that waits takes its place
  const waits = isStory(change) ? open.find((p) => isStory(p.payload.change)) : finding && open.find((p) => p.payload.finding === finding && !p.payload.change);
  const more = { change, ...(why ? { why } : {}), proposedBy: by };
  let id = waits?.id;
  if (waits) S.setProposalPayload(db, waits.id, { ...waits.payload, ...more });
  else id = S.addProposal(db, { kind: 'tree-fix', title: `${f?.title || name}: ${describeChange(change)}`.slice(0, 300), payload: { person, ...(f ? { finding, group, confidence: f.confidence, conflict: f.conflictsWith || null } : {}), ...more } });
  db.audit(by, 'research.proposal.add', 'proposal', id, { kind: 'tree-fix', person, change });
  refreshOpinions(db, { id });
  return { id, updated: Boolean(waits) };
}

const nameIn = (p) => [p?.given, p?.surname].filter(Boolean).join(' ');

/**
 * What a change to somebody who is not in the tree yet has to be: a parent of theirs who is new too. on: the finding that
 * adds them. Returns the person in the tree the line hangs on. (Once they are in the tree, the change goes on their id.)
 */
export function checkOnLine(db, on, change, { adds = null } = {}) {
  const r = change?.relative;
  if (!addsSomebody(change) || r.as !== 'parent' || Object.keys(change).some((k) => k !== 'relative')) throw new OrchestratorError('on goes with a change that adds a new parent, and nothing else: { relative: { as: "parent", person: { given, surname, … } } }.');
  if (adds) return null;   // the finding is of the same task: the caller knows the person
  const at = subjectOfFix(db, { on });
  // a finding that names both parents waits as two steps of a line: only the number says which of them is meant
  const drawn = /^#/.test(on) || !at.waits?.payload.step ? [] : S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix' && p.payload?.step && p.payload.finding === on && addsSomebody(p.payload.change)).sort((a, b) => a.id - b.id);
  if (drawn.length > 1) throw new OrchestratorError(`${on} adds ${drawn.length} people who wait for the family's yes: ${drawn.map((p) => `${nameIn(p.payload.change.relative.person)} (#${p.id})`).join(', ')}. Give on the number of the one you mean, with its #.`);
  if (at.person) throw new OrchestratorError(`The person ${on} adds is in the tree now, as ${at.person}: use that id, without on.`);
  if (at.gone) throw new OrchestratorError(`${on} adds nobody who waits for the family's yes. on is the id of a finding whose change adds a new person.`);
  return anchorOf(db, on);
}

/** proposeChange for a parent of somebody who is not in the tree yet. */
function proposeOnLine(db, { on, change, why, finding, by }) {
  try { checkChange(change); } catch (e) { throw new OrchestratorError(e.message); }
  const person = checkOnLine(db, on, change), group = finding ? String(finding).replace(/-f\d+$/, '') : null, vfs = dbVfs(db), file = `research/${group}.json`;
  const doc = finding && /^[a-z0-9-]+$/i.test(group) && vfs.exists(file) ? vfs.json(file) : null;
  const f = Object.values(doc?.people || {}).flatMap((p) => p.findings || []).find((y) => y.id === finding);
  if (!f) throw new OrchestratorError(finding ? `There is no finding ${finding}.` : 'Somebody added on a line needs the finding that says who they are.');
  const same = S.listProposals(db, 'open').find((p) => p.kind === 'tree-fix' && p.payload?.on === on && JSON.stringify(p.payload.change) === JSON.stringify(change));
  if (same) return { id: same.id, updated: false };
  const id = S.addProposal(db, { kind: 'tree-fix', title: `${f.title}: ${describeChange(change)}`.slice(0, 300), payload: { person, on, finding, group, confidence: f.confidence, conflict: null, change, ...(why ? { why } : {}), proposedBy: by } });
  db.audit(by, 'research.proposal.add', 'proposal', id, { kind: 'tree-fix', person, on, change });
  refreshOpinions(db, { id });
  return { id, updated: false };
}

/**
 * Somebody looked at a finding that nothing waits for, on the person's page, and says whether it is right. It is kept as
 * an answered check-finding, so a no does what a no under To review does (the mark on the finding), and a later yes takes
 * the mark off again. The tree does not change. A finding with an open item is answered there instead.
 */
export function judgeFinding(db, { group, finding, person }, right, { by, note = null }) {
  if (isAgentActor(by)) throw new OrchestratorError('Whether a finding is right is for a person to say.');
  const file = `research/${group}.json`, vfs = dbVfs(db);
  const doc = /^[a-z0-9-]+$/i.test(group || '') && vfs.exists(file) ? vfs.json(file) : null;
  const f = Object.values(doc?.people || {}).flatMap((p) => p.findings || []).find((y) => y.id === finding);
  if (!f) throw new OrchestratorError(`There is no finding ${finding}.`);
  if (S.listProposals(db, 'open').some((p) => p.payload?.finding === finding && ['tree-fix', 'check-finding'].includes(p.kind))) throw new OrchestratorError('This finding waits for an answer already: give that one.');
  if (right && f.rejected) {
    delete f.rejected;
    applyChanges(db, [{ path: file, bytes: JSON.stringify(doc, null, 2) }], { actor: by, action: 'research.finding.accept', report: false });
  }
  const id = S.addProposal(db, { kind: 'check-finding', title: f.title || finding, payload: { person, finding, group, looked: true } });
  return decide(db, id, right, { by, note });
}

/** What a person last said about a finding, as { right, at }, or null. Approving what it corrects in the tree says it is right. */
export function lastSaid(db, finding) {
  const p = db.raw.prepare("SELECT state, decided_at, decided_by FROM proposals WHERE ((kind = 'check-finding' AND state IN ('approved', 'rejected')) OR (kind = 'tree-fix' AND state = 'approved')) AND json_extract(payload, '$.finding') = ? ORDER BY decided_at DESC, id DESC").all(finding).find((x) => !isAgentActor(x.decided_by));
  return p ? { right: p.state === 'approved', at: p.decided_at } : null;
}

/** Mark a finding as wrong in its research group: it stays on the person's page, with the mark. */
function markFindingWrong(db, x, by, note) {
  const file = `research/${x.group}.json`;
  const vfs = dbVfs(db);
  const doc = x.group && x.finding && vfs.exists(file) ? vfs.json(file) : null;
  const f = Object.values(doc?.people || {}).flatMap((p) => p.findings || []).find((y) => y.id === x.finding);
  if (!f) return false;
  f.rejected = { at: today(), by, ...(note ? { note } : {}) };
  applyChanges(db, [{ path: file, bytes: JSON.stringify(doc, null, 2) }], { actor: by, action: 'research.finding.reject', report: false });
  return true;
}

/**
 * What the owner's answer does beyond being recorded; none of it touches the tree. A finding they reject
 * is marked as wrong. A website they reject is not used again (off limits), one they approve is no longer
 * new. An agent's answer has no such effect: a finding it rejected is marked once the owner confirms it.
 */
function answerEffect(db, p, approve, by, note) {
  const x = p.payload || {};
  if (!['check-finding', 'source-review'].includes(p.kind)) return null;
  if (isAgentActor(by)) return approve ? null : 'Recorded only: an agent\'s answer changes nothing until the owner gives it.';
  if (p.kind === 'check-finding') {
    if (approve) return null;
    return markFindingWrong(db, x, by, note) ? 'The finding is marked as wrong on the person\'s page. The tree is unchanged.' : 'Recorded; the finding is no longer stored.';
  }
  const s = x.source && S.getSource(db, x.source);
  if (!s) return null;
  const patch = approve ? (s.state === 'new' ? { state: 'ok' } : null) : { access: 'forbidden' };
  if (!patch) return null;
  S.upsertSource(db, { ...s, ...patch });
  db.audit(by, 'research.source.update', 'source', s.id, patch);
  return approve ? null : `${s.name} is off limits for research from now on.`;
}

/** Kinds whose decision says what is true about the family: an agent's decision waits for the owner's confirmation. */
const CONFIRM_KINDS = ['tree-fix', 'check-finding'];

/** Tree fixes and findings decided by an agent (not a person), not yet confirmed by the owner. */
export function unconfirmed(db) {
  return db.raw.prepare(`SELECT * FROM proposals WHERE kind IN (${CONFIRM_KINDS.map(() => '?').join(', ')}) AND state IN ('approved', 'rejected')
    AND json_extract(payload, '$.confirmed') IS NULL ORDER BY id`).all(...CONFIRM_KINDS)
    .map((p) => ({ ...p, payload: P(p.payload) })).filter((p) => isAgentActor(p.decided_by));
}

/** The owner confirms an agent's decision (it stays as it was decided; to undo a change, correct the person). */
export function confirmDecision(db, proposalId, { by, note = null }) {
  if (isAgentActor(by)) throw new OrchestratorError('Only the owner confirms a decision an agent made: on the admin page, or with the command line run by a person.');
  const p = S.getProposal(db, proposalId);
  if (!p) throw new OrchestratorError(`There is no proposal ${proposalId}.`);
  if (!unconfirmed(db).some((x) => x.id === p.id)) throw new OrchestratorError(`Proposal ${proposalId} needs no confirmation.`);
  if (p.kind === 'check-finding' && p.state === 'rejected') markFindingWrong(db, p.payload || {}, by, note);
  S.setProposalPayload(db, p.id, { ...p.payload, confirmed: { at: now(), by, ...(note ? { note } : {}) } });
  db.audit(by, 'research.proposal.confirm', 'proposal', p.id, { kind: p.kind, title: p.title, decidedBy: p.decided_by, state: p.state });
  if (p.kind === 'check-finding') refreshOpinions(db);
  return S.getProposal(db, p.id);
}

/**
 * The owner cannot say whether somebody new is the one like them in the tree: nothing changes, a lead finds out, and the
 * tree fix is off the list until that is finished (isAside in follow-up.mjs). Returns the proposal, with { asked: the lead }.
 */
export function putAside(db, proposalId, { by }) {
  if (isAgentActor(by)) throw new OrchestratorError('Only the family says that they do not know.');
  const p = S.getProposal(db, proposalId);
  if (p?.kind !== 'tree-fix' || p.state !== 'open') throw new OrchestratorError('It is not on the list any more.');
  const lead = findOut(db, p, 'alike', { by });
  if (!lead) throw new OrchestratorError('The research may not look into this, as somebody it is about may be living.');
  S.setProposalPayload(db, p.id, { ...p.payload, aside: { at: now(), by, lead } });
  return { ...S.getProposal(db, p.id), asked: lead };
}

/** Between two corrections each of which builds the tree again: other requests get their turn, so the site answers meanwhile. */
const breathe = () => new Promise((r) => { setImmediate(r); });

/**
 * The owner approves, in one go, the tree fixes the plain rules are certain of (opinion.mjs): those of `ids` (what the
 * page showed them), or all. Each is judged again right before, and made as if approved on its own; one that is no
 * longer certain, or that the tree refuses, stays in the queue. Returns { done: [{ id, title, lines }], left: [{ id, title, why }] }.
 */
export async function decideCertain(db, { by, ids = null, dryRun = false } = {}) {
  if (isAgentActor(by) && !dryRun) throw new OrchestratorError('Only the owner approves tree fixes together: on the admin page, or with the command line run by a person.');
  return treeHeld(db, () => eachCertain(db, { by, ids, dryRun }));
}
async function eachCertain(db, { by, ids, dryRun }) {
  // strict: an opinion that cannot be worked out again must not stand in for one
  refreshOpinions(db, { strict: true });
  const want = ids && new Set(ids.map(Number));
  const done = [], left = [];
  for (const { id, title } of S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix' && (want ? want.has(p.id) : p.payload?.opinion?.sure)).reverse()) {
    await breathe();
    refreshOpinions(db, { id, strict: true });   // the one before may have changed this person
    if (!S.getProposal(db, id).payload?.opinion?.sure) { left.push({ id, title, why: 'the rules are not certain of it' }); continue; }
    try {
      const r = decide(db, id, true, { by, dryRun, note: dryRun ? null : 'approved with the others the rules are certain of', settle: false });
      done.push({ id, title, lines: r.applied?.lines || [] });
    } catch (e) { if (!(e instanceof OrchestratorError)) throw e; left.push({ id, title, why: e.message }); }
  }
  if (done.length && !dryRun) settleNotes(db, { by });   // it reads all the research: once for all of them
  return { done, left };
}

/**
 * The owner approves, in one go, tree fixes they saw on the list: items [{ id, stamp }], the stamp being that of its view
 * (queueViews), with what that view asks: family (a family's id, 'new', or 'other': new too, though a child of theirs is there
 * without its other parent, or 'unsure': as 'new', and a lead finds out) and other: true (not the person like them in the
 * tree) or 'unsure' (nothing is changed until a lead has found out). Each is looked at again right before, as the ones before it change the tree: one that would no longer
 * do what the page showed, that asks something nobody answered, or that the tree refuses, stays in the queue.
 * Returns { done: [{ id, title, lines, asked?: a lead }], left: [{ id, title, why }], aside: [{ id, title, lead }] }.
 */
export async function decideTogether(db, items, { by }) {
  if (isAgentActor(by)) throw new OrchestratorError('Only the owner approves tree fixes together, on the admin page.');
  return treeHeld(db, () => eachTogether(db, items, by));
}
async function eachTogether(db, items, by) {
  const done = [], left = [], aside = [];
  for (const { id, stamp, family = null, other = false } of items) {
    await breathe();
    const p = S.getProposal(db, Number(id)), title = p?.title || '';
    if (p?.kind !== 'tree-fix' || p.state !== 'open') { left.push({ id: Number(id), title, why: 'it is not on the list any more' }); continue; }
    const tree = treeOf(db);
    const view = queueViews(db, { vfs: dbVfs(db), people: tree.people, families: tree.families, merged: tree.merged || {}, proposals: [p] }).views[p.id];
    if (!view.stamp || view.stamp !== stamp) { left.push({ id: p.id, title, why: 'the tree says something else than when the list was shown' }); continue; }
    const asks = view.asks || [], whose = asks.includes('family');
    if (asks.includes('alike') && other === 'unsure') {
      try { aside.push({ id: p.id, title, lead: putAside(db, p.id, { by }).asked }); } catch (e) { if (!(e instanceof OrchestratorError)) throw e; left.push({ id: p.id, title, why: e.message }); }
      continue;
    }
    // 'new' for two children in a row: the second may belong with the first, so it is asked again
    const alone = view.change.relative ? view.change.families.some((f) => !f.partner) : false;
    if ((whose && !(['other', 'unsure'].includes(family) || (family === 'new' && !alone)) && !view.change.families.some((f) => f.id === family)) || (asks.includes('alike') && other !== true)) { left.push({ id: p.id, title, why: 'it asks something first' }); continue; }
    try {
      const r = decide(db, p.id, true, { by, ...(whose ? { family: family === 'other' ? 'new' : family } : {}), note: 'approved with others on the list', settle: false });
      done.push({ id: p.id, title, lines: r.applied?.lines || [], ...(r.asked ? { asked: r.asked } : {}) });
    } catch (e) { if (!(e instanceof OrchestratorError)) throw e; left.push({ id: p.id, title, why: e.message }); }
  }
  if (done.length) settleNotes(db, { by });   // it reads all the research: once for all of them
  return { done, left, aside };
}

/** The owner confirms several decisions of an agent at once. Returns { done: [id], left: [{ id, why }] }. */
export function confirmDecisions(db, ids, { by }) {
  const done = [], left = [];
  for (const id of ids.map(Number)) {
    try { confirmDecision(db, id, { by }); done.push(id); } catch (e) { if (!(e instanceof OrchestratorError)) throw e; left.push({ id, why: e.message }); }
  }
  return { done, left };
}

/** Is it time for the planner to go through the whole plan: research.tidyEveryRounds rounds since it last did (or since the start)? */
export function tidyDue(db, { counting = 0 } = {}) {
  const every = policy(db).tidyEveryRounds;
  if (!every) return false;
  const last = db.raw.prepare("SELECT MAX(at) at FROM research_events WHERE kind = 'tidy'").get().at || '';
  return db.raw.prepare("SELECT COUNT(*) n FROM research_rounds WHERE status = 'done' AND started_at > ?").get(last).n + counting >= every;
}

/** The owner decides themselves what an agent decided: back to the queue. Not once the tree was changed (undo that in the change log). */
export function reopenDecision(db, proposalId, { by }) {
  if (isAgentActor(by)) throw new OrchestratorError('Only the owner takes back a decision an agent made.');
  const p = unconfirmed(db).find((x) => x.id === Number(proposalId));
  if (!p) throw new OrchestratorError(`Proposal ${proposalId} is not an agent's decision that waits for you.`);
  if (p.payload?.applied?.lines?.length) throw new OrchestratorError('This one changed the tree: undo the change in the change log.');
  const { applied, ...payload } = p.payload || {};
  S.reopenProposal(db, p.id, { ...payload, reopened: { at: now(), by, state: p.state, decidedBy: p.decided_by } });
  db.audit(by, 'research.proposal.reopen', 'proposal', p.id, { kind: p.kind, title: p.title, decidedBy: p.decided_by, state: p.state });
  return S.getProposal(db, p.id);
}

/** What the owner told the research, for a brief on this lead: answers to questions of its area, or of no lead. */
function ownerWords(db, lead) {
  const inArea = (id) => !id || id === lead.id || (lead.area && S.getLead(db, id)?.area === lead.area);
  const line = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 1500);
  return [
    ...(lead.ownerNote ? [`- About this lead${lead.ownerNoteAt ? ` (${lead.ownerNoteAt})` : ''}: ${line(lead.ownerNote)}`] : []),
    ...S.answeredQuestions(db).filter((a) => !isAgentActor(a.by) && (a.leads.length ? a.leads.some(inArea) : inArea(null))).slice(0, 12).map((a) => `- Asked: "${line(a.question)}" Answer (${a.date}): ${line(a.answer) || 'photos'}${a.files.length ? ` (${a.files.length} photo(s): see them with get_answer, question_id ${a.id})` : ''}`),
  ];
}

function hintFor(p, approve, apply) {
  if (!approve || p.kind !== 'tree-fix') return null;
  if (!apply) return 'Recorded only; nothing in the tree changed.';
  return `Recorded. Nothing in the tree changed, because the finding proposed no change. Make it with: familykeeper person set ${p.payload?.person || '<id>'} field=value …, or on the person page.`;
}

// ---------- overview ----------

/** The round that runs, with how far each task is, or null: what the page asks for every few seconds. */
export function roundNow(db) {
  reapStale(db);
  const round = runningRound(db);
  return round && { ...round, tasks: roundTasks(db, round.id).map((t) => ({ id: t.id, lead: t.lead_id, group: t.group_id, status: t.status, error: t.error, last_tool: t.last_tool, last_tool_at: t.last_tool_at,
    requests: db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ?').get(t.id).n, recorded: db.raw.prepare("SELECT COUNT(*) n FROM research_staging WHERE task_id = ? AND kind = 'finding'").get(t.id).n })) };
}

export function overview(db) {
  const round = roundNow(db);
  refreshOpinions(db);   // the tree may have been edited by hand since
  const pol = policy(db);
  const leads = S.listLeads(db);
  const counts = leads.reduce((m, l) => ((m[l.state] = (m[l.state] || 0) + 1), m), {});
  const { take, skipped, budget, moreAt } = selectLeads(db);
  let tree = null;
  const suggested = (s) => (needsTestQuery(s) ? { testQueries: testQueries(db, s, { tree: (tree ||= treeOf(db)) }) } : {});
  return {
    schedulePrompt: schedulePrompt({ site: db.setting('research.remote') === '1' ? String(db.setting('site.url') || '').replace(/\/$/, '') || null : null }),
    paused: pol.paused, mode: pol.mode, budget: pol.budget, spend: daySpend(db),
    requests: { ...budget, allAt: requestUse(db, { limit: budget.limit }).freeAt(budget.limit), back: requestsBack(db, { limit: budget.limit }) },
    history: requestHistory(db),
    unconfirmed: unconfirmed(db).map((p) => ({ id: p.id, kind: p.kind, title: p.title, state: p.state, decided_by: p.decided_by, decided_at: p.decided_at, payload: p.payload })),
    crosschecked: crossChecked(db),
    drift: S.packDrift(db),
    leads: counts, blanks: blanks(gapContext(db, { tree: (tree ||= treeOf(db)) })), storyShare: pol.storyShare,
    moreAt,
    next: take.map(({ lead, sources }) => ({ id: lead.id, title: lead.title, priority: lead.priority, sources: sources.map((s) => s.id) })),
    waiting: skipped.filter((x) => x.reason !== 'round is full').slice(0, 30).map(({ lead, reason }) => ({ id: lead.id, title: lead.title, reason })),
    round,
    rounds: db.raw.prepare('SELECT id, started_at, ended_at, status, runner, trigger, report_md FROM research_rounds ORDER BY id DESC LIMIT 10').all(),
    proposals: S.listProposals(db, 'open').map((p) => (p.payload?.change ? { ...p, changeText: describeChange(p.payload.change) } : p)),
    sources: S.listSources(db).map((s) => ({ ...s, rules: S.rulesText(s, { browser: pol.browser && 'chrome' }), ...(({ why, need, until }) => ({ unavailable: why, needs: need, usableAt: why ? until : null }))(sourceRoom(db, s, { browser: pol.browser })), restUntil: restUntil(db, s), silentUntil: silentUntil(db, s), ...suggested(s),
      // when enough for a task are free: they free up one by one, and the first of them starts nothing
      ...(({ used, left, freeAt }) => ({ requestsToday: used, requestsLeft: left, freeAt: left ? null : freeAt(usualUse(db, s)) }))(requestUse(db, { sourceId: s.id, limit: s.policy.dailyCap })) })),
    recordSets: recordSets(db, { problems: true }).map((s) => ({ set: s.set, title: s.title, in: recordPacks().find((p) => p.title === s.title)?.in, years: s.years?.map((y) => y.year), records: s.records, bytes: s.bytes, problem: s.problem })),
    events: S.listEvents(db, 30),
  };
}
