// A picture of the source on every finding, or why there is none (core/research/source-images.mjs), and a finding opened
// on a person's page (server/review.mjs). On the demo family with made-up findings; the archives are made up too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { treeJson } from '../core/materialize.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { scanPage } from '../core/research/fetcher.mjs';
import { countPictures, excerptOf, fetchPictures, pictureFor, startPictures, pictureJob } from '../core/research/source-images.mjs';
import * as S from '../core/research/store.mjs';
import { createAuth } from '../server/auth.mjs';
import { familyLine } from '../site/js/family-line.js';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const VIEWER = 'https://arkivalieronline.rigsarkivet.dk/da/billedviser?bsid=1#1,', API = 'https://api.rigsarkivet.dk/ao/v1/images/';
const PL = 'https://metryki.genealodzy.pl/index.php?op=pg&id=1&sy=2&kt=1&plik=03.jpg';
const PAGE = `<html><body><h1>Census, Hillside</h1><p>A long introduction.</p><table><tr><th>Name</th><th>Age</th><th>Position</th></tr>
  <tr><td>George Hartwell</td><td>35</td><td>Head, smith</td></tr><tr><td>Osbert Hartwell</td><td>4</td><td>Son, 1906</td></tr><tr><td>Amos Pell</td><td>50</td><td>Baker</td></tr></table></body></html>`;
const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#e9dcbd' } }).jpeg().toBuffer();
const src = (url, more = {}) => ({ sources: [{ title: 'A source', url, ...more }] });

