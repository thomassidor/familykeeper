// Adding people and changing their details (contributors and admins): the dialogs opened from a
// person's page. The server checks and stores every change (server/people.mjs) and logs who made it.
import { html, debounce, tidy, dayAndTime, dateText, whoDid, t, th, tn, plural } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { api, isLive, isAdmin, whoAmI, canEdit, mayRemoveFile } from '../api.js';
import { reloadTree } from '../app.js';

// the server reads English and Danish month names and words (core/person-fields.mjs parseDate)
const DATE_HINT = N_('For example 1901-03-02, 2 March 1901, 1901, about 1900 or before 1900');

// how a child belongs to a family (person.parentKinds)
const KINDS = [['birth', N_('By birth')], ['adopted', N_('Adopted')], ['step', N_('Step')], ['foster', N_('Foster')]];

// the relation words people pick from, and what they mean to the server
const RELATIONS = [
  ['father', N_('Father'), 'parent', 'M'], ['mother', N_('Mother'), 'parent', 'F'], ['parent', N_('Parent'), 'parent', 'U'],
  ['partner', N_('Husband, wife or partner'), 'partner', null],
  ['son', N_('Son'), 'child', 'M'], ['daughter', N_('Daughter'), 'child', 'F'], ['child', N_('Child'), 'child', 'U'],
  ['brother', N_('Brother'), 'sibling', 'M'], ['sister', N_('Sister'), 'sibling', 'F'], ['sibling', N_('Sibling'), 'sibling', 'U'],
];

// the life event kinds the server offers (core/person-events.mjs PERSON_EVENT_TYPES), as the form shows them
const TYPE_LABEL = {
  baptism: N_('Baptism'), christening: N_('Christening'), confirmation: N_('Confirmation'), 'first communion': N_('First communion'),
  education: N_('Education'), occupation: N_('Occupation'), residence: N_('Residence'), census: N_('Census'),
  emigration: N_('Emigration'), immigration: N_('Immigration'), naturalization: N_('Naturalisation'), military: N_('Military service'),
  religion: N_('Religion'), retirement: N_('Retirement'), title: N_('Title'), will: N_('Will'), probate: N_('Probate'),
  burial: N_('Burial'), cremation: N_('Cremation'), event: N_('Other event'),
};

/** "Anna and Peter" */
const andList = (names) => names.join(` ${t('and')} `);

// "child of …", as the change log and the server write it (core/tree-edit.mjs)
const OF = { parent: N_('parent of {name}'), child: N_('child of {name}'), partner: N_('partner of {name}'), sibling: N_('sibling of {name}') };
const linkedText = (s) => { const m = /^(\w+) of (.+)$/s.exec(s || ''); return m && OF[m[1]] ? t(OF[m[1]], { name: m[2] }) : s; };
// what a relative was added as (relation.as)
const AS = { parent: N_('a parent'), child: N_('a child'), partner: N_('a partner'), sibling: N_('a sibling') };
const asText = (as) => t(AS[as] || N_('a relative'));

/** A family link of the person (from the server's linksOf), in the site's language. */
function linkLabel(l) {
  if (!Array.isArray(l.people)) return l.label;
  if (l.role === 'child') return l.people.length ? t('child of {name}', { name: andList(l.people.map((x) => x.name)) }) : t('child in a family with no parents');
  const base = l.people.length ? t('partner of {name}', { name: l.people[0].name }) : t('parent, no partner recorded');
  const kids = Number(/\((\d+) child/.exec(l.label || '')?.[1] || 0);
  return kids ? `${base} (${plural(kids, 'child', 'children')})` : base;
}

/** What has been typed and chosen in a form, to see whether it changed. */
const typed = (form) => JSON.stringify([...form.elements].filter((x) => x.matches('input, textarea, select') && x.type !== 'search').map((x) => [x.name, x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value]));

/** A line at the foot of the window that something was done; it goes by itself. */
export function say(text) {
  let el = document.querySelector('.said');
  if (!el) { el = document.createElement('div'); el.className = 'said'; el.setAttribute('role', 'status'); document.body.append(el); }
  clearTimeout(say.timer);
  el.textContent = text;
  say.timer = setTimeout(() => el.remove(), 5000);
}

/**
 * A modal dialog. `build(dialog, close)` fills and wires it. Closed by its ×, its Cancel (.pe-cancel) or Escape, it asks
 * first when something was typed in its form; close() does not ask.
 */
export function modal(title, body, opener, build) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pe-dialog';
  dlg.setAttribute('aria-labelledby', 'pe-title');
  dlg.innerHTML = String(html`<div class="pe-head"><h2 id="pe-title">${title}</h2>
    <button type="button" class="btn btn-icon btn-quiet pe-close" aria-label="${t('Close')}">×</button></div>${body}`);
  document.body.append(dlg);
  const close = () => dlg.close();
  let form = null, before = '', hadCancel = false;   // a form whose Cancel is gone has been sent
  const leave = () => { if (!form?.isConnected || (hadCancel && !form.querySelector('.pe-cancel')) || typed(form) === before || confirm(t('Close without saving? What you wrote is lost.'))) close(); };
  dlg.addEventListener('click', (e) => { if (e.target.closest('.pe-close, .pe-cancel')) leave(); });
  // Escape is caught as a key too: a browser lets a page refuse the closing itself only once
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); leave(); } });
  dlg.addEventListener('cancel', (e) => { if (e.target === dlg) { e.preventDefault(); leave(); } });
  dlg.addEventListener('close', () => { dlg.remove(); opener?.focus?.(); });
  dlg.showModal();
  build(dlg, close);
  form = dlg.querySelector('form.pe-form, form.role-form');
  if (form) { before = typed(form); hadCancel = Boolean(form.querySelector('.pe-cancel')); }
  return dlg;
}

function fieldsHtml(f, { idPrefix = 'pe', isNew = false, events = false } = {}) {
  const id = (k) => `${idPrefix}-${k}`;
  const text = (k, label, extra = {}) => html`<label class="pe-field${extra.wide ? ' wide' : ''}" for="${id(k)}"><span>${label}</span>
    <input id="${id(k)}" name="${k}" value="${f[k] || ''}" autocomplete="off" ${extra.hint ? html`aria-describedby="${id(k)}-hint"` : ''} ${extra.placeholder ? html`placeholder="${extra.placeholder}"` : ''}>
    ${extra.hint ? html`<small id="${id(k)}-hint" class="muted">${extra.hint}</small>` : ''}</label>`;
  return html`<div class="pe-grid">
    ${text('given', t('Given names'))}
    ${text('surname', t('Surname (at birth)'))}
    ${text('marriedSurname', t('Married surname'))}
    ${text('nickname', t('Nickname'))}
    <fieldset class="pe-field pe-sex wide"><legend>${t('Sex')}</legend>
      ${[['M', t('Male')], ['F', t('Female')], ['U', t('Unknown')]].map(([v, l]) => html`<label><input type="radio" name="sex" value="${v}" ${f.sex === v ? 'checked' : ''}> ${l}</label>`)}
    </fieldset>
    ${text('birthDate', t('Born'), { hint: t(DATE_HINT) })}
    ${text('birthPlace', t('Birth place'))}
    ${text('deathDate', t('Died'), { hint: t(DATE_HINT) })}
    ${text('deathPlace', t('Death place'))}
    <label class="pe-check wide"><input type="checkbox" name="deceased" ${f.deceased ? 'checked' : ''}> ${t('Has died (also when the date is not known)')}</label>
    ${events ? '' : text('occupation', t('Occupation'), { wide: true, hint: isNew ? t('Added to the life events.') : t('The latest occupation in the life events: change it here, or empty it to take it out.') })}
    <label class="pe-field wide" for="${id('about')}"><span>${t('About')}</span>
      <textarea id="${id('about')}" name="about" rows="5">${f.about || ''}</textarea></label>
    ${isNew ? '' : html`<label class="pe-field wide" for="${id('story')}"><span>${t('Life story')}</span>
      <textarea id="${id('story')}" name="story" rows="${f.story ? 12 : 4}" maxlength="20000" aria-describedby="${id('story')}-hint">${f.story || ''}</textarea>
      <small id="${id('story')}-hint" class="muted">${t('Their life as a story, in paragraphs. An id in square brackets, such as [smith-1880-f2], shows as a small number that leads to that finding.')}</small></label>`}
  </div>`;
}

