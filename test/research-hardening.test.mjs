// The research rules that do not rest on the agents keeping them: restricted sub-agents, decisions an
// agent made waiting for the owner, the second reading, task outcomes, the cap on new leads, stuck
// tasks, and the limiter's edges. A made-up family and a fake archive on 127.0.0.1; nothing else is contacted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { applyChanges } from '../core/imports.mjs';
import { treeJson } from '../core/materialize.mjs';
import * as S from '../core/research/store.mjs';
import { undoCrossCheck } from '../core/research/crosscheck.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { fetchForTask, ToolError, resultMismatch, fetchOnce } from '../core/research/fetcher.mjs';
import { callTool } from '../core/research/tools.mjs';
import { queueReadings, compareReading, subjectOf, recompareReadings, verifyFindings, isScan } from '../core/research/review.mjs';
import { certaintyOf } from '../core/research/queue.mjs';
import { AGENTS, installAgents, agentProblems, cliActor, isAgentActor } from '../core/research/agents.mjs';
import { policy, personBlocked, earliestBirth, latestBirth } from '../core/research/policy.mjs';
import { similarText } from '../core/text.mjs';
import { tmpdir } from './helpers.mjs';

const AGENT_DIR = tmpdir('agents');
installAgents(AGENT_DIR);
process.env.FAMILYKEEPER_AGENTS_DIR = AGENT_DIR;

// Eva (the root) is the daughter of Carl, son of Bo and Anna; Dora is Anna's sister (a side line);
// Finn, born 1950, has a child Gus with no dates
const GED = `0 HEAD
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Anna /Example/
1 SEX F
1 BIRT
2 DATE 1850
1 DEAT
2 DATE 1901
1 FAMS @F1@
1 FAMC @F0@
0 @I2@ INDI
1 NAME Bo /Example/
1 SEX M
1 BIRT
2 DATE 1848
1 DEAT
2 DATE 1910
1 FAMS @F1@
0 @I3@ INDI
1 NAME Carl /Example/
1 SEX M
1 BIRT
2 DATE 1875
1 DEAT
2 DATE 1940
1 FAMC @F1@
1 FAMS @F2@
0 @I4@ INDI
1 NAME Eva /Example/
1 SEX F
1 BIRT
2 DATE 1905
1 DEAT
2 DATE 1980
1 FAMC @F2@
0 @I5@ INDI
1 NAME Dora /Sister/
1 SEX F
1 BIRT
2 DATE 1852
1 DEAT
2 DATE 1920
1 FAMC @F0@
0 @I6@ INDI
1 NAME Finn /Later/
1 SEX M
1 BIRT
2 DATE 1950
1 FAMS @F3@
0 @I7@ INDI
1 NAME Gus /Later/
1 SEX M
1 DEAT Y
1 FAMC @F3@
0 @I8@ INDI
1 NAME Hal /Old/
1 SEX M
1 FAMS @F4@
0 @I9@ INDI
1 NAME Ida /Old/
1 SEX F
1 BIRT
2 DATE 1801
1 DEAT
2 DATE 1870
1 FAMC @F4@
0 @F0@ FAM
1 CHIL @I1@
1 CHIL @I5@
0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I1@
1 CHIL @I3@
0 @F2@ FAM
1 HUSB @I3@
1 CHIL @I4@
0 @F3@ FAM
1 HUSB @I6@
1 CHIL @I7@
0 @F4@ FAM
1 HUSB @I8@
1 CHIL @I9@
0 TRLR
`;

let server, base, alt, png;
const hits = [];
before(async () => {
  png = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 230, g: 220, b: 200 } } }).png().toBuffer();
  server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/record/12') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<main><h1>Baptisms 1875</h1><p>No. 12: Carl, son of Bo Example and Anna, baptised 2 May 1875.</p></main>'); }
    if (req.url === '/scan/12.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }
    if (req.url === '/unlabelled/12') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(png); }
    if (req.url.startsWith('/private')) { res.writeHead(403, { 'Content-Type': 'text/html' }); return res.end('<p>Forbidden</p>'); }
    if (req.url === '/moved') { res.writeHead(302, { Location: `${alt}/record/12` }); return res.end(); }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alt = `http://localhost:${server.address().port}`;
});
after(() => server.close());

