// "Likely in this census": the tree compared with the censuses kept on the site, on the demo family and a made-up census.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { policy } from '../core/research/policy.mjs';
import * as S from '../core/research/store.mjs';
import { importRecords, mappingFrom } from '../core/research/records-import.mjs';
import { recordsDir, removeSet, hasFts } from '../core/research/records.mjs';
import { treePeople, matchCensuses, matchDue, matchState, likely, household, answerMatch, matchToLead } from '../core/research/census-match.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const withSets = (name, fn) => test(name, { skip: !hasFts() }, fn);
const BIN = path.join(import.meta.dirname, '..', 'bin', 'familykeeper.mjs');
const HEAD = 'Id,House,Name,Sex,Born,Status,Birthplace,Parish,County';
const MAP = mappingFrom('id=Id,household=House,name=Name,sex=Sex,born=Born,marital=Status,birthplace=Birthplace,parish=Parish,county=County,year==1880,event==census');

/** Other people of the parishes, always the same ones, so that the names are as common as names are. */
function others(n) {
  let x = 7;
  const pick = (list) => list[(x = (x * 1103515245 + 12345) % 2147483648) % list.length], out = [];
  for (let h = 1; h <= n; h++) {
    const parish = pick(['Uppsala', 'Sigtuna', 'Enköping', 'Tierp', 'Alunda']), last = pick(['Andersson', 'Ek', 'Larsson', 'Lund', 'Persson', 'Strand', 'Lindqvist']), born = 1825 + (h % 35);
    [['Lars', 'Erik', 'Per', 'Johan', 'Nils', 'Olof'], ['Karin', 'Anna', 'Brita', 'Kerstin', 'Stina'], ['Erik', 'Anna', 'Johan', 'Maja', 'Olof', 'Karin']]
      .forEach((names, i) => out.push([`x${h}-${i}`, `x${h}`, `${pick(names)} ${last}`, i === 0 ? 'M' : i === 1 ? 'F' : '', born + (i === 2 ? 27 : i), i === 2 ? 'Ugift' : 'Gift', parish, parish, 'Uppland'].join(',')));
  }
  return out;
}
// the Lindqvists of the demo family, as a census could have them: Karin a year off, Ingrid's name a letter off, Gustav not at home
const HOME = ['a1,a,Lars Lindqvist,M,1846,Gift,Uppsala,Uppsala,Uppland', 'a2,a,Karin Berg,F,1850,Gift,Sigtuna,Uppsala,Uppland', 'a3,a,Olof Lindqvist,M,1871,Ugift,Uppsala,Uppsala,Uppland', 'a4,a,Ingred Lindqvist,F,1875,Ugift,Uppsala,Uppsala,Uppland', 'a5,a,Stina Ek,F,1860,Ugift,Tierp,Uppsala,Uppland'];
const NAMESAKE = ['b1,b,Lars Lindqvist,M,1847,Gift,Tierp,Tierp,Uppland', 'b2,b,Anna Lund,F,1850,Gift,Tierp,Tierp,Uppland'];
const [LARS, KARIN, INGRID] = ['I5', 'I6', 'I16'];

async function census(db, rows = [...HOME, ...NAMESAKE], set = 'census-1880') {
  const file = path.join(tmpdir('census'), 'census.csv');
  fs.writeFileSync(file, `${[HEAD, ...others(700), ...rows].join('\n')}\n`);
  await importRecords({ file, set, dir: recordsDir(db), map: MAP, about: { title: 'A made-up census', credit: 'The demo parish' } });
}
// made once, and each test gets a copy
let made = null;
async function make() {
  const db = openDb(path.join(tmpdir('census'), 'demo.fkdb'));
  loadDemo(db);
  treeJson(db);
  await census(db);
  db.close();
  return db.file;
}
async function demo() {
  const from = await (made ||= make()), to = path.join(tmpdir('census'), 'demo.fkdb');
  fs.copyFileSync(from, to);
  fs.cpSync(recordsDir(from), recordsDir(to), { recursive: true });
  return openDb(to);
}
const cardOf = (db, id, state) => likely(db).cards.find((c) => c.people.some((p) => p.id === id) && (!state || c.state === state));
const audits = (db) => db.raw.prepare("SELECT action FROM audit_log WHERE action LIKE 'research.census%' OR action = 'research.lead.add' ORDER BY id").all().map((x) => x.action);

