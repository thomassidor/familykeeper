// Where people were over time, from the places of their events (no DOM: tested in test/map-routes.test.mjs).
//
// Each person's located moments, in time order: their own events (birth, marriage, census, death…),
// the births of their children (a parent was most likely where their child was born) and the homes
// research found (residences, from–to). Moments at the same place in a row make one visit. Between
// two visits the person stays put, then travels in the last part of the gap (at most `travel` years).
// Some events say where something happened, not where the person lived (an education: the school's
// town, which may be far from home, by post, or for a short course): they light up their place but
// are no moment on the person's route.
//
//   placeIndex(places, norm)            data/places.json -> lookup(name) -> { id, lat, lon, kind } | null
//   buildRoutes({ events, residences, locate, parentsOf, lifeOf, now })
//        -> { people: Map(id -> route), places: Map(placeId -> { loc, names, events }), located, unlocated }
//   positionAt(route, t)   where a person is at time t (a fractional year): null before their first
//                          visit and after they died, else { lat, lon, visit } or, travelling, { from, to, f }
//   legsUntil(route, t)    the moves made by time t: [{ from, to, arrive, f }] (f < 1: under way)

const TRAVEL = 1.5;
/** Event types that do not place a person: shown at their place, never a move. */
export const NOT_WHEREABOUTS = new Set(['education']);

/** A lookup for place names: `norm` makes the names in places.json and those asked for comparable. */
export function placeIndex(placesJson, norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim()) {
  const byName = new Map(), byCoord = new Map();
  for (const [name, v] of Object.entries(placesJson?.places || {})) {
    if (!Array.isArray(v) || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) continue;
    const id = `${v[0].toFixed(4)},${v[1].toFixed(4)}`;
    let loc = byCoord.get(id);
    if (!loc) { loc = { id, lat: v[0], lon: v[1], kind: v[2] || 'town', label: typeof v[3] === 'string' ? v[3] : null }; byCoord.set(id, loc); }
    byName.set(norm(name), loc);
  }
  return (name) => (name ? byName.get(norm(name)) || null : null);
}

/**
 * One name for a place written several ways ("ST MARY HOSPITAL", "Millbrook", "Millbrook, Westshire"): the
 * shortest written name that the found label contains (the town); else, for a name the label does not
 * contain (a hospital), the label's first part; else the shortest written name.
 */
export function placeTitle(loc, names, fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()) {
  const first = (s) => {
    const t = String(s || '').split(',')[0].trim();
    return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : t;
  };
  const written = [...new Set([...names].map(first).filter(Boolean))].sort((a, b) => a.length - b.length);
  const label = loc?.label ? fold(loc.label) : '';
  const inLabel = label ? written.find((n) => label.includes(fold(n))) : null;
  if (inLabel) return inLabel;
  if (loc?.label && !isVague(loc)) return first(loc.label);
  return written[0] || '?';
}

/** A place too vague to stand for where someone was (a country, a region). */
export const isVague = (loc) => loc?.kind === 'country' || loc?.kind === 'area';

