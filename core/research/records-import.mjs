// A CSV of transcribed records (a census typed by volunteers, say) as a set that research can search without asking
// any archive (records.mjs). Each set is an SQLite file of its own beside the main database, so the database and its
// backups stay small, and a set can be made again from its CSV at any time.
//
//   importRecords({ file, set, dir, … })   read the CSV row by row into <dir>/<set>.fkdb; an earlier set of that name
//                                          is replaced only once the new one is whole. dryRun: show the first rows
//   layoutFor(header, map)                 which column is what: from the packs (packs/records), or from a mapping
//   csvRows(stream)                        the rows of a CSV
//
// A mapping names a column for each field (FIELDS). A list of columns: the first that has something. "a + b": both
// together. "=census": this very word in every row. Column names match without case, accents and signs.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fold } from '../text.mjs';
import { recordPacks } from './record-packs.mjs';
import { nameKeys, placeKeys, KEYS } from './record-names.mjs';
import { putInPlace, hasFts, NO_FTS } from './records.mjs';

/** What a record can say, for the messages and the documentation. */
export const FIELDS = {
  name: 'the whole name', given: 'first names, when they have a column of their own', surname: 'surname, the same',
  alt: 'other forms of the name, only to find it by', id: "the record's number in the data", source: 'a number to put before the id, when ids are only unique within it',
  household: 'what the people of one household share', year: 'the year of the record', event: 'the kind of record', sex: 'sex', age: 'age', birth: 'date of birth, as written', born: 'year of birth',
  marital: 'marital status', position: 'position in the household', occupation: 'occupation', birthplace: 'place of birth',
  address: 'farm, street or address', parish: 'parish or town', district: 'district', county: 'county', page: 'page or other reference to the original', link: 'web address of the record', note: 'comments',
};
const SHOWN = ['name', 'sex', 'age', 'birth', 'marital', 'position', 'occupation', 'birthplace', 'address', 'page', 'link', 'note'];
const SET_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
const CHUNK = 4 << 20, LONGEST = 1 << 16;   // no field is this long: its quote was never closed

// ---------- reading a CSV ----------

const utf8 = new TextDecoder('utf-8', { fatal: true }), old = new TextDecoder('windows-1252');
/** A field read as bytes: as UTF-8, or when it is not that, in the older Western encoding. */
function letters(s) {
  if (!/[\x80-\xff]/.test(s)) return s;
  const b = Buffer.from(s, 'latin1');
  try { return utf8.decode(b); } catch { return old.decode(b); }
}

/** The end of the quoted field that starts at `at`: { value, end }; 'more' when it is not read yet, null when the quote is never closed. */
function quotedField(buf, at, last) {
  let value = '', from = at + 1;
  for (;;) {
    const q = buf.indexOf('"', from);
    if (q - at > LONGEST || (q < 0 && buf.length - at > LONGEST)) return null;
    if (q < 0) return last ? null : 'more';
    if (q + 1 === buf.length && !last) return 'more';   // the next one may be its double
    value += buf.slice(from, q);
    if (buf[q + 1] !== '"') return { value, end: q + 1 };
    value += '"'; from = q + 2;
  }
}

/** The row at `at`, with quotes in it: { fields, end }, or null when more has to be read. */
function quotedRow(buf, at, delimiter, last) {
  const fields = [];
  for (;;) {
    let value = '';
    if (buf[at] === '"') {
      const q = quotedField(buf, at, last);
      if (q === 'more') return null;
      if (q) { value = q.value; at = q.end; }   // else the quote is a mark in the text
    }
    let end = at;
    while (end < buf.length && buf[end] !== delimiter && buf[end] !== '\n') end++;
    if (end >= buf.length && !last) return null;
    value += buf.slice(at, end);
    if (buf[end] === delimiter) { fields.push(value); at = end + 1; continue; }
    fields.push(value.replace(/\r$/, ''));
    return { fields, end: end + 1 };
  }
}

