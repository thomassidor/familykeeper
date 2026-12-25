// The life events of a person's page as one list (site/js/life-rows.js): one row for one event, what a source says
// instead on that row, jobs and homes once, and when a finding no longer differs from the tree. Made-up people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agrees, lifeRows, stillDiffers, surest } from '../site/js/life-rows.js';
import { opening } from '../site/js/brief.js';
import { dateText, whoDid } from '../site/js/util.js';

const day = (iso, more = {}) => { const [y, m, d] = iso.split('-').map(Number); return { raw: iso, year: y, ...(m ? { month: m } : {}), ...(d ? { day: d } : {}), iso, ...more }; };
const finding = (id, eventType, iso, more = {}) => ({ id, kind: 'event', eventType, date: { iso }, title: `Finding ${id}`, confidence: 'confirmed', ...more });
const person = (events, findings = [], more = {}) => ({ id: 'P', events, research: { findings }, ...more });
const born = (p) => lifeRows(p).filter((r) => r.type === 'birth');

test('a source agrees with the tree when it says the same, or less', () => {
  assert.ok(agrees(day('1842-02-21'), day('1842-02-21')) && agrees(day('1842-02-21'), day('1842')));
  assert.ok(!agrees(day('1842'), day('1842-02-21')), 'the source knows the day, the tree does not');
  assert.ok(!agrees(day('1842', { qualifier: 'about' }), day('1842-02-21')) && !agrees(day('1842'), day('1843')) && !agrees(null, day('1842')));
});

test('somebody is born once: another date from a source is said on the same row', () => {
  const [row, ...more] = born(person([{ type: 'birth', date: day('1842-02-21'), place: 'Milton' }],
    [finding('a-f1', 'birth', '1842-02-23', { confidence: 'probable' }), finding('a-f2', 'birth', '1842-02-23'), finding('a-f3', 'birth', '1842-02-21', { place: 'Milton, Westshire' })]));
  assert.equal(more.length, 0);
  assert.equal(row.date.day, 21);
  assert.deepEqual(row.says.map((s) => [s.date.day, s.found.map((f) => f.id)]), [[23, ['a-f2', 'a-f1']]]);
  assert.deepEqual([row.found.map((f) => f.id), surest(row.says[0].found), row.recordPlace], [['a-f3'], 'confirmed', undefined]);
  // two findings with their own dates, and nothing in the tree: the most certain is the row
  const [only, none] = born(person([], [finding('b-f1', 'birth', '1850', { confidence: 'possible' }), finding('b-f2', 'birth', '1851-03-01')]));
  assert.deepEqual([only.date.year, only.fromResearch, only.says.length, none], [1851, true, 1, undefined]);
  // no date in the tree: the source gives it
  const [undated] = born(person([{ type: 'birth', place: 'Milton' }], [finding('c-f1', 'birth', '1851-03-01', { place: 'Hill' })]));
  assert.deepEqual([undated.date.year, undated.found.length, undated.recordPlace], [1851, 1, 'Hill']);
  // one marked as wrong says nothing
  assert.deepEqual(born(person([{ type: 'birth', date: day('1842') }], [finding('d-f1', 'birth', '1899', { rejected: true })]))[0].says, []);
});

test('jobs and homes are once in the list, with what the tree’s own event said', () => {
  const src = (more) => ({ origin: 'gedcom', date: null, ...more });
  const p = person([
    { type: 'occupation', value: 'Weaver', date: day('1870'), note: 'At the mill' }, { type: 'occupation', value: 'Baker' }, { type: 'occupation', value: 'Smith' },
    { type: 'residence', place: 'Milton', date: day('1881-04-03') }, { type: 'education', value: 'Village school' }],
  [finding('a-f1', 'census', '1881-04-03'), finding('a-f2', 'census', '1891'), finding('a-f3', 'occupation', '1870')], {
    occupations: [{ title: 'Weaver', from: 1870, to: 1870, years: [1870], sources: [src({ date: '1870' }), { origin: 'research', findingId: 'a-f3' }] },
      { title: 'Baker', years: [], sources: [src()] }, { title: 'Smith', years: [], sources: [src()] }],
    residences: [{ place: 'Milton', from: 1881, to: 1881, years: [1881], sources: [src({ date: '1881-04-03', iso: '1881-04-03' }), { origin: 'research', findingId: 'a-f1', iso: '1881-04-03' }] }],
  });
  const rows = lifeRows(p), of = (type) => rows.filter((r) => r.type === type);
  assert.deepEqual(of('occupation').map((r) => r.fact?.title), ['Weaver', 'Baker', 'Smith']);
  assert.deepEqual(of('occupation')[0].notes, ['At the mill']);
  assert.deepEqual(of('residence').map((r) => [r.place, r.date.day]), [['Milton', 3]]);
  assert.deepEqual(of('census').map((r) => r.found[0].id), ['a-f2'], 'the census a home rests on is named there');
  assert.equal(of('education').length, 1);
});

test('a finding that differed no longer does once the tree has its date', () => {
  const f = finding('a-f1', 'birth', '1842-02-23', { conflictsWith: 'The tree says 21 February 1842.', place: 'Milton' });
  const tree = (iso, more) => person([{ type: 'birth', date: day(iso), ...more }], [f]);
  assert.ok(stillDiffers(tree('1842-02-21'), f));
  assert.ok(!stillDiffers(tree('1842-02-23'), f));
  assert.ok(stillDiffers(tree('1842-02-23', { place: 'Hill' }), f), 'the place is another still');
  const written = (conflictsWith) => stillDiffers(tree('1842-02-23'), { ...f, conflictsWith });
  assert.deepEqual(['The tree has 1842-02-21.', 'The tree says 1841.', 'The tree only has 1842.', 'The tree calls the father Ben.', 'Same day, 23 February 1842, but another mother.'].map(written), [false, false, false, true, true]);
  // the text in another language: what was written counts
  assert.ok(!stillDiffers(tree('1842-02-23'), { ...f, conflictsWith: 'Oversat', written: { conflictsWith: f.conflictsWith } }));
  assert.ok(stillDiffers(tree('1842-02-23'), { ...f, eventType: 'residence' }));
  assert.ok(!stillDiffers(tree('1842-02-21'), { ...f, conflictResolved: 'Corrected' }) && !stillDiffers(tree('1842-02-21'), { ...f, rejected: true }));
});

test('how a story begins', () => {
  assert.equal(opening('Ann was born in St. Mary\'s in 1842. She wove.\n\nLater she left.'), 'Ann was born in St. Mary\'s in 1842. She wove.');
  assert.equal(opening(`${'Word '.repeat(40)}ends. Another sentence that is a good deal longer than what is left of the room there is.`), `${'Word '.repeat(40)}ends.`);
  assert.match(opening('word '.repeat(200)), /^word .{200,260} …$/);
});

test('a logged date and a name, to read', () => {
  assert.deepEqual(['1842-02-23', 'about 1842', '1842-02', 'BET 1840 AND 1842', ''].map(dateText), ['23 February 1842', 'c. 1842', 'February 1842', 'between 1840 and 1842', '']);
  assert.deepEqual(['Anna', 'agent:claude-code', 'agent:claude-code (for Anna)', null].map(whoDid), ['Anna', 'Claude', 'Claude, for Anna', null]);
});
