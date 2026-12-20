// The site header: theme toggle, the main links (those that do not fit move into a "More" menu;
// on a phone, or when fewer than three fit, all of them into "Menu"), the account menu when signed in, and on a phone a
// search button that opens the search field across the header.
import { html, raw, t } from './util.js';
import * as API from './api.js';

const header = document.querySelector('.site-header');
const nav = header.querySelector('.site-nav');
const list = nav.querySelector('.nav-links');
const more = nav.querySelector('.nav-more');
const morePanel = more.querySelector('.hd-panel');
const moreLabel = more.querySelector('.more-label');
const links = [...list.children];
const themeBtn = document.getElementById('theme-toggle');
const searchInput = document.getElementById('search-q');
const phone = matchMedia('(max-width: 640px)');
let account = null;

// ---------- theme ----------
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  themeBtn.setAttribute('aria-pressed', String(dark));
}
applyTheme(localStorage.getItem('theme'));
themeBtn.addEventListener('click', () => {
  const t = themeBtn.getAttribute('aria-pressed') === 'true' ? 'light' : 'dark';
  localStorage.setItem('theme', t);
  applyTheme(t);
});

// ---------- menus (disclosure buttons with a panel) ----------
const triggerOf = (menu) => menu.querySelector('.hd-trigger');
function setOpen(menu, open) {
  const panel = menu.querySelector('.hd-panel');
  if (open) header.querySelectorAll('.hd-menu').forEach((m) => m !== menu && setOpen(m, false));
  panel.hidden = !open;
  triggerOf(menu).setAttribute('aria-expanded', String(open));
  menu.classList.toggle('open', open);
}
export function closeMenus() { header.querySelectorAll('.hd-menu.open').forEach((m) => setOpen(m, false)); }
header.addEventListener('click', (e) => {
  const trigger = e.target.closest('.hd-trigger');
  if (trigger) { const menu = trigger.closest('.hd-menu'); setOpen(menu, !menu.classList.contains('open')); return; }
  if (e.target.closest('.hd-panel a')) closeMenus();
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.hd-menu')) closeMenus(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = header.querySelector('.hd-menu.open');
  if (open) { setOpen(open, false); triggerOf(open).focus(); }
});
header.addEventListener('focusout', (e) => {
  const menu = e.target.closest('.hd-menu');
  if (menu && e.relatedTarget && !menu.contains(e.relatedTarget)) setOpen(menu, false);
});

// ---------- main links: as many as fit, the rest under "More" ----------
function fit() {
  const wasOpen = more.classList.contains('open');
  list.append(...links);
  more.hidden = true;
  if (phone.matches || list.scrollWidth > list.clientWidth + 1) {
    more.hidden = false;
    while (list.lastElementChild && (phone.matches || list.scrollWidth > list.clientWidth + 1)) morePanel.prepend(list.lastElementChild);
    if (list.children.length < 3) morePanel.prepend(...list.children);   // one or two links beside "More" look lost
  }
  const all = !list.children.length;
  more.classList.toggle('all', all);
  moreLabel.textContent = all ? t('Menu') : t('More');
  if (!wasOpen || more.hidden) setOpen(more, false);
  markMore();
}
/** A main link that only the live site has (e.g. "Who is this?"), after the others. */
export function addNavLink(href, label) {
  if (links.some((a) => a.getAttribute('href') === href)) return;
  const a = document.createElement('a');
  a.href = href; a.textContent = label;
  links.push(a);
  refit();
}
const markMore = () => more.classList.toggle('has-current', Boolean(morePanel.querySelector('[aria-current]')));
let queued = 0;
const refit = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(fit); };
new ResizeObserver(refit).observe(header);
new ResizeObserver(refit).observe(header.querySelector('.brand'));
phone.addEventListener('change', refit);
document.fonts?.ready.then(refit);

// ---------- search on a phone: a button that opens the field across the header ----------
export function openSearch() { header.classList.add('searching'); searchInput.focus(); }
export function closeSearch() {
  if (!header.classList.contains('searching')) return;
  header.classList.remove('searching');
  if (header.contains(document.activeElement)) header.querySelector('.search-open').focus();
}
header.querySelector('.search-open').addEventListener('click', openSearch);
header.querySelector('.search-close').addEventListener('click', () => { searchInput.value = ''; closeSearch(); });
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape' && phone.matches) closeSearch(); });
export const isPhone = () => phone.matches;

