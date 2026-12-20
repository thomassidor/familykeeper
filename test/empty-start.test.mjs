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
