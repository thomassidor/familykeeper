// The limit on guessing at sign-in, through the real server: wrong tries make an address wait, and slow down one
// account wherever they come from; a browser that has signed in to it before still gets in. The visitor's address
// is read behind a proxy. And passwords stored by older versions keep working, and are stored again more strongly.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { createAuth } from '../server/auth.mjs';
import { startServer, tmpdir } from './helpers.mjs';

const PASSWORD = 'a long enough password';
let dbFile, server, setupCode, oldCode, adaId;

before(async () => {
  dbFile = path.join(tmpdir('sign-in-limit'), 'demo.fkdb');
  const db = openDb(dbFile);
  loadDemo(db);
  const auth = createAuth(db);
  for (const login of ['ada', 'bo']) {
    const { user } = await auth.addUser({ name: login, role: 'viewer', login });
    await auth.setOwnSignIn(user.id, { password: PASSWORD, setup: true });
    if (login === 'ada') adaId = user.id;
  }
  // Ada's as versions before this one stored it: the same scrypt, a third of the work
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(PASSWORD, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 2 ** 26 });
  db.raw.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(`scrypt:32768:8:1:${salt.toString('base64url')}:${key.toString('base64url')}`, adaId);
  setupCode = (await auth.addUser({ name: 'Cy', role: 'viewer', login: 'cy' })).setupCode;
  oldCode = (await auth.addUser({ name: 'Di', role: 'viewer' })).code;
  db.close();
  server = await startServer(dbFile);
});
after(() => server?.stop());

const storedHash = () => { const db = openDb(dbFile); try { return db.raw.prepare('SELECT password_hash h FROM users WHERE id = ?').get(adaId).h; } finally { db.close(); } };
/** Send to the server as the proxy on this machine does for a visitor at the address `from`. */
async function send(p, body, { from, cookies = [], method = 'POST', headers = {}, base = server.base } = {}) {
  const r = await fetch(base + p, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(from ? { 'X-Forwarded-For': from } : {}), ...(cookies.length ? { Cookie: cookies.map((c) => c.split(';')[0]).join('; ') } : {}), ...headers } });
  return { status: r.status, body: await r.json(), cookies: r.headers.getSetCookie(), retryAfter: r.headers.get('retry-after') };
}
const login = (name, password, opts) => send('/api/login', { login: name, password }, opts);
/** Two wrong codes at once, so the second is there well within the second the first one makes its address wait. */
const twice = (a, b, opts) => Promise.all([a, b].map((from) => send('/api/login', { code: 'wrong' }, { from, ...opts }))).then((rs) => rs.sort((x, y) => x.status - y.status));
const known = (r) => r.cookies.find((c) => c.startsWith('ft_known='));

test('a password an older version stored still signs in, and is then stored with more work', async () => {
  const old = storedHash();
  assert.match(old, /^scrypt:32768:8:1:/);
  assert.equal((await login('ada', 'not the password', { from: '192.0.2.1' })).status, 401);
  assert.equal(storedHash(), old, 'a wrong password changes nothing');
  assert.equal((await login('ada', PASSWORD, { from: '192.0.2.2' })).status, 200);
  assert.match(storedHash(), /^scrypt:32768:8:3:/);
  assert.equal((await login('ada', PASSWORD, { from: '192.0.2.3' })).status, 200, 'and the new one works');
});

