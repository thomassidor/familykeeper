// What the dating and the AI say about a photo, in the reader's language. On the demo family, with made-up notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { photoNotes, readNote } from '../core/photo-notes.mjs';
import { untranslated, saveTranslations } from '../core/research/translate.mjs';
import { basisWords, labelWords, noteWords } from '../site/js/photo-words.js';
import { setLanguage } from '../site/js/i18n.js';
import { tmpdir } from './helpers.mjs';

test('the note of the AI is told in parts, with names for its codes', () => {
  const tree = { people: { A: { id: 'A', name: { full: 'Anna Hartwell' } }, E: { id: 'E', name: { full: 'Edith Hartwell' } } }, merged: { OLD: 'E' } }, refs = { P1: 'A', P3: 'OLD' };
  const read = (note, source = 'ai') => readNote({ source, note }, { refs, tree });
  assert.deepEqual(read('likely: The only woman; her daughter P3, born 1945, is younger. · looks about 16–25'), { sure: 'likely', how: 'The only woman; her daughter Edith Hartwell, born 1945, is younger.', age: '16–25' });
  assert.deepEqual(read('guess: Anna (P1) or P9'), { sure: 'guess', how: 'Anna or P9', age: null });
  assert.deepEqual(read('unknown · looks about 30'), { sure: 'unknown', how: null, age: '30' });
  assert.equal(read('likely: said by the family', 'manual'), null);
  assert.equal(read('It is her, says the album.'), null);
});

test('the reasons that wait for a check are translated with the rest', () => {
  const db = openDb(path.join(tmpdir('photo-notes'), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  db.setSetting('site.languages', 'en, da');
  for (const t of db.allTags()) db.deleteTag(t.id);
  const tag = (note, more = {}) => db.addTag('media/x.jpg', { person_id: 'I9', label: null, x: 0.1, y: 0.1, w: 0.1, h: 0.1, source: 'ai', status: 'suggested', note, ...more });
  tag('likely: He is the only man who was of that age. · looks about 30');
  tag('guess: This was the other man in the photo.', { status: 'rejected' });
  tag('certain · looks about 5');
  assert.deepEqual(photoNotes(db, JSON.parse(treeJson(db).json)).map((x) => x.text), ['He is the only man who was of that age.']);
  const waits = untranslated(db, { kind: 'photo', language: 'da', max: 1e6 }).items.flatMap((x) => Object.entries(x.texts)).filter(([, s]) => /only man/.test(s));
  assert.equal(waits.length, 1);
  assert.equal(saveTranslations(db, [{ id: waits[0][0], text: 'Han er den eneste mand i den alder.' }]).saved, 1);
  db.close();
});

test('what a date rests on is said as part of a sentence', async (t) => {
  t.after(() => setLanguage('en'));
  assert.equal(basisWords('Print and photo type; Clothes, hair and setting.'), 'print and photo type; clothes, hair and setting');
  assert.equal(basisWords('Wedding photo; the couple married in 1931; Anna Hartwell looks 20–25'), 'a wedding photo; the couple married in 1931; Anna Hartwell looks 20–25');
  assert.equal(basisWords('Written on the photo: "June 1912; the mill"; something else'), 'written on the photo: "June 1912; the mill"; something else');
  assert.equal(basisWords(''), '');
  await setLanguage('da');
  assert.equal(basisWords('print and photo type; clothes, hair and setting'), 'papiret og fototypen; tøj, hår og omgivelser');
  assert.equal(basisWords('Estimate accepted by an admin: Print and photo type; Anna Hartwell was born in 1901'), 'et skøn, nogen har godkendt: papiret og fototypen; Anna Hartwell blev født i 1901');
  assert.equal(labelWords('Woman/girl about 30–40'), 'Kvinde eller pige, ca. 30–40 år');
  assert.equal(labelWords('Uncle at the mill'), 'Uncle at the mill');
  assert.equal(noteWords({ note: 'x', said: { sure: 'likely', how: 'Den eneste mand.', age: '30' } }), 'Sandsynligvis: Den eneste mand. · ser ud til at være ca. 30 år');
  assert.equal(noteWords({ note: 'Fra albummet' }), 'Fra albummet');
});
