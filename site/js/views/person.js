// Person profile page.

import { html, raw, tidy, formatDate, dateKey, ageBetween, humanize, cap } from '../util.js';
import * as D from '../data.js';
import { openLightbox } from '../lightbox.js';
import { researchPanel, researchTimelineEvents, confidenceBadge, dataNotesPanel, correctionsPanel } from './research.js';
import * as API from '../api.js';
import { relationship, toYou } from '../relationship.js';

const shortWhen = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** "Added on the site by Anna, 3 Dec 2026 · last changed by Ben, …" */
/** How this person is related to you (when the site knows who you are), or "This is me". */
function youLine(p) {
  if (!API.hasServer()) return '';
  const me = API.whoAmI(), mine = D.myPerson();
  if (mine) {
    const rel = relationship(mine.id, p.id);
    if (rel?.kind === 'self') return html`<p class="rel-you">This is you.</p>`;
    return rel ? html`<p class="rel-you">${toYou(rel)} · <a href="#/relationship?a=${encodeURIComponent(mine.id)}&amp;b=${encodeURIComponent(p.id)}">how?</a></p>` : '';
  }
  if (!me.userId) return '';
  if (me.claim === p.id) return html`<p class="rel-you muted small">You said this is you. An admin will confirm it.</p>`;
  return me.claim ? '' : html`<p class="rel-you small"><button type="button" class="linkish" data-this-is-me>This is me</button></p>`;
}

function editedLine(p) {
  const bits = [];
  if (p.addedBy) bits.push(`Added on the site${p.addedBy.by ? ` by ${p.addedBy.by}` : ''}${p.addedBy.at ? `, ${shortWhen(p.addedBy.at)}` : ''}`);
  if (p.edited) bits.push(`${bits.length ? 'last changed' : 'Changed on the site'}${p.edited.by ? ` by ${p.edited.by}` : ''}, ${shortWhen(p.edited.at)}`);
  if (!bits.length) return '';
  return html`<p class="muted small edited-line">${bits.join(' · ')}${API.canEdit() ? html` · <button type="button" class="btn-link" data-history>History</button>` : ''}</p>`;
}

const arr = (x) => (Array.isArray(x) ? x : []);

