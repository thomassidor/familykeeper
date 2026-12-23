// Search in captions, stories, findings (site/js/textsearch.js) and memories (core/memories.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { addMemory, searchMemories, removeMemory } from '../core/memories.mjs';
import { excerpt } from '../site/js/textsearch.js';
import { tmpdir } from './helpers.mjs';

test('a piece of the text around what was found', () => {
  assert.equal(excerpt('A short text.', 'short'), 'A short text.');
  const long = `${'Nothing of note here. '.repeat(20)}Then the Ærø ferry sank. ${'More of the same. '.repeat(20)}`;
  const got = excerpt(long, 'aero');
  assert.ok(got.includes('Ærø ferry'), got);
  assert.ok(got.startsWith('… ') && got.endsWith(' …') && got.length < 200, got);
});

test('memories are found by every word, without case or accents, and not when removed', () => {
  const db = openDb(path.join(tmpdir('mem-search'), 'n.fkdb'));
  try {
    const who = { actor: 'user:1', name: 'Ada', role: 'viewer' };
    const a = addMemory(db, who, { kind: 'person', subject: 'I1', body: 'He bought a Müller piano.' });
    const b = addMemory(db, who, { kind: 'photo', subject: 'x.jpg', body: 'The piano, in the hall.' });
    const ids = (q) => searchMemories(db, q).map((r) => r.id);
    assert.deepEqual(ids('piano'), [b, a]);
    assert.deepEqual(ids('muller PIANO'), [a]);
    assert.deepEqual(ids('in'), [b], 'a short word is the start of a word');
    assert.deepEqual(ids(''), []);
    removeMemory(db, who, b);
    assert.deepEqual(ids('piano'), [a]);
  } finally { db.close(); }
});
