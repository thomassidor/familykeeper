// The inputs hash of the tree is kept between reads, and still changes the moment an input does:
// through this connection or another one (the command line beside a running server).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { inputsHash } from '../core/materialize.mjs';
import { tmpdir } from './helpers.mjs';

test('the inputs hash follows changes made through this connection and through another', () => {
  const file = path.join(tmpdir('inputs-hash'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const h0 = inputsHash(db);
  assert.equal(inputsHash(db), h0, 'nothing changed: the same hash');

  db.setSetting('tree.rootPerson', 'someone-else');
  const h1 = inputsHash(db);
  assert.notEqual(h1, h0, 'a pipeline setting changed here');

  const other = openDb(file);
  other.setSetting('tree.rootPerson', 'a-third-person');
  const h2 = inputsHash(db);
  assert.notEqual(h2, h1, 'a pipeline setting changed through another connection');
  assert.equal(inputsHash(other), h2, 'both connections agree');

  db.setSetting('ui.something', 'x');   // not a pipeline setting: written, but no input of the tree
  assert.equal(inputsHash(db), h2);
});
