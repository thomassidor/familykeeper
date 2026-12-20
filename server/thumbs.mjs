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

/** Where the thumbnail of the photo with this content hash is kept. md keeps the built site's old name. */
export function thumbFile(cacheDir, sha256, size) {
  return path.join(cacheDir, 'thumbs', size === THUMB_SIZES.md ? `${sha256}.jpg` : `${sha256}-${size}.jpg`);
}

/** Make one thumbnail from the image's bytes; written to a temporary name first, so a half-written file is never served. */
export async function makeThumb(bytes, dest, size) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    // failOn none: a scan cut short at the end still makes a thumbnail of what is there
    await openImage(bytes, { failOn: 'none' }).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: size > THUMB_SIZES.md ? 85 : 80 }).toFile(tmp);
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Thumbnails on demand for the server. `vfs` is the data folder (core/vfs.mjs). `get(rel, size)`
 * resolves to the thumbnail's file path, or null when there is none to be had (not an image, or
 * it could not be read): then the photo itself is sent. A few are made at a time, each only once.
 */
export function createThumbs({ vfs, cacheDir, parallel = Math.max(1, Math.min(4, os.availableParallelism() - 1)) }) {
  const inFlight = new Map();   // dest -> promise
  const failed = new Set();     // content hashes of photos sharp could not read: not tried again until restart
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

  function get(rel, size) {
    if (!THUMBABLE.test(rel)) return Promise.resolve(null);
    const meta = vfs.meta(rel);
    if (!meta) return Promise.resolve(null);
    const dest = thumbFile(cacheDir, meta.sha256, size);
    if (failed.has(meta.sha256)) return Promise.resolve(null);
    if (fs.existsSync(dest)) return Promise.resolve(dest);
    if (inFlight.has(dest)) return inFlight.get(dest);
    const p = schedule(async () => {
      if (fs.existsSync(dest)) return dest;
      const bytes = vfs.read(rel);
      if (!bytes) return null;
      await makeThumb(bytes, dest, size);
      return dest;
    }).catch((e) => {
      if (!failed.has(meta.sha256)) console.warn(`thumbnail failed: ${rel}: ${e.message}`);
      failed.add(meta.sha256);
      return null;
    }).finally(() => inFlight.delete(dest));
    inFlight.set(dest, p);
    return p;
  }

  /** Make the missing thumbnails of these photos in the background, one at a time, so the first visit to a photo-heavy page is quick too. */
  async function warm(rels) {
    for (const rel of rels) for (const size of WARM_SIZES) {
      // wait while pages are asking for thumbnails: they come first
      while (running || queue.length) await new Promise((r) => setTimeout(r, 250));
      await get(rel, size);
    }
  }

  return { get, warm, sizes: THUMB_SIZES };
}
