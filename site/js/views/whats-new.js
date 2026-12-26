// What's new: the family's recent changes, grouped by day (/api/whats-new). Lines newer than your last
// visit to this page are marked.
import { html, t, th, tn } from '../util.js';
import { N_, dateLocale, language } from '../i18n.js';
import * as D from '../data.js';
import { api } from '../api.js';

export const SEEN = 'fk.whatsNewSeen';
const dayName = (day) => new Date(`${day}T12:00`).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const who = (id, name) => (D.person(id) ? html`<a href="#/person/${encodeURIComponent(id)}">${D.displayName(D.person(id))}</a>` : html`${name || id}`);
const FILE_KIND = { photo: N_('a photo'), video: N_('a film'), audio: N_('a recording'), document: N_('a document') };
const quoted = (s) => `“${s}”`;
const photo = (key, text) => (D.photoByKey(key) ? html`<a href="${D.photoHref(key)}">${text}</a>` : text);

/** One piece of news as a sentence with links; the start page shows the same. */
export function newsLine(x) {
  const by = html`<strong>${x.auto ? t('Someone') : t(x.by || '')}</strong>`;
  switch (x.kind) {
    case 'added': return x.auto ? th('{who} was added to the tree', { who: who(x.person, x.name) }) : th('{by} added {who}', { by, who: who(x.person, x.name) });
    case 'found': return html`${x.count > 1 ? th('The research found {n} things about {who}', { n: x.count, who: who(x.person, x.name) }) : th('The research found something about {who}', { who: who(x.person, x.name) })}<ul class="wn-found">${x.titles.map((y) => html`<li>${y}</li>`)}${x.titles.length && x.count > x.titles.length ? html`<li class="muted">${t('And {n} more.', { n: x.count - x.titles.length })}</li>` : ''}</ul>`;
    case 'tidied': return html`<span class="muted">${tn(x.count, '{n} detail in the tree was put right', '{n} details in the tree were put right')}</span>`;
    case 'changed': return html`${th('{by} changed details of {who}', { by, who: who(x.person, x.name) })}${x.count > 1 ? html` <span class="muted">(${t('{n} changes', { n: x.count })})</span>` : ''}`;
    case 'file': {
      const file = x.count > 1 ? (x.fileKind === 'photo' ? t('{n} photos', { n: x.count }) : t('{n} files', { n: x.count }))
        : html`${t(FILE_KIND[x.fileKind] || FILE_KIND.document)}${x.title ? ` ${quoted(x.title)}` : ''}`;
      const people = (x.people || []).filter((id) => D.person(id)), few = people.slice(0, 5);
      const names = html`${few.map((id, i) => html`${i ? ', ' : ''}${who(id)}`)}${people.length > few.length ? html` ${t('and {n} more', { n: people.length - few.length })}` : ''}`;
      const thumbs = (x.files || []).map((f) => D.photoByKey(f.id)).filter(Boolean);
      return html`${people.length ? th('{by} added {file} of {people}', { by, file, people: names }) : th('{by} added {file}', { by, file })}${thumbs.length
        ? html`<span class="wn-thumbs">${thumbs.map((ph) => html`<a href="${D.photoHref(ph.key)}"><img src="${D.thumbUrl(ph.m, 'sm')}" alt="${ph.m.caption || ph.m.title || t('Photo')}" loading="lazy" width="72" height="72"></a>`)}</span>` : ''}`;
    }
    case 'story': return th('The life story of {who} is here to read', { who: who(x.person, x.name) });
    case 'album': return th('{by} made the album {title}', { by, title: html`<a href="#/photos?src=site/${encodeURIComponent(x.album)}">${quoted(x.title)}</a>` });
    case 'memory': return html`${x.about === 'person' ? th('{by} wrote a memory of {who}', { by, who: who(x.subject, x.name) })
      : x.name ? th('{by} wrote a comment on {title}', { by, title: photo(x.subject, quoted(x.name)) }) : th('{by} wrote a comment on {title}', { by, title: photo(x.subject, t('a photo')) })}<blockquote class="wn-quote">${x.text}</blockquote>`;
    case 'named': return x.title ? th('{by} found {who} in {title}', { by, who: who(x.person, x.name), title: photo(x.photo, quoted(x.title)) }) : th('{by} found {who} in {title}', { by, who: who(x.person, x.name), title: photo(x.photo, t('a photo')) });
    default: return '';
  }
}

