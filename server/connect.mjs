// Research from anywhere: the research tools at <site.url>/mcp, for claude.ai, the Claude apps and Claude
// Code on any machine, signed in with OAuth (keeperkit/oauth). It is off until an admin turns it on
// (research.remote = 1) and site.url says where the site is: the address Claude is given and the issuer
// of its tokens.
//
// Connecting: Claude registers itself (or names its client metadata on claude.ai) and sends the person to
// /oauth/authorize. Signed in or not, they go on to Admin → Connect (/#/admin/connect/<id>, the sign-in
// page first), where an admin sees which app it is and where it goes back to, and allows or declines it.
// Only admins can connect an app, and an app acts for the admin who allowed it: it stops working when that
// admin is no longer one, is turned off, or has their sign-in reset (revokeAll), and a year after it was
// allowed (GRANT_DAYS), however much it is used. Admin → Users lists the connected apps, each with a button
// that disconnects it.
//
//   GET    /api/admin/connect/:id          the waiting request, as the page shows it
//   POST   /api/admin/connect/:id  {allow} answers it: { redirect }, where the browser goes next
//   GET    /api/admin/connections          { on, url, problem, apps }
//   POST   /api/admin/connections/:id/disconnect

import { createOAuth } from 'keeperkit/oauth';
import { researchMcp } from '../core/research/mcp.mjs';

const SCOPE = 'research';
const SCOPES = { [SCOPE]: 'Read the whole tree, living people included, and run research: fetch archive pages within their limits and record findings, notes and questions for an admin to review.' };
// an app is allowed for a year at most, then an admin allows it again
const GRANT_DAYS = 365;
const CLAUDE_CODE = 'https://claude.ai/oauth/claude-code-client-metadata';
const ours = (p) => p === '/mcp' || p.startsWith('/oauth/') || p.startsWith('/.well-known/oauth-');

