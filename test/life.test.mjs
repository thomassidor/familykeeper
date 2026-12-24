// Whose event a research finding is, where the timeline opens, and who can say "This is me" (site/js/life.js). Made-up people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRelativesEvent, busiestYear, couldBeYou } from '../site/js/life.js';

const finding = (eventType, iso, relative = null) => ({ kind: 'event', eventType, date: { iso }, relative });

test("a grandparent's death on a person's page is not the person's own", () => {
  const p = { id: 'P', death: { date: { year: 1970 } }, research: { findings: [finding('baptism', '1905-06-01')] } };
  // the date is the relative's
  assert.equal(isRelativesEvent(p, finding('death', '1875-05-05', { name: 'Old Tom', death: '1875-05-05' })), true);
  // the relative named is the dead person's spouse: told by the person's own death, known to be another year
  assert.equal(isRelativesEvent(p, finding('death', '1902-02-02', { name: 'Old Ann', death: '1918-08-08' })), true);
  // no death known: before the person was born
  const q = { id: 'Q', research: p.research };
  assert.equal(isRelativesEvent(q, finding('death', '1902-02-02', { name: 'Old Ann', death: '1918-08-08' })), true);
});

test("a person's own events stay, also when the finding names a relative", () => {
  const p = { id: 'P', death: { date: { year: 1970 } } };
  assert.equal(isRelativesEvent(p, finding('death', '1970-02-01', { name: 'Ben', death: null })), false);
  assert.equal(isRelativesEvent(p, finding('baptism', '1905-06-01', { name: 'Father', birth: '1874-04-04' })), false);
  assert.equal(isRelativesEvent(p, finding('marriage', '1930-06-01', { name: 'Wife', birth: '1907-01-01' })), false);
  assert.equal(isRelativesEvent(p, finding('census', '1911-02-01', { name: 'Father' })), false);
  // the record disagrees with the tree and names nobody else: still theirs, for the reader to see
  assert.equal(isRelativesEvent({ id: 'P', death: { date: { year: 1851 } } }, finding('death', '1918-01-01')), false);
});

test('the busiest years', () => {
  assert.equal(busiestYear([]), null);
  assert.equal(busiestYear([1600]), 1600);
  const at = busiestYear([1550, 1600, 1900, 1910, 1912, 1930, 1935, 2020]);
  assert.ok(at >= 1900 && at <= 1935, String(at));
});

test('who can be the reader', () => {
  assert.equal(couldBeYou({ birth: { date: { year: 1980 } } }, 2026), true);
  assert.equal(couldBeYou({}, 2026), true);
  assert.equal(couldBeYou({ birth: { date: { year: 1880 } } }, 2026), false);
  assert.equal(couldBeYou({ isDeceased: true }, 2026), false);
  assert.equal(couldBeYou({ events: [{ type: 'burial' }] }, 2026), false);
  assert.equal(couldBeYou(null), false);
});
