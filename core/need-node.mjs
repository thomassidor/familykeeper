// The first thing the command line looks at, before anything that would fail in a way nobody can read: is
// Node new enough, and are the packages here? Uses nothing but what every Node has.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NEEDS = [22, 13];   // package.json "engines": the first with node:sqlite and no flag

/** What is missing, as text to show, or null. */
export function missing({ version = process.versions.node, root = ROOT, exists = fs.existsSync } = {}) {
  const [major, minor] = version.split('.').map(Number);
  if (major < NEEDS[0] || (major === NEEDS[0] && minor < NEEDS[1])) {
    return `familykeeper needs Node ${NEEDS.join('.')} or newer, and this is Node ${version}.\nInstall the LTS version from https://nodejs.org and try again.`;
  }
  // the packages are in the folder itself, or, when familykeeper is a package of something else, next to it
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (exists(path.join(dir, 'node_modules', 'keeperkit'))) return null;
    if (path.dirname(dir) === dir) break;
  }
  return `The packages familykeeper needs are not installed yet. Run this once:\n\n    cd "${root}"\n    npm install\n`;
}

const problem = missing();
if (problem) { console.error(problem); process.exit(1); }
