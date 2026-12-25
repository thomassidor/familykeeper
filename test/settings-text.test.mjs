// How a setting is shown and stored on Admin -> Settings (site/js/views/admin-settings.js), and its words in Danish.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KNOWN_SETTINGS } from '../server/admin-data.mjs';
import { adapters } from '../core/adapters.mjs';
import danish from '../site/js/i18n/da-settings.js';

// the two functions stand alone: taken from the page's file, which needs a browser
const src = fs.readFileSync(new URL('../site/js/views/admin-settings.js', import.meta.url), 'utf8');
const part = src.slice(src.indexOf('const LINE = '), src.indexOf('/** About how many lines')).replace(/export function/g, 'function');
const { settingText, settingValue } = new Function(`${part}\nreturn { settingText, settingValue };`)();

test('a long list is shown on several lines and stored as it was', () => {
  const v = JSON.stringify([{ from: 1893, to: 1914, title: 'A made-up time', text: 'What happened then, told in one long line.' }]);
  const shown = settingText(v);
  assert.ok(shown.split('\n').length > 5);
  assert.equal(settingValue(shown), v);
});

test('short values, plain text and a list with a slip in it stay as they are', () => {
  for (const v of ['["world"]', 'The Example family', '', 'x'.repeat(200)]) { assert.equal(settingText(v), v); assert.equal(settingValue(v), v); }
  const wrong = '[{"from":1893,\n"to":1914';
  assert.equal(settingValue(wrong), wrong);
  assert.equal(settingValue('two\nlines'), 'two\nlines');
});

test('what each setting does is said in Danish too', () => {
  const own = new Set(adapters().flatMap((a) => Object.keys(a.settings || {})));   // one family's own
  // the name of the site has its own field on the page
  assert.deepEqual(Object.keys(KNOWN_SETTINGS).filter((k) => !own.has(k) && k !== 'site.title' && !danish[k]), []);
  assert.deepEqual(Object.keys(danish).filter((k) => !KNOWN_SETTINGS[k]), []);
});
