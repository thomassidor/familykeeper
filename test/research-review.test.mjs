// After a round: the verifier re-opens cited pages (a fake archive on 127.0.0.1) and the planner
// (a stand-in for the Claude API) proposes plan changes. No real archive or model is contacted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { applyChanges } from '../core/imports.mjs';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { fetchForTask } from '../core/research/fetcher.mjs';
import { callTool } from '../core/research/tools.mjs';
import { verifyFindings, checkRound, planBrief, applyPlan, planAfterRound, missingIn, norm, planParts, PLAN_PART_CHARS } from '../core/research/review.mjs';
import { installAgents } from '../core/research/agents.mjs';
import { tmpdir, apiClient } from './helpers.mjs';

// the sub-agents start_round requires, in a folder of their own
process.env.FAMILYKEEPER_AGENTS_DIR = tmpdir('agents');
installAgents(process.env.FAMILYKEEPER_AGENTS_DIR);

const GED = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Anna /Example/
1 SEX F
1 BIRT
2 DATE 1850
1 DEAT
2 DATE 1901
0 @I3@ INDI
1 NAME Carl /Example/
1 SEX M
1 BIRT
2 DATE 1875
0 TRLR
`;

let server, base;
const hits = [];
before(async () => {
  server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/record/12') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<main><h1>Baptisms 1875</h1><p>No. 12: Carl, son of Bo Example and Anna, baptised 2 May 1875 in Bækby church.</p></main>'); }
    if (req.url === '/record/13') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<main><h1>Burials 1899</h1><p>No. 4: Maria Testdatter, widow, aged 70.</p></main>'); }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function demo() {
  const db = openDb(path.join(tmpdir('research-review'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  db.setSetting('research.allowPrivateHosts', '1');
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo parish archive', url: `${base}/`, domains: ['127.0.0.1'], policy: { minIntervalSec: 0.2, maxPerTask: 10, maxParallelTasks: 1, cooldownSec: 0, dailyCap: 100 } });
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', people: ['I1', 'I3'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'carl-baptism', title: "Carl Example's baptism", state: 'ready', priority: 1, where: 'Demo parish archive (127.0.0.1)', people: ['I3'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'anna-death', title: "Anna Example's death", state: 'ready', priority: 2, where: 'Demo parish archive (127.0.0.1)', people: ['I1'] }, 1);
  return db;
}

test('a page backs up a finding when it shows its quote, name and year', () => {
  const page = 'Baptisms 1875. No. 12: Carl, son of Bo Example and Anna, baptised 2 May 1875 in Bækby church.';
  const carl = { name: { given: 'Carl', surname: 'Example' } };
  assert.deepEqual(missingIn(page, { quote: 'Carl, son of Bo Example and Anna', date: { iso: '1875-05-02' } }, carl), []);
  assert.deepEqual(missingIn(page, { quote: 'Carl son of Bo Exampel and Anna', date: { raw: '1875' } }, carl), [], 'one word spelt otherwise is fine');
  assert.deepEqual(missingIn(page, { quote: 'Carl, son of Oswin Quarrel and Edda', date: { iso: '1876' } }, carl), ['quote', 'year']);
  assert.deepEqual(missingIn(page, {}, { name: { given: 'Maria', surname: 'Testdatter' } }), ['name']);
  // about the place or the time: nobody need be named, but what it quotes and its year must be there
  const maria = { name: { given: 'Maria', surname: 'Testdatter' } };
  assert.deepEqual(missingIn(page, { kind: 'context', date: { iso: '1875' } }, maria), []);
  assert.deepEqual(missingIn(page, { kind: 'context', date: { iso: '1876' } }, maria), ['year']);
  assert.deepEqual(missingIn(page, { kind: 'context' }, maria), ['name'], 'with nothing else to look for');
  assert.equal(norm('Bækby  Sogn'), 'baekby sogn');
});

test("a page backs up a finding that rests on somebody else's entry when it names them", async () => {
  const page = 'Baptisms 1875. No. 12: Carl, son of Bo Example and Anna, baptised 2 May 1875 in Bækby church.';
  const maria = { name: { given: 'Maria', surname: 'Testdatter' } }, on = { quote: 'Carl, son of Bo', date: { iso: '1875' } };
  assert.deepEqual(missingIn(page, { ...on, kind: 'event' }, maria), ['name']);
  assert.deepEqual(missingIn(page, { ...on, kind: 'event', entry: 'Carl' }, maria), []);
  assert.deepEqual(missingIn(page, { ...on, kind: 'event', entry: 'Oswin Quarrel' }, maria), ['name'], 'it names neither');
  assert.deepEqual(missingIn(page, { ...on, kind: 'relative', relative: { name: 'Carl Example', relation: 'uncle' } }, maria), []);
  const tree = { people: { I9: { name: { given: 'Carl', surname: 'Example' } } } };
  assert.deepEqual(missingIn(page, { ...on, kind: 'relative', relative: { inTreeId: 'I9', relation: 'uncle' } }, maria, tree), []);

  // a researcher who does not say whose entry it is hears it at once; with it said, nothing goes to the owner
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/13` });
  const finding = { task_id: id, person_id: 'I1', title: 'Her grandmother Maria was buried in 1899', kind: 'event', date: { iso: '1899' }, quote: 'Maria Testdatter, widow, aged 70', confidence: 'probable', sources: [{ title: 'Burials', url: `${base}/record/13` }] };
  const vague = await callTool(db, 'record_finding', finding);
  assert.match(vague.text, /no page you cite names Anna Example: if the entry is somebody else's/);
  const fid = vague.text.match(/Recorded (\S+?)\./)[1];
  const fixed = await callTool(db, 'record_finding', { ...finding, entry: 'Maria Testdatter', replaces: fid });
  assert.doesNotMatch(fixed.text, /no page you cite names/);
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found her.' });
  const v = await verifyFindings(db, { round: r.round });
  assert.deepEqual([v.ok, v.flagged.length], [1, 0]);
  db.close();
});

