// What the research plan is for: the blanks in the family tree. Every lead says which blank it would fill (fills), so
// that a round can be planned from what the tree lacks and not from what the last round happened to touch.
//
//   lead.fills            '<tree id> parents' | '… birth' | '… death' | '… marriage' | '… doubt' | 'story'
//                         (#<number>: somebody who waits for a yes in a line past the tree, lines.mjs). doubt: whether
//                         something the tree says is right. story: what somebody lived through; no blank.
//   checkFills(ctx, s)    the same, tidied; throws GapError with what is wrong, or when the tree has it already
//   leadKind(ctx, lead)   'tree' (a direct ancestor's blank, or a doubt about them) | 'side' | 'story' | 'filled' | null (not sorted)
//   blanks(ctx)           the direct ancestors whose parents are not both known (none who may be living), the nearest first, with the leads about each
//   followUps(ctx, lead)  how many follow-ups in a row brought nothing new about its person
//   settleLeads(db)       takes the leads whose blank is filled off the plan, and puts those that lead nowhere on the
//                         someday list: they stay in the plan, and no round takes them until somebody says so
//   storyTurn(ctx)        whether stories have had less than their share of the last tasks (research.storyShare)
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { policy, personBlocked } from './policy.mjs';
import { whoIs } from './lines.mjs';
import { focusList, focusRank } from './focus.mjs';
import * as S from './store.mjs';

export class GapError extends Error {}
export const BLANKS = ['parents', 'birth', 'death', 'marriage', 'doubt'];
/** A chain of leads stops after this many follow-ups in a row without anything new about its person. */
export const FOLLOW_UPS = 2;
const WINDOW = 20;   // the tasks the share of stories is counted over
const LIVE = new Set(['ready', 'waiting', 'needs-human']);

/** What the functions below need: the tree, the direct ancestors by how far back they are, and the leads. */
export function gapContext(db, { tree = JSON.parse(treeJson(db).json) } = {}) {
  const far = new Map(), root = tree.meta?.root;
  const parentsOf = (id) => [...new Set((tree.people[id]?.childOf || []).flatMap((f) => [tree.families[f]?.husband, tree.families[f]?.wife]))].filter((x) => tree.people[x]);
  let row = root && tree.people[root] ? [root] : [];
  for (let n = 0; row.length; n++) { row = row.filter((id) => !far.has(id)); row.forEach((id) => far.set(id, n)); row = row.flatMap(parentsOf); }
  const place = focusRank(db), put = focusList(db).length > 0;   // first: is a lead in the direction the owner put first?
  return { db, tree, far, parentsOf, first: (l) => put && place(l) === 0, leads: S.listLeads(db), vfs: dbVfs(db), docs: new Map() };
}

const parse = (s) => { const m = String(s || '').trim().match(/^(\S+)\s+([a-z]+)$/i); return m ? { person: m[1], what: m[2].toLowerCase() } : null; };
const exact = (event) => /^\d{4}-\d{2}-\d{2}/.test(event?.date?.iso || '');

