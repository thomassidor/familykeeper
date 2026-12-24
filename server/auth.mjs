// Sign-in. Everyone has their own account (the users table), with a role: viewer, contributor or admin,
// and signs in with a user name and a password. Every change they make is logged under their name.
// An admin adds someone with a user name and gets a setup code (shown once, good for a day): whoever
// signs in with it can only choose the password, then signs in normally. Personal codes, the older way,
// still work until their owner chooses a password. Codes are stored as an HMAC (to find the row) plus a
// scrypt hash, passwords as a scrypt hash.
//
// A session is a signed cookie: "u<user id>.<expiry>.<version>.<signature>". The role of a user is
// read from the database on every request, so a new role takes effect at once. Resetting a code or
// turning a user off bumps the version, which signs their sessions out.
//
// The codes, cookies and users are keeperkit's (createUsers), which makes them exactly as this file
// did before, so codes and sessions carried over. What is familykeeper's is here: the person link,
// e-mail digest and calendar link, the shape the API and the CLI use, and the audit-log names.

import crypto from 'node:crypto';
import { createLimiter as keeperLimiter, createSignInLimit, createUsers } from 'keeperkit/auth';

export const ROLES = ['viewer', 'contributor', 'admin'];
const RANK = { viewer: 1, contributor: 2, admin: 3 };
/** Whether `role` may do what `need` may do. */
export const atLeast = (role, need) => (RANK[role] || 0) >= (RANK[need] || 99);

const COOKIE = 'ft_session';
// marks a browser that has signed in to an account before (limitSignIns); it signs nobody in
const KNOWN_COOKIE = 'ft_known';
const DAYS = { viewer: 90, contributor: 60, admin: 30 };
// how the change log names entries made with the shared codes older versions had
const OLD_SHARED_ACTOR = { viewer: 'Shared viewer code', admin: 'Shared admin code' };

// keeperkit's errors in the site's words ("user name", not "login name"), by their code; the site
// translates these
const WORDS = {
  bad_login: () => 'A user name is 2 to 100 letters, digits or . _ @ + -, with no spaces.',
  login_taken: () => 'Someone else has that user name.',
  login_missing: () => 'Give them a user name first.',
  password_too_short: (e) => `A password needs at least ${e.min} characters.`,
  setup_expired: () => 'That setup code has expired.',
  busy: () => 'Too many sign-ins at once. Try again in a moment.',
};
async function inWords(fn) {
  try { return await fn(); } catch (e) { if (e && WORDS[e.code]) e.message = WORDS[e.code](e); throw e; }
}

/**
 * What an admin can let a contributor do besides, per person: `tree` looks after the tree (duplicates, places on the
 * map, photo dates), `research` runs the research (its plan and rounds, and all that waits; not its limits, sources and
 * mode), `review` answers what the research found (server/review.mjs), for one family line when reviewLine is set.
 */
export const RIGHTS = ['tree', 'research', 'review'];
const rightsOf = (r) => { if (r.role !== 'contributor' || !r.rights) return []; try { return JSON.parse(r.rights).filter((x) => RIGHTS.includes(x)); } catch { return []; } };
/** Whether `who` ({ role, rights }) may do what `right` is for. An admin may do everything. */
export const may = (who, right) => who?.role === 'admin' || Boolean(who?.role === 'contributor' && who.rights?.includes(right));