function demo({ root = 'I4' } = {}) {
  const db = openDb(path.join(tmpdir('research-hard'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  if (root) db.setSetting('tree.rootPerson', root);
  db.setSetting('research.allowPrivateHosts', '1');
  S.upsertSource(db, { id: 'demo-archive', name: 'Demo parish archive', url: `${base}/`, domains: ['127.0.0.1'], policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 200 } });
  S.upsertSource(db, { id: 'other-archive', name: 'Other archive', url: `${alt}/`, domains: ['localhost'], policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 200 } });
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', people: ['I1', 'I3', 'I5'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'dora-death', title: "Dora Sister's death", state: 'ready', priority: 2, where: 'Demo parish archive (127.0.0.1)', people: ['I5'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'carl-baptism', title: "Carl Example's baptism", state: 'ready', priority: 2, where: 'Demo parish archive (127.0.0.1)', people: ['I3'] }, 1);
  return db;
}

// ---------- the sub-agents ----------

test('research sub-agents have only their own tools; start_round refuses without them', async () => {
  for (const [name, a] of Object.entries(AGENTS)) {
    for (const bad of ['Bash', 'WebFetch', 'Write', 'Edit', 'mcp__claude-in-chrome__javascript_tool', 'mcp__claude-in-chrome__read_network_requests', 'mcp__familykeeper__start_round']) {
      assert.ok(!a.tools.includes(bad), `${name} must not have ${bad}`);
    }
  }
  assert.ok(AGENTS['familykeeper-researcher'].tools.includes('mcp__familykeeper__fetch_page'));
  assert.ok(!AGENTS['familykeeper-researcher'].tools.some((t) => t.startsWith('mcp__claude-in-chrome__')));
  assert.ok(AGENTS['familykeeper-researcher-browser'].tools.includes('mcp__familykeeper__browser_visit'));
  assert.deepEqual(AGENTS['familykeeper-reader'].tools, ['mcp__familykeeper__get_reading', 'mcp__familykeeper__record_reading']);
  const text = fs.readFileSync(path.join(AGENT_DIR, 'familykeeper-researcher.md'), 'utf8');
  assert.match(text, /^---\nname: familykeeper-researcher\ndescription: .+\ntools: mcp__familykeeper__get_task, /);
  assert.deepEqual(agentProblems(AGENT_DIR), []);

  const db = demo();
  const empty = tmpdir('no-agents');
  const r = await callTool(db, 'start_round', {}, { agentsDir: empty });
  assert.ok(r.isError);
  assert.match(r.text, /familykeeper-researcher is not installed.*familykeeper research agents/s);
  assert.equal(O.runningRound(db), null, 'no round was started');
  fs.writeFileSync(path.join(empty, 'familykeeper-researcher.md'), 'old');
  assert.match(agentProblems(empty).join(), /familykeeper-researcher is out of date/);
  const ok = await callTool(db, 'start_round', {}, { agentsDir: AGENT_DIR });
  assert.match(ok.text, /subagent_type "familykeeper-researcher"/);
  db.close();
});

// ---------- who decided ----------

test('a command Claude Code runs is recorded as an agent; its tree fixes wait for the owner to confirm', async () => {
  assert.equal(cliActor(null, {}), 'cli');
  assert.equal(cliActor('Thomas', {}), 'cli:Thomas');
  assert.equal(cliActor(null, { CLAUDECODE: '1' }), 'agent:claude-code');
  assert.equal(cliActor('Thomas', { CLAUDECODE: '1' }), 'agent:claude-code (for Thomas)');
  for (const by of ['agent:claude-code', 'agent:claude-code (for Thomas)', 'cli:claude', 'autonomous']) assert.ok(isAgentActor(by), by);
  for (const by of ['cli', 'cli:Thomas', 'user:1', 'admin']) assert.ok(!isAgentActor(by), by);

  const db = demo();
  const a = S.addProposal(db, { kind: 'tree-fix', title: 'Carl: differs from the tree', payload: { person: 'I3', finding: 'x-f1' } });
  const b = S.addProposal(db, { kind: 'tree-fix', title: 'Anna: differs', payload: { person: 'I1', finding: 'x-f2' } });
  const c = S.addProposal(db, { kind: 'lead-state', title: 'Lead: mark done', payload: { lead: 'carl-baptism', state: 'done' } });
  O.decide(db, a, true, { by: 'agent:claude-code (for Thomas)', apply: false });
  O.decide(db, b, false, { by: 'cli:Thomas' });
  O.decide(db, c, true, { by: 'agent:claude-code' });
  assert.deepEqual(O.unconfirmed(db).map((p) => p.id), [a], 'only what an agent decided about the tree');
  assert.throws(() => O.confirmDecision(db, a, { by: 'agent:claude-code' }), /Only the owner confirms/);
  assert.throws(() => O.confirmDecision(db, b, { by: 'cli:Thomas' }), /needs no confirmation/);
  O.confirmDecision(db, a, { by: 'cli:Thomas' });
  assert.deepEqual(O.unconfirmed(db), []);
  assert.equal(S.getProposal(db, a).payload.confirmed.by, 'cli:Thomas');
  assert.ok(db.raw.prepare("SELECT 1 FROM audit_log WHERE action = 'research.proposal.confirm'").get());
  db.close();
});

// ---------- the second reading ----------

test('a reader compares its own reading of the image with the finding; a different reading goes to the owner', async () => {
  const carl = { name: { given: 'Carl', surname: 'Example' } };
  const f = { date: { iso: '1875-05-02' }, place: 'Bækby' };
  assert.deepEqual(compareReading(f, carl, { found: true, name: 'Carolus Exampel', date: { iso: '1875-05-02' }, place: 'Baekby sogn' }), { agree: true, differs: [], unreadable: false, compared: ['date', 'name', 'place'] });
  assert.match(compareReading(f, carl, { found: true, name: 'Carl Example', date: { iso: '1876' } }).differs.join(), /the year \(1876 on the image, 1875/);
  assert.match(compareReading(f, carl, { found: true, name: 'Carl Example', date: { iso: '1875-06-02' } }).differs.join(), /the date/);
  assert.match(compareReading(f, carl, { found: true, name: 'Maria Testdatter', date: { iso: '1875' } }).differs.join(), /the name/);
  assert.match(compareReading(f, carl, { found: true, name: 'Carl', place: 'Vester Hold' }).differs.join(), /the place/);
  assert.equal(compareReading(f, carl, { found: false }).unreadable, true);

  const db = demo();
  const r = await O.startRound(db, { max: 2 });
  const id = r.tasks.find((t) => t.lead === 'carl-baptism').id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1875-baptism-carl.jpg', view: 'none' });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { raw: '2 May 1875', iso: '1875-05-02' }, place: 'Bækby', confidence: 'confirmed', images: ['1875-baptism-carl.jpg'], sources: [{ title: 'Parish book', url: `${base}/record/12` }] });
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found the baptism.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });

  const v = await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR });
  assert.match(v.text, /1 finding\(s\) keep a record image for a second reading/);
  assert.match(v.text, /subagent_type "familykeeper-reader"/);
  const [reading] = queueReadings(db, { round: r.round });
  assert.equal(queueReadings(db, { round: r.round }).length, 1, 'each finding is read once');

  const job = await callTool(db, 'get_reading', { reading_id: reading.id });
  assert.ok(job.image?.data, 'the reader sees the image');
  assert.match(job.text, /Carl Example/);
  assert.doesNotMatch(job.text, /1875|Bækby|May/, 'but not what the finding says');

  const done = await callTool(db, 'record_reading', { reading_id: reading.id, found: true, name: 'Carl Example', date: { raw: '2 June 1876', iso: '1876-06-02' }, place: 'Bækby' });
  assert.ok(done.stop);
  const check = S.listProposals(db, 'open').find((p) => p.kind === 'check-finding' && p.payload.secondReading === reading.id);
  assert.ok(check);
  assert.match(check.title, /a second reading of its image differs in the year/);
  const again = await callTool(db, 'record_reading', { reading_id: reading.id, found: true, name: 'x' });
  assert.ok(again.isError, 'a reading is answered once');
  db.close();
});

test("a finding about a relative is read as that relative's entry, against any date the entry gives", async () => {
  const father = { name: { full: 'Wilbur Example', given: 'Wilbur', surname: 'Example' } };
  const son = { kind: 'relative', date: { iso: '1875-05-02' }, place: 'Bækby church', relative: { name: 'Carlo Junior Example', relation: 'son', birth: '1875-04-20, Bækby parish' } };
  assert.equal(subjectOf(son, father).name.full, 'Carlo Junior Example');
  assert.equal(subjectOf({ kind: 'event' }, father), father);
  const tree = { people: { I9: { name: { full: 'Hanna Testdatter', given: 'Hanna', surname: 'Testdatter' } } } };
  assert.equal(subjectOf({ kind: 'relative', relative: { name: 'H. Testdatter', inTreeId: 'I9' } }, father, tree).name.full, 'Hanna Testdatter');
  // the entry's birth date is the relative's birth in the finding: they agree
  const junior = subjectOf(son, father);
  assert.deepEqual(compareReading(son, junior, { found: true, name: 'Carlo Junior', date: { iso: '1875-04-20' }, place: 'Bækby' }).differs, []);
  // a baptism finding and an entry read as the birth, with the baptism among its other dates
  const bapt = { kind: 'event', date: { iso: '1850-09-08' }, place: 'Bækby' };
  const hanna = tree.people.I9;
  assert.deepEqual(compareReading(bapt, hanna, { found: true, name: 'Hanna', date: { iso: '1850-07-13' }, otherDates: [{ what: 'baptism', iso: '1850-09-08' }], place: 'Bækby Kirke' }).differs, []);
  assert.match(compareReading(bapt, hanna, { found: true, name: 'Hanna', date: { iso: '1850-07-13' } }).differs.join(), /the date/, 'one date that is not the finding\'s still differs');
  // where they lived counts for the place too
  assert.deepEqual(compareReading({ date: { iso: '1880' }, place: 'Vester Mark' }, father, { found: true, name: 'Vilbur Exampel', date: { iso: '1880-12-14' }, place: 'Bækby', residence: 'Vester Mrk.' }).differs, []);

  // the reader is asked for the son's entry, not the father's
  const db = demo();
  const r = await O.startRound(db, { max: 2 });
  const id = r.tasks.find((t) => t.lead === 'carl-baptism').id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1875-baptism-son.jpg', view: 'none' });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I1', title: 'A son baptised 1875', kind: 'relative', relative: { name: 'Peter Sonny Example', relation: 'son', birth: '1875-04-20' }, date: { raw: '2 May 1875', iso: '1875-05-02' }, place: 'Bækby', confidence: 'confirmed', images: ['1875-baptism-son.jpg'], sources: [{ title: 'Parish book', url: `${base}/record/12` }] });
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found the son.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });
  await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR });
  const [reading] = queueReadings(db, { round: r.round });
  const job = await callTool(db, 'get_reading', { reading_id: reading.id });
  assert.match(job.text, /entry about \*\*Peter Sonny Example\*\*/);
  assert.match(job.text, /otherDates/);
  const done = await callTool(db, 'record_reading', { reading_id: reading.id, found: true, name: 'Peter Sonny', date: { raw: '20 April 1875', iso: '1875-04-20' }, otherDates: [{ what: 'baptism', iso: '1875-05-02' }], place: 'Bækby' });
  assert.ok(done.stop);
  assert.ok(!S.listProposals(db, 'open').some((p) => p.kind === 'check-finding' && p.payload.secondReading === reading.id), 'it agrees, so nothing goes to the owner');
  db.close();
});

