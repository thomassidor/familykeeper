// Every request a researcher makes goes through here. The rules are enforced in code, not in prompts:
//
// - forbidden domains, owner-only and login sources are never fetched
// - private and local network addresses are refused (no reaching the familykeeper server or the LAN)
// - a per-source rate limiter whose state is the source_requests table, so the limits hold across every
//   agent, task and process: minimum interval, requests per task, per round, per day
// - each request is logged with its time (the provenance record that findings are checked against)
// - a refusal (429, "too many requests", a CAPTCHA, a second 403 within an hour) blocks the source
//   (a task goes on with its other sources); so does a result that does not match its search, where a source pack says
//   how to tell (resultCheck: some archives answer fast searches with made-up results)
// - a redirect to another source counts as a request against that source too
// - pages that ask for a password are reported, never filled in
// - a page that builds itself with JavaScript can be rendered in a headless browser (renderForTask),
//   under the same rules; a researcher using a real browser (Claude in Chrome) claims each page first
//   (claimForBrowser), so the archive limits and the provenance record hold for it too

import dns from 'node:dns';
import { AsyncLocalStorage } from 'node:async_hooks';
import net from 'node:net';
import sharp from 'sharp';
import { siteHost, sourceForHost, signInQuestion, leftOut, upsertSource, setSourceState, addProposal, setProposalPayload, logEvent, DEFAULT_POLICY, KNOWN_SOURCES } from './store.mjs';
import { fold } from '../text.mjs';
import fs from 'node:fs';
import { policy, browserOpens, redirectsTo } from './policy.mjs';
import { newKey, publicOf, signPass, signKeep } from './pass.mjs';
import { offerPicture } from './shown-picture.mjs';
import { mediaStore } from '../media-store.mjs';

const USER_AGENT = 'familykeeper-research/0.1 (family history research; paced requests)';
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * An error whose message is meant for the agent (returned as the tool result). restsUntil: the archive is on
 * its pause after a round, so the same request can be made after that time.
 */
export class ToolError extends Error {
  constructor(message, { stop = false, restsUntil = null, blocked = false } = {}) { super(message); this.stop = stop; this.restsUntil = restsUntil; this.blocked = blocked; }
}

// A kept-alive connection the server has already closed: the request fails before any answer (ECONNRESET,
// "other side closed"). Servers close idle connections after a few seconds, and fetch can pick such a
// connection when the process was busy meanwhile. The request never got an answer, so it is sent once
// more, on a new connection; any other failure, a timeout included, is not repeated.
const STALE_SOCKET = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED']);
const staleSocket = (e) => e?.name !== 'TimeoutError' && e?.name !== 'AbortError' && STALE_SOCKET.has(e?.cause?.code);

/** fetchImpl(url, init()), sent once more if it failed on a connection the server had already closed. */
export async function fetchOnce(fetchImpl, url, init) {
  try { return await fetchImpl(url, init()); } catch (e) {
    if (!staleSocket(e)) throw e;
    return fetchImpl(url, init());
  }
}

