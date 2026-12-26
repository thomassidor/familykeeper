// Coming up and on this day (site/js/days.js), the calendar feed (core/ics.mjs), What's new
// (core/whats-new.mjs), the SMTP client and the weekly e-mail (core/smtp.mjs, core/digest.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { comingUp, onThisDay, yearly } from '../site/js/days.js';
import { familyCalendar } from '../core/ics.mjs';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const date = (y, m, d, raw = null) => ({ year: y, month: m, day: d, raw: raw || `${d} ${m} ${y}` });
const tree = {
  people: {
    A: { id: 'A', name: { full: 'Ann Living' }, birth: { type: 'birth', date: date(1990, 6, 19) } },
    B: { id: 'B', name: { full: 'Bo Living' }, birth: { type: 'birth', date: date(1988, 2, 29) } },
    C: { id: 'C', name: { full: 'Cy Old' }, isDeceased: true, birth: { type: 'birth', date: date(1850, 6, 15), placeLabel: 'Bristol, England' }, death: { type: 'death', date: date(1920, 1, 2) } },
    D: { id: 'D', name: { full: 'Di Guess' }, birth: { type: 'birth', date: date(1950, 6, 16, 'ABT 16 JUN 1950') } },
    E: { id: 'E', name: { full: 'Ed Ancient' }, birth: { type: 'birth', date: date(1900, 6, 17) } },
  },
  families: {
    F1: { id: 'F1', husband: 'B', wife: 'A', events: [{ type: 'marriage', date: date(2015, 6, 20) }] },
    F2: { id: 'F2', husband: 'C', wife: 'E', events: [{ type: 'marriage', date: date(1875, 6, 15) }] },
  },
};

test('coming up, on this day', () => {
  const from = new Date(2026, 5, 15, 9);
  const soon = comingUp(tree, { from, days: 7 });
  assert.deepEqual(soon.map((x) => [x.kind, x.on, x.years]), [['birthday', '2026-06-19', 36], ['anniversary', '2026-06-20', 11]],
    'a guessed date, someone over 105 and the dead are left out');
  assert.deepEqual(comingUp(tree, { from: new Date(2027, 1, 20), days: 14 }).map((x) => x.on), ['2027-02-28'], '29 February on the 28th');
  const past = onThisDay(tree, { on: from });
  assert.deepEqual(past.map((x) => [x.kind, x.year]), [['birth', 1850], ['marriage', 1875]]);
  assert.equal(past[0].place, 'Bristol, England');
});

test('the calendar feed', () => {
  const ics = familyCalendar(tree, { name: (id) => tree.people[id].name.full, title: 'The Living family, with a long name that will need folding somewhere', url: 'https://family.example', now: new Date(Date.UTC(2026, 5, 1)) });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.equal(yearly(tree, new Date(2026, 0, 1)).length, 3);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3);
  assert.match(ics, /SUMMARY:Ann Living's birthday\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:19880229\r\nDTEND;VALUE=DATE:19880301\r\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1/);
  assert.match(ics, /SUMMARY:Bo Living and Ann Living: wedding anniversary/);
  for (const l of ics.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75, l);
  assert.match(ics, /X-WR-CALNAME:The Living family\\, with a long name that will need folding so\r\n mewhere/);
  const da = familyCalendar(tree, { name: (id) => tree.people[id].name.full, locale: 'da-DK', now: new Date(Date.UTC(2026, 5, 1)) });
  assert.match(da, /X-WR-CALNAME:Fødselsdage i familien\r\n/);
  assert.match(da, /SUMMARY:Ann Living har fødselsdag\r\n/);
  assert.match(da, /SUMMARY:Bo Living og Ann Living: bryllupsdag/);
});

