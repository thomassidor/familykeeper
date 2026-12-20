// Places on the map: every place named in the tree, and where it is (the places table, migration 7).
//
//   collectPlaces(tree)        the place names the map uses, with how often and how each is used
//   placeKey(name)             the key a name is kept under: no case, no extra spaces ("BRISTOL" = "Bristol")
//   listPlaces(db, tree)       every place name of the tree with its row (or none yet), most used first
//   setPlace(db, name, {…})    put a place on the map by hand (or from the geocoder); audited
//   resetPlace(db, name)       forget where it is, so the geocoder looks for it again
//   placesJson(db, tree)       what the site reads as data/places.json: { places: { "<name>": [lat, lon, kind, label] } }
//                              (label: what the place was found as, e.g. the town a hospital is in; may be missing)
//
// The names are those the site places on the map (site/js/views/map.js): the place of every event of
// a person or family (placeLabel, else place), of every event found in research, and every residence.

const arr = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const now = () => new Date().toISOString();

export const KINDS = ['exact', 'town', 'area', 'country'];
export const STATUSES = ['found', 'missing', 'not-a-place'];

export const placeKey = (name) => String(name ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

const yearOf = (d) => {
  if (!d) return null;
  if (Number.isInteger(d.year)) return d.year;
  const m = String(d.iso || d.raw || d).match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? Number(m[1]) : null;
};

/**
 * The place names the map uses: Map key -> { name, names: Set, count, uses: [{ type, year, people: [ids] }] }.
 * `name` is the spelling used most often.
 */
export function collectPlaces(tree) {
  const out = new Map();
  const spellings = new Map();
  const add = (raw, use) => {
    const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!name) return;
    const key = placeKey(name);
    if (!out.has(key)) { out.set(key, { key, name, names: new Set(), count: 0, uses: [] }); spellings.set(key, new Map()); }
    const p = out.get(key);
    p.names.add(name);
    p.count++;
    p.uses.push(use);
    const s = spellings.get(key);
    s.set(name, (s.get(name) || 0) + 1);
  };
  const t = obj(tree);
  for (const p of Object.values(obj(t.people))) {
    for (const e of arr(p?.events)) add(e?.placeLabel || e?.place, { type: e?.type || 'event', year: yearOf(e?.date), people: [p.id] });
    for (const f of arr(p?.research?.findings)) if (f?.kind === 'event' && f.place) add(f.place, { type: f.eventType || 'event', year: yearOf(f.date), people: [p.id] });
    for (const r of arr(p?.residences)) add(r?.place, { type: 'residence', year: r?.from ?? arr(r?.years)[0] ?? null, people: [p.id] });
  }
  for (const f of Object.values(obj(t.families))) {
    const people = [f?.husband, f?.wife].filter(Boolean);
    for (const e of arr(f?.events)) add(e?.placeLabel || e?.place, { type: e?.type || 'event', year: yearOf(e?.date), people });
  }
  for (const [key, s] of spellings) {
    // the most used spelling; among equals the one not in capitals
    out.get(key).name = [...s.entries()].sort((a, b) => b[1] - a[1] || (a[0] === a[0].toUpperCase()) - (b[0] === b[0].toUpperCase()))[0][0];
  }
  return out;
}

const ROW = (r) => r && {
  key: r.key, name: r.name, status: r.status, lat: r.lat, lon: r.lon, kind: r.kind, label: r.label, query: r.query,
  source: r.source, note: r.note, updatedAt: r.updated_at, updatedBy: r.updated_by,
};

export const placeRow = (db, name) => ROW(db.raw.prepare('SELECT * FROM places WHERE key = ?').get(placeKey(name))) || null;
export const placeRows = (db) => new Map(db.raw.prepare('SELECT * FROM places').all().map((r) => [r.key, ROW(r)]));

/** Every place name of the tree with where it is: [{ key, name, names, count, uses, place: row | null }], most used first. */
export function listPlaces(db, tree) {
  const rows = placeRows(db);
  return [...collectPlaces(tree).values()]
    .map((p) => ({ ...p, names: [...p.names], place: rows.get(p.key) || null }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const num = (v, lo, hi, what) => {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n) || n < lo || n > hi) throw bad(`${what} must be a number from ${lo} to ${hi}`);
  return Math.round(n * 1e6) / 1e6;
};
const text = (v, max = 300) => (v == null || v === '' ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || null);

/**
 * Store where a place is. `place`: { status = 'found', lat, lon, kind, label, query, source = 'manual', note }.
 * A place found by hand (source manual) is never replaced by the geocoder.
 */
export function setPlace(db, name, place, actor = 'cli', extra = {}) {
  const n = text(name, 500);
  if (!n) throw bad('give the place name');
  const status = place.status || 'found';
  if (!STATUSES.includes(status)) throw bad(`status must be ${STATUSES.join(', ')}`);
  const found = status === 'found';
  const v = {
    key: placeKey(n), name: n, status,
    lat: found ? num(place.lat, -90, 90, 'latitude') : null,
    lon: found ? num(place.lon, -180, 180, 'longitude') : null,
    kind: found ? (KINDS.includes(place.kind) ? place.kind : 'town') : null,
    label: text(place.label), query: text(place.query), source: text(place.source, 20) || 'manual', note: text(place.note, 500),
  };
  const before = placeRow(db, n);
  db.raw.prepare(`INSERT INTO places (key, name, status, lat, lon, kind, label, query, source, note, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET name = excluded.name, status = excluded.status, lat = excluded.lat, lon = excluded.lon, kind = excluded.kind,
      label = excluded.label, query = excluded.query, source = excluded.source, note = excluded.note, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(v.key, v.name, v.status, v.lat, v.lon, v.kind, v.label, v.query, v.source, v.note, now(), String(actor));
  const brief = (r) => r && { status: r.status, lat: r.lat, lon: r.lon, kind: r.kind, label: r.label, source: r.source };
  db.audit(actor, 'place.set', 'place', v.key, { name: v.name, before: brief(before), after: brief(v), ...extra });
  return placeRow(db, n);
}

/** Forget where a place is (the geocoder looks for it again). Returns whether there was a row. */
export function resetPlace(db, name, actor = 'cli', extra = {}) {
  const before = placeRow(db, name);
  if (!before) return false;
  db.raw.prepare('DELETE FROM places WHERE key = ?').run(before.key);
  db.audit(actor, 'place.reset', 'place', before.key, { name: before.name, before: { status: before.status, lat: before.lat, lon: before.lon, kind: before.kind, label: before.label, source: before.source }, ...extra });
  return true;
}

/** For the site (data/places.json): every place name in `tree` that is on the map, under each of its spellings. */
export function placesJson(db, tree) {
  const rows = placeRows(db);
  const places = {};
  for (const p of collectPlaces(tree).values()) {
    const r = rows.get(p.key);
    if (r?.status !== 'found' || r.lat == null) continue;
    for (const name of p.names) places[name] = r.label ? [r.lat, r.lon, r.kind || 'town', r.label] : [r.lat, r.lon, r.kind || 'town'];
  }
  return { places };
}

/** Numbers for the admin page and `familykeeper places`: how many names are on the map, missing, waiting. */
export function placeSummary(list) {
  const s = { names: list.length, found: 0, missing: 0, notAPlace: 0, waiting: 0, uses: 0, usesFound: 0 };
  for (const p of list) {
    s.uses += p.count;
    const st = p.place?.status;
    if (st === 'found') { s.found++; s.usesFound += p.count; } else if (st === 'missing') s.missing++; else if (st === 'not-a-place') s.notAPlace++; else s.waiting++;
  }
  return s;
}
