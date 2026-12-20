// Research findings (data/research/*.json merged by scripts/merge-research.mjs).
// Findings are shown apart from the GEDCOM facts, always with confidence and sources.

import { html, tidy, formatDate, cap, humanize } from '../util.js';
import * as D from '../data.js';
import { openLightbox } from '../lightbox.js';

const arr = (x) => (Array.isArray(x) ? x : []);

/** Free text with person ids ("I12", "R-anna", "P-1234567") turned into links to those people. */
export function linkIds(text) {
  // research notes compare with the data file ("Not in tree.json."): readers know it as the family tree
  const parts = String(text ?? '').replace(/\btree\.json\b/g, 'the family tree').split(/\b([A-Z]{0,3}-?[A-Z]?\d{2,19})\b/);
  return html`${parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const o = D.person(part);
    return o ? html`<a href="#/person/${encodeURIComponent(o.id)}">${D.displayName(o)}</a>` : part;
  })}`;
}

export const CONFIDENCE = {
  confirmed: { label: 'Confirmed', hint: 'A record clearly matches this person (name, date, place and a relative).' },
  probable: { label: 'Probable', hint: 'Strong match, but one identifying detail is missing or ambiguous.' },
  possible: { label: 'Possible lead', hint: 'A lead worth following, not yet verified.' },
};

