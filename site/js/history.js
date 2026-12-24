// Shared data for the timeline and image cloud views: every dated event and photo
// in the tree, how significant each one is, and a time scale that squeezes years
// with nothing in them so the busy decades get the room.

import { html, tidy, placeName, formatDate, humanize, t } from './util.js';
import { N_ } from './i18n.js';
import * as D from './data.js';
import { EVENT_LABEL, EVENT_ICON, photoDate, isEstimate, photoCaption } from './views/person.js';
import { researchTimelineEvents, imageCaption, CONFIDENCE } from './views/research.js';

const arr = (x) => (Array.isArray(x) ? x : []);
export const NOW_YEAR = new Date().getFullYear();

// Everything below is worked out once per loaded tree: D.version() goes up when the tree is loaded
// again after an edit, and then the caches start over (and let go of the old tree).
let cacheVersion = null;
let directSet = null, lines = new Map(), sideMap = null, eventsCache = null, photosCache = null;
function fresh() {
  const now = `${D.version()} ${D.startId()}`;   // the direct line is the reader's own, once the site knows who they are
  if (cacheVersion === now) return;
  cacheVersion = now;
  directSet = null; lines = new Map(); sideMap = null; eventsCache = null; photosCache = null;
}

// ---------- the direct line ----------
/** A person and all of their ancestors, in every generation. */
export function lineOf(start) {
  const out = new Set();
  const stack = [start];
  while (stack.length) {
    const id = stack.pop();
    if (!id || out.has(id)) continue;
    out.add(id);
    for (const par of D.allParents(D.person(id))) stack.push(par.id);
  }
  return out;
}
/** You (or the root person, when the site does not know who you are) and all of your ancestors. */
export function directLine() {
  fresh();
  return (directSet ||= lineOf(D.startId()));
}
export const isDirect = (id) => directLine().has(id);

/** The people straight above and below someone: them, all of their ancestors and all of their descendants. */
export function straightLine(id) {
  fresh();
  if (lines.has(id)) return lines.get(id);
  const out = lineOf(id), seen = new Set(), todo = [id];
  while (todo.length) {
    const p = D.person(todo.pop());
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id); out.add(p.id);
    for (const f of D.spouseFamilies(p)) for (const c of D.childrenOf(f)) todo.push(c.id);
  }
  lines.set(id, out);
  return out;
}
/** Whose line "Direct line only" shows, on the timeline, the map and the image cloud alike: you until somebody else is chosen. */
export const lineChoice = () => D.person(localStorage.getItem('line.of'))?.id || D.startId();
export function chooseLine(id) { if (id === D.startId()) localStorage.removeItem('line.of'); else localStorage.setItem('line.of', id); }

/** Which side of the root's family a person hangs off: -1 father's, 1 mother's, 0 neither or both. */
export function sideOf(id) {
  fresh();
  if (!sideMap) {
    sideMap = new Map();
    const { father, mother } = D.parents(D.person(D.rootId()));
    const spread = (start, s) => {
      if (!start) return;
      const seen = new Set(); const q = [start.id];
      while (q.length) {
        const x = q.shift();
        if (seen.has(x) || x === D.rootId()) continue;
        seen.add(x);
        sideMap.set(x, sideMap.has(x) && sideMap.get(x) !== s ? 0 : s);
        const p = D.person(x);
        for (const par of D.allParents(p)) q.push(par.id);
        // relatives of ancestors (siblings, their children) go with that side
        for (const f of D.parentFamilies(p)) for (const c of arr(f.children)) q.push(c);
        for (const f of D.spouseFamilies(p)) { const sp = D.spouseIn(f, p); if (sp) q.push(sp.id); if (x !== start.id) for (const c of arr(f.children)) q.push(c); }
      }
    };
    spread(father, -1);
    spread(mother, 1);
  }
  return sideMap.get(id) ?? 0;
}

// ---------- dates ----------
/** A date as a fractional year (mid-year when only the year is known). */
export function yearFloat(d) {
  if (!d?.year) return null;
  if (!d.month) return d.year + 0.5;
  return d.year + (d.month - 1) / 12 + (d.day ? (d.day - 1) / 372 : 1 / 24);
}

// ---------- events ----------
const CATEGORY = {
  birth: 'birth', baptism: 'birth', christening: 'birth',
  death: 'death', burial: 'death', cremation: 'death',
  marriage: 'marriage', divorce: 'marriage', engagement: 'marriage',
};
const catOf = (type) => CATEGORY[type] || 'life';
/** Show them with t(). */
export const CAT_LABEL = { birth: N_('Births & baptisms'), death: N_('Deaths & burials'), marriage: N_('Marriages'), life: N_('Work, homes & records') };

