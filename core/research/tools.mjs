// The tools a researcher agent gets, and the tools that drive a round. Shared by the MCP server
// (Claude Code) and the Claude API runner. Each tool: { name, description, input (JSON schema),
// run(db, args, ctx) -> { text, image?, stop? } }. Throwing ToolError gives the agent its message.

import sharp from 'sharp';
import { treeJson } from '../materialize.mjs';
import { dbVfs } from '../vfs.mjs';
import { mediaStore } from '../media-store.mjs';
import { fetchForTask, htmlToText, titleOf, storeImage, ToolError } from './fetcher.mjs';
import { policy, personBlocked } from './policy.mjs';
import * as O from './orchestrator.mjs';
import * as S from './store.mjs';

const now = () => new Date().toISOString();
const PAGE = 20000;
const CONF = ['confirmed', 'probable', 'possible'];
const NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.(jpe?g|png|gif|webp|tiff?)$/i;

const tree = (db) => JSON.parse(treeJson(db).json);
const lifeOf = (p) => [p.birth?.date?.raw || p.birth?.date?.year, p.death?.date?.raw || p.death?.date?.year].map((x) => x || '?').join(' – ');
const normUrl = (u) => { try { const x = new URL(u); x.hash = ''; return x.href.replace(/\/$/, ''); } catch { return String(u); } };

function activeTask(db, id) {
  const t = O.getTask(db, Number(id));
  if (!t) throw new ToolError(`There is no research task ${id}. Use the task id from your brief.`);
  if (t.status === 'stopped') throw new ToolError(`This task was stopped: ${t.error || 'by the orchestrator'}. Call finish_task now with what you found.`, { stop: true });
  if (t.status === 'done' || t.status === 'failed') throw new ToolError(`Task ${id} has ended (${t.status}).`, { stop: true });
  if (t.status === 'ready') O.beginTask(db, t.id);
  return t;
}

const stage = (db, taskId, kind, payload, sha = null) =>
  Number(db.raw.prepare('INSERT INTO research_staging (task_id, kind, payload, sha256, created_at) VALUES (?, ?, ?, ?, ?)').run(taskId, kind, JSON.stringify(payload), sha, now()).lastInsertRowid);

/** URLs this task fetched (requested and redirected to). */
function fetchedUrls(db, taskId) {
  const out = new Set();
  for (const r of db.raw.prepare('SELECT url, note FROM source_requests WHERE task_id = ? AND status BETWEEN 200 AND 399').all(taskId)) {
    out.add(normUrl(r.url));
    if (r.note?.startsWith('→ ')) out.add(normUrl(r.note.slice(2)));
  }
  return out;
}

// pages already fetched in this process, so reading on (offset) costs no new request
const pageCache = new Map();
const cachePage = (key, v) => { pageCache.set(key, v); if (pageCache.size > 60) pageCache.delete(pageCache.keys().next().value); };

// ---------- the researcher's tools ----------