test("a relative's own dates are not compared with the dates of the entry that names them", () => {
  // a son's confirmation names his father, who died before it
  const reading = { found: true, name: 'Kristoffer Povlsen', event: 'confirmation', otherDates: [{ what: 'birth', iso: '1806-05-03' }], relatives: [{ name: 'Povl Iversen', relation: 'father' }] };
  const check = (relative, r = reading, more = {}) => { const f = { kind: 'relative', relative, ...more }; return compareReading(f, subjectOf(f, {}), r); };
  assert.deepEqual(check({ name: 'Povl Iversen', death: 'before 1821' }), { agree: true, differs: [], unreadable: false, compared: ['name'] });
  assert.deepEqual(check({ name: 'Povl Iversen', birth: { iso: '1770' } }).differs, []);
  // the finding's own date still counts, and so do the relative's in an entry of their own
  assert.match(check({ name: 'Povl Iversen' }, reading, { date: { iso: '1811' } }).differs.join(), /the year/);
  const burial = { found: true, name: 'Povl Iversen', event: 'burial', date: { iso: '1819' }, relatives: [{ name: 'Ane', relation: 'wife' }] };
  assert.match(check({ name: 'Povl Iversen', death: { iso: '1815' } }, burial).differs.join(), /the year/);
  assert.deepEqual(check({ name: 'Povl Iversen', death: { iso: '1819' } }, burial).compared, ['date', 'name']);
  // before a year is no year
  assert.deepEqual(check({ name: 'Povl Iversen', death: { raw: 'before 1821', iso: '1821' } }, burial).differs, []);
});

test("a finding that rests on somebody else's entry is read as that entry", async () => {
  const eva = { name: { full: 'Eva Example', given: 'Eva', surname: 'Example' } };
  const tree = { people: { I9: { name: { full: 'Hanna Testdatter', given: 'Hanna', surname: 'Testdatter' } } } };
  // a relative named in parts, and an entry that goes before everyone
  assert.equal(subjectOf({ kind: 'relative', relative: { given: 'Olaf', surname: 'Testman' } }, eva).name.full, 'Olaf Testman');
  assert.equal(subjectOf({ kind: 'relative', relative: {} }, eva), eva);
  assert.equal(subjectOf({ kind: 'relative', entry: 'Petra Sampel', relative: { name: 'Hanna', inTreeId: 'I9' } }, eva, tree).name.full, 'Petra Sampel');
  assert.equal(subjectOf({ kind: 'fact', entry: 'Petra Sampel' }, eva).name.full, 'Petra Sampel');

  const reading = { found: true, name: 'Petra', date: { iso: '1812-02-09' }, relatives: [{ name: 'Inger, daughter of Olaf Testman', relation: 'mother' }] };
  const rel = { kind: 'relative', date: { iso: '1812-02-09' }, relative: { given: 'Olaf', surname: 'Testman' } };
  // without entry, an entry that names the relative (or the person of a fact) is enough
  assert.deepEqual(compareReading(rel, subjectOf(rel, eva), reading).differs, []);
  assert.deepEqual(compareReading({ ...rel, kind: 'fact' }, subjectOf(rel, eva), reading).differs, []);
  // but not for an event, which must be their own, nor when nobody there has the name
  assert.match(compareReading({ ...rel, kind: 'event' }, subjectOf(rel, eva), reading).differs.join(), /the name/);
  assert.match(compareReading(rel, subjectOf(rel, eva), { ...reading, relatives: [{ name: 'Inger Sampel' }] }).differs.join(), /the name/);
  // with entry, it must be that entry: another one that names them as well does not do
  const own = { ...rel, entry: 'Petra Sampel' };
  assert.deepEqual(compareReading(own, subjectOf(own, eva), reading).differs, []);
  assert.match(compareReading(own, subjectOf(own, eva), { ...reading, name: 'Ulla' }).differs.join(), /the name/);
  assert.match(compareReading(own, subjectOf(own, eva), { ...reading, date: { iso: '1814-02-09' } }).differs.join(), /the year/);

  // the whole way: the researcher names the entry, and the reader is asked for it, not told what the finding is about
  const db = demo();
  const r = await O.startRound(db, { max: 2 });
  const task = r.tasks.find((t) => t.lead === 'carl-baptism');
  const id = task.id;
  const brief = await callTool(db, 'get_task', { task_id: id });
  assert.match(brief.text, /entry \(whose entry the first image shows, or the page when there is no image/);
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1812-baptism.jpg', view: 'none' });
  const finding = { task_id: id, person_id: 'I1', title: 'Her grandfather was Olaf Testman', kind: 'relative', date: { iso: '1812-02-09' }, confidence: 'probable', images: ['1812-baptism.jpg'], sources: [{ title: 'Parish book', url: `${base}/record/12` }] };
  const vague = await callTool(db, 'record_finding', { ...finding, relative: { relation: 'grandfather' } });
  assert.match(vague.text, /a second reader will be asked for the entry of Anna Example/);
  const fid = vague.text.match(/Recorded (\S+)\./)[1];
  const fixed = await callTool(db, 'record_finding', { ...finding, relative: { given: 'Olaf', surname: 'Testman', relation: 'grandfather' }, entry: 'Petra Sampel', replaces: fid });
  assert.equal(fixed.text, `Corrected ${fid}.`);
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found him.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });
  const stored = dbVfs(db).json(`research/${fid.replace(/-f\d+$/, '')}.json`).people.I1.findings[0];
  assert.equal(stored.relative.name, 'Olaf Testman');
  assert.equal(stored.entry, 'Petra Sampel');
  await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR });
  const [open] = queueReadings(db, { round: r.round });
  const job = await callTool(db, 'get_reading', { reading_id: open.id });
  assert.match(job.text, /entry about \*\*Petra Sampel\*\*/);
  assert.doesNotMatch(job.text, /Testman|Anna/);
  assert.ok((await callTool(db, 'record_reading', { reading_id: open.id, ...reading })).stop);
  // the made-up page lacks the year, so a page check was open; the reading on it agrees
  const check = S.listProposals(db).find((p) => p.kind === 'check-finding' && p.payload.secondReading === open.id);
  assert.deepEqual([check.payload.readingAgrees, check.payload.differs, check.payload.missing], [true, [], ['year']]);
  db.close();
});

