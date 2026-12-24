// What the researchers noted about the tree itself (record_note, data_note): two people who may be one, something
// that looks wrong, or only an explanation for whoever reads the records next. A note is a dead end unless it leads
// to somebody's answer, so each is sorted once, by the researcher (same: two ids) or by the planner (treeNotes):
//
//   same-person   an item under To review: the two side by side, "the same person" or "two different people"
//   correction    a tree-fix to say yes or no to
//   lead          not enough for a correction: a researcher finds out
//   explains      stays with the person's research, where the next researcher reads it
//   solved        the tree or the records have settled it: gone from the page
//
//   treeNotes(db, { vfs, tree })       the notes that still stand: [{ id: "<group>#<n>", group, ids, note, sorted? }]
//   sortNotes(db, items, { by, … })    what was said of each; returns { proposals, sorted, rejected }
//   settleNotes(db)                    a note whose item was answered, or whose lead is finished, is solved
//
// How a note was sorted is kept on it, in the research file (research/<group>.json: sorted, resolved).

import { dbVfs } from '../vfs.mjs';
import { applyChanges } from '../imports.mjs';
import { treeJson } from '../materialize.mjs';
import { dismissedPairs, pairKey } from '../merge-people.mjs';
import { policy } from './policy.mjs';
import { NOTE_KINDS } from './questions.mjs';
import * as S from './store.mjs';
import * as O from './orchestrator.mjs';
import { sameLead } from './crosscheck.mjs';

const now = () => new Date().toISOString();
const arr = (x) => (Array.isArray(x) ? x : []);
const notesIn = (doc) => arr(doc?.duplicatesInTree || doc?.dataNotes);

const aliasIn = (tree) => (id) => { const merged = tree.merged || {}; for (let i = 0; i < 50 && !tree.people[id] && merged[id]; i++) id = merged[id]; return id; };

function documents(vfs) {
  return vfs.list('research').filter((f) => f.endsWith('.json') && f !== 'log.json' && f !== 'plan.json')
    .map((f) => { try { return [`research/${f}`, vfs.json(`research/${f}`)]; } catch { return [f, null]; } }).filter(([, d]) => d?.group && notesIn(d).length);
}

export function treeNotes(db, { vfs = dbVfs(db), tree = JSON.parse(treeJson(db).json) } = {}) {
  const alias = aliasIn(tree);
  return documents(vfs).flatMap(([, doc]) => notesIn(doc).map((d, i) => {
    const ids = [...new Set(arr(d.ids).map(alias))].filter((id) => tree.people[id]);
    // two of them were made one person since: what the note was about, as a rule
    const merged = arr(d.ids).some((id) => alias(id) !== id);
    return { id: `${doc.group}#${i}`, group: doc.group, ids, note: d.note || '', sorted: d.sorted || null, resolved: d.resolved || (merged ? 'merged' : null) };
  })).filter((n) => n.ids.length && n.note && !n.resolved);
}

/** Write something on notes: marks is a Map of note id -> fields. */
function mark(db, marks, by) {
  const vfs = dbVfs(db), changes = [];
  for (const [path, doc] of documents(vfs)) {
    let n = 0;
    notesIn(doc).forEach((d, i) => { const m = marks.get(`${doc.group}#${i}`); if (m) { Object.assign(d, m); n++; } });
    if (n) changes.push({ path, bytes: JSON.stringify(doc, null, 2) });
  }
  if (changes.length) applyChanges(db, changes, { actor: by, action: 'research.note.sort' });
}

/**
 * items: [{ note, is, people: [a, b] | person, change | area, title, where, why }]. Whatever cannot be done as said is
 * rejected with why, and the note waits for the next planner.
 */
