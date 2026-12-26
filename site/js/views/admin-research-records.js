// Transcribed records that are kept on the site, such as a census, under Sources on Research runs: what there is, a
// finished set sent from the owner's computer (in parts, as it can be hundreds of MB), and taking one away.
import { html, t } from '../util.js';
import { dateLocale, sayError, language } from '../i18n.js';
import { api, at, isAdmin } from '../api.js';

const count = (n) => Number(n || 0).toLocaleString(dateLocale());
const mb = (n) => `${count(Math.max(1, Math.round(n / 1048576)))} MB`;

const titleOf = (s) => s.in?.[language()]?.title || s.title || '';
/** A set by its years, when it has a few, else by its name. */
const nameOf = (s) => (s.years?.length && s.years.length < 4 ? s.years.join(', ') : s.set);

export function recordsPanel(sets = []) {
  const titles = [...new Set(sets.map(titleOf))];
  return html`<section class="rs-records" aria-labelledby="rs-records-h">
    <h2 id="rs-records-h">${t('Records kept on the site')}</h2>
    <p>${t('Whole censuses and other lists that somebody has typed. The research searches them here first, without asking an archive.')}</p>
    ${sets.length ? titles.map((title) => html`${title ? html`<h3>${title}</h3>` : ''}<ul class="rs-plain">${sets.filter((s) => titleOf(s) === title).map((s) => html`<li><strong>${nameOf(s)}</strong>
      <span class="muted small">${[s.records ? t('{n} people', { n: count(s.records) }) : '', s.bytes ? mb(s.bytes) : ''].filter(Boolean).join(' · ')}</span>
      ${s.problem ? html`<br><span class="rs-tag">${t('It cannot be used: make it again with this version of familykeeper.')}</span>` : ''}
      ${isAdmin() ? html` <button type="button" class="btn btn-quiet" data-set-remove="${s.set}" aria-label="${t('Take it away')}: ${nameOf(s)}">${t('Take it away')}</button>` : ''}</li>`)}</ul>`) : html`<p class="muted">${t('There are none yet.')}</p>`}
    ${isAdmin() ? html`<div class="rs-fetch" aria-live="polite"></div>
      <details class="rs-how"><summary>${t('Send a file from a computer')}</summary><form class="rs-set-form"><label>${t('A finished set (a file ending in .fkdb, made with "familykeeper records import")')} <input name="file" type="file" accept=".fkdb" required></label>
      <button class="btn">${t('Send it to the site')}</button> <progress max="100" value="0" hidden></progress> <span class="small" role="status"></span></form></details>` : ''}
  </section>`;
}

/** What the site can fetch by itself: the years to choose, or how far it is. */
function fetchBody({ packs, state }, have) {
  const words = (p) => ({ ...p, ...p.in?.[language()] });
  const yearOf = (set) => packs.find((x) => x.pack === state.pack)?.sets.find((s) => s.set === set)?.year || set;
  if (['download', 'make'].includes(state?.phase)) {
    const now = state.phase === 'download' ? t('Step 1 of 2: getting the file from the archive') : t('Step 2 of 2: making {year} searchable ({n} of {total})', { year: yearOf(state.set), n: Math.min(state.sets.length, state.finished.length + 1), total: state.sets.length });
    return html`<h3>${t('The site is fetching records')}</h3>
      <p class="rs-pic-run"><span class="spinner" aria-hidden="true"></span> ${now}</p>
      <progress max="100" value="${Math.round(100 * (state.part || 0))}" aria-label="${now}"></progress>
      <p class="muted small">${t('It takes 5 to 10 minutes, and about 5 more for each year. It goes on when you close this page.')}</p>
      <p><button type="button" class="btn btn-quiet" data-fetch-stop>${t('Stop')}</button></p>`;
  }
  const last = state?.phase === 'done' ? html`<p>${t('Fetched: {years}. The next round searches them.', { years: state.finished.map((s) => yearOf(s.set)).join(', ') })}</p>`
    : state?.phase === 'failed' ? html`<p class="rs-warn">${t('It stopped: {why}', { why: state.why || t('something went wrong. Try again.') })}</p>`
    : state?.phase === 'stopped' ? html`<p class="rs-warn">${t('It was stopped before it was done. Start it again, and it goes on from what it has.')}</p>` : '';
  return html`${last}${packs.map(words).map((p) => { const left = p.sets.filter((s) => !have.has(s.set)); return html`<form class="rs-fetch-form" data-pack="${p.pack}">
    <h3>${p.title}</h3>
    ${left.length ? html`<p>${t('The site can get these itself, so no file has to go through your computer. Choose the years:')}</p>
    <div class="rs-years">${p.sets.map((s) => html`<label><input type="checkbox" name="set" value="${s.set}" ${have.has(s.set) ? 'disabled' : ''}> ${s.year} <span class="muted small">${have.has(s.set) ? t('here already') : `${s.mb} MB`}</span></label>`)}</div>
    <p class="small">${p.terms} ${p.address ? html`<a href="${p.address}" target="_blank" rel="noopener">${t('Read the terms at the archive')} ↗</a>` : ''}</p>
    <label class="rs-agree"><input type="checkbox" name="agree" required> ${t('I have read the terms and agree to them')}</label>
    <p><button class="btn">${t('Get them for the site')}</button></p>` : html`<p class="muted">${t('All of them are on the site.')}</p>`}</form>`; })}`;
}

function bindFetch(box, have, done) {
  if (!box) return;
  let timer = null, ran = false;
  const say = (e) => { box.querySelector('[role=alert]')?.remove(); box.insertAdjacentHTML('beforeend', String(html`<p class="rs-warn" role="alert">${e.message}</p>`)); };
  const show = async (info) => {
    const going = ['download', 'make'].includes(info.state?.phase);
    if (info.state?.error) info.state.why = await sayError(info.state.error);
    if (ran && !going) return done();   // the list of what is here is another one now
    ran = going;
    const next = String(fetchBody(info, have));
    if (box.dataset.shown !== next) { box.innerHTML = next; box.dataset.shown = next; }
    clearTimeout(timer);
    if (going) timer = setTimeout(load, 3000);
  };
  const load = async () => {
    if (!box.isConnected) return;
    try { await show(await api('/api/admin/research/records-fetch')); } catch (e) { say(e); timer = setTimeout(load, 15000); }
  };
  box.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, sets = [...f.querySelectorAll('[name=set]:checked')].map((x) => x.value), button = f.querySelector('button');
    if (!sets.length) return say(new Error(t('Choose at least one year.')));
    button.disabled = true;
    try { await show(await api('/api/admin/research/records-fetch', { method: 'POST', body: { pack: f.dataset.pack, sets, agree: f.elements.agree.checked } })); } catch (err) { button.disabled = false; say(err); }
  });
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-fetch-stop]');
    if (!b) return;
    b.disabled = true;
    try { await api('/api/admin/research/records-fetch', { method: 'DELETE' }); setTimeout(load, 500); } catch (err) { b.disabled = false; say(err); }
  });
  load();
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

export function bindRecords(app, act, sets = [], again = () => {}) {
  bindFetch(app.querySelector('.rs-fetch'), new Set(sets.filter((s) => !s.problem).map((s) => s.set)), again);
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
