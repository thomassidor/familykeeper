// Entry point: loads data, hash router and header search (the rest of the header is header.js).
import { html, debounce } from './util.js';
import * as D from './data.js';
import { renderHome } from './views/home.js';
import { renderTree } from './views/tree.js';
import { renderPerson } from './views/person.js';
import { renderSearch, renderSurnames, renderSurname, renderPlaces, renderPlace } from './views/search.js';
import { renderResearch, bindFindingImages } from './views/research.js';
import { renderFullTree } from './views/fulltree.js';
import { renderTimeline } from './views/timeline.js';
import { renderCloud } from './views/cloud.js';
import { renderAlbums } from './views/albums.js';
import { renderMap } from './views/map.js';
import * as API from './api.js';
import * as Header from './header.js';
import { setLanguage, startLanguage, translatePage, language, chooseLanguage, LANGUAGES } from './i18n.js';

const app = document.getElementById('app');

// ---------- router ----------
function parseHash() {
  const h = decodeURI(location.hash.replace(/^#\/?/, ''));
  const [path, query = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  return { parts, params: new URLSearchParams(query) };
}

function route() {
  const { parts, params } = parseHash();
  const [view, arg] = parts;
  const full = ['tree', 'full-tree', 'timeline', 'cloud', 'map'].includes(view) || (view === 'admin' && arg !== 'photo');
  app.classList.toggle('wide', full);
  // a fixed, non-scrolling page only where the view scrolls inside itself (trees, the dating timeline)
  document.body.classList.toggle('tree-mode', full && !(view === 'admin' && arg !== 'dating'));
  Header.markCurrent(view);
  try {
    switch (view) {
      case undefined: case '': renderHome(app); break;
      case 'tree': renderTree(app, arg || D.startId()); document.title = `Tree · ${document.body.dataset.siteTitle}`; break;
      case 'person': renderPerson(app, arg); break;
      case 'search': renderSearch(app, params.get('q') || ''); break;
      case 'surnames': renderSurnames(app); break;
      case 'surname': renderSurname(app, arg); break;
      case 'places': renderPlaces(app); break;
      case 'book': import('./views/book.js').then((v) => v.renderBook(app, arg, params)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); }); break;
      case 'poster': import('./views/poster.js').then((v) => v.renderPoster(app, arg, params)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); }); break;
      case 'place': renderPlace(app, arg); break;
      case 'research': renderResearch(app); break;
      case 'full-tree': renderFullTree(app); document.title = `Full tree · ${document.body.dataset.siteTitle}`; break;
      case 'timeline': renderTimeline(app, params); document.title = `Timeline · ${document.body.dataset.siteTitle}`; break;
      case 'cloud': renderCloud(app); document.title = `Image cloud · ${document.body.dataset.siteTitle}`; break;
      case 'map': renderMap(app, params).catch((e) => { console.error(e); app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); }); document.title = `Map · ${document.body.dataset.siteTitle}`; break;
      case 'albums': renderAlbums(app, arg, parts[2], params); break;
      case 'todo': if (!API.canEdit()) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Contributors only</h1><p>The to-do list is for contributors and admins.</p></section>`); break; }
        import('./views/todo.js').then((v) => v.renderTodo(app)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); });
        document.title = `To do · ${document.body.dataset.siteTitle}`; break;
      case 'whats-new': import('./views/whats-new.js').then((v) => v.renderWhatsNew(app, params)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); });
        document.title = `What's new · ${document.body.dataset.siteTitle}`; break;
      case 'account': import('./views/account.js').then((v) => v.renderAccount(app)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); });
        document.title = `Your account · ${document.body.dataset.siteTitle}`; break;
      case 'relationship': import('./views/relationship.js').then((v) => v.renderRelationship(app, params)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); });
        document.title = `How are they related? · ${document.body.dataset.siteTitle}`; break;
      case 'faces': import('./views/faces.js').then((v) => v.renderFaces(app)).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); });
        document.title = `Who is this? · ${document.body.dataset.siteTitle}`; break;
      case 'photo': if (!API.canEdit()) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Contributors only</h1><p>Marking people in photos is for contributors and admins.</p></section>`); break; }
        import('./views/admin-photo.js').then((v) => v.renderAdminPhoto(app, arg, params, { admin: false })).catch((e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); });
        document.title = `Photo · ${document.body.dataset.siteTitle}`; break;
      case 'admin': renderAdmin(parts.slice(1), params).catch((e) => { console.error(e); app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.message || e}</pre></section>`); }); break;
      default: app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Page not found</h1><p><a href="#/">Go to the start page</a></p></section>`);
        document.title = `Page not found · ${document.body.dataset.siteTitle}`;
    }
  } catch (e) {
    console.error(e);
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Something went wrong</h1><pre>${e?.stack || e}</pre></section>`);
  }
  // move focus to the new page heading for screen-reader and keyboard users (not on first load)
  if (route.ran) {
    const h1 = app.querySelector('h1');
    if (h1) h1.focus({ preventScroll: true });
    if (!full) window.scrollTo(0, 0);
  }
  route.ran = true;
  closeSuggest();
  if (document.activeElement !== input) input.value = '';   // a search typed earlier does not follow you around
}

