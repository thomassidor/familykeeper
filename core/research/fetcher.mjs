// Every request a researcher makes goes through here. The rules are enforced in code, not in prompts:
//
// - forbidden domains, owner-only and login sources are never fetched
// - private and local network addresses are refused (no reaching the familykeeper server or the LAN)
// - a per-source rate limiter whose state is the source_requests table, so the limits hold across every
//   agent, task and process: minimum interval, requests per task, per round, per day
// - each request is logged with its time (the provenance record that findings are checked against)
// - a refusal (429, 403, "too many requests", a CAPTCHA) blocks the source and stops every task using it
// - pages that ask for a password are reported, never filled in

import dns from 'node:dns';
import net from 'node:net';
import sharp from 'sharp';
import { sourceForHost, upsertSource, setSourceState, addProposal, logEvent, DEFAULT_POLICY } from './store.mjs';
import { policy } from './policy.mjs';
import { mediaStore } from '../media-store.mjs';

export const USER_AGENT = 'familykeeper-research/0.1 (family history research; paced requests)';
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An error whose message is meant for the agent (returned as the tool result). */
export class ToolError extends Error {
  constructor(message, { stop = false } = {}) { super(message); this.stop = stop; }
}

const REFUSAL_TEXT = /too many requests|rate[- ]limit(ed)?|unusual traffic|are you a robot|captcha|request (was )?blocked|access denied|zu viele anfragen|zbyt wiele|za dużo zapytań|for mange forespørgsler/i;
const PASSWORD = /<input[^>]+type\s*=\s*["']?password/i;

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

function resolveSource(db, url, taskId) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let s = sourceForHost(db, host);
  if (!s) {
    s = upsertSource(db, { id: host.replace(/[^a-z0-9]+/g, '-'), name: host, url: `${url.protocol}//${url.host}/`, domains: [host], state: 'new', policy: DEFAULT_POLICY,
      notes: 'Added automatically the first time a research task used it, with cautious limits. Review its rules.' });
    addProposal(db, { kind: 'source-review', title: `New source: ${host}`, payload: { source: s.id }, fromTask: taskId });
  }
  if (s.access === 'forbidden') throw new ToolError(`${s.name} is off limits for research. Do not try to reach it another way.`);
  if (s.access === 'owner') throw new ToolError(`${s.name} is only searched by the owner, in their own browser. If it matters, say so with ask_owner (what to look up and why).`);
  if (s.access === 'login') throw new ToolError(`${s.name} needs a login, and research never logs in. If it matters, say so with ask_owner.`);
  if (s.state === 'blocked') {
    const until = s.blocked_until ? Date.parse(s.blocked_until) : Infinity;
    if (until > Date.now()) throw new ToolError(`${s.name} is blocked${s.blocked_until ? ` until ${s.blocked_until.slice(0, 16).replace('T', ' ')} UTC` : ''} after it refused requests. Use other sources, or finish.`);
    if (s.canary) throw new ToolError(`${s.name} was blocked and needs its test query before it is used again; the orchestrator runs it at the start of a round.`);
    setSourceState(db, s.id, 'ok', { note: 'block expired' });
  }
  return s;
}

/** Block a source after a refusal and stop every running task that used it or needs it. */
export function blockSource(db, source, reason, { taskId = null } = {}) {
  const hours = Math.max(6, (source.policy.cooldownSec || 0) / 3600);
  const until = new Date(Date.now() + hours * 3600e3).toISOString();
  setSourceState(db, source.id, 'blocked', { blockedUntil: until, note: reason });
  const raw = db.raw;
  const tasks = raw.prepare(`SELECT DISTINCT t.id FROM research_tasks t WHERE t.status IN ('ready', 'running') AND (
      t.id IN (SELECT task_id FROM source_requests WHERE source_id = ?) OR t.lead_id IN (SELECT lead_id FROM lead_sources WHERE source_id = ?))`).all(source.id, source.id);
  for (const t of tasks) raw.prepare("UPDATE research_tasks SET status = 'stopped', error = ?, ended_at = ? WHERE id = ?").run(`${source.name} refused requests: ${reason}`, now(), t.id);
  logEvent(db, 'source-blocked', `${source.name} refused requests (${reason}); blocked until ${until.slice(0, 16)} UTC; ${tasks.length} task(s) stopped.`, { taskId });
  addProposal(db, { kind: 'source-review', title: `${source.name} refused requests and is blocked`, payload: { source: source.id, reason, until }, fromTask: taskId });
  return { until, stopped: tasks.map((t) => t.id) };
}

