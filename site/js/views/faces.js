// "Who is this?": one photo at a time, with the faces on it that have no name yet, or one that waits for a check
// (server: /api/faces). Anyone signed in can answer, with one tap: a contributor's answer names the face, a viewer's
// is a suggestion that a contributor checks. The likely names come from the tree, with the reason. Every answer can be undone.
import { html, debounce, t, th, tn } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import { api, helps, isGuest } from '../api.js';
import { openLightbox } from '../lightbox.js';
import { noteWords, labelWords } from '../photo-words.js';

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

// why a name is likely (server/likely-names.mjs)
const KIN = { child: N_('child of {name}'), parent: N_('parent of {name}'), spouse: N_('married to {name}'), sibling: N_('brother or sister of {name}') };
function reason(r) {
  if (KIN[r.why]) return t(KIN[r.why], { name: r.ofName });
  if (r.why === 'named') return t('the photo came with this name');
  if (r.why === 'caption') return t('named in the title');
  if (r.why === 'together') return tn(r.n, 'in {n} other photo with {name}', 'in {n} other photos with {name}', { name: r.ofName });
  if (r.why === 'album') return tn(r.n, 'in {n} other photo of the album', 'in {n} other photos of the album');
  if (r.why === 'said') return t('{name} thinks so', { name: r.by });
  return t('suggested by the AI');
}

/** The photos to go through: those with a name to check first, then the surest, and last what you don't know. */
function toGoThrough(state) {
  const by = new Map();
  for (const f of [...(state.canName ? state.toCheck : []), ...state.unnamed]) (by.get(f.key) || by.set(f.key, []).get(f.key)).push(f);
  const rank = (l) => (l.every((f) => f.passed) ? -100 : l.some((f) => f.person) ? 100 : Math.max(...l.map((f) => (f.passed ? 0 : (f.strong ? 50 : 0) + (f.likely[0]?.score || 0)))));
  return [...by.values()].map((l) => l.sort((a, b) => a.box[0] - b.box[0])).sort((a, b) => rank(b) - rank(a));
}

const nameLink = (id, name) => html`<a href="#/person/${encodeURIComponent(id)}"><strong>${name}</strong></a>`;
const years = (x) => (x.birth || x.death ? html` <span class="muted">${x.birth ?? ''}–${x.death ?? ''}</span>` : '');

