// Small rules about one person's life, with no DOM and no imports (tested in test/life.test.mjs).

const arr = (x) => (Array.isArray(x) ? x : []);
const yearIn = (v) => { const m = String(v?.iso || v?.raw || v || '').match(/\b(\d{4})\b/); return m ? +m[1] : null; };
const isoDay = (v) => String(v?.iso || v || '').match(/^\d{4}(-\d{2}){0,2}/)?.[0] || '';
const eventYear = (p, types) => {
  for (const type of types) {
    const own = p?.[type]?.date?.year ?? arr(p?.events).find((e) => e?.type === type && e.date?.year)?.date.year;
    if (own) return own;
  }
  return null;
};

const BIRTH = ['birth', 'baptism', 'christening'];
const DEATH = ['death', 'burial', 'cremation'];

/**
 * Whether a research finding about an event is somebody else's event: a finding on a person's page can be
 * the death of a grandparent, whose name is in `relative`. Only what happens once in a life can be told apart
 * (birth, baptism, death, burial): it is the relative's when its date is the relative's, or when the person's
 * own is known and is another year, or when the person was not born yet.
 */
export function isRelativesEvent(p, f) {
  const kinds = BIRTH.includes(f?.eventType) ? BIRTH : DEATH.includes(f?.eventType) ? DEATH : null;
  if (!kinds || !f.relative) return false;
  const year = yearIn(f.date);
  const theirs = kinds === BIRTH ? f.relative.birth : f.relative.death;
  const day = isoDay(f.date);
  if (day.length === 10 && day === isoDay(theirs)) return true;
  if (!year) return false;
  const own = eventYear(p, kinds);
  if (own) return Math.abs(own - year) > 2;
  if (kinds === DEATH) {
    // born later than this death: from the tree, or from a baptism or birth found in the records
    const found = arr(p?.research?.findings).filter((x) => BIRTH.includes(x?.eventType) && x.kind === 'event' && !x.relative).map((x) => yearIn(x.date)).filter(Boolean);
    const born = eventYear(p, BIRTH) ?? (found.length ? Math.min(...found) : null);
    if (born && year < born) return true;
  }
  return yearIn(theirs) === year && day.length < 10;
}

/** The year in the middle of the busiest `span` years, for a view that must open somewhere; null without years. */
export function busiestYear(years, span = 40) {
  const ys = years.filter(Number.isFinite).sort((a, b) => a - b);
  let best = 0, from = 0, at = null;
  for (let to = 0; to < ys.length; to++) {
    while (ys[to] - ys[from] > span) from++;
    if (to - from + 1 >= best) { best = to - from + 1; at = (ys[from] + ys[to]) / 2; }
  }
  return at;
}

/** Whether someone who signs in could be this person: not recorded as dead, and born less than 110 years ago. */
export function couldBeYou(p, year = new Date().getFullYear()) {
  if (!p || p.isDeceased || p.death || arr(p.events).some((e) => DEATH.includes(e?.type))) return false;
  const born = eventYear(p, BIRTH);
  return !born || year - born < 110;
}

/** Whether the date worked out for a photo should be looked at by a person: Photo dating's "Needs review", and the count on To do (core/inbox.mjs). */
export const photoNeedsReview = (ph) => ph.status !== 'not-a-photo' && ph.status !== 'manual'
  && (!ph.estimate || ph.estimate.confidence === 'possible' || ph.conflicts > 0 || Boolean(ph.split));
