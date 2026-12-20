// What research costs in model use. Rounds run here with the Claude API record each task's tokens as
// they go (core/research/runner-api.mjs). Rounds run by Claude Code do not: its sub-agents are billed
// to the Claude Code session, and the tools never see their tokens. importTranscriptUsage reads them
// afterwards from Claude Code's own transcripts (one JSON object per line, one file per sub-agent), so
// every task can carry its model, tokens and cost, and the daily spend covers both runners.
//
//   costOf(usage, model)                     USD at the API's list prices
//   spentSince(db, since) / spentInRound     USD recorded for tasks
//   recordTaskUsage(db, taskId, {model, usage, cost})
//   transcriptUsage(dir)                     [{ file, task, model, usage, cost, first, last }] per transcript
//   importTranscriptUsage(db, { dir, dryRun })

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MODEL = 'claude-opus-5-5';
// USD per million tokens (input, output, cache write, cache read) by model; unknown models cost as Opus
const PRICES = { 'claude-opus-5-5': [4, 20, 5, 0.2], 'claude-sonnet-5-5': [2, 10, 2.5, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.125, 0.01] };
const SEARCH = 10 / 1000;   // USD per web search, on top of the tokens
const KEYS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];

/** USD at list prices; a usage as the API gives it (server_tool_use) or as addUsage sums it. */
export function costOf(usage, model = MODEL) {
  const [i, o, w, r] = PRICES[model] || PRICES[MODEL];
  const searches = usage.web_search_requests ?? usage.server_tool_use?.web_search_requests ?? 0;
  return ((usage.input_tokens || 0) * i + (usage.output_tokens || 0) * o + (usage.cache_creation_input_tokens || 0) * w + (usage.cache_read_input_tokens || 0) * r) / 1e6 + searches * SEARCH;
}
export const addUsage = (a, u) => {
  for (const k of KEYS) a[k] = (a[k] || 0) + (u?.[k] || 0);
  const s = u?.web_search_requests ?? u?.server_tool_use?.web_search_requests ?? 0;
  if (s || a.web_search_requests) a.web_search_requests = (a.web_search_requests || 0) + s;
  return a;
};

// tasks, and the planner after a round (research_rounds.usage.planner.cost)
const PLANNER = "COALESCE(SUM(json_extract(usage, '$.planner.cost')), 0)";
export const spentSince = (db, since) => db.raw.prepare('SELECT COALESCE(SUM(cost_usd), 0) s FROM research_tasks WHERE started_at > ?').get(since).s
  + db.raw.prepare(`SELECT ${PLANNER} s FROM research_rounds WHERE started_at > ?`).get(since).s;
export const spentInRound = (db, roundId) => db.raw.prepare('SELECT COALESCE(SUM(cost_usd), 0) s FROM research_tasks WHERE round_id = ?').get(roundId).s
  + db.raw.prepare(`SELECT ${PLANNER} s FROM research_rounds WHERE id = ?`).get(roundId).s;

/** Keep what the planner used with its round, so the day's and the round's spend include it. */
export function recordPlannerUsage(db, roundId, { model, usage }) {
  const r = db.raw.prepare('SELECT usage FROM research_rounds WHERE id = ?').get(roundId);
  if (!r) return;
  let u = {};
  try { u = JSON.parse(r.usage || '{}') || {}; } catch { /* keep the rest */ }
  u.planner = { model, usage, cost: costOf(usage || {}, model) };
  db.raw.prepare('UPDATE research_rounds SET usage = ? WHERE id = ?').run(JSON.stringify(u), roundId);
}

/** The spend of the last 24 hours, and how many tasks of that time have no usage recorded. */
export function daySpend(db, now = Date.now()) {
  const since = new Date(now - 864e5).toISOString();
  const unrecorded = db.raw.prepare('SELECT COUNT(*) n FROM research_tasks WHERE started_at > ? AND cost_usd IS NULL').get(since).n;
  return { usd: spentSince(db, since), unrecorded };
}

export function recordTaskUsage(db, taskId, { model, usage, cost = null }) {
  db.raw.prepare('UPDATE research_tasks SET model = ?, usage = ?, cost_usd = ? WHERE id = ?').run(model, JSON.stringify(usage), cost ?? costOf(usage, model), taskId);
}

