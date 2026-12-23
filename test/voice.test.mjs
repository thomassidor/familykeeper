// A memory told by voice: the recording comes in as bytes, plays for those signed in, and goes with the memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

test('a recording: sent, played, given words, removed and put back', async (t) => {
  const file = path.join(tmpdir('voice'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const auth = (await import('../server/auth.mjs')).createAuth(db);
  const codes = [];
  for (const [name, role] of [['Ada', 'admin'], ['Vera', 'viewer'], ['Carl', 'viewer']]) codes.push((await auth.addUser({ name, role })).code);
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const [ada, vera, carl] = [await signIn(s.base, codes[0]), await signIn(s.base, codes[1]), await signIn(s.base, codes[2])];
  const call = async (cookie, method, p, body) => { const r = await fetch(`${s.base}/api/memories${p}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
  const send = async (cookie, query, bytes, type = 'audio/webm;codecs=opus') => { const r = await fetch(`${s.base}/api/memories/voice?${query}`, { method: 'PUT', headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': type }, body: bytes }); return [r.status, await r.json()]; };
  const play = async (cookie, audio) => { const r = await fetch(`${s.base}/data/${audio}`, { headers: cookie ? { Cookie: cookie } : {} }); return [r.status, r.headers.get('content-type'), Buffer.from(await r.arrayBuffer())]; };
  const sound = Buffer.from('made-up sound '.repeat(50));

  assert.equal((await send(null, 'person=I1', sound))[0], 401);
  assert.equal((await send(vera, 'person=nobody', sound))[0], 404);
  assert.equal((await send(vera, 'person=I1', sound, 'text/html'))[0], 415);
  assert.equal((await send(vera, 'person=I1', Buffer.alloc(0)))[0], 400);
  const [status, { item }] = await send(vera, 'person=I1&seconds=61.4', sound);
  assert.equal(status, 200);
  assert.deepEqual([item.author, item.body, item.seconds, item.mine], ['Vera', '', 61, true]);
  assert.match(item.audio, /^media\/voice\/\d{4}-[0-9a-f]{24}\.webm$/);
  const [ok, type, bytes] = await play(carl, item.audio);
  assert.ok(ok === 200 && type === 'video/webm' && bytes.equals(sound));
  assert.equal((await play(null, item.audio))[0], 401);

  // the first words are no edit; the next are, and they may be taken out again since the recording stands
  assert.equal((await call(vera, 'PATCH', `/${item.id}`, { body: 'About the workshop.' }))[1].item.edited, null);
  const [again, changed] = await call(vera, 'PATCH', `/${item.id}`, { body: '' });
  assert.ok(again === 200 && changed.item.edited);
  assert.equal((await call(vera, 'POST', '', { person: 'I1', body: ' ' }))[0], 400, 'a written one still needs words');

  // removed: not played for the others; put back: played again
  assert.equal((await call(vera, 'DELETE', `/${item.id}`))[0], 200);
  assert.equal((await play(carl, item.audio))[0], 404);
  const rows = openDb(file);
  const del = rows.raw.prepare("SELECT id FROM audit_log WHERE action = 'memory.delete' ORDER BY id DESC").get().id;
  rows.close();
  assert.equal((await fetch(`${s.base}/api/revert/${del}`, { method: 'POST', headers: { Cookie: ada } })).status, 200);
  assert.equal((await play(carl, item.audio))[0], 200);
});