function stored(name, findings, images = []) {
  const file = path.join(tmpdir(name), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  for (const f of dbVfs(db).list('research').filter((x) => x.endsWith('.json'))) applyChanges(db, [{ path: `research/${f}`, remove: true }], { actor: 'cli' });
  for (const t of ['proposals', 'source_requests']) db.raw.exec(`DELETE FROM ${t}`);
  const list = findings.map((f, i) => ({ id: `zz-f${i + 1}`, title: `Finding ${i + 1}`, kind: 'event', confidence: 'confirmed', ...f }));
  applyChanges(db, [{ path: 'research/zz.json', bytes: JSON.stringify({ group: 'zz', people: { I9: { findings: list } } }) }, ...images.map((x) => ({ path: `research/${x}`, bytes: jpg }))], { actor: 'agent:task-1', action: 'research.import' });
  for (const x of S.KNOWN_SOURCES.filter((y) => ['dk', 'pl'].includes(y.pack))) S.upsertSource(db, { ...x, state: 'ok', policy: { ...x.policy, minIntervalSec: 0 } });
  S.upsertSource(db, { id: 'typed', name: 'Typed copies', domains: ['example.org'], state: 'ok', policy: { minIntervalSec: 0, dailyCap: 100 } });
  S.upsertSource(db, { id: 'members', name: 'Members only', domains: ['example.net'], state: 'ok', access: 'login' });
  db.setSetting('research.allowPrivateHosts', '1');   // no look-up of the made-up sites
  db.raw.exec("DELETE FROM settings WHERE key = 'research.forbiddenDomains'");
  return { db, file };
}
const of = (db, id) => Object.values(dbVfs(db).json('research/zz.json').people).flatMap((p) => p.findings).find((f) => f.id === id);
/** A web that answers from a table, and remembers what was asked. */
function web(pages) {
  const asked = [];
  return { asked, fetch: async (url) => { asked.push(url); const x = pages[url]; return x == null ? new Response('gone', { status: 404 }) : typeof x === 'string' ? new Response(x, { headers: { 'content-type': 'text/html' } }) : new Response(x, { headers: { 'content-type': 'image/jpeg' } }); } };
}

test('each finding has a picture, can get one, or says why not', () => {
  const { db } = stored('pic-count', [
    { ...src(`${VIEWER}7`), images: [{ file: 'images/zz/a.jpg', source: `${VIEWER}7`, image: `${API}7`, crop: { left: 0, top: 0, width: 0.5, height: 0.5 }, page: 'images/zz/a-page.jpg' }] },
    src(`${VIEWER}7`), src(`${VIEWER}8`), src(PL), src('https://example.org/census'), src('https://example.net/tree'),
    { sources: [{ citation: 'A book, p. 3' }] }, { ...src('https://example.org/x'), noPicture: { tries: 3 } }, { ...src(`${VIEWER}9`), pendingImages: [{ file: 'images/zz/9.jpg', fetch: `${API}9` }] },
    src('https://example.org/read', { text: 'Osbert Hartwell, 4 years' })], ['images/zz/a.jpg', 'images/zz/a-page.jpg']);
  const c = countPictures(db);
  assert.deepEqual([c.total, c.image, c.link, c.scan, c.page, c.signin, c.closed, c.lost, c.waiting, c.copy, c.offlimits], [10, 1, 1, 2, 1, 1, 1, 1, 1, 1, 0]);
  assert.deepEqual([c.missing, c.addresses], [4, 3], 'the one that is here already asks nobody');
});

test('missing pictures: linked, fetched once for all, copied as text, or noted as gone', async () => {
  const link = 'https://metbox3.genealodzy.pl/9/metryka_get.php?op=download&dir=Ab_c,,&plik=03.jpg';
  assert.equal(scanPage(PL, `<a href="${link.replaceAll('&', '&amp;')}">Save</a>`), link);
  const { db } = stored('pic-fetch', [
    { ...src(`${VIEWER}7`), images: [{ file: 'images/zz/a.jpg', source: `${VIEWER}7`, image: `${API}7`, crop: { left: 0, top: 0, width: 0.5, height: 0.5 }, page: 'images/zz/a-page.jpg', description: 'The entry of somebody else' }] },
    src(`${VIEWER}7`), src(`${VIEWER}8`), src(`${VIEWER}8`), src(PL),
    { ...src('https://example.org/census'), quote: 'Osbert Hartwell, 4, son', kind: 'relative', relative: { name: 'Osbert Hartwell', relation: 'son' } },
    { ...src('https://example.org/other'), quote: 'Something that is not there' }, src('https://example.org/gone')], ['images/zz/a.jpg', 'images/zz/a-page.jpg']);
  const w = web({ [`${API}8`]: jpg, [PL]: `<html><a href="${link.replaceAll('&', '&amp;')}">Save</a></html>`, [link]: jpg, 'https://example.org/census': PAGE, 'https://example.org/other': PAGE });
  const r = await fetchPictures(db, { fetchImpl: w.fetch, by: 'user:1' });
  assert.deepEqual([r.linked, r.scans, r.copies, r.failed, r.left, r.held], [1, 3, 1, 2, 0, {}]);
  assert.equal(w.asked.filter((u) => u === `${API}8`).length, 1, 'one request for the scan two findings cite');
  assert.ok(!w.asked.includes(`${API}7`));
  assert.deepEqual([of(db, 'zz-f2').images[0].file, of(db, 'zz-f2').images[0].crop, of(db, 'zz-f2').images[0].description], ['images/zz/a-page.jpg', undefined, undefined], 'the whole page, not somebody else’s entry');
  assert.equal(of(db, 'zz-f3').images[0].file, of(db, 'zz-f4').images[0].file);
  assert.deepEqual([of(db, 'zz-f5').images[0].width, of(db, 'zz-f5').images[0].image], [60, link]);
  const ex = of(db, 'zz-f6').sources[0].excerpt;
  assert.ok(ex.lines[ex.hit[0]].includes('Osbert Hartwell'));
  assert.ok(ex.lines[0].startsWith('Name |') && !ex.lines.some((l) => /introduction/.test(l)), 'the table with its headings');
  assert.equal(pictureFor(db, 'zz', 'zz-f7').state, 'lost');
  assert.equal(pictureFor(db, 'zz', 'zz-f8').state, 'lost');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM research_readings').get().n, 0, 'nothing is read a second time for it');
  // the page of the person does not carry the copy; it comes when the finding is opened
  const f6 = JSON.parse(treeJson(db).json).people.I9.research.findings.find((f) => f.id === 'zz-f6');
  assert.ok(!f6.sources[0].excerpt && pictureFor(db, 'zz', 'zz-f6').lines.length > 2);
  const again = web({});
  await fetchPictures(db, { fetchImpl: again.fetch });
  assert.deepEqual(again.asked, [], 'a second time asks for nothing');
});

test('half of an archive’s day stays for the rounds, a source that rests or refuses is left alone', async () => {
  const many = Array.from({ length: 6 }, (_, i) => src(`${VIEWER}${i + 20}`));
  const { db } = stored('pic-room', many);
  const ao = S.sourceForHost(db, 'api.rigsarkivet.dk');
  S.upsertSource(db, { ...ao, policy: { ...ao.policy, minIntervalSec: 0, dailyCap: 8 } });
  const w = web(Object.fromEntries(many.map((_, i) => [`${API}${i + 20}`, jpg])));
  const r = await fetchPictures(db, { fetchImpl: w.fetch });
  assert.deepEqual([r.scans, r.left, Object.values(r.held)], [4, 2, ['day']]);
  // a task used it a moment ago: it rests
  db.raw.exec('DELETE FROM source_requests');
  const task = db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, status) VALUES (NULL, 'x', 'zz', 'done')").run().lastInsertRowid;
  db.raw.prepare('INSERT INTO source_requests (task_id, source_id, kind, url, at, status) VALUES (?, ?, ?, ?, ?, 200)').run(task, ao.id, 'page', 'https://api.rigsarkivet.dk/', new Date().toISOString());
  assert.deepEqual(Object.values((await fetchPictures(db, { fetchImpl: w.fetch })).held), ['rests']);
  db.setSetting('research.paused', '1');
  assert.throws(() => startPictures(db, { by: 'user:1' }), /paused/);
  db.setSetting('research.paused', '0');
  db.raw.exec('DELETE FROM source_requests');
  await startPictures(db, { by: 'user:1', fetchImpl: async () => new Response('Too many requests', { status: 429 }) });
  const j = pictureJob(db);
  assert.deepEqual([j.running, j.error, j.result.scans, Object.values(j.result.held)], [false, null, 0, ['refused']]);
  assert.equal(of(db, 'zz-f6').noPicture, undefined, 'a refusal says nothing about the scan');
});

