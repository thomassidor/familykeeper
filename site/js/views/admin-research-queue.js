// The needs-you queue of Admin → Research runs: a short list where each item is a plain question, and opens
// to who it is about, the evidence, and answers that say what each does. The sentences are made here
// from the item's data and the tree as it is now (core/research/queue.mjs), so items read the same
// whatever words an agent stored; the agent's own words are kept behind "The researcher's own notes".
//
//   queueParts(data, { review, only, onTree })     { html, todo: [[key, heading, count]], count } from /api/admin/research, or what
//                                    the family can answer, for the Review page (review.js, from /api/review): one kind at
//                                    a time (only), without its heading, which is the page's tab
//                                    item(id): one item of the list by itself, with its answers (suggested-tree.js)
//   bindQueue(root, act, { base })   the answers; act(fn, message) makes the request and draws the page again
//   answering(app, redraw)           such an act
//   keepTyped(root)          what is open, ticked and typed, to put back after the page is drawn again: () => {}

import { html, formatDate, tidy, plural, t, th } from '../util.js';
import { N_, tn, dateLocale, language, sayError } from '../i18n.js';
import { api, at, isAdmin } from '../api.js';
import * as D from '../data.js';
import { storyHtml, storyPlain } from '../story.js';
import { reloadData } from '../app.js';
import { linkIds, findingDate, sourcesList, bindFindingImages, imageCaption } from './research.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const PRIORITY = { 1: N_('First'), 2: N_('Next'), 3: N_('Later') };
const HEADINGS = {
  'tree-fix': N_('Correct the tree'), 'same-person': N_('The same person?'), question: N_('Questions for you'), human: N_('Can you help?'), 'check-finding': N_('Look at a record'),
  'source-review': N_('Websites'), 'lead-state': N_('Changes to the plan'), 'new-lead': N_('Suggested research'), other: N_('Other'), agent: N_('Decided by Claude'),
};
/** Why a question is for the owner (core/research/questions.mjs). */
const ONLY = { knows: N_('Someone in the family may know or remember this.'), has: N_('The family may have this at home.'), decides: N_('This is your choice.'), pays: N_('This takes a payment, an order or a sign-in of your own.') };
/** What anybody who reviews can answer (server/review.mjs); the rest is about running the research. */
const REVIEWED = new Set(['tree-fix', 'same-person', 'question', 'human', 'check-finding']);
const ORDER = ['tree-fix', 'same-person', 'question', 'human', 'check-finding', 'source-review', 'lead-state', 'new-lead', 'other', 'agent'];
// the parts of a person a fix can change: [in a question, on its own]
const FIELD = {
  given: [N_('the given names'), N_('Given names')], surname: [N_('the surname'), N_('Surname')], marriedSurname: [N_('the married surname'), N_('Married surname')],
  nickname: [N_('the nickname'), N_('Nickname')], sex: [N_('the sex'), N_('Sex')], birthDate: [N_('the birth date'), N_('Birth date')], birthPlace: [N_('the birthplace'), N_('Birthplace')],
  deathDate: [N_('the death date'), N_('Death date')], deathPlace: [N_('the place of death'), N_('Place of death')], deceased: [N_('whether they have died'), N_('Has died')],
  occupation: [N_('the occupation'), N_('Occupation')], about: [N_('the text about them'), N_('About')], story: [N_('the life story'), N_('Life story')],
};
// how certain an item is (certaintyOf in core/research/queue.mjs): the badge, its colour, and what it means
const SURE = {
  sure: [N_('Sure match'), 'confirmed', N_('The researcher found that name, date, place and a relative all fit.')],
  strong: [N_('Strong match'), 'probable', N_('The researcher found a strong match, but one detail is missing or unclear.')],
  unsure: [N_('Unsure'), 'possible', N_('The researcher was unsure: this may be about someone else.')],
  doubt: [N_('In doubt'), 'doubt', N_('A check found something that does not fit.')],
};
// how much a yes changes in the tree (core/research/change-size.mjs): the label with its bars, and what it means
const SIZE = [
  [N_('Changes nothing'), N_('A yes changes nothing in the tree by itself.')],
  [N_('Only adds'), N_('It adds something the tree does not have. Nothing that is there is replaced.')],
  [N_('Small change'), N_('It makes something more exact, or replaces a detail.')],
  [N_('Big change'), N_('It replaces something important in the tree, or ties two people in it together.')],
  [N_('Changes the family'), N_('It changes who is the parent of whom, so also who belongs to the family line.')],
];
const SIZE_WHY = {
  new: N_('there is nothing there now'), exact: N_('the date gets more exact'), fuller: N_('the same name, written more fully'), detail: N_('a detail is replaced'), text: N_('the text is replaced'),
  date: N_('replaced by another date'), name: N_('replaced by another name'), sex: N_('replaced'), living: N_('they are shown as living'), gone: N_('taken away'),
  person: N_('a new person is added'), link: N_('two people who are both in the tree become family'), parents: N_('somebody is no longer a parent'),
};
// what speaks for or against an answer (core/research/whose-child.mjs)
const HINT = {
  named: N_('The record names {name}.'), 'names-other': N_('The record names {name}.'), 'not-in-tree': N_('The record names {name}, who is not in the tree.'),
  'same-named': N_('The record names {name}, and so does the record of {child}.'), 'sibling-other': N_('The record of {child} names {name}.'), 'child-names': N_('The record of {child} names {name}.'),
  'too-young': N_('Would have been {age} years old.'), 'too-old': N_('Would have been {age} years old.'), dead: N_('Died in {died}.'), researcher: N_('The researcher found that it was somebody who is not in the tree.'),
  'other-parents': N_('Has other parents in the tree.'), 'same-day': N_('Born on the same day.'), 'other-day': N_('Born on another day.'), 'nothing-known': N_('The tree says nothing about when they lived.'),
};
const CLAIMED = { sure: N_('The researcher called it a sure match.'), strong: N_('The researcher called it a strong match.'), unsure: N_('The researcher was unsure too.') };
const COMPARED = { date: N_('the date'), name: N_('the name'), place: N_('the place') };
const MISSING = { quote: N_('the words it quotes'), name: N_('the name'), year: N_('the year') };
const EVENT_ASK = {
  birth: N_('Was {name} born on {a} or {b}?'), baptism: N_('Was {name} baptised on {a} or {b}?'), marriage: N_('Did {name} marry on {a} or {b}?'),
  death: N_('Did {name} die on {a} or {b}?'), burial: N_('Was {name} buried on {a} or {b}?'),
};
const LEAD_ASK = {
  done: N_('Finished with “{lead}”?'), dropped: N_('Give up “{lead}”?'), waiting: N_('Let “{lead}” wait?'), ready: N_('Keep looking into “{lead}”?'),
  'needs-human': N_('Take over “{lead}” yourself?'), blocked: N_('Put “{lead}” on hold?'), someday: N_('Leave “{lead}” for someday?'),
};
const LEAD_YES = {
  done: [N_('Yes, it is finished'), N_('No later round looks into it.')], dropped: [N_('Yes, give it up'), N_('No later round looks into it.')],
  waiting: [N_('Yes, wait'), N_('No round looks into it until then.')], ready: [N_('Yes, keep looking'), N_('A later round looks into it again.')],
  'needs-human': [N_('Yes, I will'), N_('It moves to “Can you help?”.')], blocked: [N_('Yes, put it on hold'), N_('No round looks into it.')], someday: [N_('Yes, someday'), N_('It stays in the plan, and no round looks into it until somebody takes it up again.')],
};
const LEAD_NO = {
  ready: N_('It stays ready: a later round looks into it.'), waiting: N_('It keeps waiting, as now.'), 'needs-human': N_('It stays with you, under “Can you help?”.'),
  blocked: N_('It stays on hold.'), someday: N_('It stays there, for someday.'), done: N_('It stays finished.'), dropped: N_('It stays given up.'),
};
const OUTCOME = {
  answered: N_('The research says its question is answered.'), partial: N_('The research answered part of it, and there is more to read.'),
  'not-found': N_('The research searched and found nothing.'), blocked: N_('What is left needs you: a sign-in, a payment or something only the family knows.'),
};

// why the cross-check took an item off the list (core/research/crosscheck.mjs)
const CLOSED = {
  'state-already': N_('The plan says this already.'), 'tree-has-it': N_('The tree says this already.'), 'finding-gone': N_('What it was about is no longer stored.'), 'line-cut': N_('You said no to somebody before them in the line.'),
  'no-name-needed': N_('It is about the place or the time, so the page need not name anybody.'),
  'other-page': N_('A second reading did not find it in the picture. The research looks into it.'),
  'reading-agrees': N_('A second reading of the picture says the same.'), 'reading-other': N_('The second reading gave the day of another event in the record, so the two do not disagree.'), 'like-lead': N_('The plan has one like it: “{title}”.'), 'like-item': N_('One like it waits already: “{title}”.'),
  'same-question': N_('Another question asks the same, and its answer counts for both: “{title}”.'),
  'other-answer': N_('You chose another answer to the same question: “{title}”.'),
  'findings-answer': N_('What the research has found already answers it.'),
  applied: N_('It is in the plan now. It waited from before plan changes applied at once.'), overtaken: N_('The plan was changed again later.'),
};

// what plain rules think of a tree fix, and what keeps them from being certain (core/research/opinion.mjs)
const DOUBT = {
  family: N_('who belongs together is always for you to decide'), living: N_('the person may be living'), replaces: N_('the tree says something else now'),
  'no-record': N_('no record that counts says it'), 'one-record': N_('only one record says it'), conflict: N_('another finding says something else'),
  'no-reading': N_('the picture has not been read a second time'), 'reading-silent': N_('the second reading does not give it'), 'reading-differs': N_('the second reading says something else'),
};

