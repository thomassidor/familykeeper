// The site's files are loaded by the browser as they are, one page at a time: a name imported from the wrong file
// would only show when somebody opens that page. Every name a file in site/js imports must be exported there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const JS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'js');
const read = (f) => fs.readFileSync(f, 'utf8');
const files = fs.readdirSync(JS, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(JS, f));

/** The names a file exports; null when it passes on everything of another file (export *). */
function exportsOf(file) {
  const src = read(file), names = new Set();
  if (/^export \*/m.test(src)) return null;
  for (const m of src.matchAll(/^export (?:async )?(?:function\*?|class|const|let|var) ([\w$]+)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/^export (?:const|let|var) ([^;]*?=[^;]*);/gm)) for (const n of m[1].matchAll(/(?:^|, )([\w$]+) =/g)) names.add(n[1]);
  for (const m of src.matchAll(/^export \{([^}]*)\}/gm)) for (const n of m[1].split(',')) if (n.trim()) names.add(n.trim().split(/\s+as\s+/).pop());
  if (/^export default/m.test(src)) names.add('default');
  return names;
}

test('every name a page imports is there', () => {
  let seen = 0;
  const wrong = [];
  for (const f of files) for (const m of read(f).matchAll(/^import \{([^}]*)\} from '(\.[^']+)'/gm)) {
    const target = path.resolve(path.dirname(f), m[2]);
    assert.ok(fs.existsSync(target), `${path.relative(JS, f)} imports ${m[2]}, which is not there`);
    const there = exportsOf(target);
    for (const n of m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
      seen++;
      if (there && !there.has(n)) wrong.push(`${path.relative(JS, f)}: ${n} from ${m[2]}`);
    }
  }
  assert.ok(seen > 200, `only ${seen} names read`);
  assert.deepEqual(wrong, []);
});
