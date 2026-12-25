// To review → World events: roles Claude suggests from what the site already holds, for a yes or a no.
import { html, t } from '../util.js';
import * as D from '../data.js';
import { language } from '../i18n.js';
import { api } from '../api.js';
import { roleLines, eventTitle, loadRoles } from '../roles.js';

export const suggestedRoles = (line) => api(`/api/roles/suggested?lang=${language()}${line ? `&line=${encodeURIComponent(line)}` : ''}`);

export const rolesHtml = ({ roles, events, admin }) => (roles.length ? html`<ul class="rr-list">${roles.map((r) => { const p = D.person(r.person); return html`<li class="panel" data-id="${r.id}">
  <h3><a href="#/person/${encodeURIComponent(r.person)}">${D.displayName(p)}</a> <span class="muted">${D.lifeYears(p)}</span></h3>
  <p class="muted">${eventTitle(events.find((e) => e.id === r.event))}</p><div class="role">${roleLines(r, { open: true })}</div>${r.why ? html`<p class="small">${r.why}</p>` : ''}
  ${admin && r.hidden ? html`<p><label><input type="checkbox" data-show> ${t('Let the family see it')}</label></p>` : ''}
  <p class="rr-do"><button type="button" class="btn btn-primary" data-yes>${t('Yes, add it')}</button> <button type="button" class="btn" data-no>${t('No')}</button> <span class="rr-err" role="alert"></span></p></li>`; })}</ul>`
  : html`<p class="muted">${t('Nothing waits for you.')}</p>`);

/** left(n): called after each answer with how many are left. */
export function bindRoles(el, left) {
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-yes], [data-no]');
    if (!b) return;
    const li = b.closest('li'), next = li.nextElementSibling || li.previousElementSibling, show = li.querySelector('[data-show]');
    li.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      await api(`/api/roles/${li.dataset.id}/decide`, { method: 'POST', body: { yes: 'yes' in b.dataset, ...(show ? { show: show.checked } : {}) } });
      li.remove(); loadRoles(true); left(el.querySelectorAll('li[data-id]').length); next?.querySelector('[data-yes]')?.focus();
    } catch (err) { li.querySelectorAll('button').forEach((x) => { x.disabled = false; }); li.querySelector('.rr-err').textContent = err.message; }
  });
}
