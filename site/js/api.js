// Talks to the family-tree server (server/server.mjs). When the site is opened from a plain
// static server there is no API: then everything works read-only, without sign-in or admin pages.

let role = null, server = false;

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && path !== '/api/login') { location.href = '/login.html'; throw new Error('Signed out'); }
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

/** Ask the server who we are. Returns false when there is no server (static preview). */
export async function connect() {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return false;
    role = (await res.json()).role;
    server = true;
    return true;
  } catch { return false; }
}

export const hasServer = () => server;
export const currentRole = () => role;
export const isAdmin = () => role === 'admin';
export async function signOut() {
  await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
  location.href = '/login.html';
}
