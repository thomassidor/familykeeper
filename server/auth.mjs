// Sign-in. Everyone has their own code (the users table), with a role: viewer, contributor or admin.
// Every change they make is logged under their name. Codes are made and reset by an admin; a code is
// shown once and stored as an HMAC (to find the row) plus a scrypt hash.
//
// A session is a signed cookie: "u<user id>.<expiry>.<version>.<signature>". The role of a user is
// read from the database on every request, so a new role takes effect at once. Resetting a code or
// turning a user off bumps the version, which signs their sessions out.

import crypto from 'node:crypto';

export const ROLES = ['viewer', 'contributor', 'admin'];
const RANK = { viewer: 1, contributor: 2, admin: 3 };
/** Whether `role` may do what `need` may do. */
export const atLeast = (role, need) => (RANK[role] || 0) >= (RANK[need] || 99);
export const ROLE_LABEL = { viewer: 'Viewer', contributor: 'Contributor', admin: 'Admin' };

const COOKIE = 'ft_session';
const DAYS = { viewer: 90, contributor: 60, admin: 30 };
// personal codes: no letters that look alike (l/1, o/0, i)
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
// how the change log names entries made with the shared codes older versions had
const OLD_SHARED_ACTOR = { viewer: 'Shared viewer code', admin: 'Shared admin code' };

const hash = (code, salt) => crypto.scryptSync(String(code).normalize('NFKC'), salt, 32).toString('hex');
const now = () => new Date().toISOString();
/** A personal code as typed: case, spaces and dashes do not matter. */
const normalUserCode = (code) => String(code || '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');

function makeCode() {
  const bytes = crypto.randomBytes(12);
  const s = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

const cleanName = (name) => {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!n) throw Object.assign(new Error('Give the person a name.'), { status: 400 });
  if (n.length > 80) throw Object.assign(new Error('A name can be at most 80 characters.'), { status: 400 });
  return n;
};
const cleanRole = (role) => {
  if (!ROLES.includes(role)) throw Object.assign(new Error(`The role must be ${ROLES.join(', ')}.`), { status: 400 });
  return role;
};

