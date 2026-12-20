// familykeeper build: a rebuild keeps the photos and thumbnails that did not change, removes what the
// tree no longer has, and gives every photo its own thumbnail. The demo family and made-up pictures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { sha256 } from '../core/vfs.mjs';
import { APP_ROOT } from '../core/config.mjs';
import { tmpdir } from './helpers.mjs';

test('a rebuild writes only what changed, and each picture has its own thumbnail, named by its content', () => {
  const dir = tmpdir('build-incremental');
  const dbFile = path.join(dir, 'family.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  db.close();
  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'family.fkdb', dist: 'out' }));
  const build = () => {
    const r = spawnSync(process.execPath, [path.join(APP_ROOT, 'bin/familykeeper.mjs'), 'build'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };

  const first = build();
  const out = path.join(dir, 'out');
  const built = JSON.parse(fs.readFileSync(path.join(out, 'data', 'tree.json'), 'utf8'));
  const thumbs = new Set();
  for (const p of Object.values(built.people)) for (const m of p.media || []) if (m.thumb) thumbs.add(`${m.local}=>${m.thumb}`);
  const byThumb = new Map();
  for (const x of thumbs) { const [local, thumb] = x.split('=>'); (byThumb.get(thumb) || byThumb.set(thumb, new Set()).get(thumb)).add(local); }
  for (const [thumb, locals] of byThumb) {
    assert.ok(fs.existsSync(path.join(out, 'data', thumb)), `${thumb} is there`);
    // one thumbnail is only ever shared by copies of the same picture, and named by its content
    const shas = new Set([...locals].map((l) => sha256(fs.readFileSync(path.join(out, 'data', l)))));
    assert.equal(shas.size, 1, `${thumb} belongs to one picture`);
    assert.equal(path.basename(thumb), `${[...shas][0].slice(0, 32)}.jpg`);
  }
  assert.match(first, /photos copied: [1-9]/);

  // a rebuild with nothing changed copies no photo again and leaves their files as they were
  const someLocal = [...thumbs][0].split('=>')[0];
  const before = fs.statSync(path.join(out, 'data', someLocal)).mtimeMs;
  const stray = path.join(out, 'stray.txt');
  fs.writeFileSync(stray, 'left over');
  const second = build();
  assert.match(second, /photos copied: 0 \(0 KB\), \d+ unchanged from the last build/);
  assert.equal(fs.statSync(path.join(out, 'data', someLocal)).mtimeMs, before);
  assert.ok(!fs.existsSync(stray), 'anything that is not part of the build is removed');

  // a public build starts afresh: it never keeps a private build's files
  const r = spawnSync(process.execPath, [path.join(APP_ROOT, 'bin/familykeeper.mjs'), 'build', '--public'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /unchanged from the last build/);
});
