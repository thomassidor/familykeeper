// Questions to the owner: only what nobody else can answer, and answers with photos. Made-up people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import sharp from 'sharp';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import * as S from '../core/research/store.mjs';
import * as O from '../core/research/orchestrator.mjs';
import { callTool } from '../core/research/tools.mjs';
import { queueViews } from '../core/research/queue.mjs';
import { applyChanges } from '../core/imports.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

function base(name) {
  const file = path.join(tmpdir(name), 'q.fkdb'), db = openDb(file);
  loadDemo(db); storeTree(db, { actor: 'cli' });
  for (const t of ['proposals', 'lead_sources', 'research_leads', 'research_areas']) db.raw.exec(`DELETE FROM ${t}`);
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'The Hartwells', status: 'active', people: ['I1'] });
  S.upsertLead(db, 'a', { id: 'diary', title: 'The diary', state: 'ready', priority: 1, people: ['I2'] });
  return { db, file };
}

test('the research asks only what nobody else can answer, with steps', async () => {
  const { db } = base('questions');
  const id = (await O.startRound(db, { max: 1 })).tasks[0].id;
  const ask = (x) => callTool(db, 'ask_owner', { task_id: id, ...x });
  const no = async (x, re) => { const r = await ask(x); assert.ok(r.isError, r.text); assert.match(r.text, re); };
  await no({ question: 'Who kept the diary?' }, /only the owner can answer/);
  await no({ question: 'Can you save the record at archive.example/9?', only: 'knows' }, /not sent to websites[\s\S]*open question/);
  await no({ question: 'Do you have the diary?', only: 'has', steps: ['Open https://archive.example/9'] }, /not sent to websites/);
  await no({ question: 'Do you have the diary?', only: 'has' }, /in steps/);
  assert.equal(S.listProposals(db, 'open').length, 0);
  assert.match((await ask({ question: 'Do you have the diary?', only: 'has', steps: ['Look in the box with letters.', ' Photograph the  first page. '] })).text, /Asked/);
  assert.match((await ask({ question: 'Will you order the certificate?', only: 'pays', steps: ['Order it at archive.example.'] })).text, /Asked/);
  assert.deepEqual(S.listProposals(db, 'open').find((p) => p.payload.only === 'has').payload.steps, ['Look in the box with letters.', 'Photograph the first page.']);
  db.close();
});

test('an answer can have photos, which the next researcher sees; an older question becomes a lead', async (t) => {
  const { db, file } = base('questions-site');
  const add = (payload) => S.addProposal(db, { kind: 'question', title: payload.question, payload: { lead: 'diary', ...payload } });
  const has = add({ question: 'Do you have the diary?', only: 'has', steps: ['Look.'] }), old = add({ question: 'Can you open the record of the marriage?', where: 'film 12, page 9', why: 'It names his father.' });
  S.upsertSource(db, { id: 'members', name: 'Members only', domains: ['members.example'], state: 'blocked', access: 'owner' });
  const member = add({ question: 'Can you sign in to Members only again?', only: 'pays', steps: ['Sign in.'], signIn: 'members' });
  const { createAuth } = await import('../server/auth.mjs');
  const auth = createAuth(db);
  const admin = (await auth.addUser({ name: 'Owner', role: 'admin' })).code, guest = (await auth.addUser({ name: 'Cousin', role: 'viewer' })).code;
  db.close();
  const srv = await startServer(file);
  t.after(() => srv.stop());
  const Cookie = await signIn(srv.base, admin), other = await signIn(srv.base, guest);
  const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#886644' } }).jpeg().toBuffer();
  const call = async (p, method, body, cookie = Cookie) => { const r = await fetch(`${srv.base}${p}`, { method, headers: { Cookie: cookie, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) }, body }); return [r.status, await r.json().catch(() => null)]; };
  const photos = (id) => `/api/admin/research/proposals/${id}/photos?name=`;
  assert.equal((await call(`${photos(has)}notes.exe`, 'PUT', jpg))[0], 415);
  assert.equal((await call(`${photos(has)}first.jpg`, 'PUT', jpg, other))[0], 403);
  const [status, sent] = await call(`${photos(has)}First%20page.jpg`, 'PUT', jpg);
  assert.equal(status, 200, JSON.stringify(sent));
  assert.equal((await call(`${photos(has)}First%20page.jpg`, 'PUT', jpg))[1].files.length, 1, 'sent twice, kept once');
  assert.equal((await call(`/api/admin/research/proposals/${has}/approve`, 'POST', '{"note":""}'))[0], 200);
  assert.equal((await call(`${photos(has)}late.jpg`, 'PUT', jpg))[0], 409);
  const see = async (cookie) => (await fetch(`${srv.base}/data/${sent.files[0].file}`, { headers: { Cookie: cookie } })).status;
  assert.deepEqual([await see(Cookie), await see(other)], [200, 404]);
  const [s2, made] = await call(`/api/admin/research/proposals/${old}/research`, 'POST', '{}');
  assert.equal(s2, 200, JSON.stringify(made));
  assert.equal((await call('/api/admin/research/sources/members', 'PUT', '{"state":"ok"}'))[0], 200);
  await srv.stop();

  const after = openDb(file);
  const lead = S.getLead(after, made.lead);
  assert.deepEqual([lead.state, lead.where, lead.people], ['ready', 'film 12, page 9', ['I2']]);
  assert.match(lead.why, /names his father/);
  assert.equal(S.getProposal(after, old).state, 'rejected');
  assert.equal(S.getProposal(after, member).state, 'approved', 'an archive opened by hand: the owner has signed in');
  assert.match(O.writeBrief(after, { taskId: 1, lead: S.getLead(after, 'diary'), group: 'g' }), new RegExp(`Do you have the diary\\?" Answer[^\\n]*1 photo\\(s\\)[^\\n]*question_id ${has}`));
  const r = await callTool(after, 'get_answer', { question_id: has });
  assert.equal(r.image?.mimeType, 'image/jpeg', r.text);
  assert.match((await callTool(after, 'get_answer', { question_id: has, photo: 2 })).text, /no photo 2/);
  after.close();
});

