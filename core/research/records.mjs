// Transcribed records on this machine (a census typed by volunteers, say), which research can search without asking any
// archive. Each set is an SQLite file of its own in the folder <database>.records beside the main database, made from a
// CSV by `familykeeper records import` (records-import.mjs). Without such a folder everything works as before.
//
//   recordSets(db)                  the sets there are, with what they cover and on what terms
//   addSet(db, file)                put a set made on another computer in place
//   findRecords(db, { name, … })    the households with somebody who fits, best first, as text for a researcher
//   citedRecord(db, ref)            what a finding keeps of a record it cites ("<set>/<id>"): the reference, whose it is, the household
//   householdOf(db, ref)            the household of a record, for a page: where, the reference, and a row for each person
//   recordText(db, source)          the words of a cited record, for the check after a round
//   namedAlike(text, names)         does it have one of these names, in whatever spelling?
//   servedBy(db)                    which sets here answer a lead, so that it waits for no archive
//   recordsBrief(db)                what a researcher's brief says about them, or '' when there are none
//
// A set is opened for each search and closed again, so that a new one can take its place while the site runs.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ToolError } from './fetcher.mjs';
import { sourcesNamed } from './store.mjs';
import { nameKeys, wordsOf, placeKeys, otherNames, nearKey, KEYS } from './record-names.mjs';

const now = () => new Date().toISOString();
const fileOf = (db) => (typeof db === 'string' ? db : db.file);
/** The folder with the sets of a database (its handle or its file). */
export const recordsDir = (db) => `${fileOf(db).replace(/\.(fkdb|db)$/i, '')}.records`;

export const NO_FTS = `Node ${process.versions.node} has an SQLite without full-text search (FTS5), which sets of records need. Use Node 24.`;
let fts = null;
/** Can this Node search a set? The SQLite of the first Node 22 versions was made without full-text search. */
export function hasFts() {
  if (fts != null) return fts;
  const d = new DatabaseSync(':memory:');
  try { d.exec('CREATE VIRTUAL TABLE x USING fts5(a)'); fts = true; } catch { fts = false; } finally { d.close(); }
  return fts;
}

function withSet(file, fn) {
  const d = new DatabaseSync(file, { readOnly: true });
  try { return fn(d); } finally { d.close(); }
}
const infoOf = (d) => JSON.parse(d.prepare("SELECT value FROM info WHERE key = 'set'").get().value);

const infos = new Map();   // file -> { at, info }: read again only when the file is another one
/** The sets of records there are: what the import noted of each, with its file. One that can't be read is left out (problem: why). */
export function recordSets(db, { problems = false } = {}) {
  const dir = recordsDir(db);
  let files;
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.fkdb')).sort(); } catch { return []; }
  return files.map((f) => {
    const file = path.join(dir, f);
    try {
      const { mtimeMs, size } = fs.statSync(file), at = `${mtimeMs} ${size}`;
      if (infos.get(file)?.at !== at) infos.set(file, { at, info: withSet(file, infoOf) });
      const { info } = infos.get(file);
      return { ...info, set: f.slice(0, -5), file, bytes: size, ...(!hasFts() ? { problem: NO_FTS } : info.keys !== KEYS ? { problem: 'made by another version of familykeeper: import it again' } : {}) };
    } catch (e) { return { set: f.slice(0, -5), file, problem: `can't be read (${e.message})` }; }
  }).filter((s) => problems || !s.problem);
}

