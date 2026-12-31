// "Likely in this census": the whole tree compared with every census kept on the site (records.mjs), and the households that
// may be somebody's. A match is a place to look, never proof: nothing here changes the tree or makes a finding.
//
//   treePeople(tree, pol)            the people as a census could show them; nobody who may be living
//   matchSet(file, people, { … })    one pass over a census: the best households of everybody who was alive that year
//   matchCensuses(db, { … })         every census that needs it. Takes minutes, so the site runs it as a process of its own
//                                    (server/census-match.mjs, familykeeper records match)
//   matchState(db), matchDue(db)     how far it is, and whether it is time to compare again
//   likely(db)                       the list for the page, with what the family and the research know already
//   household(db, …)                 one household of the list, and the next best ones of its people
//   answerMatch(db, …)               "Not them", remembered in the table census_answers; and taking that back
//   matchToLead(db, …)               a household as a lead of the research plan
//
// How sure: each thing that fits or does not is worth bits (log2 of how much likelier it makes the person), set beforehand and
// not tuned: how rare the names are in that census, the year of birth, the exact birthday, the place of birth, places the
// person lived (rarer is worth more, nearer in time too), marital status, and the family who should be there that year with
// ages that fit. The probability is 2^score / (everybody in the census + the sum of 2^score over the best households).
// Residences and whatever the research found are left out: they may come from a census themselves.
//
// What a comparison gives is kept beside the sets (likely-<set>.json) and can be made again at any time; the answers are in
// the database, as only people can give them.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { treeJson } from '../materialize.mjs';
import { ToolError } from './fetcher.mjs';
import { policy, personBlocked } from './policy.mjs';
import { recordSets, recordsDir, censusYears, householdOf } from './records.mjs';
import { readState, writeState, processAlive } from './records-fetch.mjs';
import { nameKeys, placeKeys, otherNames, nearKey, soundKey } from './record-names.mjs';
import { gapContext, checkFills, GapError } from './gaps.mjs';
import { saveLead } from './leads.mjs';
import * as S from './store.mjs';

const VERSION = 2;        // of the score and of what is kept: another one compares everything again
const TOP = 30;           // households a person's probability is worked out over …
const KEEP = 5;           // … and so many are kept
const LEAST = 0.02;       // a household less likely than this, if it were the only one, is not kept
export const SHOWN = 0.1; // the page has nothing below this
const HOME = 60;          // people of a household that are noted: a workhouse can have hundreds
const DAY = 86400e3, STATE = 'matching';

const arr = (x) => (Array.isArray(x) ? x : []);
const uniq = (list) => [...new Set(list.filter(Boolean))];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const yearOf = (e) => e?.date?.year ?? null;

// ---------- the people of the tree ----------

// a whole country says nothing about where to look
const COUNTRIES = new Set(['danmark', 'denmark', 'dk', 'polen', 'poland', 'norge', 'norway', 'sverige', 'sweden', 'tyskland', 'germany'].map(soundKey));
const placesIn = (text) => placeKeys(text || '').filter((k) => !COUNTRIES.has(k));
const eventsOf = (p, types) => arr(p?.events).filter((e) => types.includes(e.type)).map((e) => ({ year: yearOf(e), keys: placesIn(e.placeLabel || e.place) }));

