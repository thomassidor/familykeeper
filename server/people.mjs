// /api/people/…: adding people, changing their details and their family links on the site
// (contributors and admins). The tree is kept in the database (core/tree-store.mjs); every request
// changes rows in one transaction and writes one audit row that says what changed on whom, with the
// values before and after.
//
//   GET    /api/people/:id                       the edit form's fields, the person's family links
//   PUT    /api/people/:id          {fields}     change details
//   POST   /api/people              {fields, relation: {to, as, family?}}   add someone, as a relative
//          {existing, relation}                  link someone already in the tree as a relative
//          as: parent | partner | child | sibling
//   DELETE /api/people/:id/links/:family/:role   take the person out of a family (role: husband, wife, child)
//   DELETE /api/people/:id                       remove a person: an admin, or a contributor who added them
//   GET    /api/people/:id/history               the audit rows about this person

import { changeTree, readTree, isStored } from '../core/tree-store.mjs';
import { fieldsOf, FIELD_LABEL } from '../core/person-fields.mjs';
import { livingCutoff } from '../core/research/policy.mjs';
import { RELATIONS, bad, linksOf, updatePerson, addPerson, linkPerson, unlinkPerson, deletePerson } from '../core/tree-edit.mjs';
import { atLeast } from './auth.mjs';
import { revertable, undoneBy } from '../core/revert.mjs';

const ROLES = ['husband', 'wife', 'child'];

export function createPeopleApi({ svc, json, readJson, actorName = (a) => a }) {
  const { db } = svc;

  /** Make the change, then let the photo caches go (the tree rebuilds on its next read). */
  function change(who, fn) {
    const out = changeTree(db, who.actor, fn);
    svc.invalidate();
    return out;
  }

  /** Who may remove a person: an admin, or the contributor who added them. */
  const mayDelete = (p, who) => atLeast(who.role, 'admin') || (p.addedBy && db.raw.prepare('SELECT created_by FROM tree_people WHERE id = ?').get(p.id)?.created_by === who.actor);

  return async function handle(req, res, seg, who) {
    const m = req.method;
    const [, id, sub, fam, role] = seg;
    if (!isStored(db)) return json(res, 409, { error: 'People can be changed on the site once the tree is kept in the database: run "familykeeper tree store".' });

    if (m === 'GET' && id && sub === 'history') {
      // their own changes, and the relatives and marriages added to them (filed under the relative or the family)
      const rows = db.auditAboutPerson(id, { limit: 200 });
      const undone = undoneBy(db, rows.map((r) => r.id));
      return json(res, 200, { history: rows.map((r) => ({ ...r, actorName: actorName(r.actor), canUndo: revertable(db, r, who, undone).ok, undoneBy: undone.get(r.id) || null })) });
    }
    if (m === 'GET' && id && !sub) {
      const out = readTree(db, (ed) => {
        const p = ed.person(id);
        return p && { id, fields: fieldsOf(p), added: p.addedBy || null, edited: p.edited || null, links: linksOf(ed, p), canDelete: Boolean(mayDelete(p, who)), labels: FIELD_LABEL };
      });
      return out ? json(res, 200, out) : json(res, 404, { error: 'No such person.' });
    }

    if (m === 'PUT' && id && !sub) {
      const { fields } = await readJson(req);
      const r = change(who, (ed) => {
        const out = updatePerson(ed, id, fields || {}, { livingCutoff: livingCutoff(db) });
        return out.unchanged ? { unchanged: true } : out;
      });
      return json(res, 200, r);
    }

    if (m === 'POST' && !id) {
      const body = await readJson(req);
      const relation = body.relation || null;
      if (relation && !RELATIONS.includes(relation.as)) throw bad(`The relation must be ${RELATIONS.join(', ')}.`);
      const r = change(who, (ed) => {
        if (body.existing) return linkPerson(ed, body.existing, relation);
        return { id: addPerson(ed, body.fields || {}, relation, { livingCutoff: livingCutoff(db) }).id };
      });
      return json(res, 200, r);
    }

    if (m === 'DELETE' && id && sub === 'links' && fam && role) {
      if (!ROLES.includes(role)) throw bad('The role must be husband, wife or child.');
      const r = change(who, (ed) => unlinkPerson(ed, id, fam, role));
      return json(res, 200, r);
    }

    if (m === 'DELETE' && id && !sub) {
      const r = change(who, (ed) => {
        const p = ed.person(id);
        if (!p) throw bad('No such person.', 404);
        if (!mayDelete(p, who)) throw bad('Only an admin, or whoever added this person, can remove them.', 403);
        return deletePerson(ed, id);
      });
      return json(res, 200, r);
    }

    return null;
  };
}
