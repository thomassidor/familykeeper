// Choosing whose family a page is about (family-line.js): one choice, with the reader's own families and a
// search for anybody else's. Used by To review and by the findings; the address keeps the choice (?line=<person>).
//
//   lineFilter({ chosen, to })   the choice; chosen: a person's id or null, to(id or ''): the address of that choice
//   bindLineFilter(root, to)     what it does
import { html, debounce, t } from './util.js';
import * as D from './data.js';
import { whoAmI } from './api.js';

/** Whose families to offer: the one a reviewer is kept to, the reader's parents (or the main person's), and their partners' parents. */
function families() {
  const me = D.myPerson() || D.person(D.rootId());
  const partners = me ? D.spouseFamilies(me).map((f) => D.spouseIn(f, me)).filter(Boolean) : [];
  const out = [D.person(whoAmI()?.reviewLine), ...[me, ...partners].filter(Boolean).flatMap((p) => { const x = D.parents(p); return [x.father, x.mother]; })].filter(Boolean);
  return [...new Map(out.map((p) => [p.id, p])).values()].slice(0, 6);
}

export function lineFilter({ chosen = null, to }) {
  const list = families(), other = D.person(chosen);
  if (other && !list.some((p) => p.id === other.id)) list.push(other);
  return html`<div class="lf">
    <label class="lf-pick"><span>${t('Family')}</span> <select id="lf-s">
      <option value="${to('')}" ${chosen ? '' : 'selected'}>${t('Everyone')}</option>
      ${list.map((p) => html`<option value="${to(p.id)}" ${chosen === p.id ? 'selected' : ''}>${D.displayName(p)}</option>`)}
      <option value="other">${t('Somebody else …')}</option></select></label>
    <span class="rv-find" hidden><label class="sr-only" for="rv-q">${t('Whose family')}</label><input id="rv-q" type="search" autocomplete="off" placeholder="${t('Whose family')}"><ul class="pe-found" role="listbox" aria-label="${t('Matching people')}"></ul></span>
  </div>`;
}

export function bindLineFilter(root, to) {
  const box = root.querySelector('.rv-find'), pick = root.querySelector('#lf-s');
  if (!box) return;
  pick.addEventListener('change', () => {
    box.hidden = pick.value !== 'other';
    if (box.hidden) location.hash = pick.value; else box.querySelector('input').focus();
  });
  box.addEventListener('input', debounce((e) => {
    const q = e.target.value.trim();
    box.querySelector('.pe-found').innerHTML = String(html`${(q ? D.search(q, 8) : []).map((x) => html`<li role="option" tabindex="0" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
  }, 80));
  const choose = (li) => { location.hash = to(li.dataset.id); };
  box.addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) choose(li); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('li[data-id]')) { e.preventDefault(); choose(e.target); } });
}