/** The person a blank is about: { id, name } in the tree, { waits, name, anchor } past it, or null. */
function subject({ db, tree }, ref) {
  if (tree.people[ref]) return { id: ref, name: tree.people[ref].name?.full || ref };
  if (!/^#\d+$/.test(ref)) return null;
  const who = whoIs(db, ref, { tree });
  if (who.person) return { id: who.person, name: tree.people[who.person]?.name?.full || who.person };
  if (!who.waits) return null;
  const p = who.waits.payload, x = p.change.relative.person;
  return { waits: ref, name: [x.given, x.surname].filter(Boolean).join(' '), anchor: p.person };
}

/** Is there still something to find out? (somebody past the tree: always) */
function isOpen(ctx, about, what) {
  if (what === 'doubt' || about.waits) return true;
  const p = ctx.tree.people[about.id];
  if (what === 'parents') return ctx.parentsOf(about.id).length < 2;
  if (what === 'marriage') return !(p.spouseIn || []).length || p.spouseIn.some((f) => !exact(ctx.tree.families[f]?.marriage));
  return !exact(p[what]);
}

export function checkFills(ctx, s) {
  const text = String(s || '').trim();
  if (/^story$/i.test(text)) return 'story';
  const x = parse(text);
  if (!x || !BLANKS.includes(x.what)) throw new GapError(`fills is "story", or a person and one of ${BLANKS.join(', ')}, like "I12 parents"; not "${text.slice(0, 60)}"`);
  const about = subject(ctx, x.person);
  if (!about) throw new GapError(`fills: there is no person ${x.person} in the tree`);
  if (!isOpen(ctx, about, x.what)) throw new GapError(`fills: the tree has the ${x.what} of ${about.name} already. If the lead asks whether that is right, it is "${x.person} doubt"`);
  return `${x.person} ${x.what}`;
}

export function leadKind(ctx, lead) {
  if (!lead.fills) return null;
  if (lead.fills === 'story') return 'story';
  const x = parse(lead.fills), about = x && subject(ctx, x.person);
  if (!about) return null;   // merged, removed, or somebody the family said no to: to be sorted again
  if (!isOpen(ctx, about, x.what)) return 'filled';
  return ctx.far.has(about.id || about.anchor) ? 'tree' : 'side';
}

/** What a lead would fill, for people: { what, name, id? }, or null. */
export function fillsOf(ctx, lead) {
  const x = parse(lead.fills), about = x && subject(ctx, x.person);
  return about ? { what: x.what, name: about.name, ...(about.id ? { id: about.id } : {}) } : lead.fills === 'story' ? { what: 'story' } : null;
}

export function blanks(ctx) {
  const about = new Map();
  for (const l of ctx.leads) {
    const x = parse(l.fills);
    if (x?.what !== 'parents') continue;
    const id = subject(ctx, x.person)?.id;
    if (id) about.set(id, [...(about.get(id) || []), l]);
  }
  const pol = policy(ctx.db);   // nobody looks into people who may be living
  return [...ctx.far].filter(([id]) => ctx.parentsOf(id).length < 2 && !personBlocked(pol, ctx.tree.people[id], ctx.tree)).map(([id, back]) => {
    const p = ctx.tree.people[id], leads = about.get(id) || [], known = ctx.parentsOf(id)[0];
    return { id, name: p.name?.full || id, born: p.birth?.date || null, back, ...(known ? { knows: ctx.tree.people[known].name?.full || known } : {}),
      open: leads.filter((l) => LIVE.has(l.state)).map((l) => l.id), someday: leads.filter((l) => l.state === 'someday').map((l) => l.id), tried: leads.filter((l) => l.state === 'done').length };
  });
}

/** Did this group bring anything new about the person (somebody past the tree: at all)? A confirmed fact, or a correction that holds. */
function brought(ctx, group, person) {
  if (!ctx.docs.has(group)) ctx.docs.set(group, ctx.vfs.exists(`research/${group}.json`) ? ctx.vfs.json(`research/${group}.json`) : null);
  const people = ctx.docs.get(group)?.people || {};
  const found = person ? people[person]?.findings || [] : Object.values(people).flatMap((p) => p.findings || []);
  return found.some((f) => f.confidence === 'confirmed' || (f.confidence === 'probable' && f.change));
}

/** The finished tasks a lead follows from, the oldest first, and whose news counts. */
function trail(ctx, lead) {
  const { db } = ctx, x = parse(lead.fills), about = x && subject(ctx, x.person);
  // its own tasks, those of leads for the same blank, and those it follows from
  const ids = new Set([lead.id, ...(x ? ctx.leads.filter((l) => l.fills === lead.fills).map((l) => l.id) : [])]), tasks = new Map();
  const byLead = db.raw.prepare("SELECT id, lead_id, group_id, round_id FROM research_tasks WHERE lead_id = ? AND status = 'done' AND group_id IS NOT NULL");
  const byGroup = db.raw.prepare("SELECT id, lead_id, group_id, round_id FROM research_tasks WHERE group_id = ? AND status = 'done'");
  const from = (id) => S.getLead(db, id)?.from;
  const todo = [...ids];
  for (let id; (id = todo.pop());) {
    for (const t of byLead.all(id)) tasks.set(t.id, t);
    const before = from(id) && byGroup.get(from(id));
    if (before && !ids.has(before.lead_id)) { ids.add(before.lead_id); tasks.set(before.id, before); todo.push(before.lead_id); }
  }
  const people = about?.id ? [about.id] : about ? [null] : (lead.people || []).length ? lead.people : [null];
  return { people, line: [...tasks.values()].filter((t) => t.id > (lead.revived || 0)).sort((a, b) => a.id - b.id) };
}

export function followUps(ctx, lead) {
  const { people, line } = trail(ctx, lead), first = lead.revived ? 0 : 1;   // the first is no follow-up; once somebody took the lead up again, all since then are
  let n = 0;
  for (let i = line.length - 1; i >= first && !people.some((p) => brought(ctx, line[i].group_id, p)); i--) n++;
  return n;
}

/**
 * Does the planner want this lead first (or second, in the direction the owner put first), and did it say why after the last task
 * before it? Then a promising trail goes on, though nothing is proved yet.
 */
const vouched = (ctx, l) => l.priority <= (ctx.first(l) ? 2 : 1) && l.plannerNote && l.plannerRound != null && trail(ctx, l).line.every((t) => t.round_id <= l.plannerRound);
const STOPPED = 'follow-ups in a row brought nothing new';

export function settleLeads(db, { by = 'cli', ctx = gapContext(db) } = {}) {
  const busy = new Set(db.raw.prepare("SELECT lead_id FROM research_tasks WHERE status IN ('ready', 'running')").all().map((r) => r.lead_id));
  const out = { filled: [], someday: [], again: [] };
  for (const l of ctx.leads) {
    if (l.state === 'someday' && String(l.stateNote || '').endsWith(STOPPED) && vouched(ctx, l)) { S.setLeadState(db, l.id, 'ready', { note: 'the planner wants it first' }); out.again.push(l.id); continue; }
    if (l.state !== 'ready' || l.prioritySet || busy.has(l.id)) continue;   // what the owner put first themselves goes on
    if (leadKind(ctx, l) === 'filled') { S.setLeadState(db, l.id, 'done', { note: 'the tree has this now' }); out.filled.push(l.id); continue; }
    const n = followUps(ctx, l);
    if (n >= FOLLOW_UPS && !vouched(ctx, l)) { S.setLeadState(db, l.id, 'someday', { note: `${n} ${STOPPED}` }); out.someday.push(l.id); }
  }
  if (out.filled.length || out.someday.length || out.again.length) {
    S.logEvent(db, 'plan', `${out.filled.length} lead(s) are done, as the tree has what they looked for; ${out.someday.length} went on the someday list, as their follow-ups brought nothing new${out.again.length ? `; ${out.again.length} came back from there, as the planner wants them first` : ''}.`);
    db.audit(by, 'research.leads.settle', 'research', 'plan', out);
  }
  return out;
}

export function storyTurn(ctx, { more = [] } = {}) {
  const share = policy(ctx.db).storyShare / 100, byId = new Map(ctx.leads.map((l) => [l.id, l]));
  const last = ctx.db.raw.prepare("SELECT lead_id FROM research_tasks WHERE status IN ('ready', 'running', 'done') ORDER BY id DESC LIMIT ?").all(WINDOW).map((r) => byId.get(r.lead_id)).filter((l) => l?.fills);
  const all = [...more, ...last].slice(0, WINDOW), stories = all.filter((l) => l.fills === 'story').length;
  return stories + 1 <= share * (all.length + 1) + 1e-9;
}
