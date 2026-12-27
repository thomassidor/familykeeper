// The top of Admin → Research runs: when requests come back, which archives rest, and what was done through time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { requestsBack, requestHistory, requestUse } from '../core/research/fetcher.mjs';
import { overview } from '../core/research/orchestrator.mjs';
import { upsertSource } from '../core/research/store.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { periods, restingSources, nextStart, researchTop } from '../site/js/views/admin-research-overview.js';
import { tmpdir } from './helpers.mjs';

const NOW = Date.parse('2026-03-10T12:30:00Z');
const ago = (h) => new Date(NOW - h * 36e5).toISOString();
const base = (name) => openDb(path.join(tmpdir(name), 'r.fkdb'));
const ask = (db, at, n = 1, source = 'x', task = null) => { for (let i = 0; i < n; i++) db.raw.prepare("INSERT INTO source_requests (task_id, source_id, kind, url, at) VALUES (?, ?, 'page', 'https://example.org/', ?)").run(task, source, at); };

test('used requests come back in the hour they turn 24 hours old, and the sum is what was used', () => {
  const db = base('back');
  assert.deepEqual(requestsBack(db, { limit: 10, now: NOW }), []);
  ask(db, ago(30), 5);              // free already
  ask(db, ago(23.75), 2);           // back at 12:45
  ask(db, ago(20), 3);              // back at 16:30
  const back = requestsBack(db, { limit: 10, now: NOW });
  assert.deepEqual(back.map((b) => [b.at.slice(11, 16), b.n]), [['13:00', 2], ['14:00', 0], ['15:00', 0], ['16:00', 0], ['17:00', 3]]);
  assert.equal(requestUse(db, { limit: 10, now: NOW }).freeAt(10), new Date(NOW + 4 * 36e5).toISOString());
  // a limit that was lowered below what is used: the oldest free nothing
  assert.equal(requestsBack(db, { limit: 3, now: NOW }).reduce((n, b) => n + b.n, 0), 3);
  assert.deepEqual(requestHistory(db), { requests: 10, days: [{ day: '2026-03-09', requests: 10 }] });
  db.close?.();
});

test('the overview gives the page its numbers', () => {
  const db = base('overview');
  loadDemo(db); storeTree(db, { actor: 'cli' });
  ask(db, new Date(Date.now() - 36e5).toISOString(), 4);
  const o = overview(db);
  assert.equal(o.requests.limit - o.requests.left, o.requests.back.reduce((n, b) => n + b.n, 0));
  assert.ok(Date.parse(o.requests.allAt) > Date.now());
  assert.ok(o.history.requests >= 4);
  const page = String(researchTop(o, [{ findings: 1234, images: 2, researchedAt: new Date().toISOString().slice(0, 10) }]));
  assert.match(page, /1,234/);
  assert.match(page, /Findings a day/);
  assert.ok(!/undefined|NaN|Invalid/.test(page));
  db.close?.();
});

test('an archive that rests is back when the last of its reasons ends', () => {
  const s = (id, x) => ({ id, name: id, access: 'open', state: 'ok', ...x });
  const later = (h) => new Date(NOW + h * 36e5).toISOString();
  const rest = restingSources([s('a', { restUntil: later(3) }), s('b', { restUntil: later(1), freeAt: later(5) }), s('c', {}), s('f', { silentUntil: later(9) }), s('d', { state: 'blocked', blocked_until: later(2) }), s('e', { state: 'blocked', blocked_until: ago(1) })], NOW);
  assert.deepEqual(rest.map((r) => [r.id, r.why, r.until]), [['d', 'blocked', later(2)], ['a', 'rest', later(3)], ['b', 'cap', later(5)], ['f', 'silent', later(9)]]);
  const o = { requests: { enoughAt: null }, next: [], waiting: [{}], paused: false, round: null };
  assert.match(nextStart(o, rest), /first archive is back/);
  assert.match(nextStart({ ...o, waiting: [] }, rest), /No ready lead/);
  assert.match(nextStart({ ...o, next: [{}] }, rest), /can start now/);
  assert.match(nextStart({ ...o, next: [{}], requests: { enoughAt: later(1) } }, rest), /next round can start/);
  assert.match(nextStart({ ...o, next: [{}], paused: true }, rest), /paused/);
  assert.match(nextStart({ ...o, round: { id: 7 } }, rest), /Round 7/);
  assert.match(nextStart({ ...o, next: [{}], moreAt: later(2) }, rest), /start now, with one lead\. More are ready/);
  assert.match(nextStart({ ...o, next: [{}, {}], moreAt: later(2) }, rest), /with 2 leads/);
});

test('the overview shows what each archive that was used today has left', () => {
  const db = base('room');
  loadDemo(db); storeTree(db, { actor: 'cli' });
  upsertSource(db, { id: 'made-up', name: 'Made-up archive', url: 'https://made-up.example/', domains: ['made-up.example'], state: 'ok', policy: { minIntervalSec: 10, maxPerTask: 30, maxParallelTasks: 1, cooldownSec: 0, dailyCap: 300 } });
  const s = overview(db).sources.find((x) => x.id === 'made-up');
  ask(db, new Date(Date.now() - 36e5).toISOString(), s.policy.dailyCap - 1, s.id);
  const page = String(researchTop(overview(db), []));
  assert.match(page, /What each archive has left today/);
  assert.match(page, new RegExp(`1 of ${s.policy.dailyCap.toLocaleString('en')} left`));
  assert.match(page, /too few for a task/);
  assert.ok(!/undefined|NaN|Invalid/.test(page));
  db.close?.();});

test('through time: days, then weeks, months and years, quiet ones included', () => {
  const g = (researchedAt, findings) => ({ researchedAt, findings });
  assert.equal(periods([], [], '2026-03-10'), null);
  assert.equal(periods([g(null, 3)], [], '2026-03-10'), null);
  const d = periods([g('2026-03-08', 3), g('2026-03-08T10:00:00Z', 2)], [{ day: '2026-03-10', requests: 9 }], '2026-03-10');
  assert.equal(d.unit, 'day'); assert.equal(d.rows.length, 14);
  assert.deepEqual(d.rows.slice(-3).map((r) => [r.from, r.findings, r.requests]), [['2026-03-08', 5, 0], ['2026-03-09', 0, 0], ['2026-03-10', 0, 9]]);
  for (const [first, unit] of [['2026-01-01', 'week'], ['2024-11-30', 'month'], ['2015-05-05', 'year']]) {
    const p = periods([g(first, 1), g('2026-03-10', 4)], [], '2026-03-10');
    assert.equal(p.unit, unit);
    assert.equal(p.rows.reduce((n, r) => n + r.findings, 0), 5);
    assert.ok(p.rows[0].from <= first && p.rows.at(-1).to >= '2026-03-10');
    for (let i = 1; i < p.rows.length; i++) assert.equal(Date.parse(p.rows[i].from) - Date.parse(p.rows[i - 1].to), 864e5);
  }
});
