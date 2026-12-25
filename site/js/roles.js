// What people did in the great events of their time (server: /api/roles, core/roles.mjs): the words for it, how a role
// is shown, and the form to add or change one. Used by World events (views/events.js), the person page and To review.
import { html, t, tn, formatDate, placeName } from './util.js';
import { N_, language } from './i18n.js';
import { api } from './api.js';
import * as D from './data.js';

export const ROLES = { soldier: N_('Soldier'), resistance: N_('In the resistance'), prisoner: N_('Prisoner'), refugee: N_('Refugee'), emigrant: N_('Emigrated'),
  helper: N_('Helped others'), killed: N_('Lost their life'), affected: N_('Directly hit'), other: N_('Something else'),
  camp: N_('In a camp'), collaboration: N_('Worked for the occupiers'), convicted: N_('Convicted'), violence: N_('Hit by violence') };
export const HARD = ['camp', 'collaboration', 'convicted', 'violence'];
export const eventTitle = (e) => (language() === 'da' && e?.da?.title) || e?.title || '';
export const eventText = (e) => (language() === 'da' && e?.da?.title ? e.da.text : e?.text) || '';
export const eventYears = (e) => (e.to && e.to !== e.from ? `${e.from}–${e.to}` : String(e.from));

let kept = null;
/** { events, roles, may } from the server; fresh: ask again. */
export const loadRoles = (fresh = false) => { if (fresh || !kept) { kept = api(`/api/roles?lang=${language()}`); kept.catch(() => { kept = null; }); } return kept; };

// where on the site a suggested role was read (core/research/role-material.mjs)
const PLACES = { 'life story': N_('Life story'), about: N_('About'), note: N_('Notes'), 'photo caption': N_('A photo caption') };
const placeOf = (s) => (PLACES[s] ? t(PLACES[s]) : /^life event, /.test(s || '') ? t('Life events') : /^memory by /.test(s || '') ? t('A memory by {name}', { name: s.slice(10) }) : s);

/** What says so: "Source", which opens to its name and its words (open: shown at once); a role the family tells of says that. */
function sourceOf(r, open) {
  const p = D.person(r.person);
  const one = (s) => {
    const f = s.finding ? (p?.research?.findings || []).find((x) => x.id === s.finding) : null;
    const title = f?.title || placeOf(s.title) || s.url || '';
    const what = f ? html`<a href="#/person/${encodeURIComponent(r.person)}">${title}</a>` : s.url ? html`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${title}</a>` : title;
    return html`<p>${what}${s.quote ? html`<q lang="und">${s.quote}</q>` : ''}</p>`;
  };
  const told = r.basis === 'record' ? '' : html`<span>${t('Told in the family')}</span>`;
  if (!r.sources.length) return told || html`<span>${t('From a record')}</span>`;
  return html`${told}${open ? html`<div class="role-src">${r.sources.map(one)}</div>` : html`<details class="role-src"><summary>${tn(r.sources.length, 'Source', '{n} sources')}</summary>${r.sources.map(one)}</details>`}`;
}

/** The first day a role can have been, to put them in order: those without a date last. */
const from = (r) => (r.date?.year ? r.date.year * 10000 + (r.date.month || 0) * 100 + (r.date.day || 0) : Infinity);
export const byDate = (rs) => [...rs].sort((a, b) => (from(a) === from(b) ? 0 : from(a) - from(b)));

/** What somebody was and did: when, what, and under it in one line the role, the place and the source. */
export function roleLines(r, { edit = false, open = false } = {}) {
  const when = r.date?.to ? `${r.date.year}–${r.date.to}` : r.date ? formatDate(r.date) : '';
  const role = t(ROLES[r.role]);
  return html`<span class="role-when">${when}</span>
    <div class="role-body"><span class="role-what">${r.what || role}</span>
      <div class="role-meta">${r.what ? html`<span>${role}</span>` : ''}${r.place ? html`<span>${placeName(r.place)}</span>` : ''}${r.hidden ? html`<span class="role-hidden">${t('Only admins see this')}</span>` : ''}${sourceOf(r, open)}</div></div>
    ${edit ? html`<button type="button" class="btn btn-icon btn-quiet no-print" data-role="${r.id}" aria-label="${t('Change')}: ${r.what || role}" title="${t('Change')}"><span aria-hidden="true">⋯</span></button>` : ''}`;
}