// ---------- admin pages (loaded only for admins) ----------
async function renderAdmin(rest, params) {
  if (!API.isAdmin()) {
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Admins only</h1><p>Sign in with an admin code to use this page.</p></section>`);
    return;
  }
  app.innerHTML = '<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span> Loading…</div>';
  const [page, key] = rest;
  if (page === 'photo' && key) {
    const { renderAdminPhoto } = await import('./views/admin-photo.js');
    await renderAdminPhoto(app, key, params);
    document.title = `Photo · Admin · ${document.body.dataset.siteTitle}`;
  } else if (page === 'research') {
    const { renderAdminResearch } = await import('./views/admin-research.js');
    await renderAdminResearch(app);
  } else if (page === 'users') {
    const { renderAdminUsers } = await import('./views/admin-users.js');
    await renderAdminUsers(app);
    document.title = `Users · Admin · ${document.body.dataset.siteTitle}`;
  } else if (page === 'log') {
    const { renderAdminLog } = await import('./views/admin-log.js');
    await renderAdminLog(app, params);
    document.title = `Change log · Admin · ${document.body.dataset.siteTitle}`;
  } else if (page === 'duplicates') {
    const { renderAdminDuplicates } = await import('./views/admin-duplicates.js');
    await renderAdminDuplicates(app, params);
    document.title = `Duplicates · Admin · ${document.body.dataset.siteTitle}`;
  } else if (page === 'places') {
    const { renderAdminPlaces } = await import('./views/admin-places.js');
    await renderAdminPlaces(app, params);
    document.title = `Places · Admin · ${document.body.dataset.siteTitle}`;
  } else if (page === 'data') {
    const { renderAdminData } = await import('./views/admin-data.js');
    await renderAdminData(app, params);
    document.title = `Data · Admin · ${document.body.dataset.siteTitle}`;
  } else if (!page) {
    const { renderAdminHome } = await import('./views/admin-home.js');
    renderAdminHome(app);
    document.title = `Admin · ${document.body.dataset.siteTitle}`;
  } else {
    const { renderAdminDating } = await import('./views/admin-dating.js');
    await renderAdminDating(app, params);
    document.title = `Photo dating · Admin · ${document.body.dataset.siteTitle}`;
  }
}

/** Reload what the server adds to the data (tags, dates) after an admin change. */
export async function refreshOverlay() {
  if (API.hasServer()) D.applyOverlay(await API.api('/api/overlay'));
}

/** Load the tree again after a person was added or changed, then show `hash` (or the current page). */
export async function reloadTree(hash = null) {
  await D.loadTree();
  if (API.hasServer()) D.applyOverlay(await API.api('/api/overlay'));
  footerMeta();
  if (hash && location.hash !== hash) location.hash = hash; else route();
}

/** "462 people · updated 20 Dec 2026": when a built site was made. Not the GEDCOM's export date:
 *  once the tree is edited on the site, that says nothing about how current it is. */
function footerMeta() {
  const at = D.meta()?.build?.builtAt;
  const d = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  document.getElementById('footer-meta').textContent = `${D.allPeople().length} people${d ? ` · updated ${d}` : ''}`;
}

// ---------- header search with suggestions (combobox) ----------
const form = document.getElementById('search-form');
const input = document.getElementById('search-q');
const list = document.getElementById('search-suggest');
let active = -1;

function closeSuggest() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; input.removeAttribute('aria-activedescendant'); }
function setActive(i) {
  const items = [...list.querySelectorAll('[role=option]')];
  if (!items.length) return;
  active = (i + items.length) % items.length;
  items.forEach((el, j) => el.setAttribute('aria-selected', String(j === active)));
  input.setAttribute('aria-activedescendant', items[active].id);
  items[active].scrollIntoView({ block: 'nearest' });
}
const suggest = debounce(() => {
  const q = input.value.trim();
  if (!q) { closeSuggest(); return; }
  const res = D.search(q, 8);
  const more = res.length === 8;
  list.innerHTML = String(html`${res.map((p, i) => {
    const ph = D.isPrivate(p) ? null : D.primaryPhoto(p);
    const why = D.searchHint(p, q);
    return html`<li role="option" id="sg-${i}" aria-selected="false" data-id="${p.id}">
    <img src="${ph ? D.thumbUrl(ph, 'sm') : D.silhouette(p)}" alt="" width="28" height="28" loading="lazy" decoding="async">
    <span class="sg-text"><span class="sg-name">${D.displayName(p)}</span>${why ? html`<span class="sg-why">${why}</span>` : ''}</span> <span class="sg-years">${D.lifeYears(p)}</span></li>`;
  })}
    ${more ? html`<li role="option" id="sg-all" aria-selected="false" data-all="1" class="sg-all">All results for “${q}”</li>` : ''}
    ${res.length ? '' : html`<li class="sg-empty" aria-disabled="true">No matches</li>`}`);
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  active = -1;
}, 80);

input.addEventListener('input', suggest);
input.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) suggest(); else setActive(active + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
  else if (e.key === 'Escape') { closeSuggest(); }
  else if (e.key === 'Enter' && active >= 0) {
    e.preventDefault();
    const el = list.querySelectorAll('[role=option]')[active];
    if (el) pick(el);
  }
});
list.addEventListener('mousedown', (e) => {
  const el = e.target.closest('[role=option]');
  if (!el) return;
  e.preventDefault();
  pick(el);
});
function pick(el) {
  if (el.dataset.all) location.hash = `#/search?q=${encodeURIComponent(input.value.trim())}`;
  else location.hash = `#/person/${encodeURIComponent(el.dataset.id)}`;
  input.value = '';
  closeSuggest();
}
input.addEventListener('blur', () => setTimeout(closeSuggest, 150));
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = input.value.trim();
  if (q) location.hash = `#/search?q=${encodeURIComponent(q)}`;
  closeSuggest();
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.activeElement?.isContentEditable) {
    e.preventDefault();
    if (Header.isPhone()) Header.openSearch(); else input.focus();
  }
});

