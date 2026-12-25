// Merging two records of one person (core/merge-people.mjs): finding the pair, what moves over,
// families that become the same, photo tags, the alias for the old id, refusals, and undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree, readTree } from '../core/tree-store.mjs';
import { addPerson, updatePerson, setParentKinds } from '../core/tree-edit.mjs';
import { setEvents } from '../core/person-events.mjs';
import { findDuplicates, comparePeople, mergePeople, dismissPair, dismissedPairs } from '../core/merge-people.mjs';
import { revert } from '../core/revert.mjs';
import { tmpdir } from './helpers.mjs';
// personal sign-in codes, made with the test database
let viewerCode, adminCode;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tree = (db) => JSON.parse(treeJson(db).json);
const lastId = (db, action) => db.raw.prepare('SELECT id FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action).id;

/** The demo family with a second record of Thomas Hartwell (I1): his wife's partner in a family of its own, with a child and a photo tag. */
function withDuplicate(name) {
  const file = path.join(tmpdir(name), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const dup = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Thomas', surname: 'Hartwell', sex: 'M', birthDate: '1842', nickname: 'Tom', about: 'Second record.' }, { to: 'I2', as: 'partner' })).id;
  const child = changeTree(db, 'cli', (ed) => {
    const fam = ed.person(dup).spouseIn[0];
    const id = addPerson(ed, { given: 'Edward', surname: 'Hartwell', birthDate: '1872' }, { to: dup, as: 'child', family: fam }).id;
    setEvents(ed, dup, [{ type: 'emigration', date: '1890', place: 'Liverpool' }]);
    return { id, fam };
  });
  const tagId = db.addTag('photo-1', { person_id: dup, x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  return { db, file, dup, child, tagId };
}

test('the duplicate is found, with why; a dismissed pair is not listed again', () => {
  const { db, dup } = withDuplicate('merge-find');
  const pairs = findDuplicates(tree(db));
  const hit = pairs.find((x) => [x.a, x.b].sort().join() === ['I1', dup].sort().join());
  assert.ok(hit, 'I1 and the second record are a likely pair');
  assert.ok(hit.reasons.includes('both born 1842'));
  assert.ok(hit.reasons.includes('a partner of the same name'));
  assert.ok(!pairs.some((x) => [x.a, x.b].includes('I2')), 'nobody else in the demo is a pair with Mary');
  dismissPair(db, dup, 'I1', 'admin');
  assert.deepEqual(dismissedPairs(db), [[dup, 'I1'].sort().join('|')]);
  assert.ok(!findDuplicates(tree(db), { dismissed: dismissedPairs(db) }).some((x) => [x.a, x.b].includes(dup)));
});

test('a merge moves everything to the kept person, merges the families, keeps an alias, and is undone exactly', () => {
  const { db, dup, child, tagId } = withDuplicate('merge-do');
  const t0 = tree(db);
  const famI1 = t0.people.I1.spouseIn.find((f) => [t0.families[f].husband, t0.families[f].wife].includes('I2'));
  const before = JSON.stringify(readTree(db, (ed) => ({ a: ed.person('I1'), b: ed.person(dup), f: ed.family(famI1), g: ed.family(child.fam) })));

  const cmp = readTree(db, (ed) => comparePeople(ed, 'I1', dup));
  assert.ok(cmp.differ.some((d) => d.part === 'birth'), 'the births differ (a full date and a year)');
  assert.ok(cmp.adds.some((a) => /life event/.test(a)));
  const r = changeTree(db, 'admin', (ed) => mergePeople(ed, 'I1', dup, { take: { birth: 'keep' } }));
  assert.deepEqual(r.families, [child.fam], 'the second family (with the same wife) was merged into the first');

  const t = tree(db);
  assert.equal(t.people[dup], undefined);
  const p = t.people.I1;
  assert.equal(p.name.nickname, 'Tom', 'a detail only the other had comes over');
  assert.ok(p.events.some((e) => e.type === 'emigration' && e.placeLabel === 'Liverpool'));
  assert.match(String(p.about), /Second record\./);
  assert.equal(t.families[child.fam], undefined);
  assert.ok(t.families[famI1].children.includes(child.id), 'the child moved to the family that stayed');
  assert.deepEqual(t.people[child.id].childOf, [famI1]);
  assert.equal(t.merged[dup], 'I1', 'the old id points to the kept person');
  assert.equal(db.tag(tagId).person_id, 'I1', 'the face on the photo names the kept person');
  assert.equal(t.people.I2.spouseIn.filter((f) => t.families[f]?.husband === 'I1').length, 1);

  // undo: both people, both families and the tag exactly as before
  revert(db, lastId(db, 'person.merge'), { actor: 'admin', role: 'admin' });
  const back = JSON.stringify(readTree(db, (ed) => ({ a: ed.person('I1'), b: ed.person(dup), f: ed.family(famI1), g: ed.family(child.fam) })));
  assert.equal(back, before);
  assert.equal(db.tag(tagId).person_id, dup);
  assert.equal(tree(db).merged, undefined);
});

test('undo is refused when the merged person was changed since; parents and partners are not merged', () => {
  const { db, dup } = withDuplicate('merge-refuse');
  changeTree(db, 'admin', (ed) => mergePeople(ed, 'I1', dup));
  const id = lastId(db, 'person.merge');
  changeTree(db, 'cli', (ed) => updatePerson(ed, 'I1', { nickname: 'Tommy' }));
  assert.throws(() => revert(db, id, { actor: 'admin', role: 'admin' }), /changed after the merge/);
  const t = tree(db);
  const kid = t.families[t.people.I1.spouseIn[0]].children[0];
  assert.throws(() => changeTree(db, 'admin', (ed) => mergePeople(ed, 'I1', kid)), /cannot be one person: .* is a parent of/);
  assert.throws(() => changeTree(db, 'admin', (ed) => mergePeople(ed, 'I1', 'I2')), /are partners/);
  assert.throws(() => changeTree(db, 'admin', (ed) => mergePeople(ed, 'I1', 'I1')), /same person/);
});

test('the command line lists likely duplicates and merges a pair', () => {
  const { db, file, dup } = withDuplicate('merge-cli');
  db.close();
  const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), ...a, '--db', file], { encoding: 'utf8' });
  assert.match(run('duplicates'), new RegExp(`Thomas Hartwell \\((I1|${dup})\\).*\\n.*Thomas Hartwell \\((I1|${dup})\\)`));
  assert.match(run('merge', 'I1', dup, '--dry-run'), /Dry run/);
  assert.match(run('merge', 'I1', dup), new RegExp(`merged ${dup} into I1`));
  assert.match(run('person', dup), /merged into I1/);
});

test('over HTTP: admins list, compare, merge and dismiss; others may not', async (t) => {
  const { db, file, dup } = withDuplicate('merge-http');
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  adminCode = (await auth.addUser({ name: 'Test Admin', role: 'admin' })).code;
  viewerCode = (await auth.addUser({ name: 'Test Viewer', role: 'viewer' })).code;
  db.close();
  const { startServer, signIn } = await import('./helpers.mjs');
  const s = await startServer(file);
  t.after(() => s.stop());
  const admin = await signIn(s.base, adminCode), viewer = await signIn(s.base, viewerCode);
  const call = (p, cookie, opts = {}) => fetch(`${s.base}${p}`, { ...opts, headers: { Cookie: cookie, 'Content-Type': 'application/json' } });
  assert.equal((await call('/api/admin/duplicates', viewer)).status, 403);
  const list = await (await call('/api/admin/duplicates', admin)).json();
  assert.ok(list.pairs.some((x) => [x.a.id, x.b.id].includes(dup)));
  const cmp = await (await call(`/api/admin/duplicates/compare?keep=I1&other=${dup}`, admin)).json();
  assert.equal(cmp.facts.other.name, 'Thomas Hartwell');
  const r = await call('/api/admin/duplicates/merge', admin, { method: 'POST', body: JSON.stringify({ keep: 'I1', other: dup, take: { birth: 'other' } }) });
  assert.equal(r.status, 200, await r.clone().text());
  const tree = await (await call('/data/tree.json', admin)).json();
  assert.equal(tree.people.I1.birth.date.raw, '1842', 'the birth taken from the other record');
  assert.equal(tree.merged[dup], 'I1');
  const { history } = await (await call('/api/people/I1/history', admin)).json();
  const m = history.find((h) => h.action === 'person.merge');
  assert.ok(m.canUndo);
  assert.equal(m.detail.before, undefined, 'the rows kept for an undo are not sent to the site');
  assert.equal((await call(`/api/revert/${m.id}`, admin, { method: 'POST' })).status, 200);
  assert.ok((await (await call('/data/tree.json', admin)).json()).people[dup], 'the second record is back');
  assert.equal((await call('/api/admin/duplicates/dismiss', admin, { method: 'POST', body: JSON.stringify({ a: 'I1', b: dup }) })).status, 200);
  assert.ok(!(await (await call('/api/admin/duplicates', admin)).json()).pairs.some((x) => [x.a.id, x.b.id].includes(dup)));
});

test('a merge keeps an adopted child adopted, and never makes somebody their own ancestor', () => {
  const { db, dup } = withDuplicate('mp-kinds');
  const fid = readTree(db, (ed) => ed.person(dup).spouseIn[0]);
  const kid = readTree(db, (ed) => ed.family(fid).children[0]);
  changeTree(db, 'cli', (ed) => setParentKinds(ed, kid, { [fid]: 'adopted' }));
  changeTree(db, 'cli', (ed) => mergePeople(ed, 'I1', dup, {}));
  const p = readTree(db, (ed) => ed.person(kid));
  assert.deepEqual(p.parentKinds, { [p.childOf.find((f) => readTree(db, (ed) => ed.family(f).husband === 'I1'))]: 'adopted' });
  // a child of a child of I1
  const child = Object.values(tree(db).people).find((x) => x.childOf.some((f) => tree(db).families[f].husband === 'I1'));
  const { id: far } = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Late', sex: 'M' }, { to: child.id, as: 'child' }));
  const { id: farther } = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Later', sex: 'M' }, { to: far, as: 'child' }));
  assert.throws(() => changeTree(db, 'cli', (ed) => mergePeople(ed, 'I1', farther, {})), /ancestor of/);
  assert.match(readTree(db, (ed) => comparePeople(ed, farther, 'I1')).refused, /ancestor of/);
  db.close();
});