export const EVENT_LABEL = {
  birth: 'Born', death: 'Died', burial: 'Buried', cremation: 'Cremated', baptism: 'Baptised', christening: 'Christened',
  confirmation: 'Confirmed', education: 'Education', occupation: 'Occupation', residence: 'Lived in', emigration: 'Emigrated',
  immigration: 'Immigrated', naturalization: 'Naturalised', religion: 'Religion', military: 'Military service',
  marriage: 'Married', divorce: 'Divorced', engagement: 'Engaged', event: 'Event',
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
    <img src="${ph ? D.thumbUrl(ph, 'sm') : D.silhouette(p)}" alt="" loading="lazy" decoding="async" width="56" height="56">
    <span class="pcard-text"><span class="pcard-name">${D.displayName(p)}</span>
    ${meta.length ? html`<span class="pcard-meta">${meta.map((x, i) => html`${i ? ' · ' : ''}${x}`)}</span>` : ''}</span></a>`;
}

function relWord(p, m, f, n) { return p?.sex === 'M' ? m : p?.sex === 'F' ? f : n; }

function eventRow(ev, birth, { who = null, family = false, label: forced = null } = {}) {
  const t = ev.type || 'event';
  let label = EVENT_LABEL[t] || humanize(t);
  if (ev.subtype && t === 'event') label = cap(ev.subtype);
  if (forced) label = forced;
  const what = [];
  if (ev.value && !['birth', 'death'].includes(t)) {
    // a value that starts with the label ("Baptised 29 March 1937 in …") does not repeat it
    let v = tidy(String(ev.value));
    const lead = v.slice(0, label.length);
    if (lead.toLowerCase() === label.toLowerCase() && /^[\s,:.–-]/.test(v.slice(label.length) || ' ')) v = v.slice(label.length).replace(/^[\s,:.–-]+/, '');
    if (v) what.push(html`<span class="ev-value">${v}</span>`);
  }
  if (who) what.push(who);
  const place = ev.placeLabel || ev.place;
  const age = birth && ev.date && t !== 'birth' && !family ? ageBetween(birth, ev.date) : null;
  return html`<li class="ev ev-${t}${family ? ' ev-family' : ''}">
    <span class="ev-icon" aria-hidden="true">${EVENT_ICON[t] || '•'}</span>
    <div class="ev-date">${ev.date ? formatDate(ev.date) : html`<span class="muted">Undated</span>`}${age != null ? html`<span class="ev-age">age ${age}</span>` : ''}</div>
    <div class="ev-body"><strong>${label}</strong>${what.length ? html` ${what}` : ''}
      ${place ? html`<div class="ev-place">${tidy(place)}</div>` : ''}
      ${ev.researchPlace && ev.researchPlace !== place ? html`<div class="ev-place">${tidy(ev.researchPlace)}</div>` : ''}
      ${ev.note ? html`<div class="ev-note muted">${ev.note}</div>` : ''}
      ${arr(ev.sources).length ? html`<div class="ev-src muted small">${ev.sources.length === 1 ? 'Source' : 'Sources'}: ${ev.sources.map((s, i) => html`${i ? '; ' : ''}${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>` : s.title || ''}${s.page ? `, ${s.page}` : ''}`)}</div>` : ''}
      ${ev.research ? html`<div class="ev-research"><a href="#finding-${ev.research.id}" data-finding="${ev.research.id}">${ev.researchPlace !== undefined ? 'Checked in records' : 'From research'}</a> ${confidenceBadge(ev.research.confidence)}</div>` : ''}</div></li>`;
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
        label: `Birth of ${relWord(c, 'son', 'daughter', 'child')}`, who: html`<a href="#/person/${encodeURIComponent(c.id)}">${D.displayName(c)}</a>` });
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
  return html`<section class="panel" aria-labelledby="h-timeline"><h2 id="h-timeline">Life events</h2>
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
    const [head, father, mother, parent] = D.PARENT_WORDS[k];
    groups.push(html`<div class="fam-group"><h3>${head}</h3><div class="cards">${list.map((x) => personCard(x, relWord(x, father, mother, parent)))}</div></div>`);
  }
  if (full.length || half.length || other.length) {
    const word = { step: ['Stepbrother', 'Stepsister', 'Step-sibling'], foster: ['Foster brother', 'Foster sister', 'Foster sibling'] };
    groups.push(html`<div class="fam-group"><h3>Siblings</h3><div class="cards">${full.map((x) => personCard(x, relWord(x, 'Brother', 'Sister', 'Sibling')))}${half.map((x) => personCard(x, relWord(x, 'Half-brother', 'Half-sister', 'Half-sibling')))}${other.map(({ p: x, kind }) => personCard(x, relWord(x, ...word[kind])))}</div></div>`);
  }
  for (const f of fams) {
    const sp = D.spouseIn(f, p);
    const marr = arr(f.events).find((e) => e?.type === 'marriage');
    const div = arr(f.events).find((e) => e?.type === 'divorce');
    const kids = D.childrenOf(f);
    const bits = [];
    if (marr?.date) bits.push(`married ${formatDate(marr.date)}`);
    else if (marr) bits.push('married');
    if (div) bits.push(div.date ? `divorced ${formatDate(div.date)}` : 'divorced');
    groups.push(html`<div class="fam-group">
      <h3>${sp ? relWord(sp, 'Husband', 'Wife', 'Spouse') : 'Family'}${bits.length ? html` <span class="muted">· ${bits.join(', ')}</span>` : ''}</h3>
      <div class="cards">${sp ? personCard(sp, marr?.placeLabel ? tidy(marr.placeLabel) : '') : ''}</div>
      ${kids.length ? html`<h4>Children${sp ? html` with ${D.givenName(sp).split(' ')[0]}` : ''}</h4>
        <div class="cards">${kids.map((x) => personCard(x, relWord(x, 'Son', 'Daughter', 'Child')))}</div>` : ''}
    </div>`);
  }
  if (!groups.length) return '';
  return html`<section class="panel" aria-labelledby="h-family"><h2 id="h-family">Family</h2>${groups}</section>`;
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
      text: `${est.confidence === 'probable' ? 'probably' : 'possibly'} ${range}`, short: `c. ${est.year}` };
  }
  return null;
}
export const isEstimate = (d) => d?.kind === 'probable' || d?.kind === 'possible';

/** The date as a short piece of HTML: estimates get a dotted underline and a hover text saying so. */
export function photoDateHtml(d, { short = false } = {}) {
  if (!d) return '';
  if (!isEstimate(d)) return html`${short ? d.short : d.text}`;
  const tip = `Estimated, not confirmed: ${d.text}${d.from !== d.to ? ` (best guess ${d.year})` : ''}${d.basis ? `. Based on ${d.basis.replace(/\.$/, '')}` : ''}.`;
  return html`<span class="est-date est-${d.kind}" title="${tip}">${short ? d.short : d.text}<span class="sr-only"> (estimated, not confirmed)</span></span>`;
}

/** Kept for older callers: the date as text, or null. Estimates are included, worded as estimates. */
export function photoTaken(m, p) { return photoDate(m, p)?.text || null; }

export function photoCaption(m, p) {
  const tagged = arr(m.tagged).map((id) => D.person(id)).filter(Boolean);
  const d = photoDate(m, p);
  const lines = [];
  lines.push(html`<strong class="lb-title">${m.caption || m.title || D.displayName(p)}</strong>`);
  const meta = [d && !isEstimate(d) ? `Dated ${d.text}` : null, m.location ? tidy(m.location) : null, m.event || null].filter(Boolean);
  if (meta.length) lines.push(html`<span class="lb-meta">${meta.join(' · ')}</span>`);
  if (isEstimate(d)) {
    lines.push(html`<span class="lb-meta lb-est"><span class="est-badge est-${d.kind}">${d.kind === 'probable' ? 'Probable date' : 'Possible date'}</span>
      ${d.kind === 'probable' ? 'Probably' : 'Possibly'} taken ${d.from === d.to ? `in ${d.from}` : `between ${d.from} and ${d.to} (best guess c. ${d.year})`}. An estimate, not confirmed${d.basis ? html`; based on ${d.basis.charAt(0).toLowerCase() + d.basis.slice(1).replace(/\.$/, '')}` : ''}.</span>`);
  }
  if (tagged.length) {
    lines.push(html`<span class="lb-tagged">In this photo: ${tagged.map((x, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(x.id)}" data-person="${x.id}">${D.displayName(x)}</a>`)}${m.taggedOutsideTree ? html` <span class="muted">+${m.taggedOutsideTree} not in this tree</span>` : ''}</span>`);
  }
  // why the tags were changed is a note for the people who edit, not for every reader
  if (m.tagNote && API.canEdit()) lines.push(html`<span class="lb-meta muted">Tags corrected: ${m.tagNote}</span>`);
  // contributors mark who is in it (server: /api/photos/…)
  if (API.canEdit() && API.hasServer() && D.mediaKey(m)) lines.push(html`<span class="lb-meta"><a href="#/photo/${encodeURIComponent(D.mediaKey(m))}">Mark who is in this photo</a></span>`);
  if (API.hasServer() && API.currentRole() && D.mediaKey(m)) lines.push(html`<div class="lb-talk" data-photo="${D.mediaKey(m)}"></div>`);
  if (m.uploadedBy || m.attribution) lines.push(html`<span class="lb-credit muted">${m.attribution ? `© ${m.attribution}` : m.origin === 'upload' ? `Added by ${m.uploadedBy}` : `Shared on ${D.systemLabel(m.origin)} by ${m.uploadedBy}`}${m.sourceUrl ? html` · <a href="${m.sourceUrl}" target="_blank" rel="noopener noreferrer">${m.album || 'source'} ↗</a>` : ''}</span>`);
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

const GALLERY_FIRST = 24;   // more than this: the rest behind "Show all"

function gallery(p) {
  const ph = photosInOrder(p);
  if (!ph.length) return '';
  const more = ph.length > GALLERY_FIRST + 6;
  return html`<section class="panel person-photos" aria-labelledby="h-photos"><h2 id="h-photos">Photos <span class="muted">(${ph.length})</span></h2>
    <ul class="gallery${more ? ' gallery-cut' : ''}">${ph.map((m, i) => {
      const n = arr(m.tagged).length;
      const d = photoDate(m, p);
      const label = [m.caption || m.title, d ? (isEstimate(d) ? `${d.text}, estimated` : `dated ${d.text}`) : null, n > 1 ? `${n} people` : null].filter(Boolean).join(', ');
      return html`<li><button type="button" class="gallery-item" data-index="${i}" aria-label="Open photo ${i + 1} of ${ph.length}${label ? ': ' + label : ''}">
      <img src="${D.thumbUrl(m)}" alt="${m.caption || m.title || ''}" loading="lazy" decoding="async">
      ${d || n > 1 ? html`<span class="gallery-meta${isEstimate(d) ? ' est' : ''}" aria-hidden="true">${d ? (isEstimate(d) ? `≈ ${d.year}` : d.short) : ''}${n > 1 ? html`${d ? ' · ' : ''}${n} people` : ''}</span>` : ''}</button></li>`;
    })}</ul>
    ${more ? html`<p class="gallery-more"><button type="button" class="btn" data-show-all-photos aria-expanded="false">Show all ${ph.length} photos</button></p>` : ''}</section>`;
}

function aboutSection(p) {
  const about = typeof p.about === 'string' ? p.about.trim() : Array.isArray(p.about) ? p.about.join('\n\n').trim() : '';
  const notes = arr(p.notes).filter((n) => typeof n === 'string' && n.trim());
  if (!about && !notes.length) return '';
  const paras = (t) => t.split(/\n{2,}/).map((para) => html`<p>${raw(String(html`${para}`).replace(/\n/g, '<br>'))}</p>`);
  return html`<section class="panel prose" aria-labelledby="h-about"><h2 id="h-about">About</h2>
    ${about ? paras(about) : ''}
    ${notes.length ? html`<h3>Notes</h3>${notes.map(paras)}` : ''}</section>`;
}

function attributesSection(p) {
  const attrs = Object.entries(p.attributes && typeof p.attributes === 'object' ? p.attributes : {}).filter(([, v]) => v != null && v !== '');
  const other = arr(p.otherNames).filter((n) => n?.full);
  if (!attrs.length && !other.length && !p.name?.nickname) return '';
  return html`<section class="panel" aria-labelledby="h-facts"><h2 id="h-facts">Facts</h2><dl class="facts">
    ${p.name?.nickname ? html`<dt>Nickname</dt><dd>${p.name.nickname}</dd>` : ''}
    ${other.length ? html`<dt>Also known as</dt><dd>${other.map((n, i) => html`${i ? ', ' : ''}${tidy(n.full)}${n.note ? html` <span class="muted">(${n.note})</span>` : ''}`)}</dd>` : ''}
    ${attrs.map(([k, v]) => html`<dt>${humanize(k)}</dt><dd>${typeof v === 'object' ? JSON.stringify(v) : v}</dd>`)}
  </dl></section>`;
}

// structured occupations and residences (built by scripts/life-facts.mjs)
function yearsLabel(x) {
  const ys = arr(x.years);
  if (!ys.length) return html`<span class="muted">undated</span>`;
  return ys.length <= 3 ? ys.join(', ') : `${x.from}–${x.to}`;
}
const shortDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s.iso || '')
  ? new Date(s.iso + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : s.date);
