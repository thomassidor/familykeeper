#!/usr/bin/env node
// Command line for the family-tree server.
//
//   node server/cli.mjs set-code viewer <code>     set the code viewers sign in with
//   node server/cli.mjs set-code admin <code>      set the admin code (signs current admins out)
//   node server/cli.mjs status                     photos, dates, tags and AI runs in numbers
//
// Photo dating with the AI (same prompt and answer format either way):
//   node server/cli.mjs ai-date [which] [--limit N] [--yes]
//        through the Claude API; needs `ant auth login` or ANTHROPIC_API_KEY
//   node server/cli.mjs make-tasks [which] [--limit N]   task files for Claude Code agents (no API key)
//   node server/cli.mjs import-answers             store the agents' answers in the database
//   which: --undated (default) | --uncertain | --all | --key <photo key>[,<key>...]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from './service.mjs';
import { createAuth } from './auth.mjs';
import { resolveConfig } from '../core/config.mjs';

const ROOT = process.cwd();
const rest = process.argv.slice(2);
// the words that are not flags or flag values (so "--db file set-code admin x" works too)
const VALUE_FLAGS = ['--db', '--key', '--limit'];
const [cmd, ...words] = rest.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(rest[i - 1]));
const opt = (n) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : undefined; };
const CONFIG = resolveConfig();
const svc = createService(CONFIG.db);
// scratch for Claude Code agents (not part of the database)
const TASKS = path.join(CONFIG.cacheDir, 'photo-dating', 'tasks');
const ANSWERS = path.join(CONFIG.cacheDir, 'photo-dating', 'answers');

function pick() {
  const key = opt('key');
  let list = svc.catalog.list();
  if (key) { const keys = key.split(','); return list.filter((p) => keys.includes(p.key)); }
  const runs = svc.db.latestRuns();
  if (rest.includes('--all')) return list;
  if (rest.includes('--uncertain')) {
    return list.filter((p) => { const d = svc.dating(p.key); return d.status !== 'manual' && d.status !== 'not-a-photo' && (!d.estimate || d.estimate.confidence === 'possible' || !runs.has(p.key)); });
  }
  return list.filter((p) => { const d = svc.dating(p.key); return d.status === 'undated' || (!runs.has(p.key) && d.status !== 'manual' && d.status !== 'not-a-photo'); });
}

switch (cmd) {
  case 'set-code': {
    const [role, code] = words;
    if (!['viewer', 'admin'].includes(role) || !code) throw new Error('usage: familykeeper set-code viewer|admin <code>');
    createAuth(svc.db).setCode(role, code);
    svc.db.audit('cli', 'auth.code.change', 'role', role);   // never the code itself
    console.log(`The ${role} code is changed. Anyone signed in as ${role} needs the new code.`);
    break;
  }
  case 'status': {
    const list = svc.catalog.list();
    const by = {};
    for (const p of list) { const d = svc.dating(p.key); const k = d.estimate?.confidence ? `${d.estimate.confidence}${d.status === 'manual' ? ' (by hand)' : ''}` : d.status; by[k] = (by[k] || 0) + 1; }
    const tags = svc.db.allTags();
    console.log(`${list.length} photos`, by);
    console.log(`tags: ${tags.filter((t) => t.status === 'confirmed' && t.x != null).length} placed, ${tags.filter((t) => t.status === 'suggested').length} suggested by AI, ${tags.filter((t) => t.status === 'rejected').length} rejected`);
    console.log(`AI runs: ${svc.db.latestRuns().size} photos analysed`);
    break;
  }
  case 'ai-date': {
    const list = pick().slice(0, Number(opt('limit')) || Infinity);
    console.log(`${list.length} photo(s) to analyse with the Claude API (roughly $0.05–0.20 each).`);
    if (list.length > 5 && !rest.includes('--yes')) { console.log('Add --yes to go ahead.'); break; }
    let n = 0, inTok = 0, outTok = 0;
    for (const p of list) {
      try {
        const run = await svc.analyze(p.key);
        inTok += run.usage?.input_tokens || 0; outTok += run.usage?.output_tokens || 0;
        const d = svc.dating(p.key);
        console.log(`${++n}/${list.length} ${p.key} → ${d.estimate ? `${d.estimate.label} (${d.estimate.from}–${d.estimate.to}, ${d.estimate.confidence})` : d.status}`);
      } catch (e) {
        console.log(`${++n}/${list.length} ${p.key} failed: ${e.message}`);
        if (/credential|api key|authentication/i.test(e.message + e.constructor?.name)) break;
      }
    }
    console.log(`tokens: ${inTok} in, ${outTok} out`);
    break;
  }
  case 'make-tasks': {
    const { writeTask, systemPrompt, answerSchema } = await import('./dating/analyze.mjs');
    const PROMPT = systemPrompt({ familyContext: svc.db.setting('ai.familyContext') });
    const list = opt('limit') ? pick().slice(0, Number(opt('limit'))) : pick();
    fs.rmSync(TASKS, { recursive: true, force: true });
    fs.mkdirSync(ANSWERS, { recursive: true });
    const names = [];
    for (const p of list) {
      try { names.push(await writeTask(p, svc.ctxFor(p), TASKS)); }
      catch (e) { console.warn(`skipped ${p.key} (${p.local}): ${e.message}`); }
    }
    fs.writeFileSync(path.join(TASKS, 'BRIEF.md'), `# Photo dating task (for Claude Code agents)

For each task \`<name>\` in your list: open \`${path.relative(ROOT, TASKS)}/<name>.jpg\` with the Read tool,
read \`<name>.md\` (the facts and the candidates), and write your answer as JSON to
\`${path.relative(ROOT, ANSWERS)}/<name>.json\`. Box pixel coordinates refer to the .jpg exactly as it is
(its size is in the .md). The answer must match the JSON schema at the end. Write nothing else.

${PROMPT}

## JSON schema of the answer

\`\`\`json
${JSON.stringify(answerSchema(), null, 2)}
\`\`\`
`);
    fs.writeFileSync(path.join(TASKS, 'list.txt'), names.join('\n') + '\n');
    console.log(`${names.length} task(s) in ${path.relative(ROOT, TASKS)} (brief: BRIEF.md, names: list.txt); answers go to ${path.relative(ROOT, ANSWERS)}`);
    break;
  }
  case 'import-answers': {
    const { readObservationFile } = await import('./dating/analyze.mjs');
    const files = fs.existsSync(ANSWERS) ? fs.readdirSync(ANSWERS).filter((f) => f.endsWith('.json')) : [];
    let ok = 0;
    for (const f of files) {
      try {
        const run = readObservationFile(path.join(ANSWERS, f), TASKS);
        svc.storeRun(run.key, run);
        fs.renameSync(path.join(ANSWERS, f), path.join(ANSWERS, `${f}.imported`));
        ok++;
      } catch (e) { console.log(`skipped ${f}: ${e.message}`); }
    }
    console.log(`imported ${ok} of ${files.length} answer file(s)`);
    break;
  }
  default:
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
}