const and = (xs) => { try { return new Intl.ListFormat(dateLocale()).format(xs); } catch { return xs.join(', '); } };
/** Free text shortened at a word for a heading. */
const brief = (s, max = 110) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); if (x.length <= max) return x; const cut = x.slice(0, max); return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).replace(/[\s,;:(–—-]+$/u, '')}…`; };
/** An agent's text with people by name (as links) and addresses that can be tapped. */
const rich = (s) => String(s ?? '').split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:)\]])/).map((x, i) => (i % 2 ? html`<a href="${x}" target="_blank" rel="noopener noreferrer">${brief(x.replace(/^https?:\/\/(www\.)?/, ''), 60)}</a>` : linkIds(x)));
/** The same without links, for headings. */
const plainNames = (s) => String(s ?? '').replace(/\b([A-Z]{0,3}-?[A-Z]?\d{1,19})\b/g, (m) => { const p = D.person(m); return p ? D.displayName(p) : m; });
/** A no that can be explained: askWhy() opens under it. */
const noButton = (id, label, does) => html`<button type="button" class="q-answer" data-act="reject" data-why data-id="${id}"><span>${label}</span><small>${does}</small></button>`;
const button = (act, id, label, does, main = false) => html`<button type="button" class="q-answer${main ? ' main' : ''}" data-act="${act}" data-id="${id}"><span>${label}</span><small>${does}</small></button>`;
const line = (label, text) => (text ? html`<p class="q-line"><strong>${label}</strong> ${text}</p>` : '');
const when = (iso) => (iso ? new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '');

export function queueParts(data, { review = false, only = null, onTree = false } = {}) {
  const { plan, groups, orchestrator: o, queue } = data;
  const { views = {}, cards = {} } = queue || {};
  const areas = arr(plan?.areas);
  const areaById = Object.fromEntries(areas.map((a) => [a.id, a]));
  const leads = areas.flatMap((a) => arr(a.leads).map((l) => ({ ...l, area: a })));
  const leadById = Object.fromEntries(leads.map((l) => [l.id, l]));
  const byId = new Map(arr(o.proposals).map((p) => [p.id, p]));
  const groupById = Object.fromEntries(arr(groups).map((g) => [g.group, g]));
  const sourceById = Object.fromEntries(arr(o.sources).map((s) => [s.id, s]));
  const nameOf = (id) => cards[id]?.name || id || '';

  // ---------- the pieces of a card ----------
  const life = (c) => (c.born || c.died ? `${c.born || '?'}–${c.died || (c.deceased ? '?' : '')}` : '');
  /** Who someone is: years, and the partner and children, or else the parents, that tell them apart. */
  /** Someone's years and closest family, in plain words. */
  const kinOf = (c) => {
    const kids = c.children;
    return [
      c.partners.length ? t(c.partners.every((x) => x.married) ? N_('married to {names}') : N_('partner of {names}'), { names: and(c.partners.map((x) => x.name)) }) : '',
      kids.length ? t('parent of {names}', { names: and(kids.length > 5 ? [...kids.slice(0, 4), t('{n} more', { n: kids.length - 4 })] : kids) }) : '',
      c.parents.length && (!c.partners.length || !kids.length) ? t('child of {names}', { names: and(c.parents) }) : '',
    ].filter(Boolean);
  };
  const who = (ids) => arr(ids).filter((id) => cards[id]).slice(0, 6).map((id, i, all) => {
    const c = cards[id], kin = kinOf(c);
    return html`<p class="q-who"><a href="#/person/${encodeURIComponent(c.id)}">${c.name}</a>${life(c) ? `, ${life(c)}` : ''}${all.length < 3 && kin.length ? ` · ${kin.join(', ')}` : ''}</p>`;
  });
  const value = (x, side) => {
    const v = x[side];
    if (x.date) return v ? formatDate(v) : '';
    if (x.field === 'sex') return v === 'M' ? t('male') : v === 'F' ? t('female') : t('unknown');
    if (x.field === 'deceased') return v ? t('yes') : t('no');
    if (x.field === 'about' || x.field === 'story') return brief(v || '', 200);
    return x.field === 'birthPlace' || x.field === 'deathPlace' ? tidy(v) : v || '';
  };
  const compare = (rows, [left, right], sure = true) => (rows.length ? html`<dl class="q-compare${sure ? '' : ' even'}">${rows.map(([label, a, b, added]) => html`${label ? html`<dt>${label}</dt>` : ''}<dd><small>${left}</small><strong>${a || t('nothing')}</strong></dd><dd>${added ? html`<small>${t('After a yes')}</small><strong>${a}</strong><strong class="q-added"><span aria-hidden="true">+</span> ${b} <span class="tag-new">${t('new')}</span></strong>` : html`<small>${right}</small><strong>${b || t('nothing')}</strong>`}</dd>`)}</dl>` : '');
  const marriageText = (m) => [m?.date ? formatDate(m.date) : '', m?.place ? tidy(m.place) : ''].filter(Boolean).join(', ');
  const lifeText = (r) => { const life = [r.born?.year ? t('b. {date}', { date: formatDate(r.born) }) : '', r.died?.year ? t('d. {date}', { date: formatDate(r.died) }) : ''].filter(Boolean).join(', '); return `${r.name}${life ? ` (${life})` : ''}`; };
  /** What to ask about a relative to add: by what they are to the person. */
  const RELATIVE_ASK = { parent: { M: N_('Add {relative} as the father of {name}?'), F: N_('Add {relative} as the mother of {name}?'), U: N_('Add {relative} as a parent of {name}?') },
    child: { M: N_('Add {relative} as a son of {name}?'), F: N_('Add {relative} as a daughter of {name}?'), U: N_('Add {relative} as a child of {name}?') } };
  /** The same for people the tree has as parents by mistake. */
  const wrongAsk = (wrong, name) => (wrong.length > 1 ? t('Take {people} out as the parents of {name}?', { people: and(wrong.map((x) => x.name)), name })
    : t({ M: N_('Take {relative} out as the father of {name}?'), F: N_('Take {relative} out as the mother of {name}?') }[wrong[0].sex] || N_('Take {relative} out as a parent of {name}?'), { relative: wrong[0].name, name }));
  /** A change without the parts the tree has already; one it has whole stays as it is, to say so. */
  const news = (c) => (!c || c.same ? c : { ...c, fields: c.fields.filter((x) => !x.same), spouse: c.spouse?.same ? null : c.spouse, marriage: c.marriage?.same ? null : c.marriage, relative: c.relative?.same ? null : c.relative, notParents: c.notParents?.same ? null : c.notParents });
  /** A row: [what, what the tree has, what comes, added]. added: it comes beside what the tree has, which stays. */
  const changeRows = (c, person) => {
    const partners = and(arr(cards[person]?.partners).map((x) => x.name)), family = c.relative && and(arr(c.relative.now));
    const n = c.fields.length + (c.spouse ? 1 : 0) + (c.marriage ? 1 : 0) + (c.relative ? 1 : 0) + (c.notParents ? 1 : 0);
    return [
      ...c.fields.map((x) => [n > 1 ? t(FIELD[x.field][1]) : '', value(x, 'from'), value(x, 'to')]),
      ...(c.spouse ? [[n > 1 ? t('Partner') : '', c.spouse.same ? c.spouse.name : partners || t('no partner'), lifeText(c.spouse), Boolean(partners && !c.spouse.same)]] : []),
      ...(c.marriage ? [[n > 1 ? t('Marriage') : '', marriageText(c.marriage.from), marriageText(c.marriage.to)]] : []),
      ...(c.relative ? [[t(c.relative.as === 'parent' ? N_('Parents') : N_('Children')), family, lifeText(c.relative), Boolean(family && !c.relative.same)]] : []),
      ...(c.notParents ? [[t('Parents'), and(c.notParents.now), and(c.notParents.left) || t('no parents')]] : []),
    ];
  };
  const pictures = (f) => arr(f?.images).slice(0, 4).map((im) => html`<button type="button" class="finding-image" data-full="${D.mediaUrl(im)}" data-title="${im.caption || f.title || ''}" data-caption="${String(imageCaption(im, f))}"><img src="${D.thumbUrl(im, 'lg')}" alt="${im.caption || f.title || ''}" loading="lazy" decoding="async"><span>${t('Tap to enlarge')}</span></button>`);
  /** The record: its picture, its words, and where it is. */
  const evidence = (f, { urls = [] } = {}) => {
    const links = arr(f?.sources).length ? sourcesList(f.sources) : urls.length ? html`<ul class="finding-sources">${urls.map((u) => html`<li>${rich(u)}</li>`)}</ul>` : '';
    return html`<div class="q-evidence">
      ${pictures(f)}
      ${f?.quote ? html`<blockquote class="finding-quote" lang="und">${f.quote}</blockquote>` : ''}
      ${links}</div>`;
  };
  /** What follows from other findings says how, in the open: no record can. */
  const isConclusion = (f) => arr(f?.sources).length > 0 && f.sources.every((s) => s?.finding);
  /** The findings something rests on, each with its words (compare.mjs). */
  const basis = (label, list) => (arr(list).length ? html`<p class="q-line"><strong>${label}</strong></p>${sourcesList(list)}` : '');
  const notes = (...parts) => { const ps = [...new Set(parts.filter(Boolean).map((x) => String(x).trim()))]; return ps.length ? html`<details class="q-notes"><summary>${t('The researcher’s own notes')}</summary>${ps.map((x) => html`<p>${rich(x)}</p>`)}</details>` : ''; };
  /** What the plain rules think of a tree fix, part by part. They decide nothing. */
  const PART = { spouse: N_('Partner'), marriage: N_('Marriage'), relative: N_('Relative'), notParents: N_('Parents') };
  const opinion = (o) => (arr(o?.parts).some((x) => x.sure || arr(x.reasons).some((r) => r !== 'family')) ? html`<details class="q-notes"><summary>${o.sure ? t('The fixed rules are certain') : t('What keeps the fixed rules from being certain')}</summary>
    <ul>${o.parts.map((x) => html`<li>${t(PART[x.part] || FIELD[x.part]?.[1] || N_('Other'))}: ${x.sure ? t('certain. {n} separate records and a second reading of the picture say so, and nothing speaks against it.', { n: x.records }) : `${t('not certain')}: ${arr(x.reasons).filter((r) => DOUBT[r]).map((r) => t(DOUBT[r])).join('; ')}.`}</li>`)}</ul>
    <p class="muted small">${t('Fixed rules worked this out, not a person. It is only an opinion: you decide.')}</p></details>` : '');
  const badge = (c) => (SURE[c?.level] ? html`<span class="conf conf-${SURE[c.level][1]}">${t(SURE[c.level][0])}</span>` : html`<span class="conf conf-none">${t('Not rated')}</span>`);
  const bars = (level) => html`<span class="size-bars" aria-hidden="true">${[1, 2, 3, 4].map((i) => html`<i${i <= level ? html` class="on"` : ''}></i>`)}</span>`;
  const sizeBadge = (s) => (s ? html`<span class="size size-${s.level}">${bars(s.level)}${t(SIZE[s.level][0])}</span>` : '');
  /** How much a yes changes: one word, what it means, and each part when there are more. */
  const sizeSection = (s, c) => (s ? html`<section class="q-certain q-size"><h4>${t('How much does it change?')} ${sizeBadge(s)}</h4><p>${t(SIZE[s.level][1])}</p>
    ${s.parts.length ? html`<ul>${s.parts.map((x) => html`<li>${bars(x.level)} ${x.part === 'relative' ? t(c?.relative?.as === 'parent' ? N_('Parents') : N_('Children')) : t(PART[x.part] || FIELD[x.part]?.[1] || N_('Other'))}: ${t(SIZE_WHY[x.why])}</li>`)}</ul>` : ''}</section>` : '');
  const CHECK = {
    'reading-agrees': (c) => t('A second reader, who did not know the answer, reads the same: {what}.', { what: and(c.what.map((x) => t(COMPARED[x] || x))) }),
    'reading-partly': () => t('A second reader reads the same record, but it does not give what would change in the tree.'),
    'reading-silent': () => t('A second reader found the entry, but it gives nothing to compare.'),
    'reading-differs': () => t('A second reader, who did not know the answer, reads something else.'),
    'reading-missing': () => t('A second reader did not find it in the picture.'),
    'no-reading': () => t('No second reader has read the picture.'),
    'no-image': () => t('No picture of the record is kept, so no second reader can check it.'),
    'page-lacks': (c) => { const what = c.what.filter((k) => MISSING[k]).map((k) => t(MISSING[k])); return what.length ? t('The web page does not show {what}.', { what: and(what) }) : t('The web page does not show what the finding says.'); },
    'copy-only': (c) => (c.planned ? t('It rests on a typed copy of the record. Nobody has seen the original yet; the research has it in its plan.') : t('It rests on a typed copy of the record. Nobody has seen the original.')),
    'not-opened': () => t('The research did not open every page it names here, so check the link.'),
    'trees-only': () => t('It rests only on other people’s family trees, not on a record.'),
    follows: (c) => tn(c.n, 'It follows from one finding.', 'It follows from {n} findings together. No single record says it.'),
    conflict: () => t('Another finding about the same person says something else.'),
    records: (c) => (c.n ? tn(c.n, 'Only one record says so.', '{n} separate records say so.') : t('No record that counts gives this itself.')),
    sources: (c) => tn(c.n, 'It names one source.', 'It names {n} sources, which may go back to the same record.'),
  };
  /** How certain it is: one verdict, and what speaks for and against it. */
  const certainty = (c, o = null) => (c && SURE[c.level] ? html`<section class="q-certain c-${c.level}"><h4>${t('How certain is this?')} ${badge(c)}</h4>
    <p>${t(SURE[c.level][2])}${c.level === 'doubt' && CLAIMED[c.claimed] ? html` ${t(CLAIMED[c.claimed])}` : ''}</p>
    <ul>${c.checks.filter((x) => CHECK[x.code]).map((x) => html`<li class="${x.sign === '+' ? 'is-for' : x.sign === '!' ? 'is-against' : ''}"><span aria-hidden="true">${x.sign === '+' ? '✓' : x.sign === '!' ? '!' : '–'}</span> ${CHECK[x.code](x)}</li>`)}</ul>${opinion(o)}</section>`
    : html`<section class="q-certain"><h4>${t('How certain is this?')} ${badge(c)}</h4><p>${t('No research finding is attached, so nothing here says how certain it is.')}</p>${opinion(o)}</section>`);
  const answers = (...bs) => html`<div class="q-answers">${bs}</div>`;
  /** How likely an answer is, and why: a word in the colour of the certainty, and the reason. Nothing when nothing is known. */
  const hint = (h) => (h && h.likely != null && HINT[h.code] ? html`<span class="q-hint"><span class="conf conf-${h.likely ? 'confirmed' : 'none'}">${h.likely ? t('Likely') : t('Unlikely')}</span> ${t(HINT[h.code], h)}</span>` : '');
  /** Somebody in the tree who is like the new one: years and parents, that tell them apart, and what speaks for it. */
  const alikeLine = (a, h) => html`<span class="q-alike"><a href="#/person/${encodeURIComponent(a.id)}">${a.name}</a> ${[a.born || a.died ? `${a.born || '?'}–${a.died || ''}` : '', h?.parents?.length ? t('child of {parents}', { parents: and(h.parents) }) : ''].filter(Boolean).join(', ')} ${h ? html`<span class="q-hint">${h.likely == null ? '' : html`<span class="conf conf-${h.likely ? 'doubt' : 'confirmed'}">${h.likely ? t('Probably the same person') : t('Somebody else')}</span> `}${HINT[h.code] ? t(HINT[h.code], h) : ''}</span>` : ''}</span>`;
  const UNSURE = N_('I don’t know: let the research find out');
  const textBox = (id, label) => html`<label class="q-text">${label}<textarea class="q-ta" id="q-ta-${id}" rows="3" maxlength="4000"></textarea></label>`;

  // ---------- one kind at a time: { ask, sub, body } ----------
  /** A life story to read, put right and approve. */
  const story = (p, v, { from, to }, name, personPage) => ({
    ask: from ? t('Is this new life story of {name} good?', { name }) : t('Is this life story of {name} good?', { name }), sub: brief(storyPlain(to), 140),
    body: html`${who(v.people)}
      <div class="q-story-text prose">${storyHtml(D.person(p.payload.person), to)}</div>
      ${sizeSection(v.size)}
      ${from ? html`<details class="q-notes"><summary>${t('The life story on the page now')}</summary>${storyHtml(D.person(p.payload.person), from)}</details>` : ''}
      <details class="q-notes"><summary>${t('Change the text first')}</summary><label class="q-text">${t('The life story')}<textarea class="q-story" id="q-story-${p.id}" rows="14" maxlength="20000">${to}</textarea></label></details>
      ${answers(button('approve', p.id, t('Yes, put it on the page'), t('With the changes you made here. You can undo it in the change log.'), true), button('reject', p.id, t('No, leave it out'), t('Nothing in the tree changes.')))}
      <p class="q-line"><a href="${personPage}">${t('Open {name}’s page', { name })}</a></p>`,
  });
  // ---------- lines of ancestors past the tree (core/research/lines.mjs) ----------
  /** Has the research more than one answer here, of which the tree can hold one? */
  const choose = (id) => Boolean(arr(views[id]?.others).length || arr(views[id]?.elsewhere).length);
  const ready = (id) => Boolean(views[id]?.stamp && !views[id].asks), fine = (id) => ready(id) && !choose(id);
  /** The steps of a line from the tree up to this one. */
  const below = (id) => { const first = views[id]?.repeatOf; if (first) return [...below(first).slice(0, -1), id]; const steps = arr(views[views[id]?.lineOf || id]?.line), at = (x) => steps.find((s) => s.id === x), out = []; for (let s = at(id); s; s = s.on && at(s.on)) out.unshift(s.id); return out; };
  const lineButton = (list, label, does, main = false) => html`<button type="button" class="q-answer${main ? ' main' : ''}" data-act="line" data-id="${list[0]}" data-steps="${JSON.stringify(list.map((id) => ({ id, stamp: views[id].stamp })))}"><span>${label}</span><small>${does}</small></button>`;
  /** Whom a line hangs on when they are not in it: somebody who waits in a question of their own. Nobody of the line can be added before them. */
  const outside = (id) => { const list = below(id), on = views[list.length ? list[0] : id]?.on; return on?.waits ? on : null; };
  const first = (on) => html`<p class="rs-warn q-first">${on.name ? t('{name} is not in the tree yet, and waits in a question of their own on this list. Say yes to that one first; then these can be added.', { name: on.name }) : t('Somebody before this one in the line needs an answer first.')}</p>`;
  const upTo = (p, main = false) => {
    const list = below(p.id), out = outside(p.id);
    if (out) return first(out);
    return list.length && list.slice(0, -1).every(fine) && ready(p.id) ? lineButton(list, t('Yes, everybody up to here'), tn(list.length, 'One person is added.', '{n} people are added, one after the other.'), main) : html`<p class="rs-warn">${t('Somebody before this one in the line needs an answer first.')}</p>`;
  };
  const wholeLine = (p, v) => {
    const steps = arr(v.line).map((s) => ({ ...s, p: byId.get(s.id), v: views[s.id] })).filter((s) => s.p), name = nameOf(p.payload.person);
    // well supported: the step itself, and all it hangs on
    const out = outside(p.id);
    const good = out ? [] : steps.filter((s) => below(s.id).every((id) => fine(id) && ['sure', 'strong'].includes(views[id].certainty?.level))).map((s) => s.id), rest = steps.length - good.length;
    return { ask: t('Add {n} ancestors of {name}?', { n: steps.length, name }), sub: html`${steps.some((s) => choose(s.id)) ? html`<strong>${t('More than one answer')}</strong> · ` : ''}${and(steps.slice(0, 6).map((s) => s.v.change?.relative?.name).filter(Boolean))}${steps.length > 6 ? ' …' : ''}`,
      body: html`${who([p.payload.person])}
        <p>${t('Each one is a parent of somebody before them, so a wrong step makes everybody above it wrong. Look at the records, and say yes as far up as you believe it.')}</p>
        <ol class="q-line-steps">${steps.map((s) => { const made = withRepeats(s.p, treeFix(s.p, s.v)), rel = s.v.change?.relative;
          return html`<li style="--depth:${Math.min(s.depth, 8)}"><details class="q-card k-tree-fix" id="q-p${s.id}"><summary><span class="q-ask">${rel ? lifeText(rel) : made.ask}</span><span class="q-sub">${badge(s.v.certainty)} ${choose(s.id) ? html`<strong>${t('More than one answer')}</strong> ` : ''}${rel ? t(rel.sex === 'M' ? N_('father of {name}') : rel.sex === 'F' ? N_('mother of {name}') : N_('parent of {name}'), { name: s.v.on?.name || name }) : ''}</span></summary><div class="q-body">${made.body}</div></details></li>`; })}</ol>
        ${out ? first(out) : ''}${good.length ? html`<div class="q-answers">${lineButton(good, rest ? tn(good.length, 'Yes, add the first one', 'Yes, add the {n} that are well supported') : t('Yes, add all {n}', { n: good.length }), rest ? tn(rest, 'The last one stays on the list. You can undo each one in the change log.', 'The other {n} stay on the list. You can undo each one in the change log.') : t('You can undo each one in the change log.'), true)}</div>` : ''}
        <p class="muted small">${t('To say no, open the step that is wrong: those above it leave the list with it.')}</p>
        <p class="q-line"><a href="#/person/${encodeURIComponent(cards[p.payload.person]?.id || p.payload.person)}">${t('Open {name}’s page', { name })}</a></p>` };
  };
  const treeFix = (p, v) => {
    const x = p.payload || {}, c = news(v.change), f = v.finding, name = v.on?.name || nameOf(x.person), conclusion = isConclusion(f);
    // a marriage to a partner the tree has: say which one
    const about = v.change?.spouse?.same ? [...v.people, x.change.spouse] : v.people;
    const conflict = x.conflict || f?.conflictsWith;
    const personPage = `#/person/${encodeURIComponent(v.on?.person || cards[x.person]?.id || x.person || '')}`;
    if (!c) {
      // no correction worked out: the researcher's words are all there is, so they are shown
      return { ask: x.person && cards[x.person] ? t('Is something wrong in the tree about {name}?', { name }) : plainNames(p.title), sub: x.person ? f?.title || '' : and(v.people.map(nameOf)),
        body: html`${who(v.on?.waits ? [] : v.people)}${conflict ? html`<p>${rich(conflict)}</p>` : f?.description ? html`<p>${rich(f.description)}</p>` : ''}${sizeSection(v.size)}${certainty(v.certainty)}${evidence(f, x)}${notes(conflict && f?.description, x.note, x.reason, x.why)}
          ${answers(button('approve', p.id, t('Yes, I’ll correct it myself'), x.person ? t('It leaves this list. Nothing changes until you edit the person’s page.') : t('It leaves this list. Nothing changes until you edit the people yourself.'), true), button('reject', p.id, t('No, keep the tree as it is'), t('Nothing in the tree changes.')))}` };
    }
    if (!c.same && c.fields.length === 1 && c.fields[0].field === 'story' && !c.spouse && !c.marriage && !c.relative) return story(p, v, c.fields[0], name, personPage);
    const wrong = !c.same && c.notParents ? c.notParents.wrong : null;
    const n = c.fields.length, one = n === 1 && !c.spouse && !c.marriage && !c.relative ? c.fields[0] : null;
    const rows = changeRows(c, x.person), rel = c.relative && !c.relative.same ? c.relative : null;
    const ask = wrong ? wrongAsk(wrong, name) : rel ? t(RELATIVE_ASK[rel.as][rel.sex] || RELATIVE_ASK[rel.as].U, { relative: rel.name, name }) : c.spouse && !c.spouse.same
      ? t(c.spouse.sex === 'M' ? N_('Add {spouse} as the husband of {name}?') : c.spouse.sex === 'F' ? N_('Add {spouse} as the wife of {name}?') : N_('Add {spouse} as the partner of {name}?'), { spouse: c.spouse.name, name })
      : one ? t(value(one, 'from') ? N_('Correct {what} of {name}?') : N_('Add {what} of {name}?'), { what: t(FIELD[one.field][0]), name })
        : c.marriage && !n ? t(c.marriage.from ? N_('Correct the marriage of {name}?') : N_('Add the marriage of {name}?'), { name })
          : rows.length === 1 ? t('Correct a detail about {name}?', { name }) : t('Correct {n} details about {name}?', { n: rows.length, name });
    const subLine = c.same ? t('The tree says this already') : c.spouse && !c.spouse.same ? (c.marriage ? t('Married {when}', { when: marriageText(c.marriage.to) }) : '') : one ? `${value(one, 'from') || t('nothing')} → ${value(one, 'to') || t('nothing')}` : '';
    const undo = t('The tree is corrected now. You can undo it in the change log.');
    const dontKnow = (q, label, does) => html`<button type="button" class="q-answer" data-act="approve" data-id="${q.id}" data-family="unsure"><span>${label}</span><small>${does}</small></button>`;
    let yes;
    if (c.same) yes = [button('accept-only', p.id, t('OK, take it off the list'), t('The tree says this already, so nothing changes.'), true)];
    else if (wrong) yes = [button('approve', p.id, wrong.length > 1 ? t('Yes, they are not the parents') : t('Yes, this is not a parent'), t('Only the link goes: everyone stays in the tree, and brothers and sisters keep their parents. You can undo it in the change log.'), true)];
    else if (v.on?.waits) yes = [upTo(p, true)];
    else if (rel && c.families.length) {
      // a child of someone with families: the answer says who the other parent is
      const join = (fam) => (main) => html`<button type="button" class="q-answer${main ? ' main' : ''}" data-act="approve" data-id="${p.id}" data-family="${fam.id}"><span>${fam.partner ? t('Yes, and {partner} is the other parent', { partner: fam.partner }) : t('Yes, with the children who have no other parent in the tree')}</span><small>${hint(v.hints?.family?.[fam.id])} ${fam.children.length ? t('{relative} becomes a brother or sister of {children}.', { relative: rel.name, children: and(fam.children) }) : ''} ${undo}</small></button>`;
      const apart = (main) => html`<button type="button" class="q-answer${main ? ' main' : ''}" data-act="approve" data-id="${p.id}" data-family="new"><span>${t('Yes, with someone who is not in the tree')}</span><small>${hint(v.hints?.family?.new)} ${t('{relative} is added in a family of their own.', { relative: rel.name })} ${undo}</small></button>`;
      // the research says the other parent is not in the tree: first the children it is so for already, then a family of their own
      const alone = c.families.filter((fam) => !fam.partner), pairs = c.families.filter((fam) => fam.partner);
      const list = c.newFamily ? [...alone.map((f) => [f.id, join(f)]), ['new', apart], ...pairs.map((f) => [f.id, join(f)])] : [...c.families.map((f) => [f.id, join(f)]), ['new', apart]];
      // the likely one first
      const pick = v.hints?.pick, [first, ...others] = pick ? [...list].sort((a, b) => (b[0] === pick) - (a[0] === pick)) : list;
      yes = [first[1](true), ...others.map(([, b]) => b(false)), dontKnow(p, t('Yes, but I don’t know who the other parent is'), t('{relative} is added with {name} alone, and the research finds out who the other parent was.', { relative: rel.name, name }))];
    } else if (c.families.length) {
      // the only parent of children in the tree: the answer says whose parent the new partner is
      yes = [...c.families.map((fam, i) => html`<button type="button" class="q-answer${i ? '' : ' main'}" data-act="approve" data-id="${p.id}" data-family="${fam.id}"><span>${t('Yes, and {spouse} is the other parent of {children}', { spouse: c.spouse.name, children: and(fam.children) })}</span><small>${hint(v.hints?.family?.[fam.id])} ${undo}</small></button>`),
        html`<button type="button" class="q-answer" data-act="approve" data-id="${p.id}" data-family="new"><span>${t('Yes, but not the parent of these children')}</span><small>${t('{spouse} is added as a partner, in a family of their own.', { spouse: c.spouse.name })} ${undo}</small></button>`,
        dontKnow(p, t('Yes, but I don’t know whose parent they are'), t('{spouse} is added as a partner, and the research finds out whether they are the other parent.', { spouse: c.spouse.name }))];
    } else yes = [button('approve', p.id, one && value(one, 'to') && !['deceased', 'about'].includes(one.field) ? t(value(one, 'from') ? N_('Yes, change it to {value}') : N_('Yes, add {value}'), { value: value(one, 'to') }) : rel ? t('Yes, add {spouse}', { spouse: rel.name }) : c.spouse && !c.spouse.same ? t('Yes, add {spouse}', { spouse: c.spouse.name }) : t('Yes, correct the tree'), undo, true)];
    const from = one ? value(one, 'from') : '';
    return { ask, rows, sub: subLine, body: html`${who(about)}${compare(rows, [t('In the tree now'), wrong || conclusion ? t('After a yes') : t('The record says')])}${conclusion && f.description ? html`<p>${rich(f.description)}</p>` : ''}
      ${rel?.second ? html`<p class="rs-warn">${t(rel.sex === 'M' ? N_('{name} has a father in the tree already: {other}. Say yes only if both are right.') : N_('{name} has a mother in the tree already: {other}. Say yes only if both are right.'), { name, other: rel.second })}</p>` : ''}
      ${rel?.alike.length ? html`<p class="rs-warn">${t('The tree has someone like this already:')} ${rel.alike.map((a) => alikeLine(a, v.hints?.alike?.[a.id]))} ${t('If it is the same person, choose “Yes, but I’ll correct it myself” and link them on {name}’s page.', { name })}</p>` : ''}
      ${rel && c.families.length ? html`<p>${t('Say who the other parent of {relative} is.', { relative: rel.name })}</p>` : c.families.length ? html`<p>${t('{name} is the only parent of {children} in the tree. Say whether {spouse} is their other parent.', { name, children: and(c.families.flatMap((fam) => fam.children)), spouse: c.spouse.name })}</p>` : ''}
      ${sizeSection(v.size, c)}${certainty(v.certainty, c.same ? null : x.opinion)}${evidence(f, x)}${notes(conflict, ...(conclusion ? [] : [f?.description, x.why]))}
      ${answers(yes, c.same ? '' : noButton(p.id, from && !['deceased', 'about'].includes(one.field) ? t('No, keep {value}', { value: from }) : t('No, keep the tree as it is'), t('Nothing in the tree changes.')), rel?.alike.length ? button('aside', p.id, t('I don’t know whether it is the same person'), t('Nothing changes now. The research finds out, and then it comes back to the list.')) : '', c.same ? '' : button('accept-only', p.id, t('Yes, but I’ll correct it myself'), t('It leaves this list. Nothing changes until you edit the person’s page.')))}
      <p class="q-line"><a href="${personPage}">${t('Open {name}’s page', { name })}</a>${review && !onTree ? html` · <a href="#/suggested-tree?item=${p.id}">${t('See it in the tree')}</a>` : ''}</p>` };
  };

  /** Two people who may be one: side by side, what speaks for it, and which details stay when they differ. */
  const PARTS = { name: N_('Name'), sex: N_('Sex'), birth: N_('Birth'), death: N_('Death'), about: N_('About') };
  const samePerson = (p, v) => {
    const x = p.payload || {}, two = v.pair, names = arr(x.people).map(nameOf);
    const side = (f) => html`<div class="dup-person"><a href="#/person/${encodeURIComponent(f.id)}"><strong>${f.name}</strong></a>
      <div>${f.years || html`<span class="muted">${t('no years')}</span>`}</div>
      ${f.born ? html`<div class="small">${t('Born {date}', { date: f.born })}</div>` : ''}${f.died ? html`<div class="small">${t('Died {date}', { date: f.died })}</div>` : ''}
      ${f.parents.length ? html`<div class="small">${t('Child of {parents}', { parents: and(f.parents) })}</div>` : ''}${f.partners.length ? html`<div class="small">${t('Partner of {partners}', { partners: and(f.partners) })}</div>` : ''}
      <div class="muted small">${[f.children ? tn(f.children, '{n} child', '{n} children') : '', f.photos ? tn(f.photos, '{n} photo', '{n} photos') : ''].filter(Boolean).join(' · ')}</div></div>`;
    const why = x.why ? html`<p>${rich(plainNames(x.why))}</p>` : '';
    const ask = names[0] === names[1] ? t('Are these two {name} the same person?', { name: names[0] }) : t('Are {name} and {other} the same person?', { name: names[0], other: names[1] });
    const no = noButton(p.id, t('No, two different people'), t('Nothing in the tree changes, and it is not asked again.'));
    if (!two || two.refused) return { ask, sub: '', body: html`${two ? html`<div class="dup-two">${side(two.keep)}<span class="dup-eq" aria-hidden="true">=</span>${side(two.other)}</div>` : who(v.people)}${why}
      ${two ? html`<p class="rs-warn">${t('The tree has them as closely related, so they cannot be made one here.')}</p>` : ''}${answers(no)}` };
    return { ask, sub: [two.keep, two.other].map((f) => f.years || t('no years')).join(' = '), body: html`<div class="dup-two">${side(two.keep)}<span class="dup-eq" aria-hidden="true">=</span>${side(two.other)}</div>${why}
      ${two.differ.length ? html`<div class="q-differ" data-keep="${two.keep.id}"><p><strong>${t('If they are the same person, which is right?')}</strong></p>${two.differ.map((d) => { const read = (s) => (d.part === 'sex' ? t(s) : d.part === 'about' ? brief(s, 160) : s);
        return html`<fieldset class="pe-mode"><legend>${t(PARTS[d.part] || N_('Other'))}</legend><label class="pe-check"><input type="radio" name="take-${p.id}-${d.part}" data-part="${d.part}" value="keep" checked> ${read(d.keep)}</label><label class="pe-check"><input type="radio" name="take-${p.id}-${d.part}" data-part="${d.part}" value="other"> ${read(d.other)}</label></fieldset>`; })}</div>` : html`<div class="q-differ" data-keep="${two.keep.id}"></div>`}
      ${answers(button('same', p.id, t('Yes, the same person'), t('They become one, with the photos, family and sources of both. You can undo it under History on their page.'), true), no)}` };
  };

  const checkFinding = (p, v) => {
    const x = p.payload || {}, f = v.finding, r = x.secondReading ? x.reading || {} : null;
    const name = nameOf(x.person), title = f?.title || x.title || p.title;
    // an entry about another event (a wedding, for a birth): its own day says nothing about the finding's
    const read = findingDate(x.otherEvent ? (x.readDate ? { iso: String(x.readDate) } : null) : r?.date), said = findingDate(f?.date);
    const differs = r && !x.readingAgrees;
    const found = r && r.found !== false;
    const dates = differs && found && read?.day && said?.day && formatDate(read) !== formatDate(said);
    const ask = dates && f.kind === 'event' && EVENT_ASK[f.eventType] ? t(EVENT_ASK[f.eventType], { name, a: said.year === read.year && said.month === read.month ? `${said.day}${language() === 'da' ? '.' : ''}` : formatDate(said), b: formatDate(read) }) : t('Is this right: “{title}”?', { title });
    const missing = arr(x.missing).filter((k) => MISSING[k]).map((k) => t(MISSING[k]));
    const rows = [];
    if (differs && found) {
      if (said && read && formatDate(said) !== formatDate(read)) rows.push([t('Date'), formatDate(said), formatDate(read)]);
      if (arr(x.differs).some((d) => /^the name/.test(d))) rows.push([t('Name'), name, r.name]);
      if (arr(x.differs).some((d) => /^the place/.test(d))) rows.push([t('Place'), f?.place, r.place || r.residence]);
    }
    const oneDate = rows.length === 1 && rows[0][0] === t('Date');
    const said2 = (x.otherEvent ? [r?.name, x.readDate && formatDate(read)] : [r?.name, r?.date?.raw || r?.date?.iso, r?.place]).filter(Boolean).join(', ');
    return { ask, sub: differs ? (found ? t('Two readings of the record disagree') : t('A second reading did not find it in the picture')) : missing.length ? t('Not on the web page: {what}', { what: and(missing) }) : arr(x.basis).length ? t('Other findings say something else') : '',
      body: html`${who(x.person ? [x.person] : [])}
        ${arr(x.basis).length ? html`${x.why ? html`<p>${rich(x.why)}</p>` : ''}${basis(t('What the others say:'), x.basis)}` : ''}
        ${missing.length ? html`<p>${t('The research opened the web page again and did not find {what} on it. The page may only show a picture, or it may be the wrong page.', { what: and(missing) })}</p>` : ''}
        ${differs ? html`<p>${found ? t('Claude read the picture twice, the second time without knowing the first answer, and the two disagree. Look at the picture and say if the first is right.') : t('Claude looked at the picture a second time, without knowing the first answer, and did not find this person in it.')}</p>` : ''}
        ${r && x.readingAgrees ? html`<p>${t('A second reading of the picture says the same: {text}.', { text: said2 })}</p>` : ''}
        ${rows.length ? compare(oneDate ? [['', rows[0][1], rows[0][2]]] : rows, [t('First reading'), t('Second reading')], false) : ''}
        ${certainty(v.certainty)}${evidence(f, { urls: arr(x.urls) })}${notes(f?.description, r?.transcription, r?.notes)}
        ${answers(button('approve', p.id, dates ? t('{value} is right', { value: formatDate(said) }) : t('Yes, it is right'), x.person ? t('The finding stays on {name}’s page. The tree does not change.', { name }) : t('The finding stays. The tree does not change.'), true),
          noButton(p.id, t('No, it is wrong'), x.person ? t('The finding is marked as wrong on {name}’s page. The tree does not change.', { name }) : t('The finding is marked as wrong. The tree does not change.')))}` };
  };

  const question = (p, v) => {
    const x = p.payload || {}, q = plainNames(x.question || p.title), l = leadById[x.lead];
    const short = brief(q, 130);
    // asked before the research had to say why it asks: one that points to a website is the researchers' work
    const theirs = !x.only && l?.area, web = theirs && /https?:|[a-z0-9-]\.[a-z]{2,}(\/|\b)/i.test(`${x.question || ''} ${x.where || ''}`);
    const send = button('answer', p.id, t('Send my answer'), t('The next research round gets to read it. The tree does not change.'), !web);
    const give = theirs ? button('research', p.id, t('Let a researcher do it'), t('It becomes a lead in the plan, and a later round takes it.'), web) : '';
    const cannot = button('reject', p.id, t('I can’t help with this'), t('It leaves this list and is not asked again.'));
    const about = html`${ONLY[x.only] ? html`<p class="muted">${t(ONLY[x.only])}</p>` : ''}${x.why ? line(t('Why it matters:'), rich(x.why)) : ''}${x.where ? line(t('Where:'), rich(x.where)) : ''}${arr(x.also).map((y) => line(t('Your answer also counts for:'), plainNames(y.question)))}
        ${arr(x.steps).length ? html`<p class="q-line"><strong>${t('What to do:')}</strong></p><ol class="q-steps">${x.steps.map((s) => html`<li>${rich(s)}</li>`)}</ol>` : ''}${basis(t('What the research has found:'), x.basis)}${who(l ? l.people : v.people)}`;
    const reply = html`${textBox(p.id, t('Your answer'))}
        <label class="q-text">${t('Photos, if you have any')}<input type="file" class="q-files" accept=".jpg,.jpeg,.png,.gif,.webp" multiple><small class="muted">${t('A letter, a certificate, the back of a picture: photograph it with your phone. It is used for the research, and not put on the tree.')}</small></label>`;
    const seen = arr(v.shows).flatMap((f) => pictures(f));
    const whole = html`${short === q ? '' : html`<p>${rich(x.question)}</p>`}${seen.length ? html`<p class="q-line"><strong>${tn(seen.length, 'Look at the picture first:', 'Look at the pictures first:')}</strong></p><div class="q-evidence">${seen}</div>` : ''}`;
    return { ask: short, opened: short === q ? null : t('Can you help with this?'), sub: l ? t('About: {what}', { what: l.title }) : '',
      body: web ? html`${whole}<p><strong>${t('You don’t have to do this yourself.')}</strong> ${t('Finding and reading old records is the researchers’ work. Press the first button, and you are done.')}</p>
        ${answers(give, cannot)}
        <details class="q-own" id="q-own-${p.id}"><summary>${t('Read more, or answer it yourself')}</summary>${about}${reply}${answers(send)}</details>`
        : html`${whole}${about}${reply}${answers(send, give, cannot)}` };
  };

  /** Two leads that ask the same: one question instead of "give it up?". */
  const sameLead = (x, l, into) => ({ ask: t('Are “{lead}” and “{other}” the same question?', { lead: l.title, other: into.title }), sub: l.area?.title || '',
    body: ({ id }) => html`${l.why ? line(t('Why it was looked into:'), rich(l.why)) : ''}${into.why ? line(t('The other one:'), rich(into.why)) : ''}${who([...new Set([...arr(l.people), ...arr(into.people)])])}
      ${answers(button('approve', id, t('Yes, make them one'), t('“{other}” stays in the plan and takes over what the first one says.', { other: into.title }), true), button('reject', id, t('No, they are different'), t('Both stay in the plan.')))}` });

  const leadOrder = (p) => {
    const order = arr(p.payload?.order).filter((o) => leadById[o.lead]);
    return { ask: tn(order.length, 'Change what the research takes first, for one lead?', 'Change what the research takes first, for {n} leads?'), sub: '',
      body: html`${[1, 2, 3].map((n) => { const ls = order.filter((o) => o.to === n); return ls.length ? html`<h4>${t(PRIORITY[n])}</h4><ul>${ls.map((o) => html`<li>${plainNames(leadById[o.lead].title)} <span class="muted small">${t('now: {priority}', { priority: t(PRIORITY[o.from] || PRIORITY[3]) })}</span></li>`)}</ul>` : ''; })}
        ${answers(button('approve', p.id, t('Yes, use this order'), t('The next rounds take the leads in this order. The tree does not change.'), true), button('reject', p.id, t('No, leave it as it is'), t('The plan does not change.')))}` };
  };

  const leadState = (p) => {
    if (p.payload?.sameAs && leadById[p.payload.lead] && leadById[p.payload.sameAs]) { const s = sameLead(p.payload, leadById[p.payload.lead], leadById[p.payload.sameAs]); return { ...s, body: s.body(p) }; }
    const x = p.payload || {}, l = leadById[x.lead], to = LEAD_ASK[x.state] ? x.state : null;
    const title = l?.title || p.title;
    const until = x.waitUntil ? formatDate(findingDate({ iso: x.waitUntil })) : '';
    const summary = groupById[x.group]?.summary;
    const why = x.why ? rich(x.why) : OUTCOME[x.outcome] ? t(OUTCOME[x.outcome]) : '';
    return { ask: to === 'waiting' && until ? t('Let “{lead}” wait until {date}?', { lead: title, date: until }) : to ? t(LEAD_ASK[to], { lead: title }) : plainNames(p.title), sub: l?.area?.title || '',
      body: html`${why ? html`<p>${why}</p>` : ''}${basis(t('What the research has found:'), x.basis)}${summary ? line(t('What was found:'), rich(summary)) : ''}${l?.why ? line(t('Why it was looked into:'), rich(l.why)) : ''}${l ? who(l.people) : ''}
        ${answers(button('approve', p.id, to ? t(LEAD_YES[to][0]) : t('Yes'), to ? t(LEAD_YES[to][1]) : t('The plan is changed.'), true), button('reject', p.id, t('No, leave it as it is'), LEAD_NO[l?.state] ? t(LEAD_NO[l.state]) : t('The plan does not change.')))}` };
  };

  const newLead = (p) => {
    const x = p.payload || {}, title = plainNames(x.title || String(p.title).replace(/^New lead:\s*/i, ''));
    // "Open question from <group>" says only where it came from; a title cut short is whole in why
    const why = String(x.why || '').replace(/\s*\(open question from [^)]*\)\s*$/i, '').replace(/^Open question from \S+$/i, '').trim();
    const area = areaById[x.area], summary = groupById[x.from]?.summary;
    const cut = /…$/.test(title) && why.startsWith(String(x.title).replace(/[\s…]+$/, ''));
    return { ask: title, opened: cut ? t('Should the research look into this?') : null, sub: '',
      body: html`${why ? html`<p>${rich(why)}</p>` : ''}${x.where ? line(t('Where:'), rich(x.where)) : ''}${who(x.people)}${area?.question ? line(t('Part of:'), html`${area.title}. ${rich(area.question)}`) : ''}${summary ? notes(summary) : ''}
        ${answers(button('approve', p.id, t('Yes, look into it'), [1, 2].includes(x.priority) ? t('It joins the plan; a later round takes it up. The tree does not change.') : t('It joins the plan, last in line; a later round takes it up. The tree does not change.'), true), button('reject', p.id, t('No, leave it out'), t('It is not added to the plan.')))}` };
  };

  const sourceReview = (p) => {
    const x = p.payload || {}, s = sourceById[x.source], name = s?.name || x.source || p.title;
    const refused = Boolean(x.reason || x.until), off = s?.access === 'forbidden';
    const until = s?.blocked_until || x.until;
    const blocked = s?.state === 'blocked';
    return { ask: refused ? t('{site} turned the research away. Try again later?', { site: name }) : t('May the research keep using {site}?', { site: name }), sub: refused ? (blocked && until ? t('Paused until {when}', { when: when(until) }) : t('No longer paused')) : t('Used for the first time'),
      body: html`<p>${refused ? t('The website refused to answer ({reason}), often because it was asked too much too fast. The research stopped at once.', { reason: x.reason || t('no reason given') }) : t('The research opened this website for the first time. Until you answer, it goes slowly there: few pages, with a pause between them.')}</p>
        ${s?.url ? html`<p class="q-line"><a href="${s.url}" target="_blank" rel="noopener noreferrer">${t('Open the website')}</a> · <a href="#src-${s.id}" data-src="${s.id}">${t('Its limits')}</a></p>` : ''}
        ${answers(button('approve', p.id, refused ? t('Yes, try again later') : t('Yes, keep using it'), refused ? (blocked ? t('The research leaves it alone until the pause is over.') : t('The research may use it again.')) : t('With the same careful limits. You can change them under Sources.'), !off),
          button('reject', p.id, t('No, stop using it'), t('No round opens it again. You can change this under Sources.')))}` };
  };

  const other = (p, v) => {
    const x = p.payload || {};
    return { ask: plainNames(p.title), sub: and(v.people.map(nameOf)),
      body: html`${who(v.people)}${[x.conflict, x.reason, x.why, x.note, x.text].filter(Boolean).map((s) => html`<p>${rich(s)}</p>`)}${x.where ? line(t('Where:'), rich(x.where)) : ''}
        ${answers(button('approve', p.id, t('Yes'), t('Your answer is noted and it leaves this list. Nothing else changes.'), true), button('reject', p.id, t('No'), t('Your answer is noted and it leaves this list. Nothing else changes.')))}` };
  };

  const byAgent = (p, v) => {
    const x = p.payload || {}, f = v.finding, name = nameOf(x.person), yes = p.state === 'approved';
    const done = v.changed;
    const back = button('reopen', p.id, t('No, let me decide'), t('It goes back to the list above, for you to answer.'));
    const at = html`<p class="q-line muted">${t('Decided {when}.', { when: when(p.decided_at) })}${p.note ? html` ${rich(p.note)}` : ''}</p>`;
    if (p.kind === 'check-finding') {
      const title = f?.title || x.title || p.title;
      return { ask: yes ? t('Claude says this is right: “{title}”. Agree?', { title }) : t('Claude says this is wrong: “{title}”. Agree?', { title }), sub: name,
        body: html`${who(v.people)}${at}${certainty(v.certainty)}${evidence(f, { urls: arr(x.urls) })}${notes(f?.description, x.reading?.transcription, x.reading?.notes)}
          ${answers(button('confirm', p.id, t('Yes, I agree'), yes ? t('The finding stays on {name}’s page. The tree does not change.', { name }) : t('The finding is marked as wrong on {name}’s page. The tree does not change.', { name }), true), back)}` };
    }
    if (done?.undone) {
      return { ask: t('You undid what Claude changed about {name}', { name }), sub: '', body: html`${who(v.people)}${at}${answers(button('confirm', p.id, t('OK, take it off the list'), t('Nothing in the tree changes, and this leaves the list.'), true))}` };
    }
    if (done) {
      const rows = done.fields.filter((r) => FIELD[r.field]).map((r) => [t(FIELD[r.field][1]), value(r, 'from'), value(r, 'to')]);
      return { ask: done.spouse || done.relative ? t('Claude added {spouse} to the family of {name}. Is that right?', { spouse: done.spouse || done.relative, name }) : t('Claude corrected the tree about {name}. Is that right?', { name }), sub: rows.length === 1 ? `${rows[0][0]}: ${rows[0][1] || t('nothing')} → ${rows[0][2] || t('nothing')}` : '',
        body: html`${who(v.people)}${at}${compare(rows, [t('Before'), t('In the tree now')])}${rows.length && !done.spouse && !done.marriage && !done.relative ? '' : html`<p>${arr(x.applied?.lines).map((l) => html`${plainNames(l)}<br>`)}</p>`}
          ${certainty(v.certainty, x.opinion)}${evidence(f, x)}${notes(x.conflict, f?.description)}
          ${answers(button('confirm', p.id, t('Yes, that is right'), t('The tree stays as Claude left it, and this leaves the list.'), true),
            html`<a class="q-answer" href="#/admin/log?person=${encodeURIComponent(cards[x.person]?.id || x.person || '')}"><span>${t('No, undo it')}</span><small>${t('Opens the change log, where you press Undo.')}</small></a>`)}` };
    }
    return { ask: yes ? t('Claude agreed that the tree is wrong about {name}. Do you?', { name }) : t('Claude kept the tree as it is for {name}. Agree?', { name }), sub: f?.title || '',
      body: html`${who(v.people)}${at}${v.change ? compare(changeRows(news(v.change), x.person), [t('In the tree now'), t('The record says')]) : x.conflict ? html`<p>${rich(x.conflict)}</p>` : ''}${certainty(v.certainty, x.opinion)}${evidence(f, x)}${notes(v.change && x.conflict, f?.description)}
        ${answers(button('confirm', p.id, t('Yes, I agree'), t('Nothing in the tree changes, and this leaves the list.'), true), back)}` };
  };

  const human = (l) => ({ ask: plainNames(l.title), sub: l.area?.title || '',
    body: html`<p>${t('The research cannot do this itself: it may take a sign-in, a payment, a letter or a visit.')}</p>${l.how ? line(t('What to do:'), rich(l.how)) : ''}${l.where ? line(t('Where:'), rich(l.where)) : ''}${l.why ? line(t('Why it matters:'), rich(l.why)) : ''}${who(l.people)}${notes(l.plannerNote, l.comparedNote, l.stateNote)}
      ${textBox(`l-${l.id}`, t('What you found, if anything'))}
      ${answers(button('lead-done', l.id, t('Done, carry on'), t('A later round looks into it again and reads what you wrote.'), true), button('lead-drop', l.id, t('Drop it'), t('No later round looks into it. The tree does not change.')))}` });

  // ---------- the list ----------
  /** The other proposals about the same thing, inside the fullest one: each with its own answers, for when it is the right one after all. */
  const alsoProposed = (p) => {
    const others = arr(views[p.id]?.repeats).map((id) => byId.get(id)).filter(Boolean);
    const [another, again] = [true, false].map((is) => others.filter((q) => arr(views[p.id].others).includes(q.id) === is));
    const each = (list) => list.map((q) => { const made = treeFix(q, views[q.id]); return html`<section><h4>${made.ask} ${sizeBadge(views[q.id].size)} ${badge(views[q.id].certainty)}</h4>${made.body}</section>`; });
    return html`${another.length ? html`<details class="q-notes q-repeats q-another" open><summary>${tn(another.length, 'The research has another answer too', 'The research has {n} other answers too')}</summary>
      <p class="muted small">${t('The tree can hold only one of them. Say yes to the best one, and the others leave the list, unless they say something it does not.')}</p>${each(another)}</details>` : ''}
      ${again.length ? html`<details class="q-notes q-repeats"><summary>${tn(again.length, 'Proposed once more, with something else in it', 'Proposed {n} times more, with something else in it')}</summary>
      <p class="muted small">${t('This one says the most. If you approve it, the others leave the list, unless they say something it does not.')}</p>${each(again)}</details>` : ''}`;
  };
  const MAKE = { 'tree-fix': treeFix, 'same-person': samePerson, 'check-finding': checkFinding, question, 'lead-state': leadState, 'lead-order': leadOrder, 'new-lead': newLead, 'source-review': sourceReview };
  /** What the filter goes by, on a tree fix's row: how much it changes and how certain it is. */
  const kindOf = (p) => (p?.kind === 'tree-fix' ? html` data-kind-size="${views[p.id]?.size?.level ?? 0}" data-kind-sure="${SURE[views[p.id]?.certainty?.level] ? views[p.id].certainty.level : 'none'}"` : '');
  const row = (id, kind, { ask, opened = null, sub, body }, sure = '', of = null) => html`<li${kindOf(of)}><details class="q-card k-${kind}" id="${id}"><summary><span class="q-ask${opened ? ' q-short' : ''}">${ask}</span>${opened ? html`<span class="q-ask q-opened">${opened}</span>` : ''}${sure || sub ? html`<span class="q-sub">${sure}${sure && sub ? ' ' : ''}${sub}</span>` : ''}</summary><div class="q-body">${body}</div></details></li>`;
  const none = { people: [], finding: null, change: null };
  /** An answer that other people hang on stands on its own: say that there is another one. */
  const elsewhere = (p) => {
    const names = arr(views[p.id]?.elsewhere).map((x) => x.name).filter(Boolean);
    return arr(views[p.id]?.elsewhere).length ? html`<p class="rs-warn">${names.length ? t('The research has another answer too, which is also on this list: {names}. Only one can be right.', { names: and(names) }) : t('The research has another answer too, which is also on this list. Only one can be right.')}</p>` : '';
  };
  const withRepeats = (p, made) => ({ ...made, body: html`${elsewhere(p)}${made.body}${arr(views[p.id]?.repeats).length ? alsoProposed(p) : ''}`, sub: choose(p.id) ? html`<strong>${t('More than one answer')}</strong>${made.sub ? html` · ${made.sub}` : ''}` : made.sub });
  const item = (p) => row(`q-p${p.id}`, p.kind, withRepeats(p, (MAKE[p.kind] || other)(p, views[p.id] || none)), p.kind === 'tree-fix' ? html`${sizeBadge(views[p.id]?.size)}${badge(views[p.id]?.certainty)}` : p.kind === 'check-finding' ? badge(views[p.id]?.certainty) : '', p);

  /** A tree fix that can be ticked: what changes, what the record says and how certain it is, all without opening it. */
  const tickItem = (p) => {
    const v = views[p.id], f = v.finding, made = withRepeats(p, treeFix(p, v)), c = cards[v.on?.person || p.payload.person], im = arr(f?.images)[0];
    const checks = arr(v.certainty?.checks).filter((x) => CHECK[x.code]), against = checks.filter((x) => x.sign === '!');
    const said = against.length ? against : checks.filter((x) => x.sign === '+');
    const glance = html`<span class="q-glance">
      ${made.rows.map(([label, from, to, added]) => html`<span class="q-change">${label ? html`<small>${label}</small> ` : ''}${from ? (added ? html`${from}, ` : html`<s>${from}</s> → `) : ''}<strong>${from && added ? '+ ' : ''}${to || t('nothing')}</strong></span>`)}
      ${c && (life(c) || kinOf(c).length) ? html`<span>${[c.name, life(c)].filter(Boolean).join(', ')}${kinOf(c).length ? ` · ${kinOf(c).join(', ')}` : ''}</span>` : ''}
      ${f?.quote ? html`<q lang="und">${brief(f.quote, 170)}</q>` : f?.description ? html`<span>${brief(plainNames(f.description), 170)}</span>` : ''}
      ${v.back ? html`<span>${t('You asked the research to look into this. It is done, so it is back on the list.')}</span>` : ''}
      ${said.map((x) => html`<span class="${x.sign === '!' ? 'is-against' : 'is-for'}"><b aria-hidden="true">${x.sign === '!' ? '!' : '✓'}</b> ${CHECK[x.code](x)}</span>`)}</span>`;
    const asks = arr(v.asks);
    return html`<li class="q-ticked"${kindOf(p)}><label class="q-tick"><input type="checkbox" id="q-t${p.id}" data-id="${p.id}" data-stamp="${v.stamp}" data-size="${v.size?.level || 0}"${asks.length && !settled(v, asks) ? html` disabled title="${t('Answer the question first')}"` : against.length || asks.length ? '' : ' data-clear'}><span class="sr-only">${made.ask}</span></label>
      <details class="q-card k-tree-fix" id="q-p${p.id}"><summary><span class="q-ask">${made.ask}</span><span class="q-sub">${sizeBadge(v.size)}${badge(v.certainty)}</span>${glance}</summary><div class="q-body">${made.body}</div></details>
      ${im ? html`<button type="button" class="finding-image q-thumb" data-full="${D.mediaUrl(im)}" data-title="${im.caption || f.title || ''}" data-caption="${String(imageCaption(im, f))}"><img src="${D.thumbUrl(im, 'md')}" alt="${t('The picture of the record')}" loading="lazy" decoding="async"></button>` : ''}${asks.length ? choice(p, v, asks) : ''}</li>`;
  };
  /** The research says the other parent is not in the tree, and no child of theirs is there without one: chosen beforehand. */
  const saidNew = (c) => Boolean(c.relative && c.newFamily) && c.families.every((f) => f.partner);
  /** The answer that is chosen beforehand to whose child it is: the likely one, or what the researcher said. */
  const picked = (v) => v.hints?.pick || (saidNew(v.change) ? 'new' : null);
  /** Is all it asks answered beforehand, so that it can be ticked at once? */
  const settled = (v, asks) => (!asks.includes('family') || Boolean(picked(v))) && (!asks.includes('alike') || Boolean(v.hints?.another));
  /** What a yes takes, asked in the row: whose child or parent it is, and whether it is the one like them in the tree. */
  const choice = (p, v, asks) => {
    const c = v.change, rel = c.relative, h = v.hints || {}, chosen = picked(v);
    const radio = (value, words, why = h.family?.[value]) => html`<label><input type="radio" name="q-f${p.id}" value="${value}"${value === chosen ? ' checked' : ''}> <span>${words} ${hint(why)}</span></label>`;
    // with children who have no other parent in the tree, "somebody else" is an answer of its own
    const others = () => radio('other', t('Somebody else, who is not in the tree'), h.family?.new);
    const unsure = (does) => html`<label><input type="radio" name="q-f${p.id}" value="unsure"> <span>${t(UNSURE)} <span class="q-hint">${does}</span></span></label>`;
    const pairs = c.families.filter((f) => f.partner), alone = c.families.filter((f) => !f.partner);
    return html`<div class="q-choice">${asks.includes('alike') ? html`<fieldset><legend>${t('Is it somebody the tree has already?')}</legend>${rel.alike.map((a) => alikeLine(a, h.alike?.[a.id]))}
        <label><input type="radio" name="q-a${p.id}" value="yes" data-other${h.another ? ' checked' : ''}> <span>${t('No, this is somebody else')}</span></label>
        <label><input type="radio" name="q-a${p.id}" value="unsure" data-other> <span>${t(UNSURE)} <span class="q-hint">${t('Nothing changes until then.')}</span></span></label></fieldset>` : ''}
      ${asks.includes('family') ? html`<fieldset><legend>${rel ? t('Who is the other parent?') : t('Is {spouse} the other parent of the children?', { spouse: c.spouse.name })}</legend>
        ${rel ? html`${pairs.map((f) => radio(f.id, f.partner))}${alone.map((f) => radio(f.id, f.children.length ? t('The same as for {children}, who is not in the tree', { children: and(f.children) }) : t('Not in the tree')))}${alone.length ? others() : radio('new', t('Somebody who is not in the tree'))}${unsure(t('They are added without the other parent.'))}`
          : html`${c.families.map((f) => radio(f.id, t('Yes, of {children}', { children: and(f.children) })))}${radio('new', t('No'))}${unsure(t('They are added as partners meanwhile.'))}`}</fieldset>` : ''}</div>`;
  };
  /** What a tree fix that cannot be ticked needs from the reader: the groups below the ones to tick, in this order. */
  const NEEDS = [
    ['choose', N_('More than one answer'), N_('The research found different answers to the same question, such as two fathers of one person. Open it and say yes to the right one.')],
    ['link', N_('A parent who may be wrong'), N_('The research says that somebody in the tree is not the parent. After a yes only the link goes: everyone stays in the tree.')],
    ['text', N_('A text to read first'), N_('Read the text, and say yes if it can stand on the person’s page.')],
    ['doubt', N_('Not certain'), N_('The research is in doubt itself. Read what speaks for and against.')],
    ['self', N_('For you to correct yourself'), N_('Something may be wrong, but there is no ready correction. Read what it is, and correct the person’s page if you agree.')],
    ['same', N_('The tree says this already'), N_('Nothing changes. Take them off the list.')],
  ];
  const needOf = (p) => {
    const c = views[p.id]?.change;
    return choose(p.id) ? 'choose' : !c ? 'self' : c.same ? 'same' : c.notParents ? 'link' : arr(c.fields).some((x) => ['story', 'about'].includes(x.field)) ? 'text' : 'doubt';
  };
  /** Which tree fixes to show: by how much they change and how certain they are, with how many there are of each. */
  const filterBar = (every) => {
    const sizes = [1, 2, 3, 4, 0].map((n) => [n, every.filter((p) => (views[p.id]?.size?.level ?? 0) === n).length]).filter(([, n]) => n);
    const level = (p) => (SURE[views[p.id]?.certainty?.level] ? views[p.id].certainty.level : 'none');
    const sures = ['sure', 'strong', 'unsure', 'doubt', 'none'].map((s) => [s, every.filter((p) => level(p) === s).length]).filter(([, n]) => n);
    if (every.length < 4 || (sizes.length < 2 && sures.length < 2)) return '';
    const chip = (by, value, words, n) => html`<button type="button" class="chip" data-filter="${by}" data-value="${value}" aria-pressed="false">${words} <span class="chip-n">${n}</span></button>`;
    return html`<div class="q-filter">${sizes.length > 1 ? html`<div role="group" aria-label="${t('How much a yes changes')}">${sizes.map(([s, n]) => chip('size', s, s ? html`${bars(s)} ${t(SIZE[s][0])}` : t(SIZE[s][0]), n))}</div>` : ''}
      ${sures.length > 1 ? html`<div role="group" aria-label="${t('How certain it is')}">${sures.map(([s, n]) => chip('sure', s, s === 'none' ? t('Not rated') : t(SURE[s][0]), n))}</div>` : ''}
      <p class="q-filter-said muted small" role="status" hidden><span></span> <button type="button" class="linkish" data-filter-all>${t('Show all')}</button></p></div>`;
  };
  /** The tree fixes: those to tick, the most certain first, then those that take a choice or a closer look. */
  const treeFixes = (every) => {
    const lines = every.filter((p) => views[p.id]?.line), all = every.filter((p) => !views[p.id]?.line);
    return html`${filterBar(every)}${lines.length ? html`<section class="q-level"><div class="q-level-head"><h3>${t('Whole lines of ancestors')} <span class="muted small">${lines.length}</span></h3></div>
      <p class="muted small">${t('People further back than the tree goes, each with the record that says whose parent they are.')}</p><ul class="q-list">${lines.map((p) => row(`q-line-${p.id}`, 'line', wholeLine(p, views[p.id]), '', p))}</ul></section>` : ''}${all.length ? oneByOne(all) : ''}`;
  };
  const oneByOne = (all) => {
    // those that change the least first, otherwise as they came; those that ask something after the ones that do not
    const ps = [...all].sort((a, b) => arr(views[a.id]?.asks).length - arr(views[b.id]?.asks).length || (views[a.id]?.size?.level || 0) - (views[b.id]?.size?.level || 0));
    const canTick = (p) => Boolean(views[p.id]?.stamp) && !choose(p.id), ready = ps.filter(canTick), rest = ps.filter((p) => !canTick(p));
    if (ready.length < 2) return html`<ul class="q-list">${ps.map(item)}</ul>`;
    const groups = ['sure', 'strong', 'unsure'].map((level) => [level, ready.filter((p) => views[p.id].certainty.level === level)]).filter(([, list]) => list.length);
    const clear = (list) => list.filter((p) => !views[p.id].asks && !views[p.id].certainty.checks.some((x) => x.sign === '!')).length;
    return html`<p class="muted">${t('Tick the ones that are right, and approve them together at the bottom. Press one to see all of it, or to say no.')} ${ready.some((p) => views[p.id].asks) ? t('Some ask you something first: your answer ticks them.') : ''} ${th('The bars show how much a yes changes, from {least} to {most}. The smallest come first.', { least: sizeBadge({ level: 1 }), most: sizeBadge({ level: 4 }) })}</p>
      ${groups.map(([level, list]) => html`<section class="q-level"><div class="q-level-head"><h3>${t(SURE[level][0])} <span class="muted small">${list.length}</span></h3>${level !== 'unsure' && clear(list) > 1 ? html`<button type="button" class="btn btn-quiet" data-tick-all>${clear(list) === list.length ? t('Tick all {n}', { n: list.length }) : t('Tick the {n} with nothing against them', { n: clear(list) })}</button>` : ''}</div>
        <p class="muted small">${t(SURE[level][2])}</p><ul class="q-list">${list.map(tickItem)}</ul></section>`)}
      <div class="q-bar" role="group" aria-label="${t('The ticked corrections')}" hidden><button type="button" class="btn btn-primary" data-approve-ticked></button><button type="button" class="btn btn-quiet" data-untick>${t('Untick all')}</button></div>
      ${NEEDS.map(([need, title, what]) => [title, what, rest.filter((p) => needOf(p) === need)]).filter(([, , list]) => list.length).map(([title, what, list]) => html`<section class="q-level"><div class="q-level-head"><h3>${t(title)} <span class="muted small">${list.length}</span></h3></div>
        <p class="muted small">${t(what)}</p><ul class="q-list">${list.map(item)}</ul></section>`)}`;
  };

  /** What the cross-check answered: what it was, why it needs no answer, and the way back. */
  const closedItem = (p) => {
    const c = p.payload?.crosscheck || {}, was = (MAKE[p.kind] || other)(p, views[p.id] || none);
    const why = CLOSED[c.rule] ? t(CLOSED[c.rule], { title: plainNames((c.like || c.chosen)?.title || '') }) : '';
    return row(`q-p${p.id}`, p.kind, { ask: was.ask, sub: why, body: html`${who((views[p.id] || none).people)}${c.answer ? html`<p>${rich(c.answer)}</p>` : ''}${basis(t('What the research has found:'), c.basis)}<p class="q-line muted">${t('Taken off the list {when}.', { when: when(p.decided_at) })}</p>
      ${answers(button('reopen', p.id, t('Put it back on the list'), p.state === 'approved' ? t('The plan goes back to what it was, and you answer it yourself.') : t('It stays there until you answer it.')))}` });
  };

  const by = Object.fromEntries(ORDER.map((k) => [k, []]));
  // one about the same thing as another stands inside that one
  for (const p of arr(o.proposals)) if (!byId.has(views[p.id]?.repeatOf) && !byId.has(views[p.id]?.lineOf)) by[p.kind === 'lead-order' ? 'lead-state' : MAKE[p.kind] ? p.kind : 'other'].push(p);
  // a lead somebody is asked a question about is that question, not a second item
  const asked = new Set(by.question.map((p) => p.payload?.lead).filter(Boolean));
  by.human = data.help ? data.help.map((l) => ({ ...l, area: null })) : leads.filter((l) => l.state === 'needs-human' && !asked.has(l.id));
  by.agent = arr(o.unconfirmed);
  const all = ORDER.filter((k) => by[k].length && REVIEWED.has(k) === review).map((k) => [k, HEADINGS[k], by[k].length]);
  const todo = only ? all.filter(([k]) => k === only) : all;
  const count = todo.reduce((n, x) => n + x[2], 0);

  // suggested research, by the area it would join
  const byArea = (ps) => {
    const m = new Map();
    for (const p of ps) { const k = p.payload?.area || ''; if (!m.has(k)) m.set(k, []); m.get(k).push(p); }
    return [...m].sort((a, b) => b[1].length - a[1].length).map(([id, list]) => html`<h3 class="q-area">${areaById[id]?.title || id || t('Other')} <span class="muted small">${plural(list.length, 'suggestion')}</span></h3><ul class="q-list">${list.map(item)}</ul>`);
  };
  const closed = arr(o.crosschecked);
  // several at once: the tree fixes the plain rules are certain of, and what an agent decided
  const ids = (ps) => ps.map((p) => p.id).join(',');
  const sure = by['tree-fix'].filter((p) => p.payload?.opinion?.sure && !views[p.id]?.change?.same && !choose(p.id));
  const together = {
    'tree-fix': sure.length > 1 ? button('certain', ids(sure), t('Make the {n} corrections the rules are certain of', { n: sure.length }), t('Each has two separate records and a second reading of the picture, and nothing speaks against it. You can undo each one in the change log.')) : '',
    agent: by.agent.length > 1 ? button('confirm-all', ids(by.agent), t('Agree with all {n}', { n: by.agent.length }), t('Everything stays as Claude left it, and leaves this list.')) : '',
  };
  const content = html`<div class="q-said" role="status" hidden></div>
    ${review ? '' : html`<p>${th('Corrections, questions and records to look at are on {page} ({n}).', { page: html`<a href="#/review">${t('To review')}</a>`, n: ORDER.reduce((n, k) => n + (REVIEWED.has(k) ? by[k].length : 0), 0) })}</p>`}
    ${count ? '' : html`<p class="muted">${only ? t('Nothing waits here.') : t('Nothing waits for you.')}</p>`}
    ${todo.length > 1 ? html`<p class="rs-jump">${todo.map(([k, label, n]) => html`<a class="chip" href="#q-${k}" data-to="q-${k}">${t(label)} <span class="muted">${n}</span></a>`)}</p>` : ''}
    ${todo.map(([k, label, n]) => html`<section class="rs-qgroup" id="q-${k}"><h2${only ? html` class="sr-only"` : ''}>${t(label)} <span class="muted small">${n}</span></h2>
      ${together[k] ? html`<div class="q-tidy">${answers(together[k])}</div>` : ''}${k === 'new-lead' ? byArea(by[k]) : k === 'tree-fix' ? treeFixes(by[k]) : html`<ul class="q-list">${by[k].map((x) => (k === 'human' ? row(`q-l-${x.id}`, k, human(x)) : k === 'agent' ? row(`q-p${x.id}`, k, byAgent(x, views[x.id] || none), badge(views[x.id]?.certainty)) : item(x)))}</ul>`}</section>`)}
    ${closed.length ? html`<details class="q-closed" id="q-closed"><summary>${t('Answered without you ({n})', { n: closed.length })}</summary>
      <p class="muted small">${t('In the last 30 days. After each round, plain rules take off what is answered already.')}</p><ul class="q-list">${closed.map(closedItem)}</ul></details>` : ''}`;
  return { html: content, todo: all, count, item: (id) => item(byId.get(id)) };
}

