// To do (contributors and admins): what in the tree may need putting right (/api/checks): dates that
// cannot be right, children born after a parent died, very young or old parents, lifespans over 110,
// people with no dates or linked to no one. And what waits elsewhere: faces to name, likely
// duplicates, places not on the map, warnings from the last build. Each links to where it is fixed;
// one that is right as it is can be marked so.
import { html, plural } from '../util.js';
import { api } from '../api.js';

const ORDER = ['dates', 'after-death', 'parent-age', 'old', 'alone', 'no-dates'];
const HELP = {
  dates: 'Usually a typing slip in a year, or two people mixed up.',
  'after-death': 'A wrong year, or the child belongs to other parents.',
  'parent-age': 'Often a generation mixed up, or a wrong year.',
  old: 'A death that is not recorded, or a wrong birth year.',
  alone: 'Someone added and not linked to the family yet.',
  'no-dates': 'Even a rough year ("about 1850") helps the timeline, the map and finding duplicates.',
};
const SHOW = 25;

export async function renderTodo(app) {
  app.innerHTML = String(html`<section class="panel todo-page" aria-labelledby="td-h"><h1 id="td-h" tabindex="-1">To do</h1>
    <p class="muted">What in the tree may need putting right. Each is a hint, not a mistake for certain: when it is right as it is, say so and it goes away.</p>
    <div class="td-body"><p class="muted">Checking…</p></div></section>`);
  let st = await api('/api/checks');
  const root = app.querySelector('.todo-page');
  const shown = new Map();

  function draw() {
    const groups = ORDER.map((k) => [k, st.items.filter((x) => x.kind === k)]).filter(([, l]) => l.length);
    const elsewhere = [
      st.faces ? html`<li><a href="#/faces">${plural(st.faces, 'face')} in photos to name</a></li>` : '',
      st.admin && st.duplicates ? html`<li><a href="#/admin/duplicates">${plural(st.duplicates, 'likely duplicate')} to look at</a></li>` : '',
      st.admin && st.places.missing ? html`<li><a href="#/admin/places?show=missing">${plural(st.places.missing, 'place')} not found on the map</a></li>` : '',
      st.admin && st.places.waiting ? html`<li><a href="#/admin/places">${plural(st.places.waiting, 'place')} not looked up yet</a></li>` : '',
    ].filter(Boolean);
    root.querySelector('.td-body').innerHTML = String(html`
      ${elsewhere.length ? html`<section class="td-else" aria-labelledby="td-e"><h2 id="td-e">Waiting elsewhere</h2><ul>${elsewhere}</ul></section>` : ''}
      ${groups.length ? groups.map(([k, list]) => html`<details class="td-group" ${k === 'no-dates' || k === 'alone' ? '' : 'open'} data-kind="${k}">
          <summary><strong>${st.kinds[k]}</strong> <span class="count">${list.length}</span></summary>
          <p class="muted small">${HELP[k]}</p>
          <ul class="td-list">${list.slice(0, shown.get(k) || SHOW).map((x) => html`<li data-key="${x.key}">
            <a href="#/person/${encodeURIComponent(x.person)}">${x.name}</a>: ${x.text}
            <button type="button" class="linkish small" data-ok>It is right</button></li>`)}</ul>
          ${list.length > (shown.get(k) || SHOW) ? html`<p><button type="button" class="btn btn-small" data-more="${k}">Show all ${list.length}</button></p>` : ''}
        </details>`)
      : html`<p>Nothing to check in the tree. 🎉</p>`}
      ${st.warnings.length ? html`<details class="td-group"><summary><strong>Warnings from the last build</strong> <span class="count">${st.warnings.length}</span></summary>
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
        await api('/api/checks/ok', { method: 'POST', body: { key: li.dataset.key, text: li.textContent.replace(/It is right\s*$/, '').trim() } });
        st = { ...st, items: st.items.filter((x) => x.key !== li.dataset.key) };
        const open = [...root.querySelectorAll('details[open]')].map((d) => d.dataset.kind);
        draw();
        root.querySelectorAll('details[data-kind]').forEach((d) => { d.open = open.includes(d.dataset.kind); });
      } catch (err) { okb.disabled = false; alert(err.message); }
    }
  });
  draw();
}
