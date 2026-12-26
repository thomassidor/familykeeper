// Research findings (data/research/*.json merged by scripts/merge-research.mjs).
// Findings are shown apart from the GEDCOM facts, always with confidence and sources.

import { html, asWritten, tidy, placeName, formatDate, cap, humanize, t, th, tn, plural } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import * as API from '../api.js';
import { isRelativesEvent } from '../life.js';
import { openLightbox } from '../lightbox.js';
import { tabBar, tabPanel, bindTabs } from '../tabs.js';
import { lineFilter, bindLineFilter } from '../line-filter.js';
import { familyLine } from '../family-line.js';
import { stillDiffers } from '../life-rows.js';

const arr = (x) => (Array.isArray(x) ? x : []);

/** Free text with person ids ("I12", "R-anna", "P-1234567") turned into links to those people. */
export function linkIds(text) {
  // research notes compare with the data file ("Not in tree.json."): readers know it as the family tree
  const parts = String(text ?? '').replace(/\btree\.json\b/g, t('the family tree')).split(/\b([A-Z]{0,3}-?[A-Z]?\d{1,19})\b/);
  return html`${parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const o = D.person(part);
    return o ? html`<a href="#/person/${encodeURIComponent(o.id)}">${D.displayName(o)}</a>` : part;
  })}`;
}

/** How certain a finding is: the words of To review (admin-research-queue.js SURE), everywhere. */
export const CONFIDENCE = {
  confirmed: { label: N_('Sure match'), hint: N_('The name, date, place and a relative in the record all fit this person.') },
  probable: { label: N_('Strong match'), hint: N_('The record fits this person well, but one detail is missing or unclear.') },
  possible: { label: N_('Unsure'), hint: N_('This may be about someone else. It has not been checked yet.') },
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
  if (v && typeof v === 'object') { const d = findingDate(v); return d ? formatDate(d) : ''; }
  const t = String(v ?? '').trim();
  const d = /^\d{3,4}(-\d{1,2}){0,2}$/.test(t) ? findingDate({ iso: t }) : null;
  return d ? formatDate(d) : t;
}

/** The label for how certain a finding is; a press says what it means. plain: only the label, where the whole row is pressed. */
export function confidenceBadge(c, { plain = false } = {}) {
  const k = CONFIDENCE[c] ? c : 'possible';
  return plain ? html`<span class="conf conf-${k}">${t(CONFIDENCE[k].label)}</span>`
    : html`<button type="button" class="conf conf-${k}" data-conf="${k}" aria-expanded="false">${t(CONFIDENCE[k].label)}</button>`;
}
// what a label means, in a note under it: closed by Escape, by a press anywhere, and when the page moves
let note = null;
const closeNote = () => { note?.by.setAttribute('aria-expanded', 'false'); note?.el.remove(); note = null; };
globalThis.document?.addEventListener('click', (e) => {
  const by = e.target.closest?.('[data-conf]'), again = by && note?.by === by;
  closeNote();
  if (!by || again) return;
  e.preventDefault();   // on the line of something that folds
  const el = document.createElement('div');
  el.className = 'conf-note'; el.setAttribute('role', 'status');
  (by.closest('dialog') || document.body).append(el);
  el.textContent = t(CONFIDENCE[by.dataset.conf].hint);
  const at = by.getBoundingClientRect(), wide = document.documentElement.clientWidth;
  el.style.left = `${Math.max(8, Math.min(at.left, wide - el.offsetWidth - 8))}px`;
  el.style.top = `${at.bottom + el.offsetHeight + 8 > innerHeight ? at.top - el.offsetHeight - 6 : at.bottom + 6}px`;
  by.setAttribute('aria-expanded', 'true');
  note = { by, el };
});
globalThis.document?.addEventListener('keydown', (e) => { if (e.key === 'Escape' && note) { e.preventDefault(); e.stopPropagation(); closeNote(); } }, true);
globalThis.document?.addEventListener('scroll', closeNote, { capture: true, passive: true });

