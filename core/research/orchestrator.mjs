// The research orchestrator: plain code, not an LLM. It picks the work, writes each task's brief,
// enforces limits and budgets (with core/research/fetcher.mjs), turns a finished task into a research
// group and proposals, and keeps the log. Runners (Claude Code over MCP, later the Claude API) only run
// the researcher agents; every agent sees nothing but the tools in core/research/tools.mjs.
//
//   startRound(db)        pick ready leads, create a round and one task per lead (with its brief)
//   finishTask(db, id)    staging -> research/<group>.json + images, checked and stored; proposals
//   closeRound(db, id)    once every task has ended: the round report
//   decide(db, id, …)     approve or reject a proposal (the needs-you queue)

import { dbVfs } from '../vfs.mjs';
import { mediaStore } from '../media-store.mjs';
import { treeJson } from '../materialize.mjs';
import { applyChanges, ChangeRejected } from '../imports.mjs';
import { policy, personBlocked } from './policy.mjs';
import { runCanary } from './fetcher.mjs';
import * as S from './store.mjs';

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const P = (s, d = null) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };

export class OrchestratorError extends Error {}

const getTask = (db, id) => { const t = db.raw.prepare('SELECT * FROM research_tasks WHERE id = ?').get(id); return t && { ...t, result: P(t.result), usage: P(t.usage) }; };
export { getTask };
export const runningRound = (db) => db.raw.prepare("SELECT * FROM research_rounds WHERE status = 'running' ORDER BY id DESC LIMIT 1").get() || null;
export const roundTasks = (db, roundId) => db.raw.prepare('SELECT * FROM research_tasks WHERE round_id = ? ORDER BY id').all(roundId).map((t) => ({ ...t, result: P(t.result) }));

// ---------- choosing the work ----------

/** Why a source cannot be used now, or null. */
function sourceUnavailable(db, s, cooldownSkip = true) {
  if (s.access !== 'open') return `${s.name}: ${s.access === 'owner' ? 'only the owner can search it' : s.access === 'login' ? 'needs a login' : 'off limits'}`;
  if (s.state === 'blocked' && (!s.blocked_until || Date.parse(s.blocked_until) > Date.now() || s.canary)) return `${s.name}: blocked${s.blocked_until ? ` until ${s.blocked_until.slice(0, 10)}` : ''}${s.canary && !s.canary.url ? ' (needs a test query)' : ''}`;
  if (cooldownSkip && s.policy.cooldownSec) {
    const last = db.raw.prepare('SELECT MAX(at) at FROM source_requests WHERE source_id = ?').get(s.id).at;
    if (last && Date.parse(last) + s.policy.cooldownSec * 1000 > Date.now()) return `${s.name}: resting until ${new Date(Date.parse(last) + s.policy.cooldownSec * 1000).toISOString().slice(11, 16)} UTC`;
  }
  return null;
}

/**
 * The leads a round would take, in order, and why the others wait. Deterministic: priority, then plan order.
 * Returns { take: [{lead, sources}], skipped: [{lead, reason}] }.
 */
