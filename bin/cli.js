#!/usr/bin/env node
// shubhamnigam-notes-mcp: read-only MCP server for Shubham Nigam's articles.
//   npx shubhamnigam-notes-mcp            stdio (for Claude Desktop, Cursor, ...)
//   npx shubhamnigam-notes-mcp --http     Streamable HTTP on http://127.0.0.1:3000/mcp
//   options: --port <n>  --host <addr>

import { SERVER_INFO } from '../src/server.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

if (flag('--help') || flag('-h')) {
  process.stdout.write(`${SERVER_INFO.name} ${SERVER_INFO.version}
Read-only MCP server for Shubham Nigam's articles (https://www.shubhamnigam.com).

Usage:
  shubhamnigam-notes-mcp                 run over stdio (default)
  shubhamnigam-notes-mcp --http          run Streamable HTTP at http://127.0.0.1:3000/mcp
    --port <n>                           port for --http (default 3000, or $PORT)
    --host <addr>                        bind address for --http (default 127.0.0.1)
  shubhamnigam-notes-mcp --version
`);
} else if (flag('--version') || flag('-v')) {
  process.stdout.write(`${SERVER_INFO.version}\n`);
} else if (flag('--http')) {
  const { startHttpServer } = await import('../src/http.js');
  await startHttpServer({ port: Number(value('--port', process.env.PORT || 3000)), host: value('--host', '127.0.0.1') });
} else {
  const { startStdioServer } = await import('../src/stdio.js');
  startStdioServer();
}