export function buildRoutes({ events = [], residences = [], locate, parentsOf = () => [], lifeOf = () => ({}), now = new Date().getFullYear() + 0.99, travel = TRAVEL }) {
  const moments = new Map();   // person -> [{ t, loc, place, ev, via }]
  const places = new Map();
  let located = 0, unlocated = 0;
  const add = (id, m) => { if (!moments.has(id)) moments.set(id, []); moments.get(id).push(m); };
  for (const ev of events) {
    if (ev.yf == null) continue;
    const loc = locate(ev.place);
    if (!loc) { if (ev.place) unlocated++; continue; }
    located++;
    if (!places.has(loc.id)) places.set(loc.id, { loc, names: new Set(), events: [] });
    const pl = places.get(loc.id);
    pl.names.add(ev.place);
    pl.events.push(ev);
    if (NOT_WHEREABOUTS.has(ev.type)) continue;
    for (const id of ev.people || []) add(id, { t: ev.yf, loc, place: ev.place, ev, via: null });
    if (ev.cat === 'birth' && ev.people?.length === 1) {
      for (const pid of parentsOf(ev.people[0])) add(pid, { t: ev.yf, loc, place: ev.place, ev, via: 'child' });
    }
  }
  for (const r of residences) {
    const loc = locate(r.place);
    if (!loc || r.from == null) continue;
    if (!places.has(loc.id)) places.set(loc.id, { loc, names: new Set(), events: [] });
    places.get(loc.id).names.add(r.place);
    add(r.person, { t: r.from + 0.5, loc, place: r.place, res: r, via: 'residence' });
    if (r.to != null && r.to > r.from) add(r.person, { t: r.to + 0.5, loc, place: r.place, res: r, via: 'residence' });
  }

  const people = new Map();
  for (const [id, list] of moments) {
    const life = lifeOf(id) || {};
    // a child born after a parent died says nothing about where the parent was
    const ms = list.filter((m) => m.via !== 'child' || life.died == null || m.t <= life.died + 1)
      .sort((a, b) => a.t - b.t || (a.via ? 1 : 0) - (b.via ? 1 : 0));
    // a vague place (a country, a region) is no position: used only for someone with nothing better
    const precise = ms.filter((m) => !isVague(m.loc));
    const use = precise.length ? precise : ms;
    if (!use.length) continue;
    const visits = [];
    for (const m of use) {
      const last = visits.at(-1);
      if (last && last.loc.id === m.loc.id) { last.t1 = m.t; last.moments.push(m); continue; }
      visits.push({ loc: m.loc, t0: m.t, t1: m.t, moments: [m] });
    }
    const lastT = visits.at(-1).t1;
    const end = life.died != null ? Math.max(life.died, lastT) + 0.25 : life.deceased ? lastT + 2 : now;
    people.set(id, { id, visits, start: visits[0].t0, end, travel });
  }
  return { people, places, located, unlocated };
}

/** When the move from visit k to k + 1 starts. */
const departure = (route, k) => {
  const a = route.visits[k], b = route.visits[k + 1];
  return Math.max(a.t1, b.t0 - Math.min(route.travel ?? TRAVEL, (b.t0 - a.t1) / 2));
};

const ease = (f) => (f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2);

export function positionAt(route, t) {
  if (!route || t < route.start || t > route.end) return null;
  const v = route.visits;
  let k = 0;
  while (k + 1 < v.length && v[k + 1].t0 <= t) k++;
  if (k + 1 < v.length) {
    const dep = departure(route, k), arr = v[k + 1].t0;
    if (t >= dep && arr > dep) return { from: v[k].loc, to: v[k + 1].loc, f: ease((t - dep) / (arr - dep)), visit: k, moving: true };
  }
  return { lat: v[k].loc.lat, lon: v[k].loc.lon, loc: v[k].loc, visit: k, moving: false };
}

export function legsUntil(route, t = Infinity) {
  const out = [];
  const v = route?.visits || [];
  for (let k = 0; k + 1 < v.length; k++) {
    const dep = departure(route, k), arr = v[k + 1].t0;
    if (t < dep) break;
    out.push({ from: v[k].loc, to: v[k + 1].loc, depart: dep, arrive: arr, f: t >= arr ? 1 : ease((t - dep) / Math.max(1e-9, arr - dep)), k });
  }
  return out;
}

/** Bounds around most of the given points (weights: how many events), leaving out the few far away. */
export function coreBounds(points, keep = 0.92) {
  const pts = points.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  if (!pts.length) return null;
  const q = (vals, f) => {
    const s = [...vals].sort((a, b) => a.v - b.v);
    const total = s.reduce((n, x) => n + x.w, 0);
    let acc = 0;
    for (const x of s) { acc += x.w; if (acc >= total * f) return x.v; }
    return s.at(-1).v;
  };
  const lo = (1 - keep) / 2, hi = 1 - lo;
  const lats = pts.map((p) => ({ v: p.lat, w: p.w || 1 })), lons = pts.map((p) => ({ v: p.lon, w: p.w || 1 }));
  let s = q(lats, lo), n = q(lats, hi), w = q(lons, lo), e = q(lons, hi);
  // a single town: show its surroundings
  const pad = 0.15;
  if (n - s < pad) { s -= pad; n += pad; }
  if (e - w < pad) { w -= pad; e += pad; }
  return [[s, w], [n, e]];
}
