// Claude Code tasks' model use, read afterwards from Claude Code's transcripts (fake ones here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { callTool } from '../core/research/tools.mjs';
import { importTranscriptUsage, readTranscript, costOf, claudeProjectDir } from '../core/research/usage.mjs';
import { tmpdir } from './helpers.mjs';

const GED = '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Anna /Example/\n1 SEX F\n1 BIRT\n2 DATE 1850\n1 DEAT\n2 DATE 1901\n0 TRLR\n';

function demo() {
  const db = openDb(path.join(tmpdir('research-usage'), 'demo.fkdb'));
  dbVfs(db).write('sources/family.ged', GED);
  S.upsertArea(db, { id: 'example-branch', kind: 'branch', title: 'The Example family', people: ['I1'] }, 0);
  S.upsertLead(db, 'example-branch', { id: 'anna-death', title: "Anna Example's death", state: 'ready', priority: 1, people: ['I1'] }, 0);
  return db;
}

const U1 = { input_tokens: 10, output_tokens: 1000, cache_creation_input_tokens: 20000, cache_read_input_tokens: 0 };
const U2 = { input_tokens: 5, output_tokens: 2000, cache_creation_input_tokens: 1000, cache_read_input_tokens: 400000 };
const line = (o) => JSON.stringify(o);
// Claude Code writes each content block of a message on its own line, every line with the message's usage
const assistant = (id, at, blocks, usage, { sidechain = true, model = 'claude-opus-5-5' } = {}) => blocks.map((b) => line({ type: 'assistant', isSidechain: sidechain, timestamp: at,
  message: { id, role: 'assistant', model, content: [b], usage } })).join('\n');

function transcripts(taskId, at) {
  const dir = tmpdir('research-usage-transcripts');
  fs.mkdirSync(path.join(dir, 'session-1', 'subagents'), { recursive: true });
  const later = new Date(Date.parse(at) + 60e3).toISOString();
  fs.writeFileSync(path.join(dir, 'session-1', 'subagents', 'agent-a.jsonl'), [
    line({ type: 'user', isSidechain: true, timestamp: at, message: { role: 'user', content: `Call get_task with task_id ${taskId}.` } }),
    assistant('m1', at, [{ type: 'text', text: 'Reading the brief.' }, { type: 'tool_use', id: 't1', name: 'mcp__familykeeper__get_task', input: { task_id: taskId } }], U1),
    // a command that calls the tools counts too
    assistant('m2', later, [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: `node fkt.mjs fetch_page '{"task_id":${taskId},"url":"https://example.org/"}'` } }], U2),
    'not json',
  ].join('\n'));
  // the session that started the agents names the task too: not counted
  fs.writeFileSync(path.join(dir, 'session-1.jsonl'), assistant('m9', at, [{ type: 'tool_use', id: 't9', name: 'mcp__familykeeper__get_task', input: { task_id: taskId } }], U2, { sidechain: false }));
  // an agent of a task that does not exist, one from long before the task, and one that did no research
  fs.writeFileSync(path.join(dir, 'session-1', 'subagents', 'agent-b.jsonl'), assistant('m3', at, [{ type: 'tool_use', id: 't3', name: 'x', input: { task_id: 999 } }], U1));
  fs.writeFileSync(path.join(dir, 'session-1', 'subagents', 'agent-c.jsonl'), assistant('m4', '2020-01-01T00:00:00.000Z', [{ type: 'tool_use', id: 't4', name: 'x', input: { task_id: taskId } }], U1));
  fs.writeFileSync(path.join(dir, 'session-1', 'subagents', 'agent-d.jsonl'), assistant('m5', at, [{ type: 'tool_use', id: 't5', name: 'Read', input: { file_path: 'x' } }], U1));
  return dir;
}

test('a Claude Code task gets its model, tokens and cost from its sub-agent transcript', async () => {
  const db = demo();
  const r = await O.startRound(db, { max: 1 });
  const id = r.tasks[0].id;
  await callTool(db, 'get_task', { task_id: id });   // the task is running from now
  const dir = transcripts(id, new Date().toISOString());

  const one = readTranscript(path.join(dir, 'session-1', 'subagents', 'agent-a.jsonl'));
  assert.equal(one.task, id);
  assert.equal(one.usage.output_tokens, 3000, 'each message once, not once per line');
  assert.equal(readTranscript(path.join(dir, 'session-1.jsonl')), null, 'the starting session is not a task');

  const dry = importTranscriptUsage(db, { dir, dryRun: true });
  assert.equal(dry.tasks.length, 1);
  assert.equal(O.getTask(db, id).cost_usd, null, 'a dry run stores nothing');
  assert.deepEqual(dry.skipped.map((s) => s.why).sort(), ['did not run while the task did', 'no such task']);

  const want = costOf(U1) + costOf(U2);
  importTranscriptUsage(db, { dir });
  importTranscriptUsage(db, { dir });   // again: the same, not twice as much
  const t = O.getTask(db, id);
  assert.equal(t.model, 'claude-opus-5-5');
  assert.ok(Math.abs(t.cost_usd - want) < 1e-9);
  assert.equal(t.usage.cache_read_input_tokens, 400000);

  assert.match((await callTool(db, 'research_status', {})).text, new RegExp(`Model use recorded in the last 24 hours: \\$${want.toFixed(2)}`));
  db.close();
});

test('the transcript folder is the project folder, every other character a dash', () => {
  assert.equal(claudeProjectDir('/home/x/my.tree', '/c'), path.join('/c', 'projects', path.resolve('/home/x/my.tree').replace(/[^a-zA-Z0-9]/g, '-')));
});