/** The ticked corrections the reader sees: one the filter hides keeps its tick, and is not sent. */
const ticked = (root) => [...root.querySelectorAll('.q-tick input:checked')].filter((x) => !x.closest('li').hidden);

/** What the reader chose to see, from the address (?size=1&sure=sure,strong), so that it stays through answers and a reload. */
const FILTERS = ['size', 'sure'];
const chosenKinds = () => { const q = new URLSearchParams(location.hash.split('?')[1] || ''); return Object.fromEntries(FILTERS.map((k) => [k, (q.get(k) || '').split(',').filter(Boolean)])); };
/** The chosen filter for an address of the same page, as "size=1&sure=sure", or ''. */
export const filterQuery = () => FILTERS.map((k) => [k, chosenKinds()[k]]).filter(([, v]) => v.length).map(([k, v]) => `${k}=${v.join(',')}`).join('&');

/** Shows the rows of the chosen kinds only; a group with nothing left goes too. Of what is chosen in one line, either will do. */
export function applyFilter(root) {
  const bar = root.querySelector('.q-filter');
  if (!bar) return;
  const want = chosenKinds();
  // a kind that nothing is left of (all answered) hides nothing
  for (const k of FILTERS) want[k] = want[k].filter((v) => bar.querySelector(`[data-filter="${k}"][data-value="${CSS.escape(v)}"]`));
  bar.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(want[b.dataset.filter].includes(b.dataset.value))));
  const rows = [...root.querySelectorAll('li[data-kind-size]')];
  for (const li of rows) li.hidden = !((!want.size.length || want.size.includes(li.dataset.kindSize)) && (!want.sure.length || want.sure.includes(li.dataset.kindSure)));
  for (const s of root.querySelectorAll('.q-level')) {
    const mine = [...s.querySelectorAll('li[data-kind-size]')], shown = mine.filter((li) => !li.hidden).length, n = s.querySelector('.q-level-head h3 .muted'), all = s.querySelector('[data-tick-all]');
    s.hidden = !shown;
    if (n) n.textContent = shown;
    if (all) { const clear = [...s.querySelectorAll('.q-tick input[data-clear]')].filter((x) => !x.closest('li').hidden).length; all.hidden = clear < 2; all.textContent = clear === shown ? t('Tick all {n}', { n: clear }) : t('Tick the {n} with nothing against them', { n: clear }); }
  }
  const on = FILTERS.some((k) => want[k].length), shown = rows.filter((li) => !li.hidden).length, said = bar.querySelector('.q-filter-said');
  said.hidden = !on;
  said.firstElementChild.textContent = shown ? t('{n} of {all} are shown.', { n: shown, all: rows.length }) : t('Nothing fits both choices.');
  countTicks(root);
}

