// The copies of PDFs that a researcher reads in the browser: how long they are kept, and how many.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepReadingCopy, readingCopy, isReadingPath, HOURS } from '../core/research/reading-copy.mjs';

test('a copy is kept for a while, under one address, and no more than fit together', () => {
  const db = {}, t0 = 1e12, body = Buffer.from('%PDF-1.4');
  const path = keepReadingCopy(db, { task: 1, url: 'https://a.example/x', body }, t0);
  assert.ok(isReadingPath(path));
  assert.equal(readingCopy(db, path, t0 + 1000).body, body);
  assert.equal(keepReadingCopy(db, { task: 1, url: 'https://a.example/x', body }, t0 + 2000), path, 'the same file again: the same address');
  assert.notEqual(keepReadingCopy(db, { task: 2, url: 'https://a.example/x', body }, t0 + 2000), path);
  assert.equal(readingCopy({}, path, t0), null, 'another database knows nothing of it');
  assert.equal(readingCopy(db, '/reading/x.pdf', t0), null);
  assert.equal(readingCopy(db, path, t0 + HOURS * 36e5 + 2001), null);

  const big = () => Buffer.alloc(25e6), p = [1, 2, 3].map((n) => keepReadingCopy(db, { task: n, url: 'https://a.example/big', body: big() }, t0 + 9e7 + n));
  assert.equal(readingCopy(db, p[0], t0 + 9e7 + 9), null, 'the oldest made room');
  assert.ok(readingCopy(db, p[1], t0 + 9e7 + 9) && readingCopy(db, p[2], t0 + 9e7 + 9));
  assert.equal(keepReadingCopy(db, { task: 4, url: 'https://a.example/huge', body: Buffer.alloc(61e6) }, t0 + 9e7), null);
});
