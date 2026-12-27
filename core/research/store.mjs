// The research plan, the source registry, proposals and the research log, as tables.
// Functions take the database wrapper (core/db.mjs) or the raw DatabaseSync.
//
// importLegacyResearch(raw) runs once (schema migration 3): research/plan.json and research/log.json
// from the data folder become rows, and leave the data folder (their bytes stay in the import history).

import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig, APP_ROOT } from '../config.mjs';
import { similarText } from '../text.mjs';
import { keptFor } from '../change-stamp.mjs';

const R = (db) => db.raw || db;
const now = () => new Date().toISOString();
const J = (v) => (v == null ? null : JSON.stringify(v));
const P = (s, d = null) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };

/** What an unknown site gets: slow and short. */
export const DEFAULT_POLICY = Object.freeze({ minIntervalSec: 10, maxPerTask: 30, maxParallelTasks: 1, cooldownSec: 0, dailyCap: 300 });

// Source packs (packs/sources/<pack>.json, also in <folder of familykeeper.json>/packs/sources):
// archives and indexes with what is known about their limits. They are used to recognise a site
// (its domains and names) and give it known limits; `familykeeper research pack <name>` adds a pack's
// sources to the registry. access: open (the tools may fetch) | owner (only the owner, in their own
// browser) | login | forbidden (never fetched, whatever the settings say).
function loadPacks() {
  const dirs = [];
  try { const { configFile } = resolveConfig(); if (configFile) dirs.push(path.join(path.dirname(configFile), 'packs', 'sources')); } catch { /* none */ }
  dirs.push(path.join(APP_ROOT, 'packs', 'sources'));
  const out = [], seen = new Set();
  for (const dir of [...new Set(dirs)]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        const pack = p.pack || f.replace(/\.json$/, '');
        for (const s of p.sources || []) if (!seen.has(s.id)) { seen.add(s.id); out.push({ ...s, pack }); }
      } catch { /* skip a broken pack */ }
    }
  }
  return out;
}
export const KNOWN_SOURCES = loadPacks();
export const sourcePacks = () => [...new Set(KNOWN_SOURCES.map((s) => s.pack))];

const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'source';
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };

// ---------- sources ----------

/** A source's addresses: those kept with it, and those its pack has learnt since it was added (a site that serves another's scans, say). */
const addresses = (r) => [...new Set([...P(r.domains, []), ...(r.pack ? KNOWN_SOURCES.find((k) => k.id === r.id)?.domains || [] : [])])];
function rowToSource(r) {
  if (!r) return null;
  return { ...r, domains: addresses(r), policy: { ...DEFAULT_POLICY, ...P(r.policy, {}) }, canary: P(r.canary), match: addresses(r) };
}
const readSources = (db) => R(db).prepare('SELECT * FROM sources ORDER BY name').all().map(rowToSource);
// the sources, and the one of each host asked for, kept until the database changes: judging the findings asks for
// the source of every address in them, thousands of times for one page
const sourcesNow = keptFor((db) => registry(readSources(db)));
/** A copy, for a caller to change as it likes. */
const own = (s) => s && { ...s, domains: [...s.domains], match: [...s.match], policy: { ...s.policy }, canary: structuredClone(s.canary) };
export const listSources = (db) => sourcesNow(db).list.map(own);
export const getSource = (db, id) => rowToSource(R(db).prepare('SELECT * FROM sources WHERE id = ?').get(id));

/** One service under many countries' addresses (google.dk, books.google.co.uk) is one site, with one set of limits: its .com address. So are its addresses for programs. */
export const siteHost = (host) => String(host || '').toLowerCase().replace(/^www\./, '').replace(/(^|\.)google\.(?:[a-z]{2}|com?\.[a-z]{2})$/, '$1google.com').replace(/^(books\.)?googleapis\.com$/, 'google.com');

/** The source a URL belongs to (longest matching domain; on a tie, a source from a pack over one added automatically), or null. */
export function sourceForHost(db, host) {
  const all = sourcesNow(db);
  if (!all.byHost.has(host)) all.byHost.set(host, homeOf(all, host));
  return own(all.byHost.get(host));
}
/** The sources, and what is looked up in them for every text and address: whose each address is, and what a text may call each. */
function registry(list) {
  const domains = new Map();
  for (const s of list) for (const d of s.domains) { const was = domains.get(d); if (d && (!was || (!was.pack && s.pack))) domains.set(d, s); }
  return { list, domains, byHost: new Map(), places: new Map(), called: null };
}
function homeOf({ domains }, host) {
  host = siteHost(host);
  for (let i = 0; i >= 0; i = host.indexOf('.', i) + 1 || -1) { const s = domains.get(host.slice(i)); if (s) return s; }
  return null;
}

