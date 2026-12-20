// Changing the tree kept in the database from anywhere but the site (core/tree-edit.mjs): a change on
// one person ({ fields, spouse, marriage }), the key=value words of the command line, and an approved
// tree fix from the research queue, which corrects the tree in the same transaction as the decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree, readTree, treeRevision } from '../core/tree-store.mjs';
import { applyChange, changeFromPairs, checkChange, describeChange, linksOf } from '../core/tree-edit.mjs';
import { decide } from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir } from './helpers.mjs';

function stored(name) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  return db;
}
const tree = (db) => JSON.parse(treeJson(db).json);
const audit = (db, action) => db.raw.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action);

test('a change sets details, adds a new spouse and their marriage, in one transaction', () => {
  const db = stored('edit-change');
  const rev = treeRevision(db);
  const r = changeTree(db, 'cli', (ed) => applyChange(ed, 'I5', {
    fields: { birthDate: '1846-12-27', deathPlace: 'Uppsala' },
    spouse: { given: 'Karin', surname: 'Berg', sex: 'F', birthDate: 'about 1850' },
    marriage: { date: '1871-06-10', place: 'Uppsala' },
  }, { why: 'test' }));
  assert.equal(treeRevision(db), rev + 1, 'one revision for the whole change');
  assert.equal(r.lines.length, 3);
  const t = tree(db);
  assert.equal(t.people.I5.birth.date.iso, '1846-12-27');
  assert.equal(t.people.I5.death.placeLabel, 'Uppsala');
  const fam = t.families[r.family];
  assert.equal(fam.husband, 'I5');
  assert.equal(t.people[fam.wife].name.full, 'Karin Berg');
  assert.equal(t.people[fam.wife].birth.date.qualifier, 'about');
  assert.equal(fam.events.find((e) => e.type === 'marriage').date.iso, '1871-06-10');
  assert.equal(audit(db, 'person.update').at(-1).entity_id, 'I5');
  assert.match(audit(db, 'family.update').at(-1).detail, /"why":"test"/);

  // the same change again, with the spouse now in the tree, changes nothing
  const again = changeTree(db, 'cli', (ed) => applyChange(ed, 'I5', { fields: { birthDate: '1846-12-27' }, spouse: fam.wife, marriage: { date: '1871-06-10', place: 'Uppsala' } }));
  assert.deepEqual(again.lines, []);
  assert.equal(again.family, r.family);
  // with two families, a marriage needs the spouse named
  assert.throws(() => changeTree(db, 'cli', (ed) => applyChange(ed, 'I5', { marriage: { date: '1872' } })), /2 families as a partner/);
});

test('a spouse already in the tree is linked once; the marriage goes on their family', () => {
  const db = stored('edit-spouse');
  // I1 and I2 are partners already (F1): only the marriage changes
  const r = changeTree(db, 'cli', (ed) => applyChange(ed, 'I1', { spouse: 'I2', marriage: { date: '1866-05-01' } }));
  assert.equal(r.family, 'F1');
  assert.equal(tree(db).families.F1.events.find((e) => e.type === 'marriage').date.iso, '1866-05-01');
  // a marriage with no spouse goes on the person's only family as a partner
  changeTree(db, 'cli', (ed) => applyChange(ed, 'I2', { marriage: { place: 'Bath' } }));
  assert.equal(tree(db).families.F1.events.find((e) => e.type === 'marriage').placeLabel, 'Bath');
  // a new spouse is linked as a wife or husband; someone with no partner needs the spouse named
  const lone = changeTree(db, 'cli', (ed) => applyChange(ed, 'I5', { spouse: { given: 'Karin', surname: 'Berg' } })).spouse;
  readTree(db, (ed) => assert.ok(linksOf(ed, ed.person(lone)).some((l) => l.role === 'wife')));
  const single = changeTree(db, 'cli', (ed) => applyChange(ed, 'I5', { spouse: { given: 'Nils', surname: 'Berg', sex: 'M' } })).spouse;
  assert.throws(() => changeTree(db, 'cli', (ed) => applyChange(ed, single, { fields: { given: 'Nils Erik' } }) && applyChange(ed, 'P-none', { marriage: { date: '1870' } })), /no person P-none/);
  assert.equal(readTree(db, (ed) => ed.person(single).name.given), 'Nils', 'a failed change leaves nothing behind');
});

test('changes are checked before anything is written', () => {
  assert.throws(() => checkChange({}), /empty/);
  assert.throws(() => checkChange({ fields: { birthday: '1900' } }), /unknown field birthday/);
  assert.throws(() => checkChange({ fields: { birthDate: '31 Febtember 1900' } }), /not a month|cannot read/);
  assert.throws(() => checkChange({ marriage: { date: '1900-13' } }), /no month 13/);
  assert.throws(() => checkChange({ spouse: { birthDate: '1900' } }), /given name or a surname/);
  assert.throws(() => checkChange({ fields: { sex: 'X' } }), /Sex must be/);
  assert.throws(() => checkChange({ other: 1 }), /not other/);
});

