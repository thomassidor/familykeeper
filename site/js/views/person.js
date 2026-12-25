// Person profile page.

import { html, raw, th, t, tn, tidy, placeName, asWritten, formatDate, dateKey, ageBetween, shortDay, humanize, cap } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { openLightbox } from '../lightbox.js';
import { researchPanel, researchTimelineEvents, confidenceBadge, recordNotes } from './research.js';
import * as API from '../api.js';
import { storyHtml } from '../story.js';
import { relationship, toYou } from '../relationship.js';
import { couldBeYou } from '../life.js';
import { lifeBrief } from '../brief.js';

/** How this person is related to you (when the site knows who you are), or "This is me". */
function youLine(p) {
  if (!API.hasServer()) return '';
  const me = API.whoAmI(), mine = D.myPerson();
  if (mine) {
    const rel = relationship(mine.id, p.id);
    if (rel?.kind === 'self') return html`<p class="rel-you">${t('This is you.')}</p>`;
    return rel ? html`<p class="rel-you">${toYou(rel)} · <a href="#/relationship?a=${encodeURIComponent(mine.id)}&amp;b=${encodeURIComponent(p.id)}">${t('how?')}</a></p>` : '';
  }
  if (!me.userId) return '';
  if (me.claim === p.id) return html`<p class="rel-you muted small">${t('You said this is you. An admin will confirm it.')}</p>`;
  return me.claim || !couldBeYou(p) ? '' : html`<p class="rel-you small"><button type="button" class="linkish" data-this-is-me>${t('This is me')}</button></p>`;
}

/** "Added on the site by Anna, 3 Dec 2026 · last changed by Ben, …" */
function editedLine(p) {
  const bits = [];
  if (p.addedBy) {
    const v = { name: t(p.addedBy.by), date: shortDay(p.addedBy.at) };
    bits.push(p.addedBy.by ? (p.addedBy.at ? t('Added on the site by {name}, {date}', v) : t('Added on the site by {name}', v))
      : p.addedBy.at ? t('Added on the site, {date}', v) : t('Added on the site'));
  }
  if (p.edited) {
    const v = { name: t(p.edited.by), date: shortDay(p.edited.at) };
    if (bits.length) bits.push(p.edited.by ? t('last changed by {name}, {date}', v) : t('last changed, {date}', v));
    else bits.push(p.edited.by ? t('Changed on the site by {name}, {date}', v) : t('Changed on the site, {date}', v));
  }
  if (!bits.length) return '';
  return html`<p class="muted small edited-line">${bits.join(' · ')}${API.helps() ? html` · <button type="button" class="btn-link" data-history>${t('History')}</button>` : ''}</p>`;
}

const arr = (x) => (Array.isArray(x) ? x : []);

/** What each kind of event is called: show it with t(EVENT_LABEL[type]). */
export const EVENT_LABEL = {
  birth: N_('Born'), death: N_('Died'), burial: N_('Buried'), cremation: N_('Cremated'), baptism: N_('Baptised'), christening: N_('Christened'),
  confirmation: N_('Confirmation'), education: N_('Education'), occupation: N_('Occupation'), residence: N_('Lived in'), emigration: N_('Emigrated'),
  immigration: N_('Immigrated'), naturalization: N_('Naturalised'), religion: N_('Religion'), military: N_('Military service'),
  marriage: N_('Married'), divorce: N_('Divorced'), engagement: N_('Engaged'), event: N_('Event'),
};
export const EVENT_ICON = {
  birth: '✦', death: '✝', burial: '⚘', cremation: '⚘', baptism: '≈', christening: '≈', confirmation: '≈',
  education: '✎', occupation: '⚒', residence: '⌂', marriage: '⚭', divorce: '⚮', emigration: '➶', immigration: '➷',
};

export function personCard(p, extra = '') {
  if (!p) return '';
  const ph = D.isPrivate(p) ? null : D.primaryPhoto(p);
  const sex = p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u';
  const meta = [D.lifeYears(p), extra].filter((x) => x && String(x).trim());
  return html`<a class="pcard sex-${sex}" href="#/person/${encodeURIComponent(p.id)}">
    <img src="${ph ? D.portraitUrl(p, ph, 'sm') : D.silhouette(p)}" alt="" loading="lazy" decoding="async" width="56" height="56">
    <span class="pcard-text"><span class="pcard-name">${D.displayName(p)}</span>
    ${meta.length ? html`<span class="pcard-meta">${meta.map((x, i) => html`${i ? ' · ' : ''}${x}`)}</span>` : ''}</span></a>`;
}

function relWord(p, m, f, n) { return p?.sex === 'M' ? m : p?.sex === 'F' ? f : n; }

