// How the site asks Claude: the API or the Claude Code CLI, and what it says when neither is ready. A made-up
// `claude` command stands in for the CLI: it checks what the real one checks and answers from FAKE_ANSWER.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { placeRow } from '../core/places.mjs';
import { aiError, aiState, backendFor } from '../server/llm.mjs';
import { geocodePlaces } from '../server/geocode.mjs';
import { tmpdir } from './helpers.mjs';

const dir = tmpdir('fake-claude');
const js = path.join(dir, 'claude.mjs'), log = path.join(dir, 'log.jsonl');
fs.writeFileSync(js, `import fs from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: process.env.FAKE_SIGNED_OUT !== '1' })); process.exit(0); }
let stdin = ''; for await (const c of process.stdin) stdin += c;
const schema = JSON.parse(args[args.indexOf('--json-schema') + 1]);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, stdin, schema }) + '\\n');
// as Claude Code 2.1 does
if (schema.$schema) { console.error('Error: --json-schema is not a valid JSON Schema: no schema with key or ref "' + schema.$schema + '"'); process.exit(1); }
if (process.env.FAKE_SIGNED_OUT === '1') { console.log(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' })); process.exit(1); }
console.log(JSON.stringify({ type: 'result', is_error: false, result: '', structured_output: JSON.parse(process.env.FAKE_ANSWER), modelUsage: { 'claude-opus-5-5': {} } }));
`);
const cmd = path.join(dir, process.platform === 'win32' ? 'claude.cmd' : 'claude');
fs.writeFileSync(cmd, process.platform === 'win32' ? `@"${process.execPath}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });

// no credentials of the machine the tests run on
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) delete process.env[k];
process.env.HOME = process.env.USERPROFILE = dir;

const TREE = { people: { I1: { id: 'I1', events: [{ type: 'birth', date: { year: 1880 }, place: 'Millbrook' }] } }, families: {} };
const search = async () => [{ lat: 51.46, lon: -2.59, label: 'Millbrook, England' }];
const run = (db) => geocodePlaces(db, TREE, { search, sleep: async () => {}, minIntervalMs: 0 });

test('without a choice: the API when it has credentials, else Claude Code, else neither', () => {
  process.env.FAMILYKEEPER_CLAUDE = cmd;
  assert.equal(backendFor(null), 'claude-code');
  process.env.ANTHROPIC_API_KEY = 'test';
  assert.equal(backendFor('auto'), 'api');
  assert.equal(backendFor('claude-code'), 'claude-code', 'the setting wins');
  delete process.env.ANTHROPIC_API_KEY;
  process.env.FAMILYKEEPER_CLAUDE = path.join(dir, 'nowhere');
  assert.equal(backendFor('auto'), null);
});

test('places are looked up through Claude Code', async () => {
  process.env.FAMILYKEEPER_CLAUDE = cmd;
  process.env.FAKE_ANSWER = JSON.stringify({ places: [{ n: 1, isPlace: true, name: 'Millbrook', query: 'Millbrook, England', countryCode: 'gb', kind: 'town', lat: 51.5, lon: -2.6, confidence: 'high', note: null }] });
  const db = openDb(path.join(dir, 'a.fkdb'));
  const r = await run(db);
  assert.deepEqual([r.errors, r.found], [[], 1]);
  assert.equal(placeRow(db, 'Millbrook').lat, 51.46);
  const call = JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').at(-1));
  assert.match(call.stdin, /1\. Millbrook/);
  assert.equal(call.args[call.args.indexOf('--model') + 1], 'claude-opus-5-5');
  db.close();
});

test('when Claude cannot be asked, the error says what to do', async () => {
  const db = openDb(path.join(dir, 'b.fkdb'));
  process.env.FAMILYKEEPER_CLAUDE = cmd;
  process.env.FAKE_SIGNED_OUT = '1';
  assert.match((await run(db)).errors[0], /not signed in.*claude setup-token/);
  assert.deepEqual(await aiState('claude-code'), { backend: 'claude-code', problem: 'not-signed-in' });
  delete process.env.FAKE_SIGNED_OUT;
  process.env.FAMILYKEEPER_CLAUDE = path.join(dir, 'nowhere');
  assert.match((await run(db)).errors[0], /not set up on this server/);
  assert.equal((await aiState('auto')).problem, 'none');
  assert.equal((await aiState('claude-code')).problem, 'not-installed');
  assert.equal((await aiState('api')).problem, 'no-credentials');
  assert.equal(aiError(new Error('something else')), 'something else');
  db.close();
});
