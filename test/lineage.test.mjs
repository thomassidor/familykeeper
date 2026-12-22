// The ancestors lit on the full tree: all of them, in every generation, and the lines between them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir } from './helpers.mjs';

test('a person\'s line has all their ancestors, and only the lines to them', async () => {
  const db = openDb(path.join(tmpdir('lineage'), 'demo.fkdb'));
  loadDemo(db);
  const text = treeJson(db).json, tree = JSON.parse(text);
  db.close();
  globalThis.localStorage ||= { getItem: () => null, setItem() {} };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).endsWith('tree.json') ? new Response(text) : new Response('{}'));
  try {
    const D = await import('../site/js/data.js');
    await D.loadTree();
    const { lineOf } = await import('../site/js/history.js');
    const { lineage } = await import('../site/js/views/fulltree.js');
    const up = (id) => (tree.people[id].childOf || []).flatMap((f) => [tree.families[f].husband, tree.families[f].wife]).filter(Boolean);
    const depth = (id) => 1 + Math.max(0, ...up(id).map(depth));
    const youngest = Object.keys(tree.people).sort((a, b) => depth(b) - depth(a))[0];
    assert.equal(depth(youngest), 7);
    const line = lineOf(youngest);
    const all = (id) => [id, ...up(id).flatMap(all)];
    assert.deepEqual([...line].sort(), [...new Set(all(youngest))].sort());

    const paths = [{ to: new Map([['a', 'A'], ['b', 'B']]) }, { to: new Map([['c', 'C']]) }];
    assert.equal(lineage(paths, new Set(['a', 'c'])), 'AC', 'not the line to a sister or brother');
    assert.equal(lineage(paths, new Set()), '');
  } finally { globalThis.fetch = realFetch; }
});
