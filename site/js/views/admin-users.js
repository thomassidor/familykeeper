// Admin → Users: who can sign in. Each person has their own user name and password, and a role. Someone
// new gets a setup code to choose their password with; Reset sign-in makes a new one. Data: /api/admin/users/…
import { html, debounce, shortDay, t, th } from '../util.js';
import { N_, dateLocale } from '../i18n.js';
import * as D from '../data.js';
import { api, at, roleName } from '../api.js';

const until = (iso) => new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// what the server may answer here, so they are translated too
N_('Someone else has that user name.'); N_('A user name is 2 to 100 letters, digits or . _ @ + -, with no spaces.'); N_('Give them a user name first.');
const ROLE_HELP = {
  viewer: N_('sees the whole site, writes memories and comments, asks and suggests'),
  contributor: N_('also adds and changes people, photos, files and albums, answers suggestions, and undoes their own changes'),
  admin: N_('also manages users, photo dates, places, research and data, and undoes any change'),
};

// what a contributor can be given besides (server/auth.mjs RIGHTS)
const RIGHTS = [['tree', N_('looks after the tree: duplicates, places on the map and photo dates')], ['research', N_('runs the research: its plan, its rounds and what it asks')],
  ['review', N_('reviews corrections to the tree, questions from the research and photo dates')]];

/** Whose family a reviewer sees: everyone, or one person's line (site/js/family-line.js). */
const lineCell = (u) => { const p = u.reviewLine && D.person(u.reviewLine); return html`${u.reviewLine ? th('Only the family of {name}', { name: html`<strong>${p ? D.displayName(p) : u.reviewLine}</strong>` }) : t('For the whole tree')} · <button type="button" class="linkish" data-choose>${u.reviewLine ? t('Change') : t('Only one family')}</button>`; };