withSets('nobody who may be living is looked for, and a year of birth comes from the family when the tree has none', async () => {
  const db = await demo();
  const tree = JSON.parse(treeJson(db).json);
  delete tree.people.I17.birth; tree.people.I17.events = tree.people.I17.events.filter((e) => e.type !== 'birth');
  const people = treePeople(tree, policy(db)), of = (id) => people.find((p) => p.id === id);
  assert.equal(of('I39'), undefined, 'born 1955, no death');
  assert.deepEqual([of(LARS).approx, of('I17').approx], [false, true]);
  assert.ok(Math.abs(of('I17').born - 1875) <= 4, `about ${of('I17').born}`);
  assert.ok(of(LARS).partners.includes(KARIN) && of(LARS).children.includes(INGRID));
  db.close();
});

test('a country is no place where somebody lived, in whatever language it is written', () => {
  const keys = (place) => treePeople({ people: { I1: { id: 'I1', name: { given: 'Bo', surname: 'Example' }, sex: 'M', birth: { date: { year: 1850 }, place }, death: { date: { year: 1900 } },
    events: [{ type: 'birth', date: { year: 1850 }, place }] } }, families: {} }, { livingCutoffYear: 1926, exceptions: [] })[0].birthplace.length;
  for (const place of ['Sweden', 'Sverige', 'England', 'USA', 'United States', 'Deutschland', 'New Zealand', 'Ungarn']) assert.equal(keys(place), 0, place);
  for (const place of ['Uppsala', 'Uppsala, Sweden', 'Uppsala Sverige', 'Uppsala (Sweden)']) assert.equal(keys(place), 1, place);
  assert.equal(keys('Trenton, New Jersey'), 3);
  assert.equal(keys(''), 0);
});

withSets('the household of a family comes first, once for all of them, with what fits and what does not', async () => {
  const db = await demo();
  assert.equal(matchDue(db), true);
  assert.deepEqual(likely(db).cards, [], 'nothing before it was compared');
  const r = matchCensuses(db);
  assert.deepEqual([r.phase, r.sets.map((s) => s.set), matchDue(db)], ['done', ['census-1880'], false]);
  const c = cardOf(db, LARS), of = (id) => c.people.find((p) => p.id === id);
  assert.deepEqual([c.set, c.year, c.state, c.size, c.place], ['census-1880', 1880, 'new', 5, 'Uppsala, Uppland']);
  assert.ok(['I5', 'I6', 'I15', 'I16'].every(of), c.people.map((p) => p.id).join());
  assert.deepEqual(c.people.map((p) => p.record.split('/')[1]), ['a1', 'a2', 'a3', 'a4'], 'as the census has them');
  assert.ok(of(LARS).prob > 0.9, `Lars ${of(LARS).prob}`);
  assert.equal(of(LARS).record, 'census-1880/a1');
  assert.ok(['surname', 'born', 'birthplace', 'partner:1'].every((w) => of(LARS).why.includes(w)), of(LARS).why.join());
  assert.deepEqual([of(INGRID).name, of(INGRID).but], ['Ingred Lindqvist', ['spelling']]);
  assert.equal(cardOf(db, 'I39'), undefined);
  const h = household(db, 'census-1880/a1');
  assert.deepEqual([h.rows.length, h.rows[1].name, h.where.parish, h.credit], [5, 'Karin Berg', 'Uppsala', 'The demo parish']);
  db.close();
});

