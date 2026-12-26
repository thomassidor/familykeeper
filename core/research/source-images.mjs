// A picture of the source on every finding, or why there is none. Plain rules, no model.
//
//   pictureOf(finding, ctx)          what a finding has to show, or what it takes to get it (STATES)
//   excerptOf(text, …)               the lines of a page that a finding rests on, when the page is only text
//   countPictures(db)                how many findings have what, before anything is fetched
//   fetchPictures(db, { groups })    link what is here already, then fetch what is missing, within the archives' limits
//   startPictures / pictureJob(db)   the same for all older findings, in the background, started on the admin page
//
// On a finding: images (a scan), sources[].excerpt { lines, hit, kept } (a copy of the lines that were read),
// noPicture { tries, at, why, final } (it was looked for and not got). An old finding that gets its scan here is
// not read a second time for it: no round is started and nothing is queued.

import sharp from 'sharp';
import { dbVfs } from '../vfs.mjs';
import { treeJson } from '../materialize.mjs';
import { applyChanges } from '../imports.mjs';
import { policy } from './policy.mjs';
import { fetchForTask, imageAddress, scanPage, htmlToText, scriptDataText, requestUse, restsNow, ToolError } from './fetcher.mjs';
import { isScan, missingIn, norm, subjectOf } from './review.mjs';
import * as S from './store.mjs';
import * as O from './orchestrator.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const now = () => new Date().toISOString();
const TRIES = 3;          // an address that gives nothing is not asked for more often
const SAVE_EVERY = 10;    // findings are saved this many addresses at a time, as each save builds the tree again
const IN_A_ROW = 3;       // a source whose pages show something else this often is left alone for the rest of the run

/**
 * image: a scan is kept · copy: the lines that were read are kept · waiting: the scan is noted, the check after a round
 * fetches it · link: the scan is here already, on another finding · scan, page: can be fetched · signin: only with a
 * sign-in · offlimits: nothing is fetched there · lost: looked for, and not there any more · closed: no address to open.
 */
export const STATES = ['image', 'copy', 'waiting', 'link', 'scan', 'page', 'signin', 'offlimits', 'lost', 'closed'];

const bare = (u) => { try { return new URL(u).href.replace(/\/$/, ''); } catch { return String(u); } };
const IMAGE_FILE = /\.(jpe?g|png|webp|gif|tiff?)$/i;
/** The address a source's scan is known by: the image's own, or the viewer page that leads to it; null for a page of text. */
function scanKey(url) {
  const direct = imageAddress(url);
  if (direct !== url || scanPage(url)) return bare(direct);
  try { return IMAGE_FILE.test(new URL(url).pathname) ? bare(url) : null; } catch { return null; }
}
const urlsOf = (f) => arr(f.sources).map((s) => s?.url).filter((u) => /^https?:/i.test(u || ''));
const fileOf = (im) => `research/${String(im?.file || '').replace(/\\/g, '/').replace(/^\.?\/?(data\/)?(research\/)?/, '')}`;

/** What pictureOf needs to know: the scans that are kept, by their address, and each source's rules. */
function context(db, docs, vfs) {
  const pol = policy(db), hosts = new Map(), kept = new Map();
  const access = (url) => {
    let host;
    try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; }
    if (!hosts.has(host)) {
      const s = S.sourceForHost(db, host);
      hosts.set(host, pol.forbiddenDomains.some((d) => host === d || host.endsWith(`.${d}`)) || s?.access === 'forbidden' ? 'offlimits'
        : ['owner', 'login'].includes(s?.access) ? 'signin' : !s || s.state === 'new' ? null : 'open');
    }
    return hosts.get(host);
  };
  const has = (im) => Boolean(im?.file) && vfs.exists(fileOf(im));
  for (const { doc } of docs) for (const f of findingsOf(doc)) {
    const images = arr(f.images).filter(has), scans = [...new Set(urlsOf(f).map(scanKey).filter(Boolean))];
    for (const im of images) {
      // only a whole page: a part cut out of it may be somebody else's entry
      const whole = im.page && vfs.exists(`research/${im.page}`) ? { ...im, file: im.page, page: undefined, crop: undefined, width: undefined, height: undefined, description: undefined, caption: undefined }
        : im.crop ? null : im;
      if (!whole) continue;
      const by = [im.source, im.image, im.sourceUrl].filter(Boolean).map((u) => scanKey(u) || bare(u));
      // the image was found through the one viewer page the finding cites
      if (images.length === 1 && scans.length === 1) by.push(scans[0]);
      for (const k of by) if (!kept.has(k)) kept.set(k, whole);
    }
  }
  return { access, has, kept };
}
const findingsOf = (doc) => Object.values(doc?.people || {}).flatMap((p) => arr(p.findings));

