// Photos: every photo in the tree on one page, from any source, tagged or not (D.allPhotos()).
// #/photos?q=<caption text>&who=<person id | ->&decade=<1930 | ->&src=<source>&sort=<old | new | latest | added>
//   who=-     photos nobody is named in
//   decade=-  photos without a date
//   src       a source system (a photo's origin: 'upload', 'geni' …; 'other' for those the site does
//             not name), or an album: <album set>/<album id>
//   latest    the ones added on this site last, first
// An imported album (tree.albums) is a choice under Source, not the shape of the page. The family's own
// albums (core/albums.mjs) are also shown at the top; contributors make them, choose photos for them here,
// and add photos of anybody (or of people nobody can name yet).
import { html, plural, fold, debounce, t, th, tn } from '../util.js';
import * as D from '../data.js';
import * as API from '../api.js';
import { photoCaption, photoDate, isEstimate } from './person.js';
import { openLightbox } from '../lightbox.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const PAGE = 240;   // photos drawn at a time; "Show more" adds the next
const SORTS = ['old', 'new', 'latest', 'added'];

/** A photo's source: its system, 'upload' for the site's own, 'other' for one the site does not name. */
const sourceOf = (m) => (!m.origin || (m.origin !== 'upload' && D.systemHidden(m.origin)) ? 'other' : m.origin);
const sourceLabel = (s) => (s === 'upload' ? t('Added on this site') : s === 'other' ? t('Other photos') : D.systemLabel(s));

let cache = null, cacheVersion = null;
/** Each photo with what the filters need, worked out once per version of the data. */
function index() {
  if (cache && cacheVersion === D.version()) return cache;
  cache = D.allPhotos().map((ph, i) => {
    const { m } = ph;
    // who is in it: the people tagged, and the people whose page it is on
    const tagged = [...new Set([...arr(m.tagged), ...ph.on])].filter((id) => D.person(id) && !D.isPrivate(D.person(id)));
    // the person it is dated against (no photo date after their death)
    const owner = D.person(tagged[0]);
    const date = photoDate(m, owner);
    return { ...ph, i, owner, date, year: date?.year || null, tagged, source: sourceOf(m),
      hay: fold(`${m.caption || ''} ${m.title || ''} ${m.location || ''} ${m.event || ''} ${arr(m.captionNames).join(' ')}`) };
  });
  cacheVersion = D.version();
  return cache;
}

