// Adapters: code for one family's own sources that does not belong in familykeeper itself, such as
// a parser for a relative's website or details captured by hand from a genealogy site. They live in
// the private repository, never in the public one.
//
// An adapter is a folder adapters/<name>/ with an index.mjs whose default export is:
//
//   {
//     name: 'my-source',                 // a-z, 0-9, dashes
//     version: 1,                        // bump to rebuild cached trees when the adapter changes
//     order: 50,                         // pipeline order among adapters (after GEDCOM and media files,
//                                        // before enrichment, external trees and research)
//     system: { label: 'Example site' }, // optional: how the site names this source ("Shared on …")
//     detect(vfs) -> boolean,            // does the data folder hold this adapter's input?
//     run(tree, ctx) -> void,            // change the tree; ctx = { vfs, ov, now, log, warnings, options }
//                                        // ov.write(rel, bytes) adds a generated file (never stored)
//     files: [{ match(rel) -> boolean, kind: 'my-kind', check(data) -> string[] errors }],  // optional
//     settings: { 'pipeline.myOption': 'description' },                                 // optional
//     importCommand: { name, usage, run({ db, I, args, opt, change }) },                 // optional CLI
//     generated: [/^my-output\.json$/],  // optional: files run() writes, never stored by migrate-legacy
//     migrateLegacy(db, dataDir) {},     // optional: settings to carry over from an old data folder
//   }
//
// Folders searched, first match of a name wins: <folder of familykeeper.json>/adapters, then the
// familykeeper folder's own adapters/ (empty in the public repository). Loading happens once, when
// this module is first imported, so every entry point sees the same set.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveConfig, APP_ROOT } from './config.mjs';

const NAME = /^[a-z0-9][a-z0-9-]*$/;

function adapterDirs() {
  const dirs = [];
  try {
    const { configFile } = resolveConfig();
    if (configFile) dirs.push(path.join(path.dirname(configFile), 'adapters'));
  } catch { /* no config: only the app's own folder */ }
  if (process.env.FAMILYKEEPER_ADAPTERS) dirs.unshift(...process.env.FAMILYKEEPER_ADAPTERS.split(path.delimiter));
  dirs.push(path.join(APP_ROOT, 'adapters'));
  return [...new Set(dirs.map((d) => path.resolve(d)))];
}

async function load() {
  const found = new Map();
  const errors = [];
  for (const dir of adapterDirs()) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name, 'index.mjs');
      if (!NAME.test(name) || found.has(name) || !fs.existsSync(file)) continue;
      try {
        const a = (await import(pathToFileURL(file).href)).default;
        if (!a || a.name !== name || typeof a.run !== 'function' || typeof a.detect !== 'function') {
          errors.push(`${file}: the default export needs name "${name}", detect() and run()`);
          continue;
        }
        found.set(name, { order: 50, version: 1, files: [], settings: {}, ...a, dir: path.dirname(file) });
      } catch (e) { errors.push(`${file}: ${e.message}`); }
    }
  }
  return { list: [...found.values()].sort((x, y) => x.order - y.order || x.name.localeCompare(y.name)), errors };
}

const loaded = await load();
for (const e of loaded.errors) console.error(`adapter not loaded: ${e}`);

/** The adapters found, in pipeline order. */
export const adapters = () => loaded.list;
export const adapterErrors = () => loaded.errors;
export const getAdapter = (name) => loaded.list.find((a) => a.name === name) || null;

/** "name@version" of each adapter, for the tree's inputs hash. */
export const adapterSignature = () => loaded.list.map((a) => `${a.name}@${a.version}`).join(',');

/**
 * The adapters to run for a data folder: the ones named in `required` (setting pipeline.adapters, a
 * JSON list; a missing one is an error, so a tree is never built without them), otherwise every
 * loaded adapter whose input is there.
 */
export function adaptersFor(vfs, required = null) {
  if (required?.length) {
    const missing = required.filter((n) => !getAdapter(n));
    if (missing.length) throw new Error(`This database needs the adapter(s) ${missing.join(', ')}, which are not installed (adapters/<name>/index.mjs).`);
    return loaded.list.filter((a) => required.includes(a.name));
  }
  return loaded.list.filter((a) => { try { return a.detect(vfs); } catch { return false; } });
}

/** A file check an adapter declares for a path, or null. */
export function adapterFileKind(rel) {
  for (const a of loaded.list) for (const f of a.files) if (f.match(rel)) return { adapter: a.name, ...f };
  return null;
}
