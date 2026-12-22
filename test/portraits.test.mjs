// A person's round picture (site/js/data.js primaryPhoto and portraitUrl, `?face=` on the server, media.face in
// a built site): their face where it is marked on a photo and confirmed. The demo family and made-up pictures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { APP_ROOT } from '../core/config.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { createThumbs, faceSquare, FACE_ROOM, THUMB_SIZES } from '../server/thumbs.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const photo = (id, more = {}) => ({ id, kind: 'photo', local: `media/photos/${id}.jpg`, ...more });
const face = (id, person, w, h = w) => ({ id, person, x: 0.1, y: 0.2, w, h });

/** site/js/data.js with this tree and these faces, as on the live server. */
async function site(people, tags = {}, { live = true } = {}) {
  const D = await import('../site/js/data.js');
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).endsWith('site.json') ? {} : { people, families: {} }));
  try { await D.loadTree({ site: null }); } finally { globalThis.fetch = real; }
  D.setLiveThumbs(live);
  D.applyOverlay({ tags });
  return D;
}

test('the photo a person is shown with: their own portrait, else the one with their biggest face', async () => {
  const group = photo('group'), wedding = photo('wedding'), alone = photo('alone');
  const people = {
    A: { id: 'A', media: [group, wedding] }, B: { id: 'B', media: [group, wedding] },
    C: { id: 'C', media: [alone, group] }, E: { id: 'E', media: [group] },
    F: { id: 'F', media: [group, { ...wedding, primary: true }] },
  };
  const D = await site(structuredClone(people), {
    group: [face(1, 'A', 0.05), face(2, 'B', 0.2), face(3, 'C', 0.3), face(6, 'F', 0.3)],
    wedding: [face(4, 'A', 0.1), face(5, null, 0.4), face(7, 'F', 0.1)],
  });
  const shown = (id) => { const p = D.person(id), m = D.primaryPhoto(p); return [m.id, D.portraitUrl(p, m, 'sm')]; };
  assert.deepEqual(shown('A'), ['wedding', 'data/media/photos/wedding.jpg?thumb=sm&face=4&at=100-200-100-100-' + FACE_ROOM]);
  assert.deepEqual(shown('B'), ['group', 'data/media/photos/group.jpg?thumb=sm&face=2&at=100-200-200-200-' + FACE_ROOM]);
  assert.deepEqual(shown('C'), ['alone', 'data/media/photos/alone.jpg?thumb=sm'], 'a photo of only them stays their picture');
  assert.deepEqual(shown('E'), ['group', 'data/media/photos/group.jpg?thumb=sm'], 'no face marked: as before');
  assert.equal(shown('F')[0], 'wedding', "the source's main photo, when their face is marked there");

  // without a server that cuts faces out, everyone keeps the photo they had
  const S = await site(structuredClone(people), { wedding: [face(4, 'A', 0.1)] }, { live: false });
  assert.equal(S.primaryPhoto(S.person('A')).id, 'group');
  assert.equal(S.portraitUrl(S.person('A'), S.person('A').media[1]), 'data/media/photos/wedding.jpg');
});

test('the square around a face is centred on it, with room, and stays inside the photo', () => {
  assert.deepEqual(faceSquare(1000, 500, { x: 0.45, y: 0.4, w: 0.1, h: 0.2 }), { left: 375, top: 125, width: 250, height: 250 });
  assert.deepEqual(faceSquare(1000, 500, { x: 0, y: 0, w: 0.1, h: 0.2 }), { left: 0, top: 0, width: 250, height: 250 });
  assert.deepEqual(faceSquare(1000, 500, { x: 0.9, y: 0.8, w: 0.1, h: 0.2 }), { left: 750, top: 250, width: 250, height: 250 });
  assert.deepEqual(faceSquare(300, 500, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }), { left: 0, top: 100, width: 300, height: 300 });
});

