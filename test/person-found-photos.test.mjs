// A person's Photos box has the photographs the research found about them (site/js/data.js foundPhotos), after their
// own. Made-up people and pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachPhotographs } from '../core/research/photographs.mjs';

const person = (id, given, more = {}) => ({ id, name: { given, surname: 'Brook', full: `${given} Brook` }, sex: 'F', birth: { date: { year: 1850 } }, death: { date: { year: 1910 } }, media: [], families: [], parentFamilies: [], ...more });
const image = (n, more = {}) => ({ file: `images/${n}.jpg`, local: `research/images/${n}.jpg`, ...more });
const own = { id: 'media/own.jpg', local: 'media/own.jpg', kind: 'photo', tagged: ['I1'] };
const tree = { meta: {}, families: {}, people: {
  I1: person('I1', 'Mary', { media: [own], research: { findings: [
    { id: 'f1', title: 'Two photographs of Millford between the wars', confidence: 'probable', date: { year: 1925, raw: '1925' }, place: 'Millford',
      images: [image('street', { photograph: true, caption: 'The high street' }), image('mill', { photograph: true, caption: 'The mill' }), image('register', { caption: 'The register page' })] },
    { id: 'f2', title: 'A photograph of the wrong farm', rejected: { note: 'Another Millford' }, images: [image('farm', { photograph: true })] }] } }),
  I2: person('I2', 'Ann', { research: { findings: [{ id: 'f3', title: 'The mill again', images: [image('mill', { photograph: true })] }] } }),
  I3: person('I3', 'Jane') } };
attachPhotographs(tree);

globalThis.localStorage ||= { getItem: () => null, setItem() {} };
const D = await import('../site/js/data.js');
const { photosInOrder, photoCaption } = await import('../site/js/views/person.js');
const real = globalThis.fetch;
globalThis.fetch = async (url) => new Response(JSON.stringify(String(url).endsWith('site.json') ? {} : tree));
try { await D.loadTree(); } finally { globalThis.fetch = real; }
const locals = (list) => list.map((m) => m.local);

test('the photographs of a finding are on the page of the person it is about; scans and wrong findings are not', () => {
  const p = D.person('I1');
  assert.deepEqual(locals(D.foundPhotos(p)), ['research/images/street.jpg', 'research/images/mill.jpg']);
  assert.deepEqual(locals(photosInOrder(p)).sort(), ['media/own.jpg', 'research/images/mill.jpg', 'research/images/street.jpg']);
  assert.match(String(photoCaption(D.foundPhotos(p)[0], p)), /It came with this finding about[\s\S]*Two photographs of Millford/);
});

test('they are no portrait, a picture two findings share is on both pages, and nothing is there without a finding', () => {
  assert.deepEqual(locals(D.photos(D.person('I1'))), ['media/own.jpg']);
  assert.equal(D.primaryPhoto(D.person('I2')), null);
  assert.deepEqual(locals(D.foundPhotos(D.person('I2'))), ['research/images/mill.jpg']);
  assert.deepEqual(D.foundPhotos(D.person('I3')), []);
});

test('a picture somebody said is no photograph is left out', () => {
  D.applyOverlay({ dates: { [D.mediaKey(D.foundPhotos(D.person('I1'))[0])]: { notAPhoto: true } } });
  assert.deepEqual(locals(D.foundPhotos(D.person('I1'))), ['research/images/mill.jpg']);
});
