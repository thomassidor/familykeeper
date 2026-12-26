// Transcribed records that are kept on the site, such as a census, under Sources on Research runs: what there is, a
// finished set sent from the owner's computer (in parts, as it can be hundreds of MB), and taking one away.
import { html, t } from '../util.js';
import { dateLocale, sayError } from '../i18n.js';
import { api, at, isAdmin } from '../api.js';

const count = (n) => Number(n || 0).toLocaleString(dateLocale());
const mb = (n) => `${count(Math.max(1, Math.round(n / 1048576)))} MB`;

export function recordsPanel(sets = []) {
  return html`<section class="rs-records" aria-labelledby="rs-records-h">
    <h2 id="rs-records-h">${t('Records kept on the site')}</h2>
    <p>${t('Whole censuses and other lists that somebody has typed. The research searches them here first, without asking an archive.')}</p>
    ${sets.length ? html`<ul class="rs-plain">${sets.map((s) => html`<li><strong>${s.set}</strong> ${s.title || ''}
      <span class="muted small">${[s.records ? t('{n} people', { n: count(s.records) }) : '', s.bytes ? mb(s.bytes) : ''].filter(Boolean).join(' · ')}</span>
      ${s.problem ? html`<br><span class="rs-tag">${t('It cannot be used: make it again with this version of familykeeper.')}</span>` : ''}
      ${isAdmin() ? html` <button type="button" class="btn btn-quiet" data-set-remove="${s.set}">${t('Take it away')}</button>` : ''}</li>`)}</ul>` : html`<p class="muted">${t('There are none yet.')}</p>`}
    ${isAdmin() ? html`<form class="rs-set-form"><label>${t('A finished set (a file ending in .fkdb, made with "familykeeper records import")')} <input name="file" type="file" accept=".fkdb" required></label>
      <button class="btn">${t('Send it to the site')}</button> <progress max="100" value="0" hidden></progress> <span class="small" role="status"></span></form>` : ''}
  </section>`;
}

/** Send a file in the parts the server takes, the next when the one before is written; one that fails is tried again. */
async function send(file, onPart) {
  const size = 8 * 1048576, of = Math.max(1, Math.ceil(file.size / size)), upload = [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');
  let done = null;
  for (let n = 0; n < of; n++) {
    for (let tries = 1; ; tries++) {
      try {
        const res = await fetch(at(`/api/admin/research/records/${upload}?n=${n}&of=${of}`), { method: 'PUT', body: file.slice(n * size, (n + 1) * size), credentials: 'same-origin' });
        done = await res.json().catch(() => null);
        if (res.ok) break;
        throw Object.assign(new Error(done?.error ? await sayError(done.error) : t('The file could not be sent.')), { said: res.status < 500 });
      } catch (e) {
        if (e.said || tries === 3) throw e.said ? e : new Error(t('The file could not be sent.'));
        await new Promise((r) => setTimeout(r, 2000 * tries));
      }
    }
    onPart(Math.round(100 * (n + 1) / of));
  }
  return done;
}

export function bindRecords(app, act) {
  app.querySelector('.rs-set-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, file = f.elements.file.files[0], bar = f.querySelector('progress'), said = f.querySelector('[role=status]');
    if (!file) return;
    f.querySelector('button').disabled = true;
    bar.hidden = false;
    act(() => send(file, (percent) => { bar.value = percent; said.textContent = percent < 100 ? t('{n}% sent. Keep this page open.', { n: percent }) : ''; })
      .catch((err) => { f.querySelector('button').disabled = false; bar.hidden = true; said.textContent = ''; throw err; }), t('It is on the site. The next round searches it.'));
  });
  app.querySelectorAll('[data-set-remove]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(t('Take these records off the site for good? What research found in them stays. To have them again, you must send the file once more.'))) return;
    act(() => api(`/api/admin/research/records/${encodeURIComponent(b.dataset.setRemove)}`, { method: 'DELETE' }), t('They are off the site.'));
  }));
}
