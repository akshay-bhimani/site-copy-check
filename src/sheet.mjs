// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Phase four of the site copy check: the findings, as the three tabs of the Google Sheet a
// client's developer works down row by row. Each function here returns the text of one CSV
// file; putting the three files in one spreadsheet is the caller's job.
//
// This is a document, not an export, and one rule governs it: every row must be findable with
// Ctrl+F on the live page and must carry one correction, with no options. findings.mjs
// guarantees the first (a row's `wrong` is a character-for-character substring of the page),
// so the first duty of this file is to change nothing. No cell is trimmed, collapsed, folded or
// "cleaned": a trailing space, a no-break space, a curly apostrophe and a double space are all
// the content, and any of them may be the very error the row reports. The one and only
// alteration is the formula guard below, and it is a single leading character.
//
// The second duty is to refuse, not repair. This is the last file in the chain, and a row with
// no findable text or no correction is the one thing the sheet must never contain, which is
// exactly what the anchoring gate upstream exists to prevent. So a finding with a missing or
// identical `wrong` and `correct`, a severity that is not one of the three, or a cell too long
// for a spreadsheet to keep is a thrown error, never an empty cell and never a quietly clipped
// one. The same goes for a Read Me built from a meta that is missing something: it would say
// less than the truth.
//
// The third is honesty. The Read Me says how many pages were asked for and how many were
// read, and names every page that was not, because a sheet that reads as a clean bill of health
// for pages nobody looked at is the worst thing this system can send. It also says how many of
// the model's findings were thrown away as unverifiable, and how many had a type or a note
// filled in: those numbers are what make the rows that remain credible.
//
// Pure functions. Nothing here reads the clock, the network or the environment: `runAt` is
// passed in.

// --- the CSV --------------------------------------------------------------------------

// RFC 4180, with every cell quoted (so a comma, a quote or a line break in the copy is never
// ambiguous), CRLF after every row, and a UTF-8 byte order mark first. The BOM is there for
// Excel, which reads a BOM-less file as the local code page and turns every curly apostrophe
// and every non-Latin letter into mojibake; Google Sheets ignores it.
const BOM = String.fromCharCode(0xfeff);

// Google Sheets keeps at most 50,000 characters in a cell and drops the rest on import. A row
// whose text is cut is a row the developer cannot act on, and `wrong` is a quote with no cap
// upstream, so a longer cell is refused. Counted in UTF-16 units, which is never fewer than
// the characters Sheets counts.
export const CELL_MAX = 50_000;

// THE FORMULA GUARD, and the one decision this file leaves to its caller: `guardFormulas`,
// default ON. Copy from a client's site is untrusted text, and a spreadsheet that converts what
// it imports will run any cell that begins with `=` as a formula (HYPERLINK, IMPORTXML and
// friends send data to whoever wrote the cell). `+` and `-` start a formula as well when typed
// into Sheets, and `@` does in Excel, so all four are guarded, and not only `=`: "+91 98250
// 00000" and "- Home" are ordinary copy on these sites and would otherwise land as an error
// value. The guard is one apostrophe in front of the first character of a text cell (a number
// cell is never touched). Under an import that CONVERTS ("Convert text to numbers, dates, and
// formulas" on, which is what Drive's CSV-to-Sheets conversion does), Sheets takes a leading
// apostrophe as the text marker, as it does when a person types one: the cell is text and
// displays without it. So ON is right for a converting import, and needed there, because
// without it an `=` cell would execute.
//
// Under a RAW write (the Sheets API with valueInputOption RAW) or an import that does not
// convert, nothing can execute, and the apostrophe is shown as part of the text. That breaks
// Ctrl+F on exactly the rows it touches: "'+91 98250 00000" is found by nobody. There the
// caller must pass `guardFormulas: false`. Excel has no such marker on file load and shows the
// apostrophe too. The mode is stated by the caller, not assumed here.
//
// KNOWN LIMITATION, not addressed and not addressable here. Under a converting import Sheets
// also turns a cell whose whole text looks like a number or a date into one: "007" becomes 7,
// "2.50" becomes 2.5, "3/4" and "9-5" become dates, "09825000000" loses its leading zero. Such
// a cell no longer holds the page's bytes. Phone numbers and opening hours are ordinary copy on
// these sites. A heuristic that guessed which cells look numeric would be fragile and would
// damage correct rows, so there is none. A leading apostrophe already in the copy ("'tis") is
// likewise passed through as it is and would be read as a text marker by a converting import.
// Both are to be settled by testing the real import, not by guessing here.
//
// The set is not extended to tab and CR (Excel's): every cell is quoted and Sheets does not act
// on them.
const FORMULA_START = new Set(['=', '+', '-', '@']);

