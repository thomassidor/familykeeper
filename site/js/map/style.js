// The look of the colour map under Map: OpenFreeMap's vector tiles (OpenMapTiles' layers, from
// OpenStreetMap), drawn with only what helps to find a place: land, woods, water, borders, the main
// roads (more of them the closer you look) and the names of countries, regions, towns and villages. No buildings, symbols, road numbers,
// street names, small roads, paths, railways or land use. Names are as they are written there.
//
//   baseStyle(dark) -> a MapLibre style, in the site's light or dark colours
//
// Zoom levels here are MapLibre's: one less than the tile map's in ./slippy.js.

export const TILES = 'https://tiles.openfreemap.org/planet';
export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

const LIGHT = {
  land: '#f4efe4', wood: 'rgba(150, 185, 120, .32)', grass: 'rgba(175, 200, 140, .22)', ice: '#fbfbf8', town: 'rgba(200, 185, 165, .2)',
  water: '#aecbe3', waterText: '#4f6f92', border: '#8c8476', region: '#c3b9a8',
  motorway: '#e8b977', road: '#efdcb0', text: '#3d3830', textSoft: '#6d6658', halo: 'rgba(244, 239, 228, .9)',
};
const DARK = {
  land: '#1b2330', wood: 'rgba(95, 130, 90, .22)', grass: 'rgba(105, 135, 95, .14)', ice: '#26303d', town: 'rgba(150, 150, 140, .1)',
  water: '#22344a', waterText: '#7f9cbd', border: '#7c8594', region: '#465263',
  motorway: '#7a6542', road: '#4c483d', text: '#d9d2c3', textSoft: '#a29b8e', halo: 'rgba(27, 35, 48, .9)',
};

const NAME = ['coalesce', ['get', 'name:latin'], ['get', 'name']];
const is = (key, ...values) => ['match', ['get', key], values, true, false];
const notTunnel = ['!=', ['get', 'brunnel'], 'tunnel'];

export function baseStyle(dark) {
  const C = dark ? DARK : LIGHT;
  const label = (id, filter, { minzoom = 0, maxzoom = 24, font = 'Noto Sans Regular', size, color = C.text, upper = false, spacing = 0 }) => ({
    id, type: 'symbol', source: 'omt', 'source-layer': 'place', filter, minzoom, maxzoom,
    layout: { 'text-field': NAME, 'text-font': [font], 'text-size': size, 'text-max-width': 8, 'text-letter-spacing': spacing, ...(upper ? { 'text-transform': 'uppercase' } : {}) },
    paint: { 'text-color': color, 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
  });
  const road = (id, classes, minzoom, color, width) => ({
    id, type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom,
    filter: ['all', is('class', ...classes), notTunnel, ['!=', ['get', 'ramp'], 1]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color, 'line-opacity': ['interpolate', ['linear'], ['zoom'], minzoom, 0, minzoom + 1, 1],
      'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], minzoom, 0.4, 11, width, 16, width * 4],
    },
  });
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: { omt: { type: 'vector', url: TILES } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': C.land } },
      { id: 'wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: is('class', 'wood'), paint: { 'fill-color': C.wood, 'fill-antialias': false } },
      { id: 'grass', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: is('class', 'grass'), paint: { 'fill-color': C.grass, 'fill-antialias': false } },
      { id: 'ice', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: is('class', 'ice'), paint: { 'fill-color': C.ice } },
      { id: 'built-up', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: is('class', 'residential'), minzoom: 8, paint: { 'fill-color': C.town } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', filter: notTunnel, paint: { 'fill-color': C.water } },
      { id: 'river', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 8, filter: ['all', is('class', 'river'), notTunnel],
        layout: { 'line-cap': 'round' }, paint: { 'line-color': C.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 14, 3] } },
      { id: 'region-border', type: 'line', source: 'omt', 'source-layer': 'boundary', minzoom: 5,
        filter: ['all', ['>=', ['get', 'admin_level'], 3], ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': C.region, 'line-dasharray': [2, 2], 'line-width': 1 } },
      { id: 'country-border', type: 'line', source: 'omt', 'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        layout: { 'line-join': 'round' }, paint: { 'line-color': C.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 6, 1.2, 12, 2] } },
      // motorways from a region's view, trunk roads a little closer, other main roads only close up
      road('primary', ['primary'], 10, C.road, 0.9),
      road('trunk', ['trunk'], 7, C.road, 1.1),
      road('motorway', ['motorway'], 5, C.motorway, 1.5),
      { id: 'water-name', type: 'symbol', source: 'omt', 'source-layer': 'water_name', minzoom: 4, filter: ['==', ['geometry-type'], 'Point'],
        layout: { 'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 10, 13], 'text-max-width': 6, 'text-letter-spacing': 0.1 },
        paint: { 'text-color': C.waterText, 'text-halo-color': C.halo, 'text-halo-width': 1 } },
      label('village', is('class', 'village'), { minzoom: 10, size: ['interpolate', ['linear'], ['zoom'], 10, 10.5, 14, 13], color: C.textSoft }),
      label('town', is('class', 'town'), { minzoom: 7, size: ['interpolate', ['linear'], ['zoom'], 7, 11, 12, 14], color: C.textSoft }),
      label('city', is('class', 'city'), { minzoom: 4, size: ['interpolate', ['linear'], ['zoom'], 4, 11, 8, 14, 12, 17] }),
      label('region', is('class', 'state'), { minzoom: 5, maxzoom: 8, font: 'Noto Sans Italic', size: 11, color: C.textSoft, upper: true, spacing: 0.15 }),
      label('country', is('class', 'country'), { minzoom: 2, maxzoom: 8, font: 'Noto Sans Bold', size: ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 15], color: C.textSoft }),
    ],
  };
}
