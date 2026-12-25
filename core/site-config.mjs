// What the site needs besides the tree, from settings (served as data/site.json, and written by the
// static build): the title, the language for sorting names, and the history shown on the timeline.
//
//   site.title          default: "<root person's surname> family tree", worked out by the site
//   site.locale         BCP 47 language for sorting and capitals (default "en"); "da…" also puts the
//                       interface in Danish (site/js/i18n.js)
//   site.languages      the languages everything is translated into: "da, en" (core/languages.mjs)
//   site.historyPacks   JSON list of packs/history/<name>.json (default ["world"])
//   site.historyExtra   JSON list of more events: [{ from, to?, title, text?, id? }]; with an id, people can have
//                       a role in it (core/roles.mjs)
//   site.hideLinksTo    JSON list of web sites (host names, e.g. ["example.com"]) the site never links
//                       to: links to them and their subdomains are left out everywhere (a source the
//                       family no longer uses). The data keeps them.
//   site.hideSystems    JSON list of source systems (their ids in the tree's meta.systems, e.g.
//                       ["oldsite"]) the site never names: no "Source: …" labels, no credits "Shared
//                       on …", no references to their documents, "the imported tree" for the main one.
//
// Packs are looked for in <folder of familykeeper.json>/packs/history, then in familykeeper's own.

import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig, APP_ROOT } from './config.mjs';
import { siteLanguages } from './languages.mjs';

const json = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

function packDirs() {
  const dirs = [];
  try { const { configFile } = resolveConfig(); if (configFile) dirs.push(path.join(path.dirname(configFile), 'packs', 'history')); } catch { /* none */ }
  dirs.push(path.join(APP_ROOT, 'packs', 'history'));
  return [...new Set(dirs)];
}

/** The history packs there are: [{ pack, title, events: n }]. */
function historyPacks() {
  const seen = new Map();
  for (const dir of packDirs()) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      const name = f.replace(/\.json$/, '');
      if (seen.has(name)) continue;
      try { const p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); seen.set(name, { pack: name, title: p.title || name, events: p.events || [], file: path.join(dir, f) }); } catch { /* skip a broken pack */ }
    }
  }
  return [...seen.values()];
}

/** Events of the chosen packs plus the extra ones; the same event from two packs becomes one. da: the event in Danish. */
function historyEvents(names = ['world'], extra = []) {
  const packs = new Map(historyPacks().map((p) => [p.pack, p]));
  const out = new Map();
  for (const e of [...names.flatMap((n) => packs.get(n)?.events || []), ...extra]) {
    if (!e || !Number.isInteger(e.from) || !e.title) continue;
    const k = `${e.from}|${e.to ?? ''}|${e.title.toLowerCase()}`;
    const had = out.get(k);
    const add = (a, b) => { if (b && !(a.text || '').includes(b)) a.text = [a.text, b].filter(Boolean).join(' '); };
    if (had) { if (e.id) had.id = e.id; add(had, e.text); if (had.da) add(had.da, e.da?.text); }
    else out.set(k, { from: e.from, ...(e.to ? { to: e.to } : {}), title: e.title, ...(e.id ? { id: e.id } : {}), ...(e.text ? { text: e.text } : {}), ...(e.da?.title ? { da: { ...e.da } } : {}) });
  }
  return [...out.values()].sort((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from));
}

/** The events somebody can have a role in (core/roles.mjs): those with an id, of the site's packs; and those in `used`, whichever pack has them. */
export function allRoleEvents(db, used = []) {
  const s = db.settings(), mine = historyEvents(json(s['site.historyPacks'], ['world']), json(s['site.historyExtra'], [])).filter((e) => e.id);
  const have = new Set(mine.map((e) => e.id));
  const more = used.some((id) => !have.has(id)) ? historyEvents(historyPacks().map((p) => p.pack)).filter((e) => used.includes(e.id) && !have.has(e.id)) : [];
  return [...mine, ...more].sort((a, b) => a.from - b.from);
}

export function siteConfig(db) {
  const s = db.settings();
  return {
    title: s['site.title'] || null,
    locale: s['site.locale'] || 'en',
    languages: siteLanguages(db),
    history: historyEvents(json(s['site.historyPacks'], ['world']), json(s['site.historyExtra'], [])),
    hideSystems: [].concat(json(s['site.hideSystems'], [])).map((x) => String(x).trim()).filter(Boolean),
    hideLinksTo: [].concat(json(s['site.hideLinksTo'], [])).map((h) => String(h).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean),
  };
}
