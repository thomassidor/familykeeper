// /api/people/…: adding people, changing their details and their family links on the site
// (contributors and admins). The tree is kept in the database (core/tree-store.mjs); every request
// changes rows in one transaction and writes one audit row that says what changed on whom, with the
// values before and after.
//
//   GET    /api/people/:id                       the edit form's fields, the person's family links
//   PUT    /api/people/:id          {fields?, events?, eventsBase?, sources?, sourcesBase?, families?, parentKinds?}   change details, all in one change
//   POST   /api/people              {fields, relation: {to, as, family?, kind?}, finding?}   add someone, as a relative
//          finding: the research finding that names them, which then says they are in the tree
//          {existing, relation}                  link someone already in the tree as a relative
//          as: parent | partner | child | sibling
//   DELETE /api/people/:id/links/:family/:role   take the person out of a family (role: husband, wife, child)
//   DELETE /api/people/:id                       remove a person: an admin, or a contributor who added them
//   GET    /api/people/:id/history               the audit rows about this person
//   GET    /api/people/:id/entry?type&date&place&value&family   where one entry of their life events comes from (core/event-origin.mjs)
//   DELETE /api/people/:id/entry?…               takes that entry away

import { changeTree, readTree, isStored } from '../core/tree-store.mjs';
import { fieldsOf, FIELD_LABEL, dateInput } from '../core/person-fields.mjs';
import { livingCutoff } from '../core/research/policy.mjs';
import { relativeInTree } from '../core/research/orchestrator.mjs';
import { RELATIONS, FAMILY_EVENTS, PARENT_KINDS, bad, nameOf, linksOf, updatePerson, addPerson, linkPerson, unlinkPerson, deletePerson, setFamilyEvent, setParentKinds } from '../core/tree-edit.mjs';
import { entryOrigin, removeEntry } from '../core/event-origin.mjs';
import { atLeast } from './auth.mjs';
import { revertable, undoneBy } from '../core/revert.mjs';
import { shownDetail } from '../core/merge-people.mjs';
import { editableEvents, eventsBase, editableSources, sourcesBase, setEvents, setSources, PERSON_EVENT_TYPES } from '../core/person-events.mjs';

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

  return async function handle(req, res, seg, who, query = new URLSearchParams()) {
    const m = req.method;
    const [, id, sub, fam, role] = seg;
    if (!isStored(db)) return json(res, 409, { error: 'People can be changed on the site once the tree is kept in the database: run "familykeeper tree store".' });

    if (m === 'GET' && id && sub === 'history') {
      // their own changes, and the relatives and marriages added to them (filed under the relative or the family)
      const rows = db.auditAboutPerson(id, { limit: 200 });
      const undone = undoneBy(db, rows.map((r) => r.id));
      return json(res, 200, { history: rows.map((r) => ({ ...shownDetail(r), actorName: actorName(r.actor), canUndo: revertable(db, r, who, undone).ok, undoneBy: undone.get(r.id) || null })) });
    }
    if (id && sub === 'entry' && !fam && (m === 'GET' || m === 'DELETE')) {
      const q = Object.fromEntries(['type', 'date', 'place', 'value', 'family'].map((k) => [k, query.get(k) || '']));
      if (m === 'DELETE') return json(res, 200, change(who, (ed) => removeEntry(ed, id, q)));
      const o = readTree(db, (ed) => entryOrigin(db, ed, id, q));
      if (!o) return json(res, 404, { error: 'This entry is not there any more, or it was changed meanwhile. Open the page again.' });
      return json(res, 200, { ...o, byName: o.by ? actorName(o.by) : null, changed: o.changed && { at: o.changed.at, byName: actorName(o.changed.by) } });
    }
    if (m === 'GET' && id && !sub) {
      const out = readTree(db, (ed) => {
        const p = ed.person(id);
        if (!p) return null;
        // the families the person is a partner in, with their marriage, engagement and divorce
        const families = p.spouseIn.map((fid) => ed.family(fid)).filter(Boolean).map((f) => {
          const other = ed.person(f.husband === id ? f.wife : f.husband);
          const ev = (t) => { const e = (f.events || []).find((x) => x?.type === t); return { date: dateInput(e?.date), place: e?.placeLabel || e?.place || '', there: Boolean(e) }; };
          return { id: f.id, partner: other ? nameOf(other) : null, events: Object.fromEntries(FAMILY_EVENTS.map((t) => [t, ev(t)])) };
        });
        return { id, fields: fieldsOf(p), added: p.addedBy || null, edited: p.edited || null, links: linksOf(ed, p), canDelete: Boolean(mayDelete(p, who)), labels: FIELD_LABEL,
          parentFamilies: p.childOf.map((fid) => ed.family(fid)).filter(Boolean).map((f) => ({ id: f.id, kind: p.parentKinds?.[f.id] || 'birth', parents: [f.husband, f.wife].filter(Boolean).map((x) => nameOf(ed.person(x))) })),
          parentKinds: PARENT_KINDS,
          events: editableEvents(p), eventsBase: eventsBase(p), eventTypes: PERSON_EVENT_TYPES, sources: editableSources(p), sourcesBase: sourcesBase(p), families };
      });
      return out ? json(res, 200, out) : json(res, 404, { error: 'No such person.' });
    }

    if (m === 'PUT' && id && !sub) {
      // the details, the life events, the sources and the marriages, in one change
      const body = await readJson(req);
      const r = change(who, (ed) => {
        const parts = [];
        if (body.fields) parts.push(updatePerson(ed, id, body.fields, { livingCutoff: livingCutoff(db), base: body.fieldsBase || null }));
        if (body.events) parts.push(setEvents(ed, id, body.events, { base: body.eventsBase || null }));
        if (body.sources) parts.push(setSources(ed, id, body.sources, { base: body.sourcesBase || null }));
        if (body.parentKinds) parts.push(setParentKinds(ed, id, body.parentKinds, { base: body.parentKindsBase || null }));
        for (const [fid, evs] of Object.entries(body.families || {})) {
          if (!ed.person(id)?.spouseIn.includes(fid)) throw bad('That family is not one of this person\'s.');
          for (const [type, e] of Object.entries(evs || {})) {
            if (!FAMILY_EVENTS.includes(type)) throw bad(`A family event is one of ${FAMILY_EVENTS.join(', ')}.`);
            parts.push(setFamilyEvent(ed, fid, type, { date: String(e?.date ?? ''), place: String(e?.place ?? '') }, { base: body.familiesBase?.[fid]?.[type] || null }));
          }
        }
        // changes: what the details part changed (field -> { from, to }), as before life events were here
        return parts.every((x) => x.unchanged) ? { unchanged: true } : { id, changes: (body.fields && !parts[0].unchanged && parts[0].changes) || {}, changed: parts.filter((x) => !x.unchanged).length };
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
      // the person is added by now: a finding that cannot be marked does not undo that, they stay on the list
      if (body.finding) { try { if (relativeInTree(db, body.finding, body.existing || r.id, who.actor)) svc.invalidate(); } catch (e) { console.warn(`the finding ${String(body.finding).slice(0, 80)} was not marked: ${e.message}`); } }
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
