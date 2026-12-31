// Live interoperability check with the official MCP TypeScript SDK client.
// Runs the server over stdio and over local Streamable HTTP, lists tools and calls each one
// against the live https://www.shubhamnigam.com data (read-only GETs).
//   npm run test:live              (stdio + local HTTP)
//   node scripts/sdk-client-check.mjs --url https://www.shubhamnigam.com/api/mcp   (a remote endpoint)

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const cli = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const urlArg = process.argv.indexOf('--url');
let failures = 0;

function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
}

async function exercise(name, transport) {
  console.log(`\n## ${name}`);
  const client = new Client({ name: 'sdk-client-check', version: '1.0.0' });
  await client.connect(transport);
  const info = client.getServerVersion();
  check('initialize', info?.name === 'shubhamnigam-notes-mcp', `${info?.name} ${info?.version}`);

  const { tools } = await client.listTools();
  check('tools/list', tools.length === 4, tools.map((t) => t.name).join(', '));

  const latest = await client.callTool({ name: 'list_latest_posts', arguments: { limit: 3 } });
  const lr = latest.structuredContent?.results ?? [];
  check('list_latest_posts', lr.length === 3 && lr.every((r) => r.url.startsWith('https://www.shubhamnigam.com/')), lr.map((r) => `${r.date} ${r.url}`).join(' | '));

  const agents = await client.callTool({ name: 'list_latest_posts', arguments: { limit: 5, topic: 'Agents' } });
  const ar = agents.structuredContent?.results ?? [];
  check('list_latest_posts topic=Agents', ar.length > 0 && ar.every((r) => r.topic === 'Agents' || r.tags.some((t) => t.toLowerCase() === 'agents')), `${ar.length} results`);

  const search = await client.callTool({ name: 'search_posts', arguments: { query: 'KV cache', limit: 3 } });
  const sr = search.structuredContent?.results ?? [];
  check('search_posts "KV cache"', sr.length > 0, sr.map((r) => r.title).join(' | '));

  const target = sr[0]?.url ?? lr[0]?.url;
  const post = await client.callTool({ name: 'get_post', arguments: { slug_or_url: target, max_chars: 4000 } });
  const text = post.content?.[0]?.text ?? '';
  check('get_post', !post.isError && text.startsWith('# ') && text.includes(target), `${target}, ${text.length} chars`);

  const topics = await client.callTool({ name: 'list_topics', arguments: {} });
  check('list_topics', (topics.structuredContent?.topics ?? []).length > 0, (topics.structuredContent?.topics ?? []).map((t) => `${t.name}(${t.count})`).join(', '));

  const bad = await client.callTool({ name: 'get_post', arguments: { slug_or_url: 'https://example.com/not-this-site' } });
  check('get_post rejects off-site URL', bad.isError === true);

  await client.close();
}

if (urlArg > 0) {
  await exercise(`Remote Streamable HTTP ${process.argv[urlArg + 1]}`, new StreamableHTTPClientTransport(new URL(process.argv[urlArg + 1])));
} else {
  await exercise('stdio (node bin/cli.js)', new StdioClientTransport({ command: process.execPath, args: [cli], stderr: 'ignore' }));

  const port = 3917;
  const child = spawn(process.execPath, [cli, '--http', '--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
  await new Promise((resolve, reject) => {
    child.stderr.on('data', (d) => d.toString().includes('Streamable HTTP') && resolve());
    child.on('exit', (c) => reject(new Error(`http server exited ${c}`)));
  });
  try {
    await exercise(`Streamable HTTP (node bin/cli.js --http, http://127.0.0.1:${port}/mcp)`, new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  } finally {
    child.kill();
  }
}

console.log(`\n${failures ? `${failures} check(s) failed` : 'All checks passed'}`);
process.exit(failures ? 1 : 0);
