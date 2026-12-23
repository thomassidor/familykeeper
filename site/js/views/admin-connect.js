// Admin → Connect: Claude (or another app) asks to run research on this site. The admin sees which app it is,
// where it goes back to and what it may do, and allows or declines it (server/connect.mjs). Allowed, the app
// acts for this admin until it is disconnected on Admin → Users. Data: /api/admin/connect/<id>
import { html, t, th } from '../util.js';
import { N_ } from '../i18n.js';
import { api } from '../api.js';

// what the server may say here (server/connect.mjs), so it is translated too
N_('This sign-in has expired or was answered already. Start it again from Claude.'); N_('Research from Claude is turned off on this site (research.remote).');
N_('Read the whole tree, living people included, and run research: fetch archive pages within their limits and record findings, notes and questions for an admin to review.');

// where Claude's own sign-ins go back to: claude.ai and claude.com (the web and the apps)
const CLAUDE = /(^|\.)claude\.(ai|com)$/;

export async function renderAdminConnect(app, id) {
  let r;
  try { r = await api(`/api/admin/connect/${encodeURIComponent(id)}`); }
  catch (e) {
    app.innerHTML = String(html`<section class="adm adm-connect"><h1 tabindex="-1">${t('Connect an app')}</h1><section class="panel"><p>${e.message}</p></section></section>`);
    return;
  }
  const c = r.client;
  const host = c.redirectHost.replace(/:\d+$/, '');
  const known = c.loopback || CLAUDE.test(host) || (c.host && CLAUDE.test(c.host));
  app.innerHTML = String(html`<section class="adm adm-connect" aria-labelledby="cn-h">
    <h1 id="cn-h" tabindex="-1">${t('Connect {app} to this site?', { app: c.name })}</h1>
    <section class="panel"><p>${c.loopback
      ? t('It goes back to a program on your own computer (Claude Code), at {where}.', { where: c.redirectHost })
      : th('It goes back to {where}.', { where: html`<strong>${c.redirectHost}</strong>` })}
      ${c.kind === 'metadata' ? th('Its details come from {host}.', { host: html`<strong>${c.host}</strong>` }) : ''}</p>
    ${known ? '' : html`<p class="notice warn"><strong>${t('This is not Claude.')}</strong> ${t('Allow it only if you started this sign-in yourself, from an app you trust.')}</p>`}
    <p>${t('Allowed, it may:')}</p>
    <ul>${r.scopes.map((s) => html`<li>${t(s.description)}</li>`)}</ul>
    <p class="muted">${t('It works in your name, and every change it makes shows in the change log as an agent\'s. Research findings still wait for you to review them. It has to be allowed again after a year. Disconnect it any time on Admin → Users.')}</p>
    <p class="cn-actions"><button type="button" class="btn btn-primary" data-allow>${t('Allow')}</button> <button type="button" class="btn" data-deny>${t('Decline')}</button></p>
    <p class="cn-out" aria-live="polite"></p></section>
  </section>`);
  const answer = async (allow) => {
    app.querySelectorAll('.cn-actions button').forEach((b) => { b.disabled = true; });
    try {
      const { redirect } = await api(`/api/admin/connect/${encodeURIComponent(id)}`, { method: 'POST', body: { allow } });
      app.querySelector('.cn-out').textContent = allow ? t('Allowed. Going back to the app…') : t('Declined. Going back to the app…');
      location.href = redirect;
    } catch (e) {
      app.querySelector('.cn-out').textContent = e.message;
    }
  };
  app.querySelector('[data-allow]').addEventListener('click', () => answer(true));
  app.querySelector('[data-deny]').addEventListener('click', () => answer(false));
}