/** Put a set that was made elsewhere (its .fkdb file) beside this database, in the place of one of the same name; move: the file itself, not a copy. */
export function addSet(db, file, name = null, { move = false } = {}) {
  if (!hasFts()) throw new Error(NO_FTS);
  let info;
  try { info = withSet(file, infoOf); } catch { throw new Error(`${file} is not a set of records made by familykeeper records import.`); }
  if (info.keys !== KEYS) throw new Error(`${file} was made by another version of familykeeper: import its CSV again.`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name || info.set)) throw new Error(`"${name || info.set}" is no name for a set: use lower-case letters, digits and dashes.`);
  const dir = recordsDir(db), out = path.join(dir, `${name || info.set}.fkdb`);
  if (path.resolve(file) === path.resolve(out)) throw new Error(`${file} is in its place already.`);
  fs.mkdirSync(dir, { recursive: true });
  if (move) fs.renameSync(file, `${out}.part`); else fs.copyFileSync(file, `${out}.part`);
  putInPlace(`${out}.part`, out);
  return { ...info, set: name || info.set, file: out, bytes: fs.statSync(out).size };
}

/** The parts a browser sends a finished set in: each this long, but the last. */
export const PART = 8 * 1048576;
const MOST_PARTS = 1024;   // 8 GB
/**
 * One part of a finished set that is sent from the admin page (bytes: part n of `of`, from 0). The last one puts the set in its
 * place. Returns the set then, else null. A part that is sent again replaces what came of it; an upload nobody finished goes after a day.
 */
export function takePart(db, upload, { n, of, bytes }) {
  const no = (message) => { throw new ToolError(message); };
  if (!hasFts()) no(NO_FTS);
  if (!/^[a-z0-9]{16,40}$/.test(upload) || !Number.isInteger(n) || !Number.isInteger(of) || n < 0 || n >= of || of > MOST_PARTS) no('This part of the file does not fit.');
  if (n < of - 1 ? bytes.length !== PART : !bytes.length || bytes.length > PART) no('This part of the file does not fit.');
  const dir = recordsDir(db), file = path.join(dir, `${upload}.upload`);
  fs.mkdirSync(dir, { recursive: true });
  if (n === 0) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.upload'))) { const at = path.join(dir, f); if (Date.now() - fs.statSync(at).mtimeMs > 86400e3) fs.rmSync(at, { force: true }); }
  const has = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (has < n * PART) no('A part of the file is missing: send it again.');
  if (n === 0) { const { bavail, bsize } = fs.statfsSync(dir); if (bavail * bsize < of * PART + 512 * 1048576) no('There is not enough room on the disk for this file.'); }
  const out = fs.openSync(file, has ? 'r+' : 'w');
  try { fs.writeSync(out, bytes, 0, bytes.length, n * PART); fs.ftruncateSync(out, n * PART + bytes.length); } finally { fs.closeSync(out); }
  if (n < of - 1) return null;
  try { return addSet(db, file, null, { move: true }); }
  catch (e) { fs.rmSync(file, { force: true }); throw new ToolError(e.message.replace(`${file} `, 'This file ')); }
}

/** A finished set takes the place of the one before it. */
export function putInPlace(part, out) {
  try { fs.renameSync(part, out); }
  catch (e) { fs.rmSync(part, { force: true }); throw new Error(`The new set is ready, but the old one could not be replaced (${e.code}): it may be in use, so stop the site and try again.`); }
}

export function removeSet(db, set) {
  const s = recordSets(db, { problems: true }).find((x) => x.set === set);
  if (!s) throw new Error(`There is no set ${set}.`);
  fs.rmSync(s.file);
  fs.rmSync(path.join(recordsDir(db), `likely-${set}.json`), { force: true });   // who of the tree may be in it (census-match.mjs)
  return s;
}

/** "1787–1901" or "1880": the years of a set. */
const spanOf = (s) => { const y = s.years.map((x) => x.year); return !y.length ? '' : y.length > 1 ? `${y[0]}–${y.at(-1)}` : String(y[0]); };
const count = (n) => Number(n).toLocaleString('en');
/** One set in a line: what it is, its years and where it covers. */
export function setLine(s) {
  const where = s.counties.length ? `${s.only ? 'only ' : ''}${s.counties.slice(0, 30).map((c) => c.county).join(', ')}${s.counties.length > 30 ? ` and ${s.counties.length - 30} more counties` : ''}` : '';
  const years = s.years.length > 1 && s.years.length <= 15 ? s.years.map((y) => y.year).join(', ') : spanOf(s);
  return `${s.set}: ${s.title}. ${[years && `Years: ${years}`, `${count(s.records)} people`, where && `Counties: ${where}`].filter(Boolean).join('. ')}`;
}