/** Everybody a census could have, as it could show them: { id, sex, born, approx, birthday, died, given, surnames, birthplace, lived, married, parents, siblings, partners, children }. */
export function treePeople(tree, pol) {
  const P = tree.people, family = (id) => tree.families?.[id];
  const born = (p) => yearOf(p?.birth) ?? yearOf(arr(p?.events).find((e) => e.type === 'baptism'));
  const out = [];
  for (const p of Object.values(P)) {
    if (personBlocked(pol, p, tree)) continue;
    const own = arr(p.childOf).map(family).filter(Boolean), pairs = arr(p.spouseIn).map(family).filter(Boolean).map((f) => {
      const marriage = arr(f.events).find((e) => e.type === 'marriage') || f.marriage;
      return { id: f.husband === p.id ? f.wife : f.husband, year: yearOf(marriage), keys: placesIn(marriage?.placeLabel || marriage?.place), children: arr(f.children) };
    });
    const parents = uniq(own.flatMap((f) => [f.husband, f.wife])), siblings = uniq(own.flatMap((f) => arr(f.children))).filter((id) => id !== p.id);
    const children = uniq(pairs.flatMap((x) => x.children)).map((id) => P[id]).filter(Boolean), firstChild = Math.min(...children.map(born).filter(Boolean));
    let year = born(p);
    const approx = year == null;
    if (approx) {   // about when, by the family
      const by = [Number.isFinite(firstChild) ? firstChild - 28 : null, ...pairs.map((x) => born(P[x.id])), ...siblings.map((id) => born(P[id])), ...pairs.map((x) => x.year && x.year - 27),
        ...parents.map((id) => born(P[id])).map((y) => y && y + 30)].filter(Boolean);
      if (!by.length) continue;
      year = Math.round(by.reduce((a, b) => a + b) / by.length);
    }
    const n = p.name || {}, father = parents.map((id) => P[id]).find((x) => x?.sex === 'M'), fathers = nameKeys(father?.name?.given)[0], iso = p.birth?.date?.iso;
    out.push({
      id: p.id, sex: p.sex === 'M' ? 'm' : p.sex === 'F' ? 'f' : null, born: year, approx, birthday: /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.replace(/-/g, '') : null,
      died: yearOf(p.death) ?? yearOf(arr(p.events).find((e) => e.type === 'burial')), given: nameKeys(n.given),
      // also the patronymic, and a wife under her husband's name
      surnames: uniq([n.surname, n.marriedSurname, ...arr(n.marriedSurnames), ...arr(p.otherNames).map((x) => x.surname)].flatMap(nameKeys)
        .concat(fathers ? `p${fathers.slice(1)}` : [], p.sex === 'F' ? pairs.flatMap((x) => nameKeys(P[x.id]?.name?.surname).slice(-1)) : [])),
      birthplace: uniq(eventsOf(p, ['birth', 'baptism']).flatMap((x) => x.keys)),
      lived: [...eventsOf(p, ['birth', 'baptism', 'death', 'burial', 'confirmation']), ...pairs.map(({ year: y, keys }) => ({ year: y, keys })),
        ...children.flatMap((x) => eventsOf(x, ['birth', 'baptism'])), ...siblings.flatMap((id) => eventsOf(P[id], ['birth', 'baptism']))].filter((x) => x.keys.length),
      married: Math.min(...pairs.map((x) => x.year || 9999), Number.isFinite(firstChild) ? firstChild : 9999),
      parents, siblings, partners: uniq(pairs.map((x) => x.id)), children: children.map((x) => x.id),
    });
  }
  return out;
}

const alive = (p, year) => p.born <= year + (p.approx ? 5 : 0) && (p.died == null ? year - p.born <= 95 : p.died >= year);

/** Who should be with somebody that year: the partner, children, and while under 30 the parents, brothers and sisters. */
function around(p, year, by) {
  const get = (ids, kind, fits) => ids.map((id) => by.get(id)).filter((q) => q && alive(q, year) && q.given.length && fits(q)).map((q) => ({ q, kind }));
  const young = (q) => year - q.born < 30;
  return [...get(p.partners, 'partner', () => p.married <= year + 1), ...get(p.children, 'child', young), ...(young(p) ? [...get(p.parents, 'parent', () => true), ...get(p.siblings, 'sibling', young)] : [])];
}

// ---------- one census ----------

// "here in the parish", as a place of birth
const HERE = /^(født )?(her|i|her i)?\s*(sognet|sogn|byen|her|sammesteds|samme sted|dersteds)\.?$|^her\b/i;
const sexOf = (s) => ({ m: 'm', k: 'f', f: 'f', w: 'f' })[String(s || '').replace('[', '')[0]?.toLowerCase()] || null;
const sexFits = (a, b) => !a || !b || a === b;

/**
 * Goes through a census once, household by household, and keeps the best of each person. people: from treePeople; cited: person id ->
 * Set of the records here that the research cites for them, only to say how well it did: known counts those who are in such a
 * household, or in one that is cited for their parents, partner, children, brothers or sisters, by name, sex and age.
 * Returns { year, rows, people: { id: { z, top: [{ s, rid, name, born, place, home, n, why, but }] } }, known }.
 */
