import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSitemap, isSitemapReliable, discoverUrls, extractLinks, fetchPages } from '../src/pages.mjs';

// The two Globex fixtures are an invented homepage and sitemap in the shape WordPress emits
// (see fixtures/README.md). Everything else here is hand-written, because the cases that
// matter most (the stale sitemap, the 404) are ones no healthy site gives us. Nothing touches the network: every fetch is a fake.
const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const globexSitemap = fixture('globex-page-sitemap.xml');
const globexHome = fixture('globex-home.html');

const NOW = new Date('2026-10-30T04:00:00Z');
const HOST = 'globex.example.au';
const ORIGIN = `https://${HOST}`;

const reply = (body, type = 'text/html; charset=UTF-8') => ({
  ok: true,
  status: 200,
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : null) },
  text: async () => body,
});
const xml = (body) => reply(body, 'application/xml');
const httpError = (status) => ({ ok: false, status, headers: { get: () => null }, text: async () => '' });

// A fetch fake keyed by URL. A URL that is not listed throws, which the code under test
// sees as an unreachable page, so a stray request shows up in `seen` and in the result.
function fakeFetch(routes, seen = []) {
  return async (url, options) => {
    seen.push({ url: String(url), options });
    const route = routes[String(url)];
    if (route === undefined) throw new Error(`unexpected request to ${url}`);
    if (typeof route === 'function') return route(url, options);
    return typeof route === 'string' ? reply(route) : route;
  };
}

