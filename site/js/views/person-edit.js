// Adding people and changing their details (contributors and admins): the dialogs opened from a
// person's page. The server checks and stores every change (server/people.mjs) and logs who made it.
import { html, debounce, tidy } from '../util.js';
import * as D from '../data.js';
import { api, isLive, isAdmin, whoAmI } from '../api.js';
import { reloadTree } from '../app.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const DATE_HINT = 'For example 1901-03-02, 2 March 1901, 1901 or about 1900';

// how a child belongs to a family (person.parentKinds)
const KINDS = [['birth', 'By birth'], ['adopted', 'Adopted'], ['step', 'Step'], ['foster', 'Foster']];

// the relation words people pick from, and what they mean to the server
const RELATIONS = [
  ['father', 'Father', 'parent', 'M'], ['mother', 'Mother', 'parent', 'F'], ['parent', 'Parent', 'parent', 'U'],
  ['partner', 'Husband, wife or partner', 'partner', null],
  ['son', 'Son', 'child', 'M'], ['daughter', 'Daughter', 'child', 'F'], ['child', 'Child', 'child', 'U'],
  ['brother', 'Brother', 'sibling', 'M'], ['sister', 'Sister', 'sibling', 'F'], ['sibling', 'Sibling', 'sibling', 'U'],
];

/** A modal dialog; resolves when it closes. `build(dialog, close)` fills and wires it. */
function modal(title, body, opener, build) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pe-dialog';
  dlg.setAttribute('aria-labelledby', 'pe-title');
  dlg.innerHTML = String(html`<div class="pe-head"><h2 id="pe-title">${title}</h2>
    <button type="button" class="btn btn-icon btn-quiet pe-close" aria-label="Close">×</button></div>${body}`);
  document.body.append(dlg);
  const close = () => dlg.close();
  dlg.querySelector('.pe-close').addEventListener('click', close);
  dlg.addEventListener('close', () => { dlg.remove(); opener?.focus?.(); });
  dlg.showModal();
  build(dlg, close);
  return dlg;
}

function fieldsHtml(f, { idPrefix = 'pe', isNew = false, events = false } = {}) {
  const id = (k) => `${idPrefix}-${k}`;
  const text = (k, label, extra = {}) => html`<label class="pe-field${extra.wide ? ' wide' : ''}" for="${id(k)}"><span>${label}</span>
    <input id="${id(k)}" name="${k}" value="${f[k] || ''}" autocomplete="off" ${extra.hint ? html`aria-describedby="${id(k)}-hint"` : ''} ${extra.placeholder ? html`placeholder="${extra.placeholder}"` : ''}>
    ${extra.hint ? html`<small id="${id(k)}-hint" class="muted">${extra.hint}</small>` : ''}</label>`;
  return html`<div class="pe-grid">
    ${text('given', 'Given names')}
    ${text('surname', 'Surname (at birth)')}
    ${text('marriedSurname', 'Married surname')}
    ${text('nickname', 'Nickname')}
    <fieldset class="pe-field pe-sex wide"><legend>Sex</legend>
      ${[['M', 'Male'], ['F', 'Female'], ['U', 'Unknown']].map(([v, l]) => html`<label><input type="radio" name="sex" value="${v}" ${f.sex === v ? 'checked' : ''}> ${l}</label>`)}
    </fieldset>
    ${text('birthDate', 'Born', { hint: DATE_HINT })}
    ${text('birthPlace', 'Birth place')}
    ${text('deathDate', 'Died', { hint: DATE_HINT })}
    ${text('deathPlace', 'Death place')}
    <label class="pe-check wide"><input type="checkbox" name="deceased" ${f.deceased ? 'checked' : ''}> Has died (also when the date is not known)</label>
    ${events ? '' : text('occupation', 'Occupation', { wide: true, hint: isNew ? 'Added to the life events.' : 'The latest occupation in the life events: change it here, or empty it to take it out.' })}
    <label class="pe-field wide" for="${id('about')}"><span>About</span>
      <textarea id="${id('about')}" name="about" rows="5">${f.about || ''}</textarea></label>
  </div>`;
}