function lifeSources(x, p) {
  const yr = (s) => (String(s.date || '').match(/\b\d{4}\b/) || [null])[0];
  const count = {};
  for (const s of arr(x.sources)) if (yr(s)) count[yr(s)] = (count[yr(s)] || 0) + 1;
  const links = arr(x.sources).map((s) => {
    // the year is enough, unless two records share it: then the full date
    const label = s.origin !== 'research' && D.meta()?.systems?.[s.origin] ? D.systemLabel(s.origin) : !yr(s) ? 'record' : count[yr(s)] > 1 ? shortDate(s) : yr(s);
    if (s.origin === 'research' && s.foundOn === p.id) return html`<a href="#finding-${s.findingId}" data-finding="${s.findingId}" title="${s.title || ''}">${label}</a>`;
    if (s.origin === 'research') {
      const on = D.person(s.foundOn);
      return html`<a href="#/person/${encodeURIComponent(s.foundOn)}" title="${s.title || ''}${on ? ` (on ${D.displayName(on)}'s page)` : ''}">${label}</a>`;
    }
    return s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer" title="${s.title || 'From the profile'}">${label}</a>` : label;
  });
  return html`<div class="lf-src">${links.length === 1 ? 'Source' : 'Sources'}: ${links.map((l, i) => html`${i ? ', ' : ''}${l}`)}${x.confidence ? html` ${confidenceBadge(x.confidence)}` : ''}</div>`;
}
function workAndHomesSection(p) {
  const occ = arr(p.occupations), res = arr(p.residences);
  if (!occ.length && !res.length) return '';
  const item = (years, main, sub, x) => html`<li><span class="lf-years">${years}</span><div class="lf-body">${main}${sub ? html`<div class="muted">${sub}</div>` : ''}${lifeSources(x, p)}</div></li>`;
  return html`<section class="panel" aria-labelledby="h-work"><h2 id="h-work">Work and homes</h2>
    ${occ.length ? html`<h3>Occupations</h3><ol class="lifefacts">${occ.map((x) => item(yearsLabel(x),
      html`<strong>${x.former ? 'Former ' + x.title : cap(x.title)}</strong>${arr(x.originals).length ? html` <span class="muted">(${x.originals.join(', ')})</span>` : ''}`,
      arr(x.places).map(tidy).join('; '), x))}</ol>` : ''}
    ${res.length ? html`<h3>Residences</h3><ol class="lifefacts">${res.map((x) => item(yearsLabel(x),
      html`<strong>${tidy(x.place)}</strong>`, arr(x.addresses).join('; '), x))}</ol>` : ''}
  </section>`;
}

// people added from the research (data/additions.json): which findings they rest on
function addedFromSection(p) {
  if (p.source !== 'research') return '';
  const fs_ = arr(p.addedFrom?.findings);
  return html`<section class="panel" aria-labelledby="h-added"><h2 id="h-added">Added from the research</h2>
    <p class="muted small">Not in the imported family trees. Added from these research findings:</p>
    <ul class="added-from">${fs_.map((f) => html`<li>${f.on
      ? html`<a href="#/person/${encodeURIComponent(f.on)}" title="On ${D.displayName(D.person(f.on)) || ''}'s page">${f.title}</a>`
      : f.title} ${confidenceBadge(f.confidence)}${f.on && D.person(f.on) ? html` <span class="muted small">on ${D.displayName(D.person(f.on))}'s page</span>` : ''}</li>`)}</ul></section>`;
}

// films and sound recordings: played in the page (the server answers Range requests, so they seek)
function filmsSection(p) {
  const items = arr(p.media).filter((m) => m && m.local && (m.kind === 'video' || m.kind === 'audio'));
  if (!items.length) return '';
  return html`<section class="panel" aria-labelledby="h-films"><h2 id="h-films">Films &amp; recordings</h2>
    <ul class="films">${items.map((m) => html`<li>${m.kind === 'video'
      ? html`<video controls preload="metadata" src="${D.mediaUrl(m)}"></video>`
      : html`<audio controls preload="metadata" src="${D.mediaUrl(m)}"></audio>`}
      <div>${m.title || m.caption || ''}${m.taken?.raw ? html` <span class="muted">(${m.taken.raw})</span>` : ''}</div></li>`)}</ul></section>`;
}

function sourcesSection(p) {
  const sources = arr(p.sources).filter(Boolean);
  const docs = arr(p.media).filter((m) => m && m.kind && !['photo', 'video', 'audio'].includes(m.kind));
  if (!sources.length && !docs.length) return '';
  return html`<section class="panel" aria-labelledby="h-sources"><h2 id="h-sources">Sources &amp; documents</h2>
    ${sources.length ? html`<ol class="sources">${sources.map((s) => html`<li>
      ${s.title ? html`<strong>${s.title}</strong>` : ''}${s.page ? html` <span class="muted">${s.page}</span>` : ''}
      ${s.date ? html` <span class="muted">(${formatDate(s.date)})</span>` : ''}
      ${arr(s.text).length ? html`<div class="muted">${arr(s.text).join(' · ')}</div>` : ''}
      ${s.url ? html`<div><a href="${s.url}" rel="noopener noreferrer" target="_blank">${s.url}</a></div>` : ''}</li>`)}</ol>` : ''}
    ${docs.length ? html`<ul class="docs">${docs.map((m) => html`<li><span aria-hidden="true">📄</span>
      ${m.local ? html`<a href="${D.mediaUrl(m)}" target="_blank" rel="noopener">${m.title || 'Document'}</a>` : (m.title || 'Document')}
      ${m.kind === 'document-ref' ? html` <span class="muted">(reference on ${D.systemLabel(m.origin)}, no file in the export)</span>` : ''}</li>`)}</ul>` : ''}
  </section>`;
}

function contactSection(p) {
  if (!D.showContact()) return '';
  const c = p.contact && typeof p.contact === 'object' ? p.contact : {};
  const emails = arr(c.emails), phones = arr(c.phones), addrs = arr(c.addresses);
  if (!emails.length && !phones.length && !addrs.length) return '';
  const fmtAddr = (a) => (typeof a === 'string' ? a : [a?.line, a?.street, a?.postcode, a?.city, a?.region, a?.country].filter(Boolean).join(', '));
  return html`<section class="panel" aria-labelledby="h-contact"><h2 id="h-contact">Contact <span class="badge">private</span></h2><dl class="facts">
    ${emails.length ? html`<dt>Email</dt><dd>${emails.map((e, i) => html`${i ? ', ' : ''}<a href="mailto:${e}">${e}</a>`)}</dd>` : ''}
    ${phones.length ? html`<dt>Phone</dt><dd>${phones.join(', ')}</dd>` : ''}
    ${addrs.length ? html`<dt>Address</dt><dd>${addrs.map((a, i) => html`${i ? raw('<br>') : ''}${fmtAddr(a)}`)}</dd>` : ''}
  </dl></section>`;
}

export function renderPerson(app, id) {
  const p = D.person(id);
  if (!p) {
    // a person merged into another: their page is the other's now
    const to = D.mergedInto(id);
    if (to) { location.replace(`#/person/${encodeURIComponent(to)}`); return; }
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Person not found</h1><p>No one with id <code>${id}</code> is in this tree.</p><p><a href="#/">Go to the start page</a></p></section>`);
    document.title = `Person not found · ${document.body.dataset.siteTitle || 'Family tree'}`;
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
  if (married) nameLine.push(html`Married name: <strong>${D.givenName(p)} ${married}</strong>`);
  if (married && D.surname(p)) nameLine.push(html`born <strong>${D.surname(p)}</strong>`);
  // links to the person elsewhere (Geni, a family website …): a line under the buttons, not more buttons
  const outLinks = priv ? [] : arr(p.links).filter((l) => /^https?:\/\//.test(l?.url || ''));

  app.innerHTML = String(html`
  <article class="person">
    <header class="person-head sex-${p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : 'u'}">
      ${ph ? html`<button type="button" class="person-photo" data-open-photo aria-label="Enlarge photo"><img src="${D.thumbUrl(ph)}" alt="Photo of ${D.displayName(p)}"></button>`
        : html`<div class="person-photo"><img src="${D.silhouette(p)}" alt=""></div>`}
      <div class="person-title">
        <h1 tabindex="-1">${D.displayName(p)}</h1>
        ${nameLine.length ? html`<p class="name-line">${nameLine.map((x, i) => html`${i ? ' · ' : ''}${x}`)}</p>` : ''}
        <p class="life">${D.lifeYears(p)}${age != null ? html` <span class="muted">(aged ${age})</span>` : ''}</p>
        ${!priv && birth?.placeLabel ? html`<p class="muted">Born in ${tidy(birth.placeLabel)}</p>` : ''}
        ${!priv && occupation ? html`<p class="muted">${tidy(occupation)}</p>` : ''}
        ${editedLine(p)}
        ${youLine(p)}
        <div class="actions">
          <a class="btn" href="#/tree/${encodeURIComponent(p.id)}">View in tree</a>
          ${priv ? '' : html`<a class="btn" href="#/map?person=${encodeURIComponent(p.id)}">Show on map</a>`}
          ${API.canEdit() ? html`<button type="button" class="btn" data-edit>Edit details</button>
            <button type="button" class="btn" data-add-relative>Add relative</button>
            <button type="button" class="btn" data-add-media>Add photos or files</button>` : ''}
        </div>
        <p class="print-links small no-print"><button type="button" class="linkish" data-print>Print this page</button> · <a href="#/book/${encodeURIComponent(p.id)}">Family book</a> · <a href="#/poster/${encodeURIComponent(p.id)}">Pedigree poster</a></p>
        ${outLinks.length ? html`<p class="out-links muted small">Also on ${outLinks.map((l, i) => html`${i ? (i === outLinks.length - 1 ? ' and ' : ', ') : ''}<a href="${l.url}" target="_blank" rel="noopener noreferrer">${l.label}<span aria-hidden="true"> ↗</span></a>`)}</p>` : ''}
      </div>
    </header>
    ${dataNotesPanel(p)}
    ${correctionsPanel(p)}
    ${priv ? html`<p class="notice">This person is probably living. Their details are hidden in the public version of this site.</p>` : ''}
    ${priv ? familySection(p) : html`<div class="person-grid">
      <div class="col-main">
        ${addedFromSection(p)}
        ${aboutSection(p)}
        ${timeline(p)}
        ${API.hasServer() ? html`<section class="panel memories" aria-labelledby="h-mem"><h2 id="h-mem">Memories</h2><div class="mem-body" data-person="${p.id}"><p class="muted">Loading…</p></div></section>` : ''}
        ${researchPanel(p)}
      </div>
      <div class="col-side">
        ${familySection(p)}
        ${workAndHomesSection(p)}
        ${attributesSection(p)}
        ${filmsSection(p)}
        ${sourcesSection(p)}
        ${contactSection(p)}
      </div>
    </div>
    ${gallery(p)}`}
  </article>`);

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
  app.querySelector('[data-print]')?.addEventListener('click', () => print());
  app.querySelector('[data-this-is-me]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!confirm(`Are you ${D.displayName(p)}? ${API.isAdmin() ? 'The site will start the tree from you.' : 'An admin confirms it, then the site starts the tree from you and shows how everyone is related to you.'}`)) return;
    b.disabled = true;
    try {
      await API.api('/api/me/person', { method: 'POST', body: { person: p.id } });
      await API.connect();
      D.setMe(API.whoAmI().person);
      dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) { b.disabled = false; alert(err.message); }
  });
  if (API.canEdit()) {
    const load = () => import('./person-edit.js');
    app.querySelector('[data-edit]')?.addEventListener('click', async (e) => (await load()).openEditPerson(p, e.currentTarget));
    app.querySelector('[data-add-relative]')?.addEventListener('click', async (e) => (await load()).openAddRelative(p, e.currentTarget));
    app.querySelector('[data-history]')?.addEventListener('click', async (e) => (await load()).openHistory(p, e.currentTarget));
    app.querySelector('[data-add-media]')?.addEventListener('click', async (e) => (await load()).openAddMedia(p, e.currentTarget));
    // "Change or remove" beside the photos, when some of them are this person's to change
    load().then((m) => {
      if (!(p.media || []).some(m.mayChangeFile)) return;
      const at = app.querySelector('[data-add-media]');
      at?.insertAdjacentHTML('afterend', '<button type="button" class="btn" data-manage-media>Change or remove files</button>');
      app.querySelector('[data-manage-media]')?.addEventListener('click', async (e) => m.openManageMedia(p, e.currentTarget));
    });
  }
  document.title = `${D.displayName(p)} · ${document.body.dataset.siteTitle || 'Family tree'}`;
}