const urlset = (entries) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries
    .map(([loc, lastmod]) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`)
    .join('')}</urlset>`;

const sitemapIndex = (locs) =>
  `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((loc) => `<sitemap><loc>${loc}</loc><lastmod>2026-10-06T05:25:54+00:00</lastmod></sitemap>`)
    .join('')}</sitemapindex>`;

const page = (...hrefs) => `<html><body>${hrefs.map((h) => `<a href="${h}">x</a>`).join('')}</body></html>`;

// The hand-typed sitemap: a 200 response, plausible size, one hand-typed date everywhere.
const staleSitemap = urlset(Array.from({ length: 8 }, (_, i) => [`${ORIGIN}/stale-${i}/`, '2026-04-02']));

// --- parseSitemap ---------------------------------------------------------------

test('parseSitemap reads loc and lastmod, and a missing lastmod is null', () => {
  const entries = parseSitemap(
    urlset([
      [`${ORIGIN}/a/`, '2026-10-06T05:25:54+00:00'],
      [`${ORIGIN}/b/`, null],
    ]),
  );
  assert.deepEqual(entries, [
    { loc: `${ORIGIN}/a/`, lastmod: '2026-10-06T05:25:54+00:00' },
    { loc: `${ORIGIN}/b/`, lastmod: null },
  ]);
});

test('parseSitemap reads an SEO plugin\'s page sitemap: 27 pages, and image:loc is never mistaken for a page', () => {
  const entries = parseSitemap(globexSitemap);
  assert.equal(entries.length, 27);
  assert.equal(entries[0].loc, 'https://globex.example.au/');
  assert.equal(entries[0].lastmod, '2026-10-06T05:25:54+00:00');
  assert.ok(entries.every((e) => !/wp-content\/uploads/.test(e.loc)));
});

test('parseSitemap reads a sitemapindex the same way', () => {
  const entries = parseSitemap(sitemapIndex([`${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`]));
  assert.deepEqual(
    entries.map((e) => e.loc),
    [`${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`],
  );
});

test('parseSitemap decodes entities and CDATA in a loc, and copes with junk', () => {
  const entries = parseSitemap('<urlset><url><loc>https://x.com/a?b=1&amp;c=2</loc></url><url><loc><![CDATA[https://x.com/c/]]></loc></url><url><lastmod>2026-01-01</lastmod></url></urlset>');
  assert.deepEqual(entries, [
    { loc: 'https://x.com/a?b=1&c=2', lastmod: null },
    { loc: 'https://x.com/c/', lastmod: null },
  ]);
  assert.deepEqual(parseSitemap('<html><body>Not found</body></html>'), []);
  assert.deepEqual(parseSitemap(null), []);
});

// --- isSitemapReliable ----------------------------------------------------------

const entriesWith = (n, lastmod) =>
  Array.from({ length: n }, (_, i) => ({ loc: `${ORIGIN}/p${i}/`, lastmod: typeof lastmod === 'function' ? lastmod(i) : lastmod }));

test('a healthy sitemap is reliable', () => {
  const verdict = isSitemapReliable(parseSitemap(globexSitemap), NOW);
  assert.deepEqual(verdict, { reliable: true, reason: null });
});

test('one identical months-old lastmod on every entry is unreliable, and the reason names it', () => {
  const verdict = isSitemapReliable(entriesWith(12, '2026-04-02'), NOW);
  assert.equal(verdict.reliable, false);
  assert.match(verdict.reason, /same/i);
  assert.match(verdict.reason, /2026-04-02/);
});

test('the same lastmod is only a problem when it is old: identical but recent is reliable', () => {
  assert.equal(isSitemapReliable(entriesWith(12, '2026-10-20'), NOW).reliable, true);
});

test('"more than 90 days" is exclusive: exactly 90 days old passes, 91 does not', () => {
  assert.equal(isSitemapReliable(entriesWith(5, '2026-08-01'), NOW).reliable, true);
  assert.equal(isSitemapReliable(entriesWith(5, '2026-07-31'), NOW).reliable, false);
});

test('the same day written with different times still counts as one identical date', () => {
  const verdict = isSitemapReliable(entriesWith(4, (i) => `2026-04-02T0${i}:00:00+00:00`), NOW);
  assert.equal(verdict.reliable, false);
});

test('one entry that differs, or has no lastmod, is not the identical-date signature', () => {
  assert.equal(isSitemapReliable(entriesWith(5, (i) => (i === 0 ? '2026-04-03' : '2026-04-02')), NOW).reliable, true);
  assert.equal(isSitemapReliable(entriesWith(5, (i) => (i === 0 ? null : '2026-04-02')), NOW).reliable, true);
});

test('fewer than three urls is unreliable', () => {
  const two = isSitemapReliable(entriesWith(2, (i) => `2026-10-2${i}`), NOW);
  assert.equal(two.reliable, false);
  assert.match(two.reason, /2/);
  assert.equal(isSitemapReliable([], NOW).reliable, false);
  assert.equal(isSitemapReliable(entriesWith(3, (i) => `2026-10-2${i}`), NOW).reliable, true);
});

test('no lastmod anywhere is unreliable', () => {
  const verdict = isSitemapReliable(entriesWith(10, null), NOW);
  assert.equal(verdict.reliable, false);
  assert.match(verdict.reason, /last-modified|lastmod/i);
});

test('isSitemapReliable refuses an invalid now', () => {
  assert.throws(() => isSitemapReliable(entriesWith(5, '2026-10-20'), undefined), TypeError);
});

// --- extractLinks ---------------------------------------------------------------

test('extractLinks keeps same-host links and drops mailto, tel, #anchors, other hosts, and files', () => {
  const html = page(
    '/about/',
    'https://globex.example.au/services/',
    'mailto:hi@globex.example.au',
    'tel:+61491570006',
    '#enquire',
    '#',
    'javascript:void(0)',
    'https://policies.google.com/terms',
    '/Handbook.pdf',
    '/wp-content/uploads/hero.JPG',
    '/photo.png',
    'contact-us/',
  );
  assert.deepEqual(extractLinks(html, `${ORIGIN}/courses/`), [
    `${ORIGIN}/about/`,
    `${ORIGIN}/services/`,
    `${ORIGIN}/courses/contact-us/`,
  ]);
});

test('extractLinks strips the fragment and the query, and de-duplicates, in document order', () => {
  const html = page('/b/?utm_source=x', '/a/#top', '/b/', '/a/?x=1#y', `${ORIGIN}`, '/');
  assert.deepEqual(extractLinks(html, `${ORIGIN}/`), [`${ORIGIN}/b/`, `${ORIGIN}/a/`, `${ORIGIN}/`]);
});

test('extractLinks treats www and the bare host as one site, written in the form of the base, and ignores data-href and look-alike tags', () => {
  const html = `<a href="https://www.globex.example.au/x/">x</a><a data-href="/no/">n</a><abbr href="/no2/">n</abbr><a class="c" href='/single/'>s</a><a href=/bare/>b</a>`;
  assert.deepEqual(extractLinks(html, `${ORIGIN}/`), [`${ORIGIN}/x/`, `${ORIGIN}/single/`, `${ORIGIN}/bare/`]);
});

test('extractLinks decodes entities in hrefs and survives a malformed one', () => {
  const html = page('/a/?x=1&amp;y=2', 'http://[bad', '/ok/');
  assert.deepEqual(extractLinks(html, `${ORIGIN}/`), [`${ORIGIN}/a/`, `${ORIGIN}/ok/`]);
});

test('extractLinks on a whole homepage finds the site and none of its non-pages', () => {
  const links = extractLinks(globexHome, `${ORIGIN}/`);
  assert.equal(links[0], `${ORIGIN}/`);
  assert.ok(links.includes(`${ORIGIN}/courses/dinghy-sailing/`));
  assert.ok(links.includes(`${ORIGIN}/about-us/`));
  assert.equal(new Set(links).size, links.length);
  // The Student Handbook PDF, Google's policy pages, tel: and the Cloudflare
  // email-obfuscation links are all in the markup and none is a page to proofread.
  assert.ok(links.every((l) => l.startsWith(ORIGIN)));
  assert.ok(links.every((l) => !/\.pdf$|cdn-cgi/.test(l)));
  assert.equal(links.length, 19);
});

// --- fetchPages -----------------------------------------------------------------

test('fetchPages returns results in the order asked for, even when they finish out of order', async () => {
  const delays = { a: 30, b: 0, c: 15 };
  const fetchImpl = async (url) => {
    const key = url.slice(-2, -1);
    await new Promise((r) => setTimeout(r, delays[key]));
    return reply(`<p>${key}</p>`);
  };
  const urls = [`${ORIGIN}/a/`, `${ORIGIN}/b/`, `${ORIGIN}/c/`];
  const results = await fetchPages(urls, { fetchImpl, concurrency: 3 });
  assert.deepEqual(
    results.map((r) => r.url),
    urls,
  );
  assert.deepEqual(
    results.map((r) => r.html),
    ['<p>a</p>', '<p>b</p>', '<p>c</p>'],
  );
  assert.deepEqual(results[0], { url: urls[0], ok: true, status: 200, html: '<p>a</p>', error: null });
});

test('fetchPages never runs more than `concurrency` requests at once, and defaults to 4', async () => {
  let active = 0;
  let peak = 0;
  const fetchImpl = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    return reply('<p>x</p>');
  };
  const urls = Array.from({ length: 10 }, (_, i) => `${ORIGIN}/p${i}/`);
  const results = await fetchPages(urls, { fetchImpl, concurrency: 3 });
  assert.equal(results.length, 10);
  assert.equal(peak, 3);
  peak = 0;
  const dflt = await fetchPages(urls, { fetchImpl });
  assert.equal(dflt.length, 10);
  assert.equal(peak, 4);
});

