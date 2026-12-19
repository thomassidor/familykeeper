// Overview / start page.
import { html, tidy, plural } from '../util.js';
import * as D from '../data.js';
import { personCard } from './person.js';

export function renderHome(app) {
  const people = D.allPeople();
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

  const lastName = D.surname(root) || 'Family';
  document.body.dataset.siteTitle = D.site().title || `${lastName} family tree`;

  app.innerHTML = String(html`
  <section class="hero">
    <div>
      <p class="eyebrow">Family history</p>
      <h1 tabindex="-1">${D.site().title || `The ${lastName} family tree`}</h1>
      <p class="lede">${plural(people.length, 'person', 'people')} across ${gens} generations${earliest ? `, going back to ${earliest}` : ''}.
        Explore the tree, read life stories and browse old photos.</p>
      <div class="actions">
        <a class="btn btn-primary" href="#/tree">Explore the tree</a>
        ${root ? html`<a class="btn" href="#/person/${encodeURIComponent(root.id)}">Start with ${D.givenName(root).split(' ')[0]}</a>` : ''}
        <a class="btn btn-ghost" href="#/surnames">Surname index</a>
      </div>
    </div>
    <dl class="stats">
      <div><dt>People</dt><dd>${people.length}</dd></div>
      <div><dt>Families</dt><dd>${famCount}</dd></div>
      <div><dt>Generations</dt><dd>${gens}</dd></div>
      <div><dt>Photos</dt><dd>${photoCount}</dd></div>
      <div><dt>Surnames</dt><dd>${D.surnames().filter((g) => g.key !== '_').length}</dd></div>
      <div><dt>Earliest birth</dt><dd>${earliest ?? '—'}</dd></div>
    </dl>
  </section>

  ${oldest.length ? html`<section class="panel" aria-labelledby="h-oldest"><h2 id="h-oldest">Oldest ancestors</h2>
    <div class="cards cards-grid">${oldest.map((p) => personCard(p, tidy(D.birthEvent(p)?.placeLabel?.split(',')[0] || '')))}</div></section>` : ''}

  <div class="two-col">
    <section class="panel" aria-labelledby="h-surnames"><h2 id="h-surnames">Surnames</h2>
      <ul class="chips">${sn.map((g) => html`<li><a class="chip" href="#/surname/${encodeURIComponent(g.key)}">${g.name} <span class="count">${g.count}</span></a></li>`)}</ul>
      <p><a href="#/surnames">All surnames →</a></p>
    </section>
    ${topPlaces.length ? html`<section class="panel" aria-labelledby="h-places"><h2 id="h-places">Where they were born</h2>
      <ul class="bars">${topPlaces.map(([name, n]) => html`<li><span class="bar-label">${name}</span><span class="bar" style="--w:${Math.round((n / topPlaces[0][1]) * 100)}%"></span><span class="bar-n">${n}</span></li>`)}</ul>
    </section>` : ''}
  </div>

  ${withPhotos.length ? html`<section class="panel" aria-labelledby="h-photos"><h2 id="h-photos">Photos</h2>
    <ul class="photo-strip">${withPhotos.map((p) => { const m = D.primaryPhoto(p); return html`<li><a href="#/person/${encodeURIComponent(p.id)}">
      <img src="${D.thumbUrl(m)}" alt="" loading="lazy" decoding="async"><span>${D.displayName(p)}</span></a></li>`; })}</ul></section>` : ''}
  `);
  document.title = document.body.dataset.siteTitle;
}
