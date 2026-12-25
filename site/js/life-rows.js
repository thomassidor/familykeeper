// The life events of a person's page, as one list with no DOM (drawn by views/person.js): what the tree has, the
// marriages and children, the jobs and homes put together from every source (core/research/life-facts.mjs), and what the
// research found. The same event is one row: a finding that agrees marks the row as checked, one with another date is
// said on the row ("a source says …") and is no second birth.
import * as D from './data.js';
import { dateKey, fold } from './util.js';
import { researchTimelineEvents, findingDate } from './views/research.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const ONCE = new Set(['birth', 'baptism', 'death', 'burial', 'cremation']);   // what happens once in a life
const RANK = { confirmed: 0, probable: 1, possible: 2 };
const kindOf = (type) => (type === 'christening' ? 'baptism' : type || 'event');
const rank = (f) => RANK[f?.confidence] ?? 3;

/** Whether what a source says of a date is already in the tree's: the same day, or the same month or year when it says no more. */
export function agrees(tree, source) {
  if (!tree?.year || !source?.year) return false;
  if (tree.qualifier && source.month && dateKey(tree) !== dateKey(source)) return false;   // "about 1842" is not yet a day in it
  for (const k of ['year', 'month', 'day']) {
    if (!source[k]) return true;
    if (tree[k] !== source[k]) return false;
  }
  return true;
}

/** The most certain of some findings' ratings. */
export const surest = (found) => [...arr(found)].sort((a, b) => rank(a) - rank(b))[0]?.confidence || null;

const spelled = (o, k) => fold(o?.written?.[k] ?? o?.[k] ?? '');   // as written, not as translated

/** The job or home (p.occupations, p.residences) an event of the tree is part of, or null when there is no telling. */
function factOf(ev, facts) {
  const raw = ev.date?.raw || null;
  const near = facts.filter((x) => arr(x.sources).some((s) => s.origin !== 'research' && (s.date || null) === raw));
  if (near.length < 2) return near[0] || null;
  const said = ev.type === 'occupation' ? spelled(ev, 'value') : fold(ev.placeLabel || ev.place || '');
  return (said && near.find((x) => (ev.type === 'occupation' ? spelled(x, 'title') : fold(x.place)) === said)) || null;
}

/** A job or home as a row: at its first year, or its day when every source gives the same one. */
function factRow(type, x) {
  const days = [...new Set(arr(x.sources).map((s) => s.iso).filter(Boolean))];
  const day = days.length === 1 && arr(x.years).length < 2 ? findingDate({ iso: days[0] }) : null;
  const year = x.from ?? arr(x.years)[0] ?? null;
  return { type, fact: x, own: true, date: day || (year ? { year, raw: String(year) } : null), found: [], says: [], notes: [], sources: [],
    ...(type === 'occupation' ? {} : { place: x.place }) };
}

/**
 * The rows, oldest first: { type, date, place, value, own (theirs, not a partner's or child's), partner | child (a person),
 * notes, sources, found: findings that show it, says: [{ date, found }] what other findings have instead,
 * entry: what the tree itself has, when the row is one entry of it: { type, date, place, value, family? } (server/people.mjs),
 * fromResearch: only the research has it, recordPlace, fact: the job or home }.
 */
/** What the tree itself has for an event, as it was written: birth and death are details of the person, and give null. */
export const entryOf = (ev, family) => (['birth', 'death'].includes(ev.type) && !family ? null
  : { type: ev.type || '', date: ev.date?.raw || '', place: ev.placeLabel || ev.place || '', value: ev.written?.value ?? ev.value ?? '', ...(family ? { family } : {}) });

