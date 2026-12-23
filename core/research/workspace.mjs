// Research without loose files in the project: a research agent works in a scratch workspace and
// the result is checked and stored in one step.
//
//   researchBrief(db, { group, people, out })   writes the workspace: BRIEF.md, TASK.md, people.json,
//                                                tree.json, log.json and the group's current files.
//                                                BRIEF.md is research/BRIEF.md in the data folder when the
//                                                family has one of its own, else brief.md beside this file
//   researchImport(db, dir, { group })           checks <group>.json, <group>.md and images/<group>/ in
//                                                the workspace and stores them as research/<group>…,
//                                                replacing that group (like a re-run of the merge)
//
// The orchestrator (plan §5) will drive the same two steps through its tools.

import { logShape, listSources, rulesText, howtoText } from './store.mjs';
import { policy } from './policy.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { dbVfs, sha256 } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { applyChanges, walkDir, ChangeRejected } from '../imports.mjs';

const GROUP_ID = /^[a-z0-9][a-z0-9-]*$/;
const WORKSPACE_FILES = new Set(['people.json', 'tree.json', 'log.json', 'plan.json', 'task.json']);

function relativesOf(tree, id) {
  const out = { parents: [], spouses: [], children: [], siblings: [] };
  const nm = (pid) => ({ id: pid, name: tree.people[pid]?.name?.full || pid });
  for (const f of Object.values(tree.families)) {
    const parents = [f.husband, f.wife].filter(Boolean);
    if ((f.children || []).includes(id)) {
      out.parents.push(...parents.map(nm));
      out.siblings.push(...f.children.filter((c) => c !== id).map(nm));
    }
    if (parents.includes(id)) {
      out.spouses.push(...parents.filter((p) => p !== id).map(nm));
      out.children.push(...(f.children || []).map(nm));
    }
  }
  return out;
}

/** The general brief (brief.md), with this site's own rules and archives filled in. */
export function defaultBrief(db) {
  const pol = policy(db);
  const sources = listSources(db).map((s) => {
    const howto = s.access === 'forbidden' ? '' : howtoText(s.id);
    return `- **${s.name}** (${s.domains.join(', ')}): ${rulesText(s).replace(/ Enforced by the fetch tools\.$/, '')}${s.state === 'blocked' ? ' **Blocked now: do not use it.**' : ''}${s.notes ? `\n  ${s.notes.split('\n')[0]}` : ''}${howto ? `\n${howto.split('\n').map((l) => `  - ${l}`).join('\n')}` : ''}`;
  });
  const values = {
    livingCutoffYear: pol.livingCutoffYear,
    language: pol.language,
    exceptions: pol.exceptions.length ? `\n   Exceptions, from historical records only (never present-day details): ${pol.exceptions.map((e) => `\`${e.person}\`${e.note ? ` (${e.note})` : ''}`).join(', ')}.` : '',
    forbiddenDomains: pol.forbiddenDomains.join(', ') || 'none',
    droppedTopics: pol.droppedTopics.length ? `\n10. The owner asked not to pursue: ${pol.droppedTopics.join('; ')}.` : '',
    sources: sources.join('\n') || '- None are registered. Go slowly on any site: one request every 10 s, at most 30 for this task.',
  };
  return fs.readFileSync(new URL('./brief.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]);
}

export function researchBrief(db, { group, people = [], out, note = '', actor = 'cli', force = false }) {
  if (!GROUP_ID.test(group || '')) throw new Error('the group id must be lower-case letters, digits and dashes, e.g. smith-1850');
  if (!out) throw new Error('give the workspace folder (--out <dir>)');
  out = path.resolve(out);
  if (fs.existsSync(out) && fs.readdirSync(out).length && !force) throw new Error(`${out} is not empty (use --force to write into it)`);
  const vfs = dbVfs(db);
  const tree = JSON.parse(treeJson(db).json);
  const unknown = people.filter((id) => !tree.people[id]);
  if (unknown.length) throw new Error(`not in the tree: ${unknown.join(', ')}`);

  fs.mkdirSync(out, { recursive: true });
  const write = (rel, data) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };

  const brief = (vfs.text('research/BRIEF.md') || defaultBrief(db))
    .replaceAll('data/research/images/', 'images/')
    .replaceAll('data/research/', '')
    .replaceAll('data/tree.json', 'tree.json');
  write('BRIEF.md', brief);

  const lines = people.map((id) => {
    const p = tree.people[id];
    const life = [p.birth?.date?.raw || p.birth?.date?.year, p.death?.date?.raw || p.death?.date?.year].map((x) => x || '?').join(' – ');
    return `- \`${id}\` ${p.name?.full || id} (${life})`;
  });
  write('TASK.md', `# Research task: ${group}

${note ? `${note}\n\n` : ''}People to research (ids as in tree.json):
${lines.join('\n') || '- (none given: see the note above)'}

This folder is your workspace. Follow BRIEF.md. In it, "data/research/" means this folder.
- \`people.json\`: what the tree says about these people now, with their parents, spouses, children and siblings
- \`tree.json\`: the whole tree, to check relatives and spellings (read only)
- \`log.json\`: sources and their rules, earlier decisions, tree fixes (read only)
${vfs.exists(`research/${group}.json`) ? `- \`${group}.json\`, \`${group}.md\`, \`images/${group}/\`: this group's earlier results. Extend them; keep finding ids stable.\n` : ''}
Write \`${group}.json\`, \`${group}.md\` and \`images/${group}/…\` here, nothing else. They are stored with:

    familykeeper research import "${out}"

(add --dry-run first to see the checks and what it does to the tree).
`);

  write('people.json', JSON.stringify(Object.fromEntries(people.map((id) => [id, { ...tree.people[id], relatives: relativesOf(tree, id) }])), null, 2));
  write('tree.json', JSON.stringify(tree));
  write('log.json', JSON.stringify(logShape(db), null, 2));
  // the group's earlier results, to extend
  let copied = 0;
  for (const rel of [`research/${group}.json`, `research/${group}.md`]) if (vfs.exists(rel)) { write(rel.slice('research/'.length), vfs.read(rel)); copied++; }
  for (const rel of vfs.paths().filter((p) => p.startsWith(`research/images/${group}/`))) { write(rel.slice('research/'.length), vfs.read(rel)); copied++; }
  db.audit(actor, 'research.brief', 'research-group', group, { people, out });
  return { out, people: people.length, copied };
}

