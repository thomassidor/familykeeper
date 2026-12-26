// The research plan by hand: reading it, and writing or editing one lead or area, for the owner's Claude
// (the tools list_leads, save_lead and save_area). A lead written here goes straight into the plan, since the owner
// asked for it; what researchers and the planner come up with goes to the owner's queue instead
// (orchestrator.mjs, review.mjs), and their agents do not have these tools (agents.mjs).

import { treeJson } from '../materialize.mjs';
import { fold, similarText } from '../text.mjs';
import { policy, personBlocked } from './policy.mjs';
import { gapContext, checkFills, fillsOf, GapError } from './gaps.mjs';
import * as O from './orchestrator.mjs';
import * as S from './store.mjs';

/** The states a lead can be given (blocked, from older plans, can only be read). */
export const SET_STATES = ['ready', 'waiting', 'someday', 'needs-human', 'done', 'dropped'];
const OPEN = new Set(['ready', 'waiting', 'blocked', 'needs-human']);
const TITLE_MAX = 140, TEXT_MAX = 3000, LIST_MAX = 30000;
const TEXTS = ['title', 'why', 'where', 'how', 'from'];

const fail = (m) => { throw new O.OrchestratorError(m); };
const clean = (v, k) => {
  const s = k === 'title' ? String(v ?? '').replace(/\s+/g, ' ').trim() : String(v ?? '').trim();
  const max = k === 'title' ? TITLE_MAX : TEXT_MAX;
  if (s.length > max) fail(`${k} has ${s.length} characters, and can have ${max}.${k === 'title' ? ' Put the rest in why or how.' : ''}`);
  return s;
};
const realDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const areaList = (db) => S.listAreas(db).map((a) => `${a.id} (${a.title})`).join('; ') || 'none yet (save_area makes one)';
const working = (db, id) => db.raw.prepare("SELECT id FROM research_tasks WHERE lead_id = ? AND status IN ('ready', 'running')").get(id)?.id || null;
const openNewLeads = (db) => S.listProposals(db, 'open').filter((p) => p.kind === 'new-lead');

/** An id made of the title's first words; `taken(id)` says whether something has it already. */
function newId(title, fallback, taken) {
  const words = fold(title).split(' ').filter(Boolean);
  let base = (words.shift() || fallback).slice(0, 40);
  for (const w of words) { if (base.length + 1 + w.length > 40) break; base += `-${w}`; }
  for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!taken(id)) return id; }
}

/** The ids given, each once; refused when one is not in the tree. */
function peopleIn(tree, ids) {
  if (!Array.isArray(ids)) fail('people is a list of ids from the tree.');
  const people = [...new Set(ids.map(String))];
  const unknown = people.filter((id) => !Object.hasOwn(tree.people, id));
  if (unknown.length) fail(`Not in the tree: ${unknown.join(', ')}. search_tree finds the ids.`);
  return people;
}

/** One lead in full, as text. */
export function leadText(db, id) {
  const l = S.getLead(db, id) || fail(`There is no lead ${id}. list_leads shows the ids.`);
  const needs = S.leadNeeds(db, id), sources = needs.ids.map((s) => S.getSource(db, s)).filter(Boolean);
  const task = working(db, id);
  return [`# ${l.title}`, `lead: ${l.id}`, `area: ${l.area} (${S.getArea(db, l.area)?.title || '?'})`,
    `state: ${l.state}${l.waitUntil ? ` until ${l.waitUntil}` : ''}${l.stateNote ? ` (${l.stateNote})` : ''}`, `priority: ${l.priority} (1 is first${l.prioritySet ? '; set by the owner, so the planner leaves it' : ''})`,
    ...['why', 'where', 'how', 'from'].filter((k) => l[k]).map((k) => `${k}: ${l[k]}`),
    `fills: ${l.fills || 'not said'}${(({ what, name }) => (what && name ? ` (${what === 'doubt' ? 'a doubt about' : `the ${what} of`} ${name})` : ''))(fillsOf({ db, tree: JSON.parse(treeJson(db).json) }, l) || {})}`,
    `people: ${(l.people || []).join(', ') || 'none'}`,
    ...S.leadNotes(l).map((n) => `learnt so far (${S.notedBy(n)}): ${n.note}`),
    `${needs.by === 'earlier' ? 'sources its earlier research used (it names none itself)' : 'sources it names'}: ${sources.map((s) => `${s.name}${s.access === 'open' ? '' : ` (${s.access})`}`).join(', ') || 'none registered'}`,
    task ? `Task ${task} is working on it now.` : null].filter(Boolean).join('\n');
}

