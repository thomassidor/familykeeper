import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { prepareImage, normalizeObservations } from '../server/dating/analyze.mjs';
import { tmpdir } from './helpers.mjs';

test('an analysis keeps the size of the picture, not the picture', async () => {
  const jpeg = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#a98' } }).jpeg().toBuffer();
  const img = await prepareImage(jpeg);
  assert.ok(img.buffer.length > 0);
  const obs = normalizeObservations({ people: [{ ref: 'P1', identification: 'likely', box: { x: 40, y: 30, w: 80, h: 60 } }] }, { P1: 'a' }, img);
  assert.deepEqual(obs.imageSize, { width: 400, height: 300 });
  assert.deepEqual(obs.people[0].boxNorm, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  assert.equal(normalizeObservations({ people: [] }, {}, null).imageSize, null);
});

test('pictures kept in older analyses are taken out, and the rest of each stays', () => {
  const file = path.join(tmpdir('runs'), 'family.fkdb');
  let db = openDb(file);
  const kept = { people: [{ ref: 'P1' }], overall: { year: 1921 }, refs: { P1: 'a' } };
  db.addRun('with', { model: 'm', observations: { ...kept, imageSize: { buffer: Buffer.alloc(5000, 200), width: 400, height: 300 } } });
  db.addRun('without', { model: 'm', observations: { ...kept, imageSize: { width: 40, height: 30 } } });
  db.addRun('failed', { error: 'no answer' });
  db.raw.prepare("INSERT INTO dating_runs (media_key, created_at, observations, error) VALUES ('odd', '2026-01-01', 'not json', 'x')").run();
  db.raw.exec('DELETE FROM schema_migrations WHERE version >= 14');
  db.close();

  db = openDb(file);
  assert.deepEqual(db.latestRun('with').observations, { ...kept, imageSize: { width: 400, height: 300 } });
  assert.deepEqual(db.latestRun('without').observations, { ...kept, imageSize: { width: 40, height: 30 } });
  assert.equal(db.runsFor('failed')[0].error, 'no answer');
  assert.equal(db.raw.prepare("SELECT observations o FROM dating_runs WHERE media_key = 'odd'").get().o, 'not json');
  db.close();
});
