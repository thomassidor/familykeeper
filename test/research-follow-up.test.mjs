// What somebody writes with a no: kept on the finding, and followed up as a lead (core/research/follow-up.mjs); and a
// second reading of an entry about another event. On the demo family, with made-up findings; nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { compareReading } from '../core/research/review.mjs';
import { crossCheck } from '../core/research/crosscheck.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir } from './helpers.mjs';

const BIRTH = { id: 'g1-f1', title: 'Birth of George Hartwell', kind: 'event', eventType: 'birth', confidence: 'confirmed', date: { raw: '27 October 1875', iso: '1875-10-27' }, place: 'Bristol',
  images: [{ file: 'images/g1/entry.jpg' }], sources: [{ title: 'Marriages 1899, no. 7', url: 'https://records.example.org/7', accessed: '2026-01-01' }] };
function stored(name) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', summary: 'Read the entry.', people: { I9: { findings: [BIRTH, { ...BIRTH, id: 'g1-f2', title: 'George Hartwell was a cooper', kind: 'fact', eventType: undefined }] } } }) },
    { path: 'research/images/g1/entry.jpg', bytes: Buffer.from('jpg') }], { actor: 'agent:task-1', action: 'research.import' });
  return db;
}
const by = 'user:1', check = (db, id = 'g1-f1') => S.addProposal(db, { kind: 'check-finding', title: 'Check', payload: { person: 'I9', finding: id, group: 'g1' } });
const finding = (db) => dbVfs(db).json('research/g1.json').people.I9.findings[0];

test('a reason written with a no is kept, and becomes a lead for a researcher', () => {
  const db = stored('follow-up');
  assert.equal(O.decide(db, check(db, 'g1-f2'), false, { by }).followUp, undefined, 'a no without words is only a no');
  const r = O.decide(db, check(db), false, { by, note: 'It says 22 October, not 27.' });
  assert.equal(r.followUp, 'said-g1-f1');
  assert.equal(finding(db).rejected.note, 'It says 22 October, not 27.');
  const l = S.getLead(db, r.followUp);
  assert.deepEqual([l.state, l.priority, l.people, l.from, l.ownerNote], ['ready', 1, ['I9'], 'g1', 'It says 22 October, not 27.']);
  assert.match(l.where, /records\.example\.org\/7/);
  assert.ok(S.getArea(db, l.area), 'it is in an area of the plan');
  // the researcher reads the words, and that the finding was marked as wrong
  const brief = O.writeBrief(db, { taskId: 1, lead: l, group: 'x' });
  assert.match(typeof brief === 'string' ? brief : JSON.stringify(brief), /About this lead[^\n]*It says 22 October, not 27\./);
  assert.match(typeof brief === 'string' ? brief : JSON.stringify(brief), /which the family marked as wrong/);

  // more words later: the same lead; a yes takes it off the plan
  O.judgeFinding(db, { group: 'g1', finding: 'g1-f1', person: 'I9' }, false, { by, note: 'I looked again: 21 October.' });
  assert.deepEqual([S.listLeads(db).filter((x) => x.id === l.id).length, S.getLead(db, l.id).ownerNote], [1, 'I looked again: 21 October.']);
  O.judgeFinding(db, { group: 'g1', finding: 'g1-f1', person: 'I9' }, true, { by });
  assert.equal(S.getLead(db, l.id).state, 'dropped');
  assert.equal(finding(db).rejected, undefined);
  db.close();
});

test('a no to a change of the tree, or to two who may be one, is followed up too; not an agent’s, nor about the living', () => {
  const db = stored('follow-up-more');
  const fix = S.addProposal(db, { kind: 'tree-fix', title: 'George was born in October', payload: { person: 'I9', change: { fields: { birthDate: '1875-10-27' } } } });
  const r = O.decide(db, fix, false, { by, note: 'His own Bible says 12 October.' });
  assert.equal(S.getLead(db, r.followUp).ownerNote, 'His own Bible says 12 October.');
  const pair = S.addProposal(db, { kind: 'same-person', title: 'One?', payload: { people: ['I1', 'I9'] } });
  assert.match(S.getLead(db, O.decide(db, pair, false, { by, note: 'Father and son.' }).followUp).title, / are two people$/);
  assert.equal(O.decide(db, check(db), false, { by: 'agent:task-2', note: 'Read it again.' }).followUp, undefined);
  const living = S.addProposal(db, { kind: 'check-finding', title: 'Check', payload: { person: 'I51' } });
  assert.equal(O.decide(db, living, false, { by, note: 'That is not me.' }).followUp, undefined);
  assert.equal(S.getProposal(db, living).note, 'That is not me.', 'the words are kept all the same');
  db.close();
});

test('the day of a wedding says nothing against a birth date', () => {
  const george = { name: { given: 'George', surname: 'Hartwell' } }, wedding = { found: true, name: 'George Hartwell', event: 'marriage', date: { iso: '1899-11-08' }, place: 'Leeds' };
  const plain = compareReading(BIRTH, george, wedding);
  assert.deepEqual([plain.agree, plain.compared, plain.otherEvent], [true, ['name'], true]);
  const own = { what: 'birth of the groom', iso: '1875-10-27' }, other = { what: 'birth of the groom', iso: '1875-10-22' };
  assert.deepEqual(compareReading(BIRTH, george, { ...wedding, otherDates: [own] }).compared, ['date', 'name']);
  const no = compareReading(BIRTH, george, { ...wedding, otherDates: [other] });
  assert.deepEqual([no.agree, no.readDate], [false, '1875-10-22']);
  assert.equal(compareReading(BIRTH, george, { ...wedding, event: 'baptism' }).agree, false, 'an entry about the birth is compared as before');
  assert.equal(compareReading(BIRTH, george, { ...wedding, event: 'vielse' }).agree, true);

  // one asked because of it before the two were told apart leaves the list
  const db = stored('other-event');
  const id = S.addProposal(db, { kind: 'check-finding', title: 'Check', payload: { person: 'I9', finding: 'g1-f1', group: 'g1', reading: wedding, readingAgrees: false, secondReading: 1, differs: ['the year'] } });
  db.raw.exec('PRAGMA foreign_keys = OFF');
  db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, reading, created_at) VALUES (1, 'g1', 'g1-f1', 'I9', 'images/g1/entry.jpg', 'done', ?, '2026-01-01')").run(JSON.stringify(wedding));
  crossCheck(db);
  assert.deepEqual([S.getProposal(db, id).state, S.getProposal(db, id).payload.crosscheck.rule], ['withdrawn', 'reading-other']);
  db.close();
});
