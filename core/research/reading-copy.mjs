// A PDF that fetch_page got, shown in the browser by this site.
//
// fetch_page cannot read a PDF, and many sites send theirs as a download: opened in the owner's Chrome it is saved on
// their computer and opened in another program, where the researcher cannot see it. So the copy fetched already is
// shown at <site>/reading/<token>.pdf for a while. That asks the archive for nothing more.
// The token is the only key (128 random bits; the page needs no sign-in, as the browser may have none here). The copies
// are kept in memory, a few at a time, and only by the site itself: elsewhere there is no address to give.
//
//   keepReadingCopy(db, { task, url, body })   the path of its copy, or null when it is too large to keep
//   readingCopy(db, path)                      { body } while it is kept, else null
//   isReadingPath(path)
import crypto from 'node:crypto';

export const HOURS = 2;
const COPIES = 12, BYTES = 60e6, copies = new WeakMap();
const PATH = /^\/reading\/([A-Za-z0-9_-]{22})\.pdf$/;

const kept = (db, now) => (copies.get(db) || []).filter((x) => now - x.at < HOURS * 36e5);

export function keepReadingCopy(db, { task, url, body }, now = Date.now()) {
  if (body.length > BYTES) return null;
  const before = kept(db, now), same = before.find((x) => x.task === task && x.url === url);
  const x = { task, url, at: now, token: same?.token || crypto.randomBytes(16).toString('base64url'), body };
  let bytes = 0;
  copies.set(db, [x, ...before.filter((y) => y !== same)].slice(0, COPIES).filter((y) => (bytes += y.body.length) <= BYTES));
  return `/reading/${x.token}.pdf`;
}

export const isReadingPath = (path) => PATH.test(path);

export function readingCopy(db, path, now = Date.now()) {
  const token = PATH.exec(path)?.[1], list = kept(db, now);
  if (copies.has(db)) copies.set(db, list);
  const x = token && list.find((y) => y.token === token);
  return x ? { body: x.body } : null;
}