test('a second reader who is shown a portrait raises no doubt about the finding', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: 'portrait.jpg', view: 'none' });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I1', title: 'A portrait of her', kind: 'fact', confidence: 'probable', images: ['portrait.jpg'], sources: [{ title: 'Local archive', url: `${base}/record/12` }] });
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found it.' });
  await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR });
  const [open] = queueReadings(db, { round: r.round });
  assert.match((await callTool(db, 'get_reading', { reading_id: open.id })).text, /- picture: true when/);
  const checks = () => S.listProposals(db).filter((p) => p.kind === 'check-finding').map((p) => [p.title, p.payload.secondReading]);
  const before = checks();
  // as text: from a session that read the tools before the field was there
  assert.ok((await callTool(db, 'record_reading', { reading_id: open.id, found: false, picture: 'true' })).stop);
  assert.deepEqual(checks(), before);
  const result = JSON.parse(db.raw.prepare('SELECT result FROM research_readings WHERE id = ?').get(open.id).result);
  assert.deepEqual([result.picture, result.differs], [true, []]);
  assert.deepEqual(certaintyOf({ confidence: 'probable' }, {}, result).checks.filter((c) => c.code.startsWith('reading')), []);
  assert.equal(certaintyOf({ confidence: 'probable' }, {}, compareReading({}, {}, { found: false })).checks.some((c) => c.code === 'reading-missing'), true);
  db.close();
});

test('a finding that cites a scan is left to its second reading, and an earlier flag for it is taken back', async () => {
  assert.equal(isScan('image/jpeg', ''), true);
  assert.equal(isScan('application/octet-stream', png), true, 'told by its first bytes');
  assert.equal(isScan('text/html', '<p>Baptisms</p>'), false);
  const db = demo();
  const r = await O.startRound(db, { max: 2 });
  const id = r.tasks.find((t) => t.lead === 'carl-baptism').id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'fetch_image', { task_id: id, url: `${base}/unlabelled/12`, name: '1875-baptism-carl.jpg', view: 'none' });
  const scan = [{ title: 'Parish book, the scan', url: `${base}/unlabelled/12` }];
  const finding = (title, more) => callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title, kind: 'event', eventType: 'baptism', date: { raw: '2 May 1875', iso: '1875-05-02' }, place: 'Bækby', quote: 'Words that are only on the scan and nowhere on the page', confidence: 'confirmed', images: ['1875-baptism-carl.jpg'], sources: scan, ...more });
  await finding('On the scan');
  await finding('On the scan, with a page', { sources: [{ title: 'Parish book', url: `${base}/record/12` }, ...scan] });
  await finding('On the scan, no image kept', { images: [] });
  await finding('Only a page', { sources: [{ title: 'Parish book', url: `${base}/record/12` }] });
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found the baptism.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });

  const text = (await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR })).text;
  assert.match(text, /4 finding\(s\) checked against their pages, 0 backed up, 3 on scans, 1 to check/);
  assert.match(text, /On the scan, no image kept\): cites a scan and keeps no image of it/);
  const checks = () => S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding');
  assert.deepEqual(checks().map((p) => p.payload.title), ['Only a page']);

  // flags an earlier version made: taken back, except where a second reading differs
  const { scans } = await verifyFindings(db, { round: r.round });
  const old = (f, more = {}) => S.addProposal(db, { kind: 'check-finding', title: `Check "${f.title}"`, payload: { ...f, missing: ['quote'], ...more } });
  const a = old(scans[0], { secondReading: 1, readingAgrees: true }), b = old(scans[1], { secondReading: 2, readingAgrees: false });
  const again = await verifyFindings(db, { round: r.round });
  assert.equal(again.withdrawn, 1);
  assert.equal(S.getProposal(db, a).state, 'withdrawn');
  assert.equal(S.getProposal(db, b).state, 'open', 'a reading that differs stays with the owner');
  assert.deepEqual(O.unconfirmed(db), [], 'nothing for the owner to confirm');
  db.close();
});

