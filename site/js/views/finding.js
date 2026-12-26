// One finding, opened from a person's page: its source large enough to read (the scan, a copy of the lines that were
// read, or why there is neither), what it says, and for those who may review what waits for an answer about it, with
// the cards and the answers of To review (admin-research-queue.js). Everyone else can look.
import { html, t, th, tn, formatDate, placeName, cap, humanize, asWritten } from '../util.js';
import { N_, language, loadAdminTexts } from '../i18n.js';
import * as D from '../data.js';
import { api, isLive, canEdit, hasServer } from '../api.js';
import { modal } from './person-edit.js';
import { showAmongPhotos } from './photo.js';
import { confidenceBadge, findingDate, imageCaption, linkIds, sourcesList, relativeLine } from './research.js';
import { queueParts, askWhy, FOLLOWED, bindQueue, answering } from './admin-research-queue.js';
import { refreshInbox } from '../header.js';
import { reloadData } from '../app.js';
import { stillDiffers } from '../life-rows.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const ownerOf = (id) => Object.values(D.treeDoc()?.people || {}).find((p) => arr(p.research?.findings).some((x) => x.id === id)) || null;
const find = (id) => arr(ownerOf(id)?.research?.findings).find((x) => x.id === id) || null;
const isConclusion = (f) => arr(f.sources).length > 0 && f.sources.every((s) => s?.finding);
const dayOf = (iso) => formatDate(findingDate({ iso: String(iso || '').slice(0, 10) })) || '';

/** Why a finding has no picture (core/research/source-images.mjs STATES), for the reader. */
const NONE = {
  waiting: N_('The scan is known, and is fetched as soon as the archive allows it.'),
  link: N_('It has not been fetched yet. Open the source to see it.'),
  scan: N_('It has not been fetched yet. Open the source to see it.'),
  page: N_('It has not been fetched yet. Open the source to see it.'),
  signin: N_('The archive asks you to sign in, and pictures from it are not kept here. Open the source to see it.'),
  offlimits: N_('Nothing is fetched from this site. Open the source to see it.'),
  lost: N_('The page was opened again, and does not show it any more.'),
  closed: N_('The source has no address that can be opened, such as a book.'),
};

/** The headings of a household in a typed copy (core/research/records.mjs COLUMNS), and what is added to an age, in the reader's language. */
const HEADS = [N_('Name'), N_('Sex'), N_('Age'), N_('Status'), N_('Position'), N_('Occupation'), N_('Born in'), N_('Comment')];
const recordCell = (x, row) => (row === 1 && HEADS.includes(x) ? t(x) : x.replace(/\(born about (\d{4})\)$/, (_, year) => t('(born about {year})', { year })).replace(/\(born (\d{4})\)$/, (_, year) => t('(born {year})', { year })));

/** The lines a page of text showed, the ones that match marked: a table where the page had one. */
function copyHtml(c) {
  const rows = arr(c.lines), hit = new Set(arr(c.hit)), cells = rows.map((l) => l.split(/\s*\|\s*/).filter((x, i, all) => x || i < all.length - 1));
  const table = rows.filter((l) => l.includes(' | ')).length > 1;
  return html`<div class="fi-copy" lang="und"><p class="fi-kept">${c.record ? t('The household, as it was typed') : c.kept ? t('What the page showed · kept {date}', { date: dayOf(c.kept) }) : t('What the page showed')}</p>
    <div class="fi-lines" tabindex="0" role="group" aria-label="${t('What the page showed')}">${table
    ? html`<table>${cells.map((r, i) => html`<tr class="${hit.has(i) ? 'is-hit' : ''}">${r.length > 1 ? r.map((x) => html`<td>${c.record ? recordCell(x, i) : x}</td>`) : html`<td colspan="20">${r[0]}</td>`}</tr>`)}</table>`
    : rows.map((l, i) => html`<p class="${hit.has(i) ? 'is-hit' : ''}">${l}</p>`)}</div></div>
    <p class="muted small">${c.record ? t('This is a typed copy of the record, kept on this site. The original can say something else. The line about the person is marked.') : t('The source is only text, so there is no scan of it. The lines that match are marked.')}</p>`;
}

