// What a research download may not do (core/research/fetcher.mjs): reach the local network through a name that
// answers differently the second time, follow a test query's redirect there, or be read past its size limit.
// Everything runs on this computer; nothing is fetched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { tmpdir } from './helpers.mjs';

let site, port, hits = 0, sent = 0;
// "rebind.example" is a public address for the check, and this computer for the request
const real = { lookup: dns.lookup, promise: dns.promises.lookup };
dns.lookup = (host, options, done) => {
  const cb = done || options;
  if (!/\.example$/.test(host)) return real.lookup(host, options, done);
  setImmediate(() => (options?.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)));
};
dns.promises.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const { fetchForTask, runCanary } = await import('../core/research/fetcher.mjs');
const S = await import('../core/research/store.mjs');

before(async () => {
  site = http.createServer((req, res) => {
    hits++;
    if (req.url === '/endless') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      const more = () => { while (!res.destroyed && sent < 200e6) { sent += 65536; if (!res.write(Buffer.alloc(65536, 65))) return res.once('drain', more); } res.end(); };
      return more();
    }
    res.end('<p>secret</p>');
  });
  await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
  port = site.address().port;
});
after(() => { site.closeAllConnections(); site.close(); Object.assign(dns, { lookup: real.lookup }); dns.promises.lookup = real.promise; });
const open = (name, allow) => { const db = openDb(path.join(tmpdir('guard'), `${name}.fkdb`)); if (allow) db.setSetting('research.allowPrivateHosts', '1'); return db; };

test('a name that leads into the local network at the second look-up is refused', async () => {
  const db = open('rebind');
  await assert.rejects(fetchForTask(db, { url: `http://rebind.example:${port}/` }), /Could not fetch|Local network/);
  assert.equal(hits, 0, 'nothing reached this computer');
  // other requests in the program are not touched
  assert.equal((await fetch(`http://localhost:${port}/`)).status, 200);
  db.close();
});

test('the test query of a source checks where a redirect leads', async () => {
  const db = open('canary');
  S.upsertSource(db, { id: 'src', name: 'Src', url: 'http://src.example/', domains: ['src.example'], state: 'ok', policy: S.DEFAULT_POLICY, canary: { url: 'http://src.example/q', mustMatch: ['secret'] } });
  const asked = [];
  const fetchImpl = async (u) => { asked.push(u); return u.includes('/q') ? new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${port}/` } }) : new Response('secret'); };
  const r = await runCanary(db, S.getSource(db, 'src'), { fetchImpl });
  assert.equal(r.ok, false);
  assert.match(r.detail, /Local network/);
  assert.deepEqual(asked, ['http://src.example/q']);
  db.close();
});

test('a download is stopped at its limit, not read to the end first', async () => {
  const db = open('endless', true);
  await assert.rejects(fetchForTask(db, { url: `http://127.0.0.1:${port}/endless`, maxBytes: 1048576 }), /larger than 1 MB/);
  assert.ok(sent < 50e6, `stopped after ${sent} bytes`);
  assert.match(db.raw.prepare('SELECT note FROM source_requests ORDER BY id DESC LIMIT 1').get().note, /larger than/);
  db.close();
});