test('a page that throws becomes {ok:false, error} and does not stop the others', async () => {
  const fetchImpl = fakeFetch({
    [`${ORIGIN}/a/`]: '<p>a</p>',
    [`${ORIGIN}/b/`]: () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    },
    [`${ORIGIN}/c/`]: '<p>c</p>',
    [`${ORIGIN}/d/`]: () => {
      throw Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' });
    },
  });
  const results = await fetchPages([`${ORIGIN}/a/`, `${ORIGIN}/b/`, `${ORIGIN}/c/`, `${ORIGIN}/d/`], { fetchImpl });
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, false, true, false],
  );
  assert.deepEqual(results[1], { url: `${ORIGIN}/b/`, ok: false, status: null, html: null, error: 'ENOTFOUND' });
  assert.equal(results[3].error, 'timed out');
});

test('a non-2xx page becomes {ok:false, status} with no html', async () => {
  const fetchImpl = fakeFetch({ [`${ORIGIN}/gone/`]: httpError(404), [`${ORIGIN}/boom/`]: httpError(500) });
  const [gone, boom] = await fetchPages([`${ORIGIN}/gone/`, `${ORIGIN}/boom/`], { fetchImpl });
  assert.deepEqual(gone, { url: `${ORIGIN}/gone/`, ok: false, status: 404, html: null, error: 'HTTP 404' });
  assert.equal(boom.status, 500);
  assert.equal(boom.html, null);
});

test('a non-HTML content-type is skipped with an error that says so, and its body is never read', async () => {
  let read = false;
  const pdf = {
    ...reply('%PDF-1.7', 'application/pdf'),
    text: async () => {
      read = true;
      return '%PDF';
    },
  };
  const fetchImpl = fakeFetch({ [`${ORIGIN}/guide/`]: pdf, [`${ORIGIN}/x/`]: reply('<p>x</p>', 'application/xhtml+xml; charset=utf-8') });
  const [guide, x] = await fetchPages([`${ORIGIN}/guide/`, `${ORIGIN}/x/`], { fetchImpl });
  assert.equal(guide.ok, false);
  assert.equal(guide.status, 200);
  assert.equal(guide.html, null);
  assert.match(guide.error, /skipped/);
  assert.match(guide.error, /not an HTML page/);
  assert.match(guide.error, /application\/pdf/);
  assert.equal(read, false);
  assert.equal(x.ok, true);
});