test('the verifier re-opens cited pages within the limits and flags findings they do not back up', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  await fetchForTask(db, { taskId: id, url: `${base}/record/13` });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', date: { iso: '1875-05-02' }, quote: 'Carl, son of Bo Example and Anna', confidence: 'confirmed', sources: [{ title: 'Parish book', url: `${base}/record/12` }] });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I1', title: 'Buried 1901', kind: 'event', date: { iso: '1901' }, quote: 'Anna Example, aged 51', confidence: 'probable', sources: [{ title: 'Burials', url: `${base}/record/13` }] });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I1', title: 'From a book', kind: 'fact', confidence: 'possible', sources: [{ citation: 'A printed book, p. 4' }] });
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found the baptism.' });
  const before = hits.length;

  const v = await verifyFindings(db, { round: r.round });
  assert.equal(v.checked, 2);
  assert.equal(v.ok, 1);
  assert.equal(v.notChecked, 1);
  assert.equal(v.flagged.length, 1);
  assert.deepEqual(v.flagged[0].missing, ['quote', 'name', 'year']);
  assert.equal(hits.length - before, 2, 'each page is fetched once');
  // through the archive's limits: logged like any request, without a task
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id IS NULL').get().n, 2);
  const flag = S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding');
  assert.equal(flag.length, 1);
  assert.match(flag[0].title, /Buried 1901.*does not show its quote, the name, the year/);
  // again: no second item for the same finding
  await verifyFindings(db, { round: r.round });
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding').length, 1);
  // the same over MCP, for Claude Code rounds
  const out = await callTool(db, 'verify_round', {});
  assert.match(out.text, /2 finding\(s\) checked against their pages, 1 backed up, 0 on scans, 1 to check/);
  assert.ok(db.auditLog(20).some((a) => a.action === 'research.verify'));
  db.close();
});

test('a finding that quotes a line of each page it cites is backed up by the pages together', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  await fetchForTask(db, { taskId: id, url: `${base}/record/13` });
  const sources = [12, 13].map((n) => ({ title: `Page ${n}`, url: `${base}/record/${n}` }));
  const both = { task_id: id, person_id: 'I3', kind: 'event', date: { iso: '1875' }, confidence: 'probable', sources };
  await callTool(db, 'record_finding', { ...both, title: 'On two pages', quote: 'Carl, son of Bo Example and Anna / Maria Testdatter, widow, aged 70' });
  await callTool(db, 'record_finding', { ...both, title: 'On neither', quote: 'Carl, son of Oswin Quarrel and Edda / Maria Testdatter, spinster, living in Farum' });
  await callTool(db, 'finish_task', { task_id: id, summary: 'Two pages.' });
  const v = await verifyFindings(db, { round: r.round });
  assert.deepEqual([v.checked, v.ok, v.flagged.map((f) => [f.title, f.missing])], [2, 1, [['On neither', ['quote']]]]);
  db.close();
});

