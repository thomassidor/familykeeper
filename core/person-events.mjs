// A person's life events and sources, as the edit form changes them: baptism, confirmation, residence,
// emigration, occupation, burial … (birth and death are the form's own fields, core/person-fields.mjs),
// each with a date, a place, a description, a note and its sources; and the sources of the person.
//
//   editableEvents(p)                 the events the form lists: [{ i, type, date, place, value, subtype, note, sources[] }]
//   eventsBase(p) / sourcesBase(p)    a short hash of what the form was given, to notice a change made meanwhile
//   setEvents(ed, id, list, opts)     store the form's list (in the editor's transaction); audit person.events
//   setSources(ed, id, list, opts)    the person's sources; audit person.sources
//   restoreEvents / restoreSources    put back what an audit row says was there (an undo, core/revert.mjs)
//
// An event the form sends back with its index `i` keeps everything the form does not show (an address,
// research marks, a date range the form cannot write); one without `i` is new; one not sent is removed.

import crypto from 'node:crypto';
import { parseDate, dateInput } from './person-fields.mjs';
import { bad, nameOf } from './tree-edit.mjs';

/** The events a person's form edits, by type, with their labels (as the site names them). */
export const PERSON_EVENT_TYPES = [
  ['baptism', 'Baptism'], ['christening', 'Christening'], ['confirmation', 'Confirmation'], ['first communion', 'First communion'],
  ['education', 'Education'], ['occupation', 'Occupation'], ['residence', 'Residence'], ['census', 'Census'],
  ['emigration', 'Emigration'], ['immigration', 'Immigration'], ['naturalization', 'Naturalisation'], ['military', 'Military service'],
  ['religion', 'Religion'], ['retirement', 'Retirement'], ['title', 'Title'], ['will', 'Will'], ['probate', 'Probate'],
  ['burial', 'Burial'], ['cremation', 'Cremation'], ['event', 'Other event'],
];
const TYPES = new Set(PERSON_EVENT_TYPES.map(([t]) => t));
const OWN = new Set(['birth', 'death']);   // the form's own fields
const LIMIT = { value: 500, place: 300, subtype: 100, note: 5000, title: 300, page: 300, url: 1000 };
const MAX_EVENTS = 200, MAX_SOURCES = 30;

const text = (v, k) => {
  const s = String(v ?? '').replace(/\r\n/g, '\n');
  const t = k === 'note' ? s.trim() : s.replace(/\s+/g, ' ').trim();
  if (t.length > LIMIT[k]) throw bad(`A ${k === 'value' ? 'description' : k} can be at most ${LIMIT[k]} characters.`);
  return t;
};
const hash = (x) => crypto.createHash('sha256').update(JSON.stringify(x ?? null)).digest('hex').slice(0, 16);

/** One source as the form edits it: { title, page, url }; null when empty. */
function cleanSource(s) {
  if (!s || typeof s !== 'object') throw bad('A source is { title, page, url }.');
  const out = { title: text(s.title, 'title'), page: text(s.page, 'page'), url: text(s.url, 'url') };
  if (out.url && !/^https?:\/\/\S+$/i.test(out.url)) throw bad(`"${out.url}" is not a web address (it should start with https://).`);
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return Object.keys(out).length ? out : null;
}
const formSource = (s) => ({ title: s?.title || '', page: s?.page || '', url: s?.url || '' });

/** The events the form lists, with their index in p.events. */
export function editableEvents(p) {
  return (p.events || []).map((e, i) => ({ e, i })).filter(({ e }) => e && typeof e === 'object' && !OWN.has(e.type)).map(({ e, i }) => ({
    i, type: e.type || 'event', date: dateInput(e.date), place: e.placeLabel || e.place || '', value: e.value == null ? '' : String(e.value),
    subtype: e.subtype || '', note: e.note || '', sources: (e.sources || []).map(formSource),
  }));
}
const rawEditable = (p) => (p.events || []).filter((e) => e && !OWN.has(e.type));
export const eventsBase = (p) => hash(rawEditable(p));
export const sourcesBase = (p) => hash(p.sources || []);
/** A person's sources as the form lists them. Imported ones keep what the form does not show (their text). */
export const editableSources = (p) => (p.sources || []).map((s, i) => ({ i, ...formSource(s), date: s?.date?.raw || '', text: Array.isArray(s?.text) ? s.text.join(' · ') : '' }));

