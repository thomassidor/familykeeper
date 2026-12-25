// How a setting is shown and stored on Admin -> Data (site/js/views/admin-data.js), and what the server refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// the two functions stand alone: taken from the page's file, which needs a browser
const src = fs.readFileSync(new URL('../site/js/views/admin-data.js', import.meta.url), 'utf8');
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
