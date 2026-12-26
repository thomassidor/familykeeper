// Overview / start page.
import { html, th, t, tidy, plural, fixMojibake, placeName } from '../util.js';
import { language, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { personCard, photoDate, isEstimate } from './person.js';
import { pickPhotos, textOf } from '../photo-picks.js';
import { comingUp, onThisDay } from '../days.js';
import { familyFacts, pickFact } from '../facts.js';
import { confidenceBadge } from './research.js';
import { siteName } from '../site-name.js';
import { placeIndex, placeTitle, isVague } from '../map/routes.js';
import * as API from '../api.js';
import { lifeBrief } from '../brief.js';
import { newsLine, forYou } from './whats-new.js';

const DAY_FMT = { weekday: 'long', day: 'numeric', month: 'long' };
const names = (ids) => ids.map((id) => D.person(id)).filter(Boolean);
const link = (p) => html`<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a>`;
const both = (ids) => { const ps = names(ids); return html`${ps.map((p, i) => html`${i ? ` ${t('and')} ` : ''}${link(p)}`)}`; };
/** "50th" (in Danish "50."). */
const ordinalYears = (n) => (language() === 'da' ? `${n}.` : `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`);

/** Birthdays and anniversaries in the next two weeks, and what happened on this day. */
function daysSection() {
  const tree = D.treeDoc();
  const soon = comingUp(tree, { days: 14 });
  const past = onThisDay(tree);
  if (!soon.length && !past.length) return '';
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const when = (on) => (on === today ? t('Today') : new Date(`${on}T12:00`).toLocaleDateString(dateLocale(), DAY_FMT));
  return html`<div class="two-col days">
    ${soon.length ? html`<section class="panel" aria-labelledby="h-soon"><h2 id="h-soon">${t('Coming up')}</h2><ul class="days-list">
      ${soon.map((x) => html`<li><span class="days-when">${when(x.on)}</span>
        <span>${x.kind === 'birthday' ? th('{name} turns {years}', { name: link(D.person(x.people[0])), years: x.years }) : th('{names}: {nth} wedding anniversary', { names: both(x.people), nth: ordinalYears(x.years) })}</span></li>`)}</ul>
      ${API.hasServer() && API.whoAmI().userId ? html`<p class="small"><a href="#/account">${t('Put birthdays in your calendar')}</a></p>` : ''}</section>` : ''}
    ${past.length ? html`<section class="panel" aria-labelledby="h-otd"><h2 id="h-otd">${t('On this day')}</h2><ul class="days-list">
      ${past.slice(0, 8).map((x) => html`<li><span class="days-when">${x.year}</span>
        <span>${x.kind === 'birth' ? th('{name} was born', { name: link(D.person(x.people[0])) }) : x.kind === 'death' ? th('{name} died', { name: link(D.person(x.people[0])) }) : th('{names} married', { names: both(x.people) })}${x.place ? html` <span class="muted">${t('in {place}', { place: tidy(x.place.split(',')[0]) })}</span>` : ''}</span></li>`)}</ul>
      ${past.length > 8 ? html`<p class="muted small">${t('And {n} more.', { n: past.length - 8 })}</p>` : ''}</section>` : ''}
  </div>`;
}

/** The person of the day: someone who has died, with a picture or a story, another one each day and the same for everybody. */
function meetSection(people) {
  const some = people.filter((p) => D.isDeceased(p) && (D.photos(p).length || p.about) && (p.about || lifeBrief(p).length)).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (some.length < 5) return '';
  const now = new Date();
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 864e5);
  // a step with no factor in common with most lengths, so neighbours in the list do not follow each other
  const p = some[(day * 7919) % some.length];
  const m = D.primaryPhoto(p);
  const about = typeof p.about === 'string' ? p.about : Array.isArray(p.about) ? p.about.join('\n') : '';
  const text = about.trim().split(/\n/)[0] || lifeBrief(p).join(' ');
  return html`<section class="panel meet" aria-labelledby="h-meet"><h2 id="h-meet">${t('Someone to meet today')}</h2>
    <a class="meet-card" href="#/person/${encodeURIComponent(p.id)}">${m ? html`<img src="${D.portraitUrl(p, m)}" alt="" width="120" height="150" decoding="async">` : ''}
      <span><strong>${D.displayName(p)}</strong> <span class="muted">${D.lifeYears(p)}</span><span class="meet-text">${text.length > 260 ? `${text.slice(0, 260).replace(/\s+\S*$/, '')}…` : text}</span></span></a></section>`;
}

