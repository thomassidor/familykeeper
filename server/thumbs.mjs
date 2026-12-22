// Small copies of photos, for the pages that show hundreds at once (the full tree, the timeline,
// the image cloud). The live server (--dev) makes one the first time it is asked for
// (`/data/<photo>?thumb=sm|md|lg`) and keeps it in the cache folder, named by the photo's content
// hash and the size, so a changed photo gets a new one. The built site makes the md size at build
// time into the same cache (scripts/build-site.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openImage } from './image.mjs';

/**
 * Longest side in pixels. sm: portraits and small photos; md: everything else (the built site's size);
 * lg: a photo opened on its own (the lightbox), instead of a scan of many megabytes.
 */
export const THUMB_SIZES = { sm: 160, md: 480, lg: 1600 };
/** The sizes made ahead of time for every photo; lg only when a photo is opened. */
const WARM_SIZES = [THUMB_SIZES.sm, THUMB_SIZES.md];
export const THUMBABLE = /\.(jpe?g|png|gif|bmp|webp|tiff?)$/i;

/**
 * How much wider than the marked face its picture is: the head and the shoulders. It is part of the picture's file
 * name and (FACE_ROOM in site/js/data.js, the same number) of its address, so another width shows at once.
 */
export const FACE_ROOM = 2.5;
const perMille = (v) => Math.round(v * 1000);

/** The square around a face: `box` { x, y, w, h } in fractions of a picture of `width` x `height`; never outside it. */
export function faceSquare(width, height, { x, y, w, h }) {
  const side = Math.max(1, Math.min(width, height, Math.round(FACE_ROOM * Math.max(w * width, h * height))));
  const at = (centre, whole) => Math.round(Math.min(whole - side, Math.max(0, centre * whole - side / 2)));
  return { left: at(x + w / 2, width), top: at(y + h / 2, height), width: side, height: side };
}

/**
 * Where the thumbnail of the photo with this content hash is kept. md keeps the built site's old name.
 * With `box`, the picture of the face there, which has a name of its own: a moved box makes a new one.
 */
export function thumbFile(cacheDir, sha256, size, box = null) {
  if (box) return path.join(cacheDir, 'thumbs', `${sha256}-face${FACE_ROOM}-${[box.x, box.y, box.w, box.h].map(perMille).join('-')}-${size}.jpg`);
  return path.join(cacheDir, 'thumbs', size === THUMB_SIZES.md ? `${sha256}.jpg` : `${sha256}-${size}.jpg`);
}

/**
 * Make one thumbnail from the image's bytes, of the whole photo or (with `box`) of the face there; written to a
 * temporary name first, so a half-written file is never served.
 */
export async function makeThumb(bytes, dest, size, box = null) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    // failOn none: a scan cut short at the end still makes a thumbnail of what is there
    let image = openImage(bytes, { failOn: 'none' }).rotate();
    if (box) {
      // the box is on the photo as it is shown: turned the way the camera says
      const meta = await openImage(bytes, { failOn: 'none' }).metadata();
      const { width, height } = meta.autoOrient || meta;
      image = image.extract(faceSquare(width, height, box));
    }
    await image.resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: size > THUMB_SIZES.md ? 85 : 80 }).toFile(tmp);
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Thumbnails on demand for the server. `vfs` is the data folder (core/vfs.mjs). `get(rel, size, box)`
 * (`box`: only the face there) resolves to the thumbnail's file path, or null when there is none to be had
 * (not an image, or it could not be read): then the photo itself is sent. A few are made at a time, each only once.
 */
export function createThumbs({ vfs, cacheDir, parallel = Math.max(1, Math.min(4, os.availableParallelism() - 1)) }) {
  const inFlight = new Map();   // dest -> promise
  const failed = new Set();     // files sharp could not make: not tried again until restart
  const queue = [];
  let running = 0;
  const pump = () => {
    while (running < parallel && queue.length) {
      const job = queue.shift();
      running++;
      job().finally(() => { running--; pump(); });
    }
  };
  const schedule = (fn) => new Promise((resolve, reject) => { queue.push(() => fn().then(resolve, reject)); pump(); });

  function get(rel, size, box = null) {
    if (!THUMBABLE.test(rel)) return Promise.resolve(null);
    const meta = vfs.meta(rel);
    if (!meta) return Promise.resolve(null);
    const dest = thumbFile(cacheDir, meta.sha256, size, box);
    if (failed.has(dest)) return Promise.resolve(null);
    if (fs.existsSync(dest)) return Promise.resolve(dest);
    if (inFlight.has(dest)) return inFlight.get(dest);
    const p = schedule(async () => {
      if (fs.existsSync(dest)) return dest;
      const bytes = vfs.read(rel);
      if (!bytes) return null;
      await makeThumb(bytes, dest, size, box);
      return dest;
    }).catch((e) => {
      console.warn(`thumbnail failed: ${rel}: ${e.message}`);
      failed.add(dest);
      return null;
    }).finally(() => inFlight.delete(dest));
    inFlight.set(dest, p);
    return p;
  }

  /**
   * Make the missing thumbnails of these photos ({ rel, box }) in the background, one at a time, so the first
   * visit to a photo-heavy page is quick too.
   */
  async function warm(photos) {
    for (const { rel, box } of photos) for (const size of WARM_SIZES) {
      // wait while pages are asking for thumbnails: they come first
      while (running || queue.length) await new Promise((r) => setTimeout(r, 250));
      await get(rel, size, box);
    }
  }

  return { get, warm, sizes: THUMB_SIZES };
}
