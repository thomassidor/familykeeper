// Search results page and surname index.
import { html, plural } from '../util.js';
import * as D from '../data.js';
import { personCard } from './person.js';

export function renderSearch(app, q) {
  const results = q ? D.searchAll(q, 200) : [];
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">Search</h1>
    <form class="search-page-form" role="search" action="#/search">
      <label for="search-page-q" class="sr-only">Search names, places and occupations</label>
      <input id="search-page-q" type="search" name="q" value="${q}" placeholder="A name, a year, a place or a trade: Müller, 1890, born in Bristol, worked as carpenter" autocomplete="off">
      <button class="btn btn-primary" type="submit">Search</button>
    </form>
    ${q ? html`<p class="muted" role="status">${plural(results.length, 'result')} for “${q}”</p>` : ''}
    <div class="cards cards-grid">${results.map((r) => personCard(r.p, r.hint))}</div>
    ${q && !results.length ? html`<p>No matches. Try fewer letters, or browse the <a href="#/surnames">surname index</a> or the <a href="#/places">places</a>.</p>` : ''}
  </section>`);
  app.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = app.querySelector('#search-page-q').value.trim();
    location.hash = `#/search?q=${encodeURIComponent(v)}`;
  });
  document.title = `Search · ${document.body.dataset.siteTitle || 'Family tree'}`;
}

export function renderSurnames(app) {
  const groups = D.surnames();
  const letterOf = (g) => (g.key === '_' ? '#' : g.name[0].toLocaleUpperCase(D.locale()));
  const letters = [...new Set(groups.map(letterOf))];
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">Surname index</h1>
    <p class="muted">${plural(groups.filter((g) => g.key !== '_').length, 'surname')}. Spelling variants (e.g. upper case or accents) are grouped together.</p>
    <nav class="letters" aria-label="Jump to letter">${letters.map((l) => html`<a href="#/surnames" data-letter="${l}">${l}</a>`)}</nav>
    ${letters.map((l) => html`<h2 class="letter-head" id="letter-${l}">${l}</h2>
      <ul class="surname-list">${groups.filter((g) => letterOf(g) === l).map((g) => html`<li>
        <a href="#/surname/${encodeURIComponent(g.key)}">${g.name}</a> ${g.count ? html`<span class="count">${g.count}</span>` : ''}
        ${g.married.length ? html`<span class="muted small">+${g.married.length} by marriage</span>` : ''}</li>`)}</ul>`)}
  </section>`);
  app.querySelectorAll('[data-letter]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById(`letter-${a.dataset.letter}`)?.scrollIntoView({ behavior: 'smooth' });
  }));
  document.title = `Surnames · ${document.body.dataset.siteTitle || 'Family tree'}`;
}

const KIND_HEAD = { birth: 'Born here', baptism: 'Baptised here', christening: 'Christened here', marriage: 'Married here', residence: 'Lived here', census: 'In a census here',
  death: 'Died here', burial: 'Buried here', emigration: 'Left from here', immigration: 'Came here' };

export function renderPlaces(app) {
  const all = D.places();
  const byCountry = new Map();
  for (const pl of all) { if (!byCountry.has(pl.country)) byCountry.set(pl.country, []); byCountry.get(pl.country).push(pl); }
  // places named without a country ("Europe", a church) last
  const countries = [...byCountry.keys()].sort((a, b) => !a - !b || byCountry.get(b).length - byCountry.get(a).length || a.localeCompare(b));
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">Places</h1>
    <p class="muted">${plural(all.length, 'place')} named in the tree, by country (the last part of the name). Each lists who was born, married, lived or died there.</p>
    <label class="places-filter">Find a place <input type="search" autocomplete="off" placeholder="Type a place name"></label>
    ${countries.map((c) => html`<section class="places-country" data-country><h2>${c || 'Other places'} <span class="count">${byCountry.get(c).length}</span></h2>
      <ul class="surname-list">${byCountry.get(c).map((pl) => html`<li data-name="${D.foldName(pl.name)}"><a href="#/place/${encodeURIComponent(pl.key)}">${pl.name.split(',').slice(0, -1).join(',').trim() || pl.name}</a> <span class="count">${pl.people.length}</span></li>`)}</ul></section>`)}
  </section>`);
  app.querySelector('.places-filter input').addEventListener('input', (e) => {
    const q = D.foldName(e.target.value);
    app.querySelectorAll('[data-name]').forEach((li) => { li.hidden = Boolean(q) && !li.dataset.name.includes(q); });
    app.querySelectorAll('[data-country]').forEach((s) => { s.hidden = !s.querySelector('[data-name]:not([hidden])'); });
  });
  document.title = `Places · ${document.body.dataset.siteTitle || 'Family tree'}`;
}

export function renderPlace(app, key) {
  const pl = D.placeByKey(key);
  if (!pl) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Place not found</h1><p><a href="#/places">All places</a></p></section>`); return; }
  const groups = Object.keys(KIND_HEAD).map((k) => [k, pl.people.filter((x) => x.kinds.has(k)).map((x) => x.p)]).filter(([, l]) => l.length);
  const other = pl.people.filter((x) => ![...x.kinds].some((k) => KIND_HEAD[k])).map((x) => x.p);
  app.innerHTML = String(html`<section class="panel">
    <p><a href="#/places">← Places</a></p>
    <h1 tabindex="-1">${pl.name}</h1>
    <p class="muted">${plural(pl.people.length, 'person', 'people')} · <a href="#/map?place=${encodeURIComponent(pl.name)}">Show on the map</a> · <a href="#/search?q=${encodeURIComponent(`in ${pl.name.split(',')[0]}`)}">Search for it</a></p>
    ${groups.map(([k, list]) => html`<h2>${KIND_HEAD[k]}</h2><div class="cards cards-grid">${D.sortByBirth(list).map((p) => personCard(p))}</div>`)}
    ${other.length ? html`<h2>Other events here</h2><div class="cards cards-grid">${other.map((p) => personCard(p))}</div>` : ''}
  </section>`);
  document.title = `${pl.name} · ${document.body.dataset.siteTitle || 'Family tree'}`;
}

export function renderSurname(app, key) {
  const g = D.surnameGroup(key);
  if (!g) { app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Surname not found</h1><p><a href="#/surnames">Back to the index</a></p></section>`); return; }
  const variants = [...new Map(g.variants.filter((v) => v.toLowerCase() !== g.name.toLowerCase()).map((v) => [v.toLowerCase(), v])).values()];
  app.innerHTML = String(html`<section class="panel">
    <p><a href="#/surnames">← Surname index</a></p>
    <h1 tabindex="-1">${g.name}</h1>
    ${variants.length ? html`<p class="muted">Also spelled: ${variants.join(', ')}</p>` : ''}
    ${g.people.length ? html`<p class="muted">${plural(g.people.length, 'person', 'people')} born with this name</p>` : ''}
    <div class="cards cards-grid">${g.people.map((p) => personCard(p))}</div>
    ${g.married.length ? html`<h2>By marriage</h2><div class="cards cards-grid">${g.married.map((p) => personCard(p))}</div>` : ''}
  </section>`);
  document.title = `${g.name} · ${document.body.dataset.siteTitle || 'Family tree'}`;
}
