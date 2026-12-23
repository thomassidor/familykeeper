import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];
process.on('exit', () => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* still open on Windows */ } } });

/** A fresh temporary folder, removed when the process exits. */
/** A stand-in Claude API client: create(params) answers each request (keeperkit streams them). */
export const apiClient = (create) => ({ beta: { messages: { create, stream: (p, o) => ({ finalMessage: async () => create(p, o) }) } } });

export function tmpdir(name = 'fk') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  made.push(d);
  return d;
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

/**
 * Start `familykeeper serve` (or another `command` that serves) on `dbFile` with extra arguments, in `cwd` (where familykeeper.json is looked for). Returns { base, proc, output(), stop() }
 * (await stop() before the database is opened again: Windows refuses it while the server still has it);
 * rejects when the server stops before it listens (with what it printed). The server takes a free port itself
 * and says which: a port looked up here first could be taken by another test before the server has it.
 */
export async function startServer(dbFile, args = [], { cwd = ROOT, env = {}, command = 'serve' } = {}) {
  const { spawn } = await import('node:child_process');
  const proc = spawn(process.execPath, [path.join(ROOT, 'bin/familykeeper.mjs'), command, '--db', dbFile, '--port', '0', ...args], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const port = await new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error(`the server did not start:\n${out}`)), 20000);
    proc.stdout.on('data', () => { const at = out.match(/familykeeper at http:\/\/\S+?:(\d+)\//); if (at) { clearTimeout(t); ok(at[1]); } });
    proc.on('exit', (c) => { clearTimeout(t); fail(Object.assign(new Error(`the server stopped (${c}):\n${out}`), { code: c, output: out })); });
  });
  return { base: `http://127.0.0.1:${port}`, proc, output: () => out, stop: () => new Promise((ok) => { if (proc.exitCode != null || proc.signalCode) return ok(); proc.once('exit', () => ok()); proc.kill(); }) };
}

/** Sign in with a code; returns the cookie to send. */
export async function signIn(base, code) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  if (r.status !== 200) throw new Error(`sign-in failed (${r.status})`);
  return r.headers.get('set-cookie').split(';')[0];
}
