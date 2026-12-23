// "Who is this?": faces marked on photos that nobody has named yet (server: /api/faces). Anyone signed
// in can answer: a contributor's answer names the face; a viewer's is a suggestion that a contributor
// checks under "Names to check". The whole photo opens in the viewer, or (contributors) on the page
// where people are marked in it.
import { html, debounce, t, th } from '../util.js';
import * as D from '../data.js';
import { api, canEdit, isGuest } from '../api.js';
import { openLightbox } from '../lightbox.js';

/**
 * The face in box [x, y, w, h] (fractions of the photo) as a cropped picture. The box is in fractions,
 * so the crop is the same on the medium-size copy (480 px), which is what is loaded.
 */
function crop(el, src, [x, y, w, h]) {
  el.style.backgroundImage = `url("${src}")`;
  el.style.backgroundSize = `${100 / w}% ${100 / h}%`;
  el.style.backgroundPosition = `${w < 1 ? (x / (1 - w)) * 100 : 0}% ${h < 1 ? (y / (1 - h)) * 100 : 0}%`;
  const im = new Image();
  im.onload = () => { el.style.aspectRatio = `${(w * im.naturalWidth) / (h * im.naturalHeight)}`; };
  im.src = src;
}

/** Crop each face only when its card comes near the screen, so a long list does not load every photo at once. */
function lazyCrops(root, faceOf) {
  const fill = (el) => { const f = faceOf(el); if (f) crop(el, D.thumbUrl(f.photo, 'md'), f.box); };
  if (!('IntersectionObserver' in globalThis)) { root.querySelectorAll('.fc-face').forEach(fill); return null; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); fill(e.target); }
  }, { rootMargin: '600px 0px' });
  root.querySelectorAll('.fc-face').forEach((el) => io.observe(el));
  return io;
}

const card = (f, check, answers = true) => html`<li class="fc-card" data-id="${f.id}" data-key="${f.key}">
  <button type="button" class="fc-face" aria-label="${f.photo.title ? t('Show the whole photo: {title}', { title: f.photo.title }) : t('Show the whole photo')}"></button>
  <div class="fc-body">
    ${check ? html`<p>${th('Suggested: {name}', { name: html`<a href="#/person/${encodeURIComponent(f.person)}"><strong>${f.name}</strong></a>` })}</p>${f.note ? html`<p class="muted small">${f.note}</p>` : ''}
      <p class="fc-actions"><button type="button" class="btn btn-small btn-primary" data-yes>${t('Yes, that is right')}</button> <button type="button" class="btn btn-small" data-no>${t('No')}</button></p>`
    : html`${f.label ? html`<p class="muted small">${t('Marked as: {label}', { label: f.label })}</p>` : ''}
      ${f.photo.people.length ? html`<p class="small">${t('In a photo with {names}', { names: f.photo.people.map((p) => p.name).join(', ') })}</p>` : ''}
      ${answers ? html`<div class="fc-quick">${f.photo.people.slice(0, 8).map((p) => html`<button type="button" class="chip" data-pick="${p.id}">${p.name}</button>`)}</div>
      <label class="fc-search">${t('Someone else:')} <input type="search" autocomplete="off" placeholder="${t('Type a name')}"></label>
      <ul class="pe-found fc-found" role="listbox" aria-label="${t('Matching people')}"></ul>` : ''}`}
    <p class="fc-out small" aria-live="polite"></p>
  </div></li>`;

