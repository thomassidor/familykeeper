// Admin: every photo on one timeline, with a bar for the span of years it was probably taken in.
// Faint band = years that are possible at all (people alive, before upload); bar = the estimate,
// coloured by confidence; dot = best year; ◆ = the source's date; │ = uploaded.
import { html, t, tn, th, plural, cap } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import { api } from '../api.js';
import { aiSetup } from './admin-ai.js';

const NOW = new Date().getFullYear();
// "confirmed" and not "Confirmed" (that is the church confirmation, on the person page)
const CONF_WORD = { confirmed: N_('confirmed'), probable: N_('probable'), possible: N_('possible') };
const confLabel = (c) => (CONF_WORD[c] ? cap(t(CONF_WORD[c])) : '');
const FILTERS = [
  ['open', N_('Not confirmed')], ['review', N_('Needs review')], ['undated', N_('Undated')],
  ['possible', CONF_WORD.possible], ['probable', CONF_WORD.probable], ['confirmed', CONF_WORD.confirmed], ['all', N_('All')],
];
const filterLabel = (k, l) => (CONF_WORD[k] ? confLabel(k) : t(l));

function mediaIndex() {
  const idx = new Map();
  for (const p of D.allPeople()) for (const m of D.photos(p)) { const k = D.mediaKey(m); if (k && !idx.has(k)) idx.set(k, m); }
  return idx;
}
const conf = (ph) => (ph.status === 'not-a-photo' ? 'not' : ph.estimate?.confidence || 'undated');
const needsReview = (ph) => ph.status !== 'not-a-photo' && ph.status !== 'manual'
  && (!ph.estimate || ph.estimate.confidence === 'possible' || ph.conflicts > 0 || ph.split);
const MAX_PX = 80;   // pixels per year, zoomed in all the way
const MIN_YEARS = 12;
const CHUNK = 50;    // rows in a group
const SEND = 400;    // photos in one request
/** Whether a photo has an estimate to approve or reject: worked out, and not decided by hand yet. */
export const decidable = (ph) => ph.status === 'dated' && Boolean(ph.estimate);
/** The years the timeline shows: those of the photos on the list (the estimate, else the possible years), a little padded. */
export function span(rows, now = NOW) {
  const ys = rows.flatMap((ph) => { const r = ph.estimate || ph.hard; return r ? [r.from, r.to] : []; }).filter((y) => y > 1700);
  if (!ys.length) return { start: now - 30, end: now + 2 };
  let start = Math.max(1840, Math.min(...ys) - 2), end = Math.min(now + 2, Math.max(...ys) + 3);
  if (end - start < MIN_YEARS) {
    const extra = MIN_YEARS - (end - start);
    end = Math.min(now + 2, end + Math.ceil(extra / 2));
    start = end - MIN_YEARS;
  }
  return { start, end };
}
const centre = (ph) => ph.estimate?.year ?? (ph.hard ? (ph.hard.from + ph.hard.to) / 2 : 9999);

