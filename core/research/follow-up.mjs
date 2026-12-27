// What somebody in the family writes when they say no: "the record says 27 October", "that is his cousin". The answer
// itself is recorded at once (orchestrator.mjs decide); their words become a lead, so a researcher opens the source again
// with them in mind and records what it really shows. The words are kept as they were written, and are no source.
//
//   followUp(db, p, approve, { by, note })   after an answer: the id of the lead that follows up on it, or null.
//                                            A later yes about the same finding takes a lead nobody has begun off the plan
//   findOut(db, p, what, { by, child })      somebody was asked what they do not know: the id of the lead that finds out, or
//                                            null when a living person is meant. what: 'parent' (who a child's other parent
//                                            is; child: their id, once they are in the tree) or 'alike' (whether somebody new
//                                            is the one like them in the tree)
//   isAside(db, p)                           does a proposal wait for such a lead, so that nobody is asked meanwhile?

import * as S from './store.mjs';
import { treeJson } from '../materialize.mjs';
import { dbVfs } from '../vfs.mjs';
import { policy, personBlocked } from './policy.mjs';
import { fieldsOf } from '../person-fields.mjs';
import { sameName } from '../tree-edit.mjs';

/** Answers that say something about the family, so a reason can be looked into. */
export const WITH_REASON = ['tree-fix', 'check-finding', 'same-person'];
/** The area for what belongs to no other. */
const OWN_AREA = { id: 'family-says', title: 'What the family has put right', question: 'What do the records show about what somebody in the family says is wrong?' };

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const arr = (x) => (Array.isArray(x) ? x : []);
const isOpen = (l) => ['ready', 'waiting'].includes(l?.state);

/** The area a finding's research belongs to: that of the lead it came from, else the one with most leads about the person. */
function areaOf(db, group, people) {
  const lead = group && db.raw.prepare('SELECT lead_id FROM research_tasks WHERE group_id = ? ORDER BY id DESC').get(group)?.lead_id;
  const own = lead && S.getLead(db, lead)?.area;
  if (own && S.getArea(db, own)) return own;
  const n = new Map();
  for (const l of S.listLeads(db)) if (l.area && arr(l.people).some((id) => people.includes(id))) n.set(l.area, (n.get(l.area) || 0) + 1);
  const most = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || S.listAreas(db).find((a) => arr(a.people).some((id) => people.includes(id)))?.id;
  if (most) return most;
  if (!S.getArea(db, OWN_AREA.id)) S.upsertArea(db, OWN_AREA, 999);
  return OWN_AREA.id;
}

export function followUp(db, p, approve, { by, note = null } = {}) {
  if (!WITH_REASON.includes(p?.kind)) return null;
  const x = p.payload || {}, words = String(note ?? '').trim().slice(0, 2000);
  const id = `said-${/^[a-z0-9-]+$/i.test(x.finding || '') ? x.finding.toLowerCase() : `p${p.id}`}`;
  const before = S.getLead(db, id);
  const busy = before && db.raw.prepare("SELECT id FROM research_tasks WHERE lead_id = ? AND status IN ('ready', 'running')").get(id);
  if (approve) {
    if (isOpen(before) && !busy) S.setLeadState(db, id, 'dropped', { note: 'somebody in the family said afterwards that it is right' });
    return null;
  }
  if (!words) return null;
  const tree = JSON.parse(treeJson(db).json), pol = policy(db);
  const alias = (one) => (tree.people[one] ? one : tree.merged?.[one] || one);
  const people = [...new Set([x.person, ...arr(x.people)].filter(Boolean).map(alias))].filter((one) => tree.people[one]);
  // nobody is researched who may be living: their words are kept with the answer, and that is all
  if (!people.length || people.some((one) => personBlocked(pol, tree.people[one], tree))) return null;
  const group = /^[a-z0-9-]+$/i.test(x.group || '') ? x.group : null, file = `research/${group}.json`, vfs = dbVfs(db);
  const f = group && x.finding && vfs.exists(file) ? Object.values(vfs.json(file)?.people || {}).flatMap((y) => arr(y.findings)).find((y) => y.id === x.finding) : null;
  const names = people.map((one) => tree.people[one].name?.full || one);
  const about = p.kind === 'same-person' ? `${names.join(' and ')} are two people` : flat(f?.title || x.title || p.title);
  const where = arr(f?.sources).map((s) => [s.title, s.citation, s.url].map(flat).filter(Boolean).join(', ')).filter(Boolean).join('; ').slice(0, 2000);
  const why = p.kind === 'same-person' ? 'They were proposed as one person, and somebody in the family said that they are two.'
    : p.kind === 'tree-fix' ? 'A change to the tree was proposed from this, and somebody in the family said no to it.'
      : 'Somebody in the family looked at this finding and said that it is wrong.';
  S.upsertLead(db, before?.area || areaOf(db, group, people), {
    id, title: `What the family says about: ${about}`.slice(0, 200), state: busy ? before.state : 'ready', priority: 1, people, ...(group ? { from: group } : {}), ...(x.finding ? { finding: x.finding } : {}),
    why, ...(where ? { where } : {}),
    how: 'Open the source again and read it with their words in mind (what the owner told the research, about this lead). They know the family, but may misread an old record as anybody can. Record what the source really shows as a finding of its own, with its image, and put what the tree should change in its change. Cite the record, not their words. When they say something this source does not show, look for a record that does. When the source says what was found before after all, record nothing new: say so, and why, in the summary.',
    ownerNote: words, ownerNoteAt: new Date().toISOString().slice(0, 10),
  }, before ? null : 999);
  db.audit(by, 'research.answer.followup', 'lead', id, { proposal: p.id });
  return id;
}