export function selectLeads(db, { max = null } = {}) {
  const pol = policy(db);
  const limit = max ?? pol.budget.tasksPerRound;
  const tree = JSON.parse(treeJson(db).json);
  const t = today();
  const candidates = S.listLeads(db).filter((l) => l.state === 'ready' || (l.state === 'waiting' && l.waitUntil && l.waitUntil <= t));
  candidates.sort((a, b) => (a.priority - b.priority));
  // a lead whose last task waits for the owner's decision is not taken again
  const pending = new Set(db.raw.prepare("SELECT json_extract(payload, '$.lead') l FROM proposals WHERE kind = 'lead-state' AND state = 'open'").all().map((r) => r.l));
  const inRound = new Set(db.raw.prepare("SELECT lead_id FROM research_tasks WHERE status IN ('ready', 'running')").all().map((r) => r.lead_id));
  const busy = new Map();   // source -> tasks taken in this selection
  const take = [], skipped = [];
  for (const lead of candidates) {
    const sources = S.leadSources(db, lead.id).map((id) => S.getSource(db, id)).filter(Boolean);
    // a lead waits when none of its sources can be used now; it goes ahead with the ones that can
    const reasons = sources.map((s) => sourceUnavailable(db, s));
    const usable = sources.filter((s, i) => !reasons[i]);
    const why = (inRound.has(lead.id) ? 'a task is working on it' : null)
      || (pending.has(lead.id) ? 'its last task waits for your decision (Needs you)' : null)
      || (sources.length && !usable.length ? reasons.find(Boolean) : null)
      || usable.filter((s) => (busy.get(s.id) || 0) >= s.policy.maxParallelTasks).map((s) => `${s.name}: ${s.policy.maxParallelTasks} task(s) at once`)[0]
      || ((lead.people || []).length && (lead.people || []).every((id) => personBlocked(pol, tree.people[id])) ? 'every person in it may be living' : null);
    if (why) { skipped.push({ lead, reason: why }); continue; }
    if (take.length >= limit) { skipped.push({ lead, reason: 'round is full' }); continue; }
    take.push({ lead, sources: usable });
    for (const s of usable) busy.set(s.id, (busy.get(s.id) || 0) + 1);
  }
  return { take, skipped };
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

const lifeOf = (p) => [p.birth?.date?.raw || p.birth?.date?.year, p.death?.date?.raw || p.death?.date?.year].map((x) => x || '?').join(' – ');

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
    for (const s of f.sources || []) lines.add(`- ${s.title || 'source'}${s.citation ? `, ${s.citation}` : ''}${s.url ? ` <${s.url}>` : ''} (finding ${f.id})`);
  }
  if (fromGroup) {
    const g = vfs.json(`research/${fromGroup}.json`);
    for (const x of g?.searchedWithoutResult || []) lines.add(`- searched without result: ${typeof x === 'string' ? x : [x.source, x.query, x.note].filter(Boolean).join(' · ')}`);
  }
  return [...lines].slice(0, 80);
}

const TEMPLATE = (x) => `# Research task ${x.task}: ${x.lead.title}

You are a genealogy researcher working for a family. You have **only the familykeeper tools**: no shell,
no other web access. The tools enforce each archive's rules; they may make you wait, and they stop you
when a limit is reached or an archive refuses. That is expected: finish with what you have.

Task id: **${x.task}** (give it to every tool). Research group: \`${x.group}\`.

## The question

${x.area ? `Area: **${x.area.title}**${x.area.question ? ` — ${x.area.question}` : ''}\n${x.area.summary ? `\nWhere it stands: ${x.area.summary}\n` : ''}` : ''}
Lead: **${x.lead.title}**
${x.lead.why ? `- Why: ${x.lead.why}\n` : ''}${x.lead.where ? `- Where: ${x.lead.where}\n` : ''}${x.lead.how ? `- How: ${x.lead.how}\n` : ''}
## People (ids as in the tree)

${x.people.join('\n') || '- (no particular people: see the lead)'}

Use get_person for everything the tree says about someone, search_tree to find relatives, get_group for
what an earlier research group found.

## Already read (do not repeat these searches)

${x.read.join('\n') || '- nothing recorded yet'}

## Sources for this lead and their limits (enforced by the tools)

${x.sources.join('\n') || '- none registered: any site you open gets cautious limits (one request every 10 s, 30 per task)'}

## Rules

1. Research only these people and their direct context. People born ${x.pol.livingCutoffYear} or later without a death record may be living:
   never research or write about them (you may name them as a child or spouse, as the tree does).${x.exceptions}
2. **Cite only what you opened.** Every finding needs at least one source; a source's URL must be a page or
   image you fetched with fetch_page or fetch_image in this task. Findings citing anything else are flagged.
   Search engine results are leads, not sources.
3. Confidence: \`confirmed\` (a record clearly matches: name, date, place and a relative), \`probable\`
   (one identifying detail missing), \`possible\` (a lead worth following).
4. Same-name traps: say which details tie a record to our person. Report conflicts with the tree in
   \`conflictsWith\`; never "correct" by preference. Corrections are decided by the owner.
5. Save every image that belongs to a finding (record page, gravestone, newspaper, photo, map) with
   fetch_image, and crop the relevant entry of a large page (\`crop\`). Only images the public may view.
6. Never log in, solve a CAPTCHA, accept terms, or work around a block. If something needs the owner
   (a login, a paid record, family knowledge), use ask_owner.
7. Write in ${x.pol.language}; keep original wording in \`quote\`, with your translation in \`description\`.
8. Record each finding as soon as it is established (record_finding), and each search that found nothing
   (record_no_result). If you are stopped, what you recorded is kept.
9. End with finish_task: a 2–4 sentence summary and the open questions (specific next steps).
${x.dropped}
## Finding fields (record_finding)

title, kind (event | fact | relative | context | image), eventType (birth, baptism, confirmation, marriage,
death, burial, emigration, immigration, residence, census, occupation, naturalization, military, religion,
other), date {raw, iso}, place, description, quote, relative {name, relation, birth, death, inTreeId},
confidence, conflictsWith, privateDetails (true if it mentions details of a possibly living relative),
facts [{type: occupation|residence, person, name, title, original, place, date}], images [names from
fetch_image], sources [{title, url, repository, citation, accessed}].
${x.familyNotes ? `\n## Notes on sources from this family's earlier research\n\n${x.familyNotes}\n` : ''}`;

