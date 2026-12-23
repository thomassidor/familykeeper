// Starting from nothing: an empty tree kept in the database, the first person added, or a GEDCOM
// imported while nobody has been added yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { treeJson } from '../core/materialize.mjs';
import { startEmptyTree, isEmptyStart, isStored, changeTree, storedInfo } from '../core/tree-store.mjs';
import { addPerson } from '../core/tree-edit.mjs';
import { importGedcom } from '../core/imports.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir } from './helpers.mjs';

const GED = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'demo', 'family.ged'));

test('an empty start: the tree builds with nobody in it, and the first person is added', () => {
  const db = openDb(path.join(tmpdir('empty-start'), 'e.fkdb'));
  startEmptyTree(db, { actor: 'cli' });
  assert.ok(isStored(db) && isEmptyStart(db));
  const t = JSON.parse(treeJson(db).json);
  assert.deepEqual(Object.keys(t.people), []);
  assert.ok(t.meta.startedEmpty);
  assert.throws(() => startEmptyTree(db), /already kept/);
  const id = changeTree(db, 'admin', (ed) => addPerson(ed, { given: 'Ada', surname: 'First', sex: 'F', birthDate: '1950' }).id);
  assert.equal(JSON.parse(treeJson(db).json).people[id].name.given, 'Ada');
  assert.equal(isEmptyStart(db), false, 'someone has been added');
  // now a GEDCOM import is refused, as for any tree kept in the database
  assert.throws(() => importGedcom(db, { name: 'family.ged', bytes: GED }), /kept in the database/);
  assert.ok(db.auditLog(10).some((a) => a.action === 'tree.start'));
  db.close();
});

test('a GEDCOM imported into an untouched empty start fills it, and the tree stays in the database', () => {
  const db = openDb(path.join(tmpdir('empty-start'), 'g.fkdb'));
  startEmptyTree(db);
  const r = importGedcom(db, { name: 'family.ged', bytes: GED });
  assert.ok(r.stored?.people > 10, JSON.stringify(r.stored));
  assert.ok(isStored(db) && !storedInfo(db).empty);
  assert.ok(Object.keys(JSON.parse(treeJson(db).json).people).length > 10);
  // a second import is refused now
  assert.throws(() => importGedcom(db, { name: 'family.ged', bytes: GED }), /kept in the database/);
  db.close();
});

test('a GEDCOM that does not pass leaves the empty start as it was', () => {
  const db = openDb(path.join(tmpdir('empty-start'), 'b.fkdb'));
  startEmptyTree(db);
  assert.throws(() => importGedcom(db, { name: 'bad.ged', bytes: Buffer.from('not a gedcom') }));
  assert.ok(isEmptyStart(db));
  assert.deepEqual(Object.keys(JSON.parse(treeJson(db).json).people), []);
  db.close();
});

test('a server whose database has people but no admin makes one and writes its code to a private file, once', async () => {
  const { startServer, signIn } = await import('./helpers.mjs');
  const dir = tmpdir('empty-start');
  const file = path.join(dir, 'first.fkdb');
  const was = openDb(file);
  const auth = createAuth(was);
  await auth.addUser({ name: 'Ann', role: 'viewer' });   // a new database has nobody, and shows its owner a link instead (setup.test.mjs)
  was.close();
  let s = await startServer(file);
  const codeFile = path.join(dir, '.familykeeper-cache', 'sign-in-code.txt');
  try {
    assert.match(s.output(), /sign-in-code\.txt/);
    const code = /^\s+(\S+)\s*$/m.exec(fs.readFileSync(codeFile, 'utf8'))[1];
    const cookie = await signIn(s.base, code);
    const me = await (await fetch(`${s.base}/api/me`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual([me.role, me.name], ['admin', 'Admin']);
  } finally { await s.stop(); }
  fs.rmSync(codeFile);
  s = await startServer(file);
  try {
    assert.equal(fs.existsSync(codeFile), false, 'not again once there is an admin');
  } finally { await s.stop(); }
  const db = openDb(file);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM users').get().n, 2);
  db.close();
});
