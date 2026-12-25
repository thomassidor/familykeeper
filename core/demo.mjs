// The demo family (demo/, made by demo/make-demo.mjs) into a database: the GEDCOM, photos and the
// film, an enrichment file, an external tree, a correction, an addition and a research group, all
// through the normal checked write path, plus the settings a demo site needs and where its places are.

//
// loadDemo(db)        the family itself
// addDemoLife(db)     what people do on a site: its made-up relatives' memories and comments (life.json), and
//                     who is where in the photos
// freshenDemo(db)     moves the dates of those along, so "What's new" is never empty
// startPublicDemo()   a new database in a temporary folder with all of it, for `familykeeper demo`: the server
//                     then lets anyone look around as a guest and answers nothing but reading (server/server.mjs)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_ROOT } from './config.mjs';
import { applyChanges, walkDir } from './imports.mjs';
import { setPlace } from './places.mjs';
import { openDb } from './db.mjs';
import { roleDate } from './roles.mjs';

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
  // where its places are, so the map works without looking them up
  if (fs.existsSync(path.join(dir, 'places.json'))) {
    const { places } = JSON.parse(fs.readFileSync(path.join(dir, 'places.json'), 'utf8'));
    for (const [name, [lat, lon, kind]] of Object.entries(places || {})) setPlace(db, name, { lat, lon, kind, source: 'demo' }, actor);
  }
  return { ...r, info, files: changes.length };
}

/**
 * Whether this process is a public demo, and its database: set by startPublicDemo() only. There is no flag,
 * setting or variable for it, so a site with a real family can't be opened to guests by mistake.
 */
export const publicDemo = { on: false, config: null };

const lifeOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'life.json'), 'utf8'));
const timeAgo = (days, now) => new Date(now.getTime() - days * 864e5).toISOString();

/**
 * The made-up relatives who use the site, what they wrote, and who is where in the photos. The relatives are
 * users turned off, with no user name, password or code: they are only there to have written it.
 */
export function addDemoLife(db, { dir = DEMO_DIR, now = new Date() } = {}) {
  const life = lifeOf(dir);
  const user = db.raw.prepare("INSERT INTO users (name, role, note, created_at, created_by, disabled_at, person_id) VALUES (?, 'contributor', 'Made up, for the demo: cannot sign in.', ?, 'cli', ?, ?)");
  const memory = db.raw.prepare('INSERT INTO memories (subject_kind, subject, body, author_actor, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  db.transaction(() => {
    const at = now.toISOString(), ids = {};
    for (const [name, person] of Object.entries(life.relatives)) ids[name] = Number(user.run(name, at, at, person).lastInsertRowid);
    const actorOf = (name) => `user:${ids[name]}`;
    const write = (m) => {
      const [kind, subject] = m.person ? ['person', m.person] : ['photo', m.photo];
      const id = memory.run(kind, subject, m.body, actorOf(m.by), m.by, at).lastInsertRowid;
      db.audit(actorOf(m.by), 'memory.add', 'memory', String(id), { kind, subject, label: m.label, body: m.body, author: m.by });
    };
    const mark = (f) => {
      const [x, y, w, h] = f.box;
      const id = db.addTag(f.photo, { person_id: f.person || null, label: f.label || null, x, y, w, h, source: 'manual', status: 'confirmed' });
      if (f.by) db.audit(actorOf(f.by), 'photo.tag.add', 'photo_tag', id, { after: { media: f.photo, person: f.person, status: 'confirmed' } });
    };
    for (const f of life.faces.filter((x) => !x.by)) mark(f);
    // then what is in the log, the oldest first: "What's new" lists it in the order it was written
    for (const x of [...life.memories, ...life.faces.filter((f) => f.by)].sort((p, q) => q.daysAgo - p.daysAgo)) (x.box ? mark : write)(x);
  });
  const role = db.raw.prepare('INSERT INTO person_roles (person_id, event, role, what, date, place, basis, sources, hidden, state, why, by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const r of life.roles || []) role.run(r.person, r.event, r.role, r.what || null, r.date ? JSON.stringify(roleDate(r.date)) : null, r.place || null, r.basis, JSON.stringify(r.sources || []), r.hidden ? 1 : 0, r.state, r.why || null, 'cli', now.toISOString(), now.toISOString());
  freshenDemo(db, { dir, now });
  return { memories: life.memories.length, faces: life.faces.length };
}

/** Date what the relatives did so many days before `now`, as life.json says. */
export function freshenDemo(db, { dir = DEMO_DIR, now = new Date() } = {}) {
  const life = lifeOf(dir);
  const log = db.raw.prepare('UPDATE audit_log SET at = ? WHERE entity = ? AND entity_id = ?');
  const memory = db.raw.prepare('UPDATE memories SET created_at = ? WHERE id = ?');
  const memoryId = db.raw.prepare('SELECT id FROM memories WHERE subject = ? AND body = ?');
  const tagId = db.raw.prepare('SELECT id FROM photo_tags WHERE media_key = ? AND person_id = ?');
  db.transaction(() => {
    for (const m of life.memories) {
      const r = memoryId.get(m.person || m.photo, m.body);
      if (r) { memory.run(timeAgo(m.daysAgo, now), r.id); log.run(timeAgo(m.daysAgo, now), 'memory', String(r.id)); }
    }
    for (const f of life.faces.filter((x) => x.by)) {
      const r = tagId.get(f.photo, f.person);
      if (r) log.run(timeAgo(f.daysAgo, now), 'photo_tag', String(r.id));
    }
  });
}

/**
 * Make the public demo's database in a new temporary folder, removed when the process ends. Whatever
 * --db, FAMILYKEEPER_DB or familykeeper.json name is not looked at.
 */
export function startPublicDemo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'familykeeper-demo-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still open on Windows */ } });
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
  const file = path.join(dir, 'demo.fkdb');
  const db = openDb(file);
  loadDemo(db);
  addDemoLife(db);
  db.close();
  publicDemo.on = true;
  publicDemo.config = { db: file, cacheDir: path.join(dir, 'cache'), distDir: path.join(dir, 'dist'), configFile: null, appRoot: APP_ROOT };
}
