#!/usr/bin/env node
// The screenshots of the demo family in docs/screenshots/ (the README) and website/img/ (the website),
// made afresh: a new demo database in a temporary folder, the server on it, and a headless Chrome or Edge
// (the optional playwright-core package with an installed Chrome or Edge, or the browser FK_BROWSER names).
//
//   node scripts/screenshots.mjs [--port 5199] [--only phone-photos,home]
//
// Never touches a real database: the demo is made in a temporary folder and removed afterwards.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin/familykeeper.mjs');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 5199;
const base = `http://127.0.0.1:${port}`;
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;   // the names in SHOTS below

const { chromium } = await import('playwright-core').catch(() => {
  console.error('needs the optional playwright-core package (npm install)'); process.exit(1);
});
const sharp = (await import('sharp')).default;
const browserPath = process.env.FK_BROWSER || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((f) => fs.existsSync(f));
if (!browserPath) { console.error('no Chrome or Edge found: set FK_BROWSER'); process.exit(1); }

// Each picture: the page, the theme, and where it goes (phone: on a phone's screen).
const SHOTS = [
  { name: 'home', hash: '#/', docs: 'home' },
  { name: 'person', hash: '#/person/I1', docs: 'person', web: 'person' },
  { name: 'tree', hash: '#/tree/I7', docs: 'tree', web: 'tree' },
  { name: 'map', hash: '#/map', wait: 4000, docs: 'map', web: 'map' },
  { name: 'timeline', hash: '#/timeline', docs: 'timeline' },
  { name: 'dating', hash: '#/admin/dating', wait: 2500, docs: 'photo-dating', web: 'dating' },
  { name: 'person-dark', hash: '#/person/I1', theme: 'dark', web: 'person-dark' },
  { name: 'tree-dark', hash: '#/tree/I7', theme: 'dark', web: 'tree-dark' },
  { name: 'map-dark', hash: '#/map', theme: 'dark', wait: 4000, web: 'map-dark' },
  { name: 'dating-dark', hash: '#/admin/dating', theme: 'dark', wait: 2500, web: 'dating-dark' },
  ...['light', 'dark'].flatMap((theme) => [
    { name: 'phone-home', hash: '#/' }, { name: 'phone-person', hash: '#/person/I7' }, { name: 'phone-photos', hash: '#/photos', scroll: 430 },
  ].map((s) => ({ ...s, theme, phone: true, web: theme === 'dark' ? `${s.name}-dark` : s.name }))),
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fk-shots-'));
const db = path.join(tmp, 'demo.fkdb');
const out = execFileSync(process.execPath, [CLI, 'init', '--demo', '--db', db], { encoding: 'utf8' });
const code = out.match(/\b[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}\b/)?.[0];
if (!code) throw new Error('init printed no sign-in code');

const server = spawn(process.execPath, [CLI, 'serve', '--db', db, '--port', String(port)], { stdio: 'ignore' });
let browser;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(base + '/login.html')).ok) break; } catch { /* not up yet */ }
    if (i > 60) throw new Error('the server did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: browserPath });
  for (const [theme, phone] of [['light', false], ['dark', false], ['light', true], ['dark', true]]) {
    // 1280 × 800 at 1.5×; the scrollbar's room on the right is cut off below
    const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
    const page = await ctx.newPage();
    await page.goto(base + '/login.html');
    await page.click('button[data-to=code]');
    await page.fill('input[name=code]', code);
    await Promise.all([page.waitForNavigation(), page.press('input[name=code]', 'Enter')]);
    await page.evaluate((t) => localStorage.setItem('theme', t), theme);
    for (const s of SHOTS.filter((x) => (x.theme || 'light') === theme && Boolean(x.phone) === phone && (!only || only.includes(x.name)))) {
      await page.goto(base + '/' + s.hash);
      await page.reload();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(s.wait || 1500);
      if (s.scroll) { await page.evaluate((y) => window.scrollTo(0, y), s.scroll); await page.waitForTimeout(1200); }
      const png = await page.screenshot();
      if (phone) { await sharp(png).resize(600).webp({ quality: 78 }).toFile(path.join(ROOT, 'website/img', s.web + '.webp')); console.log(s.web); continue; }
      const crop = () => sharp(png).extract({ left: 0, top: 0, width: 1896, height: 1200 });
      if (s.docs) await crop().resize(1280).jpeg({ quality: 80, mozjpeg: true }).toFile(path.join(ROOT, 'docs/screenshots', s.docs + '.jpg'));
      if (s.web) await crop().resize(1440).webp({ quality: 78 }).toFile(path.join(ROOT, 'website/img', s.web + '.webp'));
      if (s.name === 'map') await crop().resize(1200).extract({ left: 0, top: 0, width: 1200, height: 630 }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(ROOT, 'website/img/share.jpg'));   // what a shared link shows
      console.log(s.name);
    }
    await ctx.close();
  }
} finally {
  await browser?.close();
  server.kill();
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(tmp, { recursive: true, force: true });
}
