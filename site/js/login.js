// The sign-in page (login.html): a separate file so the Content-Security-Policy allows no inline scripts.
fetch('/api/title').then((r) => r.json()).then(({ title }) => {
  if (title) { document.querySelector('h1').textContent = title; document.title = `Sign in · ${title}`; }
}).catch(() => {});
const f = document.getElementById('f'), err = document.getElementById('err'), btn = f.querySelector('button');
f.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.textContent = ''; btn.disabled = true;
  try {
    const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: f.code.value }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { location.href = '/' + (location.hash || ''); return; }
    err.textContent = data.error || 'Could not sign in.';
    f.code.select();
  } catch { err.textContent = 'The server could not be reached.'; }
  btn.disabled = false;
});
