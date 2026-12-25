// GEDCOM files as programs really write them (importers/gedcom/gedcom.mjs): links on one side only, twice, or to
// nobody are put right and told; notes and sources on events come along, also out again. Made-up people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { importGedcom } from '../core/imports.mjs';
import { startEmptyTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { treeToGedcom } from '../core/gedcom-export.mjs';
import { gedcomToTree } from '../importers/gedcom/gedcom.mjs';
import { tmpdir } from './helpers.mjs';

const file = (i1, i2, i3, f1, more = '') => `0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Adam /Test/\n1 SEX M\n${i1}0 @I2@ INDI\n1 NAME Berta /Test/\n1 SEX F\n${i2}0 @I3@ INDI\n1 NAME Carl /Test/\n${i3}0 @F1@ FAM\n${f1}${more}0 TRLR\n`;
const S = '1 FAMS @F1@\n', C = '1 FAMC @F1@\n', F = '1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n';
function load(name, text) {
  const db = openDb(path.join(tmpdir('ged-repair'), `${name}.fkdb`));
  startEmptyTree(db, { actor: 'cli' });
  const r = importGedcom(db, { name: 't.ged', bytes: Buffer.from(text) });
  return { db, tree: JSON.parse(treeJson(db).json), warnings: r.warnings };
}

test('links between people and families are put in order, with a warning for each kind', () => {
  const whole = (t) => {
    assert.deepEqual([t.families.F1.husband, t.families.F1.wife, t.families.F1.children], ['I1', 'I2', ['I3']]);
    assert.deepEqual([t.people.I1.spouseIn, t.people.I2.spouseIn, t.people.I3.childOf], [['F1'], ['F1'], ['F1']]);
  };
  const cases = [
    ['fine', file(S, S, C, F), null],
    ['child does not name the family', file(S, S, '', F), /1 links .* one side only.*Carl Test/],
    ['family does not name the husband', file(S, S, C, '1 WIFE @I2@\n1 CHIL @I3@\n'), /one side only.*Adam Test/],
    ['family does not name the child', file(S, S, C, '1 HUSB @I1@\n1 WIFE @I2@\n'), /one side only/],
    ['a family that is not there', file(S, S, `${C}1 FAMC @F9@\n`, F), /family that is not in the file/],
    ['a person who is not there', file(S, S, C, `${F}1 CHIL @I8@\n`), /person who is not in the file/],
    ['a child twice', file(S, S, C, `${F}1 CHIL @I3@\n`), /name a child twice/],
    ['a family twice', file(S, S, C + C, F), /same family twice/],
    ['two husbands', file(S, S, C, '1 HUSB @I1@\n1 HUSB @I2@\n1 CHIL @I3@\n'), null],
    ['no link on the people at all', file('', '', '', F), /3 links/],
  ];
  for (const [name, text, re] of cases) {
    const { tree, warnings, db } = load(name.replace(/ /g, '-'), text);
    whole(tree);
    if (re) assert.match(warnings.join('\n'), re, name); else assert.deepEqual(warnings, [], name);
    db.close();
  }
  const { tree, warnings, db } = load('three', file(S, S, S, '1 HUSB @I1@\n1 WIFE @I2@\n'));
  assert.deepEqual(tree.people.I3.spouseIn, []);
  assert.match(warnings.join(), /two others/);
  db.close();
});

test('notes and sources on events and families come in, and out again; what has no place is told', () => {
  const text = file(`${S}1 BIRT\n2 DATE 1900\n2 SOUR @S1@\n3 PAGE 12\n2 NOTE a cold night\n3 CONT and snow\n1 DEAT\n2 DATE in the spring\n2 CAUS a fever\n1 FACT blue eyes\n2 TYPE Looks\n1 _CUSTOM x\n1 _CUSTOM y\n`, S, C,
    `${F}1 MARR\n2 DATE 1920\n2 NOTE @N1@\n2 SOUR A letter\n1 NOTE They met at sea.\n1 SOUR @S1@\n`, '0 @S1@ SOUR\n1 TITL Church book\n0 @N1@ NOTE in the rain\n');
  const { tree, warnings, db } = load('notes', text);
  const p = tree.people.I1, ev = (t) => p.events.find((e) => e.type === t);
  assert.equal(ev('birth').note, 'a cold night\nand snow');
  assert.deepEqual(ev('birth').sources, [{ title: 'Church book', page: '12' }]);
  assert.equal(ev('death').note, 'a fever');
  assert.deepEqual([ev('event').subtype, ev('event').value], ['Looks', 'blue eyes']);
  const wed = tree.families.F1.events.find((e) => e.type === 'marriage');
  assert.equal(wed.note, 'in the rain\n\nThey met at sea.');
  assert.deepEqual(wed.sources, [{ title: 'A letter' }, { title: 'Church book' }]);
  assert.match(warnings.join('\n'), /1 dates could not be read.*"in the spring"/);
  assert.match(warnings.join('\n'), /no place for it.*2 × _CUSTOM/);
  const again = gedcomToTree(treeToGedcom(tree), { dialect: 'generic' }), q = Object.values(again.people).find((x) => x.name.given === 'Adam');
  assert.equal(q.events.find((e) => e.type === 'birth').note, 'a cold night\nand snow');
  assert.equal(q.events.find((e) => e.type === 'birth').sources[0].page, '12');
  assert.match(Object.values(again.families)[0].events.find((e) => e.type === 'marriage').note, /in the rain/);
  db.close();
});
