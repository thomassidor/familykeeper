// Where the database is. Everything else is configured inside it (settings table).
//
//   --db <file>  ->  FAMILYKEEPER_DB  ->  "db" in familykeeper.json  ->  ./family.fkdb
//
// familykeeper.json is looked for in the current folder, then in the familykeeper folder itself.
// Relative paths in it are relative to the file. The cache (thumbnails, scratch for agent
// tasks) goes next to the database unless "cacheDir" says otherwise. The built site goes to the
// dist/ folder inside familykeeper unless "dist" says otherwise (keep it next to your own data when
// familykeeper is a checkout you do not want family files in).
//
// "liveSite" says that the database is a copy, and where the site with the real one is: the research
// tools (familykeeper mcp) then refuse to run on the copy, where their work would be lost.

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

/**
 * The site whose database `db` is only a copy of, or null: "liveSite" in the familykeeper.json that
 * names this database. The file is looked for from the database's folder upwards, so it makes no
 * difference where a command was started or whether it was given --db.
 */
export function liveSiteOf(db) {
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  for (let dir = path.dirname(path.resolve(db)); ; dir = path.dirname(dir)) {
    const f = path.join(dir, 'familykeeper.json');
    if (fs.existsSync(f)) {
      const json = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (json.liveSite && json.db && real(path.resolve(dir, json.db)) === real(db)) return String(json.liveSite).replace(/\/+$/, '');
    }
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Why the site must not be built into `out` (the build deletes it first), or null. Inside the
 * familykeeper folder anything but the folder itself and site/ will do. Elsewhere only the folder the
 * "dist" setting names, and only if it holds none of familykeeper, the database or familykeeper.json,
 * and is empty or an earlier build.
 */
export function buildOutRefusal(out, config) {
  const root = config.appRoot || APP_ROOT, site = path.join(root, 'site');
  const inside = (dir, parent) => dir === parent || dir.startsWith(parent + path.sep);
  if (inside(root, out) || inside(site, out) || inside(out, site)) return 'that would delete familykeeper itself';
  if (inside(out, root)) return null;
  if (out !== config.distDir) return 'outside the familykeeper folder only the folder named by "dist" in familykeeper.json is built into';
  if (path.parse(out).root === out) return 'a whole drive';
  if (config.db && inside(config.db, out)) return 'the database is in it';
  if (config.configFile && inside(path.dirname(config.configFile), out)) return 'familykeeper.json is in it';
  if (fs.existsSync(out) && fs.readdirSync(out).length && !(fs.existsSync(path.join(out, 'index.html')) && fs.existsSync(path.join(out, 'data', 'tree.json')))) return 'it is not empty and not an earlier build';
  return null;
}