/** A fact (facts.js) in words; the names in it are links. */
function factText(f) {
  const [a, b] = names(f.people);
  switch (f.kind) {
    case 'told': return f.text;
    case 'age': return f.most ? th('{name} lived to be {n}. Nobody else in the tree got as old.', { name: link(a), n: f.n }) : th('{name} lived to be {n}.', { name: link(a), n: f.n });
    case 'marriage': return f.most ? th('{names} were married for {n} years, longer than anybody else in the tree.', { names: both(f.people), n: f.n }) : th('{names} were married for {n} years.', { names: both(f.people), n: f.n });
    case 'children': return f.most ? th('{names} had {n} children, more than anybody else in the tree.', { names: both(f.people), n: f.n }) : th('{names} had {n} children.', { names: both(f.people), n: f.n });
    case 'grandchildren': return f.most ? th('{name} lived to see {n} grandchildren born, more than anybody else in the tree.', { name: link(a), n: f.n }) : th('{name} lived to see {n} grandchildren born.', { name: link(a), n: f.n });
    case 'twins': return th('{names} were born as twins in {year}.', { names: both(f.people), year: f.year });
    case 'birthday': return th('{parent} and {child}, parent and child, were born on the same day of the year: {date}.', { parent: link(a), child: link(b), date: new Date(2000, f.month - 1, f.day, 12).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long' }) });
    case 'late': return th('{name} was {n} when {child} was born.', { name: link(a), n: f.n, child: link(b) });
    default: return t('{n} people in the tree have {name} as their first name.', { n: f.n, name: f.name });
  }
}

const SEEN = 'home.facts';
/** "Did you know?": one fact about the family, another one each time the page is opened. */
function showFact(box) {
  const facts = familyFacts(D.treeDoc());
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(SEEN)) || []; } catch { /* private mode, or not a list */ }
  const f = pickFact(facts, Array.isArray(seen) ? seen : []);
  if (!f) { box.remove(); return; }
  // when all have been shown it starts over, but not with the one shown last
  const known = new Set(facts.map((x) => x.id)), was = seen.filter((id) => known.has(id) && id !== f.id);
  try { localStorage.setItem(SEEN, JSON.stringify(was.length + 1 >= facts.length ? [f.id] : [...was, f.id])); } catch { /* shown all the same */ }
  const p = D.person(f.people[0]), m = p && D.primaryPhoto(p);
  box.querySelector('.fact-now').innerHTML = String(html`${m ? html`<img src="${D.portraitUrl(p, m)}" alt="" width="64" height="80" decoding="async">` : ''}
    <div><p class="fact-text">${factText(f)}</p>
      ${f.kind === 'told' ? html`<p class="fact-by">${confidenceBadge(f.confidence)} ${link(p)} · <button type="button" class="btn-link" data-fact-source="${f.finding}">${t('Where it comes from')}</button></p>` : ''}</div>`);
  box.querySelector('[data-fact-next]').hidden = facts.length < 2;
  box.hidden = false;
}

function factSection(app) {
  const box = app.querySelector('.home-fact');
  showFact(box);
  box.addEventListener('click', async (e) => {
    if (e.target.closest('[data-fact-next]')) { showFact(box); return; }
    const by = e.target.closest('[data-fact-source]');
    if (by) (await import('./finding.js')).openFinding(by.dataset.factSource, by);
  });
}