/** "Baptism 2 MAR 1871, Bath" */
export function eventLine(e) {
  if (!e) return '';
  const label = PERSON_EVENT_TYPES.find(([t]) => t === e.type)?.[1] || e.type;
  const what = [e.type === 'event' && e.subtype ? e.subtype : null, e.value].filter(Boolean).join(': ');
  const where = [e.date?.raw, e.placeLabel || e.place].filter(Boolean).join(', ');
  return [label, what, where].filter(Boolean).join(' ');
}

const sameSource = (a, b) => ['title', 'page', 'url'].every((k) => text(a?.[k], 'note').replace(/\s+/g, ' ') === text(b?.[k], 'note').replace(/\s+/g, ' '));
/** Whether the form sent an event back as it showed it. */
function sameForm(orig, f) {
  const [was] = editableEvents({ events: [orig] }), one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const list = (Array.isArray(f.sources) ? f.sources : []).filter((s) => s && (one(s.title) || one(s.page) || one(s.url)));
  return ['type', 'date', 'place', 'value', 'note'].every((k) => one(f[k]) === one(was[k])) && (orig.type !== 'event' || one(f.subtype) === one(was.subtype))
    && list.length === was.sources.length && list.every((s, i) => sameSource(s, was.sources[i]));
}

/** The event `orig` (or a new one) with the form's values for it. */
function merged(orig, f) {
  const type = String(f.type || '').trim().toLowerCase();
  if (orig && sameForm(orig, f)) return orig;   // nothing in it was changed: it keeps all it has
  if (!TYPES.has(type) && !(orig && orig.type === type)) throw bad(`"${f.type}" is not a kind of event the form knows.`);
  const e = { ...(orig || {}), type };
  const dateText = text(f.date, 'place');
  if (!orig || dateText !== dateInput(orig.date)) {
    if (dateText) { try { e.date = parseDate(dateText); } catch (err) { throw bad(`The ${type} date: ${err.message}`); } } else delete e.date;
  }
  const place = text(f.place, 'place');
  if (!orig || place !== (orig.placeLabel || orig.place || '')) {
    delete e.place; delete e.placeLabel; delete e.address;
    if (place) { e.place = place; e.placeLabel = place; }
  }
  for (const k of ['value', 'subtype', 'note']) {
    const v = text(f[k], k);
    if (v) e[k] = v; else delete e[k];
  }
  // the form shows the subtype of an "other event" only: another kind keeps its own (an urn burial) while it stays that kind
  if (type !== 'event') { if (orig?.type === type && orig.subtype) e.subtype = orig.subtype; else delete e.subtype; }
  const had = [...(orig?.sources || [])], given = (Array.isArray(f.sources) ? f.sources : []).map(cleanSource).filter(Boolean);
  // a source the form sent back as it was keeps what the form does not show
  const sources = given.map((s) => { const i = had.findIndex((x) => sameSource(x, s)); return i >= 0 ? had.splice(i, 1)[0] : s; });
  if (sources.length > MAX_SOURCES) throw bad(`An event can have at most ${MAX_SOURCES} sources.`);
  if (sources.length) e.sources = sources; else delete e.sources;
  if (!e.date && !e.place && !e.value && !e.note && !e.subtype && !e.address && !['burial', 'cremation', 'emigration', 'immigration', 'military', 'retirement', 'will', 'probate'].includes(type)) {
    throw bad(`The ${PERSON_EVENT_TYPES.find(([t]) => t === type)?.[1].toLowerCase() || type} needs a date, a place or a description.`);
  }
  return e;
}

/** What changed between two lists of events, as lines for the log. */
function eventSummary(before, after) {
  const key = (e) => JSON.stringify(e);
  const b = before.map(key), a = after.map(key);
  const out = [];
  for (let i = 0; i < before.length; i++) if (!a.includes(b[i])) out.push({ from: eventLine(before[i]), to: null });
  for (let i = 0; i < after.length; i++) if (!b.includes(a[i])) out.push({ from: null, to: eventLine(after[i]) });
  // a removed and an added event of the same type read as one change
  const merged = [];
  for (const x of out) {
    const pair = x.to && merged.find((y) => y.from && !y.to && y.from.split(' ')[0] === x.to.split(' ')[0]);
    if (pair) pair.to = x.to; else merged.push({ ...x });
  }
  return merged;
}

/**
 * Store the form's list of events for person `id` (in the editor's transaction). base: eventsBase as
 * the form got it; when the events changed meanwhile, refused (409). Returns { id, changes } or
 * { id, unchanged: true }.
 */
