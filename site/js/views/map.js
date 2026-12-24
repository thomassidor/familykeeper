// Map: every event of the family on a map, through time. A time slider (or Play) moves through the
// years: places light up as things happen there, each person is a dot at the place they were then
// and travels to the next, leaving a fading trail. Click a person to follow their whole route, or a
// place for everything that happened there.
//
// Where the places are comes from data/places.json (core/places.mjs; Admin → Places on the map finds them). The map
// underneath is the colour map of site/js/map/vector.js, with only land, water, borders, main roads and names.

import { html, fixMojibake, t, th, tn } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import * as API from '../api.js';
import { personPick, bindPersonPick } from '../person-pick.js';
import * as Hs from '../history.js';
import { createVectorMap } from '../map/vector.js';
import { placeIndex, buildRoutes, positionAt, legsUntil, coreBounds, isVague, placeTitle } from '../map/routes.js';

const CATS = ['birth', 'death', 'marriage', 'life'];
const PULSE = 1.6;   // years an event stays lit
const SPEEDS = { slow: 2, normal: 5, fast: 12 };
const SPEED_LABEL = { slow: N_('Slow'), normal: N_('Normal'), fast: N_('Fast') };

const state = {
  cats: new Set((localStorage.getItem('map.cats') || CATS.join(',')).split(',').filter((c) => CATS.includes(c))),
  people: localStorage.getItem('map.people') !== '0',
  trails: localStorage.getItem('map.trails') !== '0',
  direct: localStorage.getItem('map.direct') === '1',
  speed: SPEEDS[localStorage.getItem('map.speed')] ? localStorage.getItem('map.speed') : 'normal',
};
const save = () => {
  localStorage.setItem('map.cats', [...state.cats].join(','));
  for (const k of ['people', 'trails', 'direct']) localStorage.setItem(`map.${k}`, state[k] ? '1' : '0');
  localStorage.setItem('map.speed', state.speed);
};

const norm = (s) => fixMojibake(String(s ?? '')).toLowerCase().replace(/\s+/g, ' ').trim();
const arr = (x) => (Array.isArray(x) ? x : []);

// ---------- data: places.json and the routes built from it, once per load of the tree ----------
let cache = null;
/** Read places.json again next time (Admin → Places on the map changed it). */
export function placesChanged() { cache = null; }
async function model() {
  if (cache && cache.version === D.version()) return cache;
  let placesJson = { places: {} };
  try {
    const r = await fetch(`${D.DATA_BASE}places.json`, { cache: 'no-cache' });
    if (r.ok) placesJson = await r.json();
  } catch { /* an older build without places.json: an empty map */ }
  const locate = placeIndex(placesJson, norm);
  const events = Hs.collectEvents();
  const residences = [];
  for (const p of D.allPeople()) {
    if (D.isPrivate(p)) continue;
    for (const r of arr(p.residences)) {
      const from = r?.from ?? arr(r?.years)[0], to = r?.to ?? arr(r?.years).at(-1);
      if (r?.place && from != null) residences.push({ person: p.id, place: r.place, from, to });
    }
  }
  const lifeOf = (id) => {
    const p = D.person(id);
    return { died: Hs.yearFloat(D.deathEvent(p)?.date), deceased: D.isDeceased(p) };
  };
  const routes = buildRoutes({ events, residences, locate, parentsOf: (id) => D.allParents(D.person(id)).map((x) => x.id), lifeOf, now: Hs.NOW_YEAR + 0.99 });
  const withPlace = events.filter((e) => e.place).length;
  cache = { version: D.version(), events, routes, locate, withPlace, nPlaces: Object.keys(placesJson.places || {}).length };
  return cache;
}

// ---------- colours from the stylesheet (again when the theme changes) ----------
let colours = null, colourKey = '';
function css() {
  const key = `${document.documentElement.dataset.theme || ''}|${matchMedia('(prefers-color-scheme: dark)').matches}`;
  if (colours && key === colourKey) return colours;
  const s = getComputedStyle(document.documentElement);
  const v = (n) => s.getPropertyValue(n).trim();
  colourKey = key;
  colours = {
    M: v('--m'), F: v('--f'), U: v('--u'), accent: v('--accent'), gold: v('--gold'), surface: v('--surface'), text: v('--text'), muted: v('--muted'),
    birth: v('--c-birth'), death: v('--c-death'), marriage: v('--c-marriage'), life: v('--c-life'),
  };
  return colours;
}

