// The directions of the research plan that the owner puts first: areas, or whole family lines, in their order. A round
// takes the leads of the first one before those of the second, and those before the rest (orchestrator.mjs selectLeads).
//
//   focusList(db)                 [{ ref: 'area:<id>' | 'line:<id>', title }]: those that are still in the plan
//   setFocus(db, refs, { by })    the whole list anew
//   focusRank(db)                 lead -> its place: -1 for a lead the owner set first itself, 0 for the first direction, …
import * as S from './store.mjs';

const KEY = 'research.focus', MOST = 20;
const saved = (db) => { try { const x = JSON.parse(db.setting(KEY) || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };

function known(db) {
  const areas = S.listAreas(db), lines = new Map(S.listLines(db).map((l) => [l.id, l.title]));
  return new Map([...areas.map((a) => [`area:${a.id}`, a.title]),
    ...[...new Set(areas.map((a) => a.line))].filter((id) => id && id !== 'all').map((id) => [`line:${id}`, lines.get(id) || id])]);
}

export function focusList(db) {
  const all = known(db);
  return saved(db).filter((ref) => all.has(ref)).map((ref) => ({ ref, title: all.get(ref) }));
}

export function setFocus(db, refs, { by }) {
  if (!Array.isArray(refs) || refs.length > MOST) throw new Error(`At most ${MOST} directions can be put first.`);
  const all = known(db), unknown = refs.find((r) => !all.has(r));
  if (unknown !== undefined) throw new Error(`The plan has no ${String(unknown).slice(0, 80)}.`);
  const next = [...new Set(refs)], was = saved(db);
  if (JSON.stringify(next) !== JSON.stringify(was)) {
    db.setSetting(KEY, JSON.stringify(next));
    db.audit(by, 'settings.set', 'setting', KEY, { from: was, to: next });
  }
  return focusList(db);
}

export function focusRank(db) {
  const place = new Map(focusList(db).map((f, i) => [f.ref, i])), rest = place.size;
  const lineOf = new Map(S.listAreas(db).map((a) => [a.id, a.line]));
  return (lead) => (lead.prioritySet && lead.priority === 1 ? -1
    : Math.min(place.get(`area:${lead.area}`) ?? rest, place.get(`line:${lineOf.get(lead.area)}`) ?? rest));
}
