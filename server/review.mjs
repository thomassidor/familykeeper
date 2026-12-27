// /api/review: what the research found that somebody in the family can answer (the Review page, #/review):
// corrections to the tree, two people who may be one, questions about what the family knows or has, and records to
// look at; for who runs the research also the leads that wait for the owner. How the
// research runs, its plan, and what takes money or is the owner's to decide stay on Admin → Research runs.
//
//   GET    [?line=<person id>]                 the list, for one family line (site/js/family-line.js)
//   POST   proposals/:id/approve|reject|aside  as /api/admin/research/…, for what is on the reader's own list
//   PUT    proposals/:id/photos?name=
//   POST   together   {items: [{id, stamp}]}
//   GET    finding/<id>                        one finding, opened on a person's page: what its source showed, for everyone
//                                              who sees the page; and for a reviewer what waits for an answer about it
//   GET    person/<id>                         what about one person waits for the reader's answer: { findings: [id], others }
//   POST   finding/<id>   {right, note?}       a reviewer looked at a finding that nothing waits for
//
// Photo dates (#/review/photos) are /api/admin/photos… and photo-dates, which a reviewer may use for the photos
// photosFor() gives them; starting the AI on a photo is not theirs (server.mjs).
//
// For admins, contributors who run the research, and those who may review (server/auth.mjs RIGHTS). An admin can
// keep a reviewer to one family line: then nothing outside it is sent to them, and no answer to it is taken.
import * as S from '../core/research/store.mjs';
import { refreshOpinions } from '../core/research/opinion.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { unasked } from '../core/research/review.mjs';
import { pictureFor } from '../core/research/source-images.mjs';
import { judgeFinding, lastSaid } from '../core/research/orchestrator.mjs';
import { isAside } from '../core/research/follow-up.mjs';
import { translator, mapProposal, mapFinding, mapLead } from '../core/research/translate.mjs';
import { languageCode } from '../core/languages.mjs';
import { familyLine } from '../site/js/family-line.js';
import { may } from './auth.mjs';

export const REVIEWED = ['tree-fix', 'same-person', 'question', 'check-finding'];
/** Questions anybody in the family may be able to answer; the others take the owner's money or decision. */
const FAMILY = ['knows', 'has'];

export const mayReview = (who) => may(who, 'review') || may(who, 'research');
/** The person whose family line somebody is kept to, or null: an admin, or who runs the research, sees everything. */
export const keptTo = (who) => (may(who, 'research') ? null : who?.reviewLine || null);

/** The photos (service.mjs photoList) whose dates `who` may look at: all, or those with somebody of the family line. */
export function photosFor(photos, { people = {}, families = {}, merged = {} }, who, { line = null } = {}) {
  const alias = (id) => { for (let i = 0; i < 50 && !people[id] && merged[id]; i++) id = merged[id]; return id; };
  const start = (may(who, 'tree') ? null : who?.reviewLine) || line;
  if (!start) return photos;
  const inLine = familyLine({ people, families }, alias(start));
  return photos.filter((ph) => ph.people.some((p) => inLine.has(alias(p.id))));
}

/** The open items `who` may review: { proposals, help (leads that wait for the owner, for who runs the research), line (a Set, or null for everyone), about(p): its people }. */
export function reviewable(db, { people = {}, families = {}, merged = {} }, who, { line = null } = {}) {
  const alias = (id) => { for (let i = 0; i < 50 && !people[id] && merged[id]; i++) id = merged[id]; return id; };
  const kept = keptTo(who), start = kept || line;
  const inLine = start ? familyLine({ people, families }, alias(start)) : null;
  const about = (p) => {
    const x = p.payload || {}, lead = p.kind === 'question' && x.lead ? S.getLead(db, x.lead) : null;
    return [x.person, ...(Array.isArray(x.people) ? x.people : []), ...(lead?.people || [])].filter((id) => typeof id === 'string').map(alias);
  };
  const all = may(who, 'research');
  const proposals = S.listProposals(db, 'open').filter((p) => REVIEWED.includes(p.kind) && !isAside(db, p)
    && (p.kind !== 'question' || all || FAMILY.includes(p.payload?.only))
    && (!inLine || about(p).some((id) => inLine.has(id))));
  const help = all ? unasked(db).filter((l) => !inLine || (l.people || []).some((id) => inLine.has(alias(id)))) : [];
  return { proposals, help, line: inLine, start: start ? alias(start) : null, kept: Boolean(kept), about };
}