function sourceHtml(f, more) {
  const images = arr(f.images).filter((im) => im?.local);
  if (images.length) {
    return html`${images.map((im) => html`<figure class="fi-figure"><button type="button" class="finding-image fi-image" data-full="${D.mediaUrl(im)}" data-title="${im.caption || f.title || t('Image')}" data-caption="${String(imageCaption(im, f))}">
        <img src="${D.thumbUrl(im, 'lg')}" alt="${im.caption || t('The picture of the record')}" decoding="async"><span class="fi-zoom">${t('Press to enlarge')}</span></button>
      <figcaption class="muted small">${[im.caption || im.description, im.pageLocal && isLive() ? html`<a href="${D.mediaUrl({ local: im.pageLocal })}" target="_blank" rel="noopener">${t('The whole page')}</a>` : '',
        im.photograph ? html`<a href="${D.photoHref(im.local)}">${t('Among the photos')}</a>` : canEdit() && hasServer() ? html`<button type="button" class="btn-link" data-among="${im.local}">${t('Show it among the photos')}</button>` : ''].filter(Boolean).map((x, i) => html`${i ? ' · ' : ''}${x}`)}</figcaption></figure>`)}`;
  }
  if (more === undefined && isLive()) return html`<div class="fi-none" role="status"><span class="spinner" aria-hidden="true"></span> ${t('Loading…')}</div>`;
  if (isConclusion(f)) return html`<div class="fi-none"><strong>${t('No single record says this')}</strong><p>${t('It follows from several findings together. Open them to see the records.')}</p></div>`;
  const p = more?.picture;
  if (p?.state === 'copy') return copyHtml(p);
  return html`<div class="fi-none"><strong>${t('No picture of this source')}</strong>${NONE[p?.state] ? html`<p>${t(NONE[p.state])}</p>` : ''}</div>`;
}

const textHtml = (f) => html`
  ${f.rejected ? html`<p class="finding-rejected rs-warn">${t('Marked as wrong: the record does not show this.')}${f.rejected.note ? html` ${t('They wrote: “{text}”', { text: f.rejected.note })}` : ''}</p>` : ''}
  ${f.quote ? html`<blockquote class="finding-quote" lang="und">${f.quote}</blockquote>` : ''}
  ${f.description ? html`<p>${linkIds(f.description)}</p>` : ''}
  ${f.relative ? relativeLine(f.relative) : ''}
  ${f.conflictResolved ? html`<p class="finding-conflict resolved"><strong>${t('Corrected in the tree:')}</strong> ${f.conflictResolved}. <span class="muted">${th('Before: {text}', { text: linkIds(f.conflictsWith) })}</span></p>`
    : stillDiffers(ownerOf(f.id), f) ? html`<p class="finding-conflict"><strong>${t('Differs from the tree:')}</strong> ${linkIds(f.conflictsWith)}</p>` : ''}
  <h3 class="fi-h">${isConclusion(f) ? t('What it follows from') : tn(arr(f.sources).length, 'Source', 'Sources')}</h3>${sourcesList(f.sources)}
  ${asWritten([f.written?.title, f.written?.description, f.written?.conflictsWith])}`;

