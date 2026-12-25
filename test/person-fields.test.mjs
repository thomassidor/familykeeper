// The edit form's fields (core/person-fields.mjs): dates as people type them, what counts as a
// change, and how a change is made to a person and their events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, dateInput, diffFields, fieldsOf, applyFields, setEvent } from '../core/person-fields.mjs';

test('dates are read as people type them, and written back the same way', () => {
  assert.deepEqual(parseDate('1901-03-02'), { raw: '2 MAR 1901', year: 1901, iso: '1901-03-02', month: 3, day: 2 });
  assert.deepEqual(parseDate('2 March 1901'), parseDate('1901-03-02'));
  assert.deepEqual(parseDate('2.3.1901'), parseDate('1901-03-02'));
  assert.deepEqual(parseDate('March 1901'), { raw: 'MAR 1901', year: 1901, iso: '1901-03', month: 3 });
  assert.deepEqual(parseDate('about 1900'), { raw: 'ABT 1900', year: 1900, iso: '1900', qualifier: 'about' });
  assert.equal(parseDate('bef 1850').qualifier, 'before');
  assert.equal(parseDate(''), null);
  for (const bad of ['1901-13', '31 February 1901', 'yesterday', '12 Smarch 1901', '3000']) assert.throws(() => parseDate(bad), Error, bad);
  for (const s of ['1901-03-02', '1901-03', '1901', 'about 1900', 'before 1850']) assert.equal(dateInput(parseDate(s)), s);
  assert.equal(dateInput({ raw: 'BET 1900 AND 1905', year: 1900 }), 'BET 1900 AND 1905', 'a range keeps its text');
});

test('the form diff keeps only what changed, and refuses what is not valid', () => {
  const p = { name: { given: 'Anna', surname: 'Berg' }, sex: 'F', events: [{ type: 'birth', date: parseDate('1901'), place: 'Oslo', placeLabel: 'Oslo' }] };
  const cur = fieldsOf(p);
  const { changes } = diffFields(cur, { ...cur, birthDate: '1902-05-01', about: '  A teacher.  ' });
  assert.deepEqual(changes, { birthDate: { from: '1901', to: '1902-05-01' }, about: { from: '', to: 'A teacher.' } });
  assert.equal(Object.keys(diffFields(cur, cur).changes).length, 0);
  const spaced = fieldsOf({ name: { given: 'Anna  Marie ' }, events: [{ type: 'birth', placeLabel: ' Oslo,  Norway' }] });
  assert.deepEqual(diffFields(spaced, { ...spaced, given: 'Anna Marie', birthPlace: 'Oslo, Norway' }).changes, {}, 'stray spaces in imported text are no change');
  // a date in words is compared and logged as the tree keeps it
  assert.deepEqual(diffFields(cur, { birthDate: '1. maj 1902' }).changes, { birthDate: { from: '1901', to: '1902-05-01' } });
  assert.deepEqual(diffFields({ ...cur, birthDate: '1902-05-01' }, { birthDate: '1 May 1902' }).changes, {});
  assert.throws(() => diffFields(cur, { birthDate: 'soon' }), /birth date/);
  assert.throws(() => diffFields(cur, { sex: 'X' }), /Sex/);
  // a date the form cannot write is sent back as it was: not a change, not an error
  const ranged = fieldsOf({ name: { given: 'Ole' }, events: [{ type: 'death', date: { raw: 'BET 1900 AND 1905', year: 1900 } }] });
  assert.deepEqual(diffFields(ranged, ranged).changes, {});
});

test('a change is made to the person and their events', () => {
  const p = {
    name: { full: 'Tom Hart', given: 'Tom', surname: 'Hart' }, sex: 'M', isDeceased: false, probablyLiving: true,
    events: [
      { type: 'birth', date: parseDate('1850'), placeLabel: 'Mill Lane 4, Bristol', address: 'Mill Lane 4, Bristol' },
      { type: 'occupation', value: 'carpenter' },
    ],
  };
  const { changes } = diffFields(fieldsOf(p), { given: 'Thomas', birthPlace: 'Bath', deathDate: 'about 1920', occupation: 'builder' });
  applyFields(p, changes, { livingCutoff: 1926 });
  assert.equal(p.name.full, 'Thomas Hart');
  assert.deepEqual(p.events[0], { type: 'birth', date: parseDate('1850'), place: 'Bath', placeLabel: 'Bath' }, 'a new place replaces the old address');
  assert.equal(p.events.find((e) => e.type === 'death').date.qualifier, 'about');
  assert.equal(p.isDeceased, true);
  assert.equal(p.probablyLiving, false);
  assert.deepEqual(p.events.filter((e) => e.type === 'occupation'), [{ type: 'occupation', value: 'builder' }], 'the latest occupation is changed, not added to');

  applyFields(p, diffFields(fieldsOf(p), { occupation: '', deathDate: '', deathPlace: '' }).changes);
  assert.ok(!p.events.some((e) => e.type === 'occupation' || e.type === 'death'), 'emptied fields take their events out');

  const fam = { events: [] };
  setEvent(fam, 'marriage', { date: '1875', place: 'Clifton' });
  setEvent(fam, 'marriage', { place: 'Bristol' });
  assert.deepEqual(fam.events, [{ type: 'marriage', date: parseDate('1875'), place: 'Bristol', placeLabel: 'Bristol' }]);
});