export function renderPhotos(app, params) {
  const all = index();
  const sets = D.albumSets();
  const edit = API.canEdit() && API.hasServer(), send = API.canSend(), own = D.ownAlbums();
  if (!all.length) {
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Photos')}</h1><p>${t('No photos yet.')}</p>${edit ? html`<p><button type="button" class="btn btn-primary" data-add>${t('Add photos')}</button></p>` : send ? html`<p><button type="button" class="btn btn-primary" data-add>${t('Send photos')}</button></p>` : ''}</section>`);
    app.querySelector('[data-add]')?.addEventListener('click', async (e) => (await import('./person-edit.js')).openAddMedia(null, e.target));
    document.title = `${t('Photos')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
    return;
  }

  // the choices, each with how many photos it has
  const count = (key) => { const c = new Map(); for (const ph of all) for (const k of [].concat(key(ph))) c.set(k, (c.get(k) || 0) + 1); return c; };
  const people = count((ph) => ph.tagged);
  const decades = count((ph) => (ph.year ? Math.floor(ph.year / 10) * 10 : '-'));
  const sources = count((ph) => ph.source);
  const inAlbum = count((ph) => [...new Set(ph.albums.flatMap((a) => [a.set, `${a.set}/${a.id}`]))]);
  const untagged = all.filter((ph) => !ph.tagged.length).length;

  const want = { q: params.get('q') || '', who: params.get('who') || '', decade: params.get('decade') || '', src: params.get('src') || '', sort: SORTS.includes(params.get('sort')) ? params.get('sort') : 'old' };
  const opt = (value, label, on) => html`<option value="${value}" ${on ? 'selected' : ''}>${label}</option>`;
  const decadeList = [...decades.keys()].filter((d) => d !== '-').sort((a, b) => a - b);
  // a source with albums is a group: the whole source, then each of its albums
  const albumSets = sets.filter((s) => s.albums.some((a) => inAlbum.get(`${s.id}/${a.id}`)));
  const plainSources = [...sources.keys()].filter((s) => !albumSets.some((x) => x.id === s)).sort((a, b) => sources.get(b) - sources.get(a));

  app.innerHTML = String(html`<section class="panel photos-page">
    <h1 tabindex="-1">${t('Photos')}</h1>
    <p class="muted">${tn(all.length, '{n} photo. The photos also appear on the pages of the people tagged in them.', '{n} photos. The photos also appear on the pages of the people tagged in them.')}</p>
    ${send ? html`<div class="photo-tools"><button type="button" class="btn btn-primary" data-add>${t('Send photos')}</button></div>` : ''}
    ${edit ? html`<div class="photo-tools"><button type="button" class="btn btn-primary" data-add>${t('Add photos')}</button>
      <button type="button" class="btn" data-new-album>${t('New album')}</button>
      <button type="button" class="btn" data-pick aria-pressed="false">${t('Choose photos')}</button></div>` : ''}
    ${own.length && !want.src ? html`<ul class="album-strip" aria-label="${t('Albums')}">${own.map((a) => html`<li><a href="#/photos?src=site/${encodeURIComponent(a.id)}">${a.photos.length
      ? html`<img src="${D.thumbUrl(a.photos[0])}" alt="" loading="lazy" decoding="async">` : html`<span class="album-empty"></span>`}<strong>${a.title}</strong><span class="muted">${plural(a.photos.length, 'photo')}</span></a></li>`)}</ul>` : ''}
    <button type="button" class="btn photo-filters-btn" aria-expanded="false" aria-controls="photo-filter"></button>
    <form class="photo-filter" id="photo-filter" role="search">
      <label class="pf-q">${t('Caption')} <input type="search" name="q" value="${want.q}" placeholder="${t('e.g. a place, wedding, 1936')}" autocomplete="off"></label>
      <label>${t('Person')} <select name="who">
        ${opt('', t('Anyone'), !want.who)}
        ${untagged ? opt('-', `${t('Nobody named')} (${untagged})`, want.who === '-') : ''}
        ${[...people].sort((a, b) => b[1] - a[1] || D.displayName(D.person(a[0])).localeCompare(D.displayName(D.person(b[0])))).map(([id, n]) => opt(id, `${D.displayName(D.person(id))} (${n})`, want.who === id))}
      </select></label>
      <label>${t('Decade')} <select name="decade">
        ${opt('', t('Any time'), !want.decade)}
        ${decadeList.map((d) => opt(String(d), `${t('{decade}s', { decade: d })} (${decades.get(d)})`, want.decade === String(d)))}
        ${decades.get('-') ? opt('-', `${t('Undated')} (${decades.get('-')})`, want.decade === '-') : ''}
      </select></label>
      ${sources.size > 1 || albumSets.length ? html`<label>${t('Source')} <select name="src">
        ${opt('', t('Any source'), !want.src)}
        ${plainSources.map((s) => opt(s, `${sourceLabel(s)} (${sources.get(s)})`, want.src === s))}
        ${albumSets.map((s) => html`<optgroup label="${s.id === 'site' ? t('Albums made here') : s.title || sourceLabel(s.id)}">
          ${opt(s.id, `${s.id === 'site' ? t('All in an album') : t('All from {source}', { source: sourceLabel(s.id) })} (${sources.get(s.id) || inAlbum.get(s.id) || 0})`, want.src === s.id)}
          ${s.albums.filter((a) => inAlbum.get(`${s.id}/${a.id}`)).map((a) => opt(`${s.id}/${a.id}`, `${a.title || a.id} (${inAlbum.get(`${s.id}/${a.id}`)})`, want.src === `${s.id}/${a.id}`))}
        </optgroup>`)}
      </select></label>` : ''}
      <label>${t('Sort')} <select name="sort">
        ${opt('old', t('Oldest first'), want.sort === 'old')}
        ${opt('new', t('Newest first'), want.sort === 'new')}
        ${opt('latest', t('Added here last'), want.sort === 'latest')}
        ${opt('added', t('As added'), want.sort === 'added')}
      </select></label>
    </form>
    <div class="photo-about muted"></div>
    <p class="muted" role="status" id="photo-count"></p>
    <ul class="gallery photo-gallery"></ul>
    <p class="gallery-more" hidden><button type="button" class="btn"></button></p>
    ${edit ? html`<div class="photo-pickbar" hidden><strong class="pk-n" aria-live="polite"></strong> <span class="pk-acts"></span> <button type="button" class="btn btn-quiet" data-pick-end>${t('Done')}</button></div>` : ''}
  </section>`);

  const form = app.querySelector('.photo-filter');
  const list = app.querySelector('.photo-gallery');
  const status = app.querySelector('#photo-count');
  const about = app.querySelector('.photo-about');
  const more = app.querySelector('.gallery-more');
  const filtersBtn = app.querySelector('.photo-filters-btn');
  const val = (name) => form.elements[name]?.value || '';
  let shown = [], drawn = 0;
  let picking = false;
  const picked = new Set();   // the photos chosen for an album

  const item = (ph, i) => {
    const d = ph.date, n = ph.tagged.length, m = ph.m;
    return html`<li><button type="button" class="gallery-item${picked.has(ph.key) ? ' picked' : ''}" data-index="${i}" aria-label="${t('Open photo: {caption}', { caption: m.caption || m.title || t('no caption') })}">
      <img src="${D.thumbUrl(m)}" alt="${m.caption || m.title || ''}" loading="lazy" decoding="async">
      ${d || n ? html`<span class="gallery-meta${isEstimate(d) ? ' est' : ''}" aria-hidden="true">${d ? (isEstimate(d) ? `≈ ${d.year}` : d.short) : ''}${n ? html`${d ? ' · ' : ''}👥 ${n}` : ''}</span>` : ''}</button></li>`;
  };
  const drawMore = () => {
    const next = shown.slice(drawn, drawn + PAGE);
    list.insertAdjacentHTML('beforeend', String(html`${next.map((ph, k) => item(ph, drawn + k))}`));
    drawn += next.length;
    const left = shown.length - drawn;
    more.hidden = left <= 0;
    more.querySelector('button').textContent = t('Show {n} more', { n: Math.min(left, PAGE) });
  };

  // what the chosen source or album is, and where it came from
  const describe = (src) => {
    const [setId, albumId] = src.split('/');
    const set = sets.find((s) => s.id === setId);
    const album = albumId ? set?.albums.find((a) => a.id === albumId) : null;
    const bits = [];
    if (setId === 'site') {
      if (!album) return '';
      return html`<h2>${album.title}</h2>${album.about ? html`<p class="album-about">${album.about}</p>` : ''}${album.by ? html`<p class="small">${t('Made by {name}', { name: album.by })}</p>` : ''}
        <p><a href="#/photos">${t('All photos')}</a><span data-album-change></span></p>`;
    }
    if (set && !albumId && set.about) bits.push(html`<p>${set.about}</p>`);
    const link = (album?.url || set?.url);
    if (link || set?.attribution) {
      bits.push(html`<p>${link ? th('Source: {link}', { link: html`<a href="${link}" target="_blank" rel="noopener noreferrer">${album?.url ? t('original album') : link} ↗</a>` }) : ''}${set?.attribution ? `${link ? ' · ' : ''}© ${set.attribution}` : ''}</p>`);
    }
    return html`${bits}`;
  };

  const draw = () => {
    const fq = fold(val('q').trim()), who = val('who'), dec = val('decade'), src = val('src'), sort = val('sort');
    const [setId, albumId] = src.split('/');
    shown = all.filter((ph) => (!fq || ph.hay.includes(fq))
      && (!who || (who === '-' ? !ph.tagged.length : ph.tagged.includes(who)))
      && (!dec || (dec === '-' ? !ph.year : ph.year && Math.floor(ph.year / 10) * 10 === +dec))
      && (!src || (albumId ? ph.albums.some((a) => a.set === setId && a.id === albumId) : ph.source === src || ph.albums.some((a) => a.set === src))));
    if (sort === 'latest') {
      const at = (ph) => ph.m.uploadedAt || '';
      shown.sort((a, b) => at(b).localeCompare(at(a)) || a.i - b.i);
    } else if (sort !== 'added') {
      // undated photos last, whichever way; a photo's own place in the list breaks ties
      shown.sort((a, b) => (!a.year) - (!b.year) || (sort === 'new' ? b.year - a.year : a.year - b.year) || a.i - b.i);
    }
    status.textContent = shown.length === all.length ? plural(all.length, 'photo')
      : shown.length ? tn(all.length, '{shown} of {n} photo', '{shown} of {n} photos', { shown: shown.length }) : t('No photos match.');
    about.innerHTML = String(html`${src ? describe(src) : ''}${who === '-' && API.hasServer() ? html`<p>${th('Faces nobody has named yet are also on {link}.', { link: html`<a href="#/faces">${t('Who is this?')}</a>` })}</p>` : ''}`);
    const album = setId === 'site' && own.find((a) => a.id === albumId), change = about.querySelector('[data-album-change]');
    if (album && change && edit) import('./person-edit.js').then((pe) => {
      if (!pe.mayChangeAlbum(album)) return;
      change.innerHTML = String(html` · <button type="button" class="linkish">${t('Change the album')}</button>`);
      change.querySelector('button').addEventListener('click', (e) => pe.openAlbum(album, e.target));
    });
    const used = ['who', 'decade', 'src'].filter((k) => val(k)).length;
    filtersBtn.textContent = used ? t('Filters ({n})', { n: used }) : t('Filters');
    list.innerHTML = '';
    drawn = 0;
    drawMore();
    drawPicked();
    const qs = new URLSearchParams();
    if (val('q').trim()) qs.set('q', val('q').trim());
    for (const k of ['who', 'decade', 'src']) if (val(k)) qs.set(k, val(k));
    if (sort !== 'old') qs.set('sort', sort);
    history.replaceState(null, '', `#/photos${qs.size ? `?${qs}` : ''}`);
  };

  // one listener for the whole gallery; captions are built only for the photos opened
  list.addEventListener('click', (e) => {
    const b = e.target.closest('.gallery-item');
    if (!b) return;
    if (picking) {
      const { key } = shown[+b.dataset.index];
      if (!picked.delete(key)) picked.add(key);
      b.classList.toggle('picked', picked.has(key)); b.setAttribute('aria-pressed', String(picked.has(key)));
      drawPicked();
      return;
    }
    const items = shown.map(({ m, owner, album }) => ({ src: D.mediaUrl(m), m, title: m.caption || m.title || album?.title || t('Photo'),
      caption: () => String(photoCaption(m, owner)), boxes: () => D.boxesFor(m) }));
    openLightbox(items, +b.dataset.index, b);
  });
  // choosing photos for an album: a click marks the photo instead of opening it
  const bar = app.querySelector('.photo-pickbar');
  function drawPicked() {
    if (!bar) return;
    bar.hidden = !picking;
    if (!picking) return;
    const here = /^site\/(.+)$/.exec(val('src'))?.[1];
    bar.querySelector('.pk-n').textContent = picked.size ? tn(picked.size, '{n} photo chosen', '{n} photos chosen') : t('Click the photos you want');
    bar.querySelector('.pk-acts').innerHTML = picked.size ? String(html`<select aria-label="${t('Put it in an album')}"><option value="">${t('Put them in an album…')}</option>
      ${own.filter((a) => a.id !== here).map((a) => html`<option value="${a.id}">${a.title}</option>`)}<option value="new">${t('New album…')}</option></select>
      ${here && own.some((a) => a.id === here) ? html`<button type="button" class="btn" data-out="${here}">${t('Take them out of this album')}</button>` : ''}`) : '';
  }
  const pick = (on) => {
    picking = on; picked.clear();
    list.classList.toggle('picking', on);
    list.querySelectorAll('.picked').forEach((b) => { b.classList.remove('picked'); b.removeAttribute('aria-pressed'); });
    app.querySelector('[data-pick]')?.setAttribute('aria-pressed', String(on));
    drawPicked();
  };
  const withDialogs = (fn) => async (e) => { try { await fn(await import('./person-edit.js'), e); } catch (err) { alert(err.message); } };
  if (send) app.querySelector('[data-add]').addEventListener('click', withDialogs((pe, e) => pe.openAddMedia(null, e.target)));
  if (edit) {
    app.querySelector('[data-add]').addEventListener('click', withDialogs((pe, e) => pe.openAddMedia(null, e.target, { album: /^site\/(.+)$/.exec(val('src'))?.[1] || null })));
    app.querySelector('[data-new-album]').addEventListener('click', withDialogs((pe, e) => pe.openAlbum(null, e.target, { add: [...picked] })));
    app.querySelector('[data-pick]').addEventListener('click', () => pick(!picking));
    bar.querySelector('[data-pick-end]').addEventListener('click', () => pick(false));
    bar.addEventListener('change', withDialogs((pe, e) => (e.target.value === 'new' ? pe.openAlbum(null, e.target, { add: [...picked] })
      : e.target.value ? pe.changeAlbum(e.target.value, { add: [...picked] }, `#/photos?src=site/${encodeURIComponent(e.target.value)}`) : null)));
    bar.addEventListener('click', withDialogs((pe, e) => { const id = e.target.dataset?.out; return id ? pe.changeAlbum(id, { remove: [...picked] }, location.hash) : null; }));
  }
  filtersBtn.addEventListener('click', () => {
    const on = form.classList.toggle('open');
    filtersBtn.setAttribute('aria-expanded', String(on));
  });
  more.querySelector('button').addEventListener('click', drawMore);
  form.addEventListener('submit', (e) => e.preventDefault());
  form.q.addEventListener('input', debounce(draw, 150));
  for (const s of form.querySelectorAll('select')) s.addEventListener('change', draw);
  draw();
  document.title = `${t('Photos')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}