export function matchSet(file, people, { year, cited = new Map(), onPart = null } = {}) {
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    d.exec('PRAGMA cache_size = -32768');
    const names = new Map(d.prepare('SELECT key, n FROM names').all().map((x) => [x.key, x.n]));
    const places = new Map(), often = new Map();
    let N = 0;
    for (const p of d.prepare('SELECT * FROM places').all()) {
      N += p.n;
      const all = new Set(placeKeys([p.parish, p.district, p.county].filter(Boolean).join(' ')));
      places.set(p.id, { parish: placeKeys(p.parish), all, text: uniq([p.parish, p.county]).join(', ') });
      for (const k of all) often.set(k, (often.get(k) || 0) + p.n);
    }

    const memo = (make) => { const had = new Map(); return (k) => { let v = had.get(k); if (v === undefined) had.set(k, v = make(k)); return v; }; };
    const spellings = memo((k) => otherNames(k));
    const nameBits = memo((k) => Math.log2(N / Math.max(spellings(k).reduce((n, x) => n + (names.get(x) || 0), 0), 3)));
    const placeBits = memo((k) => Math.log2(N / Math.max(often.get(k) || 0, 50)));
    // a first name one letter off, by who typed it
    const nearOnes = memo((k) => (k.length < 6 ? [] : [...names.keys()].filter((x) => x.length >= 5 && x[0] === k[0] && x[1] === k[1] && nearKey(x, k, 1) === 1 && !spellings(k).includes(x))));

    const by = new Map(people.map((p) => [p.id, p])), byName = new Map();
    const here = people.filter((p) => p.given.length && alive(p, year)).map((p) => ({ p, family: around(p, year, by), surnames: new Set(p.surnames.flatMap(spellings)), top: [], near: new Map() }));
    // the most that the family could add: who is not among the best even so needs no look at the household
    for (const x of here) x.most = Math.min(25, x.family.reduce((n, { q }) => n + Math.max(...q.given.map((g) => clamp(nameBits(g) - 1, 1, 7))) * 0.9 + 2.5, 0));
    // who a row with this first name and year of birth may be, as [person, their name for it, bits off]: millions of rows ask
    const add = (k, y, may) => { const of = byName.get(k) || byName.set(k, new Map()).get(k); if (of.has(y)) of.get(y).push(may); else of.set(y, [may]); };
    for (const x of here) for (const k of uniq(x.p.given.slice(0, 2).flatMap((g) => [...spellings(g), ...nearOnes(g)]))) {
      const { given, born, approx } = x.p, exact = given.find((g) => spellings(g).includes(k)), may = [x, exact || given.find((g) => nearOnes(g).includes(k)), exact ? 0 : 3], far = approx ? 15 : 5;
      add(k, null, may);
      for (let y = born - far; y <= born + far; y++) add(k, y, may);
    }

    /** The family who should be there: { bits, why, but }. */
    const relatives = (x, r, home) => {
      const used = new Set([r]), found = {};
      let bits = 0, n = 0;
      for (const { q, kind } of x.family) {
        let best = 0, who = null;
        for (const m of home) {
          const far = m.born ? Math.abs(m.born - q.born) : null;
          if (used.has(m) || !sexFits(q.sex, m.sex) || far > (q.approx ? 12 : 4)) continue;
          const g = q.given.find((k) => spellings(k).includes(m.keys[0]));
          if (!g) continue;
          const b = clamp(nameBits(g) - 1, 1, 7) * 0.9 + (far == null || q.approx ? 0 : far <= 1 ? 2.5 : 1);
          if (b > best) { best = b; who = m; }
        }
        if (who) { used.add(who); bits += best; n++; found[kind] = (found[kind] || 0) + 1; }
      }
      const but = [];
      bits = Math.min(bits, 25);
      if (x.family.some((f) => f.kind === 'partner') && !found.partner) { bits -= 1.5; but.push('partner'); }
      if (x.family.length > 1 && !n) { bits -= 1.5; but.push('family'); }
      return { bits, why: Object.entries(found).map(([kind, k]) => `${kind}:${k}`), but };
    };

    /** How well a row fits somebody: { s, why, but }, or null when it cannot be more than least. g: their first name that it has, off: bits less for a letter off. */
    const score = (x, g, off, r, home, least) => {
      const { p } = x, why = [], but = [];
      if (off) but.push('spelling');
      let s = clamp(nameBits(g) - 1 - off, 0, 9) - (p.given.indexOf(g) ? 1 : 0);
      const rest = r.keys.slice(1), second = p.given.length > 1 && p.given.find((k) => k !== g && rest.some((y) => spellings(k).includes(y)));
      if (second) s += clamp(nameBits(second) - 1, 1, 6) * 0.7;
      const last = rest.filter((k) => k !== second), surname = last.find((k) => x.surnames.has(k));
      if (surname) { s += clamp(nameBits(surname), 2, 10); why.push('surname'); }
      else if (last.length && p.surnames.length) {
        if (last.some((k) => k.length >= 6 && p.surnames.some((y) => y[0] === k[0] && nearKey(y, k, 1) === 1))) { s += 2; why.push('surname'); }
        else { s -= p.sex === 'f' && p.married <= year ? 1.5 : 3; but.push('surname'); }
      }
      let age = null;
      if (r.born) {
        const far = Math.abs(r.born - p.born);
        age = p.approx ? (far <= 6 ? 1 : far <= 12 ? 0 : -2) : [3, 2.5, 1.2, 0, -1.5, -3][far] ?? -6;
      }
      if (r.birthday && p.birthday) {
        if (r.birthday === p.birthday) age = 11; else if (r.birthday.slice(4) === p.birthday.slice(4)) age = 8; else { age = Math.min(age ?? 0, -3); but.push('birthday'); }
        if (age > 0) why.push('birthday');
      } else if (age > 0) why.push('born'); else if (age < 0) but.push('born');
      s += age ?? 0;
      if (p.birthplace.length && r.birthplace.length) {
        const same = p.birthplace.filter((k) => r.birthplace.includes(k)).map(placeBits);
        s += same.length ? clamp(Math.max(...same) * 0.8, 1, 8) : -3;
        (same.length ? why : but).push('birthplace');
      }
      if (p.lived.length) {
        let bits = x.near.get(r.place);
        if (bits === undefined) {
          const same = p.lived.flatMap((l) => l.keys.filter((k) => r.place.all.has(k)).map((k) => placeBits(k) * (l.year != null && Math.abs(l.year - year) <= 15 ? 0.8 : 0.5)));
          x.near.set(r.place, bits = same.length ? clamp(Math.max(...same), 0.5, 8) : -2);
        }
        s += bits;
        (bits > 0 ? why : but).push('place');
      }
      if (/^(ugift|u$|unmarried|single)/i.test(r.marital) && p.married < year) { s -= 3; but.push('married'); }
      if (s + x.most <= least) return null;
      const kin = relatives(x, r, home);
      return { s: s + kin.bits, why: [...why, ...kin.why], but: [...but, ...kin.but] };
    };

    const total = N || 1;
    let home = [], now = null, rows = 0;
    const flush = () => {
      let rids = null;
      for (const r of home) for (const [x, g, off] of byName.get(r.keys[0])?.get(r.born || null) || []) {
        if (!sexFits(x.p.sex, r.sex)) continue;
        const { top } = x, least = top.length >= TOP ? top.at(-1).s : -Infinity, fit = score(x, g, off, r, home, least);
        if (!fit || fit.s <= least) continue;
        const had = top.findIndex((c) => c.key === now);
        if (had >= 0) { if (top[had].s >= fit.s) continue; top.splice(had, 1); }
        rids ||= home.slice(0, HOME).map((m) => m.rid);
        top.push({ key: now, ...fit, rid: r.rid, name: r.name, born: r.born, place: r.place.text, home: rids, n: home.length });
        top.sort((a, b) => b.s - a.s);
        if (top.length > TOP) top.pop();
      }
      home = [];
    };
    for (const r of d.prepare('SELECT id, rid, place, household, born, name, sex, birth, marital, birthplace FROM records ORDER BY id').iterate()) {
      if (++rows % 100000 === 0) onPart?.(Math.min(0.99, rows / total));
      const key = r.household ?? `row ${r.id}`, place = places.get(r.place), keys = nameKeys(r.name);
      if (key !== now) { flush(); now = key; }
      if (!keys.length || !place) continue;
      home.push({ rid: r.rid, name: r.name, keys, sex: sexOf(r.sex), born: r.born, birthday: /^\d{8}$/.test(r.birth || '') ? r.birth : null, marital: String(r.marital || '').replace('[', ''),
        birthplace: r.birthplace ? (HERE.test(r.birthplace) ? place.parish : placeKeys(r.birthplace)) : [], place });
    }
    flush();

    const out = {}, known = { n: 0, first: 0, five: 0, sure: 0, wrong: 0 };
    const homeOf = d.prepare('SELECT household FROM records WHERE rid = ?'), rowsOf = d.prepare('SELECT name, sex, born FROM records WHERE household = ?');
    const rowsIn = memo((key) => rowsOf.all(key));
    /** The households somebody is in by what the research found. A record can be cited for who is not in it: a child born later, say. */
    const theirs = (p) => new Set([p.id, ...p.parents, ...p.siblings, ...p.partners, ...p.children].flatMap((id) => [...(cited.get(id) || [])]).map((rid) => homeOf.get(rid)?.household)
      .filter((key) => key != null && rowsIn(key).some((r) => p.given.some((g) => spellings(g).includes(nameKeys(r.name)[0])) && sexFits(p.sex, sexOf(r.sex)) && !(r.born && Math.abs(r.born - p.born) > (p.approx ? 15 : 6)))));
    for (const { p, top } of here) {
      const z = total + top.reduce((n, c) => n + 2 ** c.s, 0), mine = cited.size ? theirs(p) : null;
      if (mine?.size) {
        const at = top.findIndex((c) => mine.has(c.key)), sure = top.length && 2 ** top[0].s / z >= 0.9;
        known.n++;
        if (at === 0) known.first++;
        if (at >= 0 && at < 5) known.five++;
        if (sure) known.sure++;
        if (sure && at !== 0) known.wrong++;
      }
      const keep = top.slice(0, KEEP).filter((c) => 2 ** c.s / (total + 2 ** c.s) >= LEAST).map(({ key, ...c }) => ({ ...c, s: Number(c.s.toFixed(2)) }));
      if (keep.length) out[p.id] = { z, top: keep };
    }
    return { year, rows, people: out, known };
  } finally { d.close(); }
}

