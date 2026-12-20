// The tree kept in the database (core/tree-store.mjs): the move gives back exactly the tree the
// files built, changes go to rows, the imported files no longer change the tree, and the GEDCOM
// export reads back in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { buildTree } from '../core/pipeline.mjs';
import { treeJson, pipelineOptions } from '../core/materialize.mjs';
import { applyChanges, ChangeRejected } from '../core/imports.mjs';
import { storeTree, isStored, changeTree, readTree, treeRevision, canonical, firstDiff } from '../core/tree-store.mjs';
import { applyCorrections, correctionRules, loadCorrections } from '../core/research/corrections.mjs';
import { applyAdditions, loadAdditions } from '../core/research/additions.mjs';
import { treeToGedcom } from '../core/gedcom-export.mjs';
import { gedcomToTree } from '../importers/gedcom/gedcom.mjs';
import { diffFields, fieldsOf, applyFields } from '../core/person-fields.mjs';
import { tmpdir } from './helpers.mjs';

function demo(name) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  return db;
}
const tree = (db) => JSON.parse(treeJson(db).json);

test('the move keeps exactly the tree the files built, and --check changes nothing', () => {
  const db = demo('store-move');
  const now = new Date('2026-12-19T12:00:00Z');
  const fromFiles = buildTree(dbVfs(db), { ...pipelineOptions(db), now }).tree;
  const tried = storeTree(db, { now, check: true });
  assert.equal(tried.kept, false);
  assert.equal(isStored(db), false, 'a check stores nothing');
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM tree_people').get().n, 0);

  const r = storeTree(db, { now, actor: 'cli' });
  assert.equal(r.kept, true);
  assert.equal(r.people, Object.keys(fromFiles.people).length);
  assert.equal(isStored(db), true);
  assert.equal(firstDiff(JSON.parse(canonical(fromFiles)), JSON.parse(canonical(tree(db)))), null, 'the site reads the same tree');
  assert.ok(tree(db).people.I1.research?.findings?.length, 'research is still attached from the files');
  assert.throws(() => storeTree(db), /already kept/);
  assert.ok(db.auditQuery({ action: 'tree.store' }).length === 1);
  db.close();
});

test('the corrections\' rules are the same whether worked out from the list or by applying it', () => {
  const db = demo('store-rules');
  const vfs = dbVfs(db);
  const list = loadCorrections(vfs.json('corrections.json'));
  const t = buildTree(vfs, { ...pipelineOptions(db) }).tree;
  // a tree as it was before the corrections: rebuild from GEDCOM is enough to apply them again
  applyAdditions(t, loadAdditions(vfs.json('additions.json')));
  const applied = applyCorrections(t, list);
  const worked = correctionRules(list);
  assert.deepEqual(worked.aliases, applied.aliases);
  assert.deepEqual([...worked.resolved], [...applied.resolved]);
  assert.deepEqual(worked.noteRules.map((r) => [r.person, String(r.test), r.title]), applied.noteRules.map((r) => [r.person, String(r.test), r.title]));
  db.close();
});

test('once stored, the imported files no longer change the tree, but research files still do', () => {
  const db = demo('store-refuse');
  storeTree(db);
  const ged = dbVfs(db).read('sources/family.ged');
  assert.throws(() => applyChanges(db, [{ path: 'sources/other.ged', bytes: ged }]), (e) => e instanceof ChangeRejected && e.final && /kept in the database/.test(e.errors[0]));
  assert.throws(() => applyChanges(db, [{ path: 'corrections.json', bytes: '{"corrections":[]}' }], { force: true }), ChangeRejected, 'not even with force');
  const res = JSON.parse(dbVfs(db).read('research/demo-hartwell.json'));
  res.summary = 'A new summary.';
  applyChanges(db, [{ path: 'research/demo-hartwell.json', bytes: JSON.stringify(res) }]);
  assert.equal(tree(db).research.groups[res.group].summary, 'A new summary.');
  db.close();
});