// ---------- the rate limiter ----------

function taskInfo(db, taskId) {
  if (taskId == null) return null;
  const t = db.raw.prepare('SELECT id, round_id, status, error FROM research_tasks WHERE id = ?').get(taskId);
  if (!t) throw new ToolError(`There is no research task ${taskId}.`);
  if (t.status === 'stopped') throw new ToolError(`This task was stopped: ${t.error || 'by the orchestrator'}. Call finish_task now with what you found.`, { stop: true });
  if (t.status === 'done' || t.status === 'failed') throw new ToolError('This task is finished already.', { stop: true });
  return t;
}

/** Wait for this source's next free slot and claim it. Returns the request row id. */
async function claimSlot(db, source, task, url, kind, pol) {
  const raw = db.raw;
  const p = source.policy;
  const deadline = Date.now() + pol.maxWaitSec * 1000;
  for (;;) {
    raw.exec('BEGIN IMMEDIATE');
    let wait = 0, id = null;
    try {
      const last = raw.prepare('SELECT MAX(at) at FROM source_requests WHERE source_id = ?').get(source.id).at;
      const dayAgo = new Date(Date.now() - 864e5).toISOString();
      const daySource = raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE source_id = ? AND at > ?').get(source.id, dayAgo).n;
      const dayAll = raw.prepare('SELECT COUNT(*) n FROM source_requests WHERE at > ?').get(dayAgo).n;
      if (daySource >= p.dailyCap) throw new ToolError(`${source.name}: the daily limit of ${p.dailyCap} requests is used up. Finish with what you have.`, { stop: true });
      if (dayAll >= pol.budget.requestsPerDay) throw new ToolError(`The research budget of ${pol.budget.requestsPerDay} requests a day is used up. Finish with what you have.`, { stop: true });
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

/**
 * Fetch a URL for a task, through the rules. Returns { status, url, contentType, body (Buffer), source, loginRequired }.
 * Throws ToolError with a message for the agent.
 */
export async function fetchForTask(db, { taskId = null, url, kind = 'page', fetchImpl = globalThis.fetch, maxBytes = 25 * 1048576 }) {
  const pol = policy(db);
  if (pol.paused) throw new ToolError('Research is paused by the owner. Call finish_task now with what you have.', { stop: true });
  let u;
  try { u = new URL(url); } catch { throw new ToolError(`Not a web address: ${url}`); }
  const task = taskInfo(db, taskId);
  await checkHost(pol, u);
  const source = resolveSource(db, u, taskId);
  const reqId = await claimSlot(db, source, task, u.href, kind, pol);

  let res, hops = 0, current = u;
  try {
    for (;;) {
      res = await fetchImpl(current.href, { redirect: 'manual', headers: { 'User-Agent': USER_AGENT, Accept: kind === 'image' ? 'image/*,*/*;q=0.5' : 'text/html,application/xhtml+xml,*/*;q=0.8' }, signal: AbortSignal.timeout(30000) });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location') && hops++ < 5) {
        current = new URL(res.headers.get('location'), current);
        await checkHost(pol, current);
        const s2 = sourceForHost(db, current.hostname);
        if (s2 && s2.id !== source.id && s2.access !== 'open') resolveSource(db, current, taskId);
        continue;
      }
      break;
    }
  } catch (e) {
    if (e instanceof ToolError) throw e;
    db.raw.prepare('UPDATE source_requests SET status = 0, note = ? WHERE id = ?').run(String(e.message).slice(0, 200), reqId);
    throw new ToolError(`Could not fetch ${u.href}: ${e.name === 'TimeoutError' ? 'no answer within 30 s' : e.message}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new ToolError(`The response is larger than ${maxBytes / 1048576} MB.`);
  const contentType = res.headers.get('content-type') || '';
  db.raw.prepare('UPDATE source_requests SET status = ?, bytes = ?, note = ? WHERE id = ?').run(res.status, buf.length, current.href !== u.href ? `→ ${current.href}` : null, reqId);
  if (task) db.raw.prepare('UPDATE research_tasks SET last_tool = ?, last_tool_at = ? WHERE id = ?').run(`${kind} ${u.href}`.slice(0, 300), now(), task.id);

  // a refusal: block the source, stop the tasks using it
  const text = /text|html|json|xml/.test(contentType) && buf.length < 400000 ? buf.toString('utf8') : '';
  const refused = res.status === 429 || res.status === 403 || (res.status === 503 && res.headers.get('retry-after')) || (text && REFUSAL_TEXT.test(text.slice(0, 20000)) && !/<article|<main/i.test(text.slice(0, 5000)));
  if (refused) {
    const reason = res.status === 429 || res.status === 403 || res.status === 503 ? `HTTP ${res.status}` : 'the page says too many requests or asks for a CAPTCHA';
    const b = blockSource(db, source, reason, { taskId: task?.id });
    throw new ToolError(`${source.name} refused the request (${reason}). It is now blocked until ${b.until.slice(0, 16).replace('T', ' ')} UTC and this task is stopped. Do not retry or work around it. Call finish_task now with what you found.`, { stop: true });
  }
  return { status: res.status, url: current.href, contentType, body: buf, source, loginRequired: PASSWORD.test(text) };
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

export const titleOf = (html) => decode((String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim());

// ---------- images ----------

/** Store image bytes as a blob (kept while a staging row refers to it). Returns { sha, width, height, format, bytes }. */
export async function storeImage(db, buf, crop = null) {
  let img = sharp(buf, { failOn: 'none' });
  const meta = await img.metadata().catch(() => null);
  if (!meta?.width) throw new ToolError('That address did not return an image.');
  let out = buf;
  if (crop) {
    const left = Math.max(0, Math.round(crop.left * meta.width)), top = Math.max(0, Math.round(crop.top * meta.height));
    const width = Math.min(meta.width - left, Math.round(crop.width * meta.width)), height = Math.min(meta.height - top, Math.round(crop.height * meta.height));
    if (width < 10 || height < 10) throw new ToolError('The crop is too small: give left, top, width and height as fractions (0–1) of the image.');
    out = await sharp(buf, { failOn: 'none' }).extract({ left, top, width, height }).jpeg({ quality: 90 }).toBuffer();
    img = sharp(out);
  }
  const m = crop ? await img.metadata() : meta;
  const sha = mediaStore(db).put(out);
  return { sha, width: m.width, height: m.height, format: crop ? 'jpeg' : m.format, bytes: out.length };
}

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
    const res = await fetchImpl(u.href, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30000) });
    const text = await res.text();
    db.raw.prepare('UPDATE source_requests SET status = ?, bytes = ? WHERE id = ?').run(res.status, text.length, id);
    const must = (c.mustMatch || []).map((r) => new RegExp(r, 'i'));
    const not = (c.mustNotMatch || []).map((r) => new RegExp(r, 'i'));
    const missing = must.filter((r) => !r.test(text)).map(String);
    const bad = not.filter((r) => r.test(text)).map(String);
    ok = res.ok && !missing.length && !bad.length && !REFUSAL_TEXT.test(text.slice(0, 20000));
    detail = ok ? 'test query passed' : `test query failed: HTTP ${res.status}${missing.length ? `, missing ${missing.join(' ')}` : ''}${bad.length ? `, found ${bad.join(' ')}` : ''}`;
  } catch (e) { detail = `test query failed: ${e.message}`; }
  db.raw.prepare('INSERT INTO source_checks (source_id, at, ok, detail) VALUES (?, ?, ?, ?)').run(source.id, now(), ok ? 1 : 0, detail);
  if (ok) setSourceState(db, source.id, 'ok');
  else if (source.state !== 'blocked') blockSource(db, source, detail);
  return { ok, detail };
}
