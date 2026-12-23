#!/usr/bin/env node
// Follows docs/setup.md with Docker Compose, from an empty folder to a site with a tree, photos, HTTPS, backups
// and a second person, and then a restore. CI runs it on every pull request; it needs Docker, and port 5175, 80
// and 443 free.
//
//   docker build -t familykeeper . && node scripts/check-setup.mjs familykeeper
//
// The argument is the image to test: it takes the place of the published one after that was pulled once, as a
// newcomer's `docker compose up` does. Made-up people only.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const image = process.argv[2] || 'familykeeper';
const PUBLISHED = 'ghcr.io/thomassidor/familykeeper:latest';
const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fk-setup-')), 'familykeeper');
const say = (s) => console.log(`\n== ${s}`);
function sh(...cmd) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd: dir, encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  console.log(`$ ${cmd.join(' ')}\n${out.trim().replace(/#code=[\w-]+/g, '#code=…')}`);
  if (r.status !== 0) throw Object.assign(new Error(`${cmd.join(' ')} ended with ${r.status}`), { out });
  return out;
}
const compose = (...a) => sh('docker', 'compose', ...a);
const familykeeper = (...a) => compose('exec', '-T', 'familykeeper', 'familykeeper', ...a);
// a port can still be held for a moment on a busy test machine (443 above all): who holds it is shown, and it is tried again
async function up() {
  for (let i = 1; ; i++) {
    try { return compose('up', '-d'); } catch (e) {
      if (i >= 6 || !/address already in use/.test(e.out || '')) throw e;
      console.log(`port taken, attempt ${i}:\n${spawnSync('sudo', ['-n', 'ss', '-tanp', '( sport = :443 or sport = :80 )'], { encoding: 'utf8' }).stdout || ''}`);
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
}
const env = (lines) => fs.writeFileSync(path.join(dir, '.env'), `${lines.join('\n')}\n`);

let base = 'http://127.0.0.1:5175';
const jar = new Map();
async function call(url, method = 'GET', body) {
  const raw = typeof body === 'string';
  const r = await fetch(base + url, { method, redirect: 'manual', headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? body : body && JSON.stringify(body) });
  for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar.set(k, v); }
  const data = await r.json().catch(() => null);
  if (r.status >= 400) throw Object.assign(new Error(`${method} ${url}: ${r.status} ${data?.error}`), { status: r.status, data });
  return data;
}
async function until(what, fn, seconds = 60) {
  for (let i = 0; ; i++) {
    try { const v = await fn(); if (v) return v; } catch (e) { if (i >= seconds) throw e; }
    if (i >= seconds) throw new Error(`waited ${seconds} s for ${what}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const answers = () => until('the site', async () => (await fetch(`${base}/healthz`)).ok);
const link = () => until('the link in the log', () => compose('logs', '--no-log-prefix', 'familykeeper').match(/\S+\/login\.html#code=[\w-]+/g)?.at(-1));

const GED = ['0 HEAD', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Peter /Sample/', '1 OBJE', '2 FILE C:\\Users\\Peter\\Pictures\\peter.jpg',
  '0 @I2@ INDI', '1 NAME Edith /Sample/', '1 OBJE', '2 FILE photos/old/edith.jpg', '0 TRLR', ''].join('\n');

try {
  say('2. The folder and the one file');
  for (const d of ['import', 'backups']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'compose.yaml'), path.join(dir, 'compose.yaml'));

  say('3. The published image is downloaded, not built, with nothing but that file');
  spawnSync('docker', ['image', 'rm', '-f', PUBLISHED]);
  compose('create');
  compose('down');
  execFileSync('docker', ['tag', image, PUBLISHED]);

  say('3. Start it');
  await up();
  await answers();

  say('4. The link, and the owner');
  const first = await link();
  assert.match(first, /^http:\/\/localhost:5175\//);
  assert.equal((await call('/api/title')).unclaimed, true);
  await call('/api/login', 'POST', { code: first.split('#code=')[1] });
  await call('/api/me/sign-in', 'PUT', { name: 'Peter Sample', login: 'peter', password: 'three small words', title: 'The Sample family' });
  assert.equal((await call('/api/me')).role, 'admin');

  say('5. The tree');
  await call('/api/admin/data/import-gedcom?name=our-tree.ged&dryRun=1', 'POST', GED);
  await call('/api/admin/data/import-gedcom?name=our-tree.ged', 'POST', GED);

  say('6. The photos');
  fs.mkdirSync(path.join(dir, 'import/old'));
  const photo = path.join(ROOT, 'demo/media/photos/picnic-1962.jpg');
  fs.copyFileSync(photo, path.join(dir, 'import/peter.jpg'));
  fs.copyFileSync(photo, path.join(dir, 'import/old/edith.jpg'));
  assert.match(familykeeper('import', 'photos', '/import'), /2 photos and files are now on their people\./);
  const setup = await call('/api/admin/setup');
  assert.deepEqual([setup.people, setup.photos, setup.container], [2, { named: 2, here: 2 }, true]);
  assert.throws(() => familykeeper('import', 'gedcom', '/import/gone.ged'), (e) => /There is no file[\s\S]*folder import next to compose\.yaml/.test(e.out));

  say('8. Backups: a folder it may not write in is said so, and the command in the guide puts it right');
  sh('sudo', 'chown', '0', 'backups');
  sh('sudo', 'chmod', '755', 'backups');
  assert.match((await call('/api/admin/setup')).backups.problem, /sudo chown 1000/);
  await assert.rejects(call('/api/admin/data/settings/backup.dir', 'PUT', { value: '/backups' }), { status: 400 });
  sh('sudo', 'chown', '1000', 'backups');
  assert.equal((await call('/api/admin/setup')).backups.problem, null);
  await call('/api/admin/data/settings/backup.dir', 'PUT', { value: '/backups' });
  familykeeper('backup', '--scheduled');
  const saved = fs.readdirSync(path.join(dir, 'backups')).find((f) => /^family-\d{8}-\d{6}\.fkdb$/.test(f));
  assert.ok(saved, 'a dated backup in the folder');
  assert.match(familykeeper('check', `/backups/${saved}`), /"integrity": "ok"/);

  say('9. The family, after the backup');
  const clara = await call('/api/admin/users', 'POST', { name: 'Clara', login: 'clara', role: 'viewer' });
  assert.ok(clara.setupCode);

  say('Afterwards: update');
  familykeeper('backup', '/backups/before-update.fkdb', '--force');
  compose('up', '-d', '--force-recreate');
  await answers();
  assert.doesNotMatch(compose('logs', 'familykeeper'), /#code=/, 'no link once it has an owner');
  assert.equal((await call('/api/me')).name, 'Peter Sample', 'still signed in, the tree still there');

  say('Afterwards: restore');
  compose('stop', 'familykeeper');
  assert.match(compose('run', '--rm', '-T', 'familykeeper', 'familykeeper', 'restore', `/backups/${saved}`, '--force'), /restored to \/data\/family\.fkdb.*integrity ok/);
  await up();
  await answers();
  assert.equal((await call('/api/me')).name, 'Peter Sample');
  assert.deepEqual((await call('/api/admin/users')).users.map((u) => u.name), ['Peter Sample'], 'as it was at the backup');

  say('7. HTTPS on a name of its own (localhost here, with a certificate Caddy makes itself)');
  env(['DOMAIN=localhost', 'COMPOSE_PROFILES=https']);
  await up();
  await until('HTTPS', () => execFileSync('curl', ['-fsk', 'https://localhost/login.html'], { encoding: 'utf8' }).includes('I have a code'));
  assert.match(compose('config'), /SITE_URL: https:\/\/localhost\b/);

  say('A new site on a server: the link has its address at once; the home network and another port');
  compose('down', '--volumes');
  await up();
  assert.match(await link(), /^https:\/\/localhost\/login\.html/);
  compose('down', '--volumes');
  env(['LISTEN=0.0.0.0', 'SITE_PORT=5180']);
  await up();
  base = 'http://127.0.0.1:5180';
  await answers();
  assert.match(await link(), /^http:\/\/localhost:5180\//);
  assert.match(compose('port', 'familykeeper', '5175'), /0\.0\.0\.0:5180/);
  // open to the home network, a visitor can't pretend to be a new one for every wrong try
  let status = 0;
  for (let i = 1; i <= 30 && status !== 429; i++) {
    status = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${i}` }, body: '{"code":"wrong-code-here"}' })).status;
  }
  assert.equal(status, 429, 'wrong tries are counted whatever X-Forwarded-For says');
  console.log('\nThe setup guide works.');
} catch (e) {
  console.error(e);
  try { compose('ps', '-a'); compose('logs'); } catch { /* the first error is the one that counts */ }
  process.exitCode = 1;
} finally {
  spawnSync('docker', ['compose', 'down', '--volumes'], { cwd: dir });
}