function eventRow(ev, birth, { who = null, family = false, label: forced = null } = {}) {
  const type = ev.type || 'event';
  let label = EVENT_LABEL[type] ? t(EVENT_LABEL[type]) : humanize(type);
  if (ev.subtype && type === 'event') label = cap(ev.subtype);
  if (forced) label = forced;
  const what = [];
  if (ev.value && !['birth', 'death'].includes(type)) {
    // a value that starts with the label ("Baptised 5 May 1905 in …") does not repeat it
    let v = tidy(String(ev.value));
    const lead = v.slice(0, label.length);
    if (lead.toLowerCase() === label.toLowerCase() && /^[\s,:.–-]/.test(v.slice(label.length) || ' ')) v = v.slice(label.length).replace(/^[\s,:.–-]+/, '');
    if (v) what.push(html`<span class="ev-value">${v}</span>`);
  }
  if (who) what.push(who);
  const place = ev.placeLabel || ev.place;
  const age = birth && ev.date && type !== 'birth' && !family ? ageBetween(birth, ev.date) : null;
  return html`<li class="ev ev-${type}${family ? ' ev-family' : ''}">
    <span class="ev-icon" aria-hidden="true">${EVENT_ICON[type] || '•'}</span>
    <div class="ev-date">${ev.date ? formatDate(ev.date) : html`<span class="muted">${t('Undated')}</span>`}${age != null ? html`<span class="ev-age">${t('age {age}', { age })}</span>` : ''}</div>
    <div class="ev-body"><strong>${label}</strong>${what.length ? html` ${what}` : ''}
      ${place ? html`<div class="ev-place">${placeName(place)}</div>` : ''}
      ${ev.researchPlace && ev.researchPlace !== place ? html`<div class="ev-place">${tidy(ev.researchPlace)}</div>` : ''}
      ${ev.note ? html`<div class="ev-note muted">${ev.note}</div>` : ''}
      ${arr(ev.sources).length ? html`<div class="ev-src muted small">${tn(ev.sources.length, 'Source', 'Sources')}: ${ev.sources.map((s, i) => html`${i ? '; ' : ''}${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>` : s.title || ''}${s.page ? `, ${s.page}` : ''}`)}</div>` : ''}
      ${ev.research ? html`<div class="ev-research"><a href="#finding-${ev.research.id}" data-finding="${ev.research.id}">${ev.researchPlace !== undefined ? t('Checked in records') : t('From research')}</a> ${confidenceBadge(ev.research.confidence)}</div>` : ''}</div></li>`;
}

function timeline(p) {
  const birth = D.birthEvent(p)?.date;
  const rows = [];
  const seen = new Set();
  for (const ev of arr(p.events)) {
    if (!ev || typeof ev !== 'object') continue;
    // an event with nothing in it (an occupation with no title, no date, no place) says nothing
    if (!['birth', 'death', 'burial', 'cremation'].includes(ev.type) && dateKey(ev.date) == null && !ev.date?.raw && !(ev.value && String(ev.value).trim()) && !ev.place && !ev.placeLabel && !ev.subtype) continue;
    const sig = JSON.stringify([ev.type, ev.date?.raw, ev.place, ev.value, ev.placeLabel]);
    if (seen.has(sig)) continue; // the GEDCOM sometimes repeats events
    seen.add(sig);
    rows.push({ ev, own: true });
  }
  for (const f of D.spouseFamilies(p)) {
    const sp = D.spouseIn(f, p);
    for (const ev of arr(f.events)) rows.push({ ev, who: sp ? html`<a href="#/person/${encodeURIComponent(sp.id)}">${D.displayName(sp)}</a>` : '' });
    for (const c of D.childrenOf(f)) {
      const cb = D.birthEvent(c);
      if (D.isPrivate(c) || !cb?.date?.year) continue;
      rows.push({ ev: { type: 'birth', date: cb.date, place: cb.place, placeLabel: cb.placeLabel }, family: true,
        label: relWord(c, t('Birth of a son'), t('Birth of a daughter'), t('Birth of a child')), who: html`<a href="#/person/${encodeURIComponent(c.id)}">${D.displayName(c)}</a>` });
    }
  }
  // research events: when the tree already has the same event, mark that row as checked instead of adding a duplicate
  const ONCE = new Set(['birth', 'baptism', 'christening', 'death', 'burial', 'cremation']);
  for (const ev of researchTimelineEvents(p)) {
    const k = dateKey(ev.date);
    const same = rows.find((r) => !r.family && !r.ev.research && r.ev.type === ev.type &&
      ((dateKey(r.ev.date) != null && dateKey(r.ev.date) === k) || (dateKey(r.ev.date) == null && (ONCE.has(ev.type) || ev.type === 'marriage'))));
    if (same) same.ev = { ...same.ev, date: same.ev.date?.year ? same.ev.date : ev.date, research: ev.research, researchPlace: ev.placeLabel };
    else rows.push({ ev, own: true });
  }
  const order = { birth: 0, baptism: 1, christening: 1, death: 8, cremation: 9, burial: 9 };
  rows.sort((a, b) => {
    const ka = dateKey(a.ev.date), kb = dateKey(b.ev.date);
    if (ka != null && kb != null && ka !== kb) return ka - kb;
    // undated events: birth first, death/burial last, others in between by date where known
    const oa = order[a.ev.type] ?? (a.family ? 5 : 4), ob = order[b.ev.type] ?? (b.family ? 5 : 4);
    if (ka == null || kb == null) {
      if (a.own && a.ev.type === 'birth') return -1;
      if (b.own && b.ev.type === 'birth') return 1;
      if (oa >= 8 || ob >= 8) return oa - ob;
      if (ka == null && kb == null) return oa - ob;
      return ka == null ? 1 : -1;
    }
    return oa - ob;
  });
  if (!rows.length) return '';
  return html`<section class="panel" aria-labelledby="h-timeline"><h2 id="h-timeline">${t('Life events')}</h2>
    <ol class="timeline">${rows.map((r) => {
      return eventRow(r.ev, birth, { who: r.who, family: r.family, label: r.label });
    })}</ol></section>`;
}

function familySection(p) {
  const { full, half, other } = D.siblings(p);
  const fams = D.spouseFamilies(p);
  const groups = [];

  // each set of parents under its own heading: parents (by birth), adoptive, step, foster
  const byKind = new Map();
  for (const f of D.parentFamilies(p)) {
    const k = D.parentKind(p, f.id);
    const list = byKind.get(k) || byKind.set(k, []).get(k);
    for (const id of [f.husband, f.wife]) { const x = D.person(id); if (x && !list.includes(x)) list.push(x); }
  }
  for (const k of ['birth', 'adopted', 'step', 'foster']) {
    const list = byKind.get(k);
    if (!list?.length) continue;
    const [head, father, mother, parent] = D.PARENT_WORDS[k].map((w) => t(w));
    groups.push(html`<div class="fam-group"><h3>${head}</h3><div class="cards">${list.map((x) => personCard(x, relWord(x, father, mother, parent)))}</div></div>`);
  }
  if (full.length || half.length || other.length) {
    const word = { step: [t('Stepbrother'), t('Stepsister'), t('Step-sibling')], foster: [t('Foster brother'), t('Foster sister'), t('Foster sibling')] };
    groups.push(html`<div class="fam-group"><h3>${t('Siblings')}</h3><div class="cards">${full.map((x) => personCard(x, relWord(x, t('Brother'), t('Sister'), t('Sibling'))))}${half.map((x) => personCard(x, relWord(x, t('Half-brother'), t('Half-sister'), t('Half-sibling'))))}${other.map(({ p: x, kind }) => personCard(x, relWord(x, ...word[kind])))}</div></div>`);
  }
  for (const f of fams) {
    const sp = D.spouseIn(f, p);
    const marr = arr(f.events).find((e) => e?.type === 'marriage');
    const div = arr(f.events).find((e) => e?.type === 'divorce');
    const kids = D.childrenOf(f);
    const bits = [];
    if (marr?.date) bits.push(t('married {date}', { date: formatDate(marr.date) }));
    else if (marr) bits.push(t('married'));
    if (div) bits.push(div.date ? t('divorced {date}', { date: formatDate(div.date) }) : t('divorced'));
    groups.push(html`<div class="fam-group">
      <h3>${sp ? relWord(sp, t('Husband'), t('Wife'), t('Spouse')) : t('Family')}${bits.length ? html` <span class="muted">· ${bits.join(', ')}</span>` : ''}</h3>
      <div class="cards">${sp ? personCard(sp, marr?.placeLabel ? placeName(marr.placeLabel) : '') : ''}</div>
      ${kids.length ? html`<h4>${sp ? t('Children with {name}', { name: D.givenName(sp).split(' ')[0] }) : t('Children')}</h4>
        <div class="cards">${kids.map((x) => personCard(x, relWord(x, t('Son'), t('Daughter'), t('Child'))))}</div>` : ''}
    </div>`);
  }
  if (!groups.length) return '';
  return html`<section class="panel" aria-labelledby="h-family"><h2 id="h-family">${t('Family')}</h2>${groups}</section>`;
}

// When a photo was taken, best first: a date the dating system confirmed (written on the photo, set by
// hand), the source's own date (unless it is really a scan/upload date, or later than the person's death, or
// far outside the estimate), then the dating system's estimate, which is marked as not confirmed.
// Returns null when nothing is known.
export function photoDate(m, p) {
  const est = m?.dateEstimate;
  if (est?.year && est.confidence === 'confirmed') {
    const t = est.label || String(est.year);
    return { kind: 'confirmed', text: t, short: String(est.year), year: est.year, from: est.from ?? est.year, to: est.to ?? est.year };
  }
  // the source's own date (from the site the photo came from, a caption's year …), unless the
  // dating found it is a scan date; geniDatePlausible is the name in data stored before
  const plausible = (est?.sourceDatePlausible ?? est?.geniDatePlausible) !== false;
  let src = m?.taken?.raw && plausible ? m.taken : null;
  const dy = D.deathEvent(p)?.date?.year;
  if (src && dy && src.year && src.year > dy) src = null;
  if (src && est?.year && src.year && (src.year < est.from - 1 || src.year > est.to + 1)) src = null;
  if (src) return { kind: 'dated', text: src.raw, short: src.year ? String(src.year) : src.raw, year: src.year || null, iso: src.iso };
  if (est?.year && (est.confidence === 'probable' || est.confidence === 'possible')) {
    const from = est.from ?? est.year, to = est.to ?? est.year;
    const range = from === to ? String(from) : `${from}–${to}`;
    return { kind: est.confidence, year: est.year, from, to, range, basis: est.basis || '',
      text: est.confidence === 'probable' ? t('probably {range}', { range }) : t('possibly {range}', { range }), short: t('c. {year}', { year: est.year }) };
  }
  return null;
}
export const isEstimate = (d) => d?.kind === 'probable' || d?.kind === 'possible';

/** What is known about a photo, under it. page: on its own page (views/photo.js), which has its own links. */
export function photoCaption(m, p, { page = false } = {}) {
  const tagged = arr(m.tagged).map((id) => D.person(id)).filter(Boolean);
  const d = photoDate(m, p);
  const lines = [];
  if (!page) lines.push(html`<strong class="lb-title">${m.caption || m.title || (p ? D.displayName(p) : t('Photo'))}</strong>`);
  const meta = [d && !isEstimate(d) ? t('Dated {date}', { date: d.text }) : null, m.location ? tidy(m.location) : null, m.event || null].filter(Boolean);
  if (meta.length) lines.push(html`<span class="lb-meta">${meta.join(' · ')}</span>`);
  if (isEstimate(d)) {
    const v = { year: d.from === d.to ? d.from : d.year, from: d.from, to: d.to, basis: d.basis ? d.basis.charAt(0).toLowerCase() + d.basis.slice(1).replace(/\.$/, '') : '' };
    const taken = d.kind === 'probable'
      ? (d.from === d.to ? t('Probably taken in {year}.', v) : t('Probably taken between {from} and {to} (best guess c. {year}).', v))
      : (d.from === d.to ? t('Possibly taken in {year}.', v) : t('Possibly taken between {from} and {to} (best guess c. {year}).', v));
    lines.push(html`<span class="lb-meta lb-est"><span class="est-badge est-${d.kind}">${d.kind === 'probable' ? t('Probable date') : t('Possible date')}</span>
      ${taken} ${d.basis ? t('An estimate, not confirmed; based on {basis}.', v) : t('An estimate, not confirmed.')}</span>`);
  }
  if (tagged.length) {
    lines.push(html`<span class="lb-tagged">${th('In this photo: {names}', { names: html`${tagged.map((x, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(x.id)}" data-person="${x.id}">${D.displayName(x)}</a>`)}` })}${m.taggedOutsideTree ? html` <span class="muted">${t('+{n} not in this tree', { n: m.taggedOutsideTree })}</span>` : ''}</span>`);
  }
  // why the tags were changed is a note for the people who edit, not for every reader
  if (m.tagNote && API.helps()) lines.push(html`<span class="lb-meta muted">${t('Tags corrected: {note}', { note: m.tagNote })}</span>`);
  // contributors mark who is in it (server: /api/photos/…)
  const key = D.mediaKey(m), canMark = API.helps() && API.hasServer() && key;
  if (key && !page) lines.push(html`<span class="lb-meta"><a href="${D.photoHref(key)}">${t('Page of this photo')}</a>${canMark ? html` · <a href="${D.photoHref(key)}/who">${t('Mark who is in this photo')}</a>` : ''}</span>`);
  if (API.hasServer() && API.currentRole() && D.mediaKey(m)) lines.push(html`<div class="lb-talk" data-photo="${D.mediaKey(m)}"></div>`);
  if (m.uploadedBy || m.attribution) lines.push(html`<span class="lb-credit muted">${m.attribution ? `© ${m.attribution}` : m.origin === 'upload' || D.systemHidden(m.origin) ? t('Added by {name}', { name: m.uploadedBy }) : t('Shared on {system} by {name}', { system: D.systemLabel(m.origin), name: m.uploadedBy })}${m.sourceUrl ? html` · <a href="${m.sourceUrl}" target="_blank" rel="noopener noreferrer">${m.album || t('source')} ↗</a>` : ''}</span>`);
  return html`${lines}`;
}