// ---------- searching ----------

const LOOK = 3000;      // so many that fit are compared; more is a search that says too little
const MOST = 40;        // people of one household that are shown: a workhouse can have hundreds
const AROUND = 6;       // lines before and after, when the data does not say who lived together
const CHARS = 24000;

const or = (keys) => (keys.length > 1 ? `(${keys.map((k) => `"${k}"`).join(' OR ')})` : `"${keys[0]}"`);
const and = (list) => list.filter(Boolean).join(' AND ');
const SEX = { m: 'm', male: 'm', k: 'f', f: 'f', female: 'f' };

/** The keys in a set that are a letter or two from this one (a slip of who typed it), the closest first. */
function nearOnes(d, key) {
  if (key.length < 5) return [];
  const max = key.length < 8 ? 1 : 2;
  return d.prepare('SELECT key, n FROM names WHERE key >= ? AND key < ?').all(key.slice(0, 2), `${key.slice(0, 2)}\u{10ffff}`)
    .map((x) => ({ ...x, far: nearKey(x.key, key, max) })).filter((x) => x.far && x.far <= max)
    .sort((a, b) => a.far - b.far || b.n - a.n).slice(0, 12).map((x) => x.key);
}

/** The ways to look, one after the other until something fits: { near, words, places }, and what to say of it. */
function steps({ words, place, narrow }) {
  const all = [{ say: null }, { near: true, say: 'Nobody has these names as they are usually written, so this is with names a letter or two off.' }];
  // somebody may be under another surname: the husband's, a farm's, a patronymic
  if (words > 1 && narrow) all.push({ first: true, say: 'Nobody has the whole name, so this is with the first name alone: another surname may be a married name, a farm name or a patronymic, or somebody else.' });
  if (place) all.push({ noPlace: true, say: 'Nobody fits in that place, so this is without the place.' }, { noPlace: true, near: true, say: 'Nobody fits in that place, so this is without the place, and with names a letter or two off.' });
  return all;
}

/** How well a person fits, for the order: the words of the name as written, then by sound; the year of birth. */
function fit(r, q) {
  const written = wordsOf(r.name), keys = new Set(nameKeys(r.name));
  let score = 0;
  q.words.forEach((w, i) => {
    const key = q.keys[i];
    score += written.includes(w) ? 1 : keys.has(key) ? 0.9 : otherNames(key).some((k) => keys.has(k)) ? 0.75 : 0.3;
  });
  // the names must come in the same order: Esben Iversen is not Iver Esbensen
  if (keys.size && nameKeys(r.name)[0] !== q.keys[0] && !otherNames(q.keys[0]).includes(nameKeys(r.name)[0])) score -= 0.2;
  if (q.born) score -= r.born ? Math.abs(r.born - q.born) * 0.08 : 0.4;
  return score / q.words.length;
}

function searchSet(d, q, step) {
  const spell = (key) => or([...new Set([...otherNames(key), ...(step.near ? otherNames(key).slice(0, 4).flatMap((k) => nearOnes(d, k)) : [])])]);
  const narrow = and([q.year ? `"y${q.year}"` : '', ...(step.noPlace ? [] : q.place.map((k) => `"w${k}"`))]);
  const who = and([...(step.first ? q.keys.slice(0, 1) : q.keys).map(spell), q.born ? or(Array.from({ length: 2 * q.margin + 1 }, (_, i) => `b${q.born - q.margin + i}`)) : '',
    q.sex ? `"s${q.sex}"` : '', ...(step.noPlace ? [] : q.birthplace.map((k) => `"o${k}"`)), narrow]);
  // others in the household: each somewhere in the same one
  const others = q.household.map((keys) => and([...keys.map(spell), narrow]));
  const from = `FROM found JOIN records r ON r.id = found.rowid WHERE found MATCH ?${others.map(() => ' AND r.household IN (SELECT o.household FROM found f JOIN records o ON o.id = f.rowid WHERE f.found MATCH ? AND o.household IS NOT NULL)').join('')}`;
  const n = d.prepare(others.length ? `SELECT COUNT(*) n ${from}` : 'SELECT COUNT(*) n FROM found WHERE found MATCH ?').get(who, ...others).n;
  return { n, rows: n ? d.prepare(`SELECT r.* ${from} LIMIT ${LOOK}`).all(who, ...others) : [] };
}