// what someone wrote to you (core/notices.mjs)
const NOTICE = {
  reply: (v) => th('{by} answered you about {what}', v), comment: (v) => th('{by} wrote a comment on {title}', { by: v.by, title: v.what }), ask: (v) => th('{by} asks you about {what}', v),
  'photo-added': (v) => th('{by} put your photo on the site: {what}', v), 'photo-kept': (v) => th('{by} did not add your photo {what}', v),
  answer: (v) => th('{by} followed your suggestion about {what}', v), kept: (v) => th('{by} looked at your suggestion about {what} and left it as it is', v),
};
/** Fill `box` with what is there for the reader; it is taken away when there is nothing. onlyNew: not what was seen. */
export async function forYou(box, { onlyNew = false } = {}) {
  let items = [];
  try { ({ items } = await api('/api/notices')); } catch { /* a guest */ }
  if (onlyNew) items = items.filter((x) => !x.seen);
  if (!items.length || !box.isConnected) { box.remove(); return []; }
  box.hidden = false;
  box.innerHTML = String(html`<h2 id="h-foryou">${t('For you')}</h2><ul class="wn-list">${items.slice(0, onlyNew ? 5 : 30).map((x) => html`<li class="${x.seen ? '' : 'wn-unseen'}">
    ${x.seen ? '' : html`<span class="badge">${t('new')}</span> `}${NOTICE[x.kind]?.({ by: html`<strong>${t(x.from)}</strong>`, what: x.about === 'person' ? who(D.person(x.subject) ? x.subject : D.mergedInto(x.subject), x.label) : photo(x.subject, x.label ? quoted(x.label) : t('a photo')) }) || ''}
    ${x.text ? html`<blockquote class="wn-quote">${x.text}</blockquote>` : ''}${x.kind === 'ask' ? html`<a class="btn btn-small" href="${x.about === 'person' ? `#/person/${encodeURIComponent(x.subject)}` : D.photoHref(x.subject)}">${t('Look and answer')}</a>` : ''}</li>`)}</ul>`);
  return items;
}

export async function renderWhatsNew(app, params) {
  const days = Number(params.get('days')) || 30;
  app.innerHTML = String(html`<section class="panel wn-page" aria-labelledby="wn-h"><h1 id="wn-h" tabindex="-1">${t("What's new")}</h1>
    <p class="muted">${t('What the family added and changed in the last {n} days.', { n: days })} <a href="#/changelog">${t('Changes to the site')}</a></p><div class="wn-you" hidden></div><div class="wn-body"><p class="muted">${t('Loading…')}</p></div></section>`);
  forYou(app.querySelector('.wn-you')).then((list) => { if (list.some((x) => !x.seen)) api('/api/notices', { method: 'POST' }).catch(() => {}); });
  const { items } = await api(`/api/whats-new?days=${days}&lang=${language()}`);
  const seen = localStorage.getItem(SEEN);
  const groups = new Map();
  for (const x of items) { if (!groups.has(x.day)) groups.set(x.day, []); groups.get(x.day).push(x); }
  app.querySelector('.wn-body').innerHTML = String(items.length ? html`${[...groups].map(([day, list]) => html`<section class="wn-day" aria-label="${dayName(day)}"><h2>${dayName(day)}</h2>
      <ul class="wn-list">${list.map((x) => html`<li class="${seen && x.at > seen ? 'wn-unseen' : ''}">${seen && x.at > seen ? html`<span class="badge">${t('new')}</span> ` : ''}${newsLine(x)}</li>`)}</ul></section>`)}
    ${days < 365 ? html`<p><a class="btn" href="#/whats-new?days=${days < 90 ? 90 : 365}">${t('Show more')}</a></p>` : ''}`
    : html`<p>${t('Nothing new in the last {n} days.', { n: days })}${days < 365 ? html` <a href="#/whats-new?days=365">${t('Look back a year')}</a>` : ''}</p>`);
  const newest = items.reduce((a, x) => (x.at > a ? x.at : a), '');
  if (newest) localStorage.setItem(SEEN, newest);
  document.querySelectorAll('.news-dot').forEach((d) => { d.hidden = true; });
}
