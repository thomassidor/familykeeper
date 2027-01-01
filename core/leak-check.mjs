// Leak check: is anything of your family in a folder that is about to be published, such as a clone of
// familykeeper you send changes from? (`familykeeper leak-check`, docs/own-setup.md)
//
// The words to look for are your family's own data, so they never go into the folder that is checked. They
// come from the tree in your database, or in a tree.json that export-files wrote (names, surnames, places, full dates, long ids, the sites it links to,
// e-mail addresses, phone numbers) and from three lists of your own in leak-check/, next to familykeeper.json.
// One entry a line; # starts a comment:
//   terms.txt           more words to look for: a pet name, an address, the name of a server
//   allow.txt           words that may appear anyway: a surname that is a common word, a country
//   allow-phrases.txt   exact texts taken out of a line before it is checked (the address of a public page
//                       with your name in it), so that the name alone is still found everywhere else
// Text is compared folded (case, accents and letter variants ignored), word by word.
//
// It only reads. A line it prints has the family's words in it: do not paste its output in public.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fold } from './text.mjs';
import { APP_ROOT } from './config.mjs';

const TEXT = /\.(mjs|js|cjs|ts|jsx|tsx|json|jsonl|md|txt|html?|css|svg|ged|ya?ml|toml|ini|conf|xml|csv|tsv|sql|py|sh|cmd|bat|ps1|example|env)$|(^|\/)(Dockerfile|Caddyfile|LICENSE|\.[a-z]+(ignore|attributes|rc))$/i;
const MARK = 'familykeeper leak check';   // in every hook this writes, so that it knows its own

const git = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1048576, stdio: ['ignore', 'pipe', 'pipe'] });
const readList = (f) => (fs.existsSync(f)
  ? fs.readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*/, '').trim()).filter(Boolean) : []);

/** The tree as the site last built it, or null without a database. Read only: nothing is rebuilt or migrated. */
export function treeForLeakCheck(file) {
  if (!file || !fs.existsSync(file)) return null;
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    const row = d.prepare("SELECT data FROM materialized WHERE key = 'tree'").get();
    if (!row) throw new Error(`The tree in ${file} is not built yet: run familykeeper materialize, then check again.`);
    return JSON.parse(row.data);
  } finally { d.close(); }
}

// Full dates as people write them: 1901-03-02, 2 March 1901, 2. marts 1901, March 2, 1901, 2 MAR 1901, 02.03.1901,
// and year: 1901, month: 3, day: 2. Months in English and Danish.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'ma[jy]', 'jun', 'jul', 'aug', 'sep', 'o[ck]t', 'nov', 'dec'].map((m) => new RegExp(`^${m}`, 'i'));
const MONTH = '((?:jan|feb|mar|apr|ma[jy]|jun|jul|aug|sep|o[ck]t|nov|dec)[a-z]*)';
const DATES = [
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, 1, 2, 3],
  [new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\.? (?:of )?${MONTH}\\.?,? (\\d{4})(?!\\d)`, 'gi'), 3, 2, 1],
  [new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})(?!\\d)`, 'gi'), 3, 1, 2],
  [/(?<!\d)(\d{1,2})[./] ?(\d{1,2})[./] ?(\d{4})(?!\d)/g, 3, 2, 1],
  [/\byear\W{1,4}(\d{4})\W{1,4}month\W{1,4}(\d{1,2})\W{1,4}day\W{1,4}(\d{1,2})(?!\d)/g, 1, 2, 3],
];
const isoDate = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function* datesIn(text) {
  for (const [re, y, m, d] of DATES) {
    for (const hit of text.matchAll(re)) {
      const month = /^\d/.test(hit[m]) ? Number(hit[m]) : MONTHS.findIndex((x) => x.test(hit[m])) + 1;
      yield { iso: isoDate(hit[y], month, hit[d]), text: hit[0] };
    }
  }
}