test('verify_round answers while a long check goes on; calling again waits for the same check and opens nothing twice', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  await fetchForTask(db, { taskId: id, url: `${base}/record/13` });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', date: { iso: '1875-05-02' }, quote: 'Carl, son of Bo Example and Anna', confidence: 'confirmed', sources: [{ title: 'Parish book', url: `${base}/record/12` }] });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I1', title: 'Buried 1901', kind: 'event', date: { iso: '1901' }, quote: 'Anna Example, aged 51', confidence: 'probable', sources: [{ title: 'Burials', url: `${base}/record/13` }] });
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found the baptism.' });
  // an archive slow enough that the check outlasts the first calls
  S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), policy: { ...S.getSource(db, 'demo-archive').policy, minIntervalSec: 1 } });
  const before = hits.length;
  const verify = (args = {}, verifyWaitMs = 20) => callTool(db, 'verify_round', args, { verifyWaitMs });

  const started = Date.now();
  const first = await verify();
  assert.equal(first.isError, undefined, first.text);
  assert.match(first.text, new RegExp(`^Still checking round ${r.round}: 0 of 2 finding\\(s\\) done, up to about 1 min left`));
  assert.match(first.text, new RegExp(`Call verify_round with round_id ${r.round} again`));
  // two at once, as after a lost connection, and one that asks for a new check, all get the running one
  for (const x of await Promise.all([verify(), verify(), verify({ again: true })])) assert.match(x.text, /^Still checking/);
  assert.ok(Date.now() - started < 900, 'the calls did not wait for the check');
  assert.equal(db.auditLog(50).filter((a) => a.action === 'research.verify').length, 0);

  const done = await verify({ round_id: r.round }, 15000);
  assert.match(done.text, /2 finding\(s\) checked against their pages, 1 backed up, 0 on scans, 1 to check/);
  assert.equal(hits.length - before, 2, 'each page is opened once, however many calls');
  // the answer can be had again, if it was lost
  assert.equal((await verify()).text, done.text);
  assert.equal(hits.length - before, 2);
  assert.equal(db.auditLog(50).filter((a) => a.action === 'research.verify').length, 1);
  // once more, when asked
  assert.match((await verify({ again: true }, 15000)).text, /2 finding\(s\) checked/);
  assert.equal(hits.length - before, 4);
  db.close();
});

test('a check that failed says so, and the next call starts it afresh', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  await callTool(db, 'finish_task', { task_id: r.tasks[0].id, summary: 'Nothing.' });
  const real = db.audit;
  db.audit = () => { throw new Error('disk full'); };
  await assert.rejects(checkRound(db, r.round), /disk full/);
  db.audit = real;
  assert.deepEqual((await checkRound(db, r.round)).result.checked, 0);
  await assert.rejects(checkRound(demo(), null), /which round/);
  db.close();
});

