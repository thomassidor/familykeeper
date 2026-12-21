// The project's website (website/): one static page, served with a strict Content-Security-Policy, so it
// has no script and nothing inline, and every file it names is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'website');
const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8');

test('the website has no script and nothing inline', () => {
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<style/i);
  assert.doesNotMatch(html, /\sstyle=/i);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
});

test('every file the website names is in website/', () => {
  const refs = [
    ...[...html.matchAll(/\s(?:src|href|srcset)="([^"]+)"/g)].map((m) => m[1]),
    ...[...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1].replace(/["']/g, '')),
  ].filter((r) => !/^(https?:|mailto:|#|data:)/.test(r));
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
