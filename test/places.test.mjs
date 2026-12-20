// Places on the map: which names the tree uses, keeping where they are, the site's places.json, and
// the geocoder (Claude's reading of the names and OpenStreetMap's search, both replaced here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { collectPlaces, placeKey, setPlace, resetPlace, placeRow, placesJson, listPlaces, placeSummary } from '../core/places.mjs';
import { geocodePlaces, decide, buildCases, caseText, distanceKm, searchNominatim, userAgent } from '../server/geocode.mjs';
import { tmpdir } from './helpers.mjs';

const freshDb = () => openDb(path.join(tmpdir('places'), 'p.fkdb'));

const TREE = {
  people: {
    I1: { id: 'I1', events: [
      { type: 'birth', date: { year: 1880 }, place: 'MILLBROOK', placeLabel: 'MILLBROOK' },
      { type: 'death', date: { year: 1950 }, place: 'Riverton' },
    ], residences: [{ place: 'Millbrook', from: 1900, to: 1920 }] },
    I2: { id: 'I2', events: [{ type: 'birth', date: { raw: 'ABT 1905' }, place: 'Millbrook' }, { type: 'occupation', value: 'smith' }],
      research: { findings: [{ kind: 'event', eventType: 'census', date: { iso: '1921-06-19' }, place: 'Old Harbour' }, { kind: 'note', place: 'Ignored' }] } },
  },
  families: { F1: { id: 'F1', husband: 'I1', wife: 'I3', events: [{ type: 'marriage', date: { year: 1902 }, placeLabel: 'Riverton  Church' }] } },
};

test('the place names the map uses: events, family events, research events and homes; one key whatever the case', () => {
  const pl = collectPlaces(TREE);
  assert.deepEqual([...pl.keys()].sort(), ['millbrook', 'old harbour', 'riverton', 'riverton church']);
  const mb = pl.get('millbrook');
  assert.equal(mb.count, 3);
  assert.equal(mb.name, 'Millbrook', 'the spelling used most, and not the one in capitals among equals');
  assert.deepEqual([...mb.names].sort(), ['MILLBROOK', 'Millbrook']);
  assert.deepEqual(mb.uses.map((u) => [u.type, u.year]), [['birth', 1880], ['residence', 1900], ['birth', 1905]]);
  assert.equal(pl.get('old harbour').uses[0].year, 1921);
  assert.deepEqual(pl.get('riverton church').uses[0].people, ['I1', 'I3']);
  assert.equal(placeKey('  Riverton \t Church '), 'riverton church');
});

test('setting a place: checked, audited, given to the site under every spelling, and forgotten again', () => {
  const db = freshDb();
  assert.throws(() => setPlace(db, 'Millbrook', { lat: 95, lon: 1 }), /latitude/);
  assert.throws(() => setPlace(db, '', { lat: 1, lon: 1 }), /name/);
  assert.throws(() => setPlace(db, 'Millbrook', { status: 'somewhere', lat: 1, lon: 1 }), /status/);
  const r = setPlace(db, 'millbrook', { lat: 51.123456789, lon: -2.5, kind: 'nowhere' }, 'admin');
  assert.equal(r.lat, 51.123457);
  assert.equal(r.kind, 'town', 'an unknown kind becomes town');
  assert.equal(r.source, 'manual');
  setPlace(db, 'Old Harbour', { status: 'not-a-place' });
  const json = placesJson(db, TREE);
  assert.deepEqual(json.places, { MILLBROOK: [51.123457, -2.5, 'town'], Millbrook: [51.123457, -2.5, 'town'] });
  const log = db.auditLog(10);
  assert.ok(log.some((a) => a.action === 'place.set' && a.entity_id === 'millbrook' && a.actor === 'admin' && a.detail.after.lat === 51.123457));
  const s = placeSummary(listPlaces(db, TREE));
  assert.deepEqual([s.names, s.found, s.notAPlace, s.waiting, s.uses, s.usesFound], [4, 1, 1, 2, 6, 3]);
  assert.equal(resetPlace(db, 'MILLBROOK'), true);
  assert.equal(placeRow(db, 'Millbrook'), null);
  assert.equal(resetPlace(db, 'Millbrook'), false);
  assert.ok(db.auditLog(1)[0].action === 'place.reset');
  db.close();
});