function cellText(value, guardFormulas) {
  if (value === null || value === undefined) return '';
  let s;
  if (typeof value === 'string') s = guardFormulas && FORMULA_START.has(value[0]) ? `'${value}` : value;
  else if (typeof value === 'number' && Number.isFinite(value)) s = String(value);
  else throw new TypeError(`A cell must be text, a finite number or empty, got ${typeof value === 'number' ? value : typeof value}`);
  if (s.length > CELL_MAX) throw new RangeError(`A cell is ${s.length} characters long, and Google Sheets keeps at most ${CELL_MAX}: it would be cut, and a cut row cannot be acted on`);
  return s;
}

function guardOption(options) {
  if (options === undefined) return true;
  if (!isObject(options) || (options.guardFormulas !== undefined && typeof options.guardFormulas !== 'boolean')) {
    throw new TypeError('options must be {guardFormulas: true or false}');
  }
  return options.guardFormulas ?? true;
}

// `rows` is an array of arrays. An empty list is just the BOM, which is a valid empty file.
export function toCsv(rows, options) {
  if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
  const guard = guardOption(options);
  let out = BOM;
  for (const row of rows) {
    if (!Array.isArray(row)) throw new TypeError('every row must be an array of cells');
    out += `${row.map((v) => `"${cellText(v, guard).replaceAll('"', '""')}"`).join(',')}\r\n`;
  }
  return out;
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const text = (v) => typeof v === 'string' && v.trim() !== '';
const count = (v) => Number.isInteger(v) && v >= 0;

// --- tab one: the findings ------------------------------------------------------------

const FINDINGS_HEADER = [
  '#', 'Page URL', 'Issue Type', 'Where on the Page', 'Wrong Text (Now)', 'Correct Text (Use This)',
  'Why (short note)', 'Severity', 'Dismiss (not an error)', 'Status', 'Notes',
];

const SEVERITIES = new Set(['critical', 'standard', 'minor']);

// Why a finding cannot be a row of the sheet, or null. Same spirit as findings.mjs's gate, and
// for the same reason: the cost of refusing is a loud error in the one place it can be fixed,
// while the cost of printing is a developer who stops trusting every other row.
function problemWith(f) {
  if (!isObject(f)) return 'it is not an object';
  if (!Number.isSafeInteger(f.n) || f.n < 1) return `its row number "${String(f.n)}" is not a whole number of at least 1`;
  if (!text(f.url)) return 'it has no page URL';
  if (!text(f.type)) return 'it has no issue type';
  if (!text(f.where)) return 'it has no place on the page';
  if (!text(f.wrong)) return 'its wrong text is missing or empty, so the developer could not find it';
  if (!text(f.correct)) return 'its correct text is missing or empty, so it carries no fix';
  if (f.correct === f.wrong) return 'its correct text is identical to its wrong text';
  if (typeof f.why !== 'string') return 'its note is not text';
  if (!SEVERITIES.has(f.severity)) return `its severity "${String(f.severity)}" is not critical, standard or minor`;
  if (f.seenOnPages !== undefined && f.seenOnPages !== null && (!Number.isInteger(f.seenOnPages) || f.seenOnPages < 1)) {
    return `its page count "${String(f.seenOnPages)}" is not a whole number of at least 1`;
  }
  return null;
}

// One row per finding, in the order given (buildFindings has already put them in the order a
// developer will work through them). Dismiss and Status are written empty: they are for the checker
// and the client to fill. Dismiss is the column that makes the false positives harmless. A
// brand name, a personal name and an Australian spelling on an Australian
// site will all be flagged, and none of them is an error; this is where the client says so.
// Notes carries the one fact the row cannot: the same words sit on more than one page.
export function findingsCsv(findings, options) {
  if (!Array.isArray(findings)) throw new TypeError('findings must be an array');
  const rows = findings.map((f, i) => {
    const problem = problemWith(f);
    if (problem !== null) throw new TypeError(`Finding ${i + 1} cannot be a row of the sheet: ${problem}`);
    const notes = f.seenOnPages > 1 ? `appears on ${f.seenOnPages} pages` : '';
    return [f.n, f.url, f.type, f.where, f.wrong, f.correct, f.why, f.severity, '', '', notes];
  });
  return toCsv([FINDINGS_HEADER, ...rows], options);
}

// --- tab two: by page -----------------------------------------------------------------

const SUMMARY_HEADER = ['Page URL', 'Critical', 'Standard', 'Minor', 'Total'];

// One row per page that has at least one fix, worst first: most critical errors, then most
// errors overall. A page with nothing to fix is not listed, because the summary does not carry
// the pages that were read clean (the Read Me carries how many pages were read).
//
// `summarise().byPage` holds a total per page and no split by severity, so the split is counted
// from the findings themselves, and `summary` supplies the pages and their totals. The two must
// describe the same list: a summary from one run and findings from another would print a
// sheet whose tabs disagree, so that is refused rather than reconciled.
export function summaryCsv(summary, findings, options) {
  if (!isObject(summary) || !isObject(summary.byPage)) throw new TypeError('summary must be the result of summarise()');
  if (!Array.isArray(findings)) throw new TypeError('findings must be the array the summary was made from');
  const pages = new Map();
  for (const f of findings) {
    if (!isObject(f)) throw new TypeError('every finding must be an object');
    if (!SEVERITIES.has(f.severity)) throw new TypeError(`A finding's severity must be critical, standard or minor, got ${String(f.severity)}`);
    const counts = pages.get(f.url) ?? { critical: 0, standard: 0, minor: 0, total: 0 };
    counts[f.severity] += 1;
    counts.total += 1;
    pages.set(f.url, counts);
  }
  const listed = Object.entries(summary.byPage);
  const agrees = listed.length === pages.size && listed.every(([url, total]) => pages.get(url)?.total === total);
  if (!agrees) throw new Error('The summary and the findings are not the same list: their pages or counts disagree');

  const rows = listed
    .map(([url]) => [url, pages.get(url)])
    .sort((a, b) => b[1].critical - a[1].critical || b[1].total - a[1].total)
    .map(([url, c]) => [url, c.critical, c.standard, c.minor, c.total]);
  return toCsv([SUMMARY_HEADER, ...rows], options);
}

// --- tab three: the Read Me -----------------------------------------------------------

const STANDARD_NAME = { AU: 'Australian English', US: 'American English' };

// What a server says about a failed page is not bounded, and it goes into a client's document.
const REASON_MAX = 200;
const clip = (s) => (s.length > REASON_MAX ? `${s.slice(0, REASON_MAX)}...` : s);

// "2026-11-02 09:30 UTC". UTC and not a local time, so the same sheet reads the same in
// Ahmedabad and in the client's city. A date that cannot be read is a mistake in the caller.
function when(runAt) {
  const d = runAt instanceof Date ? runAt : typeof runAt === 'string' ? new Date(runAt) : null;
  if (d === null || Number.isNaN(d.getTime())) throw new TypeError('meta.runAt must be a Date or a date string');
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

// What the caller must supply. Each is checked, because a Read Me built from a missing field
// would print "undefined" in a client's document, or worse, would quietly say less than it
// should: a coverage that is not there reads as "no problems". Returns what the rows need
// that is not already in `meta`: the run time as text, and the failed pages with each page
// named once (a page that failed twice is one page not read) and each reason cut.
function checked(meta) {
  if (!isObject(meta)) throw new TypeError('meta must be an object');
  if (!text(meta.host)) throw new TypeError('meta.host must be the site, as text');
  if (!text(meta.jobId)) throw new TypeError('meta.jobId must be text');
  if (!Object.hasOwn(STANDARD_NAME, meta.standard)) throw new TypeError('meta.standard must be "AU" or "US"');
  if (!text(meta.standardReason)) throw new TypeError('meta.standardReason must say why that standard was used');
  if (meta.source !== 'sitemap' && meta.source !== 'crawl') throw new TypeError('meta.source must be "sitemap" or "crawl"');
  if (!count(meta.rejectedCount)) throw new TypeError('meta.rejectedCount must be a whole number, 0 or more');
  if (!count(meta.defaulted)) throw new TypeError('meta.defaulted must be a whole number, 0 or more (anchorVerdicts().defaulted)');
  if (meta.notes !== undefined && (!Array.isArray(meta.notes) || !meta.notes.every(text))) throw new TypeError('meta.notes must be a list of sentences');
  const { coverage, summary } = meta;
  if (!isObject(coverage) || !count(coverage.asked) || !count(coverage.read) || coverage.read > coverage.asked || !Array.isArray(coverage.failed)) {
    throw new TypeError('meta.coverage must be {asked, read, failed: [{url, reason}]} with read no more than asked');
  }
  const failed = new Map();
  for (const f of coverage.failed) {
    if (!isObject(f) || !text(f.url)) throw new TypeError('every failed page in meta.coverage needs a url');
    if (!failed.has(f.url)) failed.set(f.url, text(f.reason) ? clip(f.reason) : 'no reason recorded');
  }
  // More failures than pages missing means the counts and the list are from different runs, and
  // which of them to believe is not this file's call.
  if (failed.size > coverage.asked - coverage.read) {
    throw new TypeError(`meta.coverage lists ${failed.size} failed pages but only ${coverage.asked - coverage.read} are missing from the count`);
  }
  if (!isObject(summary) || !isObject(summary.byPage) || !['total', 'critical', 'standard', 'minor'].every((k) => count(summary[k]))
    || summary.critical + summary.standard + summary.minor !== summary.total) {
    throw new TypeError('meta.summary must be the result of summarise(): total, critical, standard, minor and byPage');
  }
  if (summary.total > 0 && coverage.read === 0) throw new TypeError('meta.summary has findings but meta.coverage says no page was read');
  return { checkedAt: when(meta.runAt), failed: [...failed] };
}

// Two columns, Item and Detail, one fact per row, so the tab reads as a list and not as an
// essay. The order is the order a developer asks: what did it find, what is this, how far did
// it look, what did it use, what should I not trust, what should I do.
function readMeRows(meta) {
  const { checkedAt, failed } = checked(meta);
  const { asked, read } = meta.coverage;
  const { total, critical, standard, minor, byPage } = meta.summary;
  const rows = [['Item', 'Detail']];
  const add = (item, detail) => rows.push([item, detail]);

  // The headline first, because it is the one line every reader came for. It says "on the pages
  // that were read" when none were, so an empty sheet cannot be read as a clean site.
  if (read === 0) add('Result', 'Nothing was checked, so there are no fixes to list.');
  else if (total === 0) add('Result', 'No fixes were found on the pages that were read.');
  else add('Result', `${plural(total, 'fix', 'fixes')} across ${plural(Object.keys(byPage).length, 'page')}: ${critical} critical, ${standard} standard, ${minor} minor.`);

  add('What this is', 'A check of the written copy on the public pages of this site: spelling, grammar, spacing and punctuation. The Findings tab lists every fix, one per row, with the page it is on, the text exactly as it stands and the one correction to use. Each Wrong Text (Now) cell is copied character for character from the page, so for most rows you can press Ctrl+F on that page and land on it. The row below, Finding a row on the page, says where that does not work.');
  // Where Ctrl+F does not land, said before the reader meets the rows it fails on: the page
  // title, the meta description and a form's submit button sort to the top of the sheet.
  add('Finding a row on the page', "A Page title or Meta description row is in the page's HTML head, not in its visible copy, so Ctrl+F will not find it on the page. Change it in the SEO plugin's title and description fields. A Button / CTA row may be a form's submit button, whose label is in the page's markup and not in its text, so Ctrl+F will not find that one either.");
  add('Text hidden until opened', 'Text that is hidden until a tab, accordion or menu is opened is checked too. If Ctrl+F does not find a row, open the section it is in first.');
  add('Correct Text is not always ready to use', 'A few rows cannot carry a ready-made replacement: an unclosed bracket or quotation mark, and a character lost to an encoding fault. On those rows the Correct Text is only the expected shape, not a known fix. The Why column says what to check, so read it before using the Correct Text.');
  add('Site', meta.host);
  add('Checked on', checkedAt);
  add('Job reference', meta.jobId);

  // Coverage first among the caveats. If any page was not read, the sheet says nothing about it.
  if (read === 0) {
    add('Warning', asked === 0
      ? 'No pages were asked for, so nothing on the site has been checked. An empty Findings tab here means no pages were examined, not that the site is clean.'
      : 'No page could be read, so nothing on the site has been checked. An empty Findings tab here means no pages were examined, not that the site is clean.');
  }
  if (asked === 0) add('Pages checked', 'No pages were asked for.');
  else if (read === asked) add('Pages checked', asked === 1 ? 'The page was read and checked.' : asked === 2 ? 'Both pages were read and checked.' : `All ${asked} pages were read and checked.`);
  else if (asked === 1) add('Pages checked', 'The page was not read, so it was not checked.');
  else add('Pages checked', `${read} of the ${asked} pages ${read === 1 ? 'was' : 'were'} read and checked.`); // asked is at least 2 here
  for (const [url, reason] of failed) add('Not read', `${url} - ${reason}`);
  const unaccounted = asked - read - failed.length;
  if (unaccounted > 0) {
    const more = failed.length > 0 ? 'more ' : '';
    add('Not read', `${unaccounted} ${more}${unaccounted === 1 ? 'page was' : 'pages were'} not read, and ${unaccounted === 1 ? 'is' : 'are'} not named in the record of the run.`);
  }
  if (read < asked) add('What that means', 'A page that could not be read has not been checked at all. This sheet says nothing about it, in either direction.');

  if (meta.source === 'sitemap') {
    add('How the pages were found', "From the site's sitemap, which was present, read in full and recent enough to trust as the list of pages.");
  } else {
    add('How the pages were found', "By following links from the homepage, because the site's sitemap was missing or could not be trusted. A page that no other page links to is not reached this way, so it may have been missed.");
  }
  for (const note of meta.notes ?? []) add('Note on the pages', note);

  // standardReason already opens with the standard's name when it comes from detectStandard, so
  // the name is added only when it does not, rather than said twice in a row.
  const name = STANDARD_NAME[meta.standard];
  add('Spelling standard', meta.standardReason.includes(name) ? meta.standardReason : `${name}. ${meta.standardReason}`);
  add('Spelling in the other standard', 'Words spelt in the other standard are listed as "Spelling standard (AU/US)" and graded Minor. They are a question of consistency, and may be a deliberate choice.');

  const n = meta.rejectedCount;
  add('Discarded as unverifiable', n === 0
    ? 'None. Every suggestion made by the automated review matched text on the page and is in the Findings tab.'
    : `${plural(n, 'suggestion')} made by the automated review ${n === 1 ? 'was' : 'were'} discarded because ${n === 1 ? 'it' : 'they'} could not be matched exactly to text on the page, or did not describe a change a reader could see. ${n === 1 ? 'It is' : 'They are'} not in the Findings tab.`);
  const d = meta.defaulted;
  if (d > 0) {
    // Said in terms of what the reader sees in the sheet: three things count here (an Issue Type
    // that could not be used, an explanation that was missing, and one so long it was cut), and
    // each leaves a mark on its row that this sentence names, so a row can be found and judged.
    add('Rows with an unclear type or note', `${plural(d, 'finding')} had no usable Issue Type, no explanation, or an explanation too long to keep whole. ${d === 1 ? 'That row shows' : 'Those rows show'} Other in the Issue Type column, a blank Why, or a Why that ends in "…". The Wrong Text and Correct Text are exact either way.`);
  }

  add('Expect some false positives', 'Brand names, product names, personal names and place names will be flagged as misspelt, and none of them is an error. If a row is not an error, write anything in the Dismiss (not an error) column and leave that text alone.');
  add('Severity', 'Critical means the error is in text that sells: the page title, the meta description, an H1 or H2 heading, a button, or any text that carries a price. Standard means everywhere else. Minor means a spelling that is correct in the other standard. The Findings tab is in that order, then by page.');
  add('Notes column', 'When five or more pages carry the same text (a menu, a footer, a shared block) the row says "appears on N pages" and gives the first page. Fix it once where it is built and it is fixed on all of them.');
  add('Status column', 'For your use: mark a row done when it is fixed on the live site.');
  add('Nothing has been changed', 'Nothing on the site has been changed. This sheet only reports what is on the pages today; every fix is yours to make.');
  return rows;
}

// `meta = {host, jobId, runAt, standard, standardReason, source, coverage, rejectedCount,
// defaulted, summary}`: `summary` is the summarise() result, for the headline; `defaulted` is
// anchorVerdicts().defaulted. Optionally `notes`: the sentences discoverUrls produced about the
// route (a sitemap not trusted, a crawl stopped at its limit), each printed on a row of its
// own. Throws on a meta that is missing something, because a Read Me with a gap in it would say
// less than the truth.
export function readMeCsv(meta, options) {
  return toCsv(readMeRows(meta), options);
}
