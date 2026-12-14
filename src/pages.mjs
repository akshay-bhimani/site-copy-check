// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Phase one of the site copy check: decide which pages to proofread, then fetch them.
// Public web only: it needs no WordPress or admin access to the site.
//
// The rule everything below is built around: a site
// is never reported as checked on the strength of pages that were not looked at. A
// sitemap that returns 200 and looks fine can still list a handful of pages, and a run
// that trusted it would find nothing and call the site clean. That is worse than failing
// loudly, so every doubt about a sitemap resolves to crawling instead, every shortfall (a
// cap hit, a page that failed, a crawl that found one page) is said in plain words, and a
// page that cannot be fetched is returned with its reason, never dropped.
//
// No XML or HTML parser dependency: sitemaps and
// anchors are narrow, well-known shapes, and a regular expression is proportionate. The
// price is that a hostile or exotic document can be misread; the cost of that is a page
// missing from a crawl that already says it may not be complete.

const USER_AGENT = 'site-copy-check/1.0 (site copy check)';
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_PAGES = 60;
const DEFAULT_CONCURRENCY = 4;
const ONE_DAY = 86_400_000;

// A site with fewer than this many sitemap URLs is not a site we have mapped.
const MIN_SITEMAP_URLS = 3;
// A sitemap whose every page was "last modified" on one date, longer ago than this, was
// typed by hand once and forgotten. A real site that stopped changing for three months
// loses nothing by being crawled instead.
const STALE_LASTMOD_DAYS = 90;

// Yoast (what the WordPress sites here run) serves the index at /sitemap_index.xml and
// redirects /sitemap.xml to it; a hand-written one lives at /sitemap.xml. First one that
// lists any URL is the sitemap.
const SITEMAP_PATHS = ['/sitemap_index.xml', '/sitemap.xml'];