/** The people of a record's household, in the order of the file: { rows, more, together: does the data say they lived together }. */
function homeOf(d, r) {
  if (r.household == null) return { rows: d.prepare('SELECT * FROM records WHERE id BETWEEN ? AND ? AND place = ? ORDER BY id').all(r.id - AROUND, r.id + AROUND, r.place), more: 0, together: false };
  const n = d.prepare('SELECT COUNT(*) n FROM records WHERE household = ?').get(r.household).n;
  // of a big one the part around this person
  const before = d.prepare('SELECT COUNT(*) n FROM records WHERE household = ? AND id < ?').get(r.household, r.id).n;
  const rows = d.prepare('SELECT * FROM records WHERE household = ? ORDER BY id LIMIT ? OFFSET ?').all(r.household, MOST, n > MOST ? Math.min(n - MOST, Math.max(0, before - MOST / 2)) : 0);
  return { rows, more: n - rows.length, together: true };
}

const COLUMNS = ['Name', 'Sex', 'Age', 'Status', 'Position', 'Occupation', 'Born in', 'Comment'];
/** A person of a household as a line of a table. The year of birth follows from the age, so it is said to be about. */
const line = (r) => [r.name || '(no name)', r.sex, [r.birth || r.age, r.born && !r.birth ? `(born ${r.age ? 'about ' : ''}${r.born})` : ''].filter(Boolean).join(' '), r.marital, r.position, r.occupation, r.birthplace, r.note].map((x) => String(x || '').replace(/\|/g, '/')).join(' | ');

const placeOf = (d, r) => d.prepare('SELECT * FROM places WHERE id = ?').get(r.place) || {};
/** "Demo" as "Demo county"; what says it itself, in any language, as it is ("Demo Amt"). */
const unit = (name, kind) => name && (/\b(amt|len|county|herred|birk|district)\b/i.test(name) ? name : `${name} ${kind}`);
/** "1880 census, Testby parish, Nørre district, Demo county", as far as the data says. */
const whereOf = (p) => [[p.year, p.event || 'record'].filter(Boolean).join(' '), p.parish, unit(p.district, 'district'), unit(p.county, 'county')].filter(Boolean).join(', ');
const referenceOf = (rows, r) => [r.address || rows.find((x) => x.address)?.address, r.page && `reference ${r.page}`].filter(Boolean).join(', ');
const linkOf = (info, r) => {
  if (r.link) return /^https?:\/\//i.test(r.link) ? r.link : null;
  if (!info.link || /^row-|-again-/.test(r.rid)) return null;
  const [source, ...id] = r.rid.split('-');
  return id.length ? info.link.replace('{source}', encodeURIComponent(source)).replace('{id}', encodeURIComponent(id.join('-'))) : info.link.includes('{source}') ? null : info.link.replace('{id}', encodeURIComponent(r.rid));
};

/**
 * The households with somebody who fits, as text. name: as much of it as is known; born with margin; place (parish, town,
 * district or county); birthplace; year of the record; household: names of others in it; sex; set: only in this one.
 * Returns { n (people who fit), shown (households), text }.
 */
