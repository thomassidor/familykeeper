// Sign-in with two shared codes: one for viewers, one for admins.
// Codes are stored as scrypt hashes; a session is a signed cookie holding the role and an expiry.
// Changing a code bumps a version number, which signs everyone with that role out.

import crypto from 'node:crypto';

export const ROLES = ['viewer', 'admin'];
const COOKIE = 'ft_session';
const DAYS = { viewer: 90, admin: 30 };

const hash = (code, salt) => crypto.scryptSync(String(code).normalize('NFKC'), salt, 32).toString('hex');

export function createAuth(db) {
  let secret = db.setting('session_secret');
  if (!secret) { secret = crypto.randomBytes(32).toString('hex'); db.setSetting('session_secret', secret); }
  const sign = (s) => crypto.createHmac('sha256', secret).update(s).digest('base64url');

  function setCode(role, code) {
    if (!ROLES.includes(role)) throw new Error(`role must be ${ROLES.join(' or ')}`);
    code = String(code || '').trim();
    if (code.length < 4) throw new Error('a code needs at least 4 characters');
    const other = role === 'admin' ? 'viewer' : 'admin';
    if (checkRole(other, code)) throw new Error(`the ${role} code must differ from the ${other} code`);
    const salt = crypto.randomBytes(16).toString('hex');
    db.setSetting(`code_${role}`, `${salt}:${hash(code, salt)}`);
    db.setSetting(`code_${role}_version`, Number(db.setting(`code_${role}_version`) || 0) + 1);
  }
  function checkRole(role, code) {
    const stored = db.setting(`code_${role}`);
    if (!stored) return false;
    const [salt, h] = stored.split(':');
    const a = Buffer.from(hash(code, salt), 'hex'), b = Buffer.from(h, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const hasCodes = () => ROLES.every((r) => db.setting(`code_${r}`));

  /** The role a code signs in as, or null. The admin code is checked first. */
  const roleForCode = (code) => (checkRole('admin', code) ? 'admin' : checkRole('viewer', code) ? 'viewer' : null);

  function cookieFor(role, secure) {
    const exp = Date.now() + DAYS[role] * 864e5;
    const v = db.setting(`code_${role}_version`) || '0';
    const body = `${role}.${exp}.${v}`;
    return `${COOKIE}=${body}.${sign(body)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS[role] * 86400}${secure ? '; Secure' : ''}`;
  }
  const clearCookie = (secure) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;

  function roleFromRequest(req) {
    const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    if (!m) return null;
    const parts = m[1].split('.');
    if (parts.length !== 4) return null;
    const [role, exp, v, sig] = parts;
    const expect = sign(`${role}.${exp}.${v}`);
    if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
    if (!ROLES.includes(role) || Number(exp) < Date.now()) return null;
    if (String(db.setting(`code_${role}_version`) || '0') !== v) return null;
    return role;
  }

  return { setCode, hasCodes, roleForCode, cookieFor, clearCookie, roleFromRequest };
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
      const f = fails.get(ip);
      if (!f || Date.now() - f.first > windowMs) fails.set(ip, { first: Date.now(), count: 1 });
      else f.count++;
    },
    ok(ip) { fails.delete(ip); },
  };
}
