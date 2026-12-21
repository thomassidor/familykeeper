// Which model and effort a researcher runs with, what the API runner asks for, and what it costs.
// A stand-in for the Claude API; no model is contacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { callTool } from '../core/research/tools.mjs';
import { agentModel, policy, runFor } from '../core/research/policy.mjs';
import { runTask, requestOptions } from '../core/research/runner-api.mjs';
import { planAfterRound } from '../core/research/review.mjs';
import { costOf, spentInRound } from '../core/research/usage.mjs';
import { installAgents } from '../core/research/agents.mjs';
import { tmpdir } from './helpers.mjs';

// the sub-agents start_round requires, in a folder of their own
process.env.FAMILYKEEPER_AGENTS_DIR = tmpdir('agents');
installAgents(process.env.FAMILYKEEPER_AGENTS_DIR);

const GED = '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Anna /Example/\n1 SEX F\n1 BIRT\n2 DATE 1850\n1 DEAT\n2 DATE 1901\n0 TRLR\n';

function demo() {
  const db = openDb(path.join(tmpdir('research-models'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', people: ['I1'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'anna-death', title: "Anna Example's death", state: 'ready', priority: 1, people: ['I1'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'anna-census', title: 'Anna Example in the 1880 census', state: 'ready', priority: 2, people: ['I1'] }, 1);
  return db;
}

test('a lead can name its model and effort; start_round passes them on to each sub-agent', async () => {
  const db = demo();
  S.setLeadFields(db, 'anna-census', { model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.deepEqual(runFor(policy(db), S.getLead(db, 'anna-census')), { model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.deepEqual(runFor(policy(db), S.getLead(db, 'anna-death')), { model: 'claude-opus-5-5', effort: 'high' });
  db.setSetting('research.planLimitPercent', '80');
  const status = (await callTool(db, 'research_status', {})).text;
  assert.match(status, /Researchers run on claude-opus-5-5 at high effort/);
  assert.match(status, /plan usage limit reaches 80%/);

  const text = (await callTool(db, 'start_round', {})).text;
  assert.match(text, /Anna Example's death\n\nAgent: familykeeper-researcher\. Model: opus\. Effort: high\./);
  assert.match(text, /1880 census\n\nAgent: familykeeper-researcher\. Model: sonnet\. Effort: medium\./);
  assert.match(text, /never general-purpose/);
  assert.match(text, /familykeeper research usage/);
  assert.match(text, /one more sub-agent as subagent_type "familykeeper-planner" \(model: opus, effort: high\) with the prompt "Call the familykeeper tool plan_round with round_id \d+/);
  assert.match(text, /at 80% or more, start no new round/);
  const tasks = O.roundTasks(db, O.runningRound(db).id);
  assert.deepEqual(tasks.map((t) => t.model), ['claude-opus-5-5', 'claude-sonnet-5-5']);

  // clearing a lead's own setting brings back the settings'
  S.setLeadFields(db, 'anna-census', { model: null, effort: null });
  assert.equal(S.getLead(db, 'anna-census').model, undefined);
  db.close();
});

test('Claude Code names models by family', () => {
  assert.deepEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-mythos-5-2', 'something'].map(agentModel),
    ['opus', 'sonnet', 'haiku', 'fable', 'fable', 'opus']);
});

test('the API runner asks for effort, a task budget, context clearing and a fallback where the model has one', () => {
  const o = requestOptions('claude-opus-5-5', 'high', 300000);
  assert.deepEqual(o.output_config, { effort: 'high', task_budget: { type: 'tokens', total: 300000 } });
  assert.equal(o.fallbacks, 'default');
  assert.deepEqual(o.betas.sort(), ['context-management-2025-06-27', 'server-side-fallback-2026-07-01', 'task-budgets-2026-03-13']);
  const edit = o.context_management.edits[0];
  assert.equal(edit.type, 'clear_tool_uses_20250919');
  assert.ok(edit.clear_at_least.value >= 20000, 'clears in large steps: each clearing costs a cache write');
  const h = requestOptions('claude-haiku-5-5', 'low', 0);
  assert.equal(h.fallbacks, undefined, 'Claude Haiku has no server-side fallback');
  assert.deepEqual(h.betas, ['context-management-2025-06-27']);
  assert.deepEqual(h.output_config, { effort: 'low' });
  assert.equal(requestOptions('claude-opus-5-5', 'high', 10000).output_config.task_budget, undefined, 'below the API minimum of 20000: none');
});

test("the API runner runs a lead on its own model and effort; a fallback model's answers cost at its prices, searches at theirs", async () => {
  const db = demo();
  S.setLeadFields(db, 'anna-death', { model: 'claude-sonnet-5-5', effort: 'medium' });
  const r = await O.startRound(db, { max: 1, runner: 'api' });
  const id = r.tasks[0].id;
  const seen = [];
  const usage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 50000, server_tool_use: { web_search_requests: 3 } };
  const steps = [
    { model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: 'u1', name: 'search_tree', input: { query: 'Example' } }], context_management: { applied_edits: [{ type: 'clear_tool_uses_20250919', cleared_input_tokens: 40000 }] } },
    { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'u2', name: 'finish_task', input: { summary: 'Nothing new.' } }] },   // the fallback answered
  ];
  const client = { beta: { messages: { create: async (p) => {
    seen.push(JSON.parse(JSON.stringify(p)));
    const s = steps.shift();
    return { ...s, usage, stop_reason: 'tool_use' };
  } } } };
  const t = await runTask(db, id, { client });
  assert.equal(t.status, 'done');
  assert.equal(seen[0].model, 'claude-sonnet-5-5');
  assert.equal(seen[0].output_config.effort, 'medium');
  assert.ok(seen[0].context_management);
  assert.ok(Math.abs(t.cost_usd - (costOf(usage, 'claude-sonnet-5-5') + costOf(usage, 'claude-opus-5-5'))) < 1e-9);
  assert.ok(costOf(usage, 'claude-sonnet-5-5') - costOf({ ...usage, server_tool_use: {} }, 'claude-sonnet-5-5') > 0.0299, '$10 per 1000 searches');
  assert.equal(t.usage.web_search_requests, 6);
  assert.equal(t.usage.cleared_input_tokens, 40000);

  // the planner's cost goes with its round
  const before = spentInRound(db, r.round);
  const planner = { beta: { messages: { create: async () => ({ model: 'claude-opus-5-5', stop_reason: 'tool_use', usage: { input_tokens: 10000, output_tokens: 1000 },
    content: [{ type: 'tool_use', id: 'p1', name: 'propose', input: {} }] }) } } };
  await planAfterRound(db, r.round, { client: planner });
  assert.ok(Math.abs(spentInRound(db, r.round) - before - costOf({ input_tokens: 10000, output_tokens: 1000 }, 'claude-opus-5-5')) < 1e-9);
  db.close();
});
