// Research policy: the ground rules as settings (research.*), with defaults.
// Built in and NOT configurable: researchers never sign in or type a password, never solve a CAPTCHA,
// never accept terms, never write present-day details of living people, never reach forbidden domains.
// The tools enforce these; settings can only add to them. With research.browser on, a researcher run by
// Claude Code may also read pages in a browser (Claude in Chrome), each page claimed through the tools
// first, including sites that need a sign-in the owner already has there.

import { DEFAULT_MODEL } from 'keeperkit/llm';
import { KNOWN_SOURCES } from './store.mjs';

export const MODES = ['manual', 'supervised', 'autonomous'];

const DEFAULTS = {
  'research.mode': 'manual',
  'research.paused': '0',
  'research.exceptions': '[]',
  'research.forbiddenDomains': '',
  'research.language': 'English',
  'research.droppedTopics': '',
  'research.budget.tasksPerRound': '3',
  'research.budget.requestsPerRound': '300',
  'research.budget.requestsPerDay': '800',
  'research.budget.usdPerTask': '3',
  'research.budget.usdPerRound': '10',
  'research.budget.usdPerDay': '25',
  'research.allowPrivateHosts': '0',
  'research.maxWaitSec': '90',
  'research.browser': '0',
  'research.browserPath': '',
  'research.ownBrowser': '0',
  'research.ownBrowserSites': '',
  'research.review': '1',
  'research.model': '',
  'research.effort': 'high',
  'research.budget.tokensPerTask': '300000',
  'research.planLimitPercent': '',
  'research.newLeadsPerTask': '3',
  'research.newLeadsPerRound': '6',
  'research.staleTaskMinutes': '90',
  'research.readingsPerRound': '24',
  'research.tidyEveryRounds': '5',
  'research.storyShare': '20',
};

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** What the settings do, for the list on Admin → Settings. */
export const POLICY_HELP = {
  'research.mode': 'manual: an admin starts each round; supervised: rounds run, plan changes wait for approval; autonomous: rounds keep running until paused or out of budget.',
  'research.paused': '1 stops all research: no new rounds, and running tasks are told to finish.',
  'research.livingCutoffYear': 'People born in or after this year without a death record count as possibly living: no research about them. Default: this year − privacy.assumeDeceasedAfterYears.',
  'research.exceptions': 'JSON list of people researched despite possibly living, from historical records only: [{"person": "<id>", "note": "…"}].',
  'research.forbiddenDomains': 'Comma-separated domains the tools never fetch (on top of sources marked forbidden, in the registry or in a source pack).',
  'research.language': 'Language of narratives and descriptions.',
  'research.droppedTopics': 'Topics the owner does not want asked about again (one per line).',
  'research.browser': '1 lets researchers run by Claude Code also use a browser (Claude in Chrome), for sites that need JavaScript or a sign-in the owner already has there. Each page is claimed with browser_visit first, so the archive limits and the record of what was read still hold.',
  'research.review': '1 (default): after a round run here with the Claude API, re-open every page its findings cite to check they show what the findings say (within the archive limits), and let a planner propose lead states, new leads and questions. 0: neither.',
  'research.ownBrowser': '1 lets a round use the research browser: a Chrome of its own on a computer that is always on (docs/research.md). It opens only the pages that browser_visit has given a pass for. The Claude Code session that starts the round chooses it.',
  'research.ownBrowserSites': 'The sites where you are signed in in the research browser, with commas (example: danishfamilysearch.com, familysearch.org). Other sites that need a sign-in are not opened in it. A site whose sign-in is at another address of its own (auth.example.org for maps.example.org) is named by what they share: example.org.',
  'research.browserPath': 'A Chrome or Edge executable for rendering pages (fetch_page render: true). Default: an installed Chrome, then Edge.',
  'research.model': `The model researchers run on (a Claude model id). Default: ai.model, else ${DEFAULT_MODEL}. A lead can name its own (familykeeper research lead <id> model <id>). Claude Code rounds pass it to each sub-agent as opus, sonnet, haiku or fable.`,
  'research.effort': 'How hard researchers think: low, medium, high (default), xhigh or max. A lead can set its own (familykeeper research lead <id> effort <level>).',
  'research.budget.tokensPerTask': 'A task budget for researchers run with the Claude API, in tokens they read or write (at least 20000; 0: none). The model sees the countdown and finishes in time; it does not cut a task off.',
  'research.newLeadsPerTask': 'At most this many of a task\'s open questions become new-lead proposals (the rest stay in its research group, where the planner reads them). Questions like a lead that exists or is proposed are never proposed again.',
  'research.newLeadsPerRound': 'At most this many new leads from the planner after a round.',
  'research.staleTaskMinutes': 'A running task with no tool call for this many minutes is taken to have lost its agent: it is stopped and ended with what it recorded, so the round can close.',
  'research.planLimitPercent': 'For Claude Code rounds: no new round once any of the plan\'s usage limits is at this percentage or more (the session that runs the rounds checks before each one). Empty: no such check.',
  'research.readingsPerRound': 'At most this many second readings of record images after a round. 0: none.',
  'research.storyShare': 'About this percentage of the tasks goes to stories (what an ancestor lived through: a war, a journey, a trade), the rest to blanks in the family tree. 0: stories only when nothing else can be read.',
  'research.tidyEveryRounds': 'After this many Claude Code rounds the planner also goes through the whole plan: leads that ask the same become one, leads get a priority, and what is not research goes to the owner. 0: never by itself.',
};

