// The page of one photo (#/photo/<key>): the photo, what is known about it, who is in it, its albums and
// the family's comments, at an address that can be sent to someone. Marking who is in it is
// #/photo/<key>/who (views/admin-photo.js).
import { html, t, th } from '../util.js';
import * as D from '../data.js';
import * as API from '../api.js';
import { photoCaption } from './person.js';
import { openLightbox } from '../lightbox.js';
import { originPanel } from '../photo-origin.js';
import { reloadData } from '../app.js';

const editing = () => import('./person-edit.js');

export function renderPhoto(app, key) {
  const ph = D.photoByKey(key);
  if (!ph) {
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Photo not found')}</h1>
      <p>${t('This photo is not on the site. It may have been removed.')} <a href="#/photos">${t('All photos')}</a></p></section>`);
    return;
  }
  const { m } = ph;
  const tagged = [...new Set([...(m.tagged || []), ...ph.on])].map((id) => D.person(id)).filter((p) => p && !D.isPrivate(p));
  const edit = API.canEdit() && API.hasServer(), mark = API.helps() && API.hasServer();
  const talkTo = API.hasServer() && API.currentRole() && !API.isGuest();
  const title = m.caption || m.title || t('Photo');
  // a picture from the research belongs to its finding: no album, and what can be changed is whether it is here
  const own = m.found ? [] : D.ownAlbums(), inOwn = ph.albums.filter((a) => a.set === 'site');
  const others = own.filter((a) => !inOwn.some((x) => x.id === a.id));
  const albumHref = (a) => `#/photos?src=${encodeURIComponent(a.set)}/${encodeURIComponent(a.id)}`;
  app.innerHTML = String(html`<article class="panel photo-page">
    <button type="button" class="pp-open" aria-label="${t('Open the photo large')}"><img src="${D.thumbUrl(m, 'md')}" alt="${title}" decoding="async"></button>
    <h1 tabindex="-1">${title}</h1>
    <div class="pp-about">${photoCaption(m, tagged[0] || null, { page: true })}</div>
    ${tagged.length ? '' : html`<p>${mark ? th('Nobody is named in this photo yet. {link}', { link: html`<a href="${D.photoHref(key)}/who">${t('Say who it is')}</a>` }) : t('Nobody is named in this photo yet. Do you know who it is? Write it in a comment.')}</p>`}
    ${ph.albums.length ? html`<p>${t('In the album:')} ${ph.albums.map((a, i) => html`${i ? ', ' : ''}<a href="${albumHref(a)}">${a.title}</a>`)}</p>` : ''}
    <div class="pp-actions">
      <button type="button" class="btn" data-share>${t('Send or copy the link')}</button>
      ${mark ? html`<a class="btn" href="${D.photoHref(key)}/who">${t('Mark who is in this photo')}</a>` : ''}
      ${talkTo ? html`<button type="button" class="btn" data-ask>${t('Ask someone about it')}</button>` : ''}
      ${talkTo && !API.isAdmin() ? html`<button type="button" class="btn" data-suggest>${t('Something wrong?')}</button>` : ''}
      <button type="button" class="btn" data-change hidden>${API.mayRemoveFile(m) ? t('Change or remove') : t('Correct the text or date')}</button>
      ${edit && m.found ? html`<button type="button" class="btn" data-not-here>${t('Take it off the photos')}</button>` : ''}
      ${edit && !m.found ? html`<label class="pp-album"><span class="sr-only">${t('Put it in an album')}</span><select data-album><option value="">${t('Put it in an album…')}</option>
        ${others.map((a) => html`<option value="+${a.id}">${a.title}</option>`)}<option value="new">${t('New album…')}</option>
        ${inOwn.map((a) => html`<option value="-${a.id}">${t('Take it out of “{title}”', { title: a.title })}</option>`)}</select></label>` : ''}
      <span class="pp-out small" aria-live="polite"></span>
    </div>
    ${originPanel(ph)}
  </article>`);
  const $ = (s) => app.querySelector(s), out = $('.pp-out');
  document.title = `${title} · ${document.body.dataset.siteTitle || t('Family tree')}`;

  $('.pp-open').addEventListener('click', (e) => openLightbox([{ src: D.mediaUrl(m), m, title, caption: () => String(photoCaption(m, tagged[0] || null, { page: true })), boxes: () => D.boxesFor(m) }], 0, e.currentTarget));
  const talk = $('.lb-talk');
  if (talk) $('.photo-page').append(talk);   // the comments last, under what can be done with the photo
  if (talk) import('../memories.js').then((x) => x.mountMemories(talk, { photo: key }, { compact: true }));
  $('[data-share]').addEventListener('click', () => shareLink(D.photoHref(key), title, out));
  const about = { photo: key, name: title };
  $('[data-ask]')?.addEventListener('click', async (e) => { const b = e.currentTarget; (await import('./talk.js')).openAsk(about, b); });
  $('[data-suggest]')?.addEventListener('click', async (e) => { const b = e.currentTarget; (await import('./talk.js')).openSuggest(about, b); });
  $('[data-album]')?.addEventListener('change', async (e) => {
    const v = e.target.value;
    if (!v) return;
    const pe = await editing();
    if (v === 'new') { e.target.value = ''; pe.openAlbum(null, e.target, { add: [key] }); return; }
    try { await pe.changeAlbum(v.slice(1), v[0] === '+' ? { add: [key] } : { remove: [key] }, D.photoHref(key)); }
    catch (err) { out.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); e.target.value = ''; }
  });
  $('[data-not-here]')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await showAmongPhotos(m.local, false); location.hash = '#/photos'; }
    catch (err) { out.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); e.target.disabled = false; }
  });
  // a photo that is only in an album from elsewhere is changed there
  if (edit && m.id && (ph.on.length || m.origin === 'upload')) editing().then((pe) => {
    const b = $('[data-change]');
    if (!b) return;
    b.hidden = false;
    b.addEventListener('click', () => pe.openManageMedia(null, b, { m }));
  });
}

/** Show a picture the research keeps among the photos, or not any more; it stays with its finding. */
export async function showAmongPhotos(local, yes) {
  await API.api(`/api/media?id=${encodeURIComponent(local)}`, { method: 'PATCH', body: { photograph: yes } });
  await reloadData();
}

/** Send the address of a page with the phone's own share sheet, or copy it. `out`: where to say so. */
export async function shareLink(hash, title, out) {
  const url = new URL(hash, location.href).href;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); out.textContent = t('✓ The link is copied. Anyone who can sign in here can open it.'); }
  catch { out.innerHTML = String(html`<input readonly value="${url}" aria-label="${t('Link')}">`); out.querySelector('input').select(); }
}
