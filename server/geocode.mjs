// Finds where the places named in the tree are (core/places.mjs keeps the answers).
//
// Two steps for each place name not on the map yet:
//   1. Claude reads the names in batches, with how each is used and the other places of the same
//      people, and says what each one is: a clear search ("ST LUKES HOSP." -> the hospital in Toledo ->
//      "Toledo, Ohio, United States"), what kind of place, and its own estimate of where.
//   2. OpenStreetMap's Nominatim looks the search up, one request at a time and at most one a second
//      (its usage policy). A result far from Claude's estimate is not trusted: then Claude's estimate is
//      used when it was sure enough, and the place is marked as found by AI.
// Places set by hand are never touched. Both services see place names only, never people.
//
//   geocodePlaces(db, tree, { scope, limit, actor, onProgress, ai, search, sleep, now })
//     scope: 'new' (no row yet, the default) | 'missing' (also those not found before) | 'all' (all but hand-set)
//     ai / search / sleep: replaceable for tests

import { collectPlaces, placeRows, setPlace } from '../core/places.mjs';
import * as z from 'zod/v4';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return '0'; } })();
/** Nominatim asks every client to say who it is; the setting places.contact (an e-mail or a web address) adds a contact. */
export const userAgent = (contact = '') => `familykeeper/${VERSION} (self-hosted family history site${contact ? `; ${String(contact).replace(/[^\x20-\x7e]/g, '').slice(0, 100)}` : ''})`;
export const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
export const MIN_INTERVAL_MS = 1100;
export const BATCH = 50;
export const PROMPT_VERSION = 'places-v2';
export const DEFAULT_MODEL = 'claude-opus-5-5';

// how far (km) OpenStreetMap's answer may lie from Claude's estimate, by kind of place
const TRUST_KM = { exact: 40, town: 60, area: 250, country: 1500 };

export const Answer = z.object({
  places: z.array(z.object({
    n: z.number().int().describe('the number of the place name in the list'),
    isPlace: z.boolean().describe('false when the text is not a place at all (an occupation, a note, a date)'),
    name: z.string().nullable().describe('what the place is, in a few words, with its present-day name'),
    query: z.string().nullable().describe('a search for OpenStreetMap: the settlement (or the well-known building) plus region and country, e.g. "Sigtuna, Uppsala län, Sweden"'),
    countryCode: z.string().nullable().describe('ISO 3166-1 alpha-2 code of the present-day country, lower case'),
    kind: z.enum(['exact', 'town', 'area', 'country']).describe('exact: a building or address; town: a village, town, city, parish or farm; area: an island, district, county, state or region; country: a country or larger'),
    lat: z.number().nullable().describe('your own estimate of the latitude'),
    lon: z.number().nullable().describe('your own estimate of the longitude'),
    confidence: z.enum(['high', 'medium', 'low']).describe('how sure you are which place is meant'),
    note: z.string().nullable(),
  })),
});

export const SYSTEM = `You place the names of places from a family tree on a map.

Each place name comes with a number, how it is used in the tree (events and years) and other places where the same people lived. The names were typed by many people over many years: in capitals, abbreviated, misspelled, in an old spelling or a former country's name, or naming a building (a hospital, church, cemetery, town hall) instead of the town. Use the other places as context to choose between places that share a name, and give the present-day location.

For every number in the list, answer:
- isPlace: false when the text is not a place at all.
- name: what the place is, in a few words ("the hospital in Toledo, Ohio", "Kecskemét, Hungary").
- query: what to search for in OpenStreetMap to find it: the settlement plus region and country, in the local language. For a building give the town it is in, unless the building itself is well known. Leave out words like parish or county when the settlement name alone finds it, and leave out islands and historical districts: an OpenStreetMap search matches every word against the place's address, and an island is not part of one. Spell the settlement as it is written today.
- countryCode, kind, and your own estimate of lat and lon (to two decimals is enough).
- confidence: high when the place is clear, medium when it is probably right, low when you are guessing.

{{familyContext}}`;

