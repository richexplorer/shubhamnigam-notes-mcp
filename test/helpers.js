import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

// Offline stand-in for fetch: serves saved copies of the live site (captured 2026-12-30).
const ROUTES = {
  'https://www.shubhamnigam.com/rss.xml': 'rss.xml',
  'https://www.shubhamnigam.com/sitemap-0.xml': 'sitemap-0.xml',
  'https://www.shubhamnigam.com/blog/confusedtcp-linux-kernel-cve-2026-157840': 'post-confusedtcp.html',
  'https://www.shubhamnigam.com/guides/mcp-architecture-stateful-agents-2026': 'guide-mcp-architecture.html',
};

export function fakeFetch() {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    const name = ROUTES[String(url)];
    if (!name) return new Response('not found', { status: 404 });
    return new Response(fixture(name), { status: 200 });
  };
  fn.calls = calls;
  return fn;
}
