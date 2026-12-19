// Where the database is. Everything else is configured inside it (settings table).
//
//   --db <file>  ->  FAMILYKEEPER_DB  ->  "db" in familykeeper.json  ->  ./family.fkdb
//
// familykeeper.json is looked for in the current folder, then in the familykeeper folder itself.
// Relative paths in it are relative to the file. The cache (thumbnails, scratch for agent
// tasks) goes next to the database unless "cacheDir" says otherwise. The built site goes to the
// dist/ folder inside familykeeper unless "dist" says otherwise (keep it next to your own data when
// familykeeper is a checkout you do not want family files in).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveConfig({ argv = process.argv.slice(2), env = process.env, cwd = process.cwd() } = {}) {
  const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  let file = null, json = {};
  for (const dir of [cwd, APP_ROOT]) {
    const f = path.join(dir, 'familykeeper.json');
    if (fs.existsSync(f)) { file = f; json = JSON.parse(fs.readFileSync(f, 'utf8')); break; }
  }
  const base = file ? path.dirname(file) : cwd;
  const db = flag('db') ? path.resolve(cwd, flag('db'))
    : env.FAMILYKEEPER_DB ? path.resolve(cwd, env.FAMILYKEEPER_DB)
      : json.db ? path.resolve(base, json.db)
        : path.resolve(cwd, 'family.fkdb');
  const cacheDir = json.cacheDir ? path.resolve(base, json.cacheDir) : path.join(path.dirname(db), '.familykeeper-cache');
  const distDir = json.dist ? path.resolve(base, json.dist) : path.join(APP_ROOT, 'dist');
  return { db, cacheDir, distDir, configFile: file, appRoot: APP_ROOT };
}
