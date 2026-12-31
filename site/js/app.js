// Entry point: loads data, hash router and header search (the rest of the header is header.js).
// Each page's view is loaded the first time it opens; the page start fetches everything at once.
import { html, th, t, tn, debounce, fold } from './util.js';
import * as D from './data.js';
import { showName } from './site-name.js';
import * as API from './api.js';
import { searchTexts } from './textsearch.js';
import * as Header from './header.js';
import { countPage } from './pagecount.js';
import { setLanguage, startLanguage, chosenLanguage, loadAdminTexts, translatePage, language, chooseLanguage, LANGUAGES, dateLocale } from './i18n.js';

const app = document.getElementById('app');
/** A page that could not be shown. */
const failed = (e) => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Something went wrong')}</h1><pre>${e?.message || e}</pre></section>`); };
const titled = (what) => { document.title = `${what} · ${document.body.dataset.siteTitle}`; };
const loading = () => { app.innerHTML = String(html`<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span> ${t('Loading…')}</div>`); };

// ---------- views, loaded when their page first opens ----------
// admin: the page needs the admin pages' texts (i18n/da-admin.js)
// a view, and the files only it needs: fetched side by side, not one after the other
const withFiles = (view, ...files) => { for (const f of files) f.catch(() => {}); return view; };   // when one fails, so does the view
const VIEWS = {
  home: { load: () => import('./views/home.js') },
  tree: { load: () => import('./views/tree.js') },
  person: { load: () => import('./views/person.js') },
  search: { load: () => import('./views/search.js') },
  research: { load: () => import('./views/research.js') },
  fulltree: { load: () => withFiles(import('./views/fulltree.js'), import('./tiles.js')) },
  timeline: { load: () => withFiles(import('./views/timeline.js'), import('./lanes.js')) },
  cloud: { load: () => withFiles(import('./views/cloud.js'), import('./tiles.js'), import('./separate.js')) },
  photos: { load: () => import('./views/photos.js') },
  map: { load: () => import('./views/map.js') },
  events: { load: () => import('./views/events.js') },
  book: { load: () => import('./views/book.js') },
  poster: { load: () => import('./views/poster.js') },
  todo: { load: () => import('./views/todo.js') },
  review: { load: () => import('./views/review.js'), admin: true },
  suggestedTree: { load: () => withFiles(import('./views/suggested-tree.js'), import('./views/fulltree.js'), import('./views/admin-research-queue.js')), admin: true },
  likely: { load: () => import('./views/likely.js'), admin: true },
  whatsNew: { load: () => import('./views/whats-new.js') },
  changelog: { load: () => import('./views/changelog.js') },
  account: { load: () => import('./views/account.js') },
  myChanges: { load: () => import('./views/my-changes.js'), admin: true },
  relationship: { load: () => import('./views/relationship.js') },
  faces: { load: () => import('./views/faces.js') },
  photo: { load: () => import('./views/photo.js') },
  markPhoto: { load: () => import('./views/admin-photo.js'), admin: true },
};
const loaded = new Map();   // view -> its module, once it and its texts are in
async function loadView(key) {
  const [mod] = await Promise.all([VIEWS[key].load(), VIEWS[key].admin ? loadAdminTexts() : null]);
  loaded.set(key, mod);
  return mod;
}

