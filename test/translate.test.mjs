// What waits for review, translated (core/research/translate.mjs). On the demo family, with made-up findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openDb } from '../core/db.mjs';
import { loadDemo } from '../core/demo.mjs';
import { dbVfs } from '../core/vfs.mjs';
import { treeJson } from '../core/materialize.mjs';
import * as S from '../core/research/store.mjs';
import { applyChanges } from '../core/imports.mjs';
import { treeTranslations, untranslated } from '../core/research/translate.mjs';
import { mapTreeTexts } from '../site/js/tree-texts.js';
import { callTool } from '../core/research/tools.mjs';
import { createAuth } from '../server/auth.mjs';
import { tmpdir, startServer, signIn } from './helpers.mjs';

const read = (text) => text.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

test('what waits is translated beside what was written, and the review page shows it', async (t) => {
  const file = path.join(tmpdir('translate'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  db.raw.exec('DELETE FROM proposals');
  db.setSetting('site.languages', 'Danish, en');
  const person = Object.keys(JSON.parse(treeJson(db).json).people)[0];
  const finding = { id: 'made-up-f1', title: 'A census of 1901: born 6 February 1861', description: 'He was a baker [made-up-f1].', kind: 'fact', confidence: 'probable', quote: 'Baker, own account', sources: [] };
  const doc = JSON.stringify({ people: { [person]: { findings: [finding] } } });
  dbVfs(db).write('research/made-up.json', doc);
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'A branch', question: 'Who?', status: 'active' });
  S.upsertLead(db, 'a', { id: 'shop', title: 'The name of the shop', state: 'ready', priority: 1, people: [person] });
  S.upsertLead(db, 'a', { id: 'copy', title: 'Order a copy', state: 'needs-human', priority: 1, why: 'It names his parents.', people: [person] });
  const fix = S.addProposal(db, { kind: 'tree-fix', title: 'A fix', payload: { person, group: 'made-up', finding: 'made-up-f1', conflict: 'The tree says 1862.', change: { fields: { nickname: 'Bo' } }, confidence: 'probable' } });
  const ask = S.addProposal(db, { kind: 'question', title: 'What was the shop called?', payload: { question: 'What was the shop called?', lead: 'shop', only: 'has', steps: ['Look in the album.', 'Write the name.'] } });
  S.addProposal(db, { kind: 'new-lead', title: 'New lead: not on that page', payload: { title: 'Not on that page' } });

  const waiting = async () => (await Promise.all(['tree-fix', 'question', 'check-finding', 'help'].map((kind) => callTool(db, 'texts_to_translate', { kind, language: 'da' })))).map((x) => x.text).join('\n');
  const first = { text: await waiting() };
  assert.match(first.text, /da: Danish/);
  assert.match(first.text, /An explanation of a word of the language you translate into is not needed there/);
  const texts = Object.assign({}, ...read(first.text).map((x) => x.texts)), id = (s) => Object.keys(texts).find((k) => texts[k] === s);
  assert.deepEqual(Object.values(texts).sort(), ['A census of 1901: born 6 February 1861', 'He was a baker [made-up-f1].', 'It names his parents.', 'Look in the album.', 'Order a copy', 'The name of the shop', 'The tree says 1862.', 'What was the shop called?', 'Write the name.'],
    'every text once; not the quote, and not what waits on another page');
  assert.equal(read((await callTool(db, 'texts_to_translate', { kind: 'help', language: 'da' })).text).length, 1);

  const save = async (list) => (await callTool(db, 'save_translations', { translations: list.map(([s, text]) => ({ id: id(s) || s, text })) })).text;
  const refused = await save([['The tree says 1862.', 'Træet siger noget andet.'], ['He was a baker [made-up-f1].', 'Han var bager.'], ['Order a copy', ' '], ['da-0000', 'Hej'], ['de-0000', 'Hallo']]);
  assert.match(refused, /^0 saved/);
  for (const why of [/leaves out 1862/, /leaves out \[made-up-f1\]/, /it is empty/, /no text with this id/]) assert.match(refused, why);
  const danish = { 'A census of 1901: born 6 February 1861': 'En folketælling fra 1901: født 6. februar 1861', 'He was a baker [made-up-f1].': 'Han var bager [made-up-f1].', 'It names his parents.': 'Den nævner hans forældre.', 'Look in the album.': 'Se i albummet.', 'Order a copy': 'Bestil en kopi',
    'The name of the shop': 'Butikkens navn', 'The tree says 1862.': 'Træet siger 1862.', 'What was the shop called?': 'Hvad hed butikken?', 'Write the name.': 'Skriv navnet.' };
  assert.equal(await save(Object.entries(danish)), '9 saved.');
  assert.equal(read(await waiting()).length, 0);
  assert.equal(dbVfs(db).json('research/made-up.json').people[person].findings[0].title, finding.title, 'the finding itself is as it was');
  assert.equal(S.getProposal(db, ask).payload.question, 'What was the shop called?');

  const admin = await createAuth(db).addUser({ name: 'owner', role: 'admin' });
  const srv = await startServer(file);
  t.after(() => { srv.stop(); db.close(); });
  const cookie = await signIn(srv.base, admin.code);
  const page = async (lang = 'da') => (await fetch(`${srv.base}/api/review?lang=${lang}`, { headers: { Cookie: cookie } })).json();
  let r = await page();
  const f = r.queue.views[fix].finding, q = r.proposals.find((p) => p.id === ask).payload;
  assert.deepEqual([f.title, f.description, f.quote], ['En folketælling fra 1901: født 6. februar 1861', 'Han var bager [made-up-f1].', finding.quote]);
  assert.equal(r.proposals.find((p) => p.id === fix).payload.conflict, 'Træet siger 1862.');
  assert.deepEqual([q.question, q.steps], ['Hvad hed butikken?', ['Se i albummet.', 'Skriv navnet.']]);
  assert.equal(r.leads.find((l) => l.id === 'shop').title, 'Butikkens navn');
  assert.deepEqual([r.help[0].title, r.help[0].why], ['Bestil en kopi', 'Den nævner hans forældre.']);

  // a text that changes is shown as it is now, and waits for a translation again
  S.setProposalPayload(db, ask, { ...S.getProposal(db, ask).payload, question: 'What was the bakery called?' });
  r = await page();
  assert.equal(r.proposals.find((p) => p.id === ask).payload.question, 'What was the bakery called?');
  assert.deepEqual(read(await waiting()).flatMap((x) => Object.values(x.texts)), ['What was the bakery called?']);
  // and in another language there is none yet
  assert.equal((await page('en')).help[0].title, 'Order a copy');
});

