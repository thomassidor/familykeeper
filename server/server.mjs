#!/usr/bin/env node
// The familykeeper web server: sign-in (everyone has their own code, with a role),
// the site, editing people (contributors and admins, once the tree is kept in the database), and the
// admin API.
//
//   node server/server.mjs            serves site/ and /data/ (the tree, photos) straight from the database,
//                                     so a change shows at once
//   node server/server.mjs --static   serves a site built with `familykeeper build` (dist/) instead
//                                     (--dev: the same as the default, kept for older scripts)
//   options: --db <file>  --port 5175  --host 127.0.0.1   (use --host 0.0.0.0 to reach it from other
//            devices; put it behind HTTPS before exposing it to the internet)
//            --trust-proxy loopback|private|none|<addresses>   which reverse proxies may say, in
//            X-Forwarded-For, where a request came from (default loopback; also TRUST_PROXY)
//            --base /demo   the path the site is under, when it is not at the root of its domain (also
//            BASE_PATH). The proxy passes the path on as it is.
//
// The database is found as described in core/config.mjs. Everything under /data/ (the tree, photos,
// research files) comes from it. Add people who sign in with: familykeeper user add <name> --role admin,
// or on Admin → Users.
//
// `familykeeper demo` starts this server as a public demo (core/demo.mjs, publicDemo): on a new database
// with the made-up family, where anyone looks around as a guest. A guest is nobody's account: a cookie
// that says "guest", with a viewer's rights to read. Nothing but reading is answered, and nobody can
// sign in, so there is no admin, no password to change and nothing that costs money to start.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createService } from './service.mjs';
import { createAuth, createLimiter, atLeast, may } from './auth.mjs';
import { cookie, isSecure, limitKey, parseCookies, proxyTrust } from 'keeperkit/http';
import { createPeopleApi } from './people.mjs';
import { isStored, startEmptyTree } from '../core/tree-store.mjs';
import { explain, folderProblem } from '../core/explain.mjs';
import { createSetupApi, setupOpen, siteUrlFromEnv } from './setup.mjs';
import { isReadingPath, readingCopy } from '../core/research/reading-copy.mjs';
import { isPicturePath, takeOffer, MAX_BYTES } from '../core/research/shown-picture.mjs';
import { keepShown } from '../core/research/tools.mjs';
import { ToolError } from '../core/research/fetcher.mjs';
import { createUsersApi } from './admin-users.mjs';
import { resolveConfig } from '../core/config.mjs';
import { offerCount, offeredBy } from '../core/offers.mjs';
import { createDataApi, readRaw } from './admin-data.mjs';
import { cleanRel } from '../core/vfs.mjs';
import { siteConfig } from '../core/site-config.mjs';
import { languageCode } from '../core/languages.mjs';
import { translator } from '../core/research/translate.mjs';
import { createThumbs, THUMBABLE } from './thumbs.mjs';
import { backupState } from '../core/backup-schedule.mjs';
import { createConnect } from './connect.mjs';
import { aiError, aiState } from './llm.mjs';
import { publicDemo, freshenDemo } from '../core/demo.mjs';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const DEMO = publicDemo.on;
const CONFIG = DEMO ? publicDemo.config : resolveConfig();
// live (the default): the site from site/ and the data from the database, so every change shows at
// once. --static: a site built with `familykeeper build` (dist/), which shows changes after the next build.
const LIVE = DEMO || !args.includes('--static');
if (!LIVE && !fs.existsSync(path.join(CONFIG.distDir, 'index.html'))) {
  console.error(`--static: there is no built site in ${CONFIG.distDir}. Run "familykeeper build" first, or serve without --static.`);
  process.exit(1);
}
let PORT = Number(opt('port', process.env.PORT || 5175));   // 0: any free port; the start line says which
const HOST = opt('host', process.env.HOST || '127.0.0.1');
const BASE = basePath(opt('base', process.env.BASE_PATH || ''));
const TRUST_PROXY = opt('trust-proxy', process.env.TRUST_PROXY || 'loopback');

const NEW_DB = !DEMO && !fs.existsSync(CONFIG.db);
const svc = createService(CONFIG.db);
const auth = createAuth(svc.db, { cookiePath: `${BASE}/` });
const limiter = createLimiter();
const thumbs = createThumbs({ vfs: svc.vfs, cacheDir: CONFIG.cacheDir });

// A new database: an empty tree kept in it, so the site works from the first page on (what `familykeeper
// init` does too).
if (!DEMO && !auth.listUsers().length && !isStored(svc.db) && !svc.vfs.paths().length) startEmptyTree(svc.db, { actor: 'server' });
// ... and an owner: whoever reads the link printed here (at every start until someone used it) becomes the
// first admin. Nobody else can: the site shows nothing without it.
const owner = DEMO ? null : await auth.ownerSetup();
if (owner?.made) svc.db.audit('server', 'user.add', 'user', owner.user.id, { name: owner.user.name, role: owner.user.role });   // never the code

// Nobody can sign in as admin in a database that had people in it (the last admin was turned off by hand, say):
// make an admin account and write its code to a private file (never printed).
if (!DEMO && !auth.hasAdmin()) {
  const { user, code } = await auth.addUser({ name: 'Admin', role: 'admin', note: 'Made on first start. Rename it to yourself.' }, 'server');
  svc.db.audit('server', 'user.add', 'user', user.id, { name: user.name, role: user.role });   // never the code
  const file = path.join(CONFIG.cacheDir, 'sign-in-code.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `An admin account made on first start. Sign in with this code, then delete this file.\nA new one: familykeeper user reset-code ${user.id}\n\n  ${code}\n`, { mode: 0o600 });
  console.log(`No admin account yet: made one and wrote its sign-in code to ${file} (read it, then delete the file)`);
}

const mounts = LIVE
  ? [['/', path.join(ROOT, 'site')]]
  : [['/', CONFIG.distDir]];
const PUBLIC = new Set(['/login.html', '/js/login.js', '/js/i18n.js', '/js/i18n/da.js', '/js/i18n/da-site.js', '/js/i18n/da-pages.js', '/js/i18n/da-more.js', '/js/i18n/da-admin.js', '/js/theme-early.js', '/img/favicon.svg']);
// the site's own fonts, which the sign-in page uses too; they hold nothing of the family
const PUBLIC_FONT = /^\/fonts\/[a-z0-9-]+\.woff2$/;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.woff2': 'font/woff2',
};
const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
  // scripts only from the site itself; photos may also come from the sites a GEDCOM links to; the map
  // under Map reads its data and lettering from OpenFreeMap (site/js/map/vector.js)
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self' https://tiles.openfreemap.org; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};
let researchApi = null, reviewApi = null, rolesApi = null;
let dataApi = null;   // made on first use (needs json/send, defined below)
let setupApi = null, usersApi = null, peopleApi = null, placesApi = null, duplicatesApi = null, mediaApi = null, memoriesApi = null, talkApi = null;

function resolveFile(urlPath) {
  for (const [prefix, dir] of mounts) {
    if (!urlPath.startsWith(prefix)) continue;
    const file = path.resolve(dir, '.' + path.posix.sep + urlPath.slice(prefix.length));
    if (file !== dir && !file.startsWith(dir + path.sep)) return null;
    return file;
  }
  return null;
}

