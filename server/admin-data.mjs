// /api/admin/data/…: the Admin → Data and Admin → Settings pages. Status, the data folder (browse, download, upload, remove),
// GEDCOM import, settings, backup download, the audit log and the import history. (Who can sign in
// is on Admin → Users: server/admin-users.mjs.)
// Every change goes through core/imports.mjs (checked, previewed with ?dryRun=1, audited).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { applyChanges, importGedcom, ChangeRejected } from '../core/imports.mjs';
import { treeStatus, treeJson } from '../core/materialize.mjs';
import { storedInfo, isEmptyStart, treeRevision } from '../core/tree-store.mjs';
import { treeToGedcom } from '../core/gedcom-export.mjs';
import { withImpact } from '../core/impact.mjs';
import { backup } from '../core/backup.mjs';
import { backupState } from '../core/backup-schedule.mjs';
import { storagePaths } from '../core/media-store.mjs';
import { isSecretKey } from '../core/db.mjs';
import { cleanRel } from '../core/vfs.mjs';
import { kindOf } from '../core/validate.mjs';
import { POLICY_HELP } from '../core/research/policy.mjs';
import { DEFAULT_MODEL } from 'keeperkit/llm';
import { adapters } from '../core/adapters.mjs';
import { folderProblem } from '../core/explain.mjs';

const MAX_UPLOAD = 64 * 1024 * 1024;
const SETTING_KEY = /^[a-z][a-z0-9_.-]{1,80}$/i;
// settings the page explains; any other key can be set too
export const KNOWN_SETTINGS = {
  'site.title': 'The name of the site, in the header and the browser tab (default: the surname of the person the tree starts from).',
  'site.languages': 'The languages everything on the site should be in, e.g. "da, en": what is written in one of them is translated into the others by a Claude sub-agent after each round. Empty: the site\'s own language and the one the research is written in.',
  'site.locale': 'The language the site is in for whoever has not chosen one, and how names are sorted: en (default), da, da-DK …',
  'site.historyExtra': 'More history beside the timeline, as a JSON list: [{"from": 1914, "to": 1918, "title": "…", "text": "…", "id": "…"}]. "to" and "text" can be left out; with an id, people can have a part in it under World events.',
  'site.hideSystems': 'Sources the site does not name, as a JSON list of their ids (e.g. a site the family no longer uses).',
  'site.hideLinksTo': 'Websites the pages do not link to, as a JSON list of addresses (e.g. ["example.com"]).',
  'site.historyPacks': 'History shown beside the timeline: a JSON list of packs from packs/history (default ["world"]).',
  'tree.rootPerson': 'The id of the person the tree starts from (the home page and the "direct line" views).',
  'privacy.assumeDeceasedAfterYears': 'Someone born more than this many years ago, with no death recorded, is taken to have died (default 100).',
  'ai.model': `The Claude model for photo dating and the research runner (default ${DEFAULT_MODEL}).`,
  'ai.backend': 'How the site asks Claude to read place names and photos: api (the Claude API), claude-code (the Claude Code command on the server, on a Claude plan) or auto (default: the API when it has credentials, else Claude Code).',
  'ai.familyContext': 'A few lines about where the family lived and when, given to the photo-dating AI.',
  'pipeline.gedcom': 'Which GEDCOM file in sources/ the tree is built from (when there are several).',
  'pipeline.gedcomDialect': 'Read the GEDCOM in this dialect (generic, or the name of a site whose export it is), whatever its header says. Usually left empty.',
  'pipeline.adapters': 'Adapters this data needs, as a JSON list; the tree is not built without them. Empty: the ones whose input is there.',
  'storage.maxUploadMB': 'The largest media file an upload may be (default 4096).',
  'backup.dir': 'A folder for backups made on a schedule, on another disk or a synced folder. Empty: no scheduled backups.',
  'backup.everyHours': 'How often the server makes a scheduled backup, in hours (default 24).',
  'backup.keep': 'How many scheduled backups to keep in backup.dir; the oldest go (default 14).',
  'site.url': 'The address the family opens the site at (https://…), for links in e-mails and the calendar, and for research from Claude.',
  'site.countPages': '1 counts which kinds of pages are opened (a person, the photos, the map; never which one, or by whom) with tallykeeper, behind /_tk/ on this address. Default: off.',
  'research.remote': '1 lets an admin connect Claude (claude.ai, the Claude apps, or Claude Code on any machine) to run research here, at <site.url>/mcp; each app is allowed on a page of its own and listed on Admin → Users. Needs site.url with https. 0 (default): off.',
  'mail.host': 'The mail server the weekly e-mail is sent through (e.g. smtp.example.com). Empty: no e-mail.',
  'mail.port': 'Its port (default 587, or 465 with mail.secure = tls).',
  'mail.secure': 'starttls (default), tls, or none (only for a relay on this machine).',
  'mail.user': 'The account to sign in to the mail server with.',
  'mail.pass': 'Its password (a secret: not shown, left out of backup --no-secrets).',
  'mail.from': 'The address the e-mail comes from (default mail.user).',
  'digest.day': 'The day the weekly e-mail goes out: 0 = Sunday … 6 = Saturday (default 0).',
  'digest.hour': 'The hour it goes out, server time (default 8).',
  'storage.media': 'Where media bytes are kept (inline, sidecar, folder). Change it with: familykeeper storage move <mode>.',
  ...POLICY_HELP,
  ...Object.assign({}, ...adapters().map((a) => a.settings || {})),
};

