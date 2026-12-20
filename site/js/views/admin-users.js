// Admin → Users: who can sign in. Each person has a personal code and a role; the shared viewer and
// admin codes (the older way in) can be changed or turned off here. Data: /api/admin/users/…
import { html, debounce } from '../util.js';
import * as D from '../data.js';
import { api, ROLE_LABEL } from '../api.js';
import { adminNav } from './admin-nav.js';

const when = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ROLE_HELP = {
  viewer: 'sees the whole site',
  contributor: 'also adds people, changes their details and their family links',
  admin: 'also manages users, photos, research and data',
};

export async function renderAdminUsers(app) {
  let state = await api('/api/admin/users');

  app.innerHTML = String(html`<section class="adm adm-data adm-users" aria-labelledby="us-h">
    <header class="adm-head">${adminNav('users')}<h1 id="us-h" tabindex="-1">Users</h1>
      <p class="muted">Everyone signs in with their own code, so every change shows who made it. Roles:
        ${Object.entries(ROLE_HELP).map(([r, t], i) => html`${i ? '; ' : ''}<strong>${ROLE_LABEL[r]}</strong> ${t}`)}.</p></header>
    <div class="us-reveal" aria-live="polite"></div>
    <section class="panel" aria-labelledby="us-l"><h2 id="us-l">People who can sign in</h2><div class="us-list"></div></section>
    <div class="dt-grid">
      <section class="panel" aria-labelledby="us-a"><h2 id="us-a">Add someone</h2>
        <form class="us-add pe-grid">
          <label class="pe-field" for="us-name"><span>Name</span><input id="us-name" name="name" required maxlength="80" autocomplete="off"></label>
          <label class="pe-field" for="us-role"><span>Role</span><select id="us-role" name="role">${state.roles.map((r) => html`<option value="${r}">${ROLE_LABEL[r]}</option>`)}</select></label>
          <label class="pe-field wide" for="us-note"><span>Note <span class="muted">(optional, only admins see it)</span></span><input id="us-note" name="note" maxlength="300" autocomplete="off"></label>
          <div class="wide"><button class="btn btn-primary">Add and make a code</button></div>
        </form>
        <p class="us-add-out" aria-live="polite"></p>
      </section>
      <section class="panel" aria-labelledby="us-s"><h2 id="us-s">Shared codes</h2><div class="us-shared"></div></section>
    </div>
  </section>`);
  const $ = (s) => app.querySelector(s);

  function reveal(name, code) {
    $('.us-reveal').innerHTML = String(html`<section class="panel us-code" aria-labelledby="us-c"><h2 id="us-c">The sign-in code for ${name}</h2>
      <p class="us-code-value"><code>${code}</code> <button type="button" class="btn btn-small us-copy">Copy</button></p>
      <p>Give it to ${name} yourself (in person, by phone or in a private message). <strong>It is shown only now</strong>: it is stored scrambled and cannot be looked up later. If it is lost, make a new one.</p>
      <p><button type="button" class="btn us-hide">I have passed it on</button></p></section>`);
    $('.us-copy').addEventListener('click', async (e) => {
      try { await navigator.clipboard.writeText(code); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select and copy it'; }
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
      return html`<span class="small">Says they are <a href="#/person/${encodeURIComponent(u.claim)}">${pname(u.claim)}</a></span>
        <span class="us-claim"><button type="button" class="btn btn-small btn-primary" data-confirm>Confirm</button> <button type="button" class="btn btn-small btn-quiet" data-reject>Turn down</button></span>`;
    }
    return html`${u.person ? html`<a href="#/person/${encodeURIComponent(u.person)}">${pname(u.person)}</a> ` : ''}<button type="button" class="btn btn-small btn-quiet" data-link>${u.person ? 'Change' : 'Link to a person'}</button>`;
  }

  function renderList() {
    const me = state.me;
    $('.us-list').innerHTML = String(state.users.length ? html`<table class="dt-table us-table"><thead><tr><th>Name</th><th>Role</th><th>In the tree</th><th>Last seen</th><th>Added</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>
      ${state.users.map((u) => {
        const self = me.userId === u.id;
        return html`<tr data-id="${u.id}" class="${u.disabledAt ? 'us-off' : ''}">
          <td><strong>${u.name}</strong>${self ? html` <span class="badge">you</span>` : ''}${u.disabledAt ? html` <span class="badge">turned off</span>` : ''}${u.note ? html`<div class="muted small">${u.note}</div>` : ''}</td>
          <td><select class="us-role" aria-label="Role of ${u.name}" ${self || u.disabledAt ? 'disabled' : ''}>${state.roles.map((r) => html`<option value="${r}" ${r === u.role ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`)}</select></td>
          <td class="us-person">${personCell(u)}</td>
          <td>${u.lastSeenAt ? when(u.lastSeenAt) : html`<span class="muted">never</span>`}</td>
          <td class="small">${when(u.createdAt)}</td>
          <td class="dt-actions">
            <button type="button" class="btn btn-small btn-quiet us-reset">New code</button>
            ${self ? '' : html`<button type="button" class="btn btn-small btn-quiet us-toggle">${u.disabledAt ? 'Turn on' : 'Turn off'}</button>`}
            <a class="btn btn-small btn-quiet" href="#/admin/log?actor=${encodeURIComponent(`user:${u.id}`)}">Changes</a></td></tr>`;
      })}</tbody></table>`
      : html`<p class="muted">No personal accounts yet. Add yourself first as an admin, then the family.</p>`);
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
          cell.innerHTML = String(html`<label class="sr-only" for="us-p-${id}">Which person is ${u.name}?</label>
            <input id="us-p-${id}" type="search" autocomplete="off" placeholder="Type a name">
            <ul class="pe-found" role="listbox" aria-label="Matching people"></ul>
            <span class="small">${u.person ? html`<button type="button" class="linkish" data-unlink>No one</button> · ` : ''}<button type="button" class="linkish" data-cancel>Cancel</button></span>`);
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
        if (!confirm(`Make a new code for ${u.name}? Their old code stops working and they are signed out.`)) return;
        try { const r = await api(`/api/admin/users/${id}/reset-code`, { method: 'POST', body: {} }); if (r.signedOut) { location.href = '/login.html'; return; } reveal(u.name, r.code); await refresh(); }
        catch (err) { alert(err.message); }
      });
      tr.querySelector('.us-toggle')?.addEventListener('click', async () => {
        const off = !u.disabledAt;
        if (off && !confirm(`Turn off ${u.name}'s account? They are signed out and their code stops working. Their changes stay in the log.`)) return;
        try { await api(`/api/admin/users/${id}/${off ? 'disable' : 'enable'}`, { method: 'POST', body: {} }); await refresh(); }
        catch (err) { alert(err.message); }
      });
    });
  }

  function renderShared() {
    const s = state.shared;
    const row = (role) => html`<li data-role="${role}"><strong>${ROLE_LABEL[role]} code</strong> · ${s[role] ? 'on' : html`<span class="muted">off</span>`}
      <form class="dt-code dt-row us-set"><input name="code" type="password" minlength="4" autocomplete="new-password" required aria-label="New shared ${role} code" placeholder="New code">
        <button class="btn btn-small">${s[role] ? 'Change' : 'Turn on'}</button>
        ${s[role] ? html`<button type="button" class="btn btn-small btn-quiet us-off">Turn off</button>` : ''}</form></li>`;
    $('.us-shared').innerHTML = String(html`<p>One code shared by everyone with that role, the older way to sign in. Changes made with the shared admin code show as "Shared admin code" in the log, not by name.
      Once everyone has their own code, turn the shared codes off.</p>
      <ul class="us-shared-list">${row('viewer')}${row('admin')}</ul>
      <p class="muted small">Changing or turning off a code signs out everyone who used it.</p><p class="us-shared-out" aria-live="polite"></p>`);
    app.querySelectorAll('.us-shared-list li').forEach((li) => {
      const role = li.dataset.role;
      li.querySelector('.us-set').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const r = await api(`/api/admin/users/shared/${role}/set`, { method: 'POST', body: { code: new FormData(e.target).get('code') } });
          if (r.signedOut) { location.href = '/login.html'; return; }
          state.shared = r.shared; renderShared(); $('.us-shared-out').textContent = `The shared ${role} code is set.`;
        } catch (err) { $('.us-shared-out').textContent = err.message; }
      });
      li.querySelector('.us-off')?.addEventListener('click', async () => {
        if (!confirm(`Turn off the shared ${role} code? Everyone who signed in with it is signed out.`)) return;
        try {
          const r = await api(`/api/admin/users/shared/${role}/off`, { method: 'POST', body: {} });
          if (r.signedOut) { location.href = '/login.html'; return; }
          state.shared = r.shared; renderShared(); $('.us-shared-out').textContent = `The shared ${role} code is off.`;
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
