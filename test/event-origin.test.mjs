// "About this entry" on the page of a person (core/event-origin.mjs, server/people.mjs): where a life event comes from,
// and taking it away. On the demo family; everything here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree, changeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { setEvents, editableEvents } from '../core/person-events.mjs';
import { setFamilyEvent } from '../core/tree-edit.mjs';
import { entryOf } from '../site/js/life-rows.js';
import { entryIn } from '../site/js/views/tree-checks.js';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

test('an entry says where it comes from, and goes away with a yes', async (t) => {
  const file = path.join(tmpdir('entry'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const tree = () => JSON.parse(treeJson(db).json), first = tree();
  const f = Object.values(first.families).find((x) => x.husband && x.wife && x.events?.some((e) => e.type === 'marriage')), id = f.husband;
  // a job added on the site, and changed again
  changeTree(db, 'user:1', (ed) => setEvents(ed, id, [...editableEvents(ed.person(id)), { type: 'emigration', date: '1890', place: 'Madeupton' }]));
  changeTree(db, 'user:1', (ed) => setEvents(ed, id, editableEvents(ed.person(id)).map((e) => (e.type === 'emigration' && e.place === 'Madeupton' ? { ...e, date: '1891' } : e))));
  changeTree(db, 'user:1', (ed) => setFamilyEvent(ed, f.id, 'divorce', { date: '1899', place: '' }));
  const code = {};
  for (const r of ['viewer', 'contributor']) code[r] = (await createAuth(db).addUser({ name: r, role: r })).code;
  const srv = await startServer(file);
  t.after(() => { srv.stop(); db.close(); });
  const as = {};
  for (const r of ['viewer', 'contributor']) as[r] = await signIn(srv.base, code[r]);
  const call = async (q, { method = 'GET', who = 'contributor', person = id } = {}) => { const r = await fetch(`${srv.base}/api/people/${person}/entry?${new URLSearchParams(q)}`, { method, headers: { Cookie: as[who] } }); return { status: r.status, body: await r.json() }; };

  const now = tree(), wed = entryOf(now.families[f.id].events.find((e) => e.type === 'marriage'), f.id), gone = entryOf(now.families[f.id].events.find((e) => e.type === 'divorce'), f.id);
  const left = entryOf(now.people[id].events.find((e) => e.place === 'Madeupton'));
  const o = (await call(wed)).body;
  assert.deepEqual([o.from, o.by, o.changed], ['import', null, null]);
  assert.ok(o.partner && Array.isArray(o.children));
  assert.equal((await call(gone)).body.from, 'site');
  const e = (await call(left)).body;
  assert.equal(e.from, 'site');
  assert.ok(e.at && e.changed?.at, 'who added it, and that it was changed since');
  assert.equal((await call({ ...left, date: '1777' })).status, 404);
  assert.equal((await call(wed, { who: 'viewer' })).status, 403);
  assert.equal((await call(wed, { who: 'viewer', method: 'DELETE' })).status, 403);
  assert.equal((await call(wed, { person: 'I39' })).status, 404, 'a marriage of others');

  const before = now.people[id].events.length;
  assert.equal((await call(left, { method: 'DELETE' })).status, 200);
  assert.equal((await call(wed, { method: 'DELETE' })).status, 200);
  assert.equal((await call(wed, { method: 'DELETE' })).status, 409);
  const after = tree();
  assert.equal(after.people[id].events.length, before - 1);
  assert.deepEqual(after.families[f.id].events.map((x) => x.type).filter((x) => x === 'marriage'), []);
  assert.deepEqual([after.families[f.id].wife, after.families[f.id].children], [f.wife, f.children], 'the family stays');
});

test('a date that cannot be right leads to the entry it is about', () => {
  const fam = { events: [{ type: 'marriage', date: { raw: '1855', year: 1855 } }, { type: 'divorce' }] };
  assert.deepEqual(entryIn({ family: 'F1', vars: { year: 1855, age: 0 } }, {}, fam).q, { type: 'marriage', date: '1855', place: '', value: '', family: 'F1' });
  const p = { events: [{ type: 'birth', date: { raw: '1855', year: 1855 } }, { type: 'burial', date: { raw: '1840', year: 1840 }, place: 'Madeupton' }] };
  assert.equal(entryIn({ vars: { year: 1840, what: 'buried' } }, p).q.type, 'burial');
  assert.equal(entryIn({ vars: { died: 1840, born: 1855 } }, p), null, 'birth and death are in the form of the person');
});
