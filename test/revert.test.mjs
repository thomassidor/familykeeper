// Undo (core/revert.mjs): every kind of logged change to the tree, photo tags and dates, and places
// can be put back as a new change; a revert is refused when the thing changed again since, when it was
// undone already, or when the person undoing may not; and an undo can itself be undone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree } from '../core/tree-store.mjs';
import { updatePerson, addPerson, linkPerson, unlinkPerson, deletePerson, setFamilyEvent } from '../core/tree-edit.mjs';
import { revert, revertable, undoneBy } from '../core/revert.mjs';
import { setPlace, placeRow } from '../core/places.mjs';
import { createService } from '../server/service.mjs';
import { tmpdir } from './helpers.mjs';

function stored(name) {
  const file = path.join(tmpdir(name), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  return { db, file };
}
const tree = (db) => JSON.parse(treeJson(db).json);
const lastId = (db, action) => db.raw.prepare('SELECT id FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action).id;
const ADMIN = { actor: 'cli', role: 'admin' };

test('a change to details is put back; a later change to the same field blocks it; undo of the undo redoes it', () => {
  const { db } = stored('rv-update');
  const before = tree(db).people.I1;
  changeTree(db, 'user:1', (ed) => updatePerson(ed, 'I1', { nickname: 'Grandpa', birthPlace: 'Bath' }));
  const id = lastId(db, 'person.update');
  const dry = revert(db, id, { ...ADMIN, dryRun: true });
  assert.match(dry.lines[0], /nickname back to/);
  assert.equal(tree(db).people.I1.name.nickname, 'Grandpa', 'a dry run changes nothing');

  const r = revert(db, id, ADMIN);
  assert.equal(r.kind, 'tree');
  const t = tree(db);
  assert.equal(t.people.I1.name.nickname, before.name.nickname);
  assert.equal(t.people.I1.birth?.placeLabel, before.birth?.placeLabel);
  const undoId = lastId(db, 'person.update');
  assert.equal(undoneBy(db, [id]).get(id), undoId);
  assert.throws(() => revert(db, id, ADMIN), /undone already/);

  // the undo is a change like any other: undo it and the nickname is back
  revert(db, undoId, ADMIN);
  assert.equal(tree(db).people.I1.name.nickname, 'Grandpa');

  // changed again since: refused
  changeTree(db, 'user:1', (ed) => updatePerson(ed, 'I1', { nickname: 'Pops' }));
  const third = lastId(db, 'person.update');
  changeTree(db, 'user:2', (ed) => updatePerson(ed, 'I1', { nickname: 'Papa' }));
  assert.throws(() => revert(db, third, ADMIN), /^Error: The nickname of .* was changed again after this change/);
});

test('a date typed in words can be undone, also one logged as it was typed', () => {
  const { db } = stored('rv-words');
  const day = () => tree(db).people.I1.birth.date.iso, before = day();
  changeTree(db, 'user:1', (ed) => updatePerson(ed, 'I1', { birthDate: '23. februar 1843' }));
  const id = lastId(db, 'person.update');
  assert.equal(day(), '1843-02-23');
  // as versions before 0.30.0 logged it
  const row = db.raw.prepare('SELECT detail FROM audit_log WHERE id = ?').get(id), d = JSON.parse(row.detail);
  assert.equal(d.changes.birthDate.to, '1843-02-23');
  d.changes.birthDate.to = '23. februar 1843';
  db.raw.prepare('UPDATE audit_log SET detail = ? WHERE id = ?').run(JSON.stringify(d), id);
  revert(db, id, ADMIN);
  assert.equal(day(), before);
});

test('adding someone is undone by removing them, unless they were changed since', () => {
  const { db } = stored('rv-add');
  const r = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Lena', surname: 'Hartwell', sex: 'F' }, { to: 'I1', as: 'child' }));
  const id = lastId(db, 'person.add');
  revert(db, id, ADMIN);
  assert.equal(tree(db).people[r.id], undefined);

  const r2 = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Mia', surname: 'Hartwell', sex: 'F' }, { to: 'I1', as: 'child' }));
  const id2 = lastId(db, 'person.add');
  changeTree(db, 'cli', (ed) => updatePerson(ed, r2.id, { nickname: 'M' }));
  assert.throws(() => revert(db, id2, ADMIN), /changed or linked again/);
});

test('a link and an unlink are undone; a family that went with the link comes back', () => {
  const { db } = stored('rv-link');
  const t0 = tree(db);
  // a new person with no family, linked as a parent of someone with no parents makes a family
  const orphan = Object.values(t0.people).find((p) => !p.childOf.length);
  const r = changeTree(db, 'cli', (ed) => addPerson(ed, { given: 'Old', surname: 'Parent', sex: 'M' }));
  changeTree(db, 'cli', (ed) => linkPerson(ed, r.id, { to: orphan.id, as: 'parent' }));
  const linkId = lastId(db, 'person.link');
  const fam = tree(db).people[orphan.id].childOf[0];
  assert.ok(fam);
  revert(db, linkId, ADMIN);
  let t = tree(db);
  assert.deepEqual(t.people[orphan.id].childOf, []);
  assert.equal(t.families[fam], undefined, 'the family made for the link goes with it');

  // unlink a child from a family with two parents, then undo it
  const f = Object.values(t.families).find((x) => x.husband && x.wife && x.children.length);
  const child = f.children[0];
  changeTree(db, 'cli', (ed) => unlinkPerson(ed, child, f.id, 'child'));
  assert.ok(!tree(db).families[f.id].children.includes(child));
  revert(db, lastId(db, 'person.unlink'), ADMIN);
  t = tree(db);
  assert.ok(t.families[f.id].children.includes(child));
  assert.ok(t.people[child].childOf.includes(f.id));
});

test('a removed person comes back with their events, photos and families', () => {
  const { db } = stored('rv-delete');
  const t0 = tree(db);
  const p = Object.values(t0.people).find((x) => x.media.length && x.spouseIn.length && x.childOf.length);
  assert.ok(p, 'the demo has someone with photos, parents and a partner');
  changeTree(db, 'cli', (ed) => deletePerson(ed, p.id));
  assert.equal(tree(db).people[p.id], undefined);
  revert(db, lastId(db, 'person.delete'), ADMIN);
  const back = tree(db).people[p.id];
  assert.equal(back.name.full, p.name.full);
  assert.deepEqual(back.events.map((e) => e.type), p.events.map((e) => e.type));
  assert.equal(back.media.length, p.media.length);
  assert.deepEqual([...back.childOf].sort(), [...p.childOf].sort());
  assert.deepEqual([...back.spouseIn].sort(), [...p.spouseIn].sort());
  assert.ok(revert(db, lastId(db, 'person.add'), ADMIN), 'and undoing the undo removes them again');
});

test('a marriage date is put back exactly', () => {
  const { db } = stored('rv-family');
  const f = Object.values(tree(db).families).find((x) => x.events.some((e) => e.type === 'marriage'));
  const before = f.events.find((e) => e.type === 'marriage');
  changeTree(db, 'cli', (ed) => setFamilyEvent(ed, f.id, 'marriage', { date: '1 May 1880', place: 'Elsewhere' }));
  revert(db, lastId(db, 'family.update'), ADMIN);
  assert.deepEqual(tree(db).families[f.id].events.find((e) => e.type === 'marriage'), before);
});

test('photo tags, photo dates and places are undone; contributors only undo their own tree changes', () => {
  const { db, file } = stored('rv-photo');
  db.close();
  const svc = createService(file);
  const key = svc.catalog.list()[0].key;
  const pid = Object.keys(tree(svc.db).people)[0];
  const tid = svc.addTag(key, { person_id: pid, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 'admin');
  svc.updateTag(tid, { x: 0.3 }, 'admin');
  revert(svc.db, lastId(svc.db, 'photo.tag.update'), ADMIN);
  assert.equal(svc.db.tag(tid).x, 0.1);
  svc.deleteTag(tid, 'admin');
  revert(svc.db, lastId(svc.db, 'photo.tag.delete'), ADMIN);
  const again = svc.db.tagsFor(key).find((t) => t.person_id === pid);
  assert.equal(again.x, 0.1);
  revert(svc.db, lastId(svc.db, 'photo.tag.add'), ADMIN);   // the add made by the undo
  assert.equal(svc.db.tagsFor(key).filter((t) => t.person_id === pid).length, 0);

  svc.setDate(key, { year: 1900, from: 1898, to: 1902 }, 'admin');
  svc.setDate(key, { year: 1910 }, 'admin');
  revert(svc.db, lastId(svc.db, 'photo.date.set'), ADMIN);
  assert.equal(svc.db.dateFor(key).year, 1900, 'back to the date before');
  svc.clearDate(key, 'admin');
  revert(svc.db, lastId(svc.db, 'photo.date.clear'), ADMIN);
  assert.equal(svc.db.dateFor(key).year, 1900);

  setPlace(svc.db, 'Millbrook', { lat: 51, lon: -2, kind: 'town' }, 'admin');
  setPlace(svc.db, 'Millbrook', { lat: 52, lon: -3, kind: 'town' }, 'admin');
  revert(svc.db, lastId(svc.db, 'place.set'), ADMIN);
  assert.equal(placeRow(svc.db, 'Millbrook').lat, 51);

  // permissions: a contributor undoes their own tree changes only
  changeTree(svc.db, 'user:7', (ed) => updatePerson(ed, pid, { nickname: 'Mine' }));
  const own = lastId(svc.db, 'person.update');
  const row = (id) => svc.db.raw.prepare('SELECT * FROM audit_log WHERE id = ?').get(id);
  assert.equal(revertable(svc.db, row(own), { actor: 'user:8', role: 'contributor' }).ok, false);
  assert.equal(revertable(svc.db, row(own), { actor: 'user:7', role: 'viewer' }).ok, false);
  assert.equal(revertable(svc.db, row(lastId(svc.db, 'place.set')), { actor: 'admin', role: 'contributor' }).ok, false);
  assert.throws(() => revert(svc.db, own, { actor: 'user:8', role: 'contributor' }), /your own changes/);
  revert(svc.db, own, { actor: 'user:7', role: 'contributor' });
  assert.notEqual(tree(svc.db).people[pid].name.nickname, 'Mine');
  assert.throws(() => revert(svc.db, lastId(svc.db, 'tree.store'), ADMIN), /cannot be undone/);
});

test('an undo puts back exactly what was there: prefix, address, order of events, a range, and only what was changed', () => {
  const { db } = stored('rv-exact');
  changeTree(db, 'cli', (ed) => {
    const p = ed.person('I1');
    p.name = { ...p.name, prefix: 'Dr.', suffix: 'Jr.', full: `Dr. ${p.name.given} ${p.name.surname} Jr.` };
    p.events = [{ type: 'occupation', value: 'Clerk', note: 'at the mill', sources: [{ title: 'Letter' }] }, { type: 'birth', date: { raw: 'BET 1870 AND 1872', year: 1870, iso: '1870', qualifier: 'between' }, place: 'Mill Farm, Bath', placeLabel: 'Bath', address: { city: 'Bath' }, note: 'told by an aunt' },
      { type: 'death', date: { raw: '1944', year: 1944, iso: '1944' }, note: 'at home' }];
    ed.putPerson(p);
  });
  const get = () => { const { edited, ...p } = tree(db).people.I1; return p; };
  const was = get(), edit = (f) => changeTree(db, 'cli', (ed) => updatePerson(ed, 'I1', f));
  for (const f of [{ given: 'Tom' }, { birthPlace: 'Bristol' }, { birthDate: '1871-02-03' }, { deathDate: '', deathPlace: '' }, { occupation: '' }, { occupation: 'Miller' }, { birthDate: '', birthPlace: '', about: 'New', sex: 'F', nickname: 'T' }]) {
    edit(f);
    if (f.given) assert.equal(get().name.full, `Dr. Tom ${was.name.surname} Jr.`);
    assert.notDeepEqual(get(), was);
    const id = lastId(db, 'person.update'), then = get();
    revert(db, id, ADMIN);
    assert.deepEqual(get(), was, JSON.stringify(f));
    revert(db, lastId(db, 'person.update'), ADMIN);   // a redo
    assert.deepEqual(get(), then, `redo ${JSON.stringify(f)}`);
    revert(db, lastId(db, 'person.update'), ADMIN);
  }
  // what was changed afterwards stays
  edit({ given: 'Tom' });
  const id = lastId(db, 'person.update');
  edit({ surname: 'Newname', birthPlace: 'York' });
  revert(db, id, ADMIN);
  assert.equal(get().name.full, `Dr. ${was.name.given} Newname Jr.`);
  assert.equal(get().birth.place, 'York');
  db.close();
});
