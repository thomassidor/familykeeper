// The sign-in page (login.html): a separate file so the Content-Security-Policy allows no inline scripts.
// Three forms: the user name and password; a code (a setup code, or a personal code from before); and,
// after a setup code, choosing the password. The public demo (familykeeper demo) has one of its own instead:
// a button to look around as a guest.
import { setLanguage, startLanguage, translatePage, t, tn, N_ } from './i18n.js';

// what the server may answer, so they are translated too
N_('That user name and password do not match.'); N_('That code is not right.'); N_('Too many wrong tries. Wait 15 minutes and try again.');
N_('Too many sign-ins at once. Try again in a moment.');
N_('That setup code has expired.'); N_('A password needs at least 10 characters.');

let title = null;
const forms = { guest: document.getElementById('guest'), pw: document.getElementById('pw'), code: document.getElementById('code-f'), setup: document.getElementById('setup') };
function show(name) {
  for (const [k, f] of Object.entries(forms)) f.hidden = k !== name;
  const f = forms[name];
  f.querySelector('.error').textContent = '';
  f.querySelector('input:not([hidden]), button').focus();
}
function showSetup({ login }) {
  document.getElementById('setup-login').textContent = login;
  document.getElementById('setup-user').value = login;
  show('setup');
}
// an app waiting to be allowed (Admin → Connect) goes first: it waits only a few minutes
const home = (account) => { location.href = account && !location.hash.startsWith('#/admin/connect/') ? './#/account' : './' + (location.hash || ''); };

fetch('api/title').then((r) => r.json()).then(async (r) => {
  title = r.title;
  if (r.guest) show('guest');
  await setLanguage(startLanguage(r.locale));
  translatePage();
  if (title) document.querySelector('h1').textContent = title;
  document.title = `${t('Sign in')} · ${title || t('Family tree')}`;
}).catch(() => {});
// back on the page in the middle of choosing a password (a setup code's session)
fetch('api/me').then((r) => r.json()).then((me) => { if (me.setup) showSetup(me.setup); }).catch(() => {});

document.addEventListener('click', async (e) => {
  const to = e.target.closest('[data-to]');
  if (to) show(to.dataset.to);
  if (e.target.closest('[data-signout]')) { await fetch('api/logout', { method: 'POST' }).catch(() => {}); show('pw'); }
});

/** How long to wait after wrong tries, from the seconds the server gives. */
const waitText = (s) => (s < 100
  ? tn(s, 'Too many wrong tries. Try again in {n} second.', 'Too many wrong tries. Try again in {n} seconds.')
  : t('Too many wrong tries. Try again in {n} minutes.', { n: Math.ceil(s / 60) }));
async function send(form, url, method, body) {
  const err = form.querySelector('.error'), btn = form.querySelector('button[type=submit]');
  err.textContent = ''; btn.disabled = true;
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    err.textContent = data.retryAfter ? waitText(data.retryAfter) : data.error ? t(data.error) : t('Could not sign in.');
  } catch { err.textContent = t('The server could not be reached.'); }
  finally { btn.disabled = false; }
  return null;
}

forms.guest.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await send(forms.guest, 'api/guest', 'POST', {})) home(false);
});
forms.pw.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = forms.pw;
  const r = await send(f, 'api/login', 'POST', { login: f.login.value.trim(), password: f.password.value });
  if (r) home(false); else f.password.select();
});
forms.code.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = forms.code;
  const r = await send(f, 'api/login', 'POST', { code: f.code.value });
  if (!r) { f.code.select(); return; }
  if (r.setup) {
    const me = await (await fetch('api/me')).json();
    showSetup(me.setup);
  } else home(!r.hasPassword);   // a personal code: choose a user name and password on Your account
});
forms.setup.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = forms.setup;
  if (f.password.value !== f.password2.value) { f.querySelector('.error').textContent = t('The two passwords are not the same.'); f.password2.select(); return; }
  const r = await send(f, 'api/me/sign-in', 'PUT', { password: f.password.value });
  if (r) home(false);
});
