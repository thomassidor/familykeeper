// A --public build of the demo family: nothing about people who may be living gets out.
// No dates, places, events, photos, notes or sources on them; no photo that shows them, wherever it
// is filed; no research, corrections or contact details about them; and only the photo files the
// public tree still uses are copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { tmpdir } from './helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arr = (x) => (Array.isArray(x) ? x : []);

test('a public build hides everything about people who may be living', () => {
  const dbFile = path.join(tmpdir('privacy'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  db.close();
  const rel = `.cache/test-public-${process.pid}`;
  const out = path.join(ROOT, rel);
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), 'build', '--public', '--no-thumbs', '--out', rel, '--db', dbFile], { stdio: 'pipe' });
    const tree = JSON.parse(fs.readFileSync(path.join(out, 'data/tree.json'), 'utf8'));
    const people = Object.values(tree.people);
    const living = new Set(people.filter((p) => p.probablyLiving || p.redacted).map((p) => p.id));
    assert.ok(living.size >= 5, `the demo has living people (${living.size})`);
    assert.ok(people.length - living.size >= 20, 'and many who are not');

    for (const id of living) {
      const p = tree.people[id];
      assert.equal(p.birth ?? null, null, `${id} birth`);
      assert.equal(p.death ?? null, null, `${id} death`);
      for (const k of ['events', 'media', 'notes', 'sources', 'otherNames', 'links', 'residences', 'occupations']) assert.equal(arr(p[k]).length, 0, `${id} ${k}`);
      assert.ok(!p.about, `${id} about`);
      assert.ok(!p.research, `${id} research`);
    }
    // a photo that shows a living person is not anywhere: not on a relative's page, not in an album
    const photos = [
      ...people.flatMap((p) => arr(p.media).map((m) => ({ m, where: `person ${p.id}` }))),
      ...Object.values(tree.families).flatMap((f) => arr(f.media).map((m) => ({ m, where: `family ${f.id}` }))),
      ...Object.values(tree.albums || {}).flatMap((s) => arr(s.albums).flatMap((a) => arr(a.photos).map((m) => ({ m, where: `album ${a.title}` })))),
    ];
    for (const { m, where } of photos) {
      const shown = arr(m.tagged).filter((t) => living.has(t));
      assert.equal(shown.length, 0, `${where}: ${m.local || m.id} shows ${shown.join(', ')}`);
    }
    // families with a living spouse keep no dates or places
    for (const f of Object.values(tree.families)) {
      if ([f.husband, f.wife].some((id) => living.has(id))) assert.equal(arr(f.events).length, 0, `family ${f.id} events`);
    }
    // no corrections or research findings about them, and no contact details for anyone
    for (const c of arr(tree.corrections?.list || tree.corrections)) assert.ok(!living.has(c.person), `correction about ${c.person}`);
    for (const g of Object.values(tree.research?.groups || {})) for (const id of Object.keys(g.people || {})) assert.ok(!living.has(id), `research group ${g.group} about ${id}`);
    assert.ok(!people.some((p) => p.contact && Object.keys(p.contact).length), 'contact details');
    // only the photo files the public tree uses
    const used = new Set(photos.map(({ m }) => m.local).filter(Boolean));
    const copied = fs.existsSync(path.join(out, 'data/media')) ? fs.readdirSync(path.join(out, 'data/media'), { recursive: true }).filter((f) => /\.(jpe?g|png|mp4)$/i.test(f)).map((f) => `media/${String(f).split(path.sep).join('/')}`) : [];
    for (const f of copied) assert.ok(used.has(f), `${f} was copied but is not used`);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