export async function renderAdminDating(app, params) {
  const [list, status] = await Promise.all([api('/api/admin/photos'), api('/api/admin/status')]);
  let photos = list;
  const media = mediaIndex();
  const state = {
    filter: params.get('f') || sessionStorage.getItem('adm.filter') || 'open',
    sort: sessionStorage.getItem('adm.sort') || 'year',
    px: 0,   // 0 = fit the years of the list to the window
  };
  // a zoom is kept for the list it was made on (back from a photo), not for another one
  const zoom = (() => { try { return JSON.parse(sessionStorage.getItem('adm.zoom')); } catch { return null; } })();
  if (zoom?.f === state.filter) state.px = Number(zoom.px) || 0;
  let stop = false, busy = false;
  const picked = new Set();              // keys of the photos ticked
  let lastPick = null, last = null;      // the row ticked last (shift-click ticks up to here); the last decision, to undo

  app.innerHTML = String(html`<section class="adm adm-dating" aria-labelledby="adm-h">
    <header class="adm-head">
      <div>
        <h1 id="adm-h" tabindex="-1">${t('Photo dating')}</h1>
        <p class="muted adm-summary"></p>
      </div>
      <div class="adm-controls">
        <div class="chips" role="group" aria-label="${t('Show')}">${FILTERS.map(([k, l]) => html`<button type="button" class="chip" data-f="${k}" aria-pressed="false">${filterLabel(k, l)} <span class="chip-n"></span></button>`)}</div>
        <label class="adm-sort">${t('Sort')} <select>
          <option value="year">${t('by year')}</option><option value="width">${t('most uncertain first')}</option><option value="name">${t('by name')}</option>
        </select></label>
        <span class="adm-zoom"><button type="button" class="btn btn-icon" data-z="-1" aria-label="${t('Zoom out')}">−</button><button type="button" class="btn btn-icon" data-z="1" aria-label="${t('Zoom in')}">+</button></span>
        <button type="button" class="btn btn-primary adm-ai" hidden></button>
        <span class="adm-progress" role="status"></span>
      </div>
      ${status.aiCredentials ? '' : html`<details class="notice adm-note"><summary>${t('AI dating is off on this server')}</summary>
        <p>${aiSetup(status)} ${th('Without it, Claude Code agents can do the same job: {makeTasks}, then {importAnswers}.', {
          makeTasks: html`<code>familykeeper make-tasks</code>`, importAnswers: html`<code>familykeeper import-answers</code>`,
        })}</p></details>`}
      <ul class="adm-legend" aria-label="${t('Legend')}">
        <li><span class="lg lg-hard"></span> ${t('possible years (alive, before upload)')}</li>
        <li><span class="lg lg-confirmed"></span> ${t('confirmed')}</li><li><span class="lg lg-probable"></span> ${t('probable')}</li><li><span class="lg lg-possible"></span> ${t('possible')}</li>
        <li><span class="lg-dot"></span> ${t('best year')}</li><li><span class="lg-src">◆</span> ${t("the source's date (hollow: a scan date)")}</li><li><span class="lg-up">│</span> ${t('uploaded')}</li>
      </ul>
    </header>
    <div class="adm-bulk" role="group" aria-label="${t('Several photos at once')}">
      <label class="check"><input type="checkbox" class="adm-all"> ${t('Select all')}</label>
      <button type="button" class="btn btn-small btn-primary" data-bulk="accept" disabled>${t('Approve dates')}</button>
      <button type="button" class="btn btn-small" data-bulk="reject" disabled>${t('Reject dates')}</button>
      <button type="button" class="btn btn-small btn-quiet" data-bulk="undo" hidden>${t('Undo')}</button>
      <span class="adm-picked muted" role="status"></span>
      <span class="adm-bulk-out" role="status"></span>
    </div>
    <div class="adm-tl" tabindex="0" aria-label="${t('Photos on a timeline')}"><div class="adm-axis" aria-hidden="true"></div><ol class="adm-rows"></ol></div>
  </section>`);

  const $ = (s) => app.querySelector(s);
  $('.adm-sort select').value = state.sort;

  function visible() {
    let v = photos.filter((ph) => {
      const c = conf(ph);
      switch (state.filter) {
        case 'open': return c !== 'confirmed' && c !== 'not';
        case 'review': return needsReview(ph);
        case 'undated': return c === 'undated';
        case 'all': return true;
        default: return c === state.filter;
      }
    });
    const nm = (ph) => (ph.people[0]?.name || ph.title || '').toLowerCase();
    const width = (ph) => (ph.estimate ? ph.estimate.to - ph.estimate.from : 1000 + (ph.hard ? ph.hard.to - ph.hard.from : 0));
    v = v.sort(state.sort === 'width' ? (a, b) => width(b) - width(a) : state.sort === 'name' ? (a, b) => nm(a).localeCompare(nm(b)) : (a, b) => centre(a) - centre(b));
    return v;
  }

  /** The buttons and the count; the ticks themselves are on the rows. */
  function renderBulk() {
    const can = visible().filter(decidable), n = picked.size, all = $('.adm-all');
    all.checked = n > 0 && n === can.length;
    all.indeterminate = n > 0 && n < can.length;
    all.disabled = !can.length;
    $('.adm-picked').textContent = n ? tn(n, '{n} photo selected', '{n} photos selected') : t('Tick the photos whose dates you want to approve or reject; Shift-click ticks a whole range.');
    for (const b of app.querySelectorAll('[data-bulk="accept"], [data-bulk="reject"]')) b.disabled = !n || busy;
    $('[data-bulk="undo"]').hidden = !last;
  }
  const tick = (key, on) => { if (on) picked.add(key); else picked.delete(key); };
  function showTicks() {
    app.querySelectorAll('.adm-pick input').forEach((el) => { el.checked = picked.has(el.value); el.closest('.adm-row').classList.toggle('picked', el.checked); });
    renderBulk();
  }

  function render() {
    const counts = { open: 0, review: 0, undated: 0, possible: 0, probable: 0, confirmed: 0, all: photos.length };
    for (const ph of photos) {
      const c = conf(ph);
      if (c !== 'confirmed' && c !== 'not') counts.open++;
      if (needsReview(ph)) counts.review++;
      if (counts[c] != null) counts[c]++;
    }
    app.querySelectorAll('.chip').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.f === state.filter));
      b.querySelector('.chip-n').textContent = counts[b.dataset.f] ?? '';
    });
    const ai = photos.filter((p) => p.ai).length;
    $('.adm-summary').textContent = t('{photos} · {confirmed} confirmed, {probable} probable, {possible} possible, {undated} undated · {ai} analysed by the AI · {placed} people placed in photos', {
      photos: plural(photos.length, 'photo'), confirmed: counts.confirmed, probable: counts.probable, possible: counts.possible, undated: counts.undated,
      ai, placed: photos.reduce((a, p) => a + p.tags.placed, 0),
    });

    const rows = visible();
    const can = new Set(rows.filter(decidable).map((r) => r.key));
    for (const k of picked) if (!can.has(k)) picked.delete(k);   // only what is on the list can be decided
    sessionStorage.setItem('adm.order', JSON.stringify(rows.map((r) => r.key)));
    const { start, end } = span(rows);
    const avail = $('.adm-tl').clientWidth - parseFloat(getComputedStyle($('.adm-axis')).paddingLeft);
    const px = state.px || Math.min(MAX_PX, Math.max(3, Math.floor((avail - 16) / (end - start))));
    const W = (end - start) * px;
    const x = (y) => (Math.min(end, Math.max(start, y)) - start) * px;
    const inView = (y) => y >= start && y < end;

    const ticks = [];
    const step = px >= 45 ? 1 : px >= 24 ? 2 : px >= 10 ? 5 : px >= 5 ? 10 : 20;
    for (let y = Math.ceil(start / step) * step; y <= end; y += step) ticks.push(y);
    $('.adm-axis').innerHTML = String(html`<div class="adm-axis-track" style="width:${W}px">${ticks.map((y) => html`<span style="left:${x(y)}px">${y}</span>`)}</div>`);

    const row = (ph) => {
      const m = media.get(ph.key);
      const thumb = m ? D.thumbUrl(m, D.thumbSize(42)) : `data/${ph.local}`;   // 2.6rem on the page
      // one person: the whole name (a first name alone is often shared); more: first names
      const names = ph.people.length === 1 ? [ph.people[0].name] : ph.people.map((p) => p.name.split(' ')[0]);
      const who = names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ') || ph.title || t('Photo');
      const c = conf(ph);
      const e = ph.estimate;
      const href = `#/admin/photo/${encodeURIComponent(ph.key)}`;
      const tip = e ? `${e.label} (${e.from}–${e.to}), ${CONF_WORD[e.confidence] ? t(CONF_WORD[e.confidence]) : e.confidence}: ${e.basis}` : ph.status === 'not-a-photo' ? t('Not a photograph') : t('No estimate yet');
      return html`<li class="adm-row c-${c}${picked.has(ph.key) ? ' picked' : ''}">
        ${decidable(ph) ? html`<label class="adm-pick"><input type="checkbox" value="${ph.key}" ${picked.has(ph.key) ? 'checked' : ''} aria-label="${t('Select {photo}, {date}', { photo: who, date: e.label })}"></label>` : html`<span class="adm-pick"></span>`}
        <a class="adm-label" href="${href}">
          <img src="${thumb}" alt="" loading="lazy" decoding="async">
          <span class="adm-who">${who}</span>
          <span class="adm-date">${e ? html`<strong>${e.label}</strong> <span class="badge b-${c}">${confLabel(c)}${ph.status === 'manual' ? ` · ${t('by hand')}` : ''}</span>` : html`<span class="badge b-${c}">${c === 'not' ? t('Not a photo') : t('Undated')}</span>`}
            ${ph.ai ? '' : html`<span class="adm-flag" title="${t('Not analysed by the AI yet')}">${t('no AI')}</span>`}
            ${ph.rejected ? html`<span class="adm-flag" title="${t('Its estimate was rejected')}">${t('rejected')}</span>` : ''}
            ${ph.conflicts ? html`<span class="adm-flag warn" title="${t('Some evidence disagrees')}">⚠ ${ph.conflicts}</span>` : ''}
            ${ph.tags.suggested ? html`<span class="adm-flag" title="${t('Tags suggested by the AI to review')}">${t('{n} to review', { n: ph.tags.suggested })}</span>` : ''}</span>
        </a>
        <a class="adm-track" href="${href}" style="width:${W}px" title="${tip}" tabindex="-1" aria-hidden="true">
          ${ph.hard ? html`<span class="adm-hard" style="left:${x(ph.hard.from)}px;width:${Math.max(2, x(ph.hard.to + 1) - x(ph.hard.from))}px"></span>` : ''}
          ${e ? html`<span class="adm-bar" style="left:${x(e.from)}px;width:${Math.max(4, x(e.to + 1) - x(e.from))}px"></span><span class="adm-dot" style="left:${x(e.year + 0.5)}px"></span>` : ''}
          ${ph.sourceDate?.year && inView(ph.sourceDate.year) ? html`<span class="adm-src ${ph.sourceDatePlausible === false ? 'scan' : ''}" style="left:${x(ph.sourceDate.year + 0.5)}px" title="${t('Date given by {source}: {date}', { source: ph.sourceLabel, date: ph.sourceDate.raw })}">◆</span>` : ''}
          ${ph.uploadedYear && inView(ph.uploadedYear) ? html`<span class="adm-up" style="left:${x(ph.uploadedYear + 0.5)}px"></span>` : ''}
        </a>
      </li>`;
    };
    // by the fifty, so the browser can leave out those off the screen (.adm-chunk in styles.css)
    const chunks = Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK));
    $('.adm-rows').innerHTML = String(html`${chunks.map((c) => html`<div class="adm-chunk" role="presentation" style="--n:${c.length}">${c.map(row)}</div>`)}`);
    if (!rows.length) $('.adm-rows').innerHTML = String(html`<li class="adm-empty muted">${t('No photos in this group.')}</li>`);
    $('.adm-tl').style.setProperty('--px', `${px}px`);
    $('.adm-tl').style.setProperty('--w', `${W}px`);
    $('.adm-tl').style.setProperty('--grid-start', `${-((start % 10) * px)}px`);

    const todo = photos.filter((p) => !p.ai && p.status !== 'manual' && p.status !== 'not-a-photo');
    const btn = $('.adm-ai');
    btn.hidden = !status.aiCredentials || (!todo.length && !busy);
    btn.textContent = busy ? t('Stop') : tn(todo.length, 'Analyse {n} photo with AI', 'Analyse {n} photos with AI');
    renderBulk();
  }

  // ---------- several at once ----------
  $('.adm-rows').addEventListener('click', (e) => {
    const box = e.target.closest('.adm-pick input');
    if (!box) return;
    const keys = [...app.querySelectorAll('.adm-pick input')].map((el) => el.value);
    const a = keys.indexOf(lastPick), b = keys.indexOf(box.value);
    if (e.shiftKey && a >= 0) for (const k of keys.slice(Math.min(a, b), Math.max(a, b) + 1)) tick(k, box.checked);
    else tick(box.value, box.checked);
    lastPick = box.value;
    showTicks();
  });
  $('.adm-all').addEventListener('change', (e) => {
    for (const ph of visible().filter(decidable)) tick(ph.key, e.target.checked);
    showTicks();
  });
  async function decide(action, list) {
    const out = { done: [], skipped: [] };
    busy = true; renderBulk();
    let error = '';
    try {
      for (let i = 0; i < list.length; i += SEND) {
        const r = await api('/api/admin/photo-dates', { method: 'POST', body: { action, photos: list.slice(i, i + SEND) } });
        out.done.push(...r.done); out.skipped.push(...r.skipped);
      }
    } catch (e) { error = e.message; }
    busy = false;
    last = action === 'undo' || !out.done.length ? null : out.done.map((key) => ({ key }));
    picked.clear();
    try { photos = await api('/api/admin/photos'); D.applyOverlay(await api('/api/overlay')); } catch (e) { error ||= e.message; }
    render();
    const n = out.done.length;
    $('.adm-bulk-out').textContent = [
      action === 'accept' ? tn(n, '{n} date approved.', '{n} dates approved.') : action === 'reject' ? tn(n, '{n} date rejected.', '{n} dates rejected.') : tn(n, '{n} photo is as it was.', '{n} photos are as they were.'),
      out.skipped.length ? tn(out.skipped.length, '{n} had changed and was left alone.', '{n} had changed and were left alone.') : '', error].filter(Boolean).join(' ');
  }
  $('.adm-bulk').addEventListener('click', (e) => {
    const action = e.target.closest('[data-bulk]')?.dataset.bulk;
    if (!action || busy) return;
    if (action === 'undo') { if (last) decide('undo', last); return; }
    // what was seen goes along: an estimate that has changed since is not decided unseen
    decide(action, photos.filter((ph) => picked.has(ph.key) && decidable(ph)).map((ph) => ({ key: ph.key, year: ph.estimate.year, from: ph.estimate.from, to: ph.estimate.to })));
  });

  app.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
    state.filter = b.dataset.f; sessionStorage.setItem('adm.filter', state.filter);
    // another list, other years: fit the timeline to them again
    state.px = 0; sessionStorage.removeItem('adm.zoom');
    render(); $('.adm-tl').scrollLeft = 0;
  }));
  $('.adm-sort select').addEventListener('change', (e) => { state.sort = e.target.value; sessionStorage.setItem('adm.sort', state.sort); render(); });
  app.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => {
    const tl = $('.adm-tl'), cur = Number(tl.style.getPropertyValue('--px').replace('px', '')) || 6;
    const mid = (tl.scrollLeft + tl.clientWidth / 2) / cur;
    state.px = Math.min(MAX_PX, Math.max(3, Math.round(cur * (b.dataset.z > 0 ? 1.4 : 1 / 1.4))));
    sessionStorage.setItem('adm.zoom', JSON.stringify({ f: state.filter, px: state.px })); render();
    tl.scrollLeft = mid * state.px - tl.clientWidth / 2;
  }));
  $('.adm-ai').addEventListener('click', async () => {
    if (busy) { stop = true; return; }
    const todo = photos.filter((p) => !p.ai && p.status !== 'manual' && p.status !== 'not-a-photo');
    if (!todo.length) return;
    if (status.ai?.backend === 'claude-code' ? !confirm(tn(todo.length, 'Send {n} photo to Claude ({model}) for analysis?\nThis counts towards the limits of the Claude plan the server is signed in to.', 'Send {n} photos to Claude ({model}) for analysis?\nThis counts towards the limits of the Claude plan the server is signed in to.', { model: status.model }))
      : !confirm(tn(todo.length, 'Send {n} photo to the Claude API ({model}) for analysis?\nThis costs roughly $0.05–0.20 per photo.', 'Send {n} photos to the Claude API ({model}) for analysis?\nThis costs roughly $0.05–0.20 per photo.', { model: status.model }))) return;
    busy = true; stop = false; render();
    let n = 0, failed = 0, why = '';
    // an error with data is the server's own answer; one without means that it did not answer (it is down or restarting)
    const said = (e) => (e.data ? e.message : t('The server did not answer. Wait a minute, then start again.'));
    try {
      for (const ph of todo) {
        if (stop) break;
        $('.adm-progress').textContent = t('Analysing {n} of {total}…', { n: ++n, total: todo.length });
        try { await api(`/api/admin/photos/${encodeURIComponent(ph.key)}/analyze`, { method: 'POST' }); }
        catch (e) {
          failed++;
          $('.adm-progress').textContent = said(e);
          if (e.data?.setup || !e.data) { why = said(e); break; }
        }
        photos = await api('/api/admin/photos');
        render();
      }
      D.applyOverlay(await api('/api/overlay'));
    } catch (e) { why ||= said(e); }
    busy = false;
    render();
    $('.adm-progress').textContent = `${[t('{n} analysed', { n: n - failed }), failed ? t('{n} failed', { n: failed }) : ''].filter(Boolean).join(', ')}${stop ? ` ${t('(stopped)')}` : ''}.${why ? ` ${why}` : ''}`;
  });
  render();
}
