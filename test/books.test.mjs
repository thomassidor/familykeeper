// Whole pages of books read once into an index: which scans make a book, handing pages out, what a reader answers,
// finding people in them, and how the entries compare with earlier findings. Made-up people and addresses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { applyChanges } from '../core/imports.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { mediaStore } from '../core/media-store.mjs';
import * as S from '../core/research/store.mjs';
import { callTool } from '../core/research/tools.mjs';
import { bookOf, books, findEntries, checkBook, booksBrief, startPages, FIRST } from '../core/research/books.mjs';
import { tmpdir } from './helpers.mjs';

const GED = '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Oswin /Penhale/\n1 BIRT\n2 DATE 3 MAR 1820\n1 DEAT\n2 DATE 1890\n0 @I2@ INDI\n1 NAME Cara /Quarrel/\n1 BIRT\n2 DATE 1822\n1 DEAT\n2 DATE 1880\n0 TRLR\n';
const at = (n) => `https://scans.example.org/get.php?dir=Ab9,,&file=${n}.jpg`;
const BOOK = 'https://scans.example.org/get.php?dir=Ab9,,&file=*.jpg';
const paint = (shade) => sharp({ create: { width: 400, height: 300, channels: 3, background: { r: shade, g: shade, b: 90 } } }).jpeg().toBuffer();

