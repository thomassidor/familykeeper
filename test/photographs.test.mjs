// The photographs among the pictures the research keeps (core/research/photographs.mjs): told from record scans, on the
// site and in the photo catalogue, and the family's word about one. All examples are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { APP_ROOT } from '../core/config.mjs';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { applyChanges } from '../core/imports.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { isPhotograph } from '../core/research/photographs.mjs';
import { callTool } from '../core/research/tools.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

test('a photograph is told from a scan by what is written about it, unless somebody said', () => {
  const yes = [{ description: 'Group photograph of the choir, 1931' }, { description: 'Whole page 12 with the picture of the band' }, { file: 'images/g/1931-photo-left.jpg' },
    { caption: 'Portrait of the miller' }, { kind: 'photo', file: 'a.jpg' }, { description: 'Baptism entry', photograph: true }];
  const no = [{ description: 'Baptism entry no. 4' }, { description: 'Photo of the register page' }, { caption: 'A photograph of the 1881 census form' }, { kind: 'record', caption: 'Photo' },
    { description: 'Portrait of the miller', photograph: false }, { description: 'Notice about the photographer' }, { file: 'images/g/1885-baptism.jpg' }];
  for (const im of yes) assert.equal(isPhotograph(im), true, JSON.stringify(im));
  for (const im of no) assert.equal(isPhotograph(im), false, JSON.stringify(im));
  const f = { title: 'A photograph of the choir is in the archive' };
  assert.equal(isPhotograph({ description: 'The left half' }, f), true, 'what the finding is about');
  assert.equal(isPhotograph({ description: 'The report below it' }, f), false);
});

test('on the site: with the photos, the way back to the finding, and taken off and put back by contributors', async (t) => {
  const file = path.join(tmpdir('photographs'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const vfs = dbVfs(db), doc = vfs.json('research/demo-hartwell.json');
  const [person, f] = Object.entries(doc.people).flatMap(([id, p]) => p.findings.map((x) => [id, x])).find(([, x]) => x.images?.length);
  const local = `research/${f.images[0].file}`;
  const say = (d) => { f.images[0] = { file: f.images[0].file, description: d }; applyChanges(db, [{ path: 'research/demo-hartwell.json', bytes: JSON.stringify(doc) }], { actor: 'cli' }); };
  const found = () => JSON.parse(treeJson(db).json).albums?.research?.albums[0].photos.filter((m) => m.local === local) || [];
  say('Census entry');
  assert.equal(found().length, 0, 'a record stays with its finding');
  say('Photograph of the choir');
  assert.equal(found().length, 1, 'built from the files');
  storeTree(db, { actor: 'cli' });
  assert.equal(JSON.stringify(db.raw.prepare("SELECT value FROM tree_meta WHERE key = 'doc.albums'").get() || '').includes('Photograph of the choir'), false, 'nothing of it is stored with the tree');
  const [m] = found();
  assert.deepEqual([m.id, m.origin, m.caption, m.found], [local, 'research', 'Photograph of the choir', { finding: f.id, person }]);

  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db), code = async (name, role) => (await auth.addUser({ name, role })).code;
  const viewerCode = await code('Test Viewer', 'viewer'), helperCode = await code('Carl', 'contributor');
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const viewer = await signIn(s.base, viewerCode), helper = await signIn(s.base, helperCode);
  const call = (p, cookie, method = 'GET', body = undefined) => fetch(`${s.base}${p}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const at = `/api/media?id=${encodeURIComponent(local)}`;
  const there = async () => Boolean((await (await call('/data/tree.json', viewer)).json()).albums?.research?.albums[0].photos.some((x) => x.local === local));
  assert.equal(await there(), true);
  assert.equal((await call(at, viewer, 'PATCH', { photograph: false })).status, 403);
  assert.equal((await call(at, helper, 'PATCH', { caption: 'Other' })).status, 400, 'its text belongs to the finding');
  assert.equal((await call(at, helper, 'DELETE')).status, 403);
  assert.equal((await call('/api/media?id=research/images/none.jpg', helper, 'PATCH', { photograph: true })).status, 404);
  assert.equal((await call(at, helper, 'PATCH', { photograph: false })).status, 200);
  assert.equal(await there(), false);
  assert.equal((await call(at, helper, 'PATCH', { photograph: true })).status, 200);
  assert.equal(await there(), true);
  // a public build has it with its finding only, under the rules for those
  const dir = tmpdir('photographs-build');
  writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: file, dist: 'dist' }));
  execFileSync(process.execPath, [path.join(APP_ROOT, 'bin/familykeeper.mjs'), 'build', '--public', '--no-thumbs'], { cwd: dir, stdio: 'pipe' });
  assert.equal('research' in (JSON.parse(readFileSync(path.join(dir, 'dist', 'data', 'tree.json'), 'utf8')).albums || {}), false);
  // not in an album: albums are kept with the tree
  const { album } = await (await call('/api/albums', helper, 'POST', { title: 'Our choir' })).json();
  assert.equal((await call(`/api/albums/${album.id}`, helper, 'PATCH', { add: [local] })).status, 404);
});

test('asked by the owner, Claude lists the pictures among the photos, takes some off and puts them back', async () => {
  const db = openDb(path.join(tmpdir('photographs-tool'), 'demo.fkdb'));
  loadDemo(db);
  const vfs = dbVfs(db), doc = vfs.json('research/demo-hartwell.json');
  const [person, f] = Object.entries(doc.people).flatMap(([id, p]) => p.findings.map((x) => [id, x])).find(([, x]) => x.images?.length);
  f.images[0] = { file: f.images[0].file, description: 'A view of the made-up hills', photograph: true };
  applyChanges(db, [{ path: 'research/demo-hartwell.json', bytes: JSON.stringify(doc) }], { actor: 'cli' });
  const local = `research/${f.images[0].file}`, ask = async (x = {}) => (await callTool(db, 'research_photos', x)).text;
  const name = JSON.parse(treeJson(db).json).people[person].name.full, line = (await ask()).split('\n').find((l) => l.includes(local));
  for (const x of ['A view of the made-up hills', name, f.title]) assert.ok(line.includes(x), x);
  assert.match(await ask({ find: 'hills made-up' }), /^1 picture/);
  assert.match(await ask({ off: [local, 'research/images/none.jpg'] }), /^1 taken off the photos, 0 put there\. The others/);
  assert.equal((await ask()).includes(local), false);
  assert.equal(dbVfs(db).json('research/demo-hartwell.json').people[person].findings.find((x) => x.id === f.id).images.length, f.images.length, 'it is still with its finding');
  assert.match(await ask({ on: [local] }), /^0 taken off the photos, 1 put there/);
  assert.ok((await ask()).includes(local));
  db.close();
});