// a page in place of the one asked for that tests whether a person is there ("Verifying Browser"): a browser may pass it by itself, which research must not
const BROWSER_CHECK = /(verifying|checking) (your |the )?browser|verify(ing)? (that )?you are (a )?human|making sure you('|’)re not a bot/i;
const REFUSAL_TEXT = /too many requests|rate[- ]limit(ed)?|unusual traffic|are you a robot|captcha|request (was )?blocked|access denied|zu viele anfragen|zbyt wiele|za dużo zapytań|for mange forespørgsler/i;
const PASSWORD = /<input[^>]+type\s*=\s*["']?password/i;
/** Does a page ask for a password? Not one with the closed box a document viewer has for locked documents (pdf.js: a dialog, or a field of its toolbar). */
export const asksPassword = (html) => PASSWORD.test(String(html).replace(/<dialog\b(?![^>]*\sopen\b)[^>]*>[\s\S]*?<\/dialog>/gi, ' ').replace(/<input\b[^>]*\btoolbarField\b[^>]*>/gi, ' '));

// ---------- addresses ----------

// Addresses that are not the public internet. A BlockList also matches IPv4-mapped IPv6 addresses in
// either spelling ("::ffff:127.0.0.1" and "::ffff:7f00:1", which is how URL writes them) against the
// IPv4 ranges.
const PRIVATE = (() => {
  const b = new net.BlockList();
  for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) b.addSubnet(a, n, 'ipv4');
  // unspecified, loopback and IPv4-compatible (::/96); NAT64 and 6to4, which carry an IPv4 address;
  // unique local, link-local and multicast
  for (const [a, n] of [['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) b.addSubnet(a, n, 'ipv6');
  return b;
})();

export function privateIp(ip) {
  const v = String(ip).replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = net.isIP(v);
  if (!family) return true;   // not an address at all: refuse rather than guess
  return PRIVATE.check(v, family === 4 ? 'ipv4' : 'ipv6');
}

// checkHost looks a name up before the request, and the request looks it up again: a site that answers differently the
// second time could lead it into the local network. So the second answer is checked too, for the requests made here.
const guarded = new AsyncLocalStorage();
const systemLookup = dns.lookup;
dns.lookup = function lookup(host, options, done) {
  if (!guarded.getStore()) return systemLookup.apply(this, arguments);
  const cb = typeof options === 'function' ? options : done, opts = typeof options === 'function' ? {} : options;
  return systemLookup.call(this, host, opts, (err, address, family) => {
    const all = err ? [] : Array.isArray(address) ? address.map((a) => a.address) : [address];
    if (all.some(privateIp)) return cb(Object.assign(new Error('Local network addresses cannot be fetched.'), { code: 'ELOCAL' }));
    return cb(err, address, family);
  });
};
Object.defineProperties(dns.lookup, Object.getOwnPropertyDescriptors(systemLookup));
/** A request whose address must be on the public internet, unless the settings allow others. */
const outside = (pol, run) => (pol.allowPrivateHosts ? run() : guarded.run(true, run));

/** An answer's bytes, read no further than `max`. */
async function readBody(res, max) {
  const tooBig = () => new ToolError(`The response is larger than ${max / 1048576} MB.`);
  if (Number(res.headers.get('content-length')) > max) { await res.body?.cancel().catch(() => {}); throw tooBig(); }
  const parts = [];
  let size = 0;
  for await (const c of res.body || []) { size += c.length; if (size > max) throw tooBig(); parts.push(c); }   // leaving the loop ends the download
  return Buffer.concat(parts);
}

async function checkHost(pol, url) {
  if (!/^https?:$/.test(url.protocol)) throw new ToolError(`Only http and https addresses can be fetched (${url.protocol}).`);
  if (url.username || url.password) throw new ToolError('Addresses with a user name or password are not allowed.');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const bare = host.replace(/^www\./, '');
  if (pol.forbiddenDomains.some((d) => bare === d || bare.endsWith(`.${d}`))) throw new ToolError(`${host} is off limits for research. Do not try to reach it another way.`);
  if (pol.allowPrivateHosts) return;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new ToolError('Local network addresses cannot be fetched.');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.promises.lookup(host, { all: true }).catch(() => { throw new ToolError(`Could not find the site ${host}.`); });
  if (addrs.some((a) => privateIp(a.address))) throw new ToolError('Local network addresses cannot be fetched.');
}

// ---------- sources ----------

/** The registered source for a URL; an unknown site is added with cautious limits. browser: the page is opened in the researcher's browser ('chrome' or 'own'). */
function resolveSource(db, url, taskId, { browser = null } = {}) {
  const host = siteHost(url.hostname);
  let s = sourceForHost(db, host);
  if (!s) {
    s = upsertSource(db, { id: host.replace(/[^a-z0-9]+/g, '-'), name: host, url: `${url.protocol}//${url.host}/`, domains: [host], state: 'new', policy: DEFAULT_POLICY,
      notes: 'Added automatically the first time a research task used it, with cautious limits. Review its rules.' });
    addProposal(db, { kind: 'source-review', title: `New source: ${host}`, payload: { source: s.id }, fromTask: taskId });
  }
  if (s.access === 'forbidden') throw new ToolError(`${s.name} is off limits for research. Do not try to reach it another way.`);
  if (taskId != null && leftOut(db, { task: taskId }).includes(s.id)) throw new ToolError(`${s.name} is left out of this round: open nothing there, in the browser either. If the question needs it, leave an open question that names it and what to look up.`);
  const pol = policy(db), kind = browser || browserOf(pol, taskId == null ? null : db.raw.prepare('SELECT browser FROM research_tasks WHERE id = ?').get(taskId));
  if (browser === 'own' && !browserOpens(pol, s, 'own')) throw new ToolError(`${s.name} needs a sign-in, and the owner has not signed in to it in the research browser. If it matters, leave an open question that names it and what to look up.`);
  if (!browser && (s.access === 'owner' || s.access === 'login')) {
    throw new ToolError(browserOpens(pol, s, kind)
      ? `${s.name} needs the owner's sign-in, so the fetch tools cannot read it. Open it in the browser instead: call browser_visit before each page.`
      : s.access === 'owner'
        ? `${s.name} is only searched by the owner, in their own browser. If it matters, leave an open question that names it and what to look up.`
        : `${s.name} needs a login, and research never logs in. If it matters, leave an open question that names it and what to look up.`);
  }
  if (s.state === 'blocked') {
    if (signInQuestion(db, s.id)) throw new ToolError(`${s.name} is signed out in the browser. The owner is asked to sign in again; use other sources, or finish and list what is left in open_questions.`);
    const until = s.blocked_until ? Date.parse(s.blocked_until) : Infinity;
    if (until > Date.now()) throw new ToolError(`${s.name} is blocked${s.blocked_until ? ` until ${s.blocked_until.slice(0, 16).replace('T', ' ')} UTC` : ''} after it refused requests. Use other sources, or finish.`);
    if (s.canary) throw new ToolError(`${s.name} was blocked and needs its test query before it is used again; the orchestrator runs it at the start of a round.`);
    setSourceState(db, s.id, 'ok', { note: 'block expired' });
  }
  return s;
}

const DAY = 864e5;

/**
 * Block a source after a refusal. Nothing reaches it until the block ends (checkSource refuses every request), but the
 * tasks go on: what they read elsewhere is still to be recorded, and their other sources still answer.
 * Six hours, or its rest after a round if that is longer. One that refuses again within a day of the end of its last
 * block is left alone twice as long as then, up to three days. The owner gets one item about it, however often it refuses.
 */
function blockSource(db, source, reason, { taskId = null, shown = '' } = {}) {
  const least = Math.max(6, (source.policy.cooldownSec || 0) / 3600);
  const row = db.raw.prepare("SELECT id, state, title, created_at, payload FROM proposals WHERE kind = 'source-review' AND json_extract(payload, '$.source') = ? AND json_extract(payload, '$.until') IS NOT NULL ORDER BY id DESC LIMIT 1").get(source.id);
  const last = row && JSON.parse(row.payload), ended = last ? Date.now() - Date.parse(last.until) : Infinity;
  const was = last?.hours || (last ? Math.max(least, Math.round((Date.parse(last.until) - Date.parse(row.created_at)) / 3600e3) || 0) : 0);
  // ended < 0: another request of the same time was refused a moment ago, which is the same refusal
  const hours = ended < 0 ? Math.max(least, was) : ended < DAY ? Math.max(least, Math.min(LONGEST_BLOCK, was * 2)) : least;
  const until = ended < 0 && Date.parse(last.until) > Date.now() + hours * 3600e3 ? last.until : new Date(Date.now() + hours * 3600e3).toISOString();
  setSourceState(db, source.id, 'blocked', { blockedUntil: until, note: reason });
  logEvent(db, 'source-blocked', `${source.name} refused requests (${reason}); blocked until ${until.slice(0, 16)} UTC.${shown ? ` Its answer showed: ${shown}` : ''}`, { taskId });
  const payload = { source: source.id, reason, until, hours, ...(shown ? { shown } : {}) };
  if (row?.state === 'open') setProposalPayload(db, row.id, payload);
  else addProposal(db, { kind: 'source-review', title: `${source.name} refused requests and is blocked`, payload, fromTask: taskId });
  return { until };
}
const LONGEST_BLOCK = 72;   // hours
/** What a researcher does when a source is blocked under them. */
export const AFTER_BLOCK = 'Do not retry it, or reach it another way. First record what you have found so far, then go on with the other sources; when the question needs this one, finish with it as an open question.';

// ---------- the rate limiter ----------

/** An ISO time as "2026-12-20 17:37 UTC". */
export const utc = (iso) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

/**
 * Requests in the last 24 hours, against a limit: all of research (the daily budget) or one source (its
 * daily cap). The window rolls, so requests free up one by one as they turn 24 hours old: freeAt(n) is
 * when at least n are free (null if they are free now, or never are).
 */
export function requestUse(db, { sourceId = null, limit, now = Date.now() }) {
  const since = new Date(now - DAY).toISOString();
  const rows = sourceId == null
    ? db.raw.prepare('SELECT at FROM source_requests WHERE at > ? ORDER BY at').all(since)
    : db.raw.prepare('SELECT at FROM source_requests WHERE source_id = ? AND at > ? ORDER BY at').all(sourceId, since);
  const used = rows.length, left = Math.max(0, limit - used);
  const freeAt = (n) => {
    if (left >= n) return null;
    const row = rows[used - limit + n - 1];   // when this one turns 24 hours old, n are free
    return row ? new Date(Date.parse(row.at) + DAY).toISOString() : null;
  };
  return { used, limit, left, freeAt };
}

/** How many requests of the daily budget come back in each clock hour from now until all are free: [{ at: the hour's end, n }]. */
export function requestsBack(db, { limit, now = Date.now() }) {
  const HOUR = 36e5;
  const rows = db.raw.prepare('SELECT at FROM source_requests WHERE at > ? ORDER BY at').all(new Date(now - DAY).toISOString())
    .slice(-limit);   // over a limit that was lowered, the oldest free nothing when they turn 24 hours old
  if (!rows.length) return [];
  const end = (iso) => Math.floor((Date.parse(iso) + DAY) / HOUR) * HOUR + HOUR;
  const out = [];
  for (let h = Math.floor(now / HOUR) * HOUR + HOUR; h <= end(rows.at(-1).at); h += HOUR) out.push({ at: new Date(h).toISOString(), n: 0 });
  for (const r of rows) out[(end(r.at) - Date.parse(out[0].at)) / HOUR].n++;
  return out;
}

/** Every request ever made: how many, and on which days (UTC). */
export function requestHistory(db) {
  const days = db.raw.prepare('SELECT substr(at, 1, 10) day, COUNT(*) requests FROM source_requests GROUP BY day ORDER BY day').all().map((d) => ({ ...d }));
  return { requests: days.reduce((n, d) => n + d.requests, 0), days };
}

/**
 * When a source's pause after a round ends for this task, or null. The pause runs from the source's last
 * request in an earlier round (or, for a task outside a round, by another task); requests outside a task
 * (a test query) do not start it, and a round's own requests do not hold it up.
 */
function restUntil(db, source, task) {
  const sec = source.policy.cooldownSec;
  if (!sec || !task) return null;
  const last = db.raw.prepare(`SELECT MAX(r.at) at FROM source_requests r JOIN research_tasks t ON t.id = r.task_id
    WHERE r.source_id = ? AND t.id != ? AND (? IS NULL OR t.round_id IS NULL OR t.round_id != ?)`).get(source.id, task.id, task.round_id, task.round_id).at;
  const until = last ? Date.parse(last) + sec * 1000 : 0;
  return until > Date.now() ? new Date(until).toISOString() : null;
}

const TRIES = 3;
/**
 * Until when a source that does not answer (its server is down) is left alone, or null. Its last requests all failed without
 * an answer, while another site did answer, so it is not our own connection. A site that answered in the last day gets an
 * hour, another a day, and one that was silent the day before too three days. Worked out from the requests each time: the
 * first answer ends it. A site whose pages the same task read in the browser is not down, only closed to our requests.
 */
export function silentUntil(db, source) {
  const FETCHED = "kind IN ('page', 'image', 'render') AND status IS NOT NULL";
  const rows = db.raw.prepare(`SELECT task_id, at, status FROM source_requests WHERE source_id = ? AND ${FETCHED} ORDER BY id DESC LIMIT 60`).all(source.id);
  const n = rows.findIndex((r) => r.status !== 0), failed = n < 0 ? rows : rows.slice(0, n);
  if (failed.length < TRIES) return null;
  const newest = Date.parse(failed[0].at), near = (r, ms) => new Date(Date.parse(r.at) + ms).toISOString();
  const answered = n >= 0 && newest - Date.parse(rows[n].at) < DAY;
  const until = newest + (answered ? 3600e3 : newest - Date.parse(failed.at(-1).at) > DAY / 2 ? 3 * DAY : DAY);
  if (until <= Date.now()) return null;
  if (!db.raw.prepare(`SELECT 1 FROM source_requests WHERE source_id != ? AND ${FETCHED} AND status > 0 AND at BETWEEN ? AND ? LIMIT 1`).get(source.id, near(failed[TRIES - 1], -600e3), near(failed[0], 600e3))) return null;
  if (failed[0].task_id != null && db.raw.prepare("SELECT COUNT(DISTINCT url) n FROM source_requests WHERE source_id = ? AND task_id = ? AND kind = 'browser'").get(source.id, failed[0].task_id).n > TRIES) return null;
  return new Date(until).toISOString();
}

/** Does this source rest after a round, for requests that belong to no task (or to `round`)? */
export const restsNow = (db, source, round = null) => Boolean(restUntil(db, source, { id: -1, round_id: round }));

function taskInfo(db, taskId) {
  if (taskId == null) return null;
  const t = db.raw.prepare('SELECT id, round_id, status, error, browser FROM research_tasks WHERE id = ?').get(taskId);
  if (!t) throw new ToolError(`There is no research task ${taskId}.`);
  if (t.status === 'stopped') throw new ToolError(`This task was stopped: ${t.error || 'by the orchestrator'}. Call finish_task now with what you found.`, { stop: true });
  if (t.status === 'done' || t.status === 'failed') throw new ToolError('This task is finished already.', { stop: true });
  return t;
}

// Who waits for a slot at each source, first come, first served. Without a line, whoever happened to look first when a slot
// came free took it, and with 30 seconds between two requests one task could be passed over until it gave up.
const lines = new WeakMap();

/** Wait for this source's next free slot and claim it. Returns the request row id. */
async function claimSlot(db, source, task, url, kind, pol) {
  const all = lines.get(db) || lines.set(db, new Map()).get(db), line = all.get(source.id) || all.set(source.id, []).get(source.id), me = {};
  line.push(me);
  try { return await claimInLine(db, source, task, url, kind, pol, line, me); } finally { line.splice(line.indexOf(me), 1); }
}
async function claimInLine(db, source, task, url, kind, pol, line, me) {
  const raw = db.raw;
  const p = source.policy;
  const silent = ['page', 'image', 'render'].includes(kind) && silentUntil(db, source);
  if (silent) throw new ToolError(`${source.name} does not answer: its last requests all failed. It is left alone until ${utc(silent)}. Use other sources, or finish and list what is left in openQuestions.`, { restsUntil: silent });
  // those before it each take a slot first
  const deadline = Date.now() + (pol.maxWaitSec + line.indexOf(me) * p.minIntervalSec) * 1000;
  for (;;) {
    if (line[0] !== me && Date.now() < deadline) { await sleep(Math.min(250, p.minIntervalSec * 250 + 5)); continue; }
    raw.exec('BEGIN IMMEDIATE');
    let wait = 0, id = null;
    try {
      const last = raw.prepare('SELECT MAX(at) at FROM source_requests WHERE source_id = ?').get(source.id).at;
      const daySource = requestUse(db, { sourceId: source.id, limit: p.dailyCap });
      const dayAll = requestUse(db, { limit: pol.budget.requestsPerDay });
      const until = (u) => (u.freeAt(1) ? ` until ${utc(u.freeAt(1))}` : '');
      // a scan can still be noted while a daily limit is used up, as during a pause (restsUntil, fetch_image)
      const note = kind === 'page' ? ' A scan whose address you know can still be noted with fetch_image.' : '';
      if (!daySource.left) throw new ToolError(`${source.name}: the daily limit of ${p.dailyCap} requests is used up${until(daySource)}. Finish with what you have, and list what is left in openQuestions.${note}`, { stop: true, restsUntil: daySource.freeAt(1) });
      if (!dayAll.left) throw new ToolError(`The research budget of ${pol.budget.requestsPerDay} requests a day is used up${until(dayAll)}. Finish with what you have, and list what is left in openQuestions.${note}`, { stop: true, restsUntil: dayAll.freeAt(1) });
      const rest = restUntil(db, source, task);
      if (rest) throw new ToolError(`${source.name} rests ${Math.round(p.cooldownSec / 60)} min after a round, until ${utc(rest)}. Use other sources, or finish and list what is left in openQuestions.`, { restsUntil: rest });
      if (task) {
        const mine = raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE task_id = ? AND source_id = ?').get(task.id, source.id).n;
        if (mine >= p.maxPerTask) throw new ToolError(`${source.name}: this task has used its ${p.maxPerTask} requests. Finish with what you have, and list what is left in openQuestions.`, { stop: true });
        if (task.round_id) {
          const round = raw.prepare('SELECT COUNT(*) n FROM source_requests r JOIN research_tasks t ON t.id = r.task_id WHERE t.round_id = ?').get(task.round_id).n;
          if (round >= pol.budget.requestsPerRound) throw new ToolError(`This round's ${pol.budget.requestsPerRound} requests are used up. Finish with what you have.`, { stop: true });
        }
      }
      wait = last ? Date.parse(last) + p.minIntervalSec * 1000 - Date.now() : 0;
      if (wait <= 0) {
        id = Number(raw.prepare('INSERT INTO source_requests (task_id, source_id, kind, url, at) VALUES (?, ?, ?, ?, ?)').run(task?.id ?? null, source.id, kind, url, now()).lastInsertRowid);
      }
      raw.exec('COMMIT');
    } catch (e) { raw.exec('ROLLBACK'); throw e; }
    if (id) return id;
    if (Date.now() + wait > deadline) throw new ToolError(`${source.name} allows one request every ${p.minIntervalSec} s and other tasks are using it. Try again in ${Math.ceil(wait / 1000)} s.`);
    await sleep(Math.min(wait + 25, 5000));
  }
}

/** The rules as they are now; throws when the owner has paused research. */
function policyNow(db) {
  const pol = policy(db);
  if (pol.paused) throw new ToolError('Research is paused by the owner. Call finish_task now with what you have.', { stop: true });
  return pol;
}
function webAddress(url) {
  try { return new URL(url); } catch { throw new ToolError(`Not a web address: ${url}`); }
}

/**
 * Fetch a URL for a task, through the rules. Returns { status, url, contentType, body (Buffer), source, loginRequired }.
 * Throws ToolError with a message for the agent.
 * forTask ({ id, round_id }): a request made for a task after it ended (a scan it noted, see savePendingScans
 * in review.mjs). It counts as the task's, so the archive's pause, the limits and the log hold as they did.
 */
export async function fetchForTask(db, { taskId = null, forTask = null, url, kind = 'page', fetchImpl = globalThis.fetch, maxBytes = 25 * 1048576, timeoutMs = 30_000, alias = null }) {
  const pol = policyNow(db);
  const u = webAddress(url);
  const task = forTask || taskInfo(db, taskId);
  await checkHost(pol, u);
  const source = resolveSource(db, u, task?.id ?? null);
  const reqId = await claimSlot(db, source, task, u.href, kind, pol);

  let res, buf, hops = 0, current = u;
  try {
    for (;;) {
      res = await outside(pol, () => fetchOnce(fetchImpl, current.href, () => ({ redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: kind === 'image' ? 'image/*,*/*;q=0.5' : 'text/html,application/xhtml+xml,*/*;q=0.8' }, signal: AbortSignal.timeout(timeoutMs) })));
      if (res.status >= 300 && res.status < 400 && res.headers.get('location') && hops++ < 5) {
        await res.body?.cancel().catch(() => {});
        current = new URL(res.headers.get('location'), current);
        await checkHost(pol, current);
        // a redirect to another source is a request to it: its rules and limits hold, and it is logged
        const s2 = resolveSource(db, current, task?.id ?? null);
        if (s2.id !== source.id) await claimSlot(db, s2, task, current.href, `${kind}-redirect`, pol);
        continue;
      }
      break;
    }
    buf = await readBody(res, maxBytes);
  } catch (e) {
    if (e instanceof ToolError) { if (res) db.raw.prepare('UPDATE source_requests SET status = ?, note = ? WHERE id = ?').run(res.status, String(e.message).slice(0, 200), reqId); throw e; }
    db.raw.prepare('UPDATE source_requests SET status = 0, note = ? WHERE id = ?').run(String(e.message).slice(0, 200), reqId);
    throw new ToolError(`Could not fetch ${u.href}: ${e.name === 'TimeoutError' ? `no answer within ${Math.round(timeoutMs / 1000)} s` : e.message}`);
  }
  const contentType = res.headers.get('content-type') || '';
  // the note keeps where a redirect led (→) and the address the agent gave, if it was rewritten (=)
  const note = [current.href !== u.href ? `→ ${current.href}` : null, alias && alias !== u.href ? `= ${alias}` : null].filter(Boolean).join(' ') || null;
  db.raw.prepare('UPDATE source_requests SET status = ?, bytes = ?, note = ? WHERE id = ?').run(res.status, buf.length, note, reqId);
  if (task && !forTask) db.raw.prepare('UPDATE research_tasks SET last_tool = ?, last_tool_at = ? WHERE id = ?').run(`${kind} ${u.href}`.slice(0, 300), now(), task.id);

  const text = /text|html|json|xml|javascript/.test(contentType) && buf.length < 400000 ? buf.toString('utf8') : '';
  const final = sourceForHost(db, current.hostname) || source;
  // a script or stylesheet names a CAPTCHA in its settings; only a page or data can say that it refuses
  checkRefusal(db, final, task, res.status, res.headers.get('retry-after'), /javascript|ecmascript|\/css/i.test(contentType) || (/\.(js|mjs|css)$/i.test(current.pathname) && !/html/i.test(contentType)) ? '' : text);
  checkResult(db, final, task, current, text);
  return { status: res.status, url: current.href, contentType, body: buf, source: final, loginRequired: asksPassword(text) };
}

// a cell with fields to fill in is the search form, not a result (some pages stand in one big cell, form and all)
const isForm = (cell) => /<(input|select|button|label|form)\b/i.test(cell);

/** Is this a web page without any result on it: no table cell or list item with words in it? */
export function noResults(text) {
  if (!/<(html|body|table|div|form)\b/i.test(text)) return false;   // data, not a page
  const body = String(text).replace(/<(script|style|textarea|select|nav|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  return ![...body.matchAll(/<(td|li)\b[^>]*>([\s\S]*?)(?=<\/?(?:td|li|tr|table|ul|ol)\b|$)/gi)].some((m) => !isForm(m[2]) && /[\p{L}\p{N}]/u.test(m[2].replace(/<a\b[\s\S]*?<\/a\s*>/gi, m[1].toLowerCase() === 'li' ? ' ' : '$&').replace(/<[^>]*>/g, ' ')));
}

/** The first words of an answer's results (of the whole page when it has none), to see later what it was. */
function firstResults(text) {
  const plain = (s) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const body = String(text).replace(/<(script|style|textarea|select|nav|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const cells = [...body.matchAll(/<(td|li)\b[^>]*>([\s\S]*?)(?=<\/?(?:td|li|tr|table|ul|ol)\b|$)/gi)].filter((m) => !isForm(m[2])).map((m) => plain(m[2])).filter(Boolean);
  return (cells.length ? cells.slice(0, 15).join(' | ') : plain(body)).slice(0, 240);
}

/** What a search's answer should show and does not ([] when it does, or there is no rule). */
export function resultMismatch(rc, url, text) {
  if (!rc?.params?.length || !text) return [];
  const u = url instanceof URL ? url : new URL(url);
  const wanted = rc.params.map((p) => u.searchParams.get(p)).filter((v) => v && v.trim());
  if (!wanted.length) return [];
  // what the answer shows, not the search it echoes (the form, links, scripts)
  const body = String(text).replace(/\\u([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/<(script|style|textarea|select)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<(input|title)\b[^>]*>/gi, ' ')
    .replace(/\s(href|action|src|value|data-[\w-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ' ');
  if (rc.unless) { try { if (new RegExp(rc.unless, 'i').test(body)) return []; } catch { /* a broken rule */ } }
  const page = ` ${fold(body)} `;
  return wanted.filter((v) => !page.includes(` ${fold(v)} `));
}

/**
 * A source pack may say how to tell a real search result from made-up data (resultCheck: { params:
 * [query parameters whose value a real result shows], unless: regex of a real "nothing found" answer }).
 * A result that does not show what was searched counts as a refusal, but only for a researcher, and only when
 * it has results: a page whose table is empty (its results come later, by JavaScript) shows nothing made up.
 * The check after a round (no task) never blocks a source for it: it opens addresses again that may have shown
 * their results only in a browser, so it is only told that the answer says nothing.
 */
function checkResult(db, source, task, url, text) {
  const missing = resultMismatch(KNOWN_SOURCES.find((k) => k.id === source.id)?.resultCheck, url, text);
  if (!missing.length) return;
  if (!task) throw Object.assign(new ToolError(`${source.name}: its answer does not show what was searched (${missing.join(', ')}), so it says nothing for or against a finding.`), { silent: true });
  if (noResults(text)) return;
  const reason = `its results do not show what was searched (${missing.join(', ')}): likely made-up data after too many searches`;
  const shown = firstResults(text), b = blockSource(db, source, reason, { taskId: task?.id, shown });
  throw new ToolError(`${source.name}: ${reason}. It showed "${shown}". Nothing from this answer may be used. The source is blocked until ${utc(b.until)}. ${AFTER_BLOCK}`, { blocked: true });
}

/** A refusal (429, 403, 503 with Retry-After, "too many requests", a CAPTCHA): block the source. */
function checkRefusal(db, source, task, status, retryAfter, text) {
  // what the page says, not what its scripts mention (a reCAPTCHA script on a normal page is no refusal)
  if (text) text = text.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const words = text ? text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ') : '';
  const said = text && ((!/<article|<main/i.test(text.slice(0, 5000)) && REFUSAL_TEXT.exec(text.slice(0, 20000))) || (words.length < 1500 && BROWSER_CHECK.exec(words)));
  // a plain 403 may be one page that is not public: the first in an hour refuses only that page
  if (status === 403 && !said) {
    const recent = db.raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE source_id = ? AND status = 403 AND at > ?').get(source.id, new Date(Date.now() - 3600e3).toISOString()).n;
    if (recent < 2) throw new ToolError(`${source.name} refused this page (HTTP 403). The source is not blocked, but a second refusal within an hour blocks it: do not retry this page, and go carefully with the rest.`);
  }
  const refused = status === 429 || status === 403 || (status === 503 && retryAfter) || said;
  if (!refused) return;
  const reason = status === 429 || status === 403 || status === 503 ? `HTTP ${status}` : `the page says “${said[0]}”`;
  const b = blockSource(db, source, reason, { taskId: task?.id });
  throw new ToolError(`${source.name} refused the request (${reason}). It is now blocked until ${utc(b.until)}. ${AFTER_BLOCK}`, { blocked: true });
}

// ---------- rendering pages that build themselves with JavaScript ----------

// A headless browser, started on first use and closed after two idle minutes. Optional: it needs the
// playwright-core package and an installed Chrome or Edge (or research.browserPath, or the
// FAMILYKEEPER_BROWSER environment variable, naming a Chromium-based browser's executable).
let rendererP = null, rendererIdle = null;

async function renderer(db) {
  if (rendererIdle) clearTimeout(rendererIdle);
  rendererIdle = setTimeout(() => { const b = rendererP; rendererP = null; b?.then((x) => x.close()).catch(() => {}); }, 120000);
  rendererIdle.unref?.();
  if (!rendererP) rendererP = launchRenderer(db).catch((e) => { rendererP = null; throw e; });
  return rendererP;
}

const inBrowser = (db) => (policy(db).browser ? 'Open the page in the browser instead (browser_visit first).' : 'Read the page with fetch_page instead.');
/** Whether a browser to render pages with seems to be on this machine: the one the setting names, or Chrome or Edge where they usually are. */
export function canRender(db, { exists = fs.existsSync, env = process.env } = {}) {
  const exe = db.setting('research.browserPath') || env.FAMILYKEEPER_BROWSER;
  if (exe) return exists(exe);
  const win = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [`${d}/Google/Chrome/Application/chrome.exe`, `${d}/Microsoft/Edge/Application/msedge.exe`]);
  return [...win, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/opt/google/chrome/chrome', '/opt/microsoft/msedge/msedge'].some((f) => exists(f));
}

async function launchRenderer(db) {
  let pw;
  try { pw = await import('playwright-core'); } catch {
    throw new ToolError('Rendering is not available here (the playwright-core package is not installed). Read the page with fetch_page: its text includes the data in its scripts, and format "source" gives the raw page.');
  }
  const exe = db.setting('research.browserPath') || process.env.FAMILYKEEPER_BROWSER || null;
  const tries = exe ? [{ executablePath: exe }] : [{ channel: 'chrome' }, { channel: 'msedge' }, {}];
  for (const t of tries) {
    try { return await (pw.chromium || pw.default.chromium).launch({ headless: true, ...t }); } catch { /* next */ }
  }
  throw new ToolError(`Rendering is not available here: no Chrome or Edge was found (the setting research.browserPath can name one). ${inBrowser(db)}`);
}

/** Close the headless browser (tests, shutdown). */
export async function closeRenderer() {
  if (rendererIdle) clearTimeout(rendererIdle);
  const b = rendererP; rendererP = null;
  if (b) await b.then((x) => x.close()).catch(() => {});
}

/**
 * Render a URL in the headless browser for a task, through the rules: the page is one paced request
 * against its source; what the page loads itself is checked (forbidden, owner-only and local addresses
 * are blocked) and its data calls are logged against their sources; images, media, fonts and styles are
 * not loaded. Returns { status, url, html (the rendered page), source, loginRequired }.
 */
export async function renderForTask(db, { taskId = null, url }) {
  const pol = policyNow(db);
  const u = webAddress(url);
  const task = taskInfo(db, taskId);
  await checkHost(pol, u);
  const source = resolveSource(db, u, taskId);
  const browser = await renderer(db);   // before the slot: no browser costs no request
  const reqId = await claimSlot(db, source, task, u.href, 'render', pol);

  const allowed = new Map();
  const hostAllowed = async (ru) => {
    if (!allowed.has(ru.host)) {
      allowed.set(ru.host, checkHost(pol, ru).then(() => {
        const s = sourceForHost(db, ru.hostname);
        return !s || s.access === 'open' || s.id === source.id;
      }, () => false));
    }
    return allowed.get(ru.host);
  };
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  let res = null, html = '', finalUrl = u.href;
  try {
    await ctx.route('**/*', async (route) => {
      const req = route.request();
      if (['image', 'media', 'font', 'stylesheet'].includes(req.resourceType())) return route.abort();
      let ru;
      try { ru = new URL(req.url()); } catch { return route.abort(); }
      if (ru.protocol === 'data:' || ru.protocol === 'blob:') return route.continue();
      if (!(await hostAllowed(ru))) return route.abort();
      if (['xhr', 'fetch'].includes(req.resourceType())) {
        // the page's data calls are requests like any other: paced, counted and capped; only to registered sources
        const s = sourceForHost(db, ru.hostname);
        if (!s) return route.abort();
        try {
          const id = await claimSlot(db, s, task, ru.href, 'render-data', pol);
          db.raw.prepare('UPDATE source_requests SET status = 200, note = ? WHERE id = ?').run(`while rendering ${u.href}`.slice(0, 300), id);
        } catch { return route.abort(); }
      }
      return route.continue();
    });
    const page = await ctx.newPage();
    res = await page.goto(u.href, { waitUntil: 'networkidle', timeout: 120000 }).catch((e) => { if (/timeout/i.test(e.message)) return null; throw e; });
    await page.waitForTimeout(300);
    html = await page.content();
    finalUrl = page.url();
  } catch (e) {
    db.raw.prepare('UPDATE source_requests SET status = 0, note = ? WHERE id = ?').run(String(e.message).split('\n')[0].slice(0, 200), reqId);
    throw new ToolError(`Could not render ${u.href}: ${String(e.message).split('\n')[0]}`);
  } finally {
    await ctx.close().catch(() => {});
  }
  const status = res?.status() ?? 200;
  db.raw.prepare('UPDATE source_requests SET status = ?, bytes = ?, note = ? WHERE id = ?').run(status, html.length, finalUrl !== u.href ? `→ ${finalUrl}` : null, reqId);
  if (task) db.raw.prepare('UPDATE research_tasks SET last_tool = ?, last_tool_at = ? WHERE id = ?').run(`render ${u.href}`.slice(0, 300), now(), task.id);
  checkRefusal(db, source, task, status, res?.headers()['retry-after'], html.slice(0, 400000));
  return { status, url: finalUrl, html, source, loginRequired: asksPassword(html) };
}

// ---------- pages opened in the researcher's own browser ----------

/** The browser a task's researcher has: 'chrome', 'own', or null (a task from before that was kept: what the settings say). */
const browserOf = (pol, task) => (task?.browser === 'none' ? null : task?.browser === 'own' ? (pol.ownBrowser ? 'own' : null) : pol.browser ? 'chrome' : null);
/** The browser this task may use: 'chrome' (the owner's), 'own' (the research browser) or null. */
export const browserFor = (db, taskId) => browserOf(policyNow(db), taskInfo(db, taskId));

const OWN_KEY = 'research.ownBrowserKey';
/** The public key that the research browser checks passes with; the pair is made the first time. */
export function ownBrowserKey(db) {
  let key = db.setting(OWN_KEY);
  if (!key) { key = newKey(); db.setSetting(OWN_KEY, key); }
  return publicOf(key);
}

/**
 * A researcher with a browser (Claude in Chrome, or the research browser) claims each page before opening it: the source's
 * limits hold (this waits for the next free slot), forbidden and local addresses are refused, and the
 * visit is logged, so findings may cite it. Sources that need the owner's sign-in are allowed here,
 * in a session the owner already has. Returns { source, pass }: pass, for the research browser, which opens nothing
 * without one (pass.mjs).
 */
export async function claimForBrowser(db, { taskId, url }) {
  const pol = policyNow(db);
  const u = webAddress(url);
  const task = taskInfo(db, taskId), browser = browserOf(pol, task);
  if (!browser) {
    throw new ToolError(task?.browser === 'none' && (pol.browser || pol.ownBrowser)
      ? 'This round has no browser. Use fetch_page, or leave an open question that names the site and what to look up.'
      : 'A browser is not part of research here (the setting research.browser is off). Use fetch_page; it can render pages that need JavaScript (render: true).');
  }
  await checkHost(pol, u);
  const source = resolveSource(db, u, taskId, { browser });
  const id = await claimSlot(db, source, task, u.href, 'browser', pol);
  db.raw.prepare('UPDATE source_requests SET status = 200, note = ? WHERE id = ?').run('opened in the browser', id);
  if (task) db.raw.prepare('UPDATE research_tasks SET last_tool = ?, last_tool_at = ? WHERE id = ?').run(`browser ${u.href}`.slice(0, 300), now(), task.id);
  if (browser !== 'own') return { source, pass: null };
  ownBrowserKey(db);
  return { source, pass: signPass(db.setting(OWN_KEY), { url: u.href, domains: redirectsTo(pol, source) }) };
}

/**
 * A pass to keep a picture of a page that a task has open in the research browser (shown-picture.mjs). site: this site's address,
 * where the browser sends it. Only of a page the task claimed, and not from a site that needs the owner's sign-in: what it
 * shows is for the owner alone.
 */
export function passToKeep(db, { taskId, url, site, ...picture }) {
  if (browserFor(db, taskId) !== 'own') throw new ToolError('from_browser is for rounds with the research browser. Without it, cite the page and give its text as quote.');
  if (!site) throw new ToolError('A picture from the browser can only be kept when the research goes through the site (research.remote). Cite the page and give its text as quote.');
  const u = webAddress(url), source = sourceForHost(db, u.hostname);
  if (!db.raw.prepare("SELECT 1 FROM source_requests WHERE task_id = ? AND kind = 'browser' AND url = ?").get(taskId, u.href)) throw new ToolError('This task has not opened that page in the browser. Give the address exactly as you gave it to browser_visit.');
  if (source && source.access !== 'open') throw new ToolError(`${source.name} shows this to the owner only, so no picture of it is kept from the browser. Cite the page and give its text as quote. A scan with an address of its own may still be fetched, if the brief allows it.`);
  ownBrowserKey(db);
  return signKeep(db.setting(OWN_KEY), { page: u.href, to: site + offerPicture(db, { ...picture, task: taskId, url: u.href }) });
}

/** The researcher saw a refusal in the browser (a CAPTCHA, "too many requests", a block page). */
export function reportRefusal(db, { taskId, url, what }) {
  const u = webAddress(url);
  const source = sourceForHost(db, u.hostname);
  if (!source) throw new ToolError(`${u.hostname} is not a registered source; nothing to block. Stop using it.`);
  const b = blockSource(db, source, `seen in the browser: ${String(what || 'a refusal').slice(0, 150)}`, { taskId });
  return { source, until: b.until };
}

/**
 * The researcher saw that a site which needs the owner's sign-in is signed out. It is left alone, without an end, and the
 * owner gets one question about it; "done" there opens it again (orchestrator.mjs decide). Returns { source, asked }.
 */
export function reportSignedOut(db, { taskId, url }) {
  const u = webAddress(url), source = sourceForHost(db, u.hostname);
  if (!source) throw new ToolError(`${u.hostname} is not a registered source. Stop using it.`);
  const waiting = signInQuestion(db, source.id);
  if (waiting) return { source, asked: waiting };
  const task = taskInfo(db, taskId), site = source.url || u.origin;
  setSourceState(db, source.id, 'blocked', { note: 'signed out in the browser' });
  logEvent(db, 'source-signed-out', `${source.name} is signed out in the browser; it waits until the owner has signed in.`, { taskId });
  const own = browserOf(policy(db), task) === 'own';
  const asked = addProposal(db, { kind: 'question', title: `Can you sign in to ${source.name} again?`, fromTask: taskId, payload: {
    question: `Can you sign in to ${source.name} again? The research reads it in ${own ? 'the research browser' : 'your Chrome'}, and it is signed out there.`, only: 'pays',
    why: 'What needs this site waits until then.',
    steps: own
      ? ['Ask Claude, in a session that has the research browser, to open its sign-in page', `Open the address it gives, write the code from the log of the browser's container, and sign in to ${site} there`, 'Press Done, and answer here that you have signed in.']
      : [`Open Chrome on the computer the research runs on, and go to ${site}`, 'Sign in as you usually do. You can close the page afterwards.', 'Answer here that you have signed in.'],
    signIn: source.id, ...(task ? { lead: task.lead_id, group: task.group_id } : {}) } });
  return { source, asked };
}

// ---------- image addresses ----------

/**
 * The direct image address for a URL: source packs may give rules ("images": [{ "match": regex, "url":
 * template with $1… }]) that turn a viewer address into the address of its image. Returns the URL itself
 * when no rule matches.
 */
export function imageAddress(url) {
  for (const s of KNOWN_SOURCES) for (const r of s.images || []) {
    try {
      const m = String(url).match(new RegExp(r.match));
      if (m) return r.url.replace(/\$(\d)/g, (x, n) => m[Number(n)] ?? '');
    } catch { /* a broken rule */ }
  }
  return url;
}

/**
 * Is this address a viewer page that shows one scan, by a source pack's rule ("scanPages": [{ "match": regex of the page's
 * address, "link": regex of the scan's address in it }])? With the page's html: the address of its scan, or null.
 */
export function scanPage(url, html = null) {
  for (const s of KNOWN_SOURCES) for (const r of s.scanPages || []) {
    try {
      if (!new RegExp(r.match).test(url)) continue;
      if (html == null) return true;
      const at = String(html).replace(/&amp;/g, '&').match(new RegExp(r.link))?.[0];
      if (at) return new URL(at, url).href;
    } catch { /* a broken rule */ }
  }
  return html == null ? false : null;
}

// ---------- pages as text ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', oacute: 'ó', aacute: 'á', eacute: 'é', aring: 'å', aelig: 'æ', oslash: 'ø', Aring: 'Å', AElig: 'Æ', Oslash: 'Ø', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m));

/** Readable text of an HTML page: headings, paragraphs, tables as rows, links and images with absolute URLs. */
export function htmlToText(html, base) {
  const abs = (h) => { try { return new URL(decode(h), base).href; } catch { return h; } };
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|head|template)[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*>/gi, (m) => { const src = m.match(/\ssrc\s*=\s*["']([^"']+)/i)?.[1]; const alt = m.match(/\salt\s*=\s*["']([^"']*)/i)?.[1] || 'image'; return src ? ` ![${decode(alt)}](${abs(src)}) ` : ''; })
    .replace(/<a\b[^>]*\shref\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, t) => { const txt = t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); return /^(javascript|mailto):/i.test(href) ? txt : ` [${txt || 'link'}](${abs(href)}) `; })
    .replace(/<(h[1-6])[^>]*>/gi, (m, h) => `\n\n${'#'.repeat(Number(h[1]))} `)
    .replace(/<\/(h[1-6]|p|div|section|article|header|footer|li|tr|table|ul|ol|dl|dd|dt|blockquote|pre|form|fieldset)>/gi, '\n')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, '');
  s = decode(s).replace(/[ \t\f\v ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

// ---------- data in a page's scripts ----------

// Many archive pages carry their lists as data in a <script> (a parish list, the images of a volume),
// and fill their menus from it with JavaScript. htmlToText drops scripts, so this shows that data,
// and the addresses the scripts use, which are often the site's own data API.

const ASSET = /\.(m?js|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map)(\?|$)/i;
const TRACKER = /googletagmanager|google-analytics|gtag\(|dataLayer\.push|fbq\(|_paq\.push|hotjar|getDefaultLogger/i;

/** Where the bracketed literal starting at s[i] ('[' or '{') ends (exclusive), skipping strings and comments; -1 if it does not close. */
function literalEnd(s, i) {
  const stack = [];
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '"' || c === "'" || c === '`') {
      for (j++; j < s.length && s[j] !== c; j++) if (s[j] === '\\') j++;
      continue;
    }
    if (c === '/' && s[j + 1] === '/') { j = s.indexOf('\n', j); if (j < 0) return -1; continue; }
    if (c === '/' && s[j + 1] === '*') { j = s.indexOf('*/', j + 2); if (j < 0) return -1; j++; continue; }
    if (c === '[' || c === '{') stack.push(c === '[' ? ']' : '}');
    else if (c === ']' || c === '}') { if (stack.pop() !== c) return -1; if (!stack.length) return j + 1; }
  }
  return -1;
}

/**
 * The data in a page's inline scripts: JSON blocks (JSON-LD, __NEXT_DATA__, …) and array or object
 * literals assigned to a name (var data = [...]), and the addresses the scripts mention.
 * Returns { blocks: [{ name, text }], urls: [absolute URL] }.
 */
export function scriptData(html, base) {
  const blocks = [], urls = new Set();
  for (const m of String(html).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const [, attrs, body] = m;
    if (/\ssrc\s*=/i.test(attrs) || !body.trim()) continue;
    const type = attrs.match(/\stype\s*=\s*["']?([^"'\s>]+)/i)?.[1]?.toLowerCase() || '';
    const id = attrs.match(/\sid\s*=\s*["']?([^"'\s>]+)/i)?.[1];
    if (/json/.test(type)) { blocks.push({ name: id || type, text: body.trim() }); continue; }
    if (type && !/javascript|ecmascript|module/.test(type)) continue;
    if (TRACKER.test(body) && body.length < 4000) continue;
    let covered = 0;
    for (const a of body.matchAll(/(?:^|[;\s{(,])(?:(?:var|let|const)\s+)?([A-Za-z_$][\w$.]*)\s*=\s*(?=[[{])/g)) {
      const start = a.index + a[0].length;
      if (start < covered) continue;
      const end = literalEnd(body, start);
      if (end < 0 || end - start < 40) continue;
      blocks.push({ name: a[1], text: body.slice(start, end) });
      covered = end;
    }
    for (const x of body.matchAll(/["'`]((?:https?:)?\/\/[^"'`\s<>]+|\/[\w~%.-]+(?:\/[\w~%.{}-]*)+(?:\?[^"'`\s<>]*)?)["'`]/g)) {
      if (ASSET.test(x[1])) continue;
      try { urls.add(new URL(x[1], base).href); } catch { /* not an address */ }
    }
  }
  return { blocks, urls: [...urls].slice(0, 100) };
}

/** The script data as text, to append to a page's text ('' if there is none). */
export function scriptDataText(html, base, { maxBlock = 600000, maxAll = 1500000 } = {}) {
  const { blocks, urls } = scriptData(html, base);
  if (!blocks.length && !urls.length) return '';
  const out = [];
  let size = 0;
  if (blocks.length) out.push('', "## Data in the page's scripts", '');
  for (const b of blocks) {
    if (size >= maxAll) { out.push(`[… more script data left out]`); break; }
    const t = b.text.length > maxBlock ? `${b.text.slice(0, maxBlock)}\n[… ${b.text.length - maxBlock} more characters of ${b.name}]` : b.text;
    out.push(`### ${b.name}`, '', t.replace(/\r\n?/g, '\n'), '');
    size += t.length;
  }
  if (urls.length) out.push('', "## Addresses in the page's scripts", '', ...urls.map((u) => `- ${u}`));
  return out.join('\n');
}

export const titleOf = (html) => decode((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim());

// ---------- images ----------

/** Cut a part out of an image: crop is { left, top, width, height } as fractions (0–1). Returns a JPEG. */
export async function cropImage(buf, crop) {
  const meta = await sharp(buf, { failOn: 'none' }).metadata();
  const left = Math.max(0, Math.round(crop.left * meta.width)), top = Math.max(0, Math.round(crop.top * meta.height));
  const width = Math.min(meta.width - left, Math.round(crop.width * meta.width)), height = Math.min(meta.height - top, Math.round(crop.height * meta.height));
  if (!(width >= 10 && height >= 10)) throw new ToolError('The crop is too small: give left, top, width and height as fractions (0–1) of the image.');
  return sharp(buf, { failOn: 'none' }).extract({ left, top, width, height }).jpeg({ quality: 90 }).toBuffer();
}

/** The whole page a crop is cut from, as a copy to keep beside it: at most 3000 px on the long side, so its small writing can still be read. */
export async function storeWholePage(db, buf) {
  const { data, info } = await sharp(buf, { failOn: 'none' }).resize({ width: 3000, height: 3000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true });
  return { sha: mediaStore(db).put(data), width: info.width, height: info.height };
}

/** Store image bytes as a blob (kept while a staging row refers to it). Returns { sha, width, height, format, bytes }. */
export async function storeImage(db, buf, crop = null) {
  let img = sharp(buf, { failOn: 'none' });
  const meta = await img.metadata().catch(() => null);
  if (!meta?.width) throw new ToolError('That address did not return an image.');
  let out = buf;
  if (crop) {
    out = await cropImage(buf, crop);
    img = sharp(out);
  }
  const m = crop ? await img.metadata() : meta;
  const sha = mediaStore(db).put(out);
  return { sha, width: m.width, height: m.height, format: crop ? 'jpeg' : m.format, bytes: out.length, of: { width: meta.width, height: meta.height } };
}

const ENTITY = { acute: '\u0301', grave: '\u0300', uml: '\u0308', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', caron: '\u030c', ring: '\u030a' };
const LETTER = { oslash: 'ø', Oslash: 'Ø', aelig: 'æ', AElig: 'Æ', szlig: 'ß', lstrok: 'ł', Lstrok: 'Ł', eth: 'ð', thorn: 'þ' };
const char = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
/** A page's text with letters written as entities or \\u escapes as the letters they are. */
export const unescaped = (text) => String(text).replace(/\\u([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => char(parseInt(h, 16))).replace(/&#(\d{1,7});/g, (m, n) => char(Number(n)))
  .replace(/&([a-z])(acute|grave|uml|circ|tilde|cedil|caron|ring);/gi, (m, l, k) => (l + ENTITY[k.toLowerCase()]).normalize('NFC')).replace(/&([a-z]+);/gi, (m, n) => LETTER[n] || m);

/** Run a source's test query (canary). Returns { ok, detail }. */
export async function runCanary(db, source, { fetchImpl = globalThis.fetch } = {}) {
  const c = source.canary;
  if (!c?.url) return { ok: false, detail: 'no test query set' };
  // the canary bypasses the blocked state but not the rate limiter
  const pol = policy(db);
  const u = new URL(c.url);
  await checkHost(pol, u);
  const id = await claimSlot(db, source, null, u.href, 'canary', pol);
  let ok = false, detail = '';
  try {
    let res;
    for (let at = u, hops = 0; ;) {
      res = await outside(pol, () => fetchOnce(fetchImpl, at.href, () => ({ redirect: 'manual', headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30000) })));
      if (!(res.status >= 300 && res.status < 400 && res.headers.get('location') && hops++ < 5)) break;
      await res.body?.cancel().catch(() => {});
      at = new URL(res.headers.get('location'), at);
      await checkHost(pol, at);
    }
    const text = (await readBody(res, 25 * 1048576)).toString('utf8');
    db.raw.prepare('UPDATE source_requests SET status = ?, bytes = ? WHERE id = ?').run(res.status, text.length, id);
    const shown = unescaped(text);   // names with accents may be written as entities or \\u escapes
    const must = (c.mustMatch || []).map((r) => new RegExp(r, 'i'));
    const not = (c.mustNotMatch || []).map((r) => new RegExp(r, 'i'));
    const missing = must.filter((r) => !r.test(text) && !r.test(shown)).map(String);
    const bad = not.filter((r) => r.test(text) || r.test(shown)).map(String);
    ok = res.ok && !missing.length && !bad.length && !REFUSAL_TEXT.test(text.slice(0, 20000));
    detail = ok ? 'test query passed' : `test query failed: HTTP ${res.status}${missing.length ? `, missing ${missing.join(' ')}` : ''}${bad.length ? `, found ${bad.join(' ')}` : ''}`;
  } catch (e) { detail = `test query failed: ${e.message}`; }
  db.raw.prepare('INSERT INTO source_checks (source_id, at, ok, detail) VALUES (?, ?, ?, ?)').run(source.id, now(), ok ? 1 : 0, detail);
  if (ok) setSourceState(db, source.id, 'ok');
  else if (source.state !== 'blocked') blockSource(db, source, detail);
  // still refusing, or still making things up: ask again in a day, not at every round
  else setSourceState(db, source.id, 'blocked', { blockedUntil: new Date(Date.now() + 864e5).toISOString() });
  return { ok, detail };
}
