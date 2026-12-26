// What's new: the family's recent changes from the audit log, in words for everyone (the site's
// What's new page, the start page and the e-mail digest). Only what a reader cares about: memories and
// comments written, files added, what the research found, people added, people named in photos and details
// changed by someone in the family. Upkeep (records joined, details put right by an agent or from the command
// line) is one line a day. Changes that were undone, and the undoing itself, are left out; several changes by
// one person to one record on one day are one line. Each day has the best news first.
//
//   whatsNew(db, { since, until, limit, tree, language, actorName, personName, photoTitle })
//     -> [{ day: 'YYYY-MM-DD', at, kind, by, actor, auto?, person?, people?, photo?, title?, titles?, text?, count }]
//   tree: with it, findings are only told when they are (still) in the tree and not marked wrong
//   language: the reader's; titles in their translation (core/research/translate.mjs). A finding that is surely in
//   another language and has no translation yet is counted, and its title is left out until it has one.

import { memoryRow } from './memories.mjs';
import { undoneBy } from './revert.mjs';
import { guessLanguage } from './languages.mjs';
import { translator } from './research/translate.mjs';

const ACTIONS = ['person.add', 'person.update', 'person.events', 'person.sources', 'person.parents', 'person.link', 'family.update',
  'person.merge', 'media.add', 'memory.add', 'album.add', 'photo.tag.add', 'photo.tag.update'];
const KIND = {
  'person.add': 'added', 'person.update': 'changed', 'person.events': 'changed', 'person.sources': 'changed', 'person.parents': 'changed',
  'person.link': 'changed', 'family.update': 'changed', 'person.merge': 'merged', 'media.add': 'file', 'memory.add': 'memory', 'album.add': 'album',
  'photo.tag.add': 'named', 'photo.tag.update': 'named',
};

/** The order of a day's news: what someone wrote or added first, upkeep last. */
const ORDER = ['memory', 'story', 'file', 'album', 'found', 'added', 'named', 'changed', 'tidied'];