// ---------- the current page ----------
/** Called on every route: marks the current link and closes what was open. */
export function markCurrent(view) {
  links.forEach((a) => {
    const target = a.getAttribute('href').replace(/^#\/?/, '').split('/')[0];
    if (target === (view || '') || (target === 'surnames' && view === 'surname') || (target === 'places' && view === 'place')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  markMore();
  account?.classList.toggle('has-current', view === 'admin');
  const admin = account?.querySelector('.acct-admin');
  if (admin && view === 'admin') admin.setAttribute('aria-current', 'page'); else admin?.removeAttribute('aria-current');
  closeMenus();
  if (header.classList.contains('searching')) { header.classList.remove('searching'); searchInput.blur(); }
}

/** Show the site's title (also measured again, as it changes how many links fit). It is kept for the
 *  next visit, so the header shows it at once instead of changing from "Family tree" after the load. */
export function setTitle(title) {
  header.querySelector('.brand-name').textContent = title;
  try { localStorage.setItem('site.title', title); } catch { /* private mode */ }
  refit();   // the links may have changed language too
}
{ const t = localStorage.getItem('site.title'); if (t) header.querySelector('.brand-name').textContent = t; }

/** The yellow "dev preview" chip beside the title. */
export function showBuildBadge(text, title = text) {
  const b = document.getElementById('build-badge');
  b.textContent = text;
  b.title = title;
  b.hidden = false;
  try { localStorage.setItem('site.badge', text); } catch { /* private mode */ }
  refit();
}
export function hideBuildBadge() {
  document.getElementById('build-badge').hidden = true;
  localStorage.removeItem('site.badge');
  refit();
}
{ const b = localStorage.getItem('site.badge'); if (b) showBuildBadge(b); }

// ---------- account menu (only with the server: who is signed in, admin, theme, sign out) ----------
const svg = (d) => raw(`<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`);
const ICON = {
  admin: svg('M4 7h10M18 7h2M4 17h4M12 17h8M14 4.5v5M8 14.5v5'),   // sliders
  out: svg('M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10'),
  me: svg('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5'),
};
function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = [...words[0]][0];
  const last = words.length > 1 ? [...words[words.length - 1]][0] : '';
  return (first + last).toUpperCase();
}
export function initAccount() {
  const me = API.whoAmI();
  const role = API.ROLE_LABEL[me.role] ? t(API.ROLE_LABEL[me.role]) : me.role;
  const name = me.shared ? role : (me.name || role);
  const detail = me.shared ? t('Signed in with the shared code') : role;
  account = document.createElement('div');
  account.className = 'hd-menu account';
  account.innerHTML = String(html`
    <button class="hd-trigger account-btn" type="button" aria-expanded="false" aria-controls="account-panel"
      aria-label="${t('Account: {name}', { name })}" title="${t('Signed in as {name}', { name })}"><span class="avatar" aria-hidden="true">${initials(name)}</span></button>
    <div id="account-panel" class="hd-panel" hidden>
      <div class="acct-who"><span class="avatar avatar-lg" aria-hidden="true">${initials(name)}</span>
        <span class="acct-text"><span class="acct-name">${name}</span><span class="acct-role">${detail}</span></span></div>
      ${me.userId ? html`<a class="acct-admin acct-me" href="#/account">${ICON.me}${t('Your account')}</a>` : ''}
      ${API.isAdmin() ? html`<a class="acct-admin" href="#/admin">${ICON.admin}${t('Admin')}</a>` : ''}
      <div class="acct-theme"></div>
      <button class="acct-out" type="button">${ICON.out}${t('Sign out')}</button>
    </div>`);
  account.querySelector('.acct-theme').append(themeBtn);
  themeBtn.classList.remove('btn', 'btn-icon');
  themeBtn.classList.add('theme-row');
  account.querySelector('.acct-out').addEventListener('click', API.signOut);
  header.append(account);
  refit();
}
