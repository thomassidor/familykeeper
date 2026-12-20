// Admin API for places on the map (Admin → Places):
//
//   GET    /api/admin/places                 every place name of the tree with where it is, the numbers, the job
//   POST   /api/admin/places/geocode         { scope: new|missing|all }  start finding places (runs in the background)
//   PUT    /api/admin/places/<name>          { lat, lon, kind?, label?, note? } or { status: 'not-a-place' }  set by hand
//   DELETE /api/admin/places/<name>          forget it, so the next run looks for it again

import { listPlaces, placeSummary, setPlace, resetPlace } from '../core/places.mjs';
import { geocodePlaces } from './geocode.mjs';

export function createPlacesApi({ svc, json, readJson, aiError }) {
  // one run at a time; its progress is kept here for the page to show
  let job = null;
  const tree = () => JSON.parse(svc.tree().json);

  return async function placesApi(req, res, seg, who) {
    const m = req.method;
    if (seg.length === 1 && m === 'GET') {
      const list = listPlaces(svc.db, tree());
      return json(res, 200, { places: list.map(({ uses, ...p }) => ({ ...p, years: yearsOf(uses), types: typesOf(uses) })), summary: placeSummary(list), job });
    }
    if (seg[1] === 'geocode' && seg.length === 2 && m === 'POST') {
      if (job?.running) return json(res, 409, { error: 'Places are being looked up already.', job });
      const { scope = 'new' } = (await readJson(req)) || {};
      if (!['new', 'missing', 'all'].includes(scope)) return json(res, 400, { error: 'scope must be new, missing or all' });
      job = { running: true, scope, phase: 'ai', done: 0, total: 0, startedAt: new Date().toISOString(), by: who.name || who.role };
      geocodePlaces(svc.db, tree(), { scope, actor: who.actor, onProgress: (p) => Object.assign(job, p) })
        .then((r) => Object.assign(job, { running: false, phase: 'done', result: r, endedAt: new Date().toISOString(), error: r.errors[0] ? aiError({ message: r.errors[0] }) : null }))
        .catch((e) => Object.assign(job, { running: false, phase: 'done', error: aiError(e), endedAt: new Date().toISOString() }));
      return json(res, 202, { job });
    }
    if (seg.length === 2 && seg[1] !== 'geocode') {
      const name = seg[1];
      if (m === 'PUT') {
        const b = (await readJson(req)) || {};
        const v = b.status === 'not-a-place' ? { status: 'not-a-place', source: 'manual', note: b.note } : { ...b, status: 'found', source: 'manual' };
        return json(res, 200, { place: setPlace(svc.db, name, v, who.actor) });
      }
      if (m === 'DELETE') return json(res, 200, { reset: resetPlace(svc.db, name, who.actor) });
    }
    return null;
  };
}

const yearsOf = (uses) => {
  const ys = uses.map((u) => u.year).filter(Boolean).sort((a, b) => a - b);
  return ys.length ? [ys[0], ys.at(-1)] : null;
};
const typesOf = (uses) => {
  const t = new Map();
  for (const u of uses) t.set(u.type, (t.get(u.type) || 0) + 1);
  return Object.fromEntries([...t.entries()].sort((a, b) => b[1] - a[1]));
};