/** { state, url (where the scan or the page is), excerpt, source } for a finding; ctx from context(). */
export function pictureOf(f, ctx) {
  if (arr(f.images).some(ctx.has)) return { state: 'image' };
  const copy = arr(f.sources).find((s) => arr(s?.excerpt?.lines).length) || arr(f.sources).find((s) => s?.text);
  const link = urlsOf(f).find((u) => scanKey(u) && ctx.kept.has(scanKey(u)));
  if (link) return { state: 'link', url: link };
  const open = urlsOf(f).filter((u) => ctx.access(u) === 'open'), lost = f.noPicture?.final || (f.noPicture?.tries || 0) >= TRIES;
  const scan = lost ? null : open.find(scanKey);
  // a record of the copy kept here (records.mjs) does not stand in for a scan cited beside it
  if (copy && !(copy.record && scan)) return { state: 'copy', source: copy };
  if (arr(f.pendingImages).some((x) => (x.tries || 0) < TRIES)) return { state: 'waiting' };
  if (scan) return { state: 'scan', url: scan };
  if (!lost && open.length) return { state: 'page', url: open[0] };
  if (lost || arr(f.pendingImages).length) return { state: 'lost' };
  const why = urlsOf(f).map(ctx.access);
  return { state: why.includes('signin') ? 'signin' : why.includes('offlimits') ? 'offlimits' : 'closed' };
}

// ---------- the lines that were read ----------

const words = (s) => norm(s).split(' ').filter((w) => w.length >= 3);
const plain = (l) => l.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^#+\s*/, '').replace(/[ \t]+/g, ' ').replace(/^[ |]+$/, '').trim();
const BEFORE = 6, AFTER = 10, LONG = 600, MOST = 3000;

/**
 * The part of a page's text that a finding rests on: the line with its quote, the name and the year, and what stands
 * around it (a household, the head of the table), as { lines, hit: [index], kept: day }; null when no line has any of it.
 */
