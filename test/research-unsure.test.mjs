// What a tree fix asks with a yes: how likely each answer is and why (core/research/whose-child.mjs), and "I do not
// know" (follow-up.mjs findOut). A made-up family; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree } from '../core/tree-store.mjs';
import { addPerson, checkChange, applyChange } from '../core/tree-edit.mjs';
import { applyChanges } from '../core/imports.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { coupleIn, sameNamed } from '../core/research/whose-child.mjs';
import { isAside } from '../core/research/follow-up.mjs';
import { reviewable } from '../server/review.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir } from './helpers.mjs';

const by = 'user:1', who = { role: 'admin', actor: by };
const tree = (db) => JSON.parse(treeJson(db).json);
const look = (db) => { const t = tree(db); return queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: t.merged || {}, proposals: S.listProposals(db, 'open') }).views; };
const listed = (db) => { const t = tree(db); return reviewable(db, { people: t.people, families: t.families, merged: t.merged || {} }, who).proposals.map((p) => p.id); };

/** Oskar Quill with his wife Anna Pask and their son; Ella, a daughter of his whose mother is not in the tree; and a Maria Quill of other parents. */
function family(name) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db); storeTree(db, { actor: 'cli' });
  const id = {};
  changeTree(db, by, (ed) => {
    const add = (key, fields, relation = null) => { const r = addPerson(ed, { deceased: true, ...fields }, relation); id[key] = r.id; return r.family; };
    add('oskar', { given: 'Oskar', surname: 'Quill', sex: 'M', birthDate: '1855' });
    id.pair = add('anna', { given: 'Anna', surname: 'Pask', sex: 'F', birthDate: '1867' }, { to: id.oskar, as: 'partner' });
    add('jacob', { given: 'Jacob', surname: 'Quill', sex: 'M', birthDate: '1892' }, { to: id.oskar, as: 'child', family: id.pair });
    id.alone = add('ella', { given: 'Ella', surname: 'Quill', sex: 'F', birthDate: '1883' }, { to: id.oskar, as: 'child', family: 'new' });
    add('peter', { given: 'Peter', surname: 'Quill', sex: 'M', birthDate: '1849' });
    add('maria', { given: 'Maria', surname: 'Quill', sex: 'F' }, { to: id.peter, as: 'child' });
  });
  const finding = (n, title, more = {}) => ({ id: `g1-f${n}`, title, kind: 'relative', confidence: 'confirmed', date: { raw: '1884', iso: '1884' }, sources: [{ title: 'Baptisms', url: `https://example.org/${n}` }], ...more });
  const people = {
    [id.oskar]: { findings: [finding(1, 'Oskar and Rosalia had another daughter, Maria Elise'), finding(2, 'Son Emil by Anna Pask'), finding(3, 'A child of Oskar Quill, Otto')] },
    [id.ella]: { findings: [finding(4, 'Ella was baptised as the daughter of Oskar Quill and Rozalia Sratwa')] },
  };
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', summary: 'Children.', people }) }], { actor: 'agent:task-1', action: 'research.import' });
  const child = (given, n, more = {}, born = '1884') => S.addProposal(db, { kind: 'tree-fix', title: `Add ${given}`, payload: { person: id.oskar, group: 'g1', finding: `g1-f${n}`, confidence: 'confirmed', change: { relative: { as: 'child', person: { given, surname: 'Quill', sex: 'F', birthDate: born } }, ...more } } });
  return { db, id, child };
}

test('a finding says who the other parent was; a child, a grandparent or a godparent is not taken for them', () => {
  const of = (text, child = '') => coupleIn([text], 'Karol', { child });
  assert.equal(of('daughter of Karol Quill and Rozalia Sratwa'), 'Rozalia Sratwa');
  assert.equal(of('Rozalia Sratwa and Karol had a son'), 'Rozalia Sratwa');
  assert.equal(of("Karol and Rozalia's son Viktor was born in 1885", 'Viktor'), 'Rozalia');
  assert.equal(of('Son Julian (by Rozalia Sratwa) died early'), 'Rozalia Sratwa');
  for (const no of ['Child of Karol Quill, son of Jacob Quill and Apolonia Banach', 'Godparents were Karol Quill and Anna Nowak', 'Son of the miller, baptised by Jan Nowak',
    'son of Karol Quill and Anna Pask; the son of Karol Quill and Rozalia Sratwa died']) assert.equal(of(no), null, no);
  assert.equal(of('children of Karol Quill and Maria', 'Maria'), null, 'the child itself');
  const rozalia = { given: 'Rozalia', surname: 'Sratwa' };
  assert.deepEqual([sameNamed(rozalia, 'Rosalia Josepho Sratwa'), sameNamed(rozalia, 'Rosalia'), sameNamed(rozalia, 'Anna Pask'), sameNamed(rozalia, 'Rozalia Nowak')], [true, true, false, null]);
});

