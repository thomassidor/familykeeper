// What an admin does when the server cannot ask Claude: shown on Photo dating, a photo's page and Places.
import { html, th } from '../util.js';

const code = (s) => html`<code>${s}</code>`;
/** `status`: the answer of /api/admin/status. */
export function aiSetup(status) {
  const p = status?.ai?.problem;
  const token = { login: code('claude auth login'), token: code('CLAUDE_CODE_OAUTH_TOKEN'), make: code('claude setup-token') };
  if (p === 'not-signed-in') return th('Claude Code on the server is not signed in. Run {login} there, or set {token} (made with {make}) and restart the server.', token);
  if (p === 'not-installed') return th('Claude Code is not installed on the server, or {path} does not say where it is.', { path: code('FAMILYKEEPER_CLAUDE') });
  if (p === 'no-credentials') return th('The server has no Claude API credentials. Run {login} there or set {key}, then restart the server.', { login: code('ant auth login'), key: code('ANTHROPIC_API_KEY') });
  return th('Claude is not set up on this server. With a Claude plan: install Claude Code there and run {login}, or set {token} (made with {make}). With the Claude API: set {key}. Then restart the server.', { ...token, key: code('ANTHROPIC_API_KEY') });
}