const T = 'The research task id from your brief.';
export const researcherTools = [
  {
    name: 'get_task',
    description: 'Start here: the brief for a research task (the question, the people, what was read already, the sources and their limits, the rules).',
    input: { type: 'object', properties: { task_id: { type: 'integer', description: T } }, required: ['task_id'] },
    run(db, { task_id }) {
      const t = activeTask(db, task_id);
      return { text: t.brief_md };
    },
  },
  {
    name: 'fetch_page',
    description: 'Fetch a web page through the archive rules (pacing, limits, logging). Returns the readable text with links and image addresses. Long pages come in parts: pass offset to read on (no new request). Waiting for the next free slot is normal.',
    input: { type: 'object', properties: { task_id: { type: 'integer', description: T }, url: { type: 'string' }, offset: { type: 'integer', description: 'Character offset for the next part of a long page.' } }, required: ['task_id', 'url'] },
    async run(db, { task_id, url, offset = 0 }, ctx = {}) {
      const t = activeTask(db, task_id);
      const key = `${t.id} ${normUrl(url)}`;
      let page = offset ? pageCache.get(key) : null;
      if (!page) {
        const r = await fetchForTask(db, { taskId: t.id, url, kind: 'page', fetchImpl: ctx.fetchImpl });
        const ct = r.contentType;
        let text;
        if (/html|xml/.test(ct) || (!ct && /^\s*</.test(r.body.slice(0, 200).toString()))) {
          const html = r.body.toString('utf8');
          text = `${titleOf(html) ? `# ${titleOf(html)}\n\n` : ''}${htmlToText(html, r.url)}`;
        } else if (/json|text/.test(ct)) text = r.body.toString('utf8');
        else if (/^image\//.test(ct)) text = `This address is an image (${ct}, ${r.body.length} bytes). Use fetch_image to look at it and keep it.`;
        else text = `This address returned ${ct || 'unknown content'} (${r.body.length} bytes), which cannot be shown as text.`;
        page = { status: r.status, url: r.url, text, loginRequired: r.loginRequired, source: r.source.name };
        cachePage(key, page);
      }
      const part = page.text.slice(offset, offset + PAGE);
      const more = page.text.length > offset + PAGE ? `\n\n[… ${page.text.length - offset - PAGE} more characters: call fetch_page again with offset ${offset + PAGE}]` : '';
      const head = `${page.url} — HTTP ${page.status} (${page.source})${page.loginRequired ? '\nThis page asks for a password. Research never logs in: use ask_owner if it matters.' : ''}\n\n`;
      return { text: head + part + more };
    },
  },
  {
    name: 'fetch_image',
    description: 'Fetch an image (a record page, gravestone, newspaper clipping, photo, map) through the archive rules, keep it for the research group, and look at it. Crop the relevant entry of a large page with crop (fractions 0–1 of the width and height). Name it like "1885-baptism-anna.jpg"; use that name in record_finding.',
    input: { type: 'object', properties: {
      task_id: { type: 'integer', description: T }, url: { type: 'string' },
      name: { type: 'string', description: 'File name: lower-case letters, digits, dots, dashes; ends in .jpg, .png, .gif, .webp or .tif.' },
      crop: { type: 'object', properties: { left: { type: 'number' }, top: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } }, description: 'Optional crop, as fractions of the image.' },
      description: { type: 'string', description: 'What the image shows.' },
    }, required: ['task_id', 'url', 'name'] },
    async run(db, { task_id, url, name, crop = null, description = null }, ctx = {}) {
      const t = activeTask(db, task_id);
      if (!NAME.test(name)) throw new ToolError('Give the image a file name of lower-case letters, digits, dots and dashes, ending in .jpg, .png, .gif, .webp or .tif.');
      const exists = db.raw.prepare("SELECT 1 FROM research_staging WHERE task_id = ? AND kind = 'image' AND json_extract(payload, '$.name') = ?").get(t.id, name);
      if (exists) throw new ToolError(`An image named ${name} is kept already in this task: choose another name.`);
      const r = await fetchForTask(db, { taskId: t.id, url, kind: 'image', fetchImpl: ctx.fetchImpl });
      const im = await storeImage(db, r.body, crop);
      const finalName = crop && !/\.jpe?g$/i.test(name) ? name.replace(/\.[a-z]+$/i, '.jpg') : name;
      stage(db, t.id, 'image', { name: finalName, url: r.url, meta: { source: r.url, description, width: im.width, height: im.height, crop: crop || undefined } }, im.sha);
      // a copy the model can read: at most 1600 px on the long side
      const blob = mediaStore(db).get(im.sha);
      const view = await sharp(blob, { failOn: 'none' }).resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      return { text: `Kept as ${finalName} (${im.width}×${im.height}${crop ? ', cropped' : ''}). Refer to it in record_finding images: ["${finalName}"].`, image: { data: view.toString('base64'), mimeType: 'image/jpeg' } };
    },
  },
  {
    name: 'get_person',
    description: 'Everything the tree says about a person: names, events, places, parents, partners, children, and earlier research findings.',
    input: { type: 'object', properties: { person_id: { type: 'string' } }, required: ['person_id'] },
    run(db, { person_id }) {
      const tr = tree(db);
      const p = tr.people[person_id];
      if (!p) throw new ToolError(`There is no person ${person_id}. Use search_tree to find ids.`);
      const blocked = personBlocked(policy(db), p);
      const fam = Object.values(tr.families);
      const nm = (id) => (id && tr.people[id] ? `${tr.people[id].name?.full || id} (${id}, ${lifeOf(tr.people[id])})` : null);
      const lines = [`# ${p.name?.full || person_id} (${person_id})`, blocked ? `MAY BE LIVING: ${blocked}. Do not research this person.` : null,
        p.sex ? `sex: ${p.sex}` : null,
        (p.otherNames || []).length ? `other names: ${p.otherNames.map((o) => o.full || o).join('; ')}` : null,
        ...(p.events || []).map((e) => [e.type, [e.value, e.date?.raw, e.placeLabel || e.place, e.note].filter(Boolean).join(', ')]).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
        ...(p.occupations || []).map((o) => `occupation: ${[o.title || o.name || o.original, o.place, o.years?.length ? o.years.join(', ') : o.date?.raw].filter(Boolean).join(', ')}`),
        ...(p.residences || []).map((r) => `residence: ${[r.place, r.years?.length ? r.years.join(', ') : null].filter(Boolean).join(', ')}`),
        ...Object.entries(p.attributes || {}).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`),
        p.about ? `about: ${String(p.about).slice(0, 1500)}` : null];
      for (const f of fam) {
        const parents = [f.husband, f.wife].filter(Boolean);
        if ((f.children || []).includes(person_id)) lines.push(`parents: ${parents.map(nm).join(' and ') || 'unknown'}`);
        const m = (f.events || []).find((e) => e.type === 'marriage');
        if (parents.includes(person_id)) lines.push(`partner: ${parents.filter((x) => x !== person_id).map(nm).join(', ') || 'unknown'}${m ? `, married ${[m.date?.raw, m.placeLabel || m.place].filter(Boolean).join(', ')}` : ''}; children: ${(f.children || []).map(nm).join('; ') || 'none known'}`);
      }
      const findings = p.research?.findings || [];
      if (findings.length) {
        lines.push('', '## Earlier findings');
        for (const f of findings.slice(0, 40)) lines.push(`- [${f.id}] ${f.title} (${f.confidence || '?'})${f.date?.raw ? `, ${f.date.raw}` : ''}${f.place ? `, ${f.place}` : ''}; sources: ${(f.sources || []).map((s) => s.url || s.citation || s.title).filter(Boolean).join(' | ')}`);
      }
      return { text: lines.filter((x) => x != null).join('\n') };
    },
  },
  {
    name: 'search_tree',
    description: 'Find people in the tree by name (any part, accents ignored), optionally with a birth year range or a place.',
    input: { type: 'object', properties: { query: { type: 'string' }, born_from: { type: 'integer' }, born_to: { type: 'integer' }, place: { type: 'string' } }, required: ['query'] },
    run(db, { query, born_from = null, born_to = null, place = null }) {
      const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/æ/g, 'ae');
      const words = fold(query).split(/\s+/).filter(Boolean);
      const hits = [];
      for (const [id, p] of Object.entries(tree(db).people)) {
        const names = fold([p.name?.full, p.name?.marriedSurname, ...(p.otherNames || []).map((o) => o.full || o)].join(' '));
        if (!words.every((w) => names.includes(w))) continue;
        const y = p.birth?.date?.year;
        if (born_from && (!y || y < born_from)) continue;
        if (born_to && (!y || y > born_to)) continue;
        if (place && !fold(JSON.stringify((p.events || []).map((e) => e.placeLabel || e.place))).includes(fold(place))) continue;
        hits.push(`- ${id}: ${p.name?.full} (${lifeOf(p)})${p.birth?.placeLabel ? `, born ${p.birth.placeLabel}` : ''}`);
        if (hits.length >= 40) break;
      }
      return { text: hits.length ? hits.join('\n') : 'No one in the tree matches.' };
    },
  },
  {
    name: 'get_group',
    description: 'What an earlier research group found (its summary, findings, open questions and searches without result).',
    input: { type: 'object', properties: { group: { type: 'string' } }, required: ['group'] },
    run(db, { group }) {
      const vfs = dbVfs(db);
      const md = vfs.text(`research/${String(group).replace(/[^a-z0-9-]/gi, '')}.md`);
      const json = vfs.json(`research/${String(group).replace(/[^a-z0-9-]/gi, '')}.json`);
      if (!md && !json) throw new ToolError(`There is no research group ${group}.`);
      return { text: (md || JSON.stringify(json, null, 1)).slice(0, 30000) };
    },
  },
  {
    name: 'record_finding',
    description: 'Record one finding about one person as soon as it is established. Every source URL must be a page or image fetched in this task; findings citing anything else are flagged for the owner. Returns the finding id.',
    input: { type: 'object', properties: {
      task_id: { type: 'integer', description: T }, person_id: { type: 'string', description: 'The tree id of the person the finding is about.' },
      title: { type: 'string' }, kind: { type: 'string', enum: ['event', 'fact', 'relative', 'context', 'image'] },
      eventType: { type: 'string' }, date: { type: 'object', properties: { raw: { type: 'string' }, iso: { type: 'string' } } }, place: { type: 'string' },
      description: { type: 'string' }, quote: { type: 'string' },
      relative: { type: 'object' }, confidence: { type: 'string', enum: CONF }, conflictsWith: { type: 'string' }, privateDetails: { type: 'boolean' },
      facts: { type: 'array', items: { type: 'object' } }, images: { type: 'array', items: { type: 'string' } },
      sources: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' }, repository: { type: 'string' }, citation: { type: 'string' }, accessed: { type: 'string' } } }, minItems: 1 },
    }, required: ['task_id', 'person_id', 'title', 'kind', 'confidence', 'sources'] },
    run(db, a) {
      const t = activeTask(db, a.task_id);
      const tr = tree(db);
      const person = tr.people[a.person_id];
      if (!person) throw new ToolError(`There is no person ${a.person_id} in the tree. Findings are about people in the tree; a new relative goes in relative {…} of a finding about someone in the tree.`);
      const blocked = personBlocked(policy(db), person);
      if (blocked) throw new ToolError(`${blocked}. Nothing is recorded.`);
      if (!a.title?.trim()) throw new ToolError('A finding needs a title.');
      if (!CONF.includes(a.confidence)) throw new ToolError(`confidence must be one of ${CONF.join(', ')}.`);
      if (!Array.isArray(a.sources) || !a.sources.length) throw new ToolError('Every finding needs at least one source.');
      if (a.sources.some((s) => !s?.url && !s?.citation)) throw new ToolError('Each source needs a url (of a page you fetched) or a citation (archive, volume, page).');
      const images = a.images || [];
      const kept = new Set(db.raw.prepare("SELECT json_extract(payload, '$.name') n FROM research_staging WHERE task_id = ? AND kind = 'image'").all(t.id).map((r) => r.n));
      const missing = images.filter((n) => !kept.has(n));
      if (missing.length) throw new ToolError(`Not kept in this task: ${missing.join(', ')}. Use fetch_image first, then refer to its name.`);

      const fetched = fetchedUrls(db, t.id);
      const unfetched = a.sources.filter((s) => s.url && !fetched.has(normUrl(s.url))).map((s) => s.url);
      const n = db.raw.prepare("SELECT COUNT(*) n FROM research_staging WHERE task_id = ? AND kind = 'finding'").get(t.id).n + 1;
      const id = `${t.group_id}-f${n}`;
      const { task_id, person_id, ...rest } = a;
      const finding = { id, ...rest, images, sources: a.sources.map((s) => ({ accessed: now().slice(0, 10), ...s })) };
      if (unfetched.length) finding.unverifiedSources = unfetched;
      stage(db, t.id, 'finding', { person: person_id, finding });
      return { text: `Recorded ${id}.${unfetched.length ? ` WARNING: not fetched in this task, so flagged for the owner: ${unfetched.join(', ')}. Cite pages you opened with fetch_page or fetch_image.` : ''}` };
    },
  },
  {
    name: 'record_no_result',
    description: 'Record a search that found nothing, so nobody repeats it.',
    input: { type: 'object', properties: { task_id: { type: 'integer', description: T }, source: { type: 'string' }, query: { type: 'string' }, note: { type: 'string' } }, required: ['task_id', 'source', 'query'] },
    run(db, { task_id, source, query, note = null }) {
      const t = activeTask(db, task_id);
      stage(db, t.id, 'no_result', { source, query, note, date: now().slice(0, 10) });
      return { text: 'Recorded.' };
    },
  },
  {
    name: 'record_note',
    description: 'Record something for the research group that is not a finding about one person: context (history of a place or event, with sources), a place (name, coordinates, notes), a data_note (possible duplicates or errors in the tree, with the ids), or an open_question (a specific next step).',
    input: { type: 'object', properties: {
      task_id: { type: 'integer', description: T }, kind: { type: 'string', enum: ['context', 'place', 'data_note', 'open_question'] },
      title: { type: 'string' }, text: { type: 'string' }, appliesTo: { type: 'array', items: { type: 'string' } }, ids: { type: 'array', items: { type: 'string' } },
      name: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' }, sources: { type: 'array', items: { type: 'object' } },
    }, required: ['task_id', 'kind'] },
    run(db, { task_id, kind, ...rest }) {
      const t = activeTask(db, task_id);
      if (kind === 'open_question' && !rest.text) throw new ToolError('An open question needs text.');
      if (kind === 'data_note') rest.note = rest.note || rest.text;
      stage(db, t.id, 'note', { kind, ...rest });
      return { text: 'Recorded.' };
    },
  },
  {
    name: 'ask_owner',
    description: 'Ask the owner something only they can do or know: a login-only or paid record, family knowledge, a decision. It goes to their queue; carry on with other work meanwhile.',
    input: { type: 'object', properties: { task_id: { type: 'integer', description: T }, question: { type: 'string' }, why: { type: 'string' }, where: { type: 'string', description: 'Where they could look (site, record).' } }, required: ['task_id', 'question'] },
    run(db, { task_id, question, why = null, where = null }) {
      const t = activeTask(db, task_id);
      const id = S.addProposal(db, { kind: 'question', title: question.slice(0, 200), payload: { question, why, where, lead: t.lead_id, group: t.group_id }, fromTask: t.id });
      return { text: `Asked (question ${id}). Do not wait for the answer.` };
    },
  },
  {
    name: 'finish_task',
    description: 'End the task: what was found in 2–4 sentences, and the open questions as specific next steps. Everything recorded becomes the research group, checked and stored. Call it also when a tool says the task is stopped.',
    input: { type: 'object', properties: { task_id: { type: 'integer', description: T }, summary: { type: 'string' }, open_questions: { type: 'array', items: { type: 'string' } }, report: { type: 'string', description: 'Optional longer notes (Markdown).' } }, required: ['task_id', 'summary'] },
    run(db, { task_id, summary, open_questions = [], report = '' }) {
      const t = O.getTask(db, Number(task_id));
      if (!t) throw new ToolError(`There is no research task ${task_id}.`);
      if (t.status === 'done') return { text: 'This task has ended already.' };
      try {
        const r = O.finishTask(db, t.id, { summary, openQuestions: open_questions, report });
        return { text: `Task ${t.id} finished: ${r.findings} finding(s) and ${r.images} image(s) stored as research group ${r.group}.${r.warnings.length ? `\nWarnings: ${r.warnings.slice(0, 10).join('; ')}` : ''}\nYou are done.`, stop: true };
      } catch (e) {
        throw new ToolError(e.message);
      }
    },
  },
];

// ---------- the tools that drive a round (for the Claude Code session that runs it) ----------

const RUNNER_PROMPT = (id) => `You are a research agent. Call the familykeeper tool get_task with task_id ${id} and follow that brief exactly. Use only the familykeeper tools (and web search, if you have it, to find pages: open them with fetch_page). End with finish_task.`;

export const driverTools = [
  {
    name: 'research_status',
    description: 'The state of research: paused or not, mode, budget, the leads the next round would take and why others wait, the running round and its tasks, open questions and proposals for the owner, sources and their state.',
    input: { type: 'object', properties: {} },
    run(db) {
      const o = O.overview(db);
      const lines = [`Research is ${o.paused ? 'PAUSED' : 'active'} (${o.mode} mode). Leads: ${Object.entries(o.leads).map(([k, v]) => `${v} ${k}`).join(', ')}.`];
      if (o.round) {
        lines.push('', `Round ${o.round.id} is running:`);
        for (const t of o.round.tasks) lines.push(`- task ${t.id} (${t.lead}): ${t.status}, ${t.requests} request(s), ${t.recorded} finding(s)${t.error ? ` — ${t.error}` : ''}`);
      }
      lines.push('', 'Next round would take:', ...(o.next.map((l) => `- ${l.id}: ${l.title} [${l.sources.join(', ') || 'no registered source'}]`)), ...(o.next.length ? [] : ['- nothing']));
      if (o.waiting.length) lines.push('', 'Waiting:', ...o.waiting.slice(0, 12).map((w) => `- ${w.id}: ${w.reason}`));
      if (o.proposals.length) lines.push('', `${o.proposals.length} item(s) wait for the owner on Admin → Research.`);
      return { text: lines.join('\n') };
    },
  },
  {
    name: 'start_round',
    description: 'Start a research round: the orchestrator picks the ready leads (by priority, within the archive limits and the budget) and creates one task each. Then start one sub-agent per task with the prompt it returns, all at once, and wait for them. Each sub-agent may use only the familykeeper tools (plus web search).',
    input: { type: 'object', properties: { max_tasks: { type: 'integer', description: 'At most this many tasks (default: the budget).' } } },
    async run(db, { max_tasks = null }, ctx = {}) {
      const r = await O.startRound(db, { runner: 'claude-code', trigger: 'claude-code', max: max_tasks, actor: 'agent:claude-code', fetchImpl: ctx.fetchImpl });
      if (!r.round) return { text: `${r.message}\n${r.skipped.slice(0, 12).map((s) => `- ${s.lead.id}: ${s.reason}`).join('\n')}` };
      return { text: [`Round ${r.round} started with ${r.tasks.length} task(s). Start one sub-agent per task now, in parallel, with exactly these prompts:`, '',
        ...r.tasks.map((t) => `## Task ${t.id}: ${t.title}\n\n${RUNNER_PROMPT(t.id)}\n`),
        'When all have finished, call research_status and tell the owner what was found and what waits for them. Do not research yourself.'].join('\n') };
    },
  },
  {
    name: 'round_report',
    description: 'The report of a round (the latest if no id).',
    input: { type: 'object', properties: { round_id: { type: 'integer' } } },
    run(db, { round_id = null }) {
      const r = round_id ? db.raw.prepare('SELECT * FROM research_rounds WHERE id = ?').get(round_id) : db.raw.prepare('SELECT * FROM research_rounds ORDER BY id DESC LIMIT 1').get();
      if (!r) throw new ToolError('No rounds yet.');
      if (r.status === 'running') return { text: `Round ${r.id} is still running.` };
      return { text: r.report_md };
    },
  },
];

export const allTools = [...driverTools, ...researcherTools];
export const toolByName = new Map(allTools.map((t) => [t.name, t]));

/** Run a tool by name; always returns { text, image?, isError?, stop? }. */
export async function callTool(db, name, args = {}, ctx = {}) {
  const tool = toolByName.get(name);
  if (!tool) return { text: `Unknown tool ${name}.`, isError: true };
  try {
    const r = await tool.run(db, args || {}, ctx);
    return r;
  } catch (e) {
    if (e instanceof ToolError || e instanceof O.OrchestratorError) return { text: e.message, isError: true, stop: e.stop };
    return { text: `The tool failed: ${e.message}`, isError: true };
  }
}