export function writeBrief(db, { taskId, lead, group }) {
  const pol = policy(db);
  const tree = JSON.parse(treeJson(db).json);
  const vfs = dbVfs(db);
  const area = lead.area ? S.getArea(db, lead.area) : null;
  const people = (lead.people || []).filter((id) => tree.people[id]).map((id) => {
    const p = tree.people[id];
    const blocked = personBlocked(pol, p);
    return `- \`${id}\` **${p.name?.full || id}** (${lifeOf(p)})${blocked ? ' — MAY BE LIVING: do not research' : ''}\n${relatives(tree, id).map((r) => `  - ${r}`).join('\n')}`;
  });
  const sources = S.leadSources(db, lead.id).map((id) => S.getSource(db, id)).filter(Boolean)
    .map((s) => `- **${s.name}** (${s.domains.join(', ')}): ${S.rulesText(s)}${s.notes ? `\n  ${s.notes.split('\n')[0]}` : ''}`);
  const brief = vfs.text('research/BRIEF.md') || '';
  const familyNotes = (brief.match(/## Useful public sources[^\n]*\n([\s\S]*?)(?=\n## |$)/)?.[1] || '').trim();
  const exceptions = pol.exceptions.length ? `\n   Exceptions, from historical records only (never present-day details): ${pol.exceptions.map((e) => `\`${e.person}\`${e.note ? ` (${e.note})` : ''}`).join(', ')}.` : '';
  const dropped = pol.droppedTopics.length ? `10. The owner asked not to pursue: ${pol.droppedTopics.join('; ')}.\n` : '';
  return TEMPLATE({ task: taskId, lead, group, area, people, read: alreadyRead(tree, lead.people || [], vfs, lead.from), sources, pol, exceptions, dropped, familyNotes });
}

// ---------- rounds ----------

export async function startRound(db, { runner = 'claude-code', trigger = 'manual', max = null, actor = 'cli', fetchImpl } = {}) {
  const pol = policy(db);
  if (pol.paused) throw new OrchestratorError('Research is paused. Resume it on Admin → Research or with: familykeeper research resume');
  const open = runningRound(db);
  if (open) throw new OrchestratorError(`Round ${open.id} is still running. Finish or stop its tasks first (familykeeper research close-round).`);

  // test queries for blocked sources whose block has run out
  const checks = [];
  for (const s of S.listSources(db)) {
    if (s.state === 'blocked' && s.canary?.url && s.blocked_until && Date.parse(s.blocked_until) <= Date.now()) checks.push({ source: s.id, ...(await runCanary(db, s, { fetchImpl })) });
  }

  const { take, skipped } = selectLeads(db, { max });
  if (!take.length) return { round: null, tasks: [], skipped, checks, message: 'Nothing is ready: every ready lead waits for a source, or the plan has no ready leads.' };

  const roundId = Number(db.raw.prepare('INSERT INTO research_rounds (started_at, mode, trigger, runner, status) VALUES (?, ?, ?, ?, ?)').run(now(), pol.mode, trigger, runner, 'running').lastInsertRowid);
  const tasks = [];
  for (const { lead } of take) {
    const group = groupIdFor(db, lead);
    const id = Number(db.raw.prepare('INSERT INTO research_tasks (round_id, lead_id, group_id, runner, status) VALUES (?, ?, ?, ?, ?)').run(roundId, lead.id, group, runner, 'ready').lastInsertRowid);
    const brief = writeBrief(db, { taskId: id, lead, group });
    db.raw.prepare('UPDATE research_tasks SET brief_md = ? WHERE id = ?').run(brief, id);
    tasks.push({ id, lead: lead.id, title: lead.title, group });
  }
  S.logEvent(db, 'round', `Round ${roundId} started (${trigger}, ${runner}): ${tasks.map((t) => t.lead).join(', ')}.`, { roundId });
  db.audit(actor, 'research.round.start', 'research_round', roundId, { tasks: tasks.map((t) => t.id) });
  return { round: roundId, tasks, skipped, checks };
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
      for (const src of f.sources || []) lines.push(`  - ${src.title || 'source'}${src.citation ? `, ${src.citation}` : ''}${src.url ? ` — [link](${src.url})` : ''}`);
      if (f.conflictsWith) lines.push(`  - Differs from the tree: ${f.conflictsWith}`);
    }
    lines.push('');
  }
  const none = s.filter((r) => r.kind === 'no_result');
  if (none.length) { lines.push('## Searched without result', ''); for (const r of none) lines.push(`- ${[r.payload.source, r.payload.query, r.payload.note].filter(Boolean).join(' · ')}`); lines.push(''); }
  const qs = s.filter((r) => r.kind === 'note' && r.payload.kind === 'open_question');
  if (qs.length) { lines.push('## Open questions', ''); for (const r of qs) lines.push(`- ${r.payload.text}`); lines.push(''); }
  if (extra) lines.push('## Notes from the researcher', '', extra, '');
  return lines.join('\n');
}

/**
 * End a task: build research/<group>.json (+ .md, + images) from what it recorded, check and store it,
 * and turn conflicts, open questions and the lead's progress into proposals.
 */
export function finishTask(db, taskId, { summary = '', openQuestions = [], report = '', actor = null } = {}) {
  const t = getTask(db, taskId);
  if (!t) throw new OrchestratorError(`There is no task ${taskId}.`);
  if (t.status === 'done') return { already: true, ...t.result };
  const pol = policy(db);
  const lead = t.lead_id ? S.getLead(db, t.lead_id) : null;
  const group = t.group_id;
  for (const q of openQuestions) db.raw.prepare('INSERT INTO research_staging (task_id, kind, payload, created_at) VALUES (?, ?, ?, ?)').run(taskId, 'note', JSON.stringify({ kind: 'open_question', text: String(q) }), now());
  const s = staging(db, taskId);
  const findings = s.filter((r) => r.kind === 'finding');
  const images = s.filter((r) => r.kind === 'image');
  const changes = [];

  if (findings.length || s.some((r) => r.kind !== 'image')) {
    const people = {};
    for (const { payload: { person, finding } } of findings) {
      const f = { ...finding, images: (finding.images || []).map((name) => { const im = images.find((i) => i.payload.name === name); return im ? { file: `images/${group}/${name}`, ...im.payload.meta } : null; }).filter(Boolean) };
      (people[person] ||= { narrative: null, findings: [] }).findings.push(f);
    }
    const notes = (k) => s.filter((r) => r.kind === 'note' && r.payload.kind === k).map((r) => r.payload);
    const json = {
      group, researchedAt: today(), summary: summary || null, task: taskId, lead: t.lead_id, people,
      context: notes('context').map(({ kind, ...c }) => c),
      places: notes('place').map(({ kind, ...p }) => p),
      openQuestions: notes('open_question').map((q) => q.text),
      duplicatesInTree: notes('data_note').map(({ kind, ...d }) => d),
      searchedWithoutResult: s.filter((r) => r.kind === 'no_result').map((r) => r.payload),
    };
    changes.push({ path: `research/${group}.json`, bytes: JSON.stringify(json, null, 2) });
    changes.push({ path: `research/${group}.md`, bytes: reportMd(group, summary, s, report) });
    const used = new Set(findings.flatMap((r) => r.payload.finding.images || []));
    for (const im of images) if (used.has(im.payload.name)) {
      const bytes = mediaStore(db).get(im.sha256);
      if (bytes) changes.push({ path: `research/images/${group}/${im.payload.name}`, bytes });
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
    if (finding.conflictsWith) S.addProposal(db, { kind: 'tree-fix', title: `${finding.title}: differs from the tree`, payload: { person, finding: finding.id, group, conflict: finding.conflictsWith, confidence: finding.confidence }, fromTask: taskId });
  }
  if (lead) {
    const stoppedEarly = t.status === 'stopped';
    const next = stoppedEarly ? 'ready' : 'done';
    const pid = S.addProposal(db, { kind: 'lead-state', title: `Lead "${lead.title}": ${stoppedEarly ? 'stopped early, keep it ready' : 'mark done'}`, payload: { lead: lead.id, state: next, group }, fromTask: taskId, state: auto ? 'approved' : 'open' });
    if (auto) { S.setLeadState(db, lead.id, next, { note: `round ${t.round_id}, task ${taskId}` }); S.decideProposal(db, pid, 'approved', 'autonomous'); }
    for (const q of s.filter((r) => r.kind === 'note' && r.payload.kind === 'open_question')) {
      const p = { area: lead.area, title: q.payload.text.slice(0, 140), why: `Open question from ${group}`, from: group, people: lead.people || [] };
      const id = S.addProposal(db, { kind: 'new-lead', title: `New lead: ${p.title}`, payload: p, fromTask: taskId, state: auto ? 'approved' : 'open' });
      if (auto) applyProposal(db, S.getProposal(db, id), 'autonomous');
    }
  }

  const result = { group, findings: findings.length, images: images.length, stored: Boolean(stored), report: stored?.report || null, warnings: stored?.warnings || [] };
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
  return md;
}

// ---------- the needs-you queue ----------

function applyProposal(db, p, by) {
  const x = p.payload || {};
  if (p.kind === 'lead-state' && x.lead && S.getLead(db, x.lead)) S.setLeadState(db, x.lead, x.state, { note: `approved by ${by}` });
  if (p.kind === 'new-lead' && x.area && S.getArea(db, x.area)) {
    const base = `${x.from || 'lead'}-q${p.id}`;
    S.upsertLead(db, x.area, { id: base, title: x.title, state: 'ready', priority: 3, why: x.why, from: x.from, people: x.people || [] }, 999);
  }
  // tree-fix: approval records the owner's decision; the correction itself goes into corrections.json
}

export function decide(db, proposalId, approve, { by = 'admin', note = null } = {}) {
  const p = S.getProposal(db, proposalId);
  if (!p) throw new OrchestratorError(`There is no proposal ${proposalId}.`);
  if (p.state !== 'open') throw new OrchestratorError(`Proposal ${proposalId} is ${p.state} already.`);
  if (approve) applyProposal(db, p, by);
  S.decideProposal(db, proposalId, approve ? 'approved' : 'rejected', by, note);
  db.audit(by, approve ? 'research.proposal.approve' : 'research.proposal.reject', 'proposal', proposalId, { kind: p.kind, title: p.title });
  return S.getProposal(db, proposalId);
}

// ---------- overview ----------

export function overview(db) {
  const pol = policy(db);
  const leads = S.listLeads(db);
  const counts = leads.reduce((m, l) => ((m[l.state] = (m[l.state] || 0) + 1), m), {});
  const round = runningRound(db);
  const { take, skipped } = selectLeads(db);
  return {
    paused: pol.paused, mode: pol.mode, budget: pol.budget,
    leads: counts,
    next: take.map(({ lead, sources }) => ({ id: lead.id, title: lead.title, priority: lead.priority, sources: sources.map((s) => s.id) })),
    waiting: skipped.filter((x) => x.reason !== 'round is full').slice(0, 30).map(({ lead, reason }) => ({ id: lead.id, title: lead.title, reason })),
    round: round && { ...round, tasks: roundTasks(db, round.id).map((t) => ({ id: t.id, lead: t.lead_id, group: t.group_id, status: t.status, error: t.error, last_tool: t.last_tool, last_tool_at: t.last_tool_at,
      requests: db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ?').get(t.id).n, recorded: db.raw.prepare("SELECT COUNT(*) n FROM research_staging WHERE task_id = ? AND kind = 'finding'").get(t.id).n })) },
    rounds: db.raw.prepare('SELECT id, started_at, ended_at, status, runner, trigger, report_md FROM research_rounds ORDER BY id DESC LIMIT 10').all(),
    proposals: S.listProposals(db, 'open'),
    sources: S.listSources(db).map((s) => ({ ...s, rules: S.rulesText(s), unavailable: sourceUnavailable(db, s),
      requestsToday: db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE source_id = ? AND at > ?').get(s.id, new Date(Date.now() - 864e5).toISOString()).n })),
    events: S.listEvents(db, 30),
  };
}