/** cookiePath: the path the site is under ("/demo/"), which its cookies are kept to. */
export function createAuth(db, { cookiePath = '/' } = {}) {
  let secret = db.setting('session_secret');
  if (!secret) { secret = crypto.randomBytes(32).toString('hex'); db.setSetting('session_secret', secret); }
  const make = () => createUsers(db.raw, {
    secret, roles: ROLES, cookieName: COOKIE, days: DAYS,
    // the calendar link's key is a secret; the e-mail address is the user's own business
    secretColumns: ['calendar_key', 'email'],
    // the cookie's Secure flag: any proxy that says HTTPS is believed, as before
    trustProxy: true,
  });
  let users = make();
  const q = (sql) => db.raw.prepare(sql);
  const st = { byId: q('SELECT * FROM users WHERE id = ?') };
  const must = (id) => {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    return u;
  };

  // ---------- a new site's owner ----------
  // A database nobody is in has no owner. The server makes the first admin account, without a password, and
  // shows a setup code where only whoever runs it can see it (its own output). The code lets them choose
  // their name, user name and password; until then the setting setup.admin says which account waits.
  const waiting = () => { const id = Number(db.setting('setup.admin')); return id && users.get(id) && !users.get(id).hasPassword ? id : null; };
  /** Whether the site is new and nobody has set it up yet. */
  const isUnclaimed = () => waiting() != null;
  /**
   * For the server's start: a fresh setup code for the owner-to-be of a new database: { setupCode, expiresAt,
   * made }. The last one shown is the one that works. Null once the site has an owner, and for every
   * database that had anybody in it before.
   */
  async function ownerSetup() {
    if (!waiting() && users.list().length) return null;
    const made = !waiting();
    const r = made ? await users.add({ name: 'Admin', role: 'admin', login: 'admin', setup: true }, 'server') : users.issueSetupCode(waiting());
    if (made) db.setSetting('setup.admin', r.user.id);
    return { user: publicUser(r.user), setupCode: r.setupCode, expiresAt: r.expiresAt, made };
  }

  /** Whether anyone can sign in as admin: an active admin account. */
  const hasAdmin = () => users.countAtLeast('admin') > 0;

  // ---------- people ----------
  // from keeperkit's user (the app's own columns are in .row) or a row of the table
  // A setup code's session (mustSetPassword) has no role: it may only choose the password (setup: true). The
  // new site's owner-to-be (owner: true) chooses their name and user name with it.
  const principalOf = (u) => ({ role: u.mustSetPassword ? null : u.role, setup: Boolean(u.mustSetPassword), ...(u.mustSetPassword && waiting() === u.id ? { owner: true } : {}), userId: u.id, name: u.name, actor: `user:${u.id}`,
    login: u.login ?? null, hasPassword: Boolean(u.hasPassword), hasCode: Boolean(u.hasCode),
    person: (u.row ?? u).person_id || null, claim: (u.row ?? u).person_claim || null, reviewLine: (u.row ?? u).review_line || null, rights: rightsOf({ role: u.role, rights: (u.row ?? u).rights }) });
  /** What an admin may see of a user (keeperkit's user, or a row of the table as it was): never the code columns. */
  const publicUser = (u) => {
    if (!u) return null;
    const r = u.row ?? u;
    return { id: u.id, name: u.name, role: u.role, note: u.note ?? null, createdAt: r.created_at, createdBy: r.created_by ?? null,
      disabledAt: r.disabled_at ?? null, lastSeenAt: r.last_seen_at ?? null, hasCode: u.row ? u.hasCode : Boolean(u.code_hash),
      login: u.login ?? null, hasPassword: u.row ? u.hasPassword : Boolean(u.password_hash),
      setupUntil: u.row ? u.setupExpiresAt : (u.setup_expires_at && Date.parse(u.setup_expires_at) > Date.now() ? u.setup_expires_at : null),
      person: r.person_id || null, claim: r.person_claim || null, reviewLine: r.review_line || null, rights: rightsOf({ role: u.role, rights: r.rights }) };
  };

  /**
   * Add a person who can sign in. With a user name (login) they get a setup code, to choose their password
   * with; without one, a personal code (the older way). Resolves { user, code, setupCode, expiresAt }: show
   * the code once, it is not kept.
   */
  const addUser = (fields, by = null) => inWords(() => addUserNow(fields, by));
  async function addUserNow({ name, role = 'viewer', note = null, login = null }, by = null) {
    const setup = Boolean(login && String(login).trim());
    const r = await users.add({ name, role, note, login: setup ? login : null, setup, code: !setup }, by);
    return { user: publicUser(setup ? users.get(r.user.id) : r.user), code: r.code, setupCode: r.setupCode ?? null, expiresAt: r.expiresAt ?? null };
  }
  /**
   * Start someone's sign-in over: their password and personal code stop working, they are signed out, and a
   * new setup code lets them choose a password (for `login`, given or the one they have). Returns
   * { user, setupCode, expiresAt }.
   */
  const resetSignIn = (id, opts = {}) => inWords(() => resetSignInNow(id, opts));
  async function resetSignInNow(id, { login } = {}) {
    if (login != null && String(login).trim()) users.update(id, { login });
    if (!users.get(id)?.login) throw Object.assign(new Error('Give them a user name first.'), { status: 400 });
    await users.setPassword(id, null);
    if (users.get(id).hasCode) users.removeCode(id);
    dropCalendar(id);
    const { user, setupCode, expiresAt } = users.issueSetupCode(id);
    return { user: publicUser(user), setupCode, expiresAt };
  }
  /**
   * A user's own user name and password: from a setup code's session (no current password asked), or signed
   * in, with the current password when they have one. Their personal code stops working and their other
   * sessions end. Resolves the principal to sign this browser in as again.
   */
  const setOwnSignIn = (id, fields) => inWords(() => setOwnSignInNow(id, fields));
  async function setOwnSignInNow(id, { name, login, password, current, setup = false, key = null }) {
    const u = users.get(id);
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    if (!setup && u.hasPassword && !(u.login && (await users.signInWithPassword(u.login, String(current ?? ''), { key })))) {
      throw Object.assign(new Error('That is not your current password.'), { status: 403, wrongPassword: true });
    }
    const owner = setup && waiting() === u.id;
    if (owner && !String(name || '').trim()) throw Object.assign(new Error('Write your name.'), { status: 400 });
    if (owner && !String(login || '').trim()) throw Object.assign(new Error('Choose a user name.'), { status: 400 });
    if (owner) users.update(id, { name: String(name).trim() });
    if (login != null && String(login).trim() && String(login).trim() !== u.login) users.update(id, { login });
    if (password != null && password !== '') await users.setPassword(id, String(password));
    else if (!users.get(id).hasPassword) throw Object.assign(new Error('Choose a password.'), { status: 400 });
    if (users.get(id).hasCode) users.removeCode(id);
    if (owner) db.deleteSetting('setup.admin');
    return principalOf(users.get(id));
  }
  /** A new code for a user; the old one stops working and their sessions end. */
  function resetCode(id) {
    const { user, code } = users.resetCode(id);
    dropCalendar(id);
    return { user: publicUser(user), code };
  }
  /** Change name, role, note or user name (login). Returns { before, after } (public views). */
  function updateUser(id, patch) {
    const p = Object.fromEntries(['name', 'role', 'note', 'login'].filter((k) => k in patch).map((k) => [k, patch[k]]));
    let r;
    try { r = users.update(id, p); } catch (e) { if (e && WORDS[e.code]) e.message = WORDS[e.code](e); throw e; }
    const { before, after } = r;
    return { before: publicUser(before), after: publicUser(after) };
  }
  const setDisabled = (id, disabled) => { const u = publicUser(users.setDisabled(id, disabled)); if (disabled) dropCalendar(id); return u; };
  /** Their calendar link stops working, as their sign-in does; Your account makes a new one. */
  const dropCalendar = (id) => db.raw.prepare('UPDATE users SET calendar_key = NULL WHERE id = ?').run(Number(id));

  // ---------- the owner: the admin no other admin can shut out ----------
  /** The owner's user id: whom the site was handed to, else the first admin who can sign in. null without one. */
  function ownerId() {
    const set = Number(db.setting('owner.user')) || null, u = set && st.byId.get(set);
    if (u && u.role === 'admin' && !u.disabled_at) return u.id;
    return db.raw.prepare("SELECT id FROM users WHERE role = 'admin' AND disabled_at IS NULL ORDER BY id LIMIT 1").get()?.id ?? null;
  }
  const isOwner = (id) => id != null && Number(id) === ownerId();
  /** Hand the site to another admin. */
  function setOwner(id) {
    const u = must(id);
    if (u.role !== 'admin' || u.disabled_at) throw Object.assign(new Error('Only an admin who can sign in can be the owner.'), { status: 400 });
    db.setSetting('owner.user', String(u.id));
    return publicUser(u);
  }
  /**
   * A new key for the sessions: everyone is signed out, on every device, and a cookie made with the old key (from
   * a copy of the database) is worth nothing. Personal codes and invitations are kept under the old key, so
   * they stop working; passwords do not. Returns the users who need a new invitation.
   */
  function signOutEveryone() {
    const own = db.raw.prepare('SELECT password_hash FROM users WHERE id = ?').get(ownerId() ?? 0);
    if (own && !own.password_hash) throw Object.assign(new Error('Choose a password first (Your account): your personal code would stop working too.'), { status: 400 });
    const lost = db.raw.prepare('SELECT * FROM users WHERE disabled_at IS NULL AND password_hash IS NULL AND (code_hash IS NOT NULL OR setup_hash IS NOT NULL)').all().map(publicUser);
    secret = crypto.randomBytes(32).toString('hex');
    db.raw.exec('BEGIN IMMEDIATE');
    try {
      db.setSetting('session_secret', secret);
      db.raw.exec('UPDATE users SET code_lookup = NULL, code_hash = NULL, setup_lookup = NULL, setup_hash = NULL, setup_expires_at = NULL, calendar_key = NULL, session_version = session_version + 1');
      db.raw.exec('COMMIT');
    } catch (e) { db.raw.exec('ROLLBACK'); secret = db.setting('session_secret'); throw e; }
    users = make();
    return lost;
  }
  /** What a contributor may do besides (RIGHTS); kept while they have another role, without effect. */
  function setRights(id, rights) {
    const u = must(id), list = RIGHTS.filter((x) => Array.isArray(rights) && rights.includes(x));
    db.raw.prepare('UPDATE users SET rights = ? WHERE id = ?').run(list.length ? JSON.stringify(list) : null, u.id);
    return { before: publicUser(u), after: publicUser(st.byId.get(u.id)) };
  }
  /** Keep a reviewer to one person's family line (null: everything). */
  function setReviewLine(id, person) {
    const u = must(id);
    db.raw.prepare('UPDATE users SET review_line = ? WHERE id = ?').run(person || null, u.id);
    return { before: publicUser(u), after: publicUser(st.byId.get(u.id)) };
  }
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
  function mailOf(id) { const u = st.byId.get(Number(id)); return u ? { email: u.email || null, digest: Boolean(u.digest), notify: Boolean(u.notify) } : null; }
  const languageOf = (id) => st.byId.get(Number(id))?.language || null;
  function setLanguageOf(id, code) { const u = must(id); db.raw.prepare('UPDATE users SET language = ? WHERE id = ?').run(code, u.id); u.language = code; }
  function setMail(id, { email, digest, notify }) {
    const u = must(id);
    const e = email == null ? u.email : String(email).trim().slice(0, 200) || null;
    if (e && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e)) throw Object.assign(new Error('That does not look like an e-mail address.'), { status: 400 });
    const want = digest == null ? Boolean(u.digest) : Boolean(digest);
    const tell = notify == null ? Boolean(u.notify) : Boolean(notify);
    if (tell && !e) throw Object.assign(new Error('Give an e-mail address for the e-mails.'), { status: 400 });
    if (want && !e) throw Object.assign(new Error('Give an e-mail address for the weekly e-mail.'), { status: 400 });
    db.raw.prepare('UPDATE users SET email = ?, digest = ?, notify = ? WHERE id = ?').run(e, want ? 1 : 0, tell ? 1 : 0, u.id);
    return mailOf(u.id);
  }
  /** Who gets the weekly e-mail: active users who asked for it. */
  const digestUsers = () => db.raw.prepare('SELECT id, name, email, person_id, language FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL').all();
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

  const listUsers = () => { const own = ownerId(); return users.list().map(publicUser).map((u) => (u.id === own ? { ...u, owner: true } : u)); };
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
  /**
   * The principal a sign-in is for, or null: { login, password }, or { code }: a setup code (the principal
   * then has setup: true and no role) or a personal code. A bare string is a code. `key` (the caller's
   * limitKey) is where the password check waits its turn; too many at once throw busy (503).
   */
  const signIn = (what, { key = null } = {}) => inWords(() => signInNow(what, key));
  async function signInNow(what, key) {
    const c = typeof what === 'string' ? { code: what } : what || {};
    let u = null;
    if (c.code != null) u = (await users.signInWithSetupCode(String(c.code))) || (await users.signInWithCode(String(c.code)));
    else if (c.login != null && c.password != null) u = await users.signInWithPassword(String(c.login), String(c.password), { key });
    return u ? principalOf(u) : null;
  }
  // keeperkit's cookies are for the whole domain; under a path they are kept to that path
  const here = (c) => c.replace('; Path=/;', `; Path=${cookiePath};`);
  /** The Set-Cookie value that signs `who` in on this browser (Secure over HTTPS); a setup session for setup: true. */
  const cookieFor = (req, who) => here(users.cookieFor(req, { id: who.userId, mustSetPassword: Boolean(who.setup) }));
  const clearCookie = (req) => here(users.clearCookie(req));
  /**
   * The limit on guessing at sign-in, by address and by account (keeperkit's createSignInLimit). It counts in
   * memory: make one, for as long as the server runs. trustProxy: whose X-Forwarded-For says who the visitor is.
   */
  const limitSignIns = ({ trustProxy = false } = {}) => {
    const l = createSignInLimit({ secret, trustProxy, cookieName: KNOWN_COOKIE });
    return { ...l, run: async (...a) => { const r = await l.run(...a); return { ...r, cookies: r.cookies.map(here) }; }, remember: (...a) => l.remember(...a).map(here) };
  };

  /** Who sent the request: { role, userId, name, actor, person, claim }, or null when not signed in. */
  function principalFromRequest(req) {
    const u = users.fromRequest(req);
    return u ? principalOf(u) : null;
  }
  const roleFromRequest = (req) => principalFromRequest(req)?.role || null;

  return {
    hasAdmin, isUnclaimed, ownerSetup, signIn, limitSignIns, cookieFor, clearCookie, principalFromRequest, roleFromRequest,
    addUser, resetCode, resetSignIn, setOwnSignIn, updateUser, setDisabled, setRights, setReviewLine, isOwner, setOwner, signOutEveryone, setPerson, setClaim, mailOf, setMail, languageOf, setLanguageOf, digestUsers, calendarPath, userForCalendar, listUsers, getUser, actorName,
  };
}

// Slows down guessing at the current password, where someone signed in changes theirs: at most `max` wrong
// ones per address in `windowMs` (keeperkit's limiter, without its growing wait). Signing in has a limit of
// its own (limitSignIns).
export function createLimiter(max = 10, windowMs = 15 * 60e3) {
  const l = keeperLimiter({ max, windowMs, backoffMs: 0, maxDelayMs: 0 });
  return { blocked: (ip) => l.wait(ip) > 0, fail: (ip) => l.fail(ip) };
}