/** A person's photos oldest first; undated ones after the dated, in the order they came. */
export function photosInOrder(p) {
  const ph = D.photos(p);
  const year = (m) => { const d = photoDate(m, p); return d ? (d.year ?? d.from ?? null) : null; };
  return ph.map((m, i) => ({ m, i, y: year(m) }))
    .sort((a, b) => (a.y == null) - (b.y == null) || (a.y ?? 0) - (b.y ?? 0) || a.i - b.i)
    .map((x) => x.m);
}

const GALLERY_FIRST = 12;   // more than this (and a few): the rest behind "Show all"; styles.css hides them

function gallery(p) {
  const ph = photosInOrder(p);
  if (!ph.length) return '';
  const more = ph.length > GALLERY_FIRST + 3;
  return html`<section class="panel person-photos" aria-labelledby="h-photos"><h2 id="h-photos">${t('Photos')} <span class="muted">(${ph.length})</span></h2>
    <ul class="gallery${more ? ' gallery-cut' : ''}">${ph.map((m, i) => {
      const n = arr(m.tagged).length;
      const d = photoDate(m, p);
      const label = [m.caption || m.title, d ? (isEstimate(d) ? t('{date}, estimated', { date: d.text }) : t('dated {date}', { date: d.text })) : null, n > 1 ? tn(n, '{n} person', '{n} people') : null].filter(Boolean).join(', ');
      const open = { i: i + 1, n: ph.length, label };
      return html`<li><button type="button" class="gallery-item" data-index="${i}" aria-label="${label ? t('Open photo {i} of {n}: {label}', open) : t('Open photo {i} of {n}', open)}">
      <img src="${D.thumbUrl(m)}" alt="${m.caption || m.title || ''}" loading="lazy" decoding="async">
      ${d || n > 1 ? html`<span class="gallery-meta${isEstimate(d) ? ' est' : ''}" aria-hidden="true">${d ? (isEstimate(d) ? `≈ ${d.year}` : d.short) : ''}${n > 1 ? html`${d ? ' · ' : ''}${tn(n, '{n} person', '{n} people')}` : ''}</span>` : ''}</button></li>`;
    })}</ul>
    ${more ? html`<p class="gallery-more"><button type="button" class="btn" data-show-all-photos aria-expanded="false">${t('Show all {n} photos', { n: ph.length })}</button></p>` : ''}</section>`;
}

