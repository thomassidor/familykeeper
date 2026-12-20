// The admin start page: what each admin page is for, one click away.
import { html } from '../util.js';
import { adminNav } from './admin-nav.js';
import { api } from '../api.js';

const PAGES = [
  ['#/admin/log', 'Change log', 'Every change made on the site, newest first: who made it and what it was.'],
  ['#/admin/users', 'Users', 'Who can sign in: personal codes and their roles, and the shared codes.'],
  ['#/admin/places', 'Places', 'Where the places named in the tree are on the map. Put any of them right by hand.'],
  ['#/admin/data', 'Data', 'The database at a glance: backups, GEDCOM import, the data folder and settings.'],
  ['#/admin/research', 'Research', 'The research runs: pause it, its plan, the questions waiting for you, and its sources.'],
  ['#/admin/dating', 'Photo dating', 'Every photo on one timeline, with the years it was probably taken in.'],
];

export function renderAdminHome(app) {
  app.innerHTML = String(html`<section class="adm-page">
    <header class="adm-head">${adminNav('')}<h1 tabindex="-1">Admin</h1></header>
    <div class="adm-warn" aria-live="polite"></div>
    <ul class="adm-home">${PAGES.map(([href, title, text]) => html`<li><a class="panel adm-card" href="${href}">
      <strong>${title}</strong><span class="muted">${text}</span></a></li>`)}</ul>
  </section>`);
  // what needs an admin now: backups that are missing, stale or failing
  api('/api/admin/status').then((s) => {
    const w = s.backups?.warning;
    if (w) app.querySelector('.adm-warn').insertAdjacentHTML('afterbegin', String(html`<p class="panel dt-bad">${w} <a href="#/admin/data">Backups on Admin → Data</a></p>`));
  }).catch(() => {});
  // what the to-do list has
  api('/api/checks').then((c) => {
    const n = c.items.length + c.faces + c.duplicates + c.places.missing;
    if (n) app.querySelector('.adm-warn').insertAdjacentHTML('beforeend', String(html`<p class="panel">To do: ${c.items.length} thing${c.items.length === 1 ? '' : 's'} in the tree to check, ${c.faces} face${c.faces === 1 ? '' : 's'} to name, ${c.duplicates} likely duplicate${c.duplicates === 1 ? '' : 's'}, ${c.places.missing} place${c.places.missing === 1 ? '' : 's'} not on the map. <a href="#/todo">The to-do list</a></p>`));
  }).catch(() => {});
}