test('a face is cut out of the photo the way it is shown, also when the camera was held sideways', async () => {
  const dir = tmpdir('portraits');
  const v = dbVfs(openDb(path.join(dir, 't.fkdb')));
  // stored lying down (400 x 200), shown standing (200 x 400): the red square is at the top right as shown
  const red = await sharp({ create: { width: 60, height: 60, channels: 3, background: '#f00' } }).png().toBuffer();
  v.write('media/photos/turned.jpg', await sharp({ create: { width: 400, height: 200, channels: 3, background: '#00f' } })
    .composite([{ input: red, left: 0, top: 0 }]).withMetadata({ orientation: 6 }).jpeg().toBuffer());
  const thumbs = createThumbs({ vfs: v, cacheDir: path.join(dir, 'cache') });
  const box = { x: 0.8, y: 0.04, w: 0.1, h: 0.05 };
  const file = await thumbs.get('media/photos/turned.jpg', THUMB_SIZES.sm, box);
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [50, 50], 'square, and not enlarged');
  const mid = (25 * 50 + 25) * info.channels;
  assert.ok(data[mid] > 200 && data[mid + 2] < 60, `red in the middle: ${[...data.subarray(mid, mid + 3)]}`);
  assert.notEqual(await thumbs.get('media/photos/turned.jpg', THUMB_SIZES.sm, { ...box, x: 0.7 }), file, 'a moved box is another picture');
});

test('the server cuts out confirmed faces only, and only of the photo they are on', async (t) => {
  const file = path.join(tmpdir('portraits-serve'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const key = 'media/photos/hartwell-family-1880.jpg', box = { x: 0.323, y: 0.355, w: 0.084, h: 0.132 };
  const yes = db.addTag(key, { person_id: 'I1', ...box, status: 'confirmed' });
  const maybe = db.addTag(key, { person_id: 'I2', ...box, status: 'suggested' });
  const nobody = db.addTag(key, { label: 'a boy', ...box, status: 'confirmed' });
  const { code } = await (await import('../server/auth.mjs')).createAuth(db).addUser({ name: 'Vera', role: 'viewer' });
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const Cookie = await signIn(s.base, code);
  const get = async (rel, face) => {
    const r = await fetch(`${s.base}/data/${rel}?thumb=sm${face ? `&face=${face}` : ''}`, { headers: { Cookie } });
    assert.equal(r.status, 200);
    const { width, height } = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
    return { square: width === height, etag: r.headers.get('etag') };
  };
  const whole = await get(key);
  assert.equal(whole.square, false);
  const cut = await get(key, yes);
  assert.equal(cut.square, true);
  assert.notEqual(cut.etag, whole.etag);
  for (const id of [maybe, nobody, 99999, 'x']) assert.deepEqual(await get(key, id), whole, `face=${id} is the whole photo`);
  const other = 'media/photos/varga-wedding-1872.jpg';
  assert.deepEqual(await get(other, yes), await get(other), 'a face of another photo');
  assert.equal((await fetch(`${s.base}/data/${key}?thumb=sm&face=${yes}`)).status, 401);
});

test('a built site has the faces as files, a public one only of people who are not living', () => {
  const dir = tmpdir('portraits-build');
  const db = openDb(path.join(dir, 'family.fkdb'));
  loadDemo(db);
  const box = { x: 0.323, y: 0.355, w: 0.084, h: 0.132 };
  db.addTag('media/photos/hartwell-family-1880.jpg', { person_id: 'I1', ...box, status: 'confirmed' });
  db.addTag('media/photos/hartwell-family-1880.jpg', { person_id: 'I2', ...box, status: 'suggested' });
  const living = 'media/photos/portraits/maya-hartwell-2020.jpg';
  db.addTag(living, { person_id: 'I51', x: 0.29, y: 0.071, w: 0.418, h: 0.426, status: 'confirmed' });
  db.close();
  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'family.fkdb', dist: 'out' }));
  const build = (...args) => {
    const r = spawnSync(process.execPath, [path.join(APP_ROOT, 'bin/familykeeper.mjs'), 'build', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const { people } = JSON.parse(fs.readFileSync(path.join(dir, 'out/data/tree.json'), 'utf8'));
    return Object.values(people).flatMap((p) => (p.media || []).filter((m) => m.face).map((m) => {
      assert.ok(fs.existsSync(path.join(dir, 'out/data', m.face.thumb)), m.face.thumb);
      return [p.id, m.local];
    })).sort();
  };
  const dead = ['I1', 'media/photos/hartwell-family-1880.jpg'];
  assert.deepEqual(build(), [dead, ['I51', living]]);
  assert.deepEqual(build('--public'), [dead]);
  assert.ok(!fs.readdirSync(path.join(dir, 'out/data/media/thumbs')).some((f) => /-face[\d.]+-290-71-/.test(f)), 'no file of a living face either');
});
