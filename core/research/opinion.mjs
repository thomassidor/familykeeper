// An opinion on each tree fix that waits for the owner: plain rules, no model, that say whether the change
// is certain, field by field. It decides nothing and changes nothing in the tree: it is kept on the proposal
// (payload.opinion), shown with it, and compared with what the owner decides, to learn whether such rules
// could be trusted to decide.
//
//   refreshOpinions(db, { id })     work out the opinion on the open tree fixes (or one), and store what changed
//   opinionReport(db, { past })     the opinions next to the owner's decisions; past: also on fixes decided
//                                   without one, worked out now from what was known when they were decided
//
// opinion: { at, sure, parts: [{ part, to, sure, reasons: [code], records, findings: [id], readings: [id] }] }
//   part: a field of the person, "spouse", "marriage", "relative" or "notParents"; records: how many independent records say so.
//
// A field is certain when all of this holds, and each thing that fails is a reason:
//   family           never: a partner, a marriage, a parent or a child (merges are not tree-fix changes at all)
//   living           never: the person is not recorded as dead
//   replaces         never: the tree has another value. Only an empty field, or the same date made more
//                    precise (1861 or about 1861 -> 1861-02-06), can be certain
//   no-record, one-record   two independent records must say it. Findings about the same event (a scan and an
//                    index of one baptism, a census year) are one record, and so are two of which one cites the
//                    page the other rests on (the first source a finding names is its record). Other people's
//                    trees, what only follows from other findings, "possible" findings, pages nobody opened and findings that wait for a check are not counted
//   conflict         no finding about the person may say otherwise, however weak it is
//   no-reading, reading-silent, reading-differs   a second reading of an image behind it must give the value too

import { fold, PLACE_WORDS_RE } from '../text.mjs';
import { dbVfs } from '../vfs.mjs';
import { treeOf } from '../materialize.mjs';
import { fieldsOf, parseDate } from '../person-fields.mjs';
import { FAMILY_PARTS } from '../tree-edit.mjs';
import { queueViews, fixRows } from './queue.mjs';
import { isAgentActor } from './agents.mjs';
import { sharesName } from './review.mjs';
import { policy } from './policy.mjs';
import { changeStamp } from '../change-stamp.mjs';
import * as S from './store.mjs';

const P = (s) => { try { return JSON.parse(s); } catch { return null; } };
const arr = (x) => (Array.isArray(x) ? x : []);
const DATES = new Set(['birthDate', 'deathDate']);
const PLACES = new Set(['birthPlace', 'deathPlace']);
/** The event a field is about, and the event types whose record is that event's own. */
const EVENT = { birthDate: 'birth', birthPlace: 'birth', deathDate: 'death', deathPlace: 'death' };
const TYPE = { baptism: 'birth', burial: 'death' };

// ---------- values ----------

const LOOSE = /^(abt|about|ca|c|circa|omkring|ok|bef|before|før|aft|after|efter|est|estimated|~)\b|^~/i;
const DOUBT = /\?|possibly|unclear|uncertain/i;
const DAY = String.raw`\d{4}-\d{2}(?:-\d{2})?|\d{1,2}\.?\s+\p{L}{3,}\.?,?\s+\d{4}|\p{L}{3,}\s+\d{4}|\d{4}`;
const read = (s) => { try { return parseDate(s); } catch { return null; } };
const year = (v) => Number(v.iso.slice(0, 4));

/** A date in a finding or a reading as { iso, loose, side }; loose: about, or not surely read; side: 'before' or 'after' it. null: no date. */
export function dateValue(x) {
  if (x == null || x === '') return null;
  const texts = (typeof x === 'object' ? [x.iso, x.raw] : [x]).filter(Boolean).map((s) => String(s).trim());
  const loose = texts.some((s) => LOOSE.test(s));
  for (const s of texts) { const d = read(s); if (d) return { iso: d.iso, loose: loose || Boolean(d.qualifier), ...(['before', 'after'].includes(d.qualifier) ? { side: d.qualifier } : {}) }; }
  // a date with more around it ("1875-04-20, Hillside parish")
  for (const s of texts) {
    const d = read(s.match(new RegExp(`(?<![\\p{L}\\d])(?:${DAY})(?!\\d)`, 'u'))?.[0]);
    if (d) return { iso: d.iso, loose: loose || DOUBT.test(s) || (s.match(/\d{4}/g) || []).length > 1 };
  }
  return null;
}

