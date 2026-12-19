// Research policy: the ground rules as settings (research.*), with defaults.
// Built in and NOT configurable: no logins, no CAPTCHAs, no accepting terms, no present-day details of
// living people, no fetching of forbidden domains. The tools enforce these; settings can only add to them.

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
};

export const POLICY_HELP = {
  'research.mode': 'manual: an admin starts each round; supervised: rounds run, plan changes wait for approval; autonomous: rounds keep running until paused or out of budget.',
  'research.paused': '1 stops all research: no new rounds, and running tasks are told to finish.',
  'research.livingCutoffYear': 'People born in or after this year without a death record count as possibly living: no research about them. Default: this year − privacy.assumeDeceasedAfterYears.',
  'research.exceptions': 'JSON list of people researched despite possibly living, from historical records only: [{"person": "<id>", "note": "…"}].',
  'research.forbiddenDomains': 'Comma-separated domains the tools never fetch (on top of sources marked forbidden, in the registry or in a source pack).',
  'research.language': 'Language of narratives and descriptions.',
  'research.droppedTopics': 'Topics the owner does not want asked about again (one per line).',
};

/** People born before this year with no death recorded are taken to have died: this year − privacy.assumeDeceasedAfterYears (100). */
export const cutoffFor = (years, now = new Date()) => now.getFullYear() - (Number(years) || 100);
export const livingCutoff = (db, now = new Date()) => cutoffFor(db.setting('privacy.assumeDeceasedAfterYears'), now);

export function policy(db) {
  const g = (k) => db.setting(k) ?? DEFAULTS[k];
  const json = (k, d) => { try { return JSON.parse(g(k)); } catch { return d; } };
  const num = (k) => Number(g(k)) || Number(DEFAULTS[k]);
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
  };
}

/** Is research about this person allowed? Returns null if yes, else the reason. */
export function personBlocked(pol, person) {
  if (!person) return null;
  if (pol.exceptions.some((e) => e.person === person.id)) return null;
  const born = person.birth?.date?.year;
  const dead = person.isDeceased || person.death?.date || person.burial?.date;
  if (dead) return null;
  if (born && born < pol.livingCutoffYear) return null;
  if (born || person.probablyLiving) return `${person.name?.full || person.id} may be living (born ${born ?? 'unknown'}, no death record): research about living people is not allowed`;
  return null;
}

export const isException = (pol, id) => pol.exceptions.some((e) => e.person === id);
