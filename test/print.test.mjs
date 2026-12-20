// The pedigree poster (site/js/views/poster.js) on the demo family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir } from './helpers.mjs';

test('the pedigree poster is an SVG of the ancestors, generation by generation', async () => {
  const file = path.join(tmpdir('poster'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  const text = treeJson(db).json;
  db.close();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(text) : new Response('{}'));
  globalThis.sessionStorage ??= { getItem: () => null, setItem() {} };
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const { pedigreeSvg } = await import('../site/js/views/poster.js');
    const svg = pedigreeSvg(D.person('I29'), 3, 'A <test> & title');
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /A &lt;test&gt; &amp; title/);
    // James, his parents, and their parents that the demo knows
    const names = [...svg.matchAll(/class="n[^"]*">([^<]+)</g)].map((m) => m[1]);
    assert.equal(names[0], 'James Hartwell');
    assert.ok(names.includes('George Hartwell') && names.includes('William Hartwell'), names.join(', '));
    const { father, mother } = D.parents(D.person('I29'));
    const expected = 1 + [father, mother].filter(Boolean).length + [father, mother].filter(Boolean).flatMap((p) => { const q = D.parents(p); return [q.father, q.mother].filter(Boolean); }).length;
    assert.equal(names.length, expected);
    assert.equal((svg.match(/<path /g) || []).length, expected - 1, 'one line to each ancestor');
  } finally { globalThis.fetch = realFetch; }
});
