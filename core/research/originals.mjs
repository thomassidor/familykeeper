// A correction that rests only on a typed copy of a record (a transcribed census, an index) waits for the owner with
// "nobody has seen the original". This plans that look, so nobody has to ask for it: plain rules, no model, after a
// round. When the original has been read, its finding proposes the same with a picture, and takes the older item's
// place on the list (crosscheck.mjs).
//
//   planOriginals(db, { roundId })   -> { planned: [lead id], raised: [lead id], dropped: [lead id] }
//
// A lead that asks for it already (an open question of the same research that names the person) is moved up instead of
// making another. On the tree fix: payload.original = { lead, made } (made: the lead is this module's own).
//
//   planRightPages(db, { roundId })  -> [lead id]
//
// A second reading that does not find the entry on the kept image most often means that a wrong page was kept. The
// owner cannot tell which page is the right one, so in autonomous mode research looks for it: payload.rightPage =
// { lead } on the check, which the cross-check then takes off the owner's list.

import { fold } from '../text.mjs';
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { policy } from './policy.mjs';
import * as S from './store.mjs';
import * as O from './orchestrator.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const OPEN = ['ready', 'waiting', 'needs-human'];
const AT_ONCE = 5;    // new leads in one go, so they never crowd out the rest of the plan
const PRIORITY = 2;   // before the side searches: a correction waits for it

/** The research files, read once each: (group) => its people and findings, or null. */
const docsOf = (db) => {
  const vfs = dbVfs(db), docs = new Map();
  return (g) => {
    if (!docs.has(g)) { let j = null; try { j = /^[a-z0-9-]+$/i.test(g || '') ? vfs.json(`research/${g}.json`) : null; } catch { /* a file that cannot be read has no findings */ } docs.set(g, j); }
    return docs.get(g);
  };
};
/** The area of the plan a research group worked in, or null. */
const areaOf = (db, group) => {
  const lead = S.getLead(db, db.raw.prepare('SELECT lead_id FROM research_tasks WHERE group_id = ? ORDER BY id DESC LIMIT 1').get(group)?.lead_id);
  return lead?.area && S.getArea(db, lead.area) ? lead.area : null;
};

export function planRightPages(db, { roundId = null } = {}) {
  const out = [];
  if (policy(db).mode !== 'autonomous') return out;
  const doc = docsOf(db), tree = JSON.parse(treeJson(db).json);
  // the research such a lead led to: when its image does not show the entry either, the owner is asked after all
  const again = new Set(db.raw.prepare("SELECT group_id FROM research_tasks WHERE lead_id IN (SELECT json_extract(payload, '$.rightPage.lead') FROM proposals WHERE kind = 'check-finding')").all().map((r) => r.group_id));
  for (const p of S.listProposals(db, 'open')) {
    const x = p.payload;
    if (p.kind !== 'check-finding' || !x?.secondReading || x.reading?.found !== false || x.reading.picture || x.rightPage || x.crosscheck?.undone || x.reopened) continue;
    if (arr(x.missing).length || arr(x.basis).length) continue;   // its web page or other findings speak against it too: for the owner
    const f = arr(doc(x.group)?.people?.[x.person]?.findings).find((y) => y.id === x.finding), area = f && areaOf(db, x.group);
    if (!area || f.kind === 'image' || again.has(x.group)) continue;
    if (out.length >= AT_ONCE) break;
    // a fact may rest on somebody else's entry (a cousin's baptism that names a grandfather) without saying whose: then
    // the reader looked for the wrong name, and the image may be the right one
    const whose = f.entry || ['event', 'relative'].includes(f.kind), name = tree.people[x.person]?.name?.full || 'the person';
    const im = arr(f.images).find((y) => y?.file === x.image), from = im?.source || im?.sourceUrl;
    const where = arr(f.sources).map((s) => [s.title, s.citation, s.url].filter(Boolean).join(', ')).filter(Boolean);
    const title = `${whose ? 'Find the page that shows' : 'See whether the kept image shows'}: ${f.title}`;
    const why = `${whose ? `The image kept with this finding (${f.id}) does not show its entry: a second reader did not find it there. A wrong page was probably kept, often the one before or after.`
      : `A second reader looked for the entry of ${name} on the image kept with this finding (${f.id}) and did not find it. The finding does not say whose entry it rests on, so the image may be the right one: compare the finding with what the reader saw.`}${x.reading.notes ? ` What the reader saw: ${x.reading.notes}` : ''}`
      + `${from ? ` The image came from ${from}.` : ''} The finding's sources: ${where.join('; ') || 'none'}. ${whose ? 'Find the page with the entry' : 'Open the page of the entry again, or find the right one'}, keep it with fetch_image, and record what it says as a finding on the same person, with entry (whose entry it is, as written) when it is somebody else's. If the right page does not say it, record that.`;
    const id = S.addProposal(db, { kind: 'new-lead', title: `New lead: ${title}`, payload: { area, title, why, from: x.group, people: [x.person], priority: PRIORITY }, state: 'approved' });
    const q = S.getProposal(db, id), lead = O.leadIdOf(q);
    O.applyProposal(db, q, 'autonomous');
    S.decideProposal(db, id, 'approved', 'autonomous');
    S.setProposalPayload(db, p.id, { ...x, rightPage: { lead } });
    out.push(lead);
  }
  if (out.length) S.logEvent(db, 'originals', `Images that do not show their entry: ${out.length} lead(s) to find the right page.`, { roundId });
  return out;
}

