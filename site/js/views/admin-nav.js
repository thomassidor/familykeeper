// Tabs shared by the admin pages.
import { html } from '../util.js';

const TABS = [['dating', 'Photo dating', '#/admin/dating'], ['research', 'Research', '#/admin/research'], ['places', 'Places', '#/admin/places'], ['duplicates', 'Duplicates', '#/admin/duplicates'], ['data', 'Data', '#/admin/data'],
  ['users', 'Users', '#/admin/users'], ['log', 'Change log', '#/admin/log']];
export const adminNav = (current) => html`<nav class="adm-tabs" aria-label="Admin pages"><a class="eyebrow" href="#/admin" ${current === '' ? html`aria-current="page"` : ''}>Admin</a>${TABS.map(([id, label, href]) =>
  html`<a href="${href}" ${id === current ? html`aria-current="page"` : ''}>${label}</a>`)}</nav>`;
