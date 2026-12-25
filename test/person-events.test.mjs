// Life events, sources and marriages as the edit form changes them (core/person-events.mjs): kept
// fields survive an edit, new and removed events, checks, a change made meanwhile, the log and undo,
// the command line, and the GEDCOM export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree, changeTree, readTree } from '../core/tree-store.mjs';
import { editableEvents, eventsBase, setEvents, setSources, editableSources, sourcesBase } from '../core/person-events.mjs';
import { revert } from '../core/revert.mjs';
import { treeToGedcom } from '../core/gedcom-export.mjs';
import { tmpdir } from './helpers.mjs';
// personal sign-in codes, made with the test database
let adminCode;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function stored(name) {
  const file = path.join(tmpdir(name), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  return { db, file };
}
const tree = (db) => JSON.parse(treeJson(db).json);
const read = (db, id) => readTree(db, (ed) => ed.person(id));
const lastId = (db, action) => db.raw.prepare('SELECT id FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action).id;

test('events are added, changed and removed; what the form does not show is kept; birth and death stay', () => {
  const { db } = stored('ev-edit');
  const p = read(db, 'I1');
  const list = editableEvents(p);
  assert.ok(list.length, 'the demo person has life events');
  assert.ok(!list.some((e) => ['birth', 'death'].includes(e.type)));
  // an imported event carries more than the form shows: give one an address, then edit its place only
  const first = list[0];
  changeTree(db, 'cli', (ed) => { const q = ed.person('I1'); q.events[first.i] = { ...q.events[first.i], address: { city: 'Somewhere' }, researchMark: 1 }; ed.putPerson(q); });
  const base = eventsBase(read(db, 'I1'));
  const sent = editableEvents(read(db, 'I1'));
  sent[0] = { ...sent[0], value: 'Changed words' };
  sent.push({ type: 'baptism', date: '2 March 1842', place: 'St Mary', note: 'Godparents: two cousins', sources: [{ title: 'Church book', page: 'p. 12', url: 'https://example.org/b/12' }] });
  sent.splice(1, 1);   // remove the second
  const r = changeTree(db, 'user:1', (ed) => setEvents(ed, 'I1', sent, { base }));
  assert.ok(r.changes.length >= 2);
  const after = read(db, 'I1');
  const kept = after.events.find((e) => e.value === 'Changed words');
  assert.deepEqual(kept.address, { city: 'Somewhere' }, 'kept: the place was not changed');
  assert.equal(kept.researchMark, 1);
  const bap = after.events.find((e) => e.type === 'baptism');
  assert.equal(bap.date.iso, '1842-03-02');
  assert.equal(bap.placeLabel, 'St Mary');
  assert.equal(bap.sources[0].url, 'https://example.org/b/12');
  assert.equal(after.events.filter((e) => e.type === 'birth').length, p.events.filter((e) => e.type === 'birth').length);
  assert.equal(editableEvents(after).length, list.length);   // one added, one removed

  // the old base is out of date now: refused
  assert.throws(() => changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', sent, { base })), /changed these life events meanwhile/);
  // checks
  const b2 = eventsBase(after);
  assert.throws(() => changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', [{ type: 'residence' }], { base: b2 })), /needs a date, a place or a description/);
  assert.throws(() => changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', [{ type: 'flying' , date: '1900' }], { base: b2 })), /not a kind of event/);
  assert.throws(() => changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', [{ type: 'residence', date: '31 Feb 1900' }], { base: b2 })), /no day 31/);
  assert.throws(() => changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', [{ type: 'residence', place: 'X', sources: [{ url: 'javascript:alert(1)' }] }], { base: b2 })), /not a web address/);
  assert.throws(() => changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', [{ i: 0, type: 'residence', place: 'X' }], { base: b2 })), /not one of this person's/, 'the birth cannot be edited as a life event');

  // undo puts the list back as it was, and the person page data shows the note and the sources
  revert(db, lastId(db, 'person.events'), { actor: 'cli', role: 'admin' });
  const back = read(db, 'I1');
  assert.ok(!back.events.some((e) => e.type === 'baptism'));
  assert.equal(back.events.find((e) => e.researchMark === 1)?.value, list[0].value || undefined);
});

test('sources of a person: added, changed, removed; imported text is kept; undo', () => {
  const { db } = stored('ev-sources');
  changeTree(db, 'cli', (ed) => { const q = ed.person('I2'); q.sources = [{ title: 'Census 1881', page: 'RG11', text: ['household of 5'] }]; ed.putPerson(q); });
  const p = read(db, 'I2');
  const list = editableSources(p);
  assert.equal(list[0].text, 'household of 5');
  const r = changeTree(db, 'cli', (ed) => setSources(ed, 'I2', [{ i: 0, title: 'Census 1881', page: 'RG11/123' }, { title: 'A letter', url: 'https://example.org/letter' }], { base: sourcesBase(p) }));
  assert.equal(r.changes.length, 3);
  const after = read(db, 'I2').sources;
  assert.deepEqual(after[0].text, ['household of 5'], 'the imported text stays');
  assert.equal(after[0].page, 'RG11/123');
  assert.equal(after[1].title, 'A letter');
  revert(db, lastId(db, 'person.sources'), { actor: 'cli', role: 'admin' });
  assert.deepEqual(read(db, 'I2').sources, [{ title: 'Census 1881', page: 'RG11', text: ['household of 5'] }]);
});

test('the GEDCOM export carries event notes and sources and the person\'s sources', () => {
  const { db } = stored('ev-gedcom');
  const base = eventsBase(read(db, 'I1'));
  changeTree(db, 'cli', (ed) => setEvents(ed, 'I1', [...editableEvents(ed.person('I1')), { type: 'emigration', date: '1880', place: 'Liverpool', note: 'On the SS Example', sources: [{ title: 'Passenger list', page: 'line 4' }] }], { base }));
  changeTree(db, 'cli', (ed) => setSources(ed, 'I1', [{ title: 'Family bible', page: 'front page' }]));
  const ged = treeToGedcom(tree(db));
  assert.match(ged, /1 EMIG\n2 DATE 1880\n2 PLAC Liverpool\n2 NOTE On the SS Example\n2 SOUR Passenger list\n3 PAGE line 4/);
  assert.match(ged, /1 SOUR Family bible\n2 PAGE front page/);
});

test('the command line lists, adds and removes life events', () => {
  const { db, file } = stored('ev-cli');
  db.close();
  const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), ...a, '--db', file], { encoding: 'utf8' });
  assert.match(run('person', 'event', 'I1', 'add', 'type=military', 'date=1862', 'place=Aldershot', 'source=Muster roll|f. 3|https://example.org/m'), /added Military service 1862, Aldershot/);
  const shown = run('person', 'I1');
  const n = shown.match(/(\d+)\. Military service 1862, Aldershot/)[1];
  assert.match(run('person', 'event', 'I1', 'rm', n), /removed Military service/);
});

test('over HTTP: the form gets events, sources and marriages and stores them in one change', async (t) => {
  const { db, file } = stored('ev-http');
  const { createAuth } = await import('../server/auth.mjs');
  adminCode = (await createAuth(db).addUser({ name: 'Test Admin', role: 'admin' })).code;
  db.close();
  const { startServer, signIn } = await import('./helpers.mjs');
  const s = await startServer(file);
  t.after(() => s.stop());
  const cookie = await signIn(s.base, adminCode);
  const get = async () => (await fetch(`${s.base}/api/people/I1`, { headers: { Cookie: cookie } })).json();
  const info = await get();
  assert.ok(info.eventTypes.length > 10);
  assert.ok(info.families.length, 'I1 has a family as a partner');
  const fam = info.families[0].id;
  const r = await fetch(`${s.base}/api/people/I1`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({
    fields: { nickname: 'Tom' },
    events: [...info.events, { type: 'confirmation', date: '1856', place: 'St Mary' }], eventsBase: info.eventsBase,
    sources: [{ title: 'Parish register' }], sourcesBase: info.sourcesBase,
    families: { [fam]: { divorce: { date: '1890', place: '' } } },
  }) });
  assert.equal(r.status, 200, await r.clone().text());
  const again = await get();
  assert.ok(again.events.some((e) => e.type === 'confirmation'));
  assert.equal(again.sources[0].title, 'Parish register');
  assert.equal(again.families.find((f) => f.id === fam).events.divorce.date, '1890');
  // a divorce without a date is said to be there, and an empty one takes it away
  const put = async (divorce) => assert.equal((await fetch(`${s.base}/api/people/I1`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ families: { [fam]: { divorce } } }) })).status, 200);
  const divorceNow = async () => (await get()).families.find((f) => f.id === fam).events.divorce;
  await put({ date: '', place: 'Leeds' });
  assert.deepEqual(await divorceNow(), { date: '', place: 'Leeds', there: true });
  await put({ date: '', place: '', there: false });
  assert.deepEqual(await divorceNow(), { date: '', place: '', there: false });
  // a bad event stores nothing of the request
  const bad = await fetch(`${s.base}/api/people/I1`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({
    fields: { nickname: 'Not stored' }, events: [{ type: 'residence' }], eventsBase: again.eventsBase }) });
  assert.equal(bad.status, 400);
  assert.equal((await get()).fields.nickname, 'Tom');
});

test('saving one life event leaves what the form does not show in the others', () => {
  const p = { events: [
    { type: 'burial', subtype: 'urn', place: 'Bath', sources: [{ title: 'Church book', page: '3', text: 'as written', quality: 2 }], mark: 'research' },
    { type: 'occupation', value: 'Clerk', sources: [{ title: 'Census', text: 'clerk in a mill' }] }] };
  const ed = { person: () => p, putPerson() {}, audit() {} }, was = structuredClone(p.events), list = editableEvents(p);
  list[1].value = 'Miller';
  setEvents(ed, 'x', list);
  assert.deepEqual(p.events, [was[0], { ...was[1], value: 'Miller' }]);
  const again = editableEvents(p);
  again[0].place = 'York'; again[0].sources.push({ title: 'Letter' });
  setEvents(ed, 'x', again);
  assert.equal(p.events[0].subtype, 'urn');
  assert.deepEqual(p.events[0].sources, [was[0].sources[0], { title: 'Letter' }]);
});
