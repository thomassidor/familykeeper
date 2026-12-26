// What is known about files of transcribed records (packs/records/<name>.json, also in <folder of
// familykeeper.json>/packs/records): how their columns are called, whose they are, and on what terms.
// A pack can also have lists of names that stand for each other ("names"). The format: docs/formats.md.

import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig, APP_ROOT } from '../config.mjs';

let packs = null;
/** All packs, the family's own before familykeeper's; one of the same name takes its place. */
export function recordPacks() {
  if (packs) return packs;
  const dirs = [];
  try { const { configFile } = resolveConfig(); if (configFile) dirs.push(path.join(path.dirname(configFile), 'packs', 'records')); } catch { /* none */ }
  dirs.push(path.join(APP_ROOT, 'packs', 'records'));
  const byFile = new Map();
  for (const dir of new Set(dirs)) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      if (byFile.has(f)) continue;
      try { byFile.set(f, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); }
      catch (e) { throw new Error(`${path.join(dir, f)} is not valid JSON: ${e.message}`); }
    }
  }
  return (packs = [...byFile.values()]);
}
