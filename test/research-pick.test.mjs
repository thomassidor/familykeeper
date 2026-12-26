// Which leads a round takes: by priority, spread over the archives so that research goes on when one is used up. Made-up archives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import * as S from '../core/research/store.mjs';
import { setFocus, focusList } from '../core/research/focus.mjs';
import { tidyBrief } from '../core/research/review.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { callTool } from '../core/research/tools.mjs';
import { tmpdir } from './helpers.mjs';
import { installAgents } from '../core/research/agents.mjs';
import { asksPassword, canRender, silentUntil } from '../core/research/fetcher.mjs';

const AGENT_DIR = tmpdir('agents');
installAgents(AGENT_DIR);
const POLICY = { minIntervalSec: 0.1, maxPerTask: 60, maxParallelTasks: 2, cooldownSec: 0, dailyCap: 300 };
function plan(leads, policies = {}) {
  const db = openDb(path.join(tmpdir('pick'), 'p.fkdb'));
  loadDemo(db); storeTree(db, { actor: 'cli' });
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas', 'source_requests', 'sources']) db.raw.exec(`DELETE FROM ${t}`);
  for (const id of ['north', 'south', 'west']) S.upsertSource(db, { id, name: `${id} archive`, url: `https://${id}.example/`, domains: [`${id}.example`], state: 'ok', policy: { ...POLICY, ...policies[id] } });
  S.upsertArea(db, { id: 'a', title: 'A branch' });
  leads.forEach(([id, priority, where, more = {}], i) => S.upsertLead(db, 'a', { id, title: `Lead ${id}`, priority, where, ...more }, i));
  return db;
}
/** Requests made hours ago, by a task of its own each (n of them), or outside any task. */
const ask = (db, source, n, hours = 5, task = null) => { for (let i = 0; i < n; i++) db.raw.prepare("INSERT INTO source_requests (task_id, source_id, kind, url, at) VALUES (?, ?, 'page', 'https://x.example/', ?)").run(task, source, new Date(Date.now() - hours * 36e5).toISOString()); };
const taken = (db, max = 3) => O.selectLeads(db, { max }).take.map((x) => x.lead.id);
const planBriefText = (db) => tidyBrief(db).text;
const why = (db, id, max = 3) => O.selectLeads(db, { max }).skipped.find((x) => x.lead.id === id);

test('a lead knows its archive from its text, then its reason, then the research it follows from', () => {
  const db = plan([['text', 2, 'north.example', { why: 'As south.example says.' }], ['reason', 2, null, { why: 'Read the book at https://south.example/12 again.' }], ['follows', 2, null, { from: 'group-1', why: 'Who was his wife?' }], ['nothing', 2, null]]);
  const round = db.raw.prepare("INSERT INTO research_rounds (started_at, mode, trigger, runner, status) VALUES ('2026-01-01', 'x', 'x', 'x', 'done')").run().lastInsertRowid;
  const task = Number(db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, runner, status) VALUES (?, 'x', 'group-1', 'x', 'done')").run(round).lastInsertRowid);
  ask(db, 'west', 9, 100, task); ask(db, 'north', 1, 100, task);
  assert.deepEqual(['text', 'reason', 'follows', 'nothing'].map((id) => { const n = S.leadNeeds(db, id); return [n.by, ...n.ids]; }), [['named', 'north'], ['why', 'south'], ['earlier', 'west'], [null]]);
  db.close();
});

test('a site met on the way is known by the name in its address, an ordinary word is not', () => {
  const db = plan([['trees', 1, 'KinTreePages: read the page Example-7, which a tree on the south archive names'], ['book', 1, 'the parish archives and their records'], ['part', 1, 'kintreepagesque']]);
  assert.deepEqual(S.leadNeeds(db, 'trees').ids, ['south']);
  for (const h of ['www.kintreepages.example', 'archives.example', 'records.example']) S.upsertSource(db, { id: h, name: h, url: `https://${h}/`, domains: [h], state: 'new' });
  S.linkLeads(db);
  assert.deepEqual(S.leadNeeds(db, 'trees').ids.sort(), ['south', 'www.kintreepages.example']);
  assert.deepEqual([S.leadNeeds(db, 'book').ids, S.leadNeeds(db, 'part').ids], [[], []]);
  db.close();
});