test('the demo family comes with its places, so its map works without looking anything up', () => {
  const db = freshDb();
  loadDemo(db);
  const tree = JSON.parse(treeJson(db).json);
  const s = placeSummary(listPlaces(db, tree));
  assert.equal(s.waiting, 0, 'every demo place name has a row');
  assert.equal(s.found, s.names);
  const json = placesJson(db, tree);
  assert.ok(json.places['Toledo, Ohio, USA']);
  assert.equal(json.places.Europe[2], 'country');
  db.close();
});

// ---------- the geocoder ----------
const answer = (n, o) => ({ n, isPlace: true, name: null, query: null, countryCode: null, kind: 'town', lat: null, lon: null, confidence: 'high', note: null, ...o });

test('deciding where a place is: OpenStreetMap near Claude\'s estimate, else the estimate, else not found', () => {
  const est = answer(1, { query: 'Millbrook', lat: 51.5, lon: -2.6 });
  assert.equal(decide(est, [{ lat: 40, lon: -80, label: 'Millbrook, USA' }, { lat: 51.45, lon: -2.58, label: 'Millbrook, England' }]).label, 'Millbrook, England', 'the first result near the estimate');
  const far = decide(est, [{ lat: 40, lon: -80, label: 'Millbrook, USA' }]);
  assert.deepEqual([far.status, far.source, far.lat], ['found', 'ai', 51.5]);
  assert.match(far.note, /OpenStreetMap found "Millbrook, USA", \d+ km/);
  const unsure = decide({ ...est, confidence: 'low' }, []);
  assert.equal(unsure.status, 'missing');
  assert.equal(decide({ ...est, lat: null, lon: null }, [{ lat: 1, lon: 2, label: 'x' }]).status, 'found', 'no estimate: OpenStreetMap is taken as it is');
  assert.equal(decide(answer(1, { isPlace: false, note: 'an occupation' }), []).status, 'not-a-place');
  assert.equal(decide(null, []).status, 'missing');
  assert.equal(Math.round(distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })), 111);
});

test('what Claude reads: numbered names, other spellings, uses and the same people\'s other places; never people', () => {
  const list = [...collectPlaces(TREE).values()].map((p) => ({ ...p, names: [...p.names] }));
  const text = caseText(buildCases(list));
  assert.match(text, /^1\. Millbrook \(also written: MILLBROOK\) — used for: birth 1880, 1905; residence 1900 — the same people also: Riverton/m);
  assert.doesNotMatch(text, /I1|I2|smith/);
});

test('geocoding: batches to Claude, one OpenStreetMap search per distinct query, a second apart; hand-set places stay', async () => {
  const db = freshDb();
  setPlace(db, 'Riverton', { lat: 10, lon: 10 }, 'admin');   // by hand: never asked about
  const asked = [], searched = [], slept = [];
  const ai = async (cases) => { asked.push(cases.map((c) => c.name)); return cases.map((c) => (
    c.name === 'Millbrook' ? answer(c.n, { query: 'Millbrook, England', countryCode: 'gb', lat: 51.5, lon: -2.6 })
      : c.name === 'Riverton Church' ? answer(c.n, { query: 'Millbrook, England', countryCode: 'gb', kind: 'exact', lat: 51.5, lon: -2.6 })
        : answer(c.n, { query: 'Old Harbour', lat: 10, lon: 10, confidence: 'low' }))); };
  const search = async (q, { countryCode }) => { searched.push([q, countryCode]); return q === 'Old Harbour' ? [] : [{ lat: 51.46, lon: -2.59, label: 'Millbrook, Somerset, England' }]; };
  const progress = [];
  const r = await geocodePlaces(db, TREE, { ai, search, sleep: async (ms) => { slept.push(ms); }, now: () => 5000, minIntervalMs: 1000, actor: 'admin', onProgress: (p) => progress.push(p.phase) });
  assert.equal(asked.length, 1, 'one batch');
  assert.deepEqual(asked[0].sort(), ['Millbrook', 'Old Harbour', 'Riverton Church']);
  assert.deepEqual(searched.sort(), [['Millbrook, England', 'gb'], ['Old Harbour', null]], 'the same query is searched once');
  assert.equal(slept.length, 1);
  assert.equal(slept[0], 1000, 'a second between searches');
  assert.deepEqual([r.looked, r.found, r.missing, r.byAi], [3, 2, 1, 0]);
  assert.equal(placeRow(db, 'Riverton Church').kind, 'exact');
  assert.equal(placeRow(db, 'Riverton').source, 'manual');
  assert.equal(placeRow(db, 'Old Harbour').status, 'missing');
  assert.ok(progress.includes('ai') && progress.includes('search') && progress.at(-1) === 'done');
  assert.ok(db.auditLog(5).some((a) => a.action === 'place.geocode.done' && a.detail.found === 2));

  // again: nothing new; scope missing looks for the one not found
  asked.length = 0;
  assert.equal((await geocodePlaces(db, TREE, { ai, search, sleep: async () => {} })).looked, 0);
  assert.equal(asked.length, 0);
  const again = await geocodePlaces(db, TREE, { ai, search, sleep: async () => {}, scope: 'missing' });
  assert.equal(again.looked, 1);
  assert.deepEqual(asked, [['Old Harbour']]);
  db.close();
});

