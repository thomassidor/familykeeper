// Tabs shared by the admin pages.
import { html, t } from '../util.js';
import { N_ } from '../i18n.js';

const TABS = [['dating', N_('Photo dating'), '#/admin/dating'], ['research', N_('Research'), '#/admin/research'], ['places', N_('Places'), '#/admin/places'], ['duplicates', N_('Duplicates'), '#/admin/duplicates'], ['data', N_('Data'), '#/admin/data'],
  ['users', N_('Users'), '#/admin/users'], ['log', N_('Change log'), '#/admin/log']];
export const adminNav = (current) => html`<nav class="adm-tabs" aria-label="${t('Admin pages')}"><a class="eyebrow" href="#/admin" ${current === '' ? html`aria-current="page"` : ''}>${t('Admin')}</a>${TABS.map(([id, label, href]) =>
  html`<a href="${href}" ${id === current ? html`aria-current="page"` : ''}>${t(label)}</a>`)}</nav>`;