/** Find the group in a workspace: the one *.json file (not people/tree/log) with a "group". */
function findGroup(dir) {
  const candidates = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !WORKSPACE_FILES.has(f));
  const groups = candidates.filter((f) => { try { return Boolean(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).group); } catch { return false; } });
  if (groups.length !== 1) throw new ChangeRejected([groups.length ? `several research files in ${dir} (${groups.join(', ')}): give --group` : `no research file (<group>.json with a "group") in ${dir}`]);
  return groups[0].replace(/\.json$/, '');
}

export function researchImport(db, dir, { group = null, actor = 'cli', dryRun = false, force = false } = {}) {
  dir = path.resolve(dir);
  group ||= findGroup(dir);
  if (!GROUP_ID.test(group)) throw new ChangeRejected([`bad group id: ${group}`]);
  const jsonFile = path.join(dir, `${group}.json`);
  if (!fs.existsSync(jsonFile)) throw new ChangeRejected([`no ${group}.json in ${dir}`]);
  const json = fs.readFileSync(jsonFile);
  const warnings = [];
  const changes = [{ path: `research/${group}.json`, bytes: json }];
  const md = path.join(dir, `${group}.md`);
  if (fs.existsSync(md)) changes.push({ path: `research/${group}.md`, bytes: fs.readFileSync(md) });
  else warnings.push(`no ${group}.md (the readable report); storing the findings without it`);

  // the group's images replace the stored ones
  const imgDir = path.join(dir, 'images', group);
  const images = fs.existsSync(imgDir) ? walkDir(imgDir) : [];
  for (const rel of images) changes.push({ path: `research/images/${group}/${rel}`, bytes: fs.readFileSync(path.join(imgDir, rel)) });
  const keep = new Set(changes.map((c) => c.path));
  for (const old of dbVfs(db).paths().filter((p) => p.startsWith(`research/images/${group}/`) && !keep.has(p))) changes.push({ path: old, remove: true });

  // images in the folder that no finding refers to
  let data = null; try { data = JSON.parse(json.toString('utf8')); } catch { /* the check reports it */ }
  let findings = 0;
  const used = new Set();
  for (const pr of Object.values(data?.people || {})) for (const f of pr.findings || []) {
    findings++;
    for (const im of f.images || []) used.add(String(im.file || '').replace(/\\/g, '/').replace(/^\.?\/?(data\/)?(research\/)?/, ''));
  }
  const unused = images.filter((rel) => !used.has(`images/${group}/${rel}`));
  if (unused.length) warnings.push(`${unused.length} image(s) in images/${group}/ that no finding refers to (stored anyway): ${unused.slice(0, 5).join(', ')}${unused.length > 5 ? ', …' : ''}`);

  const r = applyChanges(db, changes, {
    actor, action: 'research.import', dryRun, force,
    after: (d) => d.recordImport('research', { label: group, path: `research/${group}.json`, sha256: sha256(json), actor, stats: { findings, images: images.length, people: Object.keys(data?.people || {}).length } }),
  });
  return { ...r, group, findings, images: images.length, warnings: [...warnings, ...r.warnings] };
}