export async function renderAdminUsers(app) {
  let state = await api('/api/admin/users');

  app.innerHTML = String(html`<section class="adm adm-data adm-users" aria-labelledby="us-h">
    <header class="adm-head"><h1 id="us-h" tabindex="-1">${t('Users')}</h1>
      <p class="muted">${t('Everyone signs in with their own user name and password, so every change shows who made it. Roles:')}
        ${Object.entries(ROLE_HELP).map(([r, help], i) => html`${i ? '; ' : ''}<strong>${roleName(r)}</strong> ${t(help)}`)}.</p></header>
    <section class="panel" aria-labelledby="us-l"><h2 id="us-l">${t('People who can sign in')}</h2><div class="us-list"></div></section>
    <section class="panel" aria-labelledby="us-x"><h2 id="us-x">${t('Connected apps')}</h2><div class="us-apps"></div></section>
    <section class="panel us-everyone" aria-labelledby="us-e" hidden><h2 id="us-e">${t('Sign everyone out')}</h2>
      <p>${t('Do this when someone who should not be in any more may still have a way in: a lost phone, or a backup with the sign-in secrets in the wrong hands. Everyone, you too on your other devices, signs in again with their password. Personal codes, invitations not used yet and calendar links stop working.')}</p>
      <p><button type="button" class="btn us-out-all">${t('Sign everyone out')}</button> <span class="us-out-said" aria-live="polite"></span></p></section>
    <section class="panel" aria-labelledby="us-a"><h2 id="us-a">${t('Add someone')}</h2>
        <form class="us-add pe-grid">
          <label class="pe-field" for="us-name"><span>${t('Name')}</span><input id="us-name" name="name" required maxlength="80" autocomplete="off"></label>
          <label class="pe-field" for="us-login"><span>${t('User name')}</span><input id="us-login" name="login" required maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
          <label class="pe-field" for="us-role"><span>${t('Role')}</span><select id="us-role" name="role">${state.roles.map((r) => html`<option value="${r}">${roleName(r)}</option>`)}</select></label>
          <label class="pe-field wide" for="us-note"><span>${t('Note')} <span class="muted">${t('(optional, only admins see it)')}</span></span><input id="us-note" name="note" maxlength="300" autocomplete="off"></label>
          <div class="wide"><button class="btn btn-primary">${t('Add and get a link to send')}</button>
            <p class="muted small">${t('The site sends no message itself. You get a link, which you send to them; they choose their own password with it.')}</p></div>
        </form>
        <p class="us-add-out" aria-live="polite"></p>
    </section>
  </section>`);
  const $ = (s) => app.querySelector(s);

  /**
   * The invitation, in a window over the page: the link, and what to do with it. The code in it is shown only
   * here, so closing without having copied or shared it asks first.
   */
  function reveal({ name, login }, code, expiresAt) {
    const base = (state.siteUrl || new URL('.', document.baseURI).href).replace(/\/$/, '');
    const link = `${base}/login.html#code=${code}`;
    const onlyHere = /^(localhost|127\.|\[::1\])/.test(new URL(base).hostname);
    const opener = document.activeElement;
    const dlg = document.createElement('dialog');
    dlg.className = 'pe-dialog us-invite';
    dlg.setAttribute('aria-labelledby', 'us-i');
    dlg.innerHTML = String(html`<div class="pe-head"><h2 id="us-i" tabindex="-1">${t('Now send the link to {name}', { name })}</h2>
        <button type="button" class="btn btn-icon btn-quiet us-close" aria-label="${t('Close')}">×</button></div>
      <p class="us-lead"><strong>${t('{name} has not been told yet.', { name })}</strong> ${t('The site sends no message itself: you do that.')}</p>
      <ol class="us-steps">
        <li><strong>${t('Copy the link')}</strong>
          <p class="ac-url"><input readonly class="us-link" value="${link}" aria-label="${t('The link for {name}', { name })}"></p>
          <p class="us-do"><button type="button" class="btn btn-primary us-copy">${t('Copy')}</button>${navigator.share ? html` <button type="button" class="btn us-share">${t('Share…')}</button>` : ''}</p></li>
        <li><strong>${t('Send it to {name}', { name })}</strong>
          <p>${t('In a private message, such as a text message or an e-mail. Whoever has the link can use it.')}</p></li>
        <li><strong>${t('{name} opens it and chooses a password', { name })}</strong>
          <p>${th('After that they sign in with the user name {login} and that password.', { login: html`<strong>${login}</strong>` })}</p></li>
      </ol>
      ${onlyHere ? html`<p class="dt-bad">${th('This link opens only on this computer, as the site has no address of its own yet. Set {key} on {data} once it has one, and make a new link with {reset}.', { key: html`<code>site.url</code>`, data: html`<a href="#/admin/settings">${t('Admin → Settings')}</a>`, reset: html`<em>${t('Reset sign-in')}</em>` })}</p>` : ''}
      <p>${th('The link works until {until}, and is shown only now. If it is lost or runs out, press {reset} next to their name to get a new one.', { until: until(expiresAt), reset: html`<em>${t('Reset sign-in')}</em>` })}</p>
      <details class="us-other"><summary>${t('If the link cannot be used')}</summary>
        <p>${th('Tell them this code instead, to type on the sign-in page under {haveCode}: {code}', { haveCode: html`<em>${t('I have a code')}</em>`, code: html`<code class="us-code-text">${code}</code>` })}</p></details>
      <p><button type="button" class="btn us-done">${t('Done')}</button></p>`);
    document.body.append(dlg);
    const $d = (s) => dlg.querySelector(s);
    let taken = false, ending = false;
    const end = () => { ending = true; dlg.close(); };
    const taking = () => { taken = true; };
    const close = () => { if (taken || confirm(t('You have not copied the link, and it is not shown again. Close anyway?'))) end(); };
    $d('.us-copy').addEventListener('click', async (e) => {
      try { await navigator.clipboard.writeText(link); e.target.textContent = t('Copied: now send it'); taking(); } catch { $d('.us-link').select(); e.target.textContent = t('Select and copy it'); }
    });
    $d('.us-share')?.addEventListener('click', () => navigator.share({ text: t('Here is your link to {site}. Open it and choose a password. Your user name is {login}.', { site: document.querySelector('.brand-name, .brand')?.textContent.trim() || base, login }), url: link }).then(taking, () => {}));
    $d('.us-link').addEventListener('focus', (e) => e.target.select());
    dlg.addEventListener('copy', taking);
    $d('.us-other').addEventListener('toggle', taking);   // the code is told, not copied
    $d('.us-close').addEventListener('click', close);
    $d('.us-done').addEventListener('click', close);
    dlg.addEventListener('cancel', (e) => { if (e.cancelable) { e.preventDefault(); close(); } });
    window.addEventListener('hashchange', end);   // another page of the site
    dlg.addEventListener('close', () => {
      // a browser may close it on Escape or Back without letting the page say no: then it comes back, and asks
      if (!ending && !taken) { dlg.showModal(); close(); return; }
      window.removeEventListener('hashchange', end); dlg.remove(); if (opener?.isConnected) opener.focus();
    });
    dlg.showModal();
    $d('#us-i').focus();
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

  /** Someone who is no admin any more has a copy of the sign-in secrets: say what helps. */
  const warnBackup = (r, u) => { if (r?.tookBackup) alert(t('{name} has downloaded a backup with the sign-in secrets. With it they could still get in. Let the owner use “Sign everyone out” below: then it is worth nothing.', { name: u.name })); };
  $('.us-out-all').addEventListener('click', async (e) => {
    if (!confirm(t('Sign everyone out, on every device?'))) return;
    e.target.disabled = true;
    try {
      const { lost } = await api('/api/admin/users/sign-out-everyone', { method: 'POST', body: {} });
      $('.us-out-said').textContent = lost.length ? t('Done. These need a new invitation (Reset sign-in): {names}.', { names: lost.map((u) => u.name).join(', ') }) : t('Done. Everyone signs in again with their password.');
      await refresh();
    } catch (err) { $('.us-out-said').textContent = err.message; }
    e.target.disabled = false;
  });

  function renderList() {
    const me = state.me;
    $('.us-everyone').hidden = !me.owner;
    $('.us-list').innerHTML = String(state.users.length ? html`<table class="dt-table us-table"><thead><tr><th>${t('Name')}</th><th>${t('User name')}</th><th>${t('Role')}</th><th>${t('In the tree')}</th><th>${t('Last seen')}</th><th>${t('Added')}</th><th><span class="sr-only">${t('Actions')}</span></th></tr></thead><tbody>
      ${state.users.map((u) => {
        const self = me.userId === u.id, shut = u.owner && !self;   // nobody shuts the owner out
        return html`<tr data-id="${u.id}" class="${u.disabledAt ? 'us-off' : ''}">
          <td><input class="us-login us-name" value="${u.name}" maxlength="80" autocomplete="off" aria-label="${t('Name of {name}', { name: u.name })}">${self ? html` <span class="badge">${t('you')}</span>` : ''}${u.owner ? html` <span class="badge" title="${t('No other admin can turn off this account or change how it signs in.')}">${t('owner')}</span>` : ''}${u.disabledAt ? html` <span class="badge">${t('turned off')}</span>` : ''}${u.note ? html`<div class="muted small">${u.note}</div>` : ''}</td>
          <td class="us-sign"><input class="us-login" value="${u.login || ''}" maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="${t('User name of {name}', { name: u.name })}" ${u.disabledAt || shut ? 'disabled' : ''}>
            <div class="muted small">${u.hasPassword ? t('with a password') : u.setupUntil ? t('invited: the link works until {until}', { until: until(u.setupUntil) }) : u.hasCode ? t('with a personal code') : t('cannot sign in yet')}</div></td>
          <td><select class="us-role" aria-label="${t('Role of {name}', { name: u.name })}" ${self || shut || u.disabledAt ? 'disabled' : ''}>${state.roles.map((r) => html`<option value="${r}" ${r === u.role ? 'selected' : ''}>${roleName(r)}</option>`)}</select>
            ${u.role === 'contributor' && !u.disabledAt ? html`<span class="us-rights small">${RIGHTS.map(([k, l]) => html`<label><input type="checkbox" value="${k}" ${u.rights.includes(k) ? 'checked' : ''}> ${t(l)}</label>`)}</span>${u.rights.includes('review') && !u.rights.includes('research') ? html`<span class="us-line small">${lineCell(u)}</span>` : ''}` : ''}</td>
          <td class="us-person">${personCell(u)}</td>
          <td>${u.lastSeenAt ? shortDay(u.lastSeenAt) : html`<span class="muted">${t('never')}</span>`}</td>
          <td class="small">${shortDay(u.createdAt)}</td>
          <td class="dt-actions">
            <button type="button" class="btn btn-small btn-quiet us-reset" ${u.disabledAt || shut ? 'disabled' : ''}>${t('Reset sign-in')}</button>
            ${self || shut ? '' : html`<button type="button" class="btn btn-small btn-quiet us-toggle">${u.disabledAt ? t('Turn on') : t('Turn off')}</button>`}
            ${me.owner && !self && u.role === 'admin' && !u.disabledAt ? html`<button type="button" class="btn btn-small btn-quiet us-owner">${t('Make owner')}</button>` : ''}
            <a class="btn btn-small btn-quiet" href="#/admin/log?actor=${encodeURIComponent(`user:${u.id}`)}">${t('Changes')}</a></td></tr>`;
      })}</tbody></table>`
      : html`<p class="muted">${t('No personal accounts yet. Add yourself first as an admin, then the family.')}</p>`);
    app.querySelectorAll('.us-table tr[data-id]').forEach((tr) => {
      const id = tr.dataset.id;
      const u = state.users.find((x) => String(x.id) === id);
      tr.querySelector('.us-name').addEventListener('change', async (e) => {
        try { await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { name: e.target.value.trim() } }); await refresh(); }
        catch (err) { alert(err.message); await refresh(); }
      });
      tr.querySelector('.us-sign .us-login').addEventListener('change', async (e) => {
        try { await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { login: e.target.value.trim() || null } }); await refresh(); }
        catch (err) { alert(err.message); await refresh(); }
      });
      tr.querySelector('.us-role').addEventListener('change', async (e) => {
        try { warnBackup(await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { role: e.target.value } }), u); await refresh(); }
        catch (err) { alert(err.message); await refresh(); }
      });
      tr.querySelector('.us-rights')?.addEventListener('change', async (e) => {
        const rights = [...e.currentTarget.querySelectorAll('input:checked')].map((x) => x.value);
        try { await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { rights } }); await refresh(); }
        catch (err) { alert(err.message); await refresh(); }
      });
      // the family line a reviewer is kept to
      const lineBox = tr.querySelector('.us-line');
      const setLine = async (reviewLine) => {
        try { await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { reviewLine } }); await refresh(); }
        catch (err) { alert(err.message); }
      };
      lineBox?.addEventListener('click', (e) => {
        const li = e.target.closest('.pe-found li');
        if (li) return setLine(li.dataset.id);
        if (e.target.closest('[data-all]')) return setLine(null);
        if (e.target.closest('[data-cancel]')) return renderList();
        if (!e.target.closest('[data-choose]')) return;
        lineBox.innerHTML = String(html`<label for="us-l-${id}">${t('Only the family of')}</label>
          <input id="us-l-${id}" type="search" autocomplete="off" placeholder="${t('Type a name')}"><ul class="pe-found" role="listbox" aria-label="${t('Matching people')}"></ul>
          ${u.reviewLine ? html`<button type="button" class="linkish" data-all>${t('Everyone')}</button> · ` : ''}<button type="button" class="linkish" data-cancel>${t('Cancel')}</button>`);
        const input = lineBox.querySelector('input');
        input.focus();
        input.addEventListener('input', debounce(() => {
          const q = input.value.trim();
          lineBox.querySelector('.pe-found').innerHTML = String(html`${(q ? D.search(q, 8) : []).map((x) => html`<li role="option" tabindex="0" data-id="${x.id}">${D.displayName(x)} <span class="muted">${D.lifeYears(x)}</span></li>`)}`);
        }, 80));
      });
      lineBox?.addEventListener('keydown', (k) => { if (k.key === 'Enter' && k.target.matches('.pe-found li')) { k.preventDefault(); setLine(k.target.dataset.id); } });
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
        if (!confirm(t('Start the sign-in of {name} over? Their password and code stop working, they are signed out, and you get a setup code to give them.', { name: u.name }))) return;
        let login = u.login;
        if (!login) { login = prompt(t('Which user name should {name} have?', { name: u.name }))?.trim(); if (!login) return; }
        try {
          const r = await api(`/api/admin/users/${id}/reset-sign-in`, { method: 'POST', body: { login } });
          if (r.signedOut) { location.href = at('/login.html'); return; }
          reveal(r.user, r.setupCode, r.expiresAt); await refresh();
        } catch (err) { alert(err.message); }
      });
      tr.querySelector('.us-toggle')?.addEventListener('click', async () => {
        const off = !u.disabledAt;
        if (off && !confirm(t('Turn off the account of {name}? They are signed out and can no longer sign in. Their changes stay in the log.', { name: u.name }))) return;
        try { warnBackup(await api(`/api/admin/users/${id}/${off ? 'disable' : 'enable'}`, { method: 'POST', body: {} }), u); await refresh(); }
        catch (err) { alert(err.message); }
      });
      tr.querySelector('.us-owner')?.addEventListener('click', async () => {
        if (!confirm(t('Make {name} the owner of the site? You stay an admin, but only they can hand it on, sign everyone out or download a backup with the sign-in secrets.', { name: u.name }))) return;
        try { await api(`/api/admin/users/${id}/make-owner`, { method: 'POST', body: {} }); await refresh(); }
        catch (err) { alert(err.message); }
      });
    });
  }

  async function refresh() { state = await api('/api/admin/users'); renderList(); renderApps(); }

  // Claude (or another app) an admin connected to run research here: /mcp, server/connect.mjs
  N_('That app is not connected.');
  N_("This is the site's owner. Only they can change how they sign in."); N_("Only the site's owner can do that."); N_('Choose a password first (Your account): your personal code would stop working too.'); N_('Only an admin who can sign in can be the owner.');
  const WHY_OFF = {
    off: N_('Research from Claude is off. Turn it on with the setting research.remote = 1 on Admin → Settings.'),
    'no-url': N_('Research from Claude is on, but site.url is not set: set it on Admin → Settings to the address the site is opened at.'),
    'bad-url': N_('Research from Claude is on, but site.url is not an address.'),
    'under-path': N_('Research from Claude is on, but it needs the site at the root of its own domain, not under a path.'),
    'not-https': N_('Research from Claude is on, but site.url does not start with https://.'),
  };
  async function renderApps() {
    let c;
    try { c = await api('/api/admin/connections'); } catch (e) { $('.us-apps').textContent = e.message; return; }
    $('.us-apps').innerHTML = String(html`${c.on
      ? html`<p>${th('Claude can run research here: in claude.ai or a Claude app, add a custom connector with the address {url}; in Claude Code, {command}. You allow each one once, as an admin.', { url: html`<code>${c.url}</code>`, command: html`<code>claude mcp add --transport http familykeeper ${c.url}</code>` })}</p>`
      : html`<p class="muted">${t(WHY_OFF[c.problem] || WHY_OFF.off)}</p>`}
      ${c.apps.length ? html`<table class="dt-table us-apps-table"><thead><tr><th>${t('App')}</th><th>${t('Goes back to')}</th><th>${t('Allowed by')}</th><th>${t('Since')}</th><th>${t('Last used')}</th><th><span class="sr-only">${t('Actions')}</span></th></tr></thead><tbody>
        ${c.apps.map((a) => html`<tr data-app="${a.id}"><td><strong>${a.name}</strong></td><td class="small">${a.redirectHost || ''}</td><td>${a.by}</td><td class="small">${shortDay(a.since)}</td>
          <td>${a.lastUsed ? shortDay(a.lastUsed) : html`<span class="muted">${t('never')}</span>`}</td>
          <td class="dt-actions"><button type="button" class="btn btn-small btn-quiet us-disconnect">${t('Disconnect')}</button></td></tr>`)}</tbody></table>`
        : c.on ? html`<p class="muted">${t('No app is connected.')}</p>` : ''}`);
    app.querySelectorAll('.us-apps-table tr[data-app]').forEach((tr) => {
      const a = c.apps.find((x) => String(x.id) === tr.dataset.app);
      tr.querySelector('.us-disconnect').addEventListener('click', async () => {
        if (!confirm(t('Disconnect {app}? It can no longer use the site; connecting it again needs an admin to allow it.', { app: a.name }))) return;
        try { await api(`/api/admin/connections/${a.id}/disconnect`, { method: 'POST', body: {} }); await renderApps(); }
        catch (err) { alert(err.message); }
      });
    });
  }

  $('.us-add').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const r = await api('/api/admin/users', { method: 'POST', body: { name: fd.get('name'), login: fd.get('login'), role: fd.get('role'), note: fd.get('note') } });
      e.target.reset();
      $('.us-add-out').textContent = '';
      reveal(r.user, r.setupCode, r.expiresAt);
      await refresh();
    } catch (err) { $('.us-add-out').textContent = err.message; }
  });
  renderList();
  renderApps();
}