test('a scan noted while its archive rests is fetched after the round and read a second time', async () => {
  const db = demo();
  db.setSetting('research.browser', '1');
  S.upsertSource(db, { id: 'owner-site', name: 'Sign-in site', url: 'https://owner.example/', domains: ['owner.example'], access: 'owner', policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 200 } });
  S.upsertSource(db, { ...S.getSource(db, 'other-archive'), policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 3600, dailyCap: 200 } });
  // an earlier round used the archive a moment ago, so it is on its pause
  const earlier = await O.startRound(db, { max: 1 });
  await fetchForTask(db, { taskId: earlier.tasks[0].id, url: `${alt}/record/12` });
  O.stopTask(db, earlier.tasks[0].id); O.closeRound(db, earlier.round);
  const r = await O.startRound(db, { max: 2 });
  const id = r.tasks.find((t) => t.lead === 'carl-baptism').id;
  assert.match((await callTool(db, 'get_task', { task_id: id })).text, /What you see in the browser is not kept/);

  const page = 'https://owner.example/book/12', scan = `${alt}/scan/12.png`;
  await callTool(db, 'browser_visit', { task_id: id, url: page });
  const asked = () => hits.filter((u) => u === '/scan/12.png').length, before = asked();
  const image = () => callTool(db, 'fetch_image', { task_id: id, url: scan, name: '1875-baptism-carl.png', crop: { left: 0, top: 0.4, width: 0.9, height: 0.2 } });
  const noted = await image();
  assert.ok(!noted.isError);
  assert.match(noted.text, /rests until .*noted as 1875-baptism-carl\.png/);
  await image();   // asked again: noted once
  assert.equal(asked(), before, 'the archive was not asked during its pause');
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM research_staging WHERE task_id = ? AND kind = 'image'").get(id).n, 1);
  // an image refused for another reason is still an error, and is not noted
  assert.ok((await callTool(db, 'fetch_image', { task_id: id, url: 'https://owner.example/scan.png', name: 'x.png' })).isError);

  const finding = (title, images) => callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title, kind: 'event', eventType: 'baptism', date: { raw: '2 May 1875', iso: '1875-05-02' }, place: 'Bækby', confidence: 'confirmed', images, sources: [{ title: 'Parish book', url: page }] });
  assert.doesNotMatch((await finding('With its scan', ['1875-baptism-carl.png'])).text, /WARNING/);
  await finding('Without a scan', []);
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found the baptism.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });
  const group = r.tasks.find((t) => t.id === id).group;
  const stored = () => dbVfs(db).json(`research/${group}.json`).people.I3.findings[0];
  assert.deepEqual([stored().images.length, stored().pendingImages.length], [0, 1]);

  // still resting: the check does not ask for the scan either, and says what is left
  const first = (await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR })).text;
  assert.match(first, /0 not reachable, 2 behind the owner's sign-in/);
  assert.match(first, /1875-baptism-carl\.png \(.*-f1\): its scan is not fetched yet.*rests/);
  assert.match(first, /again: true after \d{4}-/);
  assert.match(first, /Without a scan\): read only in the owner's browser and keeps no scan, so nothing has checked it/);
  assert.doesNotMatch(first, /familykeeper-reader|With its scan\)/);
  assert.equal(asked(), before);

  // the pause is over
  db.raw.prepare("UPDATE source_requests SET at = ? WHERE source_id = 'other-archive'").run(new Date(Date.now() - 2 * 3600e3).toISOString());
  const second = (await callTool(db, 'verify_round', { again: true }, { agentsDir: AGENT_DIR })).text;
  assert.match(second, /1 scan\(s\) noted during the round were fetched now/);
  assert.match(second, /1 finding\(s\) keep a record image for a second reading/);
  assert.equal(asked(), before + 1);
  const row = db.raw.prepare('SELECT task_id, status FROM source_requests WHERE url = ?').get(scan);
  assert.deepEqual([row.task_id, row.status], [id, 200], "it counts as the task's request");
  assert.equal(stored().pendingImages, undefined);
  assert.deepEqual([stored().images[0].width, stored().images[0].height], [400, 300], 'the whole image, not the crop');
  assert.ok(dbVfs(db).exists(`research/${stored().images[0].file}`));

  // the reader sees it, with where to look, and can look closer
  const [reading] = queueReadings(db, { round: r.round });
  const job = await callTool(db, 'get_reading', { reading_id: reading.id });
  assert.match(job.text, /near left 0, top 0\.4, width 0\.9, height 0\.2/);
  assert.doesNotMatch(job.text, /1875|Bækby|May/);
  const close = await callTool(db, 'get_reading', { reading_id: reading.id, crop: { left: 0.5, top: 0.5, width: 0.5, height: 0.5 } });
  const { width, height } = await sharp(Buffer.from(close.image.data, 'base64')).metadata();
  assert.deepEqual([width, height], [200, 150]);
  assert.ok((await callTool(db, 'get_reading', { reading_id: reading.id, crop: { left: 0.5 } })).isError);

  // nothing is fetched twice
  assert.doesNotMatch((await callTool(db, 'verify_round', { again: true }, { agentsDir: AGENT_DIR })).text, /noted during the round/);
  assert.equal(asked(), before + 1);
  db.close();
});

test('a noted scan is fetched in the same task when its pause ends, and one that cannot be fetched stays noted', async () => {
  const db = demo();
  const rest = (sec) => S.upsertSource(db, { ...S.getSource(db, 'demo-archive'), policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: sec, dailyCap: 200 } });
  const earlier = await O.startRound(db, { max: 1 });
  await fetchForTask(db, { taskId: earlier.tasks[0].id, url: `${base}/record/12` });
  O.stopTask(db, earlier.tasks[0].id); O.closeRound(db, earlier.round);
  const r = await O.startRound(db, { max: 2 });
  const id = r.tasks.find((t) => t.lead === 'carl-baptism').id;
  rest(3600);
  const image = (name, url) => callTool(db, 'fetch_image', { task_id: id, url: `${base}${url}`, name, view: 'none' });
  assert.match((await image('a.png', '/scan/12.png')).text, /noted as a\.png/);
  assert.match((await image('b.png', '/record/12')).text, /noted as b\.png/);
  rest(0);
  assert.match((await image('a.png', '/scan/12.png')).text, /Kept as a\.png/);
  assert.ok((await image('a.png', '/scan/12.png')).isError, 'kept already');
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', date: { iso: '1875-05-02' }, confidence: 'confirmed', images: ['a.png', 'b.png'], sources: [{ url: `${base}/record/12` }] });
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });
  const v = await verifyFindings(db, { round: r.round });
  assert.deepEqual([v.ok, v.scansSaved, v.scansWaiting.map((x) => [x.name, x.why])], [1, 0, [['b.png', 'its address did not return an image']]]);
  const f = dbVfs(db).json(`research/${r.tasks.find((t) => t.id === id).group}.json`).people.I3.findings[0];
  assert.deepEqual([f.images.length, f.pendingImages.length], [1, 1]);
  db.close();
});

test('a scan noted when a daily limit was used up is fetched and read a second time after a later round', async () => {
  const db = demo();
  const archive = (policy) => S.upsertSource(db, { ...S.getSource(db, 'other-archive'), policy: { minIntervalSec: 0.1, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 3600, dailyCap: 200, ...policy } });
  const finish = async (r, but = null) => { for (const t of r.tasks) if (t.id !== but) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' }); };
  const verify = async (round) => (await callTool(db, 'verify_round', { round_id: round, again: true }, { agentsDir: AGENT_DIR })).text;
  archive({ dailyCap: 1 });
  const one = await O.startRound(db, { max: 2 });
  const { id, group } = one.tasks.find((t) => t.lead === 'carl-baptism');
  await callTool(db, 'fetch_page', { task_id: id, url: `${alt}/record/12` });   // the one request of the day
  const page = await callTool(db, 'fetch_page', { task_id: id, url: `${alt}/record/13` });
  assert.ok(page.isError && page.stop);
  assert.match(page.text, /can still be noted with fetch_image/);
  const image = (name, url) => callTool(db, 'fetch_image', { task_id: id, url: `${alt}${url}`, name });
  const noted = await image('carl.png', '/scan/12.png');
  assert.ok(!noted.isError && !noted.stop);
  assert.match(noted.text, /requests for the day are used up until \d{4}-.*noted as carl\.png/);
  await image('wrong.png', '/record/12');   // an address that gives no image
  for (const name of ['carl.png', 'wrong.png']) {
    await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: `Baptised 1875, ${name}`, kind: 'event', eventType: 'baptism', date: { iso: '1875-05-02' }, confidence: 'confirmed', images: [name], sources: [{ url: `${alt}/record/12` }] });
  }
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found.' });
  await finish(one, id);
  const findings = () => dbVfs(db).json(`research/${group}.json`).people.I3.findings;
  assert.match(await verify(one.round), /carl\.png \(.*-f1\): its scan is not fetched yet.*daily limit/);

  // hours later, a round that used the same archive itself: its check fetches what was left, as its own requests
  db.raw.prepare('UPDATE source_requests SET at = ?').run(new Date(Date.now() - 5 * 3600e3).toISOString());
  archive({ dailyCap: 200, cooldownSec: 0 });
  S.upsertLead(db, 'example-branch', { id: 'elsewhere', title: 'Somewhere else', state: 'ready', priority: 1, where: 'a library', people: ['I2'] }, 3);
  const two = await O.startRound(db, { max: 1 });
  await callTool(db, 'fetch_page', { task_id: two.tasks[0].id, url: `${alt}/record/14` });
  await finish(two);
  archive({ dailyCap: 200, cooldownSec: 3600 });
  const text = await verify(two.round);
  assert.match(text, /noted in earlier rounds were fetched now for 1 finding/);
  assert.match(text, /1 scan\(s\) noted in earlier rounds are not fetched yet/);
  assert.match(text, /1 finding\(s\) keep a record image for a second reading/);
  assert.equal(findings()[0].pendingImages, undefined);
  assert.equal(findings()[0].images[0].tries, undefined);
  assert.equal(db.raw.prepare("SELECT task_id t FROM source_requests WHERE url LIKE '%/scan/12.png'").get().t, two.tasks[0].id, 'it counts as the later round\'s request');
  const [reading] = queueReadings(db, { round: two.round });
  assert.deepEqual([reading.finding, reading.earlier], [`${group}-f1`, true]);

  // one whose address gives no image is left alone after a few checks, and said once
  assert.equal(findings()[1].pendingImages[0].tries, 1);
  assert.match(await verify(two.round), /1 scan\(s\) noted in earlier rounds are not fetched yet/);
  assert.match(await verify(two.round), /wrong\.png .*could not be fetched 3 times/);
  const asked = hits.length;
  assert.doesNotMatch(await verify(two.round), /wrong\.png/);
  assert.equal(hits.slice(asked).filter((u) => u === '/record/12').length, 0);
  db.close();
});

