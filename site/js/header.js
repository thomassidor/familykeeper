// The site header: the family's name (home), four rooms (Family, Places & time, Photos, Research)
// that each open a panel of their pages, search, What's new and the account menu. Under the header
// the current room's pages are a row of tabs; on a phone the rooms move to a bar at the bottom. Where
// the header gets narrow, search folds to a button that opens the field across the header.
import { html, raw, t, tn } from './util.js';
import * as API from './api.js';

const header = document.querySelector('.site-header');
const tabs = document.querySelector('.room-tabs');
const bar = document.querySelector('.room-bar');
const themeBtn = document.getElementById('theme-toggle');
const searchInput = document.getElementById('search-q');
const folded = matchMedia('(max-width: 1180px)');   // search is a button: keep in step with styles.css
let account = null;

/** The rooms, read from the header: { id, menu, label, links: [<a>] }. */
const ROOMS = [...header.querySelectorAll('.room')].map((menu) => ({
  id: menu.dataset.room, menu, label: menu.querySelector('.room-label'), links: [...menu.querySelectorAll('.room-panel a')],
}));
/** Which page an address is: its first part ("#/full-tree" -> "full-tree"), on the admin pages its
 *  first two ("#/admin/users" -> "admin/users", "#/admin" -> "admin/"). */