test('geocoding stops when OpenStreetMap refuses, and keeps what it found; a failed Claude batch is left for later', async () => {
  const db = freshDb();
  let n = 0;
  const search = async () => { if (++n === 2) throw Object.assign(new Error('OpenStreetMap refused the search (HTTP 429); try again later.'), { stop: true }); return [{ lat: 1, lon: 1, label: 'Somewhere' }]; };
  const ai = async (cases) => cases.map((c) => answer(c.n, { query: c.name }));
  const r = await geocodePlaces(db, TREE, { ai, search, sleep: async () => {}, minIntervalMs: 0 });
  assert.equal(r.found, 1);
  assert.match(r.errors[0], /429/);
  assert.equal(listPlaces(db, TREE).filter((p) => !p.place).length, 3, 'the rest waits for the next run');
  const failing = await geocodePlaces(db, TREE, { ai: async () => { throw new Error('no credentials'); }, search, sleep: async () => {} });
  assert.deepEqual([failing.found, failing.errors[0]], [0, 'no credentials']);
  db.close();
});

test('geocoding: when the whole query finds nothing near, the settlement alone is searched, and still has to be near', async () => {
  const db = freshDb();
  const searched = [];
  const ai = async (cases) => cases.map((c) => answer(c.n, c.name === 'Millbrook'
    ? { query: 'Millbrook, Isle of Somewhere, England', countryCode: 'gb', lat: 51.5, lon: -2.6 }
    : { query: `${c.name}, Nowhere Island`, countryCode: 'gb', lat: 51.5, lon: -2.6 }));
  const search = async (q) => { searched.push(q); return q === 'Millbrook' ? [{ lat: 51.46, lon: -2.59, label: 'Millbrook, Somerset, England' }] : q === 'Riverton' ? [{ lat: 40, lon: -80, label: 'Riverton, far away' }] : []; };
  await geocodePlaces(db, TREE, { ai, search, sleep: async () => {}, minIntervalMs: 0 });
  assert.ok(searched.includes('Millbrook, Isle of Somewhere, England') && searched.includes('Millbrook'));
  assert.deepEqual([placeRow(db, 'Millbrook').source, placeRow(db, 'Millbrook').lat], ['osm', 51.46]);
  assert.equal(placeRow(db, 'Riverton').source, 'ai', 'a same-named place far away is not taken');
  db.close();
});

test('the OpenStreetMap search sends a User-Agent, the country and the query, and reads the results', async () => {
  let seen = null;
  const fetchFn = async (url, opts) => { seen = { url: String(url), ua: opts.headers['User-Agent'] }; return { ok: true, status: 200, json: async () => [{ lat: '51.4', lon: '-2.5', display_name: 'Millbrook, England', addresstype: 'village' }, { lat: 'x' }] }; };
  const r = await searchNominatim('Millbrook, England', { countryCode: 'GB', contact: 'owner@example.org', fetchFn });
  assert.deepEqual(r, [{ lat: 51.4, lon: -2.5, label: 'Millbrook, England', type: 'village' }]);
  assert.match(seen.url, /^https:\/\/nominatim\.openstreetmap\.org\/search\?format=jsonv2&limit=5&q=Millbrook%2C\+England&accept-language=en&countrycodes=gb$/);
  assert.match(seen.ua, /^familykeeper\/\S+ \(self-hosted family history site; owner@example\.org\)$/);
  assert.doesNotMatch(userAgent(), /;/);
  await assert.rejects(searchNominatim('x', { fetchFn: async () => ({ ok: false, status: 429 }) }), (e) => e.stop === true);
});
