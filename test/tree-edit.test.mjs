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
import { fieldsOf, dateInput } from '../core/person-fields.mjs';
import { updatePerson, setFamilyEvent, applyChange, addPerson, changeFromPairs, checkChange, describeChange, linksOf } from '../core/tree-edit.mjs';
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
  assert.match(describeChange({ spouse: { given: 'Anna', surname: 'Berg', birthDate: '1871', deathDate: '1890-03-01' } }), /^new spouse: Anna Berg \(born 1871, died 1890-03-01\)$/);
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

test("a spouse added to someone who is the only parent of children goes where the change says, never into the children's family by default", () => {
  const db = stored('edit-solo');
  // a mother with a child and no other parent recorded
  const { mother, child, fam } = changeTree(db, 'cli', (ed) => {
    const m = addPerson(ed, { given: 'Edith', surname: 'Example', sex: 'F', birthDate: '1850' });
    const c = addPerson(ed, { given: 'Iris', surname: 'Example', sex: 'F', birthDate: '1875' }, { to: m.id, as: 'child' });
    return { mother: m.id, child: c.id, fam: c.family };
  });
  const later = { spouse: { given: 'Walter', surname: 'Grey', sex: 'M' }, marriage: { date: '1888-05-03' } };
  assert.throws(() => changeTree(db, 'cli', (ed) => applyChange(ed, mother, later)),
    (e) => e.status === 400 && new RegExp(`only parent in family ${fam}, with 1 child\\. Say whether Walter Grey is its other parent \\(family=${fam}\\) or gets a family of their own \\(family=new\\)`).test(e.message));
  assert.ok(!tree(db).families[fam].husband, 'nothing was written');

  // family 'new': a family of their own, with the marriage; the child keeps no father
  const r = changeTree(db, 'cli', (ed) => applyChange(ed, mother, { ...later, family: 'new' }));
  assert.notEqual(r.family, fam);
  let t = tree(db);
  assert.equal(t.families[r.family].husband, r.spouse);
  assert.equal(t.families[r.family].events.find((e) => e.type === 'marriage').date.iso, '1888-05-03');
  assert.ok(!t.families[fam].husband, "Walter is not Iris's father");
  assert.deepEqual(t.families[r.family].children || [], []);

  // a family id: the spouse joins it, as the children's other parent
  const r2 = changeTree(db, 'cli', (ed) => applyChange(ed, mother, { spouse: { given: 'Frank', surname: 'Hale', sex: 'M' }, family: fam }));
  assert.equal(r2.family, fam);
  assert.equal(tree(db).families[fam].husband, r2.spouse);
  assert.deepEqual(tree(db).families[fam].children, [child]);

  // checks and words
  assert.throws(() => checkChange({ fields: { sex: 'F' }, family: 'new' }), /family goes with a spouse/);
  assert.deepEqual(changeFromPairs(['spouseGiven=Walter', 'family=new']), { spouse: { given: 'Walter' }, family: 'new' });
  assert.match(describeChange({ spouse: { given: 'Walter', surname: 'Grey' }, family: 'new' }), /in a family of their own/);
  db.close();
});

test('approving a tree fix that adds a spouse to a lone parent needs --family; the proposal stays open until then', () => {
  const db = stored('edit-solo-approve');
  const { mother, fam } = changeTree(db, 'cli', (ed) => {
    const m = addPerson(ed, { given: 'Edith', surname: 'Example', sex: 'F' });
    const c = addPerson(ed, { given: 'Iris', surname: 'Example', sex: 'F' }, { to: m.id, as: 'child' });
    return { mother: m.id, fam: c.family };
  });
  const id = S.addProposal(db, { kind: 'tree-fix', title: 'Edith: a second marriage', payload: { person: mother, finding: 'ex-f2', group: 'ex', confidence: 'confirmed',
    change: { spouse: { given: 'Hugo', surname: 'Stone', sex: 'M', birthDate: '1849-02-11' }, marriage: { date: '1890' } } } });
  assert.throws(() => decide(db, id, true, { by: 'cli' }), /family=new/);
  assert.equal(S.getProposal(db, id).state, 'open');
  const done = decide(db, id, true, { by: 'cli', family: 'new' });
  assert.equal(done.state, 'approved');
  assert.notEqual(done.applied.family, fam);
  assert.equal(S.getProposal(db, id).payload.change.family, 'new', 'the decision is kept with the change');
  assert.ok(!tree(db).families[fam].husband);
  assert.throws(() => decide(db, S.addProposal(db, { kind: 'tree-fix', title: 'x', payload: { person: mother, change: { fields: { sex: 'F' } } } }), true, { by: 'cli', family: 'new' }), /adds a spouse/);
  db.close();
});

test('two people with the same form open: different fields are both kept, the same field is refused', () => {
  const db = openDb(path.join(tmpdir('te-base'), 'b.fkdb'));
  loadDemo(db); storeTree(db, { actor: 'cli' });
  const change = (f, base) => changeTree(db, 'cli', (ed) => updatePerson(ed, 'I1', f, { base }));
  const f = readTree(db, (ed) => fieldsOf(ed.person('I1')));
  change({ birthPlace: 'York' }, { birthPlace: f.birthPlace });
  change({ nickname: 'Tom' }, { nickname: f.nickname });
  assert.deepEqual(readTree(db, (ed) => { const x = fieldsOf(ed.person('I1')); return [x.birthPlace, x.nickname]; }), ['York', 'Tom']);
  assert.throws(() => change({ birthPlace: 'Leeds' }, { birthPlace: f.birthPlace }), (e) => e.status === 409 && /meanwhile/.test(e.message));
  assert.equal(change({ birthPlace: 'York' }, { birthPlace: f.birthPlace }).unchanged, true);   // both typed the same
  const fid = readTree(db, (ed) => ed.person('I1').spouseIn[0]);
  const wed = (e, base) => changeTree(db, 'cli', (ed) => setFamilyEvent(ed, fid, 'marriage', e, { base }));
  const is = readTree(db, (ed) => { const e = ed.family(fid).events.find((x) => x.type === 'marriage'); return { date: dateInput(e?.date), place: e?.placeLabel || e?.place || '' }; });
  wed({ ...is, place: 'Hull' }, is);
  assert.throws(() => wed({ ...is, place: 'Leeds' }, is), (e) => e.status === 409);
  // a long text from an import does not stop a change of something else
  changeTree(db, 'cli', (ed) => { const p = ed.person('I1'); p.about = 'x'.repeat(30000); ed.putPerson(p); });
  const now = readTree(db, (ed) => fieldsOf(ed.person('I1')));
  assert.deepEqual(Object.keys(change({ ...now, nickname: 'T' }).changes), ['nickname']);
  assert.throws(() => change({ about: 'y'.repeat(30000) }), /at most/);
  db.close();
});
