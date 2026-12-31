// Minimal, dependency-free MCP server core (JSON-RPC 2.0).
// Implements: initialize, notifications/initialized, ping, tools/list, tools/call.
// Transport-agnostic: stdio.js and http.js feed messages into handleMessage().

import { createNotesStore, SITE_URL, RSS_URL } from './notes.js';

export const SERVER_INFO = {
  name: 'shubhamnigam-notes-mcp',
  title: 'Shubham Nigam AI Tech Notes',
  version: '1.0.0',
  websiteUrl: `${SITE_URL}/mcp`,
};

// Handshake-based revisions this server negotiates in `initialize`.
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];
// Stateless revision (no initialize; per-request _meta; server/discover). Supported best-effort:
// every method here already works without a handshake, and server/discover is answered.
export const STATELESS_PROTOCOL_VERSIONS = ['2026-07-28'];
const META_VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';

const INSTRUCTIONS = `Read-only access to Shubham Nigam's articles on ${SITE_URL} (AI agents and MCP, LLMs and local models, inference infrastructure, research papers, CVEs and security). Use search_posts to find articles, list_latest_posts for what is new, get_post for the full text, list_topics for the site's topics. Always cite the article URL returned with each result.`;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export const TOOLS = [
  {
    name: 'search_posts',
    title: 'Search articles',
    description: "Keyword search over Shubham Nigam's articles (titles, descriptions, topics and tags; optionally full article text). Returns matching articles with canonical https://www.shubhamnigam.com URLs, newest first among equal scores.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords, e.g. "MCP state", "KV cache", "CVE glibc".' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10, description: 'Maximum results (default 10).' },
        include_body: { type: 'boolean', default: false, description: 'Also search the full article text (slower: fetches every article page once, then caches).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { title: 'Search articles', ...READ_ONLY },
  },
  {
    name: 'list_latest_posts',
    title: 'List latest articles',
    description: 'Newest articles first, optionally filtered by topic (e.g. "Agents", "LLMs", "AI Infra", "Research Papers", "AI Tools", "AI News Analysis") or by tag (e.g. "mcp").',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10, description: 'Maximum results (default 10).' },
        topic: { type: 'string', description: 'Optional topic name/slug or tag to filter by. See list_topics.' },
      },
      additionalProperties: false,
    },
    annotations: { title: 'List latest articles', ...READ_ONLY },
  },
  {
    name: 'get_post',
    title: 'Get an article',
    description: 'Fetch one article by slug or URL and return its title, canonical URL, date, description, topic, tags and the article text as plain text with light Markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        slug_or_url: { type: 'string', description: 'Article slug (e.g. "mcp-architecture-stateful-agents-2026") or a shubhamnigam.com URL.' },
        max_chars: { type: 'integer', minimum: 1000, maximum: 100000, default: 20000, description: 'Truncate the article text after this many characters (default 20000).' },
      },
      required: ['slug_or_url'],
      additionalProperties: false,
    },
    annotations: { title: 'Get an article', ...READ_ONLY },
  },
  {
    name: 'list_topics',
    title: 'List topics',
    description: 'List the site topics (with article counts and topic page URLs) and the most used tags.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'List topics', ...READ_ONLY },
  },
];

// ---------- formatting ----------

function brief(e) {
  const out = { title: e.title, url: e.url, date: e.date, description: e.description, topic: e.topic, tags: e.tags, kind: e.kind };
  if (e.score !== undefined) out.score = e.score;
  return out;
}

function listMarkdown(heading, items) {
  if (!items.length) return `${heading}\n\nNo articles found. Browse ${SITE_URL}/blog or the RSS feed ${RSS_URL}.`;
  const lines = items.map((e, i) => `${i + 1}. [${e.title}](${e.url}) (${e.date ?? 'undated'}${e.topic ? `, ${e.topic}` : ''})\n   ${e.description}`);
  return `${heading}\n\n${lines.join('\n')}`;
}

