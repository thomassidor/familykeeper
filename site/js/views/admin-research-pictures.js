// Pictures of sources, on Research runs: how many findings show their source, why the others do not, and the button that
// fetches what is missing (core/research/source-images.mjs). The counts come after the page, as they read every finding.
import { html, t, tn } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import { api } from '../api.js';

const num = (n) => Number(n || 0).toLocaleString(dateLocale());
const HELD = { day: N_('the rest tomorrow, so the rounds have something left today'), rests: N_('rests after a round'), changed: N_('its pages show something else now'), refused: N_('no more requests now'), paused: N_('research is paused') };

export const picturesPanel = () => html`<section class="rs-pictures" aria-labelledby="rs-pic-h"><h2 id="rs-pic-h">${t('Pictures of the sources')}</h2><div class="rs-pic-body" aria-live="polite"><p class="muted">${t('Loading…')}</p></div></section>`;

function body(c, { round, paused }) {
  const job = c.job, shown = c.image + c.copy;
  if (!c.total) return html`<p class="muted">${t('There are no findings yet.')}</p>`;
  const without = [[c.waiting, N_('{n}: the scan is noted, and is fetched after a round')], [c.signin, N_('{n}: the archive asks you to sign in')], [c.offlimits, N_('{n}: from a site nothing is fetched from')],
    [c.lost, N_('{n}: the page does not show it any more')], [c.closed, N_('{n}: the source has no address, such as a book')]].filter(([n]) => n);
  return html`<p>${t('{n} of {total} findings show their source: {image} with a scan, {copy} with a copy of the text that was read.', { n: num(shown), total: num(c.total), image: num(c.image), copy: num(c.copy) })}</p>
    <div class="rs-meter" aria-hidden="true"><span style="width:${Math.round((shown / c.total) * 100)}%"></span></div>
    ${job?.running ? html`<p class="rs-pic-run"><span class="spinner" aria-hidden="true"></span> ${job.total == null ? t('Starting …') : t('Fetching: {done} of {total} addresses. It goes on when you leave this page.', { done: num(job.done), total: num(job.total) })} <button type="button" class="btn btn-small" data-pic="stop">${t('Stop')}</button></p>`
    : html`${job?.result ? html`<p>${t('The last time: {scans} findings got a scan, {copies} a copy of the text, and {failed} could not be found.', { scans: num(job.result.scans + job.result.linked), copies: num(job.result.copies), failed: num(job.result.failed) })}</p>
        ${Object.keys(job.result.held).length ? html`<ul class="small muted">${Object.entries(job.result.held).map(([name, why]) => html`<li>${name}: ${t(HELD[why] || HELD.refused)}</li>`)}</ul>` : ''}` : ''}
      ${job?.error ? html`<p class="rs-warn">${t('It stopped: {why}', { why: job.error })}</p>` : ''}
      ${c.missing ? html`<p>${tn(c.missing, 'One more can get a picture.', '{n} more can get a picture.')} ${t('It takes no Claude, only requests to the archives (about {n}), within the limits of each. At most half of what each has left today is used.', { n: num(c.addresses) })}</p>
        <p><button type="button" class="btn" data-pic="start" ${round || paused ? 'disabled' : ''}>${t('Fetch the missing pictures')}</button>${round ? html` <span class="muted small">${t('Wait until the round is done.')}</span>` : paused ? html` <span class="muted small">${t('Research is paused')}</span>` : ''}</p>` : ''}`}
    ${without.length ? html`<details class="rs-how"><summary>${t('The others have none, and why')}</summary><ul class="small">${without.map(([n, text]) => html`<li>${t(text, { n: num(n) })}</li>`)}</ul></details>` : ''}`;
}

export function bindPictures(box, about) {
  if (!box) return;
  const out = box.querySelector('.rs-pic-body');
  let timer = null;
  const say = (e) => out.insertAdjacentHTML('beforeend', String(html`<p class="rs-warn" role="alert">${e.message}</p>`));
  const load = async () => {
    if (!box.isConnected) return;
    clearTimeout(timer);
    try {
      const c = await api('/api/admin/research/pictures'), next = String(body(c, about)), open = out.querySelector('details')?.open;
      if (out.innerHTML !== next) { out.innerHTML = next; const d = out.querySelector('details'); if (d && open) d.open = true; }
      if (c.job?.running) timer = setTimeout(load, 5000);
    } catch (e) { out.innerHTML = ''; say(e); }
  };
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pic]');
    if (!b) return;
    b.disabled = true;
    try { await api(`/api/admin/research/pictures${b.dataset.pic === 'stop' ? '/stop' : ''}`, { method: 'POST', body: {} }); await load(); } catch (err) { b.disabled = false; say(err); }
  });
  load();
}
