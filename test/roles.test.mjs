// Roles in the great events of their time: who sees which, what starts hidden, and Claude's suggestions.
// The demo family; nothing is fetched and no model is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import * as R from '../core/roles.mjs';
import { revert } from '../core/revert.mjs';
import { shownDetail } from '../core/merge-people.mjs';
import { inbox } from '../core/inbox.mjs';
import { rolesToReview } from '../server/roles-api.mjs';
import { livedThen } from '../site/js/views/events.js';
import { untranslated } from '../core/research/translate.mjs';
import { callTool } from '../core/research/tools.mjs';
import { checkSuggested, roleMaterial } from '../core/research/role-material.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

function demo(name) {
  const file = path.join(tmpdir(name), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  return { file, db, tr: JSON.parse(treeJson(db).json) };
}
const role = (x = {}) => ({ event: 'ww2', role: 'soldier', what: 'Drove a lorry', date: '1943', place: 'Bristol', basis: 'told', sources: [], ...x });

test('a role: what it needs, who sees it, and what the log says', () => {
  const { db, tr } = demo('roles');
  const add = (person, x, o = {}) => R.addRole(db, tr, person, role(x), { actor: 'user:2', ...o });
  for (const [x, re] of [[{ event: 'no-such' }, /Choose an event/], [{ role: 'hero' }, /what they were/], [{ basis: 'record' }, /needs its source/], [{ basis: 'maybe' }, /record or the family/],
    [{ role: 'other', what: '' }, /what they did/], [{ sources: [{ url: 'javascript:alert(1)' }] }, /not a web address/]]) assert.throws(() => add('I28', x), re);
  assert.throws(() => add('I999', {}), /No such person/);

  const open = add('I28', {});
  const hard = add('I28', { role: 'convicted' }), living = add('I39', {});
  assert.deepEqual([open.hidden, hard.hidden, living.hidden], [false, true, true]);
  assert.equal(add('I28', { role: 'camp', hidden: false }).hidden, true, 'a contributor cannot show it');
  assert.equal(add('I28', { role: 'camp', hidden: false }, { admin: true }).hidden, false, 'an admin can');
  assert.ok(R.rolesFor(db).every((r) => !r.hidden));
  assert.ok(R.rolesFor(db, { admin: true }).some((r) => r.id === hard.id));
  assert.throws(() => R.changeRole(db, tr, hard.id, role(), { actor: 'user:2' }), /no such role/);
  assert.equal(R.changeRole(db, tr, open.id, role({ role: 'collaboration' }), { actor: 'user:2' }).hidden, true, 'made into a hard one, it hides');

  assert.deepEqual(['1943–1945', 'fra 1943 til 1945', '9 April 1940'].map((d) => { const x = R.roleDate(d); return [x.year, x.to || null]; }), [[1943, 1945], [1943, 1945], [1940, null]]);
  assert.throws(() => add('I28', { date: '1945-1943' }), /ends before it begins/);

  const log = db.raw.prepare("SELECT detail FROM audit_log WHERE action = 'role.add'").all().map((r) => JSON.stringify(shownDetail({ action: 'role.add', detail: JSON.parse(r.detail) })));
  assert.ok(log.length >= 4);
  assert.ok(!log.some((d) => /convicted/.test(d)), 'the log does not say what a hidden role is');
  assert.ok(!treeJson(db).json.includes('Drove a lorry'), 'roles are not in the tree everybody gets');
  db.close();
});

test('somebody merged into another keeps their role, and a pack taken away keeps the event', () => {
  const { db, tr } = demo('roles-merged');
  R.addRole(db, tr, 'I28', role(), { actor: 'user:1' });
  const { I28, ...people } = tr.people;
  assert.equal(I28.id, 'I28');
  assert.equal(R.rolesFor(db, { tree: { people, merged: { I28: 'I29' } } })[0].person, 'I29');
  assert.deepEqual(R.rolesFor(db, { tree: { people, merged: {} } }), []);
  db.setSetting('site.historyPacks', '[]');
  assert.deepEqual(R.roleEvents(db).map((e) => e.id), ['ww2']);
  db.close();
});

test('who lived then: by their dates, without those who have a role', () => {
  const p = (id, born, died) => ({ id, name: { full: id }, birth: { date: { year: born } }, ...(died ? { death: { date: { year: died } } } : {}) });
  const people = [p('A', 1900, 1938), p('B', 1920, 1990), p('C', 1946, 2000), p('D', 1830), p('E', 1930, 1980), { id: 'F', name: {} }];
  assert.deepEqual(livedThen(people, { from: 1939, to: 1945 }, new Set(['E'])).map((x) => [x.p.id, x.age]), [['B', 19]]);
});

test('two roles of a kind in an event: each from a finding of its own, about something else', () => {
  const { db } = demo('roles-two');
  const finding = (id, description) => ({ id, title: 'In the war', description, confidence: 'confirmed', sources: [{ title: 'A list' }] });
  const X = { id: 'X', name: { full: 'Ann Example' }, birth: { date: { year: 1900 } }, death: { date: { year: 1970 } },
    research: { findings: [finding('f1', 'She carried letters for the resistance.'), finding('f2', 'She joined the militia in the last winter.'), finding('f3', 'She carried letters, says a book.')] } };
  const tr = { people: { X } };
  const letters = { person_id: 'X', event: 'ww2', role: 'resistance', what: 'Carried letters', basis: 'record', finding: 'f1', quote: 'She carried letters' };
  const militia = { ...letters, what: 'Joined the militia', finding: 'f2', quote: 'She joined the militia' };
  const add = (v, more = {}) => R.addRole(db, tr, 'X', { ...v, sources: v.finding ? [{ finding: v.finding }] : [] }, { actor: 'user:1', suggested: true, ...more });
  assert.equal(checkSuggested(db, tr, letters), null);
  const first = add(letters);
  assert.match(checkSuggested(db, tr, { ...letters, what: 'Was a courier' }), /there already/, 'the same finding');
  assert.match(checkSuggested(db, tr, { ...letters, finding: 'f3', what: 'carried  letters' }), /there already/, 'the same thing from another finding');
  assert.equal(checkSuggested(db, tr, militia), null);
  assert.match(roleMaterial(db, tr).text, /- a role already: ww2, resistance, Carried letters/);
  R.decideRole(db, tr, first.id, { yes: false, actor: 'user:1', admin: true });
  assert.match(checkSuggested(db, tr, militia), /answered with no/, 'a no counts for that kind of role');
  db.raw.prepare('DELETE FROM person_roles').run();
  add({ ...letters, finding: null, basis: 'told' }, { suggested: false });
  assert.match(checkSuggested(db, tr, militia), /there already/, 'beside one typed by hand nobody can tell');
  db.close();
});

test('Claude suggests from what is written, and a no is remembered', async () => {
  const { db, tr } = demo('roles-claude');
  const text = (await callTool(db, 'role_material', {})).text;
  assert.match(text, /- ww2: Second World War, 1939 to 1945/);
  assert.match(text, /### I21: William Hartwell/);
  assert.ok(!text.includes('### I39:'), 'nobody who may be living');
  const one = { person_id: 'I21', event: 'ww2', role: 'killed', what: 'Fire warden', basis: 'told', quote: 'killed on duty on the first night of the raids' };
  const r = await callTool(db, 'propose_roles', { roles: [one, { ...one, quote: 'He was a hero of the war' }, { ...one, role: 'helper', basis: 'record' }, { ...one, person_id: 'I39' }] });
  assert.match(r.text, /^1 role\(s\) wait/);
  assert.match(r.text, /2 \(I21\): the quote is not in/);
  assert.match(r.text, /3 \(I21\): nothing with a source/);
  assert.match(r.text, /4 \(I39\): I39 may be living/);
  assert.deepEqual(R.rolesFor(db, { admin: true }), [], 'nothing is shown before a yes');
  const admin = { role: 'admin', actor: 'user:1' }, reviewer = { role: 'contributor', rights: ['review'], actor: 'user:2' };
  assert.equal(rolesToReview(db, tr, admin).length, 1);
  assert.equal(rolesToReview(db, tr, reviewer).length, 1);
  assert.equal(rolesToReview(db, tr, { ...reviewer, reviewLine: 'I11' }).length, 0, 'only their family line');
  assert.deepEqual(rolesToReview(db, tr, { role: 'contributor', actor: 'user:3' }), []);
  R.decideRole(db, tr, rolesToReview(db, tr, admin)[0].id, { yes: false, actor: 'user:1', admin: true });
  assert.match((await callTool(db, 'propose_roles', { roles: [one] })).text, /answered with no/);
  await callTool(db, 'propose_roles', { roles: [{ ...one, role: 'violence' }] });
  assert.equal(rolesToReview(db, tr, reviewer).length, 0, 'a hard one is for the owner');
  const hard = rolesToReview(db, tr, admin)[0];
  assert.equal(R.decideRole(db, tr, hard.id, { yes: true, show: true, actor: 'user:1', admin: true }).hidden, false);
  assert.throws(() => R.decideRole(db, tr, hard.id, { yes: true, actor: 'user:1', admin: true }), /meanwhile/);
  R.addRole(db, tr, 'I28', role({ role: 'convicted', what: 'Fined for a stolen bicycle' }), { actor: 'user:1' });
  R.addRole(db, tr, 'I28', role({ what: 'Drove a lorry through the night' }), { actor: 'user:1' });
  db.setSetting('site.languages', 'da, en');
  const texts = JSON.stringify(untranslated(db, { kind: 'role' }));
  assert.match(texts, /Drove a lorry/);
  assert.ok(!/bicycle/.test(texts), 'a hidden role is sent to nobody');
  assert.equal(inbox({ admin: true, roles: 2 }).rows[0].href, '#/review/roles');
  db.close();
});

test('on the web: a viewer sees what is shown, a contributor adds, and only an admin sees a hidden one', async () => {
  const { file, db, tr } = demo('roles-web');
  R.addRole(db, tr, 'I21', role(), { actor: 'test', suggested: true });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db), code = {};
  for (const r of ['viewer', 'contributor', 'admin']) code[r] = (await auth.addUser({ name: r, role: r })).code;
  db.close();
  const srv = await startServer(file);
  try {
    const as = {};
    for (const r of ['viewer', 'contributor', 'admin']) as[r] = { cookie: await signIn(srv.base, code[r]) };
    const call = async (who, p, method = 'GET', body = null) => { const r = await fetch(`${srv.base}${p}`, { method, headers: { ...as[who], ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() }; };
    assert.equal((await call('viewer', '/api/roles', 'POST', { person: 'I28', ...role() })).status, 403);
    const made = await call('contributor', '/api/roles', 'POST', { person: 'I28', ...role() });
    assert.equal(made.body.role.dateText, '1943');
    assert.deepEqual((await call('contributor', '/api/roles', 'POST', { person: 'I28', ...role({ role: 'convicted' }) })).body, { waits: true });
    const seen = async (who) => (await call(who, '/api/roles')).body.roles.length;
    assert.deepEqual([await seen('viewer'), await seen('contributor'), await seen('admin')], [1, 1, 2]);
    const hidden = (await call('admin', '/api/roles')).body.roles.find((r) => r.hidden);
    for (const [m, b] of [['PUT', role()], ['DELETE', null]]) assert.equal((await call('contributor', `/api/roles/${hidden.id}`, m, b)).status, 404);
    assert.equal((await call('contributor', '/api/roles/suggested')).status, 403);
    const waits = (await call('admin', '/api/roles/suggested')).body.roles;
    assert.deepEqual((await call('admin', '/api/roles')).body.waiting, { [waits[0].event]: 1 });
    for (const who of ['viewer', 'contributor']) assert.deepEqual((await call(who, '/api/roles')).body.waiting, {}, 'only told to those who may answer');
    assert.equal((await call('admin', `/api/roles/${hidden.id}`, 'PUT', role({ role: 'convicted', hidden: false }))).body.role.hidden, false);
    assert.equal(await seen('viewer'), 2);
    assert.equal((await call('contributor', `/api/roles/${made.body.role.id}`, 'DELETE')).status, 200);
    assert.equal(await seen('viewer'), 1);
  } finally { await srv.stop(); }
});

test('a role that was changed, removed or answered is put back exactly; a hidden one only by an admin, and the log shows no rows', () => {
  const { db, tr } = demo('roles-undo'), last = () => db.raw.prepare("SELECT * FROM audit_log WHERE action LIKE 'role.%' ORDER BY id DESC LIMIT 1").get();
  const row = (id) => { const r = db.raw.prepare('SELECT * FROM person_roles WHERE id = ?').get(id); return r && { ...r, updated_at: null }; };
  const me = { actor: 'user:2', role: 'contributor' }, admin = { actor: 'user:1', role: 'admin' };
  const r = R.addRole(db, tr, 'I1', role({ sources: [{ title: 'A letter', quote: 'he drove' }] }), { actor: 'user:2' }), was = row(r.id);
  R.changeRole(db, tr, r.id, role({ what: 'Cook' }), { actor: 'user:2' });
  revert(db, last().id, me);
  assert.deepEqual(row(r.id), was);
  R.removeRole(db, tr, r.id, { actor: 'user:2' });
  const gone = last();
  assert.equal(shownDetail({ ...gone, detail: JSON.parse(gone.detail) }).detail.before, undefined);
  revert(db, gone.id, me);
  assert.deepEqual(row(r.id), was);
  R.changeRole(db, tr, r.id, role({ what: 'Baker' }), { actor: 'user:2' });
  const early = last().id;
  R.changeRole(db, tr, r.id, role({ what: 'Smith' }), { actor: 'user:2' });
  assert.throws(() => revert(db, early, me), (e) => e.status === 409);
  const s = R.addRole(db, tr, 'I1', role({ role: 'convicted', what: 'Fined' }), { actor: 'research', suggested: true });
  R.decideRole(db, tr, s.id, { yes: false, actor: 'user:1', admin: true });
  assert.throws(() => revert(db, last().id, { ...me, actor: 'user:1' }), (e) => e.status === 403);
  revert(db, last().id, admin);
  assert.equal(R.getRole(db, s.id).state, 'suggested');
  db.close();
});