export function createConnect({ svc, auth, trustProxy, version, json, readJson, base = '' }) {
  const { db } = svc;
  const mcp = researchMcp(db, { version });
  let made = { issuer: null, oauth: null };

  /** { issuer } when remote research is on, else { problem } saying why not. */
  function state() {
    if (db.setting('research.remote') !== '1') return { problem: 'off' };
    // Claude looks for the sign-in's metadata at the root of the domain, which is someone else's under a path
    if (base) return { problem: 'under-path' };
    const url = db.setting('site.url');
    if (!url) return { problem: 'no-url' };
    let u;
    try { u = new URL(url); } catch { return { problem: 'bad-url' }; }
    const loop = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loop)) return { problem: 'not-https' };
    return { issuer: u.origin };
  }
  // the grants are kept whether remote research is on or not, so they can be listed and ended either way
  function oauthFor(issuer) {
    if (made.issuer === issuer) return made.oauth;
    const oauth = createOAuth(db.raw, {
      issuer, resourceName: db.setting('site.title') || 'familykeeper', scopes: SCOPES, trustProxy, grantDays: GRANT_DAYS,
      onAuthorize: (req, res, request) => {
        const who = auth.principalFromRequest(req);
        const page = `/#/admin/connect/${encodeURIComponent(request.id)}`;
        res.writeHead(302, { Location: who?.role ? page : `/login.html${page.slice(1)}`, 'Cache-Control': 'no-store' });
        res.end();
      },
    });
    made = { issuer, oauth };
    return oauth;
  }
  const live = () => { const s = state(); return s.issuer ? oauthFor(s.issuer) : null; };
  const anyOAuth = () => live() || oauthFor(made.issuer || 'http://localhost');

  /** Who an app works for: the admin by their subject ("user:3"), while they still are one. */
  function adminOf(subject) {
    const m = /^user:(\d+)$/.exec(subject || '');
    const u = m && auth.getUser(m[1]);
    return u && !u.disabledAt && u.role === 'admin' ? u : null;
  }
  /** How a client is named in the change log, and how its rounds run. */
  function clientCtx(caller) {
    const name = caller.client.name || '';
    const code = caller.client.id === CLAUDE_CODE || /claude code/i.test(name);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'remote';
    return code
      ? { actor: 'agent:claude-code', runner: 'claude-code', subAgents: true, remote: true }
      : { actor: `agent:${slug === 'claude' ? 'claude-ai' : slug}`, runner: 'claude-ai', subAgents: false, remote: true };
  }

  /** The requests that are this module's (before the site's own cross-site check): true when answered. */
  async function handle(req, res, rawPath) {
    if (!ours(rawPath)) return false;
    const oauth = live();
    if (!oauth) {
      if (rawPath !== '/mcp') return false;
      json(res, 404, { error: 'Research from Claude is turned off on this site (research.remote).' });
      return true;
    }
    if (rawPath !== '/mcp') return oauth.handle(req, res);
    const caller = oauth.verify(req, { scope: SCOPE });
    if (!caller) return oauth.unauthorized(req, res);
    if (!adminOf(caller.subject)) { oauth.revokeAll(caller.subject); return oauth.unauthorized(req, res); }
    await mcp.handle(req, res, { ctx: { ...clientCtx(caller), site: state().issuer } });
    return true;
  }

  /** An admin is no longer one, is turned off or has their sign-in reset: their apps stop working. */
  function disconnectAll(userId, why, by) {
    const n = anyOAuth().revokeAll(`user:${Number(userId)}`);
    if (n) db.audit(by, 'connect.end-all', 'user', String(userId), { apps: n, why });
    return n;
  }

  const appView = (g) => ({ id: g.id, name: g.clientName || g.clientId, redirectHost: g.redirectHost, by: auth.getUser(String(g.subject).replace(/^user:/, ''))?.name || g.subject,
    since: g.createdAt, lastUsed: g.lastUsedAt, claudeCode: g.clientId === CLAUDE_CODE || /claude code/i.test(g.clientName || '') });

  /** /api/admin/connect… and /api/admin/connections…, for admins (the caller checked the role). */
  async function api(req, res, seg, who) {
    const m = req.method;
    if (seg[0] === 'connect' && seg[1]) {
      const oauth = live();
      if (!oauth) return json(res, 404, { error: 'Research from Claude is turned off on this site (research.remote).' });
      const request = oauth.request(seg[1]);
      if (!request) return json(res, 404, { error: 'This sign-in has expired or was answered already. Start it again from Claude.' });
      if (m === 'GET') return json(res, 200, { ...request, site: state().issuer });
      if (m === 'POST') {
        const { allow } = (await readJson(req)) || {};
        const c = request.client;
        if (!allow) {
          const r = oauth.deny(request.id);
          db.audit(who.actor, 'connect.decline', 'connect', c.id.slice(0, 200), { app: c.name, redirectHost: c.redirectHost });
          return json(res, 200, r);
        }
        const r = oauth.approve(request.id, { subject: who.actor, label: who.name });
        db.audit(who.actor, 'connect.allow', 'connect', c.id.slice(0, 200), { app: c.name, redirectHost: c.redirectHost });
        return json(res, 200, r);
      }
      return json(res, 405, { error: 'Not allowed' });
    }
    if (seg[0] === 'connections') {
      if (!seg[1] && m === 'GET') {
        const s = state();
        return json(res, 200, { on: Boolean(s.issuer), problem: s.problem || null, url: s.issuer ? `${s.issuer}/mcp` : null, apps: anyOAuth().grants().map(appView) });
      }
      if (/^\d+$/.test(seg[1] || '') && seg[2] === 'disconnect' && m === 'POST') {
        const g = anyOAuth().grants().find((x) => x.id === Number(seg[1]));
        if (!g) return json(res, 404, { error: 'That app is not connected.' });
        anyOAuth().revokeGrant(g.id);
        db.audit(who.actor, 'connect.end', 'connect', String(g.id), { app: g.clientName, redirectHost: g.redirectHost, by: g.subject });
        return json(res, 200, { ok: true });
      }
    }
    return null;
  }

  return { handle, api, disconnectAll, state };
}