export function excerptOf(text, finding, person = null, tree = null) {
  const lines = String(text || '').split('\n').map(plain).filter(Boolean);
  const quote = words(finding.quote || ''), year = String(finding.date?.iso || finding.date?.raw || '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[1];
  const who = subjectOf(finding, person, tree)?.name || {};
  const names = [who.given?.split(/\s+/)[0], who.surname].filter(Boolean).flatMap(words);
  const score = (line) => {
    const l = ` ${norm(line)} `, has = (w) => l.includes(` ${w} `) || (w.length >= 5 && l.includes(w));
    return (quote.length ? 3 * quote.filter(has).length / quote.length : 0) + (names.length ? 2 * names.filter(has).length / names.length : 0) + (year && l.includes(year) ? 0.5 : 0);
  };
  const scores = lines.map(score), best = Math.max(0, ...scores);
  if (best < 1) return null;
  const at = scores.indexOf(best), row = (i) => (lines[i] || '').includes(' | ');
  let from = Math.max(0, at - BEFORE), to = Math.min(lines.length, at + AFTER + 1);
  const pick = [];
  if (row(at)) {
    // a table: its own rows only, under its first one (the headings)
    let top = at, end = at;
    while (row(top - 1)) top--;
    while (row(end + 1)) end++;
    from = Math.max(from, top); to = Math.min(to, end + 1);
    if (from > top) pick.push(top);
  }
  for (let i = from; i < to; i++) pick.push(i);
  const cut = (l, i) => {
    if (l.length <= LONG) return l;
    if (i !== at) return `${l.slice(0, 160)} …`;
    // a long paragraph: the part with most of the words
    const w = [...quote, ...names], low = l.toLowerCase(), spots = w.map((x) => low.indexOf(x)).filter((x) => x >= 0).sort((a, b) => a - b);
    const start = Math.max(0, (spots[Math.floor(spots.length / 2)] ?? 0) - LONG / 2);
    return `${start ? '… ' : ''}${l.slice(start, start + LONG)}${start + LONG < l.length ? ' …' : ''}`;
  };
  // the match first, then outwards, until it is enough
  const keep = new Set([at]);
  let size = cut(lines[at], at).length;
  for (const i of pick.sort((a, b) => Math.abs(a - at) - Math.abs(b - at))) {
    if (keep.has(i)) continue;
    size += cut(lines[i], i).length;
    if (size > MOST) break;
    keep.add(i);
  }
  const chosen = [...keep].sort((a, b) => a - b);
  return { lines: chosen.map((i) => cut(lines[i], i)), hit: chosen.flatMap((i, n) => (scores[i] >= Math.max(1, best * 0.8) ? [n] : [])), kept: now().slice(0, 10) };
}

// ---------- what is missing ----------

function readDocs(vfs, groups = null) {
  return (groups ? groups.map((g) => `${g}.json`) : vfs.list('research').filter((f) => f.endsWith('.json') && !['log.json', 'plan.json'].includes(f))).sort().flatMap((f) => {
    const path = `research/${f}`;
    try { return vfs.exists(path) ? [{ path, group: f.slice(0, -5), doc: vfs.json(path) }] : []; } catch { return []; }   // a file that cannot be read has no findings
  });
}

/** Everything about one finding's picture, for the page that shows it: { state, excerpt?, source? }. */
export function pictureFor(db, group, id) {
  const vfs = dbVfs(db), docs = readDocs(vfs, [group]), f = findingsOf(docs[0]?.doc).find((x) => x.id === id);   // the other groups only tell 'link' from 'scan', which read the same
  if (!f) return null;
  const p = pictureOf(f, context(db, docs, vfs));
  if (p.state !== 'copy') return { state: p.state };
  const { excerpt, text, title, url, accessed, record } = p.source;
  return { state: 'copy', title: title || null, url: url || null, ...(record ? { record } : {}), ...(excerpt || { lines: String(text).split('\n').map(plain).filter(Boolean), hit: [], kept: accessed || null }) };
}

/** { total, <state>: n, scans, pages (different addresses to fetch), findings: how many could still get a picture }. */
export function countPictures(db) {
  const vfs = dbVfs(db), docs = readDocs(vfs), ctx = context(db, docs, vfs);
  const out = { total: 0, ...Object.fromEntries(STATES.map((s) => [s, 0])) }, scans = new Set(), pages = new Set();
  for (const { doc } of docs) for (const f of findingsOf(doc)) {
    const p = pictureOf(f, ctx);
    out.total++; out[p.state]++;
    if (p.state === 'scan') scans.add(scanKey(p.url));
    if (p.state === 'page') pages.add(bare(p.url));
  }
  return { ...out, addresses: scans.size + pages.size, missing: out.link + out.scan + out.page };
}

/**
 * Give the findings of these groups (all, when left out) their picture: first those whose scan is kept already, which
 * asks nobody; then what can be fetched, scans before pages of text, each address once however many findings cite it.
 * The archives' pauses, daily limits and rests hold as for a task; half of what each has left today, and of the day's
 * requests, stays for the rounds. stop(): asked before each address
 * whether to stop here. round: the groups are of this round, which just used its archives. pages: false leaves pages of text.
 * Returns { linked, scans, copies, failed, left } in findings, and why it stopped at a source: held { name: why }.
 */
export async function fetchPictures(db, { groups = null, by = 'pictures', fetchImpl, onProgress = null, stop = () => false, pages = true, round = null } = {}) {
  const vfs = dbVfs(db), tree = JSON.parse(treeJson(db).json);
  const all = readDocs(vfs), ctx = context(db, all, vfs), mine = groups ? all.filter((d) => groups.includes(d.group)) : all;
  const out = { linked: 0, scans: 0, copies: 0, failed: 0, left: 0, held: {} };
  const todo = new Map();   // address -> { url, scan, for: [[path, finding id, person id]] }
  let changes = new Map(), files = [];   // path -> Map(finding id -> fn(finding))
  const change = (path, id, fn) => changes.set(path, (changes.get(path) || new Map()).set(id, fn));
  const save = () => {
    if (!changes.size) return;
    const list = [];
    for (const [path, fns] of changes) {
      const doc = vfs.exists(path) ? vfs.json(path) : null;   // read again: fetching took a while
      if (!doc) continue;
      for (const f of findingsOf(doc)) fns.get(f.id)?.(f);
      list.push({ path, bytes: JSON.stringify(doc, null, 2) });
    }
    applyChanges(db, [...list, ...files], { actor: by, action: 'research.pictures' });
    changes = new Map(); files = [];
  };
  const give = (im) => (f) => { if (!arr(f.images).some(ctx.has)) f.images = [...arr(f.images), JSON.parse(JSON.stringify(im))]; delete f.noPicture; delete f.pendingImages; };

  for (const { path, doc } of mine) for (const [pid, p] of Object.entries(doc.people || {})) for (const f of arr(p.findings)) {
    const x = pictureOf(f, ctx);
    if (x.state === 'link') { change(path, f.id, give(ctx.kept.get(scanKey(x.url)))); out.linked++; }
    if (x.state !== 'scan' && !(x.state === 'page' && pages)) continue;
    const key = x.state === 'scan' ? scanKey(x.url) : bare(x.url);
    const t = todo.get(key) || todo.set(key, { url: x.url, scan: x.state === 'scan', for: [] }).get(key);
    t.for.push([path, f.id, pid, f]);
  }
  save();

  // how much of each archive's day is left for this, and for all of them together
  const pol = policy(db), room = new Map(), odd = new Map();
  let day = Math.floor(requestUse(db, { limit: pol.budget.requestsPerDay }).left / 2);
  const source = (url) => S.sourceForHost(db, new URL(url).hostname);
  const held = (s) => out.held[s.name];
  const hold = (s, why) => { out.held[s.name] ||= why; };
  const spend = (s) => {
    if (!room.has(s.id)) {
      room.set(s.id, Math.min(s.policy.maxPerTask, Math.floor(requestUse(db, { sourceId: s.id, limit: s.policy.dailyCap }).left / 2)));
      if (restsNow(db, s, round)) hold(s, 'rests');
    }
    if (!held(s) && room.get(s.id) <= 0) hold(s, 'day');
    if (held(s) || day <= 0) return false;
    room.set(s.id, room.get(s.id) - 1); day--;
    return true;
  };
  const get = (url, kind, alias = null) => fetchForTask(db, { url, kind, fetchImpl, alias });

  const list = [...todo.values()].sort((a, b) => b.scan - a.scan);
  let done = 0, since = 0;
  for (const t of list) {
    if (stop()) break;
    const s = source(t.url);
    if (!spend(s)) continue;
    onProgress?.({ done, total: list.length });
    done++;
    const miss = (why, final = false) => { out.failed += t.for.length; for (const [path, id] of t.for) change(path, id, (f) => { f.noPicture = { tries: (f.noPicture?.tries || 0) + 1, at: now().slice(0, 10), why, ...(final ? { final: true } : {}) }; }); };
    try {
      const direct = imageAddress(t.url);
      let r = await get(direct, direct !== t.url ? 'image' : 'page', direct !== t.url ? t.url : null), image = direct !== t.url ? direct : null;
      let text = null;
      if (r.status < 400 && !isScan(r.contentType, r.body)) {
        const html = r.body.toString('utf8'), at = scanPage(t.url, html);
        if (at && source(at) && ctx.access(at) === 'open') {
          // a viewer page: the scan is one step further
          if (!spend(source(at))) continue;
          r = await get(at, 'image', t.url); image = at;
        } else text = /html|xml/.test(r.contentType) || !r.contentType ? `${htmlToText(html, r.url)}\n${scriptDataText(html, r.url)}` : html;
      }
      if (r.status >= 400) miss(`HTTP ${r.status}`, [404, 410].includes(r.status));
      else if (/pdf/i.test(r.contentType) || r.body.subarray(0, 4).toString('latin1') === '%PDF') miss('a PDF', true);
      else if (text == null) {
        const meta = await sharp(r.body, { failOn: 'none' }).metadata().catch(() => null);
        if (!meta?.width) miss('no image');
        else {
          const ext = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' }[meta.format];
          const bytes = ext ? r.body : await sharp(r.body, { failOn: 'none' }).jpeg({ quality: 85 }).toBuffer();
          const [path, id] = t.for[0], file = `images/${path.slice('research/'.length, -5)}/${id}-scan.${ext || 'jpg'}`;
          files.push({ path: `research/${file}`, bytes });
          const im = { file, source: t.url, ...(image ? { image } : {}), width: meta.width, height: meta.height, fetched: now().slice(0, 10) };
          for (const [p, i] of t.for) change(p, i, give(im));
          out.scans += t.for.length;
        }
      } else if (t.scan) miss('no scan on the page');
      else {
        let any = false;
        for (const [path, id, pid, f] of t.for) {
          const person = tree.people[pid], ex = missingIn(text, f, person, tree).length ? null : excerptOf(text, f, person, tree);
          if (ex) { any = true; out.copies++; change(path, id, (x) => { const src = arr(x.sources).find((y) => y?.url === t.url); if (src) src.excerpt = ex; delete x.noPicture; }); }
          else { out.failed++; change(path, id, (x) => { x.noPicture = { tries: TRIES, at: now().slice(0, 10), why: 'the page shows something else', final: true }; }); }
        }
        odd.set(s.id, any ? 0 : (odd.get(s.id) || 0) + 1);
        if (odd.get(s.id) >= IN_A_ROW) hold(s, 'changed');
      }
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      if (/paused by the owner/.test(e.message)) { hold(s, 'paused'); break; }
      if (e.stop || e.blocked || e.restsUntil || S.getSource(db, s.id)?.state === 'blocked') hold(s, 'refused');
      else miss(e.message.slice(0, 200));
    }
    if (++since >= SAVE_EVERY) { save(); since = 0; }
  }
  save();
  const fresh = readDocs(vfs, groups), after = context(db, readDocs(vfs), vfs);
  for (const { doc } of fresh) for (const f of findingsOf(doc)) if (['link', 'scan', ...(pages ? ['page'] : [])].includes(pictureOf(f, after).state)) out.left++;
  return out;
}

// ---------- all of them, in the background ----------

const jobs = new WeakMap();   // db -> { done, total, startedAt, ended, result, error, stopped }

/** The run in this process, or the last one: { running, done, total, result, error }; null when there was none. */
export function pictureJob(db) {
  const j = jobs.get(db);
  return j ? { running: !j.ended, done: j.done, total: j.total, result: j.result, error: j.error } : null;
}
export function stopPictures(db) { const j = jobs.get(db); if (j) j.stopped = true; return j?.promise || null; }

/** Start it (a run that goes on already is left to it). Not while a round runs: that needs the archives. */
export function startPictures(db, { by, fetchImpl } = {}) {
  if (O.runningRound(db)) throw new ToolError('A round is running. Fetch the pictures when it is done.');
  if (policy(db).paused) throw new ToolError('Research is paused. Turn it on again first.');
  const had = jobs.get(db);
  if (had && !had.ended) return had.promise;
  const j = { done: 0, total: null, ended: false, stopped: false, result: null, error: null };
  jobs.set(db, j);
  db.audit(by, 'research.pictures.start', 'research', 'pictures');
  j.promise = fetchPictures(db, { by, fetchImpl, onProgress: (p) => Object.assign(j, p), stop: () => j.stopped || Boolean(O.runningRound(db)) })
    .then((r) => { j.result = r; S.logEvent(db, 'pictures', `Pictures of sources: ${r.linked} finding(s) got a scan that was kept already, ${r.scans} a scan fetched now, ${r.copies} a copy of the lines that were read; ${r.failed} not found, ${r.left} left.`); },
      (e) => { j.error = e.message; S.logEvent(db, 'pictures', `Fetching pictures of sources stopped: ${e.message}`); })
    .finally(() => { j.ended = true; });
  return j.promise;
}