function readFields(form) {
  const fd = new FormData(form);
  const out = {};
  // only the fields the form has (the edit form has no occupation field: occupations are life events)
  for (const k of ['given', 'surname', 'marriedSurname', 'nickname', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'occupation', 'about', 'story']) if (fd.has(k)) out[k] = String(fd.get(k) ?? '');
  out.sex = String(fd.get('sex') || 'U');
  out.deceased = fd.get('deceased') === 'on';
  if ((out.deathDate || '').trim() || (out.deathPlace || '').trim()) out.deceased = true;
  return out;
}

const errorHtml = (e) => html`<p class="dt-bad">${e.message}</p>${e.data?.errors?.length ? html`<ul class="dt-bad small">${e.data.errors.map((x) => html`<li>${x}</li>`)}</ul>` : ''}`;

/** After a change: load the tree again when the site shows the database, else say when it will show. */
async function done(dlg, close, hash, msg) {
  if (isLive()) { close(); await reloadTree(hash); say(msg); return; }
  dlg.querySelector('.pe-out').innerHTML = String(html`<p>${th('{message} It shows on the site after the next {command}.', { message: msg, command: html`<code>familykeeper build</code>` })}</p>`);
  dlg.querySelector('.pe-actions').innerHTML = String(html`<button type="button" class="btn btn-primary pe-ok">${t('Close')}</button>`);
  dlg.querySelector('.pe-ok').addEventListener('click', close);
}

/** Disable the form while a change is sent. Read its fields first: FormData skips disabled fields. */
export function busy(form, on) { form.querySelectorAll('button, input, textarea, select').forEach((el) => { el.disabled = on; }); }

// ---------- life events, marriages and sources in the edit form ----------

const sourceRow = (x = {}, { nested = false } = {}) => html`<li class="pe-src" ${x.i != null ? html`data-i="${x.i}"` : ''}>
  <input name="src-title" value="${x.title || ''}" placeholder="${t('Source (e.g. church book of St Mary\'s)')}" aria-label="${t('Source')}">
  <input name="src-page" value="${x.page || ''}" placeholder="${t('Page, entry, details')}" aria-label="${t('Page or details')}">
  <input name="src-url" value="${x.url || ''}" placeholder="${t('https://… (optional)')}" aria-label="${t('Web address')}" inputmode="url">
  <button type="button" class="btn btn-small btn-quiet pe-src-rm" aria-label="${t('Remove this source')}">${t('Remove')}</button>
  ${!nested && (x.date || x.text) ? html`<small class="muted wide">${[x.date, x.text].filter(Boolean).join(' · ')}</small>` : ''}</li>`;

function eventRow(e = {}, types = []) {
  const has = e.note || (e.sources || []).length;
  return html`<li class="pe-ev" ${e.i != null ? html`data-i="${e.i}"` : ''}>
    <div class="pe-ev-grid">
      <label><span class="sr-only">${t('Kind')}</span><select name="ev-type">${types.map(([k, l]) => html`<option value="${k}" ${k === (e.type || 'residence') ? 'selected' : ''}>${TYPE_LABEL[k] ? t(TYPE_LABEL[k]) : l}</option>`)}${e.type && !types.some(([k]) => k === e.type) ? html`<option value="${e.type}" selected>${e.type}</option>` : ''}</select></label>
      <input name="ev-date" value="${e.date || ''}" placeholder="${t('Date')}" aria-label="${t('Date')}" title="${t(DATE_HINT)}">
      <input name="ev-place" value="${e.shownPlace || e.place || ''}" data-stored="${e.place || ''}" data-shown="${e.shownPlace || e.place || ''}" placeholder="${t('Place')}" aria-label="${t('Place')}">
      <input name="ev-value" value="${e.value || ''}" placeholder="${t('What (a job, a school …)')}" aria-label="${t('Description')}">
      <input name="ev-subtype" value="${e.subtype || ''}" placeholder="${t('Which event')}" aria-label="${t('Which event')}" ${e.type === 'event' ? '' : 'hidden'}>
      <button type="button" class="btn btn-small btn-quiet pe-ev-rm" aria-label="${t('Remove this event')}">${t('Remove')}</button>
    </div>
    <details class="pe-ev-more" ${has ? 'open' : ''}><summary>${t('Note and sources')}${has ? html` <span class="muted">(${[(e.sources || []).length ? tn(e.sources.length, '{n} source', '{n} sources') : null, e.note ? t('note') : null].filter(Boolean).join(', ')})</span>` : ''}</summary>
      <textarea name="ev-note" rows="2" placeholder="${t('A note')}" aria-label="${t('Note')}">${e.note || ''}</textarea>
      <ol class="pe-ev-sources">${(e.sources || []).map((x) => sourceRow(x, { nested: true }))}</ol>
      <button type="button" class="btn btn-small pe-ev-src-add">${t('Add a source')}</button>
    </details></li>`;
}

function familyRow(fam) {
  const ev = (k, label, place = true) => html`<label class="pe-field"><span>${label}</span><input name="fam-${k}-date" data-family="${fam.id}" data-place="${fam.events[k]?.place || ''}" value="${fam.events[k]?.date || ''}" placeholder="${t('Date')}" title="${t(DATE_HINT)}"></label>
    ${place ? html`<label class="pe-field"><span>${t('{event}: place', { event: label })}</span><input name="fam-${k}-place" data-family="${fam.id}" value="${fam.events[k]?.place || ''}" placeholder="${t('Place')}"></label>` : ''}`;
  // known to have happened, but not when: an empty date field would hide it, and nothing could take it away
  const undated = (k, label) => fam.events[k]?.there && !fam.events[k].date
    ? html`<label class="pe-check wide"><input type="checkbox" name="fam-${k}-there" checked> ${label}</label>` : '';
  return html`<div class="pe-fam" data-family="${fam.id}"><h4>${fam.partner ? t('With {name}', { name: fam.partner }) : t('With a partner not in the tree')}</h4>
    <div class="pe-grid">${ev('marriage', t('Married'))}${ev('engagement', t('Engaged'), false)}${ev('divorce', t('Divorced'), false)}
      ${undated('engagement', t('Were engaged (date not known)'))}${undated('divorce', t('Were divorced (date not known)'))}</div></div>`;
}

