// A life in a few sentences (site/js/brief.js), on the demo family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir } from './helpers.mjs';

test('a life in a few sentences', async () => {
  const db = openDb(path.join(tmpdir('brief'), 'demo.fkdb'));
  loadDemo(db);
  const text = treeJson(db).json;
  db.close();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(text) : new Response('{}'));
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const { lifeBrief } = await import('../site/js/brief.js');
    const all = D.allPeople().map((p) => [p, lifeBrief(p)]);
    assert.ok(all.filter(([, b]) => b.length).length > 40);
    for (const [p, b] of all) {
      for (const s of b) assert.ok(/^[^{}]+\.$/.test(s) && !/undefined|null|NaN|\.\.$/.test(s), `${p.id}: ${s}`);
      assert.notEqual(b.length, 1);
    }
    const say = (id) => lifeBrief(D.person(id)).join(' ');
    const alice = D.allPeople().find((p) => D.displayName(p) === 'Alice Hartwell');
    assert.match(say(alice.id), /^Born .*1870 in Clifton, Bristol/);
    assert.match(say(alice.id), /aged 8[01]\.$/);
    // a birth only a record shows, and a grandparent's death that is not theirs
    const p = { id: 'X', sex: 'F', name: { full: 'Test' }, events: [{ type: 'occupation', value: 'Weaver' }], research: { findings: [
      { kind: 'event', eventType: 'baptism', confidence: 'confirmed', date: { iso: '1905-06-01' }, place: 'Hill, Westshire' },
      { kind: 'event', eventType: 'death', confidence: 'confirmed', date: { iso: '1875-05-05' }, relative: { name: 'Old Tom', death: '1875-05-05' } }] } };
    assert.deepEqual(lifeBrief(p), ['Baptised 1 June 1905 in Hill, Westshire.', 'Worked as weaver.']);
    assert.deepEqual(lifeBrief({ id: 'Y', events: [] }), []);
    assert.deepEqual(lifeBrief({ id: 'Z', redacted: true }), []);
  } finally { globalThis.fetch = realFetch; }
});