test('a site\'s name inside another word names no site', () => {
  const db = plan([['inside', 1, 'Was Eugenius named, in the genitive too?', { why: 'Search north.example for him.' }], ['named', 1, 'his page on Geni'], ['mark', 1, 'Geni: his page']]);
  S.upsertSource(db, { id: 'geni', name: 'Geni', domains: ['geni.example'], state: 'ok' });
  S.linkLeads(db);
  assert.deepEqual(['inside', 'named', 'mark'].map((id) => S.leadNeeds(db, id)), [{ ids: ['north'], by: 'why' }, { ids: ['geni'], by: 'named' }, { ids: ['geni'], by: 'named' }]);
  db.close();
});

test('the addresses one service has in many countries are one site, with one block', () => {
  const db = plan([['book', 1, 'Google Books: the words around the name']]);
  for (const h of ['google.com', 'books.google.dk']) S.upsertSource(db, { id: h.replaceAll('.', '-'), name: h, domains: [h], state: 'ok' });
  assert.deepEqual(['www.google.dk', 'books.google.fi', 'books.google.co.uk', 'www.google.com.au', 'books.google.com', 'www.googleapis.com'].map((h) => S.sourceForHost(db, h)?.id), Array(6).fill('google-com'));
  assert.deepEqual(['notgoogle.dk', 'google.example.dk', 'storage.googleapis.com'].map((h) => S.sourceForHost(db, h)), [null, null, null]);
  S.linkLeads(db);
  assert.deepEqual(S.leadNeeds(db, 'book').ids, ['google-com']);
  S.setSourceState(db, 'google-com', 'blocked', { blockedUntil: new Date(Date.now() + 36e5).toISOString() });
  assert.deepEqual(taken(db), []);
  db.close();
});

test('an address names the site it belongs to, not also the one it ends with', () => {
  const db = plan([['deep', 1, 'the paper at https://papers.town-hall.example/7.'], ['both', 1, 'town-hall.example, then papers.town-hall.example'], ['sub', 1, 'www.old.town-hall.example']]);
  for (const h of ['town-hall.example', 'papers.town-hall.example']) S.upsertSource(db, { id: h, name: h, domains: [h], state: 'ok' });
  S.linkLeads(db);
  assert.deepEqual(['deep', 'both', 'sub'].map((id) => S.leadNeeds(db, id).ids.sort()), [['papers.town-hall.example'], ['papers.town-hall.example', 'town-hall.example'], ['town-hall.example']]);
  S.setSourceState(db, 'papers.town-hall.example', 'blocked', { blockedUntil: new Date(Date.now() + 36e5).toISOString() });
  assert.match(why(db, 'deep').reason, /blocked until/);
  db.close();
});

test('a word that is a place names no site of that name', () => {
  const db = plan([['town', 1, 'the address books of Harbourton'], ['site', 1, 'harbourton.example, the address books']]);
  S.upsertSource(db, { id: 'harbourton', name: 'harbourton.example', domains: ['www.harbourton.example'], state: 'new' });
  S.linkLeads(db);
  assert.deepEqual(S.leadNeeds(db, 'town').ids, ['harbourton'], 'nobody knows yet that it is a place');
  db.raw.prepare("INSERT INTO places (key, name, status, source, updated_at) VALUES ('h', 'Harbourton, Northshire', 'ok', 'demo', '2026-01-01')").run();
  S.linkLeads(db);
  assert.deepEqual([S.leadNeeds(db, 'town').ids, S.leadNeeds(db, 'site').ids], [[], ['harbourton']]);
  db.close();
});

test('a site is known by the name in front of a shared address, where a text writes it as a name', () => {
  const db = plan([['named', 1, 'North archive, index', { title: 'Does the death book on the Scanhouse site show her?' }], ['first', 1, 'Scanhouse, unit 12'], ['word', 1, 'letters about the resistance'], ['start', 1, 'the town hall', { title: 'Resistance in the town: who took part?' }]]);
  S.upsertSource(db, { id: 'scans', name: 'scanhouse.society.example', domains: ['scanhouse.society.example'], state: 'ok' });
  S.upsertSource(db, { id: 'war', name: 'resistance.museum.example', domains: ['resistance.museum.example'], state: 'ok' });
  S.linkLeads(db);
  assert.deepEqual(['named', 'first', 'word', 'start'].map((id) => S.leadNeeds(db, id).ids.sort()), [['north', 'scans'], ['scans'], [], []]);
  assert.equal(S.firstNamed(db, S.getLead(db, 'named').title), 'scans', 'what the lead is about');
  db.close();
});

