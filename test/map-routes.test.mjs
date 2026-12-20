// The map's model of where people were (site/js/map/routes.js): visits, moves, positions in time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeIndex, buildRoutes, positionAt, legsUntil, coreBounds, placeTitle } from '../site/js/map/routes.js';

const PLACES = { places: { Millbrook: [51.4, -2.6, 'town'], MILLBROOK: [51.4, -2.6, 'town'], Riverton: [41.5, -81.7, 'town'], Albion: [54, -2, 'country'] } };
const locate = placeIndex(PLACES);
const ev = (people, type, yf, place, cat = type === 'marriage' ? 'marriage' : type === 'birth' ? 'birth' : type === 'death' ? 'death' : 'life') => ({ people, type, cat, yf, place });

test('place names are found whatever their case or spacing; spellings of one place share one location', () => {
  assert.equal(locate('millbrook  ').id, locate('MILLBROOK').id);
  assert.equal(locate('Nowhere'), null);
  assert.equal(locate(''), null);
});

test('a life as visits: own events, children\'s births and homes; a move happens in the last part of the gap', () => {
  const events = [
    ev(['A'], 'birth', 1880.5, 'Millbrook'),
    ev(['A', 'B'], 'marriage', 1904.5, 'Millbrook'),
    ev(['C'], 'birth', 1906.5, 'Riverton'),            // their child, born after they moved
    ev(['A'], 'death', 1950.5, 'Riverton'),
    ev(['A'], 'census', 1921.5, 'Nowhere'),            // a place not on the map
    ev(['B'], 'birth', 1882.5, 'Albion'),               // vague: no position for B, who has better places
  ];
  const parentsOf = (id) => (id === 'C' ? ['A', 'B'] : []);
  const lifeOf = (id) => (id === 'A' ? { died: 1950.5, deceased: true } : {});
  const { people, places, located, unlocated } = buildRoutes({ events, residences: [{ person: 'A', place: 'Riverton', from: 1930, to: 1940 }], locate, parentsOf, lifeOf, now: 2026.99 });
  assert.deepEqual([located, unlocated], [5, 1]);
  assert.equal(places.size, 3);
  const a = people.get('A');
  assert.deepEqual(a.visits.map((v) => [v.loc.id, v.t0, v.t1]), [['51.4000,-2.6000', 1880.5, 1904.5], ['41.5000,-81.7000', 1906.5, 1950.5]]);
  assert.deepEqual(a.visits[1].moments.map((m) => m.via), ['child', 'residence', 'residence', null]);
  assert.equal(a.end, 1950.75);
  assert.equal(positionAt(a, 1870), null, 'not yet on the map');
  assert.equal(positionAt(a, 1960), null, 'after death');
  assert.equal(positionAt(a, 1900).loc.id, '51.4000,-2.6000');
  assert.equal(positionAt(a, 1905.2).moving, false, 'stays after the marriage');
  assert.equal(positionAt(a, 1905.6).moving, true, 'then travels in the last year of the two, arriving for the child\'s birth');
  const mid = positionAt(a, 1906);
  assert.ok(mid.moving && mid.f > 0.4 && mid.f < 0.6);
  assert.equal(positionAt(a, 1907).loc.id, '41.5000,-81.7000');
  assert.deepEqual(legsUntil(a, 1903), []);
  assert.equal(legsUntil(a, 1906)[0].f < 1, true);
  assert.equal(legsUntil(a).length, 1);
  // B: the vague birth place is no position; B appears at the marriage
  const b = people.get('B');
  assert.equal(b.visits[0].loc.id, '51.4000,-2.6000');
  assert.equal(b.start, 1904.5);
  assert.equal(b.end, 2026.99, 'no death known and not deceased: on the map until now');
  // C, only a birth: stays there
  assert.equal(positionAt(people.get('C'), 2000).loc.id, '41.5000,-81.7000');
});

test('a child born after a parent died does not move the parent; someone with only a vague place keeps it', () => {
  const events = [ev(['P'], 'birth', 1850.5, 'Millbrook'), ev(['P'], 'death', 1890.5, 'Millbrook'), ev(['K'], 'birth', 1895.5, 'Riverton'), ev(['V'], 'birth', 1900.5, 'Albion')];
  const { people } = buildRoutes({ events, locate, parentsOf: (id) => (id === 'K' ? ['P'] : []), lifeOf: (id) => (id === 'P' ? { died: 1890.5, deceased: true } : {}) });
  assert.equal(people.get('P').visits.length, 1);
  assert.equal(people.get('V').visits[0].loc.kind, 'country');
});

test('the first view: bounds round most of the places, leaving out the odd one far away', () => {
  const pts = [...Array(20)].map((_, i) => ({ lat: 51 + i * 0.01, lon: -2 + i * 0.01, w: 3 })).concat([{ lat: 41, lon: -81, w: 1 }]);
  const [[s, w], [n, e]] = coreBounds(pts);
  assert.ok(s > 50 && n < 52 && w > -3 && e < -1, 'the far place is left out');
  const one = coreBounds([{ lat: 10, lon: 20 }]);
  assert.ok(one[1][0] - one[0][0] > 0.2, 'a single place gets surroundings');
  assert.equal(coreBounds([]), null);
});

test('a place written several ways gets one name: the written town the found label names, else the label\'s town', () => {
  const ix = placeIndex({ places: {
    'ST MARY HOSPITAL, Millbrook': [51.4, -2.6, 'town', 'Millbrook, Westshire, England'],
    'Millbrook, England': [51.4, -2.6, 'town', 'Millbrook, Westshire, England'],
    'COUNTY INFIRMARY': [52.1, -1.2, 'town', 'Riverton, Eastshire, England'],
    'Albion': [54, -2, 'country', 'Albion'],
  } });
  const loc = ix('Millbrook, England');
  assert.equal(loc.id, ix('ST MARY HOSPITAL, Millbrook').id, 'one location');
  assert.equal(placeTitle(loc, ['ST MARY HOSPITAL, Millbrook', 'Millbrook, England']), 'Millbrook');
  assert.equal(placeTitle(ix('COUNTY INFIRMARY'), ['COUNTY INFIRMARY']), 'Riverton', 'the hospital is shown as its town');
  assert.equal(placeTitle(ix('Albion'), ['Albion']), 'Albion');
  assert.equal(placeTitle({ id: 'x', kind: 'town' }, ['HIGH STREET 4, Millbrook', 'Millbrook']), 'Millbrook', 'no label: the shortest name');
});

test('an education lights up its place but is no move: the person stays where they lived', () => {
  const events = [
    ev(['A'], 'birth', 1900.5, 'Millbrook'),
    ev(['A'], 'education', 1918.5, 'Riverton'),
    ev(['A'], 'death', 1960.5, 'Millbrook'),
  ];
  const { people, places } = buildRoutes({ events, locate, lifeOf: () => ({ died: 1960.5, deceased: true }), now: 2026.99 });
  const a = people.get('A');
  assert.equal(a.visits.length, 1);
  assert.deepEqual(legsUntil(a), []);
  assert.equal(positionAt(a, 1918.5).loc.id, locate('Millbrook').id);
  assert.deepEqual(places.get(locate('Riverton').id).events.map((e) => e.type), ['education']);
});
