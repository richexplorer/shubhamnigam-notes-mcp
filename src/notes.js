// Read-only data layer for Shubham Nigam's articles.
// Sources: the public RSS feed and sitemap of https://www.shubhamnigam.com,
// plus the article page itself when the full text is requested.
// Zero dependencies: uses the global fetch (Node 18+).

export const SITE_URL = 'https://www.shubhamnigam.com';
export const RSS_URL = `${SITE_URL}/rss.xml`;
export const SITEMAP_URL = `${SITE_URL}/sitemap-0.xml`;

const ALLOWED_HOSTS = new Set(['www.shubhamnigam.com', 'shubhamnigam.com']);
// Sitemap paths that are long-form content (blog posts are covered by RSS).
const REFERENCE_PREFIXES = ['/guides/', '/benchmarks/', '/reading-list/'];
const USER_AGENT = 'shubhamnigam-notes-mcp/1.0 (+https://www.shubhamnigam.com/mcp)';
const INDEX_TTL_MS = 10 * 60 * 1000;
const PAGE_TTL_MS = 30 * 60 * 1000;
const MAX_PAGES_CACHED = 100;

// ---------- small helpers ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', times: '×', middot: '·' };

export function decodeEntities(s = '') {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function stripCdata(s = '') {
  return s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decodeEntities(stripCdata(m[1])).trim() : '';
}

function tags(xml, name) {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi'))].map((m) =>
    decodeEntities(stripCdata(m[1])).trim(),
  );
}

export function slugify(s) {
  return s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Canonical www URL for a path or URL on shubhamnigam.com, or null if it is off-site. */
export function canonicalUrl(input) {
  let u;
  try {
    u = new URL(input, SITE_URL);
  } catch {
    return null;
  }
  if (!ALLOWED_HOSTS.has(u.hostname)) return null;
  let p = u.pathname.replace(/\.html$/, '').replace(/(^|\/)index$/, '$1');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return `${SITE_URL}${p === '/' ? '' : p}`;
}

function slugFromUrl(url) {
  return new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
}

// ---------- parsing ----------

/** Parse the site's RSS 2.0 feed into post records. First <category> is the site topic, the rest are tags. */
export function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => {
    const item = m[1];
    const url = canonicalUrl(tag(item, 'link'));
    const cats = tags(item, 'category');
    const pub = tag(item, 'pubDate');
    const date = pub ? new Date(pub) : null;
    return {
      kind: 'post',
      title: tag(item, 'title'),
      url,
      slug: url ? slugFromUrl(url) : '',
      date: date && !Number.isNaN(date.valueOf()) ? date.toISOString().slice(0, 10) : null,
      description: tag(item, 'description'),
      topic: cats[0] ?? null,
      tags: cats.slice(1),
    };
  }).filter((p) => p.url);
}

export function parseSitemap(xml) {
  return tags(xml, 'loc').map(canonicalUrl).filter(Boolean);
}