function readFields(form) {
  const fd = new FormData(form);
  const out = {};
  // only the fields the form has (the edit form has no occupation field: occupations are life events)
  for (const k of ['given', 'surname', 'marriedSurname', 'nickname', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace', 'occupation', 'about']) if (fd.has(k)) out[k] = String(fd.get(k) ?? '');
  out.sex = String(fd.get('sex') || 'U');
  out.deceased = fd.get('deceased') === 'on';
  if ((out.deathDate || '').trim() || (out.deathPlace || '').trim()) out.deceased = true;
  return out;
}

const errorHtml = (e) => html`<p class="dt-bad">${e.message}</p>${e.data?.errors?.length ? html`<ul class="dt-bad small">${e.data.errors.map((x) => html`<li>${x}</li>`)}</ul>` : ''}`;

/** After a change: load the tree again when the site shows the database, else say when it will show. */
async function done(dlg, close, hash, msg) {
  if (isLive()) { close(); await reloadTree(hash); return; }
  dlg.querySelector('.pe-out').innerHTML = String(html`<p>${msg} It shows on the site after the next <code>familykeeper build</code>.</p>`);
  dlg.querySelector('.pe-actions').innerHTML = '<button type="button" class="btn btn-primary pe-ok">Close</button>';
  dlg.querySelector('.pe-ok').addEventListener('click', close);
}

/** Disable the form while a change is sent. Read its fields first: FormData skips disabled fields. */
function busy(form, on) { form.querySelectorAll('button, input, textarea, select').forEach((el) => { el.disabled = on; }); }

// ---------- life events, marriages and sources in the edit form ----------

const sourceRow = (x = {}, { nested = false } = {}) => html`<li class="pe-src" ${x.i != null ? html`data-i="${x.i}"` : ''}>
  <input name="src-title" value="${x.title || ''}" placeholder="Source (e.g. church book of St Mary's)" aria-label="Source">
  <input name="src-page" value="${x.page || ''}" placeholder="Page, entry, details" aria-label="Page or details">
  <input name="src-url" value="${x.url || ''}" placeholder="https://… (optional)" aria-label="Web address" inputmode="url">
  <button type="button" class="btn btn-small btn-quiet pe-src-rm" aria-label="Remove this source">Remove</button>
  ${!nested && (x.date || x.text) ? html`<small class="muted wide">${[x.date, x.text].filter(Boolean).join(' · ')}</small>` : ''}</li>`;

function eventRow(e = {}, types = []) {
  const has = e.note || (e.sources || []).length;
  return html`<li class="pe-ev" ${e.i != null ? html`data-i="${e.i}"` : ''}>
    <div class="pe-ev-grid">
      <label><span class="sr-only">Kind</span><select name="ev-type">${types.map(([t, l]) => html`<option value="${t}" ${t === (e.type || 'residence') ? 'selected' : ''}>${l}</option>`)}${e.type && !types.some(([t]) => t === e.type) ? html`<option value="${e.type}" selected>${e.type}</option>` : ''}</select></label>
      <input name="ev-date" value="${e.date || ''}" placeholder="Date" aria-label="Date" title="${DATE_HINT}">
      <input name="ev-place" value="${e.shownPlace || e.place || ''}" data-stored="${e.place || ''}" data-shown="${e.shownPlace || e.place || ''}" placeholder="Place" aria-label="Place">
      <input name="ev-value" value="${e.value || ''}" placeholder="What (a job, a school …)" aria-label="Description">
      <input name="ev-subtype" value="${e.subtype || ''}" placeholder="Which event" aria-label="Which event" ${e.type === 'event' ? '' : 'hidden'}>
      <button type="button" class="btn btn-small btn-quiet pe-ev-rm" aria-label="Remove this event">Remove</button>
    </div>
    <details class="pe-ev-more" ${has ? 'open' : ''}><summary>Note and sources${has ? html` <span class="muted">(${[(e.sources || []).length ? `${e.sources.length} source${e.sources.length === 1 ? '' : 's'}` : null, e.note ? 'note' : null].filter(Boolean).join(', ')})</span>` : ''}</summary>
      <textarea name="ev-note" rows="2" placeholder="A note" aria-label="Note">${e.note || ''}</textarea>
      <ol class="pe-ev-sources">${(e.sources || []).map((x) => sourceRow(x, { nested: true }))}</ol>
      <button type="button" class="btn btn-small pe-ev-src-add">Add a source</button>
    </details></li>`;
}

function familyRow(fam) {
  const ev = (t, label, place = true) => html`<label class="pe-field"><span>${label}</span><input name="fam-${t}-date" data-family="${fam.id}" value="${fam.events[t]?.date || ''}" placeholder="Date" title="${DATE_HINT}"></label>
    ${place ? html`<label class="pe-field"><span>${label}: place</span><input name="fam-${t}-place" data-family="${fam.id}" value="${fam.events[t]?.place || ''}" placeholder="Place"></label>` : ''}`;
  return html`<div class="pe-fam" data-family="${fam.id}"><h4>${fam.partner ? `With ${fam.partner}` : 'With a partner not in the tree'}</h4>
    <div class="pe-grid">${ev('marriage', 'Married')}${ev('engagement', 'Engaged', false)}${ev('divorce', 'Divorced', false)}</div></div>`;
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
    out[div.dataset.family] = { marriage: { date: v('fam-marriage-date'), place: v('fam-marriage-place') }, engagement: { date: v('fam-engagement-date'), place: '' }, divorce: { date: v('fam-divorce-date'), place: '' } };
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

export async function openEditPerson(p, opener) {
  const info = await api(`/api/people/${encodeURIComponent(p.id)}`);
  const f = info.fields;
  // places stored in capitals (as some imports have them) are shown as the page shows them; left
  // as shown, they are sent back as stored, so opening and saving the form changes nothing
  const shown = { ...f };
  for (const k of ['birthPlace', 'deathPlace']) if (typeof f[k] === 'string' && /\p{Lu}{2}/u.test(f[k]) && f[k] === f[k].toUpperCase()) shown[k] = tidy(f[k]);
  for (const e of info.events || []) if (/\p{Lu}{2}/u.test(e.place) && e.place === e.place.toUpperCase()) { e.shownPlace = tidy(e.place); }
  modal(`Edit ${D.displayName(p)}`, html`<form class="pe-form" novalidate>
      ${fieldsHtml(shown, { events: true })}
      ${info.parentFamilies?.length ? html`<fieldset class="pe-block pe-parents"><legend>Parents</legend>
        ${info.parentFamilies.map((pf) => html`<label class="pe-field pe-parentkind"><span>${pf.parents.join(' and ') || 'Parents not named'}</span>
          <select name="parentkind" data-family="${pf.id}">${KINDS.map(([v, l]) => html`<option value="${v}" ${v === pf.kind ? 'selected' : ''}>${l}</option>`)}</select></label>`)}
        ${info.parentFamilies.length > 1 ? html`<p class="muted small">The tree follows the parents by birth; on the tree you can switch.</p>` : ''}</fieldset>` : ''}
      <fieldset class="pe-block pe-events"><legend>Life events</legend>
        <p class="muted small">Baptism, confirmation, schooling, work, homes, emigration, burial … (birth and death are above). Give a date, a place or a few words; add where it comes from under <em>Note and sources</em>.</p>
        <ol class="pe-evlist">${(info.events || []).map((e) => eventRow(e, info.eventTypes))}</ol>
        <p><button type="button" class="btn btn-small pe-ev-add">Add a life event</button></p>
      </fieldset>
      ${info.families?.length ? html`<fieldset class="pe-block pe-fams"><legend>Marriages</legend>
        ${info.families.map((fam) => familyRow(fam))}</fieldset>` : ''}
      <fieldset class="pe-block pe-sources"><legend>Sources</legend>
        <p class="muted small">Where what is known about ${D.givenName(p) || 'this person'} comes from: a church book, a census, a letter, a web page.</p>
        <ol class="pe-srclist">${(info.sources || []).map((x) => sourceRow(x))}</ol>
        <p><button type="button" class="btn btn-small pe-src-add">Add a source</button></p>
      </fieldset>
      ${info.links.length ? html`<fieldset class="pe-links"><legend>Family links</legend>
        <p class="muted small">A link that is wrong can be taken out here; the people themselves stay in the tree.</p>
        <ul>${info.links.map((l) => html`<li><span>${l.label}</span>
          <button type="button" class="btn btn-small btn-quiet pe-unlink" data-family="${l.family}" data-role="${l.role}" aria-label="Take out the link: ${l.label}">Take out</button></li>`)}</ul>
      </fieldset>` : ''}
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions">
        <button type="submit" class="btn btn-primary">Save</button>
        <button type="button" class="btn pe-cancel">Cancel</button>
        <span class="pe-spacer"></span>
        ${info.canDelete ? html`<button type="button" class="btn btn-quiet dt-bad pe-delete">Remove person</button>` : ''}
      </div>
      ${info.edited ? html`<p class="muted small">Last changed on the site by ${info.edited.by || 'someone'}, ${when(info.edited.at)}.</p>` : ''}
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    dlg.querySelector('.pe-cancel').addEventListener('click', close);
    form.querySelector('[name=given]').focus();
    bindLists(form, info);
    // what the form showed, to send only what was changed
    const readKinds = () => Object.fromEntries([...form.querySelectorAll('[name=parentkind]')].map((x) => [x.dataset.family, x.value]));
    const start = { events: JSON.stringify(readEvents(form, info)), sources: JSON.stringify(readSources(form)), families: readFamilies(form), kinds: JSON.stringify(readKinds()) };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fields = readFields(form);   // before the form is disabled: disabled fields are not read
      for (const k of ['birthPlace', 'deathPlace']) if (shown[k] !== f[k] && fields[k].trim() === shown[k]) fields[k] = f[k];
      const body = { fields };
      const events = readEvents(form, info), sources = readSources(form), families = readFamilies(form);
      if (JSON.stringify(events) !== start.events) Object.assign(body, { events, eventsBase: info.eventsBase });
      if (JSON.stringify(sources) !== start.sources) Object.assign(body, { sources, sourcesBase: info.sourcesBase });
      if (JSON.stringify(readKinds()) !== start.kinds) body.parentKinds = readKinds();
      const famChanges = {};
      for (const [fid, evs] of Object.entries(families)) for (const [t, v] of Object.entries(evs)) {
        if (JSON.stringify(v) !== JSON.stringify(start.families[fid]?.[t])) (famChanges[fid] ||= {})[t] = v;
      }
      if (Object.keys(famChanges).length) body.families = famChanges;
      busy(form, true); out.innerHTML = '';
      try {
        const r = await api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'PUT', body });
        if (r.unchanged) { close(); return; }
        await done(dlg, close, null, 'Saved.');
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
    dlg.querySelectorAll('.pe-unlink').forEach((b) => b.addEventListener('click', async () => {
      const label = b.closest('li').querySelector('span').textContent;
      if (!confirm(`Take out the link "${label}" for ${D.displayName(p)}? Nobody is removed from the tree; a family left with only one person goes. The change log keeps a record.`)) return;
      busy(form, true);
      try { await api(`/api/people/${encodeURIComponent(p.id)}/links/${encodeURIComponent(b.dataset.family)}/${b.dataset.role}`, { method: 'DELETE' }); await done(dlg, close, null, 'Link taken out.'); }
      catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    }));
    dlg.querySelector('.pe-delete')?.addEventListener('click', async () => {
      if (!confirm(`Remove ${D.displayName(p)} from the tree? Their family links go too, and a family left with only one person. The change log keeps a record of everything removed.`)) return;
      busy(form, true);
      const go = D.allParents(p)[0] || D.spouseFamilies(p).map((fam) => D.spouseIn(fam, p)).find(Boolean) || D.siblings(p).full[0];
      try { await api(`/api/people/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); await done(dlg, close, go ? `#/person/${encodeURIComponent(go.id)}` : '#/', 'Removed.'); }
      catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

// ---------- add a relative ----------

export function openAddRelative(p, opener) {
  const spouseFams = D.spouseFamilies(p);
  const parentFams = (p.childOf || []).map((id) => D.family(id)).filter(Boolean);
  const famLabel = (fam) => { const sp = D.spouseIn(fam, p); return sp ? `with ${D.displayName(sp)}` : 'with no other parent recorded'; };
  const soloFams = spouseFams.filter((fam) => !D.spouseIn(fam, p) && (fam.children || []).length);
  const childrenLabel = (fam) => (fam.children || []).map((c) => D.person(c)).filter(Boolean).map(D.displayName).join(', ');
  const parentsLabel = (fam) => [D.person(fam.husband), D.person(fam.wife)].filter(Boolean).map(D.displayName).join(' and ') || 'unknown parents';
  const name = D.displayName(p);
  // a father or mother already in the tree is not offered again; the first open relation is picked
  const { father, mother } = D.parents(p);
  const taken = { father: father && D.displayName(father), mother: mother && D.displayName(mother), parent: father && mother ? 'both' : null };
  const first = RELATIONS.find(([v]) => !taken[v])?.[0];
  modal(`Add a relative of ${name}`, html`<form class="pe-form" novalidate>
      <div class="pe-grid">
        <label class="pe-field" for="pe-rel"><span>The new person is ${name}'s</span>
          <select id="pe-rel" name="rel">${RELATIONS.map(([v, l]) => html`<option value="${v}" ${taken[v] ? 'disabled' : ''} ${v === first ? 'selected' : ''}>${l}${!taken[v] ? '' : v === 'parent' ? ' (both are in the tree)' : ` (${taken[v]} is in the tree)`}</option>`)}</select></label>
        <label class="pe-field pe-kind" for="pe-kindsel" hidden><span class="pe-kind-label">Kind</span>
          <select id="pe-kindsel" name="kind">${KINDS.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
        <label class="pe-field pe-family" for="pe-fam" hidden><span class="pe-fam-label">In which family</span><select id="pe-fam" name="family"></select></label>
        <fieldset class="pe-field pe-mode wide"><legend>Who</legend>
          <label><input type="radio" name="mode" value="new" checked> Someone new</label>
          <label><input type="radio" name="mode" value="existing"> Someone already in the tree</label>
        </fieldset>
        <div class="pe-existing wide" hidden>
          <label class="pe-field" for="pe-find"><span>Find them</span>
            <input id="pe-find" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="pe-found" placeholder="Type a name"></label>
          <ul id="pe-found" class="pe-found" role="listbox" aria-label="Matching people"></ul>
          <p class="pe-picked muted small" aria-live="polite"></p>
        </div>
      </div>
      <div class="pe-new">${fieldsHtml({ sex: 'M', surname: '' }, { idPrefix: 'pn', isNew: true })}</div>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">Add</button><button type="button" class="btn pe-cancel">Cancel</button></div>
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form');
    const out = dlg.querySelector('.pe-out');
    const rel = form.querySelector('[name=rel]');
    const famWrap = form.querySelector('.pe-family'), famSel = form.querySelector('[name=family]');
    const kindWrap = form.querySelector('.pe-kind'), kindSel = form.querySelector('[name=kind]');
    const newBox = form.querySelector('.pe-new'), oldBox = form.querySelector('.pe-existing');
    const find = form.querySelector('#pe-find'), found = form.querySelector('#pe-found'), picked = form.querySelector('.pe-picked');
    let existing = null;
    dlg.querySelector('.pe-cancel').addEventListener('click', close);

    const relation = () => RELATIONS.find((r) => r[0] === rel.value);
    function update() {
      const [, , as, sex] = relation();
      // adopted, step or foster: for a parent, a set of parents beside the ones in the tree
      kindWrap.hidden = !['parent', 'child'].includes(as);
      form.querySelector('.pe-kind-label').textContent = as === 'parent' ? 'Kind of parent' : 'Kind of child';
      const other = !kindWrap.hidden && kindSel.value !== 'birth';
      rel.querySelectorAll('option').forEach((o) => { o.disabled = Boolean(taken[o.value]) && !(other && ['father', 'mother', 'parent'].includes(o.value)); });
      // which family: for a child, the other parent; for a parent or sibling, which parents
      let opts = [];
      if (as === 'child' && spouseFams.length) {
        opts = [...spouseFams.map((fam) => [fam.id, famLabel(fam)]), ['', 'with someone not in the tree']];
        form.querySelector('.pe-fam-label').textContent = 'Other parent';
      } else if ((as === 'parent' || as === 'sibling') && parentFams.length > 1) {
        opts = parentFams.map((fam) => [fam.id, `child of ${parentsLabel(fam)}`]);
        form.querySelector('.pe-fam-label').textContent = 'In which family';
      } else if (as === 'partner' && soloFams.length) {
        // children with no other parent recorded: is the partner their other parent, or a later partner?
        opts = [...soloFams.map((fam) => [fam.id, `yes, the other parent of ${childrenLabel(fam)}`]), ['new', 'no, a partner in a family of their own']];
        form.querySelector('.pe-fam-label').textContent = 'Parent of the children?';
      }
      if (as === 'parent' && other) opts = [];   // other parents: a family of their own
      famSel.innerHTML = String(html`${opts.map(([v, l]) => html`<option value="${v}">${l}</option>`)}`);
      famWrap.hidden = !opts.length;
      if (sex) form.querySelector(`[name=sex][value=${sex}]`).checked = true;
      // a child or sibling usually has the family's surname
      const sn = form.querySelector('#pn-surname');
      if (!sn.dataset.touched) sn.value = as === 'child' && p.sex === 'M' ? D.surname(p) : as === 'sibling' ? D.surname(p) : '';
      if (as === 'sibling' && !parentFams.length) out.innerHTML = String(html`<p class="muted">${name} has no parents in the tree yet. Add a parent first; siblings are added as their children.</p>`);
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
      picked.textContent = `Picked: ${D.displayName(D.person(existing))} ${D.lifeYears(D.person(existing))}`;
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
      if (mode === 'existing' && !existing) { out.innerHTML = String(html`<p class="dt-bad">Find and pick the person first.</p>`); return; }
      const body = mode === 'existing' ? { existing, relation: relationBody } : { fields: readFields(form), relation: relationBody };
      busy(form, true);
      try {
        const r = await api('/api/people', { method: 'POST', body });
        await done(dlg, close, `#/person/${encodeURIComponent(mode === 'existing' ? p.id : r.id)}`, `Added as ${label.toLowerCase()}.`);
      } catch (err) { out.innerHTML = String(errorHtml(err)); busy(form, false); }
    });
  });
}

