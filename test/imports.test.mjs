// Write paths: checks before storing, previews, GEDCOM re-import, research import, audit log.
// Runs on a tiny made-up family, not on real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import { applyChanges, importGedcom, ChangeRejected } from '../core/imports.mjs';
import { researchBrief, researchImport } from '../core/research/workspace.mjs';
import { upsertSource } from '../core/research/store.mjs';
import { validateFile } from '../core/validate.mjs';
import { tmpdir } from './helpers.mjs';

const ged = (extra = '', deathYear = '1901') => `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Anna /Example/
1 SEX F
1 BIRT
2 DATE 1850
1 DEAT
2 DATE ${deathYear}
1 FAMS @F1@
0 @I2@ INDI
1 NAME Bo /Example/
1 SEX M
1 BIRT
2 DATE 1848
1 FAMS @F1@
0 @I3@ INDI
1 NAME Carl /Example/
1 SEX M
1 BIRT
2 DATE 1875
1 FAMC @F1@
0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I1@
1 CHIL @I3@
${extra}0 TRLR
`;

function fresh() {
  const db = openDb(path.join(tmpdir('imports'), 't.fkdb'));
  const v = dbVfs(db);
  v.write('sources/family.ged', ged());
  v.write('corrections.json', JSON.stringify({ corrections: [{ id: 'anna-death', title: 'Anna died 1902', ops: [{ op: 'date', person: 'I1', event: 'death', date: { raw: '1902', year: 1902, iso: '1902' } }] }] }));
  return { db, v };
}
const tree = (db) => JSON.parse(treeJson(db).json);

test('a file that fails its check is not stored, and nothing else changes', () => {
  const { db, v } = fresh();
  const before = v.meta('corrections.json').sha256;
  assert.throws(() => applyChanges(db, [{ path: 'corrections.json', bytes: '{"corrections":[{"id":"x","ops":[{"op":"explode"}]}]}' }]), ChangeRejected);
  assert.throws(() => applyChanges(db, [{ path: 'research/g.json', bytes: '{not json' }]), ChangeRejected);
  assert.equal(v.meta('corrections.json').sha256, before);
  assert.equal(v.exists('research/g.json'), false);
  db.close();
});

test('a change whose report nobody reads is checked and logged all the same, and the next read has it', () => {
  const { db, v } = fresh();
  const was = Object.keys(tree(db).people).length, add = JSON.stringify({ corrections: [] });
  assert.throws(() => applyChanges(db, [{ path: 'research/g.json', bytes: '{not json' }], { report: false }), ChangeRejected);
  assert.equal(v.exists('research/g.json'), false);
  const r = applyChanges(db, [{ path: 'sources/family.ged', bytes: ged('0 @I4@ INDI\n1 NAME Dora /Example/\n') }, { path: 'corrections.json', bytes: add }], { report: false });
  assert.equal(r.report, undefined);
  assert.deepEqual(r.written, ['sources/family.ged', 'corrections.json']);
  assert.equal(Object.keys(tree(db).people).length, was + 1);
  assert.ok(db.auditLog().length >= 3);
  db.close();
});

test('a dry run reports the effect and stores nothing', () => {
  const { db } = fresh();
  const people = Object.keys(tree(db).people).length;
  const r = applyChanges(db, [{ path: 'sources/family.ged', bytes: ged('0 @I4@ INDI\n1 NAME Dora /Example/\n') }], { dryRun: true });
  assert.equal(r.dryRun, true);
  assert.equal(r.report.addedCount, 1);
  assert.equal(Object.keys(tree(db).people).length, people);
  assert.equal(db.auditLog().length, 0);
  db.close();
});

