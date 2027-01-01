// The leak check (core/leak-check.mjs): the family's words are found in a folder about to be published, allowed
// ones are not, and its git hooks stop a commit and a push. On made-up people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import { leakTerms, leakCheck } from '../core/leak-check.mjs';
import { tmpdir } from './helpers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
// git as nobody in particular: not the settings of whoever runs the tests
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: path.join(tmpdir('gitconfig'), 'none'), GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org' };
const run = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, env: ENV, encoding: 'utf8' }); return { code: r.status, out: `${r.stdout}${r.stderr}` }; };
const fk = (args, cwd) => run(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), ...args], cwd);
const write = (dir, rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const lists = (files) => { const d = tmpdir('lists'); for (const [k, v] of Object.entries(files)) write(d, k, v); return d; };

// put together here: an address written out would be found by the check itself, when it looks through this folder
const at = (who, where) => `${who}@${where}`;
const person = (given, surname, more = {}) => ({ name: { given, surname, full: `${given} ${surname}` }, ...more });
const tree = { people: {
  I1: person('Åse Marie', 'Quarrelsøn', { birth: { place: 'Lower Wexcombe, Exampleshire' }, contact: { emails: [at('aase', 'quarrel.example')], phones: ['+00 5550 1234'] },
    links: [{ url: 'https://www.cousins-tree.example/aase' }] }),
  123456789012: person('Bo', 'Golden'),
} };
const terms = (l = {}) => leakTerms({ tree, lists: lists(l) });
const check = (text, l) => { const d = tmpdir('leak'); write(d, 'a.md', text); return leakCheck(d, terms(l)).map((h) => h.term); };

test('names, places, sites, numbers and addresses from the tree are found, however they are written', () => {
  assert.deepEqual(check('Written by QUARRELSON.'), ['Quarrelsøn']);
  assert.ok(check('see Åse Quarrelsøn').includes('Åse Quarrelsøn'));
  assert.deepEqual(check('a farm in lower-wexcombe'), ['Lower Wexcombe']);
  assert.deepEqual(check('https://cousins-tree.example/x'), ['cousins-tree.example']);
  assert.deepEqual(check('call 00 55 50 12 34'), ['+00 5550 1234']);
  assert.deepEqual(check('/people/123456789012/'), ['person 123456789012']);
  assert.ok(check(`mail ${at('someone', 'somewhere.test')}`).includes(at('someone', 'somewhere.test')));
  assert.deepEqual(check('mail someone@example.org about the lower part'), []);
});

test('the lists add words, let words through, and take whole texts out', () => {
  assert.deepEqual(check('the golden hour'), ['Golden']);
  assert.deepEqual(check('the golden hour', { 'allow.txt': 'golden   # a colour\n' }), []);
  assert.deepEqual(check('on host Shoebox', { 'terms.txt': '# servers\nshoebox\n' }), ['shoebox']);
  const l = { 'allow-phrases.txt': 'github.com/quarrelson/app\n' };
  assert.deepEqual(check('https://github.com/Quarrelson/app', l), []);
  assert.deepEqual(check('https://github.com/quarrelson/app by Quarrelson', l), ['Quarrelsøn'], 'only the exact text is let through');
});

test('a full date of the family is found, however it is written, and other dates are not', () => {
  const dated = { people: { I1: person('Bo', 'Example', { birth: { date: { year: 1871, month: 5, day: 6 } }, death: { date: { iso: '1940-01-01' } },
    research: { findings: [{ eventType: 'baptism', date: { iso: '1871-10-07' }, relative: { name: 'Old Bo', death: '1899-08-09' } }, { eventType: 'census', date: { iso: '1880-03-03' } }] } }) },
  families: { F1: { events: [{ type: 'marriage', date: { iso: '1895-12-11', year: 1895, month: 12, day: 11 } }] } } };
  const found = (text, l = {}) => { const d = tmpdir('leak'); write(d, 'a.md', text); return leakCheck(d, leakTerms({ tree: dated, lists: lists(l) })).map((h) => h.term); };
  for (const d of ['1871-05-06', '6 May 1871', '6. maj 1871', '6 MAY 1871', 'May 6, 1871', '6th of May 1871', '06.05.1871', '6/5/1871']) assert.deepEqual(found(`// born ${d}, a weaver`), [d]);
  assert.equal(found('{ year: 1871, month: 5, day: 6 }').length, 1);
  assert.deepEqual(found('baptised 7. oktober 1871, married 11 Dec 1895, died 9 Aug 1899'), ['7. oktober 1871', '11 Dec 1895', '9 Aug 1899']);
  assert.deepEqual(found('1871, May 1871, 1871-05-07, 11871-05-06, 1940-01-01 and the census of 1880-03-03'), []);
  assert.deepEqual(found('born 6 May 1871', { 'allow.txt': '1871-05-06   # by chance\n' }), []);
});

test('a file name counts, and what git ignores does not', () => {
  const d = tmpdir('leak');
  run('git', ['init', '-q'], d);
  write(d, 'photos/quarrelson.jpg', 'x');
  write(d, '.gitignore', 'private/\n');
  write(d, 'private/notes.md', 'Quarrelson');
  assert.deepEqual(leakCheck(d, terms()).map((h) => [h.file, h.line]), [['photos/quarrelson.jpg', 0]]);
});

test('the command: a database and lists next to familykeeper.json, and never clean for want of words', () => {
  const home = tmpdir('home'), d = tmpdir('leak');
  write(d, 'a.md', 'one\nBo Example wrote this\n');
  write(home, 'familykeeper.json', '{ "db": "family.fkdb" }');
  const none = fk(['leak-check', d], home);
  assert.equal(none.code, 1);
  assert.match(none.out, /Nothing to look for/);

  const db = openDb(path.join(home, 'family.fkdb'));
  dbVfs(db).write('sources/f.ged', '0 HEAD\n0 @I1@ INDI\n1 NAME Bo /Example/\n0 TRLR\n');
  const early = fk(['leak-check', d], home);
  assert.equal(early.code, 1);
  assert.match(early.out, /not built yet/);
  treeJson(db);
  db.close();
  const found = fk(['leak-check', d], home);
  assert.equal(found.code, 1);
  assert.match(found.out, /a\.md:2 {2}"Bo Example"/);
  write(home, 'leak-check/allow.txt', 'Example\nBo Example\n');
  write(home, 'leak-check/terms.txt', 'shoebox\n');
  const clean = fk(['leak-check', d], home);
  assert.equal(clean.code, 0, clean.out);
});

test('the names can come from the tree that export-files wrote, for the command and its hooks', () => {
  const home = tmpdir('home'), d = tmpdir('clone');
  write(d, 'a.md', 'one\nBo Example wrote this\n');
  const file = write(home, 'out/tree.json', JSON.stringify({ people: { I1: person('Bo', 'Example') } }));
  const found = fk(['leak-check', d, '--tree', 'out/tree.json'], home);
  assert.equal(found.code, 1);
  assert.match(found.out, /a\.md:2 {2}"Bo Example"/);
  assert.doesNotMatch(found.out, /No database/);
  for (const [text, why] of [['{"people":{}}', /no people in/], ['not json', /can't be read as a tree/]]) {
    const r = fk(['leak-check', d, '--tree', write(home, 'bad.json', text)], home);
    assert.equal(r.code, 1);
    assert.match(r.out, why);
  }
  assert.match(fk(['leak-check', d, '--tree'], home).out, /--tree needs a file/);

  run('git', ['init', '-q', '-b', 'main'], d);
  assert.equal(fk(['leak-check', d, '--install-hooks', '--tree', file], home).code, 0);
  run('git', ['add', '.'], d);
  const stopped = run('git', ['commit', '-qm', 'a'], d);
  assert.notEqual(stopped.code, 0);
  assert.match(stopped.out, /"Bo Example"[\s\S]*nothing was committed/);
});

test('an unknown command fails, so that a script which relies on one stops', () => {
  assert.equal(fk(['leak-chekc', '.'], tmpdir('home')).code, 1);
  assert.equal(fk(['help'], tmpdir('home')).code, 0);
});

test('the hooks stop a commit and a push, and leave the hook of somebody else alone', () => {
  const home = tmpdir('it\'s home'), d = tmpdir('clone'), remote = tmpdir('remote');
  write(home, 'leak-check/terms.txt', 'shoebox\n');
  run('git', ['init', '-q', '--bare'], remote);
  run('git', ['init', '-q', '-b', 'main'], d);
  run('git', ['remote', 'add', 'origin', remote], d);
  const install = (...more) => fk(['leak-check', d, '--install-hooks', '--db', path.join(home, 'none.fkdb'), ...more], home);

  write(d, '.git/hooks/pre-push', '#!/bin/sh\nexit 0\n');
  assert.match(install().out, /another pre-push hook/);
  assert.equal(fs.existsSync(path.join(d, '.git/hooks/pre-commit')), false, 'nothing is written when one is in the way');
  assert.equal(install('--force').code, 0);
  assert.equal(install().code, 0, 'its own hooks it replaces');

  write(d, 'a.md', 'all fine\n');
  run('git', ['add', '.'], d);
  const ok = run('git', ['commit', '-qm', 'a'], d);
  assert.equal(ok.code, 0, ok.out);
  write(d, 'b.md', 'runs on shoebox\n');
  run('git', ['add', '.'], d);
  const stopped = run('git', ['commit', '-qm', 'b'], d);
  assert.notEqual(stopped.code, 0);
  assert.match(stopped.out, /b\.md:1 {2}"shoebox"[\s\S]*nothing was committed/);

  // what is staged counts, not what is on disk
  write(d, 'b.md', 'runs somewhere\n');
  assert.notEqual(run('git', ['commit', '-qm', 'b'], d).code, 0);
  // and a push looks into the commits: this one has the word, the file on disk no longer
  run('git', ['commit', '-qm', 'b', '--no-verify'], d);
  const push = () => run('git', ['push', '-q', 'origin', 'main'], d);
  const inCommit = push();
  assert.notEqual(inCommit.code, 0);
  assert.match(inCommit.out, /commit [0-9a-f]+, b\.md {2}"shoebox"[\s\S]*nothing was pushed/);
  run('git', ['add', '.'], d);
  run('git', ['commit', '-q', '--amend', '--no-verify', '-m', 'made on the shoebox'], d);
  assert.match(push().out, /commit [0-9a-f]+, message {2}"shoebox"/);
  run('git', ['commit', '-q', '--amend', '-m', `made here\n\nCo-Authored-By: Shoebox <${at('x', 'y.test')}>`], d);
  assert.equal(push().code, 0, 'the co-author line is let through');
  // on disk only
  write(d, 'c.md', 'shoebox\n');
  run('git', ['commit', '-q', '--allow-empty', '-m', 'c'], d);
  assert.match(push().out, /c\.md:1 {2}"shoebox"/);
  fs.rmSync(path.join(d, 'c.md'));

  // a merge of what the remote has already is not looked through again, a branch's own commits are
  assert.equal(push().code, 0);
  run('git', ['switch', '-qc', 'side', 'HEAD~1'], d);
  write(d, 'e.md', 'on shoebox\n');
  run('git', ['add', '.'], d);
  run('git', ['commit', '-qm', 'e', '--no-verify'], d);
  run('git', ['rm', '-q', 'e.md'], d);
  run('git', ['commit', '-qm', 'without e'], d);
  run('git', ['merge', '-q', '-m', 'merge', 'main'], d);
  const side = run('git', ['push', '-q', 'origin', 'side'], d);
  assert.equal((side.out.match(/"shoebox"/g) || []).length, 1, side.out);
  assert.match(side.out, /, e\.md {2}"shoebox"/);
});