// /data/<path> when live: the tree and the data folder from the database. `?thumb=sm|md|lg` asks for a
// smaller copy of a photo (server/thumbs.mjs); the photo itself when none can be made. With `&face=<tag id>`
// it is the face marked there, when someone confirmed it (site/js/data.js portraitUrl).
async function sendData(req, res, urlPath, thumb, face = null, { role = null, actor = null } = {}) {
  const rel = cleanRel(urlPath.slice('/data/'.length));
  if (!rel) return send(res, 403, 'Forbidden');
  const type = TYPES[path.extname(rel).toLowerCase()] || 'application/octet-stream';
  if (rel === 'tree.json') {
    const t = svc.tree();
    return sendBytes(req, res, { etag: t.etag || t.hash, type, size: Buffer.byteLength(t.json), body: () => Buffer.from(t.json, 'utf8'), key: 'tree.json' });
  }
  if (rel === 'site.json') {
    const body = Buffer.from(JSON.stringify(siteConfig(svc.db)), 'utf8');
    return sendBytes(req, res, { etag: hashOf(body), type, size: body.length, body: () => body, key: 'site.json' });
  }
  const words = /^texts-([a-z]{2,3})\.json$/.exec(rel);   // what is written in the tree, in this language
  if (words) {
    const t = svc.texts(words[1]);
    return sendBytes(req, res, { etag: t.etag, type, size: t.body.length, body: () => t.body, key: rel });
  }
  if (rel === 'places.json') {
    const p = svc.placesJson();
    return sendBytes(req, res, { etag: p.etag, type, size: p.body.length, body: () => p.body, key: 'places.json' });
  }
  const meta = svc.vfs.meta(rel);
  // a file that was taken off the tree is for admins alone; a photo that waits, for its sender and those who decide
  // (a photo sent with an answer to the research is for those who answer it)
  if (!meta || (rel.startsWith('media/removed/') && role !== 'admin')
    || (rel.startsWith('research/answers/') && !atLeast(role, 'contributor'))
    // the files the tree was made from hold what a download of the tree does, and findings that were turned down
    || ((/^(sources|research)\/.*\.(json|ged|gedcom|csv|txt)$/i.test(rel) || rel === 'corrections.json') && !atLeast(role, 'contributor'))
    || (rel.startsWith('media/waiting/') && !atLeast(role, 'contributor') && offeredBy(svc.db, rel) !== actor)) return send(res, 404, 'Not found');
  const size = thumbs.sizes[thumb];
  if (size) {
    const box = face ? svc.faceBox(face, rel) : null;
    const cut = box && await thumbs.get(rel, size, box);
    const file = cut || await thumbs.get(rel, size);
    if (file) {
      const st = await fs.promises.stat(file);
      return sendBytes(req, res, { etag: cut ? path.basename(file, '.jpg') : `${meta.sha256}-${size}`, type: 'image/jpeg', size: st.size, cache: MEDIA_CACHE,
        stream: ({ start, end }) => fs.createReadStream(file, { start, end }) });
    }
  }
  return sendBytes(req, res, { etag: meta.sha256, type, size: meta.size, cache: cacheFor(urlPath, type), key: `data:${rel}`,
    stream: (range) => svc.vfs.stream(rel, range), body: COMPRESSIBLE.test(type) && meta.size <= COMPRESS_MAX ? () => svc.vfs.read(rel) : null });
}

const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);

// Caching. Pages, the tree and other data are checked with the server on every load (an ETag, so an
// unchanged one costs a 304). The site's own files are served under /_v/<version>/ from index.html and
// kept for good (a new version is a new address). Photos and other media are content-addressed on
// the server, but their addresses are paths, so a browser keeps them for an hour and, after that,
// shows the copy it has while it checks for a new one in the background.
const REVALIDATE = 'private, no-cache';
const IMMUTABLE = 'private, max-age=31536000, immutable';
const MEDIA_CACHE = 'private, max-age=3600, stale-while-revalidate=2592000';
const cacheFor = (urlPath, type) => (urlPath.startsWith('/data/') && !COMPRESSIBLE.test(type) ? MEDIA_CACHE : REVALIDATE);

// Compression: text (the tree, scripts, styles, JSON) with brotli or gzip, as the browser accepts.
// A compressed copy is kept per content (its ETag), so the tree is compressed once per change.
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg\+xml)/;
const COMPRESS_MAX = 16 * 1048576;
function encodingFor(req) {
  const a = String(req.headers['accept-encoding'] || '');
  if (/(^|[\s,])br(?![\w-])(?!;q=0(\.0*)?(,|$))/.test(a)) return 'br';
  if (/(^|[\s,])gzip(?![\w-])(?!;q=0(\.0*)?(,|$))/.test(a)) return 'gzip';
  return null;
}
const packed = new Map();   // `${encoding}:${key}:${etag}` -> Promise<Buffer>, the most recent 300
function compressed(enc, key, etag, buf) {
  const k = `${enc}:${key}:${etag}`;
  let p = packed.get(k);
  if (p) { packed.delete(k); packed.set(k, p); return p; }
  p = new Promise((ok, no) => {
    const done = (e, out) => (e ? no(e) : ok(out));
    if (enc === 'br') zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, done);
    else zlib.gzip(buf, { level: 6 }, done);
  });
  p.catch(() => packed.delete(k));
  packed.set(k, p);
  // one key holds one version: drop the copies of its older contents
  for (const old of packed.keys()) if (old !== k && old.startsWith(`${enc}:${key}:`)) packed.delete(old);
  while (packed.size > 300) packed.delete(packed.keys().next().value);
  return p;
}
/** Whether the request's If-None-Match names this ETag (a list, weak or not, or *). */
const matches = (req, tag) => String(req.headers['if-none-match'] || '').split(',').some((x) => { x = x.trim(); return x === tag || x === `W/${tag}` || x === '*'; });

/**
 * Bytes with an ETag (the content hash), 304s and Range requests (206), streamed a chunk at a time.
 * Text is compressed when the browser accepts it and the whole of it is asked for: then `body()`
 * gives the bytes (or the stream is read), and `key` names the content for the compressed copy.
 */