// --- text helpers ---------------------------------------------------------------

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text) {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function whyFailed(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timed out';
  const reason = err?.cause?.code ?? err?.code ?? err?.message;
  const text = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return text || 'unknown error';
}

function assertNow(now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError('now must be a valid Date');
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// --- sitemaps -------------------------------------------------------------------

function tagText(block, tag) {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  if (!m) return null;
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(m[1]);
  return (cdata ? cdata[1] : decodeEntities(m[1])).trim();
}

const isIndex = (xml) => /<sitemapindex\b/i.test(String(xml ?? ''));

// [{loc, lastmod}] from a urlset or a sitemapindex, in document order. `lastmod` is the
// raw string or null. Only a bare <loc> counts: Yoast nests <image:image><image:loc>
// inside every <url>, and those are pictures, not pages.
export function parseSitemap(xml) {
  const entries = [];
  for (const [, block] of String(xml ?? '').matchAll(/<(?:url|sitemap)\s*>([\s\S]*?)<\/(?:url|sitemap)\s*>/gi)) {
    const loc = tagText(block, 'loc');
    if (loc) entries.push({ loc, lastmod: tagText(block, 'lastmod') || null });
  }
  return entries;
}

const utcDay = (ms) => Math.floor(ms / ONE_DAY);

// Whether a sitemap can be taken as the list of the site's pages. Three ways it cannot,
// each aimed at a sitemap that returns 200 and looks fine: too few URLs to be a map of
// anything; no lastmod on any entry (nothing maintains it, so nothing keeps it current);
// or one date on every entry that is long past (a sitemap typed by hand, once). The same date
// is compared by calendar day, so "2026-04-02" and "2026-04-02T09:00:00+00:00" are one
// date. A lastmod that cannot be read as a date never triggers the stale rule: doubt
// about the rule's own input is not evidence of a stale sitemap.
export function isSitemapReliable(entries, now) {
  assertNow(now);
  const list = Array.isArray(entries) ? entries : [];
  if (list.length < MIN_SITEMAP_URLS) {
    return { reliable: false, reason: `it lists only ${plural(list.length, 'page')} (fewer than ${MIN_SITEMAP_URLS})` };
  }
  const dated = list.filter((e) => e.lastmod);
  if (dated.length === 0) {
    return { reliable: false, reason: 'no page in it carries a last-modified date, so nothing shows it is kept up to date' };
  }
  // A date that cannot be read is not a pass. The stale rule cannot run on it, and a
  // hand-typed sitemap, the thing the rule exists for, is where a malformed date turns up.
  const times = dated.map((e) => Date.parse(e.lastmod));
  const bad = dated.find((_, i) => Number.isNaN(times[i]));
  if (bad) return { reliable: false, reason: `a last-modified date in it could not be read ("${String(bad.lastmod).slice(0, 40)}"), so its dates cannot be trusted` };
  if (dated.length === list.length) {
    const days = new Set(times.map(utcDay));
    if (days.size === 1) {
      const [day] = days;
      const age = utcDay(now.getTime()) - day;
      if (age > STALE_LASTMOD_DAYS) {
        const date = new Date(day * ONE_DAY).toISOString().slice(0, 10);
        return { reliable: false, reason: `every page in it has the same last-modified date (${date}, ${age} days ago), which looks hand-written and out of date` };
      }
    }
  }
  return { reliable: true, reason: null };
}

// --- urls -----------------------------------------------------------------------

// Not pages a person proofreads. Files by extension; and the WordPress and Cloudflare
// endpoints that sit on the same host but answer with feeds, JSON, redirects or
// interstitials. A homepage behind Cloudflare links /cdn-cgi/l/email-protection#...
// for every address on it; without this each would be fetched and reported as a failed page. The feed
// paths are anchored to the root (/feed/, /comments/feed/): a feed segment deeper in a
// path is as likely to be a page about animal feed as a feed, and a real feed that slips
// through is not lost silently, it comes back from fetchPages as "not an HTML page".
const FILE_PATH = /\.(?:pdf|docx?|xlsx?|pptx?|csv|zip|rar|gz|jpe?g|png|gif|webp|avif|svg|ico|bmp|mp[34]|mov|avi|wav|css|js|json|xml|txt)$/i;
const SYSTEM_PATH = /(?:^|\/)(?:cdn-cgi|wp-admin|wp-json|wp-includes)(?:\/|$)|^\/(?:comments\/)?feed\/?$|\/(?:wp-login|xmlrpc)\.php$/i;

// www.example.com and example.com are one site; a sitemap that lists the other spelling
// than the one asked for must not look like it has no pages.
const bareHost = (hostname) => hostname.toLowerCase().replace(/^www\./, '');

// An absolute http(s) URL on the same site with no fragment or query, or null. Queries
// are dropped so ?utm_source and ?page=2 variants of a page are one page. The host is
// rewritten to the base's own spelling (www or not): otherwise the two spellings of one
// page are two entries, spending the page cap twice and reporting every finding twice.
function normalize(raw, base) {
  let url;
  let from;
  try {
    from = new URL(base);
    url = new URL(String(raw).trim(), from);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (bareHost(url.hostname) !== bareHost(from.hostname)) return null;
  if (FILE_PATH.test(url.pathname) || SYSTEM_PATH.test(url.pathname)) return null;
  url.host = from.host;
  url.hash = '';
  url.search = '';
  return url.href;
}

// Same-site page links in an HTML document: absolute, de-duplicated, in document order.
export function extractLinks(html, baseUrl) {
  const seen = new Set();
  const links = [];
  for (const m of String(html ?? '').matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi)) {
    const raw = decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
    // A bare #anchor points back at the page it is on, which is not a link to anywhere new.
    const href = raw.startsWith('#') ? null : normalize(raw, baseUrl);
    if (href && !seen.has(href)) {
      seen.add(href);
      links.push(href);
    }
  }
  return links;
}

// --- fetching -------------------------------------------------------------------

const HTML_TYPE = /^(?:text\/html|application\/xhtml\+xml)$/;

function hostOf(url) {
  try {
    return bareHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

// One GET. Never throws. `{status, body, error}`, where `error` is a plain-words reason
// and `body` is null unless the answer was a 2xx we agreed to read. With `html`, a
// response that declares another content type is refused before its body is read: a PDF
// served from a page-like URL is not proofread, and not downloaded to find that out.
async function fetchText(url, { fetchImpl, timeoutMs, html }) {
  try {
    const res = await fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept: html ? 'text/html, */*;q=0.5' : 'application/xml, text/xml, */*;q=0.5' },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'follow',
    });
    if (!res) return { status: null, body: null, error: 'no response' };
    const status = res.status ?? null;
    if (!res.ok) return { status, body: null, error: `HTTP ${status}` };
    // redirect:'follow' will happily land on another domain, and whatever is there would
    // be proofread as this client's copy and reported under this client's URL.
    const landed = typeof res.url === 'string' && res.url ? hostOf(res.url) : null;
    if (landed && landed !== hostOf(url)) return { status, body: null, error: `redirected to another site (${landed})` };
    if (html) {
      const declared = String(res.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (declared && !HTML_TYPE.test(declared)) return { status, body: null, error: `skipped: not an HTML page (${declared})` };
    }
    const body = await res.text();
    if (html && !body.trim()) return { status, body: null, error: 'the page was empty' };
    return { status, body, error: null };
  } catch (err) {
    return { status: null, body: null, error: whyFailed(err) };
  }
}

// [{url, ok, status, html, error}] in the order the URLs were given, at most
// `concurrency` requests in flight so a client's site is not hammered. Never rejects: a
// page that fails comes back `ok: false` with its reason and the rest carry on.
// `prefetched` is an optional Map of url to a result this function already returned (the
// crawl's own reads): such a url is answered from it and not requested again, so a page
// is read once, by one view, and a client's server is not asked for it twice.
export async function fetchPages(urls, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, concurrency = DEFAULT_CONCURRENCY, prefetched } = {}) {
  const list = Array.isArray(urls) ? urls : [];
  const results = new Array(list.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= list.length) return;
      if (prefetched instanceof Map && prefetched.has(list[i])) {
        results[i] = prefetched.get(list[i]);
        continue;
      }
      const { status, body, error }= await fetchText(list[i], { fetchImpl, timeoutMs, html: true });
      results[i] = { url: list[i], ok: error === null, status, html: body, error };
    }
  };
  const width = Number.isInteger(concurrency) && concurrency >= 1 ? concurrency : DEFAULT_CONCURRENCY;
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, worker));
  return results;
}

