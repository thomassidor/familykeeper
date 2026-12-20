// Admin → Places: where the places named in the tree are on the map (the Map page reads them).
// "Find places" asks Claude what each name is and OpenStreetMap where it is (server/geocode.mjs);
// any place can be put right by hand: pick it, click the map where it is, save. Data: /api/admin/places/…
import { html, t, tn, th } from '../util.js';
import { N_ } from '../i18n.js';
import { api } from '../api.js';
import { adminNav } from './admin-nav.js';
import { createMap } from '../map/slippy.js';
import { placesChanged } from './map.js';
import { EVENT_LABEL } from './person.js';

const SOURCE = { ai: N_("Claude's estimate"), manual: N_('set by hand'), demo: N_('demo') };
const sourceName = (s) => (s === 'osm' ? 'OpenStreetMap' : SOURCE[s] ? t(SOURCE[s]) : s);
const KIND = { exact: N_('a building or address'), town: N_('a village, town or city'), area: N_('an island, district or region'), country: N_('a country') };
const FILTERS = [['attention', N_('Needs a look')], ['waiting', N_('Not looked up yet')], ['missing', N_('Not found')], ['ai', N_("Placed by Claude's estimate")], ['manual', N_('Set by hand')], ['not-a-place', N_('Not a place')], ['all', N_('All')]];

const matches = (p, f) => {
  const r = p.place;
  if (f === 'all') return true;
  if (f === 'waiting') return !r;
  if (f === 'missing') return r?.status === 'missing';
  if (f === 'ai') return r?.status === 'found' && r.source === 'ai';
  if (f === 'manual') return r?.source === 'manual';
  if (f === 'not-a-place') return r?.status === 'not-a-place';
  return !r || r.status === 'missing' || (r.status === 'found' && r.source === 'ai') || /not sure/.test(r?.note || '');
};

