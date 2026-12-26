// Transcribed records kept on the site: a CSV made into a set, the search by sound and old spelling, and a finding that
// cites a record without any archive being asked. Every person, place and number here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { pickFromZip, fetchRecords, fetchState, interrupted } from '../core/research/records-fetch.mjs';
import { execFileSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { callTool } from '../core/research/tools.mjs';
import { verifyFindings } from '../core/research/review.mjs';
import { pictureFor, pictureOf } from '../core/research/source-images.mjs';
import { soundKey, nameKeys, placeKeys, otherNames, nearKey } from '../core/research/record-names.mjs';
import { importRecords, layoutFor, mappingFrom, csvRows } from '../core/research/records-import.mjs';
import { recordSets, findRecords, citedRecord, recordsBrief, recordsDir, removeSet, addSet, hasFts, censusYears, servedBy, recordsForPlan } from '../core/research/records.mjs';
import { PART } from '../core/research/records.mjs';
import { createAuth } from '../server/auth.mjs';
import { loadDemo } from '../core/demo.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

// the oldest Node 22 has no full-text search, so there are no sets there
const withSets = (name, fn) => test(name, { skip: !hasFts() }, fn);
const BIN = path.join(import.meta.dirname, '..', 'bin', 'familykeeper.mjs');
const CL = 'pa_id,Indtastningsnr,Kilde,Kildehenvisning,Stednavn,Husstands_familienr,navn,Alder,Civilstand,Erhverv,Stilling_i_husstanden,fødested,køn,faarb,Sogn,Amt,Herred,source_id';
const STD = 'pa_id,name_cl,name,first_names,patronyms,family_names,all_patronyms,sex,marital_status,age,birth_year,event_year,birth_place,event_parish,event_district,event_county,household_id,household_position,event_type,source_id';
const CENSUS = `${CL}
1,T1,FT-1880,s. 1,Prøvegaard,1,Peder Esbensen Prøvesen,41,Gift,Gaardmand,Husfader,"Testby Sogn, Demo Amt",M,1839,Testby,Demo Amt,Nørre Herred,7
2,T1,FT-1880,s. 1,Prøvegaard,,Ane Iversdatter,38,Gift,,Hans Kone,Her i Sognet,K,1842,Testby,Demo Amt,Nørre Herred,7
3,T1,FT-1880,s. 1,Prøvegaard,,Karl Prøvesen,5,Ugift,-,Barn,Her i Sognet,M,1875,Testby,Demo Amt,Nørre Herred,7
4,T1,FT-1880,s. 1,Lillehus,2,"Lauritz ""Smed"" Povlsen",60,Enkemand,Smed,Husfader,Kjøbelev,M,1820,Testby,Demo Amt,Nørre Herred,7
5,T2,FT-1880,s. 1,Østhuset,1,Christoffer Truelsen,8 mdr.,Ugift,,Plejebarn,Østrup,M,,Østrup,Andet Amt,Sønder Herred,7
`;
const write = (name, text, enc = 'utf8') => { const f = path.join(tmpdir('records'), name); fs.writeFileSync(f, text, enc); return f; };
/** A database's file name with these sets beside it. */
async function sets(list) {
  const db = path.join(tmpdir('records'), 'demo.fkdb'), made = [];
  for (const x of list) made.push(await importRecords({ dir: recordsDir(db), ...x }));
  return { db, made };
}
const names = (text) => [...text.matchAll(/^→ \S+ \| ([^|]+) \|/gm)].map((m) => m[1]);

test('a name finds its other spellings, and stays apart from other names', () => {
  const same = (...words) => assert.equal(new Set(words.map(soundKey)).size, 1, words.map((w) => `${w} ${soundKey(w)}`).join(', '));
  same('Christoffer', 'Kristoffer'); same('Lauritz', 'Laurits'); same('Aarhus', 'Århus'); same('Kjøbing', 'Købing'); same('Wiborg', 'Viborg');
  same('Sophie', 'Sofie'); same('Mette', 'Mete', 'Metta'); same('Møller', 'Möller'); same('Hvid', 'Vid'); same('Kjersten', 'Kersten'); same('Kiersten', 'Kirsten');
  for (const [a, b] of [['Hans', 'Jens'], ['Karen', 'Maren'], ['Niels', 'Nille'], ['Peder', 'Palle']]) assert.notEqual(soundKey(a), soundKey(b));
  // a patronymic is its father's name, a son's and a daughter's alike, and not that first name itself
  assert.equal(new Set(['Iversen', 'Iverssen', 'Iverssøn', 'Iversdatter', 'Iversdtr.', 'Ivers Datter'].map((n) => nameKeys(n).join())).size, 1);
  assert.notDeepEqual(nameKeys('Iversen'), nameKeys('Iver'));
  assert.ok(otherNames(nameKeys('Peter')[0]).includes(nameKeys('Peder')[0]));
  assert.ok(otherNames(nameKeys('Poulsen')[0]).includes(nameKeys('Povlsen')[0]), 'also as a patronymic');
  assert.ok(!otherNames(nameKeys('Maria')[0]).includes(nameKeys('Marianna')[0]), 'one name in Polish books, two in a Danish census');
  assert.ok(otherNames(nameKeys('Maria')[0], 'books').includes(nameKeys('Marianna')[0]));
  assert.deepEqual(placeKeys('Testby Sogn, Demo Amt'), placeKeys('testby demo'));
  assert.deepEqual([nearKey('volborg', 'volbrog'), nearKey('ane', 'ane'), nearKey('hans', 'volborg')], [2, 0, 3]);
});

withSets('a CSV is read with quotes, other separators and older letters', async () => {
  const rows = async (text, enc) => { const out = []; for await (const r of csvRows(write('x.csv', text, enc))) out.push(r); return out; };
  assert.deepEqual(await rows('\ufeffa,b\r\n"x, ""y""","two\nlines"\r\n\r\n3,'), [['a', 'b'], ['x, "y"', 'two\nlines'], ['3', '']]);
  assert.deepEqual(await rows('a;b\n1,5;2\n'), [['a', 'b'], ['1,5', '2']]);
  // a quote that is never closed spoils its own row only
  assert.deepEqual((await rows('a,b\n"open,1\nx,2\ny,3\n')).slice(-2), [['x', '2'], ['y', '3']]);
  await assert.rejects(rows('a,b\n', 'utf16le').then(() => rows('\ufeffa,b\n', 'utf16le')), /UTF-16/);
  // letters in the older Western encoding
  const { db } = await sets([{ file: write('old.csv', 'Name,Year\nSøren Prøve,1845\n', 'latin1'), set: 'old', map: { name: 'Name', year: 'Year' } }]);
  assert.match(findRecords(db, { name: 'Soren Prove' }).text, /Søren Prøve/);
});

withSets('a known layout is made into a set: households, ages, credit; and what is skipped is said', async () => {
  const { db, made: [r] } = await sets([{ file: write('census_1880__v1__cl.csv', `${CENSUS}6,T2,too,few\n7,T2,FT-1880,,,,,,,,,,,,Østrup,Andet Amt,,7\n1,T9,FT-1880,s. 9,,1,Bo Prøve,30,,,,,M,1850,Testby,Demo Amt,,7\n`), set: 'census-1880' }]);
  assert.deepEqual([r.rows, r.kept, r.skipped], [8, 6, { columns: { n: 1, first: 6 }, empty: { n: 1, first: 7 } }]);
  assert.deepEqual([r.years, r.counties.map((c) => c.county), r.twice], [[{ year: 1880, n: 6 }], ['Demo Amt', 'Andet Amt'], 1]);
  assert.match(r.credit, /Link-Lives/);
  assert.match(r.terms, /not for any commercial/);
  const hit = findRecords(db, { name: 'Peter Kristensen', born: 1840, place: 'Testby' });
  assert.deepEqual(names(hit.text), ['Peder Esbensen Prøvesen']);
  assert.match(hit.text, /## 1880 census, Testby, Nørre Herred, Demo Amt\nPrøvegaard, reference s\. 1\. <https:\/\/link-lives\.dk\/soeg\/pa\/7-1>/);
  // the number of the household is written on its first line only
  assert.match(hit.text, /7-2 \| Ane Iversdatter .*\n.*7-3 \| Karl Prøvesen/);
  assert.doesNotMatch(hit.text, /Lauritz/);
  assert.doesNotMatch(hit.text, /\| -|- \|/, 'a dash alone is an empty field');
  assert.match(hit.text, /such as "census-1880\/7-1".*typed copies[^\n]*\nCredit: Link-Lives.*Terms: .*doi\.org/s);
  assert.equal(citedRecord(db, 'census-1880/7-5').excerpt.lines[2].split(' | ')[2], '8 mdr. (born about 1880)', 'months are not years');
  assert.equal(citedRecord(db, 'census-1880/7-1').excerpt.lines[2].split(' | ')[0], 'Peder Esbensen Prøvesen', 'the first of two with one id keeps it');
  assert.throws(() => citedRecord(db, 'census-1880/7-99'), /no record census-1880\/7-99/);
  assert.throws(() => citedRecord(db, 'nope/1'), /no record/);
});

withSets('the search loosens step by step, and says how', async () => {
  const { db } = await sets([{ file: write('cl.csv', CENSUS), set: 'census-1880' }]);
  const find = (q) => findRecords(db, q);
  assert.deepEqual(names(find({ name: 'Laurids Povlsen' }).text), ['Lauritz "Smed" Povlsen']);
  assert.deepEqual(names(find({ name: 'Ane', birthplace: 'Testby' }).text), ['Ane Iversdatter'], '"her i sognet" is the parish itself');
  assert.deepEqual(names(find({ name: 'Ane', household: ['Peder Prøvesen', 'Carl'] }).text), ['Ane Iversdatter']);
  assert.equal(find({ name: 'Ane', household: ['Lauritz'] }).n, 0, 'they do not live together');
  assert.deepEqual([find({ name: 'Peder', born: 1846, margin: 2 }).n, find({ name: 'Peder', born: 1841, margin: 2 }).n], [0, 1]);
  assert.deepEqual([find({ name: 'Karl', sex: 'f' }).n, find({ name: 'Karl', sex: 'm' }).n], [0, 1]);
  assert.match(find({ name: 'Peder Prøvsen' }).text, /a letter or two off[^]*→ [^\n]*Prøvesen/);
  assert.match(find({ name: 'Ane Prøvesen', born: 1842, place: 'Testby' }).text, /first name alone[^]*→ [^\n]*Ane Iversdatter/, 'a wife under her own name');
  assert.match(find({ name: 'Christoffer Truelsen', place: 'Testby' }).text, /without the place[^]*Østrup/);
  assert.match(find({ name: 'Xerxes Nobody' }).text, /Nobody fits[^]*only about the years and places/);
  assert.match(find({ name: 'Peder', year: 1801 }).text, /nothing of 1801[^]*census-1880/);
  assert.throws(() => find({ name: ' .' }), /Give a name/);
  assert.equal(find({ name: '"x" OR n* (' }).n, 0, 'signs of the search language are only letters here');
});

withSets('a second file gives households and names; what was typed stays what is shown', async () => {
  const std = `${STD}
1,peder esbensen prøvesen,peder esbensen prøvesen,peder,esbensen,prøvesen,,m,gift,41.0,1839.0,1880,testby sogn,testby,nørre,demo,501,husfader,census,7
2,ane iversdatter,ane iversdatter,ane,iversdatter,,esbensen,f,gift,38.0,1842.0,1880,,testby,nørre,demo,501,kone,census,7
4,lauritz povlsen,lauritz povlsen,lauritz,povlsen,,,m,enkemand,60.0,1820.0,1880,,testby,nørre,demo,502,,census,7
`;
  const cl = write('cl.csv', CENSUS.replace('Hans Kone', '')), second = write('std.csv', std);
  const { db, made: [r] } = await sets([{ file: cl, second, set: 'both' }, { file: second, set: 'std' }]);
  assert.equal(r.matched, 3);
  const both = findRecords(db, { name: 'Ane Esbensen', set: 'both' }).text;
  assert.match(both, /7-2 \| Ane Iversdatter \| K \| 38 \(born about 1842\) \| Gift \| \[kone\]/, 'found by a name only the second file has');
  assert.match(both, /Words in \[ \]/);
  assert.match(findRecords(db, { name: 'Peder Prøvesen', set: 'std' }).text, /1880 census, testby[^]*std\/7-1 \| peder esbensen prøvesen \| m \| 41 \(born about 1839\)/, 'and one file alone will do');
});

withSets('columns nobody knows: the message says what to do, and a mapping reads them', async () => {
  const text = 'Full name,Place,Age,Sex\nBo Prøve,Testby,30,M\nIda Prøve,Testby,28,F\n', file = write('own.csv', text);
  await assert.rejects(importRecords({ file, set: 'own', dir: tmpdir('records') }), (e) => /not known[^]*Full name, Place, Age, Sex[^]*--map "name=/.test(e.message));
  assert.throws(() => layoutFor(['A'], { name: 'B' }), /no column "B"[^]*It has: A/);
  assert.throws(() => layoutFor(['A'], { nmae: 'A' }), /"nmae" is not something a record has/);
  assert.throws(() => layoutFor(['A'], { age: 'A' }), /which column has the name/);
  assert.deepEqual(mappingFrom('name=Full name,year==1880'), { name: 'Full name', year: '=1880' });
  const { db, made: [r] } = await sets([{ file, set: 'own', map: mappingFrom('name=Full name,parish=Place,age=Age,sex=Sex,year==1880'), about: { title: 'A made-up list', credit: 'Testby archive' } }]);
  assert.deepEqual([r.noId, r.noHousehold, r.title], [true, 2, 'A made-up list']);
  const t = findRecords(db, { name: 'Bo Prøve' }).text;
  assert.match(t, /does not say who lived together[^]*own\/row-1 \| Bo[^]*own\/row-2 \| Ida[^]*Credit: Testby archive/);
  const d = await importRecords({ file, set: 'own', dir: tmpdir('records'), map: { name: 'Full name' }, dryRun: true });
  assert.equal(d.sample[0].name, 'Bo Prøve');
});

withSets('only some counties; a set is replaced whole, kept when a new one fails, and moved to another site', async () => {
  const file = write('cl.csv', CENSUS), { db, made: [r] } = await sets([{ file, set: 'census-1880', counties: ['andet'] }]);
  const dir = recordsDir(db);
  assert.deepEqual([r.kept, r.skipped.county.n], [1, 4]);
  await assert.rejects(importRecords({ file, set: 'census-1880', dir, counties: ['Nowhere'] }), /No record is of Nowhere\. The counties in the file: Demo Amt, Andet Amt/);
  assert.deepEqual([recordSets(db)[0].records, fs.readdirSync(dir)], [1, ['census-1880.fkdb']]);
  await importRecords({ file, set: 'census-1880', dir });
  assert.equal(recordSets(db)[0].records, 5);
  await assert.rejects(importRecords({ file, set: '../out', dir }), /lower-case letters/);
  const other = path.join(tmpdir('records'), 'other.fkdb');
  addSet(other, path.join(dir, 'census-1880.fkdb'));
  assert.equal(findRecords(other, { name: 'Peder' }).n, 1);
  assert.throws(() => addSet(other, file), /not a set of records/);
  removeSet(db, 'census-1880');
  assert.deepEqual(recordSets(db), []);
});

withSets('the command line imports, lists, searches and removes without a database', () => {
  const db = path.join(tmpdir('records'), 'cli.fkdb'), run = (...a) => execFileSync(process.execPath, [BIN, 'records', ...a, '--db', db], { encoding: 'utf8' });
  assert.match(run(), /No records in/);
  const file = write('cl.csv', CENSUS);
  assert.match(run('import', file, '--set', 'demo', '--dry-run'), /as typed[^]*Peder Esbensen[^]*Nothing is stored/);
  assert.match(run('import', file, '--set', 'demo', '--counties', 'Demo'), /4 of 5 rows, in 2 households[^]*skipped 1: of other counties/);
  assert.match(run(), /demo: Link-Lives[^\n]*Years: 1880\. 4 people\. Counties: only Demo Amt/);
  assert.match(run('find', 'Peter Prøvesen', '--born', '1840'), /→ demo\/7-1/);
  assert.match(run('remove', 'demo'), /Removed demo/);
  assert.equal(fs.existsSync(db), false);
});

// ---------- in research ----------

const GED = `0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Kristoffer /Truelsen/\n1 BIRT\n2 DATE 1879\n1 DEAT\n2 DATE 1940\n0 @I2@ INDI\n1 NAME Peter /Prøvesen/\n1 BIRT\n2 DATE 1839\n1 DEAT\n2 DATE 1900\n0 TRLR\n`;
async function task({ copy = true } = {}) {
  const db = openDb(path.join(tmpdir('records'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  if (copy) await importRecords({ file: write('cl.csv', CENSUS), set: 'census-1880', dir: recordsDir(db) });
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo archive', url: 'https://archive.example.org/', domains: ['archive.example.org'], policy: { minIntervalSec: 1, maxPerTask: 10, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100 } });
  S.upsertArea(db, { id: 'branch', kind: 'branch', title: 'The made-up family', people: ['I1', 'I2'] }, 0);
  S.upsertLead(db, 'branch', { id: 'census', title: 'Peter Prøvesen in the census of 1880', state: 'ready', priority: 1, where: 'Demo archive (archive.example.org)', people: ['I2'] }, 0);
  const r = await O.startRound(db, { max: 1 }), id = r.tasks[0].id, group = O.getTask(db, id).group_id;
  const call = (name, args = {}) => callTool(db, name, { task_id: id, ...args });
  const finding = (more = {}) => call('record_finding', { person_id: 'I2', title: 'In the census of 1880', kind: 'event', eventType: 'census', date: { iso: '1880' }, quote: 'Peder Esbensen Prøvesen | M | 41', confidence: 'probable', sources: [{ record: 'census-1880/7-1' }], ...more });
  return { db, id, round: r.round, group, call, finding, stored: () => dbVfs(db).json(`research/${group}.json`).people.I2.findings };
}
const requests = (db) => db.raw.prepare('SELECT COUNT(*) n FROM source_requests').get().n;
const never = () => { throw new Error('an archive was asked'); };

withSets('a finding cites a record of the copy: filled in, a typed copy, checked here, and no archive is asked', async () => {
  const { db, round, group, call, finding, stored } = await task();
  assert.match((await call('find_records', { name: 'Peter Prøvesen', born: 1839 })).text, /→ census-1880\/7-1/);
  const wrong = await finding({ sources: [{ record: 'census-1880/7-999' }] });
  assert.ok(wrong.isError);
  assert.match(wrong.text, /no record census-1880\/7-999[^]*Nothing is recorded/);
  const ok = await finding({ confidence: 'confirmed' });
  assert.ok(!ok.isError, ok.text);
  assert.ok(!(await finding({ title: 'Something it does not say', quote: 'Sailor on the ship Nowhere', date: { iso: '1850' } })).isError);
  await call('finish_task', { outcome: 'answered', summary: 'Found.' });
  const [f, bad] = stored(), [s] = f.sources;
  assert.equal(f.confidence, 'probable', 'a typed copy alone is not confirmed');
  assert.deepEqual([s.record, s.url, s.title, f.unverifiedSources?.length || 0], ['census-1880/7-1', 'https://link-lives.dk/soeg/pa/7-1', '1880 census, Testby, Nørre Herred, Demo Amt (typed copy)', 0]);
  assert.match(s.citation, /Prøvegaard, reference s\. 1, record 7-1/);
  assert.match(s.credit, /Link-Lives/);
  assert.match(s.excerpt.lines[s.excerpt.hit[0]], /^Peder Esbensen Prøvesen \|/);
  assert.equal(s.excerpt.lines.length, 5, 'with the household');
  assert.equal(S.restsOnCopy(db, f), true);
  assert.equal(pictureFor(db, group, f.id).record, 'census-1880/7-1');
  let v = await verifyFindings(db, { round, fetchImpl: never });
  assert.deepEqual([v.checked, v.ok, v.flagged.map((x) => x.finding), v.flagged[0].missing], [2, 1, [bad.id], ['quote', 'year']]);
  // without the copy the finding still has what it kept
  removeSet(db, 'census-1880');
  v = await verifyFindings(db, { round, fetchImpl: never });
  assert.deepEqual([v.ok, v.flagged.length, requests(db)], [1, 1, 0]);
  db.close();
});

test('a scan cited beside the record is still fetched', () => {
  const ctx = { has: () => false, kept: new Map(), access: () => 'open' }, record = { record: 'a/1', excerpt: { lines: ['x'] } }, scan = { url: 'https://archive.example.org/scan/1.jpg' };
  assert.equal(pictureOf({ sources: [record] }, ctx).state, 'copy');
  assert.equal(pictureOf({ sources: [record, scan] }, ctx).state, 'scan');
  assert.equal(pictureOf({ sources: [record, scan], noPicture: { final: true } }, ctx).state, 'copy');
});

withSets('the brief tells of the copy only when there is one, and a search of it counts as research', async () => {
  const a = await task(), brief = (x) => x.call('get_task', {}).then((r) => r.text);
  assert.match(await brief(a), /## Records you can search here[^]*census-1880: [^\n]*Years: 1880[^]*before you spend requests on[^]*at most `probable`[^]*never proof/);
  await a.call('find_records', { name: 'Nobody Atall' });
  await a.call('record_no_result', { source: 'census-1880', query: 'Nobody Atall' });
  await a.call('finish_task', { outcome: 'not-found', summary: 'Not there.' });
  const nothing = (db) => S.listEvents(db).some((e) => /researched nothing/.test(e.text));
  assert.equal(nothing(a.db), false, 'it is not taken again as if nobody had looked');
  assert.match((await callTool(a.db, 'research_status', {})).text, /Records kept here[^\n]*census-1880/);
  a.db.close();

  const b = await task({ copy: false });
  assert.equal(recordsBrief(b.db), '');
  assert.doesNotMatch(await brief(b), /Records you can search here|find_records/);
  assert.match((await b.call('find_records', { name: 'Peter' })).text, /no local copy/);
  assert.ok((await b.finding()).isError);
  assert.doesNotMatch((await callTool(b.db, 'research_status', {})).text, /Records kept here/);
  await b.call('finish_task', { outcome: 'not-found', summary: 'Not there.' });
  assert.equal(nothing(b.db), true, 'as before');
  b.db.close();
});

withSets('a finished set is sent to the site in parts by an admin, searched at once, and taken away', async () => {
  const dir = tmpdir('records'), file = path.join(dir, 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  const code = async (role) => (await createAuth(db).addUser({ name: `Demo ${role}`, role })).code, admin = await code('admin'), other = await code('contributor');
  db.close();
  const made = await importRecords({ file: write('census_1880__v1__cl.csv', CENSUS), set: 'census-1880', dir: path.join(dir, 'made') });
  const bytes = fs.readFileSync(made.file), s = await startServer(file);
  try {
    const cookie = await signIn(s.base, admin), id = 'a1'.repeat(12);
    const put = async (body, q, as = cookie, name = id) => { const r = await fetch(`${s.base}/api/admin/research/records/${name}?${q}`, { method: 'PUT', body, headers: { Cookie: as } }); return [r.status, (await r.json()).error || 'ok']; };
    assert.equal((await put(bytes, 'n=0&of=1', await signIn(s.base, other)))[0], 403);
    for (const [q, name] of [['n=1&of=1'], ['n=0'], ['n=0&of=5000'], ['n=0&of=2'], ['n=0&of=1', '..%2F..%2Fx']]) assert.equal((await put(bytes, q, cookie, name))[0], 409, q);
    // two parts: the set, made longer than one part with empty pages at the end
    const long = Buffer.concat([bytes, Buffer.alloc(PART)]);
    assert.deepEqual(await put(long.subarray(PART), 'n=1&of=2'), [409, 'A part of the file is missing: send it again.']);
    assert.deepEqual(await put(long.subarray(0, PART), 'n=0&of=2'), [200, 'ok']);
    assert.deepEqual(recordSets(file), [], 'not there before the last part');
    assert.deepEqual(await put(long.subarray(PART), 'n=1&of=2'), [200, 'ok']);
    assert.deepEqual(recordSets(file).map((x) => x.set), ['census-1880']);
    assert.deepEqual(names(findRecords(file, { name: 'Peder Esbensen', born: 1839 }).text), ['Peder Esbensen Prøvesen']);
    assert.equal((await put(Buffer.from('not a set'), 'n=0&of=1'))[1], 'This file is not a set of records made by familykeeper records import.');
    assert.deepEqual(fs.readdirSync(recordsDir(file)), ['census-1880.fkdb'], 'nothing is left behind');
    const shown = (await (await fetch(`${s.base}/api/admin/research`, { headers: { Cookie: cookie } })).json()).orchestrator.recordSets;
    assert.deepEqual(shown.map((x) => [x.set, x.records]), [['census-1880', 5]]);
    const gone = await fetch(`${s.base}/api/admin/research/records/census-1880`, { method: 'DELETE', headers: { Cookie: cookie } });
    assert.equal(gone.status, 200);
    assert.deepEqual(recordSets(file), []);
  } finally { await s.stop(); }
});

// ---------- fetched by the site itself (records-fetch.mjs) ----------

/** A zip as an archive's server makes one while it sends it: the sizes come after each file. how: 'signed' | 'bare' | 'long' (sizes of eight bytes). */
function zipOf(files, how = 'signed') {
  const out = [];
  for (const [name, text] of files) {
    const data = Buffer.from(text || ''), packed = zlib.deflateRawSync(data), head = Buffer.alloc(30), stored = text == null;
    head.write('PK\x03\x04', 'latin1');
    head.writeUInt16LE(stored ? 0 : 8, 6); head.writeUInt16LE(stored ? 0 : 8, 8); head.writeUInt16LE(Buffer.byteLength(name), 26);
    const end = Buffer.alloc(how === 'long' ? 24 : 16);
    end.write('PK\x07\x08', 'latin1'); end.writeUInt32LE(zlib.crc32(data), 4);
    if (how === 'long') { end.writeBigUInt64LE(BigInt(packed.length), 8); end.writeBigUInt64LE(BigInt(data.length), 16); } else { end.writeUInt32LE(packed.length, 8); end.writeUInt32LE(data.length, 12); }
    out.push(head, Buffer.from(name), ...(stored ? [] : [packed, how === 'bare' ? end.subarray(4) : end]));
  }
  return Buffer.concat([...out, Buffer.from('PK\x01\x02 and the list of files', 'latin1')]);
}
const inPieces = async function* (bytes, size) { for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size); };
const GIVEN = [['Data/', null], ['Data/other.csv', 'x,y\n'.repeat(5000)], ['Data/empty.csv', ''], ['Data/main/census_1880__v1__cl.csv', CENSUS], ['Data/main/census_1880__v1__std.csv', `${STD}\n1,Peder Esbensen Prøvesen,peder esbensen,peder,,,,m,gift,41,1839,1880,testby,testby,,demo,h1,,census,7\n`], ['Data/later.csv', 'z\n']];

test('the wanted files are picked from a zip while it streams in, whatever its pieces', async () => {
  const want = new Set(['census_1880__v1__cl.csv', 'other.csv']);
  for (const how of ['signed', 'bare', 'long']) for (const size of [1, 7, 1000, 1e6]) {
    const dir = tmpdir('zip');
    assert.deepEqual([...await pickFromZip(inPieces(zipOf(GIVEN, how), size), want, dir)].sort(), [...want].sort(), `${how} ${size}`);
    assert.equal(zlib.inflateRawSync(fs.readFileSync(path.join(dir, 'census_1880__v1__cl.csv.packed'))).toString(), CENSUS);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['census_1880__v1__cl.csv.packed', 'other.csv.packed']);
  }
  const zip = zipOf(GIVEN), dir = tmpdir('zip');
  assert.equal((await pickFromZip(inPieces(zip, 500), new Set(['nope.csv']), dir)).size, 0);
  await assert.rejects(pickFromZip(inPieces(zip.subarray(0, 300), 50), want, dir), /ended too early/);
  const bad = Buffer.from(zip);
  bad[zip.indexOf('PK\x07\x08', 0, 'latin1') + 4] ^= 1;
  await assert.rejects(pickFromZip(inPieces(bad, 500), want, dir), /damaged/);
});

withSets('the site fetches a census itself: agreed to, made into a set, and gone on with after a stop', async () => {
  const file = path.join(tmpdir('records'), 'demo.fkdb'), zip = zipOf(GIVEN);
  let asked = 0;
  const fetchImpl = async (url) => { asked++; assert.match(url, /^https:/); return new Response(new Blob([zip]).stream()); };
  const wish = { pack: 'link-lives', sets: ['census-1880'], by: 'Demo', fetchImpl };
  await assert.rejects(fetchRecords(file, { ...wish, sets: ['census-1700'] }), /Choose which years/);
  await assert.rejects(fetchRecords(file, { ...wish, fetchImpl: async () => new Response('', { status: 503 }) }), /answered 503/);
  assert.deepEqual([fetchState(file).phase, fetchState(file).error], ['failed', 'The archive answered 503. Try again later.']);
  // a census that is not in the file: what was found is kept, and not asked for again
  await assert.rejects(fetchRecords(file, { ...wish, sets: ['census-1850', 'census-1880'] }), /has no census_1850/);
  assert.equal(asked, 1);
  const seen = [], done = await fetchRecords(file, { ...wish, onState: (s) => seen.push(s.phase) });
  assert.equal(asked, 1, 'the packed files were there');
  assert.deepEqual([done.phase, done.finished.map((s) => [s.set, s.records]), [...new Set(seen)]], ['done', [['census-1880', 5]], ['download', 'make', 'done']]);
  assert.deepEqual(fs.readdirSync(recordsDir(file)).sort(), ['census-1880.fkdb', 'fetching.json'], 'nothing else is left');
  assert.deepEqual(names(findRecords(file, { name: 'Peder Esbensen', born: 1839 }).text), ['Peder Esbensen Prøvesen']);
  // the site was restarted meanwhile
  fs.writeFileSync(path.join(recordsDir(file), 'fetching.json'), JSON.stringify({ ...done, phase: 'make' }));
  interrupted(file);
  assert.equal(fetchState(file).phase, 'stopped');
});

withSets('only an admin who agrees to the terms starts it from the page', async () => {
  const file = path.join(tmpdir('records'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  const code = async (role) => (await createAuth(db).addUser({ name: `Demo ${role}`, role })).code, admin = await code('admin'), other = await code('contributor');
  db.close();
  const s = await startServer(file);
  try {
    const cookie = await signIn(s.base, admin), theirs = await signIn(s.base, other);
    const call = async (method, body, as = cookie) => { const r = await fetch(`${s.base}/api/admin/research/records-fetch`, { method, headers: { Cookie: as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
    const [, info] = await call('GET');
    assert.equal(info.state, null);
    const pack = info.packs.find((p) => p.pack === 'link-lives');
    assert.ok(pack.sets.some((x) => x.set === 'census-1880' && x.year === 1880) && pack.in.da.title && pack.address);
    const wish = { pack: 'link-lives', sets: ['census-1880'] };
    assert.equal((await call('POST', { ...wish, agree: true }, theirs))[0], 403);
    assert.deepEqual(await call('POST', wish), [400, { error: 'Read the terms and agree to them first.' }]);
    assert.deepEqual(await call('POST', { ...wish, sets: [], agree: true }), [409, { error: 'Choose which years to fetch.' }]);
    assert.deepEqual(await call('POST', { ...wish, pack: 'nope', agree: true }), [409, { error: 'There are no such records to fetch.' }]);
  } finally { await s.stop(); }
});

withSets('a lead that asks for a census kept here waits for no archive', async () => {
  assert.deepEqual(censusYears('The household in the censuses of 1834, 1840 and 1845'), [1834, 1840, 1845]);
  assert.deepEqual(censusYears('The son of 1838 in the 1880 census and the Danish census of 1901'), [1901, 1880]);
  assert.deepEqual(censusYears('A baptism in 1880, and the census of Testby, born 1850'), []);
  const dir = tmpdir('served'), file = path.join(dir, 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const site = (id, name) => { S.upsertSource(db, { id, name, url: `https://${id}.example/`, domains: [`${id}.example`], state: 'ok', policy: { minIntervalSec: 1, maxPerTask: 10, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100 } }); return S.getSource(db, id); };
  const archive = site('testby-archive', 'Testby Archive'), other = site('farby-archive', 'Farby Archive');
  const seek = (title, from = archive) => ({ title, where: from.name });
  assert.equal(servedBy(db)(seek('In the 1880 census'), [archive.id]), null, 'nothing is kept here');
  assert.deepEqual(recordsForPlan(db), []);
  await importRecords({ dir: recordsDir(db), file: write('census_1880__v1__cl.csv', CENSUS), set: 'census-1880' });
  const set = path.join(recordsDir(db), 'census-1880.fkdb'), d = new DatabaseSync(set);
  const info = JSON.parse(d.prepare("SELECT value FROM info WHERE key = 'set'").get().value);
  d.prepare("UPDATE info SET value = ? WHERE key = 'set'").run(JSON.stringify({ ...info, insteadOf: `the pages of ${archive.name}` })); d.close();
  const served = servedBy(db);
  assert.deepEqual(served(seek('Bo in Testby, Demo Amt, in the 1880 census'), [archive.id]), { sets: ['census-1880'], instead: [archive.id] });
  assert.equal(served(seek('Bo in Farby in the 1880 census'), [archive.id]), null, 'a set of two counties is not for the rest of the country');
  assert.equal(served(seek('Bo in Demo Amt in the 1870 census'), [archive.id]), null);
  assert.equal(served(seek('Bo in Demo Amt in the 1880 census', other), [other.id]), null, 'the census of another country');
  assert.equal(served(seek('The original page of the 1880 census, Demo Amt'), [archive.id]), null);
  assert.match(recordsForPlan(db).join('\n'), /in the title[^]*- census-1880: /);
  // with nothing left at the archive, the one goes ahead and the other waits
  S.upsertArea(db, { id: 'a-kept', title: 'Kept' });
  for (const [id, title] of [['kept', 'Bo in Demo Amt in the census of 1880'], ['book', 'The baptism of Bo in Demo Amt']]) S.upsertLead(db, 'a-kept', { id, ...seek(title), priority: 1 });
  const { take, skipped } = O.selectLeads(db, { max: 50, without: [archive.id] });
  assert.ok(take.some((x) => x.lead.id === 'kept' && !x.sources.length));
  assert.match(skipped.find((x) => x.lead.id === 'book').reason, /left out/);
});