test('without the Claude API, Claude Code plans: plan_round gives it the material, propose_plan takes its answer', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  assert.match((await callTool(db, 'plan_round', { round_id: r.round })).text, /still running/);
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found the baptism.', open_questions: ['Who were the godparents?'] });

  const brief = (await callTool(db, 'plan_round', {})).text;   // the latest finished round
  assert.match(brief, new RegExp(`Planning after round ${r.round}`));
  assert.match(brief, /Answer only with the propose_plan tool/);
  assert.match(brief, /Found the baptism/);
  assert.match(brief, /proposedLeads[\s\S]*Who were the godparents/, 'the leads proposed already are in the material');
  assert.doesNotMatch(brief, /Part \d of/, 'a short material comes whole');

  const answer = { round_id: r.round, leadStates: [{ lead: 'anna-death', state: 'waiting', waitUntil: '2027-01-01', why: 'New scans in January.' }],
    newLeads: [{ area: 'example-branch', title: "Carl Example's confirmation about 1889", why: 'Likely confirmed here.' }, { area: 'example-branch', title: 'Who were the godparents?', why: 'x' }] };
  const out = (await callTool(db, 'propose_plan', answer)).text;
  assert.match(out, /2 proposal\(s\)/);
  assert.match(out, /"Who were the godparents\?": exists or is proposed/);
  // a title much like another's is set aside with that lead's name; the planner may say it asks something else
  const wife = { area: 'example-branch', title: 'Baptism of Anna Demo, born about 1850, who married Bo Example in Hillside in 1874', why: 'x' };
  const husband = { ...wife, title: 'Baptism of Bo Example, born about 1850, who married Anna Demo in Hillside in 1874' };
  const plan = async (...newLeads) => (await callTool(db, 'propose_plan', { round_id: r.round, newLeads })).text;
  assert.match(await plan(wife), /^1 proposal/);
  const aside = await plan(husband), told = /much like "Baptism of Anna Demo[^"]*" \((#\d+), proposed\)[\s\S]*differsFrom: \["(#\d+)"\]/.exec(aside);
  assert.ok(told && told[1] === told[2], aside);
  assert.match(await plan({ ...husband, differsFrom: ['another'] }), /^0 proposal/);
  assert.match(await plan({ ...husband, differsFrom: [told[2]] }), /^1 proposal/);
  assert.match(await plan({ ...husband, differsFrom: [told[2]] }), /exists or is proposed as/, 'never the same title twice');
  // the same answer again proposes nothing new
  assert.match((await callTool(db, 'propose_plan', answer)).text, /0 proposal\(s\)/);
  assert.equal((await callTool(db, 'propose_plan', { round_id: 999 })).isError, true);

  // with no task run on the Claude API, the status speaks of no bill
  assert.match((await callTool(db, 'research_status', {})).text, /a measure, not a bill/);
  db.close();
});

test('a long brief, and a long report of an earlier group, come in parts that together are the whole text', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 }), id = r.tasks[0].id;
  const get = async (tool, input) => callTool(db, tool, input);
  const short = (await get('get_task', { task_id: id })).text;
  assert.equal(short, O.getTask(db, id).brief_md, 'a brief that fits comes as it is');

  const line = (i) => `- rule ${i}: read the page before you cite it, and say which page it was`;
  const long = Array.from({ length: 1400 }, (_, i) => line(i)).join('\n');
  assert.ok(long.length > 2 * PLAN_PART_CHARS);
  db.raw.prepare('UPDATE research_tasks SET brief_md = ? WHERE id = ?').run(long, id);
  applyChanges(db, [{ path: 'research/long-group.md', bytes: Buffer.from(long) }], { actor: 'cli', action: 'research.import' });
  for (const [tool, input, max] of [['get_task', { task_id: id }, PLAN_PART_CHARS], ['get_group', { group: 'long-group' }, 30000]]) {
    const first = (await get(tool, input)).text;
    const n = Number(/comes in (\d+) parts/.exec(first.slice(0, 200))?.[1]);   // said at the top, where a cut-off answer still shows it
    assert.ok(n >= 3, `${tool} is split`);
    assert.match(first.slice(0, 200), /Read them all before you do anything else/);
    let all = '';
    for (let i = 1; i <= n; i++) {
      const p = (await get(tool, { ...input, part: i })).text;
      assert.ok(p.length < max + 500, `${tool} part ${i} fits`);
      assert.equal(new RegExp(`Now read part ${i + 1} with ${tool}, .*part ${i + 1}\\.`).test(p), i < n, `${tool} part ${i} says where to read on`);
      all += `${p.split('\n').filter((l) => l.startsWith('- rule')).join('\n')}\n`;
    }
    assert.equal(all.trimEnd(), long, `${tool} leaves nothing out`);
    for (const part of [0, n + 1]) assert.equal((await get(tool, { ...input, part })).isError, true);
  }
  db.close();
});