// --- discovery ------------------------------------------------------------------

function originOf(host) {
  const text = String(host ?? '').trim();
  let url = null;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    // fall through to the error below
  }
  if (!url || !url.host) throw new TypeError(`host must be a hostname, got ${JSON.stringify(host)}`);
  return `https://${url.host}`;
}

// The site's pages as its sitemap lists them, or the plain-words reasons it cannot be
// used. A sitemap index is followed one level. If any child cannot be read, or is itself
// an index, the sitemap is incomplete, and a partial list of a site passes for the whole
// of it, so that is a problem rather than a smaller result.
async function readSitemap(origin, options) {
  const tried = [];
  for (const path of SITEMAP_PATHS) {
    const url = origin + path;
    const got = await fetchText(url, options);
    if (got.error) {
      tried.push(`${path}: ${got.error}`);
      continue;
    }
    const entries = parseSitemap(got.body);
    if (entries.length === 0) {
      tried.push(`${path}: no URLs in it`);
      continue;
    }

    const problems = [];
    let listed = entries;
    if (isIndex(got.body)) {
      listed = [];
      const children = [...new Set(entries.map((e) => sameSiteLoc(e.loc, origin)).filter(Boolean))];
      for (const child of children) {
        const sub = await fetchText(child, options);
        if (sub.error) problems.push(`${child} could not be read (${sub.error})`);
        else if (isIndex(sub.body)) problems.push(`${child} is another sitemap index, which is not followed`);
        else listed.push(...parseSitemap(sub.body));
      }
    }

    const seen = new Map();
    for (const e of listed) {
      const loc = normalize(e.loc, origin + '/');
      if (loc && !seen.has(loc)) seen.set(loc, { loc, lastmod: e.lastmod });
    }
    return { found: true, url, entries: [...seen.values()], problems };
  }
  return { found: false, tried };
}

