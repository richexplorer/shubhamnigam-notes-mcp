# shubhamnigam-notes-mcp

[![richexplorer/shubhamnigam-notes-mcp MCP server](https://glama.ai/mcp/servers/richexplorer/shubhamnigam-notes-mcp/badges/score.svg)](https://glama.ai/mcp/servers/richexplorer/shubhamnigam-notes-mcp)

**Shubham Nigam AI Tech Notes**: a read-only MCP server for the articles on shubhamnigam.com.

A small, read-only [Model Context Protocol](https://modelcontextprotocol.io) server for the articles on
**[shubhamnigam.com](https://www.shubhamnigam.com)**, Shubham Nigam's blog about AI agents and MCP, LLMs and
local models, inference infrastructure, research papers and security.

Your assistant (Claude, Cursor, VS Code and other MCP clients) can search the articles, list the newest ones and
read an article's full text. Every result includes the canonical `https://www.shubhamnigam.com/...` URL so the
assistant can cite it.

- Hosted endpoint (no sign-in): `https://www.shubhamnigam.com/api/mcp`. See the [MCP page](https://www.shubhamnigam.com/mcp)
- Data: the public [RSS feed](https://www.shubhamnigam.com/rss.xml), the [sitemap](https://www.shubhamnigam.com/sitemap-0.xml) and the article pages (read-only GETs)
- No runtime dependencies. Node.js 18 or newer.

## Tools

| Tool | Arguments | Returns |
|---|---|---|
| `search_posts` | `query`, `limit?` (default 10, max 50), `include_body?` (default false) | Matching articles ranked by title, topic/tag and description matches (optionally full text) |
| `list_latest_posts` | `limit?`, `topic?` | Newest articles first. `topic` matches a site topic (`Agents`, `LLMs`, `AI Infra`, `Research Papers`, `AI Tools`, `AI News Analysis`) or a tag (`mcp`, `local llm`) |
| `get_post` | `slug_or_url`, `max_chars?` (default 20000) | Title, URL, dates, description, topic, tags and the article text as plain text with light Markdown |
| `list_topics` | none | Topics with counts and topic page URLs, plus common tags |

All tools are annotated `readOnlyHint: true`. Results come back both as readable text and as `structuredContent`.

## Use the hosted server

**Claude Code**

```sh
claude mcp add --transport http shubhamnigam-notes https://www.shubhamnigam.com/api/mcp
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "shubhamnigam-notes": { "url": "https://www.shubhamnigam.com/api/mcp" } } }
```

**Claude Desktop**: add a custom connector with the URL above. Or, through the `mcp-remote` bridge in `claude_desktop_config.json`:

```json
{ "mcpServers": { "shubhamnigam-notes": { "command": "npx", "args": ["-y", "mcp-remote", "https://www.shubhamnigam.com/api/mcp"] } } }
```

## Run it locally (stdio)

```json
{
  "mcpServers": {
    "shubhamnigam-notes": { "command": "npx", "args": ["-y", "shubhamnigam-notes-mcp"] }
  }
}
```

> The package is **not published to npm yet**. Until it is, use one of these:
> - `"args": ["-y", "github:richexplorer/shubhamnigam-notes-mcp"]` (once this repo is public), or
> - a local clone: `"command": "node", "args": ["/path/to/shubhamnigam-notes-mcp/bin/cli.js"]`.

From a clone:

```sh
node bin/cli.js            # stdio
node bin/cli.js --http     # Streamable HTTP at http://127.0.0.1:3000/mcp  (--port, --host)
node bin/cli.js --help
```

## Try it on Glama

This server is listed on [Glama](https://glama.ai/mcp/servers/richexplorer/shubhamnigam-notes-mcp). There you can
browse its tools, check its quality score, and test it online with the [MCP Inspector](https://glama.ai/mcp/inspector)
before you install anything.

## Protocol notes

- Transports: stdio (newline-delimited JSON-RPC) and Streamable HTTP in **stateless** mode. POST returns
  `application/json`. Notifications get `202`. GET and DELETE get `405` (no server-initiated stream, no sessions).
  CORS is open.
- `initialize` negotiates `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`.
- Clients on the stateless 2026-07-28 revision are supported best-effort. Every method works without a handshake,
  `server/discover` is answered, and requests carrying `_meta["io.modelcontextprotocol/protocolVersion"]` get
  `resultType: "complete"`. This path has unit tests but has not been tried with a 2026-07-28 client.
- `get_post` only fetches pages on `shubhamnigam.com` that appear in the feed or sitemap, so it can't be used to
  fetch arbitrary URLs.
- Caching: the article index for 10 minutes, article pages for 30 minutes (in memory).

## Development

```sh
npm install          # dev dependency only: @modelcontextprotocol/sdk, for the live client check
npm test             # offline unit tests (fixtures captured from the live site)
npm run test:live    # official MCP SDK client against stdio + local HTTP, live site data
node scripts/sdk-client-check.mjs --url https://www.shubhamnigam.com/api/mcp   # check the hosted endpoint
```

The hosted endpoint on shubhamnigam.com runs this same code (vendored into the site's `api/_lib/`) as a Vercel function.

### MCP Registry

`server.json` describes the hosted (remote) server and can be published as-is with `mcp-publisher`. After the npm
package is published (`mcpName` is already set in `package.json`), add a `packages` entry:

```json
"packages": [
  { "registryType": "npm", "identifier": "shubhamnigam-notes-mcp", "version": "1.0.0", "transport": { "type": "stdio" } }
]
```

## License

MIT © Shubham Nigam. Article content belongs to its author and is not covered by this license. Please link to the
original article when you quote it.

Maintained by [Shubham Nigam](https://www.shubhamnigam.com/about), San Francisco · [shubhamnigam.com](https://www.shubhamnigam.com) · [RSS](https://www.shubhamnigam.com/rss.xml)
