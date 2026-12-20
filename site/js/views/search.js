// Search results page and surname index.
import { html, plural } from '../util.js';
import * as D from '../data.js';
import { personCard } from './person.js';

export function renderSearch(app, q) {
  const results = q ? D.search(q, 200) : [];
  app.innerHTML = String(html`<section class="panel">
    <h1 tabindex="-1">Search</h1>
    <form class="search-page-form" role="search" action="#/search">
      <label for="search-page-q" class="sr-only">Search names</label>
      <input id="search-page-q" type="search" name="q" value="${q}" placeholder="Name, e.g. Müller or Muller, or a year" autocomplete="off">
      <button class="btn btn-primary" type="submit">Search</button>
    </form>
    ${q ? html`<p class="muted" role="status">${plural(results.length, 'result')} for “${q}”</p>` : ''}
    <div class="cards cards-grid">${results.map((p) => personCard(p, D.searchHint(p, q)))}</div>
    ${q && !results.length ? html`<p>No matches. Try fewer letters, or browse the <a href="#/surnames">surname index</a>.</p>` : ''}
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