/** The cases Claude reads: number, name, other spellings, uses, the same people's other places. */
export function buildCases(list) {
  const placesOf = new Map();   // person -> place names
  for (const p of list) for (const u of p.uses) for (const id of u.people) {
    if (!placesOf.has(id)) placesOf.set(id, new Map());
    const m = placesOf.get(id);
    m.set(p.name, (m.get(p.name) || 0) + 1);
  }
  return list.map((p, i) => {
    const uses = new Map();
    for (const u of p.uses) { const k = u.type; if (!uses.has(k)) uses.set(k, []); if (u.year) uses.get(k).push(u.year); }
    const used = [...uses.entries()].map(([type, years]) => {
      const ys = [...new Set(years)].sort((a, b) => a - b);
      return `${type}${ys.length ? ` ${ys.length > 3 ? `${ys[0]}–${ys.at(-1)}` : ys.join(', ')}` : ''}`;
    });
    const near = new Map();
    for (const u of p.uses) for (const id of u.people) for (const [name, n] of placesOf.get(id) || []) if (name !== p.name) near.set(name, (near.get(name) || 0) + n);
    const others = [...near.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name);
    return { n: i + 1, name: p.name, spellings: p.names.filter((s) => s !== p.name).slice(0, 3), used: used.slice(0, 4), others };
  });
}

export const caseText = (cases) => cases.map((c) => `${c.n}. ${c.name}${c.spellings.length ? ` (also written: ${c.spellings.join('; ')})` : ''}`
  + ` — used for: ${c.used.join('; ') || 'unknown'}${c.others.length ? ` — the same people also: ${c.others.join('; ')}` : ''}`).join('\n');

let client = null;
/** Ask Claude about one batch of cases; returns the answers by number. */
export async function askClaude(cases, { model = DEFAULT_MODEL, familyContext = '' } = {}) {
  if (!client) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    client = new Anthropic();
  }
  const { betaZodOutputFormat } = await import('@anthropic-ai/sdk/helpers/beta/zod');
  const response = await client.beta.messages.parse({
    model,
    max_tokens: 32000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium', format: betaZodOutputFormat(Answer) },
    system: SYSTEM.replace('{{familyContext}}', familyContext ? `About this family: ${familyContext.trim()}` : '').trim(),
    messages: [{ role: 'user', content: `Place names (${cases.length}):\n${caseText(cases)}` }],
  });
  if (response.stop_reason === 'refusal') throw new Error('The model declined to look at these place names.');
  if (response.stop_reason === 'max_tokens') throw new Error('The answer was cut off (max_tokens).');
  if (!response.parsed_output) throw new Error('The answer did not match the expected format.');
  return response.parsed_output.places;
}

