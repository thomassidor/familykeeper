// Your account: how you sign in (user name and password), who you are in the tree, a private calendar
// link with the family's birthdays and anniversaries, and the weekly e-mail. Data: /api/me/account;
// the user name and password: /api/me/sign-in.
import { html, t, th } from '../util.js';
import { N_ } from '../i18n.js';
import * as D from '../data.js';
import { api, whoAmI, roleName, helps, isGuest } from '../api.js';

export async function renderAccount(app) {
  const me = whoAmI();
  let st = await api('/api/me/account');
  app.innerHTML = String(html`<section class="adm acct-page" aria-labelledby="ac-h"><h1 id="ac-h" tabindex="-1">${t('Your account')}</h1>
    <p class="muted">${me.name} · ${roleName(me.role)}</p>
    <section class="panel" aria-labelledby="ac-s"><h2 id="ac-s" tabindex="-1">${t('Signing in')}</h2><div class="ac-sign"></div></section>
    <section class="panel" aria-labelledby="ac-p"><h2 id="ac-p">${t('You in the tree')}</h2><div class="ac-person"></div></section>
    <section class="panel" aria-labelledby="ac-c"><h2 id="ac-c">${t('Birthdays in your calendar')}</h2><div class="ac-cal"></div></section>
    <section class="panel" aria-labelledby="ac-m"><h2 id="ac-m">${t('E-mail')}</h2><div class="ac-mail"></div></section>
    ${helps() && !isGuest() ? html`<section class="panel" aria-labelledby="ac-g"><h2 id="ac-g">${t('The tree in another program')}</h2>
      <p>${t('A GEDCOM file has everybody in the tree with their dates, places and sources, and opens in any genealogy program. It has living people too: keep it in the family.')}</p>
      <p><a class="btn" href="api/export.ged" download>${t('Download the tree as GEDCOM')}</a></p></section>` : ''}
    ${me.countPages ? html`<section class="panel" aria-labelledby="ac-v"><h2 id="ac-v">${t('What the site counts')}</h2>
      <p>${t('The site counts which kinds of pages are opened, such as a person or the photos, with the time, the country and the kind of browser and device. It does not note who you are, which person or photo you looked at, or what you searched for.')}</p>
      <p class="muted small">${t('Those who run the site use it to see what is worth improving. Nothing is stored in your browser for it. If your browser asks sites not to track you, you are not counted.')}</p></section>` : ''}
  </section>`);
  const $ = (s) => app.querySelector(s);

  const mine = D.myPerson(), claim = D.person(me.claim);
  $('.ac-person').innerHTML = String(mine
    ? html`<p>${th('You are {name}. The tree starts from you, and every page says how that person is related to you.', { name: html`<a href="#/person/${encodeURIComponent(mine.id)}">${D.displayName(mine)}</a>` })}</p>`
    : claim ? html`<p>${th('You said you are {name}. An admin will confirm it.', { name: html`<a href="#/person/${encodeURIComponent(claim.id)}">${D.displayName(claim)}</a>` })}</p>`
    : html`<p>${th('The site does not know which person you are yet. Find yourself (the search at the top) and press {button} on your page.', { button: html`<strong>${t('This is me')}</strong>` })}</p>`);

  function drawCal() {
    const base = (st.siteUrl || new URL('.', document.baseURI).href).replace(/\/$/, '');
    const url = `${base}${st.calendar}`;
    $('.ac-cal').innerHTML = String(html`<p>${th('Subscribe to this link in your calendar app (Google Calendar: {google}; Apple Calendar: {apple}; Outlook: {outlook}). It has the birthdays of everyone living in the tree and the wedding anniversaries of living couples, and it keeps itself up to date.', { google: html`<em>${t('Other calendars → From URL')}</em>`, apple: html`<em>${t('File → New Calendar Subscription')}</em>`, outlook: html`<em>${t('Add calendar → Subscribe from web')}</em>` })}</p>
      <p class="ac-url"><input readonly value="${url}" aria-label="${t('Your calendar link')}"> <button type="button" class="btn btn-small" data-copy>${t('Copy')}</button> <a class="btn btn-small" href="${url.replace(/^https?:/, 'webcal:')}">${t('Open in calendar app')}</a></p>
      <p class="muted small">${th('The link is private to you: anyone who has it can see the dates. {button} (the old one stops working).', { button: html`<button type="button" class="linkish" data-renew>${t('Make a new link')}</button>` })}</p>`);
  }
  function drawMail(msg = '') {
    $('.ac-mail').innerHTML = String(st.mailOn ? html`<p>${t('Once a week: the birthdays and anniversaries coming up, and what the family added on the site.')}</p>
      <form class="ac-mailform pe-grid">
        <label class="pe-field wide" for="ac-email"><span>${t('Your e-mail address')}</span><input id="ac-email" name="email" type="email" autocomplete="email" maxlength="200" value="${st.email || ''}"></label>
        <label class="wide ac-check"><input type="checkbox" name="digest" ${st.digest ? 'checked' : ''}> ${t('Send me the weekly e-mail')}</label>
        <label class="wide ac-check"><input type="checkbox" name="notify" ${st.notify ? 'checked' : ''}> ${t('E-mail me when someone answers me or asks me something')}</label>
        <div class="wide"><button class="btn btn-primary">${t('Save')}</button> <span class="ac-out" aria-live="polite">${msg}</span></div>
      </form>`
      : html`<p class="muted">${t('The site cannot send e-mail yet: an admin sets that up (the mail settings).')}</p>`);
  }
  // what the server may answer here, so they are translated too
  N_('That is not your current password.'); N_('Someone else has that user name.'); N_('A user name is 2 to 100 letters, digits or . _ @ + -, with no spaces.'); N_('Choose a password.');
  function drawSign(msg = '') {
    const pw = st.hasPassword;
    // a suggestion for someone choosing their first user name: their first name
    const suggest = st.login || String(me.name || '').trim().split(/\s+/)[0].toLowerCase();
    $('.ac-sign').innerHTML = String(html`${pw
        ? html`<p>${th('You sign in with the user name {login} and your password.', { login: html`<strong>${st.login}</strong>` })}</p>`
        : html`<p class="ac-nudge">${t('You still sign in with a personal code. Choose a user name and a password instead: the code then stops working.')}</p>`}
      <form class="ac-signform pe-grid">
        <label class="pe-field" for="ac-login"><span>${t('User name')}</span><input id="ac-login" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="100" required value="${suggest}"></label>
        ${pw ? html`<label class="pe-field" for="ac-cur"><span>${t('Current password')}</span><input id="ac-cur" name="current" type="password" autocomplete="current-password" required></label>` : ''}
        <label class="pe-field" for="ac-new1"><span>${pw ? t('New password') : t('Password')} ${pw ? html`<span class="muted">${t('(leave empty to keep it)')}</span>` : ''}</span><input id="ac-new1" name="password" type="password" autocomplete="new-password" minlength="10" ${pw ? '' : 'required'}></label>
        <label class="pe-field" for="ac-new2"><span>${t('The same password again')}</span><input id="ac-new2" name="password2" type="password" autocomplete="new-password" minlength="10" ${pw ? '' : 'required'}></label>
        <p class="wide muted small">${t('At least 10 characters. A few words in a row are easy to remember.')}</p>
        <div class="wide"><button class="btn btn-primary">${t('Save')}</button> <span class="ac-sign-out" aria-live="polite">${msg}</span></div>
      </form>`);
  }
  drawSign(); drawCal(); drawMail();
  // just signed in with a personal code: here to choose a user name and password
  if (!st.hasPassword) $('#ac-s').focus({ preventScroll: true });

  app.addEventListener('click', async (e) => {
    if (e.target.closest('[data-copy]')) {
      const input = $('.ac-url input');
      try { await navigator.clipboard.writeText(input.value); e.target.textContent = t('Copied'); } catch { input.select(); }
    }
    if (e.target.closest('[data-renew]')) {
      if (!confirm(t('Make a new calendar link? Calendars that subscribed to the old one stop getting the dates.'))) return;
      st = await api('/api/me/account?renew=calendar', { method: 'POST', body: {} });
      drawCal();
    }
  });
  app.addEventListener('submit', async (e) => {
    if (e.target.matches('.ac-signform')) {
      e.preventDefault();
      const f = e.target, out = $('.ac-sign-out');
      if (f.password.value !== f.password2.value) { out.textContent = t('The two passwords are not the same.'); f.password2.select(); return; }
      try {
        const r = await api('/api/me/sign-in', { method: 'PUT', body: { login: f.login.value.trim(), password: f.password.value || undefined, current: f.current?.value } });
        st = { ...st, login: r.login, hasPassword: r.hasPassword, hasCode: false };
        drawSign(`✓ ${t('Saved. You sign in as {login} from now on.', { login: r.login })}`);
      } catch (err) { out.textContent = err.message; }
      return;
    }
    if (!e.target.matches('.ac-mailform')) return;
    e.preventDefault();
    const f = e.target;
    try {
      st = await api('/api/me/account', { method: 'PUT', body: { email: f.email.value, digest: f.digest.checked, notify: f.notify.checked } });
      drawMail(`✓ ${t('Saved')}`);
    } catch (err) { $('.ac-out').textContent = err.message; }
  });
}
