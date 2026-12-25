// A parent or child found in the records: proposed as a change, approved in the queue or added with the
// form, and off the list of new people from then on. The demo family and made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { applyChanges } from '../core/imports.mjs';
import { checkChange, describeChange, sameName } from '../core/tree-edit.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { refreshOpinions } from '../core/research/opinion.mjs';
import { crossCheck } from '../core/research/crosscheck.mjs';
import { revert } from '../core/revert.mjs';
import { callTool } from '../core/research/tools.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const tree = (db) => JSON.parse(treeJson(db).json);
const look = (db) => { const t = tree(db); return queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: t.merged || {}, proposals: S.listProposals(db, 'open') }).views; };
const finding = (db, id) => Object.values(dbVfs(db).json('research/g1.json').people).flatMap((p) => p.findings).find((f) => f.id === id);
const refused = (fn, re) => assert.throws(fn, (e) => { assert.match(e.message, re); return true; });

/** The demo tree in the database, with findings that name new relatives of: someone without parents, and someone with a family. */
function stored(name, file = path.join(tmpdir(name), 'demo.fkdb')) {
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const t = tree(db);
  const [fid, fam] = Object.entries(t.families).find(([, f]) => f.husband && f.wife && f.children?.length);
  const orphan = Object.keys(t.people).find((id) => ![fam.husband, fam.wife].includes(id) && !t.people[id].childOf?.length && t.people[id].spouseIn?.length);
  const src = [{ title: 'Baptisms', url: 'https://example.org/301' }];
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', summary: 'Found relatives.', people: {
    [orphan]: { findings: [{ id: 'g1-f1', title: 'The father is Oswin Quarrel', kind: 'relative', confidence: 'confirmed', relative: { name: 'Oswin Quarrel', relation: 'father', birth: '1801' }, sources: src }] },
    [fam.husband]: { findings: [{ id: 'g1-f2', title: 'A daughter, Edda', kind: 'relative', confidence: 'probable', relative: { name: 'Edda Quarrel', relation: 'daughter' }, sources: src }] } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  return { db, orphan, father: fam.husband, mother: fam.wife, fid, kids: fam.children };
}
const OSWIN = { as: 'parent', person: { given: 'Oswin', surname: 'Quarrel', sex: 'M', birthDate: '1801', deathDate: '1870' } };
const EDDA = { as: 'child', person: { given: 'Edda', surname: 'Quarrel', sex: 'F', birthDate: 'about 1880', deathDate: '1950' } };

test('a relative in a change is a parent or a child, alone in its change', () => {
  checkChange({ relative: OSWIN });
  checkChange({ relative: { as: 'child', person: 'I1' }, family: 'new' });
  refused(() => checkChange({ relative: { as: 'uncle', person: 'I1' } }), /parent or child/);
  refused(() => checkChange({ relative: { as: 'parent', person: {} } }), /given name or a surname/);
  refused(() => checkChange({ relative: { as: 'parent' } }), /id of someone in the tree/);
  refused(() => checkChange({ relative: OSWIN, spouse: 'I2' }), /change of its own/);
  refused(() => checkChange({ relative: { ...OSWIN, role: 'x' } }), /not role/);
  assert.equal(describeChange({ relative: OSWIN }), 'new parent: Oswin Quarrel (born 1801, died 1870)');
  assert.ok(sameName({ given: 'Oswin James', surname: 'Quárrel', birthDate: 'about 1802' }, OSWIN.person));
  assert.ok(!sameName({ given: 'Oswin', surname: 'Quarrel', birthDate: '1820' }, OSWIN.person));
});

test('a parent is added on approval, and the finding says they are in the tree', () => {
  const { db, orphan } = stored('relative-parent');
  const people = Object.keys(tree(db).people).length;
  const r = O.proposeChange(db, { person: orphan, change: { relative: OSWIN }, why: 'The owner asked.', finding: 'g1-f1', by: 'agent:claude-code' });
  assert.equal(Object.keys(tree(db).people).length, people, 'a proposal changes nothing');
  assert.deepEqual(O.proposeChange(db, { person: orphan, change: { relative: OSWIN }, by: 'agent:claude-code' }), { id: r.id, updated: false }, 'the same one is not asked twice');
  const v = look(db)[r.id].change;
  assert.deepEqual([v.relative.as, v.relative.name, v.relative.sex, v.relative.same, v.same, v.families], ['parent', 'Oswin Quarrel', 'M', false, false, []]);
  assert.equal(S.getProposal(db, r.id).payload.opinion.sure, false, 'the rules are never certain of a relative');

  const done = O.decide(db, r.id, true, { by: 'admin' });
  const t = tree(db), id = done.applied.relative;
  assert.equal(t.people[id].name.surname, 'Quarrel');
  assert.equal(t.families[t.people[orphan].childOf[0]].husband, id);
  assert.equal(finding(db, 'g1-f1').relative.inTreeId, id);
  // proposing somebody who is there already is refused
  refused(() => O.proposeChange(db, { person: orphan, change: { relative: OSWIN }, by: 'x' }), /in the tree already/);
  db.close();
});