// ---------- history ----------

const FIELD = { given: 'given names', surname: 'surname', marriedSurname: 'married surname', nickname: 'nickname', sex: 'sex', birthDate: 'birth date',
  birthPlace: 'birth place', deathDate: 'death date', deathPlace: 'death place', deceased: 'has died', occupation: 'occupation', about: 'about',
  marriage: 'marriage', engagement: 'engagement', divorce: 'divorce' };
const show = (v) => (v === true ? 'yes' : v === false ? 'no' : v === '' || v == null ? '(empty)' : String(v).length > 80 ? `${String(v).slice(0, 80)}…` : String(v));

/**
 * One audit row about a person, as a short line (also used by Admin → Change log). forId: the person whose
 * history this is, when the row is about a relative added or linked to them, or a family of theirs.
 */
export function personChange(r, forId = null) {
  const d = r.detail || {};
  const changes = Array.isArray(d.changes)
    // life events and sources: a list of { from, to } lines (added, removed or changed)
    ? d.changes.map((c) => html`<li>${c.parents ? `child of ${c.parents}: ` : ''}${c.from && c.to ? html`${c.from} → <strong>${c.to}</strong>` : c.to ? html`added <strong>${c.to}</strong>` : html`removed ${c.from}`}</li>`)
    : Object.entries(d.changes || d.fields || {}).map(([k, c]) => html`<li>${FIELD[k] || k}: ${r.action === 'person.add' ? show(c.to) : html`${show(c.from)} → <strong>${show(c.to)}</strong>`}</li>`);
  const relative = forId && r.entity === 'person' && r.entity_id !== forId;
  const what = d.restored ? 'put back in the tree'
    : r.action === 'family.update' ? `changed the family of ${(d.names || []).join(' and ') || 'this person'}`
    : relative && r.action === 'person.add' ? `added ${d.name || 'someone'} as ${d.relation?.as || 'a relative'}`
    : relative && r.action === 'person.link' ? `linked ${d.name || 'someone'} as ${d.relation?.as || 'a relative'}`
    : {
      'person.add': `added${d.linked ? ` as ${d.linked}` : ''}`,
      'person.link': `linked as ${d.linked || 'a relative'}`,
      'person.update': 'changed',
      'person.events': 'changed the life events',
      'person.parents': 'changed how they are a child of their families',
      'media.add': `${d.restored ? 'put back' : 'added'} “${d.title || 'a file'}”${d.names?.length > 1 ? ` (with ${d.names.length - 1} more)` : ''}`,
      'media.update': `changed “${d.title || 'a file'}”`,
      'media.delete': `removed “${d.title || 'a file'}”`,
      'person.sources': 'changed the sources',
      'person.delete': 'removed from the tree',
      'person.merge': `merged with a second record of them${d.merged ? ` (${d.merged.name}, ${d.merged.id})` : ''}`,
      'person.unmerge': `separated again from ${d.merged ? `${d.merged.name} (${d.merged.id})` : 'a merged record'}`,
      'person.unlink': `taken out of a family${d.unlinked ? ` (was ${d.unlinked})` : ''}`,
    }[r.action] || r.action;
  return { what, changes: changes.length ? html`<ul class="pe-changes">${changes}</ul>` : '', why: d.why ? html`<p class="muted small">Why: ${d.why}</p>` : '' };
}