export function setEvents(ed, id, list, { base = null, why = null, reverts = null } = {}) {
  const p = ed.person(id);
  if (!p) throw bad('No such person.', 404);
  if (!Array.isArray(list)) throw bad('events is a list.');
  if (list.length > MAX_EVENTS) throw bad(`A person can have at most ${MAX_EVENTS} events here.`);
  if (base && base !== eventsBase(p)) throw bad('Someone changed these life events meanwhile. Close the form and open it again.', 409);
  const orig = p.events || [];
  const byIndex = new Map();
  for (const f of list) {
    if (!f || typeof f !== 'object') throw bad('An event is { type, date, place, value, note, sources }.');
    if (f.i == null) continue;
    const i = Number(f.i);
    if (!Number.isInteger(i) || !orig[i] || OWN.has(orig[i].type) || byIndex.has(i)) throw bad('An event the form sent back is not one of this person\'s.');
    byIndex.set(i, merged(orig[i], f));
  }
  const events = [];
  orig.forEach((e, i) => { if (OWN.has(e?.type)) events.push(e); else if (byIndex.has(i)) events.push(byIndex.get(i)); });
  for (const f of list) if (f.i == null) events.push(merged(null, f));
  const before = rawEditable(p), after = events.filter((e) => !OWN.has(e.type));
  if (JSON.stringify(before) === JSON.stringify(after)) return { id, unchanged: true };
  p.events = events;
  ed.putPerson(p);
  const changes = eventSummary(before, after);
  ed.audit('person.events', 'person', id, { name: nameOf(p), changes, before, after, ...(why ? { why } : {}), ...(reverts ? { reverts } : {}) });
  return { id, changes };
}

/** Put back the events an audit row had before (`list`); the birth and death stay as they are. */
export function restoreEvents(ed, id, list, { reverts = null } = {}) {
  const p = ed.person(id);
  if (!p) throw bad('No such person.', 404);
  const before = rawEditable(p);
  const own = (p.events || []).filter((e) => OWN.has(e?.type));
  p.events = [...own.filter((e) => e.type === 'birth'), ...list, ...own.filter((e) => e.type !== 'birth')];
  ed.putPerson(p);
  ed.audit('person.events', 'person', id, { name: nameOf(p), changes: eventSummary(before, list), before, after: list, ...(reverts ? { reverts } : {}) });
}

/** The editable events of a person as the log stores them (for an undo's check). */
export const currentEvents = (p) => rawEditable(p);

/**
 * Store the person's sources (the form's list; one with `i` keeps what the form does not show).
 * Returns { id, changes } or { id, unchanged: true }.
 */
export function setSources(ed, id, list, { base = null, why = null, reverts = null } = {}) {
  const p = ed.person(id);
  if (!p) throw bad('No such person.', 404);
  if (!Array.isArray(list)) throw bad('sources is a list.');
  if (list.length > MAX_SOURCES * 3) throw bad('Too many sources.');
  if (base && base !== sourcesBase(p)) throw bad('Someone changed these sources meanwhile. Close the form and open it again.', 409);
  const orig = p.sources || [];
  const used = new Set();
  const sources = [];
  for (const f of list) {
    const c = cleanSource(f);
    if (f.i != null) {
      const i = Number(f.i);
      if (!Number.isInteger(i) || !orig[i] || used.has(i)) throw bad('A source the form sent back is not one of this person\'s.');
      used.add(i);
      if (!c) continue;
      const o = { ...orig[i] };
      for (const k of ['title', 'page', 'url']) { if (c[k]) o[k] = c[k]; else delete o[k]; }
      sources.push(o);
    } else if (c) sources.push(c);
  }
  const before = orig;
  if (JSON.stringify(before) === JSON.stringify(sources)) return { id, unchanged: true };
  p.sources = sources;
  ed.putPerson(p);
  const label = (s) => [s.title, s.page].filter(Boolean).join(', ') || s.url || '(a source)';
  const b = before.map((s) => JSON.stringify(s)), a = sources.map((s) => JSON.stringify(s));
  const changes = [...before.filter((s, i) => !a.includes(b[i])).map((s) => ({ from: label(s), to: null })), ...sources.filter((s, i) => !b.includes(a[i])).map((s) => ({ from: null, to: label(s) }))];
  ed.audit('person.sources', 'person', id, { name: nameOf(p), changes, before, after: sources, ...(why ? { why } : {}), ...(reverts ? { reverts } : {}) });
  return { id, changes };
}
