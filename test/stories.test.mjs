// Life stories: Claude writes one from what the site knows, the owner approves it, it is undone like any change.
// The demo family; nothing is fetched and no model is called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { storeTree } from '../core/tree-store.mjs';
import { treeJson } from '../core/materialize.mjs';
import { addMemory } from '../core/memories.mjs';
import { whatsNew } from '../core/whats-new.mjs';
import { treeToGedcom } from '../core/gedcom-export.mjs';
import { decideCertain } from '../core/research/orchestrator.mjs';
import * as S from '../core/research/store.mjs';
import { callTool } from '../core/research/tools.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const tree = (db) => JSON.parse(treeJson(db).json);

test('a life story: the material, the draft, the owner’s wording, the page, and the way back', async () => {
  const file = path.join(tmpdir('stories'), 'demo.fkdb');
  let db = openDb(file);
  loadDemo(db);
  storeTree(db, { actor: 'cli' });
  const people = Object.values(tree(db).people);
  const p = people.find((x) => x.isDeceased && (x.research?.findings || []).filter((f) => !f.rejected).length > 1);
  const living = people.find((x) => x.probablyLiving && x.birth?.date?.year > 1960);
  const f = p.research.findings[0];
  addMemory(db, { actor: 'user:1', name: 'Ada', role: 'viewer' }, { kind: 'person', subject: p.id, body: 'Always hummed at work.' });

  assert.match((await callTool(db, 'story_material', {})).text, new RegExp(`- ${p.id}: `));
  const m = (await callTool(db, 'story_material', { person_id: p.id })).text;
  for (const s of [`[${f.id}]`, 'Always hummed at work.', 'propose_story']) assert.ok(m.includes(s), s);
  for (const [name, args, re] of [
    ['story_material', { person_id: living.id }, /may be living/],
    ['propose_story', { person_id: living.id, story: 'x'.repeat(300) }, /may be living/],
    ['propose_story', { person_id: p.id, story: 'Short.' }, /too short/],
    ['propose_story', { person_id: p.id, story: `${'He worked hard. '.repeat(20)}[no-such-f9]` }, /no finding no-such-f9/],
    ['propose_story', { person_id: p.id, story: 'He worked hard. '.repeat(20) }, /which findings/],
  ]) { const r = await callTool(db, name, args); assert.ok(r.isError, name); assert.match(r.text, re); }

  const draft = `${'A long and busy life. '.repeat(12)}[${f.id}]\n\nThe second paragraph.`;
  assert.match((await callTool(db, 'propose_story', { person_id: p.id, story: draft })).text, /It waits for the owner/);
  assert.match((await callTool(db, 'propose_story', { person_id: p.id, story: `${draft} Better.` })).text, /took the place/);
  const open = S.listProposals(db, 'open').filter((x) => x.payload?.change?.fields?.story);
  assert.equal(open.length, 1);
  assert.ok(open[0].title.length < 200);
  assert.ok(!tree(db).people[p.id].story, 'nothing on the page before the owner says yes');
  await decideCertain(db, { by: 'user:1', ids: [open[0].id] });
  assert.equal(S.getProposal(db, open[0].id).state, 'open', 'no rule is ever certain of a story');
  const { createAuth } = await import('../server/auth.mjs');
  const { code } = await createAuth(db).addUser({ name: 'Owner', role: 'admin' });
  db.close();

  const srv = await startServer(file);
  try {
    const cookie = await signIn(srv.base, code);
    const r = await fetch(`${srv.base}/api/admin/research/proposals/${open[0].id}/approve`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: srv.base }, body: JSON.stringify({ story: `${draft} In my words.` }) });
    assert.equal(r.status, 200, await r.text());
  } finally { await srv.stop(); }

  db = openDb(file);
  assert.equal(tree(db).people[p.id].story, `${draft} In my words.`);
  assert.equal(whatsNew(db, { tree: tree(db) }).filter((x) => x.kind === 'story' && x.person === p.id).length, 1);
  const ged = treeToGedcom(tree(db)).replace(/\n\d CON[CT] ?/g, '');
  assert.ok(ged.includes('The second paragraph.') && !ged.includes(`[${f.id}]`), 'the export has the story without the ids');
  db.close();
});
