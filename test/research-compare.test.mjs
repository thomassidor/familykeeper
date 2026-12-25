// The findings of one family side by side (core/research/compare.mjs): what they answer leaves the list and can be put
// back, what follows from several is a finding that names them, and what contradicts goes where it can be settled.
// On the demo family, with made-up findings; no model and nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { callTool } from '../core/research/tools.mjs';
import { applyComparison } from '../core/research/compare.mjs';
import { undoCrossCheck, crossChecked, crossCheck } from '../core/research/crosscheck.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { refreshOpinions } from '../core/research/opinion.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as O from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { tmpdir } from './helpers.mjs';

const src = (n) => [{ title: `Book ${n}`, url: `https://example.org/${n}` }];
const F = [
  { id: 'g1-f1', title: 'George Hartwell in the census', kind: 'fact', confidence: 'confirmed', description: 'A glazier, 25 years old, lives at Mill Lane 4 with his mother.', quote: 'Geo. Hartwell, glazier, 25', date: { raw: '1901', iso: '1901' }, sources: src(1) },
  { id: 'g1-f2', title: 'A shop at Mill Lane 4', kind: 'fact', confidence: 'probable', description: 'The directory names the glazier\'s shop at Mill Lane 4.', sources: src(2) },
  { id: 'g1-f3', title: 'A glazier in a list of names', kind: 'fact', confidence: 'possible', description: 'Perhaps the same man.', sources: src(3) },
  { id: 'g1-f4', title: 'George Hartwell died in 1899', kind: 'event', eventType: 'death', confidence: 'probable', date: { raw: '1899', iso: '1899' }, description: 'Another George, it seems.', sources: src(4) },
];

function stored(name, { mode = 'autonomous' } = {}) {
  const db = openDb(path.join(tmpdir(name), 'demo.fkdb'));
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  applyChanges(db, [{ path: 'research/g1.json', bytes: JSON.stringify({ group: 'g1', openQuestions: ['Who owned the shop?'], people: { I9: { findings: F }, I39: { findings: [{ ...F[0], id: 'g1-f9', title: 'About somebody living' }] } } }) }], { actor: 'agent:task-1', action: 'research.import' });
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas']) db.raw.exec(`DELETE FROM ${t}`);
  db.setSetting('research.mode', mode);
  S.upsertArea(db, { id: 'hartwells', kind: 'branch', title: 'The Hartwells', question: 'Who?', status: 'active' });
  S.upsertArea(db, { id: 'else', kind: 'branch', title: 'Somebody else', status: 'active' });
  S.upsertLead(db, 'hartwells', { id: 'work', title: 'What George Hartwell worked as', state: 'ready', priority: 1, people: ['I9'], why: 'Nobody knows his trade.' });
  S.upsertLead(db, 'hartwells', { id: 'shop', title: 'Where the glazier had his shop', state: 'needs-human', priority: 2, people: ['I9'] });
  return db;
}
const b = (...ids) => ids.map((n) => ({ finding: `g1-f${n}`, quote: { 1: 'glazier, 25 years old, lives at Mill Lane 4', 2: 'glazier\'s shop at Mill Lane 4', 3: 'the same man', 4: 'died in 1899' }[n] }));
const ask = (db, args) => callTool(db, 'propose_crosscheck', { area: 'hartwells', ...args });
const tree = (db) => JSON.parse(treeJson(db).json);
const plain = (db) => { const t = tree(db); return JSON.stringify([Object.values(t.people).map(({ research, ...p }) => p), t.families]); };
const view = (db, id) => { const t = tree(db); return queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: {}, proposals: [S.getProposal(db, id)] }).views[id]; };