const PICKS = 4;
/** A few photos at random, each with what is written about it or who is in it; others at a press. */
function photoSection(app) {
  const box = app.querySelector('.home-photos'), ul = box.querySelector('ul');
  const all = D.allPhotos().map((ph) => ({ ...ph, caption: ph.m.caption || ph.m.title,
    people: [...new Set([...(ph.m.tagged || []), ...ph.on])].map((id) => D.person(id)).filter((p) => p && !D.isPrivate(p)).map((p) => ({ id: p.id, name: D.displayName(p), given: p.name?.given, p })) }));
  const draw = () => {
    ul.innerHTML = String(html`${pickPhotos(all, PICKS).map((x) => {
      const d = photoDate(x.m, x.people[0]?.p), { text, names, year, place } = textOf({ ...x, year: d?.year, place: x.m.location });
      const who = new Intl.ListFormat(dateLocale()).format(names.length > 3 ? [...names.slice(0, 3), t('{n} more', { n: names.length - 3 })] : names);
      const under = [text ? who : '', year ? (isEstimate(d) ? t('about {year}', { year }) : year) : '', place ? placeName(place) : ''].filter(Boolean).join(' · ');
      return html`<li><a href="${D.photoHref(x.key)}"><img src="${D.thumbUrl(x.m, 'md')}" alt="" loading="lazy" decoding="async"><span class="pk-text">${text || who}</span>${under ? html`<span class="pk-under muted">${under}</span>` : ''}</a></li>`;
    })}`);
    box.hidden = !ul.children.length;
  };
  draw();
  box.querySelector('[data-photos-next]').hidden = all.length <= PICKS;
  box.querySelector('[data-photos-next]').addEventListener('click', draw);
}

/** The newest things on the site (views/whats-new.js), filled in when the server has answered. */
async function fillNews(box) {
  let items = [];
  try { ({ items } = await API.api(`/api/whats-new?days=60&lang=${language()}`)); } catch { /* the page does without */ }
  if (!box.isConnected) return;
  const list = items.filter((x) => !['tidied', 'changed'].includes(x.kind)).slice(0, 5);
  if (!list.length) { box.remove(); return; }
  box.innerHTML = String(html`<h2 id="h-news">${t("What's new")}</h2>
    <ul class="wn-list">${list.map((x) => html`<li>${newsLine(x)}</li>`)}</ul>
    <p><a href="#/whats-new">${t('Everything new →')}</a></p>`);
}

const barsHtml = (top) => html`${top.map(([name, n]) => html`<li><span class="bar-label">${name}</span><span class="bar" style="--w:${Math.round((n / top[0][1]) * 100)}%"></span><span class="bar-n">${n}</span></li>`)}`;

// data/places.json, read once per load of the tree (D.version()), not on every visit to the start page
let located = null;   // { version, locate: Promise<locate | null> }
function placeLocator() {
  if (located?.version !== D.version()) {
    located = { version: D.version(), locate: (async () => {
      try {
        const r = await fetch(`${D.DATA_BASE}places.json`, { cache: 'no-cache' });
        if (!r.ok) return null;
        return placeIndex(await r.json(), (s) => fixMojibake(String(s ?? '')).toLowerCase().replace(/\s+/g, ' ').trim());
      } catch { return null; }
    })() };
  }
  return located.locate;
}

/**
 * "Where they were born", counted again by where the places are (data/places.json, Admin → Places on the map):
 * a hospital counts for its town, and one town written several ways counts once.
 */
async function birthPlacesByLocation(list, people) {
  const locate = await placeLocator();
  if (!locate) return;
  const groups = new Map();
  for (const p of people) {
    const pl = D.birthEvent(p)?.placeLabel || D.birthEvent(p)?.place;
    if (!pl) continue;
    const loc = locate(pl);
    const key = loc && !isVague(loc) ? loc.id : `name:${tidy(pl.split(',')[0].trim())}`;
    const g = groups.get(key) || groups.set(key, { loc: loc && !isVague(loc) ? loc : null, names: new Set(), n: 0 }).get(key);
    g.names.add(pl); g.n++;
  }
  const top = [...groups.values()].sort((a, b) => b.n - a.n).slice(0, 12)
    .map((g) => [g.loc ? placeTitle(g.loc, g.names) : tidy([...g.names][0].split(',')[0].trim()), g.n]);
  if (top.length && list.isConnected) list.innerHTML = String(barsHtml(top));
}