export function upsertSource(db, s) {
  const r = R(db);
  const id = s.id || slug(s.name);
  const old = getSource(db, id);
  const v = { ...(old || {}), ...s, id };
  r.prepare(`INSERT INTO sources (id, name, url, domains, state, blocked_until, access, policy, canary, notes, pack, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, url = excluded.url, domains = excluded.domains, state = excluded.state,
      blocked_until = excluded.blocked_until, access = excluded.access, policy = excluded.policy, canary = excluded.canary,
      notes = excluded.notes, pack = excluded.pack, updated_at = excluded.updated_at`)
    .run(id, v.name, v.url ?? null, J(v.domains || []), v.state || 'ok', v.blocked_until ?? null, v.access || 'open',
      J({ ...DEFAULT_POLICY, ...(v.policy || {}) }), J(v.canary ?? null), v.notes ?? null, v.pack ?? null, now());
  return getSource(db, id);
}

export function setSourceState(db, id, state, { blockedUntil = null, note = null } = {}) {
  R(db).prepare('UPDATE sources SET state = ?, blocked_until = ?, updated_at = ? WHERE id = ?').run(state, blockedUntil, now(), id);
  if (note) R(db).prepare('INSERT INTO source_checks (source_id, at, ok, detail) VALUES (?, ?, ?, ?)').run(id, now(), state === 'ok' ? 1 : 0, note);
}

/** The open question that asks the owner to sign in to a source again (it is signed out in the researchers' browser), or null. */
export const signInQuestion = (db, sourceId) => R(db).prepare("SELECT id FROM proposals WHERE kind = 'question' AND state = 'open' AND json_extract(payload, '$.signIn') = ? ORDER BY id LIMIT 1").get(sourceId)?.id ?? null;

// ---------- plan ----------

const rowToArea = (r) => r && ({ ...P(r.data, {}), id: r.id, line: r.line, kind: r.kind, title: r.title, question: r.question, status: r.status, summary: r.summary });
const rowToLead = (r) => r && ({ ...P(r.data, {}), id: r.id, area: r.area_id, state: r.state, priority: r.priority, waitUntil: r.wait_until || undefined });

export const listAreas = (db) => R(db).prepare('SELECT * FROM research_areas ORDER BY pos, id').all().map(rowToArea);
export const listLeads = (db, areaId = null) => (areaId
  ? R(db).prepare('SELECT * FROM research_leads WHERE area_id = ? ORDER BY pos, id').all(areaId)
  : R(db).prepare('SELECT * FROM research_leads ORDER BY pos, id').all()).map(rowToLead);
export const getLead = (db, id) => rowToLead(R(db).prepare('SELECT * FROM research_leads WHERE id = ?').get(id));
export const getArea = (db, id) => rowToArea(R(db).prepare('SELECT * FROM research_areas WHERE id = ?').get(id));

// how a lead made from an open question says which research it came from: a group's id, which may hold an archive's name
const OPENED_FROM = /\bopen question from [^\s)]+/gi;

/**
 * The registered sources a lead needs, as far as it says: { ids, by }. by 'named': its title, where or how names them
 * (kept in lead_sources); else 'elsewhere': it gives the address of a site that is not registered (no ids); else 'why':
 * its reason does (a title cut short leaves the archive there; the name of the research it came from does not count);
 * else 'earlier': those the research it follows from used most, a guess; else null.
 */
export function leadNeeds(db, leadId) {
  const named = R(db).prepare('SELECT source_id FROM lead_sources WHERE lead_id = ?').all(leadId).map((r) => r.source_id);
  if (named.length) return { ids: named, by: 'named' };
  const lead = getLead(db, leadId);
  if (!lead) return { ids: [], by: null };
  if (givesAddress(lead.where)) return { ids: [], by: 'elsewhere' };
  const why = sourcesNamed(db, String(lead.why || '').replace(OPENED_FROM, ' '));
  if (why.length) return { ids: why, by: 'why' };
  const used = (lead.from && usedBy(db).get(lead.from)) || [];
  const all = used.reduce((n, u) => n + u.n, 0);
  const ids = used.filter((u) => u.n >= all / 4).map((u) => u.id);
  return { ids, by: ids.length ? 'earlier' : null };
}
// the sources the research of each group asked, the most asked first; read once, as the log of requests is long
const usedBy = keptFor((db) => {
  const out = new Map();
  for (const { g, id, n } of db.prepare(`SELECT t.group_id g, r.source_id id, COUNT(*) n FROM source_requests r JOIN research_tasks t ON t.id = r.task_id JOIN sources s ON s.id = r.source_id
    WHERE s.state != 'new' AND s.access != 'forbidden' GROUP BY t.group_id, r.source_id ORDER BY n DESC, r.source_id`).all()) (out.get(g) || out.set(g, []).get(g)).push({ id, n });
  return out;
});
export const leadSources = (db, leadId) => leadNeeds(db, leadId).ids;