test('a question about a picture shows it', async () => {
  const { db } = base('questions-picture');
  const { id, group_id } = db.raw.prepare('SELECT id, group_id FROM research_tasks WHERE id = ?').get((await O.startRound(db, { max: 1 })).tasks[0].id);
  const ask = (x) => callTool(db, 'ask_owner', { task_id: id, only: 'knows', question: 'Do you recognise anyone in the photograph?', ...x });
  const f = (n, title, images) => ({ id: `${group_id}-f${n}`, title, kind: 'image', confidence: 'possible', images, sources: [{ title: 'The mill paper' }] });
  const list = [f(1, 'A photograph of the mill workers', ['mill.jpg']), f(2, 'The mill closed', [])];
  for (const finding of list) db.raw.prepare("INSERT INTO research_staging (task_id, kind, payload, created_at) VALUES (?, 'finding', ?, ?)").run(id, JSON.stringify({ person: 'I1', finding }), new Date().toISOString());
  assert.match((await ask({})).text, /do not see the picture[\s\S]*-f1, "A photograph of the mill workers"/);
  assert.match((await ask({ shows: [`${group_id}-f2`] })).text, /No finding with an image/);
  assert.match((await ask({ shows: `${group_id}-f2` })).text, /No finding with an image/, 'one id, not in a list');
  assert.match((await ask({ shows: `["${group_id}-f1"]` })).text, /Asked/, 'the list as text');
  assert.match((await ask({ question: 'Who took the pictures at home?', shows: '[]' })).text, /Asked/, 'about none of them');
  assert.match((await ask({ question: 'What was the mill called?' })).text, /Asked/);

  // the task is over: its findings are the group, with the pictures as files
  const stored = list.map((x) => ({ ...x, images: x.images.map((n) => ({ file: `images/${group_id}/${n}`, caption: 'The mill' })) }));
  applyChanges(db, [{ path: `research/${group_id}.json`, bytes: JSON.stringify({ group: group_id, summary: 'x', people: { I1: { findings: stored } } }) },
    { path: `research/images/${group_id}/mill.jpg`, bytes: Buffer.from('jpg') }], { actor: 'agent:task-1', action: 'x' });
  const older = S.addProposal(db, { kind: 'question', title: 'x', payload: { question: 'Is one of the people in the photographs your grandfather?', only: 'knows', group: group_id } });
  const t = JSON.parse(treeJson(db).json), open = S.listProposals(db, 'open');
  const { views } = queueViews(db, { vfs: dbVfs(db), people: t.people, families: t.families, merged: {}, proposals: open });
  const shown = (p) => (views[p.id].shows || []).map((x) => [x.id, x.images[0].local]);
  const mill = [[`${group_id}-f1`, `research/images/${group_id}/mill.jpg`]];
  assert.deepEqual(shown(open.find((p) => p.payload.question.startsWith('Do you'))), mill);
  assert.deepEqual(shown({ id: older }), mill, 'asked before a question could say what it shows');
  assert.deepEqual(open.filter((p) => /^(Who took|What was)/.test(p.payload.question)).map(shown), [[], []]);
  db.close();
});