/** Look a search up in Nominatim. Returns [{ lat, lon, label, type }]; throws { stop: true } when refused. */
export async function searchNominatim(query, { countryCode = null, contact = '', fetchFn = fetch } = {}) {
  const u = new URL(NOMINATIM);
  u.searchParams.set('format', 'jsonv2');
  u.searchParams.set('limit', '5');
  u.searchParams.set('q', query);
  u.searchParams.set('accept-language', 'en');
  if (countryCode && /^[a-z]{2}$/i.test(countryCode)) u.searchParams.set('countrycodes', countryCode.toLowerCase());
  const res = await fetchFn(u, { headers: { 'User-Agent': userAgent(contact), Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (res.status === 429 || res.status === 403) throw Object.assign(new Error(`OpenStreetMap refused the search (HTTP ${res.status}); try again later.`), { stop: true });
  if (!res.ok) throw new Error(`OpenStreetMap search failed (HTTP ${res.status})`);
  const list = await res.json();
  return (Array.isArray(list) ? list : []).map((r) => ({ lat: Number(r.lat), lon: Number(r.lon), label: r.display_name || null, type: r.addresstype || r.type || null }))
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon));
}

export function distanceKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const validLatLon = (a) => a && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Math.abs(a.lat) <= 90 && Math.abs(a.lon) <= 180 && !(a.lat === 0 && a.lon === 0);

/** Decide where one place is from Claude's answer and OpenStreetMap's results. Returns a setPlace value. */
export function decide(answer, results) {
  if (!answer) return { status: 'missing', source: 'ai', note: 'Claude gave no answer for this name' };
  if (!answer.isPlace) return { status: 'not-a-place', source: 'ai', note: answer.note || answer.name || null, query: answer.query };
  const kind = answer.kind || 'town';
  const est = validLatLon(answer) ? { lat: answer.lat, lon: answer.lon } : null;
  const limit = TRUST_KM[kind] ?? 60;
  const base = { kind, query: answer.query };
  const near = (results || []).find((r) => !est || distanceKm(est, r) <= limit);
  if (near) return { ...base, status: 'found', lat: near.lat, lon: near.lon, label: near.label || answer.name, source: 'osm', note: answer.confidence === 'low' ? `Claude was not sure which place is meant${answer.note ? `: ${answer.note}` : ''}` : (answer.note || null) };
  const far = results?.[0];
  const farNote = far ? `OpenStreetMap found "${far.label}", ${Math.round(distanceKm(est, far))} km from where Claude expected it` : 'OpenStreetMap did not find it';
  if (est && answer.confidence !== 'low') return { ...base, status: 'found', lat: est.lat, lon: est.lon, label: answer.name, source: 'ai', note: `${farNote}; Claude's estimate is used${answer.note ? `. ${answer.note}` : ''}` };
  return { ...base, status: 'missing', source: answer.query ? 'osm' : 'ai', label: answer.name, note: `${farNote}${answer.note ? `. ${answer.note}` : ''}` };
}

/**
 * Find the places of the tree that are not on the map yet. Returns { looked, found, missing, notAPlace, errors }.
 * onProgress({ phase: 'ai' | 'search' | 'done', done, total }) is called as it goes.
 */
export async function geocodePlaces(db, tree, {
  scope = 'new', limit = Infinity, actor = 'cli', onProgress = () => {},
  ai = null, search = searchNominatim, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), minIntervalMs = MIN_INTERVAL_MS, now = Date.now,
} = {}) {
  const rows = placeRows(db);
  const wanted = (p) => {
    const r = rows.get(p.key);
    if (!r) return true;
    if (r.source === 'manual') return false;
    return scope === 'all' || (scope === 'missing' && r.status === 'missing');
  };
  const all = [...collectPlaces(tree).values()].map((p) => ({ ...p, names: [...p.names] }));
  const todo = all.filter(wanted).sort((a, b) => b.count - a.count).slice(0, limit);
  const out = { looked: todo.length, found: 0, byAi: 0, missing: 0, notAPlace: 0, errors: [] };
  if (!todo.length) { onProgress({ phase: 'done', done: 0, total: 0 }); return out; }

  const ask = ai || ((cases) => askClaude(cases, { model: db.setting('places.model') || db.setting('ai.model') || DEFAULT_MODEL, familyContext: db.setting('ai.familyContext') || '' }));
  // the other places of the same people help tell same-named places apart: give Claude the whole tree's
  const cases = buildCases(all);
  const caseOf = new Map(all.map((p, i) => [p.key, cases[i]]));
  const answers = new Map();
  for (let i = 0; i < todo.length; i += BATCH) {
    onProgress({ phase: 'ai', done: i, total: todo.length });
    const batch = todo.slice(i, i + BATCH).map((p, j) => ({ ...caseOf.get(p.key), n: j + 1, key: p.key }));
    let got;
    try { got = await ask(batch.map(({ key, ...c }) => c)); }
    catch (e) { out.errors.push(String(e?.message || e)); break; }
    for (const a of got || []) { const c = batch[a.n - 1]; if (c) answers.set(c.key, a); }
  }

  let last = -Infinity;
  const cache = new Map();
  const lookup = async (a) => {
    const k = `${a.countryCode || ''}|${a.query.toLowerCase()}`;
    if (cache.has(k)) return cache.get(k);
    const wait = minIntervalMs - (now() - last);
    if (wait > 0) await sleep(wait);
    last = now();
    try { const r = await search(a.query, { countryCode: a.countryCode, contact: db.setting('places.contact') || '' }); cache.set(k, r); return r; }
    finally { last = now(); }
  };
  let done = 0;
  for (const p of todo) {
    onProgress({ phase: 'search', done: done++, total: todo.length });
    const a = answers.get(p.key);
    if (!a) continue;   // Claude's batch failed: leave it for the next run
    let results = [];
    if (a.isPlace && a.query) {
      try {
        results = await lookup(a);
        // nothing near Claude's estimate: an island or old district in the query can make the search miss, so try the
        // settlement alone (the first part); decide() still keeps only a result near the estimate
        const first = a.query.split(',')[0].trim();
        if (first && first !== a.query.trim() && validLatLon(a) && decide(a, results).source !== 'osm') results = [...results, ...await lookup({ ...a, query: first })];
      } catch (e) { out.errors.push(String(e?.message || e)); if (e.stop) break; continue; }
    }
    if (placeRows(db).get(p.key)?.source === 'manual') continue;   // set by hand while this ran
    const v = decide(a, results);
    setPlace(db, p.name, v, actor);
    if (v.status === 'found') { out.found++; if (v.source === 'ai') out.byAi++; } else if (v.status === 'missing') out.missing++; else out.notAPlace++;
  }
  onProgress({ phase: 'done', done: todo.length, total: todo.length });
  db.audit(actor, 'place.geocode.done', null, null, { scope, looked: out.looked, found: out.found, byAi: out.byAi, missing: out.missing, notAPlace: out.notAPlace, errors: out.errors.length, prompt: PROMPT_VERSION });
  return out;
}