const sameDate = (to, v) => (to.loose ? Math.abs(year(to) - year(v)) <= 1 : !v.loose && v.iso.startsWith(to.iso));
/** Is a date on the wrong side of a "before" or "after"? Two on the same side never are. */
function wrongSide(a, b) {
  if (a.side === b.side) return false;
  const [s, d] = a.side ? [a, b] : [b, a], sign = s.side === 'before' ? 1 : -1;
  if (d.loose && !d.side) return sign * (year(d) - year(s)) > 2;
  const n = Math.min(s.iso.length, d.iso.length), x = d.iso.slice(0, n), y = s.iso.slice(0, n);
  return sign > 0 ? x > y : x < y;
}
/** A year next to a full date in it can both be right; an estimate may be two years off. */
const otherDate = (to, v) => (to.side || v.side ? wrongSide(to, v) : to.loose || v.loose ? Math.abs(year(to) - year(v)) > 2 : !(v.iso.startsWith(to.iso) || to.iso.startsWith(v.iso)));

/** Does `b` name the place `a` starts with ("Mill Lane, Hillside parish": Mill Lane)? What only shares a county is another place. */
const names = (a, b) => { const first = fold(String(a).split(/[,(;]/)[0].replace(PLACE_WORDS_RE, ' ')).replace(/\b(church|kirke|kirche)\b/g, '').trim(); return Boolean(first) && ` ${fold(b)} `.includes(` ${first} `); };

const same = (field, to, v) => (DATES.has(field) ? sameDate(to, v) : PLACES.has(field) ? names(to, v) : fold(to) === fold(v));
const other = (field, to, v) => (DATES.has(field) ? otherDate(to, v) : PLACES.has(field) ? !names(to, v) && !names(v, to) : fold(to) !== fold(v));

/** Is `to` the date `from` made more precise? */
export function finer(from, to) {
  const a = read(from), b = read(to);
  if (!a || !b || b.qualifier || ['before', 'after'].includes(a.qualifier)) return false;
  return b.iso.length > a.iso.length && b.iso.startsWith(a.iso);
}

/** Can two dates not both be right? (1866 and 3 May 1866 can, and so can "about 1866" and December 1865.) */
export function datesApart(a, b) {
  const x = dateValue(a), y = dateValue(b);
  return Boolean(x && y) && otherDate(x, y);
}

// ---------- what a finding says ----------

const WORDS = { birth: String.raw`born|birth|b\.|født|fødsel|f\.|geboren|geb\.`, death: String.raw`died|death|død|gestorben|gest\.` };   // not "d.": in Danish that is "on the"
const SAID = Object.fromEntries(Object.entries(WORDS).map(([k, w]) => [k, new RegExp(`(?<![\\p{L}])(?:${w})\\s+(?:on\\s+|den\\s+|d\\.\\s+|in\\s+)?((?:about\\s+|c(?:a|irca)?\\.?\\s+|omkring\\s+)?(?:${DAY}))(?!\\d)`, 'iu')]));
const SAID_AT = Object.fromEntries(Object.entries(WORDS).map(([k, w]) => [k, new RegExp(`(?<![\\p{L}])(?:${w})\\s+(?:(?:${DAY})\\s+)?(?:in|at|i|på)\\s+(\\p{Lu}[^,;:()]*)`, 'u')]));
/** "… 1901 census: Anna, widow, husband died 1899": that is the husband's. */
const KIN = /(?<!\p{L})(husband|wife|spouse|son|daughter|child|father|mother|brother|sister|mand|kone|hustru|søn|datter|barn|far|mor)(?!\p{L})[^,;:.()]*$/iu;
const inWords = (s, re) => { const m = re.exec(String(s || '')); return m && !KIN.test(m.input.slice(0, m.index)) ? m[1] : null; };

/**
 * What finding `f` says about a field of person `id`: its proposed value, its event, and what its title or date
 * says in words ("1901 census: …, born 6 February 1861"). One about a relative speaks of that relative.
 */
function says(f, field, id) {
  const out = [], add = (x) => { const v = DATES.has(field) ? dateValue(x) : String(x ?? '').trim(); if (v) out.push(v); };
  const ev = EVENT[field];
  if (f.person === id) {
    add((f.change || f.proposedChange)?.fields?.[field]);
    if (ev && f.kind !== 'relative') {
      if (DATES.has(field)) {
        if (f.eventType === ev) add(f.date);
        for (const s of [f.title, f.date?.raw]) add(inWords(s, SAID[ev]));
      } else {
        if ((TYPE[f.eventType] || f.eventType) === ev && f.eventType !== 'burial') add(f.place);
        add(inWords(f.title, SAID_AT[ev]));
      }
    }
  }
  if (DATES.has(field) && f.relative?.inTreeId === id && f.person !== id) add(f.relative[ev]);
  return out;
}

/** Baptised before the birth, or buried before the death, that it would give? */
function outOfOrder(f, field, to, id) {
  if (f.person !== id || f.kind === 'relative' || !DATES.has(field) || to.loose || f.eventType !== (field === 'birthDate' ? 'baptism' : 'burial')) return false;
  const v = dateValue(f.date);
  return Boolean(v) && !v.loose && v.iso.slice(0, to.iso.length) < to.iso.slice(0, v.iso.length);
}

/** Which record a finding rests on: whose event it is, what and when, and its first source's address. */
function recordOf(f) {
  const whose = f.kind === 'relative' ? f.relative?.inTreeId || fold(f.relative?.name) || 'relative' : f.person;
  const type = TYPE[f.eventType] || f.eventType || f.kind;
  const urls = arr(f.sources).map((s) => s.url || s.record).filter(Boolean);
  return { what: `${whose} ${type}`, year: ['birth', 'death'].includes(type) ? '' : dateValue(f.date)?.iso.slice(0, 4) || null, first: arr(f.sources)[0]?.url || arr(f.sources)[0]?.record || null, urls };
}
const sameRecord = (a, b) => (a.what === b.what && (a.year === b.year || a.year == null || b.year == null))
  || Boolean(a.first && b.urls.includes(a.first)) || Boolean(b.first && a.urls.includes(b.first));

/** How many of these findings rest on records of their own. */
function independent(findings) {
  const recs = findings.map(recordOf);
  // starting from each, as one can be tied to two that are not tied to each other
  return Math.max(0, ...recs.map((r) => recs.reduce((kept, x) => (kept.some((k) => sameRecord(k, x)) ? kept : [...kept, x]), [r]).length));
}

// ---------- what a second reading says ----------

const READS = { birth: /birth|born|fød|geb/i, baptism: /bapt|christening|christened|døb|dåb|tauf/i, death: /death|died|død|gest|deceas/i, burial: /bur(ial|ied)|begrav/i };
/** An entry somebody is only named in, as a parent or a witness, gives another person's dates. */
const NAMED_IN = /\b(named|mentioned|mother|father|parents?|witness|sponsor|godparent|husband|wife|spouse|bride|groom)\b/i;

/** A second reading of `f`'s image against the value for person `id`: 'agrees', 'differs' or 'silent' (it does not give this field of theirs). */
function readingSays(f, id, person, reading, field, to) {
  if (f.person !== id) return 'silent';
  if (!reading?.found) return 'differs';
  if (!reading.name || !sharesName(person, reading.name)) return ['fact', 'relative'].includes(f.kind) ? 'silent' : 'differs';
  if (f.kind === 'relative' || f.entry || NAMED_IN.test(reading.event || '')) return 'silent';
  const ev = EVENT[field], event = String(reading.event || '');
  if (DATES.has(field)) {
    const [own, church] = ev === 'birth' ? [READS.birth, READS.baptism] : [READS.death, READS.burial];
    const given = arr(reading.otherDates).filter((d) => own.test(d?.what || '') && !church.test(d.what) && !NAMED_IN.test(d.what)).map(dateValue).filter(Boolean);
    const main = own.test(event) ? dateValue(reading.date) : null;
    // an entry of a birth and a baptism has one main date, and it can be either
    const either = church.test(event);
    if (main && (!either || sameDate(to, main))) given.push(main);
    if (given.some((v) => otherDate(to, v))) return 'differs';
    return given.some((v) => sameDate(to, v)) ? 'agrees' : 'silent';
  }
  if (PLACES.has(field)) {
    if (!READS[ev].test(event) && !(ev === 'birth' && READS.baptism.test(event))) return 'silent';
    return [reading.place, reading.residence].some((x) => x && names(to, x)) ? 'agrees' : 'silent';
  }
  if (['given', 'surname'].includes(field)) return ` ${fold(reading.name)} `.includes(` ${fold(to)} `) ? 'agrees' : 'silent';
  return 'silent';
}

// ---------- the opinion ----------

/** What the rules look at; at: as it was then (findings and readings known, values in the tree). */
function evidence(db, tree, at = null) {
  const merged = tree.merged || {};
  const alias = (id) => (tree.people[id] ? id : merged[id] || id);
  const ended = at && new Map(db.raw.prepare('SELECT group_id g, MIN(ended_at) t FROM research_tasks WHERE ended_at IS NOT NULL GROUP BY group_id').all().map((r) => [r.g, r.t]));
  const known = (f) => !at || (ended.get(f.group) || tree.research?.groups?.[f.group]?.researchedAt || '') <= at;
  const all = Object.entries(tree.people).flatMap(([person, p]) => arr(p.research?.findings).map((f) => ({ ...f, person }))).filter(known);
  const readings = new Map();
  for (const r of db.raw.prepare("SELECT id, finding, reading, read_at FROM research_readings WHERE status = 'done' ORDER BY id").all()) {
    const x = P(r.reading);
    if ((!at || r.read_at <= at) && !(x?.picture && !x.found)) readings.set(r.finding, { id: r.id, ...x });
  }
  const checks = db.raw.prepare("SELECT payload, state, created_at, decided_at FROM proposals WHERE kind = 'check-finding'").all();
  const doubted = new Set(checks.filter((c) => (at ? c.created_at <= at && (!c.decided_at || c.decided_at > at || c.state === 'rejected') : ['open', 'rejected'].includes(c.state))).map((c) => P(c.payload)?.finding));
  const secondary = (f) => f.secondaryOnly || (arr(f.sources).length > 0 && f.sources.every((s) => { try { return S.isSecondary(S.sourceForHost(db, new URL(s.url).hostname), s.url); } catch { return false; } }));
  const opened = (f) => arr(f.sources).some((s) => !arr(f.unverifiedSources).includes(s.url));
  // both are asked for each part of each change, so they are worked out once: whom a finding is about, and whether it counts
  const by = new Map(), counted = new Map();
  for (const f of all) if (!f.rejected) for (const id of new Set([f.person, alias(f.relative?.inTreeId)])) by.set(id, [...(by.get(id) || []), f]);
  const counts = (f) => ['confirmed', 'probable'].includes(f.confidence) && !doubted.has(f.id) && !S.isConclusion(f) && !secondary(f) && opened(f);
  return { tree, alias, readings,
    about: (id) => by.get(id) || [],
    counts: (f) => { if (!counted.has(f)) counted.set(f, counts(f)); return counted.get(f); } };
}

function judgeField(ev, { id, person, finding, dead, from }, field, raw) {
  const reasons = [], isDate = DATES.has(field), to = isDate ? dateValue(raw) : String(raw ?? '');
  if (!dead) reasons.push('living');
  const empty = from == null || from === '' || (field === 'sex' && from === 'U');
  if (!to || !(empty || (isDate && finer(from, raw)))) reasons.push('replaces');
  const about = ev.about(id);
  const said = to ? about.map((f) => [f, says(f, field, id)]) : [];
  const back = said.filter(([f, vs]) => ev.counts(f) && vs.some((v) => same(field, to, v))).map(([f]) => f);
  const records = independent(back);
  if (records < 2) reasons.push(records ? 'one-record' : 'no-record');
  if (said.some(([f, vs]) => vs.some((v) => other(field, to, v)) || outOfOrder(f, field, to, id))) reasons.push('conflict');
  // the image of the fix's own finding, or of another that says the same
  const behind = new Set([...about.filter((f) => f.id === finding), ...back]);
  const read = to ? [...behind].filter((f) => ev.readings.has(f.id)).map((f) => [ev.readings.get(f.id).id, readingSays(f, id, person, ev.readings.get(f.id), field, to)]) : [];
  if (!read.length) reasons.push('no-reading');
  else if (read.some(([, x]) => x === 'differs')) reasons.push('reading-differs');
  else if (!read.some(([, x]) => x === 'agrees')) reasons.push('reading-silent');
  return { part: field, to: raw, sure: !reasons.length, reasons, records, findings: back.map((f) => f.id), readings: read.map(([r]) => r) };
}

/** The opinion on a change to a person, or null when there is nothing to have one on. skip: parts the tree has already. */
function judge(ev, payload, { skip = [], before = null, dead = null } = {}) {
  const id = ev.alias(payload.person), person = ev.tree.people[id], change = payload.change;
  if (!person || !change) return null;
  const now = fieldsOf(person);
  const who = { id, person, finding: payload.finding, dead: dead ?? now.deceased };
  const parts = Object.entries(change.fields || {}).filter(([k]) => !skip.includes(k)).map(([k, v]) => judgeField(ev, { ...who, from: before ? before(k, now[k]) : now[k] }, k, v));
  for (const k of FAMILY_PARTS) if (change[k] && !skip.includes(k)) parts.push({ part: k, to: change[k], sure: false, reasons: ['family'], records: 0, findings: [], readings: [] });
  return parts.length ? { sure: parts.every((x) => x.sure), parts } : null;
}

const bare = (o) => (o ? JSON.stringify([o.sure, o.parts]) : null);

/**
 * Work out the opinion on the open tree fixes (or the one with this id) and store those that changed.
 * Returns how many did. It never stops what called it: an opinion that fails is logged (strict: thrown).
 */
export function refreshOpinions(db, { id = null, strict = false } = {}) {
  const all = id == null, year = new Date().getFullYear();   // who may be living depends on the year
  // nothing was written since they were all worked out: they stand
  if (all && !strict && isSame(workedOut.get(db), changeStamp(db), year)) return 0;
  try {
    const n = workOut(db, id);
    if (all) workedOut.set(db, { stamp: changeStamp(db), year });
    return n;
  } catch (e) {
    if (strict) throw e;
    S.logEvent(db, 'opinion', `The opinion on tree fixes failed: ${e.message}`);
    return 0;
  }
}
const workedOut = new WeakMap();
const isSame = (was, stamp, year) => stamp != null && was?.stamp === stamp && was.year === year;

function workOut(db, id) {
  const open = S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix' && p.payload?.person && p.payload.change && (id == null || p.id === Number(id)));
  if (!open.length) return 0;
  const tree = treeOf(db), ev = evidence(db, tree);
  const { views } = queueViews(db, { vfs: dbVfs(db), people: tree.people, families: tree.families, merged: tree.merged || {}, proposals: open });
  const changed = [];
  for (const p of open) {
    const c = views[p.id]?.change;
    const o = judge(ev, p.payload, { skip: c ? [...c.fields.filter((x) => x.same).map((x) => x.field), ...FAMILY_PARTS.filter((k) => c[k]?.same)] : [] });
    if (bare(o) !== bare(p.payload.opinion)) changed.push([JSON.stringify(o && { at: new Date().toISOString(), ...o }), p.id]);
  }
  if (!changed.length) return 0;
  // only this key, and only while it waits: a decision keeps the opinion it was made with
  const put = db.raw.prepare("UPDATE proposals SET payload = json_set(payload, '$.opinion', json(?)) WHERE id = ? AND state = 'open'");
  // all in one write to the disk; a savepoint, as the caller may be in a transaction
  db.raw.exec('SAVEPOINT opinions');
  try { for (const x of changed) put.run(...x); } catch (e) { db.raw.exec('ROLLBACK TO opinions; RELEASE opinions'); throw e; }
  db.raw.exec('RELEASE opinions');
  return changed.length;
}

// ---------- the opinions next to the decisions ----------

/** The opinion the rules would have had when `p` was decided: from what was known then, and what the tree said. */
function opinionThen(db, tree, p) {
  const x = p.payload, ev = evidence(db, tree, p.decided_at);
  const f = ev.about(ev.alias(x.person)).find((y) => y.id === x.finding);
  const later = db.raw.prepare("SELECT at, detail FROM audit_log WHERE action = 'person.update' AND entity_id = ? ORDER BY id").all(x.person).map((r) => ({ at: r.at, ...P(r.detail) }))
    .filter((r) => r.at > p.decided_at || String(r.why || '').split(' (')[0] === `research queue #${p.id}`);
  const before = (k, now) => { const r = later.find((y) => y.changes?.[k]); return r ? r.changes[k].from : now; };
  // a death recorded only since does not make them dead then, unless they were born too long ago to be living
  const now = fieldsOf(tree.people[ev.alias(x.person)] || {});
  const since = Boolean(now.deathDate || now.deathPlace) && !before('deathDate', now.deathDate) && !before('deathPlace', now.deathPlace);
  const born = dateValue(before('birthDate', now.birthDate) || now.birthDate);
  const dead = now.deceased && (!since || Boolean(born && year(born) < policy(db).livingCutoffYear));
  // the owner's own correction takes the researcher's place on the proposal; the finding keeps it
  const change = f?.change || x.change;
  const skip = Object.entries(change.fields || {}).filter(([k, v]) => String(before(k, now[k]) ?? '') === String(v)).map(([k]) => k);
  return judge(ev, { ...x, change }, { before, dead, skip });
}

/** What became of a part: approved as proposed, changed (another value, or left out), own (approved, to be corrected by hand), rejected or undone. */
function outcome(p, part, undone) {
  if (p.state === 'rejected') return 'rejected';
  if (!p.payload.applied) return 'own';
  if (undone) return 'undone';
  const c = p.payload.change || {}, v = FAMILY_PARTS.includes(part.part) ? c[part.part] : c.fields?.[part.part];
  return JSON.stringify(v) === JSON.stringify(part.to) ? 'approved' : 'changed';
}

const OUTCOMES = ['approved', 'changed', 'own', 'rejected', 'undone'];
const table = () => Object.fromEntries(['sure', 'unsure'].map((k) => [k, Object.fromEntries(OUTCOMES.map((o) => [o, 0]))]));

/**
 * The opinions next to the decisions. Only what the owner decided, or confirmed, counts; what an agent decided is
 * given apart (agent), as nobody has said yet that it is right.
 * Returns { owner, agent: { fixes, parts (by field), whole (by fix) }, noChange, noOpinion, nothingNew, rows };
 * noChange and noOpinion count the owner's decisions; nothingNew (past only) those where the tree had it all already.
 */
export function opinionReport(db, { past = false } = {}) {
  const out = { noChange: 0, noOpinion: 0, nothingNew: 0, rows: [], ...Object.fromEntries(['owner', 'agent'].map((k) => [k, { fixes: 0, parts: table(), whole: table() }])) };
  const tree = treeOf(db);
  for (const r of db.raw.prepare("SELECT * FROM proposals WHERE kind = 'tree-fix' AND state IN ('approved', 'rejected') ORDER BY id").all()) {
    const p = { ...r, payload: P(r.payload) || {} };
    const by = isAgentActor(p.decided_by) && !p.payload.confirmed ? 'agent' : 'owner';
    if (!p.payload.change) { if (by === 'owner') out.noChange++; continue; }
    const o = p.payload.opinion || (past ? opinionThen(db, tree, p) : null);
    if (!o) { if (past) out.nothingNew++; else if (by === 'owner') out.noOpinion++; continue; }
    const { undone } = fixRows(db, p.id);
    const parts = o.parts.map((x) => ({ ...x, outcome: outcome(p, x, undone) }));
    const whole = parts.every((x) => x.outcome === parts[0].outcome) ? parts[0].outcome : 'changed';
    const t = out[by];
    t.fixes++;
    t.whole[o.sure ? 'sure' : 'unsure'][whole]++;
    for (const x of parts) t.parts[x.sure ? 'sure' : 'unsure'][x.outcome]++;
    out.rows.push({ id: p.id, title: p.title, by, state: p.state, sure: o.sure, outcome: whole, then: !p.payload.opinion, parts });
  }
  return out;
}

// ---------- in words, for the command line ----------

const WHY = {
  family: 'a partner or a marriage is always yours to decide', living: 'the person may be living', replaces: 'the tree has another value',
  'no-record': 'no record that counts says it', 'one-record': 'only one record says it', conflict: 'another finding says otherwise',
  'no-reading': 'no second reading', 'reading-silent': 'the second reading does not give it', 'reading-differs': 'the second reading differs',
};
const partText = (x) => (typeof x.to === 'object' ? '' : ` ${x.to}`);
/** One line for each part of an opinion. */
export const opinionText = (o) => o.parts.map((x) => `    ${x.part}${partText(x)}: ${x.sure ? `certain (${x.records} records and a second reading)` : `not certain: ${x.reasons.map((r) => WHY[r]).join('; ')}`}`).join('\n');

const SAY = { approved: 'approved', changed: 'approved with another value', own: 'approved, to be corrected by hand', rejected: 'rejected', undone: 'approved and undone later' };
const sum = (t) => OUTCOMES.reduce((n, k) => n + t[k], 0);
const outcomes = (t) => OUTCOMES.filter((k) => t[k]).map((k) => `${t[k]} ${SAY[k]}`).join(', ');
const lines = (t) => ['fixes', 'parts'].flatMap((k) => {
  const { sure, unsure } = t[k === 'fixes' ? 'whole' : 'parts'], n = sum(sure);
  return [`  ${k === 'fixes' ? 'Whole fixes' : 'Field by field'}: ${n ? `certain of ${n}, and ${sure.approved} of them were approved as proposed (${Math.round((100 * sure.approved) / n)}%): ${outcomes(sure)}` : 'certain of none'}.`,
    `    Not certain of ${sum(unsure)}${sum(unsure) ? `: ${outcomes(unsure)}` : ''}.`];
});

/** The report (opinionReport) as text. */
export function reportText(r) {
  const row = (x) => `#${x.id}  ${x.sure ? 'certain' : 'not certain'}, ${SAY[x.outcome]}${x.then ? ' (worked out afterwards)' : ''}: ${x.title}\n${opinionText(x)}`;
  const mine = r.rows.filter((x) => x.by === 'owner'), theirs = r.rows.filter((x) => x.by === 'agent');
  return [`Opinions next to your decisions: ${r.owner.fixes} tree fix(es) you decided or confirmed.`, ...(r.owner.fixes ? lines(r.owner) : []), ...mine.map(row),
    ...(r.noOpinion ? [`${r.noOpinion} more were decided without an opinion (--past works out what it would have been).`] : []),
    ...(r.nothingNew ? [`${r.nothingNew} decided fix(es) said only what the tree had already by then.`] : []),
    ...(r.noChange ? [`${r.noChange} more had no worked-out change, so there is nothing to have an opinion on.`] : []),
    ...(r.agent.fixes ? ['', `Not counted: ${r.agent.fixes} decided by an agent and not confirmed by you (familykeeper research confirm).`, ...lines(r.agent), ...theirs.map(row)] : [])].join('\n');
}