test("a viewer's address is a scan, and is not opened to look for text", async () => {
  const db = demo();
  dbVfs(db).write('research/demo-scan.json', JSON.stringify({ people: { I3: { findings: [{ id: 'demo-scan-f1', title: 'Baptised 1875', kind: 'event', date: { iso: '1875-05-02' }, quote: 'Carl', images: [], sources: [{ url: 'https://arkivalieronline.rigsarkivet.dk/da/billedviser?bsid=1#1,2' }] }] } } }));
  const v = await verifyFindings(db, { group: 'demo-scan', fetchImpl: () => assert.fail('the viewer was opened') });
  assert.deepEqual([v.checked, v.scans.length, v.flagged.length, v.unreachable.length], [1, 1, 0, 0]);
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM source_requests').get().n, 0);
  db.close();
});

test("a page check gets the second reading of the finding's image, and a round's readings can be compared again", async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 2 });
  const id = r.tasks.find((t) => t.lead === 'carl-baptism').id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await callTool(db, 'fetch_image', { task_id: id, url: `${base}/scan/12.png`, name: '1875-baptism-carl.jpg', view: 'none' });
  // a quote the page does not show: the page check flags it
  await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'Baptised 1875', kind: 'event', eventType: 'baptism', date: { raw: '2 May 1875', iso: '1875-05-02' }, place: 'Bækby', quote: 'Words that are only on the scan and nowhere on the page', confidence: 'confirmed', images: ['1875-baptism-carl.jpg'], sources: [{ title: 'Parish book', url: `${base}/record/12` }] });
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found the baptism.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });
  await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR });
  const checks = () => S.listProposals(db, 'open').filter((p) => p.kind === 'check-finding');
  assert.equal(checks().length, 1);
  assert.match(checks()[0].title, /the page it cites does not show/);

  const [reading] = queueReadings(db, { round: r.round });
  await callTool(db, 'record_reading', { reading_id: reading.id, found: true, name: 'Carl Example', date: { raw: '2 May 1875', iso: '1875-05-02' }, place: 'Bækby' });
  assert.equal(checks().length, 0, 'it was the last reading of the round and agrees: the cross-check answers the page check');
  const all = S.listProposals(db).filter((p) => p.kind === 'check-finding');
  assert.equal(all.length, 1, 'the reading went on the check that was open, not a new one');
  const c = all[0];
  assert.match(c.title, /the page it cites does not show .*; a second reading of its image agrees$/);
  assert.equal(c.payload.readingAgrees, true);
  assert.equal(c.payload.secondReading, reading.id);
  assert.deepEqual([c.state, c.payload.crosscheck.rule], ['withdrawn', 'reading-agrees']);
  undoCrossCheck(db, c.id, { by: 'admin' });

  // compared again (say after the comparison changed): the check says the new result, once
  db.raw.prepare('UPDATE research_readings SET result = ? WHERE id = ?').run(JSON.stringify({ agree: false, differs: ['the year'], unreadable: false }), reading.id);
  const again = recompareReadings(db, r.round);
  assert.deepEqual(again.map((x) => [x.id, x.before, x.agree]), [[reading.id, false, true]]);
  assert.match(checks()[0].title, /does not show [^;]*; a second reading of its image agrees$/, 'the reading is not added to the title twice');

  // a check that only a reading opened goes when verify_round again: true finds that it agrees after all
  S.decideProposal(db, checks()[0].id, 'withdrawn', 'admin', 'to start over');
  const p = S.addProposal(db, { kind: 'check-finding', title: 'Check "Baptised 1875": a second reading of its image differs in the year', payload: { group: 'x', finding: again[0].finding, person: 'I3', differs: ['the year'], readingAgrees: false, secondReading: reading.id } });
  await callTool(db, 'verify_round', { round_id: r.round }, { agentsDir: AGENT_DIR });
  assert.ok(checks().some((x) => x.id === (p.id ?? p)), 'not when the round is only looked at');
  await callTool(db, 'verify_round', { round_id: r.round, again: true }, { agentsDir: AGENT_DIR });
  assert.ok(!checks().some((x) => x.payload.secondReading && !x.payload.missing), 'the reading agrees now');
  db.close();
});

// ---------- tasks and leads ----------

test("a task's outcome sets what it proposes for its lead; its questions become at most a few new leads, none like a lead", async () => {
  const db = demo();
  db.setSetting('research.newLeadsPerTask', '2');
  const r = await O.startRound(db, { max: 2 });
  const [a, b] = r.tasks.map((t) => t.id);
  for (const id of [a, b]) await fetchForTask(db, { taskId: id, url: `${base}/record/12` });
  const qs = ["Find Dora Sister's death record", 'Search the 1880 census for Dora', 'Look for Dora in the emigration lists', 'Who were her godparents in the baptism?'];
  await callTool(db, 'finish_task', { task_id: a, outcome: 'partial', summary: 'Some of it.', open_questions: qs });
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'lead-state').length, 0, 'partly answered: the lead stays ready, nothing to decide');
  assert.ok(db.raw.prepare("SELECT 1 FROM research_events WHERE text LIKE '%partly answered%stays ready%'").get());
  const leads = S.listProposals(db, 'open').filter((p) => p.kind === 'new-lead').map((p) => p.payload.title);
  assert.ok(!leads.some((t) => /death record/.test(t)), 'like the lead "Dora Sister\'s death": not proposed');
  assert.equal(leads.length, 2, 'at most research.newLeadsPerTask');
  assert.ok(db.raw.prepare("SELECT 1 FROM research_events WHERE text LIKE '%kept in%for the planner%'").get());
  assert.equal(dbVfs(db).json(`research/${r.tasks[0].group}.json`).outcome, 'partial');

  await callTool(db, 'finish_task', { task_id: b, outcome: 'blocked', summary: 'Needs a sign-in.' });
  assert.equal(S.listProposals(db, 'open').filter((p) => p.kind === 'lead-state').find((p) => p.from_task === b).payload.state, 'needs-human');
  assert.ok(similarText("Find Anna's baptism in Hillside 1850", 'Anna baptism Hillside parish 1850'));
  assert.ok(!similarText('Who were the godparents?', 'Find his confirmation in 1889'));
  db.close();
});

