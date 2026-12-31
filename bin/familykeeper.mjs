#!/usr/bin/env node
// familykeeper: the command line.
//
//   familykeeper init [--demo] [--force]         a new database (the demo family with --demo); prints an admin sign-in code
//                                                once. Not needed for a new site: serve makes the database itself
//   familykeeper status                          the database in numbers
//   familykeeper serve [--static] [--port N] [--host H]   the web server (server/server.mjs): the site live from
//                                                the database; --static serves a build (dist/) instead. With no
//                                                database yet it makes one and prints the link to set the site up
//                                                (--base /family: the site is under a path of its domain)
//   familykeeper demo [--port N] [--host H] [--base /demo]   the made-up demo family as a public demo: anyone looks
//                                                around as a guest, nothing can be changed, nobody can sign in.
//                                                Uses no database of yours: it makes a new one each time it starts
//   familykeeper build [--public] [--out dir]    a static site from the database (scripts/build-site.mjs)
//   familykeeper materialize                     rebuild the tree now and show the pipeline log
//   familykeeper tree store [--check]            keep the tree in the database from now on: it is then changed
//                                                on the site, no longer built from the imported files (--check: only try)
//   familykeeper person <id>                     a person's details and family links (the tree kept in the database)
//   familykeeper person set <id> field=value …   change them: birthDate=1871-03-02 deathPlace=Bath given="Anna Marie"
//                                                marriageDate= marriagePlace= (the marriage), spouse=<id> (a partner
//                                                in the tree) or spouseGiven= spouseSurname= spouseBirthDate= … (a new one)
//   familykeeper person add field=value … [--as partner|parent|child|sibling --of <id>] [--kind adopted|step|foster]   add someone
//   familykeeper person event <id> add type=baptism date=… place=… value=… note=… source="title|page|url" | rm <n>
//                                                (person and research commands: --by <name> names who made the
//                                                change in the change log, instead of "Command line"; a command
//                                                Claude Code runs is recorded as an agent's, for that name)
//   familykeeper export gedcom <file.ged>        the tree as GEDCOM 5.5.1, to take it elsewhere
//   familykeeper backup <file> [--no-secrets] [--force] [--with-media <dir>]   a consistent copy, safe while it runs
//   familykeeper backup --to-dir <dir> [--keep N] | --scheduled   a dated copy in a folder (backup.dir), oldest removed
//   familykeeper restore <file> [--force]        put a backup in place (stop the server first)
//   familykeeper revert <log id> [--dry-run]     undo one change from the log (a person, a link, a marriage, a photo
//                                                tag or date, a place), as a new change; refused if changed again since
//   familykeeper duplicates [--limit N]          people who may be in the tree twice, most likely first
//   familykeeper merge <keep id> <other id> [--take name,birth,death,sex,about] [--dry-run]   make two records one:
//                                                the other's events, photos, links and tags move to the kept one
//   familykeeper check [file] [--media]          integrity and schema check; --media hashes every stored file
//   familykeeper leak-check <folder> [--staged] [--lists <dir>]   is anything of your family (names, places, ids, e-mail
//                                                addresses) in a folder you are about to publish? --staged: only in what
//                                                is staged there in git (docs/own-setup.md)
//   familykeeper leak-check <folder> --install-hooks [--force]   check that clone before its every commit and push
//   familykeeper storage [status] | move inline|sidecar|folder | gc   where media bytes live (core/media-store.mjs)
//   familykeeper files ls [folder]               the data folder inside the database
//   familykeeper files get <path> [out-file]     copy a file out (to stdout without out-file)
//   familykeeper files put <file> <path>         add or replace a file: checked, then the tree is rebuilt
//   familykeeper files rm <path>                 remove a file
//   familykeeper export-files <dir>              write the whole data folder (and tree.json) to disk
//
//   familykeeper import gedcom <file.ged>        replace the GEDCOM import; corrections, research, tags stay
//   familykeeper import enrichment <file.json>   photo details, tags and links for people already in the tree
//   familykeeper import external-tree <file.json>   another family tree joined on (docs/formats.md)
//   familykeeper import <adapter-command> …      an installed adapter's own import (adapters/<name>)
//   familykeeper import photos <dir> [--into media/photos]   add photo files; the ones the GEDCOM names go on
//                                                their people, found by path or by name, before or after the GEDCOM
//                                                (pictures only: import folder <dir> media/photos also takes films
//                                                and documents)
//   familykeeper import folder <dir> <path> [--replace]      put a folder from disk into the data folder
//
//   familykeeper research list                   the research groups
//   familykeeper research brief <group> --people id,id --out <dir> [--note "…"]   a workspace for an agent
//   familykeeper research import <dir> [--group g]   check and store a workspace's results
//
//   familykeeper research status                 the orchestrator: what the next round takes, what waits, queue
//   familykeeper research round [--runner api] [--max N]   start a round (api: run it here with the Claude API)
//   familykeeper research tasks [round]          a round's tasks;  research task <id> [--brief]
//   familykeeper research stop <task> | close-round   stop a task (keeps what it recorded) | end the round
//   familykeeper research area "<title>" [--question "…"] [--people id,id]   a new area of the plan; leads are
//                                                written in one, by Claude (save_lead)
//   familykeeper research plan                   areas and leads;  research lead <id> <state> | model <id> | effort <level>
//   familykeeper research verify <round> | --group <g>   re-open the pages findings cite; flag what they don't show
//   familykeeper research review <round>         verify, then a planner (Claude API) proposes lead states, leads, questions
//   familykeeper research usage [--transcripts <dir>] [--dry-run]   record Claude Code tasks' model use from its transcripts
//   familykeeper research usage --report --tasks 12,13   print it instead, for a round on a site online (opens no database)
//   familykeeper research pages <words>          which pages of which books are read already
//   familykeeper research schedule               the text for a scheduled task that runs a round by itself
//   familykeeper research sources                the source registry and its limits
//   familykeeper research pack <name>            add a source pack's archives (packs/sources/<name>.json)
//   familykeeper research source <id> [--state ok|blocked] [--access open|owner|login|forbidden]
//                                     [--interval S] [--per-task N] [--parallel N] [--daily N] [--cooldown S]
//                                     [--canary-url U --canary-match regex]
//   familykeeper research queue                  proposals and questions;  approve <id> | reject <id> [--note]
//   familykeeper research crosscheck [--dry-run] take off the queue what is answered already (plain rules; also runs
//                                                after each round);  --undo <id>: put an item back
//   familykeeper research opinions [--past]      what plain rules think of the tree fixes that wait (they decide
//                                                nothing), and how often they agreed with your decisions; --past: also
//                                                for fixes decided before there were opinions, worked out now
//   familykeeper research readings <round> [--compare]   a round's second readings; --compare: compare them
//                                                with their findings again and put the results on their checks
//   familykeeper research pictures [--fetch] [--group <g>]   how many findings show their source, and why the others
//                                                do not; --fetch: get what is missing, within the archives' limits
//   familykeeper research confirm [<id> | --all] decisions an agent made on tree fixes and findings: list them,
//                                                or confirm one, or all, as the owner (not from Claude Code)
//   familykeeper research agents                 install the Claude Code sub-agents research runs with
//                                                (.claude/agents next to familykeeper.json)
//   familykeeper research approve <id> [field=value …] [--no-apply]   an approved tree fix corrects the tree:
//                                                with the change the researcher proposed, or the one given here;
//                                                --family new|<id>: where its spouse or relative goes (a family of their own,
//                                                or that family of the person's, as its children's other parent)
//   familykeeper research approve --certain [--dry-run]   every waiting tree fix the plain rules are certain of
//   familykeeper research pause | resume | mode manual|supervised|autonomous
//   familykeeper research browser on|off         let researchers (Claude Code) also use Claude in Chrome
//   familykeeper research requests [--limit N]   the request log (what every task fetched, when)
//   familykeeper mcp                             the research tools as an MCP server (stdio) for Claude Code
//
//   familykeeper records [list]                  transcribed records kept here, which research searches without asking an archive
//   familykeeper records import <file.csv> --set <name> [--with <file2.csv>] [--counties "A,B"] [--year Y] [--dry-run]
//                                                make a set from a CSV (docs/research.md), in the folder <database>.records;
//                                                the same name again replaces it. --with: a second file about the same records;
//                                                --dry-run: show how the first rows are read; --out <dir>: another folder
//                     [--map "name=Column,…" | --map <file.json>] [--title …] [--credit …] [--terms …] [--address …]
//                                                for a file whose columns are not known; whose data it is, and the terms
//   familykeeper records import <set.fkdb>       put a set that was made on another computer in place
//   familykeeper records find "<name>" [--born Y] [--place P] [--year Y] [--set <name>]   search them, as a researcher does
//   familykeeper records fetch [<pack>] [--sets "census-1880,census-1850"] [--agree]   let the archive's own file come here and
//                                                make sets of it; without --agree: what there is, and on what terms
//   familykeeper records match [--all]           compare the whole tree with the censuses kept here, for the page Likely in the
//                                                censuses; only what changed since the last time, or everything (--all)
//   familykeeper records remove <name>
//
//   familykeeper places [list] [--missing]       the place names of the tree and where they are on the map
//   familykeeper places geocode [--scope new|missing|all] [--limit N]   find them: Claude reads the names, then
//                                                OpenStreetMap looks each one up (one a second); hand-set ones stay
//   familykeeper places set <name> <lat> <lon> [--kind exact|town|area|country] | not-a-place <name> | reset <name>
//   familykeeper config [list] | get <key> | set <key> <value> | unset <key>   settings
//   familykeeper mail password                   set mail.pass, read from the input (never from the command line)
//   familykeeper mail test <address>             send a test e-mail with the mail.* settings
//   familykeeper digest [--user <id>]            show the weekly e-mail as it would go out now
//   familykeeper digest --send                   send it now to everyone who asked for it
//   familykeeper history [--limit N]             the import history
//   familykeeper log [--limit N]                 the audit log: who changed what
//   familykeeper migrate-legacy <project-dir>    one-time import of a pre-familykeeper project folder
//   familykeeper user list | add <name> --login <user name> [--role viewer|contributor|admin] | role <id> <role>
//                     | disable <id> | enable <id> | reset-sign-in <id> [--login <user name>] | reset-code <id>
//                     | owner <id>
//                                                who can sign in: add and reset-sign-in print a setup code,
//                                                to choose a password with (reset-code: a personal code)
//
// Changes take --dry-run (check and show what it would do to the tree, store nothing) and
// --force (store even when a check fails).
//   familykeeper ai-date | make-tasks | import-answers   photo dating (see server/cli.mjs)
//   familykeeper faces [--json]                  how often "Who is this?" offers the right name
//
// Every command takes --db <file>; otherwise the database is found as described in core/config.mjs.