const delimiterOf = (line) => [',', ';', '\t', '|'].map((d) => [d, line.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];

/** The rows of a CSV, the header first, as lists of fields (bytes: read them with letters()); in batches. onBytes: how much was read. */
export async function* csvRows(file, { onBytes = null } = {}) {
  let buf = '', delimiter = null, width = 0, bytes = 0;
  function* rows(last) {
    let at = 0;
    while (at < buf.length) {
      const nl = buf.indexOf('\n', at);
      if (nl < 0 && !last) break;
      const end = nl < 0 ? buf.length : nl, line = buf.slice(at, buf[end - 1] === '\r' ? end - 1 : end);
      if (delimiter == null) delimiter = delimiterOf(line);
      let row = { fields: line.split(delimiter), end: end + 1 };
      if (line.includes('"')) {
        const quoted = quotedRow(buf, at, delimiter, last);
        if (!quoted) break;
        // a lone quote would swallow the rows up to the next one: then it is this line alone, as it stands
        if (quoted.end <= row.end || !width || quoted.fields.length === width) row = quoted;
      }
      width ||= row.fields.length;
      if (line.trim()) yield row.fields;
      at = row.end;
    }
    buf = buf.slice(at);
  }
  for await (const chunk of fs.createReadStream(file, { encoding: 'latin1', highWaterMark: CHUNK })) {
    if (!bytes) {
      if (/^(\xff\xfe|\xfe\xff)/.test(chunk)) throw new Error(`${file} is in UTF-16. Save it as UTF-8 first.`);
      if (/^(PK\x03\x04|\x1f\x8b)/.test(chunk)) throw new Error(`${file} is packed. Unpack it first, and give the CSV file.`);
    }
    buf += bytes ? chunk : chunk.replace(/^\xef\xbb\xbf/, '');
    bytes += chunk.length;
    onBytes?.(bytes);
    yield* rows(false);
  }
  yield* rows(true);
}

// ---------- which column is what ----------

const plain = (s) => fold(s).replace(/ /g, '');

/** Where a mapping's fields are in a header: { field: { any: [[column, …], …] } | { always } }, and the columns it names that are not there. */
function columnsIn(header, columns) {
  const at = new Map(header.map((h, i) => [plain(h), i])), out = {}, missing = [];
  for (const [field, spec] of Object.entries(columns)) {
    if (!Object.hasOwn(FIELDS, field)) throw new Error(`"${field}" is not something a record has. It can have: ${Object.keys(FIELDS).join(', ')}.`);
    if (typeof spec === 'string' && spec.startsWith('=')) { out[field] = { always: spec.slice(1) }; continue; }
    const any = (Array.isArray(spec) ? spec : [spec]).map((s) => {
      // a column may have a + in its own name
      const names = at.has(plain(s)) ? [s] : String(s).split('+');
      const there = names.map((n) => at.get(plain(n)));
      missing.push(...names.filter((_, i) => there[i] === undefined).map((n) => n.trim()));
      return { columns: there.filter((i) => i !== undefined), all: names.length };
    }).filter((x) => x.columns.length);
    if (any.length) out[field] = { any };
  }
  return { fields: out, missing };
}

/** The layout of a file with this header: { pack, layout, fields }. map: the owner's own mapping, before the packs'. Throws with what to do when none fits. */
export function layoutFor(header, map = null) {
  const has = new Set(header.map(plain));
  if (map) {
    const columns = map.columns || map, { fields, missing } = columnsIn(header, columns);
    if (missing.length) throw new Error(`The file has no column ${missing.map((m) => `"${m}"`).join(', ')}. It has: ${header.join(', ')}.`);
    if (!fields.name && !fields.given && !fields.surname) throw new Error('The mapping must say which column has the name: name, or given and surname.');
    return { pack: map.columns ? map : {}, layout: map.columns ? map : { columns }, fields };
  }
  for (const pack of recordPacks()) for (const layout of pack.layouts || []) {
    if (layout.header.every((h) => has.has(plain(h)))) return { pack, layout, fields: columnsIn(header, layout.columns).fields };
  }
  throw new Error(`These columns are not known, so say what they are. The file has:\n  ${header.join(', ')}\n`
    + `Name the columns with --map, for example:\n  --map "name=${header[0]},year==1880${header[1] ? `,parish=${header[1]}` : ''}"      (year==1880: the same in every row)\n`
    + `or write them in a JSON file, { "columns": { "name": "…", … } }, and give that: --map columns.json\n`
    + `What a record can have:\n${Object.entries(FIELDS).map(([k, v]) => `  ${k.padEnd(11)} ${v}`).join('\n')}`);
}

/** "name=Full name,year==1880" as a mapping; or the JSON file it names. */
export function mappingFrom(text) {
  if (/\.json$/i.test(text)) return JSON.parse(fs.readFileSync(text, 'utf8'));
  return Object.fromEntries(text.split(',').map((x) => {
    const i = x.indexOf('=');
    if (i < 1) throw new Error(`"${x}" in --map is not field=column.`);
    return [x.slice(0, i).trim(), x.slice(i + 1).trim()];
  }));
}

const yearIn = (s) => Number(String(s || '').match(/(?<!\d)(1[4-9]\d\d|20\d\d)(?=\D|$|(?:0[0-9]|1[0-2])[0-3]\d(?!\d))/)?.[1]) || null;
// what programs and people write for a whole number and for nothing: 35.0, NaN, -
const tidy = (s) => letters(s).replace(/\s+/g, ' ').trim().replace(/^(\d+)\.0$/, '$1').replace(/^(NA|N\/A|nan|NaN|NULL|null|None|[-–—]+)$/, '');

/** Turns a row into { field: text }, by a layout's columns. */
function reader(fields) {
  const list = Object.entries(fields);
  return (row) => {
    const r = {};
    for (const [field, f] of list) {
      if (f.always !== undefined) { r[field] = f.always; continue; }
      for (const { columns, all } of f.any) {
        const parts = columns.map((i) => tidy(row[i]));
        // half of what makes a household its own is no household
        const s = field === 'household' ? (columns.length === all && parts.at(-1) ? parts.join('/') : '') : [...new Set(parts.filter(Boolean))].join(field === 'name' || field === 'alt' ? ' ' : ', ');
        if (s && !(field === 'born' && !yearIn(s))) { r[field] = s; break; }
      }
    }
    return r;
  };
}

/** The age in whole years: 0 for months, weeks, days ("8 mdr.") and parts of a year ("3/4"), null when it is no number. */
function years(age) {
  const s = String(age ?? '').toLowerCase(), n = s.match(/^\d{1,3}/)?.[0];
  if (!n) return null;
  return /^\d+ *(\/|m|u|d|w)/.test(s) ? 0 : Number(n) < 116 ? Number(n) : null;
}

/** The row as the set keeps it. given: { year, sourceByYear } for what the row does not say. */
function finish(r, { year, sourceByYear }) {
  r.name ||= [r.given, r.surname].filter(Boolean).join(' ');
  r.year = yearIn(r.year) || year || null;
  r.source ||= sourceByYear?.[r.year] ?? '';
  if (r.id && r.source) r.id = `${r.source}-${r.id}`;
  const age = years(r.age);
  r.born = yearIn(r.born) || (r.year && age != null ? r.year - age : null);
  return r;
}

const SEX = { m: 'm', k: 'f', f: 'f', w: 'f' };
// "here in the parish", where a census says so of somebody's place of birth
const HERE = /^(født )?(her|i|her i)?\s*(sognet|sogn|byen|her|sammesteds|samme sted|dersteds)\.?$/i;
/** What a record is found by: its names, the year it is from, the year of birth, sex, where it is and where the person was born. */
const keysOf = (r) => [...new Set([...nameKeys(r.name), ...nameKeys(r.alt)]), r.year ? `y${r.year}` : '', r.born ? `b${r.born}` : '', SEX[r.sex?.[0]?.toLowerCase()] ? `s${SEX[r.sex[0].toLowerCase()]}` : '',
  ...placeKeys([r.parish, r.district, r.county].filter(Boolean).join(' ')).map((k) => `w${k}`), ...placeKeys(HERE.test(r.birthplace || '') ? r.parish : r.birthplace).map((k) => `o${k}`)].filter(Boolean).join(' ');

// ---------- the import ----------

const SCHEMA = `
  CREATE TABLE info (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE places (id INTEGER PRIMARY KEY, year INTEGER, event TEXT, parish TEXT, district TEXT, county TEXT, n INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE records (id INTEGER PRIMARY KEY, rid TEXT NOT NULL, place INTEGER NOT NULL, household TEXT, born INTEGER, ${SHOWN.map((f) => `${f} TEXT`).join(', ')});
  CREATE TABLE names (key TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
  CREATE VIRTUAL TABLE found USING fts5(keys, content = '', detail = none, columnsize = 0, tokenize = "unicode61 remove_diacritics 0");
  INSERT INTO found (found, rank) VALUES ('hashsize', 67108864);`;

/** The rows of a second file about the same records (--with), by their id, in a file SQLite throws away when the import ends. */
async function readSecond(db, file, given) {
  let read = null, width = 0;
  db.exec("ATTACH '' AS other");
  db.exec('CREATE TABLE other.second (id TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID');
  const put = db.prepare('INSERT OR IGNORE INTO other.second VALUES (?, ?)');
  db.exec('BEGIN');
  for await (const row of csvRows(file)) {
    if (!read) { const l = layoutFor(row.map(tidy)); if (!l.fields.id) throw new Error(`${file} has no id for its records, so they can't be matched.`); read = reader(l.fields); width = row.length; continue; }
    if (row.length !== width) continue;
    const { id, source, year, event, ...r } = finish(read(row), given);
    if (id) put.run(id, JSON.stringify(r));
  }
  db.exec('COMMIT');
}

/** The record with what the second file adds: its household and year of birth count, its names find it, and the rest fills gaps, in [ ] as it is not what was typed. */
function together(r, second) {
  if (!second) return r;
  const s = JSON.parse(second), out = { ...r, household: s.household || r.household, born: s.born || r.born, alt: [r.alt, s.name, s.alt].filter(Boolean).join(' ') };
  for (const f of ['sex', 'age', 'marital', 'position', 'occupation', 'birthplace', 'address']) if (!out[f] && s[f]) out[f] = `[${s[f]}]`;
  return out;
}

/**
 * Make a set of records from a CSV. counties: only records of these. year: for a file whose rows do not say it. second: another
 * file about the same records (their standard values). about: { title, credit, terms, address, repository }, over what the pack says.
 * Returns { set, file, rows, kept, skipped: { why: { n, first } }, noYear, noHousehold, matched, years, counties, bytes }; with dryRun { sample, … }.
 */
export async function importRecords({ file, set, dir, second = null, map = null, counties = null, year = null, about = {}, dryRun = false, onProgress = null }) {
  if (!dryRun && !hasFts()) throw new Error(NO_FTS);
  if (!SET_NAME.test(set || '')) throw new Error('Give the set a name of lower-case letters, digits and dashes: --set census-1880');
  if (year != null && !yearIn(year)) throw new Error('--year is the year of the records, such as 1880.');
  for (const f of [file, second].filter(Boolean)) if (!fs.existsSync(f)) throw new Error(`There is no file ${f}.`);
  const out = path.join(dir, `${set}.fkdb`), part = `${out}.part`;
  const size = fs.statSync(file).size, started = Date.now();
  const want = counties?.map(plain).filter(Boolean);
  const clear = () => { for (const ext of ['', '-journal', '-wal', '-shm']) fs.rmSync(part + ext, { force: true }); };
  const skipped = {}, skip = (why, n) => { (skipped[why] ||= { n: 0, first: n }).n++; };
  const seen = { counties: new Map(), names: new Map(), places: new Map() };
  let db = null, st, read = null, chosen, width = 0, n = 0, kept = 0, noYear = 0, noHousehold = 0, matched = 0, noId = false, run = { key: null, parish: null, n: 0 };
  const given = { year, sourceByYear: null }, sample = [];

  const begin = async (header) => {
    chosen = layoutFor(header, map);
    read = reader(chosen.fields); width = header.length;
    noId = !chosen.fields.id;
    given.sourceByYear = chosen.pack.sourceByYear;
    if (chosen.pack.yearFromFileName) given.year ||= yearIn(path.basename(file).replace(/_/g, ' '));
    if (dryRun) return;
    fs.mkdirSync(dir, { recursive: true });
    clear();
    db = new DatabaseSync(part);
    // nothing to keep safe while it is made: a set that is not whole is thrown away
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -65536; PRAGMA temp_store = FILE;');
    db.exec(SCHEMA);
    if (second) { onProgress?.({ step: 'second' }); await readSecond(db, second, given); }
    db.exec('BEGIN');
    st = {
      record: db.prepare(`INSERT INTO records (id, rid, place, household, born, ${SHOWN.join(', ')}) VALUES (?, ?, ?, ?, ?, ${SHOWN.map(() => '?').join(', ')})`),
      found: db.prepare('INSERT INTO found (rowid, keys) VALUES (?, ?)'),
      place: db.prepare('INSERT INTO places (id, year, event, parish, district, county) VALUES (?, ?, ?, ?, ?, ?)'),
      name: db.prepare('INSERT INTO names VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET n = n + excluded.n'),
      second: second ? db.prepare('SELECT data FROM other.second WHERE id = ?') : null,
    };
  };
  const saveNames = () => { for (const [k, x] of seen.names) st.name.run(k, x); seen.names.clear(); };
  /** For households that are only numbered, and maybe only on their first line: a new one starts where the number changes. */
  const runOf = (r) => {
    if (r.household ? r.household !== run.key : r.parish !== run.parish) run = { key: r.household || null, parish: r.parish, n: run.n + 1 };
    return run.key ? String(run.n) : null;
  };

  try {
    let bytes = 0;
    for await (const row of csvRows(file, { onBytes: (b) => { bytes = b; } })) {
      if (!read) { await begin(row.map(tidy)); continue; }
      if (n && n % 100000 === 0) onProgress?.({ step: 'rows', rows: n, kept, part: bytes / size, seconds: (Date.now() - started) / 1000 });
      n++;
      if (row.length !== width) { skip('columns', n); continue; }
      let r = finish(read(row), given);
      if (chosen.layout.households === 'runs') r.household = runOf(r);
      if (!r.name && !r.position && !r.occupation) { skip('empty', n); continue; }
      if (r.county) seen.counties.set(r.county, (seen.counties.get(r.county) || 0) + 1);
      if (want && !want.some((c) => plain(r.county).includes(c))) { skip('county', n); continue; }
      if (dryRun) { sample.push(r); if (sample.length >= 5) break; continue; }
      if (second) { const s = r.id && st.second.get(r.id)?.data; if (s) { matched++; r = together(r, s); } }
      if (!r.year) noYear++;
      if (!r.household) noHousehold++;
      const at = JSON.stringify([r.year, r.event, r.parish, r.district, r.county]);
      let place = seen.places.get(at);
      if (!place) { seen.places.set(at, place = { id: seen.places.size + 1, n: 0 }); st.place.run(place.id, r.year, r.event || null, r.parish || null, r.district || null, r.county || null); }
      place.n++;
      kept++;
      st.record.run(kept, r.id || `row-${n}`, place.id, r.household || null, r.born, ...SHOWN.map((f) => r[f] || null));
      const keys = keysOf(r);
      st.found.run(kept, keys);
      for (const k of keys.split(' ')) if (k[0] === 'n' || k[0] === 'p') seen.names.set(k, (seen.names.get(k) || 0) + 1);
      if (seen.names.size > 200000) saveNames();
    }
    if (!read) throw new Error(`${file} is empty.`);
    const known = [...seen.counties].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    if (want && !kept && !sample.length) throw new Error(`No record is of ${counties.join(', ')}. ${known.length ? `The counties in the file: ${known.slice(0, 60).join(', ')}.` : 'The file says no county.'}`);
    if (dryRun) return { set, sample, layout: chosen.layout.name || null, fields: Object.keys(chosen.fields), title: about.title || chosen.pack.title || null };
    if (!kept) throw new Error(`No record could be read from ${file}: ${Object.entries(skipped).map(([why, x]) => `${x.n} skipped, ${SKIPPED[why]}`).join('; ') || 'it has no rows'}.`);

    onProgress?.({ step: 'index' });
    saveNames();
    const count = db.prepare('UPDATE places SET n = ? WHERE id = ?');
    for (const p of seen.places.values()) count.run(p.n, p.id);
    // two rows with one id would be cited alike: the later ones get their row's number too
    db.exec('CREATE INDEX records_rid ON records(rid)');
    const twice = db.prepare('SELECT rid, MIN(id) first FROM records GROUP BY rid HAVING COUNT(*) > 1').all()
      .flatMap((x) => db.prepare('SELECT id FROM records WHERE rid = ? AND id > ?').all(x.rid, x.first));
    const rename = db.prepare("UPDATE records SET rid = rid || '-again-' || id WHERE id = ?");
    for (const { id } of twice) rename.run(id);
    db.exec('CREATE INDEX records_household ON records(household) WHERE household IS NOT NULL');
    db.exec("INSERT INTO found (found) VALUES ('optimize')");
    const years = db.prepare('SELECT year, SUM(n) n FROM places WHERE year IS NOT NULL GROUP BY year ORDER BY year').all().map((x) => ({ ...x }));
    const byCounty = db.prepare('SELECT county, SUM(n) n FROM places WHERE county IS NOT NULL GROUP BY county ORDER BY n DESC').all().map((x) => ({ ...x }));
    const { pack } = chosen, info = {
      set, keys: KEYS, title: about.title || pack.title || path.basename(file), repository: about.repository || pack.repository || null,
      credit: about.credit || pack.credit || null, terms: about.terms || pack.terms || null, address: about.address || pack.address || null, insteadOf: pack.insteadOf || null, link: pack.link || null,
      from: [file, second].filter(Boolean).map((f) => path.basename(f)), importedAt: new Date().toISOString(), only: counties || null,
      records: kept, households: db.prepare('SELECT COUNT(DISTINCT household) n FROM records').get().n, years, counties: byCounty, skipped, noId,
    };
    db.prepare('INSERT INTO info VALUES (?, ?)').run('set', JSON.stringify(info));
    db.exec('COMMIT; ANALYZE;');
    db.close(); db = null;
    putInPlace(part, out);
    return { ...info, file: out, rows: n, kept, noYear, noHousehold, matched, twice: twice.length, bytes: fs.statSync(out).size, seconds: (Date.now() - started) / 1000 };
  } finally {
    try { db?.close(); } catch { /* closed */ }
    if (!dryRun) clear();
  }
}

/** Why rows were skipped. */
export const SKIPPED = {
  columns: 'not as many columns as the header',
  empty: 'no name, position or occupation',
  county: 'of other counties',
};