/** What is left to set up (views/setup-list.js), for the admins of a new site until they hide it. */
function setupList(app) {
  if (!API.whoAmI().setupOpen) return;
  const box = document.createElement('div');
  app.querySelector('.hero, .empty-start').after(box);
  import('./setup-list.js').then((v) => v.renderSetupList(box)).catch((e) => console.error(e));
}

/** A tree with nobody in it yet: the first person, or a GEDCOM, starts it. */
function renderEmpty(app) {
  const canAdd = API.hasServer() && API.canEdit();
  app.innerHTML = String(html`<section class="panel empty-start">
    <p class="eyebrow">${t('Family history')}</p>
    <h1 tabindex="-1">${D.site().title || t('Family tree')}</h1>
    <p class="lede">${t('The tree is empty. It grows from one person: add yourself, or the person the family history starts with, then their parents, partners and children from their page.')}</p>
    ${canAdd ? html`<p><button type="button" class="btn btn-primary" data-add-first>${t('Add the first person')}</button></p>`
      : html`<p class="muted">${t('Nobody has been added yet. Someone who may edit the tree adds the first person.')}</p>`}
    ${API.hasServer() && API.isAdmin() ? html`<p class="muted small">${th('Have a tree in another program already? Import it as a GEDCOM file on {link}, before anyone is added.', { link: html`<a href="#/admin/data">${t('Admin → Data')}</a>` })}</p>` : ''}
  </section>`);
  app.querySelector('[data-add-first]')?.addEventListener('click', async (e) => {
    const { openAddFirstPerson } = await import('./person-edit.js');
    openAddFirstPerson(e.currentTarget);
  });
  setupList(app);
  document.title = D.site().title || t('Family tree');
}