test('each answer to whose child it is comes with what speaks for it, and the likely one is chosen', () => {
  const { db, id, child } = family('unsure-hints');
  const maria = child('Maria Elise', 1), emil = child('Emil', 2, {}, '1894'), otto = child('Otto', 3), early = child('Ida', 3, {}, '1875'), named = child('Olga', 3, { otherParent: 'Helene Brandt' });
  const v = look(db), codes = (p) => Object.fromEntries(Object.entries(v[p].hints.family).map(([k, h]) => [k, [h.likely, h.code]]));
  assert.deepEqual(codes(maria), { [id.pair]: [false, 'names-other'], [id.alone]: [true, 'same-named'], new: [false, 'silent'] });
  assert.deepEqual([v[maria].hints.pick, v[maria].hints.family[id.alone].name, v[maria].hints.family[id.alone].child], [id.alone, 'Rozalia Sratwa', 'Ella']);
  assert.deepEqual([v[emil].hints.pick, codes(emil)[id.pair], codes(emil)[id.alone]], [id.pair, [true, 'named'], [false, 'sibling-other']]);
  assert.deepEqual([v[otto].hints.pick, codes(otto)[id.pair], codes(otto)[id.alone]], [undefined, [null, 'silent'], [null, 'silent']], 'nothing is said, so nothing is chosen');
  assert.deepEqual([v[early].hints.family[id.pair].code, v[early].hints.family[id.pair].age], ['too-young', 8]);
  assert.deepEqual([v[named].hints.pick, codes(named).new], ['new', [true, 'not-in-tree']]);
  // the Maria Quill of the tree has other parents
  assert.deepEqual(v[maria].asks, ['family', 'alike']);
  assert.deepEqual([v[maria].hints.another, v[maria].hints.alike[id.maria]], [true, { likely: false, code: 'other-parents', parents: ['Peter Quill'] }]);
});

test('"I do not know": added with the one parent and looked into, or nothing changes until it is looked into', async () => {
  const { db, id, child } = family('unsure-answers');
  const otto = child('Otto', 3), maria = child('Maria Elise', 1), v = look(db);
  const r = await O.decideTogether(db, [{ id: otto, stamp: v[otto].stamp, family: 'unsure' }, { id: maria, stamp: v[maria].stamp, other: 'unsure' }], { by });
  assert.deepEqual([r.done.map((x) => [x.id, x.asked]), r.aside.map((x) => [x.id, x.lead]), r.left], [[[otto, 'whose-g1-f3']], [[maria, 'alike-g1-f1']], []]);
  const t = tree(db), added = S.getProposal(db, otto).payload.applied.relative, f = t.families[t.people[added].childOf[0]];
  assert.deepEqual([f.husband, f.wife || null, f.children], [id.oskar, null, [added]], 'in a family of their own');
  const lead = S.getLead(db, 'whose-g1-f3');
  assert.deepEqual([lead.state, lead.people, lead.title], ['ready', [added, id.oskar], 'Who was the other parent of Otto Quill, child of Oskar Quill?']);
  assert.ok(S.getLead(db, 'alike-g1-f1').people.includes(id.maria));
  // off the list, and still open; back when the lead is finished
  assert.deepEqual([S.getProposal(db, maria).state, isAside(db, S.getProposal(db, maria)), listed(db).includes(maria)], ['open', true, false]);
  S.setLeadState(db, 'alike-g1-f1', 'done', {});
  assert.ok(listed(db).includes(maria) && look(db)[maria].back);
  await assert.rejects(async () => O.putAside(db, maria, { by: 'agent:claude-code' }), /Only the family/);
  // one at a time, from the opened card
  const one = O.decide(db, child('Olga', 3), true, { by, family: 'unsure' });
  assert.ok(one.applied.relative && one.asked);
});

test('the other parent is found: the child joins the family the two have already', () => {
  const { db, id } = family('unsure-joins');
  const before = tree(db).families[id.pair].children.length;
  changeTree(db, by, (ed) => applyChange(ed, id.ella, { relative: { as: 'parent', person: id.anna } }));
  const t = tree(db);
  assert.deepEqual([t.people[id.ella].childOf, t.families[id.pair].children.length, t.families[id.alone]], [[id.pair], before + 1, undefined]);
  assert.equal(t.people[id.oskar].spouseIn.length, 1);
  assert.throws(() => checkChange({ fields: { given: 'A' }, otherParent: 'B' }), /goes with a child/);
});