test('a lead waits while the archive it is about rests, unless the pause is nearly over', () => {
  const db = plan([['about', 1, 'south.example', { title: 'North archive: keep the page that was read at the south archive' }], ['other', 1, 'south.example', { title: 'South archive: her baptism' }]], { north: { cooldownSec: 3600 } });
  ask(db, 'north', 1, 0, 77);
  assert.deepEqual(taken(db), ['other']);
  assert.match(why(db, 'about').reason, /^north archive: resting until/);
  db.raw.exec('DELETE FROM source_requests');
  ask(db, 'north', 1, 58 / 60, 77);
  assert.ok(taken(db).includes('about'));
  db.close();
});

test('what follows the site in an address names no other site', () => {
  const db = plan([['copy', 1, 'https://south.example/download/north.example.BOOK_1937/page/n8.jpg'], ['both', 1, 'https://south.example/book/8, or north.example'], ['new', 1, 'https://elsewhere.example/north.example/8']]);
  S.linkLeads(db);
  assert.deepEqual(['copy', 'both', 'new'].map((id) => S.leadNeeds(db, id).ids.sort()), [['south'], ['north', 'south'], []]);
  db.close();
});

test('a lead waits while the archive its title is about is blocked, though another it names is open', () => {
  const db = plan([['about', 1, 'south.example', { title: 'North archive: read the page a tree at the south archive names' }], ['other', 1, 'north.example', { title: 'South archive: her baptism' }]]);
  assert.equal(taken(db, 1)[0], 'about');
  S.setSourceState(db, 'north', 'blocked', { blockedUntil: new Date(Date.now() + 36e5).toISOString() });
  assert.deepEqual(taken(db), ['other']);
  assert.match(why(db, 'about').reason, /^north archive: blocked until/);
  S.setSourceState(db, 'north', 'ok');
  assert.equal(taken(db, 1)[0], 'about');
  ask(db, 'north', 300);
  assert.deepEqual(taken(db), ['other']);
  assert.match(why(db, 'about').reason, /^north archive: its 300 requests a day are used up/);
  assert.deepEqual(['Her death (North arch…', 'Her death (North…', 'Her death (North arch'].map((t) => S.firstNamed(db, t)), ['north', null, null], 'a title cut within the name');
  db.close();
});

test('a site that serves its scans from another archive is that archive, also when it was registered on its own before', () => {
  const db = plan([['scan', 1, null, { why: 'Read the baptisms on Skanoteka (book 12) for his children.' }], ['address', 1, 'skanoteka.genealodzy.pl']]);
  const pack = S.KNOWN_SOURCES.find((k) => k.id === 'metryki');
  S.upsertSource(db, { id: 'skanoteka-genealodzy-pl', name: 'skanoteka.genealodzy.pl', domains: ['skanoteka.genealodzy.pl'], state: 'ok' });
  S.upsertSource(db, { ...pack, domains: ['metryki.genealodzy.pl'], state: 'ok' });
  assert.equal(S.sourceForHost(db, 'skanoteka.genealodzy.pl').id, 'metryki', 'the registry has it from before the pack knew');
  S.linkLeads(db);
  assert.deepEqual(['scan', 'address'].map((id) => S.leadNeeds(db, id).ids), [['metryki'], ['metryki']]);
  ask(db, 'metryki', pack.policy.dailyCap);
  assert.deepEqual(taken(db), []);
  db.close();
});

test('a lead waits for the archive its reason tells to use, not for one it only mentions', () => {
  const reason = 'Use the parish books at the North archive, for the town. First check which years they cover: the South archive showed no entries.';
  const db = plan([['told', 1, null, { why: reason }], ['either', 1, null, { why: 'Read the marriages at the North archive or the South archive.' }], ['told2', 1, null, { why: 'The South archive has an index. Search the West archive; look in the North archive too.' }]]);
  assert.deepEqual(['told', 'either', 'told2'].map((id) => S.leadAbout(db, S.getLead(db, id))), ['north', null, null]);
  ask(db, 'north', 300);
  assert.deepEqual(taken(db), ['either', 'told2']);
  assert.match(why(db, 'told').reason, /^north archive: its 300 requests a day are used up/);
  assert.match(O.writeBrief(db, { taskId: 1, lead: S.getLead(db, 'either'), group: 'g' }), /A date or a pause to wait for, written in the lead, is over/);
  db.close();
});

