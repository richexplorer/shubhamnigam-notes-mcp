import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createMcpServer, TOOLS, LATEST_PROTOCOL_VERSION } from '../src/server.js';
import { createHttpHandler } from '../src/http.js';
import { createNotesStore } from '../src/notes.js';
import { fakeFetch } from './helpers.js';

const mcp = () => createMcpServer({ store: createNotesStore({ fetchImpl: fakeFetch() }) });
const req = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });

test('initialize negotiates the protocol version', async () => {
  const s = mcp();
  const r1 = await s.handleMessage(req(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } }));
  assert.equal(r1.result.protocolVersion, '2025-06-18');
  assert.deepEqual(r1.result.capabilities, { tools: { listChanged: false } });
  assert.equal(r1.result.serverInfo.name, 'shubhamnigam-notes-mcp');
  const r2 = await s.handleMessage(req(2, 'initialize', { protocolVersion: '1999-01-01' }));
  assert.equal(r2.result.protocolVersion, LATEST_PROTOCOL_VERSION);
});

test('notifications get no response; unknown methods get -32601', async () => {
  const s = mcp();
  assert.equal(await s.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const r = await s.handleMessage(req(3, 'nope/nope'));
  assert.equal(r.error.code, -32601);
  const bad = await s.handleMessage({ id: 1, method: 'ping' });
  assert.equal(bad.error.code, -32600);
});

test('tools/list exposes the four read-only tools', async () => {
  const r = await mcp().handleMessage(req(4, 'tools/list'));
  assert.deepEqual(r.result.tools.map((t) => t.name), ['search_posts', 'list_latest_posts', 'get_post', 'list_topics']);
  for (const t of r.result.tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.annotations.readOnlyHint, true);
  }
  assert.equal(TOOLS.length, 4);
});

test('tools/call returns text plus structured results with canonical URLs', async () => {
  const s = mcp();
  const search = await s.handleMessage(req(5, 'tools/call', { name: 'search_posts', arguments: { query: 'glibc', limit: 2 } }));
  assert.ok(search.result.structuredContent.results.length >= 1);
  assert.match(search.result.content[0].text, /https:\/\/www\.shubhamnigam\.com\/blog\//);

  const latest = await s.handleMessage(req(6, 'tools/call', { name: 'list_latest_posts', arguments: { limit: 3, topic: 'Agents' } }));
  assert.ok(latest.result.structuredContent.results.every((e) => e.url.startsWith('https://www.shubhamnigam.com/')));

  const post = await s.handleMessage(req(7, 'tools/call', { name: 'get_post', arguments: { slug_or_url: 'confusedtcp-linux-kernel-cve-2026-157840' } }));
  assert.match(post.result.content[0].text, /^# ConfusedTCP/);
  assert.equal(post.result.structuredContent.author, 'Shubham Nigam');

  const topics = await s.handleMessage(req(8, 'tools/call', { name: 'list_topics', arguments: {} }));
  assert.ok(topics.result.structuredContent.topics.length >= 5);
});

test('tool input problems are reported as tool errors or invalid params', async () => {
  const s = mcp();
  const empty = await s.handleMessage(req(9, 'tools/call', { name: 'search_posts', arguments: { query: '  ' } }));
  assert.equal(empty.result.isError, true);
  const missing = await s.handleMessage(req(10, 'tools/call', { name: 'get_post', arguments: { slug_or_url: 'does-not-exist' } }));
  assert.equal(missing.result.isError, true);
  const offsite = await s.handleMessage(req(11, 'tools/call', { name: 'get_post', arguments: { slug_or_url: 'https://example.com/a' } }));
  assert.equal(offsite.result.isError, true);
  const unknown = await s.handleMessage(req(12, 'tools/call', { name: 'rm_rf' }));
  assert.equal(unknown.error.code, -32602);
});

test('network failure becomes a tool error, not a crash', async () => {
  const s = createMcpServer({ store: createNotesStore({ fetchImpl: async () => { throw new Error('offline'); } }) });
  const r = await s.handleMessage(req(13, 'tools/call', { name: 'list_latest_posts', arguments: {} }));
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /offline/);
});

test('stateless (2026-07-28 style) requests: no handshake, server/discover, resultType', async () => {
  const s = mcp();
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };
  const d = await s.handleMessage(req(14, 'server/discover', { _meta: meta }));
  assert.ok(d.result.supportedVersions.includes('2026-07-28'));
  assert.equal(d.result.resultType, 'complete');
  const l = await s.handleMessage(req(15, 'tools/list', { _meta: meta }));
  assert.equal(l.result.tools.length, 4);
  assert.equal(l.result._meta['io.modelcontextprotocol/serverInfo'].name, 'shubhamnigam-notes-mcp');
});

test('batch requests are answered as an array', async () => {
  const r = await mcp().handleMessage([req(16, 'ping'), { jsonrpc: '2.0', method: 'notifications/initialized' }, req(17, 'tools/list')]);
  assert.equal(r.length, 2);
});

async function withHttp(fn) {
  const handler = createHttpHandler({ mcp: mcp() });
  const server = createServer((rq, rs) => handler(rq, rs));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  try {
    await fn(base);
  } finally {
    server.close();
  }
}

test('Streamable HTTP handler (stateless)', async () => {
  await withHttp(async (base) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    const init = await fetch(base, { method: 'POST', headers, body: JSON.stringify(req(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '0' } })) });
    assert.equal(init.status, 200);
    assert.match(init.headers.get('content-type'), /application\/json/);
    assert.equal(init.headers.get('access-control-allow-origin'), '*');
    assert.equal(init.headers.get('mcp-session-id'), null); // stateless: no session
    assert.equal((await init.json()).result.protocolVersion, '2025-11-25');

    const note = await fetch(base, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    assert.equal(note.status, 202);
    assert.equal(await note.text(), '');

    const call = await fetch(base, { method: 'POST', headers: { ...headers, 'mcp-protocol-version': '2025-11-25' }, body: JSON.stringify(req(2, 'tools/call', { name: 'list_latest_posts', arguments: { limit: 2 } })) });
    assert.equal((await call.json()).result.structuredContent.count, 2);

    assert.equal((await fetch(base)).status, 405);
    assert.equal((await fetch(base, { method: 'DELETE' })).status, 405);
    assert.equal((await fetch(base, { method: 'OPTIONS' })).status, 204);
    const bad = await fetch(base, { method: 'POST', headers, body: '{nope' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, -32700);
    const form = await fetch(base, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(form.status, 415);
  });
});

test('HTTP handler accepts a body pre-parsed by the platform (Vercel req.body)', async () => {
  const handler = createHttpHandler({ mcp: mcp() });
  let status; let body;
  const res = { headersSent: false, writeHead(s) { status = s; }, end(b) { body = b; } };
  await handler({ method: 'POST', headers: { 'content-type': 'application/json' }, body: req(1, 'ping') }, res);
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(body), { jsonrpc: '2.0', id: 1, result: {} });
});
