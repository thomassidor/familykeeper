// Overview / start page.
import { html, th, t, tidy, plural, fixMojibake } from '../util.js';
import { language, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { personCard } from './person.js';
import { comingUp, onThisDay } from '../days.js';
import { placeIndex, placeTitle, isVague } from '../map/routes.js';
import * as API from '../api.js';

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
        ${x.kind === 'birthday' ? th('{name} turns {years}', { name: link(D.person(x.people[0])), years: x.years }) : th('{names}: {nth} wedding anniversary', { names: both(x.people), nth: ordinalYears(x.years) })}</li>`)}</ul>
      ${API.hasServer() && API.whoAmI().userId ? html`<p class="small"><a href="#/account">${t('Put birthdays in your calendar')}</a></p>` : ''}</section>` : ''}
    ${past.length ? html`<section class="panel" aria-labelledby="h-otd"><h2 id="h-otd">${t('On this day')}</h2><ul class="days-list">
      ${past.slice(0, 8).map((x) => html`<li><span class="days-when">${x.year}</span>
        ${x.kind === 'birth' ? th('{name} was born', { name: link(D.person(x.people[0])) }) : x.kind === 'death' ? th('{name} died', { name: link(D.person(x.people[0])) }) : th('{names} married', { names: both(x.people) })}${x.place ? html` <span class="muted">${t('in {place}', { place: tidy(x.place.split(',')[0]) })}</span>` : ''}</li>`)}</ul>
      ${past.length > 8 ? html`<p class="muted small">${t('And {n} more.', { n: past.length - 8 })}</p>` : ''}</section>` : ''}
  </div>`;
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
 * "Where they were born", counted again by where the places are (data/places.json, Admin → Places):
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

/** A tree with nobody in it yet (familykeeper init): the first person, or a GEDCOM, starts it. */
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
  document.title = D.site().title || t('Family tree');
}

export function renderHome(app) {
  const people = D.allPeople();
  if (!people.length) { renderEmpty(app); return; }
  const root = D.person(D.rootId());
  const visible = people.filter((p) => !D.isPrivate(p));
  const births = visible.map((p) => D.birthEvent(p)?.date?.year).filter(Boolean);
  const earliest = births.length ? Math.min(...births) : null;
  // a photo with several people sits on each of their pages: count it once, and add album photos nobody is tagged in
  const photoKeys = new Set(people.flatMap((p) => D.photos(p).map(D.mediaKey)));
  for (const set of D.albumSets()) for (const a of set.albums) for (const m of a.photos || []) photoKeys.add(D.mediaKey(m));
  const photoCount = photoKeys.size;
  const famCount = D.familyCount();

  // generations: depth of ancestors above root
  const depth = (p, seen = new Set()) => {
    if (!p || seen.has(p.id) || seen.size > 2000) return 0;
    seen.add(p.id);
    return 1 + Math.max(0, ...D.allParents(p).map((x) => depth(x, seen)));
  };
  const gens = depth(root);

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

  const withPhotos = visible.filter((p) => D.photos(p).length)
    .sort((a, b) => String(b.changed || '').localeCompare(String(a.changed || ''))).slice(0, 12);

  const lastName = D.surname(root);
  document.body.dataset.siteTitle = D.site().title || (lastName ? t('{surname} family tree', { surname: lastName }) : t('Family tree'));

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
        <a class="btn btn-ghost" href="#/surnames">${t('Surname index')}</a>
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

  ${withPhotos.length ? html`<section class="panel" aria-labelledby="h-photos"><h2 id="h-photos">${t('Photos')}</h2>
    <ul class="photo-strip">${withPhotos.map((p) => { const m = D.primaryPhoto(p); return html`<li><a href="#/person/${encodeURIComponent(p.id)}">
      <img src="${D.thumbUrl(m)}" alt="" loading="lazy" decoding="async"><span>${D.displayName(p)}</span></a></li>`; })}</ul>
    <p class="more-link"><a href="#/cloud">${t('All {n} photos in the image cloud →', { n: photoCount })}</a></p></section>` : ''}
  `);
  document.title = document.body.dataset.siteTitle;
  const bars = app.querySelector('.bars');
  if (bars) birthPlacesByLocation(bars, visible);
}
