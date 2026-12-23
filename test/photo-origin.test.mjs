// Where a photo comes from, and why it is on the site. Made-up people and albums.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const photo = (n, more = {}) => ({ id: `media/old/${n}.jpg`, local: `media/old/${n}.jpg`, kind: 'photo', origin: 'old', attribution: 'Ada Brook', sourceUrl: 'https://old.example/album-3', tagged: [], ...more });
const person = (id, given, media = []) => ({ id, name: { given, surname: 'Brook', full: `${given} Brook` }, sex: 'F', birth: { date: { year: 1850 } }, death: { date: { year: 1910 } }, media, families: [], parentFamilies: [] });
const list = [photo(1, { tagged: ['I1'] }), photo(2, { caption: 'By the mill' }), photo(3), photo(4, { tagged: ['I1', 'I2'] }), photo(5)];
const shared = { id: 'media/up/a.jpg', local: 'media/up/a.jpg', kind: 'photo', origin: 'upload', uploadedBy: 'Cousin May', uploadedAt: '2026-02-03T10:00:00Z', tagged: ['I2'] };
const tree = { meta: { systems: { old: { label: 'old.example' }, quiet: { label: 'Quiet' } } }, families: {},
  people: { I1: person('I1', 'Mary', [list[0]]), I2: person('I2', 'Ann', [shared, { ...photo(9), id: 'q', local: 'media/q.jpg', origin: 'quiet', sourceUrl: 'javascript:alert(1)', attribution: undefined }]) },
  albums: { old: { title: 'Old albums', url: 'https://old.example', about: 'Put online by Ada Brook.', albums: [{ id: '3', title: 'Album 3', url: 'https://old.example/album-3', photos: list }] } } };

globalThis.localStorage ||= { getItem: () => null, setItem() {} };
const D = await import('../site/js/data.js');
const { originOf, originPanel } = await import('../site/js/photo-origin.js');
const real = globalThis.fetch;
globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).endsWith('site.json') ? { hideSystems: ['quiet'] } : tree));
try { await D.loadTree(); } finally { globalThis.fetch = real; }
const panel = (key, more) => String(originPanel(D.photoByKey(key), more)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('a photo nobody is named in says which album it came with, and what is beside it', () => {
  const o = originOf(D.photoByKey('media/old/3.jpg'));
  assert.deepEqual([o.system, o.album.at, o.album.of, o.album.named], ['old.example', 3, 5, 2]);
  assert.deepEqual(o.near.map((x) => [x.key, x.away]), [['media/old/1.jpg', -2], ['media/old/2.jpg', -1], ['media/old/4.jpg', 1]]);
  assert.deepEqual(o.often.map((x) => [x.person.id, x.n]), [['I1', 2], ['I2', 1]]);
  const text = panel('media/old/3.jpg', { addedAt: '2026-01-09T08:00:00Z' });
  assert.match(text, /From old\.example · Open the original page/);
  assert.match(text, /Album 3, photo 3 of 5/);
  assert.match(text, /Shared by Ada Brook[\s\S]*9 January 2026[\s\S]*all its 5 photos, and 2 of them/);
  assert.match(text, /By the mill[\s\S]*one before[\s\S]*one after/);
  assert.match(text, /Put online by Ada Brook/);
});

test('a photo with people is here for them; an upload says who added it, and when', () => {
  assert.match(panel('media/old/1.jpg'), /belongs to the page of: Mary Brook/);
  assert.doesNotMatch(panel('media/old/1.jpg'), /beside it/);
  const up = panel('media/up/a.jpg');
  assert.match(up, /Cousin May added it on this site[\s\S]*3 February 2026/);
  assert.doesNotMatch(up, /Shared by/);
});

test('a source the site keeps to itself is not named, and only web addresses become links', () => {
  const html = String(originPanel(D.photoByKey('q')));
  assert.match(html, /family tree this site started from/);
  assert.doesNotMatch(html, /Quiet|javascript:/);
});
