// Sign-in. Everyone has their own code (the users table), with a role: viewer, contributor or admin.
// Every change they make is logged under their name. Codes are made and reset by an admin; a code is
// shown once and stored as an HMAC (to find the row) plus a scrypt hash.
//
// A session is a signed cookie: "u<user id>.<expiry>.<version>.<signature>". The role of a user is
// read from the database on every request, so a new role takes effect at once. Resetting a code or
// turning a user off bumps the version, which signs their sessions out.
//
// The codes, cookies and users are keeperkit's (createUsers), which makes them exactly as this file
// did before, so codes and sessions carried over. What is familykeeper's is here: the person link,
// e-mail digest and calendar link, the shape the API and the CLI use, and the audit-log names.

import crypto from 'node:crypto';
import { createLimiter as keeperLimiter, createUsers } from 'keeperkit/auth';

export const ROLES = ['viewer', 'contributor', 'admin'];
const RANK = { viewer: 1, contributor: 2, admin: 3 };
/** Whether `role` may do what `need` may do. */
export const atLeast = (role, need) => (RANK[role] || 0) >= (RANK[need] || 99);
export const ROLE_LABEL = { viewer: 'Viewer', contributor: 'Contributor', admin: 'Admin' };

const COOKIE = 'ft_session';
const DAYS = { viewer: 90, contributor: 60, admin: 30 };
// how the change log names entries made with the shared codes older versions had
const OLD_SHARED_ACTOR = { viewer: 'Shared viewer code', admin: 'Shared admin code' };

