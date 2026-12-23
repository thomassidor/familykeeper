// docs/own-setup.md, followed: its familykeeper.json and fk.mjs, beside familykeeper, run a command with their settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers.mjs';

test('the setup in docs/own-setup.md works from any folder', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const doc = fs.readFileSync(path.join(root, 'docs/own-setup.md'), 'utf8').replace(/\r\n/g, '\n');
  const block = (kind) => doc.match(new RegExp(`\`\`\`${kind}\\n([\\s\\S]*?)\`\`\``))[1];
  const home = tmpdir('own setup');
  fs.symlinkSync(root, path.join(home, 'familykeeper'), 'junction');
  fs.writeFileSync(path.join(home, 'familykeeper.json'), block('json'));
  fs.writeFileSync(path.join(home, 'fk.mjs'), block('js'));
  const r = spawnSync(process.execPath, [path.join(home, 'fk.mjs'), 'status'], { cwd: tmpdir('elsewhere'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(path.join('data', 'family.fkdb')), r.stdout);
});
