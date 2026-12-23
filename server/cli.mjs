#!/usr/bin/env node
// Command line for the family-tree server.
//
//   node server/cli.mjs user list                  who can sign in, with their roles and user names
//   node server/cli.mjs user add <name> --login <user name> [--role viewer|contributor|admin]
//                                                  a setup code, shown once: they sign in with it and
//                                                  choose a password (without --login: a personal code)
//   node server/cli.mjs user role <id> <role>      change someone's role (takes effect at once)
//   node server/cli.mjs user disable <id> | enable <id>   turn an account off (signs them out) or on
//   node server/cli.mjs user reset-sign-in <id> [--login <user name>]   password and code stop working; a
//                                                  new setup code, shown once
//   node server/cli.mjs user reset-code <id>       a new personal code (the older way), shown once
//   node server/cli.mjs status                     photos, dates, tags and AI runs in numbers
//   node server/cli.mjs faces [--json]              how often "Who is this?" offers the right name (names are not shown)
//
// Photo dating with the AI (same prompt and answer format either way):
//   node server/cli.mjs ai-date [which] [--limit N] [--yes]
//        on the Claude API or Claude Code, whichever is set up (server/llm.mjs, setting ai.backend)
//   node server/cli.mjs make-tasks [which] [--limit N]   task files for Claude Code agents (no API key)
//   node server/cli.mjs import-answers             store the agents' answers in the database
//   which: --undated (default) | --uncertain | --all | --key <photo key>[,<key>...]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from './service.mjs';
import { createAuth } from './auth.mjs';
import { resolveConfig } from '../core/config.mjs';
import { backendFor } from './llm.mjs';

const ROOT = process.cwd();
const rest = process.argv.slice(2);
// the words that are not flags or flag values (so "--db file user add Ann" works too)
const VALUE_FLAGS = ['--db', '--key', '--limit', '--role', '--login'];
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
  case 'user': {
    const auth = createAuth(svc.db);
    const [sub, a, b] = words;
    const how = (u) => (u.hasPassword ? `user name ${u.login}` : u.setupUntil ? `setup code until ${u.setupUntil.slice(0, 16).replace('T', ' ')} UTC` : u.hasCode ? 'personal code' : 'cannot sign in');
    const show = (u) => `${String(u.id).padStart(3)}  ${u.role.padEnd(11)} ${u.name}  (${how(u)})${u.disabledAt ? '  (turned off)' : ''}${u.lastSeenAt ? `  last seen ${u.lastSeenAt.slice(0, 10)}` : ''}`;
    const url = (svc.db.setting('site.url') || '').replace(/\/+$/, '');
    const setupLine = (user, setupCode, expiresAt) => `${user.name} signs in once with this setup code and chooses a password for the user name ${user.login}\n(shown once; it is not kept; it works until ${expiresAt.slice(0, 16).replace('T', ' ')} UTC):\n  ${setupCode}${url ? `\nor by opening this link:\n  ${url}/login.html#code=${setupCode}` : ''}`;
    if (!sub || sub === 'list') {
      const users = auth.listUsers();
      console.log(users.length ? users.map(show).join('\n') : 'No personal accounts yet. Add one with: familykeeper user add <name> --role admin');
    } else if (sub === 'add' && a) {
      const { user, code, setupCode, expiresAt } = await auth.addUser({ name: words.slice(1).join(' '), login: opt('login') || null, role: opt('role') || 'viewer' }, 'cli');
      svc.db.audit('cli', 'user.add', 'user', user.id, { name: user.name, role: user.role, login: user.login || undefined });   // never the code
      console.log(setupCode ? setupLine(user, setupCode, expiresAt) : `${user.name} can sign in as ${user.role} with this code (shown once; it is not kept):\n  ${code}`);
    } else if (sub === 'role' && a && b) {
      const { before, after } = auth.updateUser(a, { role: b });
      svc.db.audit('cli', 'user.update', 'user', a, { name: after.name, changes: { role: { from: before.role, to: after.role } } });
      console.log(show(after));
    } else if ((sub === 'disable' || sub === 'enable') && a) {
      const u = auth.setDisabled(a, sub === 'disable');
      svc.db.audit('cli', `user.${sub}`, 'user', a, { name: u.name });
      console.log(show(u));
    } else if (sub === 'reset-sign-in' && a) {
      const { user, setupCode, expiresAt } = await auth.resetSignIn(a, { login: opt('login') });
      svc.db.audit('cli', 'user.sign-in.reset', 'user', a, { name: user.name, login: user.login });   // never the code
      console.log(`${user.name}'s password and code no longer work. ${setupLine(user, setupCode, expiresAt)}`);
    } else if (sub === 'owner' && a) {
      const u = auth.setOwner(a);
      svc.db.audit('cli', 'user.owner', 'user', a, { name: u.name });
      console.log(`${u.name} is the site's owner now: no other admin can turn off their account or change how they sign in.`);
    } else if (sub === 'reset-code' && a) {
      const { user, code } = auth.resetCode(a);
      svc.db.audit('cli', 'user.code.reset', 'user', a, { name: user.name });   // never the code
      console.log(`A new code for ${user.name} (shown once; the old one no longer works):\n  ${code}`);
    } else throw new Error('usage: familykeeper user list | add <name> --login <user name> [--role viewer|contributor|admin] | role <id> <role> | disable <id> | enable <id> | owner <id> | reset-sign-in <id> [--login <user name>] | reset-code <id>');
    break;
  }
  case 'faces': {   // how often "Who is this?" offers the right name; numbers only, no names
    const r = svc.measureNames(), g = r.groups;
    if (rest.includes('--json')) { console.log(JSON.stringify(r, null, 2)); break; }
    if (!g.alone) { console.log('No faces have a confirmed name yet: nothing to measure.'); break; }
    const p = (x) => (x == null ? '  –  ' : `${x.toFixed(1)}%`.padStart(6));
    console.log('Each confirmed name is hidden and guessed again from the tree.\nalone: no name in the photo is known; others: only this one is hidden;\nwhich: the names that came with the photo are known, but not which face is whose.\n');
    console.log(`${''.padEnd(40)} faces   first  top 3  sure  sure but wrong  nothing offered`);
    for (const k of Object.keys(g).sort()) console.log(`${k.padEnd(40)} ${String(g[k].n).padStart(5)}  ${p(g[k].firstPct)} ${p(g[k].top3Pct)}  ${String(g[k].strong).padStart(4)}  ${p(g[k].wrongStrongPct).padStart(14)}  ${p(g[k].nonePct).padStart(15)}`);
    console.log(`\nFaces the AI found: ${r.ai.named} named, ${r.ai.waiting} suggestions waiting. Answers kept: ${r.answers.yes || 0} yes, ${r.answers.no || 0} no, ${r.answers.unknown || 0} don't know.`);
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
    console.log(`${list.length} photo(s) to analyse with ${backendFor(svc.db.setting('ai.backend')) === 'claude-code' ? 'Claude Code (on your Claude plan)' : 'the Claude API (roughly $0.05–0.20 each)'}.`);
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
        if (e.setup || /credential|api key|authentication/i.test(e.message + e.constructor?.name)) break;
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