test('a long plan comes to the planner in parts it can read, the areas the round worked in in full', async () => {
  assert.deepEqual(planParts('aaa\nbbb\nccc', 7), ['aaa\nbbb', 'ccc']);
  assert.deepEqual(planParts('x'.repeat(10), 4), ['x'.repeat(10)], 'a line longer than a part stays whole');
  const db = demo();
  // a big plan elsewhere: 400 leads in another area
  S.upsertArea(db, { id: 'other-branch', title: 'Another branch' });
  for (let i = 0; i < 400; i++) S.upsertLead(db, 'other-branch', { id: `other-${i}`, title: `Another person's record number ${i}, a long title to fill the plan`, where: 'Somewhere far away with a long description', people: ['I1'] });
  S.upsertLead(db, 'example-branch', { id: 'names-it', title: 'When did Anna move?', why: 'The books of the Demo parish archive say who moved.', state: 'waiting', priority: 3, people: ['I1'] });
  const r = await O.startRound(db, { max: 1 });
  for (const x of r.tasks) await callTool(db, 'finish_task', { task_id: x.id, summary: 'Found the baptism.' });

  const first = (await callTool(db, 'plan_round', { round_id: r.round })).text;
  const n = Number(first.match(/Part 1 of (\d+)\./)?.[1]);
  assert.ok(n >= 2, 'the material is split');
  assert.ok(first.length <= PLAN_PART_CHARS + 2000, 'each part fits');
  assert.match(first, new RegExp(`after reading all of the material \\(${n} parts\\)`));
  let all = first;
  for (let i = 2; i <= n; i++) {
    const p = (await callTool(db, 'plan_round', { round_id: r.round, part: i })).text;
    assert.ok(p.length <= PLAN_PART_CHARS + 2000);
    assert.match(p, new RegExp(`part ${i} of ${n}`));
    all += p;
  }
  assert.equal((await callTool(db, 'plan_round', { round_id: r.round, part: n + 1 })).isError, true);
  const worked = r.tasks[0].lead;
  for (const id of [worked, 'other-0', 'other-399']) assert.ok(all.includes(`"id":"${id}"`), id);
  assert.match(all, /"area":"example-branch"[^\n]*"workedIn":true/, 'the area worked in is marked');
  assert.match(all, new RegExp(`"id":"${worked}"[^\\n]*"where":"Demo parish archive`), 'and its leads are in full');
  assert.doesNotMatch(all, /"where":null/);
  assert.match(all, /"id":"names-it"[^\n]*"archives":\["Demo parish archive"\]/, 'a lead whose reason names its archive says so');
  assert.doesNotMatch(all, /"id":"other-\d+"[^\n]*"where"/, 'other areas give id, title and state');
  db.close();
});

test("the planner's reason for a lead that keeps its state is kept on the lead, for the next task", async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  for (const x of r.tasks) await callTool(db, 'finish_task', { task_id: x.id, summary: 'Nothing yet.' });
  const lead = S.getLead(db, 'anna-death');
  assert.equal(lead.state, 'ready');
  const out = (await callTool(db, 'propose_plan', { round_id: r.round, leadStates: [
    { lead: 'anna-death', state: 'ready', why: 'Entries 13 to 19 of the 1880 burials are still unread.' },
    { lead: 'anna-death', state: 'ready', why: '' },
  ] })).text;
  assert.match(out, /0 proposal\(s\)/);
  assert.match(out, /Noted on 1 lead\(s\) that keep their state: anna-death/);
  assert.match(out, /lead anna-death: state ready already/, 'without a reason it is set aside as before');
  const kept = S.getLead(db, 'anna-death');
  assert.equal(kept.state, 'ready');
  assert.equal(kept.plannerNote, 'Entries 13 to 19 of the 1880 burials are still unread.');
  assert.equal(kept.plannerRound, r.round);
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'lead-state').length, 0, 'nothing waits for the owner');
  // the next task on the lead reads it
  const brief = O.writeBrief(db, { taskId: 99, lead: kept, group: 'anna-death-x' });
  assert.match(brief, new RegExp(`Learnt so far \\(the planner, after round ${r.round}\\): Entries 13 to 19`));
  db.close();
});

test('the planner does not ask a question again, answered or not', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  for (const x of r.tasks) await callTool(db, 'finish_task', { task_id: x.id, summary: 'Nothing yet.' });
  const ask = (q) => callTool(db, 'propose_plan', { round_id: r.round, questions: [{ question: q, only: 'decides' }] });
  assert.match((await ask('Will you keep the archive subscription after the trial ends in January?')).text, /1 proposal\(s\)/);
  const q = S.listProposals(db, 'open').find((p) => p.kind === 'question');
  O.decide(db, q.id, true, { by: 'admin', note: 'Yes.' });
  const out = (await ask('Will you keep the archive subscription after the trial ends in January?')).text;
  assert.match(out, /0 proposal\(s\)/);
  assert.match(out, /asked before/);
  // set aside with the real reason, so that it can be put right
  const bare = await callTool(db, 'propose_plan', { round_id: r.round, questions: [{ question: 'Does the family have letters from the old country?', only: 'has' }] });
  assert.match(bare.text, /letters from the old country\?": Say in steps what they do/);
  db.close();
});

