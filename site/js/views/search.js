// Search results page and surname index.
import { html, th, t, plural } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import * as API from '../api.js';
import { personCard } from './person.js';
import { searchTexts, excerpt } from '../textsearch.js';

export function renderSearch(app, q) {
  const results = q ? D.searchAll(q, 200) : [];
  const texts = searchTexts(q);
  const total = results.length + texts.photos.length + texts.stories.length + texts.findings.length;
  const FEW = 12;
  const personLink = (p, extra = '') => html`<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a> <span class="muted small">${D.lifeYears(p)}</span>${extra}`;
  // a list with the first few, the rest behind a click
  const section = (id, title, items, wrap) => (items.length ? html`<section class="sr-part" aria-labelledby="${id}"><h2 id="${id}">${title} <span class="muted">(${items.length})</span></h2>
    ${wrap(items.slice(0, FEW))}${items.length > FEW ? html`<details class="sr-more"><summary>${t('Show {n} more', { n: items.length - FEW })}</summary>${wrap(items.slice(FEW, 200))}</details>` : ''}</section>` : '');
  const lines = (items) => html`<ul class="sr-list">${items}</ul>`;
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">${t('Search')}</h1>
    <form class="search-page-form" role="search" action="#/search">
      <label for="search-page-q" class="sr-only">${t('Search names, places and occupations')}</label>
      <input id="search-page-q" type="search" name="q" value="${q}" placeholder="${t('A name, a place, a trade, or words from a caption or story')}" autocomplete="off">
      <button class="btn btn-primary" type="submit">${t('Search')}</button>
    </form>
    ${q ? html`<p class="muted" role="status">${t('{results} for “{q}”', { results: plural(total, 'result'), q })}</p>` : ''}
    ${results.length && total > results.length ? html`<h2>${t('People')} <span class="muted">(${results.length})</span></h2>` : ''}
    <div class="cards cards-grid">${results.map((r) => personCard(r.p, r.hint))}</div>
    ${section('sr-photos', t('Photos'), texts.photos, (l) => html`<ul class="photo-strip">${l.map(({ key, m }) => html`<li><a href="${D.photoHref(key)}"><img src="${D.thumbUrl(m)}" alt="" loading="lazy" decoding="async"><span>${m.caption || m.title || t('Photo')}</span></a></li>`)}</ul>`)}
    ${section('sr-stories', t('Stories'), texts.stories, (l) => lines(l.map((x) => html`<li>${personLink(x.p)}<p>${x.excerpt}</p></li>`)))}
    <div class="sr-memories"></div>
    ${section('sr-findings', t('Findings'), texts.findings, (l) => lines(l.map((x) => html`<li><strong>${x.f.title}</strong> · ${personLink(x.p)}<p>${x.excerpt}</p></li>`)))}
    ${q && !total ? html`<p class="sr-none">${th('No matches. Try fewer letters, or browse the {surnames} or the {places}.', { surnames: html`<a href="#/surnames">${t('surname index')}</a>`, places: html`<a href="#/places">${t('places')}</a>` })}</p>` : ''}
  </section>`);
  app.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = app.querySelector('#search-page-q').value.trim();
    location.hash = `#/search?q=${encodeURIComponent(v)}`;
  });
  // memories and comments are kept on the server
  const box = app.querySelector('.sr-memories');
  if (q && API.hasServer()) API.api(`/api/memories/search?q=${encodeURIComponent(q)}`).then(({ items }) => {
    if (!box.isConnected || !items.length) return;
    app.querySelector('.sr-none')?.remove();
    app.querySelector('[role=status]').textContent = t('{results} for “{q}”', { results: plural(total + items.length, 'result'), q });
    box.innerHTML = String(section('sr-mem', t('Memories and comments'), items, (l) => lines(l.map((x) => html`<li><strong>${x.author}</strong> · <a href="${x.kind === 'person' ? `#/person/${encodeURIComponent(x.subject)}` : D.photoHref(x.subject)}">${x.kind === 'person' ? D.displayName(D.person(x.subject)) || x.label : x.label || t('a photo')}</a><p>${excerpt(x.body, q)}</p></li>`))));
  }).catch(() => {});
  document.title = `${t('Search')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}

export function renderSurnames(app) {
  const groups = D.surnames();
  const letterOf = (g) => (g.key === '_' ? '#' : g.name[0].toLocaleUpperCase(D.locale()));
  const letters = [...new Set(groups.map(letterOf))];
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">${t('Surname index')}</h1>
    <p class="muted">${t('{surnames}. Spelling variants (e.g. upper case or accents) are grouped together.', { surnames: plural(groups.filter((g) => g.key !== '_').length, 'surname') })}</p>
    <nav class="letters" aria-label="${t('Jump to letter')}">${letters.map((l) => html`<a href="#/surnames" data-letter="${l}">${l}</a>`)}</nav>
    ${letters.map((l) => html`<h2 class="letter-head" id="letter-${l}">${l}</h2>
      <ul class="surname-list">${groups.filter((g) => letterOf(g) === l).map((g) => html`<li>
        <a href="#/surname/${encodeURIComponent(g.key)}">${g.name}</a> ${g.count ? html`<span class="count">${g.count}</span>` : ''}
        ${g.married.length ? html`<span class="muted small">${t('+{n} by marriage', { n: g.married.length })}</span>` : ''}</li>`)}</ul>`)}
  </section>`);
  app.querySelectorAll('[data-letter]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById(`letter-${a.dataset.letter}`)?.scrollIntoView({ behavior: 'smooth' });
  }));
  document.title = `${t('Surnames')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}

const KIND_HEAD = { birth: N_('Born here'), baptism: N_('Baptised here'), christening: N_('Christened here'), marriage: N_('Married here'), residence: N_('Lived here'),
  census: N_('In a census here'), death: N_('Died here'), burial: N_('Buried here'), emigration: N_('Left from here'), immigration: N_('Came here') };

export function renderPlaces(app) {
  const all = D.places();
  const byCountry = new Map();
  for (const pl of all) { if (!byCountry.has(pl.country)) byCountry.set(pl.country, []); byCountry.get(pl.country).push(pl); }
  // places named without a country ("Europe", a church) last
  const countries = [...byCountry.keys()].sort((a, b) => !a - !b || byCountry.get(b).length - byCountry.get(a).length || a.localeCompare(b));
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">${t('Places')}</h1>
    <p class="muted">${t('{places} named in the tree, by country (the last part of the name). Each lists who was born, married, lived or died there.', { places: plural(all.length, 'place') })}</p>
    <label class="places-filter">${t('Find a place')} <input type="search" autocomplete="off" placeholder="${t('Type a place name')}"></label>
    ${countries.map((c) => html`<section class="places-country" data-country><h2>${c || t('Other places')} <span class="count">${byCountry.get(c).length}</span></h2>
      <ul class="surname-list">${byCountry.get(c).map((pl) => html`<li data-name="${D.foldName(pl.name)}"><a href="#/place/${encodeURIComponent(pl.key)}">${pl.name.split(',').slice(0, -1).join(',').trim() || pl.name}</a> <span class="count">${pl.people.length}</span></li>`)}</ul></section>`)}
  </section>`);
  app.querySelector('.places-filter input').addEventListener('input', (e) => {
    const q = D.foldName(e.target.value);
    app.querySelectorAll('[data-name]').forEach((li) => { li.hidden = Boolean(q) && !li.dataset.name.includes(q); });
    app.querySelectorAll('[data-country]').forEach((s) => { s.hidden = !s.querySelector('[data-name]:not([hidden])'); });
  });
  document.title = `${t('Places')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}

export function renderPlace(app, key) {
  const pl = D.placeByKey(key);
  if (!pl) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Place not found')}</h1><p><a href="#/places">${t('All places')}</a></p></section>`); return; }
  const groups = Object.keys(KIND_HEAD).map((k) => [k, pl.people.filter((x) => x.kinds.has(k)).map((x) => x.p)]).filter(([, l]) => l.length);
  const other = pl.people.filter((x) => ![...x.kinds].some((k) => KIND_HEAD[k])).map((x) => x.p);
  app.innerHTML = String(html`<section class="panel">
    <p><a href="#/places">← ${t('Places')}</a></p>
    <h1 tabindex="-1">${pl.name}</h1>
    <p class="muted">${plural(pl.people.length, 'person', 'people')} · <a href="#/map?place=${encodeURIComponent(pl.name)}">${t('Show on the map')}</a> · <a href="#/search?q=${encodeURIComponent(t('in {place}', { place: pl.name.split(',')[0] }))}">${t('Search for it')}</a></p>
    ${groups.map(([k, list]) => html`<h2>${t(KIND_HEAD[k])}</h2><div class="cards cards-grid">${D.sortByBirth(list).map((p) => personCard(p))}</div>`)}
    ${other.length ? html`<h2>${t('Other events here')}</h2><div class="cards cards-grid">${other.map((p) => personCard(p))}</div>` : ''}
  </section>`);
  document.title = `${pl.name} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}

export function renderSurname(app, key) {
  const g = D.surnameGroup(key);
  if (!g) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Surname not found')}</h1><p><a href="#/surnames">${t('Back to the index')}</a></p></section>`); return; }
  const variants = [...new Map(g.variants.filter((v) => v.toLowerCase() !== g.name.toLowerCase()).map((v) => [v.toLowerCase(), v])).values()];
  app.innerHTML = String(html`<section class="panel">
    <p><a href="#/surnames">← ${t('Surname index')}</a></p>
    <h1 tabindex="-1">${g.name}</h1>
    ${variants.length ? html`<p class="muted">${t('Also spelled: {variants}', { variants: variants.join(', ') })}</p>` : ''}
    ${g.people.length ? html`<p class="muted">${t('{people} born with this name', { people: plural(g.people.length, 'person', 'people') })}</p>` : ''}
    <div class="cards cards-grid">${g.people.map((p) => personCard(p))}</div>
    ${g.married.length ? html`<h2>${t('By marriage')}</h2><div class="cards cards-grid">${g.married.map((p) => personCard(p))}</div>` : ''}
  </section>`);
  document.title = `${g.name} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}
