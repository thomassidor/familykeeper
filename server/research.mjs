// The research overview for #/admin/research: the research plan, sources, proposals and log (tables,
// core/research/store.mjs), the orchestrator's state, and a summary of every research group file.

import { gapContext, fillsOf } from '../core/research/gaps.mjs';
import { planShape, logShape } from '../core/research/store.mjs';
import { focusList } from '../core/research/focus.mjs';
import { overview } from '../core/research/orchestrator.mjs';
import { queueViews } from '../core/research/queue.mjs';

const text = (x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? [x.source, x.query, x.note, x.question, x.text].filter(Boolean).join(' — ') || JSON.stringify(x) : String(x ?? ''));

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

export function researchOverview({ db, vfs, people = {}, families = {}, merged = {}, nameOf = () => null }) {
  const dir = 'research';
  const read = (f) => vfs.json(`${dir}/${f}`);
  const log = logShape(db);
  const lineOf = (g) => (log.lines || []).find((l) => (l.groups || []).some((p) => g === p || g.startsWith(p)))?.id || 'other';
  const groups = [];
  for (const f of vfs.list(dir).filter((f) => f.endsWith('.json') && !NOT_ROUNDS.has(f)).sort()) {
    let j; try { j = read(f); } catch (e) { groups.push({ group: f.replace(/\.json$/, ''), error: e.message }); continue; }
    const people = [], conf = { confirmed: 0, probable: 0, possible: 0 };
    let findings = 0, images = 0, conflicts = 0;
    for (const [id, p] of Object.entries(j.people || {})) {
      const fs_ = p.findings || [];
      findings += fs_.length;
      for (const x of fs_) { conf[x.confidence] = (conf[x.confidence] || 0) + 1; images += (x.images || []).length; if (x.conflictsWith) conflicts++; }
      people.push({ id, name: nameOf(id) || id, findings: fs_.length });
    }
    people.sort((a, b) => b.findings - a.findings);
    const group = j.group || f.replace(/\.json$/, '');
    groups.push({
      group, line: lineOf(group), researchedAt: j.researchedAt || null, summary: j.summary || '',
      findings, confidence: conf, images, conflicts, people,
      openQuestions: (j.openQuestions || []).map(text),
      searchedWithoutResult: (j.searchedWithoutResult || []).map(text),
      pagesRead: (j.pagesRead || []).map((p) => ({ source: p.source || '', book: p.book || '', pages: p.pages || '', years: p.years || '', url: /^https?:\/\//.test(p.url || '') ? p.url : null, complete: p.complete !== false, note: p.note || '', names: (p.names || []).map((n) => (typeof n === 'string' ? n : [n?.name, n?.what].filter(Boolean).join(', '))) })),
      duplicates: (j.duplicatesInTree || []).length,
      report: vfs.exists(`${dir}/${group}.md`) ? `${group}.md` : null,
    });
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
  return { log, plan, groups, names, gaps, orchestrator, queue: { views, cards } };
}

/** One group's readable report (the .md), for the admin page. */
export function researchReport(vfs, group) {
  if (!/^[a-z0-9-]+$/.test(group)) return null;
  return vfs.text(`research/${group}.md`);
}