test('a lead whose title or reason names one archive or another goes ahead with the one that can be used', () => {
  const db = plan([
    ['title', 1, null, { title: 'Look for Carl in the 1801 census, on north.example or the South archive' }],
    ['cut', 1, 'south archive', { title: 'Read the baptisms page by page, on north archive…', why: 'Read the baptisms page by page, on north archive (north.example) or South archive, for Carl.' }],
    ['one', 1, 'south archive', { title: 'Read the baptisms on north archive', why: 'It may be there or not. The south archive has the later books.' }]], { south: { maxParallelTasks: 3 } });
  assert.deepEqual(['title', 'cut', 'one'].map((id) => S.leadAbout(db, S.getLead(db, id))), [null, null, 'north']);
  ask(db, 'north', 300);
  assert.deepEqual(taken(db), ['title', 'cut']);
  db.close();
});

test('a site that does not answer is left alone for a while, unless it is our own connection, or the browser reads it', () => {
  const db = plan([['down', 1, 'north.example'], ['up', 1, 'south.example']]);
  const log = (source, status, hours, { kind = 'page', url = 'https://x.example/', task = null } = {}) => db.raw.prepare('INSERT INTO source_requests (task_id, source_id, kind, url, at, status) VALUES (?, ?, ?, ?, ?, ?)').run(task, source, kind, url, new Date(Date.now() - hours * 3600e3).toISOString(), status);
  const north = () => S.getSource(db, 'north'), hours = () => Math.round((Date.parse(silentUntil(db, north())) - Date.now()) / 3600e3);
  log('north', 0, 2.02); log('north', 0, 2.01);
  assert.equal(silentUntil(db, north()), null, 'two failures say little');
  log('north', 0, 2);
  assert.equal(silentUntil(db, north()), null, 'no other site answered either');
  log('south', 200, 2);
  assert.equal(hours(), 22);
  assert.deepEqual(taken(db), ['up']);
  assert.match(why(db, 'down').reason, /^north archive: does not answer; tried again from /);
  for (let i = 0; i < 4; i++) log('north', 200, 1.9, { kind: 'browser', url: `https://north.example/${i}`, task: 7 });
  log('north', 0, 1.8, { task: 7 });
  assert.equal(silentUntil(db, north()), null, 'the browser reads its pages');
  log('north', 200, 1.7);
  assert.equal(silentUntil(db, north()), null, 'an answer ends it');
  for (const h of [0.3, 0.2, 0.1]) log('north', 0, h);
  log('south', 200, 0.1);
  assert.equal(hours(), 1, 'one that answered today is tried again in an hour');
  for (const h of [30, 29, 0.1]) log('west', 0, h);
  assert.equal(Math.round((Date.parse(silentUntil(db, S.getSource(db, 'west'))) - Date.now()) / 3600e3), 72, 'one that was silent the day before too, in three days');
  db.close();
});