/** The full dates of the family's own events, in the tree and in its research: Set of 1901-03-02. */
function familyDates(tree) {
  const out = new Set();
  const add = (date) => {
    const iso = typeof date === 'string' ? date : date?.iso || (date?.year && date.month && date.day ? isoDate(date.year, date.month, date.day) : '');
    // 1 January is how many programs write a year alone
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && !iso.endsWith('-01-01')) out.add(iso);
  };
  for (const p of Object.values(tree?.people || {})) {
    for (const e of [p.birth, p.death, ...(p.events || [])]) add(e?.date);
    for (const f of p.research?.findings || []) {
      // everybody was counted on the same day
      if (!/census|residence/.test(f.eventType || '')) add(f.date);
      add(f.relative?.birth); add(f.relative?.death);
    }
  }
  for (const f of Object.values(tree?.families || {})) for (const e of f.events || []) add(e?.date);
  return out;
}

/** The same from the tree.json that `familykeeper export-files` writes, for a computer without the database. */
export function treeFromFile(file) {
  let tree;
  try { tree = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${file} can't be read as a tree: ${e.message}`); }
  if (!tree?.people || typeof tree.people !== 'object' || !Object.keys(tree.people).length) throw new Error(`There are no people in ${file}. It has to be the tree.json that familykeeper export-files writes.`);
  return tree;
}

/** What to look for: { phrases: Map(folded -> as written), dates: Set, patterns: [{ re, label }], allowPhrases, maxWords }. */
export function leakTerms({ tree = null, lists = null } = {}) {
  const list = (name) => (lists ? readList(path.join(lists, name)) : []);
  const allow = new Set(list('allow.txt').map(fold));
  const phrases = new Map();
  const add = (s, minLen = 4) => {
    const f = fold(s);
    if (!f || f.length < minLen || allow.has(f) || /^\d+$/.test(f)) return;
    phrases.set(f, String(s));
  };
  const addNumber = (s, shown = s) => { const d = String(s).replace(/\D/g, ''); if (!allow.has(d)) phrases.set(d, String(shown)); };
  for (const t of list('terms.txt')) { if (/^[+\d][\d\s().-]{4,}$/.test(t)) addNumber(t); else add(t, 2); }

  const hosts = new Set();
  for (const [id, p] of Object.entries(tree?.people || {})) {
    if (/^\d{9,}$/.test(id)) addNumber(id, `person ${id}`);   // a site's own id leads to the person's page there
    const n = p.name || {};
    const given = String(n.given || '').split(/\s+/)[0];
    for (const s of [n.surname, n.marriedSurname, ...(p.otherNames || []).map((o) => o.surname)]) {
      if (!s) continue;
      add(s);                                   // a surname alone
      if (given) add(`${given} ${s}`, 6);       // and with the first given name
    }
    if (n.full) add(n.full, 6);
    for (const e of [p.birth, p.death, ...(p.events || []), ...(p.residences || [])]) {
      const place = e?.placeLabel || e?.place;
      if (place) for (const part of String(place).split(',').slice(0, 2)) add(part.trim(), 4);
    }
    for (const l of p.links || []) { try { hosts.add(new URL(l.url).hostname.replace(/^www\./, '')); } catch { /* not a URL */ } }
    for (const em of p.contact?.emails || []) add(String(em.value || em), 5);
    for (const ph of p.contact?.phones || []) { const v = String(ph.value || ph); if (v.replace(/\D/g, '').length >= 6) addNumber(v); }
  }
  for (const h of hosts) add(h, 4);
  const dates = familyDates(tree);
  for (const a of list('allow.txt')) dates.delete(a);
  const patterns = [
    { re: /\b6000000\d{9,12}\b/g, label: 'a Geni profile or photo id' },
    { re: /[\w.+-]+@(?!example\.(?:org|com|net)\b)[\w-]+\.[\w.-]+/g, label: 'an e-mail address' },
  ];
  const words = [...phrases.keys()].filter((k) => !/^\d+$/.test(k)).map((k) => k.split(' ').length);
  return { phrases, dates, patterns, allowPhrases: list('allow-phrases.txt').map((p) => p.toLowerCase()), maxWords: words.reduce((a, b) => Math.max(a, b), 1) };
}

/**
 * Every place in `dir` where one of the terms is: [{ file, line, term, context }], line 0 for the file's name.
 * In a git repository these are its files as they are on disk, without the ones git ignores; with `staged`,
 * what is staged for the next commit.
 */
export function leakCheck(dir, terms, { staged = false } = {}) {
  const hits = [];
  for (const rel of staged ? stagedFiles(dir) : filesIn(dir)) {
    hits.push(...scan(rel, `path ${rel}`, terms).map((h) => ({ ...h, file: rel, line: 0 })));
    if (!TEXT.test(rel)) continue;
    const text = staged ? git(dir, ['show', `:${rel}`]) : fs.readFileSync(path.join(dir, rel), 'utf8');
    text.split(/\r?\n/).forEach((line, i) => { for (const h of scan(line, line, terms)) hits.push({ ...h, file: rel, line: i + 1 }); });
  }
  return hits;
}

/**
 * The same for what a push is about to send: the messages and the added lines of every commit the remote does
 * not have. What is on disk can be right again while a commit still has the words. `refs` is what git gives a
 * pre-push hook: a line for each ref, "<local ref> <local sha> <remote ref> <remote sha>".
 */
export function leakCheckPush(dir, terms, { refs, remote = '' }) {
  const hits = [], seen = new Set();
  const known = (sha) => { try { git(dir, ['cat-file', '-e', `${sha}^{commit}`]); return true; } catch { return false; } };
  const gone = (sha) => /^0+$/.test(sha);
  for (const [, sha, to, had] of refs.split(/\r?\n/).map((l) => l.trim().split(' ')).filter((r) => r.length === 4)) {
    if (gone(sha)) continue;   // the ref is deleted there
    hits.push(...scan(to, `the name ${to}`, terms).map((h) => ({ ...h, file: to, line: 0 })));
    // \x01 message \x02, then the commit's diff; --cc: of a merge only what neither side had
    const log = git(dir, ['-c', 'core.quotePath=false', 'log', '-p', '--cc', '--unified=0', '--root', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv',
      '--src-prefix=a/', '--dst-prefix=b/', '--format=%x01%h%n%B%x02', sha, '--not', ...(remote ? [`--remotes=${remote}`] : []), ...(!gone(had) && known(had) ? [had] : [])]);
    let commit = '', file = '', at = 'diff', columns = 1;
    for (const l of log.split(/\r?\n/)) {
      if (l.startsWith('\x01')) { commit = l.slice(1); at = 'message'; continue; }
      let text = null, where = file;
      if (at === 'message') {
        if (l.startsWith('\x02') || l.endsWith('\x02')) at = 'diff';
        // who wrote a commit is in it anyway
        if (!/^[a-z-]+-by: /i.test(l)) { text = l.replace('\x02', ''); where = 'message'; }
      } else if (l.startsWith('diff --')) { at = 'diff'; file = l.replace(/^diff --(git a\/.* b\/|cc |combined )/, ''); text = file; where = file; } else if (l.startsWith('@@')) { at = 'lines'; columns = l.match(/^@+/)[0].length - 1; } else if (at === 'lines' && l.slice(0, columns).includes('+')) text = l.slice(columns);
      if (text == null) continue;
      for (const h of scan(text, text, terms)) {
        const key = `${commit} ${where} ${h.term} ${h.context}`;
        if (!seen.has(key)) { seen.add(key); hits.push({ ...h, file: `commit ${commit}, ${where}`, line: 0 }); }
      }
    }
  }
  return hits;
}

const nul = (s) => s.split('\0').filter(Boolean);
const stagedFiles = (dir) => nul(git(dir, ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '--ignore-submodules', '-z']));