/** The bar with the button for the ticked corrections: how many there are, or no bar. */
function countTicks(root) {
  const bar = root.querySelector('.q-bar');
  if (!bar) return;
  const n = ticked(root).length;
  bar.hidden = !n;
  bar.querySelector('[data-approve-ticked]').textContent = tn(n, 'Approve the one you ticked', 'Approve the {n} you ticked');
}

/** What was answered in the row of a tick (choice): { family, other }, or null while something is still asked. */
function answered(tick) {
  const box = tick.closest('.q-ticked').querySelector('.q-choice'), family = box?.querySelector('[name^="q-f"]:checked')?.value, other = box?.querySelector('[data-other]:checked')?.value;
  // who does not know whether it is the same person need not say whose child it is
  if (other === 'unsure') return { other };
  if (box && ((box.querySelector('[name^="q-f"]') && !family) || (box.querySelector('[data-other]') && !other))) return null;
  return { ...(family ? { family } : {}), ...(other ? { other: true } : {}) };
}

/** What is open, ticked and typed in the page, by id; call the result once it is drawn again. */
export function keepTyped(root) {
  const open = [...root.querySelectorAll('details[open][id]')].map((d) => d.id);
  // a tick stands for what the page showed: one whose correction reads differently now is not ticked again
  const ticks = [...root.querySelectorAll('.q-tick input:checked')].map((x) => [x.id, x.dataset.stamp, answered(x)]);
  const whys = [...root.querySelectorAll('.q-why textarea')].filter((x) => x.value).map((x) => [x.closest('.q-why').dataset.for, x.value]);
  const typed = [...root.querySelectorAll('textarea.q-ta:not(.q-reason), textarea.q-story')].filter((x) => x.value !== x.defaultValue).map((x) => [x.id, x.value]);
  return () => {
    root.querySelectorAll('details[id]').forEach((d) => { if (open.includes(d.id)) d.open = true; });
    for (const [id, stamp, said] of ticks) {
      const x = root.querySelector(`#${CSS.escape(id)}`), box = x?.closest('.q-ticked');
      if (x?.dataset.stamp !== stamp) continue;
      if (said.other) box.querySelector(`[data-other][value="${said.other === 'unsure' ? 'unsure' : 'yes'}"]`).checked = true;
      const was = said.family && box.querySelector(`.q-choice [name^="q-f"][value="${CSS.escape(said.family)}"]`);
      if (was) was.checked = true; else if (said.family) continue;
      x.disabled = false; x.checked = true;
    }
    applyFilter(root);
    countTicks(root);
    for (const [id, v] of typed) { const x = root.querySelector(`#${CSS.escape(id)}`); if (x) x.value = v; }
    for (const [id, v] of whys) { root.querySelector(`button[data-why][data-id="${CSS.escape(id)}"]`)?.click(); const x = root.querySelector(`.q-why[data-for="${CSS.escape(id)}"] textarea`); if (x) x.value = v; }
  };
}