test('the background of the research and the notes on events are translated too', async () => {
  const file = path.join(tmpdir('translate-background'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  db.setSetting('site.languages', 'Danish, en');
  const tree = JSON.parse(treeJson(db).json), [person] = Object.keys(tree.people);
  applyChanges(db, [{ path: 'research/made-up.json', bytes: JSON.stringify({ group: 'made-up', people: {}, context: [{ title: 'Why people left the made-up valley', text: 'The harvest failed, and the mill closed for good.', appliesTo: [person], sources: [] }],
    places: [{ name: 'Madeupton', note: 'This was a village with a church and a mill.', appliesTo: [person] }] }) }], { actor: 'test' });
  const waiting = untranslated(db, { language: 'da', max: Infinity }).items.flatMap((x) => Object.entries(x.texts));
  const danish = [['Why people left the made-up valley', 'Hvorfor folk forlod den opdigtede dal'], ['The harvest failed, and the mill closed for good.', 'Høsten slog fejl, og møllen lukkede for altid.'], ['This was a village with a church and a mill.', 'Det var en landsby med kirke og mølle.']];
  const translations = [];
  for (const [s, text] of danish) { const at = waiting.find(([, x]) => x === s)?.[0]; assert.ok(at, s); translations.push({ id: at, text }); }
  assert.match((await callTool(db, 'save_translations', { translations })).text, /^3 saved/);
  const now = JSON.parse(treeJson(db).json), say = treeTranslations(db, now, 'da');
  mapTreeTexts(now, (s) => say[s] ?? s);
  const c = now.research.context.find((x) => x.group === 'made-up'), pl = now.research.places.find((x) => x.name === 'Madeupton');
  assert.deepEqual([c.title, c.text, c.written.title, pl.note], [danish[0][1], danish[1][1], danish[0][0], danish[2][1]]);

  // a note on an event of somebody, and on a marriage
  const t = { people: { A: { id: 'A', events: [{ type: 'residence', note: 'Over the shop' }] } }, families: { F: { husband: 'A', wife: 'B', events: [{ type: 'marriage', note: 'At home' }] } } }, seen = [];
  mapTreeTexts(t, (s, x) => { seen.push([s, x.kind, x.people]); return s; });
  assert.deepEqual(seen, [['Over the shop', 'story', ['A']], ['At home', 'story', ['A', 'B']]]);
  db.close();
});

test('the research plan is translated last, and Research runs shows it', async (t) => {
  const file = path.join(tmpdir('translate-plan'), 'demo.fkdb'), db = openDb(file);
  loadDemo(db);
  db.raw.exec('DELETE FROM proposals; DELETE FROM research_leads; DELETE FROM research_areas');
  db.setSetting('site.languages', 'Danish, en');
  const people = JSON.parse(treeJson(db).json).people, [person] = Object.keys(people).filter((id) => people[id].deceased);
  S.upsertArea(db, { id: 'a', kind: 'branch', title: 'The family of the baker', question: 'Where did they come from before the mill?', status: 'active' });
  S.upsertLead(db, 'a', { id: 'open', title: 'Find the marriage of the baker', state: 'someday', priority: 2, why: 'It would name both of the fathers.', people: [person] });
  S.upsertLead(db, 'a', { id: 'shut', title: 'Find the baptism of the baker', state: 'done', priority: 2, why: 'It was not known where he was born.', people: [person] });
  const add = S.addProposal(db, { kind: 'new-lead', title: 'New lead: the will', payload: { area: 'a', title: 'Is there a will of the baker?', why: 'His children sold the shop together.' } });
  const got = read((await callTool(db, 'texts_to_translate', { kind: 'plan', language: 'da' })).text), texts = Object.assign({}, ...got.map((x) => x.texts));
  assert.deepEqual(Object.values(texts), ['The family of the baker', 'Where did they come from before the mill?', 'Is there a will of the baker?', 'His children sold the shop together.', 'Find the marriage of the baker', 'It would name both of the fathers.', 'Find the baptism of the baker'],
    'of a lead that is finished only the title');
  const danish = Object.entries(texts).map(([id, s]) => ({ id, text: `Dansk: ${s}` }));
  assert.match((await callTool(db, 'save_translations', { translations: danish })).text, /^7 saved/);
  assert.equal(S.getLead(db, 'open').title, 'Find the marriage of the baker', 'the lead itself is as it was');

  const admin = await createAuth(db).addUser({ name: 'owner', role: 'admin' });
  const srv = await startServer(file);
  t.after(() => { srv.stop(); db.close(); });
  const cookie = await signIn(srv.base, admin.code);
  const page = async (lang) => (await fetch(`${srv.base}/api/admin/research?lang=${lang}`, { headers: { Cookie: cookie } })).json();
  const da = await page('da'), en = await page('en'), [area] = da.plan.areas, lead = (id) => area.leads.find((l) => l.id === id);
  assert.deepEqual([area.title, area.question, lead('open').title, lead('open').why, lead('shut').title], ['Dansk: The family of the baker', 'Dansk: Where did they come from before the mill?', 'Dansk: Find the marriage of the baker', 'Dansk: It would name both of the fathers.', 'Dansk: Find the baptism of the baker']);
  assert.equal(da.orchestrator.proposals.find((p) => p.id === add).payload.title, 'Dansk: Is there a will of the baker?');
  assert.equal(en.plan.areas[0].leads.find((l) => l.id === 'open').title, 'Find the marriage of the baker');
});