// ---------- boot ----------
/** In the footer: the other language, for everyone (the static site too). */
function languageSwitch() {
  const other = language() === 'da' ? 'en' : 'da';
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'linkish lang-switch'; b.lang = other;
  b.textContent = LANGUAGES[other];
  b.addEventListener('click', () => { chooseLanguage(other); location.reload(); });
  document.querySelector('.site-footer p')?.append(' · ', b);
}

(async () => {
  const withServer = await API.connect();
  if (withServer && !API.currentRole()) { location.href = '/login.html'; return; }
  D.setLiveThumbs(withServer && API.isLive());
  D.setLive(withServer && API.isLive());
  try {
    await D.loadTree();
    await setLanguage(startLanguage(D.site().locale));
    translatePage();
    languageSwitch();
    if (withServer) D.applyOverlay(await API.api('/api/overlay'));
  } catch (e) {
    console.error(e);
    app.innerHTML = String(html`<section class="panel"><h1>Could not load the family tree</h1>
      <p>The data file <code>data/tree.json</code> could not be loaded (${e?.message || e}).</p>
      <p>If you opened <code>index.html</code> directly from disk, start the preview server instead: <code>node scripts/serve.mjs</code>.</p></section>`);
    return;
  }
  const root = D.person(D.rootId());
  document.body.dataset.siteTitle = D.site().title || `${D.surname(root) || 'Family'} family tree`;
  document.title = document.body.dataset.siteTitle;
  Header.setTitle(document.body.dataset.siteTitle);
  const mode = D.buildMode();
  if (mode === 'dev') {   // the live site and the private build are the normal site: no banner
    Header.showBuildBadge('Dev preview', 'Dev preview: unfiltered data');
  } else Header.hideBuildBadge();
  footerMeta();
  document.getElementById('footer-source').textContent = ' · Built with familykeeper';
  bindFindingImages(app);
  if (withServer) { Header.initAccount(); Header.addNavLink('#/whats-new', "What's new"); Header.addNavLink('#/faces', 'Who is this?'); if (API.canEdit()) Header.addNavLink('#/todo', 'To do'); D.setMe(API.whoAmI().person); }
  addEventListener('hashchange', route);
  route();
})();