test('a retried finish_task records its open questions once', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  db.raw.prepare("UPDATE research_tasks SET status = 'failed' WHERE id = ?").run(id);   // as after results that did not pass the checks
  db.raw.prepare("UPDATE research_tasks SET status = 'running' WHERE id = ?").run(id);
  O.staging(db, id);
  db.raw.prepare('INSERT INTO research_staging (task_id, kind, payload, created_at) VALUES (?, ?, ?, ?)').run(id, 'note', JSON.stringify({ kind: 'open_question', text: 'Try the 1880 census.' }), new Date().toISOString());
  O.finishTask(db, id, { summary: 'x', openQuestions: ['Try the 1880 census.', 'Try the burial book.'] });
  assert.equal(O.staging(db, id).filter((s) => s.kind === 'note').length, 2);
  db.close();
});

test("a task whose agent stopped calling tools is ended, and its round closes", async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 2 });
  const [a, b] = r.tasks.map((t) => t.id);
  await callTool(db, 'get_task', { task_id: a });
  assert.ok(O.getTask(db, a).last_tool_at, 'every tool call shows the agent at work');
  assert.deepEqual(O.reapStale(db), [], 'nothing is stale yet');
  const later = Date.now() + 91 * 60e3;
  assert.deepEqual(O.reapStale(db, { now: later }), [a, b]);
  assert.equal(O.runningRound(db), null, 'the round closed');
  assert.match(O.getTask(db, a).error, /no tool call for \d+ min/);
  db.close();
});

test('leads about the direct line go before side lines of the same priority', () => {
  const db = demo();
  assert.deepEqual(O.selectLeads(db).take.map((x) => x.lead.id), ['carl-baptism', 'dora-death']);
  const tree = JSON.parse(treeJson(db).json);
  assert.deepEqual([...O.directLine(tree)].sort(), ['I1', 'I2', 'I3', 'I4']);
  db.close();
  const flat = demo({ root: null });
  assert.equal(O.selectLeads(flat).take.length, 2);
  flat.close();
});

// ---------- living people ----------

test('someone who had a child or married long enough ago is not living, whatever the import said', () => {
  const p = (id, more = {}) => ({ id, name: { full: id }, isDeceased: false, probablyLiving: true, events: [], ...more });
  const y = (year, qualifier) => ({ date: { year, ...(qualifier ? { qualifier } : {}) } });
  const fam = (husband, wife, children, events = []) => ({ husband, wife, children, events });
  const tree = { people: { ma: p('ma'), kid: p('kid', { birth: y(1906) }), gran: p('gran'), son: p('son'), young: p('young'), baby: p('baby', { birth: y(1950) }), bride: p('bride'), after: p('after'), late: p('late', { birth: y(1906, 'after') }), loop: p('loop') },
    families: { a: fam('dad', 'ma', ['kid']), b: fam('gran', null, ['son']), c: fam('son', null, ['kid']), d: fam('young', null, ['baby']), e: fam(null, 'bride', [], [{ type: 'marriage', ...y(1920) }, { type: 'divorce', ...y(1890) }]), f: fam('after', null, ['late']), g: fam('loop', null, ['loop']) } };
  assert.deepEqual(['ma', 'gran', 'young', 'bride', 'after', 'loop'].map((id) => latestBirth(tree, id)), [1893, 1880, 1937, 1907, null, null]);
  const pol = { exceptions: [], livingCutoffYear: 1926 };
  assert.deepEqual(['ma', 'gran', 'young', 'bride', 'after'].map((id) => Boolean(personBlocked(pol, tree.people[id], tree))), [false, false, true, false, true]);
  assert.ok(personBlocked(pol, tree.people.ma), 'without the tree, as before');
  // dates that contradict each other decide nothing
  tree.families.h = fam('old', null, ['ma']); tree.people.old = p('old', { birth: y(1890) });
  assert.ok(personBlocked(pol, tree.people.ma, tree));
});

test('a person without a birth year is judged by their relatives', () => {
  const db = demo();
  const tree = JSON.parse(treeJson(db).json);
  const pol = policy(db);
  const gus = { ...tree.people.I7, isDeceased: false, death: null, probablyLiving: false };
  assert.equal(earliestBirth(tree, 'I7'), 1963, "a child of someone born 1950: born 1963 or later");
  assert.equal(personBlocked(pol, gus), null, 'without the tree, as before');
  assert.match(personBlocked(pol, gus, tree), /may be living \(no birth year, but by their relatives born 1963 or later/);
  const hal = { ...tree.people.I8, probablyLiving: false };
  assert.equal(personBlocked(pol, hal, tree), null, 'the father of someone born 1801 is no living person');
  db.close();
});

test('a finding that names a relative who may be living is marked private', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  const out = await callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title: 'A grandchild', kind: 'relative', relative: { name: 'Someone Example', relation: 'grandchild', birth: '1990' }, confidence: 'possible', sources: [{ title: 'Page', url: `${base}/record/12` }] });
  assert.match(out.text, /marked privateDetails/);
  assert.equal(O.staging(db, id).find((s) => s.kind === 'finding').payload.finding.privateDetails, true);
  db.close();
});

// ---------- the limiter's edges ----------

test('a single 403 refuses that page only; a second within the hour blocks the source', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await assert.rejects(fetchForTask(db, { taskId: id, url: `${base}/private/1` }), (e) => e instanceof ToolError && !e.stop && /not blocked/.test(e.message));
  assert.equal(S.getSource(db, 'demo-archive').state, 'ok');
  assert.notEqual(O.getTask(db, id).status, 'stopped');
  await assert.rejects(fetchForTask(db, { taskId: id, url: `${base}/private/2` }), (e) => !e.stop && e.blocked && /refused/.test(e.message));
  assert.equal(S.getSource(db, 'demo-archive').state, 'blocked');
  db.close();
});

test('a request that waits long for its turn answers in time, and the same call again gets it', async () => {
  const db = demo();
  const id = (await O.startRound(db, { max: 1 })).tasks[0].id;
  let asked = 0, go;
  const slow = new Promise((r) => { go = r; });
  const fetchImpl = async (...a) => { asked++; await slow; return fetch(...a); };
  const page = { task_id: id, url: `${base}/record/12` };
  const first = await callTool(db, 'fetch_page', page, { fetchImpl, answerMs: 50 });
  assert.ok(!first.isError);
  assert.match(first.text, /Not here yet[^]*Call fetch_page again with exactly the same input/);
  assert.match((await callTool(db, 'fetch_page', { url: page.url, task_id: id }, { fetchImpl, answerMs: 50 })).text, /Not here yet/);
  go();
  assert.match((await callTool(db, 'fetch_page', page, { fetchImpl })).text, /Carl, son of Bo Example/);
  assert.equal(asked, 1, 'the archive was asked once');
  // a refusal that came late is told too, and a new call is a new request
  const no = { task_id: id, url: `${base}/nothing` };
  const late = async (...a) => { await new Promise((r) => setTimeout(r, 150)); return fetch(...a); };
  assert.match((await callTool(db, 'fetch_page', no, { fetchImpl: late, answerMs: 10 })).text, /Not here yet/);
  assert.match((await callTool(db, 'fetch_page', no, { fetchImpl: late })).text, /404/);
});