export async function renderFaces(app) {
  app.innerHTML = String(html`<section class="panel fc-page" aria-labelledby="fc-h"><h1 id="fc-h" tabindex="-1">${t('Who is this?')}</h1>
    <p class="muted">${isGuest() ? t("Faces marked on the family's photos that nobody has named yet. In a real family, everyone who signs in can say who it is.") : helps() ? t("Faces marked on the family's photos that nobody has named yet. If you know who it is, say so.") : t("Faces marked on the family's photos that nobody has named yet. If you know who it is, say so. Your answer goes to the family's editors to check.")}</p>
    <div class="fc-one"><p class="muted">${t('Looking…')}</p></div></section>`);
  const root = app.querySelector('.fc-page'), one = app.querySelector('.fc-one');   // listeners on the page, not on #app (which outlives it)
  const state = await api('/api/faces');
  const photos = toGoThrough(state);
  const said = new Map();   // face id -> what was just answered, as a line with Undo
  let at = 0;
  const face = (el) => photos[at]?.find((f) => f.id === Number(el.closest('.fc-card')?.dataset.id));

  const card = (f, n) => {
    const done = said.get(f.id);
    const names = f.likely.filter((x) => x.id !== f.person);
    return html`<li class="fc-card" data-id="${f.id}">
      <button type="button" class="fc-face" aria-label="${t('Show the whole photo')}"><span class="fc-n" aria-hidden="true">${n}</span></button>
      <div class="fc-body">${done ? html`<p class="dt-ok">${done}</p><p><button type="button" class="btn btn-small" data-undo>${t('Undo')}</button></p>` : html`
        ${f.person ? html`<p>${th('Suggested: {name}', { name: nameLink(f.person, f.name) })}</p>
          ${f.answers.length ? html`<p class="small">${f.answers.map((a) => html`${t('{who} says {name}.', { who: a.by, name: a.name })} `)}</p>` : f.note ? html`<p class="muted small">${noteWords(f)}</p>` : ''}
          ${state.canName ? html`<p class="fc-actions"><button type="button" class="btn btn-small btn-primary" data-pick="${f.person}">${t('Yes, that is right')}</button> <button type="button" class="btn btn-small" data-no="${f.person}">${t('No')}</button></p>` : ''}`
        : f.label ? html`<p class="muted small">${t('Marked as: {label}', { label: labelWords(f.label) })}</p>` : ''}
        ${state.canAnswer ? html`${names.length ? html`<ul class="fc-likely">${names.map((x) => html`<li><button type="button" class="btn btn-small${f.strong && x === names[0] && !f.person ? ' btn-primary' : ''}" data-pick="${x.id}">${x.name}${years(x)}</button>
            <span class="muted small">${reason(x.reasons[0])}</span>
            <button type="button" class="linkish small" data-no="${x.id}" aria-label="${t('It is not {name}', { name: x.name })}">${t('Not them')}</button></li>`)}</ul>` : ''}
          <label class="fc-search">${t('Someone else:')} <input type="search" autocomplete="off" placeholder="${t('Type a name')}"></label>
          <ul class="pe-found fc-found" role="listbox" aria-label="${t('Matching people')}"></ul>
          <p class="fc-actions"><button type="button" class="btn btn-small" data-unknown>${t("I don't know")}</button> <button type="button" class="btn btn-small" data-ask>${t('Ask someone')}</button></p>` : ''}`}
        <p class="fc-out small" aria-live="polite"></p>
      </div></li>`;
  };

  function draw(focus = false) {
    const l = photos[at];
    if (!l) {
      one.innerHTML = String(html`<p class="fc-end" tabindex="-1">${photos.length ? t('That was the last photo. Thank you.') : t('Every face marked on a photo has a name.')} ${helps() ? th('Mark more from a photo: open it and choose {action}.', { action: html`<em>${t('Mark who is in this photo')}</em>` }) : ''}</p>
        ${photos.length ? html`<p><button type="button" class="btn" data-step="-1">${t('Previous photo')}</button></p>` : ''}`);
      if (focus) one.querySelector('.fc-end').focus();
      return;
    }
    const p = l[0].photo, here = p.people.map((x) => x.name);
    one.innerHTML = String(html`<div class="fc-nav"><button type="button" class="btn btn-small" data-step="-1" ${at ? '' : html`disabled`}>${t('Previous photo')}</button>
        <h2 tabindex="-1">${t('Photo {n} of {total}', { n: at + 1, total: photos.length })}</h2>
        <button type="button" class="btn btn-small" data-step="1">${t('Next photo')}</button></div>
      <div class="fc-two"><figure class="fc-photo"><div class="fc-stage"><img src="${D.mediaUrl(p)}" alt="${p.title || t('Photo')}">
          ${l.map((f, i) => html`<span class="fc-box" style="left:${f.box[0] * 100}%;top:${f.box[1] * 100}%;width:${f.box[2] * 100}%;height:${f.box[3] * 100}%"><b>${i + 1}</b></span>`)}</div>
        <figcaption>${p.title ? html`<a href="#/photo/${encodeURIComponent(l[0].key)}">${p.title}</a>` : html`<a href="#/photo/${encodeURIComponent(l[0].key)}">${t('Open the photo')}</a>`}${here.length ? html`<br><span class="muted small">${t('In a photo with {names}', { names: here.join(', ') })}</span>` : ''}
          ${helps() ? html`<br><a class="small" href="#/photo/${encodeURIComponent(l[0].key)}/who">${t('Mark who is in this photo')}</a>` : ''}</figcaption></figure>
        <ol class="fc-grid">${l.map((f, i) => card(f, i + 1))}</ol></div>`);
    one.querySelectorAll('.fc-face').forEach((el) => crop(el, D.thumbUrl(p, 'md'), face(el).box));
    if (focus) one.querySelector('.fc-nav h2').focus();
  }
  const redraw = (f) => { const i = photos[at].indexOf(f), li = one.querySelector(`.fc-card[data-id="${f.id}"]`); if (!li) return; li.outerHTML = String(card(f, i + 1)); const el = one.querySelector(`.fc-card[data-id="${f.id}"]`); crop(el.querySelector('.fc-face'), D.thumbUrl(f.photo, 'md'), f.box); el.querySelector('[data-undo], [data-pick], input')?.focus(); };

  async function send(f, li, body, line) {
    li.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const r = await api(`/api/faces/${f.id}/answer`, { method: 'POST', body });
      if (body.no) { f.no = { person: f.person, name: f.name, likely: f.likely }; f.likely = f.likely.filter((x) => x.id !== body.person); if (f.person === body.person && state.canName) { f.person = undefined; f.name = undefined; } }
      said.set(f.id, line(r));
      redraw(f);
    } catch (err) { li.querySelectorAll('button').forEach((b) => { b.disabled = false; }); li.querySelector('.fc-out').innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
  }

  root.addEventListener('click', async (e) => {
    const step = e.target.closest('[data-step]');
    if (step) { at = Math.max(0, at + Number(step.dataset.step)); draw(true); return; }
    const li = e.target.closest('.fc-card'), f = li && face(li);
    if (!f) return;
    const pick = e.target.closest('[data-pick], .fc-found li[data-id]'), no = e.target.closest('[data-no]');
    if (e.target.closest('.fc-face')) {
      openLightbox([{ src: D.mediaUrl(f.photo), m: f.photo, title: f.photo.title || t('Photo'), caption: String(html`<strong class="lb-title">${f.photo.title || ''}</strong>`) }], 0, e.target.closest('.fc-face'));
    } else if (pick) {
      const person = pick.dataset.pick || pick.dataset.id;
      await send(f, li, { person }, (r) => (r.confirmed ? th('Named: {name}. Thank you.', { name: nameLink(person, D.displayName(D.person(person))) }) : t('Thank you. An editor will check it.')));
    } else if (no) {
      await send(f, li, { person: no.dataset.no, no: true }, () => t('Noted: it is not {name}.', { name: D.displayName(D.person(no.dataset.no)) }));
    } else if (e.target.closest('[data-unknown]')) {
      await send(f, li, { unknown: true }, () => t("Noted: you don't know. It comes last next time."));
    } else if (e.target.closest('[data-ask]')) {
      (await import('./talk.js')).openAsk({ photo: f.key, name: f.photo.title || t('Photo') }, e.target.closest('[data-ask]'));
    } else if (e.target.closest('[data-undo]')) {
      try {
        await api(`/api/faces/${f.id}/answer`, { method: 'DELETE' });
        if (f.no) { Object.assign(f, f.no); delete f.no; }
        said.delete(f.id);
        redraw(f);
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