function storySection(p) {
  if (!p.story) return '';
  return html`<section class="panel prose life-story" aria-labelledby="h-story"><h2 id="h-story">${t('Life story')}</h2>${storyHtml(p, p.story)}${asWritten(p.written?.story)}</section>`;
}

function aboutSection(p) {
  const about = typeof p.about === 'string' ? p.about.trim() : Array.isArray(p.about) ? p.about.join('\n\n').trim() : '';
  const notes = arr(p.notes).filter((n) => typeof n === 'string' && n.trim());
  if (!about && !notes.length) return '';
  const paras = (t) => t.split(/\n{2,}/).map((para) => html`<p>${raw(String(html`${para}`).replace(/\n/g, '<br>'))}</p>`);
  return html`<section class="panel prose" aria-labelledby="h-about"><h2 id="h-about">${t('About')}</h2>
    ${about ? paras(about) : ''}${asWritten(p.written?.about)}
    ${notes.length ? html`<h3>${t('Notes')}</h3>${notes.map(paras)}${asWritten(p.written?.notes)}` : ''}</section>`;
}

function attributesSection(p) {
  const attrs = Object.entries(p.attributes && typeof p.attributes === 'object' ? p.attributes : {}).filter(([, v]) => v != null && v !== '');
  const other = arr(p.otherNames).filter((n) => n?.full);
  if (!attrs.length && !other.length && !p.name?.nickname) return '';
  return html`<section class="panel" aria-labelledby="h-facts"><h2 id="h-facts">${t('Facts')}</h2><dl class="facts">
    ${p.name?.nickname ? html`<dt>${t('Nickname')}</dt><dd>${p.name.nickname}</dd>` : ''}
    ${other.length ? html`<dt>${t('Also known as')}</dt><dd>${other.map((n, i) => html`${i ? ', ' : ''}${tidy(n.full)}${n.note ? html` <span class="muted">(${n.note})</span>` : ''}`)}</dd>` : ''}
    ${attrs.map(([k, v]) => html`<dt>${humanize(k)}</dt><dd>${typeof v === 'object' ? JSON.stringify(v) : v}</dd>`)}
  </dl></section>`;
}