test('signing in also marks the browser as known, with a cookie that signs nobody in', async () => {
  const r = await login('ada', PASSWORD, { from: '192.0.2.4', headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(r.status, 200);
  assert.equal(r.cookies.length, 2, 'each a header of its own');
  assert.match(r.cookies[0], /^ft_session=/);
  assert.match(known(r), /HttpOnly/);
  assert.match(known(r), /Secure/);
  assert.doesNotMatch(known(r), /(?<![\w-])ada(?![\w-])/i);   // the name by itself: three letters in a row come up in random ones too
  const me = await fetch(`${server.base}/api/me`, { headers: { Cookie: known(r).split(';')[0] } });
  assert.deepEqual(await me.json(), { role: null });
  assert.equal((await login('ada', 'not the password', { from: '192.0.2.5' })).cookies.length, 0, 'a wrong try gets none');
});

test('choosing a password marks the browser as known too, after a setup code and after a personal code', async () => {
  const s = await send('/api/login', { code: setupCode }, { from: '192.0.2.6' });
  assert.equal(s.body.setup, true);
  assert.ok(known(await send('/api/me/sign-in', { password: PASSWORD }, { method: 'PUT', cookies: s.cookies, from: '192.0.2.6' })));
  const c = await send('/api/login', { code: oldCode }, { from: '192.0.2.7' });
  assert.equal(c.status, 200);
  assert.equal(known(c), undefined, 'no user name yet, so nothing to be known to');
  assert.ok(known(await send('/api/me/sign-in', { login: 'di', password: PASSWORD }, { method: 'PUT', cookies: c.cookies, from: '192.0.2.7' })));
});

test('a wrong try makes its address wait, and the answer says how long; other addresses do not wait', async () => {
  const from = '203.0.113.1';
  assert.deepEqual((await twice('203.0.113.2', '203.0.113.6')).map((r) => r.status), [401, 401]);
  const [first, r] = await twice(from, from);
  assert.deepEqual([first.status, r.status], [401, 429]);
  assert.equal(r.body.retryAfter, 1);
  assert.equal(r.retryAfter, '1');
  assert.equal(r.body.error, 'Too many wrong tries. Try again in 1 second.');
  await new Promise((ok) => setTimeout(ok, 1100));
  assert.equal((await send('/api/login', { code: 'wrong' }, { from })).status, 401, 'after the wait it is checked again');
});

test("behind a proxy the address counts that the proxy wrote, not one the visitor made up", async () => {
  assert.deepEqual((await twice('10.1.1.1, 203.0.113.3', '10.2.2.2, 203.0.113.3')).map((r) => r.status), [401, 429]);
  // with no proxy trusted, the header counts for nothing
  const direct = await startServer(dbFile, ['--trust-proxy', 'none']);
  try {
    assert.deepEqual((await twice('203.0.113.4', '203.0.113.5', { base: direct.base })).map((r) => r.status), [401, 429]);
  } finally { direct.stop(); }
});

test('wrong passwords from many addresses slow down one account; a browser known to it still gets in', async () => {
  const mine = await login('bo', PASSWORD, { from: '192.0.2.10' });
  assert.equal(mine.status, 200);
  // 24 guesses, each from an address of its own, eight at a time (the checks take turns): 20 are checked, and
  // one more for every 30 seconds this takes
  const answers = [];
  const started = Date.now();
  for (let i = 0; i < 24; i += 8) answers.push(...await Promise.all(Array.from({ length: 8 }, (_, j) => login('bo', `guess number ${i + j}`, { from: `198.51.100.${i + j}` }))));
  const checked = answers.filter((r) => r.status === 401).length;
  const more = Math.floor((Date.now() - started) / 30e3);
  assert.ok(checked >= 20 && checked <= 20 + more, `${checked} guesses checked`);
  assert.equal(answers.filter((r) => r.status === 429).length, 24 - checked);
  const refused = answers.find((r) => r.status === 429);
  assert.ok(refused.body.retryAfter >= 1 && refused.body.retryAfter <= 30, 'a wait of at most 30 seconds, never a lock');

  // the known browser gets in from an address nobody has seen, and so does the address it signed in from
  assert.equal((await login('bo', PASSWORD, { from: '198.51.100.200', cookies: [known(mine)] })).status, 200);
  assert.equal((await login('bo', PASSWORD, { from: '192.0.2.10' })).status, 200);
  // other accounts are untouched
  assert.equal((await login('ada', PASSWORD, { from: '198.51.100.201' })).status, 200);
});

test('someone guessing at the same address does not hold up a browser that is known', async () => {
  const from = '192.0.2.20';
  const mine = await login('ada', PASSWORD, { from });
  // two wrong tries, a second apart: the next one waits two seconds
  assert.equal((await login('ada', 'not the password', { from })).status, 401);
  await new Promise((ok) => setTimeout(ok, 1100));
  assert.equal((await login('ada', 'not the password', { from })).status, 401);
  assert.equal((await login('ada', PASSWORD, { from })).status, 429, 'a new browser there waits');
  assert.equal((await login('ada', PASSWORD, { from, cookies: [known(mine)] })).status, 200);
});
