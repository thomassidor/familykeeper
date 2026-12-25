// The admin start page: what each admin page is for, one click away.
import { html, t, tn } from '../util.js';
import { N_ } from '../i18n.js';
import { api, may } from '../api.js';
import { inboxLists } from './inbox-list.js';
import { aiDating } from './admin-dating-ai.js';

const PAGES = [
  ['#/admin/log', N_('Change log'), N_('Every change made on the site, newest first: who made it and what it was.')],
  ['#/admin/users', N_('Users'), N_('Who can sign in, and what each may do.')],
  ['#/admin/places', N_('Places on the map'), N_('Where the places named in the tree are on the map. Put any of them right by hand.')],
  ['#/admin/duplicates', N_('Duplicates'), N_('People who may be in the tree twice. Make them one, or say they are two.')],
  ['#/admin/data', N_('Data'), N_('The database at a glance: backups, GEDCOM import and the data folder.')],
  ['#/admin/settings', N_('Settings'), N_('The name of the site, e-mail, research, backups and everything else that can be set.')],
  ['#/admin/research', N_('Research runs'), N_('The research runs: pause it, its plan, the questions waiting for you, and its sources.')],
];

// what a page needs, when a contributor can be given it (api.js may)
const NEEDS = { '#/admin/places': 'tree', '#/admin/duplicates': 'tree', '#/admin/research': 'research' };

export function renderAdminHome(app) {
  app.innerHTML = String(html`<section class="adm-page">
    <header class="adm-head"><h1 tabindex="-1">${t('Admin')}</h1></header>
    <div class="adm-warn" aria-live="polite"></div>
    <div class="adm-inbox panel"><p class="muted">${t('Checking…')}</p></div>
    <ul class="adm-home">${PAGES.filter(([href]) => may(NEEDS[href] || 'admin')).map(([href, title, text]) => html`<li><a class="panel adm-card" href="${href}">
      <strong>${t(title)}</strong><span class="muted">${t(text)}</span></a></li>`)}</ul>
    <div class="adm-ai-box"></div>
  </section>`);
  // what needs an admin now: backups that are missing, stale or failing
  api('/api/admin/status').then((s) => {
    const w = s.backups?.warning;
    if (w) app.querySelector('.adm-warn').insertAdjacentHTML('afterbegin', String(html`<p class="panel dt-bad">${w} <a href="#/admin/data">${t('Backups on Admin → Data')}</a></p>`));
  }).catch(() => {});
  if (may('tree')) aiDating(app.querySelector('.adm-ai-box')).catch(() => {});
  // what waits, as on the To do page
  api('/api/checks').then((c) => {
    const { waiting, later } = inboxLists(c.inbox);
    app.querySelector('.adm-inbox').innerHTML = String(html`${waiting}${later}
      ${c.items.length ? html`<p><a href="#/review/tree">${tn(c.items.length, '{n} thing in the tree to check', '{n} things in the tree to check')}</a></p>` : ''}`);
  }).catch(() => {});
}
