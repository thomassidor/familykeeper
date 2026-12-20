// How two people are related (site/js/relationship.js), on the demo family, and linking a user to
// their person (/api/me/person, Admin → Users).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

test('relationship words', async () => {
  const { bloodWord } = await import('../site/js/relationship.js');
  const M = { sex: 'M' }, F = { sex: 'F' };
  assert.equal(bloodWord(0, 1, F), 'daughter');
  assert.equal(bloodWord(3, 0, M), 'great-grandfather');
  assert.equal(bloodWord(5, 0, M), '3× great-grandfather');
  assert.equal(bloodWord(1, 1, M, true), 'half-brother');
  assert.equal(bloodWord(1, 3, F), 'great-niece');
  assert.equal(bloodWord(3, 1, M), 'great-uncle');
  assert.equal(bloodWord(2, 2, F), 'first cousin');
  assert.equal(bloodWord(3, 4, M), 'second cousin once removed');
  assert.equal(bloodWord(2, 5, M), 'first cousin three times removed');
});

test('relationships in the demo family', async () => {
  const file = path.join(tmpdir('relationship'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const text = treeJson(db).json;
  db.close();
  // the site's data module, fed the demo tree instead of fetching it
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(text) : new Response('{}'));
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const { relationship, toYou, describe } = await import('../site/js/relationship.js');
    const say = (a, b) => toYou(relationship(a, b));
    assert.equal(say('I1', 'I8'), 'Your daughter');
    assert.equal(say('I8', 'I1'), 'Your father');
    assert.equal(say('I8', 'I7'), 'Your brother');
    assert.equal(say('I1', 'I2'), 'Your wife');
    assert.equal(say('I8', 'I8'), 'This is you');
    assert.deepEqual(relationship('I8', 'I7').path, ['I8', 'I1', 'I7']);
    assert.match(describe(relationship('I1', 'I8'), 'Thomas', 'Alice'), /^Alice is Thomas’s daughter\.$/);
    assert.equal(say('I8', 'I29'), 'Your great-nephew');
    assert.equal(say('I8', 'I23'), 'Wife of your nephew');
  } finally { globalThis.fetch = realFetch; }
});

test('relationships in Danish, built from the path', async () => {
  const file = path.join(tmpdir('relationship-da'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const text = treeJson(db).json;
  db.close();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(text) : new Response('{}'));
  const { setLanguage } = await import('../site/js/i18n.js');
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    await setLanguage('da');
    const { relationship, toYou, describe, yourSentence, stepOf } = await import('../site/js/relationship.js');
    const say = (a, b) => toYou(relationship(a, b));
    assert.equal(say('I1', 'I8'), 'Din datter');
    assert.equal(say('I8', 'I1'), 'Din far');
    assert.equal(say('I1', 'I2'), 'Din kone');
    assert.equal(say('I8', 'I8'), 'Det er dig');
    // the side counts: father's father, mother's father; the father's and the mother's brother
    assert.equal(say('I29', 'I7'), 'Din farfar');
    assert.equal(say('I29', 'I15'), 'Din morfar');
    assert.equal(say('I29', 'I26'), 'Din farbror');
    assert.equal(say('I29', 'I24'), 'Din morbror');
    assert.equal(say('I29', 'I1'), 'Din oldefar');
    assert.equal(say('I51', 'I1'), 'Din tip-tipoldefar');
    assert.equal(say('I29', 'I51'), 'Dit barnebarn');                  // neuter: dit
    assert.equal(say('I29', 'I34'), 'Din fætter');
    assert.equal(say('I29', 'I33'), 'Din kusine');
    assert.equal(say('I8', 'I29'), 'Din grandnevø');
    // across generations, said through the relative between
    assert.equal(say('I51', 'I42'), 'Din fars fætter');
    assert.equal(say('I29', 'I48'), 'Din kusines søn');
    assert.equal(say('I51', 'I48'), 'Din fars fætter i 2. led');
    assert.equal(say('I29', 'cousins-site:C4'), 'Din mors halvbror');
    // by marriage
    assert.equal(say('I29', 'I50'), 'Din svigerdatter');
    assert.equal(say('I8', 'I12'), 'Din svigerinde');
    assert.equal(say('I8', 'I23'), 'Din nevøs kone');
    // sentences: a name's genitive, and from your side
    assert.equal(describe(relationship('I1', 'I8'), 'Thomas', 'Alice'), "Alice er Thomas' datter.");
    assert.equal(describe(relationship('I29', 'I15'), 'James', 'Olof'), "Olof er James' morfar.");
    assert.equal(yourSentence(relationship('I8', 'I23'), 'Sigrid'), 'Sigrid er din nevøs kone.');
    assert.equal(stepOf('I8', 'I1', 'Alice'), 'Alices far');
  } finally {
    await setLanguage('en');
    globalThis.fetch = realFetch;
  }
});

test('"This is me": a user claims a person, an admin confirms it', async (t) => {
  const file = path.join(tmpdir('me-person'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  auth.setCode('viewer', 'viewer-code-1');
  const { user: vu, code: vera } = auth.addUser({ name: 'Vera', role: 'viewer' });
  const { code: ann } = auth.addUser({ name: 'Ann', role: 'admin' });
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const [shared, v, a] = [await signIn(s.base, 'viewer-code-1'), await signIn(s.base, vera), await signIn(s.base, ann)];
  const call = async (p, cookie, method = 'GET', body) => {
    const r = await fetch(`${s.base}${p}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await call('/api/me/person', shared, 'POST', { person: 'I8' })).status, 400, 'a shared code is not one person');
  assert.equal((await call('/api/me/person', v, 'POST', { person: 'NOPE' })).status, 404);
  let r = await call('/api/me/person', v, 'POST', { person: 'I8' });
  assert.deepEqual(r.body, { person: null, claim: 'I8' });
  assert.deepEqual([(await call('/api/me', v)).body.person, (await call('/api/me', v)).body.claim], [null, 'I8']);
  // the admin sees the claim and confirms it
  const users = (await call('/api/admin/users', a)).body.users;
  assert.equal(users.find((u) => u.id === vu.id).claim, 'I8');
  r = await call(`/api/admin/users/${vu.id}`, a, 'PATCH', { person: 'I8' });
  assert.deepEqual([r.body.user.person, r.body.user.claim], ['I8', null]);
  assert.equal((await call('/api/me', v)).body.person, 'I8');
  // an admin's own choice holds at once; unlinking
  assert.deepEqual((await call('/api/me/person', a, 'POST', { person: 'I1' })).body, { person: 'I1', claim: null });
  assert.equal((await call('/api/me/person', v, 'DELETE')).status, 200);
  assert.equal((await call('/api/me', v)).body.person, null);
  // a claim can be turned down
  await call('/api/me/person', v, 'POST', { person: 'I7' });
  await call(`/api/admin/users/${vu.id}/claim/reject`, a, 'POST', {});
  assert.equal((await call('/api/me', v)).body.claim, null);
  const db2 = openDb(file);
  const acts = db2.raw.prepare("SELECT action FROM audit_log WHERE action LIKE 'user.%' ORDER BY id").all().map((x) => x.action);
  db2.close();
  assert.deepEqual(acts.filter((x) => x !== 'user.add'), ['user.claim', 'user.person', 'user.person', 'user.person', 'user.claim', 'user.claim.reject']);
});