export function whatsNew(db, { since = null, until = null, limit = 200, tree = null, language = null, actorName = (a) => a, personName = (id) => id, photoTitle = () => null } = {}) {
  const from = since || new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = db.raw.prepare(`SELECT * FROM audit_log WHERE at >= ? AND at <= ? AND action IN (${ACTIONS.map(() => '?').join(',')})
    AND json_extract(detail, '$.reverts') IS NULL ORDER BY id DESC LIMIT 2000`).all(from, until || '9999', ...ACTIONS);
  const undone = undoneBy(db, rows.map((r) => r.id));
  // what was taken away again since is no news: its last removal, unless that was undone
  const gone = new Map();
  const removed = db.raw.prepare("SELECT id, entity_id e FROM audit_log WHERE at >= ? AND action IN ('person.delete', 'media.delete', 'album.delete')").all(from);
  const back = undoneBy(db, removed.map((r) => r.id));
  for (const r of removed) if (!back.has(r.id)) gone.set(r.e, r.id);
  const out = [], seen = new Map(), upkeep = new Map(), say = language ? translator(db, language) : (s) => s;
  for (const r of rows) {
    if (undone.has(r.id) || (gone.get(r.entity_id) || 0) > r.id) continue;
    const d = r.detail ? JSON.parse(r.detail) : {};
    const kind = r.action === 'person.update' && d.changes?.story?.to ? 'story' : KIND[r.action];
    const auto = !/^user:\d+$/.test(r.actor || '');   // the command line or an agent, not someone in the family
    const item = { day: r.at.slice(0, 10), at: r.at, kind, by: actorName(r.actor), actor: r.actor, count: 1, ...(auto ? { auto } : {}) };
    if (kind === 'added' || kind === 'changed' || kind === 'merged') {
      const id = r.entity === 'person' ? r.entity_id : null;
      if (!id) continue;
      if (kind === 'merged' || (kind === 'changed' && auto)) {
        const same = upkeep.get(item.day);
        if (same) { same.count++; if (!same.people.includes(id)) same.people.push(id); } else upkeep.set(item.day, { ...item, kind: 'tidied', people: [id] });
        continue;
      }
      Object.assign(item, { person: id, name: personName(id) || d.name || id });
    } else if (kind === 'story') {
      Object.assign(item, { person: r.entity_id, name: personName(r.entity_id) || d.name || r.entity_id });
    } else if (kind === 'file') {
      // files one person added on one day are one line, with the first of them
      const key = `file|${item.day}|${r.actor}`, one = { id: r.entity_id, title: d.title ? say(d.title) : null, kind: d.kind || null };
      const same = seen.get(key);
      if (same) {
        same.count++;
        if (same.files.length < 8) same.files.push(one);
        same.people = [...new Set([...same.people, ...(d.people || [])])];
        if (same.fileKind !== one.kind) same.fileKind = null;
        same.title = null;
        continue;
      }
      Object.assign(item, { title: one.title, people: [...(d.people || [])], fileKind: one.kind, files: [one] });
      seen.set(key, item);
    } else if (kind === 'album') {
      Object.assign(item, { album: r.entity_id, title: d.title ? say(d.title) : null });
    } else if (kind === 'memory') {
      // the memory as it is now: its author may have changed it, or taken it away
      const now = memoryRow(db, r.entity_id);
      if (!now || now.deleted_at) continue;
      Object.assign(item, { about: d.kind, subject: d.subject, name: d.kind === 'person' ? personName(d.subject) || d.label : d.label, text: String(now.body || '').slice(0, 280), by: d.author || item.by });
    } else if (kind === 'named') {
      const a = d.after;
      if (!a?.person || a.status !== 'confirmed' || (r.action === 'photo.tag.update' && d.before?.person === a.person && d.before?.status === 'confirmed')) continue;
      const title = photoTitle(a.media);
      Object.assign(item, { person: a.person, name: personName(a.person), photo: a.media, title: title ? say(title) : title });
    }
    // one line for repeated changes to one record by one person on one day
    const key = kind === 'changed' || kind === 'story' ? `${kind}|${item.day}|${r.actor}|${item.person}` : null;
    if (key && seen.has(key)) { seen.get(key).count++; continue; }
    if (key) {
      // a person added and then changed the same day is just "added"
      if (kind === 'changed' && out.some((o) => o.kind === 'added' && o.person === item.person && o.day === item.day)) continue;
      seen.set(key, item);
    }
    out.push(item);
  }
  out.push(...findingsFound(db, { from, until, tree, language, say, personName }), ...upkeep.values());
  return out.sort((a, b) => b.day.localeCompare(a.day) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.at.localeCompare(a.at)).slice(0, limit);
}

/** What the research recorded about each person, one line a day: { kind: 'found', person, titles, count }. */
function findingsFound(db, { from, until, tree, language, say, personName }) {
  const rows = db.raw.prepare(`SELECT s.payload, t.ended_at at FROM research_staging s JOIN research_tasks t ON t.id = s.task_id
    WHERE s.kind = 'finding' AND t.status = 'done' AND t.ended_at >= ? AND t.ended_at <= ? ORDER BY s.id LIMIT 2000`).all(from, until || '9999');
  const by = new Map();
  for (const r of rows) {
    const { person: was, finding } = JSON.parse(r.payload);
    const person = tree?.merged?.[was] || was;
    let f = finding;
    if (tree) {
      const p = tree.people?.[person];
      f = (p?.research?.findings || []).find((x) => x.id === finding.id);
      if (!f || f.rejected || p.redacted) continue;
    }
    const day = r.at.slice(0, 10), key = `${day}|${person}`;
    const x = by.get(key) || by.set(key, { day, at: r.at, kind: 'found', by: null, actor: null, auto: true, person, name: personName(person) || person, titles: [], count: 0 }).get(key);
    x.count++;
    if (r.at > x.at) x.at = r.at;
    const own = f.title || finding.title;
    if (x.titles.length >= 3 || !own) continue;
    const title = say(own), written = title === own && language ? guessLanguage(own) || guessLanguage(f.description || '') : null;
    if (!written || written === language) x.titles.push(title);
  }
  return [...by.values()];
}
