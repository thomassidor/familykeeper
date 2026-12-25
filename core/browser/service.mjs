// `familykeeper browser`: the research browser as a service, on a computer that is always on (docs/research.md, "A browser
// of its own"). It speaks MCP on one port, for the Claude Code session that runs the rounds there, and opens the
// sign-in page (screen.mjs) on another while the owner signs in. It has no database and no access to the family's site:
// it opens the pages that the site's browser_visit signed a pass for, and nothing else.
//
//   FAMILYKEEPER_BROWSER_KEY     the site's public key for passes (research_status says it)
//   FAMILYKEEPER_BROWSER_TOKEN   the SHA-256 (hex) of the token that the session sends; `familykeeper browser token` makes both
//   FAMILYKEEPER_BROWSER_DIR     where the profile is kept (default ./research-browser)
//   FAMILYKEEPER_BROWSER         a Chrome or Chromium to use (default: Playwright's)
//   FAMILYKEEPER_BROWSER_PAGE    the sign-in page's address, for the answer that names it (https://192.168.1.10:4450)

import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { createMcp } from 'keeperkit/mcp';
import { passChecker } from './pass.mjs';
import { ResearchBrowser } from './chrome.mjs';
import { openScreen } from './screen.mjs';

const INSTRUCTIONS = 'The research browser of a familykeeper site: a Chrome of its own, where the owner is signed in to archives. '
  + 'It opens only pages that the familykeeper tool browser_visit gave a pass for. A round uses it when start_round is called with browser: "own"; its agents (familykeeper-researcher-own-browser) then have these tools. '
  + 'sign_in_page and forget_sign_ins are for the owner: call them only when the owner asks, and never look at, or ask for, a password.';

export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
/** A new token for the session, and its hash for the service. */
export const newToken = () => { const token = crypto.randomBytes(24).toString('base64url'); return { token, hash: hashToken(token) }; };

const REF = { type: 'string', description: 'What the page\'s text shows in [ref=…], such as e12.' };
const TAB = { type: 'integer', description: 'The number of the tab, from open.' };
const PASS = { type: 'string', description: 'The pass that browser_visit returned, unchanged.' };
const tool = (name, description, properties, required, run, annotations) => ({ name, description, inputSchema: { type: 'object', properties, required }, run, ...(annotations ? { annotations } : {}) });

