// The research overview for #/admin/research: the research plan, sources, proposals and log (tables,
// core/research/store.mjs), the orchestrator's state, and a summary of every research group file.

import { gapContext, fillsOf } from '../core/research/gaps.mjs';
import { planShape, logShape } from '../core/research/store.mjs';
import { focusList } from '../core/research/focus.mjs';
import { overview } from '../core/research/orchestrator.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { mapArea, mapFinding, mapLead, mapProposal } from '../core/research/translate.mjs';

const NOT_ROUNDS = new Set(['log.json', 'plan.json']);

// what the tree still lacks for a person: the gaps a research area could fill
function gapsOf(p) {
  if (!p) return ['not in the tree'];
  const g = [];
  if (!p.birth?.date?.year) g.push('birth date');
  if (!p.birth?.placeLabel && !p.birth?.place) g.push('birthplace');
  if (p.isDeceased && !p.death?.date?.year) g.push('death date');
  if (!(p.childOf || []).length) g.push('parents');
  return g;
}

/** say: (text) => what the reader sees of it, in their language where there is a translation (translator in core/research/translate.mjs). */
export function researchOverview({ db, vfs, people = {}, families = {}, merged = {}, nameOf = () => null, say = (s) => s }) {
  const dir = 'research';
  const read = (f) => vfs.json(`${dir}/${f}`);
  const log = logShape(db);
  const lineOf = (g) => (log.lines || []).find((l) => (l.groups || []).some((p) => g === p || g.startsWith(p)))?.id || 'other';
  const groups = [];
  for (const f of vfs.list(dir).filter((f) => f.endsWith('.json') && !NOT_ROUNDS.has(f)).sort()) {
    let j; try { j = read(f); } catch (e) { groups.push({ group: f.replace(/\.json$/, ''), error: e.message }); continue; }
    let findings = 0, images = 0;
    for (const p of Object.values(j.people || {})) {
      const fs_ = p.findings || [];
      findings += fs_.length;
      for (const x of fs_) images += (x.images || []).length;
    }
    const group = j.group || f.replace(/\.json$/, '');
    // what the page shows of it; the rest of a group is on the research pages
    groups.push({ group, line: lineOf(group), researchedAt: j.researchedAt || null, summary: j.summary || '', findings, images });
  }
  groups.sort((a, b) => String(a.researchedAt).localeCompare(String(b.researchedAt)) || a.group.localeCompare(b.group, undefined, { numeric: true }));
  const plan = { ...planShape(db), focus: focusList(db) };
  const orchestrator = overview(db), gapsAt = gapContext(db);
  for (const a of plan.areas || []) for (const l of a.leads || []) if (l.fills) l.gap = fillsOf(gapsAt, l);
  // tree gaps for the people of each area
  const tree = { people };
  const gaps = {};
  const planPeople = (plan?.areas || []).flatMap((a) => [...(a.people || []), ...(a.leads || []).flatMap((l) => l.people || [])]);
  if (tree) for (const id of new Set(planPeople)) gaps[id] = gapsOf(tree.people[id]);
  const names = {};
  const proposalPeople = orchestrator.sources.flatMap((s) => (s.testQueries || []).map((q) => q.person)).concat(orchestrator.proposals.flatMap((p) => [p.payload?.person, ...(p.payload?.people || [])])).filter(Boolean);
  for (const id of new Set([...(log.treeFixes || []), ...(log.lines || [])].flatMap((x) => x.people || []).concat(planPeople, proposalPeople))) names[id] = nameOf(id) || tree?.people[id]?.name?.full || id;
  // what each item that waits for the owner is about; the people of the leads that need them too
  const { views, cards, card } = queueViews(db, { vfs, people, families, merged, proposals: [...orchestrator.proposals, ...orchestrator.unconfirmed, ...orchestrator.crosschecked] });
  const waiting = new Set([...orchestrator.proposals.flatMap((p) => p.payload?.lead || []), ...(plan?.areas || []).flatMap((a) => a.leads || []).filter((l) => l.state === 'needs-human').map((l) => l.id)]);
  for (const l of (plan?.areas || []).flatMap((a) => a.leads || [])) if (waiting.has(l.id)) (l.people || []).forEach(card);
  // only now, as what comes before reads the words that were written
  for (const v of Object.values(views)) v.finding = mapFinding(v.finding, say);
  for (const g of groups) if (g.summary) g.summary = say(g.summary);
  const titled = (l) => ({ ...l, title: say(l.title) }), told = (list) => list.map((p) => mapProposal(p, say));
  return { log, names, gaps, groups, queue: { views, cards },
    plan: { ...plan, areas: (plan.areas || []).map((a) => ({ ...mapArea(a, say), leads: (a.leads || []).map((l) => mapLead(l, say)) })) },
    orchestrator: { ...orchestrator, next: orchestrator.next.map(titled), waiting: orchestrator.waiting.map(titled), proposals: told(orchestrator.proposals), unconfirmed: told(orchestrator.unconfirmed), crosschecked: told(orchestrator.crosschecked) } };
}

/** One group's readable report (the .md), for the admin page. */
export function researchReport(vfs, group) {
  if (!/^[a-z0-9-]+$/.test(group)) return null;
  return vfs.text(`research/${group}.md`);
}