function sourceItem(s) {
  if (!s || typeof s !== 'object') return '';
  // what follows from other findings has those as its sources (core/research/compare.mjs)
  if (s.finding) {
    const f = Object.values(D.treeDoc()?.people || {}).flatMap((p) => arr(p.research?.findings)).find((x) => x.id === s.finding), name = f?.title || s.title || s.finding;
    return html`<li>${f ? html`<button type="button" class="linkish" data-open-finding="${s.finding}" aria-haspopup="dialog">${name}</button>` : html`<span>${name}</span>`}${f?.rejected ? html` <span class="f-mark f-wrong">${t('Marked as wrong')}</span>` : ''}${s.quote ? html` <q class="muted" lang="und">${s.quote}</q>` : ''}</li>`;
  }
  const title = s.title || s.repository || s.url || t('Source');
  const bits = [s.repository && s.repository !== title ? s.repository : null, s.citation, s.accessed ? t('accessed {date}', { date: s.accessed }) : null].filter(Boolean);
  return html`<li>${s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${title}</a>` : html`<span>${title}</span>`}${bits.length ? html` <span class="muted">— ${bits.join(' · ')}</span>` : ''}${s.credit || s.terms ? html`<br><small class="muted">${s.credit && /^https?:/.test(s.creditUrl || '') ? html`<a href="${s.creditUrl}" target="_blank" rel="noopener noreferrer">${s.credit}</a>` : s.credit || ''} ${s.terms || ''}</small>` : ''}</li>`;
}

export function sourcesList(sources) {
  const list = arr(sources);
  if (!list.length) return '';
  return html`<ul class="finding-sources" aria-label="${t('Sources')}">${list.map(sourceItem)}</ul>`;
}

/** "b. 1850, d. 1910" for a relative found in a record. */
const lifeOf = (r) => [r.birth ? t('b. {date}', { date: fmtLoose(r.birth) }) : null, r.death ? t('d. {date}', { date: fmtLoose(r.death) }) : null].filter(Boolean).join(', ');

export function relativeLine(r) {
  if (!r?.name) return '';
  const inTree = r.inTreeId && D.person(r.inTreeId);
  const life = lifeOf(r);
  return html`<div class="finding-relative"><span class="muted">${cap(r.relation || t('relative'))}:</span>
    ${inTree ? html`<a href="#/person/${encodeURIComponent(inTree.id)}">${D.displayName(inTree)}</a>` : html`<strong>${r.name}</strong> <span class="tag-new">${t('not yet in tree')}</span>`}
    ${life ? html` <span class="muted">(${life})</span>` : ''}</div>`;
}

export function imageCaption(im, f) {
  const d = findingDate(typeof im.date === 'string' ? { iso: im.date } : im.date) || findingDate(f?.date);
  return html`<strong class="lb-title">${im.caption || f?.title || t('Image')}</strong>
    <span class="lb-meta">${[d ? formatDate(d) : null, f?.title && f.title !== im.caption ? t('Research: {title}', { title: f.title }) : null].filter(Boolean).join(' · ')}</span>
    <span class="lb-credit muted">${im.sourceUrl ? html`<a href="${im.sourceUrl}" target="_blank" rel="noopener noreferrer">${t('View at the source')}</a>` : ''}${im.pageLocal && API.isLive() ? html`${im.sourceUrl ? ' · ' : ''}<a href="${D.mediaUrl({ local: im.pageLocal })}" target="_blank" rel="noopener">${t('The whole page')}</a>` : ''}${im.rights ? ` · ${im.rights}` : ''}</span>`;
}
// one press opens one thing: the whole site listens, and so does a page or a dialog in it
const answered = new WeakSet();
/** Open finding images in the photo viewer, and a finding in its dialog (call once per rendered page). */
export function bindFindingImages(root) {
  root.addEventListener('click', (e) => {
    if (answered.has(e)) return;
    const open = e.target.closest('[data-open-finding]');
    if (open || e.target.closest('.finding-image')) answered.add(e);
    if (open) { import('./finding.js').then((m) => m.openFinding(open.dataset.openFinding, open)); return; }
    const b = e.target.closest('.finding-image');
    if (!b) return;
    const all = [...b.parentElement.querySelectorAll('.finding-image')];
    openLightbox(all.map((x) => ({ src: x.dataset.full, title: x.dataset.title, caption: x.dataset.caption })), all.indexOf(b), b);
  });
}

/** A finding as one line of the list; a press opens it (finding.js). canAdd: a relative it names can be added from here. */
function findingRow(p, f, { canAdd = false } = {}) {
  const d = findingDate(f.date), r = f.relative, title = f.title || (f.eventType || f.kind ? t(humanize(f.eventType || f.kind)) : t('Finding'));
  // somebody it names who is not in the tree: who they are, unless the title says so
  const who = r?.name && !r.inTreeId ? [title.includes(r.name) ? '' : `${cap(r.relation || t('relative'))}: ${r.name}`, lifeOf(r)].filter(Boolean).join(', ') : '';
  return html`<li class="f-row${f.rejected ? ' is-rejected' : ''}">
    <button type="button" class="f-open" data-open-finding="${f.id}" aria-haspopup="dialog">
      <span class="f-date">${d ? formatDate(d) : ''}</span>
      <span class="f-title">${title}${who ? html` <span class="muted">${who}</span>` : ''}</span>
      <span class="f-marks">${f.rejected ? html`<span class="f-mark f-wrong">${t('Marked as wrong')}</span>` : html`${stillDiffers(p, f) ? html`<span class="f-mark">${t('Differs from the tree')}</span>` : ''}${confidenceBadge(f.confidence, { plain: true })}`}</span></button>
    ${canAdd && r?.name && !r.inTreeId && relationOf(r.relation) && !f.rejected ? html`<button type="button" class="btn btn-small" data-add-found="${f.id}" aria-label="${t('Add {name} to the tree', { name: r.name })}">${t('Add to the tree')}</button>` : ''}</li>`;
}

/** Dated research events on a person; a relative's own birth or death is left to the findings, and so is what was marked as wrong. */
export function researchTimelineEvents(p) {
  return arr(p?.research?.findings)
    .filter((f) => f && f.kind === 'event' && f.date && !f.rejected && !isRelativesEvent(p, f))
    .map((f) => ({
      type: f.eventType || 'event',
      date: findingDate(f.date),
      placeLabel: f.place || null,
      title: f.title || null,
      with: f.relative?.inTreeId || null,
      research: { id: f.id, confidence: f.confidence },
    }));
}

/** Notes about problems in the imported data (duplicates, conflicting parents) for one person. */
const WHAT = { birth: N_('Birth'), death: N_('Death'), parents: N_('Parents'), duplicate: N_('Duplicate record'), name: N_('Name'), 'other name': N_('Other name'), 'birth place': N_('Birthplace'), 'death place': N_('Place of death'), 'marriage place': N_('Place of marriage') };
const fmtRaw = (v) => (/^(\d{1,2} )?[A-Z]{3} \d{4}$/.test(v || '') ? v.replace(/\b([A-Z])([A-Z]{2})\b/, (m, a, b) => a + b.toLowerCase()) : v);

/** Corrections made to the imported data from the records (data/corrections.json). */
export function correctionsPanel(p) {
  const list = arr(p?.corrections);
  if (!list.length) return '';
  return html`<aside class="notice correction-note" aria-label="${t('Corrections')}">${list.map((c) => html`<p><strong>${t('Corrected from the records:')}</strong> ${c.title}.
    ${c.confidence && c.confidence !== 'confirmed' ? confidenceBadge(c.confidence) : ''}
    <span class="small">${arr(c.changes).filter((x) => x.was && x.what !== 'duplicate').map((x, i) => html`${i ? '; ' : ''}${t('{what} was {value}', { what: WHAT[x.what] ? t(WHAT[x.what]) : x.what[0].toUpperCase() + x.what.slice(1), value: fmtRaw(x.was) })}`)}${arr(c.changes).some((x) => x.was && x.what !== 'duplicate') ? '. ' : ''}${c.why ? html`<span class="muted">${c.why}</span>` : ''}</span></p>`)}</aside>`;
}

export function dataNotesPanel(p) {
  const notes = arr(p?.dataNotes).filter((n) => !n.resolved);
  if (!notes.length) return '';
  return html`<aside class="notice data-note" aria-label="${t('Data note')}">${notes.map((n) => {
    const others = arr(n.ids).filter((id) => id !== p.id).map(D.person).filter(Boolean);
    return html`<p><strong>${t('Data note:')}</strong> ${linkIds(n.note)}${others.length ? html` ${th('See also: {people}.', { people: others.map((o, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(o.id)}">${D.displayName(o)} <span class="muted">(${D.lifeYears(o)})</span></a>`) })}` : ''}</p>`;
  })}</aside>`;
}

/** Context stories that apply to a person. */
function contextFor(p) {
  return arr(D.research().context).filter((c) => arr(c.appliesTo).includes(p.id));
}

/**
 * What the researchers noted about the records (a doubt, a page number) and what was corrected in the tree:
 * for whoever checks the research, so folded away and not before the person's own story.
 */
export function recordNotes(p) {
  const n = arr(p?.dataNotes).filter((x) => !x.resolved).length + arr(p?.corrections).length;
  return n ? html`<details class="panel record-notes"><summary>${tn(n, '{n} note about the records', '{n} notes about the records')}</summary>
    ${dataNotesPanel(p)}${correctionsPanel(p)}</details>` : '';
}

const FIRST = 8;   // more findings than this (and a few): the rest behind "Show all"; styles.css hides them

export function researchPanel(p) {
  const r = p?.research;
  const ctx = contextFor(p);
  if (!r && !ctx.length) return '';
  const findings = arr(r?.findings);
  const relatives = findings.filter((f) => f.kind === 'relative' || (f.relative && !f.relative.inTreeId));
  const rest = findings.filter((f) => !relatives.includes(f));
  const order = { confirmed: 0, probable: 1, possible: 2 };
  rest.sort((a, b) => Boolean(a.rejected) - Boolean(b.rejected) || (order[a.confidence] ?? 3) - (order[b.confidence] ?? 3));
  const canAdd = API.canEdit() && API.hasServer(), told = String(r?.narrative || '').split(/\n{2,}/).filter((x) => x.trim());
  const list = (fs, label) => {
    const more = fs.length > FIRST + 3;
    return html`<ol class="f-list${more ? ' f-cut' : ''}" aria-label="${label}">${fs.map((f) => findingRow(p, f, { canAdd }))}</ol>
      ${more ? html`<p class="f-more"><button type="button" class="btn btn-small" data-show-findings>${t('Show all {n} findings', { n: fs.length })}</button></p>` : ''}`;
  };
  return html`<section class="panel research" aria-labelledby="h-research">
    <h2 id="h-research">${t('Research')} <span class="muted">(${tn(findings.length, '{n} finding', '{n} findings')})</span></h2>
    <p class="muted small">${D.primaryLabel() ? t('Found in archives and indexes beyond the {source} data. Press a finding to see its source.', { source: D.primaryLabel() }) : t('Found in archives and indexes beyond the imported tree. Press a finding to see its source.')}</p>
    ${told.length ? html`<div class="prose research-narrative"><p>${linkIds(told[0])}</p>${told.length > 1 ? html`<details><summary>${t('Read more')}</summary>${told.slice(1).map((x) => html`<p>${linkIds(x)}</p>`)}</details>` : ''}</div>` : ''}
    ${rest.length ? list(rest, t('Research')) : ''}
    ${relatives.length ? html`<h3>${t('Relatives found in records')}</h3>${list(relatives, t('Relatives found in records'))}` : ''}
    ${ctx.length ? html`<h3>${t('Historical background')}</h3>${ctx.map((c) => html`<details class="context"><summary>${c.title}</summary>
      <div class="prose">${String(c.text || '').split(/\n{2,}/).map((t) => html`<p>${t}</p>`)}</div>${asWritten([c.written?.title, c.written?.text])}${sourcesList(c.sources)}</details>`)}` : ''}
  </section>`;
}

/** What a record calls a relative -> the relation in the add form (person-edit.js), or null for one it does not have, such as a grandfather. */
const RELATION = { father: 'father', mother: 'mother', parent: 'parent', husband: 'partner', wife: 'partner', spouse: 'partner', partner: 'partner',
  son: 'son', daughter: 'daughter', child: 'child', brother: 'brother', sister: 'sister', sibling: 'sibling' };
const relationOf = (word) => RELATION[/^\s*([a-z]+)\s*(?:$|[(,;])/i.exec(word || '')?.[1]?.toLowerCase()] || null;

/** A finding's relative as the add form's fields: the last word of the name is the surname. */
const formFields = (r) => {
  const words = String(r.name).trim().split(/\s+/);
  const date = (d) => (!d ? '' : typeof d === 'object' ? d.iso || d.raw || '' : String(d));
  const w = String(r.relation || '').toLowerCase();
  return { given: r.given || (words.length > 1 ? words.slice(0, -1).join(' ') : words[0]), surname: r.surname || (words.length > 1 ? words.at(-1) : ''),
    sex: r.sex || (/^(father|son|husband|brother)\b/.test(w) ? 'M' : /^(mother|daughter|wife|sister)\b/.test(w) ? 'F' : 'U'), birthDate: date(r.birth), deathDate: date(r.death), deceased: Boolean(r.death) };
};

/** The add form for somebody a finding names, filled in from it. */
export async function addFound(p, f, opener) {
  (await import('./person-edit.js')).openAddRelative(p, opener, { finding: f.id, rel: relationOf(f.relative.relation), fields: formFields(f.relative) });
}

/** People named in records who are not in the tree yet, grouped by the tree person they were found through. */
function newPeopleRows(people) {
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
  return rows;
}
function newPeopleSection(rows, canAdd = false) {
  const by = new Map();
  for (const x of rows) { if (!by.has(x.p.id)) by.set(x.p.id, []); by.get(x.p.id).push(x); }
  return html`<section class="panel"><h2>${t('New people found in records')} <span class="muted">(${rows.length})</span></h2>
    <p class="muted small">${t('Named in parish registers and censuses, but not in the tree yet. Grouped by the person they were found through.')}</p>
    ${[...by.values()].map((list) => html`<details class="context"><summary><a href="#/person/${encodeURIComponent(list[0].p.id)}">${D.displayName(list[0].p)}</a> <span class="muted">(${D.lifeYears(list[0].p)}) · ${plural(list.length, 'person', 'people')}</span></summary>
      <ul class="new-people">${list.map(({ f, r }) => html`<li>${confidenceBadge(f.confidence)} <strong>${r.name}</strong> <span class="muted">${cap(r.relation || t('relative'))}${r.birth || r.death ? html` · ${lifeOf(r)}` : ''}</span>${canAdd && relationOf(r.relation) && !f.rejected ? html` <button type="button" class="btn btn-small" data-add-found="${f.id}">${t('Add to the tree')}</button>` : ''}</li>`)}</ul></details>`)}
  </section>`;
}

const TABS = [['overview', N_('Overview')], ['people', N_('People')], ['new', N_('New people')], ['background', N_('Background')], ['places', N_('Places')], ['problems', N_('Tree problems')], ['lines', N_('Research lines')]];
const fileTitle = (id) => cap(String(id).replace(/[-_]+/g, ' '));
/** What a research line is called: who it is about, or, when nobody it names is in the tree, the name of its file. */
const lineTitle = (id, g) => {
  const names = [...new Set(arr(g?.people))].map(D.person).filter((p) => p && !D.isPrivate(p)).map((p) => D.displayName(p));
  if (names.length === 1) return names[0];
  if (names.length === 2) return t('{name} and {other}', { name: names[0], other: names[1] });
  if (names.length) return tn(names.length - 1, '{name} and {n} other', '{name} and {n} others', { name: names[0] });
  return fileTitle(id);
};
const peopleLinks = (ids) => arr(ids).map(D.person).filter(Boolean).map((p, i) => html`${i ? ', ' : ''}<a href="#/person/${encodeURIComponent(p.id)}">${D.displayName(p)}</a>`);
const paragraphs = (text, link = false) => String(text || '').split(/\n{2,}/).filter((x) => x.trim()).map((x) => html`<p>${link ? linkIds(x) : x}</p>`);
const personCard = (p) => html`<a class="pcard" href="#/person/${encodeURIComponent(p.id)}" data-name="${D.displayName(p).toLowerCase()}">
  <span class="pcard-text"><span class="pcard-name">${D.displayName(p)}</span><span class="pcard-meta">${D.lifeYears(p)} · ${arr(p.research.findings).length ? tn(arr(p.research.findings).length, '{n} finding', '{n} findings') : t('searched, nothing found yet')}</span></span></a>`;

/** The research lines, by the family line they belong to (lines: /api/research/lines; none: one list). latest: [{ id, g }], newest first. */
function linesPanel(latest, lines, people) {
  const found = {};
  for (const p of people) for (const f of arr(p.research.findings)) {
    const c = (found[f.group] ||= { n: 0, images: 0, differ: 0, confirmed: 0, probable: 0, possible: 0 });
    c.n++; c.images += arr(f.images).length; if (stillDiffers(p, f)) c.differ++; if (f.confidence in c) c[f.confidence]++;
  }
  const lineOf = (id) => lines.find((l) => arr(l.groups).some((x) => id === x || id.startsWith(x)))?.id || 'other';
  const row = ({ id, g }) => {
    const d = findingDate({ iso: g.researchedAt }), c = found[id];
    return html`<details class="rs-group" id="line-${id}"><summary>
        <span class="rs-date">${d ? formatDate(d) : ''}</span><strong class="rs-gname">${lineTitle(id, g)}</strong>
        <span class="rs-counts">${c ? html`${tn(c.n, '{n} finding', '{n} findings')}${c.images ? ` · ${tn(c.images, '{n} image', '{n} images')}` : ''}${c.differ ? html` · <span class="rs-warn">${tn(c.differ, '{n} differs from the tree', '{n} differ from the tree')}</span>` : ''}` : t('nothing found')}</span>
        ${c ? html`<span class="rs-conf" aria-hidden="true">${['confirmed', 'probable', 'possible'].map((k) => (c[k] ? html`<span class="b-${k}" style="flex:${c[k]}"></span>` : ''))}</span>` : ''}</summary>
      ${peopleLinks(g.people).length ? html`<p class="small">${peopleLinks(g.people)}</p>` : ''}
      ${g.summary ? html`<p>${linkIds(g.summary)}</p>` : ''}
      ${D.buildMode() !== 'public' && arr(g.openQuestions).length ? html`<h4>${t('Open questions')}</h4><ul>${arr(g.openQuestions).map((q) => html`<li>${typeof q === 'string' ? q : JSON.stringify(q)}</li>`)}</ul>` : ''}
      ${D.buildMode() !== 'public' && arr(g.searchedWithoutResult).length ? html`<h4>${t('Searched without result')}</h4><ul class="small">${arr(g.searchedWithoutResult).map((x) => html`<li>${x.source || ''}${x.query ? html` — <code>${x.query}</code>` : ''}${x.note ? html` <span class="muted">${x.note}</span>` : ''}</li>`)}</ul>` : ''}
      ${API.hasServer() && API.may('research') ? html`<p><button type="button" class="btn btn-quiet" data-report="${id}">${t('Read the full report')}</button></p><div class="rs-report" hidden></div>` : ''}
    </details>`;
  };
  const parts = [...lines, { id: 'other', title: lines.length ? t('Other') : t('Research lines'), people: [] }].map((l) => [l, latest.filter(({ id }) => lineOf(id) === l.id)]).filter(([, gs]) => gs.length);
  return parts.map(([l, gs]) => html`<section class="panel rs-line"><h2>${l.title} <span class="muted">(${gs.length})</span></h2>
    ${peopleLinks(l.people).length ? html`<p class="small">${peopleLinks(l.people)}</p>` : ''}${gs.map(row)}</section>`);
}

/** #/research: what the research found, in tabs: an overview, the people, the people found in records, the
 *  historical background, the places, and every research line. With ?line=<person>
 *  only what is about that person's family (family-line.js). */
export function renderResearch(app, tab, params = new URLSearchParams()) {
  const R = D.research();
  const chosen = D.person(params.get('line'))?.id || null, line = chosen && familyLine(D.treeDoc(), chosen);
  const about = (ids) => !line || arr(ids).some((id) => line.has(D.person(id)?.id));
  const query = chosen ? `?line=${encodeURIComponent(chosen)}` : '';
  const groups = Object.entries(R.groups || {}).filter(([, g]) => about(g.people));
  const people = D.allPeople().filter((p) => p.research && (!line || line.has(p.id)));
  const findings = people.flatMap((p) => arr(p.research.findings));
  const byConf = (c) => findings.filter((f) => f.confidence === c).length;
  const showQuestions = D.buildMode() !== 'public';
  const newRows = newPeopleRows(people);
  const context = arr(R.context).filter((c) => about(c.appliesTo)), places = arr(R.places).filter((pl) => about(pl.appliesTo));
  // newest research first (same day: the one added last)
  const latest = groups.map(([id, g], i) => ({ id, g, i })).sort((a, b) => String(b.g.researchedAt || '').localeCompare(String(a.g.researchedAt || '')) || b.i - a.i);
  const counts = { people: people.length, new: newRows.length, background: context.length, places: places.length, lines: groups.length };
  const tabs = TABS.filter(([id]) => id === 'overview' || counts[id]);
  const ids = tabs.map(([id]) => id);
  const current = ids.includes(tab) ? tab : 'overview';
  const conf = { confirmed: byConf('confirmed'), probable: byConf('probable'), possible: byConf('possible') };

  const overview = html`
    ${latest.length ? html`<section class="panel"><h2>${t('Latest research')}</h2>
      <ol class="research-latest">${latest.slice(0, 5).map(({ id, g }) => { const d = findingDate({ iso: g.researchedAt }); return html`<li>
        <div class="research-latest-head"><a href="#/research/lines" data-tab="lines" data-to="line-${id}"><strong>${lineTitle(id, g)}</strong></a>${d ? html` <span class="muted small">${formatDate(d)}</span>` : ''}</div>
        ${arr(g.people).map(D.person).filter(Boolean).length ? html`<p class="small">${peopleLinks(g.people)}</p>` : ''}
        ${g.summary ? html`<p class="research-latest-text">${linkIds(g.summary)}</p>` : ''}
      </li>`; })}</ol>
      ${groups.length > 5 ? html`<p><a href="#/research/lines" data-tab="lines">${t('All research lines')}</a></p>` : ''}
    </section>` : ''}
    ${people.length ? html`<section class="panel"><h2>${t('Most findings')}</h2>
      <div class="cards">${[...people].sort((a, b) => arr(b.research.findings).length - arr(a.research.findings).length).slice(0, 9).map(personCard)}</div>
      ${people.length > 9 ? html`<p><a href="#/research/people" data-tab="people">${t('All researched people')}</a></p>` : ''}
    </section>` : ''}`;

  const panels = {
    overview,
    people: html`<section class="panel"><h2>${t('People researched')} <span class="muted">(${people.length})</span></h2>
      <label class="research-find">${t('Find a person')} <input type="search" data-find autocomplete="off"></label>
      <div class="cards" data-cards>${D.sortByBirth(people).map(personCard)}</div>
      <p class="muted" data-none hidden>${t('No one by that name.')}</p></section>`,
    new: newRows.length ? newPeopleSection(newRows, API.canEdit() && API.hasServer()) : '',
    background: html`<section class="panel"><h2>${t('Historical background')} <span class="muted">(${context.length})</span></h2>${context.map((c) => html`<details class="context"><summary>${c.title}</summary>
      <div class="prose">${paragraphs(c.text)}</div>${asWritten([c.written?.title, c.written?.text])}
      ${peopleLinks(c.appliesTo).length ? html`<p class="muted small">${th('About: {people}', { people: peopleLinks(c.appliesTo) })}</p>` : ''}
      ${sourcesList(c.sources)}</details>`)}</section>`,
    places: html`<section class="panel"><h2>${t('Places')} <span class="muted">(${places.length})</span></h2>${places.map((pl) => html`<details class="context research-place"><summary><strong>${pl.name}</strong>${peopleLinks(pl.appliesTo).length ? html` <span class="muted small">· ${plural(peopleLinks(pl.appliesTo).length, 'person', 'people')}</span>` : ''}</summary>
      <div class="prose">${paragraphs(pl.note || pl.text, true)}</div>${asWritten(pl.written?.note || pl.written?.text)}
      ${arr(pl.asWrittenInTree).length ? html`<p class="muted small">${t('Written in the tree as: {names}', { names: arr(pl.asWrittenInTree).join(', ') })}</p>` : ''}
      ${peopleLinks(pl.appliesTo).length ? html`<p class="muted small">${th('About: {people}', { people: peopleLinks(pl.appliesTo) })}</p>` : ''}
      ${pl.lat != null && pl.lon != null ? html`<p class="small"><a href="https://www.openstreetmap.org/?mlat=${pl.lat}&mlon=${pl.lon}#map=12/${pl.lat}/${pl.lon}" target="_blank" rel="noopener noreferrer">${t('map')} ↗</a></p>` : ''}
      ${sourcesList(pl.sources)}</details>`)}</section>`,
    lines: html`<div data-lines>${linesPanel(latest, [], people)}</div>`,
  };

  app.innerHTML = String(html`<article class="research-page">
    <header class="research-top">
      <div class="rv-top"><h1 tabindex="-1">${t('Research')}</h1>${D.allPeople().some((p) => p.research) ? lineFilter({ chosen, to: (id) => `#/research${id ? `?line=${encodeURIComponent(id)}` : ''}` }) : ''}</div>
      <p class="muted">${D.primaryLabel() ? t('Details found in archives and indexes that are not in the {source} data, each with its sources.', { source: D.primaryLabel() }) : t('Details found in archives and indexes that are not in the imported tree, each with its sources.')}</p>
      ${findings.length ? html`<div class="research-conf">
          <span class="rs-conf" aria-hidden="true">${['confirmed', 'probable', 'possible'].map((k) => conf[k] ? html`<span class="b-${k}" style="flex:${conf[k]}"></span>` : '')}</span>
          <p>${['confirmed', 'probable', 'possible'].filter((k) => conf[k]).map((k) => html`<span>${confidenceBadge(k)} <strong>${conf[k]}</strong></span>`)}</p>
        </div>`
        : html`<p class="muted">${line ? t('Nothing has been found about this family yet.') : t('No research has been merged yet.')}</p>`}
    </header>
    ${findings.length || groups.length ? html`${tabBar(tabs.map(([id, label]) => [id, t(label), id === 'overview' ? 0 : counts[id]]), current, t('Research'))}
    ${tabs.map(([id]) => tabPanel(id, current, panels[id]))}` : ''}
  </article>`);

  const bound = app.querySelector('.page-tabs') ? bindTabs(app, { ids, base: '#/research', query }) : null;
  const box = app.querySelector('[data-lines]'), open = params.get('open');
  const openLine = () => { const el = open && document.getElementById(`line-${open}`); if (el) bound.reveal(el); };
  if (box && API.hasServer()) {
    API.api('/api/research/lines').then((lines) => {
      const was = [...box.querySelectorAll('details[open]')].map((d) => d.id);
      box.innerHTML = String(html`${linesPanel(latest, lines, people)}`);
      was.forEach((id) => { const d = document.getElementById(id); if (d) d.open = true; });
      openLine();
    }).catch(() => {});
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-report]');
      if (!b) return;
      const out = b.parentElement.nextElementSibling;
      if (!out.dataset.loaded) {
        b.disabled = true;
        const { markdown } = await import('../markdown.js'), r = await fetch(API.at(`/api/admin/research/report/${encodeURIComponent(b.dataset.report)}`), { credentials: 'same-origin' }).catch(() => null);
        out.innerHTML = String(r?.ok ? markdown(await r.text()) : html`<p>${t('Could not load the report.')}</p>`); out.dataset.loaded = '1'; b.disabled = false; out.hidden = true;
      }
      out.hidden = !out.hidden;
      b.textContent = out.hidden ? t('Read the full report') : t('Hide the report');
    });
  } else openLine();
  bindLineFilter(app, (id) => `#/research?line=${encodeURIComponent(id)}`);
  app.querySelectorAll('[data-add-found]').forEach((b) => b.addEventListener('click', () => {
    const x = newRows.find(({ f }) => f.id === b.dataset.addFound);
    if (x) addFound(x.p, x.f, b);
  }));
  const find = app.querySelector('[data-find]');
  find?.addEventListener('input', () => {
    const q = find.value.trim().toLowerCase();
    let shown = 0;
    app.querySelectorAll('[data-cards] .pcard').forEach((c) => { const on = !q || c.dataset.name.includes(q); c.hidden = !on; shown += on; });
    app.querySelector('[data-none]').hidden = shown > 0;
  });
  document.title = `${t('Research')} · ${document.body.dataset.siteTitle || t('Family tree')}`;
}
