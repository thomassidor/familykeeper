// Jobs and homes in findings that name a person instead of giving their id (core/research/fact-person.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { factPeople, peopleNamed } from '../core/research/fact-person.mjs';
import { buildLifeFacts } from '../core/research/life-facts.mjs';

const person = (id, given, surname, sex, born, more = {}) => ({ id, sex, name: { given, surname, full: `${given} ${surname}` }, otherNames: [], birth: born ? { date: { year: born } } : null, events: [], ...more });
const tree = () => ({ meta: {}, people: Object.fromEntries([
  person('A', 'Jakob Emil', 'Croft', 'M', 1850), person('B', 'Edith', 'Pell', 'F', 1855, { name: { given: 'Edith', surname: 'Pell', marriedSurname: 'Croft', full: 'Edith Pell' } }),
  person('C', 'Christian', 'Croft', 'M', 1880), person('D', 'Anna', 'Croft', 'F', 1882), person('E', 'Christian', 'Croft', 'M', 1910), person('F', 'Agnes', 'Fenn', 'F', 1885), person('Z', 'Ned', 'Rudd', 'M', 1850),
].map((p) => [p.id, p])), families: { F1: { husband: 'A', wife: 'B', children: ['C', 'D'] }, F2: { husband: 'C', wife: 'F', children: ['E'] } } });
const who = (on, fact, finding = {}) => { const t = tree(); return factPeople(t, t.people[on], { eventType: 'census', date: { iso: '1900' }, ...finding }, { type: 'occupation', ...fact }); };

test('a name is somebody of the closest family, also in another spelling or by a married name', () => {
  assert.deepEqual(who('C', { person: 'A' }), ['A']);
  assert.deepEqual(who('C', { person: 'Jacob Croft' }), ['A']);
  assert.deepEqual(who('C', { person: 'Edith Croft' }), ['B']);
  assert.deepEqual(who('C', { person: 'Kristian Croft' }), ['C']);
  assert.deepEqual(who('C', { person: 'self' }), ['C']);
  assert.deepEqual(who('D', { person: 'Jacob Croft (father)' }), ['A']);
  assert.deepEqual(who('C', { person: 'Jacob Croft and Edith Croft', type: 'residence' }), ['A', 'B']);
});

test('nobody is guessed', () => {
  assert.deepEqual(who('C', { person: 'Ned Rudd' }), [], 'not of the family');
  assert.deepEqual(who('C', { person: 'Croft' }), [], 'a surname alone');
  assert.deepEqual(who('C', { person: 'Christian Croft', date: { iso: '1930' } }), [], 'the father or the son');
  assert.deepEqual(who('E', { person: 'Christian Croft', date: { iso: '1915' } }), ['C'], 'a boy of five has no job');
  assert.deepEqual(who('D', { person: 'Christian Croft (father)' }), [], 'a brother is no father');
  assert.deepEqual(who('C', { person: 'Jacob Croft and Edith Croft' }), [], 'a job is one person’s');
  assert.deepEqual(who('C', { person: 'father' }), [], 'whose father, in a census?');
  assert.deepEqual(who('C', { person: 'father' }, { eventType: 'baptism', entry: 'Ned Fenn' }), [], 'an entry of somebody else');
  assert.deepEqual(who('C', { person: 'father' }, { eventType: 'baptism', date: { iso: '1880' } }), ['A']);
  assert.deepEqual(who('C', { person: 'father', name: 'Silas Croft' }, { eventType: 'baptism', date: { iso: '1880' } }), [], 'the entry names another');
});

test('they reach the lists of jobs and homes, and the rest is counted', () => {
  const t = tree();
  t.people.C.research = { findings: [{ id: 'g-f1', group: 'g', eventType: 'baptism', date: { iso: '1880' }, confidence: 'confirmed', sources: [{ title: 'Book' }],
    facts: [{ type: 'occupation', person: 'father', name: 'Jacob Croft', title: 'smith' }, { type: 'residence', person: 'parents', place: 'Hillside' }, { type: 'occupation', person: 'Ned Rudd', title: 'baker' }] }] };
  const r = buildLifeFacts(t);
  assert.deepEqual([t.people.A.occupations[0].title, t.people.A.residences[0].place, t.people.B.residences[0].place, t.people.Z.occupations], ['smith', 'Hillside', 'Hillside', undefined]);
  assert.deepEqual([r.facts, r.unlinked], [3, 1]);
});

test('the people a text names in full, those next to whom it was written about first', () => {
  const say = (text, ids = ['C']) => peopleNamed(tree(), text, ids);
  assert.deepEqual(say("Where did Anna Croft live in 1901?"), ['D'], 'a sister of the one it was written about');
  assert.deepEqual(say("Did Jacob Croft's brother Ned Rudd sail with Edith Pell?"), ['A', 'Z', 'B']);
  assert.deepEqual(say('Which Christian Croft is it?'), [], 'father and son share the name');
  assert.deepEqual(say('Try the Croft papers in the Harbour Archive.'), []);
  assert.deepEqual(peopleNamed(tree(), 'Where was Anna Croft?', undefined), ['D']);
  // somebody elsewhere in the tree has to fit better than by a first name and one of the surnames
  assert.deepEqual(say('Where was Ned Peter Rudd Mills born?'), [], 'another surname after it');
  assert.deepEqual(say('Where was Ned Peter Rudd born?'), ['Z']);
  assert.deepEqual(say('Was Ned Rudd born on 3 May 1790?'), [], 'before he was born');
  assert.deepEqual(say('Is Ned Rudd in the book of 1987?'), ['Z'], 'a later year may be that of a book');
});
