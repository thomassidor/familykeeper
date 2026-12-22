// The sign-in page (login.html): a separate file so the Content-Security-Policy allows no inline scripts.
// Three forms: the user name and password; a code (a setup code, or a personal code from before); and,
// after a setup code, choosing the password. A link with a code in it (login.html#code=…, from Admin → Users)
// goes straight there; the code stays in the browser's address, is never sent as part of one, and is taken out of it at once.
// On a new site the link from the server's start does the same for its owner, who also chooses a name. The public demo (familykeeper demo) has one of its own instead:
// a button to look around as a guest.
import { setLanguage, startLanguage, translatePage, t, tn, N_ } from './i18n.js';

// what the server may answer, so they are translated too
N_('That user name and password do not match.'); N_('That code is not right.'); N_('Too many wrong tries. Wait 15 minutes and try again.');
N_('Too many sign-ins at once. Try again in a moment.');
N_('Write your name.'); N_('Choose a user name.'); N_('A user name is 2 to 100 letters, digits or . _ @ + -, with no spaces.');
N_('That setup code has expired.'); N_('A password needs at least 10 characters.');

let title = null, unclaimed = false;
const forms = { guest: document.getElementById('guest'), pw: document.getElementById('pw'), code: document.getElementById('code-f'), setup: document.getElementById('setup'), owner: document.getElementById('owner'), unclaimed: document.getElementById('unclaimed') };
// the code in the link, if this is one
const linked = /^#code=([\w-]{4,40})$/.exec(location.hash)?.[1] || null;
if (linked) history.replaceState(null, '', location.pathname + location.search);
// such a link opened in a tab that shows this page already only changes the part after #: start over with it
addEventListener('hashchange', () => { if (/^#code=/.test(location.hash)) location.reload(); });
function show(name) {
  for (const [k, f] of Object.entries(forms)) f.hidden = k !== name;
  const f = forms[name];
  f.querySelector('.error').textContent = '';
  f.querySelector('input:not([hidden]), button').focus();
}
function showSetup({ login, owner, title: name }) {
  if (owner) { show('owner'); if (name) forms.owner.elements.title.value ||= name; return; }
  document.getElementById('setup-login').textContent = login;
  document.getElementById('setup-user').value = login;
  show('setup');
}
// an app waiting to be allowed (Admin → Connect) goes first: it waits only a few minutes
const home = (account) => { location.href = account && !location.hash.startsWith('#/admin/connect/') ? './#/account' : './' + (location.hash || ''); };

fetch('api/title').then((r) => r.json()).then(async (r) => {
  title = r.title;
  if (r.guest) show('guest');
  unclaimed = Boolean(r.unclaimed);
  if (r.unclaimed && !linked && !forms.pw.hidden) show('unclaimed');
  await setLanguage(startLanguage(r.locale));
  translatePage();
  if (title) document.querySelector('h1').textContent = title;
  document.title = `${t('Sign in')} · ${title || t('Family tree')}`;
}).catch(() => {});
// back on the page in the middle of choosing a password (a setup code's session)
if (!linked) fetch('api/me').then((r) => r.json()).then((me) => { if (me.setup) showSetup(me.setup); }).catch(() => {});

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
  if (!r) {
    const err = f.querySelector('.error');
    if (f.code.value === linked && err.textContent === t('That code is not right.')) err.textContent = unclaimed ? t('This link is too old. Start familykeeper again: it shows a new one.') : t('This link was used already, or it is too old. Ask whoever sent it for a new one.');
    f.code.select();
    return;
  }
  if (r.setup) {
    const me = await (await fetch('api/me')).json();
    showSetup(me.setup);
  } else home(!r.hasPassword);   // a personal code: choose a user name and password on Your account
});
if (linked) useLink();
async function useLink() {
  // somebody signed in here is not signed out without being asked: the site itself says what the link is (app.js)
  const me = await fetch('api/me').then((r) => r.json()).catch(() => ({}));
  if (me.role) { location.href = `./#code=${linked}`; return; }
  show('code');
  forms.code.elements.code.value = linked;
  forms.code.requestSubmit();
}
forms.owner.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = forms.owner;
  if (f.password.value !== f.password2.value) { f.querySelector('.error').textContent = t('The two passwords are not the same.'); f.password2.select(); return; }
  // by f.elements: f.name and f.title are the form's own attributes
  const v = (n) => f.elements[n].value;
  const r = await send(f, 'api/me/sign-in', 'PUT', { name: v('name').trim(), login: v('login').trim(), password: v('password'), title: v('title').trim() });
  if (r) home(false);
});
forms.setup.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = forms.setup;
  if (f.password.value !== f.password2.value) { f.querySelector('.error').textContent = t('The two passwords are not the same.'); f.password2.select(); return; }
  const r = await send(f, 'api/me/sign-in', 'PUT', { password: f.password.value });
  if (r) home(false);
});
