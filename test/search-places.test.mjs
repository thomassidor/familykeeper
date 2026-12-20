// Search by place and occupation, and the places index (site/js/data.js), on the demo family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir } from './helpers.mjs';

test('search by place and occupation; the places index', async () => {
  const file = path.join(tmpdir('search-places'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const text = treeJson(db).json;
  db.close();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(text) : new Response('{}'));
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const akron = D.searchAll('born in Akron');
    assert.ok(akron.length && akron.every((r) => /^born in Akron/.test(r.hint)), JSON.stringify(akron.map((r) => r.hint)));
    assert.ok(akron.some((r) => r.p.id === 'I29'));
    const teachers = D.searchAll('worked as teacher');
    assert.ok(teachers.some((r) => r.p.id === 'I29' && r.hint === 'worked as teacher'));
    // a plain word finds names first, then places
    const hart = D.searchAll('Hartwell');
    assert.ok(hart[0].name);
    const bristol = D.searchAll('Bristol');
    assert.ok(bristol.length && bristol.every((r) => !r.name && /Bristol/.test(r.hint)));
    // the index
    const pl = D.places();
    const b = pl.find((x) => /^Bristol/.test(x.name));
    assert.ok(b && b.people.length && b.country === 'England');
    assert.equal(D.placeByKey(b.key), b);
    assert.ok(b.people.some((x) => x.kinds.has('marriage')), 'marriages count for the place');
  } finally { globalThis.fetch = realFetch; }
});
