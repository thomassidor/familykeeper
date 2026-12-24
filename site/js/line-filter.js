// Choosing whose family a page is about (family-line.js): a row of chips for the reader's own families, and a
// search for anybody else's. Used by To review and by the findings; the address keeps the choice (?line=<person>).
//
//   lineFilter({ chosen, to })   the row; chosen: a person's id or null, to(id or ''): the address of that choice
//   bindLineFilter(root, to)     the search in it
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
  return html`<div class="rv-line" role="group" aria-label="${t('Whose family')}">
    <a class="chip" href="${to('')}" ${chosen ? '' : 'aria-current="true"'}>${t('Everyone')}</a>
    ${list.map((p) => html`<a class="chip" href="${to(p.id)}" ${chosen === p.id ? 'aria-current="true"' : ''}>${t('Family of {name}', { name: D.displayName(p) })}</a>`)}
    <span class="rv-find"><label class="sr-only" for="rv-q">${t('The family of somebody else')}</label><input id="rv-q" type="search" autocomplete="off" placeholder="${t('The family of somebody else')}"><ul class="pe-found" role="listbox" aria-label="${t('Matching people')}"></ul></span>
  </div>`;
}

export function bindLineFilter(root, to) {
  const box = root.querySelector('.rv-find');
  if (!box) return;
  box.addEventListener('input', debounce((e) => {
    const q = e.target.value.trim();
    box.querySelector('.pe-found').innerHTML = String(html`${(q ? D.search(q, 8) : []).map((x) => html`<li role="option" tabindex="0" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
  }, 80));
  const choose = (li) => { location.hash = to(li.dataset.id); };
  box.addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) choose(li); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('li[data-id]')) { e.preventDefault(); choose(e.target); } });
}
