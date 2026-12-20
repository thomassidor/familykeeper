// Photo albums (tree.albums): every photo of an album, also the ones nobody is tagged in.
// #/albums                 all albums
// #/albums/<set>/<album>   one album, with a filter on caption text and on who is in the photo
import { html, plural, fold, cap, debounce, t, th, tn } from '../util.js';
import * as D from '../data.js';
import { photoCaption, photoDate, isEstimate } from './person.js';
import { openLightbox } from '../lightbox.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const ownerOf = (m) => arr(m.tagged).map(D.person).find(Boolean) || null;

export function renderAlbums(app, setId, albumId, params) {
  const sets = D.albumSets();
  if (setId && albumId) return renderAlbum(app, sets.find((s) => s.id === setId), albumId, params);
  const total = sets.reduce((n, s) => n + s.albums.reduce((k, a) => k + arr(a.photos).length, 0), 0);
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">${t('Photo albums')}</h1>
    <p class="muted">${tn(total, '{n} photo. The photos also appear on the pages of the people tagged in them.', '{n} photos. The photos also appear on the pages of the people tagged in them.')}</p>
    ${!sets.length ? html`<p>${t('No albums yet.')}</p>` : ''}
    ${sets.map((s) => html`<h2>${cap(s.title || s.id)}</h2>
      ${s.about ? html`<p>${s.about}</p>` : ''}
      ${s.url ? html`<p class="muted">${th('Source: {link}', { link: html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.url}</a>` })}${s.attribution ? ` · © ${s.attribution}` : ''}</p>` : ''}
      <ul class="album-list">${s.albums.map((a) => {
        const ph = arr(a.photos);
        const cover = ph.find((m) => arr(m.tagged).length > 1) || ph[0];
        const untagged = ph.filter((m) => !arr(m.tagged).length).length;
        const years = ph.map((m) => photoDate(m, ownerOf(m))?.year).filter(Boolean).sort((x, y) => x - y);
        return html`<li><a class="album-card" href="#/albums/${encodeURIComponent(s.id)}/${encodeURIComponent(a.id)}">
          ${cover ? html`<img src="${D.thumbUrl(cover)}" alt="" loading="lazy" decoding="async">` : ''}
          <span class="album-title">${a.title || a.id}</span>
          <span class="muted small">${plural(ph.length, 'photo')}${years.length ? ` · ${years[0]}${years.at(-1) !== years[0] ? `–${years.at(-1)}` : ''}` : ''}${untagged ? ` · ${t('{n} without names', { n: untagged })}` : ''}</span></a></li>`;
      })}</ul>`)}
  </section>`);
  document.title = `${t('Albums')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}

function renderAlbum(app, set, albumId, params) {
  const album = set?.albums.find((a) => a.id === albumId);
  if (!album) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Album not found')}</h1><p><a href="#/albums">${t('All albums')}</a></p></section>`); return; }
  const all = arr(album.photos);
  const people = new Map();
  for (const m of all) for (const id of arr(m.tagged)) if (D.person(id)) people.set(id, (people.get(id) || 0) + 1);
  const q = params.get('q') || '', who = params.get('who') || '';
  app.innerHTML = String(html`<section class="panel">
    <p><a href="#/albums">← ${t('All albums')}</a></p>
    <h1 tabindex="-1">${set.title ? `${album.title || album.id}` : album.id} <span class="muted">(${all.length})</span></h1>
    <p class="muted">${set.title || set.id}${album.url ? html` · <a href="${album.url}" target="_blank" rel="noopener noreferrer">${t('original album')} ↗</a>` : ''}</p>
    <form class="album-filter" role="search">
      <label>${t('Caption')} <input type="search" name="q" value="${q}" placeholder="${t('e.g. a place, wedding, 1936')}" autocomplete="off"></label>
      <label>${t('Person')} <select name="who">
        <option value="">${t('Anyone')}</option>
        <option value="-" ${who === '-' ? 'selected' : ''}>${t('Nobody named')}</option>
        ${[...people].sort((a, b) => b[1] - a[1]).map(([id, n]) => html`<option value="${id}" ${who === id ? 'selected' : ''}>${D.displayName(D.person(id))} (${n})</option>`)}
      </select></label>
    </form>
    <p class="muted" role="status" id="album-count"></p>
    <ul class="gallery album-gallery"></ul>
  </section>`);
  const form = app.querySelector('.album-filter');
  const list = app.querySelector('.album-gallery');
  const count = app.querySelector('#album-count');
  // each photo's searchable text, folded once
  const hay = all.map((m) => fold(`${m.caption || ''} ${m.location || ''} ${m.event || ''} ${arr(m.captionNames).join(' ')}`));
  let shown = [];
  const draw = () => {
    const fq = fold(form.q.value.trim()), fw = form.who.value;
    shown = all.filter((m, i) => (!fq || hay[i].includes(fq))
      && (!fw || (fw === '-' ? !arr(m.tagged).length : arr(m.tagged).includes(fw))));
    count.textContent = shown.length === all.length ? plural(all.length, 'photo') : tn(all.length, '{shown} of {n} photo', '{shown} of {n} photos', { shown: shown.length });
    list.innerHTML = String(html`${shown.map((m, i) => {
      const d = photoDate(m, ownerOf(m));
      const n = arr(m.tagged).length;
      return html`<li><button type="button" class="gallery-item" data-index="${i}" aria-label="${t('Open photo: {caption}', { caption: m.caption || t('no caption') })}">
        <img src="${D.thumbUrl(m)}" alt="${m.caption || ''}" loading="lazy" decoding="async">
        ${d || n ? html`<span class="gallery-meta${isEstimate(d) ? ' est' : ''}" aria-hidden="true">${d ? (isEstimate(d) ? `≈ ${d.year}` : d.short) : ''}${n ? html`${d ? ' · ' : ''}👥 ${n}` : ''}</span>` : ''}</button></li>`;
    })}`);
    const qs = new URLSearchParams();
    if (form.q.value.trim()) qs.set('q', form.q.value.trim());
    if (fw) qs.set('who', fw);
    history.replaceState(null, '', `#/albums/${encodeURIComponent(set.id)}/${encodeURIComponent(album.id)}${qs.size ? `?${qs}` : ''}`);
  };
  // one listener for the whole gallery; captions are built only for the photos opened
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.gallery-item');
    if (!b) return;
    const items = shown.map((m) => ({ src: D.mediaUrl(m), m, title: m.caption || album.title, caption: () => String(photoCaption(m, ownerOf(m))), boxes: () => D.boxesFor(m) }));
    openLightbox(items, +b.dataset.index, b);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  form.q.addEventListener('input', debounce(draw, 150));
  form.who.addEventListener('change', draw);
  draw();
  document.title = `${album.title || album.id} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}
