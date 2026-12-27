// Changing people and families in the tree kept in the database: the one place that does it, for
// the site (server/people.mjs), the command line (familykeeper person …) and an approved tree fix
// from the research queue (core/research/orchestrator.mjs). Every function works on an editor from
// changeTree (core/tree-store.mjs) and writes its own audit row, so a change made anywhere reads the
// same in the log.
//
//   updatePerson(ed, id, fields, opts)      change a person's details (the edit form's fields)
//   addPerson(ed, fields, relation, opts)   add someone, optionally as a relative of someone in the tree
//   linkPerson(ed, id, relation)            link someone already in the tree as a relative
//   setFamilyEvent(ed, familyId, type, e)   set the date and/or place of a family event (a marriage)
//   applyChange(ed, personId, change, opts) a tree fix: { fields, spouse, marriage, relative } on one person
//   relativeLike(get, p, as, who)           the parent or child of theirs that `who` seems to be already
//   changeFromPairs(pairs)                  key=value words (the command line) as a change
//   describeChange(change)                  one line that says what a change does
//   linksOf(ed, p)                          the person's family links as the edit form lists them

import crypto from 'node:crypto';
import { fieldsOf, diffFields, applyFields, partsOf, putBack, sameField, dateInput, setEvent, parseDate, FIELD_LABEL } from './person-fields.mjs';
import { fold, shortTitle } from './text.mjs';

export const RELATIONS = ['parent', 'partner', 'child', 'sibling'];
/** What a tree fix can add someone as; a partner is its spouse. */
export const RELATIVE_AS = ['parent', 'child'];
export const FAMILY_EVENTS = ['marriage', 'divorce', 'engagement'];
/** How a child belongs to a family (person.parentKinds[familyId]; none means by birth). */
export const PARENT_KINDS = ['birth', 'adopted', 'step', 'foster'];

export const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const newId = (prefix) => `${prefix}${crypto.randomBytes(5).toString('hex')}`;
/** What every audit row of a change may add: why it was made, and which logged change it undoes. */
const because = ({ why = null, reverts = null } = {}) => ({ ...(why ? { why } : {}), ...(reverts ? { reverts } : {}) });
export const nameOf = (p) => (p ? (p.name?.full || [p.name?.given, p.name?.surname].filter(Boolean).join(' ') || p.id) : null);

const blankPerson = (id) => ({
  id, name: {}, otherNames: [], sex: 'U', isDeceased: false, probablyLiving: true, events: [], about: null,
  attributes: {}, notes: [], contact: {}, sources: [], links: [], media: [], childOf: [], spouseIn: [],
});