/** What came of several corrections made together. */
const MADE = (r) => `${!r.done.length && r.aside?.length ? '' : r.done.length ? tn(r.done.length, 'One correction is made.', '{n} corrections are made.') : t('Nothing in the tree changed.')}${r.left.length ? ` ${tn(r.left.length, 'One is still on the list: look at it yourself.', '{n} are still on the list: look at them yourself.')}` : ''}${((n) => (n ? ` ${tn(n, 'The research finds out about one in a later round.', 'The research finds out about {n} in a later round.')}` : ''))((r.aside?.length || 0) + r.done.filter((x) => x.asked).length)}${r.stopped ? ` ${t('The rest was not sent: {why}', { why: r.stopped })}` : ''}`;

/**
 * Why each one that was not made is still on the list, on its own card (the outer one, for a step of a line), which is
 * opened: the short message above the list goes away by itself. left: [{ id, why, name? }], as decideTogether answers.
 */
async function sayLeft(app, r) {
  const cards = new Map();
  for (const x of Array.isArray(r?.left) ? r.left : []) {
    const at = x?.why && (app.querySelector(`#q-p${CSS.escape(String(x.id))}`) || app.querySelector(`#q-line-${CSS.escape(String(x.id))}`));
    if (!at) continue;
    const card = at.parentElement.closest('.q-card') || at;
    const name = x.name || at.querySelector(':scope > summary .q-ask')?.textContent.trim() || '';
    const why = (await sayError(x.why)).replace(/ \(#\d+\)/, '');
    (cards.get(card) || cards.set(card, []).get(card)).push({ name: card === at ? '' : name, why: why.charAt(0).toUpperCase() + why.slice(1) });
  }
  let shown = false;
  for (const [card, whys] of cards) {
    card.querySelector(':scope > .q-body > .q-refused')?.remove();
    card.querySelector(':scope > .q-body')?.insertAdjacentHTML('afterbegin', String(html`<div class="q-refused rs-warn" role="alert"><p><strong>${tn(whys.length, 'It was not added:', 'They were not added:')}</strong></p><ul>${whys.map((w) => html`<li>${w.name ? html`${w.name}: ` : ''}${w.why}${/[.!?]$/.test(w.why) ? '' : '.'}</li>`)}</ul></div>`));
    if (!shown) { card.open = true; card.scrollIntoView({ block: 'nearest' }); shown = true; }
  }
}

/**
 * What makes an answer and draws the page again, at the same place, so a long list can be worked through. The
 * outcome is said above the list, a refusal in its card (without a card: in the page's .rs-out).
 */
export function answering(app, redraw) {
  const say = (msg, bad = false) => { const out = app.querySelector('.rs-out'); if (out) { out.textContent = msg; out.classList.toggle('rs-warn', bad); } };
  const act = async (fn, okMsg, card = null) => {
    let r;
    try { r = await fn(); } catch (e) {
      app.querySelectorAll('button[data-act], .q-why button').forEach((x) => { x.disabled = false; });
      if (!card) return say(e.message, true);
      card.querySelector('.q-refused')?.remove();
      // the card's own answers: those of a step inside it may be folded away
      const own = [...card.querySelectorAll('.q-answers:not([hidden])')].find((x) => x.closest('.q-card, .q-tidy') === card);
      (own || card.querySelector('.q-answers:not([hidden])') || card.firstElementChild).insertAdjacentHTML('beforebegin', String(html`<p class="q-refused rs-warn" role="alert">${e.message}</p>`));
      if (!own) card.querySelectorAll('details').forEach((x) => { if (x.querySelector('.q-refused')) x.open = true; });
      return;
    }
    // the next item comes where the answered one was, not one a screen further down
    const y = window.scrollY, top = card?.getBoundingClientRect().top;
    const li = card?.closest('li');
    const near = li?.nextElementSibling || li?.closest('.rs-qgroup')?.nextElementSibling || li?.closest('.rs-qgroup');
    const id = near?.id || near?.querySelector('.q-card')?.id;
    await redraw();
    window.scrollTo(0, y);
    const next = id && app.querySelector(`#${CSS.escape(id)}`);
    if (next) window.scrollBy(0, next.getBoundingClientRect().top - Math.max(top, 120));
    await sayLeft(app, r);
    const msg = typeof okMsg === 'function' ? okMsg(r) : okMsg;
    if (!msg) return;
    if (!card) return say(msg);
    // a page whose last item was just answered has no place for it any more
    const out = app.querySelector('.q-said') || app.appendChild(Object.assign(document.createElement('div'), { className: 'q-said', role: 'status' }));
    out.textContent = msg; out.hidden = false;
    setTimeout(() => { out.hidden = true; }, 6000);
  };
  return act;
}

/**
 * After a no: why, in the reader's own words, or what the record really says. The answers are out of the way meanwhile;
 * it can be left empty. send(note) gives the answer; what is written is followed up by a researcher (core/research/follow-up.mjs).
 */
export function askWhy(answers, id, send) {
  answers.hidden = true;
  answers.insertAdjacentHTML('afterend', String(html`<form class="q-why" data-for="${id}">
    <label class="q-text">${t('What is wrong?')}<textarea class="q-ta q-reason" rows="4" maxlength="2000"></textarea>
      <small class="muted">${t('Write what the record says, word for word if you can read it, or what you know yourself. A researcher looks into it in a later round. You can also leave it empty.')}</small></label>
    <div class="q-answers"><button type="submit" class="q-answer main"><span>${t('Save my no')}</span></button><button type="button" class="q-answer" data-back><span>${t('Back')}</span></button></div></form>`));
  const form = answers.nextElementSibling, box = form.querySelector('textarea');
  form.querySelector('[data-back]').addEventListener('click', () => { form.remove(); answers.hidden = false; answers.querySelector('[data-why]')?.focus(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    form.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    send(box.value.trim());
  });
  box.focus({ preventScroll: true });
  form.scrollIntoView({ block: 'nearest' });
}
/** What is said after a no, when somebody wrote why. */
export const FOLLOWED = (r) => (r?.followUp ? t('Thank you. A researcher looks into what you wrote in a later round.') : null);

/** How many corrections go to the server in one request: each takes up to a second with a large tree. */
const AT_ONCE = 3;

const UNDO = () => (isAdmin() ? t('You can undo it in the change log.') : t('You can undo it under Your changes.'));

export function bindQueue(root, act, { base = '/api/admin/research' } = {}) {
  bindFindingImages(root);
  const post = (id, what, body = {}) => api(`${what === 'research' ? '/api/admin/research' : base}/proposals/${encodeURIComponent(id)}/${what}`, { method: 'POST', body });
  const sendPhoto = async (id, file) => {
    if (file.size > 40 * 1048576) throw new Error(t('The file is larger than 40 MB.'));
    const res = await fetch(at(`${base}/proposals/${encodeURIComponent(id)}/photos?name=${encodeURIComponent(file.name)}`), { method: 'PUT', body: file, credentials: 'same-origin' });
    if (!res.ok) { const said = (await res.json().catch(() => null))?.error; throw new Error(said ? t(said) : t('The photo could not be sent.')); }
  };
  const lead = (id, body) => api(`/api/admin/research/leads/${encodeURIComponent(id)}`, { method: 'PUT', body });
  // a tree fix that corrected the tree: load the tree again, so the person pages show it
  const decide = async (id, what, body) => { const r = await post(id, what, body); if (r?.applied?.lines?.length || r?.kind === 'check-finding') { await reloadData(); } return r; };
  const said = (r) => FOLLOWED(r) || (r?.asked && r.applied ? `${t('The tree is corrected.')} ${t('The research finds out the rest in a later round.')}` : null) || (r?.applied?.lines?.length ? `${t('The tree is corrected.')} ${UNDO()}` : t('Saved. The tree is unchanged.'));
  root.addEventListener('change', (e) => {
    if (e.target.closest('.q-choice')) { const x = e.target.closest('.q-ticked').querySelector('.q-tick input'); x.checked = Boolean(answered(x)); x.disabled = !x.checked; }
    if (e.target.closest('.q-tick, .q-choice')) countTicks(root);
  });
  /** Corrections to make together, a few at a time so the page can say how far it is: say(done) before each few, and at the end. */
  const sendTogether = async (items, say) => {
    const done = [], left = [], aside = [];
    let stopped = null;
    for (let i = 0; i < items.length && !stopped; i += AT_ONCE) {
      say(i);
      try {
        const r = await api(`${base}/together`, { method: 'POST', body: { items: items.slice(i, i + AT_ONCE) } });
        done.push(...r.done); left.push(...r.left); aside.push(...(r.aside || []));
      } catch (e) { stopped = e; }
    }
    if (!stopped) say(items.length);
    return { done, left, aside, stopped };
  };
  const approveTicked = async (items, button) => {
    const { done, left, aside, stopped } = await sendTogether(items, (n) => { button.textContent = t('{done} of {n} …', { done: n, n: items.length }); });
    // the answered ones lose their tick; those that were not sent keep it
    for (const { id } of [...done, ...left, ...aside]) { const x = root.querySelector(`#q-t${id}`); if (x) x.checked = false; }
    if (stopped && !done.length && !left.length && !aside.length) { root.querySelectorAll('.q-tick input, .q-bar button').forEach((x) => { x.disabled = x.matches('.q-tick input') && !answered(x); }); countTicks(root); throw stopped; }
    await reloadData();
    return { done, left, aside, stopped: stopped?.message };
  };
  applyFilter(root);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('.q-filter [data-filter], [data-filter-all]');
    if (!b) return;
    const want = chosenKinds(), k = b.dataset.filter;
    if (!k) for (const x of FILTERS) want[x] = [];
    else want[k] = want[k].includes(b.dataset.value) ? want[k].filter((v) => v !== b.dataset.value) : [...want[k], b.dataset.value];
    const [path, query] = location.hash.split('?'), q = new URLSearchParams(query || '');
    for (const x of FILTERS) if (want[x].length) q.set(x, want[x].join(',')); else q.delete(x);
    const text = q.toString().replaceAll('%2C', ',');
    history.replaceState(history.state, '', `${path || '#/review'}${text ? `?${text}` : ''}`);
    applyFilter(root);
  });
  root.addEventListener('click', (e) => {
    const all = e.target.closest('[data-tick-all]'), none = e.target.closest('[data-untick]'), go = e.target.closest('[data-approve-ticked]');
    if (all) { const xs = [...all.closest('.q-level').querySelectorAll('.q-tick input[data-clear]')].filter((x) => !x.closest('li').hidden), on = !xs.every((x) => x.checked); xs.forEach((x) => { x.checked = on; }); }
    if (none) root.querySelectorAll('.q-tick input:checked').forEach((x) => { x.checked = false; });
    if (all || none) countTicks(root);
    if (!go) return;
    const items = ticked(root).map((x) => ({ id: Number(x.dataset.id), stamp: x.dataset.stamp, ...answered(x) }));
    const big = ticked(root).filter((x) => Number(x.dataset.size) > 2).length;
    if (!items.length || !window.confirm(`${tn(items.length, 'Make one correction in the tree?', 'Make {n} corrections in the tree?')} ${big ? `${tn(big, 'One of them is a big change.', '{n} of them are big changes.')} ` : ''}${items.length === 1 ? UNDO() : isAdmin() ? t('You can undo each one in the change log.') : t('You can undo each one under Your changes.')}`)) return;
    const bar = go.closest('.q-bar');
    root.querySelectorAll('.q-tick input, .q-bar button').forEach((x) => { x.disabled = true; });
    act(() => approveTicked(items, go), MADE, bar);
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('.q-answers button[data-act]');
    if (!b) return;
    const { act: a, id, family } = b.dataset;
    if ('why' in b.dataset) { askWhy(b.closest('.q-answers'), id, (note) => act(() => decide(id, 'reject', note ? { note } : {}), said, b.closest('.q-card'))); return; }
    const card = b.closest('.q-card, .q-tidy'), box = card.querySelector('.q-ta');
    const text = box?.value.trim() || '';
    const many = a === 'certain' || a === 'confirm-all' ? id.split(',').map(Number) : null;
    if (many && !window.confirm(a === 'certain' ? t('Make {n} corrections in the tree?', { n: many.length }) : t('Agree with all {n} things Claude decided?', { n: many.length }))) return;
    const photos = [...(card.querySelector('.q-files')?.files || [])];
    if (a === 'answer' && !text && !photos.length) { box.focus(); box.placeholder = t('Write your answer here first'); return; }
    card.querySelectorAll('.q-answers button').forEach((x) => { x.disabled = true; });
    const go = (fn, msg) => act(fn, msg, card);
    if (a === 'approve') go(() => decide(id, 'approve', { ...(family ? { family } : {}), ...(card.querySelector('.q-story') ? { story: card.querySelector('.q-story').value } : {}) }), said);
    else if (a === 'line') {
      const steps = JSON.parse(b.dataset.steps);
      // each with the name the card gave it, for when it cannot be added
      const names = new Map(steps.map(({ id }) => [id, card.querySelector(`#q-p${id} > summary .q-ask`)?.textContent.trim() || '']));
      const working = Object.assign(document.createElement('div'), { className: 'q-working' });
      working.innerHTML = String(html`<progress max="${steps.length}" value="0"></progress><p role="status"></p>`);
      b.closest('.q-answers').after(working);
      const say = (text, n) => { working.firstElementChild.value = n; working.lastElementChild.textContent = text; };
      go(async () => {
        try {
          const r = await sendTogether(steps, (n) => say(t('Adding them to the tree: {done} of {n} …', { done: n, n: steps.length }), n));
          if (r.stopped && !r.done.length && !r.left.length) throw r.stopped;
          // the card stays until the page is drawn again, which takes a moment with a large tree
          say(t('Almost done: the page is brought up to date …'), steps.length);
          await reloadData();
          return { ...r, left: r.left.map((x) => ({ ...x, name: names.get(x.id) || '' })), stopped: r.stopped?.message };
        } catch (e) { working.remove(); throw e; }
      }, MADE);
    }
    else if (a === 'same') {
      const box = card.querySelector('.q-differ'), take = Object.fromEntries([...box.querySelectorAll('input:checked')].map((x) => [x.dataset.part, x.value]));
      go(() => decide(id, 'approve', { keep: box.dataset.keep, take }), t('They are one person now. You can undo it under History on their page.'));
    }
    else if (a === 'reject') go(() => decide(id, 'reject', text ? { note: text } : {}), said);
    else if (a === 'aside') go(() => post(id, 'aside'), t('Nothing changed. The research finds out in a later round, and then it comes back to the list.'));
    else if (a === 'accept-only') go(() => decide(id, 'approve', { apply: false }), said);
    else if (a === 'answer') go(async () => { for (const f of photos) await sendPhoto(id, f); return decide(id, 'approve', { note: text }); }, t('Thank you. The next research round gets your answer.'));
    else if (a === 'research') go(() => post(id, 'research'), t('It is a lead in the plan now. A later round takes it.'));
    else if (a === 'confirm') go(() => decide(id, 'confirm'), t('Confirmed.'));
    else if (a === 'certain') go(async () => { const r = await api('/api/admin/research/certain', { method: 'POST', body: { ids: many } }); await reloadData(); return r; }, MADE);
    else if (a === 'confirm-all') go(() => api('/api/admin/research/confirm', { method: 'POST', body: { ids: many } }), (r) => (r.left.length ? tn(r.left.length, 'One is still on the list: look at it yourself.', '{n} are still on the list: look at them yourself.') : t('Confirmed.')));
    else if (a === 'reopen') go(() => post(id, 'reopen'), t('It is back on the list, for you to answer.'));
    else if (a === 'lead-done') go(() => lead(id, { state: 'ready', ...(text ? { answer: text } : {}) }), t('Saved. A later round carries on with it.'));
    else if (a === 'lead-drop') go(() => lead(id, { state: 'dropped' }), t('Dropped. The plan no longer includes it.'));
  });
}
