// The disk, database and overlay data folders must behave the same: the pipeline's output
// depends on what list() returns and in which order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { diskVfs, dbVfs, overlayVfs, cleanRel, nameOrder } from '../core/vfs.mjs';
import { tmpdir } from './helpers.mjs';

const FILES = {
  'a.json': '{"a":1}',
  'research/plan.json': '{}',
  'research/z-group.json': '{"group":"z"}',
  'research/B-group.json': '{"group":"B"}',
  'research/images/g/x_1.jpg': 'jpegbytes',
  'research/images/g/x-1.jpg': 'otherbytes',
  'researchers.txt': 'not inside research/',
  'capture/source/tgn/tgn_I10.htm': '<p>10</p>',
  'capture/source/tgn/tgn_I2.htm': '<p>2</p>',
};

function both() {
  const dir = tmpdir('vfs');
  for (const [rel, body] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  const db = openDb(path.join(tmpdir('vfsdb'), 't.fkdb'));
  const v = dbVfs(db);
  for (const [rel, body] of Object.entries(FILES)) v.write(rel, body);
  return { disk: diskVfs(dir), db: v, close: () => db.close() };
}

test('disk and database folders list, read and size the same', () => {
  const { disk, db, close } = both();
  for (const dir of ['', 'research', 'research/images', 'research/images/g', 'capture/source/tgn', 'nope']) {
    assert.deepEqual(db.list(dir), disk.list(dir), `list(${dir})`);
  }
  assert.deepEqual(db.list('research'), ['B-group.json', 'images', 'plan.json', 'z-group.json']);
  for (const rel of Object.keys(FILES)) {
    assert.equal(db.text(rel), disk.text(rel));
    assert.equal(db.size(rel), disk.size(rel));
    assert.equal(db.exists(rel), true);
  }
  assert.equal(db.read('missing.json'), null);
  assert.equal(disk.read('missing.json'), null);
  assert.equal(db.exists('research'), false, 'a folder is not a file in the database');
  close();
});

test('the overlay shows writes without touching the folder underneath', () => {
  const { db, close } = both();
  const ov = overlayVfs(db);
  ov.write('research/capture-dk.json', '{"group":"capture-dk"}');
  assert.ok(ov.list('research').includes('capture-dk.json'));
  assert.equal(ov.json('research/capture-dk.json').group, 'capture-dk');
  assert.equal(db.exists('research/capture-dk.json'), false);
  assert.equal(ov.text('a.json'), '{"a":1}');
  close();
});

test('paths cannot leave the folder', () => {
  for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:/Windows', '', '..']) assert.equal(cleanRel(bad), null, bad);
  assert.equal(cleanRel('a\\b/./c.json'), 'a/b/c.json');
  const { disk, db, close } = both();
  assert.equal(disk.read('../package.json'), null);
  assert.equal(db.read('../package.json'), null);
  assert.throws(() => db.write('../x', 'y'));
  close();
});

test('name order is the NTFS order the golden tree was built with', () => {
  assert.deepEqual(['tgn_I2.htm', 'tgn_I10.htm', 'tgn_i3.htm', 'TGN_a.htm'].sort(nameOrder), ['TGN_a.htm', 'tgn_I10.htm', 'tgn_I2.htm', 'tgn_i3.htm']);
  assert.deepEqual(['x_1.jpg', 'x-1.jpg', 'xa.jpg'].sort(nameOrder), ['x-1.jpg', 'xa.jpg', 'x_1.jpg']);
});

test('identical files are stored once', () => {
  const db = openDb(path.join(tmpdir('dedupe'), 't.fkdb'));
  const v = dbVfs(db);
  v.write('one.jpg', 'same'); v.write('two/one.jpg', 'same');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM blobs').get().n, 1);
  v.remove('one.jpg');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM blobs').get().n, 1);
  v.remove('two/one.jpg');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM blobs').get().n, 0, 'orphaned bytes are removed');
  db.close();
});