const pageKey = (view, arg) => (view === 'admin' ? `admin/${arg || ''}` : view || '');
const pageOf = (a) => pageKey(...a.getAttribute('href').replace(/^#\/?/, '').split('/'));
/** Pages that belong to a room without being one of its tabs (one person, one photo). */
const ALSO = { person: 'family', photo: 'photos' };
/** Pages shown under another page's tab. */
const TAB_OF = { surname: 'surnames', place: 'places', 'admin/photo': 'admin/dating' };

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
function closeMenus() { header.querySelectorAll('.hd-menu.open').forEach((m) => setOpen(m, false)); }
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

// ---------- pages only the live site has ----------
/** Show the pages that need the server ("Who is this?", What's new), To do for editors and the Admin
 *  room for admins. */
export function showLivePages({ canEdit, isAdmin, tree, research }) {
  const may = { server: true, edit: canEdit, admin: isAdmin, tree, research, 'admin-room': tree || research };
  for (const el of document.querySelectorAll('[data-needs]')) if (may[el.dataset.needs]) el.hidden = false;
}
/** Every page in the rooms that is shown, for search: { href, label, room }. */
export const pages = () => ROOMS.filter((r) => !r.menu.hidden).flatMap((r) => r.links.filter((a) => !a.hidden).map((a) => ({
  href: a.getAttribute('href'), label: a.querySelector('.rl-name').textContent, room: r.label.textContent,
})));

// ---------- folded search: a button that opens the field across the header ----------
export function openSearch() { header.classList.add('searching'); searchInput.focus(); }
function closeSearch() {
  if (!header.classList.contains('searching')) return;
  header.classList.remove('searching');
  if (header.contains(document.activeElement)) header.querySelector('.search-open').focus();
}
header.querySelector('.search-open').addEventListener('click', openSearch);
header.querySelector('.search-close').addEventListener('click', () => { searchInput.value = ''; closeSearch(); });
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape' && folded.matches) closeSearch(); });
folded.addEventListener('change', () => { if (!folded.matches) header.classList.remove('searching'); });
export const isFolded = () => folded.matches;

// ---------- the current page ----------
const mark = (a, on) => (on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
/** Called on every route: marks the current room and page, shows the room's pages as tabs (on the
 *  rooms' own pages, not on one person or one photo) and closes what was open. */
export function markCurrent(view, arg) {
  const key = pageKey(view, arg);
  const tab = TAB_OF[key] || key;
  const inTabs = ROOMS.find((r) => r.links.some((a) => pageOf(a) === tab));
  const room = inTabs || ROOMS.find((r) => r.id === ALSO[view]);
  for (const r of ROOMS) {
    r.menu.classList.toggle('current', r === room);
    for (const a of r.links) mark(a, pageOf(a) === tab);
  }
  for (const a of bar.querySelectorAll('a')) mark(a, a.dataset.room === room?.id);
  for (const a of document.querySelectorAll('a[href="#/whats-new"]')) mark(a, view === 'whats-new');
  for (const a of document.querySelectorAll('.inbox-link, .acct-new[href="#/todo"]')) mark(a, view === 'todo');
  refreshInbox();
  const shown = inTabs ? inTabs.links.filter((a) => !a.hidden) : [];
  tabs.hidden = shown.length < 2;
  if (!tabs.hidden) {
    tabs.querySelector('.rt-room').textContent = inTabs.label.textContent;
    tabs.querySelector('.rt-links').replaceChildren(...shown.map((a) => {
      const link = document.createElement('a');
      link.href = a.getAttribute('href');
      link.textContent = a.querySelector('.rl-name').textContent;
      mark(link, pageOf(a) === tab);
      return link;
    }));
    tabs.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  closeMenus();
  if (header.classList.contains('searching')) { header.classList.remove('searching'); searchInput.blur(); }
}

/** Show the site's title. It is kept for the next visit, so the header shows it at once instead of
 *  changing from "Family tree" after the load. */
export function setTitle(title) {
  header.querySelector('.brand-name').textContent = title;
  try { localStorage.setItem('site.title', title); } catch { /* private mode */ }
}
{ const t = localStorage.getItem('site.title'); if (t) header.querySelector('.brand-name').textContent = t; }

/** The yellow "dev preview" or "demo" chip beside the title. */
export function showBuildBadge(text, title = text) {
  const b = document.getElementById('build-badge');
  b.textContent = text;
  b.title = title;
  b.hidden = false;
  try { localStorage.setItem('site.badge', text); } catch { /* private mode */ }
}
export function hideBuildBadge() {
  document.getElementById('build-badge').hidden = true;
  localStorage.removeItem('site.badge');
}
{ const b = localStorage.getItem('site.badge'); if (b) showBuildBadge(b); }

// ---------- account menu (only with the server: who is signed in, your account, theme, sign out) ----------
const svg = (d) => raw(`<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`);
const ICON = {
  out: svg('M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10'),
  me: svg('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5'),
  news: svg('M6 4h12v16H6zM9 8h6M9 12h6M9 16h3'),   // a page
  undo: svg('M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'),   // an arrow back
  todo: svg('M4 6l2 2 3-3M12 7h8M4 13l2 2 3-3M12 14h8M12 20h8'),   // a list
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
  const role = API.roleName(me.role);
  const name = API.isGuest() ? t('Guest') : me.name || role;
  const detail = role;
  account = document.createElement('div');
  account.className = 'hd-menu account';
  account.innerHTML = String(html`
    <button class="hd-trigger account-btn" type="button" aria-expanded="false" aria-controls="account-panel"
      aria-label="${t('Account: {name}', { name })}" title="${t('Signed in as {name}', { name })}"><span class="avatar" aria-hidden="true">${initials(name)}</span><span class="acct-dot" hidden></span></button>
    <div id="account-panel" class="hd-panel" hidden>
      <div class="acct-who"><span class="avatar avatar-lg" aria-hidden="true">${initials(name)}</span>
        <span class="acct-text"><span class="acct-name">${name}</span><span class="acct-role">${detail}</span></span></div>
      ${me.userId ? html`<a class="acct-admin acct-me" href="#/account">${ICON.me}${t('Your account')}</a>
        <a class="acct-new" href="#/my-changes">${ICON.undo}${t('Your changes')}</a>` : ''}
      ${API.helps() ? html`<a class="acct-new" href="#/todo">${ICON.todo}${t('To do')}<span class="count-dot" hidden></span></a>` : ''}
      <a class="acct-new" href="#/whats-new">${ICON.news}${t("What's new")}<span class="news-dot" hidden><span class="sr-only">${t('something new')}</span></span></a>
      <div class="acct-theme"></div>
      <button class="acct-out" type="button">${ICON.out}${API.isGuest() ? t('Leave the demo') : t('Sign out')}</button>
    </div>`);
  account.querySelector('.acct-theme').append(themeBtn);
  themeBtn.classList.remove('btn', 'btn-icon');
  themeBtn.classList.add('theme-row');
  account.querySelector('.acct-out').addEventListener('click', API.signOut);
  header.append(account);
}

// ---------- what waits for an answer: a number beside To do ----------
let askedAt = 0;
/** Ask how much waits (contributors and admins) and whether there is news, at most once a minute; `now` asks at once, after something was decided. */
export function refreshInbox(now = false) {
  if (!account || (!now && Date.now() - askedAt < 60_000)) return;
  askedAt = Date.now();
  API.api('/api/inbox').then(({ waiting, newest, forYou }) => {
    // the first visit marks everything as seen: a new reader has no old news
    let seen = null;
    try { seen = localStorage.getItem('fk.whatsNewSeen'); if (!seen && newest) localStorage.setItem('fk.whatsNewSeen', newest); } catch { seen = '9999'; }
    const news = Boolean(forYou || (seen && newest && newest > seen));
    for (const el of header.querySelectorAll('.news-dot')) el.hidden = !news;
    for (const el of header.querySelectorAll('.count-dot')) {
      el.hidden = !waiting;
      el.textContent = waiting > 99 ? '99+' : String(waiting);
      el.setAttribute('aria-label', tn(waiting, '{n} waiting', '{n} waiting'));
    }
    account.querySelector('.acct-dot').hidden = !waiting && !news;
  }).catch(() => {});
}
