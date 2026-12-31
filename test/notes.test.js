import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalUrl, parseRss, parseSitemap, extractArticleText, parsePageMeta, createNotesStore, decodeEntities } from '../src/notes.js';
import { fakeFetch } from './helpers.js';

const rss = readFileSync(new URL('./fixtures/rss.xml', import.meta.url), 'utf8');
const post = readFileSync(new URL('./fixtures/post-confusedtcp.html', import.meta.url), 'utf8');

test('canonicalUrl normalises to the www host and rejects other hosts', () => {
  assert.equal(canonicalUrl('https://shubhamnigam.com/blog/foo.html'), 'https://www.shubhamnigam.com/blog/foo');
  assert.equal(canonicalUrl('/blog/foo/'), 'https://www.shubhamnigam.com/blog/foo');
  assert.equal(canonicalUrl('https://www.shubhamnigam.com/'), 'https://www.shubhamnigam.com');
  assert.equal(canonicalUrl('https://evil.example/blog/foo'), null);
  assert.equal(canonicalUrl('http://169.254.169.254/latest'), null);
});

test('decodeEntities handles named and numeric entities', () => {
  assert.equal(decodeEntities('AI &amp; ML &#38; &#x2014; it&apos;s'), "AI & ML & — it's");
});

test('parseRss reads every item with topic and tags', () => {
  const posts = parseRss(rss);
  assert.equal(posts.length, 24);
  for (const p of posts) {
    assert.match(p.url, /^https:\/\/www\.shubhamnigam\.com\/blog\/[a-z0-9-]+$/);
    assert.ok(p.title && p.description && p.topic, p.url);
    assert.match(p.date, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.equal(posts[0].slug, 'confusedtcp-linux-kernel-cve-2026-157840');
  assert.equal(posts[0].topic, 'AI News Analysis');
  assert.ok(posts[0].tags.includes('linux kernel'));
});

test('parseSitemap returns canonical URLs', () => {
  const urls = parseSitemap(readFileSync(new URL('./fixtures/sitemap-0.xml', import.meta.url), 'utf8'));
  assert.ok(urls.includes('https://www.shubhamnigam.com/guides/mcp-architecture-stateful-agents-2026'));
  assert.ok(urls.every((u) => u.startsWith('https://www.shubhamnigam.com')));
});

test('article text keeps headings and drops site chrome', () => {
  const text = extractArticleText(post);
  assert.ok(text.length > 3000);
  assert.match(text, /^## How the bug works$/m);
  assert.match(text, /^## Sources$/m);
  assert.doesNotMatch(text, /<[a-z]/i);
  assert.doesNotMatch(text, /Skip to content|nl-title/);
  assert.doesNotMatch(text, /iptables[^\n]*\n[a-z]/); // no hard-wrapped source lines inside paragraphs
});

test('page meta keeps apostrophes in descriptions', () => {
  const guide = readFileSync(new URL('./fixtures/guide-mcp-architecture.html', import.meta.url), 'utf8');
  const meta = parsePageMeta(guide);
  assert.match(meta.description, /^How MCP's host, client and server/);
  assert.equal(meta.date, '2026-12-17');
  assert.equal(meta.topicSlug, 'agents');
});

test('store: latest, topic filter, search, get_post, topics', async () => {
  const fetchImpl = fakeFetch();
  const store = createNotesStore({ fetchImpl });

  const latest = await store.latest({ limit: 5 });
  assert.equal(latest.length, 5);
  const dates = latest.map((e) => e.date);
  assert.deepEqual(dates, [...dates].sort().reverse());

  const agents = await store.latest({ limit: 50, topic: 'agents' });
  assert.ok(agents.length >= 2);
  assert.ok(agents.every((e) => e.topic === 'Agents' || e.tags.includes('agents')));
  // The guide from the sitemap is indexed as a reference page with its topic.
  assert.ok(agents.some((e) => e.kind === 'reference' && e.url.endsWith('/guides/mcp-architecture-stateful-agents-2026')));

  const byTag = await store.latest({ limit: 50, topic: 'mcp' });
  assert.ok(byTag.length >= 1);

  const hits = await store.search({ query: 'MCP stateless', limit: 3 });
  assert.ok(hits.length >= 1);
  assert.match(hits[0].title, /MCP/);

  assert.deepEqual(await store.search({ query: 'zzzz-no-such-term' }), []);

  const full = await store.getPost({ slugOrUrl: 'https://shubhamnigam.com/blog/confusedtcp-linux-kernel-cve-2026-157840.html' });
  assert.equal(full.url, 'https://www.shubhamnigam.com/blog/confusedtcp-linux-kernel-cve-2026-157840');
  assert.match(full.text, /How the bug works/);
  assert.equal(full.truncated, false);

  const short = await store.getPost({ slugOrUrl: 'confusedtcp-linux-kernel-cve-2026-157840', maxChars: 1000 });
  assert.equal(short.truncated, true);

  assert.equal(await store.getPost({ slugOrUrl: 'no-such-post' }), null);
  await assert.rejects(store.getPost({ slugOrUrl: 'https://example.com/x' }), /Only URLs on shubhamnigam.com/);

  const t = await store.topics();
  assert.ok(t.topics.find((x) => x.name === 'Agents' && x.url === 'https://www.shubhamnigam.com/topics/agents'));

  // Index is cached: RSS fetched once across all calls.
  assert.equal(fetchImpl.calls.filter((u) => u.endsWith('/rss.xml')).length, 1);
});

test('store: search can include article bodies', async () => {
  const store = createNotesStore({ fetchImpl: fakeFetch() });
  const hits = await store.search({ query: 'iptables', includeBody: true });
  assert.ok(hits.some((h) => h.slug === 'confusedtcp-linux-kernel-cve-2026-157840'));
});