export function renderHome(app) {
  const people = D.allPeople();
  if (!people.length) { renderEmpty(app); return; }
  const root = D.person(D.rootId());
  const visible = people.filter((p) => !D.isPrivate(p));
  const births = visible.map((p) => D.birthEvent(p)?.date?.year).filter(Boolean);
  const earliest = births.length ? Math.min(...births) : null;
  // a photo with several people sits on each of their pages: counted once, with album photos nobody is tagged in
  const photoCount = D.allPhotos().length;
  const famCount = D.familyCount();

  const gens = D.generations();

  const oldest = visible.filter((p) => D.birthEvent(p)?.date?.year)
    .sort((a, b) => D.birthEvent(a).date.year - D.birthEvent(b).date.year).slice(0, 8);

  const places = new Map();
  for (const p of visible) {
    const pl = D.birthEvent(p)?.placeLabel || D.birthEvent(p)?.place;
    if (!pl) continue;
    const key = tidy(pl.split(',')[0].trim());
    places.set(key, (places.get(key) || 0) + 1);
  }
  const topPlaces = [...places.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

  const sn = D.surnames().filter((g) => g.key !== '_').sort((a, b) => b.count - a.count).slice(0, 24);

  const lastName = D.surname(root);
  document.body.dataset.siteTitle = siteName();

  app.innerHTML = String(html`
  <section class="hero">
    <div>
      <p class="eyebrow">${t('Family history')}</p>
      <h1 tabindex="-1">${D.site().title || (lastName ? t('The {surname} family tree', { surname: lastName }) : t('Family tree'))}</h1>
      <p class="lede">${earliest ? t('{people} across {gens} generations, going back to {year}.', { people: plural(people.length, 'person', 'people'), gens, year: earliest })
        : t('{people} across {gens} generations.', { people: plural(people.length, 'person', 'people'), gens })}
        ${t('Explore the tree, read life stories and browse old photos.')}</p>
      <div class="actions">
        <a class="btn btn-primary" href="#/tree">${D.myPerson() ? t('Your tree') : t('Explore the tree')}</a>
        ${D.myPerson() ? html`<a class="btn" href="#/person/${encodeURIComponent(D.myPerson().id)}">${t('Your page')}</a>`
          : root ? html`<a class="btn" href="#/person/${encodeURIComponent(root.id)}">${t('Start with {name}', { name: D.givenName(root).split(' ')[0] })}</a>` : ''}
        <a class="btn btn-ghost" href="#/relationship">${t('How are they related?')}</a>
        <a class="btn btn-ghost" href="#/photos">${t('Browse the photos')}</a>
      </div>
    </div>
    <dl class="stats">
      <div><dt>${t('People')}</dt><dd>${people.length}</dd></div>
      <div><dt>${t('Families')}</dt><dd>${famCount}</dd></div>
      <div><dt>${t('Generations')}</dt><dd>${gens}</dd></div>
      <div><dt>${t('Photos')}</dt><dd>${photoCount}</dd></div>
      <div><dt>${t('Surnames')}</dt><dd>${D.surnames().filter((g) => g.key !== '_').length}</dd></div>
      <div><dt>${t('Back to')}</dt><dd>${earliest ?? '—'}</dd></div>
    </dl>
  </section>

  <section class="panel home-fact" aria-labelledby="h-fact" hidden>
    <div class="fact-top"><h2 id="h-fact">${t('Did you know?')}</h2><button type="button" class="btn-link" data-fact-next>${t('Another one')}</button></div>
    <div class="fact-now" aria-live="polite"></div></section>
  ${API.hasServer() && !API.isGuest() ? html`<section class="panel home-you" aria-labelledby="h-foryou" hidden></section>` : ''}
  <div class="two-col">
    ${API.hasServer() ? html`<section class="panel home-news" aria-labelledby="h-news"><h2 id="h-news">${t("What's new")}</h2><p class="muted">${t('Loading…')}</p></section>` : ''}
    ${meetSection(visible)}
  </div>
  ${daysSection()}

  ${oldest.length ? html`<section class="panel" aria-labelledby="h-oldest"><h2 id="h-oldest">${t('Oldest ancestors')}</h2>
    <div class="cards cards-grid">${oldest.map((p) => personCard(p, tidy(D.birthEvent(p)?.placeLabel?.split(',')[0] || '')))}</div></section>` : ''}

  <div class="two-col">
    <section class="panel" aria-labelledby="h-surnames"><h2 id="h-surnames">${t('Surnames')}</h2>
      <ul class="chips">${sn.map((g) => html`<li><a class="chip" href="#/surname/${encodeURIComponent(g.key)}">${g.name} <span class="count">${g.count}</span></a></li>`)}</ul>
      <p><a href="#/surnames">${t('All surnames →')}</a></p>
    </section>
    ${topPlaces.length ? html`<section class="panel" aria-labelledby="h-places"><h2 id="h-places">${t('Where they were born')}</h2>
      <ul class="bars">${barsHtml(topPlaces)}</ul>
    </section>` : ''}
  </div>

  <section class="panel home-photos" aria-labelledby="h-photos" hidden><div class="fact-top"><h2 id="h-photos">${t('Photos')}</h2><button type="button" class="btn-link" data-photos-next>${t('Show others')}</button></div>
    <ul class="photo-picks" aria-live="polite"></ul>
    <p class="more-link"><a href="#/photos">${t('All {n} photos →', { n: photoCount })}</a> · <a href="#/cloud">${t('The image cloud')}</a></p></section>
  `);
  document.title = document.body.dataset.siteTitle;
  setupList(app);
  factSection(app);
  photoSection(app);
  const news = app.querySelector('.home-news');
  if (news) fillNews(news);
  const you = app.querySelector('.home-you');
  if (you) forYou(you, { onlyNew: true });
  const bars = app.querySelector('.bars');
  if (bars) birthPlacesByLocation(bars, visible);
}