function filesIn(dir) {
  let listed = null;
  try { listed = nul(git(dir, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])); } catch { /* not a git repository */ }
  if (listed) return [...new Set(listed)].filter((f) => fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.isFile());
  const walk = (at, out = []) => {
    for (const e of fs.readdirSync(at, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const abs = path.join(at, e.name);
      if (e.isDirectory()) walk(abs, out); else if (e.isFile()) out.push(path.relative(dir, abs).split(path.sep).join('/'));
    }
    return out;
  };
  return walk(dir);
}

function scan(text, context, { phrases, dates, patterns, allowPhrases, maxWords }) {
  const out = [];
  for (const a of allowPhrases) {
    for (let at = text.toLowerCase().indexOf(a); at >= 0; at = text.toLowerCase().indexOf(a)) text = `${text.slice(0, at)} ${text.slice(at + a.length)}`;
  }
  const shown = context.trim().slice(0, 160);
  const words = fold(text).split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    let phrase = '';
    for (let n = 0; n < maxWords && i + n < words.length; n++) {
      phrase = n ? `${phrase} ${words[i + n]}` : words[i];
      if (phrases.has(phrase) && !/^\d+$/.test(phrase)) out.push({ term: phrases.get(phrase), context: shown });
    }
  }
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 6) for (const [k, v] of phrases) if (/^\d+$/.test(k) && digits.includes(k)) out.push({ term: v, context: 'a number: a phone number or an id' });
  if (dates.size) for (const d of datesIn(text)) if (dates.has(d.iso)) out.push({ term: d.text, context: shown });
  for (const { re, label } of patterns) for (const m of text.matchAll(re)) out.push({ term: m[0], context: label });
  return out;
}

