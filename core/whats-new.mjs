// What's new: the family's recent changes from the audit log, in words for everyone (the site's
// What's new page and the e-mail digest). Only what a reader cares about: people added or changed,
// files added, memories and comments written, people named in photos, records merged. Changes that
// were undone, and the undoing itself, are left out; several changes by one person to one record on
// one day are one line.
//
//   whatsNew(db, { since, until, limit, actorName, personName, photoTitle })
//     -> [{ day: 'YYYY-MM-DD', at, kind, by, person?, people?, photo?, title?, text?, count }]

import { undoneBy } from './revert.mjs';

const ACTIONS = ['person.add', 'person.update', 'person.events', 'person.sources', 'person.parents', 'person.link', 'family.update',
  'person.merge', 'media.add', 'memory.add', 'photo.tag.add', 'photo.tag.update'];
const KIND = {
  'person.add': 'added', 'person.update': 'changed', 'person.events': 'changed', 'person.sources': 'changed', 'person.parents': 'changed',
  'person.link': 'changed', 'family.update': 'changed', 'person.merge': 'merged', 'media.add': 'file', 'memory.add': 'memory',
  'photo.tag.add': 'named', 'photo.tag.update': 'named',
};

export function whatsNew(db, { since = null, until = null, limit = 200, actorName = (a) => a, personName = (id) => id, photoTitle = () => null } = {}) {
  const from = since || new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = db.raw.prepare(`SELECT * FROM audit_log WHERE at >= ? AND at <= ? AND action IN (${ACTIONS.map(() => '?').join(',')})
    AND json_extract(detail, '$.reverts') IS NULL ORDER BY id DESC LIMIT 2000`).all(from, until || '9999', ...ACTIONS);
  const undone = undoneBy(db, rows.map((r) => r.id));
  const out = [], seen = new Map();
  for (const r of rows) {
    if (undone.has(r.id)) continue;
    const d = r.detail ? JSON.parse(r.detail) : {};
    const kind = KIND[r.action];
    const item = { day: r.at.slice(0, 10), at: r.at, kind, by: actorName(r.actor), count: 1 };
    if (kind === 'added' || kind === 'changed' || kind === 'merged') {
      const id = r.entity === 'person' ? r.entity_id : null;
      if (!id) continue;
      Object.assign(item, { person: id, name: personName(id) || d.name || id });
      if (kind === 'merged') item.text = d.merged?.name || null;
    } else if (kind === 'file') {
      Object.assign(item, { title: d.title || null, people: (d.people || []).slice(0, 8), photo: r.entity_id, fileKind: d.kind || null });
    } else if (kind === 'memory') {
      Object.assign(item, { about: d.kind, subject: d.subject, name: d.kind === 'person' ? personName(d.subject) || d.label : d.label, text: String(d.body || '').slice(0, 280), by: d.author || item.by });
    } else if (kind === 'named') {
      const a = d.after;
      if (!a?.person || a.status !== 'confirmed' || (r.action === 'photo.tag.update' && d.before?.person === a.person && d.before?.status === 'confirmed')) continue;
      Object.assign(item, { person: a.person, name: personName(a.person), photo: a.media, title: photoTitle(a.media) });
    }
    // one line for repeated changes to one record by one person on one day
    const key = kind === 'changed' ? `${item.day}|${r.actor}|${item.person}` : null;
    if (key && seen.has(key)) { seen.get(key).count++; continue; }
    if (key) {
      // a person added and then changed the same day is just "added"
      if (out.some((o) => o.kind === 'added' && o.person === item.person && o.day === item.day)) continue;
      seen.set(key, item);
    }
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
