// /api/admin/users/… and /api/admin/log: Admin → Users and Admin → Change log.
//
//   GET    users                       everyone who can sign in, and which shared codes are on
//   POST   users          {name, role, note}    add a person; the answer holds their code, shown once
//   PATCH  users/:id      {name, role, note, person}   person: their own person in the tree (null: none)
//   POST   users/:id/claim/reject     turn down the person a user said is them
//   POST   users/:id/disable | enable | reset-code    (reset-code answers with the new code, once)
//   POST   users/shared/:role/off      turn a shared code off ({code} on …/set sets a new one)
//   GET    log?actor&action&entity&entityId&before&limit   the audit log, newest first, with names

import { ROLES } from './auth.mjs';
import { revertable, undoneBy } from '../core/revert.mjs';
import { shownDetail } from '../core/merge-people.mjs';

export function createUsersApi({ svc, auth, json, readJson }) {
  const { db } = svc;
  const actorName = (a) => auth.actorName(a);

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
    const self = (id) => who.userId && Number(id) === who.userId;

    if (!a && m === 'GET') return json(res, 200, { users: auth.listUsers(), shared: auth.sharedCodes(), roles: ROLES, me: who });

    if (!a && m === 'POST') {
      const { user, code } = auth.addUser({ name: body.name, role: body.role || 'viewer', note: body.note }, who.actor);
      db.audit(who.actor, 'user.add', 'user', user.id, { name: user.name, role: user.role });   // never the code
      return json(res, 200, { user, code });
    }

    if (a === 'shared' && SHARED.has(b)) {
      if (seg[3] === 'off' && m === 'POST') {
        auth.clearCode(b);
        db.audit(who.actor, 'auth.code.off', 'role', b);
        return json(res, 200, { shared: auth.sharedCodes(), signedOut: who.shared && who.role === b });
      }
      if (seg[3] === 'set' && m === 'POST') {
        try { auth.setCode(b, body.code); } catch (e) { return json(res, 400, { error: e.message }); }
        db.audit(who.actor, 'auth.code.change', 'role', b);   // never the code
        return json(res, 200, { shared: auth.sharedCodes(), signedOut: who.shared && who.role === b });
      }
    }

    if (a && /^\d+$/.test(a)) {
      const user = auth.getUser(a);
      if (!user) return json(res, 404, { error: 'No such user.' });
      if (m === 'PATCH') {
        if (self(a) && 'role' in body && body.role !== user.role) return json(res, 400, { error: 'You cannot change your own role. Ask another admin.' });
        if ('person' in body && body.person && !svc.catalog.life(String(body.person))) return json(res, 404, { error: 'There is no such person in the tree.' });
        const { before, after: updated } = auth.updateUser(a, body);
        const changes = {};
        for (const k of ['name', 'role', 'note']) if (before[k] !== updated[k]) changes[k] = { from: before[k], to: updated[k] };
        if (Object.keys(changes).length) db.audit(who.actor, 'user.update', 'user', a, { name: updated.name, changes });
        let after = updated;
        if ('person' in body && ((body.person || null) !== before.person || before.claim)) {
          after = auth.setPerson(a, body.person ? String(body.person) : null).after;
          db.audit(who.actor, 'user.person', 'user', a, { name: after.name, person: after.person, personName: after.person ? svc.catalog.life(after.person)?.name : null, confirmed: before.claim || null });
        }
        return json(res, 200, { user: after });
      }
      if (m === 'POST' && (b === 'disable' || b === 'enable')) {
        if (self(a)) return json(res, 400, { error: 'You cannot turn off your own account.' });
        const after = auth.setDisabled(a, b === 'disable');
        db.audit(who.actor, `user.${b}`, 'user', a, { name: after.name });
        return json(res, 200, { user: after });
      }
      if (m === 'POST' && b === 'claim' && seg[3] === 'reject') {
        const after = auth.setClaim(a, null);
        db.audit(who.actor, 'user.claim.reject', 'user', a, { name: after.name, person: user.claim });
        return json(res, 200, { user: after });
      }
      if (m === 'POST' && b === 'reset-code') {
        const r = auth.resetCode(a);
        db.audit(who.actor, 'user.code.reset', 'user', a, { name: r.user.name });   // never the code
        return json(res, 200, { ...r, signedOut: self(a) });
      }
    }
    return null;
  };
}

const SHARED = new Set(['viewer', 'admin']);
