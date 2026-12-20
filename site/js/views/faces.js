// "Who is this?": faces marked on photos that nobody has named yet (server: /api/faces). Anyone signed
// in can answer: a contributor's answer names the face; a viewer's is a suggestion that a contributor
// checks under "Names to check". The whole photo opens in the viewer, or (contributors) on the page
// where people are marked in it.
import { html, debounce } from '../util.js';
import * as D from '../data.js';
import { api, canEdit } from '../api.js';
import { openLightbox } from '../lightbox.js';

/** The face in box [x, y, w, h] (fractions of the photo) as a cropped picture. */
function crop(el, src, [x, y, w, h]) {
  el.style.backgroundImage = `url("${src}")`;
  el.style.backgroundSize = `${100 / w}% ${100 / h}%`;
  el.style.backgroundPosition = `${w < 1 ? (x / (1 - w)) * 100 : 0}% ${h < 1 ? (y / (1 - h)) * 100 : 0}%`;
  const im = new Image();
  im.onload = () => { el.style.aspectRatio = `${(w * im.naturalWidth) / (h * im.naturalHeight)}`; };
  im.src = src;
}

const card = (f, check) => html`<li class="fc-card" data-id="${f.id}" data-key="${f.key}">
  <button type="button" class="fc-face" aria-label="Show the whole photo${f.photo.title ? `: ${f.photo.title}` : ''}"></button>
  <div class="fc-body">
    ${check ? html`<p>Suggested: <a href="#/person/${encodeURIComponent(f.person)}"><strong>${f.name}</strong></a></p>${f.note ? html`<p class="muted small">${f.note}</p>` : ''}
      <p class="fc-actions"><button type="button" class="btn btn-small btn-primary" data-yes>Yes, that is right</button> <button type="button" class="btn btn-small" data-no>No</button></p>`
    : html`${f.label ? html`<p class="muted small">Marked as: ${f.label}</p>` : ''}
      ${f.photo.people.length ? html`<p class="small">In a photo with ${f.photo.people.map((p) => p.name).join(', ')}</p>` : ''}
      <div class="fc-quick">${f.photo.people.slice(0, 8).map((p) => html`<button type="button" class="chip" data-pick="${p.id}">${p.name}</button>`)}</div>
      <label class="fc-search">Someone else: <input type="search" autocomplete="off" placeholder="Type a name"></label>
      <ul class="pe-found fc-found" role="listbox" aria-label="Matching people"></ul>`}
    <p class="fc-out small" aria-live="polite"></p>
  </div></li>`;

export async function renderFaces(app) {
  app.innerHTML = String(html`<section class="panel fc-page" aria-labelledby="fc-h"><h1 id="fc-h" tabindex="-1">Who is this?</h1>
    <p class="muted">Faces marked on the family's photos that nobody has named yet. If you know who it is, say so.${canEdit() ? '' : ' Your answer goes to the family\'s editors to check.'}</p>
    <div class="fc-check"></div><div class="fc-list"><p class="muted">Looking…</p></div></section>`);
  const $ = (s) => app.querySelector(s);
  const root = $('.fc-page');   // listeners on the page, not on #app (which outlives it)
  const state = await api('/api/faces');
  const all = [...state.unnamed, ...state.toCheck];

  function draw() {
    $('.fc-check').innerHTML = String(state.canName && state.toCheck.length ? html`<h2>Names to check (${state.toCheck.length})</h2>
      <p class="muted small">Suggested by the AI or by someone on this page. Is it right?</p><ol class="fc-grid">${state.toCheck.map((f) => card(f, true))}</ol>` : '');
    $('.fc-list').innerHTML = String(state.unnamed.length ? html`<h2>Not named yet (${state.unnamed.length})</h2><ol class="fc-grid">${state.unnamed.map((f) => card(f, false))}</ol>`
      : html`<p>Every face marked on a photo has a name. ${canEdit() ? html`Mark more from a photo: open it and choose <em>Mark who is in this photo</em>.` : ''}</p>`);
    app.querySelectorAll('.fc-card').forEach((li) => {
      const f = all.find((x) => x.id === Number(li.dataset.id));
      crop(li.querySelector('.fc-face'), D.mediaUrl(f.photo), f.box);
    });
  }

  async function answer(li, person) {
    const out = li.querySelector('.fc-out');
    try {
      const r = await api(`/api/faces/${li.dataset.id}/answer`, { method: 'POST', body: { person } });
      const f = state.unnamed.find((x) => x.id === Number(li.dataset.id));
      state.unnamed = state.unnamed.filter((x) => x !== f);
      if (!r.confirmed && state.canName) state.toCheck.push({ ...f, person, name: D.displayName(D.person(person)) });
      li.querySelector('.fc-body').innerHTML = String(html`<p class="dt-ok">${r.confirmed ? html`Named: <a href="#/person/${encodeURIComponent(person)}">${D.displayName(D.person(person))}</a>. Thank you.` : 'Thank you. An editor will check it.'}</p>`);
    } catch (err) { out.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
  }

  root.addEventListener('click', async (e) => {
    const li = e.target.closest('.fc-card');
    if (!li) return;
    const f = all.find((x) => x.id === Number(li.dataset.id));
    if (e.target.closest('.fc-face')) {
      if (canEdit()) { location.hash = `#/photo/${encodeURIComponent(f.key)}`; return; }
      openLightbox([{ src: D.mediaUrl(f.photo), title: f.photo.title || 'Photo', caption: String(html`<strong class="lb-title">${f.photo.title || ''}</strong>`) }], 0, e.target.closest('.fc-face'));
      return;
    }
    const pick = e.target.closest('[data-pick], .fc-found li[data-id]');
    if (pick) { await answer(li, pick.dataset.pick || pick.dataset.id); return; }
    if (e.target.closest('[data-yes], [data-no]')) {
      const yes = Boolean(e.target.closest('[data-yes]'));
      try {
        await api(`/api/tags/${li.dataset.id}`, { method: 'PATCH', body: yes ? { status: 'confirmed', note: null } : { person_id: null, status: 'confirmed', note: null } });
        state.toCheck = state.toCheck.filter((x) => x !== f);
        if (!yes) state.unnamed.push({ ...f, person: undefined, name: undefined });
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
