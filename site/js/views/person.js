// Person profile page.

import { html, raw, th, t, tn, tidy, placeName, asWritten, formatDate, ageBetween, shortDay, humanize, cap, whoDid } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { openLightbox } from '../lightbox.js';
import { researchPanel, confidenceBadge, recordNotes, bindFindingImages, addFound } from './research.js';
import * as API from '../api.js';
import { basisWords } from '../photo-words.js';
import { storyHtml, storyPlain } from '../story.js';
import { relationship, toYou } from '../relationship.js';
import { couldBeYou } from '../life.js';
import { lifeBrief, opening } from '../brief.js';
import { lifeRows, surest } from '../life-rows.js';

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
    const v = { name: whoDid(p.addedBy.by), date: shortDay(p.addedBy.at) };
    bits.push(p.addedBy.by ? (p.addedBy.at ? t('Added on the site by {name}, {date}', v) : t('Added on the site by {name}', v))
      : p.addedBy.at ? t('Added on the site, {date}', v) : t('Added on the site'));
  }
  if (p.edited) {
    const v = { name: whoDid(p.edited.by), date: shortDay(p.edited.at) };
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
  census: N_('Census'), 'first communion': N_('First communion'), retirement: N_('Retirement'), title: N_('Title'), will: N_('Will'), probate: N_('Probate'),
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

/** A link to a finding, which opens it where the reader is (finding.js). */
const findingLink = (id, text, title = '') => html`<button type="button" class="linkish small-link" data-open-finding="${id}" aria-haspopup="dialog" ${title ? html`title="${title}"` : ''}>${text}</button>`;
/** One finding by a text, several by their numbers after it. */
const findingLinks = (found, one) => (found.length === 1 ? findingLink(found[0].id, one, found[0].title || '')
  : html`${one}: ${found.map((f, i) => html`${i ? ' ' : ''}<button type="button" class="linkish small-link num" data-open-finding="${f.id}" aria-haspopup="dialog" title="${f.title || ''}" aria-label="${t('Source: {title}', { title: f.title || t('Finding') })}">${i + 1}</button>`)}`);

function eventRow(row, birth, p) {
  const { type, fact, child, partner } = row;
  let label = EVENT_LABEL[type] ? t(EVENT_LABEL[type]) : humanize(type);
  if (row.subtype && type === 'event') label = cap(row.subtype);
  // a kind of event with no name of its own is called what the finding is called
  else if (row.fromResearch && !(EVENT_LABEL[type] && type !== 'event')) label = row.found[0].title || label;
  if (child) label = relWord(child, t('Birth of a son'), t('Birth of a daughter'), t('Birth of a child'));
  const what = [], under = [];
  let place = row.place ? placeName(row.place) : '', when = row.date ? formatDate(row.date) : '';
  if (fact) {
    if (arr(fact.years).length > 1) when = yearsLabel(fact);
    if (type === 'occupation') {
      what.push(html`<span class="ev-value">${fact.former ? t('Former {title}', { title: fact.title }) : cap(fact.title)}</span>${arr(fact.originals).length ? html` <span class="muted">(${fact.originals.join(', ')})</span>` : ''}`);
      place = arr(fact.places).map(placeName).join('; ');
    } else {
      what.push(html`<span class="ev-value">${place}</span>`);
      place = arr(fact.addresses).join('; ');
    }
  } else if (row.value && !['birth', 'death'].includes(type)) {
    // a value that starts with the label ("Baptised 5 May 1905 in …") does not repeat it
    let v = tidy(String(row.value));
    const lead = v.slice(0, label.length);
    if (lead.toLowerCase() === label.toLowerCase() && /^[\s,:.–-]/.test(v.slice(label.length) || ' ')) v = v.slice(label.length).replace(/^[\s,:.–-]+/, '');
    if (v) what.push(html`<span class="ev-value">${v}</span>`);
  } else if (type === 'residence' && place) { what.push(html`<span class="ev-value">${place}</span>`); place = ''; }
  const who = child || partner;
  if (who) what.push(html`${what.length ? ' ' : ''}<a class="small-link" href="#/person/${encodeURIComponent(who.id)}">${D.displayName(who)}</a>`);

  if (place) under.push(html`<div class="ev-place">${place}</div>`);
  if (row.recordPlace) under.push(html`<div class="ev-place">${t('In the record: {place}', { place: placeName(row.recordPlace) })}</div>`);
  for (const n of row.notes) under.push(html`<div class="ev-note muted">${n}</div>`);
  if (row.sources.length) {
    under.push(html`<div class="ev-src muted small">${tn(row.sources.length, 'Source', 'Sources')}: ${row.sources.map((s, i) => html`${i ? '; ' : ''}${s.url ? html`<a class="small-link" href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>` : s.title || ''}${s.page ? `, ${s.page}` : ''}`)}</div>`);
  }
  if (fact) under.push(lifeSources(fact, p));
  if (row.found.length) under.push(html`<div class="ev-research">${findingLinks(row.found, row.fromResearch ? t('From research') : t('Checked in records'))} ${confidenceBadge(surest(row.found))}</div>`);
  for (const s of row.says) {
    const v = { n: s.found.length, date: formatDate(s.date) };
    under.push(html`<div class="ev-research ev-says">${findingLinks(s.found, tn(s.found.length, 'A source says {date}', '{n} sources say {date}', v))} ${confidenceBadge(surest(s.found))}</div>`);
  }
  const age = birth && row.date && type !== 'birth' && !child ? ageBetween(birth, row.date) : null;
  return html`<li class="ev ev-${type}${child ? ' ev-family' : ''}">
    <span class="ev-icon" aria-hidden="true">${EVENT_ICON[type] || '•'}</span>
    <div class="ev-date">${when || html`<span class="muted">${t('Undated')}</span>`}${age != null ? html`<span class="ev-age">${t('age {age}', { age })}</span>` : ''}</div>
    <div class="ev-body">${row.entry && API.canEdit() ? html`<button type="button" class="btn btn-icon btn-quiet ev-about no-print" data-entry="${JSON.stringify(row.entry)}" data-label="${[label, when].filter(Boolean).join(', ')}" aria-label="${t('About this entry: {what}', { what: [label, when].filter(Boolean).join(', ') })}" title="${t('Where it comes from, correct it or take it away')}">⋯</button>` : ''}<strong>${label}</strong>${what.length ? html` ${what}` : ''}${under}</div></li>`;
}

/** The heading of a card, with what can be added to it beside it. */
const cardHead = (id, title, button = '') => html`<div class="panel-head"><h2 id="${id}">${title}</h2>${button}</div>`;

function timeline(p) {
  const rows = lifeRows(p), add = API.canEdit() ? html`<button type="button" class="btn btn-small no-print" data-add-event aria-label="${t('Add a life event')}">${t('Add')}</button>` : '';
  if (!rows.length && !add) return '';
  const birth = D.birthEvent(p)?.date || rows.find((r) => r.own && r.type === 'birth')?.date;
  return html`<section class="panel" aria-labelledby="h-timeline">${cardHead('h-timeline', t('Life events'), add)}
    ${rows.length ? html`<ol class="timeline">${rows.map((r) => eventRow(r, birth, p))}</ol>` : html`<p class="muted">${t('Nothing noted yet.')}</p>`}</section>`;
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
  // a parent nobody has added yet
  if (API.canEdit()) {
    const fam = D.parentFamilies(p).find((f) => D.parentKind(p, f.id) === 'birth'), father = D.person(fam?.husband), mother = D.person(fam?.wife);
    const ask = (rel, text) => html`<button type="button" class="btn btn-small" data-add-parent="${rel}">${text}</button>`;
    const missing = html`${father ? '' : ask('father', t('Add father'))}${mother ? '' : ask('mother', t('Add mother'))}`;
    if (!father && !mother) groups.unshift(html`<div class="fam-group"><h3>${t('Parents')}</h3><p class="fam-missing no-print"><span class="muted">${t('Not known')}</span> ${missing}</p></div>`);
    else if (!father || !mother) groups.splice(1, 0, html`<p class="fam-missing no-print">${missing}</p>`);   // under the one there is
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
  // a date that is only numbers is written out
  const ymd = /^(\d{4})-(\d\d)-(\d\d)$/.exec(src?.raw || '');
  if (src) return { kind: 'dated', text: ymd ? formatDate({ iso: src.raw, year: +ymd[1], month: +ymd[2], day: +ymd[3] }) : src.raw, short: src.year ? String(src.year) : src.raw, year: src.year || null, iso: src.iso };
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
    const v = { year: d.from === d.to ? d.from : d.year, from: d.from, to: d.to, basis: basisWords(d.basis) };
    const taken = d.kind === 'probable'
      ? (d.from === d.to ? t('Probably taken in {year}.', v) : t('Probably taken between {from} and {to} (best guess c. {year}).', v))
      : (d.from === d.to ? t('Possibly taken in {year}.', v) : t('Possibly taken between {from} and {to} (best guess c. {year}).', v));
    lines.push(html`<span class="lb-meta lb-est"><span class="est-badge est-${d.kind}">${d.kind === 'probable' ? t('Probable date') : t('Possible date')}</span>
      ${taken} ${d.basis ? t('An estimate, not confirmed; based on {basis}.', v) : t('An estimate, not confirmed.')}</span>`);
  }
  if (tagged.length) {
    lines.push(html`<span class="lb-tagged">${th('In this photo: {names}', { names: html`${tagged.map((x, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(x.id)}" data-person="${x.id}">${D.displayName(x)}</a>`)}` })}${m.taggedOutsideTree ? html` <span class="muted">${t('+{n} not in this tree', { n: m.taggedOutsideTree })}</span>` : ''}</span>`);
  }
  // a picture from the research names nobody: say whom it has to do with, as its page does (photo-origin.js)
  const of = !page && m.found ? D.person(m.found.person) : null, found = arr(of?.research?.findings).find((f) => f.id === m.found.finding);
  if (of && found && !D.isPrivate(of)) lines.push(html`<span class="lb-meta">${th('It came with this finding about {name}: {finding}', { name: html`<a href="#/person/${encodeURIComponent(of.id)}" data-person="${of.id}">${D.displayName(of)}</a>`, finding: found.title })}</span>`);
  // why the tags were changed is a note for the people who edit, not for every reader
  if (m.tagNote && API.helps()) lines.push(html`<span class="lb-meta muted">${t('Tags corrected: {note}', { note: m.tagNote })}</span>`);
  // contributors mark who is in it (server: /api/photos/…)
  const key = D.mediaKey(m), canMark = API.helps() && API.hasServer() && key;
  if (key && !page) lines.push(html`<span class="lb-meta"><a href="${D.photoHref(key)}">${t('Page of this photo')}</a>${canMark ? html` · <a href="${D.photoHref(key)}/who">${t('Mark who is in this photo')}</a>` : ''}</span>`);
  if (API.hasServer() && API.currentRole() && D.mediaKey(m)) lines.push(html`<div class="lb-talk" data-photo="${D.mediaKey(m)}"></div>`);
  // where an imported photo comes from, and who shared it there, is on its own page (photo-origin.js)
  if (m.origin === 'upload' && m.uploadedBy) lines.push(html`<span class="lb-credit muted">${t('Added by {name}', { name: m.uploadedBy })}</span>`);
  return html`${lines}`;
}

/**
 * A person's photos oldest first; undated ones after the dated, in the order they came. With the photographs the
 * research found about them, which name nobody.
 */
export function photosInOrder(p) {
  const ph = [...D.photos(p), ...D.foundPhotos(p)];
  const year = (m) => { const d = photoDate(m, p); return d ? (d.year ?? d.from ?? null) : null; };
  return ph.map((m, i) => ({ m, i, y: year(m) }))
    .sort((a, b) => (a.y == null) - (b.y == null) || (a.y ?? 0) - (b.y ?? 0) || a.i - b.i)
    .map((x) => x.m);
}

const GALLERY_FIRST = 12;   // more than this (and a few): the rest behind "Show all"; styles.css hides them

function gallery(p) {
  const ph = photosInOrder(p);
  const add = API.canEdit() ? t('Add photos') : API.canSend() ? t('Send photos') : '';
  const button = add ? html`<button type="button" class="btn btn-small no-print" data-add-media>${add}</button>` : '';
  if (!ph.length) return add ? html`<section class="panel person-photos no-print" aria-labelledby="h-photos">${cardHead('h-photos', t('Photos'), button)}<p class="muted">${t('No photos yet.')}</p></section>` : '';
  const more = ph.length > GALLERY_FIRST + 3;
  return html`<section class="panel person-photos" aria-labelledby="h-photos">${cardHead('h-photos', html`${t('Photos')} <span class="muted">(${ph.length})</span>`, button)}
    <ul class="gallery${more ? ' gallery-cut' : ''}">${ph.map((m, i) => {
      const n = arr(m.tagged).length;
      const d = photoDate(m, p);
      const label = [m.caption || m.title, m.found ? t('From research') : null, d ? (isEstimate(d) ? t('{date}, estimated', { date: d.text }) : t('dated {date}', { date: d.text })) : null, n > 1 ? tn(n, '{n} person', '{n} people') : null].filter(Boolean).join(', ');
      const open = { i: i + 1, n: ph.length, label };
      return html`<li><button type="button" class="gallery-item" data-index="${i}" aria-label="${label ? t('Open photo {i} of {n}: {label}', open) : t('Open photo {i} of {n}', open)}">
      <img src="${D.thumbUrl(m)}" alt="${m.caption || m.title || ''}" loading="lazy" decoding="async">
      ${d || n > 1 || m.found ? html`<span class="gallery-meta${isEstimate(d) ? ' est' : ''}" aria-hidden="true">${[d ? (isEstimate(d) ? `≈ ${d.year}` : d.short) : '', n > 1 ? tn(n, '{n} person', '{n} people') : '', m.found ? t('From research') : ''].filter(Boolean).join(' · ')}</span>` : ''}</button></li>`;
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
/** What a job or home rests on, by year: a finding opens where the reader is, whoever's page it is on. */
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
    if (s.origin === 'research') {
      const on = s.foundOn !== p.id && D.person(s.foundOn);
      return findingLink(s.findingId, label, on ? t("{title} (on {name}'s page)", { title: s.title || '', name: D.displayName(on) }) : s.title || '');
    }
    return s.url ? html`<a class="small-link" href="${s.url}" target="_blank" rel="noopener noreferrer" title="${s.title || t('From the profile')}">${label}</a>` : label;
  });
  return html`<div class="lf-src">${tn(links.length, 'Source', 'Sources')}: ${links.map((l, i) => html`${i ? ', ' : ''}${l}`)}${x.confidence ? html` ${confidenceBadge(x.confidence)}` : ''}</div>`;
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
    ${mayTalk() && API.canEdit() && !API.isAdmin() ? html`<button type="button" data-suggest>${t('Something wrong?')}</button>` : ''}
    ${mayTalk() ? html`<button type="button" data-ask>${t('Ask someone about them')}</button>` : ''}
    <button type="button" data-print>${t('Print this page')}</button>
    <a href="#/book/${id}">${t('Family book')}</a>
    <a href="#/poster/${id}">${t('Pedigree poster')}</a>
  </div></details>`;
}

/** Who they were, in a few lines: what the tree says, or how the written story begins when that is little. */
function briefSection(p) {
  const text = lifeBrief(p).join(' ') || (p.story ? opening(storyPlain(p.story)) : '');
  return text ? html`<p class="person-brief">${text}${p.story ? html` <button type="button" class="linkish" data-jump="h-story">${t('Read the life story')}</button>` : ''}</p>` : '';
}

/** The parts of a long page, in one quiet line; not on a phone (styles.css), where the page starts at once. */
function onThisPage(p) {
  const photos = photosInOrder(p).length, findings = arr(p.research?.findings).length;
  if (photos + findings < 6) return '';
  const to = [photos ? ['h-photos', t('Photos')] : null, ['h-timeline', t('Life events')],
    API.hasServer() ? ['h-mem', t('Memories')] : null, findings ? ['h-research', t('Research')] : null].filter(Boolean);
  return html`<nav class="on-page no-print" aria-label="${t('On this page')}">${to.map(([h, label]) => html`<button type="button" class="linkish" data-jump="${h}">${label}</button>`)}</nav>`;
}

/** For who reviews the research: what about this person waits for their answer, in one line that opens it. */
async function showWaiting(app, p) {
  const { findings, others } = await API.api(`/api/review/person/${encodeURIComponent(p.id)}`);
  const el = app.querySelector('.person-waiting');
  if (!el || (!findings.length && !others)) return;
  el.innerHTML = String(findings.length
    ? html`<span>${tn(findings.length, '{n} finding waits for your answer', '{n} findings wait for your answer')}</span> <button type="button" class="btn btn-small" data-open-finding="${findings[0]}" aria-haspopup="dialog">${findings.length > 1 ? t('Open the first') : t('Open it')}</button>`
    : html`<span>${tn(others, '{n} question about them waits for your answer', '{n} questions about them wait for your answer')}</span> <a class="btn btn-small" href="#/review">${t('To review')}</a>`);
  el.hidden = false;
  for (const id of findings) app.querySelector(`.f-open[data-open-finding="${CSS.escape(id)}"] .f-marks`)?.insertAdjacentHTML('afterbegin', String(html`<span class="f-mark f-waits">${t('Waits for you')}</span>`));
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
  const brief = priv ? '' : briefSection(p);
  // links to the person elsewhere (Geni, a family website …): a line at the end, not more buttons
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
        ${youLine(p)}
      </div>
      ${brief || (!priv && (birth?.placeLabel || occupation) ? html`<p class="person-brief muted">${[birth?.placeLabel ? t('Born in {place}', { place: placeName(birth.placeLabel) }) : '', occupation ? tidy(occupation) : ''].filter(Boolean).join(' · ')}</p>` : '')}
      <div class="actions no-print">
        <a class="btn" href="#/tree/${encodeURIComponent(p.id)}" aria-label="${t('View in tree')}">${t('Tree')}</a>
        ${priv ? '' : html`<a class="btn" href="#/map?person=${encodeURIComponent(p.id)}" aria-label="${t('Show on map')}">${t('Map')}</a>`}
        ${API.canEdit() ? html`<button type="button" class="btn" data-edit>${t('Edit')}</button>`
          : mayTalk() && !API.isAdmin() ? html`<button type="button" class="btn" data-suggest>${t('Something wrong?')}</button>` : ''}
        ${moreMenu(p)}
      </div>
    </header>
    ${priv ? html`<p class="notice">${t('This person is probably living. Their details are hidden in the public version of this site.')}</p>` : ''}
    ${API.hasServer() && (API.may('review') || API.may('research')) ? html`<p class="person-waiting no-print" hidden></p>` : ''}
    ${priv ? '' : onThisPage(p)}
    ${priv ? familySection(p) : html`<div class="person-grid">
      <div class="col-family">${familySection(p)}</div>
      <div class="col-main">
        ${storySection(p)}
        ${aboutSection(p)}
        ${API.hasServer() ? html`<section class="panel person-roles" aria-labelledby="h-roles" hidden></section>` : ''}
        ${gallery(p)}
        ${timeline(p)}
        ${API.hasServer() ? html`<section class="panel memories" aria-labelledby="h-mem"><h2 id="h-mem">${t('Memories')}</h2><div class="mem-body" data-person="${p.id}"><p class="muted">${t('Loading…')}</p></div></section>` : ''}
      </div>
      <div class="col-side">
        ${addedFromSection(p)}
        ${attributesSection(p)}
        ${filmsSection(p)}
        ${sourcesSection(p)}
        ${contactSection(p)}
      </div>
    </div>
    ${researchPanel(p)}
    ${recordNotes(p)}`}
    ${outLinks.length ? html`<p class="out-links muted small">${th('Also on {links}', { links: html`${outLinks.map((l, i) => html`${i ? (i === outLinks.length - 1 ? ` ${t('and')} ` : ', ') : ''}<a class="small-link" href="${l.url}" target="_blank" rel="noopener noreferrer">${l.label}<span aria-hidden="true"> ↗</span></a>`)}` })}</p>` : ''}
    ${editedLine(p)}
  </article>`);
  const page = app.querySelector('.person');
  bindFindingImages(page);   // a finding opens where the reader is
  if (page.querySelector('.person-waiting')) showWaiting(app, p).catch(() => {});   // the page stands without it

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
  // the numbers in the story
  app.querySelectorAll('[data-finding]').forEach((a) => a.addEventListener('click', async (e) => { e.preventDefault(); (await import('./finding.js')).openFinding(a.dataset.finding, a); }));
  app.querySelectorAll('[data-show-findings]').forEach((b) => b.addEventListener('click', () => {
    const list = b.closest('.f-more').previousElementSibling;
    list.classList.remove('f-cut');
    b.closest('.f-more').remove();
    list.querySelectorAll('.f-open')[8]?.focus();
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
  page.addEventListener('click', (e) => { if (menu?.open && !menu.contains(e.target)) menu.open = false; });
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
    const on = (what, open) => app.querySelectorAll(`[${what}]`).forEach((b) => b.addEventListener('click', async () => open(await load(), b)));
    on('data-edit', (m, b) => m.openEditPerson(p, b));
    on('data-add-event', (m, b) => m.openEditPerson(p, b, { addEvent: true }));
    on('data-entry', (m, b) => m.openEntry(p, JSON.parse(b.dataset.entry), b.dataset.label, b));
    on('data-add-relative', (m, b) => m.openAddRelative(p, b));
    on('data-add-parent', (m, b) => m.openAddRelative(p, b, { rel: b.dataset.addParent }));
    on('data-manage-media', (m, b) => m.openManageMedia(p, b));
    app.querySelectorAll('[data-add-found]').forEach((b) => b.addEventListener('click', () => addFound(p, arr(p.research?.findings).find((f) => f.id === b.dataset.addFound), b)));
  }
  document.title = `${D.displayName(p)} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}