import '../core/need-node.mjs';   // first: is Node new enough, are the packages here
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { explain } from '../core/explain.mjs';
import { resolveConfig, liveSiteOf } from '../core/config.mjs';
import { cliActor as actorFor } from '../core/research/agents.mjs';

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const VALUE_FLAGS = ['--undo', '--base', '--trust-proxy', '--user', '--take', '--db', '--port', '--host', '--out', '--born-before', '--limit', '--key', '--people', '--note', '--group', '--into',
  '--with-media', '--runner', '--max', '--state', '--access', '--interval', '--per-task', '--parallel', '--daily', '--cooldown', '--canary-url', '--canary-match', '--model', '--role', '--login', '--as', '--of', '--by', '--family', '--scope', '--kind', '--to-dir', '--keep', '--transcripts', '--tasks', '--question', '--lists', '--remote',
  '--set', '--sets', '--with', '--counties', '--year', '--map', '--title', '--credit', '--terms', '--address', '--born', '--place'];
const words = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUE_FLAGS.includes(argv[i - 1])));
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
// who the change log names for a change made here: "Command line", or with --by <name> that name; a
// command Claude Code runs is an agent's (core/research/agents.mjs)
const cliActor = () => actorFor(opt('by'));
const dryRun = flags.has('--dry-run'), force = flags.has('--force');
const [cmd, ...rest] = words;
const config = resolveConfig();
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

// A failure we have words for, and every error this program throws itself (a plain Error with a sentence),
// is shown as that sentence. Anything else is a fault of familykeeper's: the stack helps to report it.
process.on('uncaughtException', (e) => {
  const said = explain(e, { db: config.db, port: opt('port') || process.env.PORT || 5175, host: opt('host') || process.env.HOST });
  const ours = e?.constructor === Error && !e.code && !['serve', 'demo'].includes(cmd);
  console.error(said || (ours && !process.env.FAMILYKEEPER_DEBUG ? e.message : e));
  process.exit(1);
});
const adapterList = async () => (await import('../core/adapters.mjs')).adapters().filter((a) => a.importCommand);
const adapterCommands = cmd === 'import' ? await adapterList() : [];
const adapterImport = (name) => adapterCommands.find((a) => a.importCommand.name === name)?.importCommand || null;

async function db() {
  const { openDb } = await import('../core/db.mjs');
  if (!fs.existsSync(config.db) && !['migrate-legacy', 'restore', 'init'].includes(cmd)) {
    throw new Error(`No database at ${config.db}.\nIf you have one, say where: --db <file>, or "db" in familykeeper.json. For a new site, start it: familykeeper serve`);
  }
  return openDb(config.db);
}

/** Print the outcome of a change (core/imports.mjs). */
async function report(r, what) {
  const { formatReport } = await import('../core/impact.mjs');
  const { IMAGE } = await import('../core/imports.mjs');
  if (r.warnings?.length) console.log(`Warnings:\n  ${r.warnings.join('\n  ')}`);
  console.log(`${r.dryRun ? 'Dry run, nothing stored. It would change' : `Stored ${what}. Changed`}: ${r.written.length} file(s) written, ${r.removed.length} removed.`);
  const m = r.media;   // photos and files the tree names (core/media-link.mjs)
  if (!(m?.linked && r.report.unchanged)) console.log(formatReport(r.report));
  if (m?.named) {
    if (m.linked) console.log(`${m.linked} ${m.linked === 1 ? 'photo or file is' : 'photos and files are'} now on their people.`);
    console.log(`The tree names ${m.named} ${m.named === 1 ? 'photo or file' : 'photos and files'}: ${m.here} here, ${m.named - m.here} not.`);
    if (m.unclear.length) console.log(`More than one file fits (put the right one on the person's page):\n  ${m.unclear.slice(0, 10).join('\n  ')}`);
    const rest = m.missing.filter((f) => !m.unclear.includes(f));
    if (rest.length) console.log(`Not found by name:\n  ${rest.slice(0, 10).join('\n  ')}${rest.length > 10 ? `\n  and ${rest.length - 10} more` : ''}\nAdd them with: familykeeper import ${rest.every((f) => IMAGE.test(f)) ? 'photos <folder>' : 'folder <folder> media/photos   (pictures, films and documents)'}`);
  }
}

/** Run a change; print a rejected change's reasons instead of a stack trace. */
async function change(fn, what) {
  const { ChangeRejected } = await import('../core/imports.mjs');
  try { await report(await fn(), what); }
  catch (e) {
    if (!(e instanceof ChangeRejected)) throw e;
    console.error(e.message);
    if (e.warnings?.length) console.error(`Warnings:\n  ${e.warnings.join('\n  ')}`);
    console.error(e.final ? 'Nothing was stored.' : 'Nothing was stored. Fix the file, or use --force to store it anyway.');
    process.exitCode = 1;
  }
}