test('a child of someone with a family: the answer says who the other parent is', () => {
  const { db, father, mother, fid, kids } = stored('relative-child');
  const one = O.proposeChange(db, { person: father, change: { relative: EDDA }, finding: 'g1-f2', by: 'agent:claude-code' }).id;
  const v = look(db)[one].change;
  assert.ok(v.families.some((f) => f.id === fid && f.partner && f.children.length === kids.length));
  refused(() => O.decide(db, one, true, { by: 'admin' }), /Say who the other parent of Edda Quarrel is/);
  assert.equal(S.getProposal(db, one).state, 'open');
  const { applied } = O.decide(db, one, true, { by: 'admin', family: fid });
  assert.ok(tree(db).families[fid].children.includes(applied.relative));

  const two = O.proposeChange(db, { person: father, change: { relative: { as: 'child', person: { given: 'Una', surname: 'Quarrel', sex: 'F', deceased: true } } }, by: 'agent:claude-code' }).id;
  const una = O.decide(db, two, true, { by: 'admin', family: 'new' }).applied.relative;
  const f = tree(db).families[tree(db).people[una].childOf[0]];
  assert.deepEqual([[f.husband, f.wife].filter(Boolean), f.children], [[father], [una]], `not a child of ${mother}`);
  db.close();
});

test('brothers and sisters proposed one by one, each in a family of their own, can end up in one', () => {
  const { db, father, fid } = stored('relative-siblings');
  const child = (given) => ({ relative: { as: 'child', person: { given, surname: 'Quarrel', deceased: true } }, family: 'new' });
  const [a, b, c] = ['Una', 'Ulf', 'Ursel'].map((n) => O.proposeChange(db, { person: father, change: child(n), by: 'agent:claude-code' }).id);
  const v = look(db)[a].change;
  assert.deepEqual([v.newFamily, v.families.map((f) => f.id)], [true, [fid]], 'the family with a partner is offered too');
  const una = O.decide(db, a, true, { by: 'admin' }).applied;
  // the second: with the first, or on their own?
  assert.ok(look(db)[b].change.families.some((f) => f.id === una.family && !f.partner && f.children.join() === 'Una'));
  refused(() => O.decide(db, b, true, { by: 'admin' }), /has children with no other parent in the tree: Una Quarrel\. Say whether this one belongs with them/);
  assert.equal(S.getProposal(db, b).state, 'open');
  const ulf = O.decide(db, b, true, { by: 'admin', family: una.family }).applied;
  assert.deepEqual(tree(db).families[una.family].children, [una.relative, ulf.relative]);
  assert.notEqual(O.decide(db, c, true, { by: 'admin', family: 'new' }).applied.family, una.family, 'the owner can still say new');
  db.close();
});

test('someone added by hand since is taken off the list; a namesake elsewhere is shown', () => {
  const { db, orphan, father } = stored('relative-same');
  const a = S.addProposal(db, { kind: 'tree-fix', title: 'x', payload: { person: orphan, finding: 'g1-f1', group: 'g1', change: { relative: OSWIN } } });
  const b = S.addProposal(db, { kind: 'tree-fix', title: 'y', payload: { person: father, change: { relative: { as: 'child', person: OSWIN.person } } } });
  O.decide(db, a, true, { by: 'admin' });
  assert.equal(look(db)[b].change.relative.alike[0].name, 'Oswin Quarrel');
  const c = S.addProposal(db, { kind: 'tree-fix', title: 'z', payload: { person: orphan, change: { relative: OSWIN } } });
  assert.equal(look(db)[c].change.same, true);
  refreshOpinions(db, { strict: true });
  crossCheck(db, { by: 'rules' });
  assert.notEqual(S.getProposal(db, c).state, 'open');
  assert.equal(S.getProposal(db, b).state, 'open');
  db.close();
});

