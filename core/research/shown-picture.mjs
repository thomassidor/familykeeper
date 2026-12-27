// A picture of what the research browser shows, kept with a task.
//
// Some viewers put a scan together from hundreds of tiles, so no address gives the picture, and fetch_image has nothing to
// fetch. The browser then sends the picture it shows a researcher: fetch_image (from_browser) notes the name it is to have and
// signs a pass with an address of this site, and the browser's look sends the picture there. The archive is asked for nothing.
// The address holds a secret (128 random bits), works once and for a few minutes, and takes one JPEG. The offers are kept
// in memory by the site itself: elsewhere there is no address to give.
//
//   offerPicture(db, { task, ...picture })   the path that takes it
//   isPicturePath(path)
//   takeOffer(db, path)                      what was offered there, once, or null
import crypto from 'node:crypto';

export const MINUTES = 5, MAX_BYTES = 12 * 1048576;
const PATH = /^\/shown\/([A-Za-z0-9_-]{22})$/, OFFERS = 60, offers = new WeakMap();

const open = (db, now) => (offers.get(db) || []).filter((x) => now - x.at < MINUTES * 60_000);

export function offerPicture(db, picture, now = Date.now()) {
  const token = crypto.randomBytes(16).toString('base64url');
  offers.set(db, [{ ...picture, at: now, token }, ...open(db, now)].slice(0, OFFERS));
  return `/shown/${token}`;
}

export const isPicturePath = (path) => PATH.test(path);

export function takeOffer(db, path, now = Date.now()) {
  const token = PATH.exec(path)?.[1], list = open(db, now), x = token && list.find((y) => y.token === token);
  offers.set(db, list.filter((y) => y !== x));
  return x || null;
}