/** Turn a finding's {raw, iso} date into the {year, month, day, raw} shape used by util.formatDate. */
export function findingDate(d) {
  if (!d) return null;
  const m = String(d.iso || '').match(/^(\d{3,4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (!m) return d.raw ? { raw: d.raw } : null;
  return { raw: d.raw || d.iso, year: +m[1], month: m[2] ? +m[2] : undefined, day: m[3] ? +m[3] : undefined };
}

/** A relative's birth/death as written by the researcher: ISO dates become readable, anything else is kept. */
export function fmtLoose(v) {
  const t = String(v ?? '').trim();
  const d = /^\d{3,4}(-\d{1,2}){0,2}$/.test(t) ? findingDate({ iso: t }) : null;
  return d ? formatDate(d) : t;
}

export function confidenceBadge(c) {
  const k = CONFIDENCE[c] ? c : 'possible';
  return html`<span class="conf conf-${k}" title="${CONFIDENCE[k].hint}">${CONFIDENCE[k].label}</span>`;
}

function sourceItem(s) {
  if (!s || typeof s !== 'object') return '';
  const title = s.title || s.repository || s.url || 'Source';
  const bits = [s.repository && s.repository !== title ? s.repository : null, s.citation, s.accessed ? `accessed ${s.accessed}` : null].filter(Boolean);
  return html`<li>${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${title}</a>` : html`<span>${title}</span>`}${bits.length ? html` <span class="muted">— ${bits.join(' · ')}</span>` : ''}</li>`;
}

export function sourcesList(sources) {
  const list = arr(sources);
  if (!list.length) return '';
  return html`<ul class="finding-sources" aria-label="Sources">${list.map(sourceItem)}</ul>`;
}

function relativeLine(r) {
  if (!r?.name) return '';
  const inTree = r.inTreeId && D.person(r.inTreeId);
  const life = [r.birth ? `b. ${fmtLoose(r.birth)}` : null, r.death ? `d. ${fmtLoose(r.death)}` : null].filter(Boolean).join(', ');
  return html`<div class="finding-relative"><span class="muted">${cap(r.relation || 'relative')}:</span>
    ${inTree ? html`<a href="#/person/${encodeURIComponent(inTree.id)}">${D.displayName(inTree)}</a>` : html`<strong>${r.name}</strong> <span class="tag-new">not yet in tree</span>`}
    ${life ? html` <span class="muted">(${life})</span>` : ''}</div>`;
}

/** Thumbnails of images an agent saved for a finding (record scans, gravestones, photos). */
function findingImages(f) {
  const list = arr(f.images).filter((im) => im?.local);
  if (!list.length) return '';
  return html`<div class="finding-images">${list.map((im) => html`<button type="button" class="finding-image"
      data-full="${D.mediaUrl(im)}" data-title="${im.caption || f.title || 'Image'}" data-caption="${String(imageCaption(im, f))}">
      <img src="${D.thumbUrl(im)}" alt="${im.caption || f.title || ''}" loading="lazy" decoding="async"><span>${im.caption || cap(im.kind || 'image')}</span></button>`)}</div>`;
}
export function imageCaption(im, f) {
  const d = findingDate(typeof im.date === 'string' ? { iso: im.date } : im.date) || findingDate(f?.date);
  return html`<strong class="lb-title">${im.caption || f?.title || 'Image'}</strong>
    <span class="lb-meta">${[d ? formatDate(d) : null, f?.title && f.title !== im.caption ? `Research: ${f.title}` : null].filter(Boolean).join(' · ')}</span>
    <span class="lb-credit muted">${im.sourceUrl ? html`<a href="${im.sourceUrl}" target="_blank" rel="noopener noreferrer">View at the source</a>` : ''}${im.rights ? ` · ${im.rights}` : ''}</span>`;
}
/** Open finding images in the photo viewer (call once per rendered page). */
export function bindFindingImages(root) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('.finding-image');
    if (!b) return;
    const all = [...b.parentElement.querySelectorAll('.finding-image')];
    openLightbox(all.map((x) => ({ src: x.dataset.full, title: x.dataset.title, caption: x.dataset.caption })), all.indexOf(b), b);
  });
}

function findingItem(f) {
  const d = findingDate(f.date);
  return html`<li class="finding" id="finding-${f.id}">
    <div class="finding-head">${confidenceBadge(f.confidence)}
      <strong>${f.title || humanize(f.eventType || f.kind || 'finding')}</strong>
      ${d ? html`<span class="muted finding-date">${formatDate(d)}</span>` : ''}</div>
    ${f.place ? html`<div class="finding-place">${tidy(f.place)}</div>` : ''}
    ${f.description ? html`<p>${linkIds(f.description)}</p>` : ''}
    ${f.quote ? html`<blockquote class="finding-quote" lang="und">${f.quote}</blockquote>` : ''}
    ${f.relative ? relativeLine(f.relative) : ''}
    ${findingImages(f)}
    ${f.conflictsWith ? (f.conflictResolved
      ? html`<p class="finding-conflict resolved"><strong>Corrected in the tree:</strong> ${f.conflictResolved}. <span class="muted">Before: ${linkIds(f.conflictsWith)}</span></p>`
      : html`<p class="finding-conflict"><strong>Differs from the tree:</strong> ${linkIds(f.conflictsWith)}</p>`) : ''}
    <details class="finding-src"><summary>${arr(f.sources).length === 1 ? 'Source' : `${arr(f.sources).length} sources`}</summary>${sourcesList(f.sources)}</details>
  </li>`;
}

/** Timeline rows for dated research events on a person. */
export function researchTimelineEvents(p) {
  return arr(p?.research?.findings)
    .filter((f) => f && f.kind === 'event' && f.date)
    .map((f) => ({
      type: f.eventType || 'event',
      date: findingDate(f.date),
      placeLabel: f.place || null,
      value: f.title || null,
      research: { id: f.id, confidence: f.confidence },
    }));
}

/** Notes about problems in the imported data (duplicates, conflicting parents) for one person. */
const WHAT = { birth: 'Birth', death: 'Death', parents: 'Parents', duplicate: 'Duplicate record', name: 'Name', 'other name': 'Other name', 'birth place': 'Birthplace', 'death place': 'Place of death', 'marriage place': 'Place of marriage' };
const fmtRaw = (v) => (/^(\d{1,2} )?[A-Z]{3} \d{4}$/.test(v || '') ? v.replace(/\b([A-Z])([A-Z]{2})\b/, (m, a, b) => a + b.toLowerCase()) : v);

/** Corrections made to the imported data from the records (data/corrections.json). */
export function correctionsPanel(p) {
  const list = arr(p?.corrections);
  if (!list.length) return '';
  return html`<aside class="notice correction-note" aria-label="Corrections">${list.map((c) => html`<p><strong>Corrected from the records:</strong> ${c.title}.
    ${c.confidence && c.confidence !== 'confirmed' ? confidenceBadge(c.confidence) : ''}
    <span class="small">${arr(c.changes).filter((x) => x.was && x.what !== 'duplicate').map((x, i) => html`${i ? '; ' : ''}${WHAT[x.what] || x.what[0].toUpperCase() + x.what.slice(1)} was ${fmtRaw(x.was)}`)}${arr(c.changes).some((x) => x.was && x.what !== 'duplicate') ? '. ' : ''}${c.why ? html`<span class="muted">${c.why}</span>` : ''}</span></p>`)}</aside>`;
}

export function dataNotesPanel(p) {
  const notes = arr(p?.dataNotes).filter((n) => !n.resolved);
  if (!notes.length) return '';
  return html`<aside class="notice data-note" aria-label="Data note">${notes.map((n) => {
    const others = arr(n.ids).filter((id) => id !== p.id).map(D.person).filter(Boolean);
    return html`<p><strong>Data note:</strong> ${linkIds(n.note)}${others.length ? html` See also: ${others.map((o, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(o.id)}">${D.displayName(o)} <span class="muted">(${D.lifeYears(o)})</span></a>`)}.` : ''}</p>`;
  })}</aside>`;
}

/** Context stories that apply to a person. */
function contextFor(p) {
  return arr(D.research().context).filter((c) => arr(c.appliesTo).includes(p.id));
}

export function researchPanel(p) {
  const r = p?.research;
  const ctx = contextFor(p);
  if (!r && !ctx.length) return '';
  const findings = arr(r?.findings);
  const relatives = findings.filter((f) => f.kind === 'relative' || (f.relative && !f.relative.inTreeId));
  const rest = findings.filter((f) => !relatives.includes(f));
  const order = { confirmed: 0, probable: 1, possible: 2 };
  rest.sort((a, b) => (order[a.confidence] ?? 3) - (order[b.confidence] ?? 3));
  return html`<section class="panel research" aria-labelledby="h-research">
    <h2 id="h-research">Research <span class="muted">(${findings.length} ${findings.length === 1 ? 'finding' : 'findings'})</span></h2>
    <p class="muted small">Found in archives and indexes beyond the ${D.primaryLabel()} data. Each finding lists its sources and how certain the match is.</p>
    ${r?.narrative ? html`<div class="prose research-narrative">${r.narrative.split(/\n{2,}/).map((t) => html`<p>${linkIds(t)}</p>`)}</div>` : ''}
    ${rest.length ? html`<ol class="findings">${rest.map(findingItem)}</ol>` : ''}
    ${relatives.length ? html`<h3>Relatives found in records</h3><ol class="findings">${relatives.map(findingItem)}</ol>` : ''}
    ${ctx.length ? html`<h3>Historical background</h3>${ctx.map((c) => html`<details class="context"><summary>${c.title}</summary>
      <div class="prose">${String(c.text || '').split(/\n{2,}/).map((t) => html`<p>${t}</p>`)}</div>${sourcesList(c.sources)}</details>`)}` : ''}
  </section>`;
}

/** People named in records who are not in the tree yet, grouped by the tree person they were found through. */
function newPeopleSection(people) {
  const rows = [];
  for (const p of people) {
    const seen = new Set();
    for (const f of arr(p.research.findings)) {
      const r = f.relative;
      if (!r?.name || r.inTreeId) continue;
      const key = `${r.name}|${r.relation}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ p, f, r });
    }
  }
  if (!rows.length) return '';
  const by = new Map();
  for (const x of rows) { if (!by.has(x.p.id)) by.set(x.p.id, []); by.get(x.p.id).push(x); }
  return html`<section class="panel"><h2>New people found in records <span class="muted">(${rows.length})</span></h2>
    <p class="muted small">Named in parish registers and censuses, but not in the tree yet. Grouped by the person they were found through.</p>
    ${[...by.values()].map((list) => html`<details class="context"><summary><a href="#/person/${encodeURIComponent(list[0].p.id)}">${D.displayName(list[0].p)}</a> <span class="muted">(${D.lifeYears(list[0].p)}) · ${list.length} ${list.length === 1 ? 'person' : 'people'}</span></summary>
      <ul class="new-people">${list.map(({ f, r }) => html`<li>${confidenceBadge(f.confidence)} <strong>${r.name}</strong> <span class="muted">${cap(r.relation || 'relative')}${r.birth || r.death ? html` · ${[r.birth ? `b. ${fmtLoose(r.birth)}` : null, r.death ? `d. ${fmtLoose(r.death)}` : null].filter(Boolean).join(', ')}` : ''}</span></li>`)}</ul></details>`)}
  </section>`;
}