test('the planner sees the questions that wait for the owner, also those a researcher asked in this round', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  S.addProposal(db, { kind: 'question', title: 'Does anyone have the shop\'s old ledger?', payload: { question: 'Does anyone have the shop\'s old ledger?', only: 'has' } });
  const gone = S.addProposal(db, { kind: 'question', title: 'Who was Aunt Example?', payload: { question: 'Who was Aunt Example?', only: 'knows' } });
  S.decideProposal(db, gone, 'rejected', 'admin');
  await callTool(db, 'ask_owner', { task_id: id, question: 'Would you order a copy of the petition from the archive?', only: 'pays', steps: ['Write to the archive.'] });
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found a petition.' });
  const text = planBrief(db, r.round).text;
  const part = text.split('### Questions that wait for the owner already')[1].split('\n###')[0];
  assert.match(part, /"question":"Would you order a copy of the petition from the archive\?","thisRound":true/);
  assert.match(part, /old ledger\?","only":"[a-z]+"\}/);
  assert.doesNotMatch(part, /Aunt Example/);
  db.close();
});

test('what a round found about somebody in a war is suggested as a role by the planner', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  const find = async (title, description) => { const f = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title, description, kind: 'event', confidence: 'probable', quote: 'Carl, son of Bo Example and Anna', sources: [{ title: 'Record 12', url: `${base}/record/12` }] }); assert.ok(!f.isError, f.text); };
  await find('Carl hid refugees', 'Carl hid refugees in his barn during the war in 1943.');
  await find('Carl was a baker', 'He had a shop.');
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found something.' });
  const g = O.getTask(db, id).group_id, ids = Object.values(dbVfs(db).json(`research/${g}.json`).people).flatMap((p) => p.findings.map((f) => f.id));
  const part = planBrief(db, r.round).text.split('### What the round found that may tell what somebody did')[1]?.split('\n###')[0];
  assert.match(part, /- ww2: /);
  assert.ok(part.includes(`[${ids[0]}]`) && !part.includes(`[${ids[1]}]`), 'only what may tell of one');
  const role = { person_id: 'I3', event: 'ww2', role: 'helper', what: 'Hid refugees in his barn', basis: 'record', quote: 'hid refugees in his barn', finding: ids[0] };
  const waiting = () => db.raw.prepare("SELECT person_id, event, role, state FROM person_roles").all().map((x) => ({ ...x }));
  const p = applyPlan(db, r.round, { roles: [role, { ...role, quote: 'He was a hero' }] });
  assert.equal(p.roles.length, 1);
  assert.match(p.rejected.join(), /role 2 \(I3\): the quote is not in/);
  assert.deepEqual(waiting(), [{ person_id: 'I3', event: 'ww2', role: 'helper', state: 'suggested' }], 'it waits for a yes or a no');
  // a client that read the tool before an update sends it as a lead state
  const { person_id, ...rest } = role;
  db.raw.prepare('DELETE FROM person_roles').run();
  assert.equal(applyPlan(db, r.round, { leadStates: [{ lead: person_id, state: 'ready', why: `Role: ${JSON.stringify(rest)}` }] }).roles.length, 1);
  assert.match((await callTool(db, 'propose_plan', { round_id: r.round, roles: [{ ...role, event: 'ww1' }] })).text, /1 role\(s\) wait/);
  db.close();
});

test('the planner sees what the second reader of a record saw', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  for (const title of ['Baptism of Carl Example', 'His parents']) {
    const f = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title, kind: 'event', date: { iso: '1875-05-02' }, quote: 'Carl, son of Bo Example and Anna', confidence: 'probable', sources: [{ title: 'Record 12', url: `${base}/record/12` }] });
    assert.ok(!f.isError, f.text);
  }
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found the baptism.' });
  const g = O.getTask(db, id).group_id, [one, two] = Object.values(dbVfs(db).json(`research/${g}.json`).people).flatMap((p) => p.findings.map((f) => f.id));
  const add = (finding, reading, result) => db.raw.prepare("INSERT INTO research_readings (round_id, group_id, finding, person, image, status, reading, result, created_at) VALUES (?, ?, ?, 'I3', 'x.jpg', 'done', ?, ?, '2026-01-01')").run(r.round, g, finding, JSON.stringify(reading), JSON.stringify(result));
  add(one, { found: true, transcription: 'Carl Example. Estate 24/8', notes: `The year may be 1874. ${'x'.repeat(900)}` }, {});
  add(two, { found: true, notes: 'The year may be 1874.' }, { shared: 1 });
  const text = planBrief(db, r.round).text;
  assert.match(text, /"title":"Baptism of Carl Example","confidence":"[a-z]+","secondReader":\{"entry":"Carl Example\. Estate 24\/8","notes":"The year may be 1874\. x{100,500}…"\}/);
  assert.equal(text.split('The year may be 1874').length, 2, 'a reading that stands for several findings is told once');
  db.close();
});