test('an empty 200 is a failure, not a clean page', async () => {
  const [empty] = await fetchPages([`${ORIGIN}/blank/`], { fetchImpl: fakeFetch({ [`${ORIGIN}/blank/`]: '   \n ' }) });
  assert.equal(empty.ok, false);
  assert.equal(empty.html, null);
  assert.match(empty.error, /empty/);
});

test('fetchPages identifies itself, follows redirects and sets a timeout', async () => {
  const seen = [];
  await fetchPages([`${ORIGIN}/a/`], { fetchImpl: fakeFetch({ [`${ORIGIN}/a/`]: '<p>a</p>' }, seen) });
  const { options } = seen[0];
  assert.equal(options.headers['user-agent'], 'site-copy-check/1.0 (site copy check)');
  assert.equal(options.redirect, 'follow');
  assert.ok(options.signal instanceof AbortSignal);
});

test('fetchPages of nothing is nothing', async () => {
  assert.deepEqual(await fetchPages([], { fetchImpl: fakeFetch({}) }), []);
});

// --- discoverUrls: the sitemap route --------------------------------------------

const INDEX_URL = `${ORIGIN}/sitemap_index.xml`;

test('discoverUrls follows a sitemapindex one level and returns same-host urls only', async () => {
  const posts = urlset([
    [`${ORIGIN}/blog/one/`, '2026-10-01'],
    [`${ORIGIN}/blog/two/`, '2026-10-02'],
    [`${ORIGIN}/blog/three/?utm_source=x#top`, '2026-10-03'],
    ['https://elsewhere.example/blog/four/', '2026-10-04'],
    [`${ORIGIN}/brochure.pdf`, '2026-10-05'],
    [`${ORIGIN}/`, '2026-10-06'],
  ]);
  const seen = [];
  const fetchImpl = fakeFetch(
    {
      [INDEX_URL]: xml(sitemapIndex([`${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`, 'https://elsewhere.example/other-sitemap.xml'])),
      [`${ORIGIN}/page-sitemap.xml`]: xml(globexSitemap),
      [`${ORIGIN}/post-sitemap.xml`]: xml(posts),
    },
    seen,
  );
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'sitemap');
  assert.equal(result.urls.length, 27 + 3);
  assert.equal(result.urls[0], `${ORIGIN}/`);
  assert.ok(result.urls.includes(`${ORIGIN}/blog/three/`));
  assert.equal(new Set(result.urls).size, result.urls.length, 'the homepage listed in both sitemaps is checked once');
  assert.ok(result.urls.every((u) => u.startsWith(ORIGIN) && !/\.pdf$|elsewhere/.test(u)));
  assert.ok(!seen.some((s) => /elsewhere/.test(s.url)), 'a sitemap on another host is never fetched');
  assert.match(result.notes.join(' '), /sitemap/);
  assert.match(result.notes.join(' '), /30/);
  assert.deepEqual(Object.keys(result).sort(), ['notes', 'pages', 'source', 'urls']);
});

test('discoverUrls does not follow a sitemap index inside a sitemap index', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: xml(sitemapIndex([`${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/nested.xml`])),
    [`${ORIGIN}/page-sitemap.xml`]: xml(globexSitemap),
    [`${ORIGIN}/nested.xml`]: xml(sitemapIndex([`${ORIGIN}/deeper.xml`])),
    [ORIGIN + '/']: page('/a/'),
    [`${ORIGIN}/a/`]: page(),
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.match(result.notes.join(' '), /nested\.xml/);
});

test('a child sitemap that cannot be read means the sitemap is not trusted: part of a site is not the site', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: xml(sitemapIndex([`${ORIGIN}/page-sitemap.xml`, `${ORIGIN}/post-sitemap.xml`])),
    [`${ORIGIN}/page-sitemap.xml`]: xml(globexSitemap),
    [`${ORIGIN}/post-sitemap.xml`]: httpError(500),
    [ORIGIN + '/']: page('/a/'),
    [`${ORIGIN}/a/`]: page(),
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.deepEqual(result.urls, [`${ORIGIN}/`, `${ORIGIN}/a/`]);
  const notes = result.notes.join(' ');
  assert.match(notes, /post-sitemap\.xml/);
  assert.match(notes, /HTTP 500/);
});