test('a request that fails on a connection the server already closed is sent once more, nothing else is', async () => {
  const fail = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });
  const stub = (...outcomes) => { const calls = []; return { calls, fn: async (url, init) => { calls.push(init); const o = outcomes.shift(); if (o instanceof Error) throw o; return o; } }; };
  let s = stub(fail('ECONNRESET'), 'answer');
  assert.equal(await fetchOnce(s.fn, 'http://x/', () => ({ n: 1 })), 'answer');
  assert.equal(s.calls.length, 2);
  assert.notEqual(s.calls[0], s.calls[1], 'each try gets its own options (and so its own timeout)');
  s = stub(fail('UND_ERR_SOCKET'), fail('ECONNRESET'));
  await assert.rejects(fetchOnce(s.fn, 'http://x/', () => ({})), /fetch failed/);
  assert.equal(s.calls.length, 2, 'only once more');
  for (const e of [fail('ENOTFOUND'), fail('ECONNREFUSED'), Object.assign(new Error('timed out'), { name: 'TimeoutError', cause: { code: 'ECONNRESET' } })]) {
    s = stub(e, 'answer');
    await assert.rejects(fetchOnce(s.fn, 'http://x/', () => ({})));
    assert.equal(s.calls.length, 1, `${e.cause?.code} is not repeated`);
  }
});

test("a redirect to another source counts against that source's limits", async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  const page = await fetchForTask(db, { taskId: id, url: `${base}/moved` });
  assert.equal(page.status, 200);
  assert.equal(page.source.id, 'other-archive');
  const rows = db.raw.prepare('SELECT source_id, kind FROM source_requests WHERE task_id = ? ORDER BY id').all(id);
  assert.deepEqual(rows.map((x) => `${x.source_id} ${x.kind}`), ['demo-archive page', 'other-archive page-redirect']);
  db.close();
});

test('a search answer that does not show what was searched counts as made-up data', () => {
  const rc = { params: ['search_lastname'], unless: '"recordsTotal"\\s*:\\s*0\\b' };
  const url = 'https://archive.example/api?search_lastname=Łuczak&rid=1';
  assert.deepEqual(resultMismatch(rc, url, '{"recordsTotal":2,"data":[["Luczak","Jan"]]}'), []);
  assert.deepEqual(resultMismatch(rc, url, '{"recordsTotal":2,"data":[["Nowak","Jan"]]}'), ['Łuczak']);
  assert.deepEqual(resultMismatch(rc, url, '{"recordsTotal":0,"data":[]}'), [], 'a real "nothing found"');
  assert.deepEqual(resultMismatch(rc, url, '<form><input name="search_lastname" value="Łuczak"></form><a href="?search_lastname=Łuczak&p=2">2</a><td>Nowak</td>'), ['Łuczak'], 'the echoed search does not count');
  assert.deepEqual(resultMismatch(null, url, 'anything'), []);
});

test('other people\'s trees are secondary sources; pack limits that differ from the registry are listed', () => {
  const db = demo();
  const mh = S.KNOWN_SOURCES.find((k) => k.id === 'myheritage');
  assert.ok(S.isSecondary(mh, 'https://www.myheritage.com/research/collection-1/myheritage-family-trees?itemId=1'));
  assert.ok(!S.isSecondary(mh, 'https://www.myheritage.com/research/collection-10152/1880-united-states-federal-census'));
  assert.ok(!S.isSecondary(S.getSource(db, 'demo-archive'), `${base}/record/12`));
  const pack = S.KNOWN_SOURCES.find((k) => k.policy?.maxParallelTasks);
  S.upsertSource(db, { ...pack, policy: { ...pack.policy, maxParallelTasks: pack.policy.maxParallelTasks + 1 } });
  const d = S.packDrift(db).find((x) => x.source === pack.id);
  assert.deepEqual([d.field, d.registry, d.pack], ['tasks at once', pack.policy.maxParallelTasks + 1, pack.policy.maxParallelTasks]);
  db.close();
});

test('an archive added from its address gets the notes of its pack', () => {
  assert.equal(S.KNOWN_SOURCES.find((k) => k.domains.includes('kbharkiv.dk')).id, 'kbharkiv');
  assert.match(S.howtoText('kbharkiv'), /fetch_image https:\/\/api\.kbharkiv\.dk\/file\/legacy\//);
  // the id an address gets by itself, so that a site used before its pack knew it has the notes too
  assert.equal(S.KNOWN_SOURCES.find((k) => k.domains.includes('polona.pl')).id, 'polona-pl');
  assert.match(S.howtoText('polona-pl'), /manifest\.json/);
});

test('a finding without an image keeps the lines it was read from, and one that cites a scan gets it after the round', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 2 }), id = r.tasks.find((t) => t.lead === 'carl-baptism').id, group = r.tasks.find((t) => t.id === id).group;
  const record = (title, url, more = {}) => callTool(db, 'record_finding', { task_id: id, person_id: 'I3', title, kind: 'event', eventType: 'baptism', date: { iso: '1875-05-02' }, confidence: 'probable', sources: [{ title: 'Parish book', url, excerpt: { lines: ['made up'] } }], ...more });
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/record/12` });
  await record('Read as text', `${base}/record/12`, { quote: 'No. 12: Carl, son of Bo Example' });
  await callTool(db, 'fetch_page', { task_id: id, url: `${base}/scan/12.png` });
  await record('Cites a scan it did not keep', `${base}/scan/12.png`);
  await callTool(db, 'finish_task', { task_id: id, outcome: 'answered', summary: 'Found the baptism.' });
  for (const t of r.tasks.filter((x) => x.id !== id)) await callTool(db, 'finish_task', { task_id: t.id, outcome: 'not-found', summary: 'Nothing.' });
  const found = () => dbVfs(db).json(`research/${group}.json`).people.I3.findings;
  const { lines, hit } = found()[0].sources[0].excerpt;
  assert.match(lines[hit[0]], /No\. 12: Carl, son of Bo Example/);
  assert.equal(found()[1].sources[0].excerpt, undefined, 'what the researcher says it showed is not taken');
  // a copy that is not there yet is taken when the check opens the page
  const doc = dbVfs(db).json(`research/${group}.json`);
  delete doc.people.I3.findings[0].sources[0].excerpt;
  applyChanges(db, [{ path: `research/${group}.json`, bytes: JSON.stringify(doc) }], { actor: 'cli' });
  const said = (await callTool(db, 'verify_round', {}, { agentsDir: AGENT_DIR })).text;
  assert.match(said, /1 scan\(s\) noted during the round were fetched now/);
  assert.match(said, /1 finding\(s\) keep a record image for a second reading/);
  assert.match(found()[0].sources[0].excerpt.lines.join(), /Carl, son of Bo/);
  assert.deepEqual([found()[1].images[0].width, found()[1].images[0].height], [400, 300]);
  db.close();
});