const WEIGHT = {
  birth: 2, death: 2, marriage: 3, divorce: 1.5, engagement: 1, baptism: 1, christening: 1, burial: 1, cremation: 1,
  immigration: 3, emigration: 3, naturalization: 3, military: 1.5, occupation: 1, residence: 1, census: 0.8, education: 0.7,
};
const labelOf = (type) => (EVENT_LABEL[type] ? t(EVENT_LABEL[type]) : humanize(type || 'event'));
const iconOf = (type) => EVENT_ICON[type] || '•';

/**
 * Every dated event: people's own events, family events (marriages) and events
 * found in research. A research event that matches a tree event (same person, type
 * and year) is folded into it as a confirmation rather than listed twice.
 */
export function collectEvents() {
  fresh();
  if (eventsCache) return eventsCache;
  const out = [];
  const byKey = new Map();
  const visible = (p) => p && !D.isPrivate(p);
  const push = (ev, people, extra = {}) => {
    const yf = yearFloat(ev.date);
    if (yf == null) return null;
    const type = ev.type || 'event';
    const e = { type, cat: catOf(type), date: ev.date, yf, people, place: tidy(ev.placeLabel || ev.place || '') || '', value: ev.value ? tidy(ev.value) : '', research: null, ...extra };
    out.push(e);
    for (const id of people) byKey.set(`${id}|${type}|${ev.date.year}`, e);
    return e;
  };
  for (const p of D.allPeople()) {
    if (!visible(p)) continue;
    const seen = new Set();
    for (const ev of arr(p.events)) {
      if (!ev?.date?.year) continue;
      const sig = JSON.stringify([ev.type, ev.date.raw, ev.place, ev.value]);
      if (seen.has(sig)) continue;
      seen.add(sig);
      push(ev, [p.id]);
    }
  }
  for (const f of D.allFamilies()) {
    const ids = [f.husband, f.wife].filter((id) => visible(D.person(id)));
    if (!ids.length) continue;
    for (const ev of arr(f.events)) if (ev?.date?.year) push(ev, ids, { family: f.id });
  }
  for (const p of D.allPeople()) {
    if (!visible(p)) continue;
    for (const ev of researchTimelineEvents(p)) {
      if (!ev.date?.year) continue;
      const same = byKey.get(`${p.id}|${ev.type}|${ev.date.year}`);
      if (same) { if (!same.research) same.research = ev.research; if (!same.date.month && ev.date.month) { same.date = ev.date; same.yf = yearFloat(ev.date); } continue; }
      push({ ...ev, placeLabel: ev.placeLabel }, [p.id], { research: ev.research, value: '', title: ev.value || '' });
    }
  }
  for (const e of out) {
    const names = e.people.map((id) => D.displayName(D.person(id)));
    e.who = e.cat === 'marriage' ? names.join(' & ') : names[0];
    e.label = labelOf(e.type);
    e.icon = iconOf(e.type);
    e.direct = e.people.some(isDirect);
    let w = WEIGHT[e.type] ?? 1;
    if (e.direct) w *= 2;
    if (e.research) w += e.research.confidence === 'confirmed' ? 1 : 0.5;
    e.weight = w;
    e.href = `#/person/${encodeURIComponent(e.people[0])}`;
    e.dateText = formatDate(e.date);
  }
  out.sort((a, b) => a.yf - b.yf);
  eventsCache = out;
  return out;
}

/** One-line description of an event, for tooltips and screen readers (worked out once per event). */
export function eventText(e) {
  if (e.textCache != null) return e.textCache;
  e.textCache = [`${e.label}${e.value ? `: ${e.value}` : ''} – ${e.who}`, e.dateText, placeName(e.place), e.title,
    e.research ? t('Checked in records ({confidence})', { confidence: CONFIDENCE[e.research.confidence] ? t(CONFIDENCE[e.research.confidence].label).toLowerCase() : e.research.confidence }) : ''].filter(Boolean).join(' · ');
  return e.textCache;
}

// ---------- photos ----------
/**
 * Every photo once (photos shared by several profiles are merged). Undated photos get
 * an estimated year inside their owner's lifetime, flagged with `estimated`.
 */