export async function renderAdminPlaces(app, params) {
  let data = await api('/api/admin/places');
  let status = null;
  try { status = await api('/api/admin/status'); } catch { /* shown as unknown */ }
  let filter = params?.get('show') || (data.summary.waiting || data.summary.missing ? 'attention' : 'all');
  let query = '';
  let current = null;   // the place being edited: its key
  let pin = null;       // where it is put in the editor: { lat, lon }

  app.innerHTML = String(html`<section class="adm adm-data adm-places" aria-labelledby="pl-h">
    <header class="adm-head">${adminNav('places')}<h1 id="pl-h" tabindex="-1">${t('Places')}</h1>
      <p class="muted">${th('Where the places named in the tree are on {map}. {find} sends the place names (never people) to Claude, which says what each one is, and then to OpenStreetMap, which finds it, one a second. Anything can be put right by hand here; places set by hand are never changed by a later search.', {
        map: html`<a href="#/map">${t('the map')}</a>`, find: html`<strong>${t('Find places')}</strong>`,
      })}</p></header>
    <section class="panel pl-run" aria-labelledby="pl-r"><h2 id="pl-r" class="sr-only">${t('Find places')}</h2><div class="pl-summary"></div></section>
    <div class="pl-grid">
      <section class="panel pl-listpanel" aria-labelledby="pl-l"><h2 id="pl-l">${t('Place names')}</h2>
        <div class="pl-filters">
          <label><span class="sr-only">${t('Show')}</span><select class="pl-filter">${FILTERS.map(([k, l]) => html`<option value="${k}" ${k === filter ? 'selected' : ''}>${t(l)}</option>`)}</select></label>
          <label><span class="sr-only">${t('Search')}</span><input type="search" class="pl-q" placeholder="${t('Search place names')}"></label>
        </div>
        <div class="pl-list"></div>
      </section>
      <section class="panel pl-edit" aria-labelledby="pl-e"><h2 id="pl-e">${t('Where is it?')}</h2>
        <div class="pl-edit-body"><p class="muted">${t('Pick a place name from the list.')}</p></div>
        <div class="pl-map"></div>
      </section>
    </div>
  </section>`);
  const $ = (s) => app.querySelector(s);

  // ---------- the summary and the search for places ----------
  function renderSummary() {
    const s = data.summary, j = data.job;
    const running = j?.running;
    const phase = running ? (j.phase === 'ai' ? t('Claude is reading the names ({done} of {total})', { done: j.done, total: j.total }) : j.phase === 'search' ? t('Looking them up on OpenStreetMap ({done} of {total}; one a second)', { done: j.done, total: j.total }) : t('Starting…')) : '';
    const r = j && !running && j.result;
    $('.pl-summary').innerHTML = String(html`
      <p>${th('{found} of {names} place names are on the map, covering {usesFound} of {uses} uses in the tree.', { found: html`<strong>${s.found}</strong>`, names: s.names, usesFound: s.usesFound, uses: s.uses })}
        ${s.waiting ? html`${th('{n} not looked up yet.', { n: html`<strong>${s.waiting}</strong>` })} ` : ''}${s.missing ? html`${t('{n} not found.', { n: s.missing })} ` : ''}${s.notAPlace ? tn(s.notAPlace, '{n} not a place.', '{n} not places.') : ''}</p>
      ${status && !status.aiCredentials ? html`<p class="notice small">${th('The server has no Claude API credentials, so it cannot read the place names. Sign in with {login} or set ANTHROPIC_API_KEY, then restart the server; or place them by hand below.', { login: html`<code>ant auth login</code>` })}</p>` : ''}
      <p class="pl-actions">
        <button type="button" class="btn btn-primary" data-run="new" ${running || !s.waiting ? 'disabled' : ''}>${s.waiting ? tn(s.waiting, 'Find the {n} new place', 'Find the {n} new places') : t('Find new places')}</button>
        <button type="button" class="btn" data-run="missing" ${running || !s.missing ? 'disabled' : ''}>${s.missing ? t('Try the {n} not found again', { n: s.missing }) : t('Try the ones not found again')}</button>
        <button type="button" class="btn btn-quiet" data-run="all" ${running ? 'disabled' : ''}>${t('Look all up again')}</button>
      </p>
      <p class="pl-progress" role="status">${running ? html`<span class="spinner" aria-hidden="true"></span> ${phase}` : ''}
        ${r ? t('Last search: {looked} looked for, {found} found, {missing} not found, {notAPlace} not places.', { looked: r.looked, found: r.byAi ? t("{n} ({byAi} by Claude's estimate)", { n: r.found, byAi: r.byAi }) : r.found, missing: r.missing, notAPlace: r.notAPlace }) : ''}
        ${j?.error ? html` <span class="pl-error">${j.error}</span>` : ''}</p>`);
  }
  $('.pl-summary').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-run]');
    if (!b) return;
    if (b.dataset.run === 'all' && !confirm(t('Look up every place again (except those set by hand)? This takes about a second per place.'))) return;
    try { const r = await api('/api/admin/places/geocode', { method: 'POST', body: { scope: b.dataset.run } }); data.job = r.job; renderSummary(); poll(); }
    catch (err) { alert(err.message); }
  });
  let timer = 0;
  function poll() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!app.querySelector('.adm-places')) return;
      await refresh();
      if (data.job?.running) poll(); else placesChanged();
    }, 1500);
  }

  // ---------- the list ----------
  function renderList() {
    const q = query.toLowerCase();
    const list = data.places.filter((p) => matches(p, filter) && (!q || p.names.some((n) => n.toLowerCase().includes(q)) || (p.place?.label || '').toLowerCase().includes(q)));
    $('.pl-list').innerHTML = String(list.length ? html`<table class="dt-table pl-table"><thead><tr><th>${t('Name')}</th><th>${t('Used')}</th><th>${t('Where')}</th></tr></thead><tbody>
      ${list.slice(0, 400).map((p) => {
        const r = p.place;
        return html`<tr data-key="${p.key}" class="${p.key === current ? 'pl-current' : ''}">
          <td><button type="button" class="linkish pl-pick">${p.name}</button>${p.names.length > 1 ? html`<div class="muted small">${t('also {names}', { names: p.names.filter((n) => n !== p.name).join('; ') })}</div>` : ''}</td>
          <td class="small">${p.count}×${p.years ? html`<div class="muted">${p.years[0]}${p.years[1] !== p.years[0] ? `–${p.years[1]}` : ''}</div>` : ''}</td>
          <td class="small">${!r ? html`<span class="muted">${t('not looked up yet')}</span>`
            : r.status === 'found' ? html`${r.label || `${r.lat}, ${r.lon}`} <span class="badge pl-src-${r.source}">${sourceName(r.source)}</span>`
            : r.status === 'missing' ? html`<span class="pl-error">${t('not found')}</span>` : html`<span class="muted">${t('not a place')}</span>`}
            ${r?.note ? html`<div class="muted">${r.note}</div>` : ''}</td></tr>`;
      })}</tbody></table>${list.length > 400 ? html`<p class="muted small">${t('Showing 400 of {n}; search to narrow it down.', { n: list.length })}</p>` : ''}`
      : html`<p class="muted">${t('Nothing to show here.')}</p>`);
  }
  $('.pl-filter').addEventListener('change', (e) => { filter = e.target.value; renderList(); });
  $('.pl-q').addEventListener('input', (e) => { query = e.target.value.trim(); renderList(); });
  $('.pl-list').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-key]');
    if (tr) pick(tr.dataset.key);
  });

  // ---------- the editor ----------
  const map = createMap($('.pl-map'), {
    label: t('Map: click where the place is'),
    onDraw(ctx, m) {
      const css = getComputedStyle(document.documentElement);
      // the other places on the map, for orientation
      ctx.fillStyle = css.getPropertyValue('--muted').trim();
      ctx.globalAlpha = 0.55;
      for (const p of data.places) {
        if (p.key === current || p.place?.status !== 'found') continue;
        const [x, y] = m.project(p.place.lat, p.place.lon);
        if (x < -5 || y < -5 || x > m.width + 5 || y > m.height + 5) continue;
        ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (!pin) return;
      const [x, y] = m.project(pin.lat, pin.lon);
      ctx.fillStyle = css.getPropertyValue('--accent').trim();
      ctx.strokeStyle = css.getPropertyValue('--surface').trim();
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - 16, 7, Math.PI * 0.8, Math.PI * 0.2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y - 16, 2.5, 0, Math.PI * 2); ctx.fillStyle = css.getPropertyValue('--surface').trim(); ctx.fill();
    },
    onClick(x, y) {
      if (!current) return;
      const ll = map.unproject(x, y);
      pin = { lat: Math.round(ll.lat * 1e5) / 1e5, lon: Math.round(ll.lon * 1e5) / 1e5 };
      const f = $('.pl-form');
      if (f) { f.lat.value = pin.lat; f.lon.value = pin.lon; }
      map.redraw();
    },
  });
  const found = data.places.filter((p) => p.place?.status === 'found');
  if (found.length) {
    const lats = found.map((p) => p.place.lat), lons = found.map((p) => p.place.lon);
    map.fitBounds([[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]], { animate: false, maxZoom: 9 });
  } else map.setView(48, 10, 3);

  function pick(key) {
    current = key;
    const p = data.places.find((x) => x.key === key);
    if (!p) return;
    const r = p.place;
    pin = r?.status === 'found' ? { lat: r.lat, lon: r.lon } : null;
    app.querySelectorAll('.pl-table tr').forEach((tr) => tr.classList.toggle('pl-current', tr.dataset.key === key));
    $('.pl-edit-body').innerHTML = String(html`
      <h3 class="pl-name">${p.name}</h3>
      <p class="muted small">${t('Used {n}×:', { n: p.count })} ${Object.entries(p.types).map(([type, n], i) => html`${i ? ', ' : ''}${EVENT_LABEL[type] ? t(EVENT_LABEL[type]) : type}${n > 1 ? ` ×${n}` : ''}`)}${p.years ? ` · ${p.years[0]}${p.years[1] !== p.years[0] ? `–${p.years[1]}` : ''}` : ''}</p>
      ${r?.status === 'found' ? html`<p class="small">${r.label || ''} <span class="badge pl-src-${r.source}">${sourceName(r.source)}</span>${r.query ? html` <span class="muted">${t('searched for “{query}”', { query: r.query })}</span>` : ''}</p>` : ''}
      ${r?.note ? html`<p class="muted small">${r.note}</p>` : ''}
      <form class="pl-form pe-grid">
        <label class="pe-field" for="pl-lat"><span>${t('Latitude')}</span><input id="pl-lat" name="lat" inputmode="decimal" value="${pin?.lat ?? ''}" autocomplete="off"></label>
        <label class="pe-field" for="pl-lon"><span>${t('Longitude')}</span><input id="pl-lon" name="lon" inputmode="decimal" value="${pin?.lon ?? ''}" autocomplete="off"></label>
        <label class="pe-field wide" for="pl-kind"><span>${t('It is')}</span><select id="pl-kind" name="kind">${Object.entries(KIND).map(([k, l]) => html`<option value="${k}" ${k === (r?.kind || 'town') ? 'selected' : ''}>${t(l)}</option>`)}</select></label>
        <p class="wide muted small">${t('Click the map where the place is, or type its coordinates.')}</p>
        <div class="wide pl-buttons">
          <button class="btn btn-primary">${t('Save')}</button>
          <button type="button" class="btn" data-not-place>${t('Not a place')}</button>
          ${r ? html`<button type="button" class="btn btn-quiet" data-reset>${t('Look it up again')}</button>` : ''}
        </div>
        <p class="pl-out wide" role="status"></p>
      </form>`);
    // the map between what the place is and the form, where it is clicked
    $('.pl-form').before($('.pl-map'));
    if (pin) map.setView(pin.lat, pin.lon, Math.max(map.zoom, r?.kind === 'country' ? 4 : r?.kind === 'area' ? 7 : 10));
    else map.redraw();
    const f = $('.pl-form');
    const say = (msg) => { f.querySelector('.pl-out').textContent = msg; };
    const typed = () => { const lat = Number(f.lat.value), lon = Number(f.lon.value); if (f.lat.value && f.lon.value && Number.isFinite(lat) && Number.isFinite(lon)) { pin = { lat, lon }; map.redraw(); } };
    f.lat.addEventListener('change', typed);
    f.lon.addEventListener('change', typed);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      typed();
      if (!pin) { say(t('Click the map where it is first.')); return; }
      await save(p, { method: 'PUT', body: { lat: pin.lat, lon: pin.lon, kind: f.kind.value, label: r?.status === 'found' ? r.label : null } }, t('Saved.'));
    });
    f.querySelector('[data-not-place]').addEventListener('click', () => save(p, { method: 'PUT', body: { status: 'not-a-place' } }, t('Marked as not a place.')));
    f.querySelector('[data-reset]')?.addEventListener('click', () => save(p, { method: 'DELETE' }, t('Forgotten: the next “Find new places” looks for it again.')));
  }
  async function save(p, req, done) {
    try {
      await api(`/api/admin/places/${encodeURIComponent(p.name)}`, req);
      placesChanged();
      await refresh();
      pick(p.key);
      const out = app.querySelector('.pl-out');
      if (out) out.textContent = done;
    } catch (err) { const out = app.querySelector('.pl-out'); if (out) out.textContent = err.message; }
  }

  async function refresh() {
    data = await api('/api/admin/places');
    renderSummary();
    renderList();
  }

  renderSummary();
  renderList();
  if (data.job?.running) poll();
  addEventListener('hashchange', () => map.destroy(), { once: true });
}