/** A mail server that takes one message at a time and keeps them. */
function fakeSmtp() {
  const got = [];
  const server = net.createServer((s) => {
    let buf = '', data = false, msg = {};
    s.write('220 fake ESMTP\r\n');
    s.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') { data = false; got.push(msg); s.write('250 queued\r\n'); } else msg.lines.push(line);
          continue;
        }
        if (/^EHLO/.test(line)) s.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
        else if (/^AUTH PLAIN /.test(line)) { msg = { auth: Buffer.from(line.slice(11), 'base64').toString(), lines: [] }; s.write('235 ok\r\n'); }
        else if (/^MAIL FROM:/.test(line)) { msg.from = line.slice(10); msg.lines = []; s.write('250 ok\r\n'); }
        else if (/^RCPT TO:/.test(line)) { msg.to = line.slice(8); s.write(msg.to.includes('bounce') ? '550 no such user\r\n' : '250 ok\r\n'); }
        else if (line === 'DATA') { data = true; s.write('354 go on\r\n'); }
        else if (line === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
        else s.write('500 what\r\n');
      }
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ got, port: server.address().port, close: () => server.close() })));
}
const bodyOf = (m) => {
  const i = m.lines.indexOf('');
  return Buffer.from(m.lines.slice(i + 1).join(''), 'base64').toString('utf8');
};

test('SMTP: a message goes out; a refused recipient is an error', async (t) => {
  const smtp = await fakeSmtp();
  t.after(() => smtp.close());
  const { sendMail } = await import('../core/smtp.mjs');
  const opts = { host: '127.0.0.1', port: smtp.port, secure: 'none', user: 'me@example.com', pass: 'pw', from: 'me@example.com' };
  await sendMail({ ...opts, to: 'you@example.com', subject: 'Hej på dig', text: 'Line one\n.starts with a dot\nÆble' });
  const m = smtp.got[0];
  assert.equal(m.auth, '\0me@example.com\0pw');
  assert.equal(m.to, '<you@example.com>');
  assert.ok(m.lines.includes(`Subject: =?UTF-8?B?${Buffer.from('Hej på dig').toString('base64')}?=`));
  assert.equal(bodyOf(m), 'Line one\r\n.starts with a dot\r\nÆble');
  await assert.rejects(sendMail({ ...opts, to: 'bounce@example.com', subject: 's', text: 't' }), /550 no such user/);
});

test('news: findings by person, upkeep as one line a day, wrong findings left out', async () => {
  const { whatsNew } = await import('../core/whats-new.mjs');
  const db = openDb(path.join(tmpdir('news'), 'n.fkdb'));
  try {
    const at = '2026-06-10T12:00:00.000Z';
    db.raw.prepare("INSERT INTO research_tasks (id, status, ended_at) VALUES (1, 'done', ?), (2, 'running', NULL)").run(at);
    const put = db.raw.prepare("INSERT INTO research_staging (task_id, kind, payload, created_at) VALUES (?, 'finding', ?, ?)");
    const rec = (task, id, person) => put.run(task, JSON.stringify({ person, finding: { id, title: `Title ${id}` } }), at);
    rec(1, 'f1', 'A'); rec(1, 'f2', 'A'); rec(1, 'f3', 'OLD'); rec(2, 'f4', 'A');
    const log = db.raw.prepare('INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?)');
    log.run('2026-06-10T08:00:00.000Z', 'agent:x', 'person.update', 'person', 'A', '{}');
    log.run('2026-06-10T08:01:00.000Z', 'user:1', 'person.merge', 'person', 'B', '{}');
    log.run('2026-06-10T08:02:00.000Z', 'user:1', 'person.update', 'person', 'B', '{}');
    const found = (id, rejected) => ({ id, ...(rejected ? { rejected } : {}) });
    const t = { merged: { OLD: 'B' }, people: { A: { id: 'A', research: { findings: [found('f1'), found('f2', true), found('f4')] } }, B: { id: 'B', research: { findings: [found('f3')] } } } };
    const got = whatsNew(db, { since: '2026-06-01', tree: t });
    assert.deepEqual(got.map((x) => [x.kind, x.person || x.people.join(), x.count]), [['found', 'A', 1], ['found', 'B', 1], ['changed', 'B', 1], ['tidied', 'B,A', 2]]);
    assert.deepEqual(got[0].titles, ['Title f1']);
  } finally { db.close(); }
});

