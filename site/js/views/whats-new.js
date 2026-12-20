// What's new: the family's recent changes, grouped by day (/api/whats-new). Lines newer than your last
// visit to this page are marked.
import { html, t, th } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { api } from '../api.js';

const SEEN = 'fk.whatsNewSeen';
const dayName = (day) => new Date(`${day}T12:00`).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const who = (id, name) => (D.person(id) ? html`<a href="#/person/${encodeURIComponent(id)}">${D.displayName(D.person(id))}</a>` : html`${name || id}`);
const photoLink = (key, title) => (key ? html`<a href="#/photo/${encodeURIComponent(key)}" data-photo-key="${key}">${title || t('a photo')}</a>` : html`${title || t('a photo')}`);
const FILE_KIND = { photo: N_('a photo'), video: N_('a film'), audio: N_('a recording'), document: N_('a document') };
const quoted = (s) => `“${s}”`;

function line(x) {
  const by = html`<strong>${t(x.by)}</strong>`;
  switch (x.kind) {
    case 'added': return th('{by} added {who}', { by, who: who(x.person, x.name) });
    case 'changed': return html`${th('{by} changed details of {who}', { by, who: who(x.person, x.name) })}${x.count > 1 ? html` <span class="muted">(${t('{n} changes', { n: x.count })})</span>` : ''}`;
    case 'merged': return th('{by} joined two records of {who} into one', { by, who: who(x.person, x.name) });
    case 'file': {
      const file = `${t(FILE_KIND[x.fileKind] || FILE_KIND.document)}${x.title ? ` ${quoted(x.title)}` : ''}`;
      return x.people?.length ? th('{by} added {file} of {people}', { by, file, people: x.people.map((id, i) => html`${i ? ', ' : ''}${who(id)}`) }) : th('{by} added {file}', { by, file });
    }
    case 'memory': return html`${x.about === 'person' ? th('{by} wrote a memory of {who}', { by, who: who(x.subject, x.name) })
      : x.name ? th('{by} wrote a comment on {title}', { by, title: quoted(x.name) }) : th('{by} wrote a comment on a photo', { by })}<blockquote class="wn-quote">${x.text}</blockquote>`;
    case 'named': return x.title ? th('{by} found {who} in {title}', { by, who: who(x.person, x.name), title: quoted(x.title) }) : th('{by} found {who} in a photo', { by, who: who(x.person, x.name) });
    default: return '';
  }
}

export async function renderWhatsNew(app, params) {
  const days = Number(params.get('days')) || 30;
  app.innerHTML = String(html`<section class="panel wn-page" aria-labelledby="wn-h"><h1 id="wn-h" tabindex="-1">${t("What's new")}</h1>
    <p class="muted">${t('What the family added and changed in the last {n} days.', { n: days })}</p><div class="wn-body"><p class="muted">${t('Loading…')}</p></div></section>`);
  const { items } = await api(`/api/whats-new?days=${days}`);
  const seen = localStorage.getItem(SEEN);
  const groups = new Map();
  for (const x of items) { if (!groups.has(x.day)) groups.set(x.day, []); groups.get(x.day).push(x); }
  app.querySelector('.wn-body').innerHTML = String(items.length ? html`${[...groups].map(([day, list]) => html`<section class="wn-day" aria-label="${dayName(day)}"><h2>${dayName(day)}</h2>
      <ul class="wn-list">${list.map((x) => html`<li class="${seen && x.at > seen ? 'wn-unseen' : ''}">${seen && x.at > seen ? html`<span class="badge">${t('new')}</span> ` : ''}${line(x)}</li>`)}</ul></section>`)}
    ${days < 365 ? html`<p><a class="btn" href="#/whats-new?days=${days < 90 ? 90 : 365}">${t('Show more')}</a></p>` : ''}`
    : html`<p>${t('Nothing new in the last {n} days.', { n: days })}${days < 365 ? html` <a href="#/whats-new?days=365">${t('Look back a year')}</a>` : ''}</p>`);
  if (items[0]) localStorage.setItem(SEEN, items[0].at);
}
