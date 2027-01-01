// Birthdays, wedding anniversaries and "on this day" in the family's history, from a tree document
// (tree.json: people, families). No DOM and no imports: the home page (its facts.js too), the calendar feed and the e-mail
// digest (server) all use it.
//
//   comingUp(tree, { from, days })   living people's birthdays and living couples' anniversaries in
//                                    the next `days` days: [{ kind, on: 'YYYY-MM-DD', people, family?, years }]
//   onThisDay(tree, { on })          births, deaths and marriages on this day in earlier years
//   yearly(tree)                     the same birthdays and anniversaries as yearly dates, for a calendar

const QUALIFIED = /^(ABT|BEF|AFT|EST|CAL|BET|FROM|TO|INT)\b|^(about|before|after|between|circa|c\.)/i;
/** A date with a day and a month that is not a guess. */
export const exactDay = (d) => Boolean(d && d.year && d.month && d.day && !QUALIFIED.test(d.raw || ''));
export const birthOf = (p) => p?.birth || (p?.events || []).find((e) => e?.type === 'birth') || null;
export const deathOf = (p) => p?.death || (p?.events || []).find((e) => e?.type === 'death') || null;
export const marriageOf = (f) => (f?.events || []).find((e) => e?.type === 'marriage') || f?.marriage || null;
export const divorced = (f) => (f?.events || []).some((e) => e?.type === 'divorce');
const sortable = (d) => (d?.year || 0) * 10000 + (d?.month || 0) * 100 + (d?.day || 0);
/**
 * The divorce a couple ended with, for the trees: the family's divorce, with or without a date, unless a marriage
 * dated after it says they married each other again. A death is no divorce, and neither is a couple who never married.
 */
export function endedBy(f) {
  const evs = f?.events || [], divs = evs.filter((e) => e?.type === 'divorce');
  if (!divs.length) return null;
  const last = divs.reduce((a, b) => (sortable(b.date) > sortable(a.date) ? b : a));
  const again = last.date?.year && evs.some((e) => e?.type === 'marriage' && e.date?.year && sortable(e.date) > sortable(last.date));
  return again ? null : last;
}
const MAX_AGE = 105;
/** Living, as far as the tree knows: no death, not marked as dead, born less than 105 years ago. */
function living(p, year = new Date().getFullYear()) {
  if (!p || p.isDeceased || deathOf(p)) return false;
  const by = birthOf(p)?.date?.year;
  return !by || year - by < MAX_AGE;
}
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** This month and day in `year`; 29 February is the 28th in other years. */
const inYear = (year, month, day) => {
  const last = new Date(year, month, 0).getDate();
  return new Date(year, month - 1, Math.min(day, last));
};

/** Living people's birthdays and living couples' wedding anniversaries: [{ kind, month, day, year, people, family? }]. */
export function yearly(tree, now = new Date()) {
  const people = tree.people || {}, out = [];
  for (const p of Object.values(people)) {
    const d = birthOf(p)?.date;
    if (exactDay(d) && living(p, now.getFullYear())) out.push({ kind: 'birthday', month: d.month, day: d.day, year: d.year, people: [p.id] });
  }
  for (const f of Object.values(tree.families || {})) {
    const d = marriageOf(f)?.date;
    const pair = [f.husband, f.wife].filter(Boolean);
    if (!exactDay(d) || pair.length < 2 || divorced(f)) continue;
    if (pair.every((id) => living(people[id], now.getFullYear()))) out.push({ kind: 'anniversary', month: d.month, day: d.day, year: d.year, people: pair, family: f.id });
  }
  return out;
}

/** What comes up in the next `days` days (today included), soonest first; `years`: the age or years married. */
export function comingUp(tree, { from = new Date(), days = 14 } = {}) {
  const start = dayStart(from), end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days);
  const out = [];
  for (const y of yearly(tree, from)) {
    for (const year of [start.getFullYear(), start.getFullYear() + 1]) {
      const on = inYear(year, y.month, y.day);
      if (on >= start && on < end) { out.push({ ...y, on: ymd(on), years: year - y.year }); break; }
    }
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.kind.localeCompare(b.kind));
}

/** Births, deaths and marriages on this day (month and day) in earlier years, oldest first. */
export function onThisDay(tree, { on = new Date() } = {}) {
  const m = on.getMonth() + 1, d = on.getDate(), year = on.getFullYear(), out = [];
  const same = (date) => exactDay(date) && date.month === m && date.day === d && date.year < year;
  for (const p of Object.values(tree.people || {})) {
    if (p.redacted) continue;
    const b = birthOf(p), dd = deathOf(p);
    // a living person's birthday is under "coming up"
    if (same(b?.date) && !living(p, year)) out.push({ kind: 'birth', year: b.date.year, people: [p.id], place: b.placeLabel || b.place || null });
    if (same(dd?.date)) out.push({ kind: 'death', year: dd.date.year, people: [p.id], place: dd.placeLabel || dd.place || null });
  }
  for (const f of Object.values(tree.families || {})) {
    const e = marriageOf(f);
    const pair = [f.husband, f.wife].filter(Boolean);
    if (same(e?.date) && pair.length && !pair.every((id) => living(tree.people?.[id], year))) out.push({ kind: 'marriage', year: e.date.year, people: pair, family: f.id, place: e.placeLabel || e.place || null });
  }
  return out.sort((a, b) => a.year - b.year);
}
