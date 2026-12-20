import test from 'node:test';
import assert from 'node:assert/strict';
import { span } from '../site/js/views/admin-dating.js';

const est = (from, to) => ({ estimate: { from, to, year: from } });

test('the timeline fits the years of the photos on the list', () => {
  assert.deepEqual(span([est(2008, 2008), est(2013, 2013), est(2024, 2024)], 2026), { start: 2006, end: 2027 });
  assert.deepEqual(span([est(1925, 1935), { hard: { from: 1910, to: 1960 } }], 2026), { start: 1908, end: 1963 });
});

test('a short span is widened, and never runs past next year', () => {
  const s = span([est(2024, 2024)], 2026);
  assert.equal(s.end - s.start, 12);
  assert.ok(s.end <= 2028 && s.start <= 2024);
});

test('a list without dates shows the last thirty years', () => {
  assert.deepEqual(span([{}], 2026), { start: 1996, end: 2028 });
});
