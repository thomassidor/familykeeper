// Rounds with the research browser: what they take, and the passes the site signs for it. The browser itself is buildbox's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { ownBrowserKey } from '../core/research/fetcher.mjs';
import sharp from 'sharp';
import { callTool, keepShown } from '../core/research/tools.mjs';
import { isPicturePath, offerPicture, takeOffer } from '../core/research/shown-picture.mjs';
import { AGENTS, installAgents } from '../core/research/agents.mjs';
import { openDb } from '../core/db.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { tmpdir } from './helpers.mjs';

process.env.FAMILYKEEPER_AGENTS_DIR = tmpdir('agents');
installAgents(process.env.FAMILYKEEPER_AGENTS_DIR);

/** What buildbox's browser does with a pass (browser/pass.mjs there). */
function opened(publicKey, pass) {
  const [body, sig] = pass.split('.');
  assert.ok(crypto.verify(null, Buffer.from(body), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' }), Buffer.from(sig, 'base64url')));
  const { u, d, e, n } = JSON.parse(Buffer.from(body, 'base64url').toString());
  assert.ok(e > Date.now() + 60_000 && e <= Date.now() + 180_000 && n.length > 10);
  return { url: u, domains: d };
}

function family() {
  const db = openDb(tmpdir('own-browser') + '/family.fkdb', { create: true });
  dbVfs(db).write('sources/family.ged', Buffer.from('0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Anna /Example/\n1 BIRT\n2 DATE 1850\n1 DEAT\n2 DATE 1901\n0 TRLR\n'));
  const site = (id, access) => S.upsertSource(db, { id, name: `The ${id}`, url: `https://${id}.example/`, domains: [`${id}.example`], access, state: 'ok', policy: { minIntervalSec: 0, maxPerTask: 20, maxParallelTasks: 3, cooldownSec: 0, dailyCap: 100 } });
  site('signedin', 'owner'); site('elsewhere', 'login');
  S.upsertArea(db, { id: 'a', title: 'Area' });
  for (const id of ['signedin', 'elsewhere']) S.upsertLead(db, 'a', { id: `lead-${id}`, title: `Find the baptism of Anna in the ${id}`, where: `The ${id}`, people: ['I1'], state: 'ready', priority: 2 });
  db.setSetting('research.allowPrivateHosts', '1');
  return db;
}

test('a round with the research browser takes only sites the owner is signed in to there, and gives a pass for each page', async () => {
  const db = family();
  await assert.rejects(O.startRound(db, { browser: 'own' }), /research\.ownBrowser/);
  db.setSetting('research.ownBrowser', '1');
  db.setSetting('research.ownBrowserSites', 'https://www.signedin.example/, other.example');
  db.setSetting('research.browser', '1');   // the owner's Chrome, on another computer
  assert.deepEqual(O.selectLeads(db, { max: 5 }).take.map((x) => x.lead.id).sort(), ['lead-elsewhere', 'lead-signedin'], 'the owner\'s Chrome reads both, as before');
  assert.deepEqual(O.selectLeads(db, { max: 5, browser: 'none' }).take, []);

  const status = (await callTool(db, 'research_status', {})).text;
  assert.ok(status.includes(ownBrowserKey(db)) && /Signed in there: signedin\.example, other\.example/.test(status));
  const start = await callTool(db, 'start_round', { max_tasks: 5, browser: 'own' });
  assert.match(start.text, /familykeeper-researcher-own-browser/, start.text);
  assert.doesNotMatch(start.text, /Claude in Chrome/);
  const tasks = db.raw.prepare('SELECT * FROM research_tasks').all();
  assert.deepEqual(tasks.map((t) => [t.lead_id, t.browser]), [['lead-signedin', 'own']]);
  const task_id = tasks[0].id, brief = (await callTool(db, 'get_task', { task_id })).text;
  assert.match(brief, /You have the research browser/);
  assert.match(brief, /new results in the same page\*\* counts as a page too/);
  assert.match(brief, /from_browser: true, and give the pass it returns to \*\*look\*\* as/);
  assert.match(brief, /\*\*A PDF\*\* is fetched once[^]*\*\*act\*\* clicks/);
  assert.doesNotMatch(brief, /Claude in Chrome/);

  const visit = await callTool(db, 'browser_visit', { task_id, url: 'https://signedin.example/book?page=4' });
  const pass = /^pass: (\S+)$/m.exec(visit.text)?.[1];
  assert.deepEqual(opened(ownBrowserKey(db), pass), { url: 'https://signedin.example/book?page=4', domains: ['signedin.example'] });
  const no = await callTool(db, 'browser_visit', { task_id, url: 'https://elsewhere.example/tree' });
  assert.ok(no.isError && /has not signed in to it in the research browser/.test(no.text), no.text);
  assert.ok(!/^pass:/m.test(no.text));

  await callTool(db, 'report_block', { task_id, url: 'https://signedin.example/login', what: 'a sign-in page', signed_out: true });
  const asked = db.raw.prepare("SELECT payload FROM proposals WHERE id = ?").get(S.signInQuestion(db, 'signedin'));
  assert.match(JSON.parse(asked.payload).question, /in the research browser/);
  db.close();
});

test('a page may go by way of the sign-in address of the site the owner named, and nowhere else', async () => {
  const db = family();
  db.setSetting('research.ownBrowser', '1');
  db.setSetting('research.ownBrowserSites', 'signedin.example, agency.example');
  for (const id of ['maps', 'data']) S.upsertSource(db, { ...S.getSource(db, 'signedin'), id, name: `The ${id}`, url: `https://${id}.agency.example/`, domains: [`${id}.agency.example`], access: 'open' });
  const task_id = (await O.startRound(db, { browser: 'own', max: 1 })).tasks[0].id;
  const leads = async (url) => opened(ownBrowserKey(db), /^pass: (\S+)$/m.exec((await callTool(db, 'browser_visit', { task_id, url })).text)?.[1]).domains;
  assert.deepEqual(await leads('https://maps.agency.example/'), ['maps.agency.example', 'agency.example'], 'its sign-in is at another host of the agency');
  assert.deepEqual(await leads('https://signedin.example/a'), ['signedin.example']);
  // a site the owner did not name leads to its own addresses only, also when its name ends alike
  S.upsertSource(db, { ...S.getSource(db, 'maps'), id: 'alike', name: 'The other', url: 'https://notagency.example/', domains: ['notagency.example'] });
  assert.deepEqual(await leads('https://notagency.example/'), ['notagency.example']);
  // part of the site is off limits: a redirect is not the way around that
  S.upsertSource(db, { ...S.getSource(db, 'data'), access: 'forbidden' });
  db.setSetting('research.forbiddenDomains', 'data.agency.example');
  assert.deepEqual(await leads('https://maps.agency.example/2'), ['maps.agency.example']);
  db.close();
});

test('a scan in a viewer without an image address is kept as the browser shows it, once and only for its own task', async () => {
  const db = family(), site = 'https://family.example', url = 'https://papers.example/page/7?q=a b', jpeg = await sharp({ create: { width: 900, height: 400, channels: 3, background: '#eee' } }).jpeg().toBuffer();
  db.setSetting('research.ownBrowser', '1');
  db.setSetting('research.ownBrowserSites', 'signedin.example');
  S.upsertSource(db, { ...S.getSource(db, 'signedin'), id: 'papers', name: 'The papers', url: 'https://papers.example/', domains: ['papers.example'], access: 'open' });
  const r = await O.startRound(db, { browser: 'own', max: 1 }), task_id = r.tasks[0].id;
  const ask = (more = {}, ctx = { site }) => callTool(db, 'fetch_image', { task_id, url, name: 'notice.jpg', description: 'A notice', from_browser: true, ...more }, ctx);

  assert.match((await ask()).text, /has not opened that page in the browser/);
  await callTool(db, 'browser_visit', { task_id, url });
  assert.match((await ask({}, {})).text, /only be kept when the research goes through the site/);
  assert.match((await ask({ name: 'notice.png' })).text, /kept as notice\.jpg/, 'what the browser sends is a JPEG');
  assert.match((await ask({ crop: { left: 0, top: 0, width: 1, height: 1 } })).text, /Leave out crop/);
  // what the owner sees with a sign-in of their own is not kept
  await callTool(db, 'browser_visit', { task_id, url: 'https://signedin.example/tree' });
  assert.match((await ask({ url: 'https://signedin.example/tree' })).text, /shows this to the owner only/);

  const pass = /^keep: (\S+)$/m.exec((await ask()).text)[1], { k, u, p, d } = JSON.parse(Buffer.from(pass.split('.')[0], 'base64url').toString());
  assert.deepEqual([k, p, d], ['keep', new URL(url).href, undefined]);
  opened(ownBrowserKey(db), pass);
  const at = new URL(u).pathname;
  assert.ok(u.startsWith(`${site}/shown/`) && isPicturePath(at));
  const offer = takeOffer(db, at);
  assert.equal(takeOffer(db, at), null, 'an address works once');
  await assert.rejects(keepShown(db, offer, Buffer.from('<html>')), /did not return an image/);
  assert.match(await keepShown(db, offer, jpeg), /^Kept as notice\.jpg \(900×400\)/);
  await assert.rejects(keepShown(db, offer, jpeg), /kept already/);
  const said = await callTool(db, 'record_finding', { task_id, person_id: 'I1', title: 'Anna in the paper', kind: 'event', description: 'A notice names her.', quote: 'Anna Example', confidence: 'probable', images: ['notice.jpg'], sources: [{ title: 'The paper', url }] });
  assert.match(said.text, /^Recorded/, said.text);
  assert.doesNotMatch(said.text, /keeps no image/);

  const old = offerPicture(db, { task: task_id, name: 'x.jpg', url }, Date.now() - 6 * 60_000);
  assert.equal(takeOffer(db, old), null, 'and only for a few minutes');
  // the owner's Chrome has no such pass
  db.raw.prepare('UPDATE research_tasks SET browser = NULL WHERE id = ?').run(task_id);
  assert.match((await ask({ name: 'other.jpg' })).text, /for rounds with the research browser/);
  db.close();
});

test('a round without a browser says so; the key for passes is a secret', async () => {
  const db = family();
  db.setSetting('research.browser', '1');
  S.upsertSource(db, { ...S.getSource(db, 'signedin'), access: 'open' });
  const r = await O.startRound(db, { browser: 'none', max: 1 });
  const no = await callTool(db, 'browser_visit', { task_id: r.tasks[0].id, url: 'https://signedin.example/x' });
  assert.match(no.text, /This round has no browser/);
  ownBrowserKey(db);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM settings WHERE key = 'research.ownBrowserKey'").get().n, 0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM secrets WHERE key = 'research.ownBrowserKey'").get().n, 1);
  const own = AGENTS['familykeeper-researcher-own-browser'].tools;
  assert.ok(own.includes('mcp__buildbox-browser__open') && own.includes('mcp__buildbox-browser__act') && !own.some((t) => /sign_in_page|forget|claude-in-chrome|Bash|WebFetch/.test(t)));
  db.close();
});

test('the agents are installed on a computer without a database, such as a box', () => {
  const dir = tmpdir('box'), env = { ...process.env };
  delete env.FAMILYKEEPER_AGENTS_DIR;
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('../bin/familykeeper.mjs', import.meta.url)), 'research', 'agents'], { cwd: dir, env, encoding: 'utf8' });
  assert.match(out, /7 agent definition/);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.claude', 'agents')).sort(), Object.keys(AGENTS).map((n) => `${n}.md`).sort());
  assert.deepEqual(fs.readdirSync(dir), ['.claude'], 'and no database was made');
});
