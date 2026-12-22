// How the site asks Claude (place names, photo dating): through the Claude API, or through the Claude Code
// CLI on this machine, which runs on a Claude plan and needs no API key. The setting ai.backend chooses:
//   auto (default)   the API when it has credentials, else Claude Code when it is installed
//   api              the Claude API: ANTHROPIC_API_KEY, or `ant auth login`
//   claude-code      the claude command, signed in with `claude auth login` or CLAUDE_CODE_OAUTH_TOKEN
//                    (a year's token for a server, from `claude setup-token`)
// FAMILYKEEPER_CLAUDE is the path to claude when it is not on the PATH.

import fs from 'node:fs';
import path from 'node:path';
import { createLlm, defaultClient, onPath } from 'keeperkit/llm';

export const AI_BACKENDS = ['auto', 'api', 'claude-code'];
const command = () => process.env.FAMILYKEEPER_CLAUDE || 'claude';

export function hasApiCredentials(env = process.env) {
  const home = env.USERPROFILE || env.HOME || '';
  return Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || fs.existsSync(path.join(home, '.config', 'anthropic')));
}

/** The backend in use for the setting ai.backend: 'api', 'claude-code', or null when there is neither. */
export function backendFor(setting) {
  if (setting === 'api' || setting === 'claude-code') return setting;
  return hasApiCredentials() ? 'api' : onPath(command()) ? 'claude-code' : null;
}

let signedIn = null;   // { at, ok }: asking the CLI takes a moment, and every admin page asks
/** Whether Claude can be asked: { backend, problem }, problem null | 'none' | 'no-credentials' | 'not-installed' | 'not-signed-in'. */
export async function aiState(setting) {
  const backend = backendFor(setting);
  if (!backend) return { backend, problem: 'none' };
  if (backend === 'api') return { backend, problem: hasApiCredentials() ? null : 'no-credentials' };
  if (!onPath(command())) return { backend, problem: 'not-installed' };
  // a sign-in is believed for five minutes; signed out is looked at again after five seconds
  if (!signedIn || Date.now() - signedIn.at > (signedIn.ok ? 300000 : 5000)) {
    const s = await createLlm({ backend, command: command() }).status();
    signedIn = { at: Date.now(), ok: s?.loggedIn !== false };   // null: it did not say, so try
  }
  return { backend, problem: signedIn.ok ? null : 'not-signed-in' };
}

const SAY = {
  none: 'Claude is not set up on this server: sign in to Claude Code there, or give it Claude API credentials.',
  'no-credentials': 'No working Claude API credentials on the server. Sign in with `ant auth login` or set ANTHROPIC_API_KEY, then restart the server.',
  'not-installed': 'Claude Code is not installed on the server (or not on the PATH; FAMILYKEEPER_CLAUDE can give the path to it).',
  'not-signed-in': 'Claude Code on the server is not signed in. Run `claude auth login` there, or set CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) and restart the server.',
};
/** An error that nothing will get past until someone sets Claude up: `setup` is true. */
const setupError = (problem) => Object.assign(new Error(SAY[problem]), { setup: true });

/** A failure in words for the admin pages; what is not about the sign-in is passed on as it is. */
export function aiError(e) {
  if (e?.setup) return e.message;
  const name = e?.constructor?.name || '', msg = String(e?.message || e);
  if (e?.code === 'not_installed') return SAY['not-installed'];
  if (e?.code === 'not_signed_in' && /Claude Code/.test(msg)) return SAY['not-signed-in'];
  if (e?.code === 'not_signed_in' || /Authentication/.test(name) || /api key|apiKey|authToken|could not resolve authentication/i.test(msg)) return SAY['no-credentials'];
  if (/RateLimit/.test(name)) return 'The Claude API is rate-limiting; wait a minute and try again.';
  return msg;
}

let client = null;
/**
 * Ask Claude for an answer that fits `schema` (JSON Schema). `backend`: the setting ai.backend. Throws what
 * keeperkit throws, or an error with `setup` when Claude cannot be asked at all.
 */
export async function askSiteAi({ backend: setting, model, effort, maxTokens }, req) {
  const backend = backendFor(setting);
  if (!backend) throw setupError('none');
  // Claude Code refuses a schema that names its dialect, as zod's do
  const { $schema, ...schema } = req.schema;
  const llm = backend === 'api'
    ? createLlm({ backend, client: (client ||= await defaultClient()), model, effort, maxTokens })
    : createLlm({ backend, command: command(), model, effort, name: 'familykeeper' });
  // on Windows an npm install of claude is a .cmd file, which a line break on the command line cuts short: there
  // the instructions go in with the prompt
  const ask = backend === 'claude-code' && process.platform === 'win32' && req.system
    ? { ...req, system: 'Follow the instructions in the message and answer with the JSON object it asks for.', prompt: `${req.system}\n\n${req.prompt}` } : req;
  try { return await llm.ask({ ...ask, schema }); } catch (e) {
    if (e?.code === 'not_signed_in' || e?.code === 'not_installed') { signedIn = null; throw Object.assign(new Error(aiError(e)), { code: e.code, setup: true }); }
    throw e;
  }
}