test('the lines around a match: a paragraph is cut to it, and a page without it gives nothing', () => {
  const f = { quote: 'Osbert Hartwell was baptised' }, long = `${'Words before it. '.repeat(80)}Osbert Hartwell was baptised here. ${'Words after it. '.repeat(80)}`;
  const x = excerptOf(`# A page\n\n${long}\n\n[A link](https://example.org/a)`, f);
  assert.ok(x.lines[x.hit[0]].includes('Osbert Hartwell was baptised') && x.lines[x.hit[0]].length < 700);
  assert.ok(x.lines.includes('A link'));
  assert.equal(excerptOf('Nothing of it', f), null);
});

test('a finding opened on a page: everyone sees the source, a reviewer answers, and nobody else can', async (t) => {
  const { db, file } = stored('pic-open', [{ ...src('https://example.org/read', { excerpt: { lines: ['Name | Age', 'Osbert | 4'], hit: [1], kept: '2026-12-24' } }) }, src('https://example.net/tree')]);
  const fix = S.addProposal(db, { kind: 'tree-fix', title: 'A nickname', payload: { person: 'I9', finding: 'zz-f1', group: 'zz', change: { fields: { nickname: 'Smith' } }, confidence: 'confirmed' } });
  const auth = createAuth(db), codes = {};
  codes.boss = (await auth.addUser({ name: 'Boss', role: 'admin' })).code;
  codes.aunt = (await auth.addUser({ name: 'Aunt', role: 'viewer' })).code;
  // a reviewer kept to a family that leaves out the person of these findings
  const tree = JSON.parse(treeJson(db).json), apart = Object.keys(tree.people).find((id) => !familyLine(tree, id).has('I9'));
  const kept = await auth.addUser({ name: 'Cousin', role: 'contributor' }), keptId = (kept.user || kept).id;
  codes.kept = kept.code; auth.setRights(keptId, ['review']); auth.setReviewLine(keptId, apart);
  db.close();
  const { base, stop } = await startServer(file);
  t.after(stop);
  const as = async (who) => { const cookie = await signIn(base, codes[who]); return async (url, body) => { const r = await fetch(`${base}${url}`, { method: body ? 'POST' : 'GET', headers: { cookie, 'content-type': 'application/json', origin: base }, ...(body ? { body: JSON.stringify(body) } : {}) }); return [r.status, await r.json()]; }; };
  const boss = await as('boss'), aunt = await as('aunt'), one = '/api/review/finding/zz-f1', two = '/api/review/finding/zz-f2';
  assert.deepEqual((await aunt(one))[1], { picture: { state: 'copy', title: 'A source', url: 'https://example.org/read', lines: ['Name | Age', 'Osbert | 4'], hit: [1], kept: '2026-12-24' } });
  assert.equal((await aunt(two, { right: false }))[0], 403);
  assert.equal((await aunt('/api/review/finding/none'))[0], 404);
  const cousin = await as('kept'), [, other] = await cousin(one);
  assert.deepEqual([other.proposals, other.judge, other.picture.state], [[], false, 'copy'], 'can look, and has nothing to answer');
  assert.equal((await cousin(two, { right: false }))[0], 403);
  // what waits about one person, for the line at the top of their page
  assert.deepEqual([(await boss('/api/review/person/I9'))[1], (await boss('/api/review/person/I1'))[1].findings], [{ findings: ['zz-f1'], others: 0 }, []]);
  assert.deepEqual([(await cousin('/api/review/person/I9'))[1], (await aunt('/api/review/person/I9'))[0]], [{ findings: [], others: 0 }, 403]);
  const [, seen] = await boss(one);
  assert.deepEqual([seen.proposals.map((p) => p.id), seen.judge, Object.keys(seen.queue.views)], [[fix], false, [String(fix)]]);
  assert.equal((await boss(one, { right: true }))[0], 409, 'the correction that waits is answered instead');
  assert.equal((await boss(`/api/review/proposals/${fix}/reject`, {}))[0], 200);
  assert.equal((await boss(one))[1].said, null, 'leaving the tree as it is says nothing about the source');
  const [, free] = await boss(two);
  assert.deepEqual([free.picture, free.proposals, free.judge, free.said], [{ state: 'signin' }, [], true, null]);
  assert.equal((await boss(two, { right: false }))[0], 200);
  const wrong = async () => (await boss('/data/tree.json'))[1].people.I9.research.findings.find((f) => f.id === 'zz-f2').rejected;
  assert.ok(await wrong());
  assert.equal((await boss(two))[1].said.right, false);
  assert.equal((await boss(two, { right: true }))[0], 200);
  assert.equal(await wrong(), undefined, 'a later yes takes the mark off');
  assert.equal((await boss(two, { right: 'yes' }))[0], 400);
  // approving what a finding corrects says that it is right
  const add = openDb(file), more = S.addProposal(add, { kind: 'tree-fix', title: 'A nickname', payload: { person: 'I9', finding: 'zz-f1', group: 'zz', change: { fields: { nickname: 'Smith' } }, confidence: 'confirmed' } });
  add.close();
  assert.equal((await boss(`/api/review/proposals/${more}/approve`, {}))[0], 200);
  assert.equal((await boss(one))[1].said.right, true);
  assert.equal((await boss('/api/admin/research/pictures'))[1].total, 2);
  assert.equal((await aunt('/api/admin/research/pictures'))[0], 403);
});
