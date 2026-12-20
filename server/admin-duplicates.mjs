// Admin API for people who are in the tree twice (Admin → Duplicates; core/merge-people.mjs):
//
//   GET  /api/admin/duplicates                     the likely pairs, with short facts about each person
//   GET  /api/admin/duplicates/compare?keep=&other=   what a merge would do
//   POST /api/admin/duplicates/merge               { keep, other, take? }   merge other into keep
//   POST /api/admin/duplicates/dismiss             { a, b }   not the same person: not listed again

import { changeTree, readTree, isStored } from '../core/tree-store.mjs';
import { findDuplicates, personFacts, comparePeople, mergePeople, dismissPair, dismissedPairs } from '../core/merge-people.mjs';

export function createDuplicatesApi({ svc, json, readJson }) {
  const tree = () => JSON.parse(svc.tree().json);
  return async function duplicatesApi(req, res, seg, query, who) {
    const m = req.method, db = svc.db;
    if (!isStored(db)) return json(res, 409, { error: 'People are merged on the site once the tree is kept in the database (familykeeper tree store).' });
    if (seg.length === 1 && m === 'GET') {
      const t = tree();
      const pairs = findDuplicates(t, { dismissed: dismissedPairs(db) });
      const limit = Math.max(1, Math.min(1000, Number(query.get('limit')) || 200));
      return json(res, 200, { total: pairs.length, pairs: pairs.slice(0, limit).map((x) => ({ ...x, a: personFacts(t, x.a), b: personFacts(t, x.b) })) });
    }
    if (seg[1] === 'compare' && m === 'GET') {
      const keep = String(query.get('keep') || ''), other = String(query.get('other') || '');
      const t = tree();
      return json(res, 200, { ...readTree(db, (ed) => comparePeople(ed, keep, other)), facts: { keep: personFacts(t, keep), other: personFacts(t, other) } });
    }
    if (seg[1] === 'merge' && m === 'POST') {
      const { keep, other, take } = (await readJson(req)) || {};
      const r = changeTree(db, who.actor, (ed) => mergePeople(ed, String(keep || ''), String(other || ''), { take: take || {} }));
      svc.invalidate();
      return json(res, 200, r);
    }
    if (seg[1] === 'dismiss' && m === 'POST') {
      const { a, b } = (await readJson(req)) || {};
      if (!a || !b || a === b) return json(res, 400, { error: 'Give the two people: { a, b }.' });
      return json(res, 200, { dismissed: dismissPair(db, String(a), String(b), who.actor) });
    }
    return null;
  };
}
