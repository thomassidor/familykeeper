// Where familykeeper finds its database, cache and built site (core/config.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveConfig, buildOutRefusal, APP_ROOT } from '../core/config.mjs';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { tmpdir } from './helpers.mjs';

test('paths in familykeeper.json are relative to the file; the built site defaults to dist/ in familykeeper', () => {
  const dir = tmpdir('config');
  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'data/family.fkdb', dist: 'site-build' }));
  const c = resolveConfig({ argv: [], env: {}, cwd: dir });
  assert.equal(c.db, path.join(dir, 'data', 'family.fkdb'));
  assert.equal(c.distDir, path.join(dir, 'site-build'));
  assert.equal(c.cacheDir, path.join(dir, 'data', '.familykeeper-cache'));

  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'family.fkdb' }));
  assert.equal(resolveConfig({ argv: [], env: {}, cwd: dir }).distDir, path.join(APP_ROOT, 'dist'));
  assert.equal(resolveConfig({ argv: ['--db', 'other.fkdb'], env: {}, cwd: dir }).db, path.join(dir, 'other.fkdb'));
});

test('the build only clears a folder that is safe to clear', () => {
  // checked as paths only: nothing is built or deleted here
  const dir = tmpdir('config-guard');
  const cfg = { appRoot: APP_ROOT, db: path.join(dir, 'data', 'family.fkdb'), configFile: path.join(dir, 'familykeeper.json'), distDir: path.join(dir, 'dist') };
  assert.equal(buildOutRefusal(path.join(dir, 'dist'), cfg), null, 'the configured folder, not there yet');
  assert.equal(buildOutRefusal(path.join(APP_ROOT, 'dist'), cfg), null, 'inside familykeeper, as before');
  assert.match(buildOutRefusal(APP_ROOT, cfg), /familykeeper itself/);
  assert.match(buildOutRefusal(path.dirname(APP_ROOT), cfg), /familykeeper itself/);
  assert.match(buildOutRefusal(path.join(APP_ROOT, 'site', 'x'), cfg), /familykeeper itself/);
  assert.match(buildOutRefusal(path.join(dir, 'other'), cfg), /only the folder named by "dist"/);
  assert.match(buildOutRefusal(dir, { ...cfg, distDir: dir }), /database is in it|familykeeper.json is in it/);
  assert.match(buildOutRefusal(path.join(dir, 'data'), { ...cfg, distDir: path.join(dir, 'data') }), /database is in it/);
  assert.match(buildOutRefusal(path.parse(dir).root, { ...cfg, distDir: path.parse(dir).root }), /whole drive|familykeeper itself/);
  fs.mkdirSync(path.join(dir, 'notes'));
  fs.writeFileSync(path.join(dir, 'notes', 'keep.txt'), 'mine');
  assert.match(buildOutRefusal(path.join(dir, 'notes'), { ...cfg, distDir: path.join(dir, 'notes') }), /not empty and not an earlier build/);
});

test('familykeeper build writes into the "dist" folder outside familykeeper, and again over its own build', () => {
  const dir = tmpdir('config-build');
  const db = openDb(path.join(dir, 'family.fkdb'));
  loadDemo(db);
  db.close();
  fs.writeFileSync(path.join(dir, 'familykeeper.json'), JSON.stringify({ db: 'family.fkdb', dist: 'site-build' }));
  for (let i = 0; i < 2; i++) {
    const r = spawnSync(process.execPath, [path.join(APP_ROOT, 'bin/familykeeper.mjs'), 'build', '--no-thumbs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  assert.ok(fs.existsSync(path.join(dir, 'site-build', 'index.html')));
  assert.ok(fs.existsSync(path.join(dir, 'site-build', 'data', 'tree.json')));
  assert.ok(!fs.existsSync(path.join(APP_ROOT, 'dist', 'data', 'tree.json')) || fs.statSync(path.join(APP_ROOT, 'dist')).mtimeMs < Date.now() - 60e3, 'nothing went into familykeeper/dist');
});