export function createReviewApi({ svc, json, readJson, researchApi }) {
  const db = svc.db;
  const tree = () => ({ people: svc.catalog.people(), families: svc.catalog.families(), merged: svc.catalog.merged() });
  /** The finding as the tree has it, with whom it is about: only what the pages show can be opened. */
  const findIt = (id, people) => {
    for (const [person, p] of Object.entries(people)) { const f = p.research?.findings?.find((x) => x.id === id); if (f) return { person, finding: f.id, group: f.group }; }
    return null;
  };
  const listOf = (r, say, tr) => {
    const { views, cards, card } = queueViews(db, { vfs: svc.vfs, ...tr, proposals: r.proposals });
    const leads = [...new Set([...r.proposals.map((p) => p.payload?.lead).filter(Boolean), ...r.help.map((l) => l.id)])].map((id) => S.getLead(db, id)).filter(Boolean);
    leads.forEach((l) => (l.people || []).forEach(card));
    for (const v of Object.values(views)) v.finding = mapFinding(v.finding, say);
    return { proposals: r.proposals.map((p) => mapProposal(p, say)), queue: { views, cards }, leads: leads.map(({ id, title, people }) => ({ id, title: say(title), people: people || [] })) };
  };
  return async function handle(req, res, parts, query, who) {
    if (parts[1] === 'finding' && parts[2] && !parts[3]) {
      const tr = tree(), it = findIt(parts[2], tr.people);
      if (!it) return json(res, 404, { error: 'This finding is not on the site any more.' });
      if (req.method === 'POST') {
        const r = mayReview(who) ? reviewable(db, tr, who) : null;
        if (!r || (r.line && !r.line.has(it.person))) return json(res, 403, { error: 'Reviewing the research is for those an admin has given it to.' });
        const body = await readJson(req).catch(() => null);
        if (typeof body?.right !== 'boolean') return json(res, 400, { error: 'right: true or false' });
        try { return json(res, 200, judgeFinding(db, it, body.right, { by: who.actor, note: String(body.note || '').trim().slice(0, 2000) || null })); }
        catch (e) { return json(res, 409, { error: e.message }); }
      }
      if (req.method !== 'GET') return json(res, 405, { error: 'Not allowed' });
      const out = { picture: pictureFor(db, it.group, it.finding) };
      if (!mayReview(who)) return json(res, 200, out);
      refreshOpinions(db);
      const r = reviewable(db, tr, who);
      const mine = r.proposals.filter((p) => p.payload?.finding === it.finding);
      return json(res, 200, { ...out, ...listOf({ proposals: mine, help: [] }, translator(db, languageCode(query.get('lang')) || 'en'), tr),
        // nothing waits for it: whoever may review can still say whether it is right
        judge: !mine.length && (!r.line || r.line.has(it.person)), said: lastSaid(db, it.finding) });
    }
    if (!mayReview(who)) return json(res, 403, { error: 'Reviewing the research is for those an admin has given it to.' });
    const m = req.method, [, a, b, c] = parts, tr = tree();
    if (a === 'person' && b && !c && m === 'GET') {
      refreshOpinions(db);
      const r = reviewable(db, tr, who), mine = r.proposals.filter((p) => r.about(p).includes(b));
      const findings = [...new Set(mine.map((p) => p.payload?.finding).filter((id) => id && findIt(id, tr.people)))];
      return json(res, 200, { findings, others: mine.filter((p) => !findings.includes(p.payload?.finding)).length });
    }
    if (!a && m === 'GET') {
      refreshOpinions(db);   // the tree may have been edited by hand since
      const r = reviewable(db, tr, who, { line: query.get('line') });
      // in the reader's language, where there is a translation
      const say = translator(db, languageCode(query.get('lang')) || 'en');
      return json(res, 200, {
        ...listOf(r, say, tr), help: r.help.map((l) => ({ ...mapLead(l, say), people: l.people || [] })),
        line: r.start ? { id: r.start, name: svc.catalog.life(r.start)?.name || null, people: r.line.size, kept: r.kept } : null,
      });
    }
    // an answer: only to what is on their own list at this moment
    const mine = new Set(reviewable(db, tr, who).proposals.map((p) => p.id));
    const gone = () => json(res, 404, { error: 'This is not on your list, or it has been answered already.' });
    if (a === 'proposals' && ((m === 'POST' && ['approve', 'reject', 'aside'].includes(c)) || (m === 'PUT' && c === 'photos'))) {
      if (!mine.has(Number(b))) return gone();
      return researchApi(req, res, ['research', 'proposals', b, c], who);
    }
    if (a === 'together' && !b && m === 'POST') {
      const body = await readJson(req).catch(() => ({})), items = Array.isArray(body?.items) ? body.items : [];
      if (!items.length || items.length > 100 || items.some((x) => !mine.has(x?.id))) return items.length && items.length <= 100 ? gone() : json(res, 400, { error: 'items: the corrections to make, at most 100' });
      return researchApi(req, res, ['research', 'together'], who, { items });
    }
    return json(res, 404, { error: 'Not found' });
  };
}
