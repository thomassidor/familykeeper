// What the tree lacks, on the Plan tab of Research runs: the direct ancestors without known parents and what looks for
// them, and how much of the work goes to stories instead (core/research/gaps.mjs).
import { html, t, tn, th, formatDate } from '../util.js';
import { N_ } from '../i18n.js';
import { api } from '../api.js';

const BLANK = { parents: N_('the parents of {name}'), birth: N_('the birth of {name}'), death: N_('the death of {name}'), marriage: N_('a marriage of {name}'), doubt: N_('a doubt about {name}') };

/** What a lead is for, in a line (gap: { what, name, id } from the server), or nothing when nobody has said. */
export function gapLine(gap) {
  if (!gap) return '';
  if (gap.what === 'story') return html`<p class="rs-meta">${t('For a story: it fills nothing in the tree.')}</p>`;
  const who = gap.id ? html`<a href="#/person/${encodeURIComponent(gap.id)}">${gap.name}</a>` : gap.name;
  return html`<p class="rs-meta">${th('To find: {what}', { what: th(BLANK[gap.what], { name: who }) })}</p>`;
}

export function gapsPanel({ blanks = [], leads = [], share = 20 }) {
  const title = new Map(leads.map((l) => [l.id, l.title]));
  const looked = blanks.filter((b) => b.open.length), rests = blanks.filter((b) => !b.open.length && b.someday.length), none = blanks.filter((b) => !b.open.length && !b.someday.length);
  const row = (b) => html`<li><a href="#/person/${encodeURIComponent(b.id)}">${b.name}</a>${b.born ? html` <span class="muted small">${t('born {date}', { date: formatDate(b.born, { short: true }) })}</span>` : ''}${b.knows ? html` <span class="muted small">· ${t('one parent is known: {name}', { name: b.knows })}</span>` : ''}
    ${[...b.open, ...b.someday].slice(0, 3).map((id) => html`<span class="rs-gap-lead">${title.get(id) || id}</span>`)}</li>`;
  const group = (list, label) => (list.length ? html`<details><summary>${label}</summary><ul class="rs-gap-list">${list.map(row)}</ul></details>` : '');
  return html`<section class="rs-gaps" aria-labelledby="rs-gaps-h">
    <h2 id="rs-gaps-h">${t('What the tree lacks')}</h2>
    ${blanks.length ? html`<p>${tn(blanks.length, 'One direct ancestor has no known parents, or only one.', '{n} direct ancestors have no known parents, or only one.')}</p>
      ${group(looked, t('{n} the research looks for', { n: looked.length }))}
      ${group(none, t('{n} nobody looks for yet: Claude goes through them after each round', { n: none.length }))}
      ${group(rests, t('{n} that wait for something new to point to a record', { n: rests.length }))}` : html`<p class="muted">${t('The parents of all direct ancestors are in the tree.')}</p>`}
    <form class="rs-stories"><label>${t('Tasks for stories, such as a war or a journey (%)')} <input name="share" type="number" min="0" max="100" step="5" required value="${share}"></label> <button class="btn">${t('Save')}</button>
      <p class="muted small">${t('The rest goes to parents, births, marriages and deaths that the tree lacks.')}</p></form>
  </section>`;
}

export function bindGaps(app, act) {
  app.querySelector('.rs-stories')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const share = Number(new FormData(e.target).get('share'));
    act(() => api('/api/admin/research/stories', { method: 'PUT', body: { share } }), t('Saved. The next round follows it.'));
  });
  app.querySelectorAll('[data-lead-ready]').forEach((b) => b.addEventListener('click', () => {
    b.disabled = true;
    act(() => api(`/api/admin/research/leads/${encodeURIComponent(b.dataset.leadReady)}`, { method: 'PUT', body: { state: 'ready' } }), t('It is ready again: a later round looks into it.'));
  }));
}
