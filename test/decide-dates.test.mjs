// Approving or rejecting the estimated dates of several photos at once (Admin → Photo dating).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { revert } from '../core/revert.mjs';
import { createService } from '../server/service.mjs';
import { decidable } from '../site/js/views/admin-dating.js';
import { tmpdir } from './helpers.mjs';

function demo() {
  const file = path.join(tmpdir('decide'), 'd.fkdb');
  const db = openDb(file); loadDemo(db); db.close();
  const svc = createService(file);
  const seen = svc.photoList().filter(decidable).map((p) => ({ key: p.key, year: p.estimate.year, from: p.estimate.from, to: p.estimate.to }));
  const of = (key) => svc.photoList().find((p) => p.key === key);
  return { svc, seen, of };
}

test('several estimates are accepted in one go, logged one by one, and can be taken back', () => {
  const { svc, seen, of } = demo();
  assert.ok(seen.length >= 3, 'the demo has photos to decide');
  const two = seen.slice(0, 2);
  assert.deepEqual(svc.decideDates({ action: 'accept', photos: two }, 'user:1'), { done: two.map((p) => p.key), skipped: [] });
  for (const p of two) assert.deepEqual([of(p.key).status, of(p.key).estimate.confidence, decidable(of(p.key))], ['manual', 'confirmed', false]);
  assert.equal(svc.db.auditLog(5).filter((a) => a.action === 'photo.date.set' && a.actor === 'user:1').length, 2);
  assert.deepEqual(svc.decideDates({ action: 'accept', photos: two }).skipped.map((s) => s.why), ['decided', 'decided']);
  svc.decideDates({ action: 'undo', photos: two });
  for (const p of two) assert.equal(of(p.key).status, 'dated');
  svc.db.close();
});

test('a rejected estimate is not used, until the evidence gives another one', () => {
  const { svc, seen, of } = demo();
  const [p] = seen;
  svc.decideDates({ action: 'reject', photos: [p] });
  assert.deepEqual([of(p.key).status, of(p.key).estimate, of(p.key).rejected], ['undated', null, true]);
  assert.equal(svc.overlay().dates[p.key].undated, true, 'the family does not see it either');
  const d = svc.photoDetail(p.key);
  assert.deepEqual([d.manual, d.dating.rejected], [null, { year: p.year, from: p.from, to: p.to }]);

  // other evidence, another estimate: it is used again
  svc.db.setDate(p.key, { year: p.year - 1, from: p.from, to: p.to, source: 'rejected' });
  svc.invalidate(p.key);
  assert.deepEqual([of(p.key).status, of(p.key).estimate.year], ['dated', p.year]);
  svc.db.close();
});

test('what changed since it was seen, and dates set by hand, are left alone', () => {
  const { svc, seen, of } = demo();
  const [a, b, c] = seen;
  svc.setDate(b.key, { year: 1950 });
  const r = svc.decideDates({ action: 'reject', photos: [{ ...a, year: a.year + 1 }, b, { key: 'nothing' }, c, c] });
  assert.deepEqual(r, { done: [c.key], skipped: [{ key: a.key, why: 'changed' }, { key: b.key, why: 'decided' }, { key: 'nothing', why: 'unknown' }] });
  svc.decideDates({ action: 'undo', photos: [b, c] });
  assert.equal(of(b.key).estimate.year, 1950, 'undo never takes away a date set by hand');
  assert.throws(() => svc.decideDates({ action: 'maybe', photos: [a] }), /action/);
  assert.throws(() => svc.decideDates({ action: 'accept', photos: [] }), /photos/);
  svc.db.close();
});

test('a rejection can be undone from the log', () => {
  const { svc, seen, of } = demo();
  const [p] = seen;
  svc.decideDates({ action: 'reject', photos: [p] });
  const row = svc.db.auditLog(1)[0];
  assert.equal(row.action, 'photo.date.reject');
  assert.match(revert(svc.db, row.id).lines[0], /no longer rejected/);
  svc.invalidate(p.key);
  assert.equal(of(p.key).status, 'dated');
  svc.db.close();
});
