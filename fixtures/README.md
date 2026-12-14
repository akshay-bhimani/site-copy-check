# Fixtures

Everything in this folder is invented. No file holds a real website, a real company, a real
person, a real address or a real phone number. "Globex Sailing School" does not exist,
`globex.example.au` is not a real site, and the phone numbers are from the ranges the
Australian regulator reserves for fiction.

The files keep the *shape* of the real thing, because that shape is what the parsers are
tested against: a WordPress site built with a theme and a page builder.

| File | Stands for | What it exercises |
|---|---|---|
| `globex-home.html` | `https://globex.example.au/` | Deep `div` nesting, inline `<strong>`, `<em>` and `<span>` inside sentences, `<style>` blocks in the body, a tracking script, `<noscript>`, icon `<svg>` with its own `<title>`, button widgets, a hand-styled `blue-btn` link, heading links, PDF links, `tel:` links, links to another host and a Cloudflare email-protection link |
| `globex-courses.html` | `https://globex.example.au/courses/dinghy-sailing/` | A table (2 header cells, 28 data cells, one unit name in two cells on purpose), a breadcrumb written as nested spans with `&raquo;`, a meta description with a curly apostrophe written as `&#8217;` and with `content` before `name`, text with a price |
| `globex-contact.html` | `https://globex.example.au/contact-us/` | A contact form: labels, a `<select>` whose options are not copy, hidden inputs, and a submit `<input>` whose label is a button |
| `globex-page-sitemap.xml` | `https://globex.example.au/page-sitemap.xml` | The page sitemap an SEO plugin writes: 27 pages, varied recent `lastmod` dates, and `image:loc` entries that must not be read as pages |

The three pages share one header, one menu and one footer, so the tests can check that text
repeated across pages is recognised.

The copy is written in Australian English with no American spellings, and it is clean: the
rules find nothing to report on it when the standard is Australian. The tests rely on the spelling.

`test/extract.test.mjs` pins the exact number of segments each page gives, role by role. If you
edit a page, those numbers change, and that is the point: update them together.

`.gitattributes` pins these files to LF line endings.
