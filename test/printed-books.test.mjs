// Printed books read whole: the PDF is asked for once, its text kept and handed out, each entry's quote looked up in the
// text, the entries searched by name and compared with the tree. A made-up village, its people and its book.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { storeTree } from '../core/tree-store.mjs';
import * as S from '../core/research/store.mjs';
import { callTool } from '../core/research/tools.mjs';
import { fetchForTask } from '../core/research/fetcher.mjs';
import { FIRST, books, startPages, booksBrief } from '../core/research/books.mjs';
import { addBook, portions, pdfPages, textPage, treeMatches } from '../core/research/printed-books.mjs';
import { tmpdir } from './helpers.mjs';

const URL_ = 'http://127.0.0.1/files/northford.pdf';
const person = (n, name, sex, birth, place, death, rest = '') => `0 @I${n}@ INDI\n1 NAME ${name}\n1 SEX ${sex}\n1 BIRT\n2 DATE ${birth}\n2 PLAC ${place}\n${death ? `1 DEAT\n2 DATE ${death}\n` : ''}${rest}`;
const GED = `0 HEAD\n1 CHAR UTF-8\n${[
  person(1, 'Oswin /Penhale/', 'M', '1820', 'Northford', '1890', '1 FAMS @F1@\n'),
  person(2, 'Cara /Quarrel/', 'F', '1822', 'Oxmere', '1880', '1 FAMS @F1@\n'),
  person(3, 'Hans /Nielsen/', 'M', '1805', 'Eastwick', '1870'),
  person(4, 'Peder /Hansen/', 'M', '1700', 'Oxmere', '1760'),
  person(5, 'Edda /Penhale/', 'F', '1995', 'Northford', null),
].join('')}0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1845\n0 TRLR\n`;
const PAGES = [
  'NORTHFORD\nA parish and its people',
  '',
  'Mill Farm. In 1846 the farm was taken over by Oswin Pen-\nhale, who was married to Cara Quarrel. He built the new barn and was a member of the parish council for many years.',
  'Hill Farm. Hans Nielsen had the farm from 1830. His son Peder Hansen went to sea in 1851 and was never heard of again.\nEdda Penhale was born in 1995 and keeps the bees of the parish today.',
];