/** The plan as text: the areas, and the leads that match (by default the open ones), one per line. */
export function planText(db, { area = null, state = null, find = null } = {}) {
  if (area && !S.getArea(db, area)) fail(`There is no area ${area}. The areas: ${areaList(db)}.`);
  const words = fold(find || '').split(' ').filter(Boolean);
  const match = (l) => (state ? l.state === state : words.length || OPEN.has(l.state))
    && words.every((w) => fold([l.id, l.title, l.why, l.where, l.how, ...(l.people || [])].join(' ')).includes(w));
  const all = S.listLeads(db), filtered = Boolean(area || state || words.length);
  const lines = [];
  let shown = 0, left = 0, size = 0;
  for (const a of S.listAreas(db)) {
    if (area && a.id !== area) continue;
    const mine = all.filter((l) => l.area === a.id), hit = mine.filter(match);
    if (filtered && !hit.length && a.id !== area) continue;
    const block = [`${lines.length ? '\n' : ''}## ${a.title} (area ${a.id}, ${a.status}): ${mine.filter((l) => OPEN.has(l.state)).length} open of ${mine.length} lead(s)`,
      ...(area && a.question ? [`Question: ${a.question}`] : []), ...(area && a.summary ? [`Where it stands: ${a.summary}`] : [])];
    lines.push(...block);
    size += block.join('\n').length;
    for (const l of hit) {
      const line = `- ${l.id} [${l.state}${l.waitUntil ? ` until ${l.waitUntil}` : ''}, priority ${l.priority}]: ${l.title}`;
      if (size + line.length > LIST_MAX) { left++; continue; }
      size += line.length + 1; shown++;
      lines.push(line);
    }
  }
  const proposed = openNewLeads(db).filter((p) => !area || p.payload?.area === area);
  return [`${shown} lead(s)${state ? ` with state ${state}` : words.length ? ` matching "${find}"` : ' open'}${left ? `, and ${left} more that do not fit: narrow it with area, state or find` : ''}.`, '',
    ...lines, ...(proposed.length ? ['', `Suggested by researchers or the planner, waiting for the owner on Admin → Research runs: ${proposed.length}`, ...proposed.slice(0, 40).map((p) => `- ${p.payload?.title || p.title}`)] : [])].join('\n');
}

/**
 * Write a new lead (no x.lead) or change one (x.lead: only the fields given change; '' clears a text).
 * x: { lead, area, title, why, where, how, from, people, priority, state, waitUntil, note, allowSimilar }.
 * Returns { id, created, changed: [field] }. Throws OrchestratorError with what to do about it.
 */
export function saveLead(db, x, { by = 'owner' } = {}) {
  const old = x.lead ? S.getLead(db, x.lead) || fail(`There is no lead ${x.lead}. list_leads shows the ids; leave lead out to write a new one.`) : null;
  const task = old && working(db, old.id);
  if (task) fail(`Task ${task} is working on ${old.id} now. Change it when the task has ended.`);
  const next = old ? { ...old } : { state: 'ready', priority: 2, people: [] };

  for (const k of TEXTS) if (x[k] !== undefined) { const v = clean(x[k], k); if (v) next[k] = v; else delete next[k]; }
  if (!next.title) fail('A lead needs a title: what to find, for whom, where and about when.');
  if (!old && !next.why) fail('A new lead needs why: what it would settle, and what points to it.');
  if (x.area !== undefined) next.area = x.area;
  if (!next.area || !S.getArea(db, next.area)) fail(`${next.area ? `There is no area ${next.area}` : 'A new lead needs an area'}. The areas: ${areaList(db)}.`);
  if (x.priority !== undefined) {
    if (![1, 2, 3].includes(x.priority)) fail('priority is 1 (first), 2 or 3.');
    next.priority = x.priority;
    next.prioritySet = true;   // the owner's word: the planner's order leaves it alone
  }

  if (x.state !== undefined && !SET_STATES.includes(x.state)) fail(`state is one of ${SET_STATES.join(', ')}.`);
  const state = x.state ?? (x.waitUntil ? 'waiting' : next.state);
  if (x.waitUntil && state !== 'waiting') fail('waitUntil goes only with state "waiting".');
  if (x.waitUntil && !realDay(x.waitUntil)) fail('waitUntil is a date, YYYY-MM-DD.');
  if (old?.state === 'someday' && state === 'ready') next.revived = S.lastTask(db);   // its follow-ups are counted from here
  if (state !== next.state) delete next.stateNote;   // it was about the state before
  next.state = state;
  if (state !== 'waiting') delete next.waitUntil; else if (x.waitUntil !== undefined) next.waitUntil = x.waitUntil || undefined;
  if (x.note !== undefined) { const v = clean(x.note, 'note'); if (v) next.stateNote = v; else delete next.stateNote; }

  if (x.fills !== undefined) {
    if (!String(x.fills || '').trim()) delete next.fills;
    else try { next.fills = checkFills(gapContext(db), x.fills); } catch (e) { if (!(e instanceof GapError)) throw e; fail(`${e.message}.`); }
  }
  const pol = policy(db);
  if (x.people !== undefined) {
    const tree = JSON.parse(treeJson(db).json);
    next.people = peopleIn(tree, x.people);
    const blocked = next.people.map((id) => personBlocked(pol, tree.people[id], tree));
    if (blocked.length && blocked.every(Boolean)) fail(`${blocked[0]}.`);
  }

  const text = fold([next.title, next.why, next.where, next.how].join(' '));
  const dropped = pol.droppedTopics.find((d) => fold(d) && text.includes(fold(d)));
  if (dropped && OPEN.has(next.state) && (!old || TEXTS.some((k) => next[k] !== old[k]) || !OPEN.has(old.state))) fail(`The owner asked not to pursue "${dropped}" (the setting research.droppedTopics). Ask them to change it first.`);
  if (!old && !x.allowSimilar) {
    const same = (t) => fold(t) === fold(next.title) || similarText(t, next.title);
    const lead = S.listLeads(db).filter((l) => same(l.title)), wait = openNewLeads(db).filter((p) => same(p.payload?.title || ''));
    if (lead.length || wait.length) {
      fail([`Nothing was saved: the plan has ${lead.length + wait.length} like it.`, ...lead.slice(0, 5).map((l) => `- lead ${l.id} [${l.state}]: ${l.title}`),
        ...wait.slice(0, 5).map((p) => `- suggested, waiting for the owner on Admin → Research runs: ${p.payload.title}`),
        'Change the lead that is there (give its id as lead), or call again with allow_similar when this is a different question.'].join('\n'));
    }
  }

  const changed = ['area', ...TEXTS, 'people', 'fills', 'priority', 'state', 'waitUntil', 'stateNote'].filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(old?.[k] ?? null)
    || (k === 'priority' && next.prioritySet && !old?.prioritySet));
  if (!changed.length) return { id: old.id, created: false, changed };
  const id = old?.id || newId(next.title, 'lead', (x) => S.getLead(db, x));
  db.transaction(() => {
    S.upsertLead(db, next.area, { ...next, id }, old ? null : 999);
    db.audit(by, old ? 'research.lead.edit' : 'research.lead.add', 'lead', id, old
      ? { title: next.title, changes: Object.fromEntries(changed.map((k) => [k, { from: old[k] ?? null, to: next[k] ?? null }])) }
      : { title: next.title, area: next.area, state: next.state, priority: next.priority });
  });
  return { id, created: !old, changed };
}

