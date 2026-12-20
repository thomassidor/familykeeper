// To do (contributors and admins): what in the tree may need putting right (/api/checks): dates that
// cannot be right, children born after a parent died, very young or old parents, lifespans over 110,
// people with no dates or linked to no one. And what waits elsewhere: faces to name, likely
// duplicates, places not on the map, warnings from the last build. Each links to where it is fixed;
// one that is right as it is can be marked so.
import { html, t, tn } from '../util.js';
import { N_ } from '../i18n.js';
import { api } from '../api.js';

const ORDER = ['dates', 'after-death', 'parent-age', 'old', 'alone', 'no-dates'];
const HELP = {
  dates: N_('Usually a typing slip in a year, or two people mixed up.'),
  'after-death': N_('A wrong year, or the child belongs to other parents.'),
  'parent-age': N_('Often a generation mixed up, or a wrong year.'),
  old: N_('A death that is not recorded, or a wrong birth year.'),
  alone: N_('Someone added and not linked to the family yet.'),
  'no-dates': N_('Even a rough year ("about 1850") helps the timeline, the map and finding duplicates.'),
};
// the names of the checks (the server's core/checks.mjs CHECK_KINDS), to show in the reader's language
const KIND = {
  dates: N_('Dates that cannot be right'),
  'after-death': N_('Born after a parent died'),
  'parent-age': N_('Parents very young or very old'),
  old: N_('Older than 110'),
  'no-dates': N_('No dates at all'),
  alone: N_('Not linked to anyone'),
};
const SHOW = 25;

export async function renderTodo(app) {
  app.innerHTML = String(html`<section class="panel todo-page" aria-labelledby="td-h"><h1 id="td-h" tabindex="-1">${t('To do')}</h1>
    <p class="muted">${t('What in the tree may need putting right. Each is a hint, not a mistake for certain: when it is right as it is, say so and it goes away.')}</p>
    <div class="td-body"><p class="muted">${t('Checking…')}</p></div></section>`);
  let st = await api('/api/checks');
  const root = app.querySelector('.todo-page');
  const shown = new Map();

  function draw() {
    const groups = ORDER.map((k) => [k, st.items.filter((x) => x.kind === k)]).filter(([, l]) => l.length);
    const elsewhere = [
      st.faces ? html`<li><a href="#/faces">${tn(st.faces, '{n} face in photos to name', '{n} faces in photos to name')}</a></li>` : '',
      st.admin && st.duplicates ? html`<li><a href="#/admin/duplicates">${tn(st.duplicates, '{n} likely duplicate to look at', '{n} likely duplicates to look at')}</a></li>` : '',
      st.admin && st.places.missing ? html`<li><a href="#/admin/places?show=missing">${tn(st.places.missing, '{n} place not found on the map', '{n} places not found on the map')}</a></li>` : '',
      st.admin && st.places.waiting ? html`<li><a href="#/admin/places">${tn(st.places.waiting, '{n} place not looked up yet', '{n} places not looked up yet')}</a></li>` : '',
    ].filter(Boolean);
    root.querySelector('.td-body').innerHTML = String(html`
      ${elsewhere.length ? html`<section class="td-else" aria-labelledby="td-e"><h2 id="td-e">${t('Waiting elsewhere')}</h2><ul>${elsewhere}</ul></section>` : ''}
      ${groups.length ? groups.map(([k, list]) => html`<details class="td-group" ${k === 'no-dates' || k === 'alone' ? '' : 'open'} data-kind="${k}">
          <summary><strong>${KIND[k] ? t(KIND[k]) : st.kinds[k]}</strong> <span class="count">${list.length}</span></summary>
          <p class="muted small">${t(HELP[k])}</p>
          <ul class="td-list">${list.slice(0, shown.get(k) || SHOW).map((x) => html`<li data-key="${x.key}">
            <a href="#/person/${encodeURIComponent(x.person)}">${x.name}</a>: ${x.text}
            <button type="button" class="linkish small" data-ok>${t('It is right')}</button></li>`)}</ul>
          ${list.length > (shown.get(k) || SHOW) ? html`<p><button type="button" class="btn btn-small" data-more="${k}">${t('Show all {n}', { n: list.length })}</button></p>` : ''}
        </details>`)
      : html`<p>${t('Nothing to check in the tree.')} 🎉</p>`}
      ${st.warnings.length ? html`<details class="td-group"><summary><strong>${t('Warnings from the last build')}</strong> <span class="count">${st.warnings.length}</span></summary>
        <ul class="td-list">${st.warnings.map((w) => html`<li>${w}</li>`)}</ul></details>` : ''}`);
  }

  root.addEventListener('click', async (e) => {
    const more = e.target.closest('[data-more]');
    if (more) { shown.set(more.dataset.more, Infinity); draw(); return; }
    const okb = e.target.closest('[data-ok]');
    if (okb) {
      const li = okb.closest('li');
      okb.disabled = true;
      try {
        await api('/api/checks/ok', { method: 'POST', body: { key: li.dataset.key, text: li.textContent.slice(0, li.textContent.lastIndexOf(okb.textContent)).trim() } });
        st = { ...st, items: st.items.filter((x) => x.key !== li.dataset.key) };
        const open = [...root.querySelectorAll('details[open]')].map((d) => d.dataset.kind);
        draw();
        root.querySelectorAll('details[data-kind]').forEach((d) => { d.open = open.includes(d.dataset.kind); });
      } catch (err) { okb.disabled = false; alert(err.message); }
    }
  });
  draw();
}