export function findRecords(db, { name, born = null, margin = 3, place = '', birthplace = '', year = null, household = [], sex = null, set = null, max = 6 } = {}) {
  const sets = recordSets(db);
  if (!sets.length) return { n: 0, shown: 0, text: 'There is no local copy of records here.' };
  const list = (Array.isArray(household) ? household : [household]).map(nameKeys).filter((k) => k.length);
  const q = { keys: nameKeys(name), born: Number(born) || null, margin: Math.max(0, Math.min(15, Math.trunc(Number(margin ?? 3)))), place: placeKeys(place), birthplace: placeKeys(birthplace), year: Number(year) || null, household: list, sex: SEX[String(sex || '').toLowerCase()] || null };
  q.words = wordsOf(name).slice(0, q.keys.length);
  if (!q.keys.length) throw new Error('Give a name to look for.');
  const some = sets.filter((s) => (!set || s.set === set) && (!q.year || !s.years.length || s.years.some((y) => y.year === q.year)));
  if (!some.length) return { n: 0, shown: 0, text: `The local copy has nothing ${set ? `called ${set}` : `of ${q.year}`}. It has:\n${sets.map((s) => `- ${setLine(s)}`).join('\n')}` };

  let hits = [], n = 0, said = null, many = false;
  for (const step of steps({ words: q.keys.length, place: q.place.length || q.birthplace.length, narrow: (q.born || list.length) && (q.place.length || q.birthplace.length || list.length) })) {
    for (const s of some) {
      const r = withSet(s.file, (d) => searchSet(d, q, step));
      n += r.n; many ||= r.n > LOOK;
      hits.push(...r.rows.map((x) => ({ s, r: x, score: fit(x, q) })));
    }
    if (n) { said = step.say; break; }
  }
  const asked = [name, q.born && `born ${q.born - q.margin}–${q.born + q.margin}`, place, birthplace && `born in ${birthplace}`, q.year, list.length && `with ${[].concat(household).join(', ')}`].filter(Boolean).join(', ');
  const covers = some.length > 5 ? `${some.length} sets` : some.map((s) => s.set).join(', ');
  if (!n) return { n, shown: 0, text: `Nobody fits "${asked}" in ${covers}, also with names spelled otherwise. That says something only about the years and places the copy covers:\n${some.map((s) => `- ${setLine(s)}`).join('\n')}` };

  hits.sort((a, b) => b.score - a.score);
  const homes = new Map();
  for (const h of hits) {
    const key = `${h.s.set}/${h.r.household ?? `row ${h.r.id}`}`;
    if (homes.has(key)) homes.get(key).hits.add(h.r.id); else homes.set(key, { ...h, hits: new Set([h.r.id]) });
  }
  const out = [], most = Math.max(1, Math.min(20, Math.trunc(Number(max) || 6)));
  let chars = 0;
  for (const h of [...homes.values()].slice(0, most)) {
    const text = withSet(h.s.file, (d) => {
      const home = homeOf(d, h.r), link = linkOf(h.s, h.r);
      return [`## ${whereOf(placeOf(d, h.r))}`, [referenceOf(home.rows, h.r), home.together ? null : 'the data does not say who lived together: these are the lines before and after', link && `<${link}>`].filter(Boolean).join('. '),
        `Record | ${COLUMNS.join(' | ')}`, ...home.rows.map((r) => `${h.hits.has(r.id) ? '→ ' : ''}${h.s.set}/${r.rid} | ${line(r)}`), home.more ? `(and ${home.more} more in this household)` : null].filter(Boolean).join('\n');
    });
    if (chars && chars + text.length > CHARS) break;
    chars += text.length;
    out.push(text);
  }
  const used = [...new Set([...homes.values()].slice(0, out.length).map((h) => h.s))];
  const head = [`${count(n)} ${n === 1 ? 'person fits' : 'people fit'} "${asked}"${homes.size > out.length ? `; the ${out.length} households that fit best are shown. Say more (year of birth, place, others in the household) to narrow it` : ''}.`,
    many ? `Only the first ${count(LOOK)} of a set were compared, so a better one may be missing: narrow the search.` : null, said].filter(Boolean).join('\n');
  const foot = [`→ marks who fits. To cite somebody, give source { record: "<the record>" } in record_finding, such as "${used[0].set}/${[...homes.values()][0].r.rid}". These are typed copies: whoever typed them can have misread the original.`,
    used.some((s) => s.from?.length > 1) ? 'Words in [ ] were not typed from the record: the makers of the data filled them in.' : null, ...used.map((s) => creditLine(s)).filter((x, i, a) => x && a.indexOf(x) === i)].filter(Boolean).join('\n');
  return { n, shown: out.length, text: `${head}\n\n${out.join('\n\n')}\n\n${foot}` };
}

