// /api/admin/users/… and /api/admin/log: Admin → Users and Admin → Change log.
//
//   GET    users                       everyone who can sign in
//   POST   users          {name, login, role, note}   add a person; the answer holds their setup code (with
//                         a user name, login) or personal code (without), shown once
//   PATCH  users/:id      {name, login, role, note, person}   person: their own person in the tree (null: none)
//   POST   users/:id/claim/reject     turn down the person a user said is them
//   POST   users/:id/reset-sign-in {login}   password and code stop working; answers with a setup code, once
//   POST   users/:id/disable | enable | reset-code    (reset-code: a new personal code, the older way)
//   POST   users/:id/make-owner        the owner hands the site to another admin
//   POST   users/sign-out-everyone     a new key for the sessions (the owner): answers with who needs a new invitation
//   GET    log?actor&action&entity&entityId&before&limit   the audit log, newest first, with names

import { ROLES } from './auth.mjs';
import { revertable, undoneBy } from '../core/revert.mjs';
import { shownDetail } from '../core/merge-people.mjs';

export function createUsersApi({ svc, auth, json, readJson, connect = null }) {
  const { db } = svc;
  const actorName = (a) => auth.actorName(a);
  /** Did they download a backup with the sign-in secrets? With one, a cookie can be made for anybody, until a new key. */
  const tookBackup = (id) => {
    const at = db.raw.prepare("SELECT at FROM audit_log WHERE action = 'backup.download' AND actor = ? AND COALESCE(json_extract(detail, '$.noSecrets'), 0) = 0 ORDER BY id DESC LIMIT 1").get(`user:${Number(id)}`)?.at;
    return Boolean(at && !db.raw.prepare("SELECT 1 FROM audit_log WHERE action = 'user.sign-out-all' AND at > ? LIMIT 1").get(at));
  };

  return async function handle(req, res, seg, q, who) {
    const m = req.method;
    const [page, a, b] = seg;

    if (page === 'log' && m === 'GET') {
      const rows = q.get('person') ? db.auditAboutPerson(q.get('person'), { limit: Number(q.get('limit')) || 100 }) : db.auditQuery({
        limit: Number(q.get('limit')) || 100,
        actor: q.get('actor') || null,
        action: q.get('action') || null,
        entity: q.get('person') ? 'person' : (q.get('entity') || null),
        entityId: q.get('person') || q.get('entityId') || null,
        beforeId: q.get('before') || null,
      });
      const actors = db.raw.prepare('SELECT actor, COUNT(*) n FROM audit_log GROUP BY actor ORDER BY MAX(id) DESC').all()
        .map((r) => ({ actor: r.actor, name: actorName(r.actor), n: r.n }));
      const undone = undoneBy(db, rows.map((r) => r.id));
      return json(res, 200, { log: rows.map((r) => ({ ...shownDetail(r), actorName: actorName(r.actor), canUndo: revertable(db, r, who, undone).ok, undoneBy: undone.get(r.id) || null })), actors });
    }

    if (page !== 'users') return null;
    const body = m === 'POST' || m === 'PATCH' ? await readJson(req).catch(() => ({})) : {};
    const self = (id) => Number(id) === who.userId;

    if (!a && m === 'GET') return json(res, 200, { users: auth.listUsers(), roles: ROLES, me: { ...who, owner: auth.isOwner(who.userId) }, siteUrl: db.setting('site.url') || null });   // siteUrl: where an invitation's link goes

    if (!a && m === 'POST') {
      const { user, code, setupCode, expiresAt } = await auth.addUser({ name: body.name, login: body.login, role: body.role || 'viewer', note: body.note }, who.actor);
      db.audit(who.actor, 'user.add', 'user', user.id, { name: user.name, role: user.role, login: user.login || undefined });   // never the code
      return json(res, 200, { user, code, setupCode, expiresAt });
    }

    if (a === 'sign-out-everyone' && m === 'POST') {
      if (!auth.isOwner(who.userId)) return json(res, 403, { error: "Only the site's owner can do that." });
      const lost = auth.signOutEveryone();
      db.audit(who.actor, 'user.sign-out-all', 'user', null, { needNewInvitation: lost.map((u) => u.name) });
      return json(res, 200, { lost }, { 'Set-Cookie': auth.cookieFor(req, who) });
    }

    if (a && /^\d+$/.test(a)) {
      const user = auth.getUser(a);
      if (!user) return json(res, 404, { error: 'No such user.' });
      // no admin can shut the owner out
      const shuts = m === 'POST' ? ['disable', 'enable', 'reset-sign-in', 'reset-code'].includes(b) : 'role' in body || 'login' in body;
      if (shuts && auth.isOwner(a) && !self(a)) return json(res, 403, { error: "This is the site's owner. Only they can change how they sign in." });
      if (m === 'POST' && b === 'make-owner') {
        if (!auth.isOwner(who.userId)) return json(res, 403, { error: "Only the site's owner can do that." });
        const after = auth.setOwner(a);
        db.audit(who.actor, 'user.owner', 'user', a, { name: after.name });
        return json(res, 200, { user: after });
      }
      if (m === 'PATCH') {
        if (self(a) && 'role' in body && body.role !== user.role) return json(res, 400, { error: 'You cannot change your own role. Ask another admin.' });
        if ('person' in body && body.person && !svc.catalog.life(String(body.person))) return json(res, 404, { error: 'There is no such person in the tree.' });
        if ('reviewLine' in body && body.reviewLine && !svc.catalog.life(String(body.reviewLine))) return json(res, 404, { error: 'There is no such person in the tree.' });
        const { before, after: updated } = auth.updateUser(a, body);
        const changes = {};
        for (const k of ['name', 'login', 'role', 'note']) if (before[k] !== updated[k]) changes[k] = { from: before[k], to: updated[k] };
        if (Object.keys(changes).length) db.audit(who.actor, 'user.update', 'user', a, { name: updated.name, changes });
        if (before.role === 'admin' && updated.role !== 'admin') connect?.disconnectAll(a, 'no longer an admin', who.actor);
        let after = updated;
        if ('rights' in body) {
          const r = auth.setRights(a, body.rights);
          after = r.after;
          if (r.before.rights.join() !== after.rights.join()) db.audit(who.actor, 'user.rights', 'user', a, { name: after.name, from: r.before.rights, to: after.rights });
        }
        if ('reviewLine' in body) {
          const r = auth.setReviewLine(a, body.reviewLine ? String(body.reviewLine) : null), named = (id) => (id ? svc.catalog.life(id)?.name || id : null);
          after = r.after;
          if (r.before.reviewLine !== after.reviewLine) db.audit(who.actor, 'user.review-line', 'user', a, { name: after.name, from: named(r.before.reviewLine), to: named(after.reviewLine) });
        }
        if ('person' in body && ((body.person || null) !== before.person || before.claim)) {
          after = auth.setPerson(a, body.person ? String(body.person) : null).after;
          db.audit(who.actor, 'user.person', 'user', a, { name: after.name, person: after.person, personName: after.person ? svc.catalog.life(after.person)?.name : null, confirmed: before.claim || null });
        }
        return json(res, 200, { user: after, ...(before.role === 'admin' && updated.role !== 'admin' ? { tookBackup: tookBackup(a) } : {}) });
      }
      if (m === 'POST' && (b === 'disable' || b === 'enable')) {
        if (self(a)) return json(res, 400, { error: 'You cannot turn off your own account.' });
        const after = auth.setDisabled(a, b === 'disable');
        db.audit(who.actor, `user.${b}`, 'user', a, { name: after.name });
        if (b === 'disable') connect?.disconnectAll(a, 'turned off', who.actor);
        return json(res, 200, { user: after, ...(b === 'disable' ? { tookBackup: tookBackup(a) } : {}) });
      }
      if (m === 'POST' && b === 'claim' && seg[3] === 'reject') {
        const after = auth.setClaim(a, null);
        db.audit(who.actor, 'user.claim.reject', 'user', a, { name: after.name, person: user.claim });
        return json(res, 200, { user: after });
      }
      if (m === 'POST' && b === 'reset-sign-in') {
        const r = await auth.resetSignIn(a, { login: body.login });
        db.audit(who.actor, 'user.sign-in.reset', 'user', a, { name: r.user.name, login: r.user.login });   // never the code
        connect?.disconnectAll(a, 'sign-in reset', who.actor);
        return json(res, 200, { ...r, signedOut: self(a) });
      }
      if (m === 'POST' && b === 'reset-code') {
        const r = auth.resetCode(a);
        db.audit(who.actor, 'user.code.reset', 'user', a, { name: r.user.name });   // never the code
        connect?.disconnectAll(a, 'code reset', who.actor);
        return json(res, 200, { ...r, signedOut: self(a) });
      }
    }
    return null;
  };
}

