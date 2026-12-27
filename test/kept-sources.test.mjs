// The sources are read once and kept until the database changes (core/research/store.mjs, core/change-stamp.mjs):
// whoever changes them, what is kept is never an old one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { changeStamp } from '../core/change-stamp.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir } from './helpers.mjs';

const add = (db, id, more = {}) => S.upsertSource(db, { id, name: `Archive ${id}`, url: `https://${id}.example/`, domains: [`${id}.example`], ...more });
const idAt = (db, host) => S.sourceForHost(db, host)?.id ?? null;

test('a source that is added, changed or taken away is seen at once', () => {
  const db = openDb(path.join(tmpdir('kept-own'), 'a.fkdb'));
  assert.equal(idAt(db, 'north.example'), null);
  add(db, 'north');
  assert.equal(idAt(db, 'www.north.example'), 'north');
  add(db, 'north', { domains: ['elsewhere.example'] });
  assert.deepEqual([idAt(db, 'north.example'), idAt(db, 'elsewhere.example')], [null, 'north']);
  db.raw.prepare('DELETE FROM sources WHERE id = ?').run('north');
  assert.equal(idAt(db, 'elsewhere.example'), null);
  db.close();
});

test('what another program writes to the database is seen too', () => {
  const file = path.join(tmpdir('kept-other'), 'a.fkdb'), db = openDb(file), other = openDb(file);
  assert.equal(idAt(db, 'south.example'), null);
  add(other, 'south');
  assert.equal(idAt(db, 'south.example'), 'south');
  other.close();
  db.close();
});

test('a source from a transaction that was taken back is not kept', () => {
  const db = openDb(path.join(tmpdir('kept-back'), 'a.fkdb'));
  assert.throws(() => db.transaction(() => { add(db, 'east'); assert.equal(idAt(db, 'east.example'), 'east'); throw new Error('back'); }), /back/);
  assert.equal(idAt(db, 'east.example'), null);
  db.transaction(() => assert.equal(changeStamp(db), null, 'nothing is kept inside one'));
  db.close();
});

test('changing a source that was handed out does not change what is kept', () => {
  const db = openDb(path.join(tmpdir('kept-copy'), 'a.fkdb'));
  add(db, 'west');
  const s = S.sourceForHost(db, 'west.example');
  s.name = 'Another';
  s.domains.push('more.example');
  s.policy.dailyCap = 1;
  S.listSources(db).find((x) => x.id === 'west').domains.length = 0;
  const again = S.sourceForHost(db, 'west.example');
  assert.deepEqual([again.name, again.domains], ['Archive west', ['west.example']]);
  assert.notEqual(again.policy.dailyCap, 1);
  db.close();
});
