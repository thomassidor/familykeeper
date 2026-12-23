// The plan by hand: list_leads and save_lead, on a made-up family. Nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import { callTool } from '../core/research/tools.mjs';
import { applyPlan } from '../core/research/review.mjs';
import { AGENTS } from '../core/research/agents.mjs';
import { tmpdir } from './helpers.mjs';

const GED = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Anna /Example/
1 BIRT
2 DATE 1850
1 DEAT
2 DATE 1901
0 @I4@ INDI
1 NAME Dana /Example/
1 BIRT
2 DATE 1990
0 TRLR
`;

function demo() {
  const db = openDb(path.join(tmpdir('leads'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo parish archive', domains: ['archive.example'], policy: { maxParallelTasks: 3 } });
  S.upsertSource(db, { id: 'off-site', name: 'Off-limits site', domains: ['off.example'], access: 'forbidden' });
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', question: 'Where was Anna born?' }, 0);
  S.upsertArea(db, { id: 'other-branch', kind: 'branch', title: 'The other family' }, 1);
  S.upsertLead(db, 'example-branch', { id: 'anna-death', title: "Anna Example's death", state: 'ready', priority: 2, why: 'Only the year is known.', where: 'archive.example', people: ['I1'], model: 'claude-opus-5-5', plannerNote: 'Two pages unread.', plannerRound: 3 }, 0);
  S.upsertLead(db, 'example-branch', { id: 'old-one', title: 'Census of the village', state: 'done', priority: 3, why: 'x' }, 1);
  const call = (name, args, ctx = {}) => callTool(db, name, args, ctx);
  const log = (action) => db.raw.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id').all(action).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
  return { db, call, log };
}
const NEW = { area: 'example-branch', title: 'Baptism of Anna Example in Hillside, about 1850', why: 'Her parents are not known.', where: 'archive.example, baptisms 1848–1852', people: ['I1'] };

test('save_lead writes a new lead, tied to its sources, and logs who made it', async () => {
  const { db, call, log } = demo();
  const r = await call('save_lead', NEW, { actor: 'agent:claude-ai', runner: 'claude-ai' });
  assert.equal(r.isError, undefined, r.text);
  assert.match(r.text, /^Lead baptism-of-anna-example-in-hillside is in the plan\. The next round would take it\./);
  assert.match(r.text, /sources it names: Demo parish archive/);
  const l = S.getLead(db, 'baptism-of-anna-example-in-hillside');
  assert.deepEqual([l.area, l.state, l.priority, l.title, l.why, l.people], ['example-branch', 'ready', 2, NEW.title, NEW.why, ['I1']]);
  const [row] = log('research.lead.add');
  assert.equal(row.actor, 'agent:claude-ai');
  assert.equal(row.entity_id, l.id);
  assert.equal(row.detail.title, NEW.title);
  // a different question with a title that gives the same id gets an id of its own
  const again = await call('save_lead', { ...NEW, allow_similar: true });
  assert.match(again.text, /^Lead baptism-of-anna-example-in-hillside-2 is in the plan/);
  db.close();
});

test('save_lead changes only the fields given; clearing, moving and re-linking work', async () => {
  const { db, call, log } = demo();
  const r = await call('save_lead', { lead: 'anna-death', where: 'off.example', priority: 1, area: 'other-branch' });
  assert.equal(r.isError, undefined, r.text);
  const l = S.getLead(db, 'anna-death');
  assert.deepEqual([l.area, l.priority, l.where, l.title, l.why, l.model, l.plannerNote, l.plannerRound],
    ['other-branch', 1, 'off.example', "Anna Example's death", 'Only the year is known.', 'claude-opus-5-5', 'Two pages unread.', 3]);
  assert.deepEqual(S.leadSources(db, 'anna-death'), ['off-site']);
  assert.match(r.text, /Off-limits site \(forbidden\)/);
  assert.match(r.text, /The next round would not take it/);
  assert.deepEqual(log('research.lead.edit')[0].detail.changes.priority, { from: 2, to: 1 });
  assert.deepEqual(Object.keys(log('research.lead.edit')[0].detail.changes).sort(), ['area', 'priority', 'where']);
  await call('save_lead', { lead: 'anna-death', where: '' });
  assert.equal(S.getLead(db, 'anna-death').where, undefined);
  assert.deepEqual(S.leadSources(db, 'anna-death'), []);
  // the same again changes and logs nothing
  assert.match((await call('save_lead', { lead: 'anna-death', priority: 1 })).text, /^Nothing to change/);
  // the owner's own priority: the planner leaves it, also where it was the same before they said it
  assert.match((await call('list_leads', { lead: 'anna-death' })).text, /priority: 1 \(1 is first; set by the owner, so the planner leaves it\)/);
  S.upsertLead(db, 'example-branch', { id: 'by-planner', title: 'Something else entirely', state: 'ready', priority: 1, why: 'x' }, 2);
  assert.doesNotMatch((await call('save_lead', { lead: 'by-planner', priority: 1 })).text, /^Nothing to change/);
  const plan = applyPlan(db, null, { priorities: [{ lead: 'anna-death', priority: 3 }, { lead: 'by-planner', priority: 2 }] }, { tidy: true });
  assert.match(plan.rejected.join(), /priority of anna-death: the owner set it to 1.*by-planner: the owner set it to 1/);
  assert.deepEqual([S.getLead(db, 'anna-death').priority, plan.ranked], [1, []]);
  assert.equal(log('research.lead.edit').length, 3);
  db.close();
});

test('states: waiting has a date, which goes when the state does; the note is about the state', async () => {
  const { db, call } = demo();
  const w = await call('save_lead', { lead: 'anna-death', state: 'waiting', waitUntil: '2999-01-31', note: 'The books open then.' });
  assert.match(w.text, /It waits until 2999-01-31\./);
  assert.deepEqual([S.getLead(db, 'anna-death').waitUntil, S.getLead(db, 'anna-death').stateNote], ['2999-01-31', 'The books open then.']);
  const d = await call('save_lead', { lead: 'anna-death', state: 'dropped' });
  assert.match(d.text, /No round takes it while its state is dropped/);
  const l = S.getLead(db, 'anna-death');
  assert.deepEqual([l.state, l.waitUntil, l.stateNote], ['dropped', undefined, undefined]);
  for (const [bad, re] of [[{ waitUntil: '2999-02-31' }, /a date, YYYY-MM-DD/], [{ state: 'done', waitUntil: '2999-01-01' }, /only with state "waiting"/], [{ state: 'blocked' }, /state is one of/], [{ priority: 9 }, /priority is 1/]]) {
    const r = await call('save_lead', { lead: 'anna-death', ...bad });
    assert.equal(r.isError, true, r.text);
    assert.match(r.text, re);
  }
  assert.equal(S.getLead(db, 'anna-death').state, 'dropped');
  db.close();
});

test('save_lead refuses what does not belong in the plan, and saves nothing', async () => {
  const { db, call } = demo();
  db.setSetting('research.droppedTopics', 'the lost ship');
  S.addProposal(db, { kind: 'new-lead', title: 'New lead: x', payload: { area: 'example-branch', title: 'Emigration of Carl Example to Boston' } });
  const before = S.listLeads(db).length;
  for (const [args, re] of [
    [{ ...NEW, area: 'nowhere' }, /no area nowhere\. The areas: example-branch \(The Example family\); other-branch/],
    [{ ...NEW, area: undefined }, /needs an area/],
    [{ ...NEW, why: ' ' }, /needs why/],
    [{ ...NEW, title: '' }, /needs a title/],
    [{ ...NEW, title: 'x'.repeat(141) }, /title has 141 characters/],
    [{ ...NEW, people: ['I1', 'I99', 'constructor'] }, /Not in the tree: I99, constructor/],
    [{ ...NEW, people: ['I4'] }, /may be living/],
    [{ ...NEW, how: 'Look for The Lost Ship first' }, /asked not to pursue "the lost ship"/],
    [{ ...NEW, title: 'Death of Anna Example' }, /- lead anna-death \[ready\]/],
    [{ ...NEW, title: 'Carl Example: emigration to Boston' }, /suggested, waiting for the owner/],
    [{ lead: 'no-such', title: 'x' }, /no lead no-such/],
  ]) {
    const r = await call('save_lead', args);
    assert.equal(r.isError, true, r.text);
    assert.match(r.text, re);
  }
  assert.equal(S.listLeads(db).length, before);
  // a person who may be living can be context for a question about someone else
  assert.equal((await call('save_lead', { ...NEW, people: ['I1', 'I4'] })).isError, undefined);
  db.close();
});

test('a lead a task is working on is left alone until the task ends', async () => {
  const { db, call } = demo();
  db.raw.prepare("INSERT INTO research_rounds (id, trigger, started_at, status) VALUES (1, 'test', '2026-01-01T00:00:00.000Z', 'running')").run();
  db.raw.prepare("INSERT INTO research_tasks (id, round_id, lead_id, status) VALUES (7, 1, 'anna-death', 'running')").run();
  const r = await call('save_lead', { lead: 'anna-death', state: 'dropped' });
  assert.equal(r.isError, true);
  assert.match(r.text, /Task 7 is working on anna-death now/);
  assert.match((await call('list_leads', { lead: 'anna-death' })).text, /Task 7 is working on it now/);
  db.close();
});

test('list_leads: the open leads by area, narrowed by area, state or words, and one in full', async () => {
  const { db, call } = demo();
  S.addProposal(db, { kind: 'new-lead', title: 'New lead: x', payload: { area: 'other-branch', title: 'A suggested one' } });
  const all = (await call('list_leads', {})).text;
  assert.match(all, /^1 lead\(s\) open\./);
  assert.match(all, /## The Example family \(area example-branch, open\): 1 open of 2 lead\(s\)\n- anna-death \[ready, priority 2\]: Anna Example's death/);
  assert.match(all, /## The other family \(area other-branch, open\): 0 open of 0/);
  assert.doesNotMatch(all, /old-one/);
  assert.match(all, /waiting for the owner on Admin → Research runs: 1\n- A suggested one/);
  const area = (await call('list_leads', { area: 'example-branch' })).text;
  assert.match(area, /Question: Where was Anna born\?/);
  assert.doesNotMatch(area, /other-branch|A suggested one/);
  assert.match((await call('list_leads', { state: 'done' })).text, /- old-one \[done, priority 3\]/);
  assert.match((await call('list_leads', { find: 'CENSUS village' })).text, /- old-one/);
  assert.match((await call('list_leads', { lead: 'anna-death' })).text, /learnt so far \(the planner, after round 3\): Two pages unread\./);
  assert.equal((await call('list_leads', { lead: 'nope' })).isError, true);
  assert.equal((await call('list_leads', { area: 'nope' })).isError, true);
  // a long plan is cut, and says so
  for (let i = 0; i < 400; i++) S.upsertLead(db, 'other-branch', { id: `many-${i}`, title: `Question ${i} ${'word '.repeat(20)}`.trim(), why: 'x' });
  const long = (await call('list_leads', {})).text;
  assert.ok(long.length < 40000, `${long.length}`);
  assert.match(long, /and \d+ more that do not fit: narrow it/);
  db.close();
});

test('the research sub-agents do not get save_lead', () => {
  for (const [name, a] of Object.entries(AGENTS)) assert.ok(!a.tools.some((x) => /save_(lead|area)/.test(x)), name);
});

test('a new site: save_area makes the first area, and a lead goes in it', async () => {
  const db = openDb(path.join(tmpdir('leads'), 'new.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  const call = (name, args) => callTool(db, name, args, { actor: 'agent:claude-code' });
  const none = await call('save_lead', { ...NEW, area: undefined });
  assert.equal(none.isError, true);
  assert.match(none.text, /The areas: none yet \(save_area makes one\)/);
  const r = await call('save_area', { title: 'The Examples of Hillside', question: 'Where did they come from?', people: ['I1', 'I1'] });
  assert.equal(r.isError, undefined, r.text);
  assert.match(r.text, /^Area the-examples-of-hillside is in the plan\./);
  const a = S.getArea(db, 'the-examples-of-hillside');
  assert.deepEqual([a.title, a.question, a.kind, a.status, a.people], ['The Examples of Hillside', 'Where did they come from?', 'branch', 'open', ['I1']]);
  const lead = await call('save_lead', { ...NEW, area: a.id });
  assert.equal(lead.isError, undefined, lead.text);
  assert.match(lead.text, /The next round would take it\./);
  // changing it: only the fields given, logged; the leads stay
  await call('save_area', { area: a.id, status: 'active', question: '' });
  const b = S.getArea(db, a.id);
  assert.deepEqual([b.title, b.question, b.status, b.people], [a.title, null, 'active', ['I1']]);
  assert.equal(S.listLeads(db, a.id).length, 1);
  assert.match((await call('save_area', { area: a.id, status: 'active' })).text, /^Nothing to change/);
  assert.deepEqual(db.raw.prepare("SELECT action FROM audit_log WHERE action LIKE 'research.area.%' ORDER BY id").all().map((x) => x.action), ['research.area.add', 'research.area.edit']);
  for (const [bad, re] of [[{}, /needs a title/], [{ title: 'the examples of HILLSIDE' }, /has the area the-examples-of-hillside/], [{ area: 'nope', title: 'x' }, /no area nope/],
    [{ title: 'y', people: ['I99'] }, /Not in the tree: I99/], [{ title: 'y', kind: 'z' }, /kind is one of/], [{ title: 'y', status: 'z' }, /status is one of/]]) {
    const no = await call('save_area', bad);
    assert.equal(no.isError, true, no.text);
    assert.match(no.text, re);
  }
  assert.equal(S.listAreas(db).length, 1);
  db.close();
});
