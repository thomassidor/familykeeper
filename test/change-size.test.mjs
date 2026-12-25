// How much a yes to a correction changes in the tree (core/research/change-size.mjs). All people here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sizeOf, moreExact } from '../core/research/change-size.mjs';
import { parseDate } from '../core/person-fields.mjs';

const d = (s) => (s ? parseDate(s) : null);
const base = { fields: [], spouse: null, marriage: null, relative: null, notParents: null, families: [], same: false };
const date = (field, from, to) => ({ field, date: true, from: d(from), to: d(to), same: false });
const field = (name, from, to) => ({ field: name, date: false, from, to, same: false });
const size = (more) => sizeOf({ ...base, ...more });
const one = (...a) => { const s = size({ fields: [a.length === 1 ? a[0] : field(...a)] }); return [s.level, s.parts[0].why]; };

test('what the tree lacks is only added', () => {
  assert.deepEqual(one(date('deathDate', '', '3 March 1901')), [1, 'new']);
  assert.deepEqual(one('occupation', '', 'glazier'), [1, 'new']);
  assert.deepEqual(one('sex', 'U', 'F'), [1, 'new']);
  assert.equal(size({ spouse: { id: null, name: 'Ada Example', same: false } }).level, 1);
  assert.equal(size({ relative: { as: 'child', id: null, name: 'Ada Example', same: false } }).level, 1);
  assert.equal(size({ marriage: { from: null, to: { date: d('1880'), place: null }, same: false } }).level, 1);
  assert.equal(size({ marriage: { from: { date: d('1880'), place: null }, to: { date: null, place: 'Springfield' }, same: false } }).level, 1);
});

test('a detail, or the same told more exactly, is a small change', () => {
  assert.deepEqual(one('occupation', 'smith', 'glazier'), [2, 'detail']);
  assert.deepEqual(one('birthPlace', 'Springfield', 'Shelbyville'), [2, 'detail']);
  assert.deepEqual(one(date('birthDate', '1901', '3 March 1901')), [2, 'exact']);
  assert.deepEqual(one(date('birthDate', 'about 1900', '3 March 1901')), [2, 'exact']);
  assert.deepEqual(one('given', 'Ada', 'Ada Maria'), [2, 'fuller']);
  assert.deepEqual(one('story', 'Old text', 'New text'), [2, 'text']);
});

test('another date or name, something taken away, or a new tie is a big change', () => {
  assert.deepEqual(one(date('deathDate', '3 March 1901', '4 March 1901')), [3, 'date']);
  assert.deepEqual(one(date('deathDate', '3 March 1901', '1901')), [3, 'date'], 'less exact: the day is lost');
  assert.deepEqual(one(date('deathDate', '1901', '')), [3, 'gone']);
  assert.deepEqual(one('given', 'Ada', 'Eva'), [3, 'name']);
  assert.deepEqual(one('sex', 'M', 'F'), [3, 'sex']);
  assert.deepEqual(one('deceased', true, false), [3, 'living']);
  assert.equal(size({ relative: { as: 'parent', id: 'I2', name: 'Ada Example', same: false } }).level, 3);
  assert.equal(size({ marriage: { from: { date: d('1880'), place: 'Springfield' }, to: { date: d('1885'), place: 'Springfield' }, same: false } }).level, 3);
});

test('taking a parent out changes the family; the largest part counts, and what the tree says already does not', () => {
  assert.equal(size({ notParents: { wrong: [{ id: 'I2' }], same: false } }).level, 4);
  const s = size({ fields: [date('birthDate', '', '1901'), date('deathDate', '1950', '1951'), { ...field('sex', 'F', 'F'), same: true }] });
  assert.equal(s.level, 3);
  assert.deepEqual(s.parts.map((x) => [x.part, x.level]), [['birthDate', 1], ['deathDate', 3]]);
  assert.deepEqual(sizeOf(null), { level: 0, parts: [] });
  assert.deepEqual(sizeOf({ ...base, same: true }), { level: 0, parts: [] });
});

test('more exact: within what the old date said', () => {
  const m = (a, b) => moreExact(d(a), d(b));
  assert.ok(m('1901', 'March 1901')); assert.ok(m('March 1901', '3 March 1901')); assert.ok(m('before 1901', '1899')); assert.ok(m('after 1901', '1903'));
  assert.ok(!m('March 1901', '3 April 1901')); assert.ok(!m('1901', '1902')); assert.ok(!m('before 1901', '1905')); assert.ok(!m('about 1900', '1910'));
  assert.ok(!moreExact({ raw: 'BET 1900 AND 1905', year: 1900 }, d('1900')));
});