/** Claude Code's transcript folder for a project folder: ~/.claude/projects/<the path, every other character a dash>. */
export function claudeProjectDir(cwd = process.cwd(), home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')) {
  return path.join(home, 'projects', path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'));
}

function jsonlFiles(dir) {
  const out = [];
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) out.push(p);
    }
  };
  walk(dir);
  return out;
}

const TASK_ID = /task_id\\?"?\s*[:=]\s*(\d+)/g;

/**
 * One transcript's model use, and the research task it worked on: the task id its tool calls give most
 * often (task_id in a familykeeper tool's input, or in a command that calls the tools). Only sub-agents'
 * lines count (isSidechain): the session that starts the agents names task ids too. A transcript whose
 * tool calls name no task is no research agent's and is left out. Each API message is counted once
 * (Claude Code writes a message's blocks on separate lines, each with the message's usage).
 */
export function readTranscript(file) {
  const seen = new Set();
  const byModel = {};
  const ids = new Map();
  let first = null, last = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const m = j.message;
    if (j.type !== 'assistant' || j.isSidechain !== true || !m || m.role !== 'assistant') continue;
    if (j.timestamp) { first ??= j.timestamp; last = j.timestamp; }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type !== 'tool_use') continue;
      for (const x of JSON.stringify(b.input ?? {}).matchAll(TASK_ID)) ids.set(Number(x[1]), (ids.get(Number(x[1])) || 0) + 1);
    }
    if (!m.usage || !m.id || seen.has(m.id) || !m.model || m.model === '<synthetic>') continue;
    seen.add(m.id);
    addUsage(byModel[m.model] ||= {}, m.usage);
  }
  const task = [...ids].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const models = Object.keys(byModel);
  if (task == null || !models.length) return null;
  const usage = models.reduce((a, k) => addUsage(a, byModel[k]), {});
  const cost = models.reduce((s, k) => s + costOf(byModel[k], k), 0);
  // the model that wrote the most
  const model = models.sort((a, b) => (byModel[b].output_tokens || 0) - (byModel[a].output_tokens || 0))[0];
  return { file, task, model, models, usage, cost, first, last };
}

export const transcriptUsage = (dir) => jsonlFiles(dir).map(readTranscript).filter(Boolean);

/**
 * Record, from Claude Code's transcripts, the model use of every Claude Code task they cover. A
 * transcript counts for a task only when it ran while the task did (10 minutes either side); several
 * transcripts of one task add up. Run again, it gives the same result (it sets, never adds to, a task's
 * usage). Tasks run here with the Claude API are left alone. Returns { tasks: [...], skipped: [...] }.
 */
export function importTranscriptUsage(db, { dir = claudeProjectDir(), dryRun = false } = {}) {
  if (!fs.existsSync(dir)) throw new Error(`There is no transcript folder ${dir}.`);
  const SLACK = 10 * 60e3;
  const per = new Map(), skipped = [];
  for (const t of transcriptUsage(dir)) {
    const task = db.raw.prepare('SELECT id, runner, started_at, ended_at FROM research_tasks WHERE id = ?').get(t.task);
    const why = !task ? 'no such task'
      : task.runner === 'api' ? 'run with the Claude API, which records its own usage'
      : !task.started_at || !t.first || Date.parse(t.last) < Date.parse(task.started_at) - SLACK || (task.ended_at && Date.parse(t.first) > Date.parse(task.ended_at) + SLACK) ? 'did not run while the task did'
      : null;
    if (why) { skipped.push({ file: t.file, task: t.task, why }); continue; }
    const x = per.get(t.task) || { task: t.task, files: 0, usage: {}, cost: 0, models: new Set() };
    x.files++; addUsage(x.usage, t.usage); x.cost += t.cost; t.models.forEach((m) => x.models.add(m)); x.model ||= t.model;
    per.set(t.task, x);
  }
  const tasks = [...per.values()].sort((a, b) => a.task - b.task).map((x) => ({ ...x, models: [...x.models] }));
  if (!dryRun) for (const x of tasks) recordTaskUsage(db, x.task, { model: x.models.length > 1 ? x.models.join(', ') : x.model, usage: x.usage, cost: x.cost });
  return { dir, tasks, skipped };
}