export async function renderFaces(app) {
  app.innerHTML = String(html`<section class="panel fc-page" aria-labelledby="fc-h"><h1 id="fc-h" tabindex="-1">${t('Who is this?')}</h1>
    <p class="muted">${isGuest() ? t("Faces marked on the family's photos that nobody has named yet. In a real family, everyone who signs in can say who it is.") : canEdit() ? t("Faces marked on the family's photos that nobody has named yet. If you know who it is, say so.") : t("Faces marked on the family's photos that nobody has named yet. If you know who it is, say so. Your answer goes to the family's editors to check.")}</p>
    <div class="fc-check"></div><div class="fc-list"><p class="muted">${t('Looking…')}</p></div></section>`);
  const $ = (s) => app.querySelector(s);
  const root = $('.fc-page');   // listeners on the page, not on #app (which outlives it)
  const state = await api('/api/faces');
  // every face by its id (the lists change as faces are named; the faces themselves do not)
  const byId = new Map([...state.unnamed, ...state.toCheck].map((f) => [f.id, f]));
  const faceOf = (el) => byId.get(Number(el.closest('.fc-card')?.dataset.id));
  let io = null;

  function draw() {
    $('.fc-check').innerHTML = String(state.canName && state.toCheck.length ? html`<h2>${t('Names to check ({n})', { n: state.toCheck.length })}</h2>
      <p class="muted small">${t('Suggested by the AI or by someone on this page. Is it right?')}</p><ol class="fc-grid">${state.toCheck.map((f) => card(f, true))}</ol>` : '');
    $('.fc-list').innerHTML = String(state.unnamed.length ? html`<h2>${t('Not named yet ({n})', { n: state.unnamed.length })}</h2><ol class="fc-grid">${state.unnamed.map((f) => card(f, false, state.canAnswer))}</ol>`
      : html`<p>${t('Every face marked on a photo has a name.')} ${canEdit() ? th('Mark more from a photo: open it and choose {action}.', { action: html`<em>${t('Mark who is in this photo')}</em>` }) : ''}</p>`);
    io?.disconnect();
    io = lazyCrops(root, faceOf);
  }

  async function answer(li, person) {
    const out = li.querySelector('.fc-out');
    try {
      const r = await api(`/api/faces/${li.dataset.id}/answer`, { method: 'POST', body: { person } });
      const f = state.unnamed.find((x) => x.id === Number(li.dataset.id));
      state.unnamed = state.unnamed.filter((x) => x !== f);
      if (!r.confirmed && state.canName) { const g = { ...f, person, name: D.displayName(D.person(person)) }; state.toCheck.push(g); byId.set(g.id, g); }
      li.querySelector('.fc-body').innerHTML = String(html`<p class="dt-ok">${r.confirmed ? th('Named: {name}. Thank you.', { name: html`<a href="#/person/${encodeURIComponent(person)}">${D.displayName(D.person(person))}</a>` }) : t('Thank you. An editor will check it.')}</p>`);
    } catch (err) { out.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
  }

  root.addEventListener('click', async (e) => {
    const li = e.target.closest('.fc-card');
    if (!li) return;
    const f = byId.get(Number(li.dataset.id));
    if (e.target.closest('.fc-face')) {
      if (canEdit()) { location.hash = `#/photo/${encodeURIComponent(f.key)}/who`; return; }
      openLightbox([{ src: D.mediaUrl(f.photo), m: f.photo, title: f.photo.title || t('Photo'), caption: String(html`<strong class="lb-title">${f.photo.title || ''}</strong>`) }], 0, e.target.closest('.fc-face'));
      return;
    }
    const pick = e.target.closest('[data-pick], .fc-found li[data-id]');
    if (pick) { await answer(li, pick.dataset.pick || pick.dataset.id); return; }
    if (e.target.closest('[data-yes], [data-no]')) {
      const yes = Boolean(e.target.closest('[data-yes]'));
      try {
        await api(`/api/tags/${li.dataset.id}`, { method: 'PATCH', body: yes ? { status: 'confirmed', note: null } : { person_id: null, status: 'confirmed', note: null } });
        state.toCheck = state.toCheck.filter((x) => x !== f);
        if (!yes) { const g = { ...f, person: undefined, name: undefined }; state.unnamed.push(g); byId.set(g.id, g); }
        draw();
      } catch (err) { li.querySelector('.fc-out').innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
    }
  });
  root.addEventListener('input', debounce((e) => {
    if (!e.target.matches('.fc-search input')) return;
    const li = e.target.closest('.fc-card');
    const q = e.target.value.trim();
    const res = q ? D.search(q, 8) : [];
    li.querySelector('.fc-found').innerHTML = String(html`${res.map((x) => html`<li role="option" tabindex="0" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
  }, 80));
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.fc-found li')) { e.preventDefault(); e.target.click(); } });
  draw();
}
