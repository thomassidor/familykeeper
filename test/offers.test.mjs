// Photos a viewer sends wait outside the tree until a contributor puts them on it or leaves them out; and contributors
// correct what any photo shows, while only its uploader or an admin takes it away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { startServer, tmpdir } from './helpers.mjs';

test('a viewer sends photos, a contributor decides', async (t) => {
  const file = path.join(tmpdir('offers'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db); storeTree(db);
  const auth = createAuth(db), codes = {};
  for (const [n, role] of [['Vera', 'viewer'], ['Vic', 'viewer'], ['Carl', 'contributor'], ['Ada', 'admin']]) codes[n] = (await auth.addUser({ name: n, role })).code;
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const as = {};
  for (const [n, code] of Object.entries(codes)) as[n] = (await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).headers.get('set-cookie').split(';')[0];
  const call = (who, method, p, body) => fetch(s.base + p, { method, headers: { Cookie: as[who], ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}) }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) });
  const png = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(`photo ${n}`)]);
  const send = (who, q, bytes) => call(who, 'PUT', `/api/offers?${new URLSearchParams(q)}`, bytes);
  const items = async (who) => (await (await call(who, 'GET', '/api/offers')).json()).items;
  const file200 = async (who, p) => (await call(who, 'GET', `/data/${p}`)).status;

  assert.equal((await (await call('Vera', 'GET', '/api/me')).json()).canSend, true);
  assert.equal((await send('Vera', { name: 'x.pdf' }, png(0))).status, 415, 'photos only');
  assert.equal((await send('Vera', { name: 'x.png', people: 'NOPE' }, png(0))).status, 400);
  assert.equal((await send('Vera', { name: 'lake.png', caption: 'By the lake', date: '1931', people: 'I1' }, png(1))).status, 200);
  assert.equal((await send('Vera', { name: 'lake.png' }, png(1))).status, 409, 'the same one twice');
  assert.equal((await send('Vera', { name: 'blurred.png' }, png(2))).status, 200);

  // it is nowhere on the site yet; its sender and those who decide can see it
  const [lake, blurred] = await items('Carl');
  assert.deepEqual([lake.author, lake.caption, lake.date, lake.people], ['Vera', 'By the lake', '1931', ['I1']]);
  assert.deepEqual([await file200('Vera', lake.path), await file200('Vic', lake.path), await file200('Carl', lake.path)], [200, 404, 200]);
  assert.equal((await items('Vera')).length, 2);
  assert.deepEqual(await items('Vic'), []);
  assert.ok(!(await (await call('Vic', 'GET', '/data/tree.json')).text()).includes('lake.png'));
  assert.ok((await (await call('Carl', 'GET', '/api/checks')).json()).inbox.rows.some((r) => r.id === 'offers' && r.n === 2));

  // only a contributor or an admin decides
  assert.equal((await call('Vera', 'POST', `/api/offers/${lake.id}`, { add: true })).status, 403);
  const yes = await call('Carl', 'POST', `/api/offers/${lake.id}`, { add: true, caption: 'By the lake, 1931', date: '1931', people: ['I1', 'I2'] });
  assert.equal(yes.status, 200);
  const { entry } = await yes.json();
  assert.deepEqual([entry.caption, entry.tagged, entry.uploadedBy], ['By the lake, 1931', ['I1', 'I2'], 'Vera'], 'corrected, and in the sender\'s name');
  assert.equal(await file200('Vic', entry.local), 200);
  assert.equal(await file200('Carl', lake.path), 404, 'it waits no more');
  assert.equal((await call('Carl', 'POST', `/api/offers/${lake.id}`, { add: true })).status, 409);
  assert.equal((await call('Ada', 'POST', `/api/offers/${blurred.id}`, { add: false, answer: 'Too blurred' })).status, 200);
  assert.deepEqual([await file200('Vera', blurred.path), await file200('Ada', blurred.path.replace('media/waiting/', 'media/removed/waiting/'))], [404, 200]);
  const told = (await (await call('Vera', 'GET', '/api/notices')).json()).items;
  assert.deepEqual(told.map((x) => [x.kind, x.from, x.text]), [['photo-kept', 'Ada', 'Too blurred'], ['photo-added', 'Carl', null]]);

  // a contributor corrects anybody's photo and undoes that, but does not take it away
  const at = `/api/media?id=${encodeURIComponent(entry.id)}`;
  assert.equal((await call('Vera', 'PATCH', at, { caption: 'Mine' })).status, 403);
  assert.equal((await call('Carl', 'PATCH', at, { caption: 'By the pond', date: '1932' })).status, 200);
  assert.equal((await call('Carl', 'DELETE', at)).status, 403);
  const log = (await (await call('Carl', 'GET', '/api/me/changes')).json()).log.find((x) => x.action === 'media.update');
  assert.equal((await call('Carl', 'POST', `/api/revert/${log.id}`)).status, 200);
  assert.equal((await call('Ada', 'DELETE', at)).status, 200);
});
