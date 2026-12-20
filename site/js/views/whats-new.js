// What's new: the family's recent changes, grouped by day (/api/whats-new). Lines newer than your last
// visit to this page are marked.
import { html } from '../util.js';
import * as D from '../data.js';
import { api } from '../api.js';

const SEEN = 'fk.whatsNewSeen';
const dayName = (day) => new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const who = (id, name) => (D.person(id) ? html`<a href="#/person/${encodeURIComponent(id)}">${D.displayName(D.person(id))}</a>` : html`${name || id}`);
const photoLink = (key, title) => (key ? html`<a href="#/photo/${encodeURIComponent(key)}" data-photo-key="${key}">${title || 'a photo'}</a>` : html`${title || 'a photo'}`);

function line(x) {
  switch (x.kind) {
    case 'added': return html`<strong>${x.by}</strong> added ${who(x.person, x.name)}`;
    case 'changed': return html`<strong>${x.by}</strong> changed details of ${who(x.person, x.name)}${x.count > 1 ? html` <span class="muted">(${x.count} changes)</span>` : ''}`;
    case 'merged': return html`<strong>${x.by}</strong> joined two records of ${who(x.person, x.name)} into one`;
    case 'file': return html`<strong>${x.by}</strong> added ${x.fileKind === 'photo' ? 'a photo' : x.fileKind === 'video' ? 'a film' : x.fileKind === 'audio' ? 'a recording' : 'a document'}${x.title ? html` “${x.title}”` : ''}${x.people?.length ? html` of ${x.people.map((id, i) => html`${i ? ', ' : ''}${who(id)}`)}` : ''}`;
    case 'memory': return html`<strong>${x.by}</strong> wrote ${x.about === 'person' ? html`a memory of ${who(x.subject, x.name)}` : html`a comment on ${x.name ? html`“${x.name}”` : 'a photo'}`}<blockquote class="wn-quote">${x.text}</blockquote>`;
    case 'named': return html`<strong>${x.by}</strong> found ${who(x.person, x.name)} in ${x.title ? html`“${x.title}”` : 'a photo'}`;
    default: return '';
  }
}

export async function renderWhatsNew(app, params) {
  const days = Number(params.get('days')) || 30;
  app.innerHTML = String(html`<section class="panel wn-page" aria-labelledby="wn-h"><h1 id="wn-h" tabindex="-1">What's new</h1>
    <p class="muted">What the family added and changed in the last ${days} days.</p><div class="wn-body"><p class="muted">Loading…</p></div></section>`);
  const { items } = await api(`/api/whats-new?days=${days}`);
  const seen = localStorage.getItem(SEEN);
  const groups = new Map();
  for (const x of items) { if (!groups.has(x.day)) groups.set(x.day, []); groups.get(x.day).push(x); }
  app.querySelector('.wn-body').innerHTML = String(items.length ? html`${[...groups].map(([day, list]) => html`<section class="wn-day" aria-label="${dayName(day)}"><h2>${dayName(day)}</h2>
      <ul class="wn-list">${list.map((x) => html`<li class="${seen && x.at > seen ? 'wn-unseen' : ''}">${seen && x.at > seen ? html`<span class="badge">new</span> ` : ''}${line(x)}</li>`)}</ul></section>`)}
    ${days < 365 ? html`<p><a class="btn" href="#/whats-new?days=${days < 90 ? 90 : 365}">Show more</a></p>` : ''}`
    : html`<p>Nothing new in the last ${days} days.${days < 365 ? html` <a href="#/whats-new?days=365">Look back a year</a>` : ''}</p>`);
  if (items[0]) localStorage.setItem(SEEN, items[0].at);
}
