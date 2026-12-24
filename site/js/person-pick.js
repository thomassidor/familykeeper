// Choosing who a page is about: a button that opens a search, with yourself and your nearest first. Used by the
// tree, the family book, the pedigree poster, and "Direct line only" on the timeline, the map and the image cloud.
//
//   personPick(text)                       the button (text: what it says)
//   bindPersonPick(root, { chosen, choose })  what it does; choose(id) is told who was picked
import { html, debounce, t } from './util.js';
import * as D from './data.js';

/** Who to offer before anything is typed: you (or the main person), your partners, your parents and theirs. */
function nearest() {
  const me = D.person(D.startId());
  if (!me) return [];
  const partners = D.spouseFamilies(me).map((f) => D.spouseIn(f, me)).filter(Boolean);
  const parents = [me, ...partners].flatMap((p) => { const x = D.parents(p); return [x.father, x.mother]; }).filter(Boolean);
  return [...new Map([me, ...partners, ...parents].map((p) => [p.id, p])).values()].slice(0, 9);
}

export const personPick = (text) => html`<span class="pp"><button type="button" class="btn btn-small pp-btn" aria-haspopup="dialog" aria-expanded="false">${text}
    <svg class="i-chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/></svg></button>
  <span class="pp-box" role="dialog" aria-label="${t('Choose a person')}" hidden><input type="search" autocomplete="off" placeholder="${t('Search for a name')}" aria-label="${t('Search for a name')}"><ul></ul></span></span>`;

export function bindPersonPick(root, { chosen = null, choose }) {
  const pick = root.querySelector('.pp');
  if (!pick) return;
  const btn = pick.querySelector('.pp-btn'), box = pick.querySelector('.pp-box'), input = box.querySelector('input'), ul = box.querySelector('ul');
  const fill = () => {
    const q = input.value.trim(), me = D.startId(), found = q ? D.search(q, 12) : nearest();
    ul.innerHTML = String(found.length ? html`${found.map((p) => html`<li><button type="button" data-id="${p.id}" ${p.id === chosen ? 'aria-current="true"' : ''}>${D.displayName(p)}
      <span class="muted">${p.id === me && D.myPerson() ? t('you') : D.lifeYears(p)}</span></button></li>`)}` : html`<li class="muted">${t('Nobody by that name.')}</li>`);
  };
  const outside = (e) => { if (!pick.isConnected || !pick.contains(e.target)) close(); };
  function close(back = false) {
    box.hidden = true; btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    if (back) btn.focus();
  }
  function open() {
    input.value = ''; fill();
    box.hidden = false; btn.setAttribute('aria-expanded', 'true');
    // on the screen whatever the toolbar it stands in scrolls or cuts off
    const b = btn.getBoundingClientRect(), w = box.offsetWidth;
    box.style.left = `${Math.max(8, Math.min(b.left, window.innerWidth - w - 8))}px`;
    box.style.top = `${b.bottom + 6}px`;
    document.addEventListener('pointerdown', outside, true);
    input.focus({ preventScroll: true });
  }
  btn.addEventListener('click', () => (box.hidden ? open() : close()));
  input.addEventListener('input', debounce(fill, 80));
  ul.addEventListener('click', (e) => { const b = e.target.closest('button[data-id]'); if (b) { close(); choose(b.dataset.id); } });
  box.addEventListener('keydown', (e) => {
    const items = [...ul.querySelectorAll('button')], at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); items[0]?.click(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(at + 1, items.length - 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (at <= 0) input.focus(); else items[at - 1].focus(); }
  });
}