const creditLine = (s) => [s.credit && `Credit: ${s.credit}`, s.terms && `Terms: ${s.terms}`, s.address && `<${s.address}>`].filter(Boolean).join(' ');

// ---------- citing ----------

/** What a finding keeps of the record it cites: it stands on its own, also when the copy is gone. Throws when there is no such record. */
export function citedRecord(db, ref) {
  const at = String(ref || '').indexOf('/'), set = String(ref).slice(0, Math.max(0, at)), rid = String(ref).slice(at + 1).trim();
  const s = recordSets(db).find((x) => x.set === set);
  const wrong = `There is no record ${ref} in the local copy. Give it as find_records shows it, such as "census-1880/7-1234".`;
  if (!s) throw new Error(wrong);
  return withSet(s.file, (d) => {
    const r = d.prepare('SELECT * FROM records WHERE rid = ?').get(rid);
    if (!r) throw new Error(wrong);
    const home = homeOf(d, r), p = placeOf(d, r), url = linkOf(s, r), where = whereOf(p);
    return {
      record: `${set}/${rid}`, title: `${where} (typed copy)`, ...(url ? { url } : {}), ...(s.repository ? { repository: s.repository } : {}),
      citation: [referenceOf(home.rows, r), `record ${rid}`, s.title].filter(Boolean).join(', '),
      ...(s.credit ? { credit: s.credit } : {}), ...(s.terms ? { terms: s.terms } : {}), ...(s.address ? { creditUrl: s.address } : {}),
      excerpt: { lines: [[where, referenceOf(home.rows, r)].filter(Boolean).join('. '), COLUMNS.join(' | '), ...home.rows.map(line)], hit: [2 + home.rows.findIndex((x) => x.id === r.id)], kept: now().slice(0, 10) },
    };
  });
}

/** The household of a record, for a page: { where, reference, url, more, credit, terms, address, rows: [{ record, name, sex, age, … }] }. */
export function householdOf(db, ref) {
  const at = String(ref || '').indexOf('/'), s = recordSets(db).find((x) => x.set === String(ref).slice(0, Math.max(0, at)));
  const r = s && withSet(s.file, (d) => {
    const own = d.prepare('SELECT * FROM records WHERE rid = ?').get(String(ref).slice(at + 1));
    if (!own) return null;
    const home = homeOf(d, own), { year, parish, district, county } = placeOf(d, own);
    return { where: { year, parish, district, county }, reference: referenceOf(home.rows, own), url: linkOf(s, own), more: home.more,
      rows: home.rows.map((x) => ({ record: `${s.set}/${x.rid}`, ...Object.fromEntries(['name', 'sex', 'age', 'birth', 'born', 'marital', 'position', 'occupation', 'birthplace', 'note'].map((k) => [k, x[k]]).filter(([, v]) => v != null)) })) };
  });
  if (!r) throw new ToolError(`There is no record ${ref} here.`);
  return { ...r, title: s.title, credit: s.credit, terms: s.terms, address: s.address };
}

/** The words of a record a finding cites: from the copy as it is now, else what the finding kept of it. */
export function recordText(db, source) {
  let lines = source.excerpt?.lines;
  try { lines = citedRecord(db, source.record).excerpt.lines; } catch { /* the copy is gone, or was made anew with other numbers */ }
  return (Array.isArray(lines) ? lines : []).join('\n');
}

