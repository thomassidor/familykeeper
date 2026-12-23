// What waits, counted in one place (core/inbox.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inbox, photosToReview } from '../core/inbox.mjs';

const have = { claims: 1, research: 4, decided: 2, faces: { toCheck: 3, unnamed: 9 }, duplicates: 5, places: { missing: 0, waiting: 6 }, photos: 7 };

test('an admin sees everything that waits, answers first; empty rows are left out', () => {
  const box = inbox({ admin: true, ...have });
  assert.equal(box.waiting, 10);
  assert.deepEqual(box.rows.map((r) => r.id), ['claims', 'research', 'faces-check', 'decided', 'duplicates', 'faces-name', 'places-waiting', 'photos']);
  assert.ok(box.rows.every((r) => r.n > 0 && r.href.startsWith('#/')));
});

test('a contributor sees only what they can do', () => {
  const box = inbox({ ...have });
  assert.deepEqual(box.rows.map((r) => r.id), ['faces-check', 'faces-name']);
  assert.equal(box.waiting, 3);
  assert.deepEqual(inbox({}), { waiting: 0, rows: [] });
});

test('photo dates to look at', () => {
  assert.equal(photosToReview([{ status: 'manual' }, { status: 'not-a-photo' }, { status: 'x', estimate: { confidence: 'confirmed' }, conflicts: 0 },
    { status: 'x' }, { status: 'x', estimate: { confidence: 'possible' } }, { status: 'x', estimate: { confidence: 'probable' }, conflicts: 1 }]), 3);
});
