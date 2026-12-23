// The documentation: every link inside the repository leads somewhere, headings included, and every command it
// names is in the list that `familykeeper` prints (the comment at the top of bin/familykeeper.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const PAGES = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'website/README.md',
  ...fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
const GITHUB = 'https://github.com/thomassidor/familykeeper/blob/main/';

/** The anchors GitHub gives a page's headings. */
function anchors(md) {
  const seen = new Map(), out = new Set();
  for (const [, title] of md.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} +(.+)$/gm)) {
    const a = title.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
    const n = seen.get(a) || 0;
    seen.set(a, n + 1);
    out.add(n ? `${a}-${n}` : a);
  }
  return out;
}

function checkLink(from, link) {
  const [file, hash] = link.split('#');
  const to = file ? path.join(path.dirname(from), file) : from;
  assert.ok(fs.existsSync(path.join(ROOT, to)), `${from}: ${link} is not there`);
  if (hash) assert.ok(anchors(read(to)).has(hash), `${from}: ${link}: no such heading`);
}

test('every link between the pages leads to a file and a heading', () => {
  for (const page of PAGES) {
    const links = [...read(page).replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
    for (const link of links) {
      if (link.startsWith(GITHUB)) checkLink('README.md', link.slice(GITHUB.length));
      else if (!/^[a-z]+:/.test(link)) checkLink(page, link);
    }
  }
});

test('the links to the documentation in the website and the app lead to a file and a heading', () => {
  const app = read('site/js/views/setup-list.js');
  for (const [, part] of app.matchAll(/guide\('([^']+)'/g)) checkLink('README.md', `docs/setup.md#${part}`);
  for (const [, link] of read('website/index.html').matchAll(/href="([^"]+)"/g)) {
    if (link.startsWith(GITHUB)) checkLink('README.md', link.slice(GITHUB.length));
  }
});

test('every command in the documentation is in the list of commands', () => {
  const help = [...read('bin/familykeeper.mjs').matchAll(/^\/\/(.*)$/gm)].map((m) => m[1]).join('\n');
  const listed = (words) => new RegExp(`(^|[\\s|])${words}(?![\\w-])`, 'm').test(help);
  let n = 0;
  for (const page of PAGES) {
    const md = read(page);
    // the lines of the shell examples, and what is between backticks
    const code = [...[...md.matchAll(/```(?:sh|powershell)\n([\s\S]*?)```/g)].flatMap((m) => m[1].split('\n')),
      ...[...md.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`]+)`/g)].map((m) => m[1])];
    for (const line of code) {
      const m = /^\s*(?:npx |docker compose (?:exec|run --rm) familykeeper )?familykeeper ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?(?![\w.:/@])/.exec(line);
      if (!m) continue;
      n++;
      assert.ok(listed(`familykeeper ${m[1]}`) || listed(m[1]), `${page}: "familykeeper ${m[1]}" is not in the list`);
      if (m[1] === 'research' && m[2]) assert.ok(listed(`research ${m[2]}`) || listed(m[2]), `${page}: "familykeeper research ${m[2]}" is not in the list`);
    }
  }
  assert.ok(n > 80, `only ${n} commands found`);
});