// ---------- all of them ----------

/** The sets that are one census with households: only there does it say something who lives with whom. */
export const censuses = (db) => recordSets(db).filter((s) => s.years?.length === 1 && s.households > 1).map((s) => ({ ...s, year: s.years[0].year }));

const resultFile = (db, set) => path.join(recordsDir(db), `likely-${set}.json`);
const readResult = (db, set) => { try { return JSON.parse(fs.readFileSync(resultFile(db, set), 'utf8')); } catch { return null; } };
/** Is it of this very set, by this score? */
const isOf = (r, s) => r?.v === VERSION && r.importedAt === s.importedAt && r.records === s.records;

/** The records the research cites: set -> person id -> Set of the records' ids. fits(finding): only those of some findings. */
function citedIn(tree, fits = () => true) {
  const out = new Map();
  for (const p of Object.values(tree.people)) for (const f of arr(p.research?.findings).filter(fits)) for (const s of arr(f.sources)) {
    const at = String(s?.record || '').indexOf('/');
    if (at < 1) continue;
    const set = s.record.slice(0, at), of = out.get(set) || out.set(set, new Map()).get(set);
    of.set(p.id, (of.get(p.id) || new Set()).add(s.record.slice(at + 1)));
  }
  return out;
}

export const matchState = (db) => readState(db, STATE);
export const isMatching = (state) => state?.phase === 'compare';
/** The first state, for the one who starts the process that does it; and the last, when that process ended without saying how. */
export const matchStarts = (db, pid) => writeState(db, { phase: 'compare', pid, sets: [], part: 0, startedAt: new Date().toISOString() }, STATE);
export function matchEnded(db, phase = 'stopped') { const s = matchState(db); if (isMatching(s)) writeState(db, { ...s, phase }, STATE); }