export function collectPhotos() {
  fresh();
  if (photosCache) return photosCache;
  const map = new Map();
  for (const p of D.allPeople()) {
    if (D.isPrivate(p)) continue;
    for (const m of D.photos(p)) {
      if (m.notAPhoto) continue;   // flags and coats of arms used as profile pictures
      const key = D.mediaKey(m);
      if (map.has(key)) { map.get(key).people.add(p.id); continue; }
      map.set(key, { m, owner: p, people: new Set([p.id]) });
    }
  }
  const out = [];
  for (const ph of map.values()) {
    const { m, owner } = ph;
    for (const id of arr(m.tagged)) if (D.person(id) && !D.isPrivate(D.person(id))) ph.people.add(id);
    // Dates, best first (see photoDate): confirmed, the source's date, the dating system's estimate
    // (estimated = 'probable' | 'possible', with its range), and last a placeholder inside the
    // owner's lifetime (estimated = 'lifetime').
    const d = photoDate(m, owner);
    let yf = null, estimated = false, takenRaw = d?.text || null, range = null;
    if (d && !isEstimate(d) && d.year) {
      const [y, mo, dd] = String(d.iso || d.year).split('-').map(Number);
      yf = d.kind === 'confirmed' ? d.year + 0.5 : yearFloat({ year: y, month: mo || 0, day: dd || 0 });
    } else if (isEstimate(d)) {
      yf = d.year + 0.5; estimated = d.kind; range = { from: d.from, to: d.to };
    } else {
      const b = D.birthEvent(owner)?.date?.year, dd = D.deathEvent(owner)?.date?.year;
      if (b && dd) yf = Math.round(b + Math.min(40, (dd - b) / 2)) + 0.5;
      else if (b) yf = Math.min(b + 30, NOW_YEAR) + 0.5;
      else if (dd) yf = dd - 15 + 0.5;
      estimated = 'lifetime'; takenRaw = null;
    }
    if (yf == null) continue;
    const people = [...ph.people];
    const direct = people.some(isDirect);
    const tagged = arr(m.tagged).length;
    let w = 1 + 0.35 * Math.min(6, tagged) + (direct ? 1 : 0) + (m.primary ? 0.4 : 0);
    if (estimated !== 'lifetime' && yf < 1950) w += 0.5;
    out.push({ m, owner, people, yf, estimated, range, date: d, takenRaw, direct, weight: w, src: D.mediaUrl(m), thumb: D.thumbUrl(m) });
  }
  // images saved by research (record scans, gravestones, photos found in archives): dated by the record
  for (const p of D.allPeople()) {
    if (D.isPrivate(p)) continue;
    for (const f of arr(p.research?.findings)) for (const im of arr(f.images)) {
      if (!im?.local) continue;
      const iso = String(im.date || f.date?.iso || '');
      const [y, mo, d] = iso.split('-').map(Number);
      if (!y) continue;
      const direct = isDirect(p.id);
      out.push({ m: im, owner: p, people: [p.id], yf: yearFloat({ year: y, month: mo || 0, day: d || 0 }), estimated: false,
        takenRaw: iso, direct, record: f, weight: 1.3 + (direct ? 1 : 0), src: D.mediaUrl(im), thumb: D.thumbUrl(im) });
    }
  }
  out.sort((a, b) => a.yf - b.yf);
  photosCache = out;
  return out;
}

// ---------- world history ----------
// Background events for the timeline: the history packs chosen in settings (site.historyPacks,
// packs/history/*.json) plus any the family added (site.historyExtra), from data/site.json.
export const worldHistory = () => D.history();

// ---------- time scale ----------
/**
 * A piecewise-linear scale: each calendar year gets a width that depends on how much
 * happens near it, so empty centuries shrink. `x(yearFloat)` → px, `yearAt(px)` → year.
 */
export function makeTimeScale(yfs, { start, end, base = 40, empty = 0.12 } = {}) {
  const n = end - start + 1;
  const count = new Float64Array(n);
  for (const yf of yfs) { const i = Math.floor(yf) - start; if (i >= 0 && i < n) count[i]++; }
  const width = new Float64Array(n), cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) d += count[j] / (1 + Math.abs(i - j));
    width[i] = base * (empty + (1 - empty) * Math.min(1, d / 3));
    cum[i + 1] = cum[i] + width[i];
  }
  const total = cum[n];
  const x = (yf) => {
    const i = Math.max(0, Math.min(n - 1, Math.floor(yf) - start));
    const f = Math.max(0, Math.min(1, yf - (start + i)));
    return cum[i] + f * width[i];
  };
  const yearAt = (px) => {
    px = Math.max(0, Math.min(total - 1e-6, px));
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= px) lo = mid; else hi = mid - 1; }
    return start + lo + (px - cum[lo]) / width[lo];
  };
  const yearWidth = (y) => width[Math.max(0, Math.min(n - 1, y - start))];
  return { x, yearAt, yearWidth, total, start, end, base };
}

/** Photo-viewer caption for an entry from collectPhotos(). */
export function captionFor(ph) {
  if (ph.record) return imageCaption(ph.m, ph.record);
  const extra = ph.estimated === 'lifetime'
    ? t("Undated: shown on the timeline within {name}'s lifetime.", { name: D.displayName(ph.owner) }) : '';
  return extra ? html`${photoCaption(ph.m, ph.owner)}<span class="lb-meta">${extra}</span>` : photoCaption(ph.m, ph.owner);
}
