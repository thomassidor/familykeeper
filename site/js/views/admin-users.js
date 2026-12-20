// Admin → Users: who can sign in. Each person has a personal code and a role; the shared viewer and
// admin codes (the older way in) can be changed or turned off here. Data: /api/admin/users/…
import { html, debounce, t, th, cap } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { api, ROLE_LABEL } from '../api.js';
import { adminNav } from './admin-nav.js';

const when = (iso) => (iso ? new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ROLE_HELP = {
  viewer: N_('sees the whole site'),
  contributor: N_('also adds people, changes their details and their family links'),
  admin: N_('also manages users, photos, research and data'),
};
const role = (r) => (ROLE_LABEL[r] ? t(ROLE_LABEL[r]) : r);
// the shared codes, as named in a sentence ("The shared viewer code is set.")
const CODE = { viewer: N_('viewer code'), admin: N_('admin code') };
const codeName = (r) => (CODE[r] ? t(CODE[r]) : r);

export async function renderAdminUsers(app) {
  let state = await api('/api/admin/users');

  app.innerHTML = String(html`<section class="adm adm-data adm-users" aria-labelledby="us-h">
    <header class="adm-head">${adminNav('users')}<h1 id="us-h" tabindex="-1">${t('Users')}</h1>
      <p class="muted">${t('Everyone signs in with their own code, so every change shows who made it. Roles:')}
        ${Object.entries(ROLE_HELP).map(([r, help], i) => html`${i ? '; ' : ''}<strong>${role(r)}</strong> ${t(help)}`)}.</p></header>
    <div class="us-reveal" aria-live="polite"></div>
    <section class="panel" aria-labelledby="us-l"><h2 id="us-l">${t('People who can sign in')}</h2><div class="us-list"></div></section>
    <div class="dt-grid">
      <section class="panel" aria-labelledby="us-a"><h2 id="us-a">${t('Add someone')}</h2>
        <form class="us-add pe-grid">
          <label class="pe-field" for="us-name"><span>${t('Name')}</span><input id="us-name" name="name" required maxlength="80" autocomplete="off"></label>
          <label class="pe-field" for="us-role"><span>${t('Role')}</span><select id="us-role" name="role">${state.roles.map((r) => html`<option value="${r}">${role(r)}</option>`)}</select></label>
          <label class="pe-field wide" for="us-note"><span>${t('Note')} <span class="muted">${t('(optional, only admins see it)')}</span></span><input id="us-note" name="note" maxlength="300" autocomplete="off"></label>
          <div class="wide"><button class="btn btn-primary">${t('Add and make a code')}</button></div>
        </form>
        <p class="us-add-out" aria-live="polite"></p>
      </section>
      <section class="panel" aria-labelledby="us-s"><h2 id="us-s">${t('Shared codes')}</h2><div class="us-shared"></div></section>
    </div>
  </section>`);
  const $ = (s) => app.querySelector(s);

  function reveal(name, code) {
    $('.us-reveal').innerHTML = String(html`<section class="panel us-code" aria-labelledby="us-c"><h2 id="us-c">${t('The sign-in code for {name}', { name })}</h2>
      <p class="us-code-value"><code>${code}</code> <button type="button" class="btn btn-small us-copy">${t('Copy')}</button></p>
      <p>${th('Give it to {name} yourself (in person, by phone or in a private message). {shownOnce}: it is stored scrambled and cannot be looked up later. If it is lost, make a new one.', { name, shownOnce: html`<strong>${t('It is shown only now')}</strong>` })}</p>
      <p><button type="button" class="btn us-hide">${t('I have passed it on')}</button></p></section>`);
    $('.us-copy').addEventListener('click', async (e) => {
      try { await navigator.clipboard.writeText(code); e.target.textContent = t('Copied'); } catch { e.target.textContent = t('Select and copy it'); }
    });
    $('.us-hide').addEventListener('click', () => { $('.us-reveal').innerHTML = ''; });
    $('.us-reveal').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('.us-reveal h2').setAttribute('tabindex', '-1');
    $('.us-reveal h2').focus({ preventScroll: true });
  }

  // their own person in the tree: the site starts from them and says how others are related to them
  const pname = (id) => (D.person(id) ? D.displayName(D.person(id)) : id);
  function personCell(u) {
    if (u.claim) {
      return html`<span class="small">${th('Says they are {person}', { person: html`<a href="#/person/${encodeURIComponent(u.claim)}">${pname(u.claim)}</a>` })}</span>
        <span class="us-claim"><button type="button" class="btn btn-small btn-primary" data-confirm>${t('Confirm')}</button> <button type="button" class="btn btn-small btn-quiet" data-reject>${t('Turn down')}</button></span>`;
    }
    return html`${u.person ? html`<a href="#/person/${encodeURIComponent(u.person)}">${pname(u.person)}</a> ` : ''}<button type="button" class="btn btn-small btn-quiet" data-link>${u.person ? t('Change') : t('Link to a person')}</button>`;
  }

  function renderList() {
    const me = state.me;
    $('.us-list').innerHTML = String(state.users.length ? html`<table class="dt-table us-table"><thead><tr><th>${t('Name')}</th><th>${t('Role')}</th><th>${t('In the tree')}</th><th>${t('Last seen')}</th><th>${t('Added')}</th><th><span class="sr-only">${t('Actions')}</span></th></tr></thead><tbody>
      ${state.users.map((u) => {
        const self = me.userId === u.id;
        return html`<tr data-id="${u.id}" class="${u.disabledAt ? 'us-off' : ''}">
          <td><strong>${u.name}</strong>${self ? html` <span class="badge">${t('you')}</span>` : ''}${u.disabledAt ? html` <span class="badge">${t('turned off')}</span>` : ''}${u.note ? html`<div class="muted small">${u.note}</div>` : ''}</td>
          <td><select class="us-role" aria-label="${t('Role of {name}', { name: u.name })}" ${self || u.disabledAt ? 'disabled' : ''}>${state.roles.map((r) => html`<option value="${r}" ${r === u.role ? 'selected' : ''}>${role(r)}</option>`)}</select></td>
          <td class="us-person">${personCell(u)}</td>
          <td>${u.lastSeenAt ? when(u.lastSeenAt) : html`<span class="muted">${t('never')}</span>`}</td>
          <td class="small">${when(u.createdAt)}</td>
          <td class="dt-actions">
            <button type="button" class="btn btn-small btn-quiet us-reset">${t('New code')}</button>
            ${self ? '' : html`<button type="button" class="btn btn-small btn-quiet us-toggle">${u.disabledAt ? t('Turn on') : t('Turn off')}</button>`}
            <a class="btn btn-small btn-quiet" href="#/admin/log?actor=${encodeURIComponent(`user:${u.id}`)}">${t('Changes')}</a></td></tr>`;
      })}</tbody></table>`
      : html`<p class="muted">${t('No personal accounts yet. Add yourself first as an admin, then the family.')}</p>`);
    app.querySelectorAll('.us-table tr[data-id]').forEach((tr) => {
      const id = tr.dataset.id;
      const u = state.users.find((x) => String(x.id) === id);
      tr.querySelector('.us-role').addEventListener('change', async (e) => {
        try { await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { role: e.target.value } }); await refresh(); }
        catch (err) { alert(err.message); await refresh(); }
      });
      const setPerson = async (person) => {
        try { await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { person } }); await refresh(); }
        catch (err) { alert(err.message); }
      };
      const cell = tr.querySelector('.us-person');
      cell.addEventListener('click', async (e) => {
        if (e.target.closest('[data-confirm]')) return setPerson(u.claim);
        if (e.target.closest('[data-reject]')) {
          try { await api(`/api/admin/users/${id}/claim/reject`, { method: 'POST', body: {} }); await refresh(); } catch (err) { alert(err.message); }
          return;
        }
        if (e.target.closest('[data-unlink]')) return setPerson(null);
        if (e.target.closest('[data-cancel]')) return renderList();
        const li = e.target.closest('.pe-found li');
        if (li) return setPerson(li.dataset.id);
        if (e.target.closest('[data-link]')) {
          cell.innerHTML = String(html`<label class="sr-only" for="us-p-${id}">${t('Which person is {name}?', { name: u.name })}</label>
            <input id="us-p-${id}" type="search" autocomplete="off" placeholder="${t('Type a name')}">
            <ul class="pe-found" role="listbox" aria-label="${t('Matching people')}"></ul>
            <span class="small">${u.person ? html`<button type="button" class="linkish" data-unlink>${t('No one')}</button> · ` : ''}<button type="button" class="linkish" data-cancel>${t('Cancel')}</button></span>`);
          const input = cell.querySelector('input');
          input.focus();
          input.addEventListener('input', debounce(() => {
            const q = input.value.trim();
            cell.querySelector('.pe-found').innerHTML = String(html`${(q ? D.search(q, 8) : []).map((x) => html`<li role="option" tabindex="0" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
          }, 80));
          cell.addEventListener('keydown', (k) => { if (k.key === 'Enter' && k.target.matches('.pe-found li')) { k.preventDefault(); setPerson(k.target.dataset.id); } });
        }
      });
      tr.querySelector('.us-reset').addEventListener('click', async () => {
        if (!confirm(t('Make a new code for {name}? Their old code stops working and they are signed out.', { name: u.name }))) return;
        try { const r = await api(`/api/admin/users/${id}/reset-code`, { method: 'POST', body: {} }); if (r.signedOut) { location.href = '/login.html'; return; } reveal(u.name, r.code); await refresh(); }
        catch (err) { alert(err.message); }
      });
      tr.querySelector('.us-toggle')?.addEventListener('click', async () => {
        const off = !u.disabledAt;
        if (off && !confirm(t('Turn off the account of {name}? They are signed out and their code stops working. Their changes stay in the log.', { name: u.name }))) return;
        try { await api(`/api/admin/users/${id}/${off ? 'disable' : 'enable'}`, { method: 'POST', body: {} }); await refresh(); }
        catch (err) { alert(err.message); }
      });
    });
  }

  function renderShared() {
    const s = state.shared;
    const row = (role) => html`<li data-role="${role}"><strong>${cap(codeName(role))}</strong> · ${s[role] ? t('on') : html`<span class="muted">${t('off')}</span>`}
      <form class="dt-code dt-row us-set"><input name="code" type="password" minlength="4" autocomplete="new-password" required aria-label="${t('New shared {code}', { code: codeName(role) })}" placeholder="${t('New code')}">
        <button class="btn btn-small">${s[role] ? t('Change') : t('Turn on')}</button>
        ${s[role] ? html`<button type="button" class="btn btn-small btn-quiet us-off">${t('Turn off')}</button>` : ''}</form></li>`;
    $('.us-shared').innerHTML = String(html`<p>${t('One code shared by everyone with that role, the older way to sign in. Changes made with the shared admin code show as "Shared admin code" in the log, not by name. Once everyone has their own code, turn the shared codes off.')}</p>
      <ul class="us-shared-list">${row('viewer')}${row('admin')}</ul>
      <p class="muted small">${t('Changing or turning off a code signs out everyone who used it.')}</p><p class="us-shared-out" aria-live="polite"></p>`);
    app.querySelectorAll('.us-shared-list li').forEach((li) => {
      const role = li.dataset.role;
      li.querySelector('.us-set').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const r = await api(`/api/admin/users/shared/${role}/set`, { method: 'POST', body: { code: new FormData(e.target).get('code') } });
          if (r.signedOut) { location.href = '/login.html'; return; }
          state.shared = r.shared; renderShared(); $('.us-shared-out').textContent = t('The shared {code} is set.', { code: codeName(role) });
        } catch (err) { $('.us-shared-out').textContent = err.message; }
      });
      li.querySelector('.us-off')?.addEventListener('click', async () => {
        if (!confirm(t('Turn off the shared {code}? Everyone who signed in with it is signed out.', { code: codeName(role) }))) return;
        try {
          const r = await api(`/api/admin/users/shared/${role}/off`, { method: 'POST', body: {} });
          if (r.signedOut) { location.href = '/login.html'; return; }
          state.shared = r.shared; renderShared(); $('.us-shared-out').textContent = t('The shared {code} is off.', { code: codeName(role) });
        } catch (err) { $('.us-shared-out').textContent = err.message; }
      });
    });
  }

  async function refresh() { state = await api('/api/admin/users'); renderList(); renderShared(); }

  $('.us-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const r = await api('/api/admin/users', { method: 'POST', body: { name: fd.get('name'), role: fd.get('role'), note: fd.get('note') } });
      e.target.reset();
      $('.us-add-out').textContent = '';
      reveal(r.user.name, r.code);
      await refresh();
    } catch (err) { $('.us-add-out').textContent = err.message; }
  });
  renderList();
  renderShared();
}