/** What waits for an answer; or, when nothing does, whether the finding is right. */
function answerHtml(f, more) {
  if (!more?.queue) return '';
  if (arr(more.proposals).length) {
    const parts = queueParts({ plan: { areas: [{ id: '', title: '', leads: more.leads }] }, groups: [], orchestrator: { proposals: more.proposals }, queue: more.queue, help: [] }, { review: true });
    return html`<div class="fi-queue">${parts.html}</div>`;
  }
  const said = more.said ? html`<p class="muted small">${more.said.right ? t('Somebody in the family looked at it on {date} and said it is right.', { date: dayOf(more.said.at) }) : t('Somebody in the family looked at it on {date} and said it is wrong.', { date: dayOf(more.said.at) })}</p>` : '';
  if (!more.judge) return said;
  return html`<div class="q-answers fi-judge"><h3 class="fi-h">${t('Does the source show this?')}</h3>${said}
    ${more.said?.right ? '' : html`<button type="button" class="q-answer" data-judge="yes"><span>${t('Yes, it is right')}</span><small>${t('Nothing in the tree changes.')}</small></button>`}
    ${f.rejected ? '' : html`<button type="button" class="q-answer" data-judge="no" data-why><span>${t('No, it is wrong')}</span><small>${t('It is marked as wrong on the page. Nothing in the tree changes.')}</small></button>`}</div>`;
}

export async function openFinding(id, opener = null) {
  await loadAdminTexts();   // the cards of To review are among them
  let f = find(id), changed = false;
  if (!f) return;
  const title = f.title || (f.eventType || f.kind ? cap(t(humanize(f.eventType || f.kind))) : t('Finding'));
  modal(title, html`<div class="fi-body"></div>`, opener, (dlg) => {
    dlg.classList.add('fi-dialog');
    const body = dlg.querySelector('.fi-body');
    const draw = (more) => {
      f = find(id) || f;
      const d = findingDate(f.date), about = [d ? formatDate(d) : '', f.place ? placeName(f.place) : ''].filter(Boolean);
      body.innerHTML = String(html`<p class="q-said" role="status" hidden></p>
        <p class="fi-head">${confidenceBadge(f.confidence)} <span class="muted">${about.map((x, i) => html`${i ? ' · ' : ''}${x}`)}</span></p>
        <div class="fi-cols"><div class="fi-source">${sourceHtml(f, more)}</div>
        <div class="fi-text">${textHtml(f)}<div class="rs-out" role="status"></div>${answerHtml(f, more)}</div></div>`);
      body.querySelectorAll('.fi-queue .q-card').forEach((c) => { c.open = true; });
    };
    const load = async () => {
      let more = null;
      if (isLive()) { try { more = await api(`/api/review/finding/${encodeURIComponent(id)}?lang=${language()}`); } catch { /* shown without */ } }
      if (dlg.isConnected) draw(more);
    };
    const act = answering(body, async () => { changed = true; await load(); refreshInbox(true); });
    bindQueue(body, act, { base: '/api/review' });   // also opens the pictures
    body.addEventListener('click', (e) => {
      const among = e.target.closest('[data-among]');
      if (among) { among.disabled = true; act(async () => { try { await showAmongPhotos(among.dataset.among, true); } finally { among.disabled = false; } }); return; }
      const b = e.target.closest('[data-judge]');
      if (b) {
        const right = b.dataset.judge === 'yes', box = b.closest('.fi-judge');
        const give = (note) => act(async () => {
          let r;
          box.querySelectorAll('button').forEach((x) => { x.disabled = true; });
          try { r = await api(`/api/review/finding/${encodeURIComponent(id)}`, { method: 'POST', body: { right, ...(note ? { note } : {}) } }); } finally { box.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
          await reloadData();
          return r;
        }, (r) => FOLLOWED(r) || t('Saved. The tree is unchanged.'), box.parentElement);
        if (right) give(); else askWhy(box, id, give);
        return;
      }
      if (e.target.closest('a[href^="#/"]')) dlg.close();   // a link to somebody: their page, not this one behind the dialog
    });
    addEventListener('hashchange', () => dlg.close(), { once: true });   // Back closes it
    dlg.addEventListener('close', () => { if (changed) dispatchEvent(new HashChangeEvent('hashchange')); });
    draw(undefined);
    load();
  });
}
