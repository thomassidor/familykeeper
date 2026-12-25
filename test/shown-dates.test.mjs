// What a page says about a date: a span is never shown as one date; and who the family book has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, dateText } from '../site/js/util.js';
import { parseDate } from '../importers/gedcom/gedcom.mjs';
import { familyCalendar } from '../core/ics.mjs';

test('a date that spans a time says so', () => {
  const said = (raw, o) => formatDate(parseDate(raw), o);
  for (const [raw, full, short] of [
    ['BET 1900 AND 1905', 'between 1900 and 1905', '1900–1905'],
    ['BET 5 MAR 1900 AND 1905', 'between 5 March 1900 and 1905', '1900–1905'],
    ['BET JAN 1900 AND 3 FEB 1901', 'between January 1900 and 3 February 1901', '1900–1901'],
    ['FROM 1900 TO 1905', '1900–1905', '1900–1905'],
    ['FROM MAR 1900 TO 1905', 'March 1900 – 1905', '1900–1905'],
    ['ABT 1850', 'c. 1850', 'c. 1850'], ['FROM 1900', 'after 1900', 'after 1900'], ['3 MAY 1900', '3 May 1900', '1900'],
  ]) assert.deepEqual([said(raw), said(raw, { short: true })], [full, short], raw);
  assert.equal(formatDate({ raw: '1943–1945', year: 1943, qualifier: 'between', to: 1945 }), 'between 1943 and 1945');
  assert.equal(dateText('BET 1900 AND 1905'), 'between 1900 and 1905');
  assert.equal(dateText('1842-02-23'), '23 February 1842');
});

test('dates as other programs write them are read; one that cannot be is kept as written', () => {
  const d = (raw) => { const { raw: r, ...x } = parseDate(raw); assert.equal(r, raw); return x; };
  assert.deepEqual(d('1900-05-03'), { year: 1900, month: 5, day: 3, iso: '1900-05-03' });
  assert.deepEqual(d('03.05.1900'), { year: 1900, month: 5, day: 3, iso: '1900-05-03' });
  assert.deepEqual(d('25/03/1900'), { year: 1900, month: 3, day: 25, iso: '1900-03-25' });
  assert.deepEqual(d('03/25/1900'), { year: 1900, month: 3, day: 25, iso: '1900-03-25' });
  assert.deepEqual(d('05/03/1900'), { year: 1900, iso: '1900' }, 'which is the month is not said');
  assert.deepEqual(d('@#DJULIAN@ 1 JAN 1700'), { year: 1700, month: 1, day: 1, iso: '1700-01-01' });
  assert.deepEqual(d('1850-1860'), { year: 1850, iso: '1850', qualifier: 'between', to: 1860 });
  assert.deepEqual(d('31 FEB 1900'), { year: 1900, month: 2, iso: '1900-02' });
  assert.deepEqual(d('ca. 1850'), { year: 1850, qualifier: 'about', iso: '1850' });
  for (const raw of ['@#DHEBREW@ 13 CSH 5760', '(about 1900)', '44 BC', 'in the spring']) assert.deepEqual(d(raw), {}, raw);
});

test('the family book follows somebody reached by two lines from the nearest', async () => {
  const fam = (id, husband, wife, ...children) => [id, { id, husband, wife, children, events: [], media: [] }];
  const families = Object.fromEntries([fam('F1', 'F', 'M', 'R'), fam('F2', null, 'G', 'F'), fam('F3', null, 'X', 'G', 'M'), fam('F4', 'Y', null, 'X')]);
  const people = Object.fromEntries('R F M G X Y'.split(' ').map((id) => [id, { id, name: { full: id }, sex: 'U', events: [], media: [],
    childOf: Object.values(families).filter((f) => f.children.includes(id)).map((f) => f.id), spouseIn: Object.values(families).filter((f) => [f.husband, f.wife].includes(id)).map((f) => f.id) }]));
  globalThis.localStorage ||= { getItem: () => null, setItem() {} };
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(String(url).endsWith('tree.json') ? JSON.stringify({ meta: {}, people, families }) : '{}');
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const { ancestorsOf } = await import('../site/js/views/book.js');
    assert.deepEqual(ancestorsOf(D.person('R'), 4).map((x) => [x.p.id, x.n]), [['R', 1], ['F', 2], ['M', 3], ['G', 5], ['X', 7], ['Y', 14]]);
  } finally { globalThis.fetch = real; }
});

test('a semicolon in a calendar name is written as the format wants it', () => {
  assert.match(familyCalendar({ people: {}, families: {} }, { title: 'Bath; York, all' }), /X-WR-CALNAME:Bath\\; York\\, all/);
});