export function sortNotes(db, items, { by = 'planner', round = null, fromTask = null } = {}) {
  const proposals = [], rejected = [], marks = new Map();
  if (!arr(items).length) return { proposals, sorted: 0, rejected };
  const tree = JSON.parse(treeJson(db).json), alias = aliasIn(tree);
  const notes = new Map(treeNotes(db, { tree }).map((n) => [n.id, n]));
  const auto = policy(db).mode === 'autonomous';
  for (const x of arr(items)) {
    const n = notes.get(String(x?.note || '')), why = String(x?.why || '').trim() || n?.note;
    const no = (reason) => rejected.push(`note ${x?.note}: ${reason}`);
    if (!n) { no('there is no such note, or it is settled'); continue; }
    // one note can need several corrections: a death to add, and a name to put right
    const again = x.is === 'correction' && marks.get(n.id)?.sorted.as === 'correction' ? marks.get(n.id).sorted : null;
    if (n.sorted || (marks.has(n.id) && !again)) { no('it is sorted already'); continue; }
    const done = (more = {}) => marks.set(n.id, { sorted: { as: x.is, at: now(), by, ...more }, ...(x.is === 'solved' ? { resolved: why === n.note ? 'Settled since.' : why } : {}) });
    if (x.is === 'explains' || x.is === 'solved') done();
    else if (x.is === 'same-person') {
      const [a, b, ...rest] = [...new Set(arr(x.people).map(alias))];
      if (!a || !b || rest.length || !tree.people[a] || !tree.people[b]) { no('give the two people, by their tree ids'); continue; }
      if (dismissedPairs(db).includes(pairKey(a, b))) { done(); marks.get(n.id).resolved = 'They are two different people.'; continue; }
      const open = S.listProposals(db, 'open').find((p) => p.kind === 'same-person' && pairKey(...p.payload.people.map(alias)) === pairKey(a, b));
      const id = open?.id || S.addProposal(db, { kind: 'same-person', title: `The same person? ${[a, b].map((i) => tree.people[i].name?.full || i).join(' and ')}`.slice(0, 300), fromTask,
        payload: { people: [a, b], why, group: n.group, note: n.id, ...(round ? { round } : {}) } });
      proposals.push(id); done({ proposal: id });
    } else if (x.is === 'correction') {
      const person = alias(x.person);
      if (!tree.people[person]) { no(`there is no person ${x.person}`); continue; }
      try {
        const r = O.proposeChange(db, { person, change: x.change, why, by });
        proposals.push(r.id);
        if (again) again.more = [...arr(again.more), r.id]; else done({ proposal: r.id });
      } catch (e) { if (!(e instanceof O.OrchestratorError)) throw e; no(e.message); }
    } else if (x.is === 'lead') {
      const title = String(x.title || '').replace(/\s+/g, ' ').trim().slice(0, 300), people = n.ids;
      if (!title || !S.getArea(db, x.area)) { no(title ? `no area ${x.area}` : 'a lead needs a title'); continue; }
      const like = S.listLeads(db).find((l) => sameLead(l, { title, people }));
      if (like) { done({ lead: like.id }); continue; }
      const id = S.addProposal(db, { kind: 'new-lead', title: `New lead: ${title} (planner)`, payload: { area: x.area, title, why, where: x.where || null, people, priority: 2, from: 'tree-note', round }, state: 'open' });
      if (auto) O.decide(db, id, true, { by: 'autonomous' });
      proposals.push(id); done({ proposal: id });
    } else no(`is: one of ${NOTE_KINDS.join(', ')}`);
  }
  mark(db, marks, by);
  return { proposals, sorted: marks.size, rejected };
}

/** Notes whose item was answered, or whose lead is finished, are solved. Returns how many. */
export function settleNotes(db, { by = 'crosscheck' } = {}) {
  const marks = new Map();
  for (const n of treeNotes(db).filter((x) => x.sorted?.proposal || x.sorted?.lead)) {
    const p = n.sorted.proposal ? S.getProposal(db, n.sorted.proposal) : null;
    if ([p, ...arr(n.sorted.more).map((id) => S.getProposal(db, id))].some((q) => q?.state === 'open')) continue;
    const lead = S.getLead(db, n.sorted.lead || (p?.kind === 'new-lead' && p.state === 'approved' ? O.leadIdOf(p) : ''));
    if (lead && !['done', 'dropped'].includes(lead.state)) continue;
    marks.set(n.id, { resolved: p?.kind === 'same-person' && p.state === 'rejected' ? 'They are two different people.' : p?.kind === 'tree-fix' && p.state === 'rejected' ? 'The tree is right as it is.' : 'Settled since.' });
  }
  if (marks.size) mark(db, marks, by);
  return marks.size;
}