test('discoverUrls takes the sitemap.xml when sitemap_index.xml is absent, and treats www as the same site', async () => {
  const www = urlset([
    ['https://www.globex.example.au/a/', '2026-10-01'],
    ['https://www.globex.example.au/b/', '2026-10-02'],
    ['https://www.globex.example.au/c/', '2026-10-03'],
  ]);
  const fetchImpl = fakeFetch({ [INDEX_URL]: httpError(404), [`${ORIGIN}/sitemap.xml`]: xml(www) });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'sitemap');
  assert.deepEqual(result.urls, [`${ORIGIN}/a/`, `${ORIGIN}/b/`, `${ORIGIN}/c/`], 'written in the form of the host that was asked for');
  assert.ok(result.pages instanceof Map && result.pages.size === 0);
});

test('the two spellings of one page, in a sitemap or in a crawl, are one page', async () => {
  const both = urlset([
    ['https://www.globex.example.au/a/', '2026-10-01'],
    [`${ORIGIN}/a/`, '2026-10-02'],
    [`${ORIGIN}/b/`, '2026-10-03'],
    ['https://www.globex.example.au/c/', '2026-10-04'],
  ]);
  const fromSitemap = await discoverUrls(HOST, { fetchImpl: fakeFetch({ [INDEX_URL]: xml(both) }), now: NOW });
  assert.deepEqual(fromSitemap.urls, [`${ORIGIN}/a/`, `${ORIGIN}/b/`, `${ORIGIN}/c/`]);

  const fromCrawl = await discoverUrls(HOST, {
    fetchImpl: fakeFetch({
      [INDEX_URL]: httpError(404),
      [`${ORIGIN}/sitemap.xml`]: httpError(404),
      [ORIGIN + '/']: page('https://www.globex.example.au/a/', '/a/', 'https://www.globex.example.au/'),
      [`${ORIGIN}/a/`]: page(),
    }),
    now: NOW,
  });
  assert.deepEqual(fromCrawl.urls, [`${ORIGIN}/`, `${ORIGIN}/a/`]);
});

test('discoverUrls caps a long sitemap at maxPages and says it did', async () => {
  const big = urlset(Array.from({ length: 12 }, (_, i) => [`${ORIGIN}/p${i}/`, `2026-10-${String(i + 1).padStart(2, '0')}`]));
  const fetchImpl = fakeFetch({ [INDEX_URL]: xml(big) });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW, maxPages: 5 });
  assert.equal(result.source, 'sitemap');
  assert.equal(result.urls.length, 5);
  assert.deepEqual(result.urls[0], `${ORIGIN}/p0/`);
  assert.match(result.notes.join(' '), /12/);
  assert.match(result.notes.join(' '), /5/);
  assert.match(result.notes.join(' '), /not checked|only the first/i);
});

// --- discoverUrls: the crawl route ----------------------------------------------

test('discoverUrls falls back to crawling when the sitemap is unreliable, and says so in notes', async () => {
  const seen = [];
  const fetchImpl = fakeFetch(
    {
      [INDEX_URL]: httpError(404),
      [`${ORIGIN}/sitemap.xml`]: xml(staleSitemap),
      [ORIGIN + '/']: page('/about/', '/contact/'),
      [`${ORIGIN}/about/`]: page('/contact/', '/team/'),
      [`${ORIGIN}/contact/`]: page(),
      [`${ORIGIN}/team/`]: page(),
    },
    seen,
  );
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.deepEqual(result.urls, [`${ORIGIN}/`, `${ORIGIN}/about/`, `${ORIGIN}/contact/`, `${ORIGIN}/team/`]);
  const notes = result.notes.join(' ');
  assert.match(notes, /sitemap/i);
  assert.match(notes, /2026-04-02/);
  assert.match(notes, /crawl/i);
  assert.ok(!seen.some((s) => /stale-/.test(s.url)), 'nothing the stale sitemap lists is trusted or fetched');
});

test('discoverUrls falls back to crawling when the sitemap 404s, and names the 404', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: page('/a/', '/b/'),
    [`${ORIGIN}/a/`]: page(),
    [`${ORIGIN}/b/`]: page(),
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.equal(result.urls.length, 3);
  const notes = result.notes.join(' ');
  assert.match(notes, /no sitemap/i);
  assert.match(notes, /404/);
});