test('the planner proposes lead states, new leads and questions; what does not fit the plan is set aside', async () => {
  const db = demo();
  db.setSetting('research.droppedTopics', 'DNA tests');
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  await callTool(db, 'finish_task', { task_id: id, summary: 'Found the baptism.', open_questions: ['Who were the godparents?'] });
  const seen = [];
  const client = apiClient(async (p) => {
    seen.push(p);
    return { usage: { input_tokens: 900, output_tokens: 120 }, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
      leadStates: [{ lead: 'carl-baptism', state: 'done', why: 'The baptism is found.' }, { lead: 'nope', state: 'done', why: 'x' }, { lead: 'anna-death', state: 'waiting', waitUntil: '2027-01-01', why: 'The archive opens new scans in January.' }],
      newLeads: [{ area: 'example-branch', title: "Carl Example's confirmation about 1889", why: 'He was baptised here, so likely confirmed here.', fills: 'story', where: 'Demo parish archive' },
        { area: 'example-branch', title: "Anna Example's death", why: 'duplicate', fills: 'story' }, { area: 'example-branch', title: 'Order DNA tests for the family', why: 'x', fills: 'story' }, { area: 'nowhere', title: 'X', why: 'x', fills: 'story' }],
      questions: [{ question: 'Does the family have Carl\'s confirmation certificate?', only: 'has', steps: ['Look among the family papers.'], why: 'Records may not survive.' }],
    }) }] };
  });
  const p = await planAfterRound(db, r.round, { client, model: null });
  assert.equal(seen.length, 1);
  // the plan comes back as structured output; a runner passes model null when none was chosen
  assert.equal(seen[0].output_config.format.type, 'json_schema');
  assert.equal(seen[0].model, 'claude-opus-5-5');
  assert.equal(seen[0].output_config.effort, 'high');
  const sent = seen[0].messages[0].content.map((b) => b.text || '').join('\n');
  assert.match(sent, /Found the baptism/);
  assert.match(sent, /Who were the godparents/);
  assert.match(sent, /anna-death/);
  // carl-baptism: the researcher proposed "done" already, so the planner's "done" is not a second one
  assert.equal(p.proposals.length, 3);
  assert.equal(p.rejected.length, 5);
  assert.ok(p.rejected.includes('lead carl-baptism: done is proposed already'));
  const open = S.listProposals(db, 'open').filter((x) => x.payload?.from === 'planner');
  assert.deepEqual(open.map((x) => x.kind).sort(), ['lead-state', 'new-lead', 'question']);
  // manual mode: nothing changes until the owner approves
  assert.equal(S.getLead(db, 'anna-death').state, 'ready');
  const wait = open.find((x) => x.payload.lead === 'anna-death');
  O.decide(db, wait.id, true, { by: 'test' });
  assert.equal(S.getLead(db, 'anna-death').state, 'waiting');
  assert.equal(S.getLead(db, 'anna-death').waitUntil, '2027-01-01');
  const nl = open.find((x) => x.kind === 'new-lead');
  O.decide(db, nl.id, true, { by: 'test' });
  const added = S.listLeads(db).find((l) => /confirmation about 1889/.test(l.title));
  assert.equal(added.where, 'Demo parish archive');
  assert.ok(db.auditLog(20).some((a) => a.action === 'research.plan'));
  await assert.rejects(planAfterRound(db, r.round, {}), /needs the Claude API/);
  // an answer that is not the plan, or a refusal, is an error (logged by the runner), not an empty plan
  const text = apiClient(async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Nothing to add.' }] }));
  await assert.rejects(planAfterRound(db, r.round, { client: text }), /without proposals/);
  const refused = apiClient(async () => ({ stop_reason: 'refusal', stop_details: { explanation: 'no' }, content: [] }));
  await assert.rejects(planAfterRound(db, r.round, { client: refused }), /declined: no/);
  db.close();
});
