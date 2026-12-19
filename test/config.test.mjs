// Where familykeeper finds its database, cache and built site (core/config.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig, APP_ROOT } from '../core/config.mjs';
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