/** "Undo" for a logged change that can be undone, or a note that it was (with the server's answer from /api/…/history or /api/admin/log). */
export function undoHtml(r) {
  return html`${r.detail?.reverts ? html` <span class="muted small">(undid change #${r.detail.reverts})</span>` : ''}${r.undoneBy ? html` <span class="badge">undone</span>` : ''}${r.canUndo ? html` <button type="button" class="btn btn-small btn-quiet" data-undo="${r.id}">Undo</button>` : ''}`;
}

/**
 * Undo buttons in `root`: ask, undo the change (POST /api/revert/<id>), then after(result). A refusal
 * (changed again since, already undone) is shown beside the button.
 */
export function bindUndo(root, after) {
  root.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Undo this change? It is put back as it was before, as a new change in the log.')) return;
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
  modal(`Changes to ${D.displayName(p)}`, html`${history.length ? html`<ol class="pe-history">${history.map((r) => {
    const c = personChange(r, p.id);
    return html`<li><div><strong>${r.actorName}</strong> ${c.what} <span class="muted small">${when(r.at)}</span>${undoHtml(r)}</div>${c.changes}${c.why}</li>`;
  })}</ol>` : html`<p class="muted">No changes made on the site yet.</p>`}
    ${isAdmin() ? html`<p class="small"><a href="#/admin/log?person=${encodeURIComponent(p.id)}">Open in the change log</a></p>` : ''}`, opener, (dlg, close) => {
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
const sizeText = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const myActor = () => { const me = whoAmI(); return me.userId ? `user:${me.userId}` : me.role; };
/** Whether the signed-in person may change or remove a file: an admin, or whoever added it. */
export const mayChangeFile = (m) => isAdmin() || (m?.origin === 'upload' && m.uploadedByActor && m.uploadedByActor === myActor());

/** A list of people (chips) with a search to add more. Returns { get() } with their ids. */
function peoplePicker(root, ids, label) {
  let list = [...new Set(ids)];
  root.innerHTML = String(html`<div class="pe-field"><span>${label}</span><ul class="pp-chips"></ul>
    <input type="search" class="pp-find" autocomplete="off" placeholder="Add someone: type a name" aria-label="Add a person">
    <ul class="pe-found pp-found" role="listbox" aria-label="Matching people"></ul></div>`);
  const chips = root.querySelector('.pp-chips'), find = root.querySelector('.pp-find'), found = root.querySelector('.pp-found');
  const draw = () => {
    chips.innerHTML = String(html`${list.map((id) => html`<li><span>${D.displayName(D.person(id)) || id}</span>
      <button type="button" class="btn btn-icon btn-quiet" data-rm="${id}" aria-label="Take ${D.displayName(D.person(id)) || id} off">×</button></li>`)}`);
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

/** Add photos, films, recordings or documents to a person (several files at once). */
export function openAddMedia(p, opener) {
  modal(`Add photos or files for ${D.displayName(p)}`, html`<form class="pe-form pm-form" novalidate>
      <label class="pe-field"><span>Files</span><input type="file" name="files" multiple accept="${ACCEPT}">
        <small class="muted">Photos, films, sound recordings and documents (PDF). Several at once is fine.</small></label>
      <ol class="pm-files"></ol>
      <div class="pm-people"></div>
      <div class="pe-out" aria-live="polite"></div>
      <div class="pe-actions"><button type="submit" class="btn btn-primary">Add</button><button type="button" class="btn pe-cancel">Cancel</button></div>
    </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form'), out = dlg.querySelector('.pe-out'), listEl = form.querySelector('.pm-files');
    const picker = peoplePicker(form.querySelector('.pm-people'), [p.id], 'Who is in them (or whose they are)');
    dlg.querySelector('.pe-cancel').addEventListener('click', close);
    const input = form.querySelector('[name=files]');
    input.addEventListener('change', () => {
      listEl.innerHTML = String(html`${[...input.files].map((f, i) => html`<li class="pm-file" data-i="${i}">
        <div><strong>${f.name}</strong> <span class="muted small">${sizeText(f.size)}</span> <span class="pm-state small"></span></div>
        <div class="pm-row"><input name="caption" placeholder="What it shows (optional)" aria-label="Caption for ${f.name}" maxlength="2000">
          <input name="date" placeholder="When (optional)" aria-label="Date for ${f.name}" title="${DATE_HINT}. Empty: the date the camera recorded, when there is one."></div></li>`)}`);
    });
    input.focus();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const files = [...input.files];
      if (!files.length) { out.innerHTML = String(html`<p class="dt-bad">Choose one or more files first.</p>`); return; }
      const people = picker.get();
      if (!people.length) { out.innerHTML = String(html`<p class="dt-bad">Say who is in them: at least one person.</p>`); return; }
      const rows = [...listEl.querySelectorAll('.pm-file')].map((li) => ({ caption: li.querySelector('[name=caption]').value, date: li.querySelector('[name=date]').value, state: li.querySelector('.pm-state') }));
      busy(form, true); out.innerHTML = '';
      let ok = 0;
      for (let i = 0; i < files.length; i++) {
        const f = files[i], r = rows[i];
        r.state.textContent = 'adding…';
        const q = new URLSearchParams({ name: f.name, people: people.join(','), caption: r.caption, date: r.date });
        try {
          const res = await fetch(`/api/media?${q}`, { method: 'PUT', body: f, credentials: 'same-origin' });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
          r.state.textContent = '✓ added'; ok++;
        } catch (err) { r.state.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
      }
      if (ok === files.length) { await done(dlg, close, `#/person/${encodeURIComponent(p.id)}`, `Added ${ok} file${ok === 1 ? '' : 's'}.`); return; }
      out.innerHTML = String(html`<p>${ok} of ${files.length} added. The others are marked above.</p>`);
      dlg.querySelector('.pe-actions').innerHTML = '<button type="button" class="btn btn-primary pe-ok">Close</button>';
      dlg.querySelector('.pe-ok').addEventListener('click', async () => { close(); if (ok) await reloadTree(`#/person/${encodeURIComponent(p.id)}`); });
    });
  });
}

/** Change or remove the files on a person that the signed-in person may change. */
export function openManageMedia(p, opener) {
  const items = (p.media || []).filter((m) => m?.id && mayChangeFile(m));
  const icon = { video: '🎞', audio: '🎙', document: '📄' };
  modal(`Photos and files of ${D.displayName(p)}`, html`<div class="pm-manage">
      ${items.length ? html`<ol class="pm-list">${items.map((m, i) => html`<li class="pm-item" data-i="${i}">
        <div class="pm-thumb">${m.kind === 'photo' || !m.kind ? html`<img src="${D.thumbUrl(m, 'sm')}" alt="" loading="lazy">` : html`<span aria-hidden="true">${icon[m.kind] || '📄'}</span>`}</div>
        <form class="pe-form pm-edit" novalidate>
          <label class="pe-field"><span>What it shows</span><textarea name="caption" rows="2" maxlength="2000">${m.caption || m.title || ''}</textarea></label>
          <label class="pe-field"><span>When</span><input name="date" value="${m.taken?.raw || ''}" title="${DATE_HINT}"></label>
          <div class="pm-people"></div>
          <p class="pm-actions"><button class="btn btn-small btn-primary">Save</button> <button type="button" class="btn btn-small btn-quiet pm-remove">Remove</button>
            <span class="muted small">${m.uploadedBy ? `Added by ${m.uploadedBy}` : ''}</span> <span class="pm-out small" aria-live="polite"></span></p>
        </form></li>`)}</ol>` : html`<p class="muted">There are no files here you can change. You can change the ones you added; an admin can change any.</p>`}
      <div class="pe-actions"><button type="button" class="btn btn-primary pe-cancel">Close</button></div></div>`, opener, (dlg, close) => {
    let changed = false;
    dlg.querySelector('.pe-cancel').addEventListener('click', close);
    dlg.addEventListener('close', () => { if (changed) reloadTree(`#/person/${encodeURIComponent(p.id)}`); });
    dlg.querySelectorAll('.pm-item').forEach((li) => {
      const m = items[+li.dataset.i];
      const form = li.querySelector('form'), msg = li.querySelector('.pm-out');
      const picker = peoplePicker(li.querySelector('.pm-people'), (m.tagged || [p.id]).filter((id) => D.person(id)), 'Who is in it');
      const url = `/api/media?id=${encodeURIComponent(m.id)}`;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        busy(form, true); msg.textContent = '';
        try {
          const r = await api(url, { method: 'PATCH', body: { caption: form.elements.caption.value, date: form.elements.date.value, people: picker.get() } });
          msg.textContent = r.unchanged ? 'Nothing to change.' : '✓ Saved'; changed ||= !r.unchanged;
        } catch (err) { msg.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); }
        busy(form, false);
      });
      li.querySelector('.pm-remove').addEventListener('click', async () => {
        if (!confirm(`Take "${m.title || 'this file'}" off the tree, from everyone it is on? It can be undone from the History.`)) return;
        busy(form, true);
        try { await api(url, { method: 'DELETE' }); li.innerHTML = String(html`<p class="muted">Removed “${m.title || 'the file'}”.</p>`); changed = true; }
        catch (err) { msg.innerHTML = String(html`<span class="dt-bad">${err.message}</span>`); busy(form, false); }
      });
    });
  });
}
