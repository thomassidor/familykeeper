// Admin → Photo dating: let the AI look at the photos it has not seen yet. What comes of it is looked at on
// To review → Photo dates (admin-dating.js).
import { html, t, tn, th } from '../util.js';
import * as D from '../data.js';
import { api } from '../api.js';
import { aiSetup } from './admin-ai.js';

/** The photos the AI has not seen, without those dated by hand or that are no photographs. */
export const unseen = (photos) => photos.filter((p) => !p.ai && p.status !== 'manual' && p.status !== 'not-a-photo');

export async function renderAdminDating(app) {
  const [list, status] = await Promise.all([api('/api/admin/photos'), api('/api/admin/status')]);
  let photos = list, busy = false, stop = false;
  app.innerHTML = String(html`<section class="adm-page" aria-labelledby="ai-h">
    <header class="adm-head"><h1 id="ai-h" tabindex="-1">${t('Photo dating')}</h1></header>
    <div class="panel">
      <p>${t('The AI looks at a photo and says what in it tells when it was taken: clothes, cars, buildings, how old people look. Together with the tree that gives a date to approve or reject.')}</p>
      <p class="muted ai-count"></p>
      <p><button type="button" class="btn btn-primary adm-ai" hidden></button> <span class="adm-progress" role="status"></span></p>
      ${status.aiCredentials ? '' : html`<details class="notice adm-note"><summary>${t('AI dating is off on this server')}</summary>
        <p>${aiSetup(status)} ${th('Without it, Claude Code agents can do the same job: {makeTasks}, then {importAnswers}.', {
          makeTasks: html`<code>familykeeper make-tasks</code>`, importAnswers: html`<code>familykeeper import-answers</code>`,
        })}</p></details>`}
      <p><a href="#/review/photos">${t('Look at the photo dates')}</a></p>
    </div>
  </section>`);
  const $ = (s) => app.querySelector(s);
  function render() {
    const todo = unseen(photos), btn = $('.adm-ai');
    $('.ai-count').textContent = t('The AI has seen {ai} of {photos} photos.', { ai: photos.filter((p) => p.ai).length, photos: photos.length });
    btn.hidden = !status.aiCredentials || (!todo.length && !busy);
    btn.textContent = busy ? t('Stop') : tn(todo.length, 'Analyse {n} photo with AI', 'Analyse {n} photos with AI');
  }
  $('.adm-ai').addEventListener('click', async () => {
    if (busy) { stop = true; return; }
    const todo = unseen(photos);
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