function readEvents(form) {
  return [...form.querySelectorAll('.pe-evlist > .pe-ev')].map((li) => {
    const v = (n) => li.querySelector(`[name=${n}]`)?.value ?? '';
    const placeEl = li.querySelector('[name=ev-place]');
    // a place stored in capitals and left as shown goes back as stored
    const place = placeEl.value.trim() === placeEl.dataset.shown && placeEl.dataset.stored ? placeEl.dataset.stored : placeEl.value;
    return { ...(li.dataset.i != null ? { i: Number(li.dataset.i) } : {}), type: v('ev-type'), date: v('ev-date'), place, value: v('ev-value'),
      subtype: v('ev-type') === 'event' ? v('ev-subtype') : '', note: v('ev-note'), sources: readSourceList(li.querySelector('.pe-ev-sources')) };
  });
}
const readSourceList = (ol) => [...(ol?.children || [])].map((li) => ({ ...(li.dataset.i != null ? { i: Number(li.dataset.i) } : {}),
  title: li.querySelector('[name=src-title]').value, page: li.querySelector('[name=src-page]').value, url: li.querySelector('[name=src-url]').value }))
  .filter((x) => x.i != null || x.title.trim() || x.page.trim() || x.url.trim());
const readSources = (form) => readSourceList(form.querySelector('.pe-srclist'));
function readFamilies(form) {
  const out = {};
  for (const div of form.querySelectorAll('.pe-fam')) {
    const v = (n) => div.querySelector(`[name=${n}]`)?.value ?? '';
    // the form has no field for the place of these two: it goes back with the date. Unticked, the empty event is taken away
    const dated = (k) => {
      const el = div.querySelector(`[name=fam-${k}-date]`), tick = div.querySelector(`[name=fam-${k}-there]`);
      return { date: el?.value ?? '', place: el?.value.trim() ? el.dataset.place || '' : '', ...(tick ? { there: tick.checked } : {}) };
    };
    out[div.dataset.family] = { marriage: { date: v('fam-marriage-date'), place: v('fam-marriage-place') }, engagement: dated('engagement'), divorce: dated('divorce') };
  }
  return out;
}

/** Add and remove rows in the lists of events and sources. */
function bindLists(form, info) {
  const evList = form.querySelector('.pe-evlist'), srcList = form.querySelector('.pe-srclist');
  form.querySelector('.pe-ev-add').addEventListener('click', () => {
    evList.insertAdjacentHTML('beforeend', String(eventRow({}, info.eventTypes)));
    evList.lastElementChild.querySelector('select').focus();
  });
  form.querySelector('.pe-src-add').addEventListener('click', () => {
    srcList.insertAdjacentHTML('beforeend', String(sourceRow()));
    srcList.lastElementChild.querySelector('input').focus();
  });
  form.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('.pe-ev-rm')) { const li = t.closest('.pe-ev'); (li.nextElementSibling?.querySelector('select') || form.querySelector('.pe-ev-add')).focus(); li.remove(); }
    else if (t.closest('.pe-src-rm')) { t.closest('.pe-src').remove(); }
    else if (t.closest('.pe-ev-src-add')) {
      const ol = t.closest('.pe-ev').querySelector('.pe-ev-sources');
      ol.insertAdjacentHTML('beforeend', String(sourceRow({}, { nested: true })));
      ol.lastElementChild.querySelector('input').focus();
    }
  });
  form.addEventListener('change', (e) => {
    if (e.target.name === 'ev-type') e.target.closest('.pe-ev').querySelector('[name=ev-subtype]').hidden = e.target.value !== 'event';
  });
}

// ---------- edit ----------

const entryUrl = (p, q) => `/api/people/${encodeURIComponent(p.id)}/entry?${new URLSearchParams(q)}`;

/** One entry of the life events: where it comes from, with a way to correct it and to take it away. */
export async function openEntry(p, q, label, opener) {
  let o;
  const gone = (err) => ([404, 409].includes(err.status) ? new Error(t('This entry is not there any more, or it was changed meanwhile. Open the page again.')) : err);
  try { o = await api(entryUrl(p, q)); } catch (err) { alert(gone(err).message); return; }
  const at = (x) => ({ name: x.byName ? whoDid(x.byName) : t('someone'), when: dayAndTime(x.at) });
  modal(label, html`<div class="pe-entry">
      ${q.family ? html`<p>${o.partner ? t('With {name}.', { name: o.partner }) : t('With a partner who is not in the tree.')}${o.children.length ? html` ${t('Their children: {names}.', { names: o.children.join(', ') })}` : ''}</p>` : ''}
      <h3>${t('Where it comes from')}</h3>
      <p>${o.from === 'site' ? t('Added on the site by {name}, {when}.', at(o))
    : D.primaryLabel() ? t('It came with the family tree from {source}, and was not written on the site.', { source: D.primaryLabel() }) : t('It came with the imported family tree, and was not written on the site.')}
        ${o.changed ? t('Last changed on the site by {name}, {when}.', at(o.changed)) : ''}</p>
      ${o.sources.length ? html`<ul>${o.sources.map((x) => html`<li>${x.url ? html`<a href="${x.url}" target="_blank" rel="noopener noreferrer">${x.title || x.url}</a>` : x.title}${x.page ? `, ${x.page}` : ''}</li>`)}</ul>`
    : html`<p>${t('No source is given for it.')}</p>`}
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="button" class="btn btn-primary" data-correct>${t('Correct it')}</button>
        <button type="button" class="btn" data-away>${t('Take it away')}</button><button type="button" class="btn btn-quiet pe-cancel">${t('Cancel')}</button></div>
      <p class="muted small">${t('Taken away by mistake? It can be undone under Your changes, in the menu with your name.')}</p></div>`, opener, (dlg, close) => {
    dlg.querySelector('[data-correct]').addEventListener('click', () => { close(); openEditPerson(p, opener, { entry: q }); });
    dlg.querySelector('[data-away]').addEventListener('click', async () => {
      const box = dlg.querySelector('.pe-entry');
      busy(box, true);
      try { await api(entryUrl(p, q), { method: 'DELETE' }); await done(dlg, close, null, t('Taken away.')); }
      catch (err) { dlg.querySelector('.pe-out').innerHTML = String(errorHtml(gone(err))); busy(box, false); }
    });
  });
}

/** In the edit form: go to the fields of one entry. */
function goTo(form, info, q) {
  const same = (a, b) => String(a || '').trim() === String(b || '').trim();
  const i = q.family ? null : info.events.find((e) => e.type === q.type && same(e.place, q.place) && same(e.value, q.value))?.i;
  const el = q.family ? [...form.querySelectorAll(`[name="fam-${q.type}-date"]`)].find((x) => x.dataset.family === q.family) : form.querySelector(`.pe-evlist > [data-i="${i}"] [name=ev-date]`);
  if (!el) return false;
  el.scrollIntoView({ block: 'center' }); el.focus();
  return true;
}

