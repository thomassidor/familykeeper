// What is left to set up on a new site: on the start page, for admins, until they hide it. Each thing is
// ticked off by how the site is now, not by hand. Data: /api/admin/setup (server/setup.mjs).
import { html, t, th, tn } from '../util.js';
import { api } from '../api.js';

const GUIDE = 'https://github.com/thomassidor/familykeeper/blob/main/docs/setup.md';
const guide = (part, text) => html`<a href="${GUIDE}#${part}" target="_blank" rel="noopener">${text}</a>`;
const data = () => html`<a href="#/admin/data">${t('Admin → Data')}</a>`;

/** [done, what, how (when it is not done), button (label, what it does)] */
function items(s) {
  const here = new URL('.', document.baseURI).href.replace(/\/$/, '');
  const cmd = (rest) => html`<code>${s.container ? `docker compose exec familykeeper familykeeper ${rest}` : `npx familykeeper ${rest}`}</code>`;
  const out = [];
  out.push({ done: s.people > 0, what: t('The tree'), how: th('Import the tree you have on {data}, or add the first person above.', { data: data() }) });
  if (s.photos.named) {
    out.push({ done: s.photos.here === s.photos.named, what: t('The photos your tree names: {here} of {named} are here', s.photos),
      how: s.container ? th('Put them in the folder {folder} next to {compose} and run {cmd}. They find their people by name.', { folder: html`<code>import</code>`, compose: html`<code>compose.yaml</code>`, cmd: cmd('import photos /import') })
        : th('Run {cmd} in the familykeeper folder. They find their people by name.', { cmd: cmd(`import photos <${t('folder')}>`) }) });
  }
  const https = location.protocol === 'https:';
  out.push({ done: Boolean(s.siteUrl), what: t('An address the family can open'),
    how: https ? t('The site needs to know its own address, for the links in invitations and e-mails.')
      : th('So far the site answers only here. {guide} shows how to give it an address with HTTPS.', { guide: guide('7-give-it-an-address', t('The setup guide')) }),
    button: https ? [t('Use {url}', { url: here }), () => api('/api/admin/data/settings/site.url', { method: 'PUT', body: { value: here } })] : null });
  const b = s.backups;
  out.push({ done: b.configured && !b.problem, what: t('A daily backup'),
    how: b.problem ? b.problem : b.dir ? th('Off until you turn it on. {dir} is the folder {backups} next to {compose}; better still, one on another disk ({guide}).', { dir: html`<code>${b.dir}</code>`, backups: html`<code>backups</code>`, compose: html`<code>compose.yaml</code>`, guide: guide('8-turn-on-backups', t('how')) })
      : th('Set {key} on {data} to a folder on another disk.', { key: html`<code>backup.dir</code>`, data: html`<a href="#/admin/settings">${t('Admin → Settings')}</a>` }),
    button: b.dir && !b.configured && !b.problem ? [t('Back up every day'), () => api('/api/admin/data/settings/backup.dir', { method: 'PUT', body: { value: b.dir } })] : null });
  out.push({ done: s.users > 1, what: t('The family'), how: th('Add them on {users}: each gets a link to choose a password with.', { users: html`<a href="#/admin/users">${t('Admin → Users')}</a>` }) });
  return out;
}

export async function renderSetupList(box) {
  const list = items(await api('/api/admin/setup'));
  const left = list.filter((i) => !i.done).length;
  box.innerHTML = String(html`<section class="panel setup-list" aria-labelledby="su-h"><h2 id="su-h">${left ? t('Setting up the site') : t('The site is set up')}</h2>
    <p class="muted">${left ? tn(left, '{n} thing left. Only admins see this.', '{n} things left. Only admins see this.') : t('Everything on the list is done.')}</p>
    <ol>${list.map((i, n) => html`<li class="${i.done ? 'done' : ''}"><span class="su-mark" aria-hidden="true">${i.done ? '✓' : ''}</span>
      <div><strong>${i.what}</strong>${i.done ? html` <span class="sr-only">${t('(done)')}</span>` : html`<p>${i.how}</p>${i.button ? html`<p><button type="button" class="btn btn-small" data-do="${n}">${i.button[0]}</button></p>` : ''}`}</div></li>`)}</ol>
    <p class="su-out dt-bad" aria-live="polite"></p>
    <p><button type="button" class="btn btn-small btn-quiet" data-hide>${t('Hide this list')}</button></p></section>`);
  const run = async (fn) => { try { await fn(); return true; } catch (e) { box.querySelector('.su-out').textContent = e.message; return false; } };
  box.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    if (await run(list[Number(b.dataset.do)].button[1])) await renderSetupList(box); else b.disabled = false;
  }));
  box.querySelector('[data-hide]').addEventListener('click', async () => { if (await run(() => api('/api/admin/setup', { method: 'DELETE' }))) box.remove(); });
}
