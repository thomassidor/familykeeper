// Talks to the family-tree server (server/server.mjs). When the site is opened from a plain
// static server there is no API: then everything works read-only, without sign-in or admin pages.

import { t, N_, sayError, language } from './i18n.js';

let me = { role: null }, server = false;

/**
 * An address on this server ("/api/me") as the browser must ask for it: relative to the page, which is always
 * in the site's own folder. So the site works at the root of a domain and under a path like /demo alike.
 */
export const at = (path) => path.replace(/^\/+/, '') || './';

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(at(path), {
    method,
    headers: { 'Accept-Language': language(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && path !== '/api/login') { location.href = at('/login.html'); throw new Error('Signed out'); }
  // the server's messages are in English (i18n/da-errors.js has them in Danish)
  if (!res.ok) throw Object.assign(new Error(data?.error ? await sayError(data.error) : `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

/**
 * Start a GET before connect() has said whether there is a server (the page start). Returns a
 * function that gives its data the way api() would; asked again through api() when the early answer
 * is not a good one, so errors (and a sign-in that ran out) are handled exactly as api() does.
 */
export function early(path) {
  const res = fetch(at(path), { credentials: 'same-origin' }).catch(() => null);
  return async () => {
    const r = await res;
    if (r?.ok && (r.headers.get('content-type') || '').includes('json')) { try { return await r.json(); } catch { /* below */ } }
    return api(path);
  };
}

/** Ask the server who we are. Returns false when there is no server (static preview). */
export async function connect() {
  try {
    const res = await fetch(at('/api/me'), { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return false;
    me = await res.json();
    server = true;
    return true;
  } catch { return false; }
}

/** The roles' names: show them with roleName(role). */
const ROLE_LABEL = { viewer: N_('Viewer'), contributor: N_('Contributor'), admin: N_('Administrator') };
export const roleName = (r) => (ROLE_LABEL[r] ? t(ROLE_LABEL[r]) : r);
export const hasServer = () => server;
export const currentRole = () => me.role;
/** { role, name, userId, guest, canEdit, live, person, claim } from /api/me. */
export const whoAmI = () => me;
export const isAdmin = () => me.role === 'admin';
/** An admin, or a contributor who was given this besides: 'tree' (duplicates, places, photo dates) or 'research'. */
export const may = (right) => isAdmin() || Boolean(me.rights?.includes(right));
/** Looking around the public demo (familykeeper demo): sees the whole site and writes nothing. */
export const isGuest = () => Boolean(me.guest);
/** Contributors and admins: they answer what waits, mark people in photos and see the history. */
export const helps = () => me.role === 'contributor' || me.role === 'admin';
/** They add people and change details too, once the tree is kept in the database (the server says so). */
export const canEdit = () => helps() && me.canEdit !== false;
/** Viewers send photos, which wait for a contributor. */
export const canSend = () => Boolean(me.canSend);
/** Whether an edit shows at once (the server reads the tree from the database) or after the next build. */
export const isLive = () => Boolean(me.live);
/** Take it off the site: an admin, or whoever added it. (What it shows, when and who is in it: canEdit().) */
export const mayRemoveFile = (m) => isAdmin() || (m?.origin === 'upload' && Boolean(m.uploadedByActor) && m.uploadedByActor === `user:${me.userId}`);
export async function signOut() {
  await fetch(at('/api/logout'), { method: 'POST', credentials: 'same-origin' });
  location.href = at('/login.html');
}