test('changes go to rows: details, a new person in a family, taking a link out, removing', () => {
  const db = demo('store-edit');
  storeTree(db);
  const rev = treeRevision(db);
  changeTree(db, 'user:7', (ed) => {
    const p = ed.person('I1');
    applyFields(p, diffFields(fieldsOf(p), { nickname: 'Tom', birthDate: '1842', deathPlace: 'Bath' }).changes);
    ed.putPerson(p);
  });
  assert.equal(treeRevision(db), rev + 1);
  let t = tree(db);
  assert.equal(t.people.I1.name.nickname, 'Tom');
  assert.equal(t.people.I1.birth.date.raw, '1842');
  assert.equal(t.people.I1.death.place, 'Bath');
  assert.deepEqual(t.people.I1.events.find((e) => e.type === 'death'), t.people.I1.death, 'p.death follows the event');
  assert.equal(t.people.I1.edited.by, 'user:7', 'an unknown user shows as their id');
  assert.ok(t.people.I1.media.length, 'photos are not touched by a change of details');

  const fam = t.people.I1.spouseIn[0];
  const kids = t.families[fam].children.length;
  changeTree(db, 'cli', (ed) => {
    ed.putPerson({ id: 'P-new', name: { full: 'Rosa Hartwell', given: 'Rosa', surname: 'Hartwell' }, sex: 'F', events: [] }, { created: true });
    ed.link(fam, 'P-new', 'child');
  });
  t = tree(db);
  assert.equal(t.families[fam].children.length, kids + 1);
  assert.equal(t.families[fam].children.at(-1), 'P-new', 'last in the family');
  assert.deepEqual(t.people['P-new'].childOf, [fam]);
  assert.equal(t.people['P-new'].addedBy.by, 'Command line');
  assert.equal(t.people['P-new'].edited, undefined);
  assert.throws(() => changeTree(db, 'cli', (ed) => ed.link(fam, 'P-new', 'husband')), /already has a husband/);

  // a family left with one person goes when the link is taken out
  changeTree(db, 'cli', (ed) => {
    ed.putFamily({ id: 'PF-x', events: [] }, { created: true });
    ed.link('PF-x', 'I1', 'husband'); ed.link('PF-x', 'P-new', 'wife');
  });
  assert.equal(tree(db).families['PF-x'].wife, 'P-new');
  const gone = changeTree(db, 'cli', (ed) => { ed.unlink('PF-x', 'P-new', 'wife'); return ed.dropIfEmpty('PF-x'); });
  assert.equal(gone, true);
  t = tree(db);
  assert.equal(t.families['PF-x'], undefined);
  assert.ok(!t.people.I1.spouseIn.includes('PF-x'));

  changeTree(db, 'cli', (ed) => ed.deletePerson('P-new'));
  t = tree(db);
  assert.equal(t.people['P-new'], undefined);
  assert.equal(t.families[fam].children.length, kids, 'their family links went with them');
  assert.equal(readTree(db, (ed) => ed.person('P-new')), null);

  // a failed change leaves nothing behind
  const before = treeRevision(db);
  assert.throws(() => changeTree(db, 'cli', (ed) => { ed.deletePerson('I1'); throw new Error('stop'); }), /stop/);
  assert.ok(tree(db).people.I1);
  assert.equal(treeRevision(db), before);
  db.close();
});

test('the GEDCOM export reads back with the same people, families and events', () => {
  const db = demo('store-export');
  storeTree(db);
  const t = tree(db);
  const text = treeToGedcom(t, { title: 'Demo', now: new Date('2026-12-19T12:00:00Z') });
  assert.match(text, /^0 HEAD\n/);
  assert.match(text, /\n1 DATE 19 DEC 2026\n/);
  assert.ok(text.endsWith('0 TRLR\n'));
  assert.ok(text.split('\n').every((l) => l.length <= 255), 'no line over 255 characters');
  const back = gedcomToTree(Buffer.from(text), { source: 'export.ged', dialect: 'generic' });
  const people = (x) => Object.values(x.people).map((p) => [p.name.full, p.sex, p.birth?.date?.raw || '', p.death?.date?.raw || '', p.birth?.place || '', p.isDeceased].join('|')).sort();
  const families = (x) => Object.values(x.families).map((f) => [x.people[f.husband]?.name.full, x.people[f.wife]?.name.full, f.children.map((c) => x.people[c].name.full).sort().join(','), f.events.map((e) => `${e.type} ${e.date?.raw || ''}`).join(';')].join('|')).sort();
  assert.deepEqual(people(back), people(t));
  assert.deepEqual(families(back), families(t));
  db.close();
});

test('a corrected name keeps the old one, noted without naming where the tree came from', () => {
  const tree = { meta: { dialect: null }, people: { P1: { id: 'P1', name: { full: 'Jon Smyth', given: 'Jon' } } }, families: {} };
  applyCorrections(tree, [{ id: 'c1', title: 'Spelling', ops: [{ op: 'name', person: 'P1', replace: ['Smyth', 'Smith'] }] }]);
  assert.equal(tree.people.P1.name.full, 'Jon Smith');
  assert.deepEqual(tree.people.P1.otherNames, [{ full: 'Jon Smyth', note: 'as in the imported tree' }]);
});
