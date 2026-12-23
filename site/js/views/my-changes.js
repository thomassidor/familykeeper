// Your changes (#/my-changes): what you did on the site, newest first, each with Undo where it can still be undone. Data: /api/me/changes.
import { html, dayAndTime, t } from '../util.js';
import { api, isLive } from '../api.js';
import { describe } from './admin-log.js';
import { undoHtml, bindUndo } from './person-edit.js';
import { reloadTree } from '../app.js';

export async function renderMyChanges(app) {
  let rows = [], before = null;
  app.innerHTML = String(html`<section class="panel mc-page" aria-labelledby="mc-h"><h1 id="mc-h" tabindex="-1">${t('Your changes')}</h1>
    <p class="muted">${t('What you did on the site, newest first. Undo puts it back as it was, and can itself be undone.')}</p>
    <div class="mc-list"><p class="muted">${t('Loading…')}</p></div>
    <p><button type="button" class="btn" data-more hidden>${t('Show older changes')}</button></p></section>`);
  const list = app.querySelector('.mc-list'), more = app.querySelector('[data-more]');
  function draw() {
    list.innerHTML = String(rows.length ? html`<ol class="pe-history">${rows.map((r) => html`<li><div>${describe(r)} <span class="muted small">${dayAndTime(r.at)}</span>${undoHtml(r)}</div></li>`)}</ol>`
      : html`<p class="muted">${t('You have not changed anything yet.')}</p>`);
    more.hidden = !before;
    bindUndo(list, async () => { if (isLive()) await reloadTree('#/my-changes'); await load(true); });
  }
  async function load(anew = false) {
    const r = await api(`/api/me/changes${!anew && before ? `?before=${before}` : ''}`);
    if (!list.isConnected) return;
    rows = anew ? r.log : [...rows, ...r.log];
    before = r.before;
    draw();
  }
  more.addEventListener('click', () => load());
  await load(true);
}