/** People born before this year with no death recorded are taken to have died: this year − privacy.assumeDeceasedAfterYears (100). */
export const cutoffFor = (years, now = new Date()) => now.getFullYear() - (Number(years) || 100);
export const livingCutoff = (db, now = new Date()) => cutoffFor(db.setting('privacy.assumeDeceasedAfterYears'), now);

export function policy(db) {
  const g = (k) => db.setting(k) ?? DEFAULTS[k];
  const json = (k, d) => { try { return JSON.parse(g(k)); } catch { return d; } };
  const num = (k) => Number(g(k)) || Number(DEFAULTS[k]);
  const count = (k) => { const n = Number(g(k)); return Number.isInteger(n) && n >= 0 ? n : Number(DEFAULTS[k]); };   // 0 allowed
  return {
    mode: MODES.includes(g('research.mode')) ? g('research.mode') : 'manual',
    paused: g('research.paused') === '1',
    livingCutoffYear: Number(db.setting('research.livingCutoffYear')) || livingCutoff(db),
    exceptions: json('research.exceptions', []),
    forbiddenDomains: [...new Set([
      ...String(g('research.forbiddenDomains')).split(/[,\s]+/).map((d) => d.trim().toLowerCase().replace(/^www\./, '')),
      ...KNOWN_SOURCES.filter((s) => s.access === 'forbidden').flatMap((s) => s.domains),
    ])].filter(Boolean),
    language: g('research.language'),
    droppedTopics: String(g('research.droppedTopics') || '').split('\n').map((s) => s.trim()).filter(Boolean),
    budget: {
      tasksPerRound: num('research.budget.tasksPerRound'),
      requestsPerRound: num('research.budget.requestsPerRound'),
      requestsPerDay: num('research.budget.requestsPerDay'),
      usdPerTask: num('research.budget.usdPerTask'),
      usdPerRound: num('research.budget.usdPerRound'),
      usdPerDay: num('research.budget.usdPerDay'),
    },
    allowPrivateHosts: g('research.allowPrivateHosts') === '1',
    maxWaitSec: num('research.maxWaitSec'),
    browser: g('research.browser') === '1',
    ownBrowser: g('research.ownBrowser') === '1',
    ownBrowserSites: String(g('research.ownBrowserSites')).split(/[,\s]+/).map((d) => d.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/.*$/, '')).filter(Boolean),
    review: g('research.review') !== '0',
    model: String(g('research.model') || db.setting('ai.model') || DEFAULT_MODEL).trim(),
    effort: EFFORTS.includes(g('research.effort')) ? g('research.effort') : 'high',
    tokensPerTask: Math.max(0, Number(g('research.budget.tokensPerTask')) || 0),
    planLimitPercent: Number(g('research.planLimitPercent')) || null,
    newLeadsPerTask: count('research.newLeadsPerTask'),
    newLeadsPerRound: count('research.newLeadsPerRound'),
    staleTaskMinutes: num('research.staleTaskMinutes'),
    readingsPerRound: count('research.readingsPerRound'),
    tidyEveryRounds: count('research.tidyEveryRounds'),
    storyShare: Math.min(100, count('research.storyShare')),
  };
}

/**
 * Can a source be read in this browser? kind: 'chrome' (Claude in Chrome), 'own' (the research browser), or none. A site that
 * needs a sign-in can in the owner's Chrome, and in the research browser only when they said they are signed in there.
 */
export function browserOpens(pol, source, kind) {
  if (source.access === 'forbidden' || !kind || kind === 'none') return false;
  if (kind !== 'own' || source.access === 'open') return true;
  return signedInSites(pol, source).length > 0;
}

