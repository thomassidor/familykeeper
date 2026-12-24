// Changes to the site (#/changelog, site/js/site-news.js): an entry for every release people notice something of,
// dated as in CHANGELOG.md, and only what somebody has a use of.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_NEWS } from '../site/js/site-news.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const RELEASES = [...read('CHANGELOG.md').matchAll(/^## (\d+)\.(\d+)\.(\d+) \((\d{4}-\d{2}-\d{2})\)/gm)].map((m) => ({ version: `${m[1]}.${m[2]}.${m[3]}`, minor: Number(m[1]) * 1000 + Number(m[2]), patch: Number(m[3]), date: m[4] }));

test('every new minor version since 0.28.0 has its entry, in order, with the date of the release', () => {
  const versions = SITE_NEWS.map((r) => r.version);
  assert.deepEqual(RELEASES.filter((r) => r.minor >= 28 && r.patch === 0 && !versions.includes(r.version)).map((r) => r.version), []);
  for (const r of SITE_NEWS) assert.equal(RELEASES.find((x) => x.version === r.version)?.date, r.date, r.version);
  assert.deepEqual(versions, RELEASES.map((r) => r.version).filter((v) => versions.includes(v)));
  assert.equal(JSON.parse(read('package.json')).version, RELEASES[0].version);
});

test('the lines are short, and lead to pages there are', () => {
  const app = read('site/js/app.js');
  for (const x of SITE_NEWS.flatMap((r) => r.items)) {
    assert.ok(x.text.length <= 140, x.text);
    assert.ok([undefined, 'review', 'research', 'tree'].includes(x.can));
    if (x.href) assert.ok(app.includes(`case '${x.href.split('/')[1]}'`), x.href);
  }
});
