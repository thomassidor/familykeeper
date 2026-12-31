// Fetches records that an archive gives away as one big zip file (a pack's "fetch", packs/records/*.json) and makes sets of
// the chosen ones, without anybody's computer in between: familykeeper records fetch, and the button under Sources.
//
//   fetchPacks()                    the packs that can be fetched, with their sets
//   fetchRecords(db, { … })         do it: takes minutes and much processor time, so the site runs it as a process of its own
//   fetchState(db)                  how far it is, for the page (a small file beside the sets, as another process writes it)
//   interrupted(db)                 when the site starts: what ran before does not run any more
//
// The zip is read as it streams in, and only the chosen files are kept, packed. Then they are unpacked and made into sets one
// at a time, so that the disk needs room for one unpacked census, not for all. What was fetched is used again after a stop.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { recordPacks } from './record-packs.mjs';
import { recordsDir, hasFts, NO_FTS } from './records.mjs';
import { importRecords } from './records-import.mjs';

const MB = 1048576;
const stateFile = (db, name) => path.join(recordsDir(db), `${name}.json`);
const workDir = (db) => path.join(recordsDir(db), 'fetching');

/** The packs whose records can be fetched: [{ pack, title, terms, credit, address, in: { language: { title, terms } }, mb, sets: [{ set, year, mb }] }]. */
export function fetchPacks() {
  return recordPacks().filter((p) => p.pack && /^(https:|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(p.fetch?.url || '') && p.fetch.sets?.length)
    .map((p) => ({ pack: p.pack, title: p.title, terms: p.terms || null, credit: p.credit || null, address: p.address || null, in: p.in || {}, mb: p.fetch.mb || null, sets: p.fetch.sets.map(({ set, year, mb }) => ({ set, year, mb })) }));
}

/** How far a fetch is, or how the last one ended: { pack, sets, phase: download | make | done | failed | stopped, … }; null when there was none. */
export const fetchState = (db) => readState(db);
/** What a process of its own wrote about how far it is; name: another one than the fetching (census-match.mjs). */
export function readState(db, name = 'fetching') {
  try { return JSON.parse(fs.readFileSync(stateFile(db, name), 'utf8')); } catch { return null; }
}
export const isFetching = (state) => ['download', 'make'].includes(state?.phase);

/** The first state, for the one who starts the process (pid) that does it: the page shows it at once. */
export const starts = (db, { pack, sets, pid }) => writeState(db, { pack, sets, pid, phase: 'download', part: 0, startedAt: new Date().toISOString(), finished: [] });

export function writeState(db, state, name = 'fetching') {
  const f = stateFile(db, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.part`, JSON.stringify({ ...state, at: new Date().toISOString() }));
  // on Windows a reader may have it open just then: the next one is soon
  try { fs.renameSync(`${f}.part`, f); } catch { fs.rmSync(`${f}.part`, { force: true }); }
}

/** A fetch that was going on is over: the site was restarted, or somebody stopped it. (One in a terminal says so itself, a second later.) */
export function interrupted(db, { phase = 'stopped' } = {}) {
  const s = fetchState(db);
  if (isFetching(s)) writeState(db, { ...s, phase });
  // what was fetched waits two days for somebody to go on
  try { if (Date.now() - fs.statSync(workDir(db)).mtimeMs > 2 * 86400e3) clearFetched(db); } catch { /* there is nothing */ }
}
/** Throw away what was fetched but not made into a set. */
export const clearFetched = (db) => fs.rmSync(workDir(db), { recursive: true, force: true });

/** Room it takes while it works: the sets, the packed files, and the biggest census unpacked with what is sorted beside it. */
const roomFor = (sets) => (sets.reduce((n, s) => n + s.mb * 1.4, 0) + Math.max(...sets.map((s) => s.mb)) * 5.5 + 512) * MB;

/** What is wrong with this wish, or null: checked before the page's process starts, and by the command. */
export function fetchProblem(db, { pack, sets }) {
  if (!hasFts()) return NO_FTS;
  const p = fetchPacks().find((x) => x.pack === pack);
  if (!p) return 'There are no such records to fetch.';
  const wanted = p.sets.filter((s) => sets?.includes(s.set));
  if (!wanted.length || wanted.length !== new Set(sets).size) return 'Choose which years to fetch.';
  fs.mkdirSync(recordsDir(db), { recursive: true });
  const { bavail, bsize } = fs.statfsSync(recordsDir(db));
  if (bavail * bsize < roomFor(wanted)) return 'There is not enough room on the disk for this. Choose fewer years.';
  return null;
}

// ---------- a zip that streams in ----------

/** The bytes of a stream, asked for by number. */
class Feed {
  constructor(chunks) { this.it = chunks[Symbol.asyncIterator](); this.buf = Buffer.alloc(0); this.total = 0; }
  async more() {
    const { value, done } = await this.it.next();
    if (done) throw new Error('The download ended too early.');
    this.total += value.length;
    this.buf = this.buf.length ? Buffer.concat([this.buf, value]) : Buffer.from(value.buffer, value.byteOffset, value.length);
  }
  async has(n) { while (this.buf.length < n) await this.more(); }
  async take(n) {
    await this.has(n);
    const x = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return x;
  }
}

/** Reads one packed file to its end, which only unpacking finds: { size, packed, crc }. keep: a file handle for the packed bytes. */
async function readPacked(feed, keep) {
  const inflate = zlib.createInflateRaw({ chunkSize: 256 * 1024 });
  let size = 0, crc = 0, fed = 0, over = false;
  const read = (async () => { for await (const x of inflate) { crc = zlib.crc32(x, crc); size += x.length; } over = true; })();
  read.catch(() => {});
  while (!over) {
    if (!feed.buf.length) await feed.more();
    const x = feed.buf;
    feed.buf = Buffer.alloc(0);
    fed += x.length;
    if (keep) await keep.writeFile(x);   // from where it is
    // written when all of it was unpacked; when the file ends within it, only the reader says so
    await Promise.race([new Promise((ok) => { inflate.write(x, () => ok()); }), read]);
    if (inflate.bytesWritten < fed) { await read; feed.buf = x.subarray(x.length - (fed - inflate.bytesWritten)); }
  }
  await read;
  if (keep) await keep.truncate(inflate.bytesWritten);
  return { size, packed: inflate.bytesWritten, crc };
}

/**
 * Goes through a zip as it streams in and keeps the files named in want (a Set of names without their folders), packed, as
 * <dir>/<name>.packed. Returns the names it got; it stops reading at the last of them.
 */
export async function pickFromZip(chunks, want, dir, onBytes = () => {}) {
  const feed = new Feed((async function* () { let n = 0; for await (const x of chunks) { n += x.length; onBytes(n); yield x; } })());
  const got = new Set();
  try {
    while (got.size < want.size) {
      const sig = (await feed.take(4)).toString('latin1');
      if (sig !== 'PK\x03\x04') break;   // the list at the end of the zip
      const h = Buffer.from(await feed.take(26));
      const flags = h.readUInt16LE(2), method = h.readUInt16LE(4), extraLength = h.readUInt16LE(24);
      let crc = h.readUInt32LE(10), packed = h.readUInt32LE(14);
      const name = (await feed.take(h.readUInt16LE(22))).toString('utf8').split(/[\\/]/).at(-1), extra = Buffer.from(await feed.take(extraLength));
      const later = Boolean(flags & 8), kept = want.has(name) && !got.has(name);
      if (flags & 1) throw new Error('The archive\'s file is locked with a password.');
      if (packed === 0xffffffff) {   // a big file: its size is in the extra field, after the size unpacked
        for (let i = 0; i + 4 <= extra.length; i += 4 + extra.readUInt16LE(i + 2)) if (extra.readUInt16LE(i) === 1) packed = Number(extra.readBigUInt64LE(i + 4 + (h.readUInt32LE(18) === 0xffffffff ? 8 : 0)));
      }
      if (method === 0 && !later && !kept) {
        for (let left = packed; left;) { if (!feed.buf.length) await feed.more(); left -= (await feed.take(Math.min(left, feed.buf.length))).length; }
        continue;
      }
      if (method !== 8) throw new Error(`The archive's file is packed in a way that is not known (${method}).`);
      const file = path.join(dir, `${name}.packed`), keep = kept ? await fs.promises.open(`${file}.part`, 'w') : null;
      let r;
      try { r = await readPacked(feed, keep); } finally { await keep?.close(); }
      if (later) {
        let d = await feed.take(4);
        if (d.toString('latin1') === 'PK\x07\x08') d = await feed.take(4);
        crc = d.readUInt32LE(0);
        // its two sizes are of four bytes each, or of eight; for an empty file only what comes next tells
        const sizes = await feed.take(8);
        await feed.has(2);
        if (r.size ? sizes.readUInt32LE(4) !== r.size % 2 ** 32 : feed.buf.toString('latin1', 0, 2) !== 'PK') await feed.take(8);
      }
      if (crc !== r.crc) throw new Error('The download is damaged. Try again.');
      if (kept) { fs.renameSync(`${file}.part`, file); got.add(name); }
    }
  } finally { await feed.it.return?.(); }
  return got;
}

