// The demo family (demo/) loads through the normal write path and builds a tree in which nothing of
// any one family or region shows: no Geni wording, no Danish or Polish place words, no real names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import { siteConfig } from '../core/site-config.mjs';
import { loadDemo, DEMO_DIR } from '../core/demo.mjs';
import { createCatalog } from '../server/catalog.mjs';
import { tmpdir } from './helpers.mjs';

// words that would mean something of the original use case leaked into what a new user sees
const SPECIFIC = /\b(geni|danish|polish|denmark|danmark|poland|polska|dansk|polsk|sogn|parafia|kirkebog|rigsarkiv|arkivalieronline|geneteka)\b/i;

function demoDb(store) {
  const db = openDb(path.join(tmpdir('demo'), 'demo.fkdb'));
  if (store) db.setSetting('storage.media', store);
  loadDemo(db);
  return db;
}

test('the demo family imports: people, the external tree, additions, photos and the film', () => {
  const db = demoDb();
  const tree = JSON.parse(treeJson(db).json);
  const info = JSON.parse(fs.readFileSync(path.join(DEMO_DIR, 'demo.json'), 'utf8'));
  const people = Object.values(tree.people);
  assert.equal(people.filter((p) => /^I\d+$/.test(p.id)).length, info.people);
  assert.ok(people.some((p) => p.id.startsWith('cousins-site:')), 'people from the external tree');
  assert.ok(tree.people['R-demo-1'], 'the research addition');
  assert.equal(tree.meta.root, info.root);
  assert.equal(tree.meta.primarySystem, 'gedcom');
  assert.equal(tree.meta.systems.gedcom.label, 'Gramps');
  const media = people.flatMap((p) => p.media || []);
  assert.ok(media.some((m) => m.kind === 'video' && m.local), 'the film is linked');
  assert.ok(media.filter((m) => m.kind === 'photo' && m.local).length >= 6, 'the photos are linked');
  const thomas = people.find((p) => p.name?.full === 'Thomas Hartwell');
  assert.ok(thomas.links.some((l) => l.url === 'https://example.org/hartwell/thomas'));
  assert.ok(thomas.research?.findings?.length, 'the research group');
  assert.equal(tree.warnings?.length || 0, 0, (tree.warnings || []).join('\n'));
  assert.equal(siteConfig(db).title, info.title);
});

test('nothing in the demo site names Geni, a region pack the owner did not choose, or the original family', () => {
  const db = demoDb();
  const vfs = dbVfs(db);
  const tree = JSON.parse(treeJson(db).json);
  const site = siteConfig(db);
  const catalog = createCatalog({ tree: () => treeJson(db), vfs });
  const outputs = { 'tree.json': JSON.stringify(tree), 'site.json': JSON.stringify(site), catalog: JSON.stringify(catalog.list()) };
  for (const [name, text] of Object.entries(outputs)) {
    const m = text.match(SPECIFIC);
    assert.equal(m, null, `${name} has "${m?.[0]}" near: ${m && text.slice(Math.max(0, m.index - 80), m.index + 80)}`);
  }
  assert.ok(site.history.length > 10, 'the world history pack');
});

test('the film streams in ranges from every media store', async () => {
  for (const store of ['inline', 'sidecar', 'folder']) {
    const db = demoDb(store);
    const vfs = dbVfs(db);
    const rel = 'media/video/lake-erie-1962.mp4';
    const whole = fs.readFileSync(path.join(DEMO_DIR, rel));
    assert.equal(vfs.meta(rel).size, whole.length, store);
    const part = Buffer.concat(await vfs.stream(rel, { start: 1000, end: 1999 }).toArray());
    assert.deepEqual(part, whole.subarray(1000, 2000), store);
    db.close();
  }
});
