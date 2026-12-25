// The findings told on the start page (core/research/tell.mjs): who may write them, which are taken, and that the
// planner's sentence ends up on the finding in the tree. The made-up demo family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { treeJson } from '../core/materialize.mjs';
import { saveTold, tellBrief, TELL_MAX } from '../core/research/tell.mjs';
import { applyPlan, planBrief, PLAN_FIELDS } from '../core/research/review.mjs';
import { callTool } from '../core/research/tools.mjs';
import { toldFacts } from '../site/js/facts.js';
import { tmpdir } from './helpers.mjs';

const demo = async () => { const db = openDb(path.join(tmpdir('tell'), 'demo.fkdb')); await loadDemo(db); return db; };
const told = (db) => toldFacts(JSON.parse(treeJson(db).json)).map((f) => [f.finding, f.text]);
const MILL = 'István Varga bought his own mill in May 1889.';

test('a sentence is kept on its finding, and only on one that may be told', async () => {
  const db = await demo(), before = told(db).length;
  const r = saveTold(db, [{ finding: 'demo-varga-1', text: `  ${MILL}\n` }, { finding: 'demo-hartwell-3', text: 'He had a brother.' },
    { finding: 'nope', text: 'Nothing.' }, { finding: 'demo-varga-3', text: '' }, { finding: 'demo-varga-3', text: 'x'.repeat(TELL_MAX + 1) }], { by: 'test' });
  assert.deepEqual(r.told, ['demo-varga-1']);
  assert.equal(r.rejected.length, 4, r.rejected.join('; '));
  assert.match(r.rejected[0], /only possible/);
  assert.ok(told(db).some(([id, text]) => id === 'demo-varga-1' && text === MILL));
  assert.equal(told(db).length, before + 1);
  assert.deepEqual(saveTold(db, [{ finding: 'demo-varga-1', text: '' }], { by: 'test' }), { told: [], removed: ['demo-varga-1'], rejected: [] });
  assert.equal(told(db).length, before);
  assert.doesNotMatch(tellBrief(db).text, /demo-varga-1"/, 'not asked about again');
  const many = saveTold(db, ['demo-varga-1', 'demo-varga-2', 'demo-varga-3', 'demo-crossings-3'].map((finding) => ({ finding, text: 'Made up.' })), { by: 'test' });
  assert.equal(many.told.length, 3, 'a few after a round');
});

test('the planner gives them after a round, also when its tool does not know the field', async () => {
  const db = await demo();
  assert.match(PLAN_FIELDS, /facts \(finding, text\)/);
  db.raw.prepare("INSERT INTO research_rounds (id, started_at, status, report_md) VALUES (1, '2026-01-01', 'done', 'x')").run();
  assert.match(planBrief(db, 1, { tool: 'propose_plan' }).system, /interesting or surprising[\s\S]*It is optional[\s\S]*Did you know/, 'told of it after every round');
  const p = applyPlan(db, null, { leadStates: [{ lead: 'demo-varga-1', state: 'ready', why: `Fact: ${JSON.stringify({ text: MILL })}` }] }, { tidy: true });
  assert.deepEqual([p.told, p.rejected], [['demo-varga-1'], []]);
  assert.ok(told(db).some(([, text]) => text === MILL));
});

test('going through the older findings: those not told yet, and an answer without a round', async () => {
  const db = await demo(), b = tellBrief(db);
  assert.ok(b.n > 0);
  assert.match(b.text, /"finding":"demo-varga-1"/);
  assert.doesNotMatch(b.text, /demo-hartwell-3|demo-crossings-1"/, 'neither a possible one nor one that is told');
  const material = (await callTool(db, 'plan_round', { facts: true })).text;
  assert.match(material, /What is worth telling[\s\S]*demo-varga-1/);
  assert.equal((await callTool(db, 'plan_round', { facts: 'true', part: '1' })).text, material, 'a client that read the tool before an update sends a new field as text');
  assert.match((await callTool(db, 'plan_round', { facts: 'false' })).text, /round/i);
  const r = await callTool(db, 'propose_plan', { facts: [{ finding: 'demo-varga-1', text: MILL }, { finding: 'nope', text: 'x' }] });
  assert.match(r.text, /^1 fact\(s\) for the start page\.\nSet aside: fact of nope/);
  assert.doesNotMatch(tellBrief(db).text, /demo-varga-1/);
  assert.match((await callTool(db, 'propose_plan', {})).text, /round_id/);
});
