// What Admin → Research runs loads (server/research.mjs, core/research/orchestrator.mjs): it does not read the logs again
// for every lead and archive, so it stays quick as they grow; and the round that runs has a small answer of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { StatementSync } from 'node:sqlite';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { overview, roundNow, usualUse } from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const T = '2026-01-02T10:00:00.000Z';
function task(db, group, asked, { status = 'done', round = null } = {}) {
  const id = Number(db.raw.prepare('INSERT INTO research_tasks (round_id, lead_id, group_id, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)').run(round, 'l0', group, status, T, status === 'done' ? T : null).lastInsertRowid);
  for (const [source, n] of Object.entries(asked)) for (let i = 0; i < n; i++) db.raw.prepare('INSERT INTO source_requests (source_id, task_id, kind, url, at) VALUES (?, ?, ?, ?, ?)').run(source, id, 'page', `https://${source}.example/${i}`, T);
  return id;
}
function setUp(name, leads) {
  const file = path.join(tmpdir(name), 'a.fkdb'), db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  for (const id of ['north', 'south', 'west']) S.upsertSource(db, { id, name: `Archive ${id}`, url: `https://${id}.example/`, domains: [`${id}.example`] });
  S.upsertArea(db, { id: 'a', title: 'An area' });
  for (let i = 0; i < leads; i++) S.upsertLead(db, 'a', { id: `l${i}`, title: `Lead ${i}`, state: 'ready', priority: 2, from: `g${i}` });
  return { file, db };
}
/** How often `make` runs a query that reads one of the logs. */
function logReads(make) {
  const was = {}; let n = 0;
  for (const k of ['all', 'get']) { was[k] = StatementSync.prototype[k]; StatementSync.prototype[k] = function (...a) { if (/source_requests r JOIN|PARTITION BY task_id|FROM audit_log/.test(this.sourceSQL)) n++; return was[k].apply(this, a); }; }
  try { make(); } finally { Object.assign(StatementSync.prototype, was); }
  return n;
}

// on a Node that does not tell whether a transaction runs (before 22.16) nothing is kept (core/change-stamp.mjs)
const KEEPS = (() => { const db = openDb(path.join(tmpdir('overview-keeps'), 'a.fkdb')), r = db.raw.isTransaction === false; db.close(); return r; })();

test('the logs are read as often for forty leads as for two', { skip: !KEEPS && 'nothing is kept on this Node' }, () => {
  const [few, many] = [2, 40].map((n) => {
    const { db } = setUp(`overview-${n}`, n);
    for (let i = 0; i < n; i++) task(db, `g${i}`, { north: 3, south: 1 });
    overview(db);
    db.setSetting('site.title', 'Changed');   // nothing kept from before
    const reads = logReads(() => overview(db));
    db.close();
    return reads;
  });
  assert.equal(many, few);
  assert.ok(few > 0, 'they were counted');
});

test('the archives of a lead are those its research asked most, also after more was asked', () => {
  const { db } = setUp('overview-used', 2);
  const g0 = () => S.leadNeeds(db, 'l0');
  assert.deepEqual(g0(), { ids: [], by: null });
  task(db, 'g0', { north: 8, south: 3, west: 1 });
  task(db, 'g1', { west: 9 });
  assert.deepEqual(g0(), { ids: ['north', 'south'], by: 'earlier' }, 'one asked for less than a quarter is not one it needs');
  assert.deepEqual(S.leadNeeds(db, 'l1').ids, ['west']);
  task(db, 'g0', { west: 20 });
  assert.deepEqual(g0().ids, ['west', 'north']);
  db.close();
});

test('what a task usually asks of an archive follows the log', () => {
  const { db } = setUp('overview-usual', 1), use = (id) => usualUse(db, S.getSource(db, id));
  const before = use('north');
  for (const n of [4, 5, 6, 7, 8]) task(db, 'g0', { north: n, south: 1 });
  assert.equal(use('north'), 6, 'the middle of the five');
  assert.equal(use('south'), 1);
  assert.notEqual(before, 6);
  db.close();
});

test('the round that runs is there by itself, for who sees the research', async () => {
  const { file, db } = setUp('overview-round', 1);
  assert.equal(roundNow(db), null);
  const auth = createAuth(db), admin = (await auth.addUser({ name: 'Ada', role: 'admin' })).code, viewer = (await auth.addUser({ name: 'Vera', role: 'viewer' })).code;
  const round = Number(db.raw.prepare("INSERT INTO research_rounds (started_at, status, runner) VALUES (?, 'running', 'claude-code')").run(new Date().toISOString()).lastInsertRowid);
  const id = task(db, 'g0', { north: 2 }, { status: 'running', round });
  db.raw.prepare('UPDATE research_tasks SET started_at = ?, last_tool_at = ? WHERE id = ?').run(new Date().toISOString(), new Date().toISOString(), id);
  assert.deepEqual(overview(db).round, roundNow(db));
  db.close();
  const { base, stop } = await startServer(file);
  try {
    const get = async (code, url) => { const r = await fetch(base + url, { headers: { cookie: await signIn(base, code) } }); return { status: r.status, body: await r.json() }; };
    const { status, body } = await get(admin, '/api/admin/research/round');
    assert.equal(status, 200);
    assert.deepEqual([Object.keys(body), body.round.id, body.round.tasks.map((x) => [x.id, x.lead, x.requests])], [['round'], round, [[id, 'l0', 2]]]);
    assert.ok([403, 404].includes((await get(viewer, '/api/admin/research/round')).status));
  } finally { await stop(); }
});