test('a 200 that is not a sitemap (a soft 404 page) is not a sitemap', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: reply('<html><body>Page not found</body></html>'),
    [`${ORIGIN}/sitemap.xml`]: reply('<html><body>Page not found</body></html>'),
    [ORIGIN + '/']: page('/a/', '/b/'),
    [`${ORIGIN}/a/`]: page(),
    [`${ORIGIN}/b/`]: page(),
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.match(result.notes.join(' '), /no sitemap/i);
});

test('discoverUrls crawls breadth-first from the homepage and stops at maxPages', async () => {
  const routes = {
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: page('/a/', '/b/'),
    [`${ORIGIN}/a/`]: page('/a1/', '/a2/'),
    [`${ORIGIN}/b/`]: page('/b1/'),
    [`${ORIGIN}/a1/`]: page(),
    [`${ORIGIN}/a2/`]: page(),
    [`${ORIGIN}/b1/`]: page(),
  };
  const all = await discoverUrls(HOST, { fetchImpl: fakeFetch(routes), now: NOW });
  const path = (u) => u.slice(ORIGIN.length);
  assert.deepEqual(all.urls.map(path), ['/', '/a/', '/b/', '/a1/', '/a2/', '/b1/'], 'level by level, not depth first');
  assert.ok(!all.notes.join(' ').match(/stopped at/i));

  const seen = [];
  const capped = await discoverUrls(HOST, { fetchImpl: fakeFetch(routes, seen), now: NOW, maxPages: 4 });
  assert.deepEqual(capped.urls.map(path), ['/', '/a/', '/b/', '/a1/']);
  assert.match(capped.notes.join(' '), /stopped at 4/i);
  const pagesAsked = seen.map((s) => path(s.url)).filter((p) => !/sitemap/.test(p));
  assert.equal(pagesAsked.length, 4, 'it does not fetch beyond the cap to find out what is there');
});

test('a crawl that fills maxPages exactly, with nothing left over, does not claim to have stopped early', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: page('/a/', '/b/'),
    [`${ORIGIN}/a/`]: page('/b/'),
    [`${ORIGIN}/b/`]: page('/'),
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW, maxPages: 3 });
  assert.equal(result.urls.length, 3);
  assert.ok(!result.notes.join(' ').match(/stopped at/i));
});

test('a crawl never follows files, other hosts, or the Cloudflare email-protection links', async () => {
  const seen = [];
  const fetchImpl = fakeFetch(
    {
      [INDEX_URL]: httpError(404),
      [`${ORIGIN}/sitemap.xml`]: httpError(404),
      [ORIGIN + '/']: globexHome,
    },
    seen,
  );
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.urls.length, 19);
  assert.ok(!seen.some((s) => /cdn-cgi|\.pdf|google/.test(s.url)));
});

test('a homepage that cannot be fetched is still named, and the thin result is flagged', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: () => {
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    },
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.deepEqual(result.urls, [`${ORIGIN}/`], 'the homepage stays in the list so the fetch stage reports it failing');
  const notes = result.notes.join(' ');
  assert.match(notes, /homepage/i);
  assert.match(notes, /ENOTFOUND/);
});

test('a crawl that finds almost nothing says the site may be bigger', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: '<html><body><div id="app"></div><script src="/app.js"></script></body></html>',
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.deepEqual(result.urls, [`${ORIGIN}/`]);
  assert.match(result.notes.join(' '), /only 1 page/i);
});

test('discoverUrls accepts a host with a scheme or slash and rejects nonsense loudly', async () => {
  const three = urlset([
    [`${ORIGIN}/a/`, '2026-10-01'],
    [`${ORIGIN}/b/`, '2026-10-02'],
    [`${ORIGIN}/c/`, '2026-10-03'],
  ]);
  const fetchImpl = fakeFetch({ [INDEX_URL]: xml(three) });
  const result = await discoverUrls('https://globex.example.au/', { fetchImpl, now: NOW });
  assert.equal(result.urls.length, 3);
  await assert.rejects(() => discoverUrls('', { fetchImpl, now: NOW }), TypeError);
  await assert.rejects(() => discoverUrls(HOST, { fetchImpl }), TypeError);
});