test('re-importing a GEDCOM keeps corrections and reports what no longer attaches', () => {
  const { db, v } = fresh();
  assert.equal(tree(db).people['I1'].death.date.year, 1902, 'correction applied');
  db.addTag('photo-1', { person_id: 'I3', x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  // the new export has a different (still wrong) death year, lacks Carl and uses another file name
  const without = ged('', '1899').replace(/0 @I3@ INDI[\s\S]*?(?=0 @F1@)/, '').replace('1 CHIL @I3@\n', '');
  const r = importGedcom(db, { name: 'family-2027.ged', bytes: without });
  const t = tree(db);
  assert.equal(t.people['I1'].death.date.year, 1902, 'the correction survives the re-import');
  assert.equal(t.people['I3'], undefined);
  assert.deepEqual(r.report.peopleRemoved.map((p) => p.id), ['I3']);
  assert.equal(r.report.tagsDetached.length, 1, 'the photo tag is reported, not deleted');
  assert.equal(db.allTags().length, 1);
  assert.deepEqual(v.list('sources'), ['family-2027.ged']);
  assert.equal(db.setting('pipeline.gedcom'), 'sources/family-2027.ged');
  // the replaced file's bytes are kept for the import history
  const old = db.importHistory().find((i) => i.kind === 'gedcom.replaced');
  assert.ok(old && db.raw.prepare('SELECT 1 FROM blobs WHERE sha256 = ?').get(old.sha256));
  // and importing the old export again brings Carl back with his tag
  const back = importGedcom(db, { name: 'family.ged', bytes: ged() });
  assert.equal(back.report.tagsDetached.length, 0);
  assert.ok(tree(db).people['I3']);
  db.close();
});

test('the brief: the general one with this site\'s rules and archives, or the family\'s own', () => {
  const { db, v } = fresh();
  const brief = () => { const ws = tmpdir('ws'); researchBrief(db, { group: 'ex-test', people: ['I1'], out: ws, force: true }); return fs.readFileSync(path.join(ws, 'BRIEF.md'), 'utf8'); };
  assert.match(brief(), /None are registered/);
  db.setSetting('research.livingCutoffYear', '1931');
  db.setSetting('research.language', 'Danish');
  db.setSetting('research.droppedTopics', 'The Example farm');
  upsertSource(db, { id: 'demo', name: 'Demo archive', domains: ['archive.example'], policy: { minIntervalSec: 42 } });
  const text = brief();
  assert.match(text, /born 1931 or later/);
  assert.match(text, /Write in Danish/);
  assert.match(text, /not to pursue: The Example farm\./);
  assert.match(text, /\*\*Demo archive\*\* \(archive\.example\): At least 42 s between requests/);
  assert.doesNotMatch(text, /\{\{|undefined|Enforced by the fetch tools/);
  // the example in it is a research group the checks accept
  const example = JSON.parse(text.match(/```json\n([\s\S]*?)```/)[1].replaceAll('<person id>', 'I1').replaceAll('<group>', 'ex-test'));
  const { errors } = validateFile('research/ex-test.json', JSON.stringify(example), { vfs: v });
  assert.deepEqual(errors, []);
  v.write('research/BRIEF.md', '# Ours\n');
  assert.equal(brief(), '# Ours\n');
  db.close();
});

test('research brief writes a workspace; research import checks it and replaces the group', () => {
  const { db, v } = fresh();
  const ws = tmpdir('ws');
  researchBrief(db, { group: 'ex-test', people: ['I1'], out: ws, force: true });
  for (const f of ['BRIEF.md', 'TASK.md', 'people.json', 'tree.json']) assert.ok(fs.existsSync(path.join(ws, f)), f);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ws, 'people.json'), 'utf8'))['I1'].relatives.children[0].id, 'I3');

  const finding = (id, img) => ({ id, title: 'Burial', confidence: 'confirmed', sources: [{ title: 'Parish book', citation: 'p. 3' }], ...(img ? { images: [{ file: `images/ex-test/${img}` }] } : {}) });
  const writeGroup = (findings) => fs.writeFileSync(path.join(ws, 'ex-test.json'), JSON.stringify({ group: 'ex-test', researchedAt: '2026-12-19', people: { I1: { findings } } }));
  fs.mkdirSync(path.join(ws, 'images', 'ex-test'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'images', 'ex-test', 'a.jpg'), 'jpeg-a');
  fs.writeFileSync(path.join(ws, 'ex-test.md'), '# ex-test\n');
  writeGroup([finding('ex-test-1', 'a.jpg')]);

  const r = researchImport(db, ws);
  assert.equal(r.group, 'ex-test');
  assert.equal(tree(db).people['I1'].research.findings[0].images[0].local, 'research/images/ex-test/a.jpg');
  assert.ok(db.importHistory().some((i) => i.kind === 'research' && i.label === 'ex-test'));

  // a second run without the image removes it; the finding stays
  fs.rmSync(path.join(ws, 'images'), { recursive: true });
  writeGroup([finding('ex-test-1')]);
  researchImport(db, ws);
  assert.equal(v.exists('research/images/ex-test/a.jpg'), false);
  assert.equal(tree(db).people['I1'].research.findings.length, 1);

  // a finding without sources is refused
  writeGroup([{ id: 'ex-test-2', confidence: 'possible', sources: [] }]);
  assert.throws(() => researchImport(db, ws), ChangeRejected);
  db.close();
});

test('every change is in the audit log, with who made it', () => {
  const { db } = fresh();
  applyChanges(db, [{ path: 'notes/a.md', bytes: 'hello' }], { actor: 'admin', action: 'files.upload' });
  applyChanges(db, [{ path: 'notes/a.md', remove: true }], { actor: 'cli', action: 'files' });
  const log = db.auditLog().map((r) => `${r.actor} ${r.action} ${r.entity_id ?? ''}`.trim());
  assert.ok(log.includes('admin files.upload notes/a.md'));
  assert.ok(log.includes('cli files.remove notes/a.md'));
  db.close();
});