/** Does a record's text have one of these names, or another spelling of it? */
export function namedAlike(text, names) {
  const has = new Set(nameKeys(text));
  return names.flatMap(nameKeys).some((key) => otherNames(key).some((k) => has.has(k)));
}

// ---------- the plan ----------

const YEARS = String.raw`1[5-9]\d\d(?:(?:,? and |,? or |, | og |[-–/])1[5-9]\d\d)*`, CENSUS = String.raw`(?:census(?:es)?|folketælling(?:en|er|erne)?)`;
const CENSUS_YEARS = [new RegExp(String.raw`\b${CENSUS}\b[^.,;:\d]{0,30}(${YEARS})`, 'gi'), new RegExp(String.raw`\b(${YEARS}) (?:[a-zæøå]+ )?${CENSUS}\b`, 'gi')];
/** The years of the censuses a text names: "the censuses of 1834, 1840 and 1845", "the 1787 census". */
export const censusYears = (text) => [...new Set(CENSUS_YEARS.flatMap((re) => [...String(text || '').matchAll(re)]).flatMap((m) => m[1].match(/\d{4}/g)).map(Number))];

/**
 * lead -> { sets, instead } when its title asks for a census that is kept here, else null. instead: the archives (registered
 * ids) the set stands in for, of which the lead names one or which are all it could need. Not for one that wants the original
 * page, which a typed copy does not have.
 */
export function servedBy(db) {
  const sets = recordSets(db).map((s) => ({ set: s.set, years: new Set(s.years.map((y) => y.year)), instead: s.insteadOf ? sourcesNamed(db, s.insteadOf) : [], part: s.counties.length < 3 && s.counties.map((c) => c.county.toLowerCase()) }));
  return (lead, sources) => {
    if (!sets.length || /\b(?:original|scans?|images?|pages?)\b/i.test(lead.title || '')) return null;
    const years = censusYears(lead.title), text = `${lead.title} ${lead.where || ''}`.toLowerCase();
    const has = !years.length ? [] : sets.filter((s) => years.some((y) => s.years.has(y)) && sources.some((id) => s.instead.includes(id)) && (!s.part || s.part.some((c) => text.includes(c))));
    return has.length ? { sets: has.map((s) => s.set), instead: [...new Set(has.flatMap((s) => s.instead))] } : null;
  };
}

/** What the planner is told about them. */
export function recordsForPlan(db) {
  const sets = recordSets(db);
  return sets.length ? ['### Records kept on the site (researchers search these first and need no archive for them. A lead that such a census can answer goes ahead at any time: put its year in the title, as in "in the census of 1845")',
    ...sets.map((s) => `- ${setLine(s)}`), ''] : [];
}

// ---------- the brief ----------

export function recordsBrief(db) {
  const sets = recordSets(db);
  if (!sets.length) return '';
  const instead = [...new Set(sets.map((s) => s.insteadOf).filter(Boolean))];
  return `
## Records you can search here

A copy of transcribed records is on this site. **find_records** searches it, and costs no archive a request:

${sets.map((s) => `- ${setLine(s)}`).join('\n')}

- Search here first for anyone these years and places cover${instead.length ? `, before you spend requests on ${instead.join('; or on ')}` : ', before you spend requests on an archive\'s own search pages for them'}.
  Spellings are matched by sound, so give the name as you know it; try the husband's name, a patronymic or others in the household too.
- Cite a record with source \`{ record: "<set>/<id>" }\`, as find_records gives it, and nothing else: the reference, the household and whose
  data it is are filled in. It counts as a page you opened.
- It is a typed copy (see the rules on confidence): a finding resting on it is at most \`probable\`. When an archive you may use has the scan of the
  original page, open that and cite both.
- That the data, or the page of a record, links two records as one person was mostly worked out by a program: a hint where to look, never proof. Say
  yourself what ties a record to our person.
- When it has nobody, record_no_result with the set as source. That says nothing about years and places it does not cover.
`;
}
