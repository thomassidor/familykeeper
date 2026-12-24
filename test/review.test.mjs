// Reviewing what the research found (server/review.mjs, site/js/family-line.js): who may, for which family, and
// that an answer is taken only for what is on the reader's own list. On the demo family, with made-up findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { familyLine } from '../site/js/family-line.js';
import { inbox } from '../core/inbox.mjs';
import * as S from '../core/research/store.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

// g1+g2 -> dad, aunt; m1 -> mum; dad+mum -> kid; aunt+uncle -> cousin; uncle's own father u1
const TREE = {
  people: Object.fromEntries(Object.entries({ g1: [[], ['A']], g2: [[], ['A']], dad: [['A'], ['B']], aunt: [['A'], ['C']], m1: [[], ['D']], mum: [['D'], ['B']], kid: [['B'], []], uncle: [['E'], ['C']], u1: [[], ['E']], cousin: [['C'], []] })
    .map(([id, [childOf, spouseIn]]) => [id, { id, childOf, spouseIn }])),
  families: { A: { husband: 'g1', wife: 'g2', children: ['dad', 'aunt'] }, B: { husband: 'dad', wife: 'mum', children: ['kid'] }, C: { husband: 'uncle', wife: 'aunt', children: ['cousin'] }, D: { husband: 'm1', children: ['mum'] }, E: { husband: 'u1', children: ['uncle'] } },
};

test('a family line is the ancestors, all who descend from them and their partners, but not the partners’ own families', () => {
  const line = (id) => [...familyLine(TREE, id)].sort();
  assert.deepEqual(line('dad'), ['aunt', 'cousin', 'dad', 'g1', 'g2', 'kid', 'mum', 'uncle']);
  assert.deepEqual(line('mum'), ['dad', 'kid', 'm1', 'mum']);
  assert.equal(line('kid').length, 9, 'both sides, without the uncle’s father');
  assert.deepEqual([line('nobody'), line(null)], [[], []]);
});

test('what waits counts the review apart from the plan', () => {
  const ids = (x) => inbox(x).rows.map((r) => [r.id, r.n, r.href]);
  assert.deepEqual(ids({ reviews: true, review: 3, research: 9 }), [['review', 3, '#/review']]);
  assert.deepEqual(ids({ admin: true, review: 3, research: 2 }), [['review', 3, '#/review'], ['research', 2, '#/admin/research']]);
});

