// What people in the family did in the great events of their time, or what these did to them: a soldier, somebody in the
// resistance, a prisoner, a refugee, an emigrant. Having lived then is no role (livedThen lists those apart).
//
// Roles have a table of their own and are not in the tree the site hands out: everybody who signs in gets the whole
// tree, and some roles are for the owner's eyes only (`hidden`) until they decide otherwise. A role that may hurt
// (HARD) and any role of somebody who may be living starts hidden.
//
//   roleEvents(db)                     the events a role can be in: those of the history packs that have an id
//   rolesFor(db, { admin })            the roles that hold, as somebody may see them
//   suggestedRoles(db, { admin })      those that wait for a yes or a no
//   addRole / changeRole / removeRole / decideRole
//
// basis: 'record' (something written at the time, or an archive, says so) or 'told' (the family tells it).

import { allRoleEvents } from './site-config.mjs';
import { policy, personBlocked } from './research/policy.mjs';
import { parseDate } from './person-fields.mjs';
import { bad, nameOf } from './tree-edit.mjs';

export const ROLE_KINDS = ['soldier', 'resistance', 'prisoner', 'refugee', 'emigrant', 'helper', 'killed', 'affected', 'other', 'camp', 'collaboration', 'convicted', 'violence'];
export const HARD = new Set(['camp', 'collaboration', 'convicted', 'violence']);
const LIMIT = { what: 300, place: 200, date: 100, why: 1000 };
const now = () => new Date().toISOString();
const P = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

export const roleEvents = (db) => {
  const used = db.raw.prepare("SELECT DISTINCT event FROM person_roles WHERE state != 'dismissed'").all().map((r) => r.event);
  return allRoleEvents(db, used);
};

/** A role's date: as the edit form takes one, or a span of years ("1943–1945", "from 1943 to 1945"). */
export function roleDate(s) {
  const m = /^(?:from\s+|fra\s+)?(\d{4})\s*(?:-|–|to|til)\s*(\d{4})$/i.exec(String(s ?? '').trim());
  if (!m) return parseDate(s);
  const [a, b] = [m[1], m[2]].map((y) => parseDate(y).year);
  if (b < a) throw new Error(`"${s}": it ends before it begins`);
  return a === b ? parseDate(m[1]) : { raw: `FROM ${a} TO ${b}`, year: a, iso: String(a), qualifier: 'between', to: b };
}
const view = (r) => ({ id: r.id, person: r.person_id, event: r.event, role: r.role, what: r.what || '', date: P(r.date, null), place: r.place || '', basis: r.basis,
  sources: P(r.sources, []), hidden: Boolean(r.hidden), state: r.state, ...(r.why ? { why: r.why } : {}), by: r.by });
export const getRole = (db, id) => { const r = db.raw.prepare('SELECT * FROM person_roles WHERE id = ?').get(Number(id)); return r ? view(r) : null; };
const list = (db, state, admin) => db.raw.prepare(`SELECT * FROM person_roles WHERE state = ?${admin ? '' : ' AND hidden = 0'} ORDER BY id`).all(state).map(view);

/** `tree`: { people, merged }: a role follows its person into the one they were merged with, and is left out when they are gone. */
function placed(roles, tree) {
  if (!tree) return roles;
  const alias = (id) => { for (let i = 0; i < 50 && !tree.people[id] && tree.merged?.[id]; i++) id = tree.merged[id]; return id; };
  return roles.map((r) => ({ ...r, person: alias(r.person) })).filter((r) => tree.people[r.person]);
}
export const rolesFor = (db, { admin = false, tree = null } = {}) => placed(list(db, 'confirmed', admin), tree);
export const suggestedRoles = (db, { admin = false, tree = null } = {}) => placed(list(db, 'suggested', admin), tree);

/** Whether a role starts for the owner's eyes only: null, or why. */
export function startsHidden(db, tree, person, role) {
  if (HARD.has(role)) return 'hard';
  return personBlocked(policy(db), person, tree) ? 'living' : null;
}

