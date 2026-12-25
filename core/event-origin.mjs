// Where one entry of somebody's life events comes from, and taking it away (server/people.mjs, "About this entry" on the
// page of a person). The change log knows what was written on the site; the rest came with the imported tree.
//
//   findEntry(ed, id, q)          q: { type, date (as written), place, value, family? } -> { event, i | family } or null
//   entryOrigin(db, ed, id, q)    { from: 'site' | 'import', by, at, changed: { by, at } | null, sources, note, partner, children }
//   removeEntry(ed, id, q)        takes it away, with a row in the change log that can be undone

import { editableEvents, setEvents } from './person-events.mjs';
import { setFamilyEvent, nameOf, bad } from './tree-edit.mjs';

const s = (x) => String(x ?? '');
const is = (e, q) => e && e.type === q.type && s(e.date?.raw) === s(q.date) && s(e.placeLabel || e.place) === s(q.place) && s(e.value) === s(q.value);

export function findEntry(ed, id, q) {
  const p = ed.person(id);
  if (!p) return null;
  if (q.family) {
    const f = p.spouseIn.includes(q.family) && ed.family(q.family), event = f && (f.events || []).find((e) => is(e, q));
    return event ? { p, f, event } : null;
  }
  const i = (p.events || []).findIndex((e) => is(e, q));
  return i >= 0 && !['birth', 'death'].includes(q.type) ? { p, i, event: p.events[i] } : null;
}

export function entryOrigin(db, ed, id, q) {
  const x = findEntry(ed, id, q);
  if (!x) return null;
  const key = (e) => JSON.stringify(e);
  let cur = key(x.event), added = null, changed = null;
  // from the newest change back to the one that wrote it; an undo is a change as well
  for (const r of db.auditAboutPerson(id, { limit: 1000 })) {
    const d = r.detail || {}, own = x.f ? r.action === 'family.update' && r.entity_id === x.f.id && d.events?.type === q.type : r.action === 'person.events' && r.entity_id === s(id);
    if (!own) continue;
    const before = x.f ? [d.events.before].filter(Boolean) : d.before || [], after = x.f ? [d.events.after].filter(Boolean) : d.after || [];
    if (!after.some((e) => key(e) === cur) || before.some((e) => key(e) === cur)) continue;
    const stays = new Set(after.map(key)), was = before.find((e) => e?.type === x.event.type && !stays.has(key(e)));
    if (!was) { added = { by: r.actor, at: r.at }; break; }
    changed ||= { by: r.actor, at: r.at };
    cur = key(was);
  }
  // someone, or a couple, added on the site has nothing from an import
  const made = !added && db.raw.prepare(`SELECT created_by by, created_at at FROM ${x.f ? 'tree_families' : 'tree_people'} WHERE id = ?`).get(x.f ? x.f.id : s(id));
  if (made?.by) added = { by: made.by, at: made.at };
  const other = x.f && ed.person(x.f.husband === s(id) ? x.f.wife : x.f.husband);
  return { from: added ? 'site' : 'import', by: added?.by || null, at: added?.at || null, changed,
    sources: (x.event.sources || []).map((y) => ({ title: y.title || '', page: y.page || '', url: y.url || '' })), note: x.event.note || null,
    ...(x.f ? { partner: other ? nameOf(other) : null, children: (x.f.children || []).map((c) => ed.person(c)).filter(Boolean).map(nameOf) } : {}) };
}

export function removeEntry(ed, id, q) {
  const x = findEntry(ed, id, q);
  if (!x) throw bad('This entry is not there any more, or it was changed meanwhile. Open the page again.', 409);
  if (x.f) return setFamilyEvent(ed, x.f.id, q.type, {}, { event: null });
  return setEvents(ed, id, editableEvents(x.p).filter((e) => e.i !== x.i));
}