test("news is in the reader's language, and a finding with no translation yet is only counted", async () => {
  const { whatsNew } = await import('../core/whats-new.mjs');
  const { createHash } = await import('node:crypto');
  const db = openDb(path.join(tmpdir('news-da'), 'n.fkdb'));
  try {
    const at = '2026-06-10T12:00:00.000Z', titles = { f1: 'He was a miller at the old mill in 1880', f2: 'She was the sister of the miller', f3: 'Anna Hartwell, 1880' };
    db.raw.prepare("INSERT INTO research_tasks (id, status, ended_at) VALUES (1, 'done', ?)").run(at);
    for (const [id, title] of Object.entries(titles)) db.raw.prepare("INSERT INTO research_staging (task_id, kind, payload, created_at) VALUES (1, 'finding', ?, ?)").run(JSON.stringify({ person: 'A', finding: { id, title } }), at);
    db.raw.prepare("INSERT INTO translations (id, language, text, by, at) VALUES (?, 'da', 'Han var møller på den gamle mølle i 1880', 'x', ?)").run(createHash('sha256').update(titles.f1).digest('hex').slice(0, 16), at);
    const tree = { people: { A: { id: 'A', research: { findings: Object.entries(titles).map(([id, title]) => ({ id, title })) } } } };
    const read = (language) => { const [x] = whatsNew(db, { since: '2026-06-01', tree, language }); return [x.count, x.titles]; };
    assert.deepEqual(read('da'), [3, ['Han var møller på den gamle mølle i 1880', titles.f3]]);
    assert.deepEqual(read('en'), [3, Object.values(titles)]);
    assert.deepEqual(read(null), [3, Object.values(titles)]);
  } finally { db.close(); }
});