/** The sites of research.ownBrowserSites that a source belongs to: maps.agency.example is part of agency.example. */
const signedInSites = (pol, source) => pol.ownBrowserSites.filter((x) => source.domains.some((d) => d === x || d.endsWith(`.${x}`)));

/**
 * Where a redirect may lead when a page of a source opens in the research browser: the source's own addresses, and the site
 * the owner is signed in to that it is part of. An agency's maps go by way of its sign-in address and back, each a host of its own.
 */
export const redirectsTo = (pol, source) => [...new Set([...source.domains, ...signedInSites(pol, source)
  .filter((x) => !pol.forbiddenDomains.some((d) => d === x || d.endsWith(`.${x}`)))])];

/** The model and effort a lead's researcher runs with: the lead's own, else the settings. */
export function runFor(pol, lead) {
  return {
    model: String(lead?.model || pol.model).trim(),
    effort: EFFORTS.includes(lead?.effort) ? lead.effort : pol.effort,
  };
}

/** What Claude Code calls a model when it starts a sub-agent (its Agent tool takes these names). */
export function agentModel(model) {
  const m = String(model).toLowerCase();
  return /fable|mythos/.test(m) ? 'fable' : /opus/.test(m) ? 'opus' : /sonnet/.test(m) ? 'sonnet' : /haiku/.test(m) ? 'haiku' : 'opus';
}

/**
 * The earliest year a person without a birth year can have been born, from their relatives: a parent's
 * birth + 13, a spouse's birth − 15, a child's birth − 60. null when no relative has a year.
 */
export function earliestBirth(tree, id) {
  const year = (pid) => tree.people[pid]?.birth?.date?.year || null;
  const bounds = [];
  for (const f of Object.values(tree.families || {})) {
    const parents = [f.husband, f.wife].filter(Boolean);
    if ((f.children || []).includes(id)) for (const p of parents) if (year(p)) bounds.push(year(p) + 13);
    if (parents.includes(id)) {
      for (const p of parents) if (p !== id && year(p)) bounds.push(year(p) - 15);
      for (const c of f.children || []) if (year(c)) bounds.push(year(c) - 60);
    }
  }
  return bounds.length ? Math.max(...bounds) : null;
}

/**
 * The latest year a person without a birth year can have been born: 13 years before they married, or before a child of
 * theirs was born, baptised or died (and so on through their descendants). null when no relative has a year.
 */
export function latestBirth(tree, id, seen = new Set()) {
  if (seen.has(id)) return null;
  seen.add(id);
  // "after 1906" sets no latest year
  const years = (events) => (events || []).map((e) => (e?.date?.qualifier === 'after' ? null : e?.date?.year)).filter(Boolean);
  const bounds = [];
  for (const f of Object.values(tree.families || {})) {
    if (f.husband !== id && f.wife !== id) continue;
    for (const y of years((f.events || []).filter((e) => e.type === 'marriage'))) bounds.push(y - 13);
    for (const c of f.children || []) {
      const p = tree.people[c];
      const known = years([p?.birth, p?.death, ...(p?.events || [])]);
      const born = known.length ? Math.min(...known) : latestBirth(tree, c, seen);
      if (born) bounds.push(born - 13);
    }
  }
  return bounds.length ? Math.min(...bounds) : null;
}

/**
 * Is research about this person allowed? Returns null if yes, else the reason. With the tree, a person
 * without a birth year is judged by their relatives' years too (a child of someone born in 1950 may be
 * living, whatever the import said; someone who had a child in 1900 is not).
 */
export function personBlocked(pol, person, tree = null) {
  if (!person) return null;
  if (pol.exceptions.some((e) => e.person === person.id)) return null;
  const born = person.birth?.date?.year;
  const dead = person.isDeceased || person.death?.date || person.burial?.date;
  if (dead) return null;
  if (born && born < pol.livingCutoffYear) return null;
  const earliest = tree && !born ? earliestBirth(tree, person.id) : null, latest = tree && !born ? latestBirth(tree, person.id) : null;
  if (latest && latest < pol.livingCutoffYear && !(earliest > latest)) return null;
  if (born || person.probablyLiving) return `${person.name?.full || person.id} may be living (born ${born ?? 'unknown'}, no death record): research about living people is not allowed`;
  if (earliest && earliest >= pol.livingCutoffYear) return `${person.name?.full || person.id} may be living (no birth year, but by their relatives born ${earliest} or later, and no death record): research about living people is not allowed`;
  return null;
}
