# Site Copy Check

![tests](https://github.com/akshay-bhimani/site-copy-check/actions/workflows/test.yml/badge.svg)

Proofreads the written copy of a whole website and gives you a list of fixes a developer can
act on: the page, the text exactly as it stands today, and the one correction to use.

It reads the public site only. It needs no login to anything. It never changes the site and
it never sends an email.

Pure Node.js. No npm dependencies. 500 tests.

## What it is

A command-line tool with four steps:

1. **collect** reads the site (from its sitemap, or by following links) and applies fixed
   rules: doubled words, stray spaces, sentences that stop mid-clause, garbled characters,
   unclosed brackets, and American spellings on an Australian site (or the reverse).
2. **prompt** writes the site's text out as review files for a language model.
3. **You** give those files to a language model and save its replies. This step is not
   automated, and the tool has no model inside it.
4. **report** checks every finding against the page, then writes three CSV files for a
   Google Sheet and a draft email. Then it stops.

## Why I built it

Proofreading a forty-page site by eye takes a day, and the result is a document nobody can
act on: "there is a typo on the About page" sends a developer hunting.

Asking a language model to do it is fast, but models tidy what they quote. They straighten
an apostrophe, fix a capital, or report an error that was never there. A list with a few
invented rows in it is worse than no list, because the first wrong row costs the trust of
every other row.

So this tool does the parts that are rules with plain code, lets a model do only the part
that needs judgement, and refuses any finding it cannot find on the page.

## Benefits

- **Every row can be found with Ctrl+F.** A finding is kept only if its quoted text is an
  exact part of the page's text. Anything else is thrown away and counted.
- **The mechanical errors need no model.** The rules are the same on every run and cost
  nothing.
- **It knows which English the site uses.** A site on a `.au` address is checked as
  Australian English and anything else as American, unless the site's own copy clearly says
  otherwise. The other spelling is listed as a minor row, not an error.
- **The worst errors come first.** A mistake in a page title, meta description, main
  heading, button or any text with a price is graded critical.
- **It is honest about coverage.** A page that could not be read is named, with the reason.
  A site where no page could be read is never reported as clean.
- **Repeated text is one row.** A footer carried by five or more pages is listed once, with
  the number of pages.
- **Nothing is sent.** The email is a draft in a file. You read it and send it yourself.

## Quick start

You need [Node.js](https://nodejs.org) 22 or newer. Nothing else is installed.

```bash
git clone https://github.com/akshay-bhimani/site-copy-check.git
cd site-copy-check
npm test
npm run demo
```

`npm run demo` runs all four steps on three invented pages that ship with the tool. It uses
no network and leaves nothing behind.

To check a real site:

```bash
node src/spellcheck.mjs collect example.com
node src/spellcheck.mjs prompt --job <the id collect printed>
# give each file in jobs/<id>/review/ to a language model, save the replies as jobs/<id>/verdicts.json
node src/spellcheck.mjs report --job <the id> --to "Name <name@example.com>"
node src/spellcheck.mjs list
```

To sign the draft email with your own name, copy `copycheck.config.example.json` to
`copycheck.config.json` and edit it. Without it the draft ends in `[your name]`.

## How the four steps work

### 1. collect

```bash
node src/spellcheck.mjs collect example.com
```

It uses the sitemap when the sitemap looks trustworthy, and otherwise follows links from the
homepage. It prints which. Read the line that begins `Read`: if it says `Read 24 of 27
pages`, the three it could not read are named underneath. Add `--max-pages 20` to check
fewer pages (the default limit is 60).

### 2. prompt

```bash
node src/spellcheck.mjs prompt --job <id>
```

It writes `jobs/<id>/review/001.md`, `002.md` and so on. Each file holds up to 120 pieces of
text under a fixed set of instructions.

### 3. The judgement: a language model you run yourself

This is the honest part. Spotting "form" where "from" was meant needs judgement, and this
tool has none. You paste each review file into a language model (I use Claude), one file per
message. It replies with JSON. You save the replies in one file, `jobs/<id>/verdicts.json`:

```json
[ {"chunk": 1, "findings": [ ... ]}, {"chunk": 2, "findings": [ ... ]} ]
```

Do every file. If a chunk has no reply, `report` stops and tells you which one.

**What keeps this step honest: the anchoring gate.** The tool does not trust the model.
Each finding must name one piece of text and quote the wrong words exactly as they appear in
it, character for character. `report` looks for that quote in the text it took from the
page. If the quote is not there, the finding is thrown away. It also throws away a
"correction" that changes nothing a reader could see. The number thrown away is printed and
written into the sheet. The rules' own findings go through the same gate.

The gate proves a finding is *about text that is on the page*. It does not prove the
correction is right. That is why the sheet has a Dismiss column and why a person reads the
draft before it goes anywhere.

The text from the website is also fenced off in the review file, so a line of page copy that
reads like an instruction is treated as copy.

### 4. report

```bash
node src/spellcheck.mjs report --job <id> --to "Name <name@example.com>" --sheet <link>
```

It writes into the job folder:

| File | What it is |
|---|---|
| `findings.csv` | One row per fix, worst first |
| `summary-by-page.csv` | How many on each page |
| `read-me.csv` | How far the check looked, and what to distrust |
| `email.md` | The draft email |
| `findings.json`, `gate.json` | The full record, including what was thrown away |

Put the three CSV files into one Google Sheet as three tabs. Then run `report` again with
`--sheet <link>` so the draft carries the link.

There is a fifth command, `send`. It exists only to refuse. It reads no file, opens no
connection and exits with an error, whatever you give it.

## Example output

This is real output from `npm run demo`. The bakery is invented. The stand-in model reply
holds five findings; two of them quote text that is not on the page.

```
8 findings: 3 critical, 4 standard, 1 minor, on 3 pages.
2 of the model's 5 verdicts were thrown away because they could not be matched to the page:
  "We have been baking in the same shop": The "wrong" text is not on the page: it is not an exact substring of segment p2-s7
  "proved overnite": The "wrong" text is not on the page: it is not an exact substring of segment p2-s9
All 1 chunk have a verdict.

APPROVAL GATE: awaiting your approval
  Nothing has been sent. Sending is not built: it would need a dedicated sender address, so the recipient knows a machine wrote it, and none is set up.
  To: Dana Whitlock <dana@bluegum-bakery.example.au>
  Subject: Copy check — bluegum-bakery.example.au — 8 items (3 critical)
```

The first rows of the list:

```
 1. [critical] Repeated word · Main heading (H1)
    https://bluegum-bakery.example.au/
    Now: "baked baked"
    Use: "baked"
 2. [critical] Spelling · Button / CTA
    https://bluegum-bakery.example.au/
    Now: "Order Onilne"
    Use: "Order Online"
 3. [critical] Grammar · Body paragraph
    https://bluegum-bakery.example.au/catering/
    Now: "start at $45 and feeds up to"
    Use: "start at $45 and feed up to"
 4. [standard] Wrong word · Body paragraph
    https://bluegum-bakery.example.au/
    Now: "is made form local flour"
    Use: "is made from local flour"
```

Rows 1 and the spacing, truncated-sentence, bracket and spelling-standard rows came from the
rules. Rows 2, 3 and 4 came from the model reply and passed the gate.

## How it is tested

```bash
npm test
```

500 tests, run with Node's built-in test runner. No test touches the network: every fetch is
a stand-in, and the tests make the real `fetch` throw to prove it.

They cover, among other things:

- the anchoring gate: paraphrased quotes, straightened apostrophes, quotes joined from two
  pieces of text and corrections that change nothing are all rejected;
- the rules, including a seeded fuzz test that checks every finding quotes its text exactly;
- reading pages built by a WordPress theme and page builder, with exact counts pinned;
- a sitemap that looks fine but cannot be trusted, and the crawl that replaces it;
- the draft email in every shape: it never claims a site is clean when pages were not read,
  never promises to make the changes, and never asks for a login;
- `send`: the whole jobs folder is compared before and after to show nothing changed.

Every page, person and company in the tests is invented. See `fixtures/README.md`.

The same tests run on GitHub on Node 22 and 24 for every push.

## Honest limits

- **The judgement is only as good as the model you use.** The gate removes findings that
  are not on the page. It cannot remove a wrong correction of text that is on the page.
  Expect some rows that are not errors: brand names and personal names are often flagged.
- **The model step is manual.** For a large site it is many files to paste.
- **English only, two standards.** Australian and American. British copy is close to the
  Australian list but was not the target. Text in other scripts is left alone.
- **It reads HTML as the server sends it.** A site that draws its copy in the browser gives
  it nothing to read. It says so and stops; it does not report the site as clean.
- **No HTML parser.** It is built for ordinary WordPress-style markup and was tested on
  that. On unusual markup it reads less text, not wrong text.
- **A crawl can miss pages.** A page nothing links to is not found without a sitemap. The
  sheet and the email say when a crawl was used.
- **Not every row is found with Ctrl+F on the visible page.** Page titles and meta
  descriptions are in the page's head, and text inside a closed tab is hidden until opened.
- **Not every correction is a safe paste.** An unclosed bracket or a garbled character has
  no known fix; the Why column says what to check.
- **It builds CSV files, not the Google Sheet itself.** You import them.
- **Jobs are never cleaned up.** Each one stays in `jobs/` until you delete it.

## Related tools

- [inbox-watcher](https://github.com/akshay-bhimani/inbox-watcher): tells you in Google Chat
  when a person is waiting on you.
- [gtm-reader](https://github.com/akshay-bhimani/gtm-reader): shows what is inside any
  published Google Tag Manager container, without a login to that account.
- [site-monitor](https://github.com/akshay-bhimani/site-monitor): emails you when a tracking
  tag, a contact button or an SEO tag disappears from your site.

## About

**Site Copy Check** was designed, built and tested by **Akshay Bhimani**, Senior SEO Strategist.

I have 5+ years of hands-on SEO experience with B2B clients worldwide. My work covers technical SEO, tracking and analytics audits, and visibility in AI search. I built this with Claude Code as my pair programmer: I decided what the tool must do and what it must never do, and I reviewed and tested the results against real sites.

- LinkedIn: [in.linkedin.com/in/akshay-bhimani](https://in.linkedin.com/in/akshay-bhimani)
- GitHub: [github.com/akshay-bhimani](https://github.com/akshay-bhimani)
- Email: akshay.bhimani7@gmail.com

## Licence

MIT. See [LICENSE](LICENSE).