/**
 * Compare the tree with the censuses that were not compared with it as it is now; all: with every one again.
 * Returns the last state: { phase: 'done', sets: [{ set, year, people, known }], tree }.
 */
export function matchCensuses(db, { all = false, onState = () => {} } = {}) {
  const was = matchState(db);
  if (isMatching(was) && was.pid !== process.pid && processAlive(was.pid)) throw new Error('The tree is being compared with the censuses already.');
  const { hash: stamp, json } = treeJson(db), tree = JSON.parse(json), people = treePeople(tree, policy(db)), cited = citedIn(tree, (f) => !f.rejected && f.confidence !== 'possible');
  const hash = crypto.createHash('sha256').update(JSON.stringify(people)).digest('hex').slice(0, 32), sets = censuses(db);
  let state = { phase: 'compare', pid: process.pid, sets: [], part: 0, total: sets.length, startedAt: new Date().toISOString() }, wrote = 0;
  const say = (more, now = true) => {
    state = { ...state, ...more };
    if (!now && Date.now() - wrote < 1000) return;
    wrote = Date.now();
    writeState(db, state, STATE);
    onState(state);
  };
  try {
    say({});
    for (const f of fs.readdirSync(recordsDir(db))) if (/^likely-.+\.json$/.test(f) && !sets.some((s) => f === `likely-${s.set}.json`)) fs.rmSync(path.join(recordsDir(db), f), { force: true });
    for (const s of sets) {
      say({ set: s.set, year: s.year, part: 0 });
      let r = readResult(db, s.set);
      if (all || !isOf(r, s) || r.tree !== hash) {
        r = { v: VERSION, set: s.set, importedAt: s.importedAt, records: s.records, tree: hash, at: new Date().toISOString(), ...matchSet(s.file, people, { year: s.year, cited: cited.get(s.set), onPart: (part) => say({ part }, false) }) };
        const file = resultFile(db, s.set);
        fs.writeFileSync(`${file}.part`, JSON.stringify(r));
        fs.renameSync(`${file}.part`, file);
      }
      say({ sets: [...state.sets, { set: s.set, year: s.year, people: Object.keys(r.people).length, known: r.known }] });
    }
    say({ phase: 'done', part: 1, set: null, stamp });
    return state;
  } catch (e) {
    say({ phase: 'failed', error: e.message });
    throw e;
  }
}

