// Counting which kinds of pages are opened (site/js/pagecount.js): only a fixed word leaves the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { countPage, kindOf, pageView } from '../site/js/pagecount.js';
import { fileURLToPath } from 'node:url';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('what is sent is one of a few words, without a cookie', () => {
  const sent = [];
  const o = { on: true, root: 'https://www.example.org/', nav: {}, send: async (url, init) => { sent.push([url, init]); } };
  assert.equal(countPage('person', o), true);
  assert.equal(countPage('person', o), false, 'from one person to the next is the same kind of page');
  assert.equal(countPage(undefined, o), true);
  assert.equal(countPage('code=abc-123', o), false, 'an address with anything else in it');
  assert.equal(countPage('Ann Example', o), false);
  assert.deepEqual(sent.map(([, i]) => JSON.parse(i.body)), [
    { n: 'pageview', u: 'https://www.example.org/person', d: 'example.org' }, { n: 'pageview', u: 'https://www.example.org/', d: 'example.org' }]);
  for (const [url, i] of sent) assert.deepEqual([url, i.credentials, i.referrerPolicy], ['/_tk/e', 'omit', 'strict-origin']);
  assert.equal(pageView('map', 'https://example.org/family/').u, 'https://example.org/family/map', 'under a path');
});

test('off, or asked not to: nothing is sent', () => {
  const send = () => assert.fail('sent');
  for (const o of [{ on: false, nav: {} }, { on: undefined, nav: {} }, { on: true, nav: { globalPrivacyControl: true } }, { on: true, nav: { doNotTrack: '1' } }]) {
    assert.equal(countPage('timeline', { root: 'https://example.org/', send, ...o }), false);
  }
});

test('every page of the site has its word', () => {
  const app = fs.readFileSync(path.join(ROOT, 'site/js/app.js'), 'utf8');
  const cases = [...app.slice(app.indexOf('switch (view) {'), app.indexOf('let shown = 0')).matchAll(/case '([\w-]+)'/g)].map((m) => m[1]);
  assert.ok(cases.length > 15);
  for (const c of cases) assert.equal(kindOf(c), c, `${c} is missing in pagecount.js`);
});

test('the setting is off by default, and the browser is told when it is on', async (t) => {
  const file = path.join(tmpdir('pagecount'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db); storeTree(db);
  const { createAuth } = await import('../server/auth.mjs');
  const code = (await createAuth(db).addUser({ name: 'Vera', role: 'viewer' })).code;
  t.after(() => db.close());
  const s = await startServer(file);
  t.after(() => s.stop());
  const cookie = await signIn(s.base, code);
  const me = async () => (await fetch(`${s.base}/api/me`, { headers: { Cookie: cookie } })).json();
  assert.equal((await me()).countPages, undefined);
  db.setSetting('site.countPages', '1');
  assert.equal((await me()).countPages, true);
});