/** A curved path between two screen points (bends to the left of the direction of travel). */
function control(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
  const bend = Math.min(0.22 * d, 120);
  return d ? [(a[0] + b[0]) / 2 + (dy / d) * bend, (a[1] + b[1]) / 2 - (dx / d) * bend] : a;
}
const onCurve = (a, c, b, f) => [(1 - f) ** 2 * a[0] + 2 * (1 - f) * f * c[0] + f * f * b[0], (1 - f) ** 2 * a[1] + 2 * (1 - f) * f * c[1] + f * f * b[1]];
/** Draw the curve from a to b up to f (0–1), splitting the quadratic Bézier there. */
function curve(ctx, a, b, f = 1) {
  const c = control(a, b);
  ctx.moveTo(a[0], a[1]);
  if (f >= 1) { ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]); return; }
  const c1 = [a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f];
  const e = onCurve(a, c, b, f);
  ctx.quadraticCurveTo(c1[0], c1[1], e[0], e[1]);
}

export async function renderMap(app, params) {
  app.innerHTML = '<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span> ' + t('Loading the map…') + '</div>';
  const M = await model();
  if (!app.isConnected || !location.hash.startsWith('#/map')) return;
  const { routes, events } = M;
  const placed = events.filter((e) => M.locate(e.place));
  const years = (placed.length ? placed : events).map((e) => e.yf);
  const start = years.length ? Math.floor(Math.min(...years)) - 1 : Hs.NOW_YEAR - 100;
  const end = Hs.NOW_YEAR + 0.99;
  const y0 = Number(params?.get('y'));
  let T = y0 >= start && y0 <= end ? y0 + 0.5 : end;
  // ?place=<name>: open with that place chosen (from a place's page)
  const asked = params?.get('place') && M.locate(params.get('place'));
  let selected = { person: params?.get('person') && routes.people.has(params.get('person')) ? params.get('person') : null, place: asked ? [asked.id] : null };
  let playing = false, last = 0, hits = { dots: [], marks: [] };

  app.innerHTML = String(html`
  <section class="map-page" aria-labelledby="map-title">
    <div class="tree-toolbar map-toolbar">
      <div class="tree-title">
        <h1 id="map-title" tabindex="-1">${t('Map')}</h1>
        <span class="tl-now" aria-live="off"><strong class="tl-year map-year"></strong> <span class="tl-era muted map-era"></span></span>
      </div>
      <div class="tree-controls">
        <span class="tl-filters" role="group" aria-label="${t('Show')}">
          ${CATS.map((c) => html`<button type="button" class="chip cat-${c}" data-cat="${c}" aria-pressed="${state.cats.has(c)}"><span class="tl-dot"></span>${t(Hs.CAT_LABEL[c])}</button>`)}
          <button type="button" class="chip" data-opt="people" aria-pressed="${state.people}"><span class="map-key-dot" aria-hidden="true"></span>${t('People')}</button>
          <button type="button" class="chip" data-opt="trails" aria-pressed="${state.trails}"><span class="map-key-trail" aria-hidden="true"></span>${t('Moves')}</button>
          <button type="button" class="chip" data-opt="direct" aria-pressed="${state.direct}">${t('Direct line only')}</button>
          <span class="tl-line"></span>
        </span>
      </div>
    </div>
    <div class="map-body">
      <div class="map-view"></div>
      <div class="map-tip" role="tooltip" hidden></div>
      <aside class="map-side" aria-label="${t('Details')}" aria-live="polite"></aside>
    </div>
    <div class="map-time">
      <button type="button" class="btn btn-icon map-play" aria-label="${t('Play')}" title="${t('Play through the years')}">
        <svg class="i-play" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M8 5.5v13l10.5-6.5z"/></svg>
        <svg class="i-pause" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M7 5h3.5v14H7zm6.5 0H17v14h-3.5z"/></svg>
      </button>
      <label class="map-speed"><span class="sr-only">${t('Speed')}</span><select>
        ${Object.keys(SPEEDS).map((k) => html`<option value="${k}" ${k === state.speed ? html`selected` : ''}>${t(SPEED_LABEL[k])}</option>`)}
      </select></label>
      <div class="map-track">
        <canvas class="map-hist" aria-hidden="true"></canvas>
        <input type="range" min="${start}" max="${end}" step="0.05" value="${T}" aria-label="${t('Year')}">
      </div>
      <span class="map-ends muted small" aria-hidden="true">${start}–${Math.floor(end)}</span>
    </div>
    <p class="tree-hint muted">${t("Drag the slider or press Play to move through the years. Dots are people, at the place they were then; lines are their moves. Where someone lived between two events is a guess from the places of their events, their children's births and the homes found in research. Click a person to see their route, or a place to see what happened there.")}</p>
  </section>`);

  const view = app.querySelector('.map-view');
  const side = app.querySelector('.map-side');
  const tip = app.querySelector('.map-tip');
  const range = app.querySelector('.map-track input');
  const yearEl = app.querySelector('.map-year');
  const eraEl = app.querySelector('.map-era');
  const playBtn = app.querySelector('.map-play');

  let line = state.direct ? Hs.straightLine(Hs.lineChoice()) : null;   // the people shown, or everybody
  const evOk = (e) => state.cats.has(e.cat) && (!line || e.people.some((id) => line.has(id)));
  const personOk = (id) => !line || line.has(id);
  const sexColour = (id, C) => { const s = D.person(id)?.sex; return s === 'M' ? C.M : s === 'F' ? C.F : C.U; };

  // ---------- drawing ----------
  function draw(ctx, map) {
    const C = css();
    const P = (loc) => map.project(loc.lat, loc.lon);
    const z = map.zoom;
    hits = { dots: [], marks: [] };
    const sel = selected.person ? routes.people.get(selected.person) : null;
    const dim = Boolean(sel);

    // moves made so far, fading with time
    if (state.trails) {
      ctx.lineCap = 'round';
      for (const r of routes.people.values()) {
        if (r === sel || !personOk(r.id)) continue;
        const legs = legsUntil(r, T);
        if (!legs.length) continue;
        ctx.strokeStyle = sexColour(r.id, C);
        ctx.lineWidth = Hs.isDirect(r.id) ? 2 : 1.2;
        for (const l of legs) {
          const age = Math.max(0, T - l.arrive);
          ctx.globalAlpha = (dim ? 0.25 : 1) * Math.max(0.14, 0.75 * Math.exp(-age / 30));
          ctx.beginPath(); curve(ctx, P(l.from), P(l.to), l.f); ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    // places: what happened there up to now; a ring while something is happening
    const groups = [];
    for (const pl of routes.places.values()) {
      let n = 0, recent = null;
      for (const e of pl.events) {
        if (e.yf > T || !evOk(e)) continue;
        n++;
        if (T - e.yf < PULSE && (!recent || e.yf > recent.yf)) recent = e;
      }
      if (!n && !(sel && sel.visits.some((v) => v.loc.id === pl.loc.id))) continue;
      groups.push({ pl, n, recent, xy: P(pl.loc) });
    }
    groups.sort((a, b) => b.n - a.n);
    const marks = [];
    for (const g of groups) {
      const r = 3 + 2.1 * Math.sqrt(g.n);
      // places drawn on top of each other become one mark (zoomed out)
      const into = marks.find((m) => Math.hypot(m.x - g.xy[0], m.y - g.xy[1]) < Math.max(6, (m.r + r) * 0.55));
      if (into) { into.n += g.n; into.ids.push(g.pl.loc.id); if (g.recent && (!into.recent || g.recent.yf > into.recent.yf)) into.recent = g.recent; into.vague &&= isVague(g.pl.loc); continue; }
      marks.push({ x: g.xy[0], y: g.xy[1], n: g.n, r, ids: [g.pl.loc.id], recent: g.recent, vague: isVague(g.pl.loc), name: placeTitle(g.pl.loc, g.pl.names) });
    }
    for (const m of marks) {
      m.r = 3 + 2.1 * Math.sqrt(Math.max(1, m.n));
      const chosen = selected.place && m.ids.some((id) => selected.place.includes(id));
      const alpha = dim && !(sel && m.ids.some((id) => sel.visits.some((v) => v.loc.id === id))) ? 0.45 : 1;
      ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      if (m.vague) { ctx.globalAlpha = alpha; ctx.setLineDash([3, 3]); ctx.strokeStyle = C.muted; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]); }
      else {
        ctx.fillStyle = C.surface; ctx.globalAlpha = alpha * 0.9; ctx.fill();
        ctx.globalAlpha = alpha; ctx.strokeStyle = chosen ? C.gold : C.accent; ctx.lineWidth = chosen ? 3 : 1.6; ctx.stroke();
      }
      if (m.recent) {
        const k = (T - m.recent.yf) / PULSE;
        ctx.beginPath(); ctx.arc(m.x, m.y, m.r + 3 + 9 * k, 0, Math.PI * 2);
        ctx.strokeStyle = C[m.recent.cat] || C.accent; ctx.lineWidth = 3 * (1 - k) + 0.5; ctx.globalAlpha = 1 - k; ctx.stroke();
      }
      ctx.globalAlpha = 1;
      hits.marks.push(m);
    }

    // the chosen person's whole route
    if (sel) {
      const pts = sel.visits.map((v) => P(v.loc));
      ctx.lineCap = 'round';
      ctx.strokeStyle = C.gold; ctx.lineWidth = 3.5; ctx.globalAlpha = 0.35;
      ctx.beginPath(); for (let k = 0; k + 1 < pts.length; k++) curve(ctx, pts[k], pts[k + 1]); ctx.stroke();
      ctx.globalAlpha = 1; ctx.strokeStyle = sexColour(sel.id, C); ctx.lineWidth = 3;
      ctx.beginPath(); for (const l of legsUntil(sel, T)) curve(ctx, P(l.from), P(l.to), l.f); ctx.stroke();
      ctx.font = '600 11px "Hanken Grotesk", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      // one numbered stop per place: a place gone back to shows all its numbers ("1·3")
      const stops = new Map();
      sel.visits.forEach((v, k) => { if (!stops.has(v.loc.id)) stops.set(v.loc.id, { p: pts[k], ns: [], reached: false }); const st = stops.get(v.loc.id); st.ns.push(k + 1); st.reached ||= v.t0 <= T; });
      for (const st of stops.values()) {
        const label = st.ns.join('·'), rw = Math.max(8, ctx.measureText(label).width / 2 + 4);
        ctx.beginPath(); ctx.roundRect(st.p[0] - rw, st.p[1] - 8, rw * 2, 16, 8);
        ctx.fillStyle = st.reached ? C.gold : C.surface; ctx.fill();
        ctx.strokeStyle = C.gold; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = st.reached ? C.surface : C.text; ctx.fillText(label, st.p[0], st.p[1] + 0.5);
      }
    }

    // people: where each one is now; those staying at a place sit round its mark
    if (state.people) {
      const staying = new Map();
      for (const r of routes.people.values()) {
        if (!personOk(r.id)) continue;
        const pos = positionAt(r, T);
        if (!pos) continue;
        if (pos.moving) {
          const a = P(pos.from), b = P(pos.to), c = control(a, b);
          const p = onCurve(a, c, b, pos.f), tail = onCurve(a, c, b, Math.max(0, pos.f - 0.18));
          const g = ctx.createLinearGradient(tail[0], tail[1], p[0], p[1]);
          const col = sexColour(r.id, C);
          g.addColorStop(0, 'transparent'); g.addColorStop(1, col);
          ctx.strokeStyle = g; ctx.lineWidth = 3; ctx.globalAlpha = dim && r !== sel ? 0.35 : 1;
          ctx.beginPath(); ctx.moveTo(tail[0], tail[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
          dot(ctx, p[0], p[1], r, C, true);
          ctx.globalAlpha = 1;
        } else {
          if (!staying.has(pos.loc.id)) staying.set(pos.loc.id, { loc: pos.loc, ids: [] });
          staying.get(pos.loc.id).ids.push(r.id);
        }
      }
      for (const s of staying.values()) {
        const [x, y] = P(s.loc);
        const mark = hits.marks.find((m) => m.ids.includes(s.loc.id));
        const base = (mark?.r || 4) + 5;
        // the direct line and the chosen person first; at most 16 round a place, then a count
        const ids = s.ids.sort((a, b) => (b === selected.person) - (a === selected.person) || Hs.isDirect(b) - Hs.isDirect(a));
        const shown = ids.slice(0, z < 6 ? 8 : 16);
        shown.forEach((id, k) => {
          const ring = k < 8 ? 0 : 1, inRing = ring ? shown.length - 8 : Math.min(8, shown.length), kk = ring ? k - 8 : k;
          const a = -Math.PI / 2 + (kk / inRing) * Math.PI * 2;
          const rr = base + ring * 8;
          ctx.globalAlpha = dim && id !== selected.person ? 0.35 : 1;
          dot(ctx, x + Math.cos(a) * rr, y + Math.sin(a) * rr, routes.people.get(id), C, false);
        });
        ctx.globalAlpha = 1;
        if (ids.length > shown.length) {
          ctx.font = '600 10px "Hanken Grotesk", system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          halo(ctx, `+${ids.length - shown.length}`, x + base + 14, y, C);
        }
      }
    }

    // names of the busiest places, where there is room
    if (z >= 4.5) {
      ctx.font = '600 12px "Hanken Grotesk", system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const taken = [];
      for (const m of [...hits.marks].sort((a, b) => b.n - a.n).slice(0, z >= 8 ? 60 : 25)) {
        const label = shortName(m.name);
        const wdt = ctx.measureText(label).width, box = [m.x + m.r + 4, m.y - 8, wdt + 4, 16];
        if (taken.some((t) => box[0] < t[0] + t[2] && t[0] < box[0] + box[2] && box[1] < t[1] + t[3] && t[1] < box[1] + box[3])) continue;
        taken.push(box);
        halo(ctx, label, box[0], m.y, C);
      }
    }
  }

  function dot(ctx, x, y, r, C, moving) {
    const big = Hs.isDirect(r.id) || r.id === selected.person;
    const rad = big ? 4.5 : 3.4;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fillStyle = sexColour(r.id, C); ctx.fill();
    ctx.lineWidth = r.id === selected.person ? 2.5 : big ? 1.5 : 1;
    ctx.strokeStyle = r.id === selected.person || big ? C.gold : C.surface; ctx.stroke();
    hits.dots.push({ x, y, r: rad + 3, id: r.id, moving });
  }
  function halo(ctx, text, x, y, C) {
    ctx.lineWidth = 3.5; ctx.strokeStyle = C.surface; ctx.lineJoin = 'round'; ctx.strokeText(text, x, y);
    ctx.fillStyle = C.text; ctx.fillText(text, x, y);
  }
  const shortName = (s) => { const t = String(s || '').split(',')[0].trim(); return t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()) : t; };

  // ---------- hit testing ----------
  const nearestDot = (x, y) => hits.dots.reduce((best, d) => { const dd = Math.hypot(d.x - x, d.y - y); return dd <= d.r && (!best || dd < best.dd) ? { ...d, dd } : best; }, null);
  const nearestMark = (x, y) => hits.marks.reduce((best, m) => { const dd = Math.hypot(m.x - x, m.y - y); return dd <= m.r + 4 && (!best || dd < best.dd) ? { ...m, dd } : best; }, null);

  const map = await createVectorMap(view, {
    label: t("Map of the family's places. Use the details beside it for the same information as text."),
    onDraw: draw,
    onClick(x, y) {
      const d = nearestDot(x, y);
      if (d) { selectPerson(d.id); return; }
      const m = nearestMark(x, y);
      if (m) { selected.place = m.ids; selected.person = null; updateUrl(); panel(); map.redraw(); return; }
      if (selected.person || selected.place) { selected = { person: null, place: null }; updateUrl(); panel(); map.redraw(); }
    },
    onHover(x, y) {
      if (x == null) { tip.hidden = true; view.style.cursor = ''; return; }
      const d = nearestDot(x, y), m = !d && nearestMark(x, y);
      view.style.cursor = d || m ? 'pointer' : '';
      if (!d && !m) { tip.hidden = true; return; }
      if (d) {
        const p = D.person(d.id), pos = positionAt(routes.people.get(d.id), T);
        const where = pos?.moving ? t('moving to {place}', { place: placeName(pos.to.id) }) : pos?.loc ? t('in {place}', { place: placeName(pos.loc.id) }) : '';
        tip.textContent = `${D.displayName(p)} (${D.lifeYears(p)})${where ? ` · ${where}` : ''}`;
      } else tip.textContent = `${m.ids.map(placeName).join(' · ')} · ${tn(m.n, '{n} event by {year}', '{n} events by {year}', { year: Math.floor(T) })}`;
      tip.hidden = false;
      tip.style.left = `${Math.min(x + 14, view.clientWidth - tip.offsetWidth - 6)}px`;
      tip.style.top = `${Math.max(4, y - 30)}px`;
    },
  });

  // the map library loads the first time: the page may have been left meanwhile
  if (!view.isConnected) { map.destroy(); return; }

  const placeName = (id) => {
    const pl = routes.places.get(id);
    return pl ? placeTitle(pl.loc, pl.names) : '?';
  };

  // ---------- the panel beside the map ----------
  const evLine = (e, muted = false) => html`<li class="${muted ? 'muted' : ''}"><span class="tl-dot cat-${e.cat}" aria-hidden="true"></span>
    <span class="map-ev-year">${Math.floor(e.yf)}</span><span>${t(e.label)}${e.value ? `: ${e.value}` : ''}: <a href="${e.href}">${e.who}</a></span></li>`;

  function panel() {
    if (selected.person && routes.people.has(selected.person)) return personPanel(routes.people.get(selected.person));
    if (selected.place) return placePanel(selected.place);
    overviewPanel();
  }

  function overviewPanel() {
    const y = Math.floor(T);
    let here = 0;
    for (const r of routes.people.values()) if (personOk(r.id) && positionAt(r, T)) here++;
    const now = events.filter((e) => evOk(e) && e.yf <= T && T - e.yf < 1.5 && M.locate(e.place)).slice(-12).reverse();
    const counts = [];
    for (const pl of routes.places.values()) {
      const n = pl.events.filter((e) => e.yf <= T && evOk(e)).length;
      if (n) counts.push({ id: pl.loc.id, n });
    }
    counts.sort((a, b) => b.n - a.n);
    const missing = M.withPlace - placed.length;
    side.innerHTML = String(html`
      <h2 class="map-side-title">${T >= end - 0.01 ? t('Up to today') : t('In {year}', { year: y })}</h2>
      <p class="muted small">${tn(here, '{n} person on the map', '{n} people on the map')} · ${tn(counts.length, '{n} place so far', '{n} places so far')}</p>
      ${!M.nPlaces ? html`<p class="notice small">${API.may('tree') ? th('No places are on the map yet. Find them on {link}.', { link: html`<a href="#/admin/places">${t('Admin → Places on the map')}</a>` }) : t('No places are on the map yet. An admin can find them on Admin → Places on the map.')}</p>` : ''}
      ${now.length ? html`<h3 class="map-side-h">${t('Around {year}', { year: y })}</h3><ul class="map-evs">${now.map((e) => evLine(e))}</ul>` : ''}
      ${counts.length ? html`<h3 class="map-side-h">${t('Places')}</h3><ul class="map-places">${counts.slice(0, 20).map((c) => html`<li><button type="button" class="linkish" data-place="${c.id}">${placeName(c.id)}</button> <span class="muted small">${c.n}</span></li>`)}</ul>` : ''}
      <p class="muted small map-cover">${missing > 0 && API.may('tree')
        ? th('{n} of {total} events with a place are on the map · {link}.', { n: placed.length, total: M.withPlace, link: html`<a href="#/admin/places">${t('place the rest')}</a>` })
        : t('{n} of {total} events with a place are on the map.', { n: placed.length, total: M.withPlace })}</p>`);
  }

  function placePanel(ids) {
    const pls = ids.map((id) => routes.places.get(id)).filter(Boolean);
    const evs = pls.flatMap((p) => p.events).filter(evOk).sort((a, b) => a.yf - b.yf);
    const names = [...new Set(pls.flatMap((p) => [...p.names]))];
    side.innerHTML = String(html`
      <div class="map-side-head"><h2 class="map-side-title">${ids.map(placeName).join(' · ')}</h2><button type="button" class="btn btn-quiet btn-small" data-close>${t('Close')}</button></div>
      ${names.length > 1 || (names[0] && shortName(names[0]) !== names[0]) ? html`<p class="muted small">${t('Written as: {names}', { names: names.join('; ') })}</p>` : ''}
      <p><button type="button" class="btn btn-small" data-zoom-place>${t('Zoom in here')}</button></p>
      <ul class="map-evs">${evs.map((e) => evLine(e, e.yf > T))}</ul>
      ${evs.some((e) => e.yf > T) ? html`<p class="muted small">${t('Greyed: after {year}.', { year: Math.floor(T) })}</p>` : ''}`);
    side.querySelector('[data-zoom-place]').addEventListener('click', () => {
      const ls = pls.map((p) => p.loc);
      map.fitBounds([[Math.min(...ls.map((l) => l.lat)) - 0.05, Math.min(...ls.map((l) => l.lon)) - 0.08], [Math.max(...ls.map((l) => l.lat)) + 0.05, Math.max(...ls.map((l) => l.lon)) + 0.08]], { maxZoom: 12 });
    });
  }

  const momentText = (m, id) => {
    if (m.via === 'residence') return m.res?.to && m.res.to !== m.res.from ? t('lived here {from}–{to} (research)', { from: m.res.from, to: m.res.to }) : t('lived here (research)');
    if (m.via === 'child') return th('child born: {who}', { who: html`<a href="${m.ev.href}">${m.ev.who}</a>` });
    const e = m.ev, label = t(e.label).toLowerCase();
    if (e.cat === 'marriage') { const other = e.people.find((x) => x !== id); return other ? th('{event} to {who}', { event: label, who: html`<a href="#/person/${encodeURIComponent(other)}">${D.displayName(D.person(other))}</a>` }) : label; }
    return `${label}${e.value ? `: ${e.value}` : ''}`;
  };
  function personPanel(r) {
    const p = D.person(r.id);
    side.innerHTML = String(html`
      <div class="map-side-head"><h2 class="map-side-title"><a href="#/person/${encodeURIComponent(r.id)}">${D.displayName(p)}</a></h2><button type="button" class="btn btn-quiet btn-small" data-close>${t('Close')}</button></div>
      <p class="muted small">${D.lifeYears(p)} · ${tn(r.visits.length, '{n} place on the map', '{n} places on the map')}</p>
      <p class="map-side-actions"><button type="button" class="btn btn-small" data-play-life>${t('Play this life')}</button> <button type="button" class="btn btn-small btn-ghost" data-fit-route>${t('Show the whole route')}</button></p>
      <ol class="map-route">${r.visits.map((v, k) => html`<li class="${v.t0 > T ? 'muted' : ''}"><button type="button" class="linkish" data-visit="${k}">
        <span class="map-route-n">${k + 1}</span> <strong>${placeName(v.loc.id)}</strong> <span class="muted">${Math.floor(v.t0)}${Math.floor(v.t1) !== Math.floor(v.t0) ? `–${Math.floor(v.t1)}` : ''}</span></button>
        <ul>${v.moments.map((m) => html`<li class="small">${Math.floor(m.t)}: ${momentText(m, r.id)}</li>`)}</ul></li>`)}</ol>`);
    side.querySelector('[data-fit-route]').addEventListener('click', () => fitRoute(r));
    side.querySelector('[data-play-life]').addEventListener('click', () => { fitRoute(r); setT(Math.max(start, r.start - 0.5)); play(true); });
  }
  function fitRoute(r, animate = true) {
    const ls = r.visits.map((v) => v.loc);
    map.fitBounds([[Math.min(...ls.map((l) => l.lat)), Math.min(...ls.map((l) => l.lon))], [Math.max(...ls.map((l) => l.lat)), Math.max(...ls.map((l) => l.lon))]].map((c, i) => (ls.length === 1 ? [c[0] + (i ? 0.1 : -0.1), c[1] + (i ? 0.15 : -0.15)] : c)), { padding: 60, maxZoom: 11, animate });
  }

  side.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.close != null) { selected = { person: null, place: null }; updateUrl(); panel(); map.redraw(); }
    else if (b.dataset.place) {
      selected = { person: null, place: [b.dataset.place] }; updateUrl();
      const loc = routes.places.get(b.dataset.place).loc;
      map.setView(loc.lat, loc.lon, Math.max(map.zoom, 9));
      panel();
    } else if (b.dataset.visit) {
      const v = routes.people.get(selected.person).visits[Number(b.dataset.visit)];
      setT(Math.min(end, v.t0 + 0.01));
      map.setView(v.loc.lat, v.loc.lon, Math.max(map.zoom, 8));
    }
  });

  function selectPerson(id) {
    selected = { person: id, place: null };
    updateUrl();
    panel();
    map.redraw();
  }
  function updateUrl() {
    const q = new URLSearchParams();
    if (selected.person) q.set('person', selected.person);
    if (T < end - 0.01) q.set('y', String(Math.floor(T)));
    history.replaceState(null, '', `#/map${q.toString() ? `?${q}` : ''}`);
  }

  // ---------- time ----------
  let shownYear = null, panelYear = null;
  function setT(at, { fromSlider = false } = {}) {
    T = Math.max(start, Math.min(end, at));
    if (!fromSlider) range.value = String(T);
    const y = Math.floor(T);
    if (y !== shownYear) {
      shownYear = y;
      yearEl.textContent = T >= end - 0.01 ? t('Today') : String(y);
      eraEl.textContent = Hs.worldHistory().filter((h) => h.to && h.from <= y && y <= h.to).map((h) => h.title).join(' · ');
    }
    // the panel changes with the year; while playing only now and then
    if (y !== panelYear && (!playing || y % 2 === 0 || selected.person)) { panelYear = y; if (!selected.place || !playing) panel(); }
    map.redraw();
  }
  range.addEventListener('input', () => { if (playing) play(false); setT(Number(range.value), { fromSlider: true }); });
  range.addEventListener('change', updateUrl);

  function play(on) {
    playing = on;
    playBtn.classList.toggle('playing', on);
    playBtn.setAttribute('aria-label', on ? t('Pause') : t('Play'));
    if (on) {
      if (T >= end - 0.01) setT(start);
      last = performance.now();
      requestAnimationFrame(tick);
    } else { updateUrl(); panel(); }
  }
  function tick(now) {
    if (!playing || !view.isConnected) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    setT(T + dt * SPEEDS[state.speed]);
    // keep the person being followed in sight
    if (selected.person) {
      const pos = positionAt(routes.people.get(selected.person), T);
      const ll = pos && (pos.moving ? { lat: pos.from.lat + (pos.to.lat - pos.from.lat) * pos.f, lon: pos.from.lon + (pos.to.lon - pos.from.lon) * pos.f } : pos);
      if (ll) {
        const [x, y] = map.project(ll.lat, ll.lon), mx = map.width * 0.12, my = map.height * 0.12;
        if (x < mx || y < my || x > map.width - mx || y > map.height - my) map.setView(ll.lat, ll.lon);
      }
    }
    if (T >= end) { play(false); return; }
    requestAnimationFrame(tick);
  }
  playBtn.addEventListener('click', () => play(!playing));
  app.querySelector('.map-speed select').addEventListener('change', (e) => { state.speed = e.target.value; save(); });

  // events per year, drawn behind the slider
  function histogram() {
    const c = app.querySelector('.map-hist');
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w) return;
    c.width = w * dpr; c.height = h * dpr;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const n = Math.ceil(end - start), bins = new Array(n).fill(0);
    for (const e of placed) if (evOk(e)) { const i = Math.floor(e.yf - start); if (i >= 0 && i < n) bins[i]++; }
    const max = Math.max(1, ...bins);
    g.fillStyle = css().muted; g.globalAlpha = 0.35;
    const bw = w / n;
    bins.forEach((v, i) => { if (v) { const bh = Math.max(1.5, (h - 2) * Math.sqrt(v / max)); g.fillRect(i * bw, h - bh, Math.max(1, bw - 0.5), bh); } });
  }

  // whose direct line is shown, beside its chip while that is on
  function drawLine() {
    const box = app.querySelector('.tl-line'), who = Hs.lineChoice();
    line = state.direct ? Hs.straightLine(who) : null;
    box.innerHTML = line ? String(personPick(D.displayName(D.person(who)))) : '';
    if (line) bindPersonPick(box, { chosen: who, choose: (id) => { Hs.chooseLine(id); drawLine(); histogram(); panel(); map.redraw(); } });
  }
  drawLine();

  // ---------- filters ----------
  app.querySelectorAll('.tl-filters .chip').forEach((b) => b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    if (b.dataset.cat) { if (on) state.cats.add(b.dataset.cat); else state.cats.delete(b.dataset.cat); } else state[b.dataset.opt] = on;
    if (b.dataset.opt === 'direct') drawLine();
    save();
    histogram();
    panel();
    map.redraw();
  }));
  view.addEventListener('keydown', (e) => {
    if (e.key === ' ' && e.target === view) { e.preventDefault(); play(!playing); }
    else if (e.key === 'Escape' && (selected.person || selected.place)) { selected = { person: null, place: null }; updateUrl(); panel(); map.redraw(); }
  });

  // ---------- start ----------
  const sel = selected.person && routes.people.get(selected.person);
  const pts = [...routes.places.values()].filter((p) => !isVague(p.loc)).map((p) => ({ lat: p.loc.lat, lon: p.loc.lon, w: p.events.length || 1 }));
  if (sel) fitRoute(sel, false);
  else { const b = coreBounds(pts); if (b) map.fitBounds(b, { animate: false, maxZoom: 10, padding: 90 }); else map.setView(50, 10, 3); }  // room for the circles and their names
  setT(T);
  panel();
  histogram();
  const ro = new ResizeObserver(() => { if (view.isConnected) histogram(); });
  ro.observe(app.querySelector('.map-track'));
  // the next page replaces this one: stop playing and let the map go
  addEventListener('hashchange', () => { playing = false; ro.disconnect(); map.destroy(); }, { once: true });
}