export function upsertArea(db, a, pos = null) {
  const { id, line = null, kind = null, title, question = null, status = 'open', summary = null, leads, ...rest } = a;
  R(db).prepare(`INSERT INTO research_areas (id, line, kind, title, question, status, summary, pos, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET line = excluded.line, kind = excluded.kind, title = excluded.title, question = excluded.question,
      status = excluded.status, summary = excluded.summary, data = excluded.data${pos == null ? '' : ', pos = excluded.pos'}`)
    .run(id, line, kind, title, question, status, summary, pos ?? 0, J(rest));
}

export function upsertLead(db, areaId, l, pos = null) {
  const { id, state = 'ready', priority = 2, waitUntil = null, area, ...rest } = l;
  R(db).prepare(`INSERT INTO research_leads (id, area_id, state, priority, wait_until, pos, data) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET area_id = excluded.area_id, state = excluded.state, priority = excluded.priority,
      wait_until = excluded.wait_until, data = excluded.data${pos == null ? '' : ', pos = excluded.pos'}`)
    .run(id, areaId, state, Number(priority) || 2, waitUntil || null, pos ?? 0, J(rest));
  linkLeadSources(db, id, `${rest.where || ''}\n${rest.how || ''}\n${rest.title || ''}`);
}

/** A lead's row's `data`: the lead without what has a column of its own. Throws when there is no such lead. */
function leadData(db, id) {
  const lead = getLead(db, id);
  if (!lead) throw new Error(`no lead ${id}`);
  const { id: _id, area, state, priority, waitUntil, ...data } = lead;
  return data;
}

/** Set (or with null, clear) fields of a lead's data, such as its model or effort. */
export function setLeadFields(db, id, fields) {
  const data = leadData(db, id);
  for (const [k, v] of Object.entries(fields)) { if (v == null || v === '') delete data[k]; else data[k] = v; }
  R(db).prepare('UPDATE research_leads SET data = ? WHERE id = ?').run(J(data), id);
}

/** What is known about a lead so far: the planner's note, which each round replaces, and what came of comparing the
 *  findings, which stays beside it. round is null for the second. */
export const leadNotes = (l) => [l?.plannerNote && { round: l.plannerRound ?? null, note: l.plannerNote }, l?.comparedNote && { round: null, note: l.comparedNote }].filter(Boolean);
export const notedBy = (n) => (n.round == null ? 'from comparing the findings' : `the planner, after round ${n.round}`);

/** The same for an area. */
export function setAreaFields(db, id, fields) {
  const data = P(R(db).prepare('SELECT data FROM research_areas WHERE id = ?').get(id)?.data, {});
  for (const [k, v] of Object.entries(fields)) { if (v == null || v === '') delete data[k]; else data[k] = v; }
  R(db).prepare('UPDATE research_areas SET data = ? WHERE id = ?').run(J(data), id);
}

/** Say where a lead looks (added to what it says already), and tie it to the sources that names. */
export function addLeadWhere(db, id, where) {
  const data = leadData(db, id);
  const all = [data.where, where].filter(Boolean).join('; ');
  setLeadFields(db, id, { where: all });
  linkLeadSources(db, id, `${all}\n${data.how || ''}\n${data.title || ''}`);
}

export const lastTask = (db) => R(db).prepare('SELECT MAX(id) id FROM research_tasks').get().id || 0;

export function setLeadState(db, id, state, { waitUntil = null, note = null } = {}) {
  const data = leadData(db, id);
  if (note) data.stateNote = note;
  // somebody takes up a lead that led nowhere: its follow-ups are counted from here (gaps.mjs)
  if (state === 'ready' && getLead(db, id).state === 'someday') data.revived = lastTask(db);
  R(db).prepare('UPDATE research_leads SET state = ?, wait_until = ?, data = ? WHERE id = ?').run(state, waitUntil, J(data), id);
}
export const setLeadPriority = (db, id, priority) => R(db).prepare('UPDATE research_leads SET priority = ? WHERE id = ?').run(priority, id);

/**
 * Two leads that ask the same become one: `from` is dropped with a note, and `into`, while it is open, takes over
 * its people, where to look, reason and the higher priority.
 */
export function mergeLead(db, fromId, intoId) {
  const from = getLead(db, fromId), into = getLead(db, intoId);
  if (!from || !into || from.id === into.id) throw new Error(`cannot merge lead ${fromId} into ${intoId}`);
  if (!['done', 'dropped'].includes(into.state)) {
    const join = (a, b, sep) => (!b || String(a || '').includes(b) ? a : [a, b].filter(Boolean).join(sep));
    upsertLead(db, into.area, { ...into, priority: Math.min(into.priority, from.priority), ...(from.prioritySet ? { prioritySet: true } : {}), people: [...new Set([...(into.people || []), ...(from.people || [])])],
      why: join(into.why, `Also asked as "${from.title}"${from.why && from.why !== from.title ? `: ${from.why}` : '.'}`, '\n').slice(0, 3000), ...(from.where ? { where: join(into.where, from.where, '; ').slice(0, 3000) } : {}) });
  }
  setLeadState(db, from.id, 'dropped', { note: `the same as the lead "${into.title}" (${into.id})` });
}