/** The person's family links as the edit form lists them: { family, role, label, people[] }. */
export function linksOf(ed, p) {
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
function link(ed, relation, pid, sex) {
  const r = linkFamily(ed, relation, pid, sex);
  // adopted, step or foster: the child's link to that family says so
  const kind = relation.kind || 'birth';
  if (!PARENT_KINDS.includes(kind)) throw bad(`The kind of parents is one of ${PARENT_KINDS.join(', ')}.`);
  const child = ['child', 'sibling'].includes(relation.as) ? pid : relation.as === 'parent' ? relation.to : null;
  if (child && kind !== 'birth') {
    const c = ed.person(child);
    c.parentKinds = { ...(c.parentKinds || {}), [r.family]: kind };
    ed.putPerson(c);
  }
  return r;
}

function linkFamily(ed, { to, as, family = null }, pid, sex) {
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
    // family 'new': the other parent is not in the tree, or not known
    if (family === 'new') return { family: newFamily(ed, { ...spouseRoles(to, anchor.sex, null, null), children: [pid] }) };
    if (family && !anchor.spouseIn.includes(family)) throw bad('Pick one of this person\'s own families.');
    const fid = family || anchor.spouseIn.find((id) => { const f = ed.family(id); return f && !(f.husband && f.wife); });
    if (fid) { addChild(fid, pid); return { family: fid }; }
    return { family: newFamily(ed, { ...spouseRoles(to, anchor.sex, null, null), children: [pid] }) };
  }
  if (as === 'parent') {
    // family 'new': other parents (adoptive, step, foster) beside the ones already there
    if (family === 'new') return { family: newFamily(ed, { [sex === 'F' ? 'wife' : 'husband']: pid, children: [to] }) };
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
    // family 'new': a family of their own; a family id: join that family of the anchor's (as the
    // other parent of its children); otherwise a family where the anchor is the only parent gets the
    // partner, or else a new family
    if (family === 'new') return { family: newFamily(ed, spouseRoles(to, anchor.sex, pid, sex)) };
    if (family) {
      const f = anchor.spouseIn.includes(family) ? ed.family(family) : null;
      if (!f) throw bad(`${family} is not one of ${nameOf(anchor)}'s families.`);
      const slot = !(f.husband && f.wife) && slotFor(sex, f);
      if (!slot) throw bad(`${family} has no free place for a partner.`);
      ed.link(f.id, pid, slot);
      return { family: f.id };
    }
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

/**
 * Change a person's details. `fields` holds only the fields to change (the edit form's names,
 * core/person-fields.mjs). Returns { id, changes } or { id, unchanged: true }.
 * opts: { livingCutoff, why } (why goes into the audit row).
 */
/**
 * Change a person's fields. base: what the form showed of them; when somebody else changed one of these fields meanwhile,
 * refused (409). undo: { changes, was } of an earlier change (partsOf), put back exactly instead of `fields`.
 */
export function updatePerson(ed, id, fields, { livingCutoff = 1926, why = null, reverts = null, base = null, undo = null } = {}) {
  const p = ed.person(id);
  if (!p) throw bad('No such person.', 404);
  const cur = fieldsOf(p);
  if (base && Object.keys(fields || {}).some((k) => k in base && !sameField(k, base[k], cur[k]) && !sameField(k, fields[k], cur[k]))) throw bad('Someone changed these details meanwhile. Close the form and open it again.', 409);
  if (undo) {
    const was = partsOf(p, undo.changes);
    putBack(p, undo.changes, undo.was);
    if (JSON.stringify(was) === JSON.stringify(partsOf(p, undo.changes))) return { id, unchanged: true };
    ed.putPerson(p);
    const now = fieldsOf(ed.person(id)), changes = Object.fromEntries(Object.keys(undo.changes).filter((k) => k in cur).map((k) => [k, { from: cur[k], to: now[k] }]));
    ed.audit('person.update', 'person', id, { name: nameOf(p), changes, was, ...because({ why, reverts }) });
    return { id, changes };
  }
  const { changes } = diffFields(cur, fields || {});
  if (!Object.keys(changes).length) return { id, unchanged: true };
  const was = partsOf(p, changes);
  const after = (k) => (k in changes ? changes[k].to : cur[k]);
  if (!after('given') && !after('surname')) throw bad('A person needs a name: a given name or a surname.');
  applyFields(p, changes, { livingCutoff });
  ed.putPerson(p);
  ed.audit('person.update', 'person', id, { name: nameOf(p), changes, was, ...because({ why, reverts }) });
  return { id, changes };
}

/** Add a new person, optionally as a relative ({ to, as, family? }). Returns { id, family? }. */
export function addPerson(ed, fields, relation = null, { livingCutoff = 1926, why = null, reverts = null } = {}) {
  if (relation && !RELATIONS.includes(relation.as)) throw bad(`The relation must be ${RELATIONS.join(', ')}.`);
  const { changes } = diffFields(fieldsOf(blankPerson('x')), fields || {});
  if (!changes.given?.to && !changes.surname?.to) throw bad('Give at least a first name or a surname.');
  const p = applyFields(blankPerson(newId('P-')), changes, { livingCutoff });
  ed.putPerson(p, { created: true });
  const detail = { name: nameOf(p), fields: changes, ...because({ why, reverts }) };
  let family;
  if (relation) {
    family = link(ed, relation, p.id, p.sex).family;
    Object.assign(detail, { relation: { ...relation, family }, linked: `${relation.as} of ${nameOf(ed.person(relation.to))}` });
  }
  ed.audit('person.add', 'person', p.id, detail);
  return { id: p.id, ...(family ? { family } : {}) };
}

/** Link someone already in the tree as a relative ({ to, as, family? }). Returns { id, family }. */
export function linkPerson(ed, id, relation, { why = null, reverts = null } = {}) {
  if (!relation) throw bad('Say how they are related.');
  if (!RELATIONS.includes(relation.as)) throw bad(`The relation must be ${RELATIONS.join(', ')}.`);
  const p = ed.person(id);
  if (!p) throw bad('That person is not in the tree.', 404);
  const l = link(ed, relation, p.id, p.sex);
  const to = ed.person(relation.to);
  ed.audit('person.link', 'person', p.id, { name: nameOf(p), linked: `${relation.as} of ${nameOf(to)}`, relation: { ...relation, family: l.family }, role: roleIn(ed, l.family, p.id), ...because({ why, reverts }) });
  return { id: p.id, family: l.family };
}

/** The role (husband, wife, child) `pid` has in `familyId`, or null. */
function roleIn(ed, familyId, pid) {
  return ed.members(familyId).find((m) => m.person_id === pid)?.role || null;
}

/**
 * Take `id` out of a family (role: husband, wife or child); a family left with one person goes.
 * Returns { id, familyRemoved }.
 */
export function unlinkPerson(ed, id, familyId, role, { why = null, reverts = null } = {}) {
  const p = ed.person(id);
  const f = ed.family(familyId);
  if (!p || !f) throw bad('No such person or family.', 404);
  const link = linksOf(ed, p).find((l) => l.family === familyId && l.role === role);
  if (!link) throw bad('That link is not in the tree.', 404);
  ed.unlink(familyId, id, role);
  const gone = ed.dropIfEmpty(familyId);
  ed.audit('person.unlink', 'person', id, { name: nameOf(p), unlinked: link.label, family: familyId, role, members: { husband: f.husband, wife: f.wife, children: f.children }, familyRemoved: gone, ...because({ why, reverts }) });
  return { id, familyRemoved: gone };
}

/**
 * Remove a person and their family links; families left with one person go. The audit row keeps the
 * whole person and their links, so it can be undone (core/revert.mjs). Returns { id, removedFamilies }.
 */
export function deletePerson(ed, id, { why = null, reverts = null } = {}) {
  const p = ed.person(id);
  if (!p) throw bad('No such person.', 404);
  const families = [...p.childOf, ...p.spouseIn];
  // the families as they were, so an undo can make again the ones that go
  const fams = Object.fromEntries(families.map((fid) => { const f = ed.family(fid); return [fid, f && { husband: f.husband, wife: f.wife, children: f.children }]; }));
  const snapshot = { ...p, links: linksOf(ed, p), families: fams };
  ed.deletePerson(id);
  const removedFamilies = families.filter((fid) => ed.dropIfEmpty(fid));
  ed.audit('person.delete', 'person', id, { name: nameOf(p), person: snapshot, removedFamilies, ...because({ why, reverts }) });
  return { id, removedFamilies };
}

/**
 * How a person is a child of each of their families: kinds { familyId: birth|adopted|step|foster }
 * (families not named keep theirs). Returns { id, changes } or { id, unchanged: true }.
 */
export function setParentKinds(ed, id, kinds, { why = null, reverts = null, exact = false, base = null } = {}) {
  const p = ed.person(id);
  if (!p) throw bad('No such person.', 404);
  const before = { ...(p.parentKinds || {}) };
  if (base && Object.entries(kinds || {}).some(([fid, k]) => fid in base && (before[fid] || 'birth') !== base[fid] && (before[fid] || 'birth') !== k)) throw bad('Someone changed these details meanwhile. Close the form and open it again.', 409);
  const next = exact ? {} : { ...before };
  for (const [fid, k] of Object.entries(kinds || {})) {
    if (!p.childOf.includes(fid)) throw bad('That family is not one this person is a child in.');
    if (!PARENT_KINDS.includes(k)) throw bad(`The kind of parents is one of ${PARENT_KINDS.join(', ')}.`);
    if (k === 'birth') delete next[fid]; else next[fid] = k;
  }
  for (const fid of Object.keys(next)) if (!p.childOf.includes(fid)) delete next[fid];
  const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  if (same(before, next)) return { id, unchanged: true };
  if (Object.keys(next).length) p.parentKinds = next; else delete p.parentKinds;
  ed.putPerson(p);
  const parentsOf = (fid) => { const f = ed.family(fid); return [f?.husband, f?.wife].filter(Boolean).map((x) => nameOf(ed.person(x))).join(' and ') || fid; };
  const changes = [...new Set([...Object.keys(before), ...Object.keys(next)])].filter((fid) => (before[fid] || 'birth') !== (next[fid] || 'birth'))
    .map((fid) => ({ family: fid, parents: parentsOf(fid), from: before[fid] || 'birth', to: next[fid] || 'birth' }));
  ed.audit('person.parents', 'person', id, { name: nameOf(p), changes, before, after: next, ...because({ why, reverts }) });
  return { id, changes };
}

const eventInput = (e) => (e ? [e.date?.raw, e.placeLabel || e.place].filter(Boolean).join(', ') : '');

/**
 * Set the date and/or place of the first `type` event of a family (e: { date?, place? }, as typed;
 * an empty string takes it away). Returns { family, changes } or { family, unchanged: true }.
 */
export function setFamilyEvent(ed, familyId, type, e, { why = null, reverts = null, event = undefined, base = null } = {}) {
  if (!FAMILY_EVENTS.includes(type)) throw bad(`A family event is one of ${FAMILY_EVENTS.join(', ')}.`);
  const f = ed.family(familyId);
  if (!f) throw bad('No such family.', 404);
  if (e.date) { try { parseDate(e.date); } catch (err) { throw bad(`The ${type} date: ${err.message}`); } }
  const before = (f.events || []).find((x) => x?.type === type) || null;
  if (base) {
    const is = { date: dateInput(before?.date), place: before?.placeLabel || before?.place || '' };
    if (['date', 'place'].some((k) => String(base[k] ?? '') !== is[k] && String(e[k] ?? '') !== is[k])) throw bad('Someone changed these details meanwhile. Close the form and open it again.', 409);
  }
  if (event !== undefined) {
    // the whole event as it was (an undo): put back exactly, or take away when it was not there
    f.events ||= [];
    const i = f.events.findIndex((x) => x?.type === type);
    if (event && i >= 0) f.events[i] = event; else if (event) f.events.push(event); else if (i >= 0) f.events.splice(i, 1);
  } else setEvent(f, type, e);
  const now = (f.events || []).find((x) => x?.type === type) || null;
  if (JSON.stringify(before) === JSON.stringify(now)) return { family: familyId, unchanged: true };
  ed.putFamily(f);
  const changes = { [type]: { from: eventInput(before), to: eventInput(now) } };
  ed.audit('family.update', 'family', familyId, { members: { husband: f.husband, wife: f.wife }, names: [f.husband, f.wife].map((x) => nameOf(x && ed.person(x))).filter(Boolean), changes, events: { type, before, after: now }, ...because({ why, reverts }) });
  return { family: familyId, changes };
}

// ---------- tree fixes: one change to one person ----------

/**
 * A change to the tree, as a tree fix carries it (a research finding's `change`) and the command
 * line writes it:
 *   { fields:   { birthDate: '1871-03-02', deathDate: '1938-10-14', given: …, … },   the person's own details
 *     spouse:   '<id of someone in the tree>' | { given, surname, sex?, birthDate?, … },   their partner
 *     marriage: { date?, place? },                                                     the couple's marriage
 *     family:   'new' | '<family id>' }   where a spouse goes: a family of their own, or that family
 *                                         of the person's, as the other parent of its children
 *     otherParent: '<name>',      with a child: the other parent as the record names them, whoever that is in the tree
 *     notParents: ['<id>', …] }   people the tree has as their parents by mistake: the link goes, everyone stays
 * Every part is optional. Throws (status 400) when a part cannot be used.
 */
export function checkChange(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw bad('A change is an object: { fields, spouse, marriage, relative, notParents }.');
  const known = ['fields', 'spouse', 'marriage', 'relative', 'notParents', 'family', 'otherParent'];
  const other = Object.keys(change).filter((k) => !known.includes(k));
  if (other.length) throw bad(`A change has only ${known.join(', ')}; not ${other.join(', ')}.`);
  const fieldNames = Object.keys(FIELD_LABEL);
  const checkFields = (o, what) => {
    if (o == null) return;
    if (typeof o !== 'object' || Array.isArray(o)) throw bad(`${what} is an object of fields.`);
    const unknown = Object.keys(o).filter((k) => !fieldNames.includes(k));
    if (unknown.length) throw bad(`${what}: unknown field ${unknown.join(', ')} (the fields are ${fieldNames.join(', ')}).`);
    diffFields({}, o); // the same checks as the edit form: lengths, dates, sex
  };
  checkFields(change.fields, 'fields');
  if (change.spouse != null && typeof change.spouse !== 'string') {
    checkFields(change.spouse, 'spouse');
    if (!change.spouse.given && !change.spouse.surname) throw bad('A new spouse needs a given name or a surname.');
  }
  if (change.relative != null) {
    const r = change.relative;
    if (typeof r !== 'object' || Array.isArray(r)) throw bad('relative is { as, person }.');
    const unknown = Object.keys(r).filter((k) => !['as', 'person'].includes(k));
    if (unknown.length) throw bad(`relative has only as and person; not ${unknown.join(', ')}.`);
    if (!RELATIVE_AS.includes(r.as)) throw bad(`relative.as is ${RELATIVE_AS.join(' or ')}: what the relative is to the person.`);
    if (typeof r.person !== 'string') {
      if (!r.person) throw bad('relative.person is the id of someone in the tree, or the fields of a new person.');
      checkFields(r.person, 'relative.person');
      if (!r.person.given && !r.person.surname) throw bad('A new relative needs a given name or a surname.');
    } else if (!r.person.trim()) throw bad('relative.person is the id of someone in the tree, or the fields of a new person.');
    if (change.spouse != null || change.marriage != null) throw bad('A parent or child is a change of its own, without a spouse or marriage.');
  }
  if (change.notParents != null) {
    const x = change.notParents;
    if (!Array.isArray(x) || !x.length || x.length > 2 || x.some((id) => typeof id !== 'string' || !id.trim()) || new Set(x).size !== x.length) throw bad('notParents is a list of one or two ids: who in the tree is not a parent of the person.');
    if (Object.keys(change).some((k) => k !== 'notParents' && change[k] != null)) throw bad('Taking parents out is a change of its own.');
  }
  if (change.marriage != null) {
    const m = change.marriage;
    if (typeof m !== 'object' || Array.isArray(m)) throw bad('marriage is { date, place }.');
    const unknown = Object.keys(m).filter((k) => !['date', 'place'].includes(k));
    if (unknown.length) throw bad(`marriage has only date and place; not ${unknown.join(', ')}.`);
    if (m.date) { try { parseDate(m.date); } catch (err) { throw bad(`The marriage date: ${err.message}`); } }
  }
  if (change.family != null) {
    if (typeof change.family !== 'string' || !change.family.trim()) throw bad('family is "new" or the id of a family of the person.');
    if (change.spouse == null && change.relative == null) throw bad('family goes with a spouse or a relative: it says which family they join.');
  }
  if (change.otherParent != null) {
    if (typeof change.otherParent !== 'string' || !change.otherParent.trim() || change.otherParent.length > 120) throw bad('otherParent is the name of the child\'s other parent, as the record writes it.');
    if (change.relative?.as !== 'child') throw bad('otherParent goes with a child: it says who the other parent is.');
  }
  if (!change.fields && change.spouse == null && change.marriage == null && change.relative == null && change.notParents == null) throw bad('The change is empty.');
  return change;
}

const lifeOf = (x) => { const life = [x.birthDate && `born ${x.birthDate}`, x.deathDate && `died ${x.deathDate}`].filter(Boolean).join(', '); return life ? ` (${life})` : ''; };
/** One line that says what a change does, for the queue and the command line. */
export function describeChange(change) {
  if (!change) return '';
  const parts = [];
  for (const [k, v] of Object.entries(change.fields || {})) parts.push(`${FIELD_LABEL[k] || k}: ${v === '' ? '(none)' : ['about', 'story'].includes(k) ? shortTitle(v, 100) : v}`);
  if (typeof change.spouse === 'string') parts.push(`spouse: ${change.spouse}`);
  else if (change.spouse) parts.push(`new spouse: ${[change.spouse.given, change.spouse.surname].filter(Boolean).join(' ')}${lifeOf(change.spouse)}`);
  if (change.relative) {
    const { as, person } = change.relative;
    parts.push(typeof person === 'string' ? `${as}: ${person}` : `new ${as}: ${[person.given, person.surname].filter(Boolean).join(' ')}${lifeOf(person)}`);
  }
  if (change.otherParent) parts.push(`the other parent is ${change.otherParent}`);
  if (change.notParents) parts.push(`not the parents: ${change.notParents.join(', ')}`);
  if (change.marriage) parts.push(`married: ${[change.marriage.date, change.marriage.place].filter(Boolean).join(', ') || '(none)'}`);
  if (change.family) parts.push(change.family === 'new' ? 'in a family of their own' : `joining family ${change.family}`);
  return parts.join('; ');
}

/**
 * The parent or child (`as`) of person p that `who` (an id, or a new person's fields) seems to be already, or null:
 * the same person, or one of the same name whose birth year, where both have one, is at most two years off.
 * get: { person(id), family(id) }, so it works on the editor and on the tree the site shows.
 */
export function relativeLike(get, p, as, who) {
  const fams = (as === 'parent' ? p.childOf : p.spouseIn) || [];
  const ids = [...new Set(fams.map((id) => get.family(id)).filter(Boolean).flatMap((f) => (as === 'parent' ? [f.husband, f.wife] : f.children || [])))].filter(Boolean);
  if (typeof who === 'string') return ids.includes(who) ? get.person(who) : null;
  return ids.map((id) => get.person(id)).filter(Boolean).find((q) => sameName(fieldsOf(q), who)) || null;
}

/** Where p is a child of one parent only, who has a family with `other`: { from: that of the one parent, to: theirs }, or null. */
function coupleOf(ed, p, other) {
  for (const from of p.childOf) {
    const f = ed.family(from), only = f && !(f.husband && f.wife) ? f.husband || f.wife : null;
    if (!only || only === other || p.parentKinds?.[from]) continue;
    const to = ed.person(only).spouseIn.find((id) => { const g = ed.family(id); return g && [g.husband, g.wife].includes(other); });
    if (to) return { from, to };
  }
  return null;
}

/** Could these two sets of fields be one person: the same surname and first given name, and birth years at most two apart? */
export function sameName(a, b) {
  const first = (x) => fold(x.given || '').split(' ')[0], year = (x) => Number(/\b(1\d{3}|20\d\d)\b/.exec(String(x.birthDate || ''))?.[1]) || null;
  if (!first(a) || first(a) !== first(b) || fold(a.surname || '') !== fold(b.surname || '')) return false;
  return !year(a) || !year(b) || Math.abs(year(a) - year(b)) <= 2;
}

/** The parts of a change that say who someone's family is; the rest are details of the person. */
export const FAMILY_PARTS = ['spouse', 'marriage', 'relative', 'notParents'];

/**
 * `ids` are not the parents of p after all: p leaves the families they are parents in, and stays the child of the other
 * parent there, if that one is right. Nobody is removed, and brothers and sisters keep their parents.
 */
function takeParentsOut(ed, p, ids, opts) {
  const lines = [], wrong = new Set(ids), parents = (fid) => { const f = ed.family(fid); return [f?.husband, f?.wife].filter(Boolean); };
  const families = p.childOf.filter((fid) => parents(fid).some((x) => wrong.has(x)));
  const none = ids.find((id) => !families.some((fid) => parents(fid).includes(id)));
  if (none) throw bad(`${nameOf(ed.person(none)) || none} is not a parent of ${nameOf(p)} in the tree.`);
  for (const fid of families) {
    const [right] = parents(fid).filter((x) => !wrong.has(x)), out = parents(fid).filter((x) => wrong.has(x)), kind = p.parentKinds?.[fid];
    const names = out.map((x) => nameOf(ed.person(x))).join(' and ');
    unlinkPerson(ed, p.id, fid, 'child', opts);
    if (right && !ed.person(p.id).childOf.some((x) => parents(x).includes(right))) linkPerson(ed, p.id, { to: right, as: 'child', family: 'new', ...(kind ? { kind } : {}) }, opts);
    lines.push(`${names} no longer ${out.length > 1 ? 'the parents' : 'a parent'} of ${nameOf(p)}`);
  }
  return lines;
}

/**
 * Make a change to one person (in the editor's transaction). The spouse is linked as a partner
 * unless they already are; the marriage goes on the couple's family (or, with no spouse given, on
 * the person's only family as a partner). A relative is added, or linked, as their parent or child.
 * Returns { person, lines[], spouse?, relative?, family? }.
 */
export function applyChange(ed, personId, change, { livingCutoff = 1926, why = null } = {}) {
  checkChange(change);
  const p = ed.person(personId);
  if (!p) throw bad(`There is no person ${personId} in the tree.`, 404);
  const lines = [];
  const opts = { livingCutoff, why };
  if (change.fields) {
    const r = updatePerson(ed, personId, change.fields, opts);
    if (!r.unchanged) lines.push(`${nameOf(ed.person(personId))}: ${Object.entries(r.changes).map(([k, c]) => `${FIELD_LABEL[k]} ${c.from === '' || c.from == null ? '(none)' : c.from} → ${c.to === '' ? '(none)' : c.to}`).join(', ')}`);
  }
  if (change.notParents) lines.push(...takeParentsOut(ed, p, change.notParents, opts));
  let spouse = null, family = null;
  // a spouse added to someone who is the only parent of children in the tree could be those children's
  // other parent or a later partner: the change has to say which (family: '<id>' or 'new')
  const where = (spouseName) => {
    if (change.family) return change.family;
    const alone = ed.person(personId).spouseIn.map((fid) => ed.family(fid)).filter((f) => f && !(f.husband && f.wife) && f.children.length);
    if (alone.length) {
      const f = alone[0], n = f.children.length;
      throw bad(`${nameOf(p)} is the only parent in family ${f.id}, with ${n} ${n === 1 ? 'child' : 'children'}. Say whether ${spouseName} is ${n === 1 ? 'its' : 'their'} other parent (family=${f.id}) or gets a family of their own (family=new).`);
    }
    return null;
  };
  if (typeof change.spouse === 'string') {
    const s = ed.person(change.spouse);
    if (!s) throw bad(`There is no person ${change.spouse} in the tree.`, 404);
    spouse = s.id;
    family = ed.person(personId).spouseIn.find((fid) => { const f = ed.family(fid); return f && [f.husband, f.wife].includes(spouse); }) || null;
    if (!family) { family = linkPerson(ed, spouse, { to: personId, as: 'partner', family: where(nameOf(s)) }, opts).family; lines.push(`${nameOf(s)} linked as partner of ${nameOf(p)}`); }
  } else if (change.spouse) {
    const r = addPerson(ed, change.spouse, { to: personId, as: 'partner', family: where([change.spouse.given, change.spouse.surname].filter(Boolean).join(' ') || 'the spouse') }, opts);
    spouse = r.id; family = r.family;
    lines.push(`added ${nameOf(ed.person(r.id))} (${r.id}) as partner of ${nameOf(p)}`);
  }
  let relative = null;
  if (change.relative) {
    const { as, person: who } = change.relative;
    const known = typeof who === 'string' ? ed.person(who) : null;
    if (typeof who === 'string' && !known) throw bad(`There is no person ${who} in the tree.`, 404);
    const name = known ? nameOf(known) : [who.given, who.surname].filter(Boolean).join(' ');
    const there = relativeLike(ed, p, as, known ? known.id : who);
    if (there) throw bad(`${nameOf(there)} is a ${as} of ${nameOf(p)} in the tree already.`);
    // a child of someone with families: the change has to say who the other parent is, as with a spouse
    const own = p.spouseIn.map((fid) => ed.family(fid)).filter(Boolean);
    if (as === 'child' && !change.family && own.length) {
      const list = own.map((f) => { const o = ed.person(f.husband === p.id ? f.wife : f.husband); return `family=${f.id} ${o ? `with ${nameOf(o)}` : 'with no other parent recorded'}`; });
      throw Object.assign(bad(`Say who the other parent of ${name} is: ${list.join(', ')}, or family=new for someone who is not in the tree.`), { asks: 'family' });
    }
    // the other parent of a child who has only one, and those two have a family together: the child joins it, so that the
    // couple does not stand in the tree twice
    const ours = known && as === 'parent' && !change.family ? coupleOf(ed, p, known.id) : null;
    if (ours) {
      unlinkPerson(ed, p.id, ours.from, 'child', opts);
      linkPerson(ed, p.id, { to: known.id, as: 'child', family: ours.to }, opts);
    }
    const relation = { to: personId, as, ...(change.family ? { family: change.family } : {}) };
    const r = ours ? { id: known.id, family: ours.to } : known ? linkPerson(ed, known.id, relation, opts) : addPerson(ed, who, relation, opts);
    relative = r.id; family = r.family;
    lines.push(known ? `${name} linked as ${as} of ${nameOf(p)}` : `added ${nameOf(ed.person(r.id))} (${r.id}) as ${as} of ${nameOf(p)}`);
  }
  if (change.marriage) {
    if (!family) {
      const own = ed.person(personId).spouseIn;
      if (own.length !== 1) throw bad(own.length ? `${nameOf(p)} has ${own.length} families as a partner: say which spouse (spouse=<id>).` : `${nameOf(p)} has no partner in the tree: give the spouse (spouse=<id>, or spouseGiven=… spouseSurname=…).`);
      family = own[0];
    }
    const r = setFamilyEvent(ed, family, 'marriage', change.marriage, opts);
    if (!r.unchanged) lines.push(`marriage: ${r.changes.marriage.from || '(none)'} → ${r.changes.marriage.to || '(none)'}`);
  }
  return { person: personId, lines, ...(spouse ? { spouse } : {}), ...(relative ? { relative } : {}), ...(family ? { family } : {}) };
}

/**
 * key=value words as a change: the person's fields by their names (birthDate=1871-03-02), the
 * marriage as marriageDate= and marriagePlace=, a spouse in the tree as spouse=<id>, a new spouse
 * as spouse + a field name (spouseGiven=Anna spouseSurname=Berg spouseBirthDate="about 1870").
 * deceased=yes|no. Throws on a word it cannot read.
 */
export function changeFromPairs(pairs) {
  const change = {};
  const fieldNames = Object.keys(FIELD_LABEL);
  const fieldKey = (k) => fieldNames.find((f) => f.toLowerCase() === k.toLowerCase()) || null;
  const value = (f, v) => (f === 'deceased' ? /^(1|yes|true|y)$/i.test(v) : f === 'sex' ? v.toUpperCase() : v);
  for (const w of pairs) {
    const i = w.indexOf('=');
    if (i < 1) throw bad(`"${w}" is not key=value (for example birthDate=1871-03-02).`);
    const k = w.slice(0, i).trim(), v = w.slice(i + 1).trim();
    const lk = k.toLowerCase();
    if (lk === 'marriagedate' || lk === 'marriageplace') (change.marriage ||= {})[lk === 'marriagedate' ? 'date' : 'place'] = v;
    else if (lk === 'spouse') change.spouse = v;
    else if (lk === 'family') change.family = v;
    else if (lk === 'notparents') change.notParents = v.split(',').map((x) => x.trim()).filter(Boolean);
    else if (lk.startsWith('spouse') && fieldKey(k.slice(6))) {
      if (typeof change.spouse === 'string') throw bad('Give either spouse=<id> or the fields of a new spouse, not both.');
      const f = fieldKey(k.slice(6));
      (change.spouse ||= {})[f] = value(f, v);
    } else if (fieldKey(k)) { const f = fieldKey(k); (change.fields ||= {})[f] = value(f, v); }
    else throw bad(`Unknown field "${k}". Person fields: ${fieldNames.join(', ')}; also marriageDate, marriagePlace, spouse=<id>, spouse<Field> for a new spouse, family=new|<family id> for where the spouse goes, notParents=<id>[,<id>] for parents who are not theirs.`);
  }
  return checkChange(change);
}