function metaContent(html, attr, value) {
  const re = new RegExp(`<meta[^>]*${attr}=["']${value}["'][^>]*>`, 'i');
  const tagStr = html.match(re)?.[0];
  const c = tagStr?.match(/content=(["'])([\s\S]*?)\1/i);
  return c ? decodeEntities(c[2]).trim() : '';
}

/** Title, description, dates and topic from an article page's <head>. */
export function parsePageMeta(html) {
  const rawTitle = decodeEntities(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  const h1 = htmlToText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '').trim();
  const published = metaContent(html, 'property', 'article:published_time');
  const modified = metaContent(html, 'property', 'article:modified_time');
  return {
    title: h1 || rawTitle.replace(/\s*\|\s*Shubham Nigam\s*$/, ''),
    description: metaContent(html, 'name', 'description'),
    date: published ? published.slice(0, 10) : null,
    updated: modified ? modified.slice(0, 10) : null,
    topicSlug: html.match(/<article[^>]*data-topic=["']([^"']+)["']/i)?.[1] ?? null,
    tags: [...html.matchAll(/<meta[^>]*property=["']article:tag["'][^>]*content=["']([^"']*)["']/gi)].map((m) => decodeEntities(m[1])),
  };
}

/** Convert an HTML fragment to readable plain text with light Markdown (headings, lists, links). */
export function htmlToText(html) {
  // Keep <pre> blocks verbatim; collapse all other whitespace (source line wraps) to spaces.
  const pres = [];
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|noscript|template|button|form|iframe)[\s\S]*?<\/\1>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => {
      pres.push(decodeEntities(code.replace(/<[^>]+>/g, '')).replace(/\n+$/, ''));
      return `\n\n\u0000PRE${pres.length - 1}\u0000\n\n`;
    })
    .replace(/\s+/g, ' ');
  s = s
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n\n${'#'.repeat(Math.max(2, Number(n)))} ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, t) => {
      const text = t.replace(/<[^>]+>/g, '').trim();
      if (!text) return '';
      if (href.startsWith('#')) return text;
      const abs = href.startsWith('/') ? `${SITE_URL}${href}` : href;
      return `[${text}](${abs})`;
    })
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|ul|ol|table|blockquote|pre|figure|header|footer|dl)>/gi, '\n\n')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(tr|dt|dd)>/gi, '\n')
    .replace(/<\/t[hd]>/gi, ' | ')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s)
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s*\u0000PRE(\d+)\u0000\s*/g, (_, i) => `\n\n\`\`\`\n${pres[Number(i)]}\n\`\`\`\n\n`)
    .trim();
}

/** Extract the article body text from a full page. */
export function extractArticleText(html) {
  const article = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? '';
  // Drop the article's own header (title, lede, byline): get_post returns those as fields.
  return htmlToText(article.replace(/<header[\s\S]*?<\/header>/i, ''));
}

// ---------- search ----------

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'with', 'how', 'what', 'why', 'does', 'do', 'about']);

function tokens(s) {
  return s.toLowerCase().split(/[^a-z0-9.+-]+/).map((t) => t.replace(/^[.+-]+|[.+-]+$/g, '')).filter((t) => t && !STOP.has(t));
}

export function scoreEntry(entry, query, body = '') {
  const q = query.toLowerCase().trim();
  const qt = tokens(q);
  if (!qt.length) return 0;
  const title = entry.title.toLowerCase();
  const desc = (entry.description || '').toLowerCase();
  const meta = [entry.topic || '', ...(entry.tags || []), entry.slug || ''].join(' ').toLowerCase();
  const text = body.toLowerCase();
  let score = 0;
  let matched = 0;
  for (const t of qt) {
    let hit = false;
    if (title.includes(t)) { score += 5; hit = true; }
    if (meta.includes(t)) { score += 3; hit = true; }
    if (desc.includes(t)) { score += 2; hit = true; }
    if (text && text.includes(t)) { score += Math.min(3, text.split(t).length - 1) * 0.5; hit = true; }
    if (hit) matched += 1;
  }
  if (matched === 0) return 0;
  if (qt.length > 1 && (title.includes(q) || desc.includes(q))) score += 6;
  return score * (matched / qt.length);
}

// ---------- store ----------

