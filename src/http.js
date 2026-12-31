// Streamable HTTP transport, stateless mode (MCP 2025-03-26 and later).
// - POST: one JSON-RPC message (or batch) in, application/json out.
//         Notifications/responses only -> 202 Accepted, no body.
// - GET:  405 (this server never opens a server-to-client SSE stream).
// - DELETE: 405 (no sessions to terminate).
// - OPTIONS: CORS preflight.
// The handler signature (req, res) works with node:http and with Vercel Node functions.

import { createServer } from 'node:http';
import { createMcpServer, errorResponse } from './server.js';

const MAX_BODY = 1024 * 1024;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
  'access-control-max-age': '86400',
};

function send(res, status, body, extra = {}) {
  const headers = { ...CORS, 'cache-control': 'no-store', ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json; charset=utf-8';
  res.writeHead(status, headers);
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

async function readBody(req) {
  // Vercel's Node runtime may have parsed the body already.
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return req.body;
    if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
    return JSON.stringify(req.body);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createHttpHandler({ mcp = createMcpServer(), infoUrl = 'https://www.shubhamnigam.com/mcp' } = {}) {
  return async function handler(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') return send(res, 204);
    if (method === 'GET' || method === 'DELETE') {
      return send(res, 405, errorResponse(null, -32000, `Method not allowed. This is a stateless MCP Streamable HTTP endpoint: send JSON-RPC with POST. Docs: ${infoUrl}`), { allow: 'POST, OPTIONS' });
    }
    if (method !== 'POST') return send(res, 405, errorResponse(null, -32000, 'Method not allowed'), { allow: 'POST, OPTIONS' });

    const ctype = String(req.headers['content-type'] || '');
    if (ctype && !/application\/json/i.test(ctype)) {
      return send(res, 415, errorResponse(null, -32000, 'Unsupported Media Type: use Content-Type: application/json'));
    }
    // MCP-Protocol-Version is accepted as-is: the server is stateless, so every
    // revision's requests are answered the same way (see server.js).

    let msg;
    try {
      const raw = await readBody(req);
      msg = JSON.parse(raw);
    } catch (err) {
      if (err.status === 413) return send(res, 413, errorResponse(null, -32000, err.message));
      return send(res, 400, errorResponse(null, -32700, 'Parse error'));
    }

    const out = await mcp.handleMessage(msg);
    if (out === null) return send(res, 202);
    return send(res, 200, out);
  };
}

/** Start a local HTTP server exposing the MCP endpoint at /mcp. */
export function startHttpServer({ port = 3000, host = '127.0.0.1', path = '/mcp', log = console.error } = {}) {
  const handler = createHttpHandler();
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== path) return send(res, 404, { error: `Not found. MCP endpoint is ${path}` });
    handler(req, res).catch((err) => {
      log(err);
      if (!res.headersSent) send(res, 500, errorResponse(null, -32603, 'Internal error'));
    });
  });
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      log(`shubhamnigam-notes-mcp: Streamable HTTP on http://${host}:${addr.port}${path}`);
      resolve(server);
    });
  });
}
