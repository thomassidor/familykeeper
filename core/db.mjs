// The familykeeper database: one SQLite file (Node's built-in node:sqlite) that holds everything.
//
//   files + blobs     the data folder: GEDCOM, captures, corrections, research, photos, scans
//                     (path -> sha256 -> bytes; read it through core/vfs.mjs dbVfs)
//   materialized      the tree built from those files (core/materialize.mjs); a cache
//   settings          configuration;  secrets: sign-in code hashes and the session secret
//   users             the people who sign in, each with a role and a personal code (hashed)
//   audit_log         every change: who made it, what it was, before and after
//   photo_tags, photo_dates, dating_runs   edits made in the browser and AI observations
//
// The schema is versioned (schema_migrations); openDb applies what is missing.

import { DatabaseSync } from 'node:sqlite';
import { importLegacyResearch } from './research/store.mjs';
import { closeStore } from './media-store.mjs';
import fs from 'node:fs';
import path from 'node:path';

// Version 1 is the schema of the old family.db (photo edits, AI runs, settings) plus the data folder.
// Never change a migration once it has shipped; add the next one.
const MIGRATIONS = [
  { version: 1, name: 'one file for everything', sql: [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // A person (or an unknown person with a label) in a photo. x/y/w/h are fractions (0–1) of the
  // image's width and height; null when the person is in the photo but not placed yet.
  // status: confirmed | suggested (from the AI, waiting for review) | rejected (not in this photo)
  `CREATE TABLE IF NOT EXISTS photo_tags (
     id INTEGER PRIMARY KEY,
     media_key TEXT NOT NULL,
     person_id TEXT,
     label TEXT,
     x REAL, y REAL, w REAL, h REAL,
     source TEXT NOT NULL DEFAULT 'manual',
     status TEXT NOT NULL DEFAULT 'confirmed',
     note TEXT,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS photo_tags_media ON photo_tags(media_key)`,
  // A date decided by a person: typed in (source 'manual'), an estimate accepted as it was ('accepted'), or one
  // turned down ('rejected': then the years are those of the estimate not to use).
  `CREATE TABLE IF NOT EXISTS photo_dates (
     media_key TEXT PRIMARY KEY,
     year INTEGER, from_year INTEGER, to_year INTEGER,
     note TEXT,
     source TEXT NOT NULL DEFAULT 'manual',
     updated_at TEXT NOT NULL)`,
  // What the AI saw in a photo (observations only; the rules engine turns them into a date).
  `CREATE TABLE IF NOT EXISTS dating_runs (
     id INTEGER PRIMARY KEY,
     media_key TEXT NOT NULL,
     created_at TEXT NOT NULL,
     model TEXT,
     prompt_version TEXT,
     image_size TEXT,
     observations TEXT,
     usage TEXT,
     error TEXT)`,
  `CREATE INDEX IF NOT EXISTS dating_runs_media ON dating_runs(media_key, id)`,
    `CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    // the data folder: content-addressed, so a photo in two places is stored once
    `CREATE TABLE IF NOT EXISTS blobs (sha256 TEXT PRIMARY KEY, size INTEGER NOT NULL, data BLOB NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS files (
       path TEXT PRIMARY KEY,
       sha256 TEXT NOT NULL REFERENCES blobs(sha256),
       size INTEGER NOT NULL,
       mime TEXT,
       updated_at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS files_sha ON files(sha256)`,
    // generated documents (the tree); rebuilt when inputs_hash no longer matches
    `CREATE TABLE IF NOT EXISTS materialized (
       key TEXT PRIMARY KEY,
       inputs_hash TEXT NOT NULL,
       built_at TEXT NOT NULL,
       data TEXT NOT NULL,
       log TEXT)`,
    // secrets lived in settings in the old family.db
    `INSERT OR IGNORE INTO secrets (key, value, updated_at)
       SELECT key, value, datetime('now') FROM settings WHERE key = 'session_secret' OR key LIKE 'code\\_%' ESCAPE '\\'`,
    `DELETE FROM settings WHERE key = 'session_secret' OR key LIKE 'code\\_%' ESCAPE '\\'`,
  ] },
  { version: 2, name: 'audit log and import history', sql: [
    // who changed what: one row per change made in the browser or with the command line
    `CREATE TABLE IF NOT EXISTS audit_log (
       id INTEGER PRIMARY KEY,
       at TEXT NOT NULL,
       actor TEXT NOT NULL,
       action TEXT NOT NULL,
       entity TEXT,
       entity_id TEXT,
       detail TEXT)`,
    `CREATE INDEX IF NOT EXISTS audit_at ON audit_log(at)`,
    // every import (GEDCOM, captures, research groups, photos); the imported bytes stay in blobs
    // while a row refers to them, so an earlier import can be looked at or restored
    `CREATE TABLE IF NOT EXISTS imports (
       id INTEGER PRIMARY KEY,
       kind TEXT NOT NULL,
       label TEXT,
       path TEXT,
       sha256 TEXT,
       imported_at TEXT NOT NULL,
       actor TEXT NOT NULL,
       stats TEXT)`,
    `CREATE INDEX IF NOT EXISTS imports_kind ON imports(kind, imported_at)`,
  ] },
  { version: 3, name: 'research orchestrator', sql: [
    `CREATE TABLE IF NOT EXISTS research_lines (id TEXT PRIMARY KEY, title TEXT NOT NULL, pos INTEGER NOT NULL DEFAULT 0, data TEXT)`,
    // research areas (family branches, people, events, themes) and their leads, as in plan.json before
    `CREATE TABLE IF NOT EXISTS research_areas (
       id TEXT PRIMARY KEY, line TEXT, kind TEXT, title TEXT NOT NULL, question TEXT, status TEXT NOT NULL DEFAULT 'open',
       summary TEXT, pos INTEGER NOT NULL DEFAULT 0, data TEXT)`,
    `CREATE TABLE IF NOT EXISTS research_leads (
       id TEXT PRIMARY KEY, area_id TEXT REFERENCES research_areas(id) ON DELETE CASCADE,
       state TEXT NOT NULL DEFAULT 'ready', priority INTEGER NOT NULL DEFAULT 2, wait_until TEXT,
       pos INTEGER NOT NULL DEFAULT 0, data TEXT)`,
    `CREATE INDEX IF NOT EXISTS research_leads_state ON research_leads(state, priority)`,
    `CREATE TABLE IF NOT EXISTS lead_sources (lead_id TEXT NOT NULL, source_id TEXT NOT NULL, PRIMARY KEY (lead_id, source_id))`,
    // archives and web sites, with the rules the fetch tools enforce
    `CREATE TABLE IF NOT EXISTS sources (
       id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT, domains TEXT NOT NULL,
       state TEXT NOT NULL DEFAULT 'ok', blocked_until TEXT, access TEXT NOT NULL DEFAULT 'open',
       policy TEXT NOT NULL, canary TEXT, notes TEXT, pack TEXT, updated_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS source_checks (id INTEGER PRIMARY KEY, source_id TEXT NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT)`,
    // every request a research tool made: the rate limiter's memory and the provenance record
    `CREATE TABLE IF NOT EXISTS source_requests (
       id INTEGER PRIMARY KEY, task_id INTEGER, source_id TEXT NOT NULL, kind TEXT NOT NULL, url TEXT NOT NULL,
       at TEXT NOT NULL, status INTEGER, bytes INTEGER, blob_sha TEXT, note TEXT)`,
    `CREATE INDEX IF NOT EXISTS source_requests_src ON source_requests(source_id, at)`,
    `CREATE INDEX IF NOT EXISTS source_requests_task ON source_requests(task_id)`,
    `CREATE TABLE IF NOT EXISTS research_rounds (
       id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, ended_at TEXT, mode TEXT, trigger TEXT, runner TEXT,
       status TEXT NOT NULL DEFAULT 'running', usage TEXT, cost_usd REAL, report_md TEXT)`,
    `CREATE TABLE IF NOT EXISTS research_tasks (
       id INTEGER PRIMARY KEY, round_id INTEGER REFERENCES research_rounds(id), lead_id TEXT, group_id TEXT,
       runner TEXT, model TEXT, status TEXT NOT NULL DEFAULT 'ready', brief_md TEXT,
       started_at TEXT, ended_at TEXT, usage TEXT, cost_usd REAL, error TEXT,
       last_tool TEXT, last_tool_at TEXT, result TEXT, transcript_sha TEXT)`,
    // what a researcher recorded so far (kept if the task stops early); images point to blobs
    `CREATE TABLE IF NOT EXISTS research_staging (
       id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, sha256 TEXT, created_at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS research_staging_task ON research_staging(task_id)`,
    // the needs-you queue: tree fixes, questions, plan changes, sources to review
    `CREATE TABLE IF NOT EXISTS proposals (
       id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, payload TEXT, from_task INTEGER,
       state TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT, note TEXT)`,
    `CREATE INDEX IF NOT EXISTS proposals_state ON proposals(state)`,
    `CREATE TABLE IF NOT EXISTS research_events (
       id INTEGER PRIMARY KEY, at TEXT NOT NULL, round_id INTEGER, task_id INTEGER, kind TEXT NOT NULL, text TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS research_notes (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, date TEXT, text TEXT NOT NULL, data TEXT)`,
  ],
  // plan.json and log.json from the data folder become rows (core/research/store.mjs)
  js: (raw) => importLegacyResearch(raw) },
  // where the bytes of each blob live (core/media-store.mjs); large files in chunks
  { version: 4, name: 'media store', sql: [
    `ALTER TABLE blobs ADD COLUMN store TEXT NOT NULL DEFAULT 'inline'`,
    `CREATE TABLE IF NOT EXISTS blob_chunks (sha256 TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (sha256, n))`,
    `CREATE INDEX IF NOT EXISTS blobs_store ON blobs(store)`,
  ] },
  // personal sign-in: one row per person, with a role (viewer, contributor, admin). The code is kept
  // as an HMAC (to find the row) and a scrypt hash (to check it); both are secrets (backup --no-secrets).
  // Users are disabled, never deleted, so the audit log can always name who made a change.
  { version: 5, name: 'users and roles', sql: [
    `CREATE TABLE IF NOT EXISTS users (
       id INTEGER PRIMARY KEY,
       name TEXT NOT NULL,
       role TEXT NOT NULL,
       note TEXT,
       code_lookup TEXT UNIQUE,
       code_hash TEXT,
       session_version INTEGER NOT NULL DEFAULT 1,
       created_at TEXT NOT NULL,
       created_by TEXT,
       disabled_at TEXT,
       last_seen_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS audit_actor ON audit_log(actor, id)`,
    `CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity, entity_id, id)`,
  ] },
  // the tree itself, once it is kept in the database (core/tree-store.mjs) instead of being built from
  // the imported files. Empty until `familykeeper tree store` moves it in. Each person's and family's
  // `data` holds everything without a table of its own; the other columns are kept from it for queries.
  { version: 6, name: 'tree in the database', sql: [
    `CREATE TABLE IF NOT EXISTS tree_people (
       id TEXT PRIMARY KEY,
       full_name TEXT, given TEXT, surname TEXT,
       sex TEXT,
       is_deceased INTEGER NOT NULL DEFAULT 0,
       data TEXT NOT NULL,
       created_at TEXT NOT NULL, created_by TEXT,
       updated_at TEXT NOT NULL, updated_by TEXT)`,
    `CREATE TABLE IF NOT EXISTS tree_families (
       id TEXT PRIMARY KEY,
       data TEXT NOT NULL,
       created_at TEXT NOT NULL, created_by TEXT,
       updated_at TEXT NOT NULL, updated_by TEXT)`,
    // who is a parent (husband, wife) or a child in which family; family_pos orders the children,
    // person_pos orders a person's own families (as parent, as child)
    `CREATE TABLE IF NOT EXISTS tree_members (
       family_id TEXT NOT NULL REFERENCES tree_families(id) ON DELETE CASCADE,
       person_id TEXT NOT NULL REFERENCES tree_people(id) ON DELETE CASCADE,
       role TEXT NOT NULL CHECK (role IN ('husband', 'wife', 'child')),
       family_pos INTEGER NOT NULL,
       person_pos INTEGER NOT NULL,
       PRIMARY KEY (family_id, role, person_id))`,
    `CREATE INDEX IF NOT EXISTS tree_members_person ON tree_members(person_id, person_pos)`,
    `CREATE TABLE IF NOT EXISTS tree_events (
       id INTEGER PRIMARY KEY,
       owner_kind TEXT NOT NULL CHECK (owner_kind IN ('person', 'family')),
       owner_id TEXT NOT NULL,
       pos INTEGER NOT NULL,
       type TEXT NOT NULL,
       date TEXT, year INTEGER, place TEXT,
       data TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS tree_events_owner ON tree_events(owner_kind, owner_id, pos)`,
    `CREATE INDEX IF NOT EXISTS tree_events_year ON tree_events(type, year)`,
    `CREATE TABLE IF NOT EXISTS tree_media (
       id INTEGER PRIMARY KEY,
       owner_kind TEXT NOT NULL CHECK (owner_kind IN ('person', 'family')),
       owner_id TEXT NOT NULL,
       pos INTEGER NOT NULL,
       media_id TEXT,
       data TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS tree_media_owner ON tree_media(owner_kind, owner_id, pos)`,
    `CREATE INDEX IF NOT EXISTS tree_media_id ON tree_media(media_id)`,
    // the rest of the tree document (meta, albums, corrections), when it was stored, and a revision
    // that every change raises (core/materialize.mjs rebuilds when it changes)
    `CREATE TABLE IF NOT EXISTS tree_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ] },
  // where the places named in the tree are on a map (core/places.mjs): one row per place name, found
  // by the geocoder (server/geocode.mjs) or set by hand. key: the name without case or extra spaces.
  // status: found | missing (looked for, not found) | not-a-place. kind: exact | town | area | country.
  // source: osm (OpenStreetMap) | ai (Claude's own estimate) | manual | demo
  { version: 7, name: 'places on the map', sql: [
    `CREATE TABLE IF NOT EXISTS places (
       key TEXT PRIMARY KEY,
       name TEXT NOT NULL,
       status TEXT NOT NULL,
       lat REAL, lon REAL,
       kind TEXT,
       label TEXT,
       query TEXT,
       source TEXT NOT NULL,
       note TEXT,
       updated_at TEXT NOT NULL,
       updated_by TEXT)`,
  ] },
  // memories about a person and comments on a photo (core/memories.mjs). subject: a person id or a
  // photo's media key. author: the user's actor ("user:3"), or the shared role with the name they gave.
  // A removed one keeps its row (deleted_at) so the removal can be undone.
  { version: 8, name: 'memories and comments', sql: [
    `CREATE TABLE IF NOT EXISTS memories (
       id INTEGER PRIMARY KEY,
       subject_kind TEXT NOT NULL CHECK (subject_kind IN ('person', 'photo')),
       subject TEXT NOT NULL,
       body TEXT NOT NULL,
       author_actor TEXT NOT NULL,
       author_name TEXT,
       created_at TEXT NOT NULL,
       updated_at TEXT,
       deleted_at TEXT,
       deleted_by TEXT)`,
    'CREATE INDEX IF NOT EXISTS memories_subject ON memories (subject_kind, subject)',
    'CREATE INDEX IF NOT EXISTS memories_created ON memories (created_at)',
  ] },
  // a user's own person in the tree (person_id), and the person they said is them, waiting for an
  // admin to confirm (person_claim)
  { version: 9, name: 'users in the tree', sql: [
    'ALTER TABLE users ADD COLUMN person_id TEXT',
    'ALTER TABLE users ADD COLUMN person_claim TEXT',
  ] },
  // a user's e-mail address and whether they want the weekly digest (core/digest.mjs), and the key in
  // their private calendar link (a secret: left out of backup --no-secrets)
  { version: 10, name: 'digest and calendar', sql: [
    'ALTER TABLE users ADD COLUMN email TEXT',
    'ALTER TABLE users ADD COLUMN digest INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN calendar_key TEXT',
  ] },
  // the shared viewer and admin codes are gone: everyone signs in with their own code
  { version: 11, name: 'no shared codes', sql: [
    "DELETE FROM secrets WHERE key IN ('code_viewer', 'code_admin', 'code_viewer_version', 'code_admin_version')",
  ] },
  // the second reading of a finding's record image, by an agent that does not see the finding
  { version: 12, name: 'second readings', sql: [
    `CREATE TABLE IF NOT EXISTS research_readings (
       id INTEGER PRIMARY KEY, round_id INTEGER, group_id TEXT NOT NULL, finding TEXT NOT NULL, person TEXT,
       image TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', reading TEXT, result TEXT, created_at TEXT NOT NULL, read_at TEXT)`,
    'CREATE INDEX IF NOT EXISTS research_readings_finding ON research_readings (finding)',
  ] },
  // the columns keeperkit's users (server/auth.mjs) has for a login name and password, and for a setup
  // code; familykeeper doesn't use them yet. Secrets: left out of backup --no-secrets.
  // (Only the missing ones: keeperkit adds them itself too.)
  { version: 13, name: 'keeperkit users', sql: [
    'CREATE UNIQUE INDEX IF NOT EXISTS users_code_lookup ON users(code_lookup)',
  ], js: (db) => {
    const have = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
    for (const col of ['login', 'password_hash', 'setup_lookup', 'setup_hash', 'setup_expires_at']) {
      if (!have.has(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT`);
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_login ON users(login)');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_setup_lookup ON users(setup_lookup)');
  } },
  // photos the server analysed (0.13.0 and before) kept the whole picture in their run, as a list of numbers next
  // to its size: megabytes each, read for every photo at once, until the server ran out of memory
  { version: 14, name: 'no pictures in dating runs', sql: [
    `UPDATE dating_runs SET observations = json_remove(observations, '$.imageSize.buffer')
     WHERE CASE WHEN json_valid(observations) THEN json_type(observations, '$.imageSize.buffer') END IS NOT NULL`,
  ] },
  // people talking to each other: answers to a memory or comment, what is there for one user
  // (core/notices.mjs), and what readers say is wrong (core/suggestions.mjs)
  { version: 15, name: 'answers, notices and suggestions', sql: [
    `CREATE TABLE IF NOT EXISTS notices (
       id INTEGER PRIMARY KEY,
       user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       at TEXT NOT NULL,
       kind TEXT NOT NULL,
       subject_kind TEXT NOT NULL CHECK (subject_kind IN ('person', 'photo')),
       subject TEXT NOT NULL,
       label TEXT,
       from_actor TEXT NOT NULL,
       from_name TEXT,
       text TEXT,
       memory_id INTEGER,
       seen_at TEXT)`,
    'CREATE INDEX IF NOT EXISTS notices_user ON notices (user_id, seen_at)',
    `CREATE TABLE IF NOT EXISTS suggestions (
       id INTEGER PRIMARY KEY,
       subject_kind TEXT NOT NULL CHECK (subject_kind IN ('person', 'photo')),
       subject TEXT NOT NULL,
       label TEXT,
       body TEXT NOT NULL,
       author_actor TEXT NOT NULL,
       author_name TEXT,
       created_at TEXT NOT NULL,
       status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'declined')),
       answer TEXT,
       answered_by TEXT,
       answered_at TEXT)`,
    'CREATE INDEX IF NOT EXISTS suggestions_status ON suggestions (status)',
  ], js(db) {
    const add = (table, col, type) => { if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); };
    add('memories', 'reply_to', 'INTEGER');               // the memory or comment it answers
    add('users', 'notify', 'INTEGER NOT NULL DEFAULT 0'); // e-mail me what is for me
  } },
  // photos viewers send, waiting for a contributor (core/offers.mjs)
  { version: 16, name: 'photos that wait for a yes', sql: [
    `CREATE TABLE IF NOT EXISTS offers (
       id INTEGER PRIMARY KEY,
       path TEXT NOT NULL,
       name TEXT NOT NULL,
       caption TEXT,
       date TEXT,
       people TEXT,
       author_actor TEXT NOT NULL,
       author_name TEXT,
       created_at TEXT NOT NULL,
       status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'added', 'declined')),
       answer TEXT,
       answered_by TEXT,
       answered_at TEXT)`,
    'CREATE INDEX IF NOT EXISTS offers_status ON offers (status)',
  ] },
  // what a contributor may do besides, as a JSON list (server/auth.mjs RIGHTS)
  { version: 17, name: 'extra rights for contributors', sql: [], js(db) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'rights'").get()) db.exec('ALTER TABLE users ADD COLUMN rights TEXT');
  } },
  // what people said about a face, by its place in the photo (core/face-answers.mjs)
  { version: 18, name: 'answers about faces', sql: [
    `CREATE TABLE IF NOT EXISTS face_answers (
       id INTEGER PRIMARY KEY,
       media_key TEXT NOT NULL,
       x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
       answer TEXT NOT NULL CHECK (answer IN ('yes', 'no', 'unknown')),
       person_id TEXT,
       actor TEXT NOT NULL,
       name TEXT,
       at TEXT NOT NULL)`,
    'CREATE INDEX IF NOT EXISTS face_answers_media ON face_answers (media_key)',
  ] },
  // the family line a reviewer is kept to: a person's id (server/review.mjs)
  { version: 19, name: 'a family line for reviewers', sql: [], js(db) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'review_line'").get()) db.exec('ALTER TABLE users ADD COLUMN review_line TEXT');
  } },
  // what is written on the site, in its other languages; id: of the exact text (core/research/translate.mjs)
  { version: 20, name: 'translations', sql: [
    'CREATE TABLE IF NOT EXISTS translations (id TEXT NOT NULL, language TEXT NOT NULL, text TEXT NOT NULL, by TEXT, at TEXT NOT NULL, PRIMARY KEY (id, language))',
  ] },
  // the language a user reads the site in, and gets their e-mails in (core/languages.mjs)
  { version: 21, name: "a user's language", sql: [], js(db) {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'language'").get()) db.exec('ALTER TABLE users ADD COLUMN language TEXT');
  } },
  // what somebody did in a great event of their time (core/roles.mjs); apart from the tree, as some are for the owner only
  { version: 22, name: 'roles in world events', sql: [
    `CREATE TABLE IF NOT EXISTS person_roles (
       id INTEGER PRIMARY KEY,
       person_id TEXT NOT NULL,
       event TEXT NOT NULL,
       role TEXT NOT NULL,
       what TEXT, date TEXT, place TEXT,
       basis TEXT NOT NULL CHECK (basis IN ('record', 'told')),
       sources TEXT NOT NULL DEFAULT '[]',
       hidden INTEGER NOT NULL DEFAULT 0,
       state TEXT NOT NULL CHECK (state IN ('suggested', 'confirmed', 'dismissed')),
       why TEXT,
       by TEXT NOT NULL,
       created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    'CREATE INDEX IF NOT EXISTS person_roles_person ON person_roles (person_id)',
  ] },
  // which browser a task's researcher has: chrome (Claude in Chrome), own (the research browser) or none; null before this
  { version: 23, name: 'the browser of a research task', sql: [], js(db) {
    if (!db.prepare('PRAGMA table_info(research_tasks)').all().some((c) => c.name === 'browser')) db.exec('ALTER TABLE research_tasks ADD COLUMN browser TEXT');
  } },
  // whole pages of books that were read into an index (core/research/books.mjs); ids start at 1000001, beside the second readings
  { version: 24, name: 'pages of books read whole', sql: [
    `CREATE TABLE IF NOT EXISTS book_pages (
       id INTEGER PRIMARY KEY, book TEXT NOT NULL, page TEXT NOT NULL, url TEXT NOT NULL, sha256 TEXT NOT NULL,
       status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')), reading TEXT, read_by TEXT, created_at TEXT NOT NULL, read_at TEXT)`,
    'CREATE UNIQUE INDEX IF NOT EXISTS book_pages_page ON book_pages (book, page)',
  ] },
  // the archives a round leaves alone (a JSON list of source ids); null for none
  { version: 25, name: 'the archives a round leaves out', sql: [], js(db) {
    if (!db.prepare('PRAGMA table_info(research_rounds)').all().some((c) => c.name === 'without')) db.exec('ALTER TABLE research_rounds ADD COLUMN without TEXT');
  } },
  // what people said of the households that the tree was compared with (core/research/census-match.mjs): no (not them), or lead
  { version: 26, name: 'answers about matches in the censuses', sql: [
    `CREATE TABLE IF NOT EXISTS census_answers (
       person_id TEXT NOT NULL, record TEXT NOT NULL,
       answer TEXT NOT NULL CHECK (answer IN ('no', 'lead')), lead_id TEXT,
       by TEXT NOT NULL, at TEXT NOT NULL,
       PRIMARY KEY (person_id, record)) WITHOUT ROWID`,
  ] },
];
export const SCHEMA_VERSION = MIGRATIONS.at(-1).version;

/** Settings that are secrets: kept in their own table, left out of `backup --no-secrets`. */
export const isSecretKey = (k) => k === 'session_secret' || k.startsWith('code_') || k === 'mail.pass' || k === 'research.ownBrowserKey';

const now = () => new Date().toISOString();

export function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);

  const q = (sql) => db.prepare(sql);
  const st = {
    getSetting: q('SELECT value FROM settings WHERE key = ?'),
    setSetting: q('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    allSettings: q('SELECT key, value FROM settings ORDER BY key'),
    delSetting: q('DELETE FROM settings WHERE key = ?'),
    audit: q('INSERT INTO audit_log (at, actor, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?)'),
    auditRecent: q('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?'),
    addImport: q('INSERT INTO imports (kind, label, path, sha256, imported_at, actor, stats) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    imports: q('SELECT * FROM imports ORDER BY id DESC LIMIT ?'),
    getSecret: q('SELECT value FROM secrets WHERE key = ?'),
    delSecret: q('DELETE FROM secrets WHERE key = ?'),
    setSecret: q('INSERT INTO secrets (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'),
    tagsFor: q('SELECT * FROM photo_tags WHERE media_key = ? ORDER BY id'),
    allTags: q('SELECT * FROM photo_tags ORDER BY media_key, id'),
    tag: q('SELECT * FROM photo_tags WHERE id = ?'),
    insTag: q(`INSERT INTO photo_tags (media_key, person_id, label, x, y, w, h, source, status, note, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    updTag: q(`UPDATE photo_tags SET person_id = ?, label = ?, x = ?, y = ?, w = ?, h = ?, status = ?, note = ?, updated_at = ? WHERE id = ?`),
    delTag: q('DELETE FROM photo_tags WHERE id = ?'),
    dateFor: q('SELECT * FROM photo_dates WHERE media_key = ?'),
    allDates: q('SELECT * FROM photo_dates'),
    setDate: q(`INSERT INTO photo_dates (media_key, year, from_year, to_year, note, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(media_key) DO UPDATE SET year = excluded.year, from_year = excluded.from_year, to_year = excluded.to_year,
                note = excluded.note, source = excluded.source, updated_at = excluded.updated_at`),
    delDate: q('DELETE FROM photo_dates WHERE media_key = ?'),
    insRun: q(`INSERT INTO dating_runs (media_key, created_at, model, prompt_version, image_size, observations, usage, error)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    latestRun: q(`SELECT * FROM dating_runs WHERE media_key = ? AND error IS NULL ORDER BY id DESC LIMIT 1`),
    latestRuns: q(`SELECT r.* FROM dating_runs r JOIN (SELECT media_key, MAX(id) id FROM dating_runs WHERE error IS NULL GROUP BY media_key) l ON l.id = r.id`),
    runsFor: q('SELECT id, created_at, model, prompt_version, error FROM dating_runs WHERE media_key = ? ORDER BY id DESC'),
  };

  const parseRun = (r) => (r ? { ...r, observations: r.observations ? JSON.parse(r.observations) : null, usage: r.usage ? JSON.parse(r.usage) : null } : null);

  const handle = {
    raw: db,
    file,
    setting: (k) => (isSecretKey(k) ? st.getSecret.get(k) : st.getSetting.get(k))?.value ?? null,
    setSetting: (k, v) => (isSecretKey(k) ? st.setSecret.run(k, String(v), now()) : st.setSetting.run(k, String(v))),
    settings: () => Object.fromEntries(st.allSettings.all().map((r) => [r.key, r.value])),
    deleteSetting: (k) => (isSecretKey(k) ? st.delSecret : st.delSetting).run(k).changes > 0,
    /** Record a change. actor: 'cli', 'admin', 'agent:<name>'… detail: any JSON (never secrets). */
    audit: (actor, action, entity = null, entityId = null, detail = null) =>
      st.audit.run(now(), String(actor), action, entity, entityId == null ? null : String(entityId), detail == null ? null : JSON.stringify(detail)),
    auditLog: (limit = 50) => st.auditRecent.all(limit).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })),
    /**
     * The audit log, newest first, with filters: actor (exact), action (a prefix such as "person."),
     * entity + entityId, beforeId (paging: rows older than this id), hideDone (leave out the
     * "….done" summary rows). Returns at most `limit` rows.
     */
    auditQuery({ limit = 100, actor = null, action = null, entity = null, entityId = null, beforeId = null, hideDone = true } = {}) {
      const where = [], args = [];
      if (actor) { where.push('actor = ?'); args.push(String(actor)); }
      if (action) { where.push("action LIKE ? ESCAPE '\\'"); args.push(`${String(action).replace(/[\\%_]/g, (c) => `\\${c}`)}%`); }
      if (entity) { where.push('entity = ?'); args.push(String(entity)); }
      if (entityId != null) { where.push('entity_id = ?'); args.push(String(entityId)); }
      if (beforeId) { where.push('id < ?'); args.push(Number(beforeId)); }
      if (hideDone) where.push("action NOT LIKE '%.done'");
      const sql = `SELECT * FROM audit_log${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
      return db.prepare(sql).all(...args, Math.max(1, Math.min(1000, Number(limit) || 100))).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
    },
    /** The audit rows about a person: changes to them, relatives added or linked to them, changes to a family they are a partner in, and files added with them in it. */
    auditAboutPerson(id, { limit = 200 } = {}) {
      const sql = `SELECT * FROM audit_log WHERE (entity = 'person' AND entity_id = ?)
        OR (action IN ('person.add', 'person.link') AND json_extract(detail, '$.relation.to') = ?)
        OR (action = 'family.update' AND ? IN (json_extract(detail, '$.members.husband'), json_extract(detail, '$.members.wife')))
        OR (entity = 'media' AND EXISTS (SELECT 1 FROM json_each(audit_log.detail, '$.people') WHERE value = ?))
        OR (entity = 'media' AND EXISTS (SELECT 1 FROM json_each(audit_log.detail, '$.peopleBefore') WHERE value = ?))
        OR (action = 'media.delete' AND EXISTS (SELECT 1 FROM json_each(audit_log.detail, '$.holders') WHERE json_extract(value, '$.owner') = ?))
        ORDER BY id DESC LIMIT ?`;
      const pid = String(id);
      return db.prepare(sql).all(pid, pid, pid, pid, pid, pid, Math.max(1, Math.min(1000, Number(limit) || 200))).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
    },
    recordImport: (kind, { label = null, path = null, sha256 = null, actor = 'cli', stats = null } = {}) =>
      Number(st.addImport.run(kind, label, path, sha256, now(), actor, stats == null ? null : JSON.stringify(stats)).lastInsertRowid),
    importHistory: (limit = 50) => st.imports.all(limit).map((r) => ({ ...r, stats: r.stats ? JSON.parse(r.stats) : null })),
    schemaVersion: () => currentVersion(db),

    tagsFor: (key) => st.tagsFor.all(key),
    allTags: () => st.allTags.all(),
    tag: (id) => st.tag.get(id) || null,
    addTag(key, t) {
      const r = st.insTag.run(key, t.person_id ?? null, t.label ?? null, t.x ?? null, t.y ?? null, t.w ?? null, t.h ?? null,
        t.source || 'manual', t.status || 'confirmed', t.note ?? null, now(), now());
      return Number(r.lastInsertRowid);
    },
    updateTag(id, t) {
      const old = st.tag.get(id);
      if (!old) return false;
      const v = { ...old, ...t };
      st.updTag.run(v.person_id ?? null, v.label ?? null, v.x ?? null, v.y ?? null, v.w ?? null, v.h ?? null, v.status, v.note ?? null, now(), id);
      return true;
    },
    deleteTag: (id) => st.delTag.run(id).changes > 0,

    dateFor: (key) => st.dateFor.get(key) || null,
    allDates: () => st.allDates.all(),
    setDate: (key, d) => st.setDate.run(key, d.year ?? null, d.from ?? null, d.to ?? null, d.note ?? null, d.source || 'manual', now()),
    clearDate: (key) => st.delDate.run(key),

    addRun(key, run) {
      const r = st.insRun.run(key, now(), run.model ?? null, run.promptVersion ?? null, run.imageSize ? JSON.stringify(run.imageSize) : null,
        run.observations ? JSON.stringify(run.observations) : null, run.usage ? JSON.stringify(run.usage) : null, run.error ?? null);
      return Number(r.lastInsertRowid);
    },
    latestRun: (key) => parseRun(st.latestRun.get(key)),
    latestRuns: () => new Map(st.latestRuns.all().map((r) => [r.media_key, parseRun(r)])),
    runsFor: (key) => st.runsFor.all(key),
    transaction(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => { closeStore(handle); db.close(); },
  };
  return handle;
}

function currentVersion(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT NOT NULL)');
  return db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v || 0;
}

function migrate(db) {
  const have = currentVersion(db);
  if (have > SCHEMA_VERSION) throw new Error(`This database has schema version ${have}; this familykeeper knows up to ${SCHEMA_VERSION}. Update familykeeper.`);
  for (const m of MIGRATIONS.filter((x) => x.version > have)) {
    db.exec('BEGIN');
    try {
      for (const sql of m.sql) db.exec(sql);
      m.js?.(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, now());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}
