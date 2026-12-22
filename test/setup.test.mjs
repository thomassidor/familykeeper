// Setting a new site up: the link the first start shows, its owner, the list of what is left, photos that
// find their people whenever they come, and what is said when something is wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { createAuth } from '../server/auth.mjs';
import { siteUrlFromEnv } from '../server/setup.mjs';
import { startEmptyTree } from '../core/tree-store.mjs';
import { importGedcom, importFolder } from '../core/imports.mjs';
import { mediaNamed, namedParts } from '../core/media-link.mjs';
import { treeJson } from '../core/materialize.mjs';
import { folderProblem, explain } from '../core/explain.mjs';
import { missing } from '../core/need-node.mjs';
import { startServer, tmpdir } from './helpers.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'familykeeper.mjs');
const codeIn = (out) => /login\.html#code=([a-z0-9-]+)/.exec(out)?.[1] || null;
/** Calls to a server as one browser: it keeps its cookies. */
function browser(base) {
  const jar = new Map();
  return async (url, method = 'GET', body) => {
    const r = await fetch(base + url, { method, redirect: 'manual', headers: { ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar.set(k, v); }
    return { status: r.status, data: await r.json().catch(() => null) };
  };
}
const OWNER = { name: 'Peter Sample', login: 'peter', password: 'three small words', title: 'The Sample family' };

test('a new site: the link from the start makes its owner, once, and nobody gets in without it', async () => {
  const db = path.join(tmpdir('setup'), 'new', 'family.fkdb');
  let s = await startServer(db, [], { env: { SITE_URL: 'https://family.example.org' } });
  const first = codeIn(s.output());
  try {
    assert.match(s.output(), /New database: /);
    assert.match(s.output(), /https:\/\/family\.example\.org\/login\.html#code=/);
    const visitor = browser(s.base);
    assert.equal((await visitor('/api/title')).data.unclaimed, true);
    assert.equal((await visitor('/data/tree.json')).status, 401);
    assert.equal((await visitor('/api/me/sign-in', 'PUT', OWNER)).status, 401, 'not without the code');
    assert.equal((await visitor('/api/login', 'POST', { login: 'admin', password: '' })).status, 401, 'no default password');
  } finally { s.stop(); }

  // started again before anyone used it: a new link, and the old one is dead
  s = await startServer(db, [], { env: { SITE_URL: 'https://family.example.org' } });
  try {
    const code = codeIn(s.output());
    assert.ok(code && code !== first);
    const me = browser(s.base);
    assert.equal((await me('/api/login', 'POST', { code: first })).status, 401);
    const other = browser(s.base);
    await new Promise((r) => setTimeout(r, 1100));   // the wait after a wrong try
    assert.equal((await me('/api/login', 'POST', { code })).data.setup, true);
    await other('/api/login', 'POST', { code });
    assert.equal((await me('/api/me')).data.setup.owner, true);
    assert.equal((await me('/data/tree.json')).status, 401, 'the code alone shows nothing');
    assert.equal((await me('/api/me/sign-in', 'PUT', { ...OWNER, name: ' ' })).data.error, 'Write your name.');
    assert.equal((await me('/api/me/sign-in', 'PUT', { ...OWNER, password: 'short' })).status, 400);
    assert.equal((await me('/api/me/sign-in', 'PUT', OWNER)).status, 200);
    const who = (await me('/api/me')).data;
    assert.deepEqual([who.role, who.name, who.canEdit, who.setupOpen], ['admin', 'Peter Sample', true, true]);
    // somebody who had the link open at the same time is too late
    assert.notEqual((await other('/api/me/sign-in', 'PUT', { ...OWNER, login: 'eve' })).status, 200);
    const title = (await me('/api/title')).data;
    assert.deepEqual([title.title, title.unclaimed], ['The Sample family', undefined]);
    const d = (await me('/api/admin/data')).data;
    assert.equal(d.settings['site.url'], 'https://family.example.org');
    assert.deepEqual(Object.keys(d.settings).filter((k) => k.startsWith('setup.')), []);
    assert.equal(d.stored.empty, true, 'so the page offers the GEDCOM import');
  } finally { s.stop(); }

  s = await startServer(db);
  try { assert.equal(codeIn(s.output()), null, 'no link once it has an owner'); } finally { s.stop(); }
});

test('the list of what is left to set up: for admins, only on a new site, until it is hidden', async () => {
  const dir = tmpdir('setup');
  const s = await startServer(path.join(dir, 'l.fkdb'));
  try {
    const me = browser(s.base);
    await me('/api/login', 'POST', { code: codeIn(s.output()) });
    await me('/api/me/sign-in', 'PUT', { ...OWNER, title: '' });
    let l = (await me('/api/admin/setup')).data;
    assert.deepEqual([l.people, l.siteUrl, l.backups.configured, l.users, l.container], [0, null, false, 1, false]);
    fs.writeFileSync(path.join(dir, 'a-file'), 'x');
    const bad = await me('/api/admin/data/settings/backup.dir', 'PUT', { value: path.join(dir, 'a-file') });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /not a folder|cannot be used/);
    assert.equal((await me('/api/admin/data/settings/backup.dir', 'PUT', { value: path.join(dir, 'backups') })).status, 200);
    const added = (await me('/api/admin/users', 'POST', { name: 'Clara', login: 'clara', role: 'viewer' })).data;
    l = (await me('/api/admin/setup')).data;
    assert.deepEqual([l.backups.configured, l.backups.problem, l.users], [true, null, 2]);
    const clara = browser(s.base);
    await clara('/api/login', 'POST', { code: added.setupCode });
    assert.deepEqual((await clara('/api/me')).data.setup, { name: 'Clara', login: 'clara' });
    await clara('/api/me/sign-in', 'PUT', { password: 'clara likes the sea', name: 'Queen', title: 'Hers' });
    assert.deepEqual([(await clara('/api/me')).data.name, (await clara('/api/me')).data.setupOpen, (await clara('/api/title')).data.title], ['Clara', undefined, null], 'only the owner names things');
    assert.equal((await clara('/api/admin/setup')).status, 403);
    assert.equal((await me('/api/admin/setup', 'DELETE')).status, 200);
    assert.equal((await me('/api/me')).data.setupOpen, undefined);
  } finally { s.stop(); }
});

test('a database from before keeps its sign-in: no link, no list, nothing changed', async () => {
  const file = path.join(tmpdir('setup'), 'old.fkdb');
  const db = openDb(file);
  const { code } = await createAuth(db).addUser({ name: 'Admin', role: 'admin' }, 'cli');   // as init made it
  startEmptyTree(db);
  db.close();
  const s = await startServer(file);
  try {
    assert.equal(codeIn(s.output()), null);
    const me = browser(s.base);
    assert.equal((await me('/api/title')).data.unclaimed, undefined);
    assert.equal((await me('/api/login', 'POST', { code })).data.role, 'admin');
    assert.equal((await me('/api/me')).data.setupOpen, undefined);
  } finally { s.stop(); }
});

test('open to the home network (compose.yaml with LISTEN), wrong tries count whatever X-Forwarded-For says', async () => {
  const compose = fs.readFileSync(path.join(path.dirname(CLI), '..', 'compose.yaml'), 'utf8');
  assert.match(compose, /TRUST_PROXY: \$\{LISTEN:-private\}/);
  const s = await startServer(path.join(tmpdir('setup'), 'n.fkdb'), [], { env: { TRUST_PROXY: '0.0.0.0' } });
  try {
    let status = 0;
    for (let i = 1; i <= 30 && status !== 429; i++) {
      status = (await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${i}` }, body: '{"code":"wrong-code-here"}' })).status;
    }
    assert.equal(status, 429);
  } finally { s.stop(); }
});

// ---------- photos ----------
const GED = Buffer.from(['0 HEAD', '1 CHAR UTF-8',
  '0 @I1@ INDI', '1 NAME Peter /Sample/', '1 OBJE', '2 FILE C:\\Users\\Peter\\Family\\peter.jpg',
  '0 @I2@ INDI', '1 NAME Edith /Sample/', '1 OBJE', '2 FILE photos/old/edith.jpg', '1 OBJE', '2 FILE https://example.org/edith.jpg', '2 FORM jpg',
  '0 @I3@ INDI', '1 NAME Clara /Sample/', '1 OBJE', '2 FILE file:///home/peter/album%201/IMG_1.JPG', '1 OBJE', '2 FILE D:\\scans\\img_2.jpg',
  '0 TRLR', ''].join('\n'));
function photoFolder() {
  const dir = path.join(tmpdir('setup'), 'photos');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  put('Peter.jpg', 'peter'); put('old/edith.jpg', 'edith');
  put('album 1/IMG_1.JPG', 'one'); put('album 2/IMG_1.JPG', 'another');   // the folder decides
  put('a/img_2.jpg', 'left'); put('b/img_2.jpg', 'right');                // nothing decides
  put('nobody.jpg', 'nobody');
  return dir;
}
const localOf = (db) => Object.fromEntries(Object.values(JSON.parse(treeJson(db).json).people).map((p) => [p.name.given, p.media.map((m) => m.local || null)]));

test('photos find their people by path or name, before the GEDCOM or after it', () => {
  const photos = photoFolder();
  const want = { Peter: ['media/photos/Peter.jpg'], Edith: ['media/photos/old/edith.jpg', null], Clara: ['media/photos/album 1/IMG_1.JPG', null] };
  for (const order of ['photos first', 'photos last']) {
    const db = openDb(path.join(tmpdir('setup'), 'p.fkdb'));
    startEmptyTree(db);
    if (order === 'photos first') importFolder(db, photos, 'media/photos', { kind: 'photos' });
    const ged = importGedcom(db, { name: 'our.ged', bytes: GED });
    const r = order === 'photos last' ? importFolder(db, photos, 'media/photos', { kind: 'photos' }) : ged;
    assert.deepEqual(localOf(db), want, order);
    assert.deepEqual([r.media.named, r.media.here, r.media.unclear], [4, 3, ['D:\\scans\\img_2.jpg']], order);
    assert.equal(mediaNamed(db).missing.length, 1);
    // the same folder again changes nothing
    assert.equal(importFolder(db, photos, 'media/photos', { kind: 'photos' }).media.linked, 0);
    db.close();
  }
});

test('a GEDCOM can be tried first on a new site: --dry-run stores nothing and leaves the empty start', () => {
  const db = openDb(path.join(tmpdir('setup'), 'd.fkdb'));
  startEmptyTree(db);
  const r = importGedcom(db, { name: 'our.ged', bytes: GED, dryRun: true });
  assert.deepEqual([r.dryRun, r.report.people.after], [true, 3]);
  assert.deepEqual(Object.keys(JSON.parse(treeJson(db).json).people), []);
  assert.throws(() => importGedcom(db, { name: 'bad.ged', bytes: Buffer.from('no') , dryRun: true }));
  assert.equal(importGedcom(db, { name: 'our.ged', bytes: GED }).stored.people, 3);
  db.close();
});

test('a dry run of a photo folder leaves no bytes behind', () => {
  const db = openDb(path.join(tmpdir('setup'), 'b.fkdb'));
  startEmptyTree(db);
  assert.equal(importFolder(db, photoFolder(), 'media/photos', { kind: 'photos', dryRun: true }).written.length, 7);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM blobs').get().n, 0);
  db.close();
});

test('the parts of a file name as programs write them', () => {
  assert.deepEqual(namedParts('C:\\Users\\Åse\\p.jpg'), ['C:', 'Users', 'Åse', 'p.jpg']);
  assert.deepEqual(namedParts('file:///home/a%20b/p.jpg'), ['home', 'a b', 'p.jpg']);
  assert.equal(namedParts('https://example.org/p.jpg'), null);
  assert.equal(namedParts(''), null);
});

// ---------- what is said when something is wrong ----------
test('what is missing before it can start: an old Node, the packages', () => {
  assert.equal(missing(), null);
  assert.match(missing({ version: '20.11.0' }), /needs Node 22\.13 or newer, and this is Node 20\.11\.0/);
  assert.match(missing({ version: '22.4.1' }), /22\.13/);
  assert.match(missing({ exists: () => false }), /npm install/);
});

test('failures say what to do, without a stack trace', async () => {
  const dir = tmpdir('setup');
  const run = (...a) => { const r = spawnSync(process.execPath, [CLI, ...a], { cwd: dir, encoding: 'utf8', timeout: 30000, env: { ...process.env, FAMILYKEEPER_DEBUG: '' } }); return { code: r.status, text: r.stdout + r.stderr }; };
  const quiet = (r, re) => { assert.equal(r.code, 1, r.text); assert.match(r.text, re); assert.doesNotMatch(r.text, /^\s+at /m); };
  const s = await startServer(path.join(dir, 'one.fkdb'));
  try { quiet(run('serve', '--db', path.join(dir, 'two.fkdb'), '--port', new URL(s.base).port), /Port \d+ is in use.*\n.*--port/); } finally { s.stop(); }
  quiet(run('files', 'ls', '--db', path.join(dir, 'none.fkdb')), /No database at .*none\.fkdb[\s\S]*familykeeper serve/);
  quiet(run('import', 'gedcom', path.join(dir, 'gone.ged'), '--db', path.join(dir, 'one.fkdb')), /There is no file .*gone\.ged/);
  fs.writeFileSync(path.join(dir, 'text.fkdb'), 'not a database, but long enough to look like one to nobody');
  quiet(run('status', '--db', path.join(dir, 'text.fkdb')), /is not a familykeeper database/);
  quiet(run('init', '--db', path.join(dir, 'one.fkdb')), /There is a database at .* already/);
  fs.writeFileSync(path.join(dir, 'plain'), 'x');
  assert.match(folderProblem(path.join(dir, 'plain')), /not a folder/);
  assert.equal(folderProblem(path.join(dir, 'made', 'here')), null);
  assert.equal(explain(new TypeError('x is not a function')), null, 'a fault of ours keeps its stack');
});

test('the address from the start counts only when it is one with https', () => {
  assert.equal(siteUrlFromEnv({ SITE_URL: 'https://family.example.org/' }), 'https://family.example.org');
  assert.equal(siteUrlFromEnv({ SITE_URL: 'http://localhost:5175' }), null);
  assert.equal(siteUrlFromEnv({}), null);
});