test('the brief says when pages cannot be rendered on this machine, and to use the browser for them', () => {
  const db = plan([['a', 1, 'north.example']]);
  const text = () => O.writeBrief(db, { taskId: 1, lead: S.getLead(db, 'a'), group: 'a' });
  db.setSetting('research.browserPath', process.execPath);
  assert.match(text(), /`render: true` runs the page's JavaScript/);
  db.setSetting('research.browserPath', `${process.execPath}-not-there`);
  assert.match(text(), /`render: true` does not work here[^.]*: leave a page/);
  db.setSetting('research.browser', '1');
  assert.match(text(), /`render: true` does not work here[^.]*: open a page that needs JavaScript in the browser/);
  db.setSetting('research.browserPath', '');
  const at = (f) => canRender(db, { env: {}, exists: (x) => x === f });
  assert.deepEqual([at('/opt/google/chrome/chrome'), at(null)], [true, false]);
  db.close();
});

test('the name of the research a lead came from does not say which archive it needs', () => {
  const db = plan([['cut', 1, null, { from: 'west.example-trees', why: 'Look for his death in the books of the North archive. (open question from west.example-trees)' }], ['bare', 1, null, { from: 'west.example-2', why: 'Open question from west.example-2' }]]);
  assert.deepEqual(S.leadNeeds(db, 'cut'), { ids: ['north'], by: 'why' });
  assert.deepEqual(S.leadNeeds(db, 'bare'), { ids: [], by: null });
  ask(db, 'north', 290);
  assert.match(why(db, 'cut').reason, /^north archive: 10 of its 300 requests a day are left/, 'it waits for the archive it needs');
  db.close();
});

test('a lead waits when its archive has fewer requests left than a task needs, counting the round\'s other tasks', async () => {
  const db = plan([['one', 1, 'north.example'], ['two', 1, 'north.example'], ['other', 3, 'south.example']]);
  assert.equal(O.usualUse(db, S.getSource(db, 'north')), 20, 'a fifteenth of the day until tasks have used it');
  assert.deepEqual(taken(db), ['one', 'two', 'other']);
  ask(db, 'north', 270);   // 30 left: enough for one task
  assert.deepEqual(taken(db), ['one', 'other']);
  assert.match(why(db, 'two').reason, /other tasks need the requests it has left/);
  ask(db, 'north', 15, 4);   // 15 left: for none, until those of five hours ago come back
  const x = why(db, 'one');
  assert.match(x.reason, /15 of its 300 requests a day are left, and a task needs about 20; enough are free at/);
  assert.ok(Math.abs(Date.parse(x.until) - (Date.now() + 19 * 36e5)) < 6e4);
  const all = O.selectLeads(db, { max: 3 });
  assert.deepEqual([all.take.length, all.moreAt], [1, x.until]);
  const text = (await callTool(db, 'research_status', {})).text;
  assert.match(text, /more leads can run at \d{4}-/);
  assert.match(text, /north archive: 15 of 300 left, a task needs about 20/);
  db.close();
});

test('what a task usually needs is learnt from the tasks before, within the limits', () => {
  const db = plan([], { south: { maxPerTask: 10 } });
  for (const [i, n] of [3, 40, 8, 9, 100].entries()) { ask(db, 'north', n, 100, 900 + i); ask(db, 'south', n, 100, 900 + i); }
  assert.equal(O.usualUse(db, S.getSource(db, 'north')), 9);
  assert.equal(O.usualUse(db, S.getSource(db, 'south')), 9);
  for (let i = 0; i < 9; i++) { ask(db, 'north', 90, 90, 950 + i); ask(db, 'south', 90, 90, 950 + i); }
  assert.deepEqual(['north', 'south'].map((id) => O.usualUse(db, S.getSource(db, id))), [60, 10], 'what one task may make');
  db.close();
});

test('a task that only looked something up in an archive says nothing of what a lead about it needs', () => {
  const db = plan([['a', 1, 'north.example'], ['b', 1, 'north.example']]);
  for (let i = 0; i < 12; i++) { ask(db, 'north', 2, 100, 900 + i); ask(db, 'south', 30, 100, 900 + i); }
  for (let i = 0; i < 4; i++) ask(db, 'north', 40, 100, 920 + i);
  assert.equal(O.usualUse(db, S.getSource(db, 'north')), 40, 'too few to tell: all count, and most only looked something up');
  ask(db, 'north', 40, 100, 924);
  assert.equal(O.usualUse(db, S.getSource(db, 'north')), 40);
  ask(db, 'north', 240);
  assert.deepEqual(taken(db), ['a'], '60 left are enough for one of them');
  db.close();
});

test('an archive with half of its day used is spared: the next priority goes first, but no lead of priority 1 and none two below', () => {
  const leads = [['n2', 2, 'north.example'], ['n2b', 2, 'north.example'], ['s3', 3, 'south.example']];
  const db = plan(leads);
  assert.deepEqual(taken(db, 1), ['n2']);
  ask(db, 'north', 160);
  assert.deepEqual(taken(db, 1), ['s3']);
  assert.deepEqual(taken(db, 3), ['s3', 'n2', 'n2b'], 'with nothing else to do it is still used');
  S.upsertLead(db, 'a', { id: 'n1', title: 'Lead n1', priority: 1, where: 'north.example' }, 9);
  assert.deepEqual(taken(db, 2), ['n1', 's3']);
  const far = plan([['n3', 3, 'north.example'], ['s3', 3, 'south.example'], ['n2', 2, 'north.example']]);
  ask(far, 'north', 160);
  assert.deepEqual(taken(far, 3), ['s3', 'n2', 'n3']);
  // two archives of which one is free: it does not give way
  S.upsertLead(far, 'a', { id: 'both', title: 'Both', priority: 2, where: 'north.example, west.example' }, 9);
  assert.equal(taken(far, 1)[0], 'both');
  db.close(); far.close();
});

test('an archive that rests after a round gets one task of it when others are ready, and leads that need it wait for the end of its pause', () => {
  const leads = [['n2', 2, 'north.example'], ['n2b', 2, 'north.example'], ['s2', 2, 'south.example'], ['w3', 3, 'west.example'], ['both', 2, 'north.example, south.example']];
  const db = plan(leads, { north: { cooldownSec: 3600 } });
  assert.deepEqual(taken(db), ['n2', 's2', 'w3']);
  assert.deepEqual(taken(plan(leads.slice(0, 2), { north: { cooldownSec: 3600 } })), ['n2', 'n2b'], 'nothing else is ready');
  ask(db, 'north', 1, 0, 77);
  assert.deepEqual(taken(db), ['s2', 'w3', 'both'], 'with one of its archives resting a lead gives way');
  const n = why(db, 'n2');
  assert.match(n.reason, /resting until/);
  assert.ok(Math.abs(Date.parse(n.until) - (Date.now() + 36e5)) < 6e4);
  db.close();
});

test('a lead worked on in the last day waits for its closed archive, even with priority 1', () => {
  const db = plan([['both', 1, 'north.example, south.example'], ['s2', 2, 'south.example']], { north: { cooldownSec: 3600 } });
  ask(db, 'north', 1, 0, 77);
  assert.deepEqual(taken(db), ['both', 's2'], 'the other archive has not been searched yet');
  const round = db.raw.prepare("INSERT INTO research_rounds (started_at, mode, trigger, runner, status) VALUES ('2026-01-01', 'x', 'x', 'x', 'done')").run().lastInsertRowid;
  const task = db.raw.prepare("INSERT INTO research_tasks (round_id, lead_id, group_id, runner, status, ended_at) VALUES (?, 'both', 'both', 'x', 'done', ?)").run(round, new Date(Date.now() - 6e5).toISOString()).lastInsertRowid;
  assert.deepEqual(taken(db), ['s2']);
  const w = why(db, 'both');
  assert.match(w.reason, /^north archive: resting until .*; the rest was looked at in the last day$/);
  assert.ok(Date.parse(w.until) > Date.now());
  db.raw.prepare('UPDATE research_tasks SET ended_at = ? WHERE id = ?').run(new Date(Date.now() - 2 * 864e5).toISOString(), task);
  assert.deepEqual(taken(db), ['both', 's2'], 'two days later it is tried again');
  db.raw.prepare("UPDATE research_tasks SET ended_at = ?").run(new Date().toISOString());
  db.raw.exec('DELETE FROM source_requests');
  assert.deepEqual(taken(db), ['both', 's2'], 'and as soon as the archive is open');
  db.close();
});

test('a lead that names no archive comes after the others of its priority', () => {
  const db = plan([['unknown', 2, null], ['s2', 2, 'south.example'], ['w3', 3, 'west.example']]);
  assert.deepEqual(taken(db), ['s2', 'unknown', 'w3']);
  db.close();
});

test('the brief says which archive could not be used when the task was made', async () => {
  const db = plan([['both', 1, 'north.example, south.example']], { north: { cooldownSec: 3600 } });
  ask(db, 'north', 1, 0, 77);
  const r = await O.startRound(db, { max: 1 });
  const brief = O.getTask(db, r.tasks[0].id).brief_md;
  assert.match(brief, /north archive[^\n]*\n {2}Not when this task was made: resting until/);
  assert.doesNotMatch(brief, /south archive[^\n]*\n {2}Not when/);
  db.close();
});

test('the directions the owner put first go before the rest, in their order; a lead they set first themselves before those', () => {
  const db = plan([['a1', 1, 'north.example'], ['a2', 2, 'north.example']]);
  S.upsertArea(db, { id: 'b', title: 'Another branch', line: 'one' });
  S.upsertArea(db, { id: 'c', title: 'A theme', line: 'two' });
  S.upsertLead(db, 'b', { id: 'b1', title: 'Lead b1', priority: 3, where: 'west.example' });
  S.upsertLead(db, 'c', { id: 'c1', title: 'Lead c1', priority: 3, where: 'south.example' });
  S.upsertLead(db, 'c', { id: 'c2', title: 'Lead c2', priority: 2, where: 'south.example' });
  assert.deepEqual(taken(db, 5), ['a1', 'c2', 'a2', 'b1', 'c1']);
  assert.deepEqual(setFocus(db, ['line:two', 'area:b', 'line:two'], { by: 'user:1' }), [{ ref: 'line:two', title: 'two' }, { ref: 'area:b', title: 'Another branch' }]);
  assert.deepEqual(taken(db, 5), ['c2', 'c1', 'b1', 'a1', 'a2']);
  S.upsertLead(db, 'a', { ...S.getLead(db, 'a2'), priority: 1, prioritySet: true });
  assert.deepEqual(taken(db, 5), ['a2', 'c2', 'c1', 'b1', 'a1']);
  // an archive that is closed does not hold the round up
  S.setSourceState(db, 'south', 'blocked', { blockedUntil: new Date(Date.now() + 36e5).toISOString() });
  assert.deepEqual(taken(db, 5), ['a2', 'b1', 'a1']);
  assert.match(planBriefText(db), /directions the owner put first[\s\S]*"line":"two"[\s\S]*"area":"b"/);
  // what is not in the plan (any more) is refused, and left out
  assert.throws(() => setFocus(db, ['area:nowhere'], { by: 'user:1' }), /no area:nowhere/);
  db.raw.exec("DELETE FROM research_areas WHERE id = 'b'");
  assert.deepEqual(focusList(db).map((f) => f.ref), ['line:two']);
  setFocus(db, [], { by: 'user:1' });
  assert.doesNotMatch(planBriefText(db), /put first/);
  db.close();
});

test('a page asks for a password when it shows a field for one, not when a document viewer has a closed box for it', () => {
  const field = '<input type="password" name="p">';
  assert.ok(asksPassword(`<form>${field}</form>`));
  assert.ok(asksPassword(`<dialog id="signin" open>${field}</dialog>`));
  assert.ok(asksPassword(`<dialog id="help">Help</dialog><form>${field}</form>`));
  assert.ok(!asksPassword(`<dialog id="passwordDialog"><input type="password" id="password" class="toolbarField"></dialog>`));
  assert.ok(!asksPassword('<div id="passwordOverlay" class="hidden"><input type="password" id="password" class="toolbarField"></div>'));
});

test('a round can leave an archive out: its leads wait, others go ahead, and its researchers cannot open it', async () => {
  const db = plan([['n1', 1, 'north.example'], ['about', 1, 'south.example, the same book', { title: 'Read the book at the north archive' }], ['only', 1, null, { title: 'Read the register at the north archive' }], ['w3', 3, 'west.example']], { north: { maxParallelTasks: 3 } });
  assert.deepEqual(taken(db).sort(), ['about', 'n1', 'only']);
  db.setSetting('research.allowPrivateHosts', '1');   // made-up addresses are not looked up
  db.setSetting('research.browser', '1');
  const start = (without) => callTool(db, 'start_round', { without }, { agentsDir: AGENT_DIR });
  assert.match((await start(['east archive'])).text, /no archive called "east archive"/);
  const r = await start('["north archive"]');
  assert.match(r.text, /^Left out of this round: north archive\.\nRound \d+ started with 2 task/);
  const task = db.raw.prepare("SELECT id FROM research_tasks WHERE lead_id = 'about'").get().id;
  assert.deepEqual(db.raw.prepare('SELECT lead_id FROM research_tasks ORDER BY id').all().map((x) => x.lead_id), ['about', 'w3']);
  assert.match((await callTool(db, 'get_task', { task_id: task })).text, /north archive\*\* \(north\.example\): left out of this round/);
  for (const [tool, args] of [['fetch_page', {}], ['browser_visit', {}], ['fetch_image', { name: 'x.jpg' }]]) {
    const x = await callTool(db, tool, { task_id: task, url: 'https://north.example/12', ...args });
    assert.ok(x.isError);
    assert.match(x.text, /north archive is left out of this round/, tool);
  }
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM source_requests').get().n, 0);
  assert.match(O.selectLeads(db, { without: ['north'] }).skipped.find((x) => x.lead.id === 'n1').reason, /left out of this round/);
  db.close();
});
