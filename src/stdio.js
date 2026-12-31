// stdio transport: newline-delimited JSON-RPC on stdin/stdout. Logs go to stderr only.

import { createInterface } from 'node:readline';
import { createMcpServer, errorResponse } from './server.js';

export function startStdioServer({ input = process.stdin, output = process.stdout, log = (m) => process.stderr.write(`${m}\n`) } = {}) {
  const mcp = createMcpServer({ log });
  const rl = createInterface({ input, crlfDelay: Infinity });
  const write = (obj) => output.write(`${JSON.stringify(obj)}\n`);

  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      write(errorResponse(null, -32700, 'Parse error'));
      return;
    }
    const out = await mcp.handleMessage(msg);
    if (out !== null) write(out);
  });
  // When stdin closes, in-flight requests finish and Node exits on its own.
  log('shubhamnigam-notes-mcp: stdio server ready');
  return rl;
}