test('discoverUrls fetches the same way: user-agent, redirects, timeout', async () => {
  const seen = [];
  const recent = globexSitemap.replace(/<lastmod>[^<]*<\/lastmod>/g, '<lastmod>2026-10-06</lastmod>');
  await discoverUrls(HOST, { fetchImpl: fakeFetch({ [INDEX_URL]: xml(recent) }, seen), now: NOW });
  assert.equal(seen[0].options.headers['user-agent'], 'site-copy-check/1.0 (site copy check)');
  assert.equal(seen[0].options.redirect, 'follow');
  assert.ok(seen[0].options.signal instanceof AbortSignal);
});

test('discoverUrls and fetchPages never call the global fetch', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('the global fetch must not be called');
  };
  try {
    const fetchImpl = fakeFetch({ [INDEX_URL]: xml(globexSitemap), [ORIGIN + '/']: '<p>home</p>' });
    const found = await discoverUrls(HOST, { fetchImpl, now: NOW });
    assert.equal(found.urls.length, 27);
    const [home] = await fetchPages([ORIGIN + '/'], { fetchImpl });
    assert.equal(home.ok, true);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the crawl route never calls the global fetch either', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('the global fetch must not be called');
  };
  try {
    const fetchImpl = fakeFetch({
      [INDEX_URL]: httpError(404),
      [`${ORIGIN}/sitemap.xml`]: httpError(404),
      [ORIGIN + '/']: page('/a/', '/b/'),
      [`${ORIGIN}/a/`]: page('/c/'),
      [`${ORIGIN}/b/`]: page(),
      [`${ORIGIN}/c/`]: page(),
    });
    const found = await discoverUrls(HOST, { fetchImpl, now: NOW });
    assert.equal(found.source, 'crawl');
    assert.equal(found.urls.length, 4);
    assert.ok([...found.pages.values()].every((p) => p.ok), 'every crawl read succeeded, so none fell through to the real fetch');
  } finally {
    globalThis.fetch = realFetch;
  }
});

// --- failures during a crawl ----------------------------------------------------

test('a page that fails mid-crawl is counted and named, and what only it linked to is not silently assumed', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: page('/blog/', '/about/'),
    [`${ORIGIN}/blog/`]: httpError(500),
    [`${ORIGIN}/about/`]: page('/team/'),
    [`${ORIGIN}/team/`]: page(),
    [`${ORIGIN}/blog/post-one/`]: page(), // linked only from /blog/, which never answered
  });
  const result = await discoverUrls(HOST, { fetchImpl, now: NOW });
  assert.equal(result.source, 'crawl');
  assert.deepEqual(result.urls, [`${ORIGIN}/`, `${ORIGIN}/blog/`, `${ORIGIN}/about/`, `${ORIGIN}/team/`], 'the failed page stays listed so it is reported by name');
  assert.ok(!result.urls.includes(`${ORIGIN}/blog/post-one/`));
  const notes = result.notes.join(' ');
  assert.match(notes, /1 page could not be read during the crawl, so links on it were not followed/);
  assert.match(notes, new RegExp(`first: ${ORIGIN}/blog/, HTTP 500`));
  assert.equal(result.pages.get(`${ORIGIN}/blog/`).ok, false);
});

test('several mid-crawl failures are counted, with the first named; the homepage keeps its own note', async () => {
  const fetchImpl = fakeFetch({
    [INDEX_URL]: httpError(404),
    [`${ORIGIN}/sitemap.xml`]: httpError(404),
    [ORIGIN + '/']: page('/a/', '/b/', '/c/'),
    [`${ORIGIN}/a/`]: httpError(429),
    [`${ORIGIN}/b/`]: httpError(500),
    [`${ORIGIN}/c/`]: page(),
  });
  const notes = (await discoverUrls(HOST, { fetchImpl, now: NOW })).notes.join(' ');
  assert.match(notes, /2 pages could not be read during the crawl, so links on them were not followed \(first: https:\/\/globex\.example\.au\/a\/, HTTP 429\)/);
  assert.ok(!/homepage could not/.test(notes));
});

// --- one read per page ----------------------------------------------------------