function demo(policy = {}) {
  const db = openDb(path.join(tmpdir('printed'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  storeTree(db, { actor: 'cli' });
  db.setSetting('research.allowPrivateHosts', '1');
  S.upsertSource(db, { id: 'library', name: 'The library', url: 'http://127.0.0.1/', domains: ['127.0.0.1'], access: 'open', state: 'ok', policy: { minIntervalSec: 0, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100, ...policy } });
  S.upsertArea(db, { id: 'branch', title: 'A branch', people: ['I1'] }, 0);
  S.upsertLead(db, 'branch', { id: 'one', title: 'One', people: ['I1'], why: 'x' });
  const at = new Date().toISOString();
  const round = Number(db.raw.prepare("INSERT INTO research_rounds (status, trigger, runner, mode, started_at) VALUES ('running', 'manual', 'claude-code', 'autonomous', ?)").run(at).lastInsertRowid);
  const task = () => Number(db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, status, started_at) VALUES (?, 'one', 'g1', 'running', ?)").run(round, at).lastInsertRowid);
  return { db, task: task(), other: task() };
}
let asked = 0;
const pdf = async () => { asked++; return new Response(Buffer.from('%PDF-1.4 made up'), { headers: { 'content-type': 'application/pdf' } }); };
const add = (db, o = {}) => addBook(db, { url: URL_, title: 'Northford, 1950', first: FIRST, fetchImpl: pdf, read: async () => ({ title: '', pages: PAGES }), ...o });
const call = async (db, name, args, ctx) => (await callTool(db, name, args, ctx)).text;

test('pages are put together into portions a reader can take', () => {
  const p = portions(['a'.repeat(3000), 'b'.repeat(2900), 'c'.repeat(9000), 'd', ...Array(8).fill('e')]);
  assert.deepEqual(p.map((x) => x.map((y) => y[0])), [[1, 2], [3], [4, 5, 6, 7, 8, 9], [10, 11, 12]]);
});

test('a printed book is fetched once, read, checked against its text, and searched', async () => {
  const { db, task } = demo();
  asked = 0;
  const a = await add(db);
  assert.deepEqual([a.title, a.pages, a.some], ['Northford, 1950', 4, 2]);
  assert.equal((await add(db)).had, true);
  assert.equal(asked, 1, 'the archive is asked once');
  assert.deepEqual(books(db).map((b) => [b.title, b.kept, b.read, b.text]), [['Northford, 1950', 4, 0, true]]);
  assert.match(await call(db, 'read_books', {}), /1\. 4 pages of a printed book, 0 read/);
  assert.match(await call(db, 'read_books', { book: 1 }), /Nothing is read yet/);

  assert.match(await call(db, 'read_books', { book: 1, max: 20 }), new RegExp(`4 pages of Northford, 1950, for 1 sub-agents[^]*Read a part of a printed book[^]*reading_id ${FIRST}`));
  assert.equal(startPages(db, { book: 1, max: 20 }).pages.length, 0, 'handed out once');
  const job = await call(db, 'get_reading', { reading_id: FIRST });
  assert.match(job, /# Northford, 1950, pages 1 to 4[^]*copied exactly[^]*=== page 3 ===\nMill Farm/);

  const entries = [
    { event: 'home', date: { raw: '1846', iso: '1846' }, place: 'Northford', people: [{ name: 'Oswin Penhale', role: 'owner' }, { name: 'Cara Quarrel', role: 'wife' }], note: 'took over Mill Farm', quote: 'In 1846 the farm was taken over by Oswin Penhale, who was married to Cara Quarrel.' },
    { event: 'home', date: { iso: '1830' }, place: 'Eastwick', people: [{ name: 'Hans Nielsen' }], quote: 'Hans Nielsen had the farm from 1830.' },
    { event: 'story', date: { iso: '1851' }, place: 'Oxmere', people: [{ name: 'Peder Hansen' }], quote: 'Peder Hansen went to sea in 1851' },
    { event: 'birth', date: { iso: '1995' }, place: 'Northford', people: [{ name: 'Edda Penhale' }], quote: 'Edda Penhale was born in 1995' },
    { event: 'home', people: [{ name: 'Hans Nielsen' }], quote: 'Hans Nielsen was a wealthy man of the parish' },
    { event: 'home', people: [{ name: 'Wilmot Trease' }], quote: 'He built the new barn' },
  ];
  const first = await callTool(db, 'record_reading', { reading_id: FIRST, found: true, kind: 'farm histories', entries });
  assert.ok(first.isError);
  assert.match(first.text, /2 of 6 entries are not backed up[^]*entry 5: the quote "Hans Nielsen was a wealthy man[^]*entry 6: none of its names/);
  assert.match(await call(db, 'record_reading', { reading_id: FIRST, found: true, kind: 'farm histories', entries }), /Recorded: 3 entries, and 2 left out as the text does not have them/);

  const found = await call(db, 'find_records', { task_id: task, name: 'Oswyn Penhale' });
  assert.match(found, /home, 1846, Northford \| Oswin Penhale \(owner\); Cara Quarrel \(wife\)[^]*“In 1846 the farm[^]*Northford, 1950, page 3 of the file: <http:\/\/127\.0\.0\.1\/files\/northford\.pdf#page=3>/);
  assert.doesNotMatch(await call(db, 'find_records', { task_id: task, name: 'Edda Penhale' }), /1995/, 'who may be alive is not kept');
  assert.match(booksBrief(db), /Northford, 1950: 4 pages, 3 entries/);

  const matches = await call(db, 'read_books', { book: 1 });
  assert.match(matches, /1\. (Oswin Penhale|Cara Quarrel) \(18[^]*named with (Oswin|Cara)/);
  assert.match(matches, /Hans Nielsen \(1805–1870\), I3: the years fit their life; Eastwick is a place of theirs/);
  assert.doesNotMatch(matches, /Peder Hansen \(1700/, 'he had been dead for ninety years');
  assert.doesNotMatch(matches, /I5/, 'nobody who is alive');
  assert.match(matches, /2 were left out/);
  db.close();
});

test('the matches: a residence counts, ages must fit, a patronymic is not uncommon, and one person is listed once', async () => {
  const { db } = demo();
  const row = { id: FIRST, reading: JSON.stringify({ entries: [
    { event: 'home', date: { iso: '1846' }, people: [{ name: 'Oswin Penhale', role: 'husband' }, { name: 'Wilmot Trease', role: 'wife' }], quote: 'a', page: 1 },
    { event: 'death', date: { iso: '1890' }, people: [{ name: 'Oswin Penhale' }], quote: 'b', page: 2 },
    { event: 'work', date: { iso: '1825' }, people: [{ name: 'Oswin Penhale' }], quote: 'c', page: 3 },
    { event: 'home', date: { iso: '1840' }, people: [{ name: 'Hans Nielsen' }], quote: 'd', page: 4 },
    { event: 'school', date: { iso: String(new Date().getFullYear() - 90) }, people: [{ name: 'Cara Quarrel', role: 'pupil' }], quote: 'e', page: 5 },
  ] }) };
  const m = treeMatches(db, [row]);
  assert.deepEqual(m.map((x) => [x.person, x.entries.map((y) => y.entry.page)]), [['I1', [2, 1]]], 'once, with what fits: not at work at five; Hans Nielsen only by his name; pupils of ninety years ago may live');
  assert.match(m[0].but.join(), /married to Wilmot Trease, the tree to Cara Quarrel/);
  db.close();
});

test('the matches of common names: other given names, another husband and the years tell people apart', () => {
  const db = openDb(path.join(tmpdir('printed'), 'common.fkdb'));
  const people = [['I1', 'Oluf', 'Bertelsen', 'M', 1800, 1855], ['I2', 'Sidse', 'Clausdatter', 'F', 1806, 1836], ['I3', 'Claus', 'Olufsen', 'M', 1831, 1912], ['I4', 'Karen Cathrine', 'Hansen', 'F', 1840, 1905], ['I5', 'Jens', 'Pedersen', 'M', 1838, 1900], ['I6', 'Maren', 'Hansen', 'F', 1815, 1887]];
  const families = [['I1', 'I2', ['I3']], ['I5', 'I4', []], ['I1', 'I6', ['I4']]];
  dbVfs(db).write('sources/family.ged', ['0 HEAD', '1 CHAR UTF-8',
    ...people.flatMap(([id, given, surname, sex, born, died]) => [`0 @${id}@ INDI`, `1 NAME ${given} /${surname}/`, `1 SEX ${sex}`, '1 BIRT', `2 DATE ${born}`, '1 DEAT', `2 DATE ${died}`]),
    ...families.flatMap(([h, w, c], i) => [`0 @F${i}@ FAM`, `1 HUSB @${h}@`, `1 WIFE @${w}@`, ...c.map((x) => `1 CHIL @${x}@`)]), '0 TRLR', ''].join('\n'));
  storeTree(db, { actor: 'cli' });
  const entry = (page, event, year, ...who) => ({ event, date: { iso: String(year) }, people: who.map(([name, role]) => ({ name, role })), quote: `q${page}`, page });
  const entries = [
    entry(1, 'birth', 1830, ['Claus Olufsen', 'son'], ['Oluf Bertelsen', 'father']),   // the tree says 1831
    entry(1, 'marriage', 1837, ['Oluf Bertelsen', 'husband'], ['Bodil Nielsdatter', 'wife']),   // a second marriage, on the same page
    entry(2, 'marriage', 1840, ['Oluf Bertelsen', 'husband'], ['Else Madsen', 'wife']),   // nothing says that it is he
    entry(3, 'birth', 1841, ['Karen Sofie Hansen', 'child']),   // not Karen Cathrine
    entry(4, 'marriage', 1893, ['Karen Hansen', 'bride'], ['Niels Friis', 'groom'], ['Maren Hansen', "bride's mother"]),   // another Karen, so her mother is another Maren
    entry(5, 'birth', 1920, ['Peder Olufsen', 'son'], ['Claus Olufsen', 'father']),   // he was dead
  ];
  const m = treeMatches(db, [{ id: FIRST, reading: JSON.stringify({ entries }) }]);
  assert.deepEqual(m.map((x) => [x.person, x.entries.map((y) => y.entry.quote + y.entry.event[0])]).sort(), [['I1', ['q1b', 'q1m']], ['I3', ['q1b']]]);
  assert.match(m.find((x) => x.person === 'I1').but.join(), /married to Bodil Nielsdatter/);
  db.close();
});

test('a researcher reads and cites a page of the book without a request', async () => {
  const { db, task } = demo();
  await add(db);
  asked = 0;
  assert.match(await call(db, 'fetch_page', { task_id: task, url: `${URL_}#page=3` }, { fetchImpl: pdf }), /page 3 of 4, from the text kept here[^]*Mill Farm/);
  assert.match(await call(db, 'fetch_page', { task_id: task, url: URL_, find: 'went to sea' }, { fetchImpl: pdf }), /1 line\(s\) contain/);
  assert.equal(textPage(db, `${URL_}#page=9`), null);
  assert.equal(textPage(db, 'http://127.0.0.1/files/other.pdf'), null);
  const r = await callTool(db, 'record_finding', { task_id: task, person_id: 'I1', title: 'Oswin Penhale took over Mill Farm in 1846', description: 'The parish history says so.', date: { raw: '1846', iso: '1846' }, confidence: 'probable', quote: 'In 1846 the farm was taken over by Oswin Pen-\nhale', sources: [{ title: 'Northford, 1950, p. 3', url: `${URL_}#page=3` }] });
  assert.match(r.text, /Recorded g1-f1/);
  const f = JSON.parse(db.raw.prepare("SELECT payload FROM research_staging WHERE kind = 'finding'").get().payload).finding;
  assert.ok(f.sources[0].shown, 'compared with the kept text');
  assert.equal(f.unverifiedSources, undefined);
  assert.equal(asked, 0);
  db.close();
});

test('what cannot be read is said, and nothing is kept', async () => {
  const { db } = demo();
  await assert.rejects(add(db, { read: async () => ({ title: '', pages: ['', ' 12 '] }) }), /no text in it, only pictures/);
  await assert.rejects(add(db, { fetchImpl: async () => new Response('<html>A page about the book</html>', { headers: { 'content-type': 'text/html' } }) }), /is no PDF/);
  await assert.rejects(add(db, { url: 'northford.pdf' }), /Give the address/);
  assert.equal(books(db).length, 0);
  db.close();
});

test('a portion that was never answered is handed out again, and its text stays', async () => {
  const { db } = demo();
  await add(db);
  assert.equal(startPages(db, { book: 1, max: 5 }).pages.length, 1);
  const row = db.raw.prepare('SELECT * FROM book_pages').get();
  db.raw.prepare('UPDATE book_pages SET reading = ?, created_at = ?').run(JSON.stringify({ ...JSON.parse(row.reading), given: '2020-01-01T00:00:00.000Z' }), '2020-01-01T00:00:00.000Z');
  assert.equal(startPages(db, { book: 1, max: 5 }).pages.length, 1);
  assert.match(textPage(db, `${URL_}#page=4`).text, /Hill Farm/);
  db.close();
});

test('requests to one archive get their turn in the order they came', async () => {
  const { db, task, other } = demo({ minIntervalSec: 0.15 });
  db.setSetting('research.maxWaitSec', '1');
  const order = [], ask = (id, n) => fetchForTask(db, { taskId: id, url: `http://127.0.0.1/${n}`, fetchImpl: async (u) => { order.push(Number(new URL(u).pathname.slice(1))); return new Response('ok', { headers: { 'content-type': 'text/plain' } }); } });
  // the ninth waits longer than a request may on its own, as eight are before it
  await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ask(n % 3 ? task : other, n)));
  assert.deepEqual(order, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  db.close();
});

const poppler = (() => { try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
test('the text of a real PDF, page by page', { skip: !poppler && 'poppler-utils is not installed' }, async () => {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 5 0 R]/Count 2>>'];
  const font = '<</Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>';
  for (const [i, line] of ['Oswin Quarrel, miller', 'Page two of the book'].entries()) {
    const s = `BT /F1 20 Tf 50 700 Td (${line}) Tj ET`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Resources${font}/Contents ${4 + 2 * i} 0 R>>`, `<</Length ${s.length}>>\nstream\n${s}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  assert.deepEqual((await pdfPages(Buffer.from(out, 'latin1'))).pages, ['Oswin Quarrel, miller', 'Page two of the book']);
  await assert.rejects(pdfPages(Buffer.from('%PDF-1.4 nothing of the kind')), /could not be read/);
});