async function demo() {
  const db = openDb(path.join(tmpdir('books'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  storeTree(db, { actor: 'cli' });
  S.upsertArea(db, { id: 'branch', title: 'A branch', people: ['I1'] }, 0);
  S.upsertLead(db, 'branch', { id: 'one', title: 'One', people: ['I1'], why: 'x' });
  const round = Number(db.raw.prepare("INSERT INTO research_rounds (status, trigger, runner, mode, started_at) VALUES ('running', 'manual', 'claude-code', 'autonomous', ?)").run(new Date().toISOString()).lastInsertRowid);
  const task = Number(db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, status, started_at) VALUES (?, 'one', 'g1', 'running', ?)").run(round, new Date().toISOString()).lastInsertRowid);
  const keep = async (kind, shade, payload) => db.raw.prepare('INSERT INTO research_staging (task_id, kind, payload, sha256, created_at) VALUES (?, ?, ?, ?, ?)').run(task, kind, JSON.stringify(payload), mediaStore(db).put(await paint(shade)), new Date().toISOString());
  for (const n of [1, 2, 3, 4, 5, 10]) await keep('image', 10 * n, { name: `p${n}.jpg`, url: at(String(n).padStart(3, '0')), meta: { source: at(String(n).padStart(3, '0')) } });
  await keep('image', 111, { name: 'cut.jpg', url: at('011'), meta: { source: at('011'), crop: { left: 0, top: 0, width: 0.5, height: 0.5 } } });
  await keep('page', 112, { name: 'cut-page.jpg', url: at('011') });
  await keep('image', 113, { name: 'face.jpg', url: 'https://photos.example.org/a/77.jpg', meta: { source: 'https://photos.example.org/a/77.jpg', photograph: true } });
  return { db, task };
}
const call = async (db, name, args) => { const r = await callTool(db, name, args); return { ...r, text: r.text ?? r.content?.map((c) => c.text || '').join('') }; };

test('the address of a scan says its book and page', () => {
  assert.deepEqual(bookOf(at('0450-0453')), { book: BOOK, page: '0450-0453' });
  assert.deepEqual(bookOf('https://scans.example.org/book/12/page/7'), { book: 'https://scans.example.org/book/12/page/*', page: '7' });
  assert.equal(bookOf('https://scans.example.org/a-portrait.jpg'), null);
  assert.equal(bookOf(null), null);
});

test('pages are handed out once, read whole, and searched by name', async () => {
  const { db, task } = await demo();
  assert.deepEqual(books(db).map((b) => [b.book, b.kept, b.read]), [[BOOK, 7, 0]], 'a cut-out counts by its whole page, a photograph not');
  assert.equal(booksBrief(db), '');
  assert.match((await call(db, 'read_books', {})).text, /1\. 7 kept, 0 read/);
  const given = (await call(db, 'read_books', { book: 1, max: 5 })).text;
  assert.match(given, new RegExp(`5 pages of [^]*for 2 sub-agents[^]*reading_id, one after the other: ${FIRST}, ${FIRST + 1}, ${FIRST + 2}, ${FIRST + 3}:[^]*reading_id ${FIRST + 4}:`));
  assert.deepEqual(startPages(db, { book: 1, max: 9 }).pages.map((p) => p.page), ['010', '011'], 'the rest, in the order of the book');
  const job = await call(db, 'get_reading', { reading_id: FIRST });
  assert.match(job.text, /every entry on it/);
  assert.ok(job.image?.data || job.content?.some((c) => c.type === 'image'));
  assert.match((await call(db, 'get_reading', { reading_id: FIRST, crop: { left: 0, top: 0, width: 0.5, height: 0.5 } })).text, /the part you asked for/);
  assert.match((await call(db, 'record_reading', { reading_id: FIRST, found: true })).text, /This is a whole page: give entries/);
  const entries = [
    { no: '12', event: 'baptism', date: { raw: '5 Martii 1820', iso: '1820-03-05' }, place: 'Northford', people: [{ name: 'Oswyn Penhale', role: 'child' }, { name: 'Jory Penhale', role: 'father' }, { name: 'Tamsin Vellan?', role: 'mother' }] },
    { no: '13', event: 'baptism', date: { raw: '9 Martii', iso: '1820-03-09' }, people: [{ name: 'Edda Pask', role: 'child' }] },
    { event: 'baptism', people: [] },
  ];
  assert.match((await call(db, 'record_reading', { reading_id: FIRST, found: true, kind: 'baptisms', years: '1820', entries })).text, /2 entries, and 1 left out/);
  assert.match((await call(db, 'record_reading', { reading_id: FIRST, found: true, entries })).text, /read already/);
  assert.match((await call(db, 'record_reading', { reading_id: FIRST + 1, found: false, notes: 'an empty page' })).text, /Recorded: 0 entries/);

  const found = (await call(db, 'find_records', { task_id: task, name: 'Tamsin Vellan' })).text;
  assert.match(found, /1 entry names somebody who fits[^]*no\. 12, baptism, 1820-03-05, Northford \| Oswyn Penhale \(child\)[^]*page 001: <https:\/\/scans\.example\.org[^]*never cite them as they stand/);
  assert.doesNotMatch(found, /no local copy/);
  assert.match((await call(db, 'find_records', { task_id: task, name: 'Nobody Known' })).text, /Nobody of that name is among the 2 entries of the 2 pages/);
  assert.equal(findEntries(db, { name: 'Penhale', born: 1840 }).n, 0, 'before they were born');
  assert.equal(findEntries(db, { name: 'Penhale', year: 1820 }).n, 1);
  assert.match(booksBrief(db), /2 pages of these books[^]*2 pages, 2 entries/);
  // the scan is kept, so looking at it asks nobody
  const fetched = await callTool(db, 'fetch_image', { task_id: task, url: at('001'), name: 'again.jpg' }, { fetchImpl: () => { throw new Error('the archive was asked'); } });
  assert.doesNotMatch(JSON.stringify(fetched).slice(0, 3000), /the archive was asked/);
  assert.ok(db.raw.prepare("SELECT 1 FROM research_staging WHERE json_extract(payload, '$.name') = 'again.jpg'").get());
});

test('the entries are compared with what research found on the same scans before', async () => {
  const { db } = await demo();
  const finding = (id, n, iso) => ({ id, title: id, kind: 'event', eventType: 'birth', date: { iso }, confidence: 'confirmed', sources: [{ title: 'Baptisms of Northford 1815–1830 (unit 12), scan 055, left page, no. 3', url: at(n) }], images: [{ file: `${id}.jpg`, source: at(n) }] });
  applyChanges(db, [{ path: 'research/g0.json', bytes: JSON.stringify({ group: 'g0', summary: 'x', people: { I1: { findings: [finding('a', '001', '1820-03-03'), finding('b', '002', '1820-03-03'), finding('c', '003', '1820')] }, I2: { findings: [finding('d', '001', '1822')] } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  startPages(db, { book: 1, max: 2 });
  const put = (id, date, name) => call(db, 'record_reading', { reading_id: id, found: true, entries: [{ event: 'baptism', date: { iso: date }, people: [{ name, role: 'child' }] }] });
  await put(FIRST, '1820-03-05', 'Oswin Penhale'); await put(FIRST + 1, '1826-01-01', 'Oswin Penhale');
  const c = checkBook(db, BOOK);
  assert.deepEqual([c.same, c.name, c.missing], [1, 1, 1], 'page 3 is not read, so it does not count');
  assert.match((await call(db, 'read_books', { book: 1 })).text, /^Baptisms of Northford 1815–1830 \(unit 12\)\n[^]*Of 3 findings[^]*1 are among the entries, 1 with another date, and 1 are not there[^]*not there: page 001/);
});

test('a Polish name finds the Latin of the book, and a woman under her form of the surname', async () => {
  const { db } = await demo();
  startPages(db, { book: 1, max: 1 });
  const entry = (iso, ...people) => ({ event: 'death', date: { iso }, people: people.map(([name, role]) => ({ name, role })) });
  await call(db, 'record_reading', { reading_id: FIRST, found: true, entries: [
    entry('1841-02-11', ['Adalbertus Kowal', 'deceased'], ['Josephi Kowal', 'father']),
    entry('1842-03-02', ['Agnes Kowalowa?', 'deceased']),
    entry('1842-03-04', ['Catharina Dudkówna', 'deceased'], ['Joannis Dudek', 'father']),
    entry('1842-03-05', ['Marianna Tokarzowa', 'deceased']),
    entry('1842-03-09', ['Thecla Nowicka', 'deceased']),
    entry('1842-04-01', ['Paulus Dudkow', 'deceased'], ['Petri et Evae Dudkow', 'parents']),
    entry('1842-04-02', ['Rochus Nowickich', 'deceased']),
  ] });
  const dates = (name) => { const t = findEntries(db, { name }).text; return [...t.matchAll(/^- death, (\S+)/gm)].map((m) => m[1].replace(',', '')).sort(); };
  assert.deepEqual(dates('Wojciech Kowal'), ['1841-02-11']);
  assert.deepEqual(dates('Józef Kowal'), ['1841-02-11'], 'a father in the genitive');
  assert.deepEqual(dates('Agnieszka Kowal'), ['1842-03-02']);
  assert.deepEqual(dates('Kowalówna'), ['1841-02-11', '1842-03-02']);
  assert.deepEqual(dates('Jan Dudek'), ['1842-03-04']);
  assert.deepEqual(dates('Katarzyna Dudek'), ['1842-03-04']);
  assert.deepEqual(dates('Maria Tokarz'), ['1842-03-05']);
  assert.deepEqual(dates('Tekla Nowicki'), ['1842-03-09']);
  assert.deepEqual(dates('Paweł Dudek'), ['1842-04-01'], 'the surname of a couple');
  assert.deepEqual(dates('Nowicki'), ['1842-03-09', '1842-04-02']);
  assert.deepEqual(dates('Nowak'), [], 'another surname that begins like it');
  assert.deepEqual(dates('Jakub Dudek'), [], 'another first name');
});
