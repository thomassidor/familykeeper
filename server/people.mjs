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

import crypto from 'node:crypto';
import { changeTree, readTree, isStored } from '../core/tree-store.mjs';
import { fieldsOf, diffFields, applyFields, FIELD_LABEL } from '../core/person-fields.mjs';
import { livingCutoff } from '../core/research/policy.mjs';
import { atLeast } from './auth.mjs';

const RELATIONS = ['parent', 'partner', 'child', 'sibling'];
const ROLES = ['husband', 'wife', 'child'];
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const newId = (prefix) => `${prefix}${crypto.randomBytes(5).toString('hex')}`;
const nameOf = (p) => (p ? (p.name?.full || [p.name?.given, p.name?.surname].filter(Boolean).join(' ') || p.id) : null);

const blankPerson = (id) => ({
  id, name: {}, otherNames: [], sex: 'U', isDeceased: false, probablyLiving: true, events: [], about: null,
  attributes: {}, notes: [], contact: {}, sources: [], links: [], media: [], childOf: [], spouseIn: [],
});

/** The person's family links as the edit form lists them: { family, role, label, people[] }. */
function linksOf(ed, p) {
  const out = [];
  const person = (id) => { const q = id && ed.person(id); return q ? { id: q.id, name: nameOf(q) } : null; };
  for (const fid of p.childOf) {
    const f = ed.family(fid);
    if (!f) continue;
    const parents = [f.husband, f.wife].map(person).filter(Boolean);
    out.push({ family: fid, role: 'child', label: parents.length ? `child of ${parents.map((x) => x.name).join(' and ')}` : 'child in a family with no parents', people: parents });
  }
  for (const fid of p.spouseIn) {
    const f = ed.family(fid);
    if (!f) continue;
    const role = f.husband === p.id ? 'husband' : 'wife';
    const partner = person(role === 'husband' ? f.wife : f.husband);
    const kids = f.children.length;
    out.push({ family: fid, role, label: `${partner ? `partner of ${partner.name}` : 'parent, no partner recorded'}${kids ? ` (${kids} ${kids === 1 ? 'child' : 'children'})` : ''}`, people: partner ? [partner] : [] });
  }
  return out;
}