// ---------- router ----------
function parseHash() {
  const h = decodeURI(location.hash.replace(/^#\/?/, ''));
  const [path, query = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  return { parts, params: new URLSearchParams(query) };
}

const notice = (title, text) => () => { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${title}</h1><p>${text}</p></section>`); };

/** A link with someone's setup code (Admin → Users), opened in a browser where somebody is signed in already. */
function codeLink(code) {
  app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Someone is signed in here')}</h1>
    <p>${th('You are signed in as {name}. This link lets somebody new choose their password: sign out to use it here, or open it on their own phone or computer.', { name: html`<strong>${API.whoAmI().name}</strong>` })}</p>
    <p><button type="button" class="btn btn-primary" data-use>${t('Sign out and use the link')}</button> <a class="btn" href="#/">${t('Go to the start page')}</a></p></section>`);
  app.querySelector('[data-use]').addEventListener('click', async () => {
    await fetch(API.at('/api/logout'), { method: 'POST', credentials: 'same-origin' });
    location.href = `${API.at('/login.html')}#code=${encodeURIComponent(code)}`;
  });
}

/** What a page is: { view } to load, then draw(module) (may return a promise); title, when it sets none itself. */
function page({ parts, params }) {
  const [view, arg] = parts;
  if (/^code=[\w-]+$/.test(view || '')) return { draw: () => codeLink(view.slice(5)), title: t('Someone is signed in here') };
  switch (view) {
    case undefined: case '': return { view: 'home', draw: (v) => v.renderHome(app) };
    case 'tree': return { view: 'tree', draw: (v) => v.renderTree(app, arg || D.startId()), title: t('Tree') };
    case 'person': return { view: 'person', draw: (v) => v.renderPerson(app, arg) };
    case 'search': return { view: 'search', draw: (v) => v.renderSearch(app, params.get('q') || '') };
    case 'surnames': return { view: 'search', draw: (v) => v.renderSurnames(app) };
    case 'surname': return { view: 'search', draw: (v) => v.renderSurname(app, arg) };
    case 'places': return { view: 'search', draw: (v) => v.renderPlaces(app) };
    case 'place': return { view: 'search', draw: (v) => v.renderPlace(app, arg) };
    case 'book': return { view: 'book', draw: (v) => v.renderBook(app, arg, params) };
    case 'poster': return { view: 'poster', draw: (v) => v.renderPoster(app, arg, params) };
    case 'research': return { view: 'research', draw: (v) => v.renderResearch(app, arg, params) };
    case 'full-tree': return { view: 'fulltree', draw: (v) => v.renderFullTree(app), title: t('Full tree') };
    case 'timeline': return { view: 'timeline', draw: (v) => v.renderTimeline(app, params), title: t('Timeline') };
    case 'cloud': return { view: 'cloud', draw: (v) => v.renderCloud(app), title: t('Image cloud') };
    case 'map': return { view: 'map', draw: (v) => v.renderMap(app, params), title: t('Map') };
    case 'events': return API.hasServer() ? { view: 'events', draw: (v) => v.renderEvents(app, arg), title: t('World events') } : { draw: notice(t('Page not found'), html`<a href="#/">${t('Go to the start page')}</a>`), title: t('Page not found') };
    case 'photos': return { view: 'photos', draw: (v) => v.renderPhotos(app, params) };
    case 'todo': return API.helps() ? { view: 'todo', draw: (v) => v.renderTodo(app), title: t('To do') }
      : { draw: notice(t('Contributors only'), t('The to-do list is for contributors and admins.')) };
    case 'review': return API.helps() || ['review', 'research', 'tree'].some(API.may) ? { view: 'review', draw: (v) => v.renderReview(app, params, arg), title: t('To review') }
      : { draw: notice(t('To review'), t('An admin can let you review what the research found.')) };
    case 'suggested-tree': return ['review', 'research'].some(API.may) ? { view: 'suggestedTree', draw: (v) => v.renderSuggestedTree(app, params), title: t('Tree with suggestions') }
      : { draw: notice(t('Tree with suggestions'), t('An admin can let you review what the research found.')) };
    case 'likely': return API.may('research') ? { view: 'likely', draw: (v) => v.renderLikely(app, params), title: t('Likely in the censuses') }
      : { draw: notice(t('Likely in the censuses'), t('This page is for those who run the research.')) };
    case 'whats-new': return { view: 'whatsNew', draw: (v) => v.renderWhatsNew(app, params), title: t("What's new") };
    case 'changelog': return { view: 'changelog', draw: (v) => v.renderChangelog(app), title: t('Changes to the site') };
    case 'my-changes': return { view: 'myChanges', draw: (v) => v.renderMyChanges(app), title: t('Your changes') };
    case 'account': return { view: 'account', draw: (v) => v.renderAccount(app), title: t('Your account') };
    case 'relationship': return { view: 'relationship', draw: (v) => v.renderRelationship(app, params), title: t('How are they related?') };
    case 'faces': return { view: 'faces', draw: (v) => v.renderFaces(app), title: t('Who is this?') };
    case 'photo': if (parts[2] !== 'who') return { view: 'photo', draw: (v) => v.renderPhoto(app, arg), title: t('Photo') };
      return API.helps() ? { view: 'markPhoto', draw: (v) => v.renderAdminPhoto(app, arg, { admin: false }), title: t('Photo') }
      : { draw: notice(t('Contributors only'), t('Marking people in photos is for contributors and admins.')) };
    case 'admin': return { draw: () => renderAdmin(parts.slice(1), params) };
    default: return { draw: notice(t('Page not found'), html`<a href="#/">${t('Go to the start page')}</a>`), title: t('Page not found') };
  }
}

let shown = 0;   // goes up with each page: a view that arrives after the reader moved on is not drawn
/** An old album address (#/albums/<set>/<album>?q=…&who=…): the Photos page with that album chosen. */
function photosAddress({ parts: [, set, album], params }) {
  const qs = new URLSearchParams();
  for (const k of ['q', 'who']) if (params.get(k)) qs.set(k, params.get(k));
  if (set) qs.set('src', album ? `${set}/${album}` : set);
  return `#/photos${qs.size ? `?${qs}` : ''}`;
}

function route() {
  let where = parseHash();
  if (where.parts[0] === 'albums') { history.replaceState(null, '', photosAddress(where)); where = parseHash(); }
  const [view, arg] = where.parts;
  const full = ['tree', 'full-tree', 'suggested-tree', 'timeline', 'cloud', 'map'].includes(view) || (view === 'review' && arg === 'photos') || (view === 'admin' && arg !== 'photo' && arg !== 'connect' && arg !== 'dating');
  app.classList.toggle('wide', full);
  // a fixed, non-scrolling page only where the view scrolls inside itself (trees, the dating timeline)
  document.body.classList.toggle('tree-mode', full && view !== 'admin');
  Header.markCurrent(view, arg);
  countPage(view, { on: API.whoAmI().countPages });
  const seq = ++shown;
  closeSuggest();
  if (document.activeElement !== input) input.value = '';   // a search typed earlier does not follow you around
  // the views drawn from people have nothing to draw in an empty tree: point to the start page
  if (['tree', 'full-tree', 'suggested-tree', 'timeline', 'cloud', 'map'].includes(view) && !D.allPeople().length) {
    app.classList.remove('wide'); document.body.classList.remove('tree-mode');
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Nobody in the tree yet')}</h1>
      <p>${th('This page shows the people in the tree. Start on the {home} by adding the first person.', { home: html`<a href="#/">${t('start page')}</a>` })}</p></section>`);
    titled(t('Nobody in the tree yet'));
    return;
  }
  const pg = page(where);
  if (!pg.view || loaded.has(pg.view)) { draw(pg, loaded.get(pg.view), full); return; }
  const slow = setTimeout(() => { if (seq === shown) loading(); }, 150);   // no spinner flash for a quick load
  loadView(pg.view).then((v) => { if (seq === shown) draw(pg, v, full); },
    (e) => { if (seq === shown) { console.error(e); failed(e); } }).finally(() => clearTimeout(slow));
}

function draw(pg, v, full) {
  const at = window.scrollY;
  try {
    const done = pg.draw(v);
    if (done instanceof Promise) done.catch((e) => { console.error(e); failed(e); });
    if (pg.title) titled(pg.title);
  } catch (e) {
    console.error(e);
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Something went wrong')}</h1><pre>${e?.stack || e}</pre></section>`);
  }
  // move focus to the new page heading for screen-reader and keyboard users (not on first load); the same page
  // drawn again, after a change made on it, stays where it was
  if (draw.ran != null) {
    const h1 = app.querySelector('h1');
    if (h1) h1.focus({ preventScroll: true });
    if (!full) window.scrollTo(0, draw.ran === location.hash ? at : 0);
  }
  draw.ran = location.hash;
}

// ---------- admin pages (loaded only for who may see them) ----------
async function renderAdmin(rest, params) {
  // a contributor may have been given some of these pages
  const right = !rest[0] ? null : rest[0] === 'photo' && API.may('review') ? 'review' : ['photo', 'duplicates', 'places', 'dating'].includes(rest[0]) ? 'tree' : rest[0] === 'research' ? 'research' : 'admin';
  if (!(API.isAdmin() || (right ? API.may(right) : API.may('tree') || API.may('research')))) {
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Admins only')}</h1><p>${t('Sign in with an admin code to use this page.')}</p></section>`);
    return;
  }
  loading();
  await loadAdminTexts();
  const [page, key] = rest;
  if (page === 'photo' && key) {
    const { renderAdminPhoto } = await import('./views/admin-photo.js');
    await renderAdminPhoto(app, key);
    titled(`${t('Photo')} · ${t('Admin')}`);
  } else if (page === 'research') {
    const { renderAdminResearch } = await import('./views/admin-research.js');
    await renderAdminResearch(app, key);
  } else if (page === 'connect' && key) {
    const { renderAdminConnect } = await import('./views/admin-connect.js');
    await renderAdminConnect(app, key);
    titled(`${t('Connect an app')} · ${t('Admin')}`);
  } else if (page === 'users') {
    const { renderAdminUsers } = await import('./views/admin-users.js');
    await renderAdminUsers(app);
    titled(`${t('Users')} · ${t('Admin')}`);
  } else if (page === 'log') {
    const { renderAdminLog } = await import('./views/admin-log.js');
    await renderAdminLog(app, params);
    titled(`${t('Change log')} · ${t('Admin')}`);
  } else if (page === 'duplicates') {
    const { renderAdminDuplicates } = await import('./views/admin-duplicates.js');
    await renderAdminDuplicates(app, params);
    titled(`${t('Duplicates')} · ${t('Admin')}`);
  } else if (page === 'places') {
    const { renderAdminPlaces } = await import('./views/admin-places.js');
    await renderAdminPlaces(app, params);
    titled(`${t('Places')} · ${t('Admin')}`);
  } else if (page === 'settings') {
    const { renderAdminSettings } = await import('./views/admin-settings.js');
    await renderAdminSettings(app);
    titled(`${t('Settings')} · ${t('Admin')}`);
  } else if (page === 'data') {
    const { renderAdminData } = await import('./views/admin-data.js');
    await renderAdminData(app, params);
    titled(`${t('Data')} · ${t('Admin')}`);
  } else if (!page) {
    const { renderAdminHome } = await import('./views/admin-home.js');
    renderAdminHome(app);
    titled(t('Admin'));
  } else location.replace('#/admin');   // a page that is gone, such as Photo dating: it is on the overview
}

/** Load the tree again with its translations and what the server adds, and leave the page as it is. */
export async function reloadData() {
  const [, overlay] = await Promise.all([D.loadTree().then(() => D.loadTexts()), API.hasServer() ? API.api('/api/overlay') : null]);
  if (overlay) D.applyOverlay(overlay);
}

/** Load the tree again after a person was added or changed, then show `hash` (or the current page). */
export async function reloadTree(hash = null) {
  await reloadData();
  footerMeta();
  if (hash && location.hash !== hash) location.hash = hash; else route();
}

/** "462 people · updated 20 Dec 2026": when a built site was made. Not the GEDCOM's export date:
 *  once the tree is edited on the site, that says nothing about how current it is. */
function footerMeta() {
  const at = D.meta()?.build?.builtAt;
  const d = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  const n = D.allPeople().length;
  document.getElementById('footer-meta').textContent = d ? tn(n, '{n} person · updated {date}', '{n} people · updated {date}', { date: d }) : tn(n, '{n} person', '{n} people');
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
/** The site's pages whose name has a word that starts with what was typed ("ma" finds Map), at most three. */
function matchingPages(q) {
  const words = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const typed = words(q).join(' ');
  if (!typed) return [];
  return Header.pages().filter((pg) => {
    const ws = words(pg.label);
    return ws.some((w, i) => ws.slice(i).join(' ').startsWith(typed));
  }).slice(0, 3);
}
const suggest = debounce(() => {
  const q = input.value.trim();
  if (!q) { closeSuggest(); return; }
  // names first; places and occupations fill up what names leave
  const named = D.search(q, 8);
  const res = (named.length < 8 ? D.searchAll(q, 9) : named.map((p) => ({ p })));
  const more = res.length >= 8;
  res.splice(8);
  // captions, stories and findings with these words: one line that opens the search page
  const texts = q.length >= 3 ? searchTexts(q) : { photos: [], stories: [], findings: [] };
  const inTexts = texts.photos.length + texts.stories.length + texts.findings.length;
  const found = matchingPages(q);
  list.innerHTML = String(html`${found.length ? html`<li class="sg-group" role="presentation">${t('Pages')}</li>
    ${found.map((pg, i) => html`<li role="option" id="sg-page-${i}" aria-selected="false" data-href="${pg.href}">
      <span class="sg-text"><span class="sg-page">${pg.label}</span><span class="sg-why">${pg.room}</span></span></li>`)}
    ${res.length ? html`<li class="sg-group" role="presentation">${t('People')}</li>` : ''}` : ''}
    ${res.map(({ p, hint }, i) => {
    const ph = D.isPrivate(p) ? null : D.primaryPhoto(p);
    const why = hint ?? D.searchHint(p, q);
    return html`<li role="option" id="sg-${i}" aria-selected="false" data-id="${p.id}">
    <img src="${ph ? D.portraitUrl(p, ph, 'sm') : D.silhouette(p)}" alt="" width="28" height="28" loading="lazy" decoding="async">
    <span class="sg-text"><span class="sg-name">${D.displayName(p)}</span>${why ? html`<span class="sg-why">${why}</span>` : ''}</span> <span class="sg-years">${D.lifeYears(p)}</span></li>`;
  })}
    ${more || inTexts ? html`<li role="option" id="sg-all" aria-selected="false" data-all="1" class="sg-all">${inTexts ? t('All results, {n} of them in photos, stories and findings', { n: inTexts }) : t('All results for “{q}”', { q })}</li>` : ''}
    ${res.length || found.length || inTexts ? '' : html`<li class="sg-empty" aria-disabled="true">${t('No matches')}</li>`}`);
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
  if (el.dataset.href) location.hash = el.dataset.href;
  else if (el.dataset.all) location.hash = `#/search?q=${encodeURIComponent(input.value.trim())}`;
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
    if (Header.isFolded()) Header.openSearch(); else input.focus();
  }
});

// ---------- boot ----------
/** In the footer: the other language, for everyone (the static site too). */
function languageSwitch() {
  const other = language() === 'da' ? 'en' : 'da';
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'linkish lang-switch'; b.lang = other;
  b.textContent = LANGUAGES[other];
  b.addEventListener('click', async () => {
    chooseLanguage(other);
    if (API.hasServer() && !API.isGuest()) await API.api('/api/me/account', { method: 'PUT', body: { language: other } }).catch(() => {});
    location.reload();
  });
  document.querySelector('.site-footer p')?.append(' · ', b);
}

(async () => {
  // what the first page needs, all started at once: who we are, the tree and the site's settings, what
  // the server adds to the photos, the language (as soon as it is known) and the first page's view
  const connected = API.connect();
  const siteLoaded = D.loadSite();
  const treeLoaded = D.loadTree({ site: siteLoaded });
  treeLoaded.catch(() => {});   // awaited below, unless the page goes to sign-in first
  const overlay = API.early('/api/overlay');   // only read when there is a server (a built site has none)
  const languageSet = (LANGUAGES[chosenLanguage()] ? Promise.resolve() : siteLoaded).then(() => setLanguage(startLanguage(D.site().locale)));
  languageSet.catch(() => {});
  let textsLoaded = languageSet.then(() => D.loadTexts());
  textsLoaded.catch(() => {});
  const first = page(parseHash());
  if (first.view) VIEWS[first.view].load().catch(() => {});   // its errors show when the page is drawn
  const withServer = await connected;
  if (withServer && !API.currentRole()) { location.href = API.at('/login.html'); return; }
  // the account's language comes before this browser's; one chosen here before accounts had any goes onto it
  if (withServer && !API.isGuest()) {
    const own = API.whoAmI().language, here = chosenLanguage();
    if (own && own !== here) {
      chooseLanguage(own);
      await languageSet;
      if (own !== language()) {
        if (chosenLanguage() === own) { location.reload(); return; }
        await textsLoaded; await setLanguage(own); textsLoaded = D.loadTexts();   // a browser that keeps nothing
      }
    }
    else if (!own && LANGUAGES[here]) API.api('/api/me/account', { method: 'PUT', body: { language: here } }).catch(() => {});
  }
  D.setLiveThumbs(withServer && API.isLive());
  D.setLive(withServer && API.isLive());
  try {
    const [, , ov] = await Promise.all([treeLoaded, languageSet, withServer ? overlay() : null, textsLoaded]);
    translatePage();
    languageSwitch();
    if (withServer) D.applyOverlay(ov);
  } catch (e) {
    console.error(e);
    app.innerHTML = String(html`<section class="panel"><h1>${t('Could not load the family tree')}</h1>
      <p>${th('The data file {file} could not be loaded ({error}).', { file: html`<code>data/tree.json</code>`, error: e?.message || e })}</p>
      <p>${th('If you opened {file} directly from disk, start the server instead: {command}.', { file: html`<code>index.html</code>`, command: html`<code>familykeeper serve</code>` })}</p></section>`);
    return;
  }
  showName();
  document.title = document.body.dataset.siteTitle;
  const mode = D.buildMode();
  if (mode === 'dev') {   // the live site and the private build are the normal site: no banner
    Header.showBuildBadge(t('Dev preview'), t('Dev preview: unfiltered data'));
  } else if (API.isGuest()) {
    Header.showBuildBadge(t('Demo'), t('A made-up family. Look around: nothing can be changed.'));
  } else Header.hideBuildBadge();
  footerMeta();
  document.getElementById('footer-source').textContent = ` · ${t('Built with familykeeper')}`;
  if (withServer) { Header.initAccount(); Header.showLivePages({ canEdit: API.helps(), isAdmin: API.isAdmin(), tree: API.may('tree'), research: API.may('research'), review: API.helps() || ['review', 'research', 'tree'].some(API.may), findings: ['review', 'research'].some(API.may) }); D.setMe(API.whoAmI().person); }
  addEventListener('hashchange', route);
  route();
  // pictures in research findings open in the lightbox, on any page that shows them
  VIEWS.research.load().then((v) => v.bindFindingImages(app)).catch((e) => console.error(e));
})();
