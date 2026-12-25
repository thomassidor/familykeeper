// The photos drawn for the start page and their texts (site/js/photo-picks.js). All people here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickPhotos, textOf, says } from '../site/js/photo-picks.js';

const ada = { id: 'I1', name: 'Ada Example', given: 'Ada Maria' }, bo = { id: 'I2', name: 'Bo Example', given: 'Bo' };

test('a caption that is only a file name says nothing', () => {
  for (const c of ['IMG_2041.jpg', 'DSC 0012', 'scan-12', '2019-04-03', '', null, '12']) assert.equal(says(c), false, String(c));
  for (const c of ['Ada at the pond.', 'Photo of the shop', 'Bo 1931']) assert.equal(says(c), true, c);
});

test('the text is the caption, with what it leaves out under it', () => {
  assert.deepEqual(textOf({ caption: ' Ada at the pond, 1931. ', people: [ada, bo], year: 1931, place: 'Springfield, Sampleshire' }),
    { text: 'Ada at the pond, 1931.', names: ['Bo Example'], year: null, place: 'Springfield, Sampleshire' });
  assert.deepEqual(textOf({ caption: 'IMG_1.jpg', people: [ada, bo], year: 1931 }), { text: null, names: ['Ada Example', 'Bo Example'], year: 1931, place: null });
  assert.deepEqual(textOf({ caption: 'About the boat', people: [bo] }).names, ['Bo Example'], 'a name inside another word is not the name');
});

test('the draw: something to say, and different people where there are enough', () => {
  const list = [{ caption: 'Ada', people: [ada] }, { caption: 'Ada again', people: [ada] }, { caption: '', people: [bo] }, { caption: '', people: [] }];
  for (let i = 0; i < 50; i++) {
    const two = pickPhotos(list, 2);
    assert.equal(new Set(two.flatMap((x) => x.people.map((p) => p.id))).size, 2);
    assert.equal(pickPhotos(list, 4).length, 3, 'one that says nothing is never drawn');
  }
  assert.deepEqual(pickPhotos([], 4), []);
});