test('the weekly e-mail, What\'s new, Your account and the calendar link', async (t) => {
  const file = path.join(tmpdir('digest'), 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  const { user: vu, code: vera } = await auth.addUser({ name: 'Vera', role: 'contributor' });
  db.close();
  const s = await startServer(file);
  t.after(() => s.stop());
  const v = await signIn(s.base, vera);
  const call = async (p, method = 'GET', body) => {
    const r = await fetch(`${s.base}${p}`, { method, headers: { Cookie: v, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  // some news: a person changed and a memory written
  assert.equal((await call('/api/people/I8', 'PUT', { fields: { nickname: 'Allie' } })).status, 200);
  assert.equal((await call('/api/memories', 'POST', { person: 'I8', body: 'She loved the sea.' })).status, 200);
  const news = (await call('/api/whats-new')).body.items;
  assert.deepEqual(news.map((x) => [x.kind, x.by]), [['memory', 'Vera'], ['changed', 'Vera']]);
  assert.equal(news[1].name, 'Alice Hartwell');
  // a memory is shown as it is now, and not at all once its author took it away; nor is somebody who was removed again
  const m = (await call('/api/memories', 'POST', { person: 'I8', body: 'A secret, first said so.' })).body, mid = m.item.id;
  assert.equal((await call(`/api/memories/${mid}`, 'PATCH', { body: 'Said better.' })).status, 200);
  assert.ok((await call('/api/whats-new')).body.items.some((x) => x.text === 'Said better.'));
  assert.equal((await call(`/api/memories/${mid}`, 'DELETE')).status, 200);
  const extra = (await call('/api/people', 'POST', { fields: { given: 'Nobody', surname: 'Long' }, relation: { to: 'I8', as: 'child' } })).body.id;
  assert.ok((await call('/api/whats-new')).body.items.some((x) => x.person === extra));
  assert.equal((await call(`/api/people/${extra}`, 'DELETE')).status, 200);
  const later = JSON.stringify((await call('/api/whats-new')).body.items);
  assert.ok(!/secret|Said better|Nobody/.test(later), later);

  // your account: no e-mail until mail is set up; the address is checked
  let acc = (await call('/api/me/account')).body;
  assert.equal(acc.mailOn, false);
  assert.match(acc.calendar, /^\/calendar\/\d+-[A-Za-z0-9_-]{20,}\.ics$/);
  assert.equal((await call('/api/me/account', 'PUT', { email: 'not an address', digest: true })).status, 400);
  assert.equal((await call('/api/me/account', 'PUT', { digest: true })).status, 400, 'an address first');
  acc = (await call('/api/me/account', 'PUT', { email: 'vera@example.com', digest: true })).body;
  assert.deepEqual([acc.email, acc.digest], ['vera@example.com', true]);

  // the calendar link works without signing in; a new link stops the old one
  const cal = await fetch(`${s.base}${acc.calendar}`);
  assert.equal(cal.status, 200);
  assert.match(cal.headers.get('content-type'), /text\/calendar/);
  assert.match(await cal.text(), /BEGIN:VCALENDAR/);
  // a wrong key (its first character changed, never to itself)
  assert.equal((await fetch(`${s.base}${acc.calendar.replace(/-(.)/, (_, c) => `-${c === 'x' ? 'y' : 'x'}`)}`)).status, 404);
  const renewed = (await call('/api/me/account?renew=calendar', 'POST', {})).body.calendar;
  assert.notEqual(renewed, acc.calendar);
  assert.equal((await fetch(`${s.base}${acc.calendar}`)).status, 404);

  // the digest through the fake mail server
  const smtp = await fakeSmtp();
  t.after(() => smtp.close());
  const db2 = openDb(file);
  try {
    for (const [k, val] of [['mail.host', '127.0.0.1'], ['mail.port', String(smtp.port)], ['mail.secure', 'none'], ['mail.from', 'tree@example.com'], ['site.url', 'https://family.example']]) db2.setSetting(k, val);
    const { digestDue, sendDigests, digestFor, lastSlot } = await import('../core/digest.mjs');
    assert.equal(digestDue(db2), true);
    const r = await sendDigests(db2, { actorName: createAuth(db2).actorName });
    assert.deepEqual(r, { sent: 1, skipped: 0, failed: [] });
    assert.equal(digestDue(db2), false, 'sent this week');
    const text = bodyOf(smtp.got[0]);
    assert.match(text, /^Hello Vera,/);
    assert.match(text, /NEW ON THE SITE/);
    assert.match(text, /Vera wrote a memory of Alice Hartwell: "She loved the sea\."/);
    assert.match(text, /https:\/\/family\.example\/#\/account/);
    assert.equal(smtp.got[0].to, '<vera@example.com>');
    // the slot: Sunday 08:00 by default
    db2.setSetting('digest.day', '3'); db2.setSetting('digest.hour', '18');
    const slot = lastSlot(db2, new Date(2026, 11, 20, 12));   // a Sunday
    assert.deepEqual([slot.getDay(), slot.getHours(), slot.getDate()], [3, 18, 16]);
    assert.equal(digestFor(db2, { tree: { people: {}, families: {} }, user: { name: 'X' }, now: new Date(2020, 0, 1) }).empty, true);
    // in the site's language
    db2.setSetting('site.locale', 'da');
    db2.raw.prepare("UPDATE users SET language = 'en' WHERE name = 'Vera'").run();
    await sendDigests(db2, { actorName: createAuth(db2).actorName });
    assert.match(bodyOf(smtp.got.at(-1)), /^Hello Vera,/, 'the reader\'s own language, on a Danish site');
    const da = digestFor(db2, { tree: JSON.parse(treeJson(db2).json), user: { name: 'Vera' }, now: new Date() });
    assert.match(da.text, /^Hej Vera\n/);
    assert.match(da.text, /NYT PÅ SIDEN/);
    assert.match(da.text, /Vera skrev et minde om Alice Hartwell: „She loved the sea\."/);
    assert.match(da.subject, /: denne uge$/);
  } finally { db2.close(); }
  void vu;
});
