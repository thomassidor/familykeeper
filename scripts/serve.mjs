#!/usr/bin/env node
// Tiny static server for looking at a built site (dist/, or the "dist" setting) as a web host would show it.
// The live site, with sign-in and the admin pages, is `familykeeper serve`.
//
//   node scripts/serve.mjs [--port 5173] [--host 127.0.0.1]
//
// Binds to localhost only by default: a private build has living people in it.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig } from '../core/config.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const PORT = Number(opt('port', process.env.PORT || 5173));
const HOST = opt('host', '127.0.0.1');

const DIR = resolveConfig().distDir;
if (!fs.existsSync(path.join(DIR, 'index.html'))) { console.error(`There is no built site in ${DIR}. Make it with: familykeeper build`); process.exit(1); }

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.woff2': 'font/woff2',
};

function resolve(urlPath) {
  const file = path.resolve(DIR, `.${urlPath}`);
  return file === DIR || file.startsWith(DIR + path.sep) ? file : null;   // null: path traversal
}

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end('Bad request'); return; }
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
  console.log(`Serving ${DIR} at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/`);
});