test('key=value words become a change', () => {
  const c = changeFromPairs(['birthDate=1871-03-02', 'DeathDate=1938-10-14', 'spouseGiven=Anna', 'spouseSurname=Berg', 'spouseSex=f', 'spouseDeceased=yes', 'marriageDate=1895-05-20', 'marriagePlace=Bath']);
  assert.deepEqual(c, { fields: { birthDate: '1871-03-02', deathDate: '1938-10-14' }, spouse: { given: 'Anna', surname: 'Berg', sex: 'F', deceased: true }, marriage: { date: '1895-05-20', place: 'Bath' } });
  assert.deepEqual(changeFromPairs(['spouse=I2']), { spouse: 'I2' });
  assert.throws(() => changeFromPairs(['spouse=I2', 'spouseGiven=Anna']), /either spouse/);
  assert.throws(() => changeFromPairs(['born=1900']), /Unknown field "born"/);
  assert.throws(() => changeFromPairs(['birthDate']), /not key=value/);
  assert.match(describeChange(c), /birth date: 1871-03-02; death date: 1938-10-14; new spouse: Anna Berg; married: 1895-05-20, Bath/);
});

test('approving a tree fix corrects the tree; a dry run and --no-apply do not', () => {
  const db = stored('edit-approve');
  const fix = (payload) => S.addProposal(db, { kind: 'tree-fix', title: 'Lars: differs from the tree', payload: { person: 'I5', finding: 'ex-f1', group: 'ex', conflict: 'Tree: born 26 Dec.', confidence: 'confirmed', ...payload } });

  // the change the researcher proposed
  const a = fix({ change: { fields: { birthDate: '1846-12-27' } } });
  const dry = decide(db, a, true, { by: 'cli', dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.applied.lines.length, 1);
  assert.equal(S.getProposal(db, a).state, 'open', 'a dry run decides nothing');
  assert.equal(tree(db).people.I5.birth.date.iso, '1846-12-26', 'and changes nothing');
  const done = decide(db, a, true, { by: 'cli' });
  assert.equal(done.state, 'approved');
  assert.equal(tree(db).people.I5.birth.date.iso, '1846-12-27');
  assert.deepEqual(S.getProposal(db, a).payload.applied.lines, done.applied.lines, 'what was done is kept with the proposal');
  assert.match(audit(db, 'person.update').at(-1).detail, /research queue #\d+ \(finding ex-f1\)/);

  // a change given at approval wins over none proposed
  const b = fix({});
  decide(db, b, true, { by: 'cli', change: changeFromPairs(['deathPlace=Uppsala']) });
  assert.equal(tree(db).people.I5.death.placeLabel, 'Uppsala');

  // no change: the decision is recorded and says how to make it
  const c = fix({});
  const rec = decide(db, c, true, { by: 'cli' });
  assert.equal(rec.state, 'approved');
  assert.match(rec.hint, /person set I5/);

  // apply: false records only
  const d = fix({ change: { fields: { occupation: 'Smith' } } });
  decide(db, d, true, { by: 'cli', apply: false });
  assert.notEqual(tree(db).people.I5.occupation, 'Smith');
  assert.equal(S.getProposal(db, d).state, 'approved');

  // a change that cannot be made leaves the proposal open
  const e = fix({ change: { spouse: 'nobody' } });
  assert.throws(() => decide(db, e, true, { by: 'cli' }), /no person nobody/);
  assert.equal(S.getProposal(db, e).state, 'open');
  // and a change goes only with approving a tree fix
  assert.throws(() => decide(db, e, false, { by: 'cli', change: { fields: { given: 'X' } } }), /only with approving/);
});

test("a person's history holds their own changes, the relatives added to them and their marriages, each with who and why", () => {
  const db = stored('edit-history');
  const r = changeTree(db, 'cli:Test Owner', (ed) => applyChange(ed, 'I5', {
    fields: { deathPlace: 'Uppsala' },
    spouse: { given: 'Karin', surname: 'Berg', sex: 'F' },
    marriage: { date: '1871-06-10', place: 'Uppsala' },
  }, { why: 'research queue #7 (finding f1)' }));
  const rows = db.auditAboutPerson('I5');
  assert.deepEqual(rows.map((x) => x.action).sort(), ['family.update', 'person.add', 'person.update']);
  assert.ok(rows.every((x) => x.actor === 'cli:Test Owner' && x.detail.why === 'research queue #7 (finding f1)'));
  assert.deepEqual(rows.find((x) => x.action === 'person.update').detail.changes.deathPlace.to, 'Uppsala');
  assert.equal(rows.find((x) => x.action === 'person.add').entity_id, r.spouse, 'the new spouse, filed under them, shows on I5 too');
  assert.equal(rows.find((x) => x.action === 'family.update').detail.changes.marriage.to, '10 JUN 1871, Uppsala');
  // the new spouse's own history has their addition; someone unrelated has none of it
  assert.deepEqual(db.auditAboutPerson(r.spouse).map((x) => x.action), ['family.update', 'person.add']);
  assert.equal(db.auditAboutPerson('I1').filter((x) => x.actor === 'cli:Test Owner').length, 0);
  // the tree names who made the change
  assert.equal(tree(db).people.I5.edited.by, 'Test Owner (command line)');
  db.close();
});