withSets('"Not them" is remembered, makes room for the next best, and can be taken back', async () => {
  const db = await demo();
  matchCensuses(db);
  answerMatch(db, { record: 'census-1880/a1', people: [LARS], no: true }, { by: 'user:1' });
  assert.equal(cardOf(db, LARS, 'no').people[0].record, 'census-1880/a1');
  assert.notEqual(cardOf(db, LARS, 'new')?.people.find((p) => p.id === LARS).record, 'census-1880/a1');
  assert.ok(cardOf(db, KARIN, 'new'), 'it was said of him alone');
  // also after everything was compared again
  matchCensuses(db, { all: true });
  assert.ok(cardOf(db, LARS, 'no'));
  assert.throws(() => answerMatch(db, { record: 'census-1880/nope', no: true }, { by: 'user:1' }), /not on the list any more/);
  answerMatch(db, { record: 'census-1880/a1', people: [LARS], no: false }, { by: 'user:1' });
  assert.equal(cardOf(db, LARS, 'no'), undefined);
  assert.deepEqual(audits(db), ['research.census.no', 'research.census.undo']);
  db.close();
});

withSets('a household becomes one lead for all of them, and the tree stays as it is', async () => {
  const db = await demo(), before = treeJson(db).json;
  matchCensuses(db);
  const { lead } = matchToLead(db, { record: 'census-1880/a1' }, { by: 'user:1' }), l = S.getLead(db, lead);
  assert.match(l.title, /^\S.* in the census of 1880, Uppsala/);
  assert.ok(l.title.length <= 140);
  assert.ok([LARS, KARIN, INGRID].every((id) => l.people.includes(id)));
  assert.match(l.why, /never proof/);
  assert.match(l.how, /record census-1880\/a1, "Lars Lindqvist"[^]*Fits: the surname/);
  assert.deepEqual([cardOf(db, LARS).state, cardOf(db, LARS).lead.id], ['lead', lead]);
  assert.throws(() => matchToLead(db, { record: 'census-1880/a1' }, { by: 'user:1' }), /a lead about this already/);
  assert.equal(treeJson(db).json, before);
  db.close();
});

withSets('what the research knows already is told apart, and so is a lead that asks for that census', async () => {
  const db = await demo(), vfs = dbVfs(db);
  matchCensuses(db);
  const finding = (id, more) => ({ id, title: 'In a census', kind: 'event', eventType: 'census', date: { iso: '1880', year: 1880 }, confidence: 'probable', ...more });
  vfs.write('research/made-up.json', JSON.stringify({ group: 'made-up', researchedAt: '2026-01-01', people: { [KARIN]: { findings: [finding('made-up-f1', { sources: [{ record: 'census-1880/a2' }] })] } } }));
  assert.equal(cardOf(db, LARS).state, 'found', 'cited for his wife, so their household is known');
  vfs.write('research/made-up.json', JSON.stringify({ group: 'made-up', researchedAt: '2026-01-01', people: { [LARS]: { findings: [finding('made-up-f1', { sources: [{ url: 'https://archive.example.org/1' }] })] } } }));
  assert.equal(cardOf(db, LARS).state, 'known');
  assert.equal(cardOf(db, KARIN).state, 'new');
  S.upsertArea(db, { id: 'made-up', kind: 'branch', title: 'Made up' }, 0);
  S.upsertLead(db, 'made-up', { id: 'karin', title: 'Karin Berg in the census of 1880', state: 'ready', priority: 2, people: [KARIN] }, 0);
  assert.deepEqual([cardOf(db, KARIN).state, cardOf(db, KARIN).lead.id], ['lead', 'karin']);
  db.close();
});

withSets('how well it did counts who is in a household by a finding that stands, and one that is wrong does not count', async () => {
  const db = await demo(), vfs = dbVfs(db);
  const known = (people) => {
    vfs.write('research/made-up.json', JSON.stringify({ group: 'made-up', researchedAt: '2026-01-01', people: Object.fromEntries(Object.entries(people).map(([id, [rid, more]], i) => [id, { findings: [{ id: `made-up-f${i}`, title: 'A finding', kind: 'fact', confidence: 'probable', sources: [{ record: `census-1880/${rid}` }], ...more }] }])) }));
    return matchCensuses(db, { all: true }).sets[0].known;
  };
  const k = known({ [LARS]: ['a1', {}] });
  assert.deepEqual([k.n, k.first, k.wrong], [3, 3, 0], 'he, his wife and Olof; the name of Ingrid is a letter off there');
  assert.equal(known({ [LARS]: ['a1', { confidence: 'possible' }] }).n, 0);
  assert.equal(known({ [LARS]: ['a1', { rejected: { at: '2026-01-02', by: 'user:1' } }] }).n, 0);
  assert.equal(known({ I22: ['x3-0', {}] }).n, 0, 'cited for her, but she is not in it');
  // the research has him in the household of his namesake, until somebody said that it is wrong
  known({ [LARS]: ['b1', {}] });
  const state = cardOf(db, LARS).state;
  known({ [LARS]: ['b1', { rejected: { at: '2026-01-02', by: 'user:1' } }] });
  assert.deepEqual([state, cardOf(db, LARS).state], ['known', 'new']);
  db.close();
});