function cleanSources(v) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 10) throw bad('A role has at most 10 sources.');
  return v.map((s) => {
    const o = {};
    for (const k of ['title', 'url', 'finding', 'quote']) { const x = String(s?.[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, k === 'url' ? 1000 : 400); if (x) o[k] = x; }
    if (o.url && !/^https?:\/\/\S+$/i.test(o.url)) throw bad(`"${o.url}" is not a web address (it should start with https://).`);
    return o;
  }).filter((o) => Object.keys(o).length);
}
function clean(db, v) {
  const text = (k) => { const s = String(v[k] ?? '').replace(/\s+/g, ' ').trim(); if (s.length > LIMIT[k]) throw bad(`That text can be at most ${LIMIT[k]} characters.`); return s; };
  if (!ROLE_KINDS.includes(v.role)) throw bad('Choose what they were.');
  if (!roleEvents(db).some((e) => e.id === v.event)) throw bad('Choose an event.');
  if (!['record', 'told'].includes(v.basis)) throw bad('Say whether a record or the family tells it.');
  const what = text('what'), place = text('place'), when = text('date'), sources = cleanSources(v.sources);
  if (v.role === 'other' && !what) throw bad('Say what they did.');
  if (v.basis === 'record' && !sources.length) throw bad('Say which record: a role from a record needs its source.');
  let date = null;
  if (when) { try { date = roleDate(when); } catch (e) { throw bad(e.message); } }
  return { event: v.event, role: v.role, what, place, date, basis: v.basis, sources };
}