export function readRaw(req, limit = MAX_UPLOAD) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) return reject(Object.assign(new Error(`larger than ${limit / 1048576} MB`), { status: 413 }));
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error(`larger than ${limit / 1048576} MB`), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** The time of the last change that a built site (dist/) would not show yet. */
function lastDataChange(db) {
  return db.raw.prepare(`SELECT MAX(at) at FROM audit_log WHERE action LIKE 'files%' OR action LIKE 'import.%' OR action LIKE 'research.import%' OR action LIKE 'settings.%' OR action LIKE 'person.%' OR action LIKE 'tree.%'`).get().at || null;
}

/** Remove a temporary backup and the media copies backup() wrote beside it. */
function removeBackup(file, media) {
  const side = storagePaths(file).sidecar;
  for (const f of [file, media?.sidecar || side, media?.manifest || `${side.replace(/\.fkdb$/, '')}.json`]) fs.rm(f, { force: true }, () => {});
}

function distInfo(distDir) {
  const f = path.join(distDir, 'data', 'tree.json');
  if (!fs.existsSync(f)) return null;
  try {
    const t = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { builtAt: t.meta?.build?.builtAt || t.meta?.build?.at || fs.statSync(f).mtime.toISOString(), mode: t.meta?.build?.mode || null };
  } catch { return { builtAt: fs.statSync(f).mtime.toISOString(), mode: null }; }
}