export function createAuth(db) {
  let secret = db.setting('session_secret');
  if (!secret) { secret = crypto.randomBytes(32).toString('hex'); db.setSetting('session_secret', secret); }
  const sign = (s) => crypto.createHmac('sha256', secret).update(s).digest('base64url');
  const lookupOf = (code) => crypto.createHmac('sha256', secret).update(`user-code:${normalUserCode(code)}`).digest('hex');
  const q = (sql) => db.raw.prepare(sql);
  const st = {
    byLookup: q('SELECT * FROM users WHERE code_lookup = ?'),
    byId: q('SELECT * FROM users WHERE id = ?'),
    all: q('SELECT * FROM users ORDER BY disabled_at IS NOT NULL, name COLLATE NOCASE'),
    insert: q('INSERT INTO users (name, role, note, code_lookup, code_hash, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    setCode: q('UPDATE users SET code_lookup = ?, code_hash = ?, session_version = session_version + 1 WHERE id = ?'),
    update: q('UPDATE users SET name = ?, role = ?, note = ? WHERE id = ?'),
    disable: q('UPDATE users SET disabled_at = ?, session_version = session_version + 1 WHERE id = ?'),
    enable: q('UPDATE users SET disabled_at = NULL WHERE id = ?'),
    seen: q('UPDATE users SET last_seen_at = ? WHERE id = ?'),
    activeAdmins: q("SELECT COUNT(*) n FROM users WHERE disabled_at IS NULL AND role = 'admin'"),
  };

  /** Whether anyone can sign in as admin: an active admin account. */
  const hasAdmin = () => st.activeAdmins.get().n > 0;

  // ---------- people ----------
  const principalOf = (u) => ({ role: u.role, userId: u.id, name: u.name, actor: `user:${u.id}`, person: u.person_id || null, claim: u.person_claim || null });
  /** What an admin may see of a user: never the code columns. */
  const publicUser = (u) => u && ({ id: u.id, name: u.name, role: u.role, note: u.note, createdAt: u.created_at, createdBy: u.created_by,
    disabledAt: u.disabled_at, lastSeenAt: u.last_seen_at, hasCode: Boolean(u.code_hash), person: u.person_id || null, claim: u.person_claim || null });

  function newCodeFor() {
    for (;;) {
      const code = makeCode();
      if (!st.byLookup.get(lookupOf(code))) return code;
    }
  }
  const stored = (code) => { const salt = crypto.randomBytes(16).toString('hex'); return [lookupOf(code), `${salt}:${hash(normalUserCode(code), salt)}`]; };

  /** Add a person who can sign in. Returns { user, code }: show the code once, it is not kept. */
  function addUser({ name, role = 'viewer', note = null }, by = null) {
    const code = newCodeFor();
    const [lookup, h] = stored(code);
    const id = Number(st.insert.run(cleanName(name), cleanRole(role), note ? String(note).slice(0, 300) : null, lookup, h, now(), by).lastInsertRowid);
    return { user: publicUser(st.byId.get(id)), code };
  }
  /** A new code for a user; the old one stops working and their sessions end. */
  function resetCode(id) {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    const code = newCodeFor();
    st.setCode.run(...stored(code), u.id);
    return { user: publicUser(st.byId.get(u.id)), code };
  }
  /** Change name, role or note. Returns { before, after } (public views). */
  function updateUser(id, patch) {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    const name = 'name' in patch ? cleanName(patch.name) : u.name;
    const role = 'role' in patch ? cleanRole(patch.role) : u.role;
    const note = 'note' in patch ? (patch.note ? String(patch.note).slice(0, 300) : null) : u.note;
    st.update.run(name, role, note, u.id);
    return { before: publicUser(u), after: publicUser(st.byId.get(u.id)) };
  }
  function setDisabled(id, disabled) {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    if (disabled) st.disable.run(now(), u.id); else st.enable.run(u.id);
    return publicUser(st.byId.get(u.id));
  }
  /** Link a user to their person in the tree (null: no one), and drop a claim waiting. */
  function setPerson(id, person) {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    db.raw.prepare('UPDATE users SET person_id = ?, person_claim = NULL WHERE id = ?').run(person || null, u.id);
    return { before: publicUser(u), after: publicUser(st.byId.get(u.id)) };
  }
  /** The user says they are this person (null: take it back); an admin confirms with setPerson. */
  function setClaim(id, person) {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
    db.raw.prepare('UPDATE users SET person_claim = ? WHERE id = ?').run(person || null, u.id);
    return publicUser(st.byId.get(u.id));
  }
  // ---------- e-mail digest and calendar link ----------
  /** { email, digest } for the user's own settings page. */
  function mailOf(id) { const u = st.byId.get(Number(id)); return u ? { email: u.email || null, digest: Boolean(u.digest) } : null; }
  function setMail(id, { email, digest }) {
    const u = st.byId.get(Number(id));
    if (!u) throw Object.assign(new Error('No such user.'), { status: 404 });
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

  const listUsers = () => st.all.all().map(publicUser);
  const getUser = (id) => publicUser(st.byId.get(Number(id)));
  /** A display name for an audit-log actor: "user:3" → the user's name, "cli" → "Command line". */
  function actorName(actor) {
    const m = /^user:(\d+)$/.exec(actor || '');
    if (m) return st.byId.get(Number(m[1]))?.name || `user ${m[1]}`;
    if (OLD_SHARED_ACTOR[actor]) return OLD_SHARED_ACTOR[actor];
    if (actor === 'cli') return 'Command line';
    if (actor === 'server') return 'The server';
    if (/^cli:./.test(actor || '')) return `${actor.slice(4)} (command line)`;   // familykeeper … --by <name>
    return actor || '';
  }

  // ---------- signing in ----------
  /** The principal a code signs in as, or null. */
  function signIn(code) {
    const typed = String(code || '').trim();
    if (!typed) return null;
    const u = st.byLookup.get(lookupOf(typed));
    if (u?.code_hash && !u.disabled_at) {
      const [salt, h] = u.code_hash.split(':');
      const a = Buffer.from(hash(normalUserCode(typed), salt), 'hex'), b = Buffer.from(h, 'hex');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) { st.seen.run(now(), u.id); return principalOf(u); }
    }
    return null;
  }

  function cookieFor(who, secure) {
    const days = DAYS[who.role] || 30;
    const exp = Date.now() + days * 864e5;
    const body = `u${who.userId}.${exp}.${String(st.byId.get(who.userId)?.session_version ?? 0)}`;
    return `${COOKIE}=${body}.${sign(body)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${secure ? '; Secure' : ''}`;
  }
  const clearCookie = (secure) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;

  /** Who sent the request: { role, userId, name, actor, person, claim }, or null when not signed in. */
  function principalFromRequest(req) {
    const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    if (!m) return null;
    const parts = m[1].split('.');
    if (parts.length !== 4) return null;
    const [subject, exp, v, sig] = parts;
    // compared as bytes: a header can carry non-ASCII characters, which are longer in UTF-8 than in
    // string length, and timingSafeEqual throws on buffers of different lengths
    const got = Buffer.from(sig, 'utf8'), expect = Buffer.from(sign(`${subject}.${exp}.${v}`), 'utf8');
    if (got.length !== expect.length || !crypto.timingSafeEqual(got, expect)) return null;
    if (!(Number(exp) >= Date.now())) return null;
    const um = /^u(\d+)$/.exec(subject);
    if (!um) return null;   // also the sessions of the shared codes older versions had
    const u = st.byId.get(Number(um[1]));
    if (!u || u.disabled_at || String(u.session_version) !== v || !ROLES.includes(u.role)) return null;
    // last seen, at most every ten minutes
    if (!u.last_seen_at || Date.now() - Date.parse(u.last_seen_at) > 10 * 60e3) st.seen.run(now(), u.id);
    return principalOf(u);
  }
  const roleFromRequest = (req) => principalFromRequest(req)?.role || null;

  return {
    hasAdmin, signIn, cookieFor, clearCookie, principalFromRequest, roleFromRequest,
    addUser, resetCode, updateUser, setDisabled, setPerson, setClaim, mailOf, setMail, digestUsers, calendarPath, userForCalendar, listUsers, getUser, actorName,
  };
}

// Slows down guessing: at most `max` failed attempts per address in `windowMs`.
export function createLimiter(max = 10, windowMs = 15 * 60e3) {
  const fails = new Map();
  return {
    blocked(ip) {
      const f = fails.get(ip);
      if (!f) return false;
      if (Date.now() - f.first > windowMs) { fails.delete(ip); return false; }
      return f.count >= max;
    },
    fail(ip) {
      // forget addresses whose window has passed, so the map cannot grow without end
      if (fails.size > 10000) for (const [k, v] of fails) if (Date.now() - v.first > windowMs) fails.delete(k);
      const f = fails.get(ip);
      if (!f || Date.now() - f.first > windowMs) fails.set(ip, { first: Date.now(), count: 1 });
      else f.count++;
    },
    ok(ip) { fails.delete(ip); },
  };
}
