// The colour map's look (site/js/map/style.js): only the layers that help to find a place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { baseStyle, TILES, GLYPHS } from '../site/js/map/style.js';

const ALLOWED = new Set(['landcover', 'landuse', 'water', 'waterway', 'boundary', 'transportation', 'water_name', 'place']);

for (const dark of [false, true]) {
  test(`the ${dark ? 'dark' : 'light'} map: land, water, borders, main roads and names, nothing else`, () => {
    const s = baseStyle(dark);
    assert.equal(s.version, 8);
    assert.deepEqual(Object.keys(s.sources), ['omt']);
    assert.equal(s.sources.omt.url, TILES);
    assert.equal(s.glyphs, GLYPHS);
    assert.equal(s.sprite, undefined, 'no symbols, so no sprite');
    const ids = s.layers.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length, 'layer ids are unique');
    for (const l of s.layers) {
      if (l.type === 'background') continue;
      assert.ok(ALLOWED.has(l['source-layer']), `${l.id} reads ${l['source-layer']}`);
      if (l.type === 'symbol') {
        assert.equal(l.layout['icon-image'], undefined, `${l.id} has no icon`);
        for (const f of l.layout['text-font']) assert.match(f, /^Noto Sans (Regular|Bold|Italic)$/);
      }
    }
    // roads: only motorways, trunk and primary roads
    const roads = s.layers.filter((l) => l['source-layer'] === 'transportation').flatMap((l) => l.filter[1][2]);
    assert.deepEqual(roads.sort(), ['motorway', 'primary', 'trunk']);
  });
}

test('the site may fetch the map data from OpenFreeMap, and nothing else new', () => {
  const server = fs.readFileSync(new URL('../server/server.mjs', import.meta.url), 'utf8');
  assert.match(server, /connect-src 'self' https:\/\/tiles\.openfreemap\.org;/);
  assert.ok(TILES.startsWith('https://tiles.openfreemap.org/') && GLYPHS.startsWith('https://tiles.openfreemap.org/'));
});

test('MapLibre is shipped with the site, with its licence', () => {
  for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css', 'LICENSE.txt']) {
    assert.ok(fs.statSync(new URL(`../site/vendor/maplibre/${f}`, import.meta.url)).size > 1000, f);
  }
});
