// The admin start page: what each admin page is for, one click away.
import { html, t, tn, th } from '../util.js';
import { N_ } from '../i18n.js';
import { adminNav } from './admin-nav.js';
import { api } from '../api.js';

const PAGES = [
  ['#/admin/log', N_('Change log'), N_('Every change made on the site, newest first: who made it and what it was.')],
  ['#/admin/users', N_('Users'), N_('Who can sign in: personal codes and their roles, and the shared codes.')],
  ['#/admin/places', N_('Places'), N_('Where the places named in the tree are on the map. Put any of them right by hand.')],
  ['#/admin/data', N_('Data'), N_('The database at a glance: backups, GEDCOM import, the data folder and settings.')],
  ['#/admin/research', N_('Research'), N_('The research runs: pause it, its plan, the questions waiting for you, and its sources.')],
  ['#/admin/dating', N_('Photo dating'), N_('Every photo on one timeline, with the years it was probably taken in.')],
];

export function renderAdminHome(app) {
  app.innerHTML = String(html`<section class="adm-page">
    <header class="adm-head">${adminNav('')}<h1 tabindex="-1">${t('Admin')}</h1></header>
    <div class="adm-warn" aria-live="polite"></div>
    <ul class="adm-home">${PAGES.map(([href, title, text]) => html`<li><a class="panel adm-card" href="${href}">
      <strong>${t(title)}</strong><span class="muted">${t(text)}</span></a></li>`)}</ul>
  </section>`);
  // what needs an admin now: backups that are missing, stale or failing
  api('/api/admin/status').then((s) => {
    const w = s.backups?.warning;
    if (w) app.querySelector('.adm-warn').insertAdjacentHTML('afterbegin', String(html`<p class="panel dt-bad">${w} <a href="#/admin/data">${t('Backups on Admin → Data')}</a></p>`));
  }).catch(() => {});
  // what the to-do list has
  api('/api/checks').then((c) => {
    const n = c.items.length + c.faces + c.duplicates + c.places.missing;
    if (n) {
      app.querySelector('.adm-warn').insertAdjacentHTML('beforeend', String(html`<p class="panel">${th('To do: {items}, {faces}, {duplicates}, {places}. {link}', {
        items: tn(c.items.length, '{n} thing in the tree to check', '{n} things in the tree to check'),
        faces: tn(c.faces, '{n} face to name', '{n} faces to name'),
        duplicates: tn(c.duplicates, '{n} likely duplicate', '{n} likely duplicates'),
        places: tn(c.places.missing, '{n} place not on the map', '{n} places not on the map'),
        link: html`<a href="#/todo">${t('The to-do list')}</a>`,
      })}</p>`));
    }
  }).catch(() => {});
}
