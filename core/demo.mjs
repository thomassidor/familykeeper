// The demo family (demo/, made by demo/make-demo.mjs) into a database: the GEDCOM, photos and the
// film, an enrichment file, an external tree, a correction, an addition and a research group, all
// through the normal checked write path, plus the settings a demo site needs.

import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT } from './config.mjs';
import { applyChanges, walkDir } from './imports.mjs';

export const DEMO_DIR = path.join(APP_ROOT, 'demo');

export function loadDemo(db, { actor = 'cli', dir = DEMO_DIR } = {}) {
  if (!fs.existsSync(path.join(dir, 'family.ged'))) throw new Error(`No demo family in ${dir}`);
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'demo.json'), 'utf8'));
  const file = (rel) => fs.readFileSync(path.join(dir, rel));
  const changes = [
    { path: 'sources/family.ged', bytes: file('family.ged') },
    ...['corrections.json', 'additions.json'].map((f) => ({ path: f, bytes: file(f) })),
    ...['enrichment', 'external', 'research', 'media'].flatMap((sub) => (fs.existsSync(path.join(dir, sub)) ? walkDir(path.join(dir, sub)) : [])
      .map((rel) => ({ path: `${sub}/${rel.split(path.sep).join('/')}`, bytes: file(path.join(sub, rel)) }))),
  ];
  const r = applyChanges(db, changes, {
    actor, action: 'demo', force: true,
    settings: { 'site.title': info.title, 'tree.rootPerson': info.root, 'site.historyPacks': '["world"]', 'pipeline.gedcom': 'sources/family.ged' },
    after: (d) => d.recordImport('demo', { label: 'demo family', path: 'sources/family.ged', actor, stats: { people: info.people, families: info.families } }),
  });
  return { ...r, info, files: changes.length };
}