export function createPeopleApi({ svc, json, readJson, actorName = (a) => a }) {
  const { db } = svc;

  /** Make the change, then let the photo caches go (the tree rebuilds on its next read). */
  function change(who, fn) {
    const out = changeTree(db, who.actor, fn);
    svc.invalidate();
    return out;
  }

  const spouseRoles = (aId, aSex, bId, bSex) => {
    // husband/wife as GEDCOM has them; when both or neither are known as men, the first goes first
    if (aSex === 'F' || (aSex !== 'M' && bSex === 'M')) return { husband: bId, wife: aId };
    return { husband: aId, wife: bId };
  };

  function newFamily(ed, members) {
    const fid = newId('PF-');
    ed.putFamily({ id: fid, events: [] }, { created: true });
    for (const role of ['husband', 'wife']) if (members[role]) ed.link(fid, members[role], role);
    for (const c of members.children || []) ed.link(fid, c, 'child');
    return fid;
  }

  /** Everyone above `id` (dir 'up': parents, their parents …) or below it ('down': children …). */
  function kin(ed, id, dir) {
    const seen = new Set(), todo = [id];
    while (todo.length) {
      const p = ed.person(todo.pop());
      if (!p) continue;
      for (const fid of dir === 'up' ? p.childOf : p.spouseIn) {
        const f = ed.family(fid);
        if (!f) continue;
        for (const x of dir === 'up' ? [f.husband, f.wife] : f.children) if (x && !seen.has(x)) { seen.add(x); todo.push(x); }
      }
    }
    return seen;
  }

  /** Link `pid` (sex `sex`) to `to` as `as`. Returns { family }. */
  function link(ed, { to, as, family = null }, pid, sex) {
    const anchor = ed.person(to);
    if (!anchor) throw bad('That person is not in the tree.', 404);
    if (pid === to) throw bad('A person cannot be their own relative.');
    // someone already in the tree must not end up as their own ancestor
    const linked = ed.person(pid);
    if (linked && (linked.childOf.length || linked.spouseIn.length)) {
      if (as === 'parent' && kin(ed, to, 'down').has(pid)) throw bad(`${nameOf(linked)} is a descendant of ${nameOf(anchor)}, so cannot also be a parent.`);
      if ((as === 'child' || as === 'sibling') && kin(ed, to, 'up').has(pid)) throw bad(`${nameOf(linked)} is an ancestor of ${nameOf(anchor)}, so cannot also be a ${as}.`);
    }
    const addChild = (fid, child) => {
      const f = ed.family(fid);
      if (!f) throw bad('That family is not in the tree.', 404);
      if (f.children.includes(child)) throw bad('That person is already a child in this family.');
      if ([f.husband, f.wife].includes(child)) throw bad('A parent cannot also be a child in the same family.');
      ed.link(fid, child, 'child');
    };
    const slotFor = (s, f) => (s === 'M' ? ['husband'] : s === 'F' ? ['wife'] : ['husband', 'wife']).find((r) => !f[r]) || null;

    if (as === 'child') {
      if (family && !anchor.spouseIn.includes(family)) throw bad('Pick one of this person\'s own families.');
      const fid = family || anchor.spouseIn.find((id) => { const f = ed.family(id); return f && !(f.husband && f.wife); });
      if (fid) { addChild(fid, pid); return { family: fid }; }
      return { family: newFamily(ed, { ...spouseRoles(to, anchor.sex, null, null), children: [pid] }) };
    }
    if (as === 'parent') {
      if (family && !anchor.childOf.includes(family)) throw bad('Pick one of the families this person is a child in.');
      for (const fid of family ? [family] : anchor.childOf) {
        const f = ed.family(fid);
        if (!f) continue;
        if ([f.husband, f.wife].includes(pid)) throw bad('That person is already a parent here.');
        if (f.children.includes(pid)) throw bad('That person is a child in this family, so cannot also be a parent in it.');
        const slot = slotFor(sex, f);
        if (slot) { ed.link(fid, pid, slot); return { family: fid }; }
      }
      if (family) throw bad('That family has no free place for this parent.');
      if (anchor.childOf.length) throw bad(`${nameOf(anchor)} already has two parents${sex === 'U' ? '' : ` (or a ${sex === 'M' ? 'father' : 'mother'})`} in the tree.`);
      return { family: newFamily(ed, { [sex === 'F' ? 'wife' : 'husband']: pid, children: [to] }) };
    }
    if (as === 'partner') {
      for (const fid of anchor.spouseIn) { const f = ed.family(fid); if (f && [f.husband, f.wife].includes(pid)) throw bad('They are already partners in the tree.'); }
      // a family where the anchor is the only parent gets the partner; otherwise a new family
      const open = anchor.spouseIn.map((id) => ed.family(id)).find((f) => f && !(f.husband && f.wife) && slotFor(sex, f));
      if (open) { ed.link(open.id, pid, slotFor(sex, open)); return { family: open.id }; }
      return { family: newFamily(ed, spouseRoles(to, anchor.sex, pid, sex)) };
    }
    if (as === 'sibling') {
      const fid = family || anchor.childOf[0];
      if (!fid) throw bad(`Add a parent of ${nameOf(anchor)} first; siblings are added as children of the parents.`);
      if (!anchor.childOf.includes(fid)) throw bad('Pick one of the families this person is a child in.');
      addChild(fid, pid);
      return { family: fid };
    }
    throw bad(`The relation must be ${RELATIONS.join(', ')}.`);
  }

  /** Who may remove a person: an admin, or the contributor who added them. */
  const mayDelete = (p, who) => atLeast(who.role, 'admin') || (p.addedBy && db.raw.prepare('SELECT created_by FROM tree_people WHERE id = ?').get(p.id)?.created_by === who.actor);

  return async function handle(req, res, seg, who) {
    const m = req.method;
    const [, id, sub, fam, role] = seg;
    if (!isStored(db)) return json(res, 409, { error: 'People can be changed on the site once the tree is kept in the database: run "familykeeper tree store".' });

    if (m === 'GET' && id && sub === 'history') {
      const rows = db.auditQuery({ entity: 'person', entityId: id, limit: 200 });
      return json(res, 200, { history: rows.map((r) => ({ ...r, actorName: actorName(r.actor) })) });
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
        const p = ed.person(id);
        if (!p) throw bad('No such person.', 404);
        const cur = fieldsOf(p);
        const { changes } = diffFields(cur, fields || {});
        if (!Object.keys(changes).length) return { unchanged: true };
        const after = (k) => (k in changes ? changes[k].to : cur[k]);
        if (!after('given') && !after('surname')) throw bad('A person needs a name: a given name or a surname.');
        applyFields(p, changes, { livingCutoff: livingCutoff(db) });
        ed.putPerson(p);
        ed.audit('person.update', 'person', id, { name: nameOf(p), changes });
        return { id, changes };
      });
      return json(res, 200, r);
    }

    if (m === 'POST' && !id) {
      const body = await readJson(req);
      const relation = body.relation || null;
      if (relation && !RELATIONS.includes(relation.as)) throw bad(`The relation must be ${RELATIONS.join(', ')}.`);
      const r = change(who, (ed) => {
        if (body.existing) {
          if (!relation) throw bad('Say how they are related.');
          const p = ed.person(body.existing);
          if (!p) throw bad('That person is not in the tree.', 404);
          const l = link(ed, relation, p.id, p.sex);
          const to = ed.person(relation.to);
          ed.audit('person.link', 'person', p.id, { name: nameOf(p), linked: `${relation.as} of ${nameOf(to)}`, relation: { ...relation, family: l.family } });
          return { id: p.id, family: l.family };
        }
        const { changes } = diffFields(fieldsOf(blankPerson('x')), body.fields || {});
        if (!changes.given?.to && !changes.surname?.to) throw bad('Give at least a first name or a surname.');
        const p = applyFields(blankPerson(newId('P-')), changes, { livingCutoff: livingCutoff(db) });
        ed.putPerson(p, { created: true });
        const detail = { name: nameOf(p), fields: changes };
        if (relation) {
          const l = link(ed, relation, p.id, p.sex);
          Object.assign(detail, { relation: { ...relation, family: l.family }, linked: `${relation.as} of ${nameOf(ed.person(relation.to))}` });
        }
        ed.audit('person.add', 'person', p.id, detail);
        return { id: p.id };
      });
      return json(res, 200, r);
    }

    if (m === 'DELETE' && id && sub === 'links' && fam && role) {
      if (!ROLES.includes(role)) throw bad('The role must be husband, wife or child.');
      const r = change(who, (ed) => {
        const p = ed.person(id);
        const f = ed.family(fam);
        if (!p || !f) throw bad('No such person or family.', 404);
        const others = linksOf(ed, p).find((l) => l.family === fam && l.role === role);
        if (!others) throw bad('That link is not in the tree.', 404);
        ed.unlink(fam, id, role);
        const gone = ed.dropIfEmpty(fam);
        ed.audit('person.unlink', 'person', id, { name: nameOf(p), unlinked: others.label, family: fam, role, members: { husband: f.husband, wife: f.wife, children: f.children }, familyRemoved: gone });
        return { id, familyRemoved: gone };
      });
      return json(res, 200, r);
    }

    if (m === 'DELETE' && id && !sub) {
      const r = change(who, (ed) => {
        const p = ed.person(id);
        if (!p) throw bad('No such person.', 404);
        if (!mayDelete(p, who)) throw bad('Only an admin, or whoever added this person, can remove them.', 403);
        const families = [...p.childOf, ...p.spouseIn];
        // what was removed, so it can be put back by hand from the log
        const snapshot = { ...p, links: linksOf(ed, p) };
        ed.deletePerson(id);
        const removedFamilies = families.filter((fid) => ed.dropIfEmpty(fid));
        ed.audit('person.delete', 'person', id, { name: nameOf(p), person: snapshot, removedFamilies });
        return { id, removedFamilies };
      });
      return json(res, 200, r);
    }

    return null;
  };
}
