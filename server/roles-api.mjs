// The roles people had in the great events of their time (core/roles.mjs), over the web:
//
//   GET    /api/roles?lang=da            { events, roles, may: { add, admin }, waiting: { <event>: people } }: everyone signed in; a hidden role
//                                        only for an admin; waiting: how many people have a suggested role there that this reader may answer
//   POST   /api/roles                    { person, event, role, what, date, place, basis, sources, hidden? }: contributors and admins
//   PUT    /api/roles/<id>               the same fields
//   DELETE /api/roles/<id>
//   GET    /api/roles/suggested          those that wait for a yes or a no: who may review, for their family line
//   POST   /api/roles/<id>/decide        { yes, show? }

import * as R from '../core/roles.mjs';
import { translator } from '../core/research/translate.mjs';
import { languageCode } from '../core/languages.mjs';
import { dateInput } from '../core/person-fields.mjs';
import { familyLine } from '../site/js/family-line.js';
import { atLeast } from './auth.mjs';
import { mayReview, keptTo } from './review.mjs';

/** The suggested roles `who` may answer. */
export function rolesToReview(db, { people = {}, families = {}, merged = {} }, who, { line = null } = {}) {
  if (!mayReview(who)) return [];
  const roles = R.suggestedRoles(db, { admin: who.role === 'admin', tree: { people, merged } });
  const alias = (id) => { for (let i = 0; i < 50 && !people[id] && merged[id]; i++) id = merged[id]; return id; };
  const start = keptTo(who) || line;
  if (!start || !roles.length) return roles;
  const inLine = familyLine({ people, families }, alias(start));
  return roles.filter((r) => inLine.has(r.person));
}

export function createRolesApi({ svc, json, readJson }) {
  // in the reader's language; written: the words somebody can change
  const inWords = (r, say) => { const what = r.what && say(r.what); return { ...r, what, ...(what !== r.what ? { written: r.what } : {}), ...(r.why ? { why: say(r.why) } : {}) }; };
  const form = (r) => ({ ...r, dateText: r.date?.to ? `${r.date.year}–${r.date.to}` : r.date ? dateInput(r.date) : '' });
  return async function rolesApi(req, res, parts, query, who) {
    const m = req.method, admin = who.role === 'admin', db = svc.db;
    const tr = () => { const t = svc.treeObject(); return { people: t.people, families: t.families, merged: t.merged || {} }; };
    const [, id, act] = parts, say = translator(db, languageCode(query.get('lang')) || 'en'), shown = (r) => form(inWords(r, say));
    if (!id && m === 'GET') {
      const tree = tr(), people = {};
      for (const r of rolesToReview(db, tree, who)) (people[r.event] ||= new Set()).add(r.person);
      return json(res, 200, { events: R.roleEvents(db), roles: R.rolesFor(db, { admin, tree }).map(shown), may: { add: atLeast(who.role, 'contributor'), admin },
        waiting: Object.fromEntries(Object.entries(people).map(([e, p]) => [e, p.size])) });
    }
    if (id === 'suggested' && m === 'GET') {
      if (!mayReview(who)) return json(res, 403, { error: 'Reviewing the research is for those an admin has given it to.' });
      return json(res, 200, { events: R.roleEvents(db), roles: rolesToReview(db, tr(), who, { line: query.get('line') || null }).map(shown), admin });
    }
    if (act === 'decide' && m === 'POST') {
      const b = (await readJson(req)) || {}, tree = tr();
      if (!rolesToReview(db, tree, who).some((r) => r.id === Number(id))) {
        const r = R.getRole(db, id);
        return json(res, r && r.state !== 'suggested' && mayReview(who) && (admin || !r.hidden) ? 409 : 404, { error: r && r.state !== 'suggested' ? 'Somebody answered this meanwhile.' : 'There is no such role.' });
      }
      return json(res, 200, { role: form(R.decideRole(db, tree, id, { yes: Boolean(b.yes), show: typeof b.show === 'boolean' ? b.show : null, actor: who.actor, admin })) });
    }
    if (!atLeast(who.role, 'contributor')) return json(res, 403, { error: 'Only contributors and admins can change the tree.' });
    if (!id && m === 'POST') {
      const b = (await readJson(req)) || {};
      const r = R.addRole(db, tr(), String(b.person || ''), b, { actor: who.actor, admin });
      return json(res, 200, admin || !r.hidden ? { role: form(r) } : { waits: true });   // for the owner's eyes only from now on
    }
    if (id && !act && (m === 'PUT' || m === 'DELETE')) {
      const own = R.getRole(db, id);
      if (own?.state === 'suggested') return json(res, 409, { error: 'Answer it under To review first.' });
      if (m === 'DELETE') { R.removeRole(db, tr(), id, { actor: who.actor, admin }); return json(res, 200, { ok: true }); }
      const r = R.changeRole(db, tr(), id, (await readJson(req)) || {}, { actor: who.actor, admin });
      return json(res, 200, admin || !r.hidden ? { role: form(r) } : { waits: true });
    }
    return json(res, 405, { error: 'Not allowed' });
  };
}
