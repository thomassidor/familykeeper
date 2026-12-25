// What in the tree may be wrong (To review → Mistakes in the tree?, core/checks.mjs): dates that cannot be right, children
// born after a parent died, very young or old parents, lifespans over 110, people with no dates or linked to no one.
// Each is a hint: it is put right on the person's page, or marked as right as it is, and is gone.
//
//   treeChecksHtml(items)              the lists by kind; items: /api/checks, those the reader is to see
//   bindTreeChecks(box, items, gone)   their buttons; gone(): after one is marked as right
import { html, t } from '../util.js';
import { N_ } from '../i18n.js';
import { api, canEdit } from '../api.js';
import * as D from '../data.js';
import { entryOf } from '../life-rows.js';
import { EVENT_LABEL } from './person.js';

const ORDER = ['dates', 'after-death', 'parent-age', 'old', 'alone', 'no-dates'];
const HELP = {
  dates: N_('Usually a typing slip in a year, or two people mixed up.'),
  'after-death': N_('A wrong year, or the child belongs to other parents.'),
  'parent-age': N_('Often a generation mixed up, or a wrong year.'),
  old: N_('A death that is not recorded, or a wrong birth year.'),
  alone: N_('Someone added and not linked to the family yet.'),
  'no-dates': N_('Even a rough year ("about 1850") helps the timeline, the map and finding duplicates.'),
};
// the names of the checks (core/checks.mjs CHECK_KINDS), to show in the reader's language
const KIND = {
  dates: N_('Dates that cannot be right'),
  'after-death': N_('Born after a parent died'),
  'parent-age': N_('Parents very young or very old'),
  old: N_('Older than 110'),
  'no-dates': N_('No dates at all'),
  alone: N_('Not linked to anyone'),
};
// what each check says, and the events in it, to say in the reader's language (the texts are the server's)
const SAYS = [N_('died in {died}, before being born in {born}'), N_('born in {born}, which has not come yet'), N_('{what} in {year}, before being born in {born}'),
  N_('{what} in {year}, after dying in {died}'), N_('lived to {age} ({born}–{died})'), N_('born in {born} and not known to have died: {age} now'),
  N_('no birth, death or other dated event'), N_('no parents, partner or children in the tree'), N_('married in {year}, aged {age}'),
  N_('born in {born}, after their mother {name} died in {died}'), N_('born in {born}, after their father {name} died in {died}'),
  N_('born in {born}, when their mother {name} was {age}'), N_('born in {born}, when their father {name} was {age}')];
const WHAT = [N_('baptised'), N_('christened'), N_('married'), N_('buried'), N_('lived somewhere'), N_('worked'), N_('emigrated'), N_('immigrated'), N_('in a census'), N_('confirmed in church')];
const what = (w) => (WHAT.includes(w) ? t(w) : EVENT_LABEL[w] ? t(EVENT_LABEL[w]).toLowerCase() : w);
const says = (x) => (SAYS.includes(x.say) ? t(x.say, { ...x.vars, ...(x.vars?.what ? { what: what(x.vars.what) } : {}) }) : x.text);
const SHOW = 25;
const shown = new Map();

export function treeChecksHtml(items) {
  const groups = ORDER.map((k) => [k, items.filter((x) => x.kind === k)]).filter(([, l]) => l.length);
  return groups.length ? html`${groups.map(([k, list]) => html`<details class="td-group" ${k === 'no-dates' || k === 'alone' ? '' : 'open'} data-kind="${k}">
      <summary><strong>${t(KIND[k])}</strong> <span class="count">${list.length}</span></summary>
      <p class="muted small">${t(HELP[k])}</p>
      <ul class="td-list">${list.slice(0, shown.get(k) || SHOW).map((x) => html`<li data-key="${x.key}">
        <span><a href="#/person/${encodeURIComponent(x.person)}">${x.name}</a>: ${says(x)}</span>
        ${canEdit() ? html`<button type="button" class="btn btn-small td-fix" data-fix>${t('Correct it')}</button>` : ''}<button type="button" class="btn btn-small btn-quiet" data-ok>${t('It is right')}</button></li>`)}</ul>
      ${list.length > (shown.get(k) || SHOW) ? html`<p><button type="button" class="btn btn-small" data-more="${k}">${t('Show all {n}', { n: list.length })}</button></p>` : ''}
    </details>`)}` : html`<p>${t('Nothing to check in the tree.')} 🎉</p>`;
}

/** The entry of the life events a check is about: { q, label }, or null when it is about the person's own details, or nobody can tell. */
export function entryIn(x, person, family) {
  const year = x.vars?.year, own = (e) => e?.date?.year === year && !['birth', 'death'].includes(e.type);
  if (year == null) return null;
  const found = (x.family ? (family?.events || []).filter((e) => e?.type === 'marriage' && own(e)) : (person?.events || []).filter(own));
  return found.length === 1 ? { q: entryOf(found[0], x.family), label: [EVENT_LABEL[found[0].type] ? t(EVENT_LABEL[found[0].type]) : what(x.vars.what), year].join(', ') } : null;
}

export function bindTreeChecks(box, items, gone) {
  let list = items;
  const draw = () => {
    const open = [...box.querySelectorAll('details[open]')].map((d) => d.dataset.kind);
    box.innerHTML = String(treeChecksHtml(list));
    box.querySelectorAll('details[data-kind]').forEach((d) => { d.open = open.includes(d.dataset.kind); });
  };
  box.addEventListener('click', async (e) => {
    const fix = e.target.closest('[data-fix]');
    if (fix) {
      const y = list.find((z) => z.key === fix.closest('li').dataset.key), p = D.person(y.person), at = entryIn(y, p, D.treeDoc().families[y.family]), m = await import('./person-edit.js');
      if (at) m.openEntry(p, at.q, `${y.name}: ${at.label}`, fix); else m.openEditPerson(p, fix);
      return;
    }
    const more = e.target.closest('[data-more]'), ok = e.target.closest('[data-ok]');
    if (more) { shown.set(more.dataset.more, Infinity); draw(); }
    if (!ok) return;
    const x = list.find((y) => y.key === ok.closest('li').dataset.key);
    ok.disabled = true;
    try {
      await api('/api/checks/ok', { method: 'POST', body: { key: x.key, text: `${x.name}: ${x.text}` } });
      list = list.filter((y) => y !== x);
      draw(); gone(list.length);
    } catch (err) { ok.disabled = false; alert(err.message); }
  });
}