/** What an area is about, and how far it is: as the plan page shows them (site/js/views/admin-research.js). */
export const AREA_KINDS = ['branch', 'person', 'event', 'theme'];
export const AREA_STATES = ['open', 'active', 'stuck', 'parked', 'done'];

/**
 * Write a new area of the plan (no x.area) or change one (x.area: only the fields given change; '' clears
 * the question). Every lead belongs to an area, so this is where a new site's research starts.
 * x: { area, title, question, kind, people, status }. Returns { id, created, changed: [field] }.
 */
export function saveArea(db, x, { by = 'owner' } = {}) {
  const old = x.area ? S.getArea(db, x.area) || fail(`There is no area ${x.area}. The areas: ${areaList(db)}.`) : null;
  const next = old ? { ...old } : { kind: 'branch', status: 'open' };
  for (const k of ['title', 'question']) if (x[k] !== undefined) next[k] = clean(x[k], k) || null;
  if (!next.title) fail('An area needs a title: a family branch, a person, an event or a theme.');
  if (x.kind !== undefined && !AREA_KINDS.includes(x.kind)) fail(`kind is one of ${AREA_KINDS.join(', ')}.`);
  if (x.status !== undefined && !AREA_STATES.includes(x.status)) fail(`status is one of ${AREA_STATES.join(', ')}.`);
  for (const k of ['kind', 'status']) if (x[k] !== undefined) next[k] = x[k];
  if (x.people !== undefined) next.people = peopleIn(JSON.parse(treeJson(db).json), x.people);
  const twin = S.listAreas(db).find((a) => a.id !== old?.id && fold(a.title) === fold(next.title));
  if (twin) fail(`The plan has the area ${twin.id} (${twin.title}) already.`);

  const changed = ['title', 'question', 'kind', 'status', 'people'].filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(old?.[k] ?? null));
  if (!changed.length) return { id: old.id, created: false, changed };
  const id = old?.id || newId(next.title, 'area', (a) => S.getArea(db, a));
  db.transaction(() => {
    S.upsertArea(db, { ...next, id }, old ? null : S.listAreas(db).length);
    db.audit(by, old ? 'research.area.edit' : 'research.area.add', 'area', id, old
      ? { title: next.title, changes: Object.fromEntries(changed.map((k) => [k, { from: old[k] ?? null, to: next[k] ?? null }])) }
      : { title: next.title, kind: next.kind });
  });
  return { id, created: !old, changed };
}

/** When a round would take this lead, in words. */
export function whenTaken(db, id, { runner } = {}) {
  const l = S.getLead(db, id);
  if (l.state === 'waiting' && !l.waitUntil) return 'It waits until its state is changed: it has no date.';
  if (l.state !== 'ready' && l.state !== 'waiting') return `No round takes it while its state is ${l.state}.`;
  const s = O.selectLeads(db, { runner });
  if (s.take.some((t) => t.lead.id === id)) return 'The next round would take it.';
  const why = s.skipped.find((t) => t.lead.id === id)?.reason;
  return why ? `The next round would not take it: ${why}.` : `It waits until ${l.waitUntil}.`;
}
