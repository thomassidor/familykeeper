// `familykeeper mcp`: the research tools as an MCP server over stdio (newline-delimited JSON-RPC 2.0),
// for Claude Code. Hand-written to avoid a dependency; implements initialize, ping, tools/list and
// tools/call. Nothing but protocol messages goes to stdout.
//
//   claude mcp add familykeeper -- node /path/to/bin/familykeeper.mjs mcp --db /path/to/family.fkdb

import readline from 'node:readline';
import { allTools, callTool } from './tools.mjs';
import { closeRenderer } from './fetcher.mjs';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export function serveMcp(db, { input = process.stdin, output = process.stdout, version = '0.1.0', ctx = {} } = {}) {
  // anything else printing to stdout would corrupt the protocol
  const log = console.log;
  console.log = (...a) => console.error(...a);
  const send = (msg) => output.write(`${JSON.stringify(msg)}\n`);
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  async function handle(msg) {
    const { id, method, params = {} } = msg;
    const isRequest = id !== undefined && id !== null;
    switch (method) {
      case 'initialize':
        return reply(id, {
          protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'familykeeper', version },
          instructions: 'Family history research tools. To run a round: research_status, then start_round, then one sub-agent per task with the prompt start_round gives. Research agents read the web through these tools (plus web search, and Claude in Chrome when research_status says the browser is on, each page claimed with browser_visit); the tools enforce each archive\'s rules.',
        });
      case 'ping': return reply(id, {});
      case 'tools/list':
        return reply(id, { tools: allTools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) });
      case 'tools/call': {
        const r = await callTool(db, params.name, params.arguments || {}, ctx);
        const content = [{ type: 'text', text: r.text }];
        if (r.image) content.push({ type: 'image', data: r.image.data, mimeType: r.image.mimeType });
        return reply(id, { content, isError: Boolean(r.isError) });
      }
      default:
        if (method?.startsWith('notifications/')) return undefined;
        if (isRequest) return fail(id, -32601, `Method not found: ${method}`);
    }
    return undefined;
  }

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const pending = new Set();
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return fail(null, -32700, 'Parse error'); }
    const p = handle(msg).catch((e) => msg.id != null && fail(msg.id, -32603, e.message)).finally(() => pending.delete(p));
    pending.add(p);
  });
  return new Promise((resolve) => rl.on('close', async () => { await Promise.allSettled([...pending]); await closeRenderer(); console.log = log; resolve(); }));
}