/** Is it time to compare? At once for a set that was not compared yet; for a tree that changed once a day, as it changes all the time. */
export function matchDue(db, now = Date.now()) {
  const sets = censuses(db);
  if (!sets.length) return false;
  const s = matchState(db), ago = s ? now - Date.parse(s.at) : Infinity;
  if (isMatching(s)) return false;
  if (s?.phase === 'failed' && ago < DAY) return false;
  if (s?.phase === 'waiting') return true;            // it made room for something else
  if (s?.phase === 'stopped') return ago > 3600e3;   // the site was restarted, maybe because of this. What it had done is kept, so it gets further each time
  if (!s || sets.some((x) => !s.sets.some((y) => y.set === x.set) || !isOf(readHead(db, x.set), x))) return true;
  return ago > DAY && treeJson(db).hash !== s.stamp;
}
const heads = new Map();   // file -> { at, head }: a result can be large, and this is asked every few minutes
function readHead(db, set) {
  const file = resultFile(db, set);
  try {
    const { mtimeMs, size } = fs.statSync(file), at = `${mtimeMs} ${size}`;
    if (heads.get(file)?.at !== at) { const { v, importedAt, records } = JSON.parse(fs.readFileSync(file, 'utf8')); heads.set(file, { at, head: { v, importedAt, records } }); }
    return heads.get(file).head;
  } catch { return null; }
}

// ---------- the list ----------

const isOpen = (l) => ['ready', 'waiting', 'blocked', 'needs-human', 'someday'].includes(l?.state);
const answersOf = (db) => db.raw.prepare('SELECT person_id person, record, answer, lead_id lead, by, at FROM census_answers').all();

/** Is this finding about a census of that year, wherever it was read? */
const ofCensus = (f, year) => !f.rejected && ((f.eventType === 'census' && f.date?.year === year) || (f.eventType === 'census' && String(f.date?.iso || '').startsWith(String(year))) || censusYears(f.title).includes(year));

/**
 * What the page shows: { sets, cards, state }. A card is a household with everybody of the tree whose best one it is:
 * { set, year, place, size, state, lead, prob (of the surest), people: [{ id, record, name, born, prob, why, but }] }. Its state:
 *   found   the research has cited this household      lead    it is a lead already, or the plan asks for their census of that year
 *   known   the research has that census for them, from another household or an archive
 *   no      somebody said that it is not them         new     none of these
 */
