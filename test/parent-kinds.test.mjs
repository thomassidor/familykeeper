// Several sets of parents: how a child belongs to each family (birth, adopted, step, foster), from
// GEDCOM (PEDI, _FREL/_MREL) and back out, set in the tree and undone, and added as a relative.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree, readTree } from '../core/tree-store.mjs';
import { addPerson, setParentKinds } from '../core/tree-edit.mjs';
import { revert } from '../core/revert.mjs';
import { gedcomToTree, parentKindOf } from '../importers/gedcom/gedcom.mjs';
import { treeToGedcom } from '../core/gedcom-export.mjs';
import { tmpdir } from './helpers.mjs';

const GED = `0 HEAD
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Ann /Doe/
1 SEX F
1 FAMC @F1@
2 PEDI birth
1 FAMC @F2@
2 PEDI adopted
0 @I2@ INDI
1 NAME Bo /Doe/
1 SEX M
1 FAMS @F1@
0 @I3@ INDI
1 NAME Cy /Roe/
1 SEX M
1 FAMS @F2@
0 @I4@ INDI
1 NAME Di /Roe/
1 SEX F
1 FAMS @F3@
1 FAMC @F3@
0 @I5@ INDI
1 NAME Ed /Roe/
1 SEX M
1 FAMC @F3@
0 @F1@ FAM
1 HUSB @I2@
1 CHIL @I1@
0 @F2@ FAM
1 HUSB @I3@
1 CHIL @I1@
0 @F3@ FAM
1 WIFE @I4@
1 CHIL @I5@
2 _FREL Step
2 _MREL Natural
0 TRLR
`;

test('GEDCOM: PEDI and _FREL/_MREL are read, and written back', () => {
  assert.equal(parentKindOf('Adopted'), 'adopted');
  assert.equal(parentKindOf('natural'), 'birth');
  assert.equal(parentKindOf('Guardian'), 'foster');
  assert.equal(parentKindOf('sealing'), null);
  const tree = gedcomToTree(Buffer.from(GED), { dialect: 'generic' });
  const ann = Object.values(tree.people).find((p) => p.name.given === 'Ann');
  const ed = Object.values(tree.people).find((p) => p.name.given === 'Ed');
  assert.deepEqual(Object.values(ann.parentKinds), ['adopted']);
  assert.deepEqual(Object.values(ed.parentKinds), ['step']);
  const out = treeToGedcom(tree);
  assert.match(out, /1 FAMC @F\w+@\n2 PEDI birth\n1 FAMC @F\w+@\n2 PEDI adopted/);
  assert.match(out, /1 CHIL @I\w+@\n2 _FREL Step\n2 _MREL Step/);
  const again = gedcomToTree(Buffer.from(out), { dialect: 'generic' });
  assert.deepEqual(Object.values(Object.values(again.people).find((p) => p.name.given === 'Ann').parentKinds), ['adopted']);
});

test('adoptive parents are added beside the birth parents; the kind is changed and undone', () => {
  const file = path.join(tmpdir('kinds'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const birthFam = readTree(db, (ed) => ed.person('I7').childOf[0]);
  // a second father for I7 (who has two parents in the demo): adopted, in a family of his own
  const r = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Walter', surname: 'Grey', sex: 'M' }, { to: 'I7', as: 'parent', kind: 'adopted', family: 'new' }));
  let p = readTree(db, (ed) => ed.person('I7'));
  assert.deepEqual(p.childOf, [birthFam, r.family]);
  assert.deepEqual(p.parentKinds, { [r.family]: 'adopted' });
  const t = JSON.parse(treeJson(db).json);
  assert.equal(t.people.I7.parentKinds[r.family], 'adopted');

  // change: the second family is a step family after all, the first stays by birth
  changeTree(db, 'cli', (ed) => setParentKinds(ed, 'I7', { [r.family]: 'step', [birthFam]: 'birth' }));
  p = readTree(db, (ed) => ed.person('I7'));
  assert.deepEqual(p.parentKinds, { [r.family]: 'step' });
  assert.throws(() => changeTree(db, 'cli', (ed) => setParentKinds(ed, 'I7', { [r.family]: 'godparent' })), /one of birth, adopted, step, foster/);
  assert.throws(() => changeTree(db, 'cli', (ed) => setParentKinds(ed, 'I7', { 'PF-nope': 'step' })), /not one this person is a child in/);
  const id = db.raw.prepare("SELECT id FROM audit_log WHERE action = 'person.parents' ORDER BY id DESC LIMIT 1").get().id;
  revert(db, id, { actor: 'cli', role: 'admin' });
  assert.deepEqual(readTree(db, (ed) => ed.person('I7')).parentKinds, { [r.family]: 'adopted' });
});