async function sendBytes(req, res, { etag, type, size, body = null, stream = null, cache = REVALIDATE, key = null }) {
  const headers = { ...BASE_HEADERS, 'Cache-Control': cache, 'Accept-Ranges': 'bytes', 'Content-Type': type };
  const compressible = COMPRESSIBLE.test(type) && size > 1024 && size <= COMPRESS_MAX && (body || stream);
  if (compressible) headers.Vary = 'Accept-Encoding';
  const enc = compressible && !req.headers.range ? encodingFor(req) : null;
  if (enc) {
    const tag = `"${etag}-${enc}"`;
    headers.ETag = tag;
    if (matches(req, tag)) { res.writeHead(304, headers); return res.end(); }
    const raw = body ? body() : await readAll(stream({ start: 0, end: size - 1 }));
    const out = await compressed(enc, key || `${type}:${etag}`, etag, raw);
    res.writeHead(200, { ...headers, 'Content-Encoding': enc, 'Content-Length': out.length });
    return res.end(req.method === 'HEAD' ? undefined : out);
  }
  headers.ETag = `"${etag}"`;
  if (matches(req, headers.ETag)) { res.writeHead(304, headers); return res.end(); }
  let start = 0, end = size - 1, code = 200;
  const range = req.headers.range;
  const ifRange = req.headers['if-range'];
  if (range && (!ifRange || ifRange === headers.ETag)) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
      else { start = Math.max(0, size - Number(m[2])); end = size - 1; }
      if (start > end || start >= size) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` }); return res.end(); }
      code = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
  }
  res.writeHead(code, { ...headers, 'Content-Length': size === 0 ? 0 : end - start + 1 });
  if (req.method === 'HEAD' || size === 0) return res.end();
  if (body && !stream) return res.end(body().subarray(start, end + 1));
  const s = stream({ start, end });
  s.on('error', () => res.destroy());
  s.pipe(res);
}
const readAll = (s) => new Promise((ok, no) => { const parts = []; s.on('data', (c) => parts.push(c)); s.on('end', () => ok(Buffer.concat(parts))); s.on('error', no); });

// The site's own files under /_v/<version>/…: index.html points there, and the relative imports of the
// scripts stay under it, so a browser keeps every file until the site changes. The version is a hash
// of the names, sizes and times of the site's files (data/ left out), looked at again every 2 seconds.
let siteVer = { at: 0, v: null };
function siteVersion() {
  if (Date.now() - siteVer.at < 2000 && siteVer.v) return siteVer.v;
  const h = crypto.createHash('sha256');
  const root = mounts[0][1];
  const walk = (dir, rel) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!rel && e.name === 'data') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, `${rel}${e.name}/`);
      else { try { const st = fs.statSync(abs); h.update(`${rel}${e.name} ${st.size} ${st.mtimeMs}\n`); } catch { /* gone */ } }
    }
  };
  walk(root, '');
  siteVer = { at: Date.now(), v: h.digest('hex').slice(0, 12) };
  return siteVer.v;
}
const VERSIONED = /^\/_v\/([0-9a-f]{12})(\/.*)$/;

/** index.html with its scripts, styles, fonts and pictures under /_v/<version>/. */
async function sendIndex(req, res, file) {
  let html;
  try { html = await fs.promises.readFile(file, 'utf8'); } catch { return send(res, 404, 'Not found'); }
  const v = siteVersion();
  const body = Buffer.from(html.replace(/((?:src|href)=")(?=(?:js|css|fonts|img)\/)/g, `$1${BASE}/_v/${v}/`), 'utf8');
  return sendBytes(req, res, { etag: hashOf(body), type: TYPES['.html'], size: body.length, body: () => body, key: `index:${file}` });
}

async function sendFile(req, res, urlPath) {
  let cache = REVALIDATE;
  const ver = VERSIONED.exec(urlPath);
  if (ver) {
    urlPath = ver[2];
    // an address of an older version still answers, but is not kept: it may hold the new file
    if (ver[1] === siteVersion()) cache = IMMUTABLE;
  }
  let file = resolveFile(urlPath);
  if (!file) return send(res, 403, 'Forbidden');
  let st;
  try { st = await fs.promises.stat(file); } catch { return send(res, 404, 'Not found'); }
  if (st.isDirectory()) {
    file = path.join(file, 'index.html');
    try { st = await fs.promises.stat(file); } catch { return send(res, 404, 'Not found'); }
  }
  if (!st.isFile()) return send(res, 404, 'Not found');
  if (!ver && file === path.join(mounts[0][1], 'index.html')) return sendIndex(req, res, file);
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  if (!ver) cache = cacheFor(urlPath, type);
  // Range requests too, so videos in a built site seek
  return sendBytes(req, res, { etag: `${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}`, type, size: st.size, cache, key: `file:${file}`,
    stream: ({ start, end }) => fs.createReadStream(file, { start, end }) });
}
function send(res, code, text, headers = {}) {
  res.writeHead(code, { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}
function json(res, code, body, headers = {}) {
  const text = JSON.stringify(body);
  const h = { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers };
  // a long answer (every photo, the to-do list, the change log) is compressed, off the main thread
  const enc = text.length > JSON_COMPRESS_FROM ? encodingFor(res.req) : null;
  if (!enc) { res.writeHead(code, h); res.end(text); return; }
  const done = (e, out) => {
    if (res.destroyed || res.headersSent) return;
    if (e) { res.writeHead(code, h); res.end(text); return; }
    res.writeHead(code, { ...h, Vary: 'Accept-Encoding', 'Content-Encoding': enc, 'Content-Length': out.length });
    res.end(out);
  };
  if (enc === 'br') zlib.brotliCompress(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }, done);
  else zlib.gzip(text, done);
}
const JSON_COMPRESS_FROM = 4096;
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('bad JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}

// The reverse proxies whose X-Forwarded-For is believed. Behind a proxy every request comes from the
// proxy's address, so without this the sign-in limit would count everyone's wrong tries together.
const trustProxy = (() => {
  // "none" in a list counts for nothing, as it always did
  const list = TRUST_PROXY.split(',').map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== 'none').join(',');
  try { return proxyTrust(list || false); } catch { throw new Error(`--trust-proxy: ${TRUST_PROXY} is not loopback, private, none or addresses`); }
})();
/** Where a request came from, for the limits: the socket's address, or behind a trusted proxy the nearest one it forwarded for (IPv6: its /64). */
const callerKey = (req) => limitKey(req, { trustProxy }) || 'unknown';
// guessing at sign-in is slowed by address and by account
const signIns = auth.limitSignIns({ trustProxy });

// research from Claude anywhere: /mcp, with OAuth (server/connect.mjs); off until research.remote = 1
const connect = createConnect({ svc, auth, trustProxy, json, readJson, base: BASE,
  version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version });

/** The path the site is under, from --base or BASE_PATH: "" at the root of the domain, else "/demo". */
function basePath(given) {
  const p = String(given).trim().replace(/^\/+|\/+$/g, '');
  if (!p) return '';
  if (!/^[A-Za-z0-9_~-][A-Za-z0-9._~-]*(\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*$/.test(p)) {
    console.error(`--base: ${given} is not a path like /demo`);
    process.exit(1);
  }
  return `/${p}`;
}

// ---------- the public demo's guest ----------
const GUEST_COOKIE = 'ft_guest';
const GUEST = Object.freeze({ role: 'viewer', guest: true, setup: false, userId: null, name: 'Guest', actor: 'guest', person: null, claim: null });
/** Who sent the request. In the demo only ever the guest or nobody: no account signs in there. */
function principal(req) {
  if (!DEMO) return auth.principalFromRequest(req);
  return parseCookies(req)[GUEST_COOKIE] === '1' ? GUEST : null;
}
const guestCookie = (req, on) => cookie(GUEST_COOKIE, on ? '1' : '', { maxAge: on ? 30 * 86400 : 0, path: `${BASE}/`, secure: isSecure(req) });
/**
 * The demo's rule, before anything else looks at the request: it is only read. The two requests that are not
 * GET or HEAD come and go as a guest. True when answered here.
 */
function demoAnswers(req, res, rawPath) {
  if (req.method === 'GET' || req.method === 'HEAD') return false;
  if (!sameSite(req)) { send(res, 403, 'Cross-site request refused'); return true; }
  if (req.method === 'POST' && (rawPath === '/api/guest' || rawPath === '/api/logout')) {
    const on = rawPath === '/api/guest';
    json(res, 200, on ? { role: GUEST.role, name: GUEST.name, guest: true } : { ok: true }, { 'Set-Cookie': guestCookie(req, on) });
  } else json(res, 403, { error: 'This is a demo: you can look at everything, but nothing can be changed.' });
  return true;
}

/** The decoded segments of a raw path, decoded one at a time so a key with an encoded "/" stays whole. */
function segments(rawPath) {
  try { return rawPath.split('/').map(decodeURIComponent); }
  catch { throw Object.assign(new Error('Bad request'), { status: 400 }); }
}
/** Whether a request comes from this site (or says nothing about where it comes from). */
function sameSite(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }   // "null" and junk too
}

const running = new Set();   // photos being analysed right now

/** A person id as it is now: followed through merges (Duplicates); null when not in the tree. */
/** What's new in the last `days` days (core/whats-new.mjs). */
async function newsSince(days, limit = 200, language = null) {
  const { whatsNew } = await import('../core/whats-new.mjs');
  return whatsNew(svc.db, { since: new Date(Date.now() - days * 864e5).toISOString(), limit, language, tree: svc.treeObject(), actorName: auth.actorName,
    personName: (id) => svc.catalog.life(livePerson(id) || id)?.name || null, photoTitle: (k) => svc.catalog.get(k)?.title || null });
}

/** What waits for a contributor or an admin (core/inbox.mjs). quick: only what counts for the number in the header. */
async function inboxFor(who, { quick = false } = {}) {
  const { inbox, photosToReview } = await import('../core/inbox.mjs');
  const admin = who.role === 'admin', tree = may(who, 'tree'), research = may(who, 'research');
  const f = svc.faces({ count: true });
  const { openCount } = await import('../core/suggestions.mjs');
  const have = { admin, looksAfter: tree, runsResearch: research, suggestions: openCount(svc.db), offers: offerCount(svc.db), faces: { toCheck: f.toCheck.length, unnamed: f.unnamed.length } };
  if (admin) have.claims = auth.listUsers().filter((u) => u.claim && !u.disabledAt).length;
  if (research || may(who, 'review')) {
    const { reviewable } = await import('./review.mjs');
    have.reviews = true;
    const r = reviewable(svc.db, { people: svc.catalog.people(), families: svc.catalog.families(), merged: svc.catalog.merged() }, who);
    have.review = r.proposals.length + r.help.length;
    have.roles = (await import('./roles-api.mjs')).rolesToReview(svc.db, { people: svc.catalog.people(), families: svc.catalog.families(), merged: svc.catalog.merged() }, who).length;
  }
  if (research) {
    const [{ listProposals }, { unconfirmed }] = await Promise.all([import('../core/research/store.mjs'), import('../core/research/orchestrator.mjs')]);
    have.research = listProposals(svc.db, 'open').length - have.review;
    have.decided = unconfirmed(svc.db).length;
  }
  have.dates = tree || may(who, 'review');
  if (have.dates && !quick) have.photos = photosToReview(await photosOf(who));
  if (tree) {
    if (!quick) {
      const { findDuplicates, dismissedPairs } = await import('../core/merge-people.mjs');
      const { listPlaces, placeSummary } = await import('../core/places.mjs');
      const tree = svc.treeObject();
      have.duplicates = findDuplicates(tree, { dismissed: dismissedPairs(svc.db) }).length;
      have.places = placeSummary(listPlaces(svc.db, tree));
    }
  }
  return inbox(have);
}

/** Whether somebody looks at the dates of one family's photos only (a reviewer kept to a line). */
const keptPhotos = (who) => !may(who, 'tree') && Boolean(who.reviewLine);
/** The photos whose dates somebody may look at (server/review.mjs); line: only that person's family. */
async function photosOf(who, line = null) {
  const { photosFor } = await import('./review.mjs');
  return photosFor(svc.photoList(), { people: svc.catalog.people(), families: svc.catalog.families(), merged: svc.catalog.merged() }, who, { line });
}

function livePerson(id) {
  if (!id) return null;
  const merged = svc.catalog.merged();
  for (let i = 0; i < 50 && merged[id]; i++) id = merged[id];
  return svc.catalog.life(id) ? id : null;
}

/** The language the page is shown in: site/js/api.js sends it. */
const readerLanguage = (req) => languageCode(String(req.headers['accept-language'] || '').split(/[,;]/)[0]) || 'en';

/** PATCH or DELETE one photo tag (a person's box in a photo); answers with the photo as it is then. */
async function changeTag(req, res, tagId, who) {
  const id = Number(tagId);
  const key = svc.db.tag(id)?.media_key;
  if (!key) return json(res, 404, { error: 'Unknown tag' });
  if (req.method === 'PATCH') svc.updateTag(id, await readJson(req), who.actor);
  else if (req.method === 'DELETE') svc.deleteTag(id, who.actor);
  else return json(res, 404, { error: 'Not found' });
  return json(res, 200, svc.photoDetail(key, readerLanguage(req)));
}

async function api(req, res, rawPath, who) {
  const m = req.method;
  const role = who?.role || null;
  // the segments after /api/; a segment may hold a "/" of its own (a photo key that is a file path)
  const parts = segments(rawPath).slice(2);
  const urlPath = `/api/${parts.join('/')}`;   // for the routes whose names have no slashes in them
  if (urlPath === '/api/login' && m === 'POST') {
    // { login, password }, or { code }: a setup code or a personal code
    const b = (await readJson(req)) || {};
    const byPassword = b.code == null;
    const login = byPassword ? String(b.login || '').trim() : null;   // a code names no account
    // the wait after wrong tries, at this account or from this address; password checks also take turns, by address (key)
    let r;
    try { r = await signIns.run(req, login, (key) => auth.signIn(byPassword ? { login, password: String(b.password || '') } : { code: String(b.code || '').trim() }, { key })); }
    catch (e) { if (e.code === 'busy') return json(res, 503, { error: e.message }); throw e; }
    if (r.wait) {
      const s = Math.ceil(r.wait / 1000);   // the sign-in page words it itself, from retryAfter
      return json(res, 429, { error: `Too many wrong tries. Try again in ${s} second${s === 1 ? '' : 's'}.`, retryAfter: s }, { 'Retry-After': s });
    }
    const p = r.who;
    if (!p) { await new Promise((ok) => setTimeout(ok, 400)); return json(res, 401, { error: byPassword ? 'That user name and password do not match.' : 'That code is not right.' }); }
    svc.db.audit(p.actor, p.setup ? 'auth.setup' : 'auth.signin', 'user', p.userId);
    return json(res, 200, { role: p.role, name: p.name, setup: p.setup, hasPassword: p.hasPassword }, { 'Set-Cookie': [auth.cookieFor(req, p), ...r.cookies] });
  }
  if (urlPath === '/api/logout' && m === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(req) });
  if (urlPath === '/api/me') {
    if (!who) return json(res, 200, { role: null });
    // signed in with a setup code: nothing but choosing the password
    if (who.setup) return json(res, 200, { role: null, setup: who.owner ? { owner: true, title: svc.db.setting('site.title') || '' } : { name: who.name, login: who.login } });
    // canEdit: may add and change people (needs the tree kept in the database); live: the site reads the
    // tree from the database, so a change shows at once (not in a built dist/)
    // person: the user's own person in the tree (followed through merges); claim: the one they said is
    // them, waiting for an admin
    return json(res, 200, { role, name: who.name, userId: who.userId, ...(who.guest ? { guest: true } : { language: auth.languageOf(who.userId) }), canEdit: atLeast(role, 'contributor') && isStored(svc.db), live: LIVE,
      ...(who.rights?.length ? { rights: who.rights } : {}),
      ...(who.rights?.includes('review') && who.reviewLine ? { reviewLine: livePerson(who.reviewLine) } : {}),
      ...(role === 'viewer' && !who.guest && isStored(svc.db) ? { canSend: true } : {}),   // photos that wait for a contributor (core/offers.mjs)
      ...(!who.guest && svc.db.setting('site.countPages') === '1' ? { countPages: true } : {}),   // site/js/pagecount.js
      ...(role === 'admin' && setupOpen(svc.db) ? { setupOpen: true } : {}),   // the start page's list of what is left to set up
      person: livePerson(who.person), claim: livePerson(who.claim) });
  }
  // Your user name and password: from a setup code's session, or signed in (with the current password
  // when you have one). Your personal code stops working and your other sessions end; this browser is
  // signed in again.
  if (urlPath === '/api/me/sign-in' && m === 'PUT') {
    if (!who || (!who.setup && !role)) return json(res, 401, { error: 'Sign in first.' });
    const ip = callerKey(req);
    if (limiter.blocked(ip)) return json(res, 429, { error: 'Too many wrong tries. Wait 15 minutes and try again.' });
    const b = (await readJson(req)) || {};
    let p;
    try { p = await auth.setOwnSignIn(who.userId, { name: b.name, login: b.login, password: b.password, current: b.current, setup: who.setup, key: ip }); }
    catch (e) {
      if (e.wrongPassword) { limiter.fail(ip); await new Promise((ok) => setTimeout(ok, 400)); }
      return json(res, e.status || 400, { error: e.message, min: e.min });
    }
    svc.db.audit(who.actor, 'user.sign-in', 'user', String(who.userId), { name: who.name, login: p.login, password: Boolean(b.password), setup: who.setup || undefined });   // never the password
    if (who.owner) {
      // the new site has its owner: its name, its address when the start said one, and the list of what is left to set up
      const set = (k, v) => { svc.db.audit(who.actor, 'settings.set', 'setting', k, { from: svc.db.setting(k), to: v }); svc.db.setSetting(k, v); };
      const title = String(b.title || '').trim().slice(0, 200);
      if (title) set('site.title', title);
      if (siteUrlFromEnv() && !svc.db.setting('site.url')) set('site.url', siteUrlFromEnv());
      svc.db.setSetting('setup.open', '1');
      svc.invalidate();
    }
    // a new password ends the other sessions, and the apps connected with the old one
    if (b.password) connect.disconnectAll(who.userId, 'new password', who.actor);
    return json(res, 200, { login: p.login, hasPassword: p.hasPassword, role: p.role }, { 'Set-Cookie': [auth.cookieFor(req, p), ...signIns.remember(req, p.login)] });
  }
  // the sign-in page shows the site's name (only when the owner set one: site.title)
  if (urlPath === '/api/title') return json(res, 200, { title: svc.db.setting('site.title') || null, locale: svc.db.setting('site.locale') || null, ...(DEMO ? { guest: true } : {}), ...(!DEMO && auth.isUnclaimed() ? { unclaimed: true } : {}) });
  if (!role) return json(res, 401, { error: 'Sign in first.' });

  // the number beside To do in the header: what stands still until someone decides (core/inbox.mjs)
  // and when the newest thing on What's new came that someone else did
  if (urlPath === '/api/inbox' && m === 'GET') {
    const news = (await newsSince(30, 60)).filter((x) => x.kind !== 'tidied' && x.actor !== who.actor);
    const newest = news.reduce((a, x) => (x.at > a ? x.at : a), '') || null;
    return json(res, 200, { waiting: atLeast(role, 'contributor') ? (await inboxFor({ ...who, role }, { quick: true })).waiting : 0, newest, forYou: who.userId && !who.guest ? (await import('../core/notices.mjs')).unseen(svc.db, who.userId) : 0 });
  }

  // the family lines the research is divided by (site/js/views/research.js, Research lines)
  if (urlPath === '/api/research/lines' && m === 'GET') {
    const { listLines } = await import('../core/research/store.mjs');
    return json(res, 200, listLines(svc.db).map(({ id, title, people, groups }) => ({ id, title, people: people || [], groups: groups || [] })));
  }

  // the to-do page: checks on the tree and what waits elsewhere (contributors and admins)
  if (urlPath === '/api/checks' || urlPath === '/api/checks/ok') {
    if (!atLeast(role, 'contributor')) return json(res, 403, { error: 'The to-do list is for contributors and admins.' });
    const C = await import('../core/checks.mjs');
    if (urlPath === '/api/checks/ok' && m === 'POST') {
      const { key, text } = (await readJson(req)) || {};
      if (!key) return json(res, 400, { error: 'Which check: { key }.' });
      C.markCheckOk(svc.db, String(key), who.actor, { text: text ? String(text).slice(0, 300) : null });
      return json(res, 200, { ok: true });
    }
    if (m !== 'GET') return json(res, 405, { error: 'Not allowed' });
    const tree = svc.treeObject();
    const items = C.treeChecks(tree, { ok: C.checksOk(svc.db) });
    const { treeStatus } = await import('../core/materialize.mjs');
    return json(res, 200, {
      kinds: C.CHECK_KINDS, items,
      inbox: await inboxFor({ ...who, role }),
      warnings: role === 'admin' ? treeStatus(svc.db)?.warnings || [] : [],
      admin: role === 'admin',
    });
  }

  // What's new: the family's recent changes, for everyone signed in (core/whats-new.mjs)
  if (urlPath === '/api/whats-new' && m === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const days = Math.min(365, Math.max(1, Number(q.get('days')) || 30));
    const items = await newsSince(days, 200, languageCode(q.get('lang')));
    return json(res, 200, { days, items });
  }

  // Your account: the calendar link and the weekly e-mail
  if (urlPath === '/api/me/account') {
    if (who.guest) return json(res, 404, { error: 'A guest has no account.' });
    const me = () => auth.getUser(who.userId);
    const view = (renew = false) => ({ ...auth.mailOf(who.userId), calendar: auth.calendarPath(who.userId, { renew }), mailOn: Boolean(svc.db.setting('mail.host')), siteUrl: svc.db.setting('site.url') || null,
      login: me()?.login || null, hasPassword: Boolean(me()?.hasPassword), hasCode: Boolean(me()?.hasCode) });
    if (m === 'GET') return json(res, 200, view());
    if (m === 'PUT') {
      const b = (await readJson(req)) || {};
      if (b.language !== undefined) {
        const code = languageCode(b.language);
        if (!code) return json(res, 400, { error: 'The site is not in that language.' });
        auth.setLanguageOf(who.userId, code);
      }
      const before = auth.mailOf(who.userId);
      const after = auth.setMail(who.userId, { email: b.email, digest: b.digest, notify: b.notify });
      if (JSON.stringify(before) !== JSON.stringify(after)) svc.db.audit(who.actor, 'user.mail', 'user', String(who.userId), { name: who.name, digest: after.digest, notify: after.notify, email: Boolean(after.email) });
      return json(res, 200, view());
    }
    if (m === 'POST' && new URL(req.url, 'http://x').searchParams.get('renew') === 'calendar') {
      svc.db.audit(who.actor, 'user.calendar.renew', 'user', String(who.userId), { name: who.name });
      return json(res, 200, view(true));
    }
    return json(res, 405, { error: 'Not allowed' });
  }

  // "This is me": a user says which person they are. An admin's own choice holds
  // at once; anyone else's waits for an admin to confirm it on Admin → Users.
  if (urlPath === '/api/me/person') {
    if (m === 'POST') {
      const { person } = (await readJson(req)) || {};
      if (!person || !svc.catalog.life(String(person))) return json(res, 404, { error: 'There is no such person in the tree.' });
      const name = svc.catalog.life(String(person)).name;
      if (role === 'admin') {
        auth.setPerson(who.userId, String(person));
        svc.db.audit(who.actor, 'user.person', 'user', String(who.userId), { name: who.name, person: String(person), personName: name });
      } else {
        auth.setClaim(who.userId, String(person));
        svc.db.audit(who.actor, 'user.claim', 'user', String(who.userId), { name: who.name, person: String(person), personName: name });
      }
      return json(res, 200, { person: role === 'admin' ? String(person) : livePerson(who.person), claim: role === 'admin' ? null : String(person) });
    }
    if (m === 'DELETE') {
      auth.setPerson(who.userId, null);
      svc.db.audit(who.actor, 'user.person', 'user', String(who.userId), { name: who.name, person: null });
      return json(res, 200, { person: null, claim: null });
    }
    return json(res, 405, { error: 'Not allowed' });
  }

  if (urlPath === '/api/overlay' && m === 'GET') {
    // asked for on every page load: an ETag, so an unchanged one is a 304, and compressed
    await svc.catalog.readExif();
    const body = Buffer.from(JSON.stringify(svc.overlay()), 'utf8');
    return sendBytes(req, res, { etag: hashOf(body), type: TYPES['.json'], size: body.length, body: () => body, key: 'overlay' });
  }

  // your own changes, newest first, with what of them can be undone
  if (urlPath === '/api/me/changes' && m === 'GET') {
    if (who.guest) return json(res, 404, { error: 'A guest has no account.' });
    const { revertable, undoneBy } = await import('../core/revert.mjs');
    const { shownDetail } = await import('../core/merge-people.mjs');
    const rows = svc.db.auditQuery({ actor: who.actor, limit: 100, beforeId: Number(new URL(req.url, 'http://x').searchParams.get('before')) || null });
    const undone = undoneBy(svc.db, rows.map((r) => r.id));
    return json(res, 200, { log: rows.filter((r) => r.action !== 'auth.signin').map((r) => ({ ...shownDetail(r), canUndo: revertable(svc.db, r, { ...who, role }, undone).ok, undoneBy: undone.get(r.id) || null })),
      before: rows.length === 100 ? rows.at(-1).id : null });
  }

  // the tree as a GEDCOM file, for another genealogy program: contributors and admins
  if (urlPath === '/api/export.ged' && m === 'GET') {
    if (!atLeast(role, 'contributor') || who.guest) return json(res, 403, { error: 'Only contributors and admins can download the tree.' });
    dataApi ||= createDataApi({ svc, config: CONFIG, auth, live: LIVE, json, headers: BASE_HEADERS });
    return dataApi(req, res, ['data', 'export.ged'], new URLSearchParams(), who);
  }

  // undo one logged change (core/revert.mjs, which says who may): everyone their own memories, contributors their own
  // changes to the tree too, admins any
  if (parts[0] === 'revert' && parts[1] && m === 'POST') {
    const { revert } = await import('../core/revert.mjs');
    const q = new URL(req.url, 'http://x').searchParams;
    const r = revert(svc.db, parts[1], { actor: who.actor, role, rights: who.rights, dryRun: q.get('dryRun') === '1' });
    svc.invalidate();
    return json(res, 200, r);
  }

  // marking people in photos (boxes, names, the AI's suggestions): contributors and admins. Dating a
  // photo stays on the admin pages.
  if ((parts[0] === 'photos' || parts[0] === 'tags') && parts[1]) {
    if (!atLeast(role, 'contributor')) return json(res, 403, { error: 'Only contributors and admins can mark people in photos.' });
    if (parts[0] === 'photos') {
      const key = parts[1];
      if (parts.length === 2 && m === 'GET') {
        const d = svc.photoDetail(key, readerLanguage(req));
        return d ? json(res, 200, d) : json(res, 404, { error: 'Unknown photo' });
      }
      if (parts[2] === 'tags' && parts.length === 3 && m === 'POST') {
        if (!svc.catalog.get(key)) return json(res, 404, { error: 'Unknown photo' });
        return json(res, 200, { id: svc.addTag(key, await readJson(req), who.actor), detail: svc.photoDetail(key, readerLanguage(req)) });
      }
    } else return changeTag(req, res, parts[1], who);
    return json(res, 404, { error: 'Not found' });
  }

  // "Who is this?": faces nobody has named. Anyone signed in may answer; a viewer's answer is a
  // suggestion a contributor checks.
  if (parts[0] === 'faces') {
    if (parts.length === 1 && m === 'GET') return json(res, 200, { ...svc.faces({ actor: who.actor, language: readerLanguage(req) }), canName: atLeast(role, 'contributor'), canAnswer: !who.guest });
    if (parts[2] === 'answer' && (m === 'POST' || m === 'DELETE')) {
      const id = Number(parts[1]);
      const t = svc.db.tag(id);
      if (m === 'DELETE' && t?.x != null) return json(res, 200, svc.takeBackAnswer(id, who));
      if (!t || t.x == null || t.status === 'rejected') return json(res, 404, { error: 'That face is not on the list any more.' });
      if (t.person_id && t.status === 'confirmed') return json(res, 409, { error: 'Someone has named this face already.' });
      // { person }, { person, no: true } or { unknown: true }
      const r = svc.answerFace(id, (await readJson(req)) || {}, who, atLeast(role, 'contributor'));
      return json(res, 200, { ok: true, ...r });
    }
    return json(res, 404, { error: 'Not found' });
  }

  // suggestions, questions to someone in the family, and what is there for you: everyone signed in
  if (['notices', 'ask', 'suggestions'].includes(parts[0])) {
    talkApi ||= (await import('./talk-api.mjs')).createTalkApi({ svc, auth, json, readJson, livePerson });
    const handled = await talkApi(req, res, parts, { ...who, role });
    if (handled !== null) return handled;
    return json(res, 405, { error: 'Not allowed' });
  }

  // memories about a person and comments on a photo: everyone signed in
  if (parts[0] === 'memories') {
    memoriesApi ||= (await import('./memories-api.mjs')).createMemoriesApi({ svc, json, readJson });
    const handled = await memoriesApi(req, res, parts, new URL(req.url, 'http://x').searchParams, { ...who, role });
    if (handled !== null) return handled;
    return json(res, 405, { error: 'Not allowed' });
  }

  // photos, films and documents added on a person's page: contributors and admins
  // (a viewer's photos wait for one of them: /api/offers)
  if ((parts[0] === 'media' && parts.length === 1) || parts[0] === 'albums' || parts[0] === 'offers') {
    if (parts[0] !== 'offers' && !atLeast(role, 'contributor')) return json(res, 403, { error: 'Only contributors and admins can add files.' });
    mediaApi ||= (await import('./media-api.mjs')).createMediaApi({ svc, json, readJson });
    const handled = await mediaApi(req, res, new URL(req.url, 'http://x').searchParams, { ...who, role }, parts);
    if (handled !== null) return handled;
    return json(res, 405, { error: 'Not allowed' });
  }

  // adding people and changing their details: contributors and admins
  if (parts[0] === 'people') {
    if (!atLeast(role, 'contributor')) return json(res, 403, { error: 'Only contributors and admins can change the tree.' });
    peopleApi ||= createPeopleApi({ svc, json, readJson, actorName: (a) => auth.actorName(a) });
    const handled = await peopleApi(req, res, parts, who, new URL(req.url, 'http://x').searchParams);
    if (handled !== null) return handled;
    return json(res, 404, { error: 'Not found' });
  }

  // what people did in the great events of their time: everyone signed in, a hidden role only for an admin
  if (parts[0] === 'roles') {
    rolesApi ||= (await import('./roles-api.mjs')).createRolesApi({ svc, json, readJson });
    return rolesApi(req, res, parts, new URL(req.url, 'http://x').searchParams, { ...who, role });
  }

  // answering what the research found: those who may review, some of them for one family line
  if (parts[0] === 'review') {
    researchApi ||= (await import('./admin-research.mjs')).createResearchApi({ svc, json, readJson });
    reviewApi ||= (await import('./review.mjs')).createReviewApi({ svc, json, readJson, researchApi });
    return reviewApi(req, res, parts, new URL(req.url, 'http://x').searchParams, { ...who, role });
  }

  if (parts[0] !== 'admin' || parts.length < 2) return json(res, 404, { error: 'Not found' });
  const seg = parts.slice(1);
  // one gate for everything under /api/admin: admins, and a contributor for the part they were given (server/auth.mjs RIGHTS)
  const right = { duplicates: 'tree', places: 'tree', photos: 'tree', 'photo-dates': 'tree', tags: 'tree', research: 'research' }[seg[0]];
  // photo dates are also a reviewer's, for the photos of their family line; the AI is not theirs to start
  const reviews = ['photos', 'photo-dates', 'tags'].includes(seg[0]) && seg[2] !== 'analyze' && may(who, 'review');
  const helper = reviews || (seg[0] === 'status' ? may(who, 'tree') || may(who, 'research') : Boolean(right) && may(who, right));
  if (role !== 'admin' && !helper) return json(res, 403, { error: 'Only for admins.' });
  const query = new URL(req.url, 'http://x').searchParams;

  if (seg[0] === 'data') {
    dataApi ||= createDataApi({ svc, config: CONFIG, auth, live: LIVE, json, headers: BASE_HEADERS });
    const handled = await dataApi(req, res, seg, query, who);
    if (handled !== null) return handled;
    return json(res, 404, { error: 'Not found' });
  }
  if (seg[0] === 'connect' || seg[0] === 'connections') {
    const handled = await connect.api(req, res, seg, who);
    if (handled !== null) return handled;
    return json(res, 404, { error: 'Not found' });
  }
  if (seg[0] === 'users' || seg[0] === 'log') {
    usersApi ||= createUsersApi({ svc, auth, json, readJson, connect });
    const handled = await usersApi(req, res, seg, query, who);
    if (handled !== null) return handled;
    return json(res, 404, { error: 'Not found' });
  }

  if (seg[0] === 'setup') {
    setupApi ||= createSetupApi({ svc, auth, json });
    const handled = await setupApi(req, res, seg, who);
    if (handled !== null) return handled;
    return json(res, 405, { error: 'Not allowed' });
  }

  if (seg[0] === 'duplicates') {
    duplicatesApi ||= (await import('./admin-duplicates.mjs')).createDuplicatesApi({ svc, json, readJson });
    const handled = await duplicatesApi(req, res, seg, query, who);
    if (handled !== null) return handled;
    return json(res, 404, { error: 'Not found' });
  }
  if (seg[0] === 'places') {
    placesApi ||= (await import('./admin-places.mjs')).createPlacesApi({ svc, json, readJson });
    const handled = await placesApi(req, res, seg, who);
    if (handled !== null) return handled;
    return json(res, 404, { error: 'Not found' });
  }
  if (seg[0] === 'status' && m === 'GET') {
    const ai = await aiState(svc.db.setting('ai.backend'));
    return json(res, 200, {
      aiCredentials: !ai.problem,   // whether Claude can be asked, either way
      ai,
      model: svc.db.setting('ai.model') || (await import('./dating/analyze.mjs')).MODEL,
      ...(role === 'admin' ? { backups: backupState(svc.db) } : {}),
    });
  }
  if (seg[0] === 'research' && (m !== 'GET' || ['records-fetch', 'likely'].includes(seg[1]))) {
    researchApi ||= (await import('./admin-research.mjs')).createResearchApi({ svc, json, readJson });
    const handled = await researchApi(req, res, seg, who);
    if (handled !== null) return handled;
  }
  if (seg[0] === 'research' && m === 'GET') {
    const R = await import('./research.mjs');
    if (seg.length === 1) return json(res, 200, R.researchOverview({ db: svc.db, vfs: svc.vfs, people: svc.catalog.people(), families: svc.catalog.families(), merged: svc.catalog.merged(), nameOf: (id) => svc.catalog.life(id)?.name,
      say: translator(svc.db, languageCode(query.get('lang')) || 'en') }));
    if (seg[1] === 'round' && !seg[2]) { const O = await import('../core/research/orchestrator.mjs'); return json(res, 200, { round: O.roundNow(svc.db) }); }
    if (seg[1] === 'pictures' && !seg[2]) { const P = await import('../core/research/source-images.mjs'); return json(res, 200, { ...P.countPictures(svc.db), job: P.pictureJob(svc.db) }); }
    if (seg[1] === 'transcript' && seg[2]) {
      const t = svc.db.raw.prepare('SELECT transcript_sha FROM research_tasks WHERE id = ?').get(Number(seg[2]));
      const b = t?.transcript_sha && svc.vfs.store.get(t.transcript_sha);
      return b ? send(res, 200, b, { 'Content-Type': 'application/json; charset=utf-8' }) : json(res, 404, { error: 'No transcript' });
    }
    if (seg[1] === 'report' && seg[2]) { const md = R.researchReport(svc.vfs, seg[2]); return md == null ? json(res, 404, { error: 'No report' }) : send(res, 200, md, { 'Content-Type': 'text/markdown; charset=utf-8' }); }
  }
  if (seg[0] === 'photos' && seg.length === 1 && m === 'GET') { await svc.catalog.readExif(); return json(res, 200, await photosOf(who, query.get('line'))); }
  // several photos' estimates accepted or rejected in one go
  if (seg[0] === 'photo-dates' && seg.length === 1 && m === 'POST') {
    const body = await readJson(req);
    if (keptPhotos(who)) {
      const mine = new Set((await photosOf(who)).map((p) => p.key));
      if (!Array.isArray(body?.photos) || body.photos.some((p) => !mine.has(p?.key))) return json(res, 404, { error: 'Unknown photo' });
    }
    return json(res, 200, svc.decideDates(body, who.actor));
  }
  if (seg[0] === 'photos' && seg[1]) {
    const key = seg[1];
    if (keptPhotos(who) && !(await photosOf(who)).some((p) => p.key === key)) return json(res, 404, { error: 'Unknown photo' });
    if (seg.length === 2 && m === 'GET') {
      const d = svc.photoDetail(key, readerLanguage(req));
      return d ? json(res, 200, d) : json(res, 404, { error: 'Unknown photo' });
    }
    if (seg[2] === 'tags' && m === 'POST') return json(res, 200, { id: svc.addTag(key, await readJson(req), who.actor), detail: svc.photoDetail(key, readerLanguage(req)) });
    if (seg[2] === 'date' && m === 'PUT') { svc.setDate(key, await readJson(req), who.actor); return json(res, 200, svc.photoDetail(key, readerLanguage(req))); }
    if (seg[2] === 'date' && m === 'DELETE') { svc.clearDate(key, who.actor); return json(res, 200, svc.photoDetail(key, readerLanguage(req))); }
    if (seg[2] === 'analyze' && m === 'POST') {
      if (running.has(key)) return json(res, 409, { error: 'This photo is being analysed already.' });
      if (running.size >= 3) return json(res, 429, { error: 'Three photos are being analysed; try again in a moment.' });
      running.add(key);
      try { await svc.analyze(key); return json(res, 200, svc.photoDetail(key, readerLanguage(req))); }
      catch (e) { return json(res, 502, { error: aiError(e), setup: Boolean(e?.setup), detail: svc.photoDetail(key, readerLanguage(req)) }); }
      finally { running.delete(key); }
    }
  }
  if (seg[0] === 'tags' && seg[1]) return changeTag(req, res, seg[1], who);
  return json(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  let rawPath, urlPath, query;
  if (BASE) {
    // under a path: /demo goes to /demo/ (the pages' own addresses are relative), /demo/x is /x here. What comes
    // without the path is answered too: the health check, and a proxy that took the path off
    const [p, q] = [req.url.split('?', 1)[0], req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''];
    if (p === BASE) return send(res, 302, '', { Location: `${BASE}/${q}` });
    if (p.startsWith(`${BASE}/`)) req.url = req.url.slice(BASE.length);
  }
  try { const u = new URL(req.url, 'http://x'); rawPath = u.pathname; query = u.searchParams; urlPath = decodeURIComponent(rawPath); } catch { return send(res, 400, 'Bad request'); }
  // everything below is inside the try: a throw out of this async handler would go unhandled and
  // stop the server
  try {
    if (DEMO && demoAnswers(req, res, rawPath)) return;
    // /mcp and OAuth answer other sites and programs (a token or a code, never the cookie, says who it is)
    if (await connect.handle(req, res, rawPath)) return;
    // refuse cross-site requests that change things
    if (req.method !== 'GET' && req.method !== 'HEAD' && !sameSite(req)) return send(res, 403, 'Cross-site request refused');
    // for a proxy or a hosting platform's health check: no sign-in, says nothing about the family; 200
    // when the database answers, 503 when it doesn't
    if (rawPath === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      let ok = false;
      try { ok = svc.db.schemaVersion() > 0; } catch {}
      return send(res, ok ? 200 : 503, ok ? 'ok\n' : 'database unavailable\n', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    const who = principal(req);
    const role = who?.role || null;
    if (rawPath.startsWith('/api/')) return await api(req, res, rawPath, who);
    // a user's private calendar link: no sign-in (a calendar app fetches it), the key in the link
    // is the secret (Your account makes a new one)
    const cal = /^\/calendar\/(\d+)-([A-Za-z0-9_-]{16,64})\.ics$/.exec(rawPath);
    if (cal && (req.method === 'GET' || req.method === 'HEAD')) {
      const u = auth.userForCalendar(cal[1], cal[2]);
      if (!u) return send(res, 404, 'Not found');
      const { familyCalendar } = await import('../core/ics.mjs');
      const ics = familyCalendar(svc.treeObject(), { name: (id) => svc.catalog.life(id)?.name || id, title: svc.db.setting('site.title') || null, url: svc.db.setting('site.url') || null, locale: auth.languageOf(u.id || cal[1]) || svc.db.setting('site.locale') });
      return send(res, 200, ics, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
    }
    // a PDF a researcher reads in the browser: no sign-in, the token in its address is the key
    if (isReadingPath(rawPath) && (req.method === 'GET' || req.method === 'HEAD')) {
      const copy = readingCopy(svc.db, rawPath);
      if (!copy) return send(res, 404, 'This copy is no longer kept. Call fetch_page again.');
      res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Content-Length': copy.body.length, 'Cache-Control': 'no-store' });
      return void res.end(req.method === 'HEAD' ? undefined : copy.body);
    }
    // a picture that the research browser shows a researcher: no sign-in, the address was made for this one picture
    if (isPicturePath(rawPath) && req.method === 'POST') {
      const offer = takeOffer(svc.db, rawPath), text = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
      if (!offer) return send(res, 404, 'This pass was used already or has run out. Call fetch_image again for a new one.', text);
      try { return send(res, 200, await keepShown(svc.db, offer, await readRaw(req, MAX_BYTES)), text); } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        return send(res, 409, e.message, text);
      }
    }
    if (PUBLIC.has(urlPath) || PUBLIC_FONT.test(urlPath)) return sendFile(req, res, urlPath);
    if (!role) {
      if (urlPath === '/' || urlPath === '/index.html') return send(res, 302, '', { Location: `${BASE}/login.html` });
      return send(res, 401, 'Sign in first.');
    }
    if (urlPath === '/login.html') return send(res, 302, '', { Location: `${BASE}/` });
    if (LIVE && urlPath.startsWith('/data/')) return await sendData(req, res, urlPath, query.get('thumb'), query.get('face'), { role, actor: who?.actor });
    return sendFile(req, res, urlPath);
  } catch (e) {
    console.error(e);
    if (res.headersSent) return;
    const answer = () => { if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : String(e?.message || e) }, e.status === 413 ? { Connection: 'close' } : {}); };
    // a refused upload may still be arriving. One of a known, modest size is read to the end and thrown
    // away first, so the client gets the answer rather than a reset connection (a browser would show a
    // network error); a bigger one, or one of unknown size, is answered at once and the connection closed.
    const declared = Number(req.headers['content-length']) || 0;
    if (e.status === 413 && !req.complete && !req.destroyed && declared > 0 && declared <= 64 * 1048576) {
      req.on('end', answer);
      req.on('close', answer);
      req.on('error', () => {});
      req.resume();
      return;
    }
    answer();
  }
});

// A web server in front (Caddy, nginx) keeps its connections to us open for a minute or two and uses them again. Node closes
// one after 5 s without a request, and a request sent just then is lost: a POST comes back as an empty 502. So they are kept
// longer here, and it is the other side that lets go.
server.keepAliveTimeout = 150_000;
server.on('error', (e) => {
  const said = explain(e, { port: PORT, host: HOST });
  if (!said) throw e;
  console.error(said);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  PORT = server.address().port;
  console.log(`${NEW_DB ? `New database: ${CONFIG.db}\n` : ''}familykeeper at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${BASE}/  (${DEMO ? 'public demo: guests look around, nothing can be changed; ' : ''}${LIVE ? 'live: site and data from the database' : `built site in ${CONFIG.distDir}, --static`}; database ${CONFIG.db})${owner ? `\n${ownerText()}` : ''}`);
  const backupDir = DEMO ? null : backupState(svc.db).dir;
  const noBackup = backupDir && folderProblem(backupDir);
  if (noBackup) console.warn(`Backups cannot be written: ${noBackup}`);
  // camera data and thumbnails of newly imported photos ahead of the first visit
  if (LIVE) setTimeout(() => { svc.catalog.readExif().catch((e) => console.warn(`camera data: ${e.message}`)).finally(warmThumbs); }, 3000).unref();
  if (DEMO) {   // nothing to back up and nobody to write to; what the relatives wrote stays recent
    setInterval(() => { try { freshenDemo(svc.db); } catch (e) { console.warn(`demo: ${e.message}`); } }, 6 * 3600_000).unref();
    return;
  }
  setTimeout(backupWhenDue, 60_000).unref();
  setInterval(backupWhenDue, 10 * 60_000).unref();
  setInterval(digestWhenDue, 15 * 60_000).unref();
  // the tree is compared with the censuses kept here, when either is another one (server/census-match.mjs)
  if (LIVE) import('./census-match.mjs').then(({ censusMatcher }) => { const { whenDue } = censusMatcher(svc.db); setTimeout(whenDue, 2 * 60_000).unref(); setInterval(whenDue, 10 * 60_000).unref(); })
    .catch((e) => console.warn(`censuses: ${e.message}`));
});

/** Where to set a new site up, for whoever started it. */
function ownerText() {
  const local = ['0.0.0.0', '::', '127.0.0.1', '::1', 'localhost'].includes(HOST);
  const base = (process.env.SITE_URL || `http://${local ? 'localhost' : HOST}:${PORT}${BASE}`).replace(/\/+$/, '');
  return ['', 'This site is new and has no owner yet. Open this link to set it up:', '',
    `    ${base}/login.html#code=${owner.setupCode}`, '',
    ...(new URL(base).hostname === 'localhost' && ['0.0.0.0', '::'].includes(HOST) ? ["(From another device, when the site is open to your network: put this machine's address in place of localhost.)"] : []),
    'Keep the link to yourself: whoever uses it first owns the site. It works for a day, or until', 'familykeeper starts again and shows a new one.', ''].join('\n');
}

