// The site's languages: which it has, whose choice counts, and what the server says in the reader's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { siteLanguages, languageCode, guessLanguage } from '../core/languages.mjs';
import { policy, personBlocked } from '../core/research/policy.mjs';
import { untranslated } from '../core/research/translate.mjs';
import { callTool } from '../core/research/tools.mjs';
import { digestFor } from '../core/digest.mjs';
import { mapTreeTexts } from '../site/js/tree-texts.js';
import { setLanguage, sayError, placeWords } from '../site/js/i18n.js';
import errors from '../site/js/i18n/da-errors.js';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('the languages of a site: its own and the research\'s, or the ones it is given', () => {
  const db = (s) => ({ settings: () => s });
  assert.deepEqual(['da', 'da-DK', 'Danish', 'Dansk', 'engelsk', 'Klingon', ''].map(languageCode), ['da', 'da', 'da', 'da', 'en', null, null]);
  assert.deepEqual(siteLanguages(db({})), ['en']);
  assert.deepEqual(siteLanguages(db({ 'site.locale': 'da-DK' })), ['da', 'en']);
  assert.deepEqual(siteLanguages(db({ 'site.locale': 'da', 'research.language': 'Danish' })), ['da']);
  assert.deepEqual(siteLanguages(db({ 'site.languages': '["da","en"]' })), ['da', 'en']);
  assert.deepEqual(['He was a baker and lived with his son', 'Han var bager og boede hos sin datter', 'Anna 1901', 'baker'].map(guessLanguage), ['en', 'da', null, null]);
});

test('the server\'s messages in Danish, with what is filled in', async (t) => {
  t.after(() => setLanguage('en'));
  assert.equal(await sayError('Sign in first.'), 'Sign in first.');
  await setLanguage('da');
  assert.equal(await sayError('Sign in first.'), 'Log ind først.');
  assert.equal(await sayError('There is no person I7 in the tree.'), 'Personen I7 findes ikke i træet.');
  assert.equal(await sayError('The marriage date: "1901-13": there is no month 13'), 'Vielsesdatoen: "1901-13": Der er ingen måned 13');
  assert.equal(await sayError('The birth date of Ann Example was changed again after this change. Undo the later change first.'), 'Fødselsdatoen for Ann Example er blevet ændret igen siden. Fortryd først den senere ændring.');
  assert.equal(await sayError('Something else.'), 'Something else.');
  assert.deepEqual(['Bristol, England, United Kingdom', 'Odense, Denmark', 'Danmark', 'Hillside'].map(placeWords), ['Bristol, England, Storbritannien', 'Odense, Danmark', 'Danmark', 'Hillside']);
});

test('the server still says each message that has a translation', () => {
  const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.mjs$/.test(e.name) ? [path.join(d, e.name)] : []));
  const src = [...files(path.join(ROOT, 'server')), ...files(path.join(ROOT, 'core'))].map((f) => fs.readFileSync(f, 'utf8')).join('\n').replace(/\\(['"`])/g, '$1');
  const gone = Object.keys(errors).filter((k) => !k.split(/"?\{\w\}"?/).every((part) => src.includes(part)));
  assert.deepEqual(gone, []);
});

test('what is written in the tree is translated for who reads in that language, and the choice is on the account', async (t) => {
  const file = path.join(tmpdir('languages'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  db.setSetting('site.languages', 'en, da');
  const asked = await callTool(db, 'texts_to_translate', { kind: 'story', language: 'Danish' });
  const { texts, about } = asked.text.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l))[0];
  const [id, text] = Object.entries(texts)[0], years = [...new Set(text.match(/\b1[4-9]\d\d\b/g) || [])].join(' ');
  assert.ok(about);
  // nothing about someone who may be living is given out
  const tree0 = JSON.parse(treeJson(db).json), pol = policy(db), blocked = Object.values(tree0.people).filter((p) => personBlocked(pol, p, tree0));
  const given = new Set(untranslated(db, { max: Infinity }).items.flatMap((x) => Object.values(x.texts)));
  const theirs = blocked.flatMap((p) => [p.story, p.about, ...(p.notes || []), ...(p.media || []).map((m) => m.caption)].flat()).filter((s) => typeof s === 'string');
  // a portion never outgrows its size, whoever it is about, and the portions together are everything
  const small = untranslated(db, { max: 300 }), sizes = small.items.flatMap((x) => Object.values(x.texts)).map((s) => s.length);
  assert.ok(sizes.length === 1 || sizes.reduce((a, b) => a + b, 0) <= 300);
  assert.equal(sizes.length + small.left, untranslated(db, { max: Infinity }).items.flatMap((x) => Object.keys(x.texts)).length);
  assert.ok(theirs.length && given.size);
  assert.deepEqual(theirs.filter((s) => given.has(s)), []);
  assert.match((await callTool(db, 'save_translations', { translations: [{ id, text: `Oversat ${years} ${(text.match(/\[[^\]\s]+-f\d+\]/g) || []).join(' ')}` }] })).text, /^1 saved/);

  const auth = createAuth(db), user = await auth.addUser({ name: 'owner', role: 'admin' });
  const srv = await startServer(file);
  t.after(() => { srv.stop(); db.close(); });
  const headers = { Cookie: await signIn(srv.base, user.code), 'Content-Type': 'application/json', Origin: srv.base };
  const get = async (p) => (await fetch(`${srv.base}${p}`, { headers })).json();
  const da = await get('/data/texts-da.json');
  assert.deepEqual(Object.keys(da), [text]);
  assert.deepEqual(await get('/data/texts-en.json'), {});
  const tree = mapTreeTexts(JSON.parse(treeJson(db).json), (s) => da[s] ?? s);
  const changed = Object.values(tree.people).filter((p) => p.written);
  assert.equal(changed.length, 1);
  assert.match(JSON.stringify(changed[0].story || '') + JSON.stringify(changed[0].about || '') + JSON.stringify(changed[0].notes || ''), /Oversat/);

  assert.equal((await get('/api/me')).language, null);
  const put = (language) => fetch(`${srv.base}/api/me/account`, { method: 'PUT', headers, body: JSON.stringify({ language }) });
  assert.equal((await put('xx')).status, 400);
  assert.equal((await put('da')).status, 200);
  assert.equal((await get('/api/me')).language, 'da');
  const mail = (language) => digestFor(db, { tree: JSON.parse(treeJson(db).json), user: { name: 'Bo', language } }).text;
  assert.notEqual(mail('da'), mail('en'));
});
