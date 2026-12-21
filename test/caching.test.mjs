// How the server keeps traffic down: text compressed, unchanged things answered with 304, the site's
// own files under a versioned address that browsers keep, and camera data read from a photo once.
// The demo family and made-up pictures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { createService } from '../server/service.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';
// personal sign-in codes, made with the test database
let adminCode;

async function demoDb(name) {
  const dir = tmpdir(name);
  const dbFile = path.join(dir, 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  adminCode = (await createAuth(db).addUser({ name: 'Test Admin', role: 'admin' })).code;
  db.close();
  return { dir, dbFile };
}

/** A raw GET (fetch would undo the compression): { status, headers, body }. */
function get(url, headers = {}) {
  return new Promise((ok, no) => {
    http.get(url, { headers }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    }).on('error', no);
  });
}

test('text is compressed as the browser accepts, and an unchanged one is a 304', async (t) => {
  const { dbFile } = await demoDb('caching-compress');
  const s = await startServer(dbFile);
  t.after(() => s.stop());
  const Cookie = await signIn(s.base, adminCode);

  const plain = await get(`${s.base}/data/tree.json`, { Cookie });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  const tree = JSON.parse(plain.body.toString('utf8'));

  const br = await get(`${s.base}/data/tree.json`, { Cookie, 'Accept-Encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.ok(br.body.length < plain.body.length / 3, 'much smaller');
  assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(br.body).toString('utf8')), tree);
  assert.notEqual(br.headers.etag, plain.headers.etag, 'each encoding has its own ETag');
  assert.equal((await get(`${s.base}/data/tree.json`, { Cookie, 'Accept-Encoding': 'br', 'If-None-Match': br.headers.etag })).status, 304);

  const gz = await get(`${s.base}/data/tree.json`, { Cookie, 'Accept-Encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(JSON.parse(zlib.gunzipSync(gz.body).toString('utf8')), tree);
  assert.equal((await get(`${s.base}/data/tree.json`, { Cookie, 'Accept-Encoding': 'br;q=0, gzip' })).headers['content-encoding'], 'gzip');

  // the overlay, asked for on every page load, too
  const ov = await get(`${s.base}/api/overlay`, { Cookie, 'Accept-Encoding': 'gzip' });
  assert.equal(ov.status, 200);
  assert.ok(ov.headers.etag);
  assert.equal((await get(`${s.base}/api/overlay`, { Cookie, 'Accept-Encoding': 'gzip', 'If-None-Match': ov.headers.etag })).status, 304);

  // a range is sent as it is, never compressed
  const part = await get(`${s.base}/data/tree.json`, { Cookie, 'Accept-Encoding': 'br', Range: 'bytes=0-9' });
  assert.equal(part.status, 206);
  assert.equal(part.headers['content-encoding'], undefined);
  assert.equal(part.body.toString('utf8'), plain.body.subarray(0, 10).toString('utf8'));
});

test('index.html points at versioned addresses, which browsers keep; the tree is checked every time', async (t) => {
  const { dbFile } = await demoDb('caching-versioned');
  const s = await startServer(dbFile);
  t.after(() => s.stop());
  const Cookie = await signIn(s.base, adminCode);

  const index = await get(`${s.base}/`, { Cookie });
  assert.equal(index.status, 200);
  assert.match(index.headers['cache-control'], /no-cache/);
  const html = index.body.toString('utf8');
  const app = /src="(\/_v\/[0-9a-f]{12}\/js\/app\.js)"/.exec(html)?.[1];
  assert.ok(app, 'app.js under /_v/<version>/');
  assert.match(html, /href="\/_v\/[0-9a-f]{12}\/css\/styles\.css"/);
  assert.match(html, /href="#\/"/, 'page links are left alone');

  const js = await get(`${s.base}${app}`, { Cookie });
  assert.equal(js.status, 200);
  assert.match(js.headers['cache-control'], /immutable/);
  assert.match(js.headers['content-type'], /javascript/);
  // an import from it resolves under the same version
  const data = await get(`${s.base}${app.replace('app.js', 'data.js')}`, { Cookie });
  assert.equal(data.status, 200);
  assert.match(data.headers['cache-control'], /immutable/);
  // an older version still answers, but is not kept
  const old = await get(`${s.base}/_v/000000000000/js/app.js`, { Cookie });
  assert.equal(old.status, 200);
  assert.doesNotMatch(old.headers['cache-control'], /immutable/);
  // still behind sign-in
  assert.equal((await get(`${s.base}${app}`)).status, 401);

  assert.match((await get(`${s.base}/data/tree.json`, { Cookie })).headers['cache-control'], /no-cache/);
  assert.match((await get(`${s.base}/js/app.js`, { Cookie })).headers['cache-control'], /no-cache/, 'the plain address is checked every time');
});

test('camera data is read from a photo once and kept by content hash, so a restart reads none again', async () => {
  const { dbFile } = await demoDb('caching-exif');
  const svc = createService(dbFile);
  const photos = svc.catalog.list();
  assert.ok(photos.length, 'the demo has photos');
  let reads = 0;
  for (const p of photos) { const bytes = p.bytes; p.bytes = () => { reads++; return bytes(); }; }
  for (const p of photos) svc.catalog.exifOf(p);
  assert.equal(reads, photos.length);
  await new Promise((r) => setImmediate(r));   // written once the batch is done
  const row = svc.db.raw.prepare("SELECT data FROM materialized WHERE key = 'exif'").get();
  assert.ok(row, 'kept in the database');
  assert.equal(Object.keys(JSON.parse(row.data)).length, new Set(photos.map((p) => svc.vfs.meta(p.local).sha256)).size);

  // a new service (a restart) reads none of them again
  const again = createService(dbFile);
  let reads2 = 0;
  for (const p of again.catalog.list()) { const bytes = p.bytes; p.bytes = () => { reads2++; return bytes(); }; again.catalog.exifOf(p); }
  assert.equal(reads2, 0);
});
