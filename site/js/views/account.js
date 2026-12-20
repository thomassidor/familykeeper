// Your account (users with their own code): who you are in the tree, a private calendar link with the
// family's birthdays and anniversaries, and the weekly e-mail. Data: /api/me/account.
import { html, t, th } from '../util.js';
import * as D from '../data.js';
import { api, whoAmI, ROLE_LABEL } from '../api.js';

export async function renderAccount(app) {
  const me = whoAmI();
  if (!me.userId) {
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">${t('Your account')}</h1><p>${t('You are signed in with a shared code, so the site does not know who you are. Ask an admin for a code of your own.')}</p></section>`);
    return;
  }
  let st = await api('/api/me/account');
  app.innerHTML = String(html`<section class="adm acct-page" aria-labelledby="ac-h"><h1 id="ac-h" tabindex="-1">${t('Your account')}</h1>
    <p class="muted">${me.name} · ${ROLE_LABEL[me.role] ? t(ROLE_LABEL[me.role]) : me.role}</p>
    <section class="panel" aria-labelledby="ac-p"><h2 id="ac-p">${t('You in the tree')}</h2><div class="ac-person"></div></section>
    <section class="panel" aria-labelledby="ac-c"><h2 id="ac-c">${t('Birthdays in your calendar')}</h2><div class="ac-cal"></div></section>
    <section class="panel" aria-labelledby="ac-m"><h2 id="ac-m">${t('The weekly e-mail')}</h2><div class="ac-mail"></div></section>
  </section>`);
  const $ = (s) => app.querySelector(s);

  const mine = D.myPerson(), claim = D.person(me.claim);
  $('.ac-person').innerHTML = String(mine
    ? html`<p>${th('You are {name}. The tree starts from you, and every page says how that person is related to you.', { name: html`<a href="#/person/${encodeURIComponent(mine.id)}">${D.displayName(mine)}</a>` })}</p>`
    : claim ? html`<p>${th('You said you are {name}. An admin will confirm it.', { name: html`<a href="#/person/${encodeURIComponent(claim.id)}">${D.displayName(claim)}</a>` })}</p>`
    : html`<p>${th('The site does not know which person you are yet. Find yourself (the search at the top) and press {button} on your page.', { button: html`<strong>${t('This is me')}</strong>` })}</p>`);

  function drawCal() {
    const base = (st.siteUrl || location.origin).replace(/\/$/, '');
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
        <div class="wide"><button class="btn btn-primary">${t('Save')}</button> <span class="ac-out" aria-live="polite">${msg}</span></div>
      </form>`
      : html`<p class="muted">${t('The site cannot send e-mail yet: an admin sets that up (the mail settings).')}</p>`);
  }
  drawCal(); drawMail();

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
    if (!e.target.matches('.ac-mailform')) return;
    e.preventDefault();
    const f = e.target;
    try {
      st = await api('/api/me/account', { method: 'PUT', body: { email: f.email.value, digest: f.digest.checked } });
      drawMail(`✓ ${t('Saved')}`);
    } catch (err) { $('.ac-out').textContent = err.message; }
  });
}