switch (cmd) {
  case 'serve': await import('../server/server.mjs'); break;
  case 'demo': {
    (await import('../core/demo.mjs')).startPublicDemo();
    await import('../server/server.mjs');
    break;
  }

  case 'init': {
    // a new database; --demo fills it with the made-up demo family. The sign-in codes are shown
    // here once, on this terminal only (they are stored hashed).
    if (fs.existsSync(config.db) && !force) throw new Error(`There is a database at ${config.db} already: familykeeper serve starts the site on it.\n(init --force starts again with an empty one, and deletes this one.)`);
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(config.db + ext, { force: true });
    fs.mkdirSync(path.dirname(config.db), { recursive: true });
    const d = await db();
    d.audit('cli', 'init', 'file', config.db, { demo: flags.has('--demo') });
    if (flags.has('--demo')) {
      const { loadDemo, addDemoLife } = await import('../core/demo.mjs');
      const r = loadDemo(d);
      addDemoLife(d);
      console.log(`demo family: ${r.info.people} people from a GEDCOM, plus photos, a film, an enrichment file, an external tree and research (${r.files} files)`);
    } else {
      // start from nothing: an empty tree in the database; the first person is added on the site
      (await import('../core/tree-store.mjs')).startEmptyTree(d, { actor: 'cli' });
    }
    const { createAuth } = await import('../server/auth.mjs');
    const { user, code } = await createAuth(d).addUser({ name: 'Admin', role: 'admin', note: 'Made by familykeeper init. Rename it to yourself.' }, 'cli');
    d.audit('cli', 'user.add', 'user', user.id, { name: user.name, role: user.role });   // never the code
    console.log(`database: ${config.db}\nyour admin sign-in code (shown once; a new one: familykeeper user reset-code ${user.id}):\n  ${code}`);
    console.log(flags.has('--demo') ? 'next: familykeeper serve, then add the family on Admin → Users' : 'next: familykeeper serve, sign in with the code, add the first person and then the family on Admin → Users\n      (or bring a tree you have: familykeeper import gedcom <file.ged>)');
    break;
  }
  case 'build': await import('../scripts/build-site.mjs'); break;
  case 'user': case 'faces': case 'ai-date': case 'make-tasks': case 'import-answers': await import('../server/cli.mjs'); break;

  case 'status': {
    if (!fs.existsSync(config.db)) { console.log(`No database at ${config.db}.\nIf you have one, say where: --db <file>, or "db" in familykeeper.json. For a new site, start it: familykeeper serve`); break; }
    const d = await db();
    const { treeStatus } = await import('../core/materialize.mjs');
    const n = (sql) => d.raw.prepare(sql).get();
    const f = n('SELECT COUNT(*) files, COALESCE(SUM(size), 0) bytes FROM files');
    const b = n('SELECT COUNT(*) blobs, COALESCE(SUM(size), 0) bytes FROM blobs');
    const { mediaStore } = await import('../core/media-store.mjs');
    const ms = mediaStore(d).summary();
    console.log(`database   ${config.db} (${mb(fs.statSync(config.db).size)}, schema ${d.schemaVersion()})`);
    console.log(`data       ${f.files} files, ${mb(f.bytes)} (${b.blobs} distinct, ${mb(b.bytes)})`);
    console.log(`media      stored ${ms.mode}: ${Object.entries(ms.byStore).map(([k, v]) => `${v.n} ${k} (${mb(v.bytes)})`).join(', ')}`);
    if (ms.mode === 'inline' && b.bytes > 10 * 1024 ** 3) console.log('           over 10 GB inline: consider familykeeper storage move sidecar (or folder)');
    const t = treeStatus(d);
    const { storedInfo, treeRevision } = await import('../core/tree-store.mjs');
    const si = storedInfo(d);
    console.log(`tree       ${si ? `kept in the database since ${si.at} (revision ${treeRevision(d)})` : 'built from the imported files (familykeeper tree store keeps it in the database)'}`);
    console.log(`           ${t ? `built ${t.builtAt}${t.fresh ? '' : ' (out of date: rebuilds on next read)'}, ${t.warnings.length} warnings` : 'not built yet'}`);
    const tags = d.allTags();
    console.log(`photos     ${tags.filter((x) => x.status === 'confirmed').length} tags confirmed, ${tags.filter((x) => x.status === 'suggested').length} suggested, ${d.allDates().length} dates set by hand, ${d.latestRuns().size} photos analysed by AI`);
    const { backupState } = await import('../core/backup-schedule.mjs');
    const bs = backupState(d);
    console.log(`backups    ${bs.configured ? `every ${bs.everyHours} h to ${bs.dir}, keeping ${bs.keep}` : 'not scheduled (familykeeper config set backup.dir <folder on another disk>)'}`);
    console.log(`           ${bs.last ? `last ${bs.last.at.slice(0, 16).replace('T', ' ')} (${bs.last.action})` : 'none yet'}${bs.warning ? `. ${bs.warning}` : ''}`);
    const { recordSets } = await import('../core/research/records.mjs');
    const sets = recordSets(d);
    if (sets.length) console.log(`records    ${sets.length} ${sets.length === 1 ? 'set' : 'sets'} of transcribed records for research, ${mb(sets.reduce((s, x) => s + x.bytes, 0))}, not in the backups (familykeeper records)`);
    const users = d.raw.prepare("SELECT COUNT(*) n, SUM(role = 'admin') admins FROM users WHERE disabled_at IS NULL").get();
    console.log(`sign-in    ${users.n ? `${users.n} ${users.n === 1 ? 'person' : 'people'} (${users.admins || 0} admin)` : 'no one yet (familykeeper serve shows the link to set the site up)'}`);
    break;
  }

  case 'materialize': {
    const d = await db();
    const { materialize } = await import('../core/materialize.mjs');
    const t0 = Date.now();
    const r = materialize(d);
    console.log(r.log.join('\n'));
    if (r.warnings.length) console.log(`Warnings:\n  ${r.warnings.join('\n  ')}`);
    console.log(`tree built in ${Date.now() - t0} ms (${mb(r.json.length)})`);
    break;
  }

  case 'backup': {
    if (flags.has('--scheduled') || opt('to-dir')) {
      // a dated backup into backup.dir (or --to-dir), the oldest beyond backup.keep (or --keep) removed
      const { backupToDir } = await import('../core/backup-schedule.mjs');
      const d = await db();
      const r = backupToDir(d, { dir: opt('to-dir'), keep: opt('keep') ? Number(opt('keep')) : null, actor: flags.has('--scheduled') && !opt('by') ? 'server' : cliActor() });
      console.log(`backup written: ${r.file} (${mb(r.bytes)}), integrity ${r.integrity}${r.pruned.length ? `; removed the oldest: ${r.pruned.join(', ')}` : ''}`);
      if (r.media.withMedia) console.log(`media folder: copied ${r.media.copied} new file(s) to ${r.media.withMedia}`);
      if (r.media.missing) console.warn(`WARNING: ${r.media.missing.length} media file(s) are missing in the media folder and are not in the backup: familykeeper check --media names them`);
      break;
    }
    if (!rest[0]) throw new Error('usage: familykeeper backup <file> [--no-secrets] [--force] [--with-media <dir>]\n       familykeeper backup --to-dir <dir> [--keep N]   a dated backup in a folder, the oldest removed\n       familykeeper backup --scheduled               the same into backup.dir (what the server runs)');
    const { backup } = await import('../core/backup.mjs');
    const d = await db();
    const r = backup(d, rest[0], { noSecrets: flags.has('--no-secrets'), force, withMedia: opt('with-media') });
    d.audit('cli', 'backup', 'file', r.file, { bytes: r.bytes, noSecrets: flags.has('--no-secrets'), media: r.media });
    console.log(`backup written: ${r.file} (${mb(r.bytes)}), integrity ${r.integrity}, ${r.counts.files} files${flags.has('--no-secrets') ? ', without secrets' : ''}`);
    if (r.media.sidecar) console.log(`media database: ${r.media.sidecar}`);
    if (r.media.manifest) {
      console.log(`media folder: ${r.media.folderFiles} files listed in ${r.media.manifest}`);
      if (r.media.withMedia) console.log(`  copied ${r.media.copied} new file(s) (${mb(r.media.bytes)}) to ${r.media.withMedia}; ${r.media.kept} were there already`);
      if (r.media.missing) console.warn(`  WARNING: ${r.media.missing.length} media file(s) are missing in the media folder and are not in the backup: familykeeper check --media names them`);
      else console.log('  the media folder is NOT in this backup: copy it too (robocopy/rsync), or add --with-media <dir>');
    }
    break;
  }
  case 'revert': case 'undo': {
    if (!rest[0]) throw new Error('usage: familykeeper revert <log id> [--dry-run]   (the ids are in familykeeper log)');
    const { revert } = await import('../core/revert.mjs');
    const d = await db();
    const r = revert(d, rest[0], { actor: cliActor(), role: 'admin', dryRun });
    console.log(`${dryRun ? 'Dry run, nothing changed. It would undo' : 'Undid'} change #${r.id}:\n  ${r.lines.join('\n  ')}`);
    break;
  }
  case 'restore': {
    if (!rest[0]) throw new Error('usage: familykeeper restore <file> [--force]');
    const { restore } = await import('../core/backup.mjs');
    const r = restore(rest[0], config.db, { force });
    const d = await db();
    d.audit('cli', 'restore', 'file', path.resolve(rest[0]), { bytes: r.bytes, version: r.version });
    console.log(`restored to ${r.file} (${mb(r.bytes)}), integrity ${r.integrity}, schema ${r.version}`);
    for (const w of r.warnings) console.warn(`WARNING: ${w}`);
    break;
  }
  case 'check': {
    const { check } = await import('../core/backup.mjs');
    console.log(JSON.stringify(check(rest[0] || config.db), null, 2));
    if (flags.has('--media')) {
      const { mediaStore } = await import('../core/media-store.mjs');
      const r = mediaStore(await db()).check();
      console.log(`media (${r.mode}): ${r.total} blobs checked, ${r.bad.length} bad, ${r.missingRows.length} files without bytes`);
      for (const b of r.bad.slice(0, 20)) console.log(`  bad ${b.sha256}: ${b.reason}`);
      for (const m of r.missingRows.slice(0, 20)) console.log(`  missing ${m.path}`);
      if (!r.ok) process.exitCode = 1;
    }
    break;
  }

  case 'leak-check': {
    if (!rest[0]) throw new Error('usage: familykeeper leak-check <folder> [--staged] [--lists <dir>] | leak-check <folder> --install-hooks [--force]');
    const L = await import('../core/leak-check.mjs');
    const dir = path.resolve(rest[0]);
    if (!fs.existsSync(dir)) throw new Error(`There is no folder ${dir}.`);
    const lists = path.resolve(opt('lists') || path.join(path.dirname(config.configFile || config.db), 'leak-check'));
    const terms = L.leakTerms({ tree: L.treeForLeakCheck(config.db), lists });
    // a check with nothing to look for would call everything clean
    if (!terms.phrases.size) throw new Error(`Nothing to look for: no database with people at ${config.db}, and no words in ${path.join(lists, 'terms.txt')}.`);
    if (!fs.existsSync(config.db)) console.error(`No database at ${config.db}: only the words in ${path.join(lists, 'terms.txt')} are looked for.`);
    if (flags.has('--install-hooks')) {
      console.log(`Every commit and push in ${dir} is checked first (hooks in ${L.installLeakHooks(dir, { db: config.db, lists, force })}).`);
      break;
    }
    const hits = L.leakCheck(dir, terms, { staged: flags.has('--staged') });
    // --pushed: for the pre-push hook, which git gives the refs it is about to send
    if (flags.has('--pushed')) hits.push(...L.leakCheckPush(dir, terms, { refs: fs.readFileSync(0, 'utf8'), remote: opt('remote') || '' }));
    for (const h of hits) console.log(`${h.file}${h.line ? `:${h.line}` : ''}  "${h.term}"  ${h.context}`);
    console.log(hits.length ? `${hits.length} found in ${dir}. Take them out, or allow a word that is no secret in ${path.join(lists, 'allow.txt')}.` : `Clean: ${dir} (${terms.phrases.size} words and names looked for).`);
    if (hits.length) process.exitCode = 1;
    break;
  }

  case 'tree': {
    const [sub] = rest;
    if (sub !== 'store') throw new Error('usage: familykeeper tree store [--check]');
    const d = await db();
    const { storeTree, storedInfo } = await import('../core/tree-store.mjs');
    if (storedInfo(d)) { console.log(`The tree is already kept in the database (since ${storedInfo(d).at}).`); break; }
    const check = argv.includes('--check');
    const t0 = Date.now();
    const r = storeTree(d, { actor: 'cli', check });
    if (r.kept) (await import('../core/materialize.mjs')).materialize(d);
    const what = `${r.people} people, ${r.families} families, ${r.events} events, ${r.media} photo links`;
    if (!r.kept) console.log(`Check passed: the tree (${what}) can be stored, and the stored rows give back exactly the same tree. Nothing was changed. Run without --check to store it.`);
    else {
      console.log(`The tree is now kept in the database: ${what}, checked against the tree built from the files (${Date.now() - t0} ms).`);
      if (r.generated.length) console.log(`Kept in the data folder for the research: ${r.generated.join(', ')}`);
      console.log('From now on people are added and changed on the site. The imported files stay as the record of where the tree came from; a new GEDCOM import is refused.');
    }
    break;
  }

  case 'export': {
    const [kind, out] = rest;
    if (kind !== 'gedcom' || !out) throw new Error('usage: familykeeper export gedcom <file.ged>');
    const d = await db();
    const { treeJson } = await import('../core/materialize.mjs');
    const { treeToGedcom } = await import('../core/gedcom-export.mjs');
    const text = treeToGedcom(JSON.parse(treeJson(d).json), { title: d.setting('site.title') || null });
    fs.writeFileSync(out, text);
    console.log(`wrote ${out} (${mb(Buffer.byteLength(text))})`);
    break;
  }

  case 'storage': {
    const { mediaStore, MODES } = await import('../core/media-store.mjs');
    const d = await db();
    const store = mediaStore(d);
    const [sub, a] = rest;
    if (!sub || sub === 'status') {
      const s = store.summary();
      console.log(`media is stored ${s.mode}`);
      for (const [k, v] of Object.entries(s.byStore)) console.log(`  ${k.padEnd(8)} ${String(v.n).padStart(6)} blobs  ${mb(v.bytes)}`);
      console.log(`  sidecar file: ${s.paths.sidecar}\n  folder:       ${s.paths.folder}`);
    } else if (sub === 'move') {
      if (!MODES.includes(a)) throw new Error(`usage: familykeeper storage move ${MODES.join('|')}`);
      const t0 = Date.now();
      const r = store.move(a, { onProgress: (p) => process.stdout.write(`\r  ${p.moved}/${p.total} moved (${mb(p.bytes)})   `) });
      d.audit('cli', 'storage.move', 'storage', a, { moved: r.moved, bytes: r.bytes });
      console.log(`\nmedia is now stored ${a}: ${r.moved} blob(s) moved, each copy checked against its hash, in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      if (r.moved) console.log('Old bytes left behind (if any) are removed by: familykeeper storage gc (after a backup)');
    } else if (sub === 'gc') {
      const r = store.gc();
      d.audit('cli', 'storage.gc', 'storage', store.mode, r);
      console.log(`removed: ${r.folder} folder file(s), ${r.sidecar} sidecar blob(s), ${r.chunks} chunk set(s) nothing refers to`);
    } else throw new Error('usage: familykeeper storage [status] | move inline|sidecar|folder | gc');
    break;
  }

  case 'files': {
    const { dbVfs } = await import('../core/vfs.mjs');
    const { applyChanges } = await import('../core/imports.mjs');
    const d = await db();
    const vfs = dbVfs(d);
    const [sub, a, b] = rest;
    if (sub === 'ls') {
      const dir = a || '';
      for (const name of vfs.list(dir)) {
        const rel = dir ? `${dir.replace(/\/$/, '')}/${name}` : name;
        const m = vfs.meta(rel);
        console.log(m ? `${String(m.size).padStart(10)}  ${rel}` : `${'folder'.padStart(10)}  ${rel}/`);
      }
    } else if (sub === 'get' && a) {
      const buf = vfs.read(a);
      if (!buf) throw new Error(`no file ${a}`);
      if (b) fs.writeFileSync(b, buf); else process.stdout.write(buf);
    } else if (sub === 'put' && a && b) {
      await change(() => applyChanges(d, [{ path: b, bytes: fs.readFileSync(a) }], { dryRun, force }), b);
    } else if (sub === 'rm' && a) {
      if (!vfs.exists(a)) throw new Error(`no file ${a}`);
      await change(() => applyChanges(d, [{ path: a, remove: true }], { action: 'files', dryRun }), `the removal of ${a}`);
    } else throw new Error('usage: familykeeper files ls [folder] | get <path> [out] | put <file> <path> | rm <path>');
    break;
  }

  case 'export-files': {
    if (!rest[0]) throw new Error('usage: familykeeper export-files <dir>');
    const d = await db();
    const { dbVfs } = await import('../core/vfs.mjs');
    const { treeJson } = await import('../core/materialize.mjs');
    const vfs = dbVfs(d);
    const out = path.resolve(rest[0]);
    let n = 0;
    for (const rel of vfs.paths()) {
      const dest = path.join(out, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, vfs.read(rel));
      n++;
    }
    fs.writeFileSync(path.join(out, 'tree.json'), JSON.stringify(JSON.parse(treeJson(d).json), null, 2));
    console.log(`wrote ${n} files and tree.json to ${out}`);
    break;
  }

  case 'import': {
    const I = await import('../core/imports.mjs');
    const d = await db();
    const [kind, a, b] = rest;
    if (kind === 'gedcom' && a) {
      await change(() => I.importGedcom(d, { name: path.basename(a), bytes: fs.readFileSync(a), dryRun }), `the GEDCOM ${path.basename(a)}`);
    } else if ((kind === 'enrichment' || kind === 'external-tree') && a) {
      // enrichment/<name>.json or external/<name>.json (formats in docs/formats.md)
      const dir = kind === 'enrichment' ? 'enrichment' : 'external';
      const rel = `${dir}/${path.basename(a).replace(/[^\w.\- ]+/g, '_').replace(/(\.json)?$/i, '.json')}`;
      await change(() => I.applyChanges(d, [{ path: rel, bytes: fs.readFileSync(a) }], {
        action: `import.${kind}`, dryRun, force,
        after: (x) => x.recordImport(kind, { label: path.basename(a), path: rel, actor: 'cli' }),
      }), `the ${kind === 'enrichment' ? 'enrichment file' : 'external tree'} ${rel}`);
    } else if (adapterImport(kind) && a) {
      await adapterImport(kind).run({ db: d, I: { ...I, readFile: (f) => fs.readFileSync(f) }, args: rest.slice(1), change, dryRun, force, opt });
    } else if (kind === 'photos' && a) {
      await change(() => I.importFolder(d, a, opt('into') || 'media/photos', { kind: 'photos', dryRun, force, filter: (rel) => I.IMAGE.test(rel) }), 'the photos');
    } else if (kind === 'folder' && a && b) {
      await change(() => I.importFolder(d, a, b, { kind: 'folder', replace: flags.has('--replace'), dryRun, force }), `the folder as ${b}/`);
    } else throw new Error(`usage: familykeeper import gedcom <file> | enrichment <file> | external-tree <file> | photos <dir> | folder <dir> <path>${(await adapterList()).map((x) => ` | ${x.importCommand.usage}`).join('')} [--dry-run]`);
    break;
  }

  case 'research': {
    const W = await import('../core/research/workspace.mjs');
    const [sub, a] = rest;
    if (sub === 'usage' && flags.has('--report')) {
      // for a round on a site online: what the transcripts here say, for its record_usage tool. Opens no database.
      const U = await import('../core/research/usage.mjs');
      const tasks = opt('tasks')?.split(',').map(Number).filter(Boolean) || null;
      if (!tasks?.length) throw new Error('usage: familykeeper research usage --report --tasks 12,13 [--transcripts <dir>]');
      console.log(JSON.stringify(U.usageReport(opt('transcripts') || U.claudeProjectDir(), { tasks })));
      break;
    }
    if (sub === 'agents') {
      // also for rounds on a computer that has no database, only the site's tools
      const { installAgents, agentsDir } = await import('../core/research/agents.mjs');
      const files = installAgents(agentsDir());
      console.log(`${files.length} agent definition(s) written:\n${files.map((x) => `  ${x}`).join('\n')}\nClaude Code picks them up in a new session (or with /agents).`);
      break;
    }
    const d = await db();
    if (sub === 'list') {
      const { dbVfs } = await import('../core/vfs.mjs');
      const vfs = dbVfs(d);
      for (const f of vfs.list('research').filter((x) => x.endsWith('.json') && !['plan.json', 'log.json'].includes(x))) {
        const r = vfs.json(`research/${f}`);
        const n = Object.values(r.people || {}).reduce((s, p) => s + (p.findings?.length || 0), 0);
        console.log(`${f.replace(/\.json$/, '').padEnd(28)} ${String(n).padStart(4)} findings  ${String(Object.keys(r.people || {}).length).padStart(3)} people  ${r.researchedAt || ''}`);
      }
    } else if (sub === 'brief' && a) {
      const people = (opt('people') || '').split(',').map((x) => x.trim()).filter(Boolean);
      const r = W.researchBrief(d, { group: a, people, out: opt('out'), note: opt('note') || '', force });
      console.log(`Workspace for ${a} written to ${r.out}: ${r.people} people${r.copied ? `, ${r.copied} earlier file(s) of this group` : ''}.`);
      console.log(`Give the agent TASK.md and BRIEF.md there. Store the results with: familykeeper research import "${r.out}"`);
    } else if (sub === 'import' && a) {
      await change(() => W.researchImport(d, a, { group: opt('group'), dryRun, force }), 'the research group');
    } else if (sub) {
      await researchCommand(d, rest);
    } else throw new Error('usage: familykeeper research list | brief | import | status | round | tasks | task | stop | close-round | verify | review | area | plan | lead | sources | source | queue | approve | reject | crosscheck | opinions | readings | confirm | pages | schedule | pause | resume | mode | requests');
    break;
  }

  case 'person': {
    await personCommand(await db(), rest);
    break;
  }

  case 'duplicates': {
    const { findDuplicates, personFacts, dismissedPairs } = await import('../core/merge-people.mjs');
    const { treeJson } = await import('../core/materialize.mjs');
    const d = await db();
    const tree = JSON.parse(treeJson(d).json);
    const pairs = findDuplicates(tree, { dismissed: dismissedPairs(d) });
    const n = Number(opt('limit')) || 50;
    const line = (f) => `${f.name} (${f.id})${f.years ? ` ${f.years}` : ''}${f.parents.length ? `, child of ${f.parents.join(' and ')}` : ''}${f.partners.length ? `, partner of ${f.partners.join(', ')}` : ''}`;
    for (const x of pairs.slice(0, n)) console.log(`${line(personFacts(tree, x.a))}\n  = ${line(personFacts(tree, x.b))}\n  ${x.reasons.join(', ')}\n`);
    console.log(pairs.length ? `${pairs.length} likely pair${pairs.length === 1 ? '' : 's'}${pairs.length > n ? ` (the first ${n} shown; --limit N for more)` : ''}. Merge one with: familykeeper merge <keep id> <other id>` : 'No likely duplicates.');
    break;
  }

  case 'merge': {
    const [keep, other] = rest;
    if (!keep || !other) throw new Error('usage: familykeeper merge <keep id> <other id> [--take name,birth,death,sex,about] [--dry-run]');
    const { comparePeople, mergePeople } = await import('../core/merge-people.mjs');
    const { changeTree, isStored } = await import('../core/tree-store.mjs');
    const d = await db();
    if (!isStored(d)) throw new Error('People are merged this way once the tree is kept in the database: familykeeper tree store.');
    const take = Object.fromEntries(String(opt('take') || '').split(',').filter(Boolean).map((k) => [k.trim(), 'other']));
    const DRY = Symbol('dry run');
    let cmp, r;
    try {
      changeTree(d, cliActor(), (ed) => {
        cmp = comparePeople(ed, keep, other);
        r = mergePeople(ed, keep, other, { take, why: 'command line' });
        if (dryRun) throw DRY;
      });
    } catch (e) { if (e !== DRY) throw e; }
    console.log(`${dryRun ? 'Dry run, nothing changed. It would have ' : ''}merged ${other} into ${keep} (${cmp.keepName}).`);
    for (const x of cmp.differ) console.log(`  ${x.label}: ${take[x.part] ? `${x.other} (from ${other})` : `${x.keep} (kept; ${other} had ${x.other})`}`);
    if (cmp.adds.length) console.log(`  from ${other}: ${cmp.adds.join('; ')}`);
    if (r.families.length) console.log(`  families that became the same, merged: ${r.families.join(', ')}`);
    if (!dryRun) console.log('Undo it with familykeeper revert <id> (see familykeeper log).');
    break;
  }

  case 'mcp': {
    const live = liveSiteOf(config.db);
    if (live) throw new Error(`${config.db} is a copy of the database at ${live} ("liveSite" in familykeeper.json), so the research tools do not run on it. Connect to ${live}/mcp instead.`);
    const { serveMcp } = await import('../core/research/mcp.mjs');
    const pkg = JSON.parse(fs.readFileSync(path.join(config.appRoot, 'package.json'), 'utf8'));
    await serveMcp(await db(), { version: pkg.version });
    break;
  }

  case 'records': await recordsCommand(rest); break;

  case 'places': {
    const P = await import('../core/places.mjs');
    const { treeJson } = await import('../core/materialize.mjs');
    const d = await db();
    const tree = JSON.parse(treeJson(d).json);
    const [sub, name, lat, lon] = rest;
    if (!sub || sub === 'list') {
      const list = P.listPlaces(d, tree);
      const s = P.placeSummary(list);
      const where = (r) => (!r ? 'not looked up' : r.status === 'found' ? `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}  ${r.kind} · ${r.source}${r.label ? ` · ${r.label}` : ''}` : r.status);
      for (const p of list) if (!flags.has('--missing') || p.place?.status !== 'found') console.log(`${String(p.count).padStart(4)}  ${p.name.padEnd(40)} ${where(p.place)}`);
      console.log(`\n${s.names} place names, ${s.found} on the map (${s.usesFound} of ${s.uses} uses), ${s.missing} not found, ${s.notAPlace} not places, ${s.waiting} not looked up yet`);
    } else if (sub === 'geocode') {
      const { geocodePlaces } = await import('../server/geocode.mjs');
      const scope = opt('scope') || 'new';
      if (!['new', 'missing', 'all'].includes(scope)) throw new Error('--scope must be new, missing or all');
      let shown = '';
      const r = await geocodePlaces(d, tree, { scope, limit: Number(opt('limit')) || Infinity, actor: cliActor(), onProgress: (p) => {
        const line = p.phase === 'ai' ? `Claude is reading the names (${p.done}/${p.total})` : p.phase === 'search' ? `looking up on OpenStreetMap (${p.done}/${p.total})` : '';
        if (line && line !== shown) { process.stdout.write(`\r${line}   `); shown = line; }
      } });
      console.log(`\rlooked for ${r.looked}: ${r.found} found (${r.byAi} from Claude's estimate), ${r.missing} not found, ${r.notAPlace} not places`);
      for (const e of r.errors) console.error(`  ${e}`);
      if (r.errors.length) process.exitCode = 1;
    } else if (sub === 'set' && name && lat != null && lon != null) {
      const r = P.setPlace(d, name, { lat, lon, kind: opt('kind') || 'town', source: 'manual' }, cliActor());
      console.log(`${r.name}: ${r.lat}, ${r.lon} (${r.kind})`);
    } else if (sub === 'not-a-place' && name) {
      P.setPlace(d, name, { status: 'not-a-place', source: 'manual' }, cliActor());
      console.log(`${name}: not a place`);
    } else if (sub === 'reset' && name) {
      console.log(P.resetPlace(d, name, cliActor()) ? `${name}: forgotten; the next geocode looks for it again` : `${name} was not on the map`);
    } else throw new Error('usage: familykeeper places [list] [--missing] | geocode [--scope new|missing|all] [--limit N] | set <name> <lat> <lon> [--kind k] | not-a-place <name> | reset <name>');
    break;
  }

  case 'config': {
    const { isSecretKey } = await import('../core/db.mjs');
    const d = await db();
    const [sub, k, ...v] = rest;
    if (k === 'mail.pass') throw new Error('mail.pass is a secret: set it with  familykeeper mail password  (it reads the password from the input)');
    if (k && isSecretKey(k)) throw new Error(`${k} is a secret and cannot be set here`);
    if (!sub || sub === 'list') for (const [key, val] of Object.entries(d.settings())) console.log(`${key} = ${val}`);
    else if (sub === 'get' && k) console.log(d.setting(k) ?? '(not set)');
    else if (sub === 'set' && k && v.length) {
      const { withImpact, formatReport } = await import('../core/impact.mjs');
      const value = v.join(' ');
      if (k === 'backup.dir') {
        const wrong = (await import('../core/explain.mjs')).folderProblem(path.resolve(path.dirname(config.db), value));
        if (wrong) throw new Error(`Not saved. ${wrong}`);
      }
      const { report: rep } = withImpact(d, () => { d.audit('cli', 'settings.set', 'setting', k, { from: d.setting(k), to: value }); d.setSetting(k, value); });
      console.log(`${k} = ${value}`);
      if (k.startsWith('pipeline.')) console.log(formatReport(rep));
    } else if (sub === 'unset' && k) {
      d.audit('cli', 'settings.unset', 'setting', k, { from: d.setting(k) });
      console.log(d.deleteSetting(k) ? `${k} removed` : `${k} was not set`);
    } else throw new Error('usage: familykeeper config [list] | get <key> | set <key> <value> | unset <key>');
    break;
  }

  case 'mail': {
    const d = await db();
    if (rest[0] === 'password') {
      // from the input, so it is not in the shell's history or the process list
      let pw = '';
      if (process.stdin.isTTY) process.stdout.write('Password for the mail account (the input is shown; end with Enter): ');
      for await (const chunk of process.stdin) { pw += chunk; if (process.stdin.isTTY && pw.includes('\n')) break; }
      pw = pw.replace(/\r?\n[\s\S]*$/, '');
      if (!pw) throw new Error('No password given.');
      d.setSetting('mail.pass', pw);
      d.audit(cliActor(), 'settings.set', 'setting', 'mail.pass', { secret: true });   // never the value
      console.log('mail.pass set.');
      break;
    }
    if (rest[0] === 'test' && rest[1]) {
      const { sendMail, mailSettings } = await import('../core/smtp.mjs');
      const m = mailSettings(d);
      if (!m) throw new Error('Set mail.host (and mail.from, mail.user, mail.pass) first: familykeeper config set mail.host smtp.example.com');
      const r = await sendMail({ ...m, to: rest[1], subject: `${d.setting('site.title') || 'familykeeper'}: test e-mail`, text: 'This is a test from familykeeper. The weekly e-mail can be sent from this account.', fromName: d.setting('site.title') || null });
      console.log(`Sent to ${r.accepted}: ${r.reply}`);
      break;
    }
    throw new Error('usage: familykeeper mail password | test <address>');
  }
  case 'digest': {
    const d = await db();
    const { createAuth } = await import('../server/auth.mjs');
    const actorName = createAuth(d).actorName;
    if (flags.has('--send')) {
      const { sendDigests } = await import('../core/digest.mjs');
      const r = await sendDigests(d, { actorName, actor: cliActor() });
      console.log(`${r.sent} sent, ${r.skipped} with nothing new${r.failed.length ? `, ${r.failed.length} failed:\n  ${r.failed.map((f) => `user ${f.user}: ${f.error}`).join('\n  ')}` : ''}`);
      break;
    }
    const { digestFor, lastSent, lastSlot } = await import('../core/digest.mjs');
    const { treeJson } = await import('../core/materialize.mjs');
    const u = opt('user') ? d.raw.prepare('SELECT id, name, email FROM users WHERE id = ?').get(Number(opt('user')))
      : d.raw.prepare('SELECT id, name, email FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL ORDER BY id').get() || { name: 'you' };
    if (!u) throw new Error(`There is no user ${opt('user')}.`);
    const m = digestFor(d, { tree: JSON.parse(treeJson(d).json), user: u, actorName });
    console.log(`Subject: ${m.subject}${m.empty ? '   (nothing to say: it would not be sent)' : ''}\n\n${m.text}\n`);
    const n = d.raw.prepare('SELECT COUNT(*) n FROM users WHERE digest = 1 AND email IS NOT NULL AND disabled_at IS NULL').get().n;
    console.log(`${n} user(s) asked for it. Last sent: ${lastSent(d) || 'never'}; last due: ${lastSlot(d).toLocaleString()}.${d.setting('mail.host') ? '' : ' Mail is not set up (mail.host).'}`);
    break;
  }
  case 'history': {
    const d = await db();
    for (const r of d.importHistory(Number(opt('limit')) || 30).reverse()) {
      console.log(`${r.imported_at.slice(0, 19).replace('T', ' ')}  ${r.kind.padEnd(16)} ${(r.label || '').padEnd(32)} ${r.actor.padEnd(6)} ${r.stats ? JSON.stringify(r.stats) : ''}`);
    }
    break;
  }
  case 'log': {
    const d = await db();
    for (const r of d.auditLog(Number(opt('limit')) || 30).reverse()) {
      console.log(`#${String(r.id).padEnd(5)} ${r.at.slice(0, 19).replace('T', ' ')}  ${r.actor.padEnd(6)} ${r.action.padEnd(20)} ${r.entity_id || ''}${r.detail ? `  ${JSON.stringify(r.detail).slice(0, 120)}` : ''}`);
    }
    break;
  }

  case 'migrate-legacy': {
    if (!rest[0]) throw new Error('usage: familykeeper migrate-legacy <project-dir>');
    const { migrateLegacy } = await import('../core/migrate-legacy.mjs');
    console.log(`database: ${config.db}`);
    const d = await db();
    migrateLegacy(d, rest[0]);
    const { materialize } = await import('../core/materialize.mjs');
    const r = materialize(d);
    console.log(`tree built: ${r.log[0]}; ${r.warnings.length} warnings`);
    break;
  }

  default:
    if (cmd && cmd !== 'help') { console.error(`There is no command "${cmd}": familykeeper alone lists them all.`); process.exitCode = 1; break; }
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
}

/** Transcribed records beside the database (core/research/records.mjs). Needs no database: a set can be made on another computer than the site's. */
async function recordsCommand([sub = 'list', a]) {
  const R = await import('../core/research/records.mjs');
  const count = (n) => Number(n).toLocaleString('en');
  if (sub === 'import' && /\.fkdb$/i.test(a || '')) {
    const s = R.addSet(config.db, path.resolve(a), opt('set'));
    console.log(`${R.setLine(s)}\n  ${s.file}, ${mb(s.bytes)}`);
    return;
  }
  if (sub === 'import' && a) {
    const { importRecords, mappingFrom, SKIPPED } = await import('../core/research/records-import.mjs');
    const year = opt('year') ? Number(opt('year')) : null;
    const dir = opt('out') ? path.resolve(opt('out')) : R.recordsDir(config.db);
    const about = Object.fromEntries(['title', 'credit', 'terms', 'address'].map((k) => [k, opt(k)]).filter(([, v]) => v));
    const r = await importRecords({ file: path.resolve(a), set: opt('set'), dir, second: opt('with') && path.resolve(opt('with')), map: opt('map') && mappingFrom(opt('map')), counties: opt('counties')?.split(',').map((x) => x.trim()).filter(Boolean) || null, year, about, dryRun,
      onProgress: (p) => console.log(p.step === 'second' ? 'reading the second file …' : p.step === 'index' ? 'making the index …' : `${count(p.rows)} rows read, ${count(p.kept)} kept (${Math.round(p.part * 100)}%, ${Math.round(p.seconds)} s)`) });
    if (dryRun) {
      console.log(`Read as: ${r.title || 'your own mapping'}${r.layout ? `, ${r.layout}` : ''}\nThe first ${r.sample.length} rows:\n`);
      for (const x of r.sample) console.log(`${Object.entries(x).filter(([, v]) => v != null && v !== '').map(([k, v]) => `  ${k.padEnd(11)} ${v}`).join('\n')}\n`);
      console.log('Nothing is stored. Is something in the wrong place? Say which column is what with --map.');
      return;
    }
    console.log(`\n${r.set}: ${count(r.kept)} of ${count(r.rows)} rows, in ${count(r.households)} households. ${mb(r.bytes)}, ${Math.round(r.seconds)} s.\n  ${r.file}`);
    if (r.years.length) console.log(`  years: ${r.years.slice(0, 20).map((y) => `${y.year} (${count(y.n)})`).join(', ')}${r.years.length > 20 ? ' …' : ''}`);
    if (r.counties.length) console.log(`  counties: ${r.counties.slice(0, 40).map((c) => `${c.county} (${count(c.n)})`).join(', ')}${r.counties.length > 40 ? ' …' : ''}`);
    for (const [why, x] of Object.entries(r.skipped)) console.log(`  skipped ${count(x.n)}: ${SKIPPED[why]} (the first is row ${count(x.first)} after the header)`);
    if (r.from.length > 1) console.log(`  the second file knew ${count(r.matched)} of the records${r.matched ? '' : ': do both have the same ids?'}`);
    if (r.noYear) console.log(`  ${count(r.noYear)} records have no year${year ? '' : ' (--year 1880 gives those rows one)'}`);
    if (r.noHousehold) console.log(`  ${count(r.noHousehold)} records say no household: a search shows the lines around them instead`);
    if (r.twice) console.log(`  ${count(r.twice)} records had an id that an earlier one has: they got one of their own`);
    if (r.noId) console.log('  the file has no ids, so records are cited by their row: findings that cite them keep what they say, but import the same file if you do it again');
    console.log(r.credit || r.terms ? `  ${[r.credit, r.terms, r.address].filter(Boolean).join('\n  ')}` : '  Whose data is it, and on what terms? Say so with --credit, --terms and --address, and it is shown wherever it is cited.');
    return;
  }
  if (sub === 'find' && a) {
    console.log(R.findRecords(config.db, { name: a, born: opt('born'), place: opt('place') || '', year: opt('year'), set: opt('set'), max: opt('limit') || undefined }).text);
    return;
  }
  if (sub === 'remove' && a) { const s = R.removeSet(config.db, a); console.log(`Removed ${s.set} (${s.file}). Findings that cite it keep what they say.`); return; }
  if (sub === 'fetch') {
    const F = await import('../core/research/records-fetch.mjs');
    const packs = F.fetchPacks().filter((p) => !a || p.pack === a), wanted = opt('sets')?.split(',').map((x) => x.trim()).filter(Boolean);
    if (!packs.length) throw new Error('There are no such records to fetch.');
    if (!wanted || !flags.has('--agree') || packs.length > 1) {
      for (const p of packs) console.log(`${p.pack}: ${p.title}\n  ${p.sets.map((s) => `${s.set} (about ${s.mb} MB)`).join(', ')}\n  The download is about ${count(p.mb)} MB, whichever you choose.\n  Terms: ${p.terms} ${p.address}`);
      console.log(`\nTo fetch some, read the terms, and say that you agree to them:\n  familykeeper records fetch ${packs[0].pack} --sets "${packs[0].sets.slice(0, 2).map((s) => s.set).join(',')}" --agree`);
      return;
    }
    let shown = '';
    const r = await F.fetchRecords(config.db, { pack: packs[0].pack, sets: wanted, by: cliActor(), onState: (s) => {
      const line = s.phase === 'download' ? `fetching: ${Math.round(s.part * 100)}%` : s.phase === 'make' ? `${s.set}: ${Math.round(s.part * 100)}%` : '';
      if (line && line !== shown) console.log(shown = line);
    } });
    for (const s of r.finished) console.log(`${s.set}: ${count(s.records)} people, ${mb(s.bytes)}`);
    return;
  }
  if (sub === 'match') {
    const M = await import('../core/research/census-match.mjs');
    if (!M.censuses(config.db).length) throw new Error('There is no census here to compare the tree with. familykeeper records fetch gets some.');
    if (!fs.existsSync(config.db)) throw new Error(`There is no database ${config.db}.`);
    const { openDb } = await import('../core/db.mjs');
    const d = openDb(config.db);
    try {
      let shown = 0;
      const r = M.matchCensuses(d, { all: flags.has('--all'), onState: (s) => {
        for (; shown < s.sets.length; shown++) { const x = s.sets[shown], k = x.known; console.log(`${x.set}: ${count(x.people)} people of the tree may be in it${k.n ? `; of ${k.n} whose household the research had found, ${k.first} came first and ${k.five} among the first five; ${k.sure} at 90% or more, ${k.wrong} of them wrong` : ''}`); }
      } });
      console.log(`Compared with ${r.sets.length} ${r.sets.length === 1 ? 'census' : 'censuses'} in ${Math.round((Date.parse(r.at || new Date()) - Date.parse(r.startedAt)) / 1000)} s.`);
    } finally { d.close(); }
    return;
  }
  if (sub !== 'list') throw new Error('usage: familykeeper records [list] | import <file.csv> --set <name> | fetch [<pack>] | match | find "<name>" | remove <name>');
  const sets = R.recordSets(config.db, { problems: true });
  if (!sets.length) { console.log(`No records in ${R.recordsDir(config.db)}. Make a set with: familykeeper records import <file.csv> --set <name>`); return; }
  for (const s of sets) console.log(s.problem ? `${s.set}: ${s.problem}` : `${R.setLine(s)}. ${mb(s.bytes)}, imported ${s.importedAt.slice(0, 10)}`);
}

async function researchCommand(d, [sub, a, b, ...more]) {
  const O = await import('../core/research/orchestrator.mjs');
  const S = await import('../core/research/store.mjs');
  const { policy, MODES } = await import('../core/research/policy.mjs');
  const actor = cliActor();
  const num = (n) => (opt(n) == null ? undefined : Number(opt(n)));
  switch (sub) {
    case 'status': {
      const { callTool } = await import('../core/research/tools.mjs');
      console.log((await callTool(d, 'research_status', {})).text);
      const q = S.listProposals(d, 'open');
      if (q.length) console.log(`\nQueue (familykeeper research queue):\n${q.slice(0, 10).map((p) => `  #${p.id} ${p.kind}: ${p.title}`).join('\n')}`);
      return;
    }
    case 'round': {
      if (opt('runner') === 'api') {
        const { runRound } = await import('../core/research/runner-api.mjs');
        const r = await runRound(d, { max: num('max'), model: opt('model'), trigger: 'cli', actor, onStart: (x) => x.round && console.log(`Round ${x.round}: ${x.tasks.map((t) => `task ${t.id} ${t.lead}`).join(', ')}. Running…`) });
        console.log(r.round ? r.report : r.message);
        return;
      }
      const r = await O.startRound(d, { runner: 'claude-code', trigger: 'cli', max: num('max'), actor });
      if (!r.round) { console.log(r.message); for (const x of r.skipped.slice(0, 15)) console.log(`  ${x.lead.id}: ${x.reason}`); return; }
      console.log(`Round ${r.round} started:`);
      const { agentModel } = await import('../core/research/policy.mjs');
      for (const t of r.tasks) console.log(`  task ${t.id}  ${t.lead}  → ${t.group}  (${agentModel(t.model)}, ${t.effort} effort)`);
      const { agentProblems } = await import('../core/research/agents.mjs');
      const missing = agentProblems();
      console.log(`\nRun each task in Claude Code with the sub-agent ${r.browser === 'chrome' ? 'familykeeper-researcher-browser' : 'familykeeper-researcher'}, on the model and effort shown: "Call get_task with task_id <id> and follow the brief."${missing.length ? `\nFirst: familykeeper research agents (${missing.join('; ')}).` : ''}`);
      return;
    }
    case 'usage': {
      // research usage [--transcripts <dir>] [--dry-run]: Claude Code tasks' tokens and cost, from its own transcripts
      const U = await import('../core/research/usage.mjs');
      const r = U.importTranscriptUsage(d, { dir: opt('transcripts') || U.claudeProjectDir(), dryRun: flags.has('--dry-run') });
      const k = (n) => `${Math.round((n || 0) / 1000)}k`;
      for (const x of r.tasks) console.log(`task ${x.task}  ${x.models.join(', ')}  out ${k(x.usage.output_tokens)}, cache read ${k(x.usage.cache_read_input_tokens)}, cache write ${k(x.usage.cache_creation_input_tokens)}  $${x.cost.toFixed(2)}${x.files > 1 ? `  (${x.files} transcripts)` : ''}`);
      for (const x of r.skipped) console.log(`  left out: ${x.file} (task ${x.task}): ${x.why}`);
      const total = r.tasks.reduce((s, x) => s + x.cost, 0);
      console.log(`${r.tasks.length} task(s), $${total.toFixed(2)} at API prices, from ${r.dir}.${flags.has('--dry-run') ? ' Dry run: nothing stored.' : ''}`);
      return;
    }
    case 'tasks': {
      const id = a ? Number(a) : (O.runningRound(d) || d.raw.prepare('SELECT id FROM research_rounds ORDER BY id DESC LIMIT 1').get())?.id;
      if (!id) { console.log('No rounds yet.'); return; }
      for (const t of O.roundTasks(d, id)) console.log(`task ${t.id}  ${t.status.padEnd(8)} ${t.lead_id}  → ${t.group_id}${t.cost_usd ? `  $${t.cost_usd.toFixed(2)}` : ''}${t.error ? `  (${t.error})` : ''}`);
      return;
    }
    case 'task': {
      const t = O.getTask(d, Number(a));
      if (!t) throw new Error(`no task ${a}`);
      if (flags.has('--brief')) { console.log(t.brief_md); return; }
      const { brief_md, ...rest } = t;
      console.log(JSON.stringify(rest, null, 2));
      for (const r of O.staging(d, t.id)) console.log(`  ${r.kind}: ${r.payload.finding?.title || (r.kind === 'withdrawn' && `${r.payload.title} (${r.payload.reason})`) || r.payload.name || r.payload.query || r.payload.text || ''}`);
      return;
    }
    case 'stop': O.stopTask(d, Number(a), opt('note') || 'stopped from the command line'); console.log(`Task ${a} stopped; what it recorded is kept. End it with: familykeeper research close-round`); return;
    case 'close-round': {
      const r = O.runningRound(d);
      if (!r) { console.log('No round is running.'); return; }
      console.log(O.closeRound(d, r.id, { reason: 'closed from the command line' }));
      return;
    }
    case 'verify': case 'review': {
      // research verify <round> | --group <g>: check findings against their pages; review: also plan (Claude API)
      const R = await import('../core/research/review.mjs');
      const round = a ? Number(a) : null;
      if (round == null && !opt('group')) throw new Error(`usage: familykeeper research ${sub} <round> | --group <group>`);
      const v = await R.verifyFindings(d, { round, group: opt('group'), by: actor });
      console.log(`${v.checked} finding(s) checked: ${v.ok} backed up by their pages, ${v.scans.length} on scans (no text to compare), ${v.flagged.length} to check, ${v.unreachable.length} not reachable, ${v.signIn.length} behind the owner's sign-in, ${v.notChecked} without a web source${v.shown.length ? `, ${v.shown.length} backed up when they were recorded` : ''}${v.browser.length ? `, ${v.browser.length} read only in a browser` : ''}.${v.scansSaved ? ` ${v.scansSaved} noted scan(s) fetched.` : ''}${v.earlierSaved.length ? ` Scans of earlier rounds fetched for ${v.earlierSaved.length} finding(s).` : ''}${v.earlierWaiting ? ` ${v.earlierWaiting} scan(s) of earlier rounds still to fetch.` : ''}${v.withdrawn ? ` ${v.withdrawn} earlier check(s) withdrawn.` : ''}`);
      for (const x of v.scansWaiting) console.log(`  ${x.findings.join(', ')}  ${x.name}: scan not fetched yet: ${x.why}`);
      for (const x of v.givenUp) console.log(`  ${x.findings.join(', ')}  ${x.name}: scan could not be fetched, not tried again: ${x.why}`);
      for (const f of v.flagged) console.log(`  ${f.finding}  ${f.title}: the page does not show ${f.missing.join(', ')}`);
      if (sub === 'review') {
        if (round == null) throw new Error('The planner works on a round: familykeeper research review <round>');
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        const p = await R.planAfterRound(d, round, { client: new Anthropic(), by: actor });
        console.log(`The planner proposed ${p.proposals.length} change(s)${p.rejected.length ? `; set aside: ${p.rejected.join('; ')}` : ''}. See: familykeeper research queue`);
      }
      return;
    }
    case 'area': {
      const title = [a, b, ...more].filter(Boolean).join(' ');
      if (!title) throw new Error('usage: familykeeper research area "<title>" [--question "…"] [--people id,id]');
      const { saveArea } = await import('../core/research/leads.mjs');
      const r = saveArea(d, { title, ...(opt('question') ? { question: opt('question') } : {}), ...(opt('people') ? { people: opt('people').split(',').map((x) => x.trim()).filter(Boolean) } : {}) }, { by: actor });
      console.log(`Area ${r.id} is in the plan. Now ask Claude to write leads in it, or see it with: familykeeper research plan`);
      return;
    }
    case 'plan': {
      const plan = S.planShape(d);
      for (const ar of plan.areas) {
        console.log(`\n${ar.id}  [${ar.status}]  ${ar.title}`);
        for (const l of ar.leads) console.log(`  ${l.state.padEnd(11)} p${l.priority}  ${l.id}  ${l.title}`);
      }
      return;
    }
    case 'lead': {
      // research lead <id> model <model id> | effort <level>   (- clears it: the settings apply)
      if (b === 'model' || b === 'effort') {
        const { EFFORTS } = await import('../core/research/policy.mjs');
        const v = more[0] === '-' ? null : more[0];
        if (!more[0]) throw new Error(`usage: familykeeper research lead <id> ${b} <${b === 'model' ? 'model id' : EFFORTS.join('|')}> (- for the setting)`);
        if (b === 'effort' && v && !EFFORTS.includes(v)) throw new Error(`effort is one of ${EFFORTS.join(', ')}`);
        if (b === 'model' && v && !/^claude-[a-z0-9.-]+$/.test(v)) throw new Error('give a Claude model id, such as claude-sonnet-5-5');
        S.setLeadFields(d, a, { [b]: v });
        d.audit(actor, 'research.lead.run', 'lead', a, { [b]: v });
        console.log(`Lead ${a}: ${b} ${v || `from the setting research.${b}`}`);
        return;
      }
      const states = ['ready', 'waiting', 'someday', 'blocked', 'needs-human', 'done', 'dropped'];
      if (!states.includes(b)) throw new Error(`usage: familykeeper research lead <id> ${states.join('|')}`);
      S.setLeadState(d, a, b, { note: opt('note') });
      d.audit(actor, 'research.lead.state', 'lead', a, { state: b });
      console.log(`Lead ${a}: ${b}`);
      return;
    }
    case 'sources': {
      const tips = new Map(O.overview(d).sources.filter((s) => s.testQueries?.length).map((s) => [s.id, s.testQueries]));
      for (const s of S.listSources(d)) console.log(`${s.id.padEnd(20)} ${s.access.padEnd(9)} ${s.state.padEnd(8)}${s.blocked_until ? ` until ${s.blocked_until.slice(0, 16)}` : ''}\n  ${s.domains.join(', ')}\n  ${S.rulesText(s, { browser: policy(d).browser })}${(tips.get(s.id) || []).map((q) => `\n  it needs a test query; one it answered before: --canary-url "${q.url}" --canary-match ${q.mustMatch[0]}`).join('')}`);
      return;
    }
    case 'pack': {
      // add a source pack's archives to the registry (packs/sources/<name>.json); existing entries keep their state
      const list = S.KNOWN_SOURCES.filter((x) => x.pack === a);
      if (!list.length) throw new Error(`no source pack ${a}; there are: ${S.sourcePacks().join(', ')}`);
      for (const x of list) { const had = S.getSource(d, x.id); S.upsertSource(d, { ...x, state: had?.state || 'ok' }); }
      d.audit('cli', 'research.pack', 'pack', a, { sources: list.map((x) => x.id) });
      console.log(`${list.length} source(s) from the ${a} pack: ${list.map((x) => x.id).join(', ')}`);
      return;
    }
    case 'source': {
      const s = S.getSource(d, a);
      if (!s) throw new Error(`no source ${a} (familykeeper research sources)`);
      const pol = { ...s.policy };
      for (const [f, k] of [['interval', 'minIntervalSec'], ['per-task', 'maxPerTask'], ['parallel', 'maxParallelTasks'], ['daily', 'dailyCap'], ['cooldown', 'cooldownSec']]) if (num(f) != null) pol[k] = num(f);
      const patch = { policy: pol };
      if (opt('state')) { patch.state = opt('state'); if (opt('state') === 'ok') patch.blocked_until = null; }
      if (opt('access')) patch.access = opt('access');
      if (opt('canary-url')) patch.canary = { url: opt('canary-url'), mustMatch: opt('canary-match') ? [opt('canary-match')] : [] };
      const v = S.upsertSource(d, { ...s, ...patch });
      d.audit(actor, 'research.source.update', 'source', a, patch);
      console.log(`${v.id}: ${v.access}, ${v.state}. ${S.rulesText(v, { browser: policy(d).browser })}`);
      return;
    }
    case 'queue': {
      const q = S.listProposals(d, 'open');
      if (!q.length) console.log('Nothing waits for you.');
      for (const p of q) console.log(`#${p.id}  ${p.kind.padEnd(13)} ${p.title}${p.from_task ? `  (task ${p.from_task})` : ''}`);
      return;
    }
    case 'crosscheck': {
      const { crossCheck, undoCrossCheck } = await import('../core/research/crosscheck.mjs');
      if (opt('undo')) { const p = undoCrossCheck(d, opt('undo'), { by: actor }); console.log(`#${p.id} waits in the queue again: ${p.title}`); return; }
      const { items } = crossCheck(d, { by: actor, dryRun });
      for (const x of items) console.log(`#${x.id}  ${x.kind.padEnd(13)} ${(x.state === 'approved' ? 'applied' : 'answered').padEnd(8)} ${x.title}\n    ${x.reason}`);
      console.log(items.length ? `${items.length} item(s) ${dryRun ? 'would be taken' : 'taken'} off the queue; ${S.listProposals(d, 'open').length - (dryRun ? items.length : 0)} left.${dryRun ? ' Dry run: nothing stored.' : ' Put one back with: familykeeper research crosscheck --undo <id>'}` : 'Nothing in the queue is answered already.');
      return;
    }
    case 'pictures': {
      // research pictures [--fetch] [--group <g>]: which findings show their source; --fetch gets what is missing
      const P = await import('../core/research/source-images.mjs');
      if (flags.has('--fetch')) {
        const r = await P.fetchPictures(d, { by: actor, groups: opt('group') ? [opt('group')] : null, onProgress: (p) => process.stdout.write(`\r${p.done} of ${p.total} addresses`) });
        console.log(`\n${r.linked} finding(s) got a scan that was kept already, ${r.scans} a scan fetched now, ${r.copies} a copy of the lines that were read; ${r.failed} not found, ${r.left} left.`);
        for (const [name, why] of Object.entries(r.held)) console.log(`  ${name}: ${{ day: 'half of what it has left today is used', rests: 'rests after a round', changed: 'its pages show something else now', refused: 'refused or used up', paused: 'research is paused' }[why]}`);
        return;
      }
      const c = P.countPictures(d);
      console.log(`${c.total} finding(s): ${c.image} with a picture, ${c.copy} with a copy of the lines that were read, ${c.missing} that could get one (${c.link} from a scan kept already, ${c.addresses} address(es) to open), ${c.waiting} with a scan noted for later.`);
      console.log(`Without: ${c.signin} behind a sign-in, ${c.offlimits} from a site that is off limits, ${c.lost} not found any more, ${c.closed} without an address.`);
      return;
    }
    case 'opinions': {
      const { refreshOpinions, opinionReport, opinionText, reportText } = await import('../core/research/opinion.mjs');
      refreshOpinions(d, { strict: true });
      const open = S.listProposals(d, 'open').filter((p) => p.kind === 'tree-fix' && p.payload?.opinion).reverse();
      console.log(open.length ? `${open.length} tree fix(es) with an opinion wait for you:` : 'No tree fix with an opinion waits for you.');
      for (const p of open) console.log(`#${p.id}  ${p.title}\n${opinionText(p.payload.opinion)}`);
      console.log(`\n${reportText(opinionReport(d, { past: flags.has('--past') }))}`);
      return;
    }
    case 'pages': {
      // research pages <words>: which pages of which books are read already
      const { findPages, pageLine } = await import('../core/research/pages.mjs');
      const find = [a, b, ...more].filter(Boolean).join(' ');
      if (!find) throw new Error('usage: familykeeper research pages <a parish, a year, a book number, a surname …>');
      const { n, hits } = findPages(d, find);
      console.log(n ? `${hits.map(pageLine).join('\n')}\n${n} note(s)${n > hits.length ? `, the ${hits.length} newest shown` : ''}.` : `Nothing noted with "${find}".`);
      return;
    }
    case 'schedule': {
      // the instructions to give a scheduled task of the Claude app, or: claude -p "$(familykeeper research schedule)"
      console.log(O.overview(d).schedulePrompt);
      return;
    }
    case 'readings': {
      if (!a) throw new Error('usage: familykeeper research readings <round> [--compare]');
      const { readingsOf, recompareReadings } = await import('../core/research/review.mjs');
      if (flags.has('--compare')) {
        const out = recompareReadings(d, Number(a), { by: actor });
        for (const x of out) console.log(`reading ${x.id}  ${x.finding}: ${x.agree ? 'agrees' : x.differs.join('; ')}${x.before !== x.agree ? ` (before: ${x.before ? 'agreed' : 'differed'})` : ''}`);
        console.log(`${out.length} reading(s) compared again; ${out.filter((x) => x.agree).length} agree. The results are on their findings' checks.`);
        return;
      }
      const list = readingsOf(d, Number(a));
      if (!list.length) console.log(`Round ${a} has no second readings.`);
      for (const x of list) console.log(`reading ${x.id}  ${x.finding}  ${x.status}${x.result ? `: ${x.result.agree ? 'agrees' : x.result.differs.join('; ')}` : ''}`);
      return;
    }
    case 'confirm': {
      const list = O.unconfirmed(d);
      if (flags.has('--all')) {
        const r = O.confirmDecisions(d, list.map((p) => p.id), { by: actor });
        for (const x of r.left) console.log(`#${x.id} left: ${x.why}`);
        console.log(`${r.done.length} decision(s) confirmed.`);
        return;
      }
      if (!a) {
        if (!list.length) console.log('No decision by an agent waits for your confirmation.');
        for (const p of list) console.log(`#${p.id}  ${p.kind.padEnd(13)} ${p.state} by ${p.decided_by}  ${p.title}${p.payload?.applied?.lines?.length ? `\n    ${p.payload.applied.lines.join('\n    ')}` : ''}`);
        return;
      }
      const p = O.confirmDecision(d, Number(a), { by: actor, note: opt('note') });
      console.log(`#${p.id} confirmed: ${p.title}`);
      return;
    }
    case 'approve': case 'reject': {
      if (sub === 'approve' && flags.has('--certain')) {
        const r = await O.decideCertain(d, { by: actor, dryRun });
        for (const x of r.done) console.log(`#${x.id}  ${x.title}${x.lines.length ? `\n${x.lines.map((l) => `    ${l}`).join('\n')}` : ''}`);
        for (const x of r.left) console.log(`#${x.id}  left: ${x.why}  ${x.title}`);
        console.log(`${r.done.length} tree fix(es) the rules are certain of ${dryRun ? 'would be approved. Dry run: nothing stored.' : 'approved.'}`);
        return;
      }
      const { changeFromPairs } = await import('../core/tree-edit.mjs');
      const pairs = [b, ...more].filter(Boolean);
      const change = pairs.length ? changeFromPairs(pairs) : null;
      const p = O.decide(d, Number(a), sub === 'approve', { by: actor, note: opt('note'), change, family: opt('family'), apply: !flags.has('--no-apply'), dryRun });
      console.log(`${p.dryRun ? 'Dry run, nothing stored. ' : ''}#${p.id} ${p.dryRun ? (sub === 'approve' ? 'would be approved' : 'would be rejected') : p.state}: ${p.title}`);
      if (p.applied) console.log(p.applied.lines.length ? p.applied.lines.map((l) => `  ${l}`).join('\n') : '  The tree already says this; nothing changed.');
      if (p.hint) console.log(`  ${p.hint}`);
      return;
    }
    case 'pause': case 'resume': {
      d.setSetting('research.paused', sub === 'pause' ? '1' : '0');
      if (sub === 'pause') d.setSetting('research.pausedSince', new Date().toISOString().slice(0, 10));
      d.audit(actor, `research.${sub}`, null, null, null);
      S.logEvent(d, sub, `Research ${sub === 'pause' ? 'paused' : 'resumed'} from the command line.`);
      console.log(`Research ${sub === 'pause' ? 'paused: no new rounds, running tasks are told to finish' : 'resumed'}.`);
      return;
    }
    case 'mode': {
      if (!MODES.includes(a)) throw new Error(`usage: familykeeper research mode ${MODES.join('|')}`);
      d.setSetting('research.mode', a);
      d.audit(actor, 'settings.set', 'setting', 'research.mode', { value: a });
      console.log(`Research mode: ${a}. (paused: ${policy(d).paused ? 'yes' : 'no'})`);
      return;
    }
    case 'browser': {
      if (!['on', 'off'].includes(a)) throw new Error('usage: familykeeper research browser on|off');
      d.setSetting('research.browser', a === 'on' ? '1' : '0');
      d.audit(actor, 'settings.set', 'setting', 'research.browser', { value: a });
      console.log(a === 'on'
        ? 'Researchers run by Claude Code may now also use a browser (Claude in Chrome), each page claimed with browser_visit; sites that need your sign-in are read in the session you have there.'
        : 'Researchers use the fetch tools only.');
      return;
    }
    case 'requests': {
      for (const r of d.raw.prepare('SELECT * FROM source_requests ORDER BY id DESC LIMIT ?').all(num('limit') || 30).reverse()) console.log(`${r.at.slice(0, 19).replace('T', ' ')}  task ${String(r.task_id ?? '-').padEnd(4)} ${r.source_id.padEnd(18)} ${String(r.status ?? '…').padEnd(4)} ${r.kind.padEnd(6)} ${r.url}`);
      return;
    }
    default: throw new Error(`unknown research command: ${sub}`);
  }
}

async function personCommand(d, [sub, a, ...more]) {
  const { changeTree, readTree, isStored } = await import('../core/tree-store.mjs');
  const T = await import('../core/tree-edit.mjs');
  const { fieldsOf, FIELD_LABEL } = await import('../core/person-fields.mjs');
  const { livingCutoff } = await import('../core/research/policy.mjs');
  if (!isStored(d)) throw new Error('People are changed this way once the tree is kept in the database: familykeeper tree store.');
  const DRY = Symbol('dry run');
  // one transaction; with --dry-run it is rolled back after showing what it did
  const edit = (fn) => {
    let out;
    try { changeTree(d, cliActor(), (ed) => { out = fn(ed); if (dryRun) throw DRY; }); } catch (e) { if (e !== DRY) throw e; }
    return out;
  };
  const say = (lines) => console.log(`${dryRun ? 'Dry run, nothing stored.\n' : ''}${lines.length ? lines.join('\n') : 'Nothing to change: the tree already says this.'}`);
  const usage = 'usage: familykeeper person <id> | person set <id> field=value … | person add field=value … [--as partner|parent|child|sibling --of <id>] | person event <id> add type=… | rm <n>';
  if (sub === 'event') {
    // familykeeper person event <id> add type=baptism date=… place=… value=… note=… source="title|page|url"
    // familykeeper person event <id> rm <n>   (n: the number familykeeper person <id> lists)
    const E = await import('../core/person-events.mjs');
    const [verb, ...words] = more;
    if (!a || !['add', 'rm'].includes(verb)) throw new Error('usage: familykeeper person event <id> add type=<kind> date=… place=… value=… note=… source="title|page|url" | rm <n>');
    const r = edit((ed) => {
      const p = ed.person(a);
      if (!p) throw new Error(`There is no person ${a} in the tree.`);
      const list = E.editableEvents(p);
      if (verb === 'rm') {
        const n = Number(words[0]);
        if (!list[n - 1]) throw new Error(`${a} has no life event number ${words[0]} (see familykeeper person ${a}).`);
        return E.setEvents(ed, a, list.filter((_, i) => i !== n - 1), { why: 'command line' });
      }
      const ev = { type: '', date: '', place: '', value: '', subtype: '', note: '', sources: [] };
      for (const w of words) {
        const i = w.indexOf('=');
        const k = w.slice(0, i).toLowerCase(), v = w.slice(i + 1);
        if (k === 'source') { const [title, page, url] = v.split('|'); ev.sources.push({ title, page, url }); } else if (i > 0 && k in ev) ev[k] = v; else throw new Error(`"${w}": give type=, date=, place=, value=, subtype=, note= or source=`);
      }
      return E.setEvents(ed, a, [...list, ev], { why: 'command line' });
    });
    say(!r || r.unchanged ? [] : r.changes.map((c) => (c.from && c.to ? `${c.from} → ${c.to}` : c.to ? `added ${c.to}` : `removed ${c.from}`)));
  } else if (sub === 'set') {
    if (!a || !more.length) throw new Error(usage);
    const change = T.changeFromPairs(more);
    const r = edit((ed) => T.applyChange(ed, a, change, { livingCutoff: livingCutoff(d), why: 'command line' }));
    say(r.lines);
  } else if (sub === 'add') {
    const pairs = [a, ...more].filter(Boolean);
    if (!pairs.length) throw new Error(usage);
    const change = T.changeFromPairs(pairs);
    if (change.spouse != null || change.marriage) throw new Error('Add the person first; then person set <id> spouse=… marriageDate=….');
    // --kind adopted|step|foster: other parents (a family of their own for a parent), or a child who is not by birth
    const kind = opt('kind') && opt('kind') !== 'birth' ? opt('kind') : null;
    const relation = opt('as') ? { as: opt('as'), to: opt('of'), ...(opt('family') ? { family: opt('family') } : kind && opt('as') === 'parent' ? { family: 'new' } : {}), ...(kind ? { kind } : {}) } : null;
    if (relation && !relation.to) throw new Error('--as needs --of <id>.');
    const r = edit((ed) => T.addPerson(ed, change.fields, relation, { livingCutoff: livingCutoff(d), why: 'command line' }));
    say([`added ${r.id}${relation ? ` as ${relation.as} of ${relation.to}${r.family ? ` (family ${r.family})` : ''}` : ''}`]);
  } else if (sub) {
    const out = readTree(d, (ed) => { const p = ed.person(sub); return p && { p, links: T.linksOf(ed, p), fams: p.spouseIn.map((fid) => ed.family(fid)) }; });
    if (!out) {
      const to = readTree(d, (ed) => ed.doc('merged'))?.[sub];
      if (!to) throw new Error(`There is no person ${sub} in the tree.`);
      console.log(`${sub} was merged into ${to}.\n`);
      return personCommand(d, [to]);
    }
    const f = fieldsOf(out.p);
    console.log(`${T.nameOf(out.p)} (${sub})`);
    for (const [k, v] of Object.entries(f)) if (v !== '' && v !== false) console.log(`  ${k.padEnd(15)} ${k === 'about' ? String(v).slice(0, 200).replace(/\n/g, ' ') : v}`);
    for (const l of out.links) console.log(`  ${l.role.padEnd(15)} ${l.label}  [family ${l.family}${l.people.length ? `: ${l.people.map((x) => x.id).join(', ')}` : ''}]`);
    for (const fam of out.fams) for (const e of (fam?.events || []).filter((x) => x.type === 'marriage')) console.log(`  ${'marriage'.padEnd(15)} ${[e.date?.raw, e.placeLabel || e.place].filter(Boolean).join(', ')}  [family ${fam.id}]`);
    const { editableEvents, eventLine } = await import('../core/person-events.mjs');
    const evs = editableEvents(out.p);
    if (evs.length) console.log(`  life events:\n${evs.map((e, i) => `    ${i + 1}. ${eventLine(out.p.events[e.i])}`).join('\n')}`);
    for (const s of out.p.sources || []) console.log(`  ${'source'.padEnd(15)} ${[s.title, s.page, s.url].filter(Boolean).join(', ')}`);
    console.log(`\nFields: ${Object.keys(FIELD_LABEL).join(', ')}; marriageDate, marriagePlace, spouse=<id>, spouse<Field>.`);
  } else throw new Error(usage);
}