export function createAuth(db) {
  let secret = db.setting('session_secret');
  if (!secret) { secret = crypto.randomBytes(32).toString('hex'); db.setSetting('session_secret', secret); }
  const users = createUsers(db.raw, {
    secret, roles: ROLES, cookieName: COOKIE, days: DAYS,
    // the calendar link's key is a secret; the e-mail address is the user's own business
    secretColumns: ['calendar_key', 'email'],
    // the cookie's Secure flag: any proxy that says HTTPS is believed, as before
    trustProxy: true,
  });
  const q = (sql) => db.raw.prepare(sql);
  const st = { byId: q('SELECT * FROM users WHERE id = ?') };
  const must = (id) => {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    return u;
  };

  /** Whether anyone can sign in as admin: an active admin account. */
  const hasAdmin = () => users.countAtLeast('admin') > 0;

  // ---------- people ----------
  // from keeperkit's user (the app's own columns are in .row) or a row of the table
  const principalOf = (u) => ({ role: u.role, userId: u.id, name: u.name, actor: `user:${u.id}`, person: (u.row ?? u).person_id || null, claim: (u.row ?? u).person_claim || null });
  /** What an admin may see of a user (keeperkit's user, or a row of the table as it was): never the code columns. */
  const publicUser = (u) => {
    if (!u) return null;
    const r = u.row ?? u;
    return { id: u.id, name: u.name, role: u.role, note: u.note ?? null, createdAt: r.created_at, createdBy: r.created_by ?? null,
      disabledAt: r.disabled_at ?? null, lastSeenAt: r.last_seen_at ?? null, hasCode: u.row ? u.hasCode : Boolean(u.code_hash),
      person: r.person_id || null, claim: r.person_claim || null };
  };

  /** Add a person who can sign in. Resolves { user, code }: show the code once, it is not kept. */
  async function addUser({ name, role = 'viewer', note = null }, by = null) {
    const { user, code } = await users.add({ name, role, note, code: true }, by);
    return { user: publicUser(user), code };
  }
  /** A new code for a user; the old one stops working and their sessions end. */
  function resetCode(id) {
    const { user, code } = users.resetCode(id);
    return { user: publicUser(user), code };
  }
  /** Change name, role or note. Returns { before, after } (public views). */
  function updateUser(id, patch) {
    const p = Object.fromEntries(['name', 'role', 'note'].filter((k) => k in patch).map((k) => [k, patch[k]]));
    const { before, after } = users.update(id, p);
    return { before: publicUser(before), after: publicUser(after) };
  }
  const setDisabled = (id, disabled) => publicUser(users.setDisabled(id, disabled));
  /** Link a user to their person in the tree (null: no one), and drop a claim waiting. */
  function setPerson(id, person) {
    const u = must(id);
    db.raw.prepare('UPDATE users SET person_id = ?, person_claim = NULL WHERE id = ?').run(person || null, u.id);
    return { before: publicUser(u), after: publicUser(st.byId.get(u.id)) };
  }
  /** The user says they are this person (null: take it back); an admin confirms with setPerson. */
  function setClaim(id, person) {
    const u = must(id);
    db.raw.prepare('UPDATE users SET person_claim = ? WHERE id = ?').run(person || null, u.id);
    return publicUser(st.byId.get(u.id));
  }
  // ---------- e-mail digest and calendar link ----------
  /** { email, digest } for the user's own settings page. */
  function mailOf(id) { const u = st.byId.get(Number(id)); return u ? { email: u.email || null, digest: Boolean(u.digest) } : null; }
  function setMail(id, { email, digest }) {
    const u = must(id);
    const e = email == null ? u.email : String(email).trim().slice(0, 200) || null;
    if (e && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e)) throw Object.assign(new Error('That does not look like an e-mail address.'), { status: 400 });
    const want = digest == null ? Boolean(u.digest) : Boolean(digest);
    if (want && !e) throw Object.assign(new Error('Give an e-mail address for the weekly e-mail.'), { status: 400 });
    db.raw.prepare('UPDATE users SET email = ?, digest = ? WHERE id = ?').run(e, want ? 1 : 0, u.id);
    return mailOf(u.id);
  }
  /** Who gets the weekly e-mail: active users who asked for it. */
  const digestUsers = () => db.raw.prepare('SELECT id, name, email, person_id FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL').all();
  /** The user's private calendar link (/calendar/<id>-<key>.ics); a new key when asked, or when there is none. */
  function calendarPath(id, { renew = false } = {}) {
    const u = st.byId.get(Number(id));
    if (!u || u.disabled_at) return null;
    let key = u.calendar_key;
    if (!key || renew) { key = crypto.randomBytes(18).toString('base64url'); db.raw.prepare('UPDATE users SET calendar_key = ? WHERE id = ?').run(key, u.id); }
    return `/calendar/${u.id}-${key}.ics`;
  }
  /** The user a calendar link belongs to, or null (a wrong or renewed key, a user turned off). */
  function userForCalendar(id, key) {
    const u = st.byId.get(Number(id));
    if (!u || u.disabled_at || !u.calendar_key || typeof key !== 'string') return null;
    const a = Buffer.from(key), b = Buffer.from(u.calendar_key);
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? publicUser(u) : null;
  }

  const listUsers = () => users.list().map(publicUser);
  const getUser = (id) => publicUser(users.get(id));
  /** A display name for an audit-log actor: "user:3" → the user's name, "cli" → "Command line". */
  function actorName(actor) {
    if (/^user:\d+$/.test(actor || '')) return users.actorName(actor);
    if (OLD_SHARED_ACTOR[actor]) return OLD_SHARED_ACTOR[actor];
    if (actor === 'cli') return 'Command line';
    if (actor === 'server') return 'The server';
    if (/^cli:./.test(actor || '')) return `${actor.slice(4)} (command line)`;   // familykeeper … --by <name>
    return actor || '';
  }

  // ---------- signing in ----------
  /** The principal a code signs in as, or null. */
  async function signIn(code) {
    const u = await users.signInWithCode(code);
    return u ? principalOf(u) : null;
  }
  /** The Set-Cookie value that signs `who` in on this browser (Secure over HTTPS). */
  const cookieFor = (req, who) => users.cookieFor(req, { id: who.userId });
  const clearCookie = (req) => users.clearCookie(req);

  /** Who sent the request: { role, userId, name, actor, person, claim }, or null when not signed in. */
  function principalFromRequest(req) {
    const u = users.fromRequest(req);
    return u ? principalOf(u) : null;
  }
  const roleFromRequest = (req) => principalFromRequest(req)?.role || null;

  return {
    hasAdmin, signIn, cookieFor, clearCookie, principalFromRequest, roleFromRequest,
    addUser, resetCode, updateUser, setDisabled, setPerson, setClaim, mailOf, setMail, digestUsers, calendarPath, userForCalendar, listUsers, getUser, actorName,
  };
}

// Slows down guessing: at most `max` failed attempts per address in `windowMs` (keeperkit's limiter,
// without its growing wait: the sign-in route counts a try before it checks the code).
export function createLimiter(max = 10, windowMs = 15 * 60e3) {
  const l = keeperLimiter({ max, windowMs, backoffMs: 0, maxDelayMs: 0 });
  return { blocked: (ip) => l.wait(ip) > 0, fail: (ip) => l.fail(ip), ok: (ip) => l.ok(ip) };
}