test('the material: the areas with what is new, then all about one of them, without the living', async () => {
  const db = stored('cmp-material');
  const q = S.addProposal(db, { kind: 'question', title: 'Did he own a shop?', payload: { question: 'Did he own a shop?', only: 'knows', lead: 'shop' } });
  const list = (await callTool(db, 'crosscheck_material', {})).text;
  assert.match(list, /- hartwells: The Hartwells\. \d+ findings, \d+ new \(never compared\); 3 open/);
  assert.ok(!list.includes('- else:'), 'an area with nothing to compare');
  assert.match(list, /familykeeper-crosschecker/);
  const { text } = await callTool(db, 'crosscheck_material', { area: 'hartwells' });
  assert.match(text, /"id":"lead:work"/);
  assert.match(text, new RegExp(`"id":"#${q}","question":"Did he own a shop\\?"`));
  assert.match(text, /- Who owned the shop\?/);
  assert.match(text, /#### George Hartwell \(I9\): .*parents: [^;]+ \(I\d+\).*partners: [^;]+ \(I\d+\).*children: [^;]+ \(I\d+\)/, 'the ids of the family');
  assert.match(text, /\[g1-f1\] \(confirmed\) George Hartwell in the census\. Date: 1901/);
  assert.ok(!text.includes('somebody living'));
  assert.match((await callTool(db, 'crosscheck_material', { area: 'nobody' })).text, /no area nobody/);
  assert.match((await callTool(db, 'crosscheck_material', { area: 'hartwells', part: 9 })).text, /1 part/);
  await ask(db, {});
  assert.match((await callTool(db, 'crosscheck_material', {})).text, /, 0 new since \d{4}/);
  db.close();
});

test('a lead that findings answer is done, with the answer, and can be put back for good', async () => {
  const db = stored('cmp-lead'), was = plain(db);
  const r = await ask(db, { answered: [{ item: 'lead:work', answer: 'He was a glazier.', findings: b(1) }] });
  assert.match(r.text, /1 open item\(s\) answered: lead:work/);
  assert.equal(S.getLead(db, 'work').state, 'done');
  const [p] = crossChecked(db);
  assert.equal(p.payload.crosscheck.rule, 'findings-answer');
  assert.equal(p.payload.crosscheck.answer, 'He was a glazier.');
  assert.equal(p.payload.crosscheck.basis[0].finding, 'g1-f1');
  undoCrossCheck(db, p.id, { by: 'user:1' });
  assert.equal(S.getLead(db, 'work').state, 'ready');
  assert.equal(S.getProposal(db, p.id).state, 'open');
  crossCheck(db);
  assert.equal(S.getLead(db, 'work').state, 'ready', 'the rules leave it to the owner too');
  assert.match((await ask(db, { answered: [{ item: 'lead:work', answer: 'He was a glazier.', findings: b(1) }] })).text, /the owner put it back/);
  assert.equal(plain(db), was, 'the tree is as it was');
  db.close();
});

test('when plan changes wait for the owner, so does this; a part of an answer is noted', async () => {
  const db = stored('cmp-manual', { mode: 'manual' });
  await ask(db, { answered: [{ item: 'lead:work', answer: 'He was a glazier.', findings: b(1) }, { item: 'lead:shop', answer: 'It may be the one at Mill Lane.', partly: true, findings: b(3) }] });
  assert.equal(S.getLead(db, 'work').state, 'ready');
  const [p] = S.listProposals(db, 'open');
  const l = S.addProposal(db, { kind: 'new-lead', title: 'New lead: his trade', payload: { area: 'hartwells', title: 'The trade of George', people: ['I9'] } });
  await ask(db, { answered: [{ item: `#${l}`, answer: 'Glazier.', findings: b(1) }] });
  assert.equal(S.getProposal(db, l).state, 'withdrawn');
  assert.deepEqual([p.kind, p.payload.state, p.payload.basis.length], ['lead-state', 'done', 1]);
  assert.match(S.getLead(db, 'shop').comparedNote, /^Known already, from g1-f3: It may be/);
  assert.equal(S.getLead(db, 'shop').state, 'needs-human');
  O.decide(db, p.id, true, { by: 'user:1' });
  assert.equal(S.getLead(db, 'work').state, 'done');
  db.close();
});

test('questions and suggested leads leave the list; what does not hold is set aside', async () => {
  const db = stored('cmp-items');
  const q = S.addProposal(db, { kind: 'question', title: 'Where was the shop?', payload: { question: 'Where was the shop?', only: 'knows', lead: 'shop', forLead: true } });
  const one = { item: `#${q}`, answer: 'At Mill Lane 4.', findings: b(1, 2) };
  const r = (await ask(db, { answered: [one, { item: 'lead:work', answer: 'Glazier.', findings: b(3) }, { item: '#999', answer: 'x', findings: b(1) },
    { item: 'lead:work', answer: 'A baker.', findings: [{ finding: 'g1-f1', quote: 'a baker of bread' }] }, { item: 'lead:work', answer: 'x', findings: [{ finding: 'g1-f9', quote: 'glazier' }] }] })).text;
  assert.match(r, /asked for lead:shop: answer that too/);
  assert.match(r, /only possible closes nothing/);
  assert.match(r, /no such open item/);
  assert.match(r, /the quote is not in g1-f1/);
  assert.match(r, /there is no finding g1-f9/, 'nothing about the living');
  assert.equal(S.getProposal(db, q).state, 'open');
  await ask(db, { answered: [one, { item: 'lead:shop', answer: 'At Mill Lane 4.', findings: b(2) }] });
  assert.deepEqual([S.getProposal(db, q).state, S.getProposal(db, q).payload.crosscheck.answer], ['withdrawn', 'At Mill Lane 4.']);
  assert.equal(S.getLead(db, 'shop').state, 'done');
  undoCrossCheck(db, q, { by: 'user:1' });
  assert.equal(S.getProposal(db, q).state, 'open');
  db.close();
});

test('a conclusion is a finding that names what it follows from, no more certain than the weakest, and no record of its own', async () => {
  const db = stored('cmp-together'), was = plain(db);
  const one = { person_id: 'I9', title: 'George Hartwell had a glazier\'s shop at home', says: 'He lived at Mill Lane 4, and the shop was at Mill Lane 4.', confidence: 'confirmed', findings: b(1, 2), change: { fields: { occupation: 'Glazier with a shop of his own' } }, lead: 'none' };
  const r = await ask(db, { together: [one, { ...one, findings: b(1) }, { ...one, title: 'He was in a list of names', findings: b(1, 3) }] });
  assert.match(r.text, /2 conclusion\(s\) recorded: compared-hartwells-f1, compared-hartwells-f2/);
  assert.match(r.text, /at least two different findings/);
  assert.match(r.text, /change of compared-hartwells-f2: what is only possible/);
  const f = tree(db).people.I9.research.findings.find((x) => x.id === 'compared-hartwells-f1');
  assert.equal(f.confidence, 'probable');
  assert.deepEqual(f.sources.map((s) => s.finding), ['g1-f1', 'g1-f2']);
  const fix = S.listProposals(db, 'open').find((p) => p.kind === 'tree-fix');
  assert.equal(fix.payload.finding, f.id);
  refreshOpinions(db);
  assert.equal(S.getProposal(db, fix.id).payload.opinion.parts[0].records, 0, 'it is not a record');
  const c = view(db, fix.id).certainty;
  assert.equal(c.level, 'strong');
  assert.deepEqual(c.checks.map((x) => [x.code, x.sign, x.n]), [['follows', '+', 2]]);
  assert.equal(plain(db), was, 'the tree waits for a yes');
  // not twice, not from itself, and not after a no
  assert.match((await ask(db, { together: [one] })).text, /recorded already/);
  assert.match((await ask(db, { together: [{ ...one, title: 'Something new altogether', findings: [...b(1), { finding: f.id, quote: 'Mill Lane 4' }] }] })).text, /follows from other findings itself/);
  O.decide(db, fix.id, false, { by: 'user:1' });
  O.judgeFinding(db, { group: f.group || 'compared-hartwells', finding: f.id, person: 'I9' }, false, { by: 'user:1' });
  assert.match((await ask(db, { together: [one] })).text, /the family said that this is wrong/);
  assert.match((await callTool(db, 'crosscheck_material', { area: 'hartwells' })).text, /do not draw them again\n- George Hartwell had/);
  db.close();
});

test('a contradiction becomes a lead, a finding to look at, or a question with its pictures', async () => {
  const db = stored('cmp-against');
  const x = { title: 'Dead and alive', what: 'He cannot have died in 1899 and be counted in 1901.', findings: b(1, 4) };
  const r = await ask(db, { contradictions: [{ ...x, lead: { title: 'The burial of George Hartwell in Hillside, 1899', where: 'Hillside parish register' } }, { ...x, wrong: 'g1-f4' },
    { ...x, ask: { question: 'Do you know when George died?', only: 'knows' } }, x, { ...x, wrong: 'g1-f2' }, { ...x, lead: { id: 'work' } }, { ...x, ask: { question: 'Can you look at www.example.org?', only: 'knows' } }] });
  assert.match(r.text, /3 proposal\(s\) made/);
  assert.match(r.text, /one of lead, wrong and ask/);
  assert.match(r.text, /wrong is one of its findings/);
  assert.match(r.text, /not sent to websites/);
  assert.ok(S.listLeads(db, 'hartwells').some((l) => /burial of George/.test(l.title) && l.state === 'ready'));
  assert.match(S.getLead(db, 'work').comparedNote, /contradict each other/);
  const open = S.listProposals(db, 'open'), check = open.find((p) => p.kind === 'check-finding'), q = open.find((p) => p.kind === 'question');
  assert.deepEqual([check.payload.finding, check.payload.basis.map((y) => y.finding)], ['g1-f4', ['g1-f1']]);
  assert.equal(view(db, check.id).certainty.level, 'doubt');
  assert.deepEqual(q.payload.people, ['I9']);
  assert.ok(crossCheck(db, { dryRun: true }).items.every((i) => i.id !== check.id));
  O.decide(db, check.id, false, { by: 'user:1' });
  assert.ok(tree(db).people.I9.research.findings.find((f) => f.id === 'g1-f4').rejected);
  assert.throws(() => applyComparison(db, 'nobody', {}), /no area nobody/);
  db.close();
});

test('nothing comes twice: a change goes to the lead that looks into it, and notes stay beside each other', async () => {
  const db = stored('cmp-twice');
  S.setLeadFields(db, 'work', { plannerNote: 'The census of 1911 is still to be read.', plannerRound: 4 });
  const one = { person_id: 'I9', title: 'George Hartwell had a glazier\'s shop at home', says: 'He lived where the shop was.', confidence: 'probable', findings: b(1, 2), change: { fields: { occupation: 'Glazier with a shop of his own' } } };
  // a change without a word on the leads about them is sent back, with those leads
  const back = (await ask(db, { together: [one] })).text;
  assert.match(back, /which open lead looks into it already.*lead:work \(What George Hartwell worked as\)/s);
  assert.ok(!tree(db).people.I9.research.findings.some((f) => /^compared-/.test(f.id)), 'nothing is recorded of it');
  assert.match((await ask(db, { together: [{ ...one, lead: 'lead:nobody' }] })).text, /no open lead lead:nobody/);
  const r = (await ask(db, { together: [{ ...one, lead: 'lead:work' }] })).text;
  assert.match(r, /1 conclusion\(s\) recorded/);
  assert.deepEqual(S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix'), [], 'the family is not asked');
  assert.match(S.getLead(db, 'work').comparedNote, /^Findings together say: George Hartwell had .*\(compared-hartwells-f1\)$/);
  // the same findings give no second conclusion, for another area either
  assert.match((await callTool(db, 'propose_crosscheck', { area: 'else', together: [{ ...one, title: 'He worked where he slept', lead: 'none' }] })).text, /compared-hartwells-f1 follows from the same findings already/);
  // another note comes after, the same one does not, and the planner's own stays
  const part = { item: 'lead:work', answer: 'Perhaps in a list too.', partly: true, findings: b(3) };
  await ask(db, { answered: [part] });
  assert.match((await ask(db, { answered: [part] })).text, /noted on lead:work already/);
  const l = S.getLead(db, 'work');
  assert.equal(l.comparedNote.split('\n').length, 2);
  assert.equal(l.plannerNote, 'The census of 1911 is still to be read.');
  const text = (await callTool(db, 'list_leads', { lead: 'work' })).text;
  assert.match(text, /learnt so far \(the planner, after round 4\): The census/);
  assert.match(text, /learnt so far \(from comparing the findings\): Findings together say/);
  assert.match((await callTool(db, 'crosscheck_material', { area: 'hartwells' })).text, /"noted":"The census of 1911 is still to be read\. Findings together say/);
  db.close();
});

test('what is certain is asked of the family, though a lead looks into it', async () => {
  const db = stored('cmp-certain');
  const sure = (id, says) => ({ id, title: says, kind: 'fact', confidence: 'confirmed', description: `${says}.`, sources: src(id) });
  applyChanges(db, [{ path: 'research/g2.json', bytes: JSON.stringify({ group: 'g2', people: { I9: { findings: [sure('g2-f1', 'The licence names the glazier'), sure('g2-f2', 'The licence is George Hartwell\'s')] } } }) }], { actor: 'agent:task-2', action: 'research.import' });
  const r = (await ask(db, { together: [{ person_id: 'I9', title: 'George Hartwell was a licensed glazier', says: 'The licence of the glazier is his.', confidence: 'confirmed',
    findings: [{ finding: 'g2-f1', quote: 'licence names the glazier' }, { finding: 'g2-f2', quote: 'licence is George Hartwell' }], change: { fields: { occupation: 'Licensed glazier' } }, lead: 'lead:work' }] })).text;
  assert.match(r, /1 conclusion\(s\) recorded/);
  assert.match(S.getLead(db, 'work').comparedNote, /George Hartwell was a licensed glazier/, 'the next researcher sees it');
  assert.deepEqual(S.listProposals(db, 'open').filter((p) => p.kind === 'tree-fix').map((p) => p.payload.finding), ['compared-hartwells-f1'], 'and the family is asked');
  db.close();
});

test('what is open about close relatives is shown, and a lead like an open one is not made again', async () => {
  const db = stored('cmp-relatives'), t = tree(db);
  const wife = Object.values(t.families).find((f) => f.husband === 'I9').wife;
  S.upsertLead(db, 'else', { id: 'died', title: 'The death of George Hartwell in 1899, in the parish books', state: 'ready', priority: 2, people: ['I9'] });
  S.upsertLead(db, 'else', { id: 'hers', title: 'Where his wife was baptised', state: 'ready', priority: 2, people: [wife] });
  S.addProposal(db, { kind: 'check-finding', title: 'Check "A shop": other findings say something else', payload: { person: wife, finding: 'x', why: 'There was no shop in that street.' } });
  const { text } = await callTool(db, 'crosscheck_material', { area: 'hartwells' });
  assert.match(text, /"id":"lead:hers"/);
  assert.match(text, /other findings say something else: There was no shop/);
  const x = { title: 'Dead and alive', what: 'He cannot have died in 1899 and be counted in 1901.', findings: b(1, 4) };
  const lead = { title: 'Burial or death of George Hartwell, 1899: the day', where: 'Hillside parish register' };
  const had = S.listLeads(db).length;
  assert.match((await ask(db, { contradictions: [{ ...x, lead }] })).text, /may look into it already: lead:died \(The death of George/);
  assert.equal(S.listLeads(db).length, had);
  await ask(db, { contradictions: [{ ...x, lead: { ...lead, new: true } }] });
  assert.equal(S.listLeads(db).length, had + 1);
  db.close();
});
