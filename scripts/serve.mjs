#!/usr/bin/env node
// Tiny static server for previewing the site locally (no dependencies).
//
//   node scripts/serve.mjs            dev: serves site/ and maps /data/* to data/ (full, unfiltered data)
//   node scripts/serve.mjs --dist     serves the built dist/ folder (what you would deploy)
//   options: --port 5173  --host 127.0.0.1
//
// Binds to localhost only by default: the dev mode exposes private data.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../core/config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const DIST = args.includes('--dist');
const PORT = Number(opt('port', process.env.PORT || 5173));
const HOST = opt('host', '127.0.0.1');

const mounts = DIST
  ? [['/', resolveConfig().distDir]]
  : [['/data/', path.join(ROOT, 'data')], ['/', path.join(ROOT, 'site')]];

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.woff2': 'font/woff2',
};

function resolve(urlPath) {
  for (const [prefix, dir] of mounts) {
    if (!urlPath.startsWith(prefix)) continue;
    const rel = urlPath.slice(prefix.length);
    const file = path.resolve(dir, '.' + path.posix.sep + rel);
    if (file !== dir && !file.startsWith(dir + path.sep)) return null; // path traversal
    return file;
  }
  return null;
}

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end('Bad request'); return; }
  if (DIST === false && (urlPath === '/data' || urlPath === '/data/')) { res.writeHead(404).end('Not found'); return; }
  let file = resolve(urlPath);
  if (!file) { res.writeHead(403).end('Forbidden'); return; }
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  } catch { /* handled below */ }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      log(req, 404);
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
    log(req, 200);
  });
});

function log(req, code) { if (process.env.QUIET !== '1' && code !== 200) console.log(`${code} ${req.method} ${req.url}`); }

server.listen(PORT, HOST, () => {
  console.log(`Serving ${DIST ? 'dist/' : 'site/ + data/ (dev, unfiltered data)'} at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/`);
});