/** addEvent: only one new life event to fill in, for the "Add" of the card with the life events. entry: the one to go to. */
export async function openEditPerson(p, opener, { addEvent = false, entry = null } = {}) {
  const info = await api(`/api/people/${encodeURIComponent(p.id)}`);
  const f = info.fields;
  // places stored in capitals (as some imports have them) are shown as the page shows them; left
  // as shown, they are sent back as stored, so opening and saving the form changes nothing
  const shown = { ...f };
  for (const k of ['birthPlace', 'deathPlace']) if (typeof f[k] === 'string' && /\p{Lu}{2}/u.test(f[k]) && f[k] === f[k].toUpperCase()) shown[k] = tidy(f[k]);
  for (const e of info.events || []) if (/\p{Lu}{2}/u.test(e.place) && e.place === e.place.toUpperCase()) { e.shownPlace = tidy(e.place); }
  modal(addEvent ? t('Add a life event') : t('Edit {name}', { name: D.displayName(p) }), html`<form class="pe-form${addEvent ? ' pe-one' : ''}" novalidate>
      ${fieldsHtml(shown, { events: true })}
      ${info.parentFamilies?.length ? html`<fieldset class="pe-block pe-parents"><legend>${t('Parents')}</legend>
        ${info.parentFamilies.map((pf) => html`<label class="pe-field pe-parentkind"><span>${andList(pf.parents) || t('Parents not named')}</span>
          <select name="parentkind" data-family="${pf.id}">${KINDS.map(([v, l]) => html`<option value="${v}" ${v === pf.kind ? 'selected' : ''}>${t(l)}</option>`)}</select></label>`)}
        ${info.parentFamilies.length > 1 ? html`<p class="muted small">${t('The tree follows the parents by birth; on the tree you can switch.')}</p>` : ''}</fieldset>` : ''}
      <fieldset class="pe-block pe-events"><legend>${t('Life events')}</legend>
        <p class="muted small">${th('Baptism, confirmation, schooling, work, homes, emigration, burial … (birth and death are above). Give a date, a place or a few words; add where it comes from under {notes}.', { notes: html`<em>${t('Note and sources')}</em>` })}</p>
        <ol class="pe-evlist">${(info.events || []).map((e) => eventRow(e, info.eventTypes))}</ol>
        <p><button type="button" class="btn btn-small pe-ev-add">${t('Add a life event')}</button></p>
      </fieldset>
      ${info.families?.length ? html`<fieldset class="pe-block pe-fams"><legend>${t('Marriages')}</legend>
        ${info.families.map((fam) => familyRow(fam))}</fieldset>` : ''}
      <fieldset class="pe-block pe-sources"><legend>${t('Sources')}</legend>
        <p class="muted small">${t('Where what is known about {name} comes from: a church book, a census, a letter, a web page.', { name: D.givenName(p) || t('this person') })}</p>
        <ol class="pe-srclist">${(info.sources || []).map((x) => sourceRow(x))}</ol>
        <p><button type="button" class="btn btn-small pe-src-add">${t('Add a source')}</button></p>
      </fieldset>
      ${info.links.length ? html`<fieldset class="pe-links"><legend>${t('Family links')}</legend>
        <p class="muted small">${t('A link that is wrong can be taken out here; the people themselves stay in the tree.')}</p>
        <ul>${info.links.map((l) => html`<li><span>${linkLabel(l)}</span>
          <button type="button" class="btn btn-small btn-quiet pe-unlink" data-family="${l.family}" data-role="${l.role}" aria-label="${t('Take out the link: {link}', { link: linkLabel(l) })}">${t('Take out')}</button></li>`)}</ul>
      </fieldset>` : ''}
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions">
        <button type="submit" class="btn btn-primary">${t('Save')}</button>
        <button type="button" class="btn pe-cancel">${t('Cancel')}</button>
        <span class="pe-spacer"></span>
        ${info.canDelete ? html`<button type="button" class="btn btn-quiet dt-bad pe-delete">${t('Remove person')}</button>` : ''}
      </div>
      ${info.edited ? html`<p class="muted small">${t('Last changed on the site by {name}, {when}.', { name: whoDid(info.edited.by) || t('someone'), when: dayAndTime(info.edited.at) })}</p>` : ''}
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    bindLists(form, info);
    if (addEvent) form.querySelector('.pe-ev-add').click(); else if (!entry || !goTo(form, info, entry)) form.querySelector('[name=given]').focus();
    // what the form showed, to send only what was changed
    const readKinds = () => Object.fromEntries([...form.querySelectorAll('[name=parentkind]')].map((x) => [x.dataset.family, x.value]));
    const start = { fields: readFields(form), events: JSON.stringify(readEvents(form, info)), sources: JSON.stringify(readSources(form)), families: readFamilies(form), kinds: JSON.stringify(readKinds()) };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      // before the form is disabled: disabled fields are not read. Only what was changed is sent, with what it was, so two
      // people can change different things about somebody, and the server notices when it is the same thing
      const now = readFields(form), fields = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== start.fields[k]));
      const body = { fields, fieldsBase: Object.fromEntries(Object.keys(fields).map((k) => [k, f[k]])) };
      const events = readEvents(form, info), sources = readSources(form), families = readFamilies(form);
      if (JSON.stringify(events) !== start.events) Object.assign(body, { events, eventsBase: info.eventsBase });
      if (JSON.stringify(sources) !== start.sources) Object.assign(body, { sources, sourcesBase: info.sourcesBase });
      if (JSON.stringify(readKinds()) !== start.kinds) Object.assign(body, { parentKinds: readKinds(), parentKindsBase: JSON.parse(start.kinds) });
      const famChanges = {};
      for (const [fid, evs] of Object.entries(families)) for (const [k, v] of Object.entries(evs)) {
        if (JSON.stringify(v) !== JSON.stringify(start.families[fid]?.[k])) (famChanges[fid] ||= {})[k] = v;
      }
      if (Object.keys(famChanges).length) Object.assign(body, { families: famChanges, familiesBase: Object.fromEntries(info.families.map((x) => [x.id, x.events])) });
      busy(form, true); out.innerHTML = '';
      try {
        const r = await api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'PUT', body });
        if (r.unchanged) { close(); return; }
        await done(dlg, close, null, t('Saved.'));
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
    dlg.querySelectorAll('.pe-unlink').forEach((b) => b.addEventListener('click', async () => {
      const label = b.closest('li').querySelector('span').textContent;
      if (!confirm(t('Take out the link "{link}" for {name}? Nobody is removed from the tree; a family left with only one person goes. The change log keeps a record.', { link: label, name: D.displayName(p) }))) return;
      busy(form, true);
      try { await api(`/api/people/${encodeURIComponent(p.id)}/links/${encodeURIComponent(b.dataset.family)}/${b.dataset.role}`, { method: 'DELETE' }); await done(dlg, close, null, t('Link taken out.')); }
      catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    }));
    dlg.querySelector('.pe-delete')?.addEventListener('click', async () => {
      if (!confirm(t('Remove {name} from the tree? Their family links go too, and a family left with only one person. The change log keeps a record of everything removed.', { name: D.displayName(p) }))) return;
      busy(form, true);
      const go = D.allParents(p)[0] || D.spouseFamilies(p).map((fam) => D.spouseIn(fam, p)).find(Boolean) || D.siblings(p).full[0];
      try { await api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); await done(dlg, close, go ? `#/person/${encodeURIComponent(go.id)}` : '#/', t('Removed.')); }
      catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

// ---------- add a relative ----------

/** The first person of an empty tree: a person with no relatives yet. */
export function openAddFirstPerson(opener) {
  modal(t('Add the first person'), html`<form class="pe-form" novalidate>
      <p class="muted">${t('Start with yourself, or with the person the family history is about. Relatives are added from their page.')}</p>
      <div class="pe-new">${fieldsHtml({ sex: 'F', surname: '' }, { idPrefix: 'pn', isNew: true })}</div>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">${t('Add')}</button><button type="button" class="btn pe-cancel">${t('Cancel')}</button></div>
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    form.querySelector('#pn-given')?.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      out.innerHTML = '';
      const fields = readFields(form);   // before busy(): disabled fields are not read
      busy(form, true);
      try {
        const r = await api('/api/people', { method: 'POST', body: { fields } });
        await done(dlg, close, `#/person/${encodeURIComponent(r.id)}`, t('Added. Add their relatives from here.'));
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

/** rel: which relative (RELATIONS); with finding (its id) and fields, somebody a research finding names, to fill in the form with. */
export function openAddRelative(p, opener, { rel: wanted = null, finding = null, fields = null } = {}) {
  const from = finding ? { finding, rel: wanted, fields } : null;
  const spouseFams = D.spouseFamilies(p);
  const parentFams = (p.childOf || []).map((id) => D.family(id)).filter(Boolean);
  const famLabel = (fam) => { const sp = D.spouseIn(fam, p); return sp ? t('with {name}', { name: D.displayName(sp) }) : t('with no other parent recorded'); };
  const soloFams = spouseFams.filter((fam) => !D.spouseIn(fam, p) && (fam.children || []).length);
  const childrenLabel = (fam) => (fam.children || []).map((c) => D.person(c)).filter(Boolean).map(D.displayName).join(', ');
  const parentsLabel = (fam) => andList([D.person(fam.husband), D.person(fam.wife)].filter(Boolean).map(D.displayName)) || t('unknown parents');
  const name = D.displayName(p);
  // a father or mother already in the tree is not offered again; the first open relation is picked
  const { father, mother } = D.parents(p);
  const taken = { father: father && D.displayName(father), mother: mother && D.displayName(mother), parent: father && mother ? 'both' : null };
  const first = RELATIONS.find(([v]) => !taken[v] && (!wanted || v === wanted))?.[0] || RELATIONS.find(([v]) => !taken[v])?.[0];
  modal(t('Add a relative of {name}', { name }), html`<form class="pe-form" novalidate>
      ${from ? html`<p class="muted">${t('Filled in from the record. Check it, and add what is missing.')}</p>${from.rel !== first ? html`<p class="dt-bad">${t('{name} has a parent like this in the tree already. Look at them first: it may be the same person.', { name })}</p>` : ''}` : ''}
      <div class="pe-grid">
        <label class="pe-field" for="pe-rel"><span>${t('The new person is {name}\'s', { name })}</span>
          <select id="pe-rel" name="rel">${RELATIONS.map(([v, l]) => html`<option value="${v}" ${taken[v] ? 'disabled' : ''} ${v === first ? 'selected' : ''}>${!taken[v] ? t(l) : v === 'parent' ? t('{relation} (both are in the tree)', { relation: t(l) }) : t('{relation} ({name} is in the tree)', { relation: t(l), name: taken[v] })}</option>`)}</select></label>
        <label class="pe-field pe-kind" for="pe-kindsel" hidden><span class="pe-kind-label">${t('Kind')}</span>
          <select id="pe-kindsel" name="kind">${KINDS.map(([v, l]) => html`<option value="${v}">${t(l)}</option>`)}</select></label>
        <label class="pe-field pe-family" for="pe-fam" hidden><span class="pe-fam-label">${t('In which family')}</span><select id="pe-fam" name="family"></select></label>
        <fieldset class="pe-field pe-mode wide"><legend>${t('Who')}</legend>
          <label><input type="radio" name="mode" value="new" checked> ${t('Someone new')}</label>
          <label><input type="radio" name="mode" value="existing"> ${t('Someone already in the tree')}</label>
        </fieldset>
        <div class="pe-existing wide" hidden>
          <label class="pe-field" for="pe-find"><span>${t('Find them')}</span>
            <input id="pe-find" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="pe-found" placeholder="${t('Type a name')}"></label>
          <ul id="pe-found" class="pe-found" role="listbox" aria-label="${t('Matching people')}"></ul>
          <p class="pe-picked muted small" aria-live="polite"></p>
        </div>
      </div>
      <div class="pe-new">${fieldsHtml({ sex: 'M', surname: '', ...from?.fields }, { idPrefix: 'pn', isNew: true })}</div>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">${t('Add')}</button><button type="button" class="btn pe-cancel">${t('Cancel')}</button></div>
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    const rel = form.querySelector('[name=rel]');
    const famWrap = form.querySelector('.pe-family'), famSel = form.querySelector('[name=family]');
    const kindWrap = form.querySelector('.pe-kind'), kindSel = form.querySelector('[name=kind]');
    const newBox = form.querySelector('.pe-new'), oldBox = form.querySelector('.pe-existing');
    const find = form.querySelector('#pe-find'), found = form.querySelector('#pe-found'), picked = form.querySelector('.pe-picked');
    let existing = null;
    if (from) form.querySelector('#pn-surname').dataset.touched = '1';   // the record's surname, not the family's

    const relation = () => RELATIONS.find((r) => r[0] === rel.value);
    function update() {
      const [, , as, sex] = relation();
      // adopted, step or foster: for a parent, a set of parents beside the ones in the tree
      kindWrap.hidden = !['parent', 'child'].includes(as);
      form.querySelector('.pe-kind-label').textContent = as === 'parent' ? t('Kind of parent') : t('Kind of child');
      const other = !kindWrap.hidden && kindSel.value !== 'birth';
      rel.querySelectorAll('option').forEach((o) => { o.disabled = Boolean(taken[o.value]) && !(other && ['father', 'mother', 'parent'].includes(o.value)); });
      // which family: for a child, the other parent; for a parent or sibling, which parents
      let opts = [];
      if (as === 'child' && spouseFams.length) {
        opts = [...spouseFams.map((fam) => [fam.id, famLabel(fam)]), ['', t('with someone not in the tree')]];
        form.querySelector('.pe-fam-label').textContent = t('Other parent');
      } else if ((as === 'parent' || as === 'sibling') && parentFams.length > 1) {
        opts = parentFams.map((fam) => [fam.id, t('child of {name}', { name: parentsLabel(fam) })]);
        form.querySelector('.pe-fam-label').textContent = t('In which family');
      } else if (as === 'partner' && soloFams.length) {
        // children with no other parent recorded: is the partner their other parent, or a later partner?
        opts = [...soloFams.map((fam) => [fam.id, t('yes, the other parent of {children}', { children: childrenLabel(fam) })]), ['new', t('no, a partner in a family of their own')]];
        form.querySelector('.pe-fam-label').textContent = t('Parent of the children?');
      }
      if (as === 'parent' && other) opts = [];   // other parents: a family of their own
      famSel.innerHTML = String(html`${opts.map(([v, l]) => html`<option value="${v}">${l}</option>`)}`);
      famWrap.hidden = !opts.length;
      if (sex) form.querySelector(`[name=sex][value=${sex}]`).checked = true;
      // a child or sibling usually has the family's surname
      const sn = form.querySelector('#pn-surname');
      if (!sn.dataset.touched) sn.value = as === 'child' && p.sex === 'M' ? D.surname(p) : as === 'sibling' ? D.surname(p) : '';
      if (as === 'sibling' && !parentFams.length) out.innerHTML = String(html`<p class="muted">${t('{name} has no parents in the tree yet. Add a parent first; siblings are added as their children.', { name })}</p>`);
      else out.innerHTML = '';
    }
    form.querySelector('#pn-surname').addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
    rel.addEventListener('change', update);
    kindSel.addEventListener('change', update);
    form.querySelectorAll('[name=mode]').forEach((r) => r.addEventListener('change', () => {
      const ex = form.querySelector('[name=mode]:checked').value === 'existing';
      newBox.hidden = ex; oldBox.hidden = !ex;
      (ex ? find : form.querySelector('#pn-given')).focus();
    }));
    const search = debounce(() => {
      const q = find.value.trim();
      const res = q ? D.search(q, 8).filter((x) => x.id !== p.id) : [];
      found.innerHTML = String(html`${res.map((x) => html`<li role="option" tabindex="-1" data-id="${x.id}" aria-selected="${existing === x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
      find.setAttribute('aria-expanded', String(Boolean(res.length)));
    }, 80);
    find.addEventListener('input', search);
    find.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); found.querySelector('li')?.focus(); } });
    found.addEventListener('keydown', (e) => {
      const li = e.target.closest('li');
      if (!li) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); (li.nextElementSibling || li).focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (li.previousElementSibling || find).focus(); }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); }
    });
    found.addEventListener('click', (e) => {
      const li = e.target.closest('li[data-id]');
      if (!li) return;
      existing = li.dataset.id;
      found.querySelectorAll('li').forEach((x) => x.setAttribute('aria-selected', String(x === li)));
      picked.textContent = t('Picked: {name} {years}', { name: D.displayName(D.person(existing)), years: D.lifeYears(D.person(existing)) });
    });
    update();
    rel.focus();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      out.innerHTML = '';
      const [, label, as] = relation();
      const kind = kindWrap.hidden ? 'birth' : kindSel.value;
      const relationBody = { to: p.id, as, ...(famWrap.hidden || !famSel.value ? {} : { family: famSel.value }), ...(kind !== 'birth' ? { kind } : {}),
        ...(as === 'parent' && kind !== 'birth' ? { family: 'new' } : {}) };
      const mode = form.querySelector('[name=mode]:checked').value;
      if (mode === 'existing' && !existing) { out.innerHTML = String(html`<p class="dt-bad">${t('Find and pick the person first.')}</p>`); return; }
      const body = { ...(mode === 'existing' ? { existing } : { fields: readFields(form) }), relation: relationBody, ...(from ? { finding: from.finding } : {}) };
      busy(form, true);
      try {
        const r = await api('/api/people', { method: 'POST', body });
        await done(dlg, close, `#/person/${encodeURIComponent(mode === 'existing' ? p.id : r.id)}`, t('Added as {relation}.', { relation: t(label).toLowerCase() }));
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

// ---------- history ----------

const FIELD = { given: N_('given names'), surname: N_('surname'), marriedSurname: N_('married surname'), nickname: N_('nickname'), sex: N_('sex'), birthDate: N_('birth date'),
  birthPlace: N_('birth place'), deathDate: N_('death date'), deathPlace: N_('death place'), deceased: N_('has died'), occupation: N_('occupation'), about: N_('about'), story: N_('life story'),
  marriage: N_('marriage'), engagement: N_('engagement'), divorce: N_('divorce') };
const show = (v, k = '') => (k.endsWith('Date') && v ? dateText(v) : v === true ? t('yes') : v === false ? t('no') : v === '' || v == null ? t('(empty)') : String(v).length > 80 ? `${String(v).slice(0, 80)}…` : String(v));

/**
 * One audit row about a person, as a short line (also used by Admin → Change log). forId: the person whose
 * history this is, when the row is about a relative added or linked to them, or a family of theirs.
 */
export function personChange(r, forId = null) {
  const d = r.detail || {};
  const changes = Array.isArray(d.changes)
    // life events and sources: a list of { from, to } lines (added, removed or changed)
    ? d.changes.map((c) => html`<li>${c.parents ? html`${t('child of {name}', { name: c.parents })}: ` : ''}${c.from && c.to ? html`${c.from} → <strong>${c.to}</strong>` : c.to ? th('added {what}', { what: html`<strong>${c.to}</strong>` }) : t('removed {what}', { what: c.from })}</li>`)
    : Object.entries(d.changes || d.fields || {}).map(([k, c]) => html`<li>${FIELD[k] ? t(FIELD[k]) : k}: ${r.action === 'person.add' ? show(c.to, k) : r.action === 'family.update' && !c.from && !c.to ? t('without a date') : html`${show(c.from, k)} → <strong>${show(c.to, k)}</strong>`}</li>`);
  const relative = forId && r.entity === 'person' && r.entity_id !== forId;
  const title = d.title || t('a file');
  const media = (s) => (d.names?.length > 1 ? `${s} ${t('(with {n} more)', { n: d.names.length - 1 })}` : s);
  const what = d.restored ? t('put back in the tree')
    : r.action === 'family.update' ? t('changed the family of {names}', { names: andList(d.names || []) || t('this person') })
    : relative && r.action === 'person.add' ? t('added {name} as {relation}', { name: d.name || t('someone'), relation: asText(d.relation?.as) })
    : relative && r.action === 'person.link' ? t('linked {name} as {relation}', { name: d.name || t('someone'), relation: asText(d.relation?.as) })
    : {
      'person.add': d.linked ? t('added as {relation}', { relation: linkedText(d.linked) }) : t('added'),
      'person.link': t('linked as {relation}', { relation: d.linked ? linkedText(d.linked) : t('a relative') }),
      'person.update': t('changed'),
      'person.events': t('changed the life events'),
      'person.parents': t('changed how they are a child of their families'),
      'media.add': media(d.restored ? t('put back “{title}”', { title }) : t('added “{title}”', { title })),
      'media.update': t('changed “{title}”', { title }),
      'media.delete': t('removed “{title}”', { title }),
      'person.sources': t('changed the sources'),
      'person.delete': t('removed from the tree'),
      'person.merge': d.merged ? t('merged with a second record of them ({name}, {id})', { name: d.merged.name, id: d.merged.id }) : t('merged with a second record of them'),
      'person.unmerge': d.merged ? t('separated again from {name} ({id})', { name: d.merged.name, id: d.merged.id }) : t('separated again from a merged record'),
      'person.unlink': d.unlinked ? t('taken out of a family (was {link})', { link: linkedText(d.unlinked) }) : t('taken out of a family'),
    }[r.action] || r.action;
  return { what, changes: changes.length ? html`<ul class="pe-changes">${changes}</ul>` : '', why: d.why ? html`<p class="muted small">${t('Why: {why}', { why: d.why })}</p>` : '' };
}

/** "Undo" for a logged change that can be undone, or a note that it was (with the server's answer from /api/…/history or /api/admin/log). */
export function undoHtml(r) {
  return html`${r.detail?.reverts ? html` <span class="muted small">${t('(undid change #{n})', { n: r.detail.reverts })}</span>` : ''}${r.undoneBy ? html` <span class="badge">${t('undone')}</span>` : ''}${r.canUndo ? html` <button type="button" class="btn btn-small btn-quiet" data-undo="${r.id}">${t('Undo')}</button>` : ''}`;
}

/**
 * Undo buttons in `root`: ask, undo the change (POST /api/revert/<id>), then after(result). A refusal
 * (changed again since, already undone) is shown beside the button.
 */
export function bindUndo(root, after) {
  root.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(t('Undo this change? It is put back as it was before, as a new change in the log.'))) return;
    b.disabled = true;
    try {
      const r = await api(`/api/revert/${b.dataset.undo}`, { method: 'POST' });
      await after(r);
    } catch (err) {
      b.disabled = false;
      b.insertAdjacentHTML('afterend', String(html` <span class="dt-bad small">${err.message}</span>`));
    }
  }));
}

export async function openHistory(p, opener) {
  const { history } = await api(`/api/people/${encodeURIComponent(p.id)}/history`);
  modal(t('Changes to {name}', { name: D.displayName(p) }), html`${history.length ? html`<ol class="pe-history">${history.map((r) => {
    const c = personChange(r, p.id);
    return html`<li><div><strong>${whoDid(r.actorName)}</strong> ${c.what} <span class="muted small">${dayAndTime(r.at)}</span>${undoHtml(r)}</div>${c.changes}${c.why}</li>`;
  })}</ol>` : html`<p class="muted">${t('No changes made on the site yet.')}</p>`}
    ${isAdmin() ? html`<p class="small"><a href="#/admin/log?person=${encodeURIComponent(p.id)}">${t('Open in the change log')}</a></p>` : ''}`, opener, (dlg, close) => {
    bindUndo(dlg, async () => {
      close();
      if (isLive()) await reloadTree();
      const again = D.person(p.id);
      if (again) openHistory(again, opener); else location.hash = '#/';
    });
  });
}

// ---------- photos, films and documents (server/media-api.mjs) ----------

const ACCEPT = '.jpg,.jpeg,.png,.gif,.webp,.mp4,.m4v,.mov,.webm,.ogv,.mp3,.m4a,.wav,.ogg,.pdf,.txt';
const sizeText = (n) => (n > 1048576 ? `${(n / 1048576).toLocaleString(dateLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const myActor = () => `user:${whoAmI().userId}`;

/** A list of people (chips) with a search to add more. Returns { get() } with their ids. */
export function peoplePicker(root, ids, label) {
  let list = [...new Set(ids)];
  root.innerHTML = String(html`<div class="pe-field"><span>${label}</span><ul class="pp-chips"></ul>
    <input type="search" class="pp-find" autocomplete="off" placeholder="${t('Add someone: type a name')}" aria-label="${t('Add a person')}">
    <ul class="pe-found pp-found" role="listbox" aria-label="${t('Matching people')}"></ul></div>`);
  const chips = root.querySelector('.pp-chips'), find = root.querySelector('.pp-find'), found = root.querySelector('.pp-found');
  const draw = () => {
    chips.innerHTML = String(html`${list.map((id) => html`<li><span>${D.displayName(D.person(id)) || id}</span>
      <button type="button" class="btn btn-icon btn-quiet" data-rm="${id}" aria-label="${t('Take {name} off', { name: D.displayName(D.person(id)) || id })}">×</button></li>`)}`);
  };
  chips.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { list = list.filter((x) => x !== b.dataset.rm); draw(); find.focus(); } });
  find.addEventListener('input', debounce(() => {
    const q = find.value.trim();
    const res = q ? D.search(q, 8).filter((x) => !list.includes(x.id)) : [];
    found.innerHTML = String(html`${res.map((x) => html`<li role="option" tabindex="-1" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
  }, 80));
  found.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    list.push(li.dataset.id); found.innerHTML = ''; find.value = ''; draw(); find.focus();
  });
  found.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.closest('li')?.click(); } });
  find.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); found.querySelector('li')?.focus(); } });
  draw();
  return { get: () => [...list] };
}

/**
 * Add photos, films, recordings or documents (several files at once): to a person, or, without `p`, photos
 * of anybody (or nobody anyone knows yet) from the Photos page, into `album` when one is given. A viewer's photos
 * are sent instead: they wait until a contributor puts them on the site (core/offers.mjs).
 */
export function openAddMedia(p, opener, { album = null } = {}) {
  const after = p ? `#/person/${encodeURIComponent(p.id)}` : album ? `#/photos?src=site/${encodeURIComponent(album)}` : '#/photos?sort=latest';
  const send = !canEdit();
  const albums = p || send ? [] : D.ownAlbums();
  modal(send ? (p ? t('Send photos of {name}', { name: D.displayName(p) }) : t('Send photos')) : p ? t('Add photos or files for {name}', { name: D.displayName(p) }) : t('Add photos'), html`<form class="pe-form pm-form" novalidate>
      <label class="pe-field"><span>${t('Files')}</span><input type="file" name="files" multiple accept="${send ? '.jpg,.jpeg,.png,.gif,.webp' : ACCEPT}">
        <small class="muted">${send ? t('Several at once is fine. Someone who looks after the site sees them first, and puts them on.') : t('Photos, films, sound recordings and documents (PDF). Several at once is fine.')}</small></label>
      <ol class="pm-files"></ol>
      <div class="pm-people"></div>
      ${p || send ? '' : html`<p class="muted small">${t('Nobody you know? Leave it empty: the photos are shown under “Nobody named”, where someone else may know.')}</p>`}
      ${albums.length ? html`<label class="pe-field"><span>${t('Album')}</span><select name="album"><option value="">${t('No album')}</option>${albums.map((a) => html`<option value="${a.id}" ${a.id === album ? 'selected' : ''}>${a.title}</option>`)}</select></label>` : ''}
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">${send ? t('Send') : t('Add')}</button><button type="button" class="btn pe-cancel">${t('Cancel')}</button></div>
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form'), out = dlg.querySelector('.pe-out'), listEl = form.querySelector('.pm-files');
    const picker = peoplePicker(form.querySelector('.pm-people'), p ? [p.id] : [], p ? t('Who is in them (or whose they are)') : t('Who is in them (optional)'));
    const input = form.querySelector('[name=files]');
    input.addEventListener('change', () => {
      listEl.innerHTML = String(html`${[...input.files].map((f, i) => html`<li class="pm-file" data-i="${i}">
        <div><strong>${f.name}</strong> <span class="muted small">${sizeText(f.size)}</span> <span class="pm-state small"></span></div>
        <div class="pm-row"><input name="caption" placeholder="${t('What it shows (optional)')}" aria-label="${t('Caption for {file}', { file: f.name })}" maxlength="2000">
          <input name="date" placeholder="${t('When (optional)')}" aria-label="${t('Date for {file}', { file: f.name })}" title="${t('{hint}. Empty: the date the camera recorded, when there is one.', { hint: t(DATE_HINT) })}"></div></li>`)}`);
    });
    input.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const files = [...input.files];
      if (!files.length) { out.innerHTML = String(html`<p class="dt-bad">${t('Choose one or more files first.')}</p>`); return; }
      const people = picker.get();
      if (p && !people.length) { out.innerHTML = String(html`<p class="dt-bad">${t('Say who is in them: at least one person.')}</p>`); return; }
      const rows = [...listEl.querySelectorAll('.pm-file')].map((li) => ({ caption: li.querySelector('[name=caption]').value, date: li.querySelector('[name=date]').value, state: li.querySelector('.pm-state') }));
      busy(form, true); out.innerHTML = '';
      let ok = 0;
      for (let i = 0; i < files.length; i++) {
        const f = files[i], r = rows[i];
        r.state.textContent = t('adding…');
        const q = new URLSearchParams({ name: f.name, people: people.join(','), caption: r.caption, date: r.date, ...(form.elements.album?.value ? { album: form.elements.album.value } : {}) });
        try {
          const res = await fetch(`api/${send ? 'offers' : 'media'}?${q}`, { method: 'PUT', body: f, credentials: 'same-origin' });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
          r.state.textContent = send ? t('✓ sent') : t('✓ added'); ok++;
        } catch (err) { r.state.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
      }
      if (ok === files.length && send) {
        out.innerHTML = String(html`<p class="dt-ok">${tn(ok, 'Thank you! {n} photo is sent. You are told when it is on the site.', 'Thank you! {n} photos are sent. You are told when they are on the site.')}</p>`);
        dlg.querySelector('.pe-actions').innerHTML = String(html`<button type="button" class="btn btn-primary pe-ok">${t('Close')}</button>`);
        dlg.querySelector('.pe-ok').addEventListener('click', close);
        return;
      }
      if (ok === files.length) { await done(dlg, close, after, tn(ok, 'Added {n} file.', 'Added {n} files.')); return; }
      out.innerHTML = String(html`<p>${t('{ok} of {total} added. The others are marked above.', { ok, total: files.length })}</p>`);
      dlg.querySelector('.pe-actions').innerHTML = String(html`<button type="button" class="btn btn-primary pe-ok">${t('Close')}</button>`);
      dlg.querySelector('.pe-ok').addEventListener('click', async () => { close(); if (ok && !send) await reloadTree(after); });
    });
  });
}

/** Change or remove the files on a person that the signed-in person may change; or, without `p`, the one photo `m`. */
export function openManageMedia(p, opener, { m: one = null } = {}) {
  const after = p ? `#/person/${encodeURIComponent(p.id)}` : D.photoHref(one.id);
  const items = (p ? p.media || [] : [one]).filter((m) => m?.id);
  const icon = { video: '🎞', audio: '🎙', document: '📄' };
  modal(p ? t('Photos and files of {name}', { name: D.displayName(p) }) : t('Change this photo'), html`<div class="pm-manage">
      ${items.length ? html`<ol class="pm-list">${items.map((m, i) => html`<li class="pm-item" data-i="${i}">
        <div class="pm-thumb">${m.kind === 'photo' || !m.kind ? html`<img src="${D.thumbUrl(m, 'sm')}" alt="" loading="lazy">` : html`<span aria-hidden="true">${icon[m.kind] || '📄'}</span>`}</div>
        <form class="pe-form pm-edit" novalidate>
          <label class="pe-field"><span>${t('What it shows')}</span><textarea name="caption" rows="2" maxlength="2000">${m.written?.caption || m.caption || m.written?.title || m.title || ''}</textarea></label>
          <label class="pe-field"><span>${t('When')}</span><input name="date" value="${m.taken?.raw || ''}" title="${t(DATE_HINT)}"></label>
          <div class="pm-people"></div>
          <p class="pm-actions"><button class="btn btn-small btn-primary">${t('Save')}</button>${mayRemoveFile(m) ? html` <button type="button" class="btn btn-small btn-quiet pm-remove">${t('Remove')}</button>` : ''}
            <span class="muted small">${m.uploadedBy ? t('Added by {name}', { name: m.uploadedBy }) : ''}</span> <span class="pm-out small" aria-live="polite"></span></p>
        </form></li>`)}</ol>` : html`<p class="muted">${t('There are no files here.')}</p>`}
      <div class="pe-actions"><button type="button" class="btn btn-primary pe-cancel">${t('Close')}</button></div></div>`, opener, (dlg, close) => {
    let changed = false;
    dlg.addEventListener('close', () => { if (changed) reloadTree(after); });
    dlg.querySelectorAll('.pm-item').forEach((li) => {
      const m = items[+li.dataset.i];
      const form = li.querySelector('form'), msg = li.querySelector('.pm-out');
      const picker = peoplePicker(li.querySelector('.pm-people'), (m.tagged || (p ? [p.id] : [])).filter((id) => D.person(id)), t('Who is in it'));
      const url = `/api/media?id=${encodeURIComponent(m.id)}`;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        busy(form, true); msg.textContent = '';
        try {
          const r = await api(url, { method: 'PATCH', body: { caption: form.elements.caption.value, date: form.elements.date.value, people: picker.get() } });
          msg.textContent = r.unchanged ? t('Nothing to change.') : t('✓ Saved'); changed ||= !r.unchanged;
        } catch (err) { msg.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
        busy(form, false);
      });
      li.querySelector('.pm-remove')?.addEventListener('click', async () => {
        // a photo nobody is named in is in nobody's History, only in the change log
        const named = p || (m.tagged || []).length;
        if (!confirm(named ? t('Take "{title}" off the tree, from everyone it is on? You can undo it under Your changes.', { title: m.title || t('this file') }) : t('Take "{title}" off the site? An admin can put it back from the change log.', { title: m.title || t('this file') }))) return;
        busy(form, true);
        try { await api(url, { method: 'DELETE' }); li.innerHTML = String(html`<p class="muted">${t('Removed “{title}”.', { title: m.title || t('the file') })}</p>`); changed = true; }
        catch (err) { msg.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); busy(form, false); }
      });
    });
  });
}

/** Make an album, or change the name and text of `album` (or remove it). `add`: ids of photos to put in a new one. */
export function openAlbum(album, opener, { add = [] } = {}) {
  modal(album ? t('Change the album') : t('New album'), html`<form class="pe-form" novalidate>
      <label class="pe-field"><span>${t('Name')}</span><input name="title" maxlength="120" value="${album?.written?.title || album?.title || ''}" placeholder="${t('e.g. A week at the lake, 1958')}" required></label>
      <label class="pe-field"><span>${t('About it (optional)')}</span><textarea name="about" rows="3" maxlength="2000">${album?.written?.about || album?.about || ''}</textarea></label>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">${album ? t('Save') : t('Make the album')}</button><button type="button" class="btn pe-cancel">${t('Cancel')}</button>
        ${album ? html`<button type="button" class="btn btn-quiet pe-remove">${t('Remove the album')}</button>` : ''}</div></form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form'), out = dlg.querySelector('.pe-out');
    const send = async (fn, hash) => {
      busy(form, true); out.innerHTML = '';
      try { const r = await fn(); close(); await reloadTree(typeof hash === 'function' ? hash(r) : hash); }
      catch (err) { out.innerHTML = String(html`<p class="dt-bad">${err.message}</p>`); busy(form, false); }
    };
    const href = (id) => `#/photos?src=site/${encodeURIComponent(id)}`;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const body = { title: form.elements.title.value, about: form.elements.about.value };
      send(async () => {
        if (album) return api(`/api/albums/${encodeURIComponent(album.id)}`, { method: 'PATCH', body });
        const r = await api('/api/albums', { method: 'POST', body });
        if (add.length) await api(`/api/albums/${encodeURIComponent(r.album.id)}`, { method: 'PATCH', body: { add } });
        return r;
      }, (r) => href(r.album.id));
    });
    dlg.querySelector('.pe-remove')?.addEventListener('click', () => {
      if (confirm(t('Remove the album “{title}”? Its photos stay on the site. An admin can put the album back.', { title: album.title }))) send(() => api(`/api/albums/${encodeURIComponent(album.id)}`, { method: 'DELETE' }), '#/photos');
    });
    form.elements.title.focus();
  });
}

/** Put photos in an album or take them out, then draw the page again. */
export async function changeAlbum(id, change, hash) {
  await api(`/api/albums/${encodeURIComponent(id)}`, { method: 'PATCH', body: change });
  await reloadTree(hash);
}
/** Whether the signed-in person may change an album's name or remove it: whoever made it, or an admin. */
export const mayChangeAlbum = (a) => isAdmin() || Boolean(a?.byActor && a.byActor === myActor());