export function planOriginals(db, { roundId = null } = {}) {
  const out = { planned: [], raised: [], dropped: [] };
  const doc = docsOf(db);
  const findingOf = (x) => Object.values(doc(x.group)?.people || {}).flatMap((p) => arr(p.findings)).find((f) => f.id === x.finding);
  const fixes = S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix' && p.payload?.finding && p.payload.person && p.payload.change && !p.payload.applied);

  // what nobody waits for any more: the corrections were turned down, or something better took their place
  const made = new Map();
  for (const r of db.raw.prepare("SELECT state, json_extract(payload, '$.original.lead') lead FROM proposals WHERE kind = 'tree-fix' AND json_extract(payload, '$.original.made') = 1").all()) made.set(r.lead, [...(made.get(r.lead) || []), r.state]);
  for (const [id, states] of made) {
    if (states.some((s) => s === 'open' || s === 'approved') || S.getLead(db, id)?.state !== 'ready') continue;
    S.setLeadState(db, id, 'dropped', { note: 'no correction waits for it any more' });
    out.dropped.push(id);
  }

  const todo = fixes.filter((p) => !p.payload.original).map((p) => ({ p, f: findingOf(p.payload) })).filter(({ p, f }) => f && (p.payload.confidence || f.confidence) !== 'possible' && S.restsOnCopy(db, f));
  if (!todo.length) return out;
  const leads = S.listLeads(db).filter((l) => OPEN.includes(l.state)), tree = JSON.parse(treeJson(db).json);
  const mark = (p, lead, isMade) => S.setProposalPayload(db, p.id, { ...p.payload, original: { lead, ...(isMade ? { made: 1 } : {}) } });
  const auto = policy(db).mode === 'autonomous';
  const rest = new Map();
  for (const x of todo) {
    // a lead of the same research or about the same person that names the relative
    const given = fold(x.p.payload.change.relative?.person?.given || '').trim();
    const lead = given && leads.find((l) => (l.from === x.p.payload.group || arr(l.people).includes(x.p.payload.person)) && ` ${fold(`${l.title} ${l.why || ''}`).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${given} `));
    if (lead) {
      if (lead.priority > PRIORITY) { S.setLeadPriority(db, lead.id, PRIORITY); lead.priority = PRIORITY; out.raised.push(lead.id); }
      mark(x.p, lead.id, false);
    } else rest.set(x.p.payload.person, [...(rest.get(x.p.payload.person) || []), x]);
  }
  for (const [person, list] of rest) {
    if (out.planned.length >= AT_ONCE) break;
    const area = areaOf(db, list[0].p.payload.group);
    if (!area) continue;   // nowhere in the plan to put it
    const where = [...new Set(list.flatMap(({ f }) => f.sources.map((s) => [s.title, s.citation].filter(Boolean).join(', '))).filter(Boolean))];
    const title = `Read the original records behind the typed copies about ${tree.people[person]?.name?.full || person}`;
    const why = `${list.length === 1 ? 'A correction that waits' : `${list.length} corrections that wait`} for the owner rest${list.length === 1 ? 's' : ''} only on typed copies: ${list.map(({ f }) => `"${f.title}" (${f.id})`).join('; ')}. `
      + `The copies: ${where.join('; ') || 'see the findings'}. Find the scan of the original page (or a better record of the same, such as the baptism), keep it with fetch_image, and record what it says as a finding on the same person with the same change, made more exact where it can be.`;
    const id = S.addProposal(db, { kind: 'new-lead', title: `New lead: ${title}`, payload: { area, title, why, from: list[0].p.payload.group, people: [person], priority: PRIORITY }, state: auto ? 'approved' : 'open' });
    const p = S.getProposal(db, id), leadId = O.leadIdOf(p);
    if (auto) { O.applyProposal(db, p, 'autonomous'); S.decideProposal(db, id, 'approved', 'autonomous'); }
    for (const x of list) mark(x.p, leadId, true);
    out.planned.push(leadId);
  }
  if (out.planned.length || out.raised.length || out.dropped.length) S.logEvent(db, 'originals', `Originals behind typed copies: ${out.planned.length} lead(s) to read them, ${out.raised.length} moved up, ${out.dropped.length} not needed any more.`, { roundId });
  return out;
}