export function lifeRows(p) {
  const rows = [], seen = new Set();
  const facts = { occupation: arr(p.occupations), residence: arr(p.residences) };
  const factRows = new Map(['occupation', 'residence'].flatMap((type) => facts[type].map((x) => [x, factRow(type, x)])));
  const add = (ev, more = {}) => {
    const row = { type: ev.type || 'event', subtype: ev.subtype, date: ev.date || null, place: ev.placeLabel || ev.place || null, value: ev.value || null,
      notes: ev.note ? [ev.note] : [], sources: arr(ev.sources), found: [], says: [], ...more };
    rows.push(row);
    return row;
  };

  for (const ev of arr(p.events)) {
    if (!ev || typeof ev !== 'object') continue;
    // an event with nothing in it (an occupation with no title, no date, no place) says nothing
    if (!['birth', 'death', 'burial', 'cremation'].includes(ev.type) && dateKey(ev.date) == null && !ev.date?.raw && !String(ev.value || '').trim() && !ev.place && !ev.placeLabel && !ev.subtype) continue;
    const sig = JSON.stringify([ev.type, ev.date?.raw, ev.place, ev.value, ev.placeLabel]);
    if (seen.has(sig)) continue;   // the GEDCOM sometimes repeats events
    seen.add(sig);
    const home = factRows.get(facts[ev.type] ? factOf(ev, facts[ev.type]) : null);
    if (!home) { add(ev, { own: true, entry: entryOf(ev) }); continue; }
    home.entry = home.entry === undefined ? entryOf(ev) : null;   // several entries make one job or home: the form has them
    if (ev.note) home.notes.push(ev.note);
    if (ev.type === 'residence' && String(ev.value || '').trim()) home.notes.push(ev.value);
    home.sources = [...home.sources, ...arr(ev.sources)];
  }
  rows.push(...factRows.values());

  for (const f of D.spouseFamilies(p)) {
    const partner = D.spouseIn(f, p);
    for (const ev of arr(f.events)) add(ev, { partner, entry: entryOf(ev, f.id) });
    for (const c of D.childrenOf(f)) {
      const born = D.birthEvent(c);
      if (!D.isPrivate(c) && born?.date?.year) add({ type: 'birth', date: born.date, place: born.place, placeLabel: born.placeLabel }, { child: c });
    }
  }

  // the findings, the most certain first; those a job or home rests on are named there
  const used = new Set([...factRows.keys()].flatMap((x) => arr(x.sources).map((s) => s.findingId).filter(Boolean)));
  const events = researchTimelineEvents(p).filter((ev) => !(used.has(ev.research.id) && ['occupation', 'residence', 'census'].includes(ev.type)))
    .map((ev, i) => ({ ev, i })).sort((a, b) => rank(a.ev.research) - rank(b.ev.research) || a.i - b.i).map((x) => x.ev);
  for (const ev of events) {
    const f = { ...ev.research, title: ev.title }, once = ONCE.has(kindOf(ev.type));
    let same = rows.filter((r) => !r.child && !r.fact && kindOf(r.type) === kindOf(ev.type));
    if (ev.type === 'marriage' && ev.with && same.some((r) => r.partner?.id === ev.with)) same = same.filter((r) => r.partner?.id === ev.with);
    const agreed = same.find((r) => agrees(r.date, ev.date));
    // no date in the tree: the source gives it. What happens once is the same event whatever the date; so is a wedding close by
    const undated = !agreed && (once || ev.type === 'marriage') ? same.find((r) => !r.date?.year) : null;
    const other = agreed || undated ? null : same.find((r) => once || agrees(ev.date, r.date)
      || (ev.type === 'marriage' && r.date?.year && ((ev.with && r.partner?.id === ev.with) || Math.abs(r.date.year - ev.date?.year) <= 2)));
    const row = agreed || undated;
    if (row) {
      if (undated) row.date = ev.date;
      row.found.push(f);
      if (ev.placeLabel && !row.place) row.place = ev.placeLabel;
      else if (ev.placeLabel && !row.recordPlace && !samePlace(row.place, ev.placeLabel)) row.recordPlace = ev.placeLabel;
    } else if (other && ev.date?.year) {
      const said = other.says.find((s) => dateKey(s.date) === dateKey(ev.date));
      if (said) said.found.push(f); else other.says.push({ date: ev.date, found: [f] });
    } else add({ type: ev.type, date: ev.date, placeLabel: ev.placeLabel }, { own: true, fromResearch: true, found: [f] });
  }
  return rows.sort(inOrder);
}

/** "Clifton" and "Clifton, Bristol, England" are one place, told more or less fully. */
const samePlace = (a, b) => { const [x, y] = [fold(a || ''), fold(b || '')]; return x.includes(y) || y.includes(x) || fold(String(a).split(',')[0]) === fold(String(b).split(',')[0]); };

const ORDER = { birth: 0, baptism: 1, christening: 1, death: 8, cremation: 9, burial: 9 };
function inOrder(a, b) {
  const ka = dateKey(a.date), kb = dateKey(b.date);
  if (ka != null && kb != null && ka !== kb) return ka - kb;
  // undated events: birth first, death and burial last, others in between by date where known
  const place = (r) => (r.child ? 5 : ORDER[r.type] ?? 4), oa = place(a), ob = place(b);
  if (ka == null || kb == null) {
    if (a.own && a.type === 'birth') return -1;
    if (b.own && b.type === 'birth') return 1;
    if (oa >= 8 || ob >= 8) return oa - ob;
    if (ka == null && kb == null) return oa - ob;
    return ka == null ? 1 : -1;
  }
  return oa - ob;
}

/**
 * Whether a finding still says something else than the tree. What it differed on is written once, by the researcher;
 * when the tree has the finding's own date since, and what was written names another, that is settled.
 */
export function stillDiffers(p, f) {
  if (!f?.conflictsWith || f.conflictResolved || f.rejected) return false;
  const kind = kindOf(f.eventType), said = findingDate(f.date);
  if (f.kind !== 'event' || !ONCE.has(kind) || !said?.year) return true;
  const exact = arr(p?.events).find((e) => kindOf(e?.type) === kind && !e.date?.qualifier && dateKey(e.date) === dateKey(said));
  const at = exact && (exact.placeLabel || exact.place);
  if (!exact || (at && f.place && !samePlace(at, f.place))) return true;
  return !namesOtherDate(f.written?.conflictsWith ?? f.conflictsWith, said);
}

/** Whether a text gives a day or a year that is not `d`: "The tree says 21 February 1842." */
function namesOtherDate(text, d) {
  const s = String(text || '');
  const days = [...s.matchAll(/\b(\d{1,2})\.?\s+\p{L}+\.?,?\s+(\d{4})\b/gu)].map((m) => [+m[2], +m[1]])
    .concat([...s.matchAll(/\b(\d{4})-\d{2}-(\d{2})\b/g)].map((m) => [+m[1], +m[2]]));
  if (days.some(([y, day]) => y !== d.year || (d.day && day !== d.day))) return true;
  const years = [...s.matchAll(/\b1[5-9]\d\d\b|\b20\d\d\b/g)].map((m) => +m[0]);
  return years.some((y) => y !== d.year) || (Boolean(d.month) && !days.length && years.length > 0);   // only the year stood there
}