/**
 * Git hooks in the clone at `dir`: every commit first checks what is staged, every push the whole folder and the
 * commits it sends.
 * They run this program with this database (or this tree.json) and these lists, so the words stay where they are. A hook of
 * somebody else's is not replaced without `force`. Returns the folder the hooks are in.
 */
export function installLeakHooks(dir, { db, tree = null, lists, force = false }) {
  let hooks;
  // git says where: a submodule or a worktree keeps its hooks in another repository's folder
  try { hooks = path.resolve(dir, git(dir, ['rev-parse', '--git-path', 'hooks']).trim()); } catch { throw new Error(`${dir} is not a git repository.`); }
  const quote = (p) => `'${path.resolve(p).split(path.sep).join('/').replaceAll("'", "'\\''")}'`;
  // the file is looked for first: when familykeeper runs from the clone itself and an older version is checked
  // out there, its command line does not know leak-check, and nothing may pass unchecked
  const run = `test -f ${quote(path.join(APP_ROOT, 'core', 'leak-check.mjs'))} && node ${quote(path.join(APP_ROOT, 'bin', 'familykeeper.mjs'))} leak-check .`;
  const from = tree ? `--tree ${quote(tree)}` : `--db ${quote(db)}`;
  const files = { 'pre-commit': [' --staged', 'committed'], 'pre-push': [' --pushed --remote "$1"', 'pushed'] };
  for (const name of Object.keys(files)) {
    const f = path.join(hooks, name);
    if (!force && fs.existsSync(f) && !fs.readFileSync(f, 'utf8').includes(MARK)) throw new Error(`There is another ${name} hook at ${f}. Add this line to it yourself, or replace it with --force:\n  ${run}${files[name][0]} ${from} --lists ${quote(lists)} || exit 1`);
  }
  fs.mkdirSync(hooks, { recursive: true });
  for (const [name, [extra, what]] of Object.entries(files)) {
    fs.writeFileSync(path.join(hooks, name), `#!/bin/sh
# ${MARK} (written by: familykeeper leak-check <folder> --install-hooks)
${run}${extra} ${from} --lists ${quote(lists)} || { echo "leak check failed: nothing was ${what}. See above."; exit 1; }
`, { mode: 0o755 });
    fs.chmodSync(path.join(hooks, name), 0o755);
  }
  return hooks;
}