/** Take a lead out of the plan (one nobody has worked on; a lead that was looked into is dropped instead). */
export function deleteLead(db, id) {
  R(db).prepare('DELETE FROM lead_sources WHERE lead_id = ?').run(id);
  R(db).prepare('DELETE FROM research_leads WHERE id = ?').run(id);
}

/** Does a text give a site's address (example.org)? A file's name (scan.pdf) or "St.Mary" is not one. */
export const givesAddress = (text) => (String(text || '').match(/(?<![\w.@-])(?:[a-z0-9-]+\.)*[a-z0-9-]{2,}\.[a-z]{2,24}(?![\w-])/g) || [])
  .some((x) => !/\.(pdf|jpe?g|png|tiff?|gif|webp|txt|html?|docx?|xlsx?|csv|json)$/.test(x));

// words in a site's address that say nothing about which site it is
const PLAIN = new Set(['archive', 'archives', 'library', 'museum', 'history', 'genealogy', 'family', 'families', 'records', 'digital', 'national', 'search', 'online']);
/** The name in a site's address, as people write it: "wikitree" of www.wikitree.com; null when it is short or an ordinary word. */
const ownWord = (w) => (/^[a-z][a-z0-9]{5,}$/.test(w || '') && !PLAIN.has(w) ? w : null);
const siteWord = (domain) => ownWord(String(domain).toLowerCase().split('.').at(-2));
/** The name in front of a shared address, which is what people call the site: "scanhouse" of scanhouse.society.example; or null. */
const frontWord = (domain) => { const parts = String(domain).toLowerCase().split('.'); return parts.length > 2 ? ownWord(parts[0]) : null; };
/** The words a text writes as names, with where: a capital that is not just the start of a sentence ("on the Scanhouse site", "Scanhouse, book 3"; not "Resistance grew in 1943"). */
function nameWords(text) {
  const out = new Map();
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]{5,}/gu)) {
    const w = m[0].toLowerCase(), end = m.index + m[0].length, before = text.slice(Math.max(0, m.index - 6), m.index).replace(/["“”'( ]+$/, '');
    const starts = !before || /[.!?:;\n]$/.test(before);
    if (!out.has(w) && (!starts || /^ ?[,:(]/.test(text.slice(end, end + 2)))) out.set(w, m.index);
  }
  return out;
}

/** Where a text has a name of a site that begins a word there, or -1: a short one must be a whole word ("Geni" is not in "Eugenius" or "genitive"). */
function nameAt(t, name) {
  const w = name.toLowerCase(), letter = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const starts = letter(w[0]), ends = letter(w.at(-1)) && w.length <= 5;
  for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) if (!(starts && letter(t[i - 1])) && !(ends && letter(t[i + w.length]))) return i;
  return -1;
}
// an address: the site, and what follows on it, which may have another site's name in it (a library's book kept at a web archive)
const ADDRESS = /([\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:\/[^\s<>"'“”]*)?/g;
/** What a text may call each source: its names, and the words of its own in its addresses. */
const calledBy = (all) => (all.called ||= all.list
  // an address registered as a site of its own before it was known to belong to another one names nothing
  .filter((s) => !(s.domains.length > 0 && s.domains.every((d) => { const home = homeOf(all, d); return home && home.id !== s.id; })))
  .map((s) => ({ id: s.id, names: [s.name, ...s.domains, ...(KNOWN_SOURCES.find((k) => k.id === s.id)?.match || [])].filter(Boolean),
    words: [...new Set(s.domains.map(siteWord))].filter(Boolean), fronts: [...new Set(s.domains.map(frontWord))].filter(Boolean) })));
/** The registered sources a text names, with where in it: [{ id, at }]. */
function mentions(db, text) {
  let t = String(text).toLowerCase();
  if (!t.trim()) return [];
  // an address in the text is matched as an address: the words in it name no other site
  const words = new Map();
  for (const m of t.replace(ADDRESS, (x) => ' '.repeat(x.length)).matchAll(/[\p{L}\p{N}]+/gu)) if (!words.has(m[0])) words.set(m[0], m.index);
  const called = nameWords(String(text).replace(ADDRESS, (x) => ' '.repeat(x.length)));
  // a site called after a place (the site of a town) is not meant when a text names the place
  const all = sourcesNow(db), { places } = all;
  const isPlace = (w) => {
    if (!places.has(w)) places.set(w, R(db).prepare("SELECT name FROM places WHERE name LIKE '%' || ? || '%'").all(w).some((p) => p.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(w)));
    return places.get(w);
  };
  // an address names the one site it belongs to, not also the site whose address it ends with (papers.town.example, town.example)
  const by = new Map();
  t = t.replace(ADDRESS, (x, host, i) => { const home = homeOf(all, host); if (!home) return host.padEnd(x.length); if (!by.has(home.id)) by.set(home.id, i); return ' '.repeat(x.length); });
  return calledBy(all).map((s) => {
    const at = [by.get(s.id) ?? -1, ...s.names.map((w) => nameAt(t, w))];
    for (const w of s.words) if (words.has(w) && !isPlace(w)) at.push(words.get(w));
    // the name in front may be an ordinary word (resistance.museum.example), so it counts only where it is written as a name
    for (const w of s.fronts) if (called.has(w) && !isPlace(w)) at.push(called.get(w));
    return { id: s.id, at: Math.min(...at.filter((n) => n >= 0)) };
  }).filter((x) => Number.isFinite(x.at));
}
/** The registered sources a text names, by name, address or a word of their own (the name in the address counts as a whole word): ids. */
export const sourcesNamed = (db, text) => mentions(db, text).map((x) => x.id);
/** The sources a round leaves alone, by its task or itself: a list of ids. */
export const leftOut = (db, { task = null, round = null }) => P((task != null
  ? R(db).prepare('SELECT r.without FROM research_rounds r JOIN research_tasks t ON t.round_id = r.id WHERE t.id = ?').get(task)
  : R(db).prepare('SELECT without FROM research_rounds WHERE id = ?').get(round))?.without, []);
/** The source a lead's title names first, which is what the lead is about; null when it names none. A title cut short may end within the name. */
export function firstNamed(db, title) {
  const first = mentions(db, title).sort((a, b) => a.at - b.at)[0]?.id;
  if (first || !/…\s*$/.test(title)) return first || null;
  const t = String(title).toLowerCase().replace(/[\s…]+$/, '');
  return listSources(db).find((s) => { const w = s.name.toLowerCase(); for (let n = w.length - 1; n >= 8; n--) if (t.endsWith(w.slice(0, n))) return true; return false; })?.id || null;
}

/** Does the text say that another source will do as well: "at the North archive or the South archive"? */
function orAnother(db, id, text) {
  const all = mentions(db, text).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
  return all.some((x, i) => {
    if (!i || ![x.id, all[i - 1].id].includes(id)) return false;
    const between = String(text).slice(all[i - 1].at, x.at);   // from the first one's name to the second's
    return between.length < 100 && !/[.;:]\s|\n/.test(between) && /\s(or|eller)\s.{0,20}$/i.test(between);
  });
}

const TELLS = /^(?:first|then|next|now|please)?,? ?(?:use|read|search|look|open|check|try|find|browse|go through)\b/i;
/**
 * The source a lead is about: the one its title names first; else the one its how and why tell to use ("Use the parish
 * books at the North archive. The index at the South archive had nothing."). null when they tell of none, of more than
 * one, which may each do, or when the title or the why names it with another ("at the North archive or the South archive").
 */
export function leadAbout(db, lead) {
  const first = firstNamed(db, lead?.title || '');
  if (first) return [lead.title, lead.why].some((x) => orAnother(db, first, x || '')) ? null : first;
  const told = String(`${lead?.how || ''}\n${lead?.why || ''}`).replace(OPENED_FROM, ' ').split(/(?<=[.!?;:])\s+|\n+/).filter((x) => TELLS.test(x.trim()));
  const ids = new Set(told.flatMap((x) => sourcesNamed(db, x)));
  return ids.size === 1 ? [...ids][0] : null;
}

function linkLeadSources(db, leadId, text) {
  R(db).prepare('DELETE FROM lead_sources WHERE lead_id = ?').run(leadId);
  for (const id of sourcesNamed(db, text)) R(db).prepare('INSERT OR IGNORE INTO lead_sources (lead_id, source_id) VALUES (?, ?)').run(leadId, id);
}

/** Match the open leads to the archives known now: a site met since a lead was written may be the one it names. */
export function linkLeads(db) {
  for (const l of listLeads(db)) if (l.state === 'ready' || l.state === 'waiting') linkLeadSources(db, l.id, `${l.where || ''}\n${l.how || ''}\n${l.title || ''}`);
}

// ---------- proposals, events, notes ----------

export function addProposal(db, { kind, title, payload = null, fromTask = null, state = 'open', note = null }) {
  return Number(R(db).prepare('INSERT INTO proposals (kind, title, payload, from_task, state, created_at, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(kind, title, J(payload), fromTask, state, now(), note).lastInsertRowid);
}
export const listProposals = (db, state = null) => (state
  ? R(db).prepare('SELECT * FROM proposals WHERE state = ? ORDER BY id DESC').all(state)
  : R(db).prepare('SELECT * FROM proposals ORDER BY id DESC LIMIT 300').all()).map((p) => ({ ...p, payload: P(p.payload) }));
export const getProposal = (db, id) => { const p = R(db).prepare('SELECT * FROM proposals WHERE id = ?').get(id); return p && { ...p, payload: P(p.payload) }; };
export function setProposalPayload(db, id, payload, title = null) {
  R(db).prepare('UPDATE proposals SET payload = ?, title = COALESCE(?, title) WHERE id = ?').run(J(payload), title, id);
}
export function decideProposal(db, id, state, by, note = null) {
  R(db).prepare('UPDATE proposals SET state = ?, decided_at = ?, decided_by = ?, note = COALESCE(?, note) WHERE id = ?').run(state, now(), by, note, id);
}

/** Back to the queue, undecided (what an agent decided and the owner wants to decide). */
export function reopenProposal(db, id, payload) {
  R(db).prepare("UPDATE proposals SET state = 'open', decided_at = NULL, decided_by = NULL, note = NULL, payload = ? WHERE id = ?").run(J(payload), id);
}
/** An earlier question to the owner that asks the same, whatever became of it (withdrawn ones aside), or null. */
export const askedBefore = (db, question) => R(db).prepare("SELECT id, title, state, note, json_extract(payload, '$.question') q, json_array_length(payload, '$.files') files FROM proposals WHERE kind = 'question' AND state <> 'withdrawn' ORDER BY id DESC").all()
  .find((p) => similarText(p.q || p.title, question)) || null;
/** The questions the owner answered in words or with photos, newest first: [{ id, question, answer, files, lead, leads, date }]; leads: its own and those of the questions that asked the same. */
export const answeredQuestions = (db, { max = 30 } = {}) => R(db).prepare("SELECT * FROM proposals WHERE kind = 'question' AND state = 'approved' AND (COALESCE(note, '') <> '' OR json_array_length(payload, '$.files') > 0) ORDER BY decided_at DESC LIMIT ?").all(max)
  .map((p) => ({ ...p, payload: P(p.payload) })).map((p) => ({ id: p.id, question: p.payload?.question || p.title, answer: p.note || '', files: p.payload?.files || [], lead: p.payload?.lead || null, leads: [p.payload?.lead, ...(p.payload?.also || []).map((x) => x.lead)].filter(Boolean), date: String(p.decided_at || '').slice(0, 10), by: p.decided_by }));

export function logEvent(db, kind, text, { roundId = null, taskId = null, at = null } = {}) {
  R(db).prepare('INSERT INTO research_events (at, round_id, task_id, kind, text) VALUES (?, ?, ?, ?, ?)').run(at || now(), roundId, taskId, kind, text);
}
export const listEvents = (db, limit = 100) => R(db).prepare('SELECT * FROM research_events ORDER BY id DESC LIMIT ?').all(limit);
const listNotes = (db, kind = null) => (kind ? R(db).prepare('SELECT * FROM research_notes WHERE kind = ? ORDER BY id').all(kind) : R(db).prepare('SELECT * FROM research_notes ORDER BY id').all()).map((n) => ({ ...n, data: P(n.data) }));
export const listLines = (db) => R(db).prepare('SELECT * FROM research_lines ORDER BY pos, id').all().map((l) => ({ ...P(l.data, {}), id: l.id, title: l.title }));

// ---------- the shapes the admin research page reads (plan.json / log.json before) ----------

export function planShape(db) {
  const leads = listLeads(db);
  const byArea = new Map();
  for (const l of leads) (byArea.get(l.area) || byArea.set(l.area, []).get(l.area)).push(l);
  const meta = P(R(db).prepare("SELECT data FROM research_notes WHERE kind = 'plan-meta'").get()?.data, {});
  return { ...meta, lines: listLines(db), areas: listAreas(db).map((a) => ({ ...a, leads: (byArea.get(a.id) || []).map(({ area, ...l }) => l) })) };
}

export function logShape(db, settingsOf) {
  const st = settingsOf || ((k) => R(db).prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null);
  const paused = st('research.paused') === '1';
  const STATE = { forbidden: 'off-limits', login: 'login', owner: 'ok' };
  return {
    status: { state: paused ? 'paused' : 'active', since: st('research.pausedSince') || null, note: st('research.statusNote') || null, mode: st('research.mode') || 'manual' },
    archives: listSources(db).map((s) => ({
      id: s.id, name: s.name, url: s.url, state: s.access !== 'open' ? STATE[s.access] : (s.state === 'blocked' ? 'blocked' : s.state === 'ok' ? 'ok' : s.state),
      blockedUntil: s.blocked_until, checked: s.updated_at?.slice(0, 10),
      rules: rulesText(s, { browser: st('research.browser') === '1' }), note: s.notes,
    })),
    lines: listLines(db),
    treeFixes: listProposals(db).filter((p) => p.kind === 'tree-fix').map((p) => ({ ...(p.payload || {}), id: p.id, title: p.title, state: p.state === 'approved' ? 'applied' : p.state, applied: p.decided_at?.slice(0, 10) })),
    decisions: listNotes(db, 'decision').map((n) => ({ date: n.date, text: n.text })),
    events: R(db).prepare('SELECT * FROM research_events ORDER BY id').all().map((e) => ({ date: e.at.slice(0, 10), text: e.text })),
  };
}

/** A source's rules in words. browser: researchers may read it in a browser: true or 'chrome' for the owner's Chrome, 'own' for the research browser. */
export function rulesText(s, { browser = false } = {}) {
  if (s.access === 'forbidden') return 'Never fetched: off limits.';
  const p = s.policy;
  const limits = `at least ${p.minIntervalSec} s between requests, at most ${p.maxPerTask} per task, ${p.maxParallelTasks} task${p.maxParallelTasks === 1 ? '' : 's'} at once${p.cooldownSec ? `, ${Math.round(p.cooldownSec / 60)} min pause after a round` : ''}, ${p.dailyCap} a day`;
  if ((s.access === 'owner' || s.access === 'login') && browser) return `Needs the owner's sign-in: read it only in the browser, in the session the owner already has there${browser === 'own' ? ' (the research browser)' : ''} (never sign in yourself). Claim each page with browser_visit: ${limits}.`;
  if (s.access === 'owner') return 'Only the owner, in their own signed-in browser. The research tools never fetch it.';
  if (s.access === 'login') return 'Needs a login: the research tools never fetch it.';
  return `${limits[0].toUpperCase()}${limits.slice(1)}. Enforced by the fetch tools.`;
}

/** A source pack's notes on how to use a site (its "howto"), or ''. */
export function howtoText(id) {
  const h = KNOWN_SOURCES.find((k) => k.id === id)?.howto;
  return Array.isArray(h) ? h.join('\n') : (h || '');
}

// ---------- one-time move from the data folder ----------

function fileJson(raw, rel) {
  const r = raw.prepare('SELECT f.sha256, b.data FROM files f JOIN blobs b ON b.sha256 = f.sha256 WHERE f.path = ?').get(rel);
  if (!r) return null;
  try { return { sha: r.sha256, json: JSON.parse(Buffer.from(r.data).toString('utf8')) }; } catch { return null; }
}

export function importLegacyResearch(raw) {
  const plan = fileJson(raw, 'research/plan.json');
  const log = fileJson(raw, 'research/log.json');
  if (!plan && !log) return;
  const at = now();
  const history = (rel, sha, stats) => raw.prepare('INSERT INTO imports (kind, label, path, sha256, imported_at, actor, stats) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('research.legacy', rel.split('/').pop(), rel, sha, at, 'migration', J(stats));

  // sources first, so leads can be linked to them
  if (log) {
    const archives = log.json.archives || [];
    const seen = new Set();
    for (const a of archives) {
      const host = hostOf(a.url);
      const known = KNOWN_SOURCES.find((k) => k.domains.some((d) => host === d || host?.endsWith(`.${d}`)));
      const id = known?.id || slug(a.name);
      seen.add(id);
      const blocked = a.state === 'blocked';
      const until = blocked ? (String(a.rules || '').match(/(\d{4}-\d{2}-\d{2})/)?.[1] || null) : null;
      upsertSource(raw, {
        id, name: known?.name || a.name, url: a.url, domains: known?.domains || (host ? [host] : []), pack: known?.pack || null,
        access: known?.access || (a.state === 'off-limits' ? 'forbidden' : a.state === 'login' ? 'login' : /owner/i.test(a.name) ? 'owner' : 'open'),
        state: blocked ? 'blocked' : 'ok', blocked_until: until ? `${until}T00:00:00.000Z` : null,
        policy: known?.policy || {},
        notes: [a.note, a.rules ? `Rules as written before: ${a.rules}` : null].filter(Boolean).join('\n'),
        // a blocked index needs a test query before it is trusted again; the owner sets it
        canary: blocked ? { url: null, mustMatch: [], note: 'Set a test query whose results show the parish and surname searched; decoys fail it.' } : null,
      });
    }
    for (const k of KNOWN_SOURCES.filter((x) => x.access === 'forbidden' && !seen.has(x.id))) upsertSource(raw, { ...k, state: 'ok' });

    const L = log.json;
    if (L.status?.state === 'paused') {
      raw.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('research.paused', '1');
      if (L.status.since) raw.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('research.pausedSince', L.status.since);
      if (L.status.note) raw.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('research.statusNote', L.status.note);
    }
    for (const d of L.decisions || []) raw.prepare('INSERT INTO research_notes (kind, date, text) VALUES (?, ?, ?)').run('decision', d.date || null, d.text);
    for (const e of L.events || []) logEvent(raw, 'legacy', e.text, { at: `${e.date || at.slice(0, 10)}T12:00:00.000Z` });
    for (const f of L.treeFixes || []) {
      const { title, state, applied, ...payload } = f;
      raw.prepare('INSERT INTO proposals (kind, title, payload, state, created_at, decided_at, decided_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run('tree-fix', title, J(payload), state === 'applied' ? 'approved' : state || 'open', at, applied ? `${applied}T12:00:00.000Z` : null, applied ? 'owner' : null);
    }
    history('research/log.json', log.sha, { archives: archives.length, treeFixes: (L.treeFixes || []).length, events: (L.events || []).length });
  }

  if (plan) {
    const p = plan.json;
    const lines = new Map();
    for (const l of [...(p.lines || []), ...(log?.json.lines || [])]) lines.set(l.id, { ...(lines.get(l.id) || {}), ...l });
    let i = 0;
    for (const l of lines.values()) { const { id, title, ...rest } = l; raw.prepare('INSERT OR REPLACE INTO research_lines (id, title, pos, data) VALUES (?, ?, ?, ?)').run(id, title || id, i++, J(rest)); }
    const { areas = [], lines: _l, ...meta } = p;
    raw.prepare('INSERT INTO research_notes (kind, text, data) VALUES (?, ?, ?)').run('plan-meta', 'plan.json header', J(meta));
    let leads = 0;
    areas.forEach((a, ai) => {
      upsertArea(raw, a, ai);
      (a.leads || []).forEach((l, li) => { upsertLead(raw, a.id, l, li); leads++; });
    });
    history('research/plan.json', plan.sha, { areas: areas.length, leads });
  } else if (log?.json.lines) {
    log.json.lines.forEach((l, i) => { const { id, title, ...rest } = l; raw.prepare('INSERT OR REPLACE INTO research_lines (id, title, pos, data) VALUES (?, ?, ?, ?)').run(id, title || id, i, J(rest)); });
  }
  raw.prepare("DELETE FROM files WHERE path IN ('research/plan.json', 'research/log.json')").run();
  raw.prepare('INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .run(at, 'migration', 'research.legacy.import', 'file', 'research/plan.json, research/log.json', J({ plan: Boolean(plan), log: Boolean(log) }));
}

const POLICY_WORDS = { minIntervalSec: 'interval', maxPerTask: 'per task', maxParallelTasks: 'tasks at once', cooldownSec: 'pause after a round', dailyCap: 'a day' };

/**
 * Where a registered source's access or limits differ from its source pack's (a pack only seeds the
 * registry; an owner may have changed a limit on purpose). [{ source, name, field, registry, pack }].
 */
export function packDrift(db) {
  const out = [];
  for (const s of listSources(db)) {
    const k = KNOWN_SOURCES.find((x) => x.id === s.id);
    if (!k) continue;
    if ((k.access || 'open') !== s.access) out.push({ source: s.id, name: s.name, field: 'access', registry: s.access, pack: k.access || 'open' });
    for (const [key, word] of Object.entries(POLICY_WORDS)) {
      const want = { ...DEFAULT_POLICY, ...(k.policy || {}) }[key];
      if (want !== s.policy[key]) out.push({ source: s.id, name: s.name, field: word, registry: s.policy[key], pack: want });
    }
  }
  return out;
}

/**
 * Is this page other people's trees or compilations (a secondary source)? From the source's pack:
 * "secondary": true (the whole site), or a list of patterns for its pages that are (a site with both
 * records and members' trees).
 */
export const isSecondary = (s, url = '') => inPack(s, 'secondary', url);

/** Is this page a typed copy or an index of a record, not the record itself ("transcription" in the source's pack, as "secondary")? */
export const isTranscription = (s, url = '') => inPack(s, 'transcription', url);

function inPack(s, key, url) {
  const v = s && KNOWN_SOURCES.find((k) => k.id === s.id)?.[key];
  if (v === true) return true;
  if (!Array.isArray(v)) return false;
  return v.some((re) => { try { return new RegExp(re, 'i').test(String(url)); } catch { return false; } });
}

/** Does finding `f` follow from other findings (compare.mjs), so that no record says it itself? */
export const isConclusion = (f) => Array.isArray(f?.sources) && f.sources.length > 0 && f.sources.every((s) => s?.finding);

/** Does finding `f` rest only on typed copies (pages that are, or records of the copy on this machine, records.mjs): no picture of the record, and no page among its sources that is anything else? (Other people's trees do not count.) */
export function restsOnCopy(db, f) {
  const list = (x) => (Array.isArray(x) ? x : []);
  if (list(f?.images).length || list(f?.pendingImages).length || !list(f?.sources).length) return false;
  const kinds = f.sources.map((s) => {
    if (s?.record) return 'copy';
    try { const src = sourceForHost(db, new URL(s.url).hostname); return isSecondary(src, s.url) ? 'tree' : isTranscription(src, s.url) ? 'copy' : 'other'; } catch { return 'other'; }
  });
  return kinds.includes('copy') && !kinds.includes('other');
}