/** Somebody said "I do not know" to what a tree fix asks: a lead for the researchers. */
export function findOut(db, p, what, { by, child = null } = {}) {
  const x = p.payload || {}, rel = x.change?.relative, tree = JSON.parse(treeJson(db).json), pol = policy(db);
  const alias = (one) => (tree.people[one] ? one : tree.merged?.[one] || one), nameOf = (id) => `${tree.people[id].name?.full || id} (${id})`;
  const people = [...new Set([child, x.person].filter(Boolean).map(alias))].filter((id) => tree.people[id]);
  if (!people.length || people.some((id) => personBlocked(pol, tree.people[id], tree))) return null;
  const who = (y) => (typeof y === 'string' ? tree.people[alias(y)]?.name?.full || y : [y?.given, y?.surname].filter(Boolean).join(' '));
  const added = who(rel?.person || x.change?.spouse), anchor = people.at(-1);
  const key = `${what === 'parent' ? 'whose' : 'alike'}-${/^[a-z0-9-]+$/i.test(x.finding || '') ? x.finding.toLowerCase() : `p${p.id}`}`;
  const group = /^[a-z0-9-]+$/i.test(x.group || '') ? x.group : null, before = S.getLead(db, key);
  const like = what === 'alike' ? alikeIn(tree, anchor, rel?.person) : [];
  const words = what === 'parent'
    ? rel ? {
      title: `Who was the other parent of ${added}, child of ${tree.people[anchor].name?.full || anchor}?`,
      why: `Somebody in the family added ${added} to the tree and did not know who the other parent was. ${child ? `They are ${nameOf(alias(child))} now, in a family with ${nameOf(anchor)} alone.` : ''}`.trim(),
      how: `Open the record of the finding this comes from, then the baptism, marriage or death of the child, and the marriages of ${nameOf(anchor)}. Record who the other parent was as a finding about the child, with change { relative: { as: "parent", person: … } }: the id when they are in the tree, their name and dates when they are not.`,
    } : {
      title: `Is ${added} the other parent of the children of ${tree.people[anchor].name?.full || anchor}?`,
      why: `Somebody in the family added ${added} as the partner of ${nameOf(anchor)} and did not know whether they were also the other parent of the children who have only one parent in the tree.`,
      how: 'Open the baptisms of those children. Record who the other parent was as a finding about each child, with change { relative: { as: "parent", person: … } }: the id when they are in the tree.',
    }
    : {
      title: `Is ${added} the same person as ${like.map((id) => tree.people[id].name?.full || id).join(' or ') || 'somebody in the tree'}?`,
      why: `The research proposed ${added} as a ${rel?.as || 'relative'} of ${nameOf(anchor)}. The tree has somebody like that already: ${like.map(nameOf).join(', ')}. The family could not tell whether they are one person, so the proposal waits for this.`,
      how: 'Look for what tells them apart or ties them together: parents, dates, places, a death or a marriage of either. Record it as a finding about the one in the tree. When they are one person, propose with change what the record adds to the one in the tree, and say so in the finding. The proposal comes back to the family once this lead is finished.',
    };
  const f = group && x.finding && dbVfs(db).exists(`research/${group}.json`) ? Object.values(dbVfs(db).json(`research/${group}.json`)?.people || {}).flatMap((y) => arr(y.findings)).find((y) => y.id === x.finding) : null;
  const where = arr(f?.sources).map((s) => [s.title, s.citation, s.url].map(flat).filter(Boolean).join(', ')).filter(Boolean).join('; ').slice(0, 2000);
  S.upsertLead(db, before?.area || areaOf(db, group, people), {
    id: key, ...words, title: words.title.slice(0, 200), state: 'ready', priority: 2, people: [...new Set([...people, ...like])],
    ...(group ? { from: group } : {}), ...(x.finding ? { finding: x.finding } : {}), ...(where ? { where } : {}),
  }, before ? null : 999);
  db.audit(by, 'research.answer.findout', 'lead', key, { proposal: p.id, what });
  return key;
}

const alikeIn = (tree, anchor, who) => (who && typeof who === 'object' ? Object.entries(tree.people).filter(([id, q]) => id !== anchor && sameName(fieldsOf(q), who)).slice(0, 3).map(([id]) => id) : []);

/** Waits a tree fix for what the researchers find out? Until its lead is finished, given up or handed to somebody. */
export const isAside = (db, p) => Boolean(p.payload?.aside && isOpen(S.getLead(db, p.payload.aside.lead)));