// structured occupations and residences (built by scripts/life-facts.mjs)
function yearsLabel(x) {
  const ys = arr(x.years);
  if (!ys.length) return html`<span class="muted">${t('undated')}</span>`;
  return ys.length <= 3 ? ys.join(', ') : `${x.from}–${x.to}`;
}
const shortDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s.iso || '')
  ? new Date(s.iso + 'T12:00:00').toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : s.date);
function lifeSources(x, p) {
  const yr = (s) => (String(s.date || '').match(/\b\d{4}\b/) || [null])[0];
  // a source the site does not name (site.hideSystems) is left out
  const sources = arr(x.sources).filter((s) => !D.systemHidden(s.origin));
  if (!sources.length) return x.confidence ? html`<div class="lf-src">${confidenceBadge(x.confidence)}</div>` : '';
  const count = {};
  for (const s of sources) if (yr(s)) count[yr(s)] = (count[yr(s)] || 0) + 1;
  const links = sources.map((s) => {
    // the year is enough, unless two records share it: then the full date
    const label = s.origin !== 'research' && D.meta()?.systems?.[s.origin] ? D.systemLabel(s.origin) : !yr(s) ? t('record') : count[yr(s)] > 1 ? shortDate(s) : yr(s);
    if (s.origin === 'research' && s.foundOn === p.id) return html`<a href="#finding-${s.findingId}" data-finding="${s.findingId}" title="${s.title || ''}">${label}</a>`;
    if (s.origin === 'research') {
      const on = D.person(s.foundOn);
      return html`<a href="#/person/${encodeURIComponent(s.foundOn)}" title="${on ? t("{title} (on {name}'s page)", { title: s.title || '', name: D.displayName(on) }) : s.title || ''}">${label}</a>`;
    }
    return s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer" title="${s.title || t('From the profile')}">${label}</a>` : label;
  });
  return html`<div class="lf-src">${tn(links.length, 'Source', 'Sources')}: ${links.map((l, i) => html`${i ? ', ' : ''}${l}`)}${x.confidence ? html` ${confidenceBadge(x.confidence)}` : ''}</div>`;
}
function workAndHomesSection(p) {
  const occ = arr(p.occupations), res = arr(p.residences);
  if (!occ.length && !res.length) return '';
  const item = (years, main, sub, x) => html`<li><span class="lf-years">${years}</span><div class="lf-body">${main}${sub ? html`<div class="muted">${sub}</div>` : ''}${lifeSources(x, p)}</div></li>`;
  return html`<section class="panel" aria-labelledby="h-work"><h2 id="h-work">${t('Work and homes')}</h2>
    ${occ.length ? html`<h3>${t('Occupations')}</h3><ol class="lifefacts">${occ.map((x) => item(yearsLabel(x),
      html`<strong>${x.former ? t('Former {title}', { title: x.title }) : cap(x.title)}</strong>${arr(x.originals).length ? html` <span class="muted">(${x.originals.join(', ')})</span>` : ''}`,
      arr(x.places).map(placeName).join('; '), x))}</ol>` : ''}
    ${res.length ? html`<h3>${t('Residences')}</h3><ol class="lifefacts">${res.map((x) => item(yearsLabel(x),
      html`<strong>${placeName(x.place)}</strong>`, arr(x.addresses).join('; '), x))}</ol>` : ''}
  </section>`;
}

