// The history packs (packs/history/*.json): every event can be shown, in English and in Danish, and in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(import.meta.dirname, '..', 'packs', 'history');

test('every event of a pack has its years, a title in both languages, and a text in both or in neither', () => {
  for (const f of fs.readdirSync(DIR)) {
    const { pack, events } = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    assert.equal(`${pack}.json`, f);
    for (const e of events) {
      assert.ok(Number.isInteger(e.from) && (e.to === undefined || e.to > e.from), e.title);
      assert.ok(e.title && e.da?.title, e.title);
      assert.equal(Boolean(e.text), Boolean(e.da.text), e.title);
    }
    assert.deepEqual(events.map((e) => e.from), events.map((e) => e.from).sort((a, b) => a - b), `${f} in order`);
  }
});
