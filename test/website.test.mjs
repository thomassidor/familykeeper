// The project's website (website/): one static page, served with a strict Content-Security-Policy, so it
// has nothing inline and no script but the visit counter's, and every file it names is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'website');
const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8');

test('the website has nothing inline, and no script but the visit counter', () => {
  // the one script: tallykeeper's counter, from the site's own address (no cookies, nothing stored)
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.deepEqual(scripts.map((m) => m[0].match(/\ssrc="([^"]+)"/)?.[1]), ['/_tk/script.js']);
  assert.ok(scripts.every((m) => m[1].trim() === ''), 'no inline script');
  assert.doesNotMatch(html, /<style/i);
  assert.doesNotMatch(html, /\sstyle=/i);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test('every file the website names is in website/', () => {
  const refs = [
    ...[...html.matchAll(/\s(?:src|href|srcset)="([^"]+)"/g)].map((m) => m[1]),
    ...[...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1].replace(/["']/g, '')),
  ].filter((r) => !/^(https?:|mailto:|#|data:|\/_tk\/|demo\/$)/.test(r));   // /_tk/ and demo/ (the public demo) are served by the host
  assert.ok(refs.length > 10);
  for (const r of refs) assert.ok(fs.existsSync(path.join(WEB, r)), `${r} is missing`);
});

test('every picture has an alt text and its size', () => {
  for (const [img] of html.matchAll(/<img\b[^>]*>/g)) {
    assert.match(img, /\salt="/, img);
    assert.match(img, /\swidth="\d+"/, img);
    assert.match(img, /\sheight="\d+"/, img);
  }
});

test('opening the demo is counted, from every link to it', () => {
  const links = [...html.matchAll(/<a\b[^>]*href="demo\/"[^>]*>/g)].map((m) => m[0]);
  assert.ok(links.length >= 3);
  for (const a of links) assert.match(a, /\sdata-tk-event="Demo opened"/, a);
});
