// Checks the research browser's image, for CI: starts it locked down, as compose.browser.yaml does, and asks it for a
// page and for the sign-in page. Nothing outside this machine is contacted.
//
//   node scripts/check-browser.mjs <image>

import { execFileSync } from 'node:child_process';
import { newKey, signPass } from '../core/browser/pass.mjs';
import { newToken } from '../core/browser/service.mjs';

const image = process.argv[2];
if (!image) throw new Error('usage: node scripts/check-browser.mjs <image>');
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8' });
const { key, publicKey } = newKey(), { token, hash } = newToken();
const fail = (what) => { throw new Error(what); };
const name = 'fk-browser-check';

docker('run', '-d', '--name', name, '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--memory', '2500m',
  '-v', 'fk-browser-check:/data', '-e', `FAMILYKEEPER_BROWSER_KEY=${publicKey}`, '-e', `FAMILYKEEPER_BROWSER_TOKEN=${hash}`, '-p', '127.0.0.1:4450:4450', '-p', '127.0.0.1:4451:4451', image);
try {
  const call = async (tool, args) => {
    const r = await fetch('http://127.0.0.1:4451/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) });
    return (await r.json()).result.content[0].text;
  };
  for (let i = 0; ; i++) {
    if (await fetch('http://127.0.0.1:4451/healthz').then((r) => r.ok, () => false)) break;
    if (i > 30) fail('the service does not answer');
    await new Promise((r) => setTimeout(r, 1000));
  }
  if ((await fetch('http://127.0.0.1:4451/mcp', { method: 'POST' })).status !== 401) fail('it answers without the token');
  // Chrome starts, and the way out is closed to this machine: the page is the proxy's refusal
  const page = await call('open', { pass: signPass(key, { task: 1, url: 'http://127.0.0.1/', domains: ['127.0.0.1'] }) });
  if (!/^tab 1: |ERR_HTTP_RESPONSE_CODE_FAILURE/.test(page)) fail(`Chrome did not open a page: ${page}`);
  const code = /Code: (\d{8})/.exec(await call('sign_in_page', { minutes: 5 }))?.[1] || fail('no sign-in page');
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';   // the certificate it made itself
  if ((await fetch('https://127.0.0.1:4450/code', { method: 'POST', body: '00000000' })).status !== 403) fail('a wrong code is taken');
  if (!(await fetch('https://127.0.0.1:4450/code', { method: 'POST', body: code })).ok) fail('the code is not taken');
  console.log('the research browser works');
} finally {
  console.log(docker('logs', name));
  docker('rm', '-f', name);
  docker('volume', 'rm', name);
}
