// Your account (users with their own code): who you are in the tree, a private calendar link with the
// family's birthdays and anniversaries, and the weekly e-mail. Data: /api/me/account.
import { html } from '../util.js';
import * as D from '../data.js';
import { api, whoAmI, ROLE_LABEL } from '../api.js';

export async function renderAccount(app) {
  const me = whoAmI();
  if (!me.userId) {
    app.innerHTML = String(html`<section class="panel"><h1 tabindex="-1">Your account</h1><p>You are signed in with a shared code, so the site does not know who you are. Ask an admin for a code of your own.</p></section>`);
    return;
  }
  let st = await api('/api/me/account');
  app.innerHTML = String(html`<section class="adm acct-page" aria-labelledby="ac-h"><h1 id="ac-h" tabindex="-1">Your account</h1>
    <p class="muted">${me.name} · ${ROLE_LABEL[me.role] || me.role}</p>
    <section class="panel" aria-labelledby="ac-p"><h2 id="ac-p">You in the tree</h2><div class="ac-person"></div></section>
    <section class="panel" aria-labelledby="ac-c"><h2 id="ac-c">Birthdays in your calendar</h2><div class="ac-cal"></div></section>
    <section class="panel" aria-labelledby="ac-m"><h2 id="ac-m">The weekly e-mail</h2><div class="ac-mail"></div></section>
  </section>`);
  const $ = (s) => app.querySelector(s);

  const mine = D.myPerson(), claim = D.person(me.claim);
  $('.ac-person').innerHTML = String(mine
    ? html`<p>You are <a href="#/person/${encodeURIComponent(mine.id)}">${D.displayName(mine)}</a>. The tree starts from you, and every page says how that person is related to you.</p>`
    : claim ? html`<p>You said you are <a href="#/person/${encodeURIComponent(claim.id)}">${D.displayName(claim)}</a>. An admin will confirm it.</p>`
    : html`<p>The site does not know which person you are yet. Find yourself (the search at the top) and press <strong>This is me</strong> on your page.</p>`);

  function drawCal() {
    const base = (st.siteUrl || location.origin).replace(/\/$/, '');
    const url = `${base}${st.calendar}`;
    $('.ac-cal').innerHTML = String(html`<p>Subscribe to this link in your calendar app (Google Calendar: <em>Other calendars → From URL</em>; Apple Calendar: <em>File → New Calendar Subscription</em>; Outlook: <em>Add calendar → Subscribe from web</em>). It has the birthdays of everyone living in the tree and the wedding anniversaries of living couples, and it keeps itself up to date.</p>
      <p class="ac-url"><input readonly value="${url}" aria-label="Your calendar link"> <button type="button" class="btn btn-small" data-copy>Copy</button> <a class="btn btn-small" href="${url.replace(/^https?:/, 'webcal:')}">Open in calendar app</a></p>
      <p class="muted small">The link is private to you: anyone who has it can see the dates. <button type="button" class="linkish" data-renew>Make a new link</button> (the old one stops working).</p>`);
  }
  function drawMail(msg = '') {
    $('.ac-mail').innerHTML = String(st.mailOn ? html`<p>Once a week: the birthdays and anniversaries coming up, and what the family added on the site.</p>
      <form class="ac-mailform pe-grid">
        <label class="pe-field wide" for="ac-email"><span>Your e-mail address</span><input id="ac-email" name="email" type="email" autocomplete="email" maxlength="200" value="${st.email || ''}"></label>
        <label class="wide ac-check"><input type="checkbox" name="digest" ${st.digest ? 'checked' : ''}> Send me the weekly e-mail</label>
        <div class="wide"><button class="btn btn-primary">Save</button> <span class="ac-out" aria-live="polite">${msg}</span></div>
      </form>`
      : html`<p class="muted">The site cannot send e-mail yet: an admin sets that up (the mail settings).</p>`);
  }
  drawCal(); drawMail();

  app.addEventListener('click', async (e) => {
    if (e.target.closest('[data-copy]')) {
      const input = $('.ac-url input');
      try { await navigator.clipboard.writeText(input.value); e.target.textContent = 'Copied'; } catch { input.select(); }
    }
    if (e.target.closest('[data-renew]')) {
      if (!confirm('Make a new calendar link? Calendars that subscribed to the old one stop getting the dates.')) return;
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
      drawMail('✓ Saved');
    } catch (err) { $('.ac-out').textContent = err.message; }
  });
}