/** Start the service. Resolves to { port, screenPort, browser, close }. */
export async function startService({ key, tokenHash, dir, port = 4451, screenPort = 4450, host = '0.0.0.0', address = null, exe = null, headless = false, local = false, idleMs, log = (t) => console.log(`${new Date().toISOString()} ${t}`), version = '0' }) {
  if (!/^[\w-]{43}$/.test(key || '')) throw new Error('FAMILYKEEPER_BROWSER_KEY is missing or not a key: research_status on the family\'s site says it.');
  if (!/^[0-9a-f]{64}$/i.test(tokenHash || '')) throw new Error('FAMILYKEEPER_BROWSER_TOKEN is missing or not a SHA-256 in hex: `familykeeper browser token` makes a token and its hash.');
  const check = passChecker(key);
  const browser = new ResearchBrowser({ dir: path.join(dir, 'profile'), exe, headless, local, log, ...(idleMs ? { idleMs } : {}) });
  let screen = null;

  const mcp = createMcp({ name: 'familykeeper-browser', version, instructions: INSTRUCTIONS, tools: [
    tool('open', 'Open one page in the research browser, with the pass that browser_visit returned for it. Answers with the page as text, a [ref=…] for each link, button and field, and the number of its tab.',
      { pass: PASS, tab: { ...TAB, description: 'Open it in this tab of yours instead of a new one.' } }, ['pass'], async ({ pass, tab = null }) => { const p = check(pass); return browser.open(p, tab); }),
    tool('read', 'Read a tab again, as it is now: the next part of a long page (from), or only the lines around a word (find).',
      { tab: TAB, from: { type: 'integer' }, find: { type: 'string' } }, ['tab'], ({ tab, from = 0, find = null }) => browser.read(tab, { from, find }), { readOnlyHint: true }),
    tool('fill', 'Write in the fields of a form (a choice in a list by its text; true or false for a box to tick). Not for signing in: that is refused.',
      { tab: TAB, fields: { type: 'array', items: { type: 'object', properties: { ref: REF, value: { type: 'string' } }, required: ['ref', 'value'] } } }, ['tab', 'fields'], ({ tab, fields }) => browser.fill(tab, fields)),
    tool('click', 'Press a link, a button or anything else on the page. When it leads to another page it is stopped, and the answer says which: call browser_visit for that address, then open it with the pass, or, for a form, click again with the pass.',
      { tab: TAB, ref: REF, pass: PASS }, ['tab', 'ref'], ({ tab, ref, pass = null }) => browser.click(tab, ref, pass ? check(pass) : null)),
    tool('look', 'A picture of the tab as it shows now, of one part of it (ref), or of the whole page (full). It is not kept: a scan with an address of its own goes to fetch_image.',
      { tab: TAB, ref: REF, full: { type: 'boolean' } }, ['tab'], async ({ tab, ref = null, full = false }) => ({ text: `tab ${tab}`, image: { data: (await browser.look(tab, { ref, full })).toString('base64'), mimeType: 'image/jpeg' } }), { readOnlyHint: true }),
    tool('close', 'Close a tab.', { tab: TAB }, ['tab'], async ({ tab }) => { await browser.closeTab(tab); return 'Closed.'; }),
    tool('sign_in_page', 'For the owner, when they ask for it: opens the page where they sign in to a site themselves, from a phone or computer at home. Give them the address and the code from the answer. It closes by itself. Never ask for a password, and never write one down.',
      { sites: { type: 'array', items: { type: 'string' }, description: 'The https addresses to open there, such as https://www.danishfamilysearch.com/.' }, minutes: { type: 'integer', description: 'How long it stays open (5 to 60; default 20).' } }, [],
      async ({ sites = [], minutes = 20 }) => {
        if (screen) screen.stop('it was asked for again');
        await screen?.closed;
        const urls = sites.map((s) => { const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); if (u.protocol !== 'https:' && !local) throw new Error('Only https addresses.'); return u.href; }).slice(0, 5);
        const s = screen = await openScreen(browser, { dir, port: screenPort, host, minutes: Math.min(60, Math.max(5, Number(minutes) || 20)), urls, log });
        s.closed.then(() => { if (screen === s) screen = null; });
        return `The sign-in page is open until ${s.until.toISOString().slice(11, 16)} UTC, on the home network only.\nAddress: ${address || `https://<the address of the computer with the research browser>:${screenPort}`}\nCode: ${s.code} (works once)\nThe phone or computer warns about the certificate, as it was made here: that is expected. The owner signs in and presses Done. Then the site belongs in the setting research.ownBrowserSites (Admin → Data → Settings), if it is not there yet.`;
      }),
    tool('forget_sign_ins', 'For the owner, when they ask for it: closes the research browser and deletes its profile, so it is signed in nowhere.', {}, [], async () => { screen?.stop('the sign-ins are being deleted'); await screen?.closed; await browser.forget(); log('the profile was deleted'); return 'The profile is gone: the research browser is signed in nowhere now.'; }, { destructiveHint: true }),
  ] });

  const server = http.createServer((req, res) => {
    if (req.url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    const given = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1] || '';
    if (!crypto.timingSafeEqual(Buffer.from(hashToken(given), 'hex'), Buffer.from(tokenHash, 'hex'))) { res.writeHead(401); return res.end(); }
    if (req.url !== '/mcp') { res.writeHead(404); return res.end(); }
    return mcp.handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  server.requestTimeout = 0;
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  log(`the research browser listens on port ${server.address().port}`);
  return { port: server.address().port, browser, close: async () => { screen?.stop('the service stops'); await screen?.closed; await browser.close(); server.close(); server.closeAllConnections(); } };
}

/** `familykeeper browser`. */
export async function serve(env = process.env, version = '0') {
  const s = await startService({ key: env.FAMILYKEEPER_BROWSER_KEY, tokenHash: env.FAMILYKEEPER_BROWSER_TOKEN, dir: path.resolve(env.FAMILYKEEPER_BROWSER_DIR || 'research-browser'),
    exe: env.FAMILYKEEPER_BROWSER || null, address: env.FAMILYKEEPER_BROWSER_PAGE || null, version });
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { s.close().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); });
}
