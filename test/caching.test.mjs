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
import { exif, exifFromHead } from '../server/exif.mjs';
import sharp from 'sharp';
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

test('a connection is kept longer than a web server in front keeps it, so none is closed as a request comes', async (t) => {
  const { dbFile } = await demoDb('keep-alive');
  const { base, stop } = await startServer(dbFile);
  t.after(stop);
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  const res = await new Promise((ok, fail) => http.get(`${base}/healthz`, { agent }, (r) => { r.resume(); r.on('end', () => ok(r)); }).on('error', fail));
  assert.equal(res.statusCode, 200);
  const seconds = Number(res.headers['keep-alive']?.match(/timeout=(\d+)/)?.[1]);
  assert.ok(seconds > 120, `kept for ${seconds} s; Caddy keeps its side for 120`);
});

test('camera data is read from a photo once and kept by content hash, so a restart reads none again', async () => {
  const { dbFile } = await demoDb('caching-exif');
  const svc = createService(dbFile);
  const photos = svc.catalog.list();
  assert.ok(photos.length, 'the demo has photos');
  let reads = 0, whole = 0;
  for (const p of photos) { const { bytes, head } = p; p.head = (n) => { reads++; return head(n); }; p.bytes = () => { whole++; return bytes(); }; }
  for (const p of photos) svc.catalog.exifOf(p);
  assert.equal(reads, photos.length);
  assert.equal(whole, 0, 'only the start of each photo is read');
  await new Promise((r) => setImmediate(r));   // written once the batch is done
  const row = svc.db.raw.prepare("SELECT data FROM materialized WHERE key = 'exif'").get();
  assert.ok(row, 'kept in the database');
  assert.equal(Object.keys(JSON.parse(row.data)).length, new Set(photos.map((p) => svc.vfs.meta(p.local).sha256)).size);

  // a new service (a restart) reads none of them again
  const again = createService(dbFile);
  let reads2 = 0;
  for (const p of again.catalog.list()) { p.head = p.bytes = () => { reads2++; return null; }; again.catalog.exifOf(p); }
  assert.equal(reads2, 0);
});

test('camera data from the start of a file is the same as from the whole, or says it needs more', async () => {
  const jpg = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#a63' } })
    .withExif({ IFD0: { Make: 'Canon', Model: 'M'.repeat(200) }, IFD2: { DateTimeOriginal: '1999:02:03 10:11:12' } }).jpeg().toBuffer();
  const whole = exif(jpg);
  assert.equal(whole.make, 'Canon');
  assert.equal(whole.taken, '1999-02-03 10:11:12');
  for (let n = 2; n <= jpg.length; n += 7) {
    const r = exifFromHead(jpg.subarray(0, n));
    if (r !== undefined) assert.deepEqual(r, whole, `from ${n} bytes`);
  }
  assert.deepEqual(exifFromHead(jpg), whole);
  assert.equal(exifFromHead(Buffer.from('not a jpeg')), null);
});

test('the overlay and the dating list read tags, dates and AI runs once, not once a photo', async () => {
  const { dbFile } = await demoDb('caching-rows');
  const svc = createService(dbFile);
  assert.ok(svc.catalog.list().length > 20);
  let queries = 0;
  for (const k of ['tagsFor', 'dateFor', 'latestRun', 'allTags', 'allDates', 'latestRuns']) { const f = svc.db[k]; svc.db[k] = (...a) => { queries++; return f(...a); }; }
  const overlay = svc.overlay(), list = svc.photoList();
  assert.ok(queries <= 6, `${queries} queries`);
  // the same dates as a photo on its own page
  svc.invalidate();
  for (const p of list) assert.deepEqual(svc.photoDetail(p.key).dating.estimate, p.estimate);
  assert.equal(Object.keys(overlay.dates).length, list.length);
});

test('a long API answer is compressed as the browser accepts, a short one is sent as it is', async (t) => {
  const { dbFile } = await demoDb('caching-api');
  const s = await startServer(dbFile);
  t.after(() => s.stop());
  const Cookie = await signIn(s.base, adminCode);
  const url = `${s.base}/api/admin/photos`;
  const plain = await get(url, { Cookie });
  assert.equal(plain.headers['content-encoding'], undefined);
  const br = await get(url, { Cookie, 'Accept-Encoding': 'gzip, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.ok(br.body.length < plain.body.length / 4, `${br.body.length} of ${plain.body.length} bytes`);
  assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(br.body).toString('utf8')), JSON.parse(plain.body.toString('utf8')));
  const gz = await get(url, { Cookie, 'Accept-Encoding': 'gzip' });
  assert.deepEqual(zlib.gunzipSync(gz.body), plain.body);
  assert.equal((await get(`${s.base}/api/me`, { Cookie, 'Accept-Encoding': 'br' })).headers['content-encoding'], undefined);
});