export function createNotesStore({ fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = 10000 } = {}) {
  let index = null;
  let indexAt = 0;
  let indexPromise = null;
  const pages = new Map(); // url -> { at, html }

  async function get(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xml;q=0.9,*/*;q=0.8' }, signal: ctrl.signal });
      if (!res.ok) throw new Error(`GET ${url} returned HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  async function page(url) {
    const hit = pages.get(url);
    if (hit && now() - hit.at < PAGE_TTL_MS) return hit.html;
    const html = await get(url);
    if (pages.size >= MAX_PAGES_CACHED) pages.delete(pages.keys().next().value);
    pages.set(url, { at: now(), html });
    return html;
  }

  async function buildIndex() {
    const [rssXml, sitemapXml] = await Promise.all([get(RSS_URL), get(SITEMAP_URL).catch(() => '')]);
    const posts = parseRss(rssXml);
    const known = new Set(posts.map((p) => p.url));
    const refUrls = parseSitemap(sitemapXml)
      .filter((u) => !known.has(u) && REFERENCE_PREFIXES.some((pre) => new URL(u).pathname.startsWith(pre)))
      .slice(0, 25);
    const refs = await Promise.all(
      refUrls.map(async (url) => {
        try {
          const meta = parsePageMeta(await page(url));
          return {
            kind: 'reference',
            title: meta.title,
            url,
            slug: slugFromUrl(url),
            date: meta.date,
            description: meta.description,
            topic: topicNameFromSlug(meta.topicSlug, posts),
            tags: meta.tags,
            section: new URL(url).pathname.split('/')[1],
          };
        } catch {
          return null;
        }
      }),
    );
    const all = [...posts, ...refs.filter(Boolean)];
    all.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return all;
  }

  function topicNameFromSlug(slug, posts) {
    if (!slug) return null;
    return posts.find((p) => p.topic && slugify(p.topic) === slug)?.topic ?? slug;
  }

  async function entries() {
    if (index && now() - indexAt < INDEX_TTL_MS) return index;
    if (!indexPromise) {
      indexPromise = buildIndex()
        .then((r) => { index = r; indexAt = now(); return r; })
        .finally(() => { indexPromise = null; });
    }
    try {
      return await indexPromise;
    } catch (err) {
      if (index) return index; // serve stale data rather than fail
      throw err;
    }
  }

  function matchesTopic(entry, topic) {
    const t = slugify(topic);
    return [entry.topic, ...(entry.tags || [])].filter(Boolean).some((x) => slugify(x) === t);
  }

  function resolve(all, slugOrUrl) {
    const s = String(slugOrUrl || '').trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s) || s.startsWith('/') || s.includes('shubhamnigam.com')) {
      const url = canonicalUrl(/^https?:/i.test(s) || s.startsWith('/') ? s : `https://${s}`);
      if (!url) return { error: 'Only URLs on shubhamnigam.com are supported.' };
      return all.find((e) => e.url === url) ?? null;
    }
    const slug = s.replace(/\.html$/, '');
    return all.find((e) => e.slug === slug) ?? null;
  }

  return {
    async latest({ limit = 10, topic } = {}) {
      let all = await entries();
      if (topic) all = all.filter((e) => matchesTopic(e, topic));
      return all.slice(0, clamp(limit, 1, 50));
    },

    async search({ query, limit = 10, includeBody = false } = {}) {
      const all = await entries();
      const bodies = new Map();
      if (includeBody) {
        await Promise.all(all.map(async (e) => {
          try { bodies.set(e.url, extractArticleText(await page(e.url))); } catch { /* skip */ }
        }));
      }
      return all
        .map((e) => ({ entry: e, score: scoreEntry(e, query, bodies.get(e.url) || '') }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score || (b.entry.date || '').localeCompare(a.entry.date || ''))
        .slice(0, clamp(limit, 1, 50))
        .map((r) => ({ ...r.entry, score: Math.round(r.score * 10) / 10 }));
    },

    async getPost({ slugOrUrl, maxChars = 20000 } = {}) {
      const all = await entries();
      const entry = resolve(all, slugOrUrl);
      if (!entry) return null;
      if (entry.error) throw new Error(entry.error);
      const html = await page(entry.url);
      const meta = parsePageMeta(html);
      let text = extractArticleText(html);
      const max = clamp(maxChars, 1000, 100000);
      const truncated = text.length > max;
      if (truncated) text = `${text.slice(0, max)}\n\n[truncated: read the full article at ${entry.url}]`;
      return { ...entry, updated: meta.updated, text, truncated };
    },

    async topics() {
      const all = await entries();
      const topicCounts = new Map();
      const tagCounts = new Map();
      for (const e of all) {
        if (e.topic) topicCounts.set(e.topic, (topicCounts.get(e.topic) || 0) + 1);
        for (const t of e.tags || []) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
      return {
        topics: [...topicCounts].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({
          name, slug: slugify(name), count, url: `${SITE_URL}/topics/${slugify(name)}`,
        })),
        tags: [...tagCounts].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40)
          .map(([name, count]) => ({ name, count })),
      };
    },
  };
}

function clamp(n, lo, hi) {
  const x = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : lo;
  return Math.min(hi, Math.max(lo, x));
}