function result(text, structured) {
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

function toolError(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

// ---------- server ----------

class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export function createMcpServer({ store = createNotesStore(), log = () => {} } = {}) {
  async function callTool(name, args = {}) {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new RpcError(-32602, 'arguments must be an object');
    switch (name) {
      case 'search_posts': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) return toolError('search_posts needs a non-empty "query" string.');
        const items = await store.search({ query, limit: args.limit ?? 10, includeBody: args.include_body === true });
        return result(listMarkdown(`Articles matching "${query}" on shubhamnigam.com:`, items), { query, count: items.length, results: items.map(brief) });
      }
      case 'list_latest_posts': {
        const topic = typeof args.topic === 'string' && args.topic.trim() ? args.topic.trim() : undefined;
        const items = await store.latest({ limit: args.limit ?? 10, topic });
        return result(listMarkdown(`Latest articles${topic ? ` on "${topic}"` : ''} on shubhamnigam.com:`, items), { topic: topic ?? null, count: items.length, results: items.map(brief) });
      }
      case 'get_post': {
        const ref = typeof args.slug_or_url === 'string' ? args.slug_or_url.trim() : '';
        if (!ref) return toolError('get_post needs "slug_or_url".');
        let post;
        try {
          post = await store.getPost({ slugOrUrl: ref, maxChars: args.max_chars ?? 20000 });
        } catch (err) {
          return toolError(err.message);
        }
        if (!post) return toolError(`No article found for "${ref}". Use search_posts or list_latest_posts to find the slug.`);
        const header = `# ${post.title}\n\nURL: ${post.url}\nPublished: ${post.date ?? 'unknown'}${post.updated ? `\nUpdated: ${post.updated}` : ''}\nTopic: ${post.topic ?? 'n/a'}${post.tags?.length ? `\nTags: ${post.tags.join(', ')}` : ''}\nAuthor: Shubham Nigam\n\n> ${post.description}\n\n---\n\n`;
        return result(header + post.text, { ...brief(post), updated: post.updated ?? null, author: 'Shubham Nigam', truncated: post.truncated, text: post.text });
      }
      case 'list_topics': {
        const t = await store.topics();
        const text = `Topics on shubhamnigam.com:\n\n${t.topics.map((x) => `- ${x.name} (${x.count}): ${x.url}`).join('\n')}\n\nCommon tags: ${t.tags.map((x) => `${x.name} (${x.count})`).join(', ') || 'none'}`;
        return result(text, t);
      }
      default:
        throw new RpcError(-32602, `Unknown tool: ${name}`);
    }
  }

  async function dispatch(method, params = {}) {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
        return {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        };
      }
      case 'server/discover':
        return {
          supportedVersions: [...STATELESS_PROTOCOL_VERSIONS, ...SUPPORTED_PROTOCOL_VERSIONS],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: TOOLS };
      case 'tools/call': {
        if (!params || typeof params.name !== 'string') throw new RpcError(-32602, 'tools/call needs params.name');
        try {
          return await callTool(params.name, params.arguments ?? {});
        } catch (err) {
          if (err instanceof RpcError) throw err;
          log(`tool ${params.name} failed: ${err.message}`);
          return toolError(`Could not reach shubhamnigam.com: ${err.message}`);
        }
      }
      case 'resources/list':
        return { resources: [] };
      case 'resources/templates/list':
        return { resourceTemplates: [] };
      case 'prompts/list':
        return { prompts: [] };
      default:
        throw new RpcError(-32601, `Method not found: ${method}`);
    }
  }

  /**
   * Handle one parsed JSON-RPC message (or a batch array).
   * Returns the response object/array, or null when no response is due (notifications, responses).
   */
  async function handleMessage(msg) {
    if (Array.isArray(msg)) {
      if (!msg.length) return errorResponse(null, -32600, 'Invalid Request: empty batch');
      const out = (await Promise.all(msg.map(handleMessage))).filter(Boolean);
      return out.length ? out : null;
    }
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return errorResponse(msg?.id ?? null, -32600, 'Invalid Request');
    const isRequest = typeof msg.method === 'string' && msg.id !== undefined && msg.id !== null;
    const isNotification = typeof msg.method === 'string' && (msg.id === undefined || msg.id === null);
    if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...
    if (!isRequest) return null; // a response from the client: nothing to do (we never send requests)
    try {
      let res = await dispatch(msg.method, msg.params);
      // Stateless-revision clients send their version in _meta and expect resultType + serverInfo.
      if (msg.params?._meta?.[META_VERSION_KEY]) res = { resultType: 'complete', ...res, _meta: { ...(res._meta || {}), 'io.modelcontextprotocol/serverInfo': SERVER_INFO } };
      return { jsonrpc: '2.0', id: msg.id, result: res };
    } catch (err) {
      const code = err instanceof RpcError ? err.code : -32603;
      return errorResponse(msg.id, code, err.message, err.data);
    }
  }

  return { handleMessage, callTool };
}

export function errorResponse(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id, error };
}