// The weekly e-mail (core/digest.mjs): when mail.* is set and someone asked for it, once a week.
let sendingDigest = false;
async function digestWhenDue() {
  if (sendingDigest) return;
  try {
    const { digestDue, sendDigests } = await import('../core/digest.mjs');
    if (!digestDue(svc.db)) return;
    sendingDigest = true;
    const r = await sendDigests(svc.db, { actorName: auth.actorName });
    console.log(`weekly e-mail: ${r.sent} sent, ${r.skipped} with nothing new${r.failed.length ? `, ${r.failed.length} failed (${r.failed[0].error})` : ''}`);
  } catch (e) { console.warn(`weekly e-mail: ${e.message}`); }
  finally { sendingDigest = false; }
}

// Scheduled backups (core/backup-schedule.mjs): when backup.dir is set and the last one is older than
// backup.everyHours, a child process writes the next, so the site keeps answering while it runs.
let backingUp = false;
function backupWhenDue() {
  if (backingUp) return;
  let st;
  try { st = backupState(svc.db); } catch (e) { console.warn(`backups: ${e.message}`); return; }
  if (!st.due) return;
  backingUp = true;
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'familykeeper.mjs'), 'backup', '--scheduled', '--db', CONFIG.db], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('error', (e) => { backingUp = false; console.warn(`scheduled backup could not start: ${e.message}`); });
  child.on('exit', (code) => {
    backingUp = false;
    console.log(code === 0 ? out.trim() : `scheduled backup failed (${code}): ${out.trim()}`);
  });
}

// Make the thumbnails of every photo in the tree, and of the faces marked there, in the background, so
// pages full of photos are quick on the first visit too (the ones a page asks for are made first, on request).
function warmThumbs() {
  try {
    const tree = JSON.parse(svc.tree().json);
    const rels = new Set();
    const add = (m) => { if (m?.local && THUMBABLE.test(m.local)) rels.add(m.local); };
    for (const p of Object.values(tree.people || {})) {
      for (const m of p.media || []) add(m);
      for (const f of p.research?.findings || []) for (const im of f.images || []) add(im);
    }
    for (const set of Object.values(tree.albums || {})) for (const al of set?.albums || []) for (const ph of al.photos || []) add(ph);
    const faces = svc.confirmedFaces().filter((f) => rels.has(f.rel));
    thumbs.warm([...[...rels].map((rel) => ({ rel })), ...faces]).catch((e) => console.warn(`thumbnails: ${e.message}`));
  } catch (e) { console.warn(`thumbnails: ${e.message}`); }
}