test('propose_change waits for the owner, fills in an item that waits without a change, and changes nothing', async () => {
  const { db, orphan } = stored('relative-tool');
  const waits = S.addProposal(db, { kind: 'tree-fix', title: 'Differs', payload: { person: orphan, finding: 'g1-f1', group: 'g1', conflict: 'No father in the tree.' } });
  const before = JSON.stringify(tree(db).families);
  const r = await callTool(db, 'propose_change', { person_id: orphan, change: { relative: OSWIN }, finding: 'g1-f1' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, new RegExp(`now has the change: item ${waits} `));
  assert.deepEqual(S.getProposal(db, waits).payload.change, { relative: OSWIN });
  assert.equal(JSON.stringify(tree(db).families), before);
  for (const [args, re] of [[{ person_id: 'nobody', change: { relative: OSWIN } }, /no person nobody/], [{ person_id: orphan, change: {} }, /empty/], [{ person_id: orphan, change: { relative: OSWIN }, finding: 'g1-f9' }, /no finding g1-f9/]]) {
    const x = await callTool(db, 'propose_change', args);
    assert.ok(x.isError); assert.match(x.text, re);
  }
  db.close();
});

test('adding someone from the New people tab marks the finding', async (t) => {
  const file = path.join(tmpdir('relative-http'), 'demo.fkdb');
  const { db, orphan } = stored(null, file);
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const headers = { Cookie: await signIn(srv.base, code), 'Content-Type': 'application/json' };
  const post = async (body) => { const r = await fetch(`${srv.base}/api/people`, { method: 'POST', headers, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  const [status, made] = await post({ fields: OSWIN.person, relation: { to: orphan, as: 'parent' }, finding: 'g1-f1' });
  assert.equal(status, 200, JSON.stringify(made));
  const shown = await (await fetch(`${srv.base}/data/tree.json`, { headers })).json();
  assert.equal(shown.people[orphan].research.findings.find((f) => f.id === 'g1-f1').relative.inTreeId, made.id, 'the site shows it at once');
  // a finding that does not exist does not stop the person from being added
  const [again, other] = await post({ fields: EDDA.person, relation: { to: made.id, as: 'child', family: 'new' }, finding: '../x-f1' });
  assert.equal(again, 200, JSON.stringify(other));
});

test('a wrong parent is taken out by an approved change: only the link goes, and it can be undone', async () => {
  const { db, father, mother, fid, kids } = stored('not-parents'), [kid] = kids, about = { confidence: 'confirmed' };
  refused(() => checkChange({ notParents: [] }), /one or two ids/);
  refused(() => checkChange({ notParents: [father], fields: { occupation: 'x' } }), /change of its own/);
  refused(() => O.proposeChange(db, { person: kid, change: { notParents: [kid] }, by: 'cli' }), /is not a parent of/);
  const parents = () => tree(db).people[kid].childOf.flatMap((f) => [tree(db).families[f].husband, tree(db).families[f].wife]).filter(Boolean);
  const before = JSON.stringify(tree(db).families[fid]);

  // the father only: the mother stays, in a family without him
  const one = O.proposeChange(db, { person: kid, change: { notParents: [father] }, by: 'agent:task-1', ...about }).id;
  assert.equal(O.proposeChange(db, { person: kid, change: { notParents: [father] }, by: 'agent:task-1' }).id, one, 'the same is not asked twice');
  refreshOpinions(db);
  const v = look(db)[one].change;
  assert.deepEqual([v.same, v.notParents.wrong.map((x) => x.id), v.notParents.now.length, v.notParents.left.length], [false, [father], 2, 1]);
  assert.deepEqual(S.getProposal(db, one).payload.opinion.parts.map((x) => [x.part, x.sure]), [['notParents', false]], 'the fixed rules are never certain of it');
  const last = db.raw.prepare('SELECT MAX(id) n FROM audit_log').get().n;
  O.decide(db, one, true, { by: 'cli' });
  assert.deepEqual(parents(), [mother]);
  assert.ok(tree(db).people[father] && tree(db).families[fid].husband === father && tree(db).families[fid].wife === mother);
  assert.deepEqual(tree(db).families[fid].children, kids.filter((x) => x !== kid));
  for (const r of db.raw.prepare("SELECT id FROM audit_log WHERE id > ? AND action LIKE 'person.%' ORDER BY id DESC").all(last)) revert(db, r.id, { actor: 'cli' });
  assert.deepEqual([parents().sort(), Object.keys(JSON.parse(before)).length > 0], [[father, mother].sort(), true]);

  // both: no parents are left, and a proposal that still waits is not needed any more
  const both = O.proposeChange(db, { person: kid, change: { notParents: [father, mother] }, by: 'cli' }).id;
  O.decide(db, both, true, { by: 'cli' });
  assert.deepEqual([parents(), tree(db).families[fid].husband], [[], father]);
  const late = S.addProposal(db, { kind: 'tree-fix', title: 'Not the father', payload: { person: kid, change: { notParents: [father] } } });
  assert.equal(look(db)[late].change.same, true);
  db.close();
});