/** The form to add a role to somebody, or change one (role). Calls done() when something was saved. */
export async function openRoleForm(person, { role = null, event = null, opener = null, done = () => {} } = {}) {
  const [{ modal }, { events, may }] = await Promise.all([import('./views/person-edit.js'), loadRoles()]);
  const r = role || { event: event || '', role: '', what: '', dateText: '', place: '', basis: 'told', sources: [], hidden: null }, s = r.sources[0] || {};
  modal(role ? t('Change the role') : t('A role in a world event'), html`<form class="role-form">
    <p class="muted">${t('What {name} took part in, or what hit them directly. Having lived at the time is not a role.', { name: D.displayName(person) })}</p>
    <div class="pe-grid">
      <label class="pe-field"><span>${t('Event')}</span><select name="event" required><option value="">${t('Choose…')}</option>${events.map((e) => html`<option value="${e.id}" ${e.id === r.event ? 'selected' : ''}>${eventTitle(e)} (${eventYears(e)})</option>`)}</select></label>
      <label class="pe-field"><span>${t('What they were')}</span><select name="role" required><option value="">${t('Choose…')}</option>${Object.entries(ROLES).map(([k, v]) => html`<option value="${k}" ${k === r.role ? 'selected' : ''}>${t(v)}</option>`)}</select></label>
      <label class="pe-field wide"><span>${t('What they did, in a line')}</span><input name="what" maxlength="300" value="${r.written ?? r.what}" autocomplete="off"></label>
      <label class="pe-field"><span>${t('When')}</span><input name="date" value="${r.dateText || ''}" placeholder="1943, 1943–1945" autocomplete="off"></label>
      <label class="pe-field"><span>${t('Where')}</span><input name="place" maxlength="200" value="${r.place}" autocomplete="off"></label>
      <fieldset class="pe-field wide"><legend>${t('Who says so?')}</legend>
        <label><input type="radio" name="basis" value="told" ${r.basis === 'told' ? 'checked' : ''}> ${t('The family tells it')}</label>
        <label><input type="radio" name="basis" value="record" ${r.basis === 'record' ? 'checked' : ''}> ${t('A record says so')}</label></fieldset>
      <label class="pe-field"><span>${t('The record, or who told it')}</span><input name="title" maxlength="400" value="${s.title || s.quote || ''}" autocomplete="off"></label>
      <label class="pe-field"><span>${t('Web address')}</span><input name="url" type="url" value="${s.url || ''}" placeholder="https://" autocomplete="off"></label>
      ${may.admin ? html`<label class="pe-field wide role-hide"><span><input type="checkbox" name="hidden" ${r.hidden ? 'checked' : ''}> ${t('Only admins see this')}</span></label>` : ''}
    </div>
    <p class="muted small role-note" hidden>${may.admin ? t('Starts hidden, as it may hurt somebody. Take the mark away to show it to the family.') : t('Only an admin will see this, until they decide to show it to the family.')}</p>
    <p class="role-error" role="alert"></p>
    <p class="pe-actions"><button class="btn btn-primary">${t('Save')}</button>${role ? html` <button type="button" class="btn" data-remove>${t('Remove the role')}</button>` : ''}</p>
  </form>`, opener, (dlg, close) => {
    const form = dlg.querySelector('form'), f = form.elements, err = dlg.querySelector('.role-error');
    let chose = Boolean(role);   // the owner's own choice of who sees it stands
    f.hidden?.addEventListener?.('change', () => { chose = true; });
    const box = form.querySelector('[name=hidden]');
    box?.addEventListener('change', () => { chose = true; });
    form.querySelector('[name=role]').addEventListener('change', (e) => {
      const hard = HARD.includes(e.target.value);
      dlg.querySelector('.role-note').hidden = !hard;
      if (box && !chose) box.checked = hard;
    });
    const send = async (path, method, body) => {
      err.textContent = '';
      try { const out = await api(path, { method, body }); await loadRoles(true); close(); done(out); } catch (e) { err.textContent = e.message; }
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      const first = v.title === (s.title || s.quote || '') && (v.url || '') === (s.url || '') ? r.sources[0] : v.title || v.url ? { ...(s.finding ? { finding: s.finding } : {}), title: v.title, url: v.url } : null;
      send(role ? `/api/roles/${role.id}` : '/api/roles', role ? 'PUT' : 'POST', { person: person.id, event: v.event, role: v.role, what: v.what, date: v.date, place: v.place, basis: v.basis,
        sources: [first, ...r.sources.slice(1)].filter(Boolean), ...(box && (chose || box.checked) ? { hidden: box.checked } : {}) });
    });
    dlg.querySelector('[data-remove]')?.addEventListener('click', () => { if (confirm(t('Remove this role?'))) send(`/api/roles/${role.id}`, 'DELETE'); });
  });
}

/** The roles of a person on their page; el is filled and shown when there are any. */
export async function mountRoles(el, person) {
  const { events, roles, may } = await loadRoles();
  const mine = byDate(roles.filter((r) => r.person === person.id));
  el.hidden = !mine.length;
  el.innerHTML = String(html`<h2 id="h-roles">${t('In world events')}</h2>${events.filter((e) => mine.some((r) => r.event === e.id)).map((e) => html`<h3 class="role-event"><a href="#/events/${encodeURIComponent(e.id)}">${eventTitle(e)}</a> <span class="muted">${eventYears(e)}</span></h3>
    <ul class="role-list">${mine.filter((r) => r.event === e.id).map((r) => html`<li class="role">${roleLines(r, { edit: may.add })}</li>`)}</ul>`)}`);
  el.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', () => openRoleForm(person, { role: mine.find((r) => r.id === Number(b.dataset.role)), opener: b, done: () => mountRoles(el, person) })));
}