// A sitemap-index child is an .xml file, which `normalize` refuses as a page.
function sameSiteLoc(loc, origin) {
  try {
    const url = new URL(loc.trim(), origin + '/');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (bareHost(url.hostname) !== bareHost(new URL(origin).hostname)) return null;
    url.host = new URL(origin).host;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

// Breadth-first from the homepage: every page one click away before any two clicks away,
// so a cap keeps the pages a visitor reaches first. A page's own failure does not stop
// the crawl, and a failed page stays in the list so the fetch stage reports it by name.
// What a failed page links to is never discovered, so failures are counted and carried
// out: otherwise a transient 500 on /blog/ drops every post under it without a word.
// `pages` holds every read, for fetchPages to reuse.
async function crawl(origin, { fetchImpl, timeoutMs, maxPages }) {
  const home = origin + '/';
  const order = [home];
  const queued = new Set(order);
  const pages = new Map();
  const failed = [];
  let truncated = false;
  let homeProblem = null;
  for (let done = 0; done < order.length; ) {
    const batch = order.slice(done);
    const results = await fetchPages(batch, { fetchImpl, timeoutMs });
    done += batch.length;
    results.forEach((p, i) => {
      pages.set(batch[i], p);
      if (!p.ok) {
        if (batch[i] === home) homeProblem = p.error;
        else failed.push({ url: batch[i], error: p.error });
        return;
      }
      for (const link of extractLinks(p.html, batch[i])) {
        if (queued.has(link)) continue;
        if (order.length >= maxPages) {
          truncated = true;
          continue;
        }
        queued.add(link);
        order.push(link);
      }
    });
  }
  return { urls: order, truncated, homeProblem, failed, pages };
}

// Which URLs to check. `host` is a bare hostname. Resolves to
//   urls    absolute page URLs, at most maxPages
//   source  'sitemap' when a sitemap was trusted, otherwise 'crawl'
//   notes   plain sentences for the report: the route taken, why a sitemap was not
//           trusted, and anything that means the list may not be the whole site
//   pages   Map of url to the fetchPages-shaped result the crawl already read; empty on
//           the sitemap route. Pass it to fetchPages as `prefetched`.
// The sitemap is used only when it passes isSitemapReliable and every part of it was
// read; anything else is crawled. Rejects only for a bad `host`, `now` or `maxPages`,
// which are mistakes in the caller (a cap of 0 would read as "nothing to find"); a site
// misbehaving never rejects.
export async function discoverUrls(host, { fetchImpl = fetch, now, maxPages = DEFAULT_MAX_PAGES, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  assertNow(now);
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new TypeError(`maxPages must be a whole number of at least 1, got ${maxPages}`);
  const origin = originOf(host);
  const options = { fetchImpl, timeoutMs };
  const notes = [];

  const sitemap = await readSitemap(origin, options);
  if (sitemap.found) {
    const verdict = sitemap.problems.length ? { reliable: false, reason: `${sitemap.problems.join('; ')}, so it is incomplete` } : isSitemapReliable(sitemap.entries, now);
    if (verdict.reliable) {
      const all = sitemap.entries.map((e) => e.loc);
      const urls = all.slice(0, maxPages);
      notes.push(`Pages came from the sitemap at ${sitemap.url}, which lists ${plural(all.length, 'page')}.`);
      if (all.length > urls.length) notes.push(`Only the first ${maxPages} are being checked; ${all.length - urls.length} more are not checked.`);
      return { urls, source: 'sitemap', notes, pages: new Map() };
    }
    notes.push(`The sitemap at ${sitemap.url} was not trusted: ${verdict.reason}. Crawled internal links from the homepage instead.`);
  } else {
    notes.push(`No sitemap found (${sitemap.tried.join('; ')}). Crawled internal links from the homepage instead.`);
  }

  const found = await crawl(origin, { ...options, maxPages });
  notes.push(`The crawl found ${plural(found.urls.length, 'page')}.`);
  if (found.homeProblem) notes.push(`The homepage could not be fetched (${found.homeProblem}), so no links could be followed from it.`);
  if (found.failed.length) {
    const [first] = found.failed;
    notes.push(`${plural(found.failed.length, 'page')} could not be read during the crawl, so links on ${found.failed.length === 1 ? 'it were' : 'them were'} not followed (first: ${first.url}, ${first.error}).`);
  }
  if (found.truncated) notes.push(`The crawl stopped at ${maxPages} pages; the site has more pages that are not checked.`);
  else if (found.urls.length < MIN_SITEMAP_URLS) notes.push(`Only ${plural(found.urls.length, 'page')} could be reached by links, so the site may have pages that are not linked in plain HTML and were not checked.`);
  return { urls: found.urls, source: 'crawl', notes, pages: found.pages };
}