/**
 * Fetch the chosen sets of a pack and put them beside the database. by: who agreed to the terms. onState: each new state.
 * Returns the last state (phase done); throws when it fails, with the state (phase failed) kept for the page.
 */
export async function fetchRecords(db, { pack, sets, by = 'cli', fetchImpl = fetch, onState = () => {} }) {
  const wrong = fetchProblem(db, { pack, sets });
  if (wrong) throw new Error(wrong);
  if (isFetching(fetchState(db)) && fetchState(db).pid !== process.pid && processAlive(fetchState(db).pid)) throw new Error('Records are being fetched already.');
  const { fetch: from, title } = recordPacks().find((x) => x.pack === pack);
  const wanted = from.sets.filter((s) => sets.includes(s.set)), dir = workDir(db);
  let state = { pack, title, sets: wanted.map((s) => s.set), by, pid: process.pid, phase: 'download', part: 0, startedAt: new Date().toISOString(), finished: [] }, wrote = 0;
  const say = (more, now = true) => {
    state = { ...state, ...more };
    if (!now && Date.now() - wrote < 1000) return;
    wrote = Date.now();
    writeState(db, state);
    onState(state);
  };
  // what SQLite sorts goes beside the sets: /tmp can be a small one, in memory
  process.env.SQLITE_TMPDIR ||= dir;
  try {
    fs.mkdirSync(dir, { recursive: true });
    say({});
    const files = wanted.flatMap((s) => [s.file, s.with].filter(Boolean));
    const missing = new Set(files.filter((f) => !fs.existsSync(path.join(dir, `${f}.packed`))));
    if (missing.size) {
      const stop = new AbortController();
      const res = await fetchImpl(from.url, { redirect: 'follow', signal: stop.signal, headers: { 'User-Agent': 'familykeeper' } });
      if (!res.ok) throw new Error(`The archive answered ${res.status}. Try again later.`);
      const got = await pickFromZip(res.body, missing, dir, (n) => say({ part: Math.min(0.99, n / (from.mb * MB)) }, false));
      stop.abort();
      if (got.size < missing.size) throw new Error(`The archive's file has no ${[...missing].filter((f) => !got.has(f)).join(', ')}.`);
    }
    for (const s of wanted) {
      say({ phase: 'make', set: s.set, part: 0 });
      const csv = [];
      try {
        for (const f of [s.file, s.with].filter(Boolean)) {
          const out = path.join(dir, f);
          csv.push(out);
          await pipeline(fs.createReadStream(`${out}.packed`), zlib.createInflateRaw(), fs.createWriteStream(out));
        }
        const r = await importRecords({ file: csv[0], second: csv[1] || null, set: s.set, dir: recordsDir(db), onProgress: (p) => say({ part: p.step === 'rows' ? 0.3 + p.part * 0.6 : p.step === 'second' ? 0.05 : 0.92 }) });
        say({ finished: [...state.finished, { set: r.set, records: r.kept, bytes: r.bytes }] });
      } finally { for (const f of csv) fs.rmSync(f, { force: true }); }
      for (const f of csv) fs.rmSync(`${f}.packed`, { force: true });
    }
    clearFetched(db);
    say({ phase: 'done', part: 1, set: null });
    return state;
  } catch (e) {
    say({ phase: 'failed', error: e.message });
    throw e;
  }
}

export function processAlive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
