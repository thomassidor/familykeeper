// What people say to each other on the site: answers, questions, suggestions and "For you"
// (core/notices.mjs, core/suggestions.mjs, server/talk-api.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { notify, mailNotice } from '../core/notices.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

test('answers, questions and suggestions reach the one they are for', async (t) => {
  const file = path.join(tmpdir('talk'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  const code = {}, id = {};
  for (const [name, role] of [['Vera', 'viewer'], ['Carl', 'contributor'], ['Ada', 'admin'], ['Gone', 'viewer']]) { const u = await auth.addUser({ name, role }); code[name] = u.code; id[name] = u.id ?? u.user?.id; }
  for (const u of auth.listUsers()) id[u.name] = u.id;
  auth.setDisabled(id.Gone, true);
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const cookie = {};
  for (const n of ['Vera', 'Carl', 'Ada']) cookie[n] = await signIn(s.base, code[n]);
  const call = async (as, method, p, body) => {
    const r = await fetch(`${s.base}/api/${p}`, { method, headers: { Cookie: cookie[as], 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const mine = async (as) => (await call(as, 'GET', 'notices')).body.items.map((x) => [x.kind, x.from, x.about, x.text]);
  const tree = await (await fetch(`${s.base}/data/tree.json`, { headers: { Cookie: cookie.Ada } })).json();
  const photo = tree.people.I1.media.find((m) => m.local && (!m.kind || m.kind === 'photo')).id;

  // an answer is told to the one it answers; an answer to an answer stays in the same thread
  const first = (await call('Vera', 'POST', 'memories', { person: 'I1', body: 'He sang.' })).body.item;
  const second = (await call('Carl', 'POST', 'memories', { person: 'I1', body: 'What did he sing?', replyTo: first.id })).body.item;
  assert.equal(second.replyTo, first.id);
  assert.equal((await call('Vera', 'POST', 'memories', { person: 'I1', body: 'Hymns.', replyTo: second.id })).body.item.replyTo, first.id);
  assert.deepEqual(await mine('Vera'), [['reply', 'Carl', 'person', 'What did he sing?']]);
  assert.deepEqual(await mine('Carl'), [['reply', 'Vera', 'person', 'Hymns.']]);
  assert.equal((await call('Vera', 'POST', 'memories', { person: 'I1', body: 'x', replyTo: 9999 })).status, 404);

  // seen
  assert.equal((await call('Vera', 'GET', 'inbox')).body.forYou, 1);
  await call('Vera', 'POST', 'notices');
  assert.equal((await call('Vera', 'GET', 'inbox')).body.forYou, 0);
  assert.equal((await call('Carl', 'GET', 'inbox')).body.forYou, 1, 'only your own are seen');

  // a question: who can be asked, once until it is seen; the answer is told to who asked
  assert.deepEqual((await call('Carl', 'GET', 'ask')).body.people.map((p) => p.name).sort(), ['Ada', 'Vera']);
  assert.equal((await call('Carl', 'POST', 'ask', { to: id.Gone, photo, text: 'Who?' })).status, 404);
  assert.equal((await call('Carl', 'POST', 'ask', { to: id.Carl, photo, text: 'Who?' })).status, 400);
  assert.equal((await call('Carl', 'POST', 'ask', { to: id.Vera, photo: 'nope', text: 'Who?' })).status, 404);
  assert.equal((await call('Carl', 'POST', 'ask', { to: id.Vera, photo, text: 'Who is this?' })).status, 200);
  assert.equal((await call('Carl', 'POST', 'ask', { to: id.Vera, photo, text: 'Who is this?' })).status, 409);
  assert.deepEqual((await mine('Vera'))[0], ['ask', 'Carl', 'photo', 'Who is this?']);
  await call('Vera', 'POST', 'memories', { photo, body: 'My uncle.' });
  assert.deepEqual((await mine('Carl'))[0], ['reply', 'Vera', 'photo', 'My uncle.']);

  // everybody who wrote about a photo hears of the next comment
  await call('Ada', 'POST', 'memories', { photo, body: 'In the garden.' });
  assert.deepEqual((await mine('Vera'))[0], ['comment', 'Ada', 'photo', 'In the garden.']);
  assert.equal((await mine('Ada')).length, 0);

  // a comment that is removed is not kept in what others were told
  const slip = (await call('Ada', 'POST', 'memories', { photo, body: 'Not for here.' })).body.item;
  assert.equal((await mine('Vera'))[0][3], 'Not for here.');
  await call('Ada', 'DELETE', `memories/${slip.id}`);
  assert.equal((await mine('Vera'))[0][3], 'In the garden.');

  // a suggestion waits for a contributor, and its answer goes back
  assert.equal((await call('Vera', 'POST', 'suggestions', { person: 'I1', body: '  ' })).status, 400);
  assert.equal((await call('Vera', 'POST', 'suggestions', { person: 'NOPE', body: 'x' })).status, 404);
  assert.equal((await call('Vera', 'POST', 'suggestions', { person: 'I1', body: 'Born in May.' })).status, 200);
  assert.equal((await call('Vera', 'GET', 'suggestions')).status, 403);
  const [sug] = (await call('Carl', 'GET', 'suggestions')).body.items;
  assert.deepEqual([sug.author, sug.subject, sug.body], ['Vera', 'I1', 'Born in May.']);
  assert.ok((await call('Carl', 'GET', 'inbox')).body.waiting >= 1);
  assert.equal((await call('Vera', 'PATCH', `suggestions/${sug.id}`, { status: 'done' })).status, 403);
  assert.equal((await call('Carl', 'PATCH', `suggestions/${sug.id}`, { status: 'maybe' })).status, 400);
  assert.equal((await call('Carl', 'PATCH', `suggestions/${sug.id}`, { status: 'done', answer: 'Thanks!' })).status, 200);
  assert.equal((await call('Ada', 'PATCH', `suggestions/${sug.id}`, { status: 'done' })).status, 409);
  assert.deepEqual((await mine('Vera'))[0], ['answer', 'Carl', 'person', 'Thanks!']);
  assert.deepEqual((await call('Carl', 'GET', 'suggestions')).body.items, []);

  // the e-mails are a choice, and need an address
  assert.equal((await call('Vera', 'PUT', 'me/account', { notify: true })).status, 400);
  assert.equal((await call('Vera', 'PUT', 'me/account', { email: 'vera@example.org', notify: true })).body.notify, true);
});

test('a notice is e-mailed only to someone who asked for it, with the link', async () => {
  const db = openDb(path.join(tmpdir('talk-mail'), 'n.fkdb'));
  try {
    const { createAuth } = await import('../server/auth.mjs');
    const auth = createAuth(db);
    await auth.addUser({ name: 'Vera', role: 'viewer' });
    const vera = auth.listUsers()[0].id, sent = [];
    const send = async (m) => { sent.push(m); };
    const make = () => notify(db, vera, { kind: 'ask', from: { actor: 'user:99', name: 'Carl' }, subjectKind: 'photo', subject: 'media/a b.jpg', label: 'The pier', text: 'Who is this?' });
    db.setSetting('mail.host', 'mail.example.org'); db.setSetting('mail.from', 'tree@example.org'); db.setSetting('site.url', 'https://tree.example.org/');
    assert.equal(await mailNotice(db, make(), send), false);
    auth.setMail(vera, { email: 'vera@example.org', notify: true });
    assert.equal(await mailNotice(db, make(), send), true);
    assert.equal(sent[0].to, 'vera@example.org');
    assert.equal(sent[0].subject, 'Carl asks you about The pier');
    assert.ok(sent[0].text.includes('https://tree.example.org/#/photo/media%2Fa%20b.jpg'));
    assert.equal(notify(db, vera, { kind: 'reply', from: { actor: `user:${vera}` }, subjectKind: 'photo', subject: 'x' }), null, 'not about yourself');
  } finally { db.close(); }
});