/** v: { event, role, what, date (as the edit form takes it), place, basis, sources }. An admin may show it at once with hidden: false. Returns the role. */
export function addRole(db, tree, personId, v, { actor, admin = false, suggested = false, why = null } = {}) {
  const person = tree.people[personId];
  if (!person) throw bad('No such person.', 404);
  const c = clean(db, v), starts = startsHidden(db, tree, person, c.role);
  const hidden = admin && !suggested && typeof v.hidden === 'boolean' ? v.hidden : Boolean(starts);
  const at = now();
  const id = Number(db.raw.prepare(`INSERT INTO person_roles (person_id, event, role, what, date, place, basis, sources, hidden, state, why, by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(personId, c.event, c.role, c.what || null, c.date ? JSON.stringify(c.date) : null, c.place || null, c.basis,
    JSON.stringify(c.sources), hidden ? 1 : 0, suggested ? 'suggested' : 'confirmed', why ? String(why).slice(0, LIMIT.why) : null, actor, at, at).lastInsertRowid);
  if (!suggested) log(db, 'role.add', actor, getRole(db, id), person, { before: null, after: rowOf(db, id) });
  return getRole(db, id);
}
const rowOf = (db, id) => { const r = db.raw.prepare('SELECT * FROM person_roles WHERE id = ?').get(Number(id)); return r ? { ...r } : null; };
/**
 * The change log says that a hidden role changed, not what it is. extra: { before, after }, the whole rows, for an undo only:
 * shownDetail (core/merge-people.mjs) keeps them from the site.
 */
function log(db, action, actor, r, person, extra = {}) {
  db.audit(actor, action, 'person', r.person, { name: person ? nameOf(person) : r.person, role: r.id, ...(r.hidden ? { hidden: true } : { event: r.event, kind: r.role, ...(r.what ? { what: r.what } : {}) }), ...extra });
}
const mine = (db, id, admin) => { const r = getRole(db, id); if (!r || r.state === 'dismissed' || (r.hidden && !admin)) throw bad('There is no such role.', 404); return r; };

export function changeRole(db, tree, id, v, { actor, admin = false }) {
  const r = mine(db, id, admin), person = placed([r], tree)[0] ? tree.people[placed([r], tree)[0].person] : null;
  const c = clean(db, v);
  // somebody who is no admin cannot turn a role into a hard one that all can see
  const before = rowOf(db, r.id), hidden = admin && typeof v.hidden === 'boolean' ? v.hidden : r.hidden || (c.role !== r.role && HARD.has(c.role));
  db.raw.prepare('UPDATE person_roles SET event = ?, role = ?, what = ?, date = ?, place = ?, basis = ?, sources = ?, hidden = ?, updated_at = ? WHERE id = ?')
    .run(c.event, c.role, c.what || null, c.date ? JSON.stringify(c.date) : null, c.place || null, c.basis, JSON.stringify(c.sources), hidden ? 1 : 0, now(), r.id);
  log(db, 'role.update', actor, getRole(db, r.id), person, { before, after: rowOf(db, r.id) });
  return getRole(db, r.id);
}
export function removeRole(db, tree, id, { actor, admin = false }) {
  const r = mine(db, id, admin), before = rowOf(db, r.id);
  db.raw.prepare('DELETE FROM person_roles WHERE id = ?').run(r.id);
  log(db, 'role.remove', actor, r, tree?.people[r.person], { before, after: null });
  return r;
}
/** Yes or no to a suggested role; a no is remembered, so it is not suggested again. show: an admin lets the family see a hidden one. */
export function decideRole(db, tree, id, { yes, show = null, actor, admin = false }) {
  const r = mine(db, id, admin);
  if (r.state !== 'suggested') throw bad('Somebody answered this meanwhile.', 409);
  const before = rowOf(db, r.id), hidden = admin && typeof show === 'boolean' ? !show : r.hidden;
  db.raw.prepare('UPDATE person_roles SET state = ?, hidden = ?, updated_at = ? WHERE id = ?').run(yes ? 'confirmed' : 'dismissed', hidden ? 1 : 0, now(), r.id);
  const after = getRole(db, r.id);
  log(db, yes ? 'role.add' : 'role.dismiss', actor, after, tree?.people[r.person], { before, after: rowOf(db, r.id) });
  return after;
}
/** Undo a logged change of a role (core/revert.mjs): the row becomes what it was, unless it changed again since. */
export function undoRole(db, row, actor, opts, lines) {
  const d = row.detail || {}, id = Number(d.role), cur = rowOf(db, id), same = (r) => JSON.stringify(r && { ...r, updated_at: null });
  if (same(cur) !== same(d.after)) throw bad('That role was changed again after this change. Undo the later change first.', 409);
  if (cur) db.raw.prepare('DELETE FROM person_roles WHERE id = ?').run(id);
  if (d.before) {
    const b = { ...d.before, updated_at: now() }, cols = Object.keys(b);
    db.raw.prepare(`INSERT INTO person_roles (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => b[c]));
  }
  const action = !d.before ? 'role.remove' : d.before.state === 'confirmed' && d.after?.state !== 'confirmed' ? 'role.add' : 'role.update';
  log(db, action, actor, view(d.before || cur), { name: { full: d.name } }, { before: cur, after: rowOf(db, id), ...opts });
  lines.push(!d.before ? 'took the role away again' : 'the role is back as it was');
}
/**
 * Whether a suggested role is there already, or was answered with no. Somebody can have two roles of a kind in an event (a
 * spy, later in a militia): a second one is new when it rests on a finding that none of the others does and says something
 * else. A no to that kind of role counts for all of them, and beside a role without a finding nobody can tell.
 */
export function hasRole(db, person, { event, role, finding, what }) {
  const plain = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return db.raw.prepare('SELECT * FROM person_roles WHERE person_id = ? AND event = ? AND role = ?').all(person, event, role).map(view).some((r) => {
    const from = r.sources.map((s) => s.finding).filter(Boolean);
    return r.state === 'dismissed' || !finding || !plain(what) || !from.length || from.includes(finding) || plain(r.what) === plain(what);
  });
}