export function likely(db) {
  const tree = JSON.parse(treeJson(db).json), pol = policy(db), sets = censuses(db), cited = citedIn(tree), stands = citedIn(tree, (f) => !f.rejected);
  const alias = (id) => (tree.people[id] ? id : tree.merged?.[id] || id), leads = new Map(S.listLeads(db).map((l) => [l.id, l])), asked = new Map();
  for (const l of leads.values()) if (isOpen(l)) for (const y of censusYears(l.title)) for (const id of arr(l.people)) asked.set(`${y} ${alias(id)}`, l);
  const answers = new Map();
  for (const a of answersOf(db)) { const k = `${alias(a.person)} ${a.record.split('/')[0]}`; answers.set(k, [...(answers.get(k) || []), { ...a, rid: a.record.slice(a.record.indexOf('/') + 1) }]); }
  const blocked = new Map(), mayLive = (id) => { if (!blocked.has(id)) blocked.set(id, Boolean(personBlocked(pol, tree.people[id], tree))); return blocked.get(id); };
  const cards = new Map();

  for (const s of sets) {
    const r = readResult(db, s.set);
    if (!isOf(r, s)) continue;
    // what somebody said is wrong was looked at too, but is not where they are
    const own = stands.get(s.set) || new Map(), all = new Set([...(cited.get(s.set)?.values() || [])].flatMap((x) => [...x]));
    const put = (id, c, prob, state, lead = null) => {
      const key = `${s.set} ${c.home[0]} ${state} ${lead?.id || ''}`;
      if (!cards.has(key)) cards.set(key, { set: s.set, year: s.year, place: c.place, size: c.n, state, lead: lead && { id: lead.id, title: lead.title, state: lead.state }, people: [] });
      cards.get(key).people.push({ id, record: `${s.set}/${c.rid}`, name: c.name, born: c.born, prob: Number(prob.toFixed(3)), why: c.why, but: c.but, at: (c.home.indexOf(c.rid) + 1) || Infinity });
    };
    for (const [was, { z, top }] of Object.entries(r.people)) {
      const id = alias(was);
      if (!tree.people[id] || mayLive(id) || (id !== was && r.people[id])) continue;
      const said = answers.get(`${id} ${s.set}`) || [], no = (c) => said.some((a) => a.answer === 'no' && c.home.includes(a.rid));
      const out = top.filter(no), left = top.filter((c) => !out.includes(c)), rest = z - out.reduce((n, c) => n + 2 ** c.s, 0);
      for (const c of out) put(id, c, 2 ** c.s / z, 'no');
      const mine = own.get(id), theirs = mine && left.find((c) => c.home.some((rid) => mine.has(rid)));
      const best = theirs || left[0], prob = best ? 2 ** best.s / rest : 0;
      if (!best || (prob < SHOWN && !theirs)) continue;
      if (theirs || best.home.some((rid) => all.has(rid))) { put(id, best, prob, 'found'); continue; }
      const a = said.find((x) => x.answer === 'lead' && best.home.includes(x.rid)), lead = leads.get(a?.lead) || asked.get(`${s.year} ${id}`);
      if (lead) put(id, best, prob, 'lead', lead);
      else put(id, best, prob, mine || arr(tree.people[id].research?.findings).some((f) => ofCensus(f, s.year)) ? 'known' : 'new');
    }
  }
  const list = [...cards.values()];
  // as the census has them; one who is past what is noted of a big household last
  for (const c of list) { c.prob = Math.max(...c.people.map((p) => p.prob)); c.people.sort((a, b) => a.at - b.at); for (const p of c.people) delete p.at; }
  list.sort((a, b) => b.prob - a.prob || b.people.length - a.people.length || a.year - b.year);
  return { sets: sets.map((s) => ({ set: s.set, year: s.year, title: s.title })), cards: list, state: matchState(db) };
}

/** The card with this record in the list as it is now, and those of the ids given that are on it. */
function cardOf(db, { record, people = null }) {
  const card = likely(db).cards.find((c) => c.people.some((p) => p.record === record));
  if (!card) throw new ToolError('This household is not on the list any more. Load the page again.');
  const some = people ? card.people.filter((p) => people.includes(p.id)) : card.people;
  if (!some.length) throw new ToolError('Say who it is about.');
  return { ...card, people: some };
}

/** The next best households of somebody in a set, as they were compared: [{ record, name, born, place, prob }]. */
function othersOf(db, id, set, not) {
  const x = readResult(db, set)?.people[id];
  return arr(x?.top).filter((c) => !c.home.includes(not)).map((c) => ({ record: `${set}/${c.rid}`, name: c.name, born: c.born, place: c.place, prob: Number((2 ** c.s / x.z).toFixed(3)) })).filter((c) => c.prob >= 0.01).slice(0, 3);
}

/** A household of the list as the census has it, with who of it is meant, and the next best ones of its people. */
export function household(db, record) {
  const card = cardOf(db, { record }), rid = (p) => p.record.slice(card.set.length + 1);
  return { ...householdOf(db, record), people: card.people.map((p) => ({ id: p.id, record: p.record, others: othersOf(db, p.id, card.set, rid(p)) })) };
}

// ---------- the answers ----------

/** "Not them" (no: true), or taking that back. people: ids, or everybody the household is shown for. */
export function answerMatch(db, { record, people = null, no }, { by }) {
  const card = cardOf(db, { record, people });
  if (no ? card.state === 'no' : card.state !== 'no') throw new ToolError('Somebody answered this meanwhile. Load the page again.');
  db.transaction(() => {
    for (const p of card.people) {
      if (no) setAnswer(db, p, 'no', null, by);
      else {
        // it may have been said of somebody else in that household, or of who this person was before two were made one
        const tree = JSON.parse(treeJson(db).json), top = readResult(db, card.set)?.people[p.id]?.top || [], home = top.find((c) => `${card.set}/${c.rid}` === p.record)?.home || [];
        for (const a of answersOf(db)) if (a.answer === 'no' && (tree.merged?.[a.person] || a.person) === p.id && home.some((rid) => a.record === `${card.set}/${rid}`)) db.raw.prepare('DELETE FROM census_answers WHERE person_id = ? AND record = ?').run(a.person, a.record);
      }
    }
    db.audit(by, no ? 'research.census.no' : 'research.census.undo', 'records', card.people[0].record, { people: card.people.map((p) => p.id) });
  });
  return { people: card.people.map((p) => p.id) };
}
const setAnswer = (db, p, answer, lead, by) => db.raw.prepare('INSERT INTO census_answers (person_id, record, answer, lead_id, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (person_id, record) DO UPDATE SET answer = excluded.answer, lead_id = excluded.lead_id, by = excluded.by, at = excluded.at')
  .run(p.id, p.record, answer, lead, by, new Date().toISOString());