test('a reviewer sees and answers what is about their family; the rest is not sent and no answer to it is taken', async (t) => {
  const file = path.join(tmpdir('review'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  db.raw.exec('DELETE FROM proposals');
  const tree = JSON.parse(treeJson(db).json), all = Object.keys(tree.people);
  // somebody whose family leaves out somebody else
  const start = all.find((id) => { const n = familyLine(tree, id).size; return n > 2 && n < all.length; }), line = familyLine(tree, start);
  const inside = [...line].find((id) => id !== start), outside = all.find((id) => !line.has(id));
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'A branch', question: 'Who?', status: 'active' });
  S.upsertLead(db, 'a', { id: 'in', title: 'About one of them', state: 'ready', priority: 1, people: [inside] });
  S.upsertLead(db, 'a', { id: 'out', title: 'About another', state: 'ready', priority: 1, people: [outside] });
  const add = (kind, payload) => S.addProposal(db, { kind, title: 'An item', payload });
  const fix = (person, nickname) => add('tree-fix', { person, change: { fields: { nickname } }, confidence: 'confirmed' });
  const fixIn = fix(inside, 'Bo'), fixOut = fix(outside, 'Mo'), ask = add('question', { question: 'What was the shop called?', lead: 'in', only: 'knows' });
  const askOut = add('question', { question: 'Who is on the picture?', lead: 'out', only: 'knows' }), pay = add('question', { question: 'Would you pay for a copy?', lead: 'in', only: 'pays' });
  const plan = add('lead-state', { lead: 'in', state: 'done' });
  S.upsertLead(db, 'a', { id: 'wait', title: 'Order a copy', state: 'needs-human', priority: 1, people: [inside] });
  db.raw.prepare('INSERT INTO research_lines (id, title, pos, data) VALUES (?, ?, 0, ?)').run('one', 'The first line', JSON.stringify({ groups: ['a-'], people: [inside] }));
  const auth = createAuth(db), who = {};
  for (const [name, role] of [['owner', 'admin'], ['kept', 'contributor'], ['free', 'contributor'], ['plain', 'contributor'], ['viewer', 'viewer']]) who[name] = await auth.addUser({ name, role });
  const id = (name) => (who[name].user || who[name]).id;
  auth.setRights(id('kept'), ['review']); auth.setReviewLine(id('kept'), start); auth.setRights(id('free'), ['review']); auth.setRights(id('viewer'), ['review']);
  db.close();

  const srv = await startServer(file);
  t.after(() => srv.stop());
  const cookie = {};
  for (const name of Object.keys(who)) cookie[name] = await signIn(srv.base, who[name].code);
  const call = async (name, method, url, body) => { const r = await fetch(`${srv.base}${url}`, { method, headers: { ...(name ? { Cookie: cookie[name] } : {}), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const ids = async (name, q = '') => (await call(name, 'GET', `/api/review${q}`)).body.proposals.map((p) => p.id).sort((x, y) => x - y);

  assert.equal((await call(null, 'GET', '/api/review')).status, 401);
  for (const name of ['plain', 'viewer']) assert.equal((await call(name, 'GET', '/api/review')).status, 403, name);
  assert.deepEqual(await ids('owner'), [fixIn, fixOut, ask, askOut, pay], 'an admin sees all of it, but not the plan');
  assert.deepEqual(await ids('owner', `?line=${start}`), [fixIn, ask, pay]);
  assert.deepEqual(await ids('free'), [fixIn, fixOut, ask, askOut], 'what takes money is the owner’s');
  assert.deepEqual(await ids('kept'), [fixIn, ask]);
  assert.deepEqual(await ids('kept', `?line=${outside}`), [fixIn, ask], 'the address does not widen it');
  const page = (await call('kept', 'GET', '/api/review')).body;
  assert.deepEqual([page.line.id, page.line.kept, page.leads.map((l) => l.id)], [start, true, ['in']]);
  assert.equal(page.queue.views[fixOut], undefined);
  assert.equal((await call('kept', 'GET', '/api/inbox')).body.waiting >= 2, true);

  for (const x of [fixOut, askOut, pay, plan]) assert.equal((await call('kept', 'POST', `/api/review/proposals/${x}/approve`, { note: 'Yes' })).status, 404, `not theirs: ${x}`);
  const stamp = page.queue.views[fixIn].stamp;
  assert.equal((await call('kept', 'POST', '/api/review/together', { items: [{ id: fixIn, stamp }, { id: fixOut, stamp: 'x' }] })).status, 404, 'one that is not theirs stops the rest');
  for (const [m, url] of [['GET', '/api/admin/research'], ['POST', `/api/admin/research/proposals/${fixIn}/approve`], ['POST', '/api/admin/research/pause'], ['POST', '/api/review/proposals/1/reopen'], ['POST', '/api/review/pause']]) assert.ok([403, 404].includes((await call('kept', m, url, m === 'POST' ? {} : null)).status), url);

  assert.deepEqual((await call('kept', 'POST', '/api/review/together', { items: [{ id: fixIn, stamp }] })).body.done.map((x) => x.id), [fixIn]);
  assert.equal((await call('kept', 'POST', `/api/review/proposals/${ask}/approve`, { note: 'The Blue Door.' })).status, 200);
  assert.deepEqual(await ids('kept'), []);
  const now = openDb(file);
  assert.deepEqual([S.getProposal(now, ask).note, S.getProposal(now, fixIn).decided_by, S.getProposal(now, fixOut).state], ['The Blue Door.', `user:${id('kept')}`, 'open']);
  now.close();

  // what waits for the owner without a question is only for who runs the research
  assert.deepEqual([(await call('owner', 'GET', '/api/review')).body.help.map((l) => l.id), (await call('kept', 'GET', '/api/review')).body.help], [['wait'], []]);
  assert.deepEqual((await call('viewer', 'GET', '/api/research/lines')).body, [{ id: 'one', title: 'The first line', people: [inside], groups: ['a-'] }]);

  // photo dates: those with somebody of the family in them; the AI is not a reviewer's to start
  const photos = async (name, q = '') => (await call(name, 'GET', `/api/admin/photos${q}`)).body, ofLine = (p) => p.people.some((x) => line.has(x.id));
  const every = await photos('owner'), theirs = await photos('kept');
  assert.ok(theirs.length && theirs.length < every.length && theirs.every(ofLine));
  assert.equal((await photos('free')).length, every.length);
  assert.deepEqual((await photos('owner', `?line=${start}`)).map((p) => p.key), theirs.map((p) => p.key));
  assert.deepEqual((await photos('kept', `?line=${outside}`)).map((p) => p.key), theirs.map((p) => p.key));
  const other = every.find((p) => !ofLine(p)), at = (p, x = '') => `/api/admin/photos/${encodeURIComponent(p.key)}${x}`;
  assert.deepEqual([(await call('kept', 'GET', at(theirs[0]))).status, (await call('kept', 'GET', at(other))).status, (await call('plain', 'GET', at(theirs[0]))).status], [200, 404, 403]);
  assert.equal((await call('kept', 'PUT', at(other, '/date'), { year: 1920 })).status, 404);
  assert.equal((await call('kept', 'PUT', at(theirs[0], '/date'), { year: 1920, from: 1918, to: 1922 })).status, 200);
  assert.equal((await call('kept', 'POST', '/api/admin/photo-dates', { action: 'reject', photos: [{ key: other.key }] })).status, 404);
  for (const name of ['kept', 'free']) assert.equal((await call(name, 'POST', at(theirs[0], '/analyze'))).status, 403, name);
  for (const url of ['/api/admin/status', '/api/admin/places', '/api/admin/duplicates', '/api/admin/users']) assert.equal((await call('free', 'GET', url)).status, 403, url);

  // the setting, by an admin; and somebody who runs the research is not kept to a line
  assert.equal((await call('owner', 'PATCH', `/api/admin/users/${id('free')}`, { reviewLine: 'nobody' })).status, 404);
  assert.equal((await call('owner', 'PATCH', `/api/admin/users/${id('free')}`, { reviewLine: start })).body.user.reviewLine, start);
  assert.deepEqual(await ids('free'), []);
  await call('owner', 'PATCH', `/api/admin/users/${id('free')}`, { rights: ['review', 'research'] });
  assert.deepEqual(await ids('free'), [fixOut, askOut, pay]);
});
