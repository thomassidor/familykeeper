// The to-do checks (core/checks.mjs) and /api/checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { treeChecks } from '../core/checks.mjs';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';
// personal sign-in codes, made with the test database
let viewerCode;

const ev = (type, year) => ({ type, date: { year, raw: String(year) } });
const person = (id, b, d, extra = {}) => ({ id, name: { full: id }, birth: b ? ev('birth', b) : null, death: d ? ev('death', d) : null, events: [...(b ? [ev('birth', b)] : []), ...(d ? [ev('death', d)] : [])], ...extra });

test('checks find dates that cannot be right', () => {
  const tree = {
    people: {
      M: person('M', 1850, 1880, { spouseIn: ['F'] }),
      P: person('P', 1845, 1950, { spouseIn: ['F'] }),
      C1: person('C1', 1885, 1960, { childOf: ['F'] }),                          // after the mother died
      C2: person('C2', 1860, 1940, { childOf: ['F'] }),                          // mother aged 10
      C3: person('C3', 1890, 1950, { childOf: ['F'], parentKinds: { F: 'adopted' } }),   // adopted: fine
      X: person('X', 1900, 1890),                                                 // died before born
      N: { id: 'N', name: { full: 'N' }, events: [] },                            // no dates, alone
      W: person('W', 1900, 1960, { events: [ev('birth', 1900), ev('death', 1960), ev('baptism', 1890), ev('burial', 1961), ev('residence', 1975)] }),
    },
    families: { F: { id: 'F', husband: 'P', wife: 'M', children: ['C1', 'C2', 'C3'], events: [ev('marriage', 1858)] } },
  };
  const got = treeChecks(tree, { now: new Date(2026, 0, 1) });
  const has = (kind, id, re) => assert.ok(got.some((x) => x.kind === kind && x.person === id && re.test(x.text)), `${kind} ${id} ${re}`);
  has('after-death', 'C1', /5 years after their mother M died \(1880\)/);
  has('parent-age', 'C2', /mother M was 10/);
  has('dates', 'M', /married in 1858, aged 8/);
  has('dates', 'X', /died in 1890, before being born in 1900/);
  has('dates', 'W', /baptised in 1890, before being born/);
  has('dates', 'W', /lived somewhere in 1975, after dying in 1960/);
  has('no-dates', 'N', /no birth/);
  has('alone', 'N', /no parents/);
  assert.ok(!got.some((x) => x.person === 'C3'), 'an adopted child may come later');
  assert.ok(!got.some((x) => x.person === 'W' && /buried/.test(x.text)), 'a burial after death is fine');
  assert.ok(!got.some((x) => x.kind === 'old'), '105 is not over 110');
  // marked as right, it is gone
  const key = got.find((x) => x.person === 'C2').key;
  assert.ok(!treeChecks(tree, { now: new Date(2026, 0, 1), ok: new Set([key]) }).some((x) => x.key === key));
  const old = treeChecks({ people: { O: person('O', 1890, null) }, families: {} }, { now: new Date(2026, 0, 1) });
  assert.match(old.find((x) => x.kind === 'old').text, /born in 1890 and not known to have died: 136 now/);
});

test('/api/checks: contributors see the list and mark a check as right', async (t) => {
  const file = path.join(tmpdir('checks'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  viewerCode = (await auth.addUser({ name: 'Test Viewer', role: 'viewer' })).code;
  const { code: carl } = await auth.addUser({ name: 'Carl', role: 'contributor' });
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const [v, c] = [await signIn(s.base, viewerCode), await signIn(s.base, carl)];
  const call = async (p, cookie, method = 'GET', body) => {
    const r = await fetch(`${s.base}${p}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await call('/api/checks', v)).status, 403);
  // a child born long after their father died
  assert.equal((await call('/api/people/I29', c, 'PUT', { fields: { birthDate: '1990' } })).status, 200);
  let r = (await call('/api/checks', c)).body;
  const hit = r.items.find((x) => x.person === 'I29' && x.kind === 'after-death');
  assert.ok(hit, JSON.stringify(r.items));
  assert.equal(r.admin, false);
  assert.ok(r.inbox.rows.every((x) => x.href === '#/faces'), 'a contributor is not sent to the admin pages');
  assert.deepEqual((await call('/api/inbox', v)).body, { waiting: 0 });
  assert.equal((await call('/api/inbox', c)).body.waiting, r.inbox.waiting);
  assert.deepEqual(r.warnings, []);
  assert.equal((await call('/api/checks/ok', c, 'POST', { key: hit.key, text: hit.text })).status, 200);
  r = (await call('/api/checks', c)).body;
  assert.ok(!r.items.some((x) => x.key === hit.key));
});