/** The area for matches of people the plan has no area for. */
const OWN_AREA = { id: 'census-matches', title: 'People who may be in a census', kind: 'theme', status: 'open', question: 'Are they the people of these households?' };
function areaFor(db, people) {
  const n = new Map();
  for (const l of S.listLeads(db)) if (l.area && arr(l.people).some((id) => people.includes(id))) n.set(l.area, (n.get(l.area) || 0) + 1);
  const most = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || S.listAreas(db).find((a) => arr(a.people).some((id) => people.includes(id)))?.id;
  if (most) return most;
  if (!S.getArea(db, OWN_AREA.id)) S.upsertArea(db, OWN_AREA, 999);
  return OWN_AREA.id;
}

const WHY = { surname: 'the surname', born: 'the year of birth', birthday: 'the birthday', birthplace: 'the place of birth', place: 'a place they lived', partner: 'the partner', child: 'children', parent: 'parents', sibling: 'brothers and sisters' };
const BUT = { ...WHY, spelling: 'the first name is a letter off', married: 'the census says unmarried', family: 'nobody of the family is with them', partner: 'the partner is not there' };
const inWords = (codes, words) => codes.map((c) => { const [k, n] = c.split(':'); return `${words[k] || k}${Number(n) > 1 ? ` (${n})` : ''}`; }).join(', ');

/** A household of the list becomes a lead for the next rounds. Returns the lead's id. */
export function matchToLead(db, { record, people = null }, { by }) {
  const card = cardOf(db, { record, people });
  if (card.state === 'lead') throw new ToolError('The plan has a lead about this already.');
  if (card.state === 'no') throw new ToolError('Somebody said that this is not them. Take that back first.');
  const tree = JSON.parse(treeJson(db).json), set = recordSets(db).find((s) => s.set === card.set), nameOf = (id) => tree.people[id]?.name?.full || id;
  const ids = card.people.map((p) => p.id), names = ids.map(nameOf), who = names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and ');
  const facts = card.people.map((p) => {
    const others = othersOf(db, p.id, card.set, p.record.slice(card.set.length + 1));
    return [`- ${nameOf(p.id)} (${p.id}): record ${p.record}, "${p.name}"${p.born ? `, born about ${p.born}` : ''}, ${Math.min(99, Math.round(p.prob * 100))}% by the comparison.`,
      p.why.length ? ` Fits: ${inWords(p.why, WHY)}.` : '', p.but.length ? ` Does not fit: ${inWords(p.but, BUT)}.` : '',
      others.length ? ` Next best: ${others.map((o) => `${o.record} "${o.name}", ${o.place} (${Math.round(o.prob * 100)}%)`).join('; ')}.` : ''].join('');
  });
  let how = `find_records with set ${card.set} shows the household. Say what ties each person to it and what speaks against it, compare namesakes of the same age, and look for what else it tells: ages, places of birth, who lives with them.`;
  for (const f of facts) if (how.length + f.length < 2900) how += `\n${f}`;
  const ctx = gapContext(db, { tree });
  // which blank it could fill: a child is with its parents, and a census says how old somebody is and where from
  const fills = ids.flatMap((id) => [card.year - (tree.people[id].birth?.date?.year || 0) < 20 ? `${id} parents` : null, `${id} birth`]).filter(Boolean)
    .find((f) => { try { return checkFills(ctx, f); } catch (e) { if (e instanceof GapError) return false; throw e; } });
  const { id } = saveLead(db, {
    area: areaFor(db, ids), title: `${who.slice(0, 80)} in the census of ${card.year}${card.place ? `, ${card.place.slice(0, 30)}` : ''}`, people: ids, ...(fills ? { fills } : {}),
    why: 'A program compared the tree with the censuses kept on this site, by names, years, places and family, and this household may be theirs. That is a place to look, never proof.',
    where: [set?.title, `kept on this site as ${card.set}`, set?.insteadOf && `instead of ${set.insteadOf}`].filter(Boolean).join(', '), how, from: 'Likely in the censuses', allowSimilar: true,
  }, { by });
  db.transaction(() => { for (const p of card.people) setAnswer(db, p, 'lead', id, by); });
  return { lead: id, title: S.getLead(db, id).title };
}