// people added from the research (data/additions.json): which findings they rest on
function addedFromSection(p) {
  if (p.source !== 'research') return '';
  const fs_ = arr(p.addedFrom?.findings);
  return html`<section class="panel" aria-labelledby="h-added"><h2 id="h-added">${t('Added from the research')}</h2>
    <p class="muted small">${t('Not in the imported family trees. Added from these research findings:')}</p>
    <ul class="added-from">${fs_.map((f) => html`<li>${f.on
      ? html`<a href="#/person/${encodeURIComponent(f.on)}" title="${t("On {name}'s page", { name: D.displayName(D.person(f.on)) || '' })}">${f.title}</a>`
      : f.title} ${confidenceBadge(f.confidence)}${f.on && D.person(f.on) ? html` <span class="muted small">${t("on {name}'s page", { name: D.displayName(D.person(f.on)) })}</span>` : ''}</li>`)}</ul></section>`;
}

// films and sound recordings: played in the page (the server answers Range requests, so they seek)
function filmsSection(p) {
  const items = arr(p.media).filter((m) => m && m.local && (m.kind === 'video' || m.kind === 'audio'));
  if (!items.length) return '';
  return html`<section class="panel" aria-labelledby="h-films"><h2 id="h-films">${t('Films & recordings')}</h2>
    <ul class="films">${items.map((m) => html`<li>${m.kind === 'video'
      ? html`<video controls preload="metadata" src="${D.mediaUrl(m)}"></video>`
      : html`<audio controls preload="metadata" src="${D.mediaUrl(m)}"></audio>`}
      <div>${m.title || m.caption || ''}${m.taken?.raw ? html` <span class="muted">(${m.taken.raw})</span>` : ''}</div></li>`)}</ul></section>`;
}

function sourcesSection(p) {
  const sources = arr(p.sources).filter(Boolean);
  // a reference to a document on a source the site does not name is nothing to show
  const docs = arr(p.media).filter((m) => m && m.kind && !['photo', 'video', 'audio'].includes(m.kind) && !(m.kind === 'document-ref' && D.systemHidden(m.origin)));
  if (!sources.length && !docs.length) return '';
  return html`<section class="panel" aria-labelledby="h-sources"><h2 id="h-sources">${t('Sources & documents')}</h2>
    ${sources.length ? html`<ol class="sources">${sources.map((s) => html`<li>
      ${s.title ? html`<strong>${s.title}</strong>` : ''}${s.page ? html` <span class="muted">${s.page}</span>` : ''}
      ${s.date ? html` <span class="muted">(${formatDate(s.date)})</span>` : ''}
      ${arr(s.text).length ? html`<div class="muted">${arr(s.text).join(' · ')}</div>` : ''}
      ${s.url ? html`<div><a href="${s.url}" rel="noopener noreferrer" target="_blank">${s.url}</a></div>` : ''}</li>`)}</ol>` : ''}
    ${docs.length ? html`<ul class="docs">${docs.map((m) => html`<li><span aria-hidden="true">📄</span>
      ${m.local ? html`<a href="${D.mediaUrl(m)}" target="_blank" rel="noopener">${m.title || t('Document')}</a>` : (m.title || t('Document'))}
      ${m.kind === 'document-ref' ? html` <span class="muted">${t('(reference on {system}, no file in the export)', { system: D.systemLabel(m.origin) })}</span>` : ''}</li>`)}</ul>` : ''}
  </section>`;
}

function contactSection(p) {
  if (!D.showContact()) return '';
  const c = p.contact && typeof p.contact === 'object' ? p.contact : {};
  const emails = arr(c.emails), phones = arr(c.phones), addrs = arr(c.addresses);
  if (!emails.length && !phones.length && !addrs.length) return '';
  const fmtAddr = (a) => (typeof a === 'string' ? a : [a?.line, a?.street, a?.postcode, a?.city, a?.region, a?.country].filter(Boolean).join(', '));
  return html`<section class="panel" aria-labelledby="h-contact"><h2 id="h-contact">${t('Contact')} <span class="badge">${t('private')}</span></h2><dl class="facts">
    ${emails.length ? html`<dt>${t('Email')}</dt><dd>${emails.map((e, i) => html`${i ? ', ' : ''}<a href="mailto:${e}">${e}</a>`)}</dd>` : ''}
    ${phones.length ? html`<dt>${t('Phone')}</dt><dd>${phones.join(', ')}</dd>` : ''}
    ${addrs.length ? html`<dt>${t('Address')}</dt><dd>${addrs.map((a, i) => html`${i ? raw('<br>') : ''}${fmtAddr(a)}`)}</dd>` : ''}
  </dl></section>`;
}

/** Whether the reader may write to others here: signed in, and not a guest of the public demo. */
const mayTalk = () => API.hasServer() && API.currentRole() && !API.isGuest();

/** What is done less often, under one button: adding a relative, the files, and everything to print. */
function moreMenu(p) {
  const id = encodeURIComponent(p.id);
  return html`<details class="more-menu"><summary class="btn">${t('More')}</summary><div class="more-items">
    ${API.canEdit() ? html`<button type="button" data-add-relative>${t('Add relative')}</button>
      ${(p.media || []).some((m) => m?.id) ? html`<button type="button" data-manage-media>${t('Change or remove files')}</button>` : ''}` : ''}
    ${API.helps() && API.hasServer() ? html`<button type="button" data-add-role>${t('Add a role in a world event')}</button>` : ''}
    ${mayTalk() ? html`<button type="button" data-ask>${t('Ask someone about them')}</button>` : ''}
    <button type="button" data-print>${t('Print this page')}</button>
    <a href="#/book/${id}">${t('Family book')}</a>
    <a href="#/poster/${id}">${t('Pedigree poster')}</a>
  </div></details>`;
}