withSets('only what is another one is compared again: a set at once, the tree once a day', async () => {
  const db = await demo(), day = 25 * 3600e3;
  matchCensuses(db);
  const file = path.join(recordsDir(db), 'likely-census-1880.json'), at = () => JSON.parse(fs.readFileSync(file, 'utf8')).at, first = at();
  assert.equal(matchDue(db, Date.now() + day), false, 'nothing changed');
  matchCensuses(db);
  assert.equal(at(), first);
  const ged = dbVfs(db).text('sources/family.ged');
  dbVfs(db).write('sources/family.ged', ged.replace('2 DATE 26 DEC 1846', '2 DATE 26 DEC 1847'));
  assert.deepEqual([matchDue(db), matchDue(db, Date.now() + day)], [false, true]);
  matchCensuses(db);
  assert.notEqual(at(), first);
  await census(db, HOME, 'census-other');
  assert.equal(matchDue(db), true);
  matchCensuses(db);
  assert.equal(matchState(db).sets.length, 2);
  removeSet(db, 'census-1880');
  assert.ok(likely(db).cards.every((c) => c.set === 'census-other'));
  matchCensuses(db);
  assert.equal(fs.existsSync(file), false, 'nothing is left of a set that is gone');
  db.close();
});

withSets('the command line compares, and the page is for those who run the research', async () => {
  const db = await demo(), file = db.file, auth = createAuth(db);
  const code = async (role) => (await auth.addUser({ name: `Demo ${role}`, role })).code, codes = { admin: await code('admin'), viewer: await code('viewer') };
  db.close();
  assert.match(execFileSync(process.execPath, [BIN, 'records', 'match', '--db', file], { encoding: 'utf8' }), /census-1880: \d+ people of the tree[^]*Compared with 1 census/);
  const s = await startServer(file);
  try {
    const admin = await signIn(s.base, codes.admin), viewer = await signIn(s.base, codes.viewer);
    const call = async (cookie, p, body) => { const r = await fetch(`${s.base}/api/admin/research/likely${p}`, { headers: { Cookie: cookie, Origin: s.base, 'Content-Type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }); return { status: r.status, data: await r.json() }; };
    assert.equal((await call(viewer, '')).status, 403);
    const list = (await call(admin, '')).data, card = list.cards.find((c) => c.people.some((p) => p.id === LARS));
    assert.deepEqual([list.state.phase, card.state], ['done', 'new']);
    assert.equal((await call(admin, `/household?record=${encodeURIComponent('census-1880/a1')}`)).data.rows.length, 5);
    assert.equal((await call(admin, `/household?record=${encodeURIComponent('census-1880/zz')}`)).status, 404);
    assert.equal((await call(admin, '/no', { record: 'census-1880/a1' })).status, 200);
    assert.equal((await call(admin, '/lead', { record: 'census-1880/a1' })).status, 409);
    assert.equal((await call(admin, '/undo', { record: 'census-1880/a1' })).status, 200);
    assert.ok((await call(admin, '/lead', { record: 'census-1880/a1' })).data.lead);
    assert.equal((await call(admin, '/run', {})).status, 202);
    for (let i = 0; i < 100 && (await call(admin, '/state')).data.state.phase === 'compare'; i++) await new Promise((ok) => setTimeout(ok, 100));
    assert.equal((await call(admin, '/state')).data.state.phase, 'done');
  } finally { await s.stop(); }
});