test('a crawl-route run reads each page exactly once, end to end', async () => {
  const seen = [];
  const fetchImpl = fakeFetch(
    {
      [INDEX_URL]: httpError(404),
      [`${ORIGIN}/sitemap.xml`]: httpError(404),
      [ORIGIN + '/']: page('/a/', '/gone/'),
      [`${ORIGIN}/a/`]: page('/b/'),
      [`${ORIGIN}/b/`]: '<p>b</p>',
      [`${ORIGIN}/gone/`]: httpError(404),
    },
    seen,
  );
  const found = await discoverUrls(HOST, { fetchImpl, now: NOW });
  const results = await fetchPages(found.urls, { fetchImpl, prefetched: found.pages });
  assert.deepEqual(
    results.map((r) => [r.url, r.ok]),
    [[`${ORIGIN}/`, true], [`${ORIGIN}/a/`, true], [`${ORIGIN}/gone/`, false], [`${ORIGIN}/b/`, true]],
  );
  assert.equal(results[3].html, '<p>b</p>');
  assert.equal(results[2].error, 'HTTP 404', 'a page that failed when crawled is reported once, with the same reason');
  const pageReads = seen.map((s) => s.url).filter((u) => !/sitemap/.test(u));
  assert.equal(pageReads.length, 4);
  assert.equal(new Set(pageReads).size, 4);
});

test('fetchPages answers a prefetched url from the map without calling fetchImpl, keeping the order asked for', async () => {
  const seen = [];
  const fetchImpl = fakeFetch({ [`${ORIGIN}/b/`]: '<p>b</p>' }, seen);
  const held = { url: `${ORIGIN}/a/`, ok: true, status: 200, html: '<p>held</p>', error: null };
  const results = await fetchPages([`${ORIGIN}/b/`, `${ORIGIN}/a/`], { fetchImpl, prefetched: new Map([[`${ORIGIN}/a/`, held]]) });
  assert.deepEqual(
    results.map((r) => r.html),
    ['<p>b</p>', '<p>held</p>'],
  );
  assert.deepEqual(
    seen.map((s) => s.url),
    [`${ORIGIN}/b/`],
  );
});

// --- the sitemap's own dates ----------------------------------------------------

test('one unreadable lastmod does not rescue a stale sitemap: doubt about the dates is unreliable', () => {
  const entries = entriesWith(6, (i) => (i === 3 ? 'sometime in April' : '2026-04-02'));
  const verdict = isSitemapReliable(entries, NOW);
  assert.equal(verdict.reliable, false);
  assert.match(verdict.reason, /could not be read/);
  assert.match(verdict.reason, /sometime in April/);
  // ...and the same when the bad date sits among missing ones, not only among identical ones.
  assert.equal(isSitemapReliable(entriesWith(6, (i) => (i === 0 ? 'garbage' : i === 1 ? null : '2026-10-20')), NOW).reliable, false);
});

// --- feed paths -----------------------------------------------------------------

test('only the root feed paths are dropped: a page about feed deeper in the site is kept', () => {
  const html = page('/feed/', '/comments/feed/', '/feed', '/services/feed/', '/products/livestock-feed/', '/wp-json/wp/v2/posts', '/wp-login.php');
  assert.deepEqual(extractLinks(html, `${ORIGIN}/`), [`${ORIGIN}/services/feed/`, `${ORIGIN}/products/livestock-feed/`]);
});

// --- redirects off the site -----------------------------------------------------

test('a page that redirects to another site is a failure that names where it went, not the client\'s copy', async () => {
  const offsite = { ...reply('<p>Some other company</p>'), url: 'https://other.example/landing/' };
  const onsite = { ...reply('<p>fine</p>'), url: 'https://www.globex.example.au/b/' };
  const fetchImpl = fakeFetch({ [`${ORIGIN}/a/`]: offsite, [`${ORIGIN}/b/`]: onsite });
  const [a, b] = await fetchPages([`${ORIGIN}/a/`, `${ORIGIN}/b/`], { fetchImpl });
  assert.equal(a.ok, false);
  assert.equal(a.html, null);
  assert.match(a.error, /redirected to another site/);
  assert.match(a.error, /other\.example/);
  assert.equal(b.ok, true, 'a redirect between www and the bare host is the same site');
});

// --- maxPages -------------------------------------------------------------------

test('a maxPages that could mean "nothing to find" is refused loudly', async () => {
  const fetchImpl = fakeFetch({ [INDEX_URL]: xml(globexSitemap) });
  for (const bad of [0, -1, NaN, 2.5, '60', null]) {
    await assert.rejects(() => discoverUrls(HOST, { fetchImpl, now: NOW, maxPages: bad }), TypeError, `maxPages ${String(bad)}`);
  }
  assert.equal((await discoverUrls(HOST, { fetchImpl, now: NOW, maxPages: 1 })).urls.length, 1);
});