/** The life in a few sentences, for someone nobody has written about. */
function briefSection(p) {
  if (p.story || arr(p.about).length || (typeof p.about === 'string' && p.about.trim())) return '';
  const lines = lifeBrief(p);
  return lines.length ? html`<p class="person-brief">${lines.join(' ')}</p>` : '';
}

/** Links to the parts of a page with many of them. */
function onThisPage(p) {
  const photos = D.photos(p).length, findings = arr(p.research?.findings).length;
  if (photos + findings < 6) return '';
  const to = [photos ? ['h-photos', t('Photos')] : null, ['h-family', t('Family')], ['h-timeline', t('Life events')],
    API.hasServer() ? ['h-mem', t('Memories')] : null, findings ? ['h-research', t('Research')] : null].filter(Boolean);
  return html`<nav class="on-page no-print" aria-label="${t('On this page')}">${to.map(([h, label]) => html`<button type="button" class="chip" data-jump="${h}">${label}</button>`)}</nav>`;
}

export function renderPerson(app, id) {
  const p = D.person(id);
  if (!p) {
    // a person merged into another: their page is the other's now
    const to = D.mergedInto(id);
    if (to) { location.replace(`#/person/${encodeURIComponent(to)}`); return; }
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Person not found')}</h1><p>${th('No one with id {id} is in this tree.', { id: html`<code>${id}</code>` })}</p><p><a href="#/">${t('Go to the start page')}</a></p></section>`);
    document.title = `${t('Person not found')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
    return;
  }
  const priv = D.isPrivate(p);
  const ph = priv ? null : D.primaryPhoto(p);
  const married = D.marriedSurname(p);
  const birth = D.birthEvent(p), death = D.deathEvent(p);
  const age = !priv && birth?.date && death?.date ? ageBetween(birth.date, death.date) : null;
  const lastJob = [...arr(p.occupations)].filter((x) => !x.former).sort((a, b) => (b.to ?? -1) - (a.to ?? -1))[0];
  const occupation = lastJob ? cap(lastJob.title) : arr(p.events).find((e) => e?.type === 'occupation' && e.value)?.value;

  const nameLine = [];
  if (married) nameLine.push(th('Married name: {name}', { name: html`<strong>${D.givenName(p)} ${married}</strong>` }));
  if (married && D.surname(p)) nameLine.push(th('born {name}', { name: html`<strong>${D.surname(p)}</strong>` }));
  // links to the person elsewhere (Geni, a family website …): a line under the buttons, not more buttons
  const outLinks = priv ? [] : arr(p.links).filter((l) => /^https?:\/\//.test(l?.url || ''));

  app.innerHTML = String(html`
  <article class="person">
    <header class="person-head sex-${p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u'}">
      ${ph ? html`<button type="button" class="person-photo" data-open-photo aria-label="${t('Enlarge photo')}"><img src="${D.portraitUrl(p, ph)}" alt="${t('Photo of {name}', { name: D.displayName(p) })}"></button>`
        : html`<div class="person-photo"><img src="${D.silhouette(p)}" alt=""></div>`}
      <div class="person-title">
        <h1 tabindex="-1">${D.displayName(p)}</h1>
        ${nameLine.length ? html`<p class="name-line">${nameLine.map((x, i) => html`${i ? ' · ' : ''}${x}`)}</p>` : ''}
        <p class="life">${D.lifeYears(p)}${age != null ? html` <span class="muted">${t('(aged {age})', { age })}</span>` : ''}</p>
        ${!priv && birth?.placeLabel ? html`<p class="muted">${t('Born in {place}', { place: placeName(birth.placeLabel) })}</p>` : ''}
        ${!priv && occupation ? html`<p class="muted">${tidy(occupation)}</p>` : ''}
        ${editedLine(p)}
        ${youLine(p)}
        <div class="actions no-print">
          <a class="btn" href="#/tree/${encodeURIComponent(p.id)}">${t('View in tree')}</a>
          ${priv ? '' : html`<a class="btn" href="#/map?person=${encodeURIComponent(p.id)}">${t('Show on map')}</a>`}
          ${API.canEdit() ? html`<button type="button" class="btn" data-edit>${t('Edit details')}</button>
            <button type="button" class="btn" data-add-media>${t('Add photos or files')}</button>` : API.canSend() ? html`<button type="button" class="btn" data-add-media>${t('Send photos')}</button>` : ''}
          ${mayTalk() && !API.isAdmin() ? html`<button type="button" class="btn" data-suggest>${t('Something wrong?')}</button>` : ''}
          ${moreMenu(p)}
        </div>
        ${outLinks.length ? html`<p class="out-links muted small">${th('Also on {links}', { links: html`${outLinks.map((l, i) => html`${i ? (i === outLinks.length - 1 ? ` ${t('and')} ` : ', ') : ''}<a href="${l.url}" target="_blank" rel="noopener noreferrer">${l.label}<span aria-hidden="true"> ↗</span></a>`)}` })}</p>` : ''}
      </div>
    </header>
    ${priv ? html`<p class="notice">${t('This person is probably living. Their details are hidden in the public version of this site.')}</p>` : ''}
    ${priv ? '' : briefSection(p)}
    ${priv ? '' : onThisPage(p)}
    ${priv ? familySection(p) : html`${gallery(p)}<div class="person-grid">
      <div class="col-main">
        ${addedFromSection(p)}
        ${storySection(p)}
        ${aboutSection(p)}
        ${API.hasServer() ? html`<section class="panel person-roles" aria-labelledby="h-roles" hidden></section>` : ''}
        ${timeline(p)}
        ${API.hasServer() ? html`<section class="panel memories" aria-labelledby="h-mem"><h2 id="h-mem">${t('Memories')}</h2><div class="mem-body" data-person="${p.id}"><p class="muted">${t('Loading…')}</p></div></section>` : ''}
        ${researchPanel(p)}
        ${recordNotes(p)}
      </div>
      <div class="col-side">
        ${familySection(p)}
        ${workAndHomesSection(p)}
        ${attributesSection(p)}
        ${filmsSection(p)}
        ${sourcesSection(p)}
        ${contactSection(p)}
      </div>
    </div>`}
  </article>`);

  const rolesEl = app.querySelector('.person-roles');
  if (rolesEl) import('../roles.js').then((m) => {
    m.mountRoles(rolesEl, p).catch(() => {});   // the page stands without them
    app.querySelector('[data-add-role]')?.addEventListener('click', (e) => m.openRoleForm(p, { opener: e.currentTarget, done: () => m.mountRoles(rolesEl, p) }));
  });
  const memEl = app.querySelector('.mem-body[data-person]');
  if (memEl) import('../memories.js').then((mm) => mm.mountMemories(memEl, { person: p.id }));
  const ph2 = priv ? [] : photosInOrder(p);
  const items = ph2.map((m) => ({ src: D.mediaUrl(m), title: m.title || D.displayName(p), caption: String(photoCaption(m, p)), boxes: D.boxesFor(m) }));
  // closing the viewer goes back to the photo last shown, not the one first opened
  const lbOpts = { openerFor: (i) => app.querySelector(`.gallery-item[data-index="${i}"]`) };
  app.querySelectorAll('.gallery-item').forEach((b) => b.addEventListener('click', () => openLightbox(items, +b.dataset.index, b, lbOpts)));
  const hp = app.querySelector('[data-open-photo]');
  if (hp) hp.addEventListener('click', () => openLightbox(items, Math.max(0, ph2.indexOf(ph)), hp));
  app.querySelector('[data-show-all-photos]')?.addEventListener('click', (e) => {
    app.querySelector('.gallery-cut')?.classList.remove('gallery-cut');
    e.currentTarget.closest('.gallery-more').remove();
    app.querySelector(`.gallery-item[data-index="${GALLERY_FIRST}"]`)?.focus();
  });
  app.querySelectorAll('[data-finding]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const el = document.getElementById(`finding-${a.dataset.finding}`);
    if (el) { el.closest('details')?.setAttribute('open', ''); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
  }));
  const menu = app.querySelector('.more-menu');
  // opened near the edge of the screen, the menu moves in from it
  menu?.addEventListener('toggle', () => {
    const list = menu.querySelector('.more-items');
    list.style.left = '';
    const over = menu.open ? list.getBoundingClientRect().right - (document.documentElement.clientWidth - 8) : 0;
    if (over > 0) list.style.left = `${-over}px`;
  });
  // a choice closes the menu; so do Escape and a click beside it
  menu?.addEventListener('click', (e) => { if (e.target.closest('.more-items a, .more-items button')) menu.open = false; });
  menu?.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  menu?.addEventListener('focusout', (e) => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false; });
  app.querySelector('.person')?.addEventListener('click', (e) => { if (menu?.open && !menu.contains(e.target)) menu.open = false; });
  app.querySelectorAll('[data-jump]').forEach((b) => {
    const h = document.getElementById(b.dataset.jump);
    if (!h) { b.remove(); return; }
    b.addEventListener('click', () => { h.tabIndex = -1; h.focus({ preventScroll: true }); h.scrollIntoView({ block: 'start' }); });
  });
  app.querySelector('[data-print]')?.addEventListener('click', () => print());
  app.querySelector('[data-this-is-me]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const name = D.displayName(p);
    if (!confirm(API.isAdmin() ? t('Are you {name}? The site will start the tree from you.', { name })
      : t('Are you {name}? An admin confirms it, then the site starts the tree from you and shows how everyone is related to you.', { name }))) return;
    b.disabled = true;
    try {
      await API.api('/api/me/person', { method: 'POST', body: { person: p.id } });
      await API.connect();
      D.setMe(API.whoAmI().person);
      dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) { b.disabled = false; alert(err.message); }
  });
  const about = { person: p.id, name: D.displayName(p) };
  app.querySelector('[data-ask]')?.addEventListener('click', async (e) => { const b = e.currentTarget; (await import('./talk.js')).openAsk(about, b); });
  for (const b of app.querySelectorAll('[data-suggest]')) b.addEventListener('click', async () => (await import('./talk.js')).openSuggest(about, b));
  const load = () => import('./person-edit.js');
  app.querySelector('[data-history]')?.addEventListener('click', async (e) => { const b = e.currentTarget; (await load()).openHistory(p, b); });
  app.querySelector('[data-add-media]')?.addEventListener('click', async (e) => { const b = e.currentTarget; (await load()).openAddMedia(p, b); });
  if (API.canEdit()) {
    app.querySelector('[data-edit]')?.addEventListener('click', async (e) => (await load()).openEditPerson(p, e.currentTarget));
    app.querySelector('[data-add-relative]')?.addEventListener('click', async (e) => (await load()).openAddRelative(p, e.currentTarget));
    app.querySelector('[data-manage-media]')?.addEventListener('click', async (e) => (await load()).openManageMedia(p, e.currentTarget));
  }
  document.title = `${D.displayName(p)} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}
