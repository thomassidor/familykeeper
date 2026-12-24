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
    const { pedigreeSvg, nameLines } = await import('../site/js/views/poster.js');
    const svg = pedigreeSvg(D.person('I29'), 3, 'A <test> & title');
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /A &lt;test&gt; &amp; title/);
    // James, his parents, and their parents that the demo knows
    const names = [...svg.matchAll(/class="n[^"]*">(.*?)<\/text>/g)].map((m) => [...m[1].matchAll(/>([^<]+)</g)].map((x) => x[1]).join(' '));
    assert.equal(names[0], 'James Hartwell');
    assert.ok(names.includes('George Hartwell') && names.includes('William Hartwell'), names.join(', '));
    const { father, mother } = D.parents(D.person('I29'));
    const expected = 1 + [father, mother].filter(Boolean).length + [father, mother].filter(Boolean).flatMap((p) => { const q = D.parents(p); return [q.father, q.mother].filter(Boolean); }).length;
    assert.equal(names.length, expected);
    assert.equal((svg.match(/<path /g) || []).length, expected - 1, 'one line to each ancestor');
    // a long name takes two lines, and only one too long for two is cut
    assert.deepEqual(nameLines('Ada Quill', 15), ['Ada Quill']);
    assert.deepEqual(nameLines('Wilhelmina Alexandra Josephine Featherstone', 15).join(' '), 'Wilhelmina Alexandra Josephine Featherstone');
    assert.match(nameLines('Wilhelmina Alexandra Josephine Featherstone Montgomery of Quarrelton', 15)[1], /…$/);
    // the direct line of anybody: straight up and straight down, not sideways
    globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
    const { straightLine, lineOf } = await import('../site/js/history.js');
    const me = D.person('I29'), line = straightLine('I29'), kids = D.spouseFamilies(father).flatMap((f) => D.childrenOf(f)).filter((c) => c.id !== me.id);
    assert.ok([...lineOf('I29')].every((id) => line.has(id)));
    assert.ok(kids.length && kids.every((c) => !line.has(c.id)), 'no brothers or sisters');
    assert.ok(straightLine(father.id).has('I29') && kids.every((c) => straightLine(father.id).has(c.id)));
  } finally { globalThis.fetch = realFetch; }
});
