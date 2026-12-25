// Where a photo comes from, and why it is on the site: for its page (views/photo.js) and the page for
// dating it (views/admin-photo.js). All of it is in the tree: what the import or the upload kept.
import { html, t, th, tn, formatDate } from './util.js';
import * as D from './data.js';
import * as API from './api.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const NEAR = 2;       // photos with a name to show on each side
const REACH = 15;     // and how far along the album to look for them
const web = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

/**
 * What is known of a photo's origin (ph from D.photoByKey):
 * { upload, system (null when the site keeps its name to itself), album: { title, url, about, at, of, named }, by, people, near: [{ key, title, people, away }], often: [{ person, n }] }.
 */
export function originOf(ph) {
  const { m } = ph;
  const f = m.found && (D.person(m.found.person)?.research?.findings || []).find((x) => x.id === m.found.finding);
  const seen = (ids) => [...new Set(ids)].map((id) => D.person(id)).filter((p) => p && !D.isPrivate(p));
  const people = seen([...arr(m.tagged), ...arr(ph.on)]);
  const upload = m.origin === 'upload';
  const system = upload || !m.origin || (D.systemHidden(m.origin) && !API.isAdmin()) ? null : D.systemLabel(m.origin);
  // the album it came in, not one made here
  const from = ph.albums.find((a) => a.set !== 'site') || ph.from;
  const set = from && D.albumSets().find((s) => s.id === from.set), al = set?.albums.find((a) => a.id === from.id);
  const photos = arr(al?.photos), at = photos.findIndex((x) => (D.mediaKey(x) || x.local) === ph.key);
  let near = [], often = [];
  if (al && !people.length) {
    const named = (x) => seen(arr(x.tagged));
    for (const step of [-1, 1]) for (let i = at + step, n = 0; at >= 0 && i >= 0 && i < photos.length && Math.abs(i - at) <= REACH && n < NEAR; i += step) {
      const who = named(photos[i]);
      if (who.length || photos[i].caption) { near.push({ key: D.mediaKey(photos[i]) || photos[i].local, title: photos[i].caption || null, people: who, away: i - at }); n++; }
    }
    near.sort((a, b) => a.away - b.away);
    const count = new Map();
    for (const x of photos) for (const p of named(x)) count.set(p, (count.get(p) || 0) + 1);
    often = [...count].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([person, n]) => ({ person, n }));
  }
  return { found: f ? { finding: f, person: D.person(m.found.person) } : null, upload, system, people, near, often, by: m.attribution || m.uploadedBy || null, url: web(m.sourceUrl) || web(al?.url),
    album: al ? { title: al.title || al.id, about: set.about || null, at: at + 1, of: photos.length, named: photos.filter((x) => arr(x.tagged).length).length } : null,
    group: !al && m.album ? m.album : null };
}

const names = (people) => html`${people.map((p, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a>`)}`;

/** The panel. addedAt: when the file was put here, when the page knows. */
export function originPanel(ph, { addedAt = null } = {}) {
  const o = originOf(ph), { m } = ph;
  const day = (iso) => formatDate({ iso: String(iso).slice(0, 10), year: Number(String(iso).slice(0, 4)), month: Number(String(iso).slice(5, 7)), day: Number(String(iso).slice(8, 10)) });
  const row = (label, value) => (value ? html`<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const source = m.found ? t('The research found it.') : o.upload ? (o.by ? t('{name} added it on this site.', { name: o.by }) : t('It was added on this site.'))
    : o.system || t('The family tree this site started from');
  const added = m.uploadedAt || addedAt;
  const why = o.found ? th('It came with this finding about {name}: {finding}', { name: names([o.found.person]), finding: html`<button type="button" class="btn-link" data-open-finding="${o.found.finding.id}" aria-haspopup="dialog">${o.found.finding.title || t('Finding')}</button>` }) : o.people.length ? th('It shows, or belongs to the page of: {names}.', { names: names(o.people) })
    : o.album ? t('It came along with the whole album. The album was taken over with all its {n} photos, and {named} of them name someone in the tree. Nobody is named in this one.', { n: o.album.of, named: o.album.named })
      : o.upload ? t('Nobody is named in it yet.') : t('It came along with the rest. Nobody is named in it.');
  return html`<section class="photo-origin" aria-labelledby="h-origin"><h2 id="h-origin">${t('Where this photo comes from')}</h2>
    <dl class="po-facts">
      ${row(t('From'), html`${source}${o.url ? html` · <a href="${o.url}" target="_blank" rel="noopener noreferrer">${t('Open the original page')} ↗</a>` : ''}`)}
      ${row(t('Album'), o.album ? (o.album.at ? t('{album}, photo {n} of {total}', { album: o.album.title, n: o.album.at, total: o.album.of }) : o.album.title) : o.group)}
      ${row(t('Shared by'), o.upload ? null : o.by)}
      ${row(t('Put here'), added ? day(added) : null)}
      ${row(t('Why it is here'), why)}
    </dl>
    ${o.near.length ? html`<p><strong>${t('Photos beside it in the album:')}</strong></p><ul class="po-near">${o.near.map((x) => html`<li><a href="${D.photoHref(x.key)}">${x.title || t('Photo')}</a>${x.people.length ? html` <span class="muted">(${x.people.map((p) => D.displayName(p)).join(', ')})</span>` : ''} <span class="muted small">${x.away < 0 ? tn(-x.away, 'one before', '{n} before') : tn(x.away, 'one after', '{n} after')}</span></li>`)}</ul>` : ''}
    ${o.often.length ? html`<p><strong>${t('Most often named in this album:')}</strong> ${o.often.map(({ person, n }, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(person.id)}">${D.displayName(person)}</a> (${n})`)}</p>` : ''}
    ${o.album?.about ? html`<details><summary>${t('About these albums')}</summary><p>${o.album.about}</p></details>` : ''}
  </section>`;
}