/** #/research overview page. */
export function renderResearch(app) {
  const R = D.research();
  const groups = Object.entries(R.groups || {});
  const people = D.allPeople().filter((p) => p.research);
  const findings = people.flatMap((p) => arr(p.research.findings));
  const byConf = (c) => findings.filter((f) => f.confidence === c).length;
  const showQuestions = D.buildMode() !== 'public';
  app.innerHTML = String(html`<article class="research-page">
    <section class="panel">
      <h1 tabindex="-1">Research</h1>
      <p>Details found in archives and indexes that are not in the ${D.primaryLabel()} data. Every finding links to its sources
        and is marked ${confidenceBadge('confirmed')}, ${confidenceBadge('probable')} or ${confidenceBadge('possible')}.</p>
      ${findings.length ? html`<p class="muted">${findings.length} findings about ${people.length} people: ${byConf('confirmed')} confirmed, ${byConf('probable')} probable, ${byConf('possible')} possible leads.</p>`
        : html`<p class="muted">No research has been merged yet.</p>`}
    </section>
    ${people.length ? html`<section class="panel"><h2>People researched</h2><div class="cards">${D.sortByBirth(people).map((p) => html`<a class="pcard" href="#/person/${encodeURIComponent(p.id)}">
      <span class="pcard-text"><span class="pcard-name">${D.displayName(p)}</span><span class="pcard-meta">${D.lifeYears(p)} · ${arr(p.research.findings).length ? `${arr(p.research.findings).length} ${arr(p.research.findings).length === 1 ? 'finding' : 'findings'}` : 'searched, nothing found yet'}</span></span></a>`)}</div></section>` : ''}
    ${newPeopleSection(people)}
    ${arr(R.context).length ? html`<section class="panel"><h2>Historical background</h2>${arr(R.context).map((c) => html`<details class="context"><summary>${c.title}</summary>
      <div class="prose">${String(c.text || '').split(/\n{2,}/).map((t) => html`<p>${t}</p>`)}</div>
      ${arr(c.appliesTo).map(D.person).filter(Boolean).length ? html`<p class="muted small">About: ${arr(c.appliesTo).map(D.person).filter(Boolean).map((p, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a>`)}</p>` : ''}
      ${sourcesList(c.sources)}</details>`)}</section>` : ''}
    ${arr(R.places).length ? html`<section class="panel"><h2>Places</h2><dl class="facts places">${arr(R.places).map((pl) => html`<dt>${pl.name}${pl.lat != null && pl.lon != null ? html` <a class="small" href="https://www.openstreetmap.org/?mlat=${pl.lat}&mlon=${pl.lon}#map=12/${pl.lat}/${pl.lon}" target="_blank" rel="noopener noreferrer">map ↗</a>` : ''}</dt>
      <dd>${pl.note || ''}${arr(pl.asWrittenInTree).length ? html` <span class="muted">Written in the tree as: ${arr(pl.asWrittenInTree).join(', ')}</span>` : ''}${sourcesList(pl.sources)}</dd>`)}</dl></section>` : ''}
    ${arr(R.dataNotes).length ? html`<section class="panel"><h2>Problems found in the ${D.primaryLabel()} data</h2>
      <p class="muted small">Possible duplicate profiles and conflicting parents spotted while researching. They are not changed automatically.</p>
      <ul class="data-notes">${arr(R.dataNotes).map((n) => html`<li>${arr(n.ids).map(D.person).filter(Boolean).map((o, i) => html`${i ? ' · ' : ''}<a href="#/person/${encodeURIComponent(o.id)}">${D.displayName(o)} <span class="muted">(${D.lifeYears(o)})</span></a>`)}<div class="small">${linkIds(n.note)}</div></li>`)}</ul></section>` : ''}
    ${groups.length ? html`<section class="panel"><h2>Research lines</h2>${groups.map(([id, g]) => html`<details class="context"><summary><strong>${humanize(id)}</strong>${g.researchedAt ? html` <span class="muted">· ${g.researchedAt}</span>` : ''}</summary>
      ${g.summary ? html`<p>${g.summary}</p>` : ''}
      ${showQuestions && arr(g.openQuestions).length ? html`<h4>Open questions</h4><ul>${arr(g.openQuestions).map((q) => html`<li>${typeof q === 'string' ? q : JSON.stringify(q)}</li>`)}</ul>` : ''}
      ${showQuestions && arr(g.searchedWithoutResult).length ? html`<h4>Searched without result</h4><ul class="small">${arr(g.searchedWithoutResult).map((s) => html`<li>${s.source || ''}${s.query ? html` — <code>${s.query}</code>` : ''}${s.note ? html` <span class="muted">${s.note}</span>` : ''}</li>`)}</ul>` : ''}
    </details>`)}</section>` : ''}
  </article>`);
  document.title = `Research · ${document.body.dataset.siteTitle || 'Family tree'}`;
}
