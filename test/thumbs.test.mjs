// Thumbnails on demand (server/thumbs.mjs): made once from the database's photo, kept by content
// hash and size, the original when there is no image to shrink. Made-up pictures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { dbVfs, sha256 } from '../core/vfs.mjs';
import { createThumbs, thumbFile, THUMB_SIZES } from '../server/thumbs.mjs';
import { tmpdir } from './helpers.mjs';

const picture = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg().toBuffer();

test('a thumbnail is made once per photo and size, no bigger than asked, and kept by content hash', async () => {
  const dir = tmpdir('thumbs');
  const v = dbVfs(openDb(path.join(dir, 't.fkdb')));
  const big = await picture(2000, 1000);
  v.write('media/photos/big.jpg', big);
  v.write('media/photos/copy.jpg', big);   // the same picture under another name: the same thumbnail
  v.write('media/photos/tiny.png', await sharp({ create: { width: 40, height: 30, channels: 3, background: '#fff' } }).png().toBuffer());
  v.write('media/docs/letter.pdf', Buffer.from('%PDF-1.4 not an image'));
  v.write('media/photos/broken.jpg', Buffer.from('not a jpeg at all'));
  const cache = path.join(dir, 'cache');
  const thumbs = createThumbs({ vfs: v, cacheDir: cache });

  const [sm, sm2, md] = await Promise.all([thumbs.get('media/photos/big.jpg', THUMB_SIZES.sm), thumbs.get('media/photos/big.jpg', THUMB_SIZES.sm), thumbs.get('media/photos/big.jpg', THUMB_SIZES.md)]);
  assert.equal(sm, thumbFile(cache, sha256(big), THUMB_SIZES.sm));
  assert.equal(sm2, sm);
  assert.equal(md, path.join(cache, 'thumbs', `${sha256(big)}.jpg`));   // the built site's name for the md size
  const meta = await sharp(sm).metadata();
  assert.equal(meta.width, THUMB_SIZES.sm);
  assert.equal(meta.height, THUMB_SIZES.sm / 2);
  assert.equal((await sharp(md).metadata()).width, THUMB_SIZES.md);

  const mtime = fs.statSync(sm).mtimeMs;
  assert.equal(await thumbs.get('media/photos/copy.jpg', THUMB_SIZES.sm), sm);
  assert.equal(fs.statSync(sm).mtimeMs, mtime);                         // not made again

  assert.equal((await sharp(await thumbs.get('media/photos/tiny.png', THUMB_SIZES.md)).metadata()).width, 40);   // never enlarged
  assert.equal(await thumbs.get('media/docs/letter.pdf', THUMB_SIZES.sm), null);
  assert.equal(await thumbs.get('media/photos/missing.jpg', THUMB_SIZES.sm), null);
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await thumbs.get('media/photos/broken.jpg', THUMB_SIZES.sm), null); } finally { console.warn = warn; }
  assert.deepEqual(fs.readdirSync(path.join(cache, 'thumbs')).filter((f) => f.endsWith('.tmp')), []);
});