export function createDataApi({ svc, config, auth, live, json, headers }) {
  const { db, vfs } = svc;
  // setup.*: where the first setup stands (server/setup.mjs), nothing to change by hand
  const shownSettings = () => Object.fromEntries(Object.entries(db.settings()).filter(([k]) => !k.startsWith('setup.') && k !== 'owner.user'));
  const outcome = (res, r) => json(res, 200, { report: r.report, warnings: r.warnings, written: r.written, removed: r.removed, dryRun: r.dryRun });
  const rejected = (res, e) => json(res, 422, { error: 'Not stored: a check failed.', errors: e.errors, warnings: e.warnings });
  /** Media kept outside the database file (a sidecar or a folder): not in a downloaded backup. */
  const mediaOutside = () => {
    const { mode, byStore } = vfs.store.summary();
    const out = ['sidecar', 'folder'].map((k) => byStore[k] || { n: 0, bytes: 0 });
    return { mode, outside: { n: out[0].n + out[1].n, bytes: out[0].bytes + out[1].bytes } };
  };

  return async function handle(req, res, seg, q, who) {
    const actor = who.actor;
    const m = req.method;
    const sub = seg[1] || '';

    if (sub === '' && m === 'GET') {
      const n = (sql) => db.raw.prepare(sql).get();
      const f = n('SELECT COUNT(*) files, COALESCE(SUM(size), 0) bytes FROM files');
      const b = n('SELECT COUNT(*) n, COALESCE(SUM(size), 0) bytes FROM blobs');
      const t = treeStatus(db);
      return json(res, 200, {
        db: { file: config.db, bytes: fs.statSync(config.db).size, schema: db.schemaVersion() },
        files: { count: f.files, bytes: f.bytes, distinct: b.n, distinctBytes: b.bytes },
        tree: t,
        stored: storedInfo(db) ? { ...storedInfo(db), revision: treeRevision(db), empty: isEmptyStart(db) } : null,   // empty: nobody added yet, so a GEDCOM may still come in
        owner: auth.isOwner(who.userId),
        settings: shownSettings(),
        known: KNOWN_SETTINGS,
        site: live ? { mode: 'live' } : { mode: 'dist', dist: distInfo(config.distDir), lastDataChange: lastDataChange(db) },
        imports: db.importHistory(15),
        backups: backupState(db),
        media: mediaOutside(),
      });
    }

    // ---------- the data folder ----------
    if (sub === 'files' && m === 'GET') {
      const dir = cleanRel(q.get('dir') || '') ?? '';
      const items = vfs.list(dir).map((name) => {
        const rel = dir ? `${dir}/${name}` : name;
        const meta = vfs.meta(rel);
        if (!meta) return { name, path: rel, folder: true };
        const row = db.raw.prepare('SELECT updated_at FROM files WHERE path = ?').get(rel);
        return { name, path: rel, folder: false, size: meta.size, mime: meta.mime, updated: row?.updated_at };
      });
      items.sort((a, b) => (b.folder - a.folder));
      return json(res, 200, { dir, items });
    }
    if (sub === 'file') {
      const rel = cleanRel(q.get('path') || '');
      if (!rel) return json(res, 400, { error: 'Give a path inside the data folder.' });
      if (m === 'GET') {
        const meta = vfs.meta(rel);
        if (!meta) return json(res, 404, { error: 'No such file.' });
        res.writeHead(200, { ...headers, 'Content-Type': meta.mime || 'application/octet-stream', 'Content-Length': meta.size,
          'Content-Disposition': `attachment; filename="${path.posix.basename(rel).replace(/[^\w.\- ]/g, '_')}"`, 'Cache-Control': 'no-store' });
        if (m === 'HEAD' || meta.size === 0) return res.end();
        return vfs.stream(rel).pipe(res);
      }
      const dryRun = q.get('dryRun') === '1', force = q.get('force') === '1';
      try {
        if (m === 'PUT' && !kindOf(rel)) {
          // media and other unchecked files stream into the store, never whole in memory
          const maxBytes = (Number(db.setting('storage.maxUploadMB')) || 4096) * 1048576;
          // refused before reading when the size is known; a chunked upload stops at the limit
          if (Number(req.headers['content-length']) > maxBytes) throw Object.assign(new Error(`larger than ${maxBytes / 1048576} MB (storage.maxUploadMB)`), { status: 413 });
          const up = await vfs.store.putStream(req, { maxBytes });
          // the bytes are stored before the change is checked: a preview, or a change that is
          // refused, leaves them with nothing referring to them, so they go again
          let r;
          try { r = applyChanges(db, [{ path: rel, sha: up.sha }], { actor, action: 'files.upload', dryRun, force }); }
          catch (e) { vfs.store.dropOrphans(); throw e; }
          if (dryRun) vfs.store.dropOrphans();
          return outcome(res, r);
        }
        if (m === 'PUT') return outcome(res, applyChanges(db, [{ path: rel, bytes: await readRaw(req) }], { actor, action: 'files.upload', dryRun, force }));
        if (m === 'DELETE') {
          if (!vfs.exists(rel)) return json(res, 404, { error: 'No such file.' });
          return outcome(res, applyChanges(db, [{ path: rel, remove: true }], { actor, action: 'files', dryRun }));
        }
      } catch (e) { if (e instanceof ChangeRejected) return rejected(res, e); throw e; }
    }

    // ---------- GEDCOM import ----------
    if (sub === 'import-gedcom' && m === 'POST') {
      try {
        return outcome(res, importGedcom(db, { name: q.get('name') || 'export.ged', bytes: await readRaw(req), actor, dryRun: q.get('dryRun') === '1' }));
      } catch (e) { if (e instanceof ChangeRejected) return rejected(res, e); throw e; }
    }

    // ---------- settings ----------
    if (sub === 'settings' && seg[2]) {
      const key = seg[2];
      if (!SETTING_KEY.test(key) || isSecretKey(key) || key === 'owner.user') return json(res, 400, { error: 'That setting cannot be changed here.' });
      if (m === 'PUT') {
        const body = JSON.parse((await readRaw(req, 64 * 1024)).toString('utf8') || '{}');
        const value = String(body.value ?? '').trim();
        if (!value || value.length > 40000) return json(res, 400, { error: 'Give a value (at most 40,000 characters).' });
        // a list with a slip in it would count as no list at all, without a word
        if (/^[[{]/.test(value)) { try { JSON.parse(value); } catch (e) { return json(res, 400, { error: `Not saved: the list is not written right, perhaps a missing comma, quote or bracket. ${e.message}` }); } }
        if (key === 'pipeline.gedcom' && !vfs.exists(value)) return json(res, 400, { error: `There is no file ${value} in the data folder.` });
        if (key === 'backup.dir') {
          const wrong = folderProblem(path.resolve(path.dirname(db.file), value));
          if (wrong) return json(res, 400, { error: `Not saved. ${wrong}` });
        }
        const { report } = withImpact(db, () => { db.audit(actor, 'settings.set', 'setting', key, { from: db.setting(key), to: value }); db.setSetting(key, value); });
        return json(res, 200, { report, settings: shownSettings() });
      }
      if (m === 'DELETE') {
        const { report } = withImpact(db, () => { db.audit(actor, 'settings.unset', 'setting', key, { from: db.setting(key) }); db.deleteSetting(key); });
        return json(res, 200, { report, settings: shownSettings() });
      }
    }

    // ---------- backup ----------
    if (sub === 'backup' && m === 'GET') {
      // with the secrets it is as good as every account's key: the owner's to take
      const noSecrets = q.get('secrets') !== '1';
      if (!noSecrets && !auth.isOwner(who.userId)) return json(res, 403, { error: "Only the site's owner can download a backup with the sign-in secrets." });
      fs.mkdirSync(config.cacheDir, { recursive: true });
      const tmp = path.join(config.cacheDir, `backup-${crypto.randomBytes(6).toString('hex')}.fkdb`);
      // backup() also writes the sidecar media (<tmp>.media.fkdb) or the folder's list (<tmp>.media.json)
      // next to the file. Only the database file is sent: those copies are removed with it, and the
      // page says that media kept outside the database is not in the download.
      let info;
      try { info = backup(db, tmp, { noSecrets }); } catch (e) { removeBackup(tmp, null); throw e; }
      const outside = mediaOutside().outside;
      db.audit(actor, 'backup.download', null, null, { bytes: info.bytes, noSecrets, mediaNotIncluded: outside.n || undefined });
      const name = `familykeeper-${new Date().toISOString().slice(0, 10)}${noSecrets ? '-no-secrets' : ''}.fkdb`;
      res.writeHead(200, { ...headers, 'Content-Type': 'application/vnd.sqlite3', 'Content-Length': info.bytes, 'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store', 'X-Media-Not-Included': String(outside.n) });
      const stream = fs.createReadStream(tmp);
      let removed = false;
      const done = () => { if (!removed) { removed = true; removeBackup(tmp, info.media); } };
      stream.on('close', done); res.on('close', () => { stream.destroy(); done(); });
      return stream.pipe(res);
    }

    // ---------- the tree as GEDCOM ----------
    if (sub === 'export.ged' && m === 'GET') {
      const text = treeToGedcom(JSON.parse(treeJson(db).json), { title: db.setting('site.title') || null });
      db.audit(actor, 'tree.export', 'tree', null, { format: 'gedcom', bytes: Buffer.byteLength(text) });
      const name = `familykeeper-${new Date().toISOString().slice(0, 10)}.ged`;
      res.writeHead(200, { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
      return res.end(text);
    }

    // ---------- history ----------
    if (sub === 'log' && m === 'GET') return json(res, 200, { log: db.auditLog(Math.min(500, Number(q.get('limit')) || 100)).map((r) => ({ ...r, actorName: auth.actorName(r.actor) })) });
    if (sub === 'imports' && m === 'GET') return json(res, 200, { imports: db.importHistory(100) });

    return null;
  };
}
