import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarise } from '../src/findings.mjs';
import { CELL_MAX, toCsv, findingsCsv, summaryCsv, readMeCsv } from '../src/sheet.mjs';

// The only CSV reader in the project, and it lives here: nothing in the product reads CSV.
// Strips the BOM, then walks the text once, so a quote, a comma or a line break inside a
// quoted cell stays in the cell. A CRLF outside quotes ends a row.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.startsWith(BOM) ? text.slice(1) : text;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i += 1; } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const BOM = String.fromCharCode(0xfeff);
const NBSP = String.fromCharCode(0xa0);
const ZWJ = String.fromCharCode(0x200d);
const MINUS = String.fromCharCode(0x2212);
const ELLIPSIS = String.fromCharCode(0x2026);

const HEADER = ['#', 'Page URL', 'Issue Type', 'Where on the Page', 'Wrong Text (Now)', 'Correct Text (Use This)', 'Why (short note)', 'Severity', 'Dismiss (not an error)', 'Status', 'Notes'];
const finding = (o = {}) => ({
  n: 1, url: 'https://example.com/', type: 'Spelling', where: 'Body paragraph', wrong: 'recieve', correct: 'receive',
  why: 'It is misspelt.', severity: 'standard', seenOnPages: 1, ...o,
});
const rowsOf = (findings) => parseCsv(findingsCsv(findings));
// --- toCsv ----------------------------------------------------------------------------

test('the header row is exactly the eleven columns in order', () => {
  assert.deepEqual(rowsOf([finding()])[0], HEADER);
  assert.deepEqual(rowsOf([])[0], HEADER, 'an empty list still carries the header');
  assert.equal(rowsOf([]).length, 1);
});

test('a cell containing a comma, a quote and a newline survives a round trip', () => {
  const nasty = 'He said, "go"\r\nthen\nleft, "again"';
  const parsed = parseCsv(toCsv([['a', nasty, ''], ['"', ',', '\n']]));
  assert.deepEqual(parsed, [['a', nasty, ''], ['"', ',', '\n']]);
});

test('every cell is quoted, with an inner quote doubled', () => {
  assert.equal(toCsv([['a', 'b"c', '']]), BOM + '"a","b""c",""\r\n');
});

test('a cell beginning with = is prefixed with an apostrophe so Sheets reads it as text', () => {
  assert.deepEqual(parseCsv(toCsv([['=HYPERLINK("http://evil","x")']])), [['\'=HYPERLINK("http://evil","x")']]);
});

test('a cell beginning with + or @ is prefixed the same way', () => {
  assert.deepEqual(parseCsv(toCsv([['+91 98250 00000', '@everyone']])), [["'+91 98250 00000", "'@everyone"]]);
});

test('a cell beginning with - is prefixed the same way', () => {
  assert.deepEqual(parseCsv(toCsv([['-1+1', '- Home']])), [["'-1+1", "'- Home"]]);
});

test('the apostrophe is added only to that leading character, nothing else changes', () => {
  const text = `=teh  cat ${NBSP} "x"${NBSP}`;
  const [[cell]] = parseCsv(toCsv([[text]]));
  assert.equal(cell, `'${text}`);
  assert.equal(cell.slice(1), text, 'the rest is byte for byte what went in');
  // The guard is for the leading character only: the same characters anywhere else, a
  // leading space and the minus sign are left exactly as they are.
  const plain = ['a=b', 'a+b', 'a-b', 'a@b', ' =b', `${MINUS} 5`, ''];
  assert.deepEqual(parseCsv(toCsv([plain])), [plain]);
});

// UNVERIFIED. This pins what the file contains, not what Sheets does with it. A leading
// apostrophe already in the copy ("'tis") is not doubled, and a converting import is expected
// to take it as a text marker and drop it, so the cell would read "tis". Nobody has run that
// import yet; if it shows otherwise, this test changes with it.
test('a leading apostrophe already in the copy is passed through, not doubled (unverified against a real import)', () => {
  assert.deepEqual(parseCsv(toCsv([["'tis", "'=b"]])), [["'tis", "'=b"]]);
});

test('the guard reaches every column of a findings row, wrong and correct text included', () => {
  const [, row] = rowsOf([finding({ wrong: '+91 98250 00000', correct: '+91 98250 00001', why: '=why', url: '@x' })]);
  assert.equal(row[1], "'@x");
  assert.equal(row[4], "'+91 98250 00000");
  assert.equal(row[5], "'+91 98250 00001");
  assert.equal(row[6], "'=why");
});

test('the file starts with a UTF-8 BOM and uses CRLF', () => {
  const csv = toCsv([['a'], ['b']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.deepEqual([...Buffer.from(csv).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(csv, BOM + '"a"\r\n"b"\r\n');
  assert.equal(csv.replace(/\r\n/g, '').includes('\n'), false, 'no bare line feed outside a cell');
  assert.equal(csv.split(BOM).length, 2, 'one BOM, not one per row');
});

test('non-ASCII copy is written through unchanged', () => {
  const copy = ['Ryle’s tube', 'café', 'ગુજરાતી', '₹1,250', `a${NBSP}b`, `x${ZWJ}y`];
  const csv = toCsv([copy]);
  assert.deepEqual(parseCsv(csv), [copy]);
  assert.ok(Buffer.from(csv).includes(Buffer.from('Ryle’s tube')), "the bytes are the page's bytes");
});

test('whitespace in a cell is never trimmed or collapsed', () => {
  const cells = ['the ', ' the', 'a  b', `a${NBSP}b `, '\t'];
  assert.deepEqual(parseCsv(toCsv([cells])), [cells]);
});

test('numbers are written as digits, a missing cell as empty, and anything else is refused', () => {
  assert.deepEqual(parseCsv(toCsv([[0, 12, null, undefined]])), [['0', '12', '', '']]);
  assert.throws(() => toCsv([[Infinity]]), TypeError);
  assert.throws(() => toCsv([[true]]), TypeError);
  assert.throws(() => toCsv([[{}]]), TypeError);
  assert.throws(() => toCsv([[NaN]]), TypeError);
  assert.throws(() => toCsv('nope'), TypeError);
  assert.throws(() => toCsv(['nope']), TypeError);
});

// --- findingsCsv ----------------------------------------------------------------------

test('a finding becomes one row in the column order, the quoted text exact', () => {
  const f = finding({ n: 3, url: 'https://example.com/about', type: 'Repeated word', where: 'Main heading (H1)', wrong: 'the the ', correct: 'the ', severity: 'critical' });
  const [, row] = rowsOf([f]);
  assert.deepEqual(row, ['3', 'https://example.com/about', 'Repeated word', 'Main heading (H1)', 'the the ', 'the ', 'It is misspelt.', 'critical', '', '', '']);
});

test('Dismiss and Status are written empty', () => {
  const rows = rowsOf([finding({ n: 1 }), finding({ n: 2, wrong: 'teh', correct: 'the' })]);
  for (const row of rows.slice(1)) {
    assert.equal(row[8], '');
    assert.equal(row[9], '');
  }
});

test('Notes says "appears on 27 pages" when seenOnPages is 27 and is empty when it is 1', () => {
  const rows = rowsOf([finding({ seenOnPages: 27 }), finding({ n: 2, seenOnPages: 1 }), finding({ n: 3, seenOnPages: undefined })]);
  assert.equal(rows[1][10], 'appears on 27 pages');
  assert.equal(rows[2][10], '');
  assert.equal(rows[3][10], '');
  assert.equal(rows[1].length, 11);
  assert.equal(rowsOf([finding({ seenOnPages: 5 })])[1][10], 'appears on 5 pages');
  assert.equal(rowsOf([finding({ seenOnPages: 2 })])[1][10], 'appears on 2 pages');
});

test('the rows keep the order they were given', () => {
  const rows = rowsOf([finding({ n: 1, wrong: 'b', correct: 'B' }), finding({ n: 2, wrong: 'a', correct: 'A' })]);
  assert.deepEqual(rows.slice(1).map((r) => r[0]), ['1', '2']);
});

test('findingsCsv refuses anything that is not a list of findings', () => {
  assert.throws(() => findingsCsv(), TypeError);
  assert.throws(() => findingsCsv({}), TypeError);
  assert.throws(() => findingsCsv([null]), TypeError);
});

// --- summaryCsv -----------------------------------------------------------------------

const PAGE_A = 'https://example.com/';
const PAGE_B = 'https://example.com/about';
const PAGE_C = 'https://example.com/contact';
const SAMPLE = [
  finding({ n: 1, url: PAGE_B, severity: 'critical', wrong: 'a', correct: 'A' }),
  finding({ n: 2, url: PAGE_A, severity: 'standard', wrong: 'b', correct: 'B' }),
  finding({ n: 3, url: PAGE_A, severity: 'standard', wrong: 'c', correct: 'C' }),
  finding({ n: 4, url: PAGE_A, severity: 'minor', wrong: 'd', correct: 'D' }),
  finding({ n: 5, url: PAGE_C, severity: 'minor', wrong: 'e', correct: 'E' }),
];

const META = {
  host: 'globex.example.au', jobId: 'globex-20261102-a1b2', runAt: '2026-11-02T09:30:00.000Z',
  standard: 'AU', standardReason: 'Australian English, from the .au domain (31 Australian spellings against 2 American ones)',
  source: 'sitemap', coverage: { asked: 27, read: 27, failed: [] }, rejectedCount: 0, defaulted: 0,
  summary: summarise(SAMPLE, { asked: 27, read: 27, failed: [] }),
};
const readMe = (over = {}) => parseCsv(readMeCsv({ ...META, ...over }));
const readMeText = (over) => readMe(over).map((r) => r.join(' | ')).join('\n');

test('summaryCsv has one row per page with its counts by severity', () => {
  const rows = parseCsv(summaryCsv(summarise(SAMPLE, META.coverage), SAMPLE));
  assert.deepEqual(rows[0], ['Page URL', 'Critical', 'Standard', 'Minor', 'Total']);
  assert.equal(rows.length, 4, 'a header and three pages');
  const by = Object.fromEntries(rows.slice(1).map(([url, ...counts]) => [url, counts]));
  assert.deepEqual(by[PAGE_A], ['0', '2', '1', '3']);
  assert.deepEqual(by[PAGE_B], ['1', '0', '0', '1']);
  assert.deepEqual(by[PAGE_C], ['0', '0', '1', '1']);
});

test('summaryCsv puts the page with the most critical errors first, then the most errors', () => {
  const rows = parseCsv(summaryCsv(summarise(SAMPLE, META.coverage), SAMPLE));
  assert.deepEqual(rows.slice(1).map((r) => r[0]), [PAGE_B, PAGE_A, PAGE_C]);
});

test('summaryCsv with no findings is the header alone', () => {
  assert.deepEqual(parseCsv(summaryCsv(summarise([], META.coverage), [])), [['Page URL', 'Critical', 'Standard', 'Minor', 'Total']]);
});

test('summaryCsv refuses a summary and findings that do not describe the same list', () => {
  const summary = summarise(SAMPLE, META.coverage);
  assert.throws(() => summaryCsv(summary, SAMPLE.slice(1)), /same list/i);
  assert.throws(() => summaryCsv(summary, [...SAMPLE, finding({ n: 6, url: 'https://example.com/other', wrong: 'z', correct: 'Z' })]), /same list/i);
  assert.throws(() => summaryCsv(summary), TypeError);
  assert.throws(() => summaryCsv(null, SAMPLE), TypeError);
});

test('a page whose address is "__proto__" or begins with = is still one row', () => {
  const odd = [finding({ url: '__proto__' }), finding({ n: 2, url: '=cmd', wrong: 'x', correct: 'y' })];
  const rows = parseCsv(summaryCsv(summarise(odd, META.coverage), odd));
  assert.deepEqual(rows.slice(1).map((r) => r[0]).sort(), ["'=cmd", '__proto__']);
});

// --- readMeCsv ------------------------------------------------------------------------

const rowOf = (rows, item) => rows.find((r) => r[0] === item);
const detail = (rows, item) => rowOf(rows, item)?.[1];

test('readMeCsv says what the sheet is, the site, the date and the job', () => {
  const rows = readMe();
  assert.match(detail(rows, 'What this is'), /Ctrl\+F/);
  assert.equal(detail(rows, 'Site'), 'globex.example.au');
  assert.equal(detail(rows, 'Checked on'), '2026-11-02 09:30 UTC');
  assert.equal(detail(rows, 'Job reference'), 'globex-20261102-a1b2');
});

test('readMeCsv opens with the headline: how many fixes across how many pages', () => {
  const rows = readMe();
  assert.deepEqual(rows[1], ['Result', '5 fixes across 3 pages: 1 critical, 2 standard, 2 minor.']);
  const one = [finding()];
  const oneSummary = summarise(one, META.coverage);
  assert.equal(detail(readMe({ summary: oneSummary }), 'Result'), '1 fix across 1 page: 0 critical, 1 standard, 0 minor.');
});

test('readMeCsv says "no fixes" only for pages that were read, and never reads an empty sheet as a clean site', () => {
  const none = summarise([], META.coverage);
  assert.equal(detail(readMe({ summary: none }), 'Result'), 'No fixes were found on the pages that were read.');
  const unread = readMe({ summary: none, coverage: { asked: 3, read: 0, failed: [{ url: 'https://globex.example.au/', reason: 'HTTP 503' }] } });
  assert.equal(detail(unread, 'Result'), 'Nothing was checked, so there are no fixes to list.');
  assert.throws(() => readMeCsv({ ...META, coverage: { asked: 3, read: 0, failed: [] } }), /no page was read/);
});

test('readMeCsv states that all the pages were read when they were', () => {
  assert.equal(detail(readMe(), 'Pages checked'), 'All 27 pages were read and checked.');
  assert.equal(rowOf(readMe(), 'Not read'), undefined);
});

test('readMeCsv names the pages that could not be read', () => {
  const failed = [
    { url: 'https://globex.example.au/old', reason: 'HTTP 404' },
    { url: 'https://globex.example.au/slow', reason: 'timed out after 15s' },
    { url: 'https://globex.example.au/pdf', reason: 'not a web page' },
    { url: 'https://globex.example.au/x', reason: 'HTTP 500' },
  ];
  const rows = readMe({ coverage: { asked: 27, read: 23, failed } });
  assert.equal(detail(rows, 'Pages checked'), '23 of the 27 pages were read and checked.');
  const notRead = rows.filter((r) => r[0] === 'Not read');
  assert.equal(notRead.length, 4, 'one row per page, so each can be found and read');
  assert.equal(notRead[0][1], 'https://globex.example.au/old - HTTP 404');
  assert.equal(notRead[3][1], 'https://globex.example.au/x - HTTP 500');
  assert.match(detail(rows, 'What that means'), /has not been checked at all/);
});

test('a page that failed twice is one page not read, and a long reason is cut', () => {
  const long = 'x'.repeat(5000);
  const failed = [
    { url: 'https://globex.example.au/a', reason: 'HTTP 404' },
    { url: 'https://globex.example.au/a', reason: 'HTTP 500' },
    { url: 'https://globex.example.au/b', reason: long },
  ];
  const rows = readMe({ coverage: { asked: 5, read: 3, failed } });
  const notRead = rows.filter((r) => r[0] === 'Not read');
  assert.equal(notRead.length, 2, 'the duplicate is not a third row, and not an unaccounted page either');
  assert.equal(notRead[0][1], 'https://globex.example.au/a - HTTP 404', 'the first reason is kept');
  assert.ok(notRead[1][1].length < 300, 'the reason is clipped');
  assert.ok(notRead[1][1].startsWith(`https://globex.example.au/b - ${'x'.repeat(200)}`));
});

test('a reason of exactly 200 characters is kept whole, and one of 201 is cut to 200 and marked', () => {
  const reasonOf = (n) => detail(readMe({ coverage: { asked: 2, read: 1, failed: [{ url: 'https://globex.example.au/r', reason: 'x'.repeat(n) }] } }), 'Not read');
  assert.equal(reasonOf(199), `https://globex.example.au/r - ${'x'.repeat(199)}`);
  assert.equal(reasonOf(200), `https://globex.example.au/r - ${'x'.repeat(200)}`, 'the limit itself is not cut');
  assert.equal(reasonOf(201), `https://globex.example.au/r - ${'x'.repeat(200)}...`, 'one over is cut to the limit, then marked');
});

test('a Not read row never nests parentheses around a reason that has its own', () => {
  const rows = readMe({ coverage: { asked: 2, read: 1, failed: [{ url: 'https://globex.example.au/p', reason: 'not a web page (application/pdf)' }] } });
  assert.equal(detail(rows, 'Not read'), 'https://globex.example.au/p - not a web page (application/pdf)');
});

test('readMeCsv says so loudly when no page could be read at all', () => {
  const rows = readMe({ coverage: { asked: 3, read: 0, failed: [{ url: 'https://globex.example.au/', reason: 'HTTP 503' }] }, summary: summarise([], null) });
  assert.match(detail(rows, 'Warning'), /^No page could be read, so nothing on the site has been checked\. An empty Findings tab here means no pages were examined, not that the site is clean\.$/);
  assert.equal(detail(rows, 'Pages checked'), '0 of the 3 pages were read and checked.');
});

test('readMeCsv does not say "All 0 pages were read" when no page was asked for', () => {
  const rows = readMe({ coverage: { asked: 0, read: 0, failed: [] }, summary: summarise([], null) });
  assert.equal(detail(rows, 'Pages checked'), 'No pages were asked for.');
  assert.match(detail(rows, 'Warning'), /^No pages were asked for/);
  assert.doesNotMatch(rows.map((r) => r[1]).join('\n'), /All 0|No page could be read/);
});

test('readMeCsv admits pages that are missing and not accounted for', () => {
  const rows = readMe({ coverage: { asked: 10, read: 7, failed: [{ url: 'https://globex.example.au/a', reason: 'HTTP 404' }] } });
  const notRead = rows.filter((r) => r[0] === 'Not read');
  assert.equal(notRead.length, 2);
  assert.equal(notRead[1][1], '2 more pages were not read, and are not named in the record of the run.');
});

test('readMeCsv states the route that found the pages, and why', () => {
  assert.match(detail(readMe({ source: 'sitemap' }), 'How the pages were found'), /^From the site's sitemap, which was present, read in full and recent enough to trust/);
  const crawl = detail(readMe({ source: 'crawl' }), 'How the pages were found');
  assert.match(crawl, /^By following links from the homepage, because the site's sitemap was missing or could not be trusted\./);
  assert.match(crawl, /A page that no other page links to is not reached this way, so it may have been missed\.$/);
});

test('readMeCsv carries the route notes it is given, one per row', () => {
  const rows = readMe({ source: 'crawl', notes: ['The crawl stopped at 50 pages; the site has more pages that are not checked.', 'No sitemap found.'] });
  const notes = rows.filter((r) => r[0] === 'Note on the pages');
  assert.equal(notes.length, 2);
  assert.match(notes[0][1], /stopped at 50 pages/);
});

test('readMeCsv states the spelling standard and the reason, once', () => {
  const rows = readMe();
  assert.equal(rows.filter((r) => r[0] === 'Spelling standard').length, 1);
  assert.equal(detail(rows, 'Spelling standard'), META.standardReason, 'a reason that opens with the name is not preceded by it');
  assert.equal(rowOf(rows, 'Why that standard'), undefined);
  const us = readMe({ standard: 'US', standardReason: 'the default for this site' });
  assert.equal(detail(us, 'Spelling standard'), 'American English. the default for this site', 'a reason that does not name the standard gets it added');
});

test('readMeCsv states how many findings were discarded, and does not claim a single cause', () => {
  const discarded = (n) => detail(readMe({ rejectedCount: n }), 'Discarded as unverifiable');
  assert.match(discarded(0), /^None\./);
  assert.match(discarded(14), /^14 suggestions made by the automated review were discarded because they could not be matched exactly to text on the page, or did not describe a change a reader could see\. They are not in the Findings tab\.$/);
  assert.match(discarded(1), /^1 suggestion made by the automated review was discarded because it could not be matched exactly to text on the page, or did not describe a change a reader could see\. It is not in the Findings tab\.$/);
  assert.doesNotMatch(discarded(14), /because the text quoted is not on the page/);
});

test('readMeCsv says what a reader will see on rows whose type or note was defaulted, and nothing when there are none', () => {
  const ITEM = 'Rows with an unclear type or note';
  const tail = `Other in the Issue Type column, a blank Why, or a Why that ends in "${ELLIPSIS}". The Wrong Text and Correct Text are exact either way.`;
  assert.equal(rowOf(readMe({ defaulted: 0 }), ITEM), undefined);
  assert.equal(detail(readMe({ defaulted: 3 }), ITEM), `3 findings had no usable Issue Type, no explanation, or an explanation too long to keep whole. Those rows show ${tail}`);
  assert.equal(detail(readMe({ defaulted: 1 }), ITEM), `1 finding had no usable Issue Type, no explanation, or an explanation too long to keep whole. That row shows ${tail}`);
});

test('readMeCsv says brand and personal names are expected false positives for the Dismiss column', () => {
  const d = detail(readMe(), 'Expect some false positives');
  assert.match(d, /^Brand names, product names, personal names and place names/);
  assert.match(d, /write anything in the Dismiss \(not an error\) column and leave that text alone\.$/);
});

test('readMeCsv says nothing on the site has been changed', () => {
  assert.match(detail(readMe(), 'Nothing has been changed'), /^Nothing on the site has been changed\./);
});

test('readMeCsv explains each severity by what puts a row in it, and the Notes column', () => {
  const sev = detail(readMe(), 'Severity');
  assert.match(sev, /Critical means the error is in text that sells: the page title, the meta description, an H1 or H2 heading, a button, or any text that carries a price\./);
  assert.match(sev, /Standard means everywhere else\./);
  assert.match(sev, /Minor means a spelling that is correct in the other standard\./);
  assert.doesNotMatch(sev, /:[^.]*:/, 'one colon per sentence');
  assert.match(detail(readMe(), 'Notes column'), /the row says "appears on N pages" and gives the first page\./);
  assert.match(detail(readMe(), 'Notes column'), /^When five or more pages carry the same text /, 'only a text on five or more pages is folded, and the row says so');
  assert.match(detail(readMe(), 'Notes column'), /Fix it once where it is built and it is fixed on all of them\.$/);
});

test('readMeCsv is a two-column table with a header, and every row has both cells', () => {
  const rows = readMe({ defaulted: 2, notes: ['A note.'], coverage: { asked: 3, read: 2, failed: [{ url: 'https://globex.example.au/a', reason: 'HTTP 404' }] } });
  assert.deepEqual(rows[0], ['Item', 'Detail']);
  for (const r of rows) {
    assert.equal(r.length, 2);
    assert.notEqual(r[0], '');
    assert.notEqual(r[1], '');
  }
});

test('readMeCsv reads a Date and an ISO string for runAt the same way', () => {
  assert.equal(readMeText({ runAt: new Date('2026-11-02T09:30:00Z') }), readMeText());
});

test('readMeCsv refuses a meta that would make the sheet dishonest or meaningless', () => {
  const bad = (over) => assert.throws(() => readMeCsv({ ...META, ...over }), TypeError, JSON.stringify(over));
  assert.throws(() => readMeCsv(), TypeError);
  bad({ coverage: undefined });
  bad({ coverage: { asked: 27, read: 30, failed: [] } });
  bad({ coverage: { asked: '27', read: 27, failed: [] } });
  bad({ coverage: { asked: 27, read: 27 } });
  bad({ coverage: { asked: 27, read: 26, failed: [{ reason: 'x' }] } });
  bad({ coverage: { asked: 27, read: 27, failed: [{ url: 'https://globex.example.au/a', reason: 'x' }] } });
  bad({ rejectedCount: undefined });
  bad({ rejectedCount: -1 });
  bad({ rejectedCount: 1.5 });
  bad({ defaulted: undefined });
  bad({ defaulted: -1 });
  bad({ summary: undefined });
  bad({ summary: { ...META.summary, total: 99 } });
  bad({ summary: { ...META.summary, byPage: undefined } });
  bad({ runAt: 'not a date' });
  bad({ runAt: undefined });
  bad({ source: 'guess' });
  bad({ standard: 'FR' });
  bad({ host: '' });
  bad({ standardReason: '' });
  bad({ notes: 'one string' });
});

test('a failed page with no reason on record still gets its row', () => {
  const rows = readMe({ coverage: { asked: 2, read: 1, failed: [{ url: 'https://globex.example.au/a' }] } });
  assert.equal(detail(rows, 'Not read'), 'https://globex.example.au/a - no reason recorded');
});

test('a note that begins with a formula character is guarded like any other cell', () => {
  const rows = readMe({ notes: ['=1+1'] });
  assert.equal(detail(rows, 'Note on the pages'), "'=1+1");
});

// --- the formula guard is an option, on by default ------------------------------------

test('guardFormulas: false writes every cell as it is, in all three builders', () => {
  const off = { guardFormulas: false };
  assert.deepEqual(parseCsv(toCsv([['=1+1', '+91 98250 00000', '-5 off', '@x']], off)), [['=1+1', '+91 98250 00000', '-5 off', '@x']]);
  const [, row] = parseCsv(findingsCsv([finding({ wrong: '+91 98250 00000', correct: '+91 98250 00001', url: '@x' })], off));
  assert.deepEqual([row[1], row[4], row[5]], ['@x', '+91 98250 00000', '+91 98250 00001']);
  const odd = [finding({ url: '=cmd' })];
  assert.equal(parseCsv(summaryCsv(summarise(odd, null), odd, off))[1][0], '=cmd');
  assert.equal(detail(parseCsv(readMeCsv({ ...META, notes: ['=1+1'] }, off)), 'Note on the pages'), '=1+1');
});

test('guardFormulas defaults to on, and only a boolean is accepted', () => {
  assert.equal(toCsv([['=1']]), toCsv([['=1']], {}));
  assert.equal(toCsv([['=1']]), toCsv([['=1']], { guardFormulas: true }));
  assert.notEqual(toCsv([['=1']]), toCsv([['=1']], { guardFormulas: false }));
  for (const v of ['false', 0, null, 'no']) assert.throws(() => toCsv([['=1']], { guardFormulas: v }), TypeError);
  assert.throws(() => toCsv([['=1']], 'off'), TypeError);
  assert.throws(() => findingsCsv([], { guardFormulas: 'false' }), TypeError);
});

test('a number cell is never given an apostrophe, whatever its sign', () => {
  assert.deepEqual(parseCsv(toCsv([[-5, 0, 7]])), [['-5', '0', '7']]);
});

// --- a sheet never carries a row it could not stand behind -----------------------------

test('findingsCsv refuses a finding that would print an unfindable or fix-less row', () => {
  const refuses = (over, why) => assert.throws(() => findingsCsv([finding(over)]), (e) => e instanceof TypeError && /Finding 1 cannot be a row/.test(e.message), why ?? JSON.stringify(over));
  refuses({ severity: 'bogus' });
  refuses({ severity: undefined });
  refuses({ severity: 'Critical' });
  refuses({ wrong: undefined });
  refuses({ wrong: '' });
  refuses({ wrong: '   ' });
  refuses({ wrong: 42 });
  refuses({ correct: undefined });
  refuses({ correct: '' });
  refuses({ correct: null });
  refuses({ wrong: 'same', correct: 'same' });
  refuses({ url: undefined });
  refuses({ url: '' });
  refuses({ seenOnPages: '27' });
  refuses({ seenOnPages: 2.5 });
  refuses({ seenOnPages: 0 });
  refuses({ n: -1 });
  refuses({ n: 1.5 });
  refuses({ n: '1' });
  refuses({ n: undefined });
  refuses({ type: undefined });
  refuses({ where: '' });
  refuses({ why: undefined });
  assert.throws(() => findingsCsv([finding(), finding({ wrong: undefined })]), /Finding 2 cannot/, 'the message says which one');
});

test('findingsCsv accepts the things that look odd but are real', () => {
  // A trailing space is a real correction; an empty "why" is allowed (the gate defaults it);
  // no page count at all, or null, means one page.
  const rows = rowsOf([finding({ wrong: 'the the', correct: 'the ', why: '', seenOnPages: null })]);
  assert.equal(rows[1][4], 'the the');
  assert.equal(rows[1][5], 'the ');
  assert.equal(rows[1][10], '');
});

test('a cell too long for Google Sheets is refused, not cut', () => {
  const edge = 'a'.repeat(CELL_MAX);
  assert.equal(parseCsv(toCsv([[edge]]))[0][0].length, CELL_MAX, 'exactly the limit is fine');
  assert.throws(() => toCsv([['a'.repeat(CELL_MAX + 1)]]), RangeError);
  assert.throws(() => findingsCsv([finding({ wrong: 'x'.repeat(CELL_MAX + 1), correct: 'y' })]), RangeError);
  assert.throws(() => toCsv([['=' + 'a'.repeat(CELL_MAX)]]), RangeError, 'the guard counts toward the limit');
  assert.equal(CELL_MAX, 50_000);
});


// --- grammar at 0, 1 and 2: every sentence that depends on a count ----------------------

const failedPages = (n) => Array.from({ length: n }, (_, i) => ({ url: `https://globex.example.au/f${i + 1}`, reason: 'HTTP 404' }));
const noFindings = summarise([], null);

test('"Pages checked" and the unaccounted-pages row agree with their counts at every asked, read and failed from 0 to 3', () => {
  const expected = (asked, read) => {
    if (asked === 0) return 'No pages were asked for.';
    if (read === asked) return asked === 1 ? 'The page was read and checked.' : asked === 2 ? 'Both pages were read and checked.' : `All ${asked} pages were read and checked.`;
    if (asked === 1) return 'The page was not read, so it was not checked.';
    return `${read} of the ${asked} pages ${read === 1 ? 'was' : 'were'} read and checked.`;
  };
  for (let asked = 0; asked <= 3; asked += 1) {
    for (let read = 0; read <= asked; read += 1) {
      for (let failed = 0; failed <= asked - read; failed += 1) {
        const rows = readMe({ coverage: { asked, read, failed: failedPages(failed) }, summary: read === 0 ? noFindings : META.summary });
        const where = `asked ${asked}, read ${read}, failed ${failed}`;
        assert.equal(detail(rows, 'Pages checked'), expected(asked, read), where);
        assert.equal(rows.filter((r) => r[0] === 'Not read' && r[1].startsWith('https://')).length, failed, where);
        const unaccounted = asked - read - failed;
        const open = rows.filter((r) => r[0] === 'Not read' && !r[1].startsWith('https://'));
        assert.equal(open.length, unaccounted > 0 ? 1 : 0, where);
        if (unaccounted > 0) {
          const more = failed > 0 ? 'more ' : '';
          assert.equal(open[0][1], `${unaccounted} ${more}${unaccounted === 1 ? 'page was' : 'pages were'} not read, and ${unaccounted === 1 ? 'is' : 'are'} not named in the record of the run.`, where);
        }
      }
    }
  }
});

test('the sentences the reviewer found, word for word', () => {
  assert.equal(detail(readMe({ coverage: { asked: 2, read: 1, failed: failedPages(1) } }), 'Pages checked'), '1 of the 2 pages was read and checked.');
  assert.equal(detail(readMe({ coverage: { asked: 3, read: 2, failed: failedPages(1) } }), 'Pages checked'), '2 of the 3 pages were read and checked.');
  assert.equal(detail(readMe({ coverage: { asked: 1, read: 1, failed: [] } }), 'Pages checked'), 'The page was read and checked.');
  assert.equal(detail(readMe({ coverage: { asked: 2, read: 2, failed: [] } }), 'Pages checked'), 'Both pages were read and checked.');
  assert.equal(detail(readMe({ coverage: { asked: 2, read: 1, failed: [] } }), 'Not read'), '1 page was not read, and is not named in the record of the run.');
  assert.equal(detail(readMe({ coverage: { asked: 3, read: 1, failed: failedPages(1) } }), 'Not read'), 'https://globex.example.au/f1 - HTTP 404');
});

test('no count-dependent sentence in the Read Me puts a plural noun after 1 or a singular after anything else', () => {
  const summaries = [[0, 0], [1, 1], [2, 1], [2, 2]].map(([total, pages]) => ({
    total, critical: total, standard: 0, minor: 0, byPage: Object.fromEntries(Array.from({ length: pages }, (_, i) => [`https://globex.example.au/p${i}`, total / pages])),
  }));
  const wrong = /\b1 (pages|fixes|suggestions|findings|more pages)\b|\b(?:0|[2-9]|\d\d+) (page|fix|suggestion|finding)\b|\bAll [012] pages\b|\b1 of the [01] page/;
  let checked = 0;
  for (const summary of summaries) {
    for (const rejectedCount of [0, 1, 2]) {
      for (const defaulted of [0, 1, 2]) {
        for (const [asked, read, failed] of [[0, 0, 0], [1, 0, 1], [1, 1, 0], [2, 0, 2], [2, 1, 1], [2, 1, 0], [2, 2, 0], [3, 1, 1]]) {
          if (read === 0 && summary.total > 0) continue;
          const text = readMe({ summary, rejectedCount, defaulted, coverage: { asked, read, failed: failedPages(failed) } }).map((r) => r[1]).join('\n');
          assert.doesNotMatch(text, wrong, JSON.stringify({ total: summary.total, rejectedCount, defaulted, asked, read, failed }));
          checked += 1;
        }
      }
    }
  }
  assert.ok(checked > 100, 'the sweep actually ran');
  // The check itself catches the slips it is there for.
  for (const bad of ['1 pages were', 'All 1 pages', '2 page was', '0 fix', '1 more pages']) assert.match(bad, wrong, bad);
});

test('the headline and the discarded and defaulted rows agree with their counts at 1 and 2', () => {
  const headline = (total, pages) => detail(readMe({ summary: { total, critical: total, standard: 0, minor: 0, byPage: Object.fromEntries(Array.from({ length: pages }, (_, i) => [`u${i}`, 1])) } }), 'Result');
  assert.equal(headline(1, 1), '1 fix across 1 page: 1 critical, 0 standard, 0 minor.');
  assert.equal(headline(2, 1), '2 fixes across 1 page: 2 critical, 0 standard, 0 minor.');
  assert.equal(headline(2, 2), '2 fixes across 2 pages: 2 critical, 0 standard, 0 minor.');
  const discarded = (n) => detail(readMe({ rejectedCount: n }), 'Discarded as unverifiable');
  assert.match(discarded(2), /^2 suggestions made by the automated review were discarded because they /);
  assert.match(discarded(1), /^1 suggestion made by the automated review was discarded because it /);
  const defaulted = (n) => detail(readMe({ defaulted: n }), 'Rows with an unclear type or note');
  assert.match(defaulted(2), /^2 findings had no usable .* Those rows show /);
  assert.match(defaulted(1), /^1 finding had no usable .* That row shows /);
});

// --- where the promises stop: Ctrl+F, hidden text, and a Correct Text that is not a paste ---

test('the Read Me says where Ctrl+F does not land: the head of the page, and a form submit button', () => {
  const d = detail(readMe(), 'Finding a row on the page');
  assert.match(d, /Page title or Meta description row is in the page's HTML head, not in its visible copy/);
  assert.match(d, /SEO plugin's title and description fields/);
  assert.match(d, /Button \/ CTA row may be a form's submit button/);
  assert.match(d, /label is in the page's markup and not in its text/);
  assert.match(detail(readMe(), 'What this is'), /for most rows you can press Ctrl\+F/, 'the general promise is no longer unqualified');
  assert.match(detail(readMe(), 'What this is'), /Finding a row on the page/, 'and it points at the row that qualifies it');
});

test('the Read Me says text hidden until a tab, accordion or menu is opened is checked too, next to the Ctrl+F row', () => {
  const rows = readMe();
  const d = detail(rows, 'Text hidden until opened');
  assert.match(d, /hidden until a tab, accordion or menu is opened is checked too/);
  assert.match(d, /If Ctrl\+F does not find a row, open the section it is in first\./);
  const at = (item) => rows.findIndex((r) => r[0] === item);
  assert.equal(at('Text hidden until opened'), at('Finding a row on the page') + 1);
});

test('the Read Me says an unclosed bracket or quotation mark and a lost character have no ready-made replacement', () => {
  const d = detail(readMe(), 'Correct Text is not always ready to use');
  assert.match(d, /unclosed bracket or quotation mark, and a character lost to an encoding fault/);
  assert.match(d, /not a known fix/);
  assert.match(d, /Why column says what to check, so read it before using the Correct Text\./);
});

test('the new Read Me rows are there whatever the run, including a run that read nothing', () => {
  for (const over of [{ defaulted: 3 }, { summary: summarise([], null), coverage: { asked: 3, read: 0, failed: [] } }, { summary: summarise([], null), coverage: { asked: 0, read: 0, failed: [] } }]) {
    const rows = readMe(over);
    for (const item of ['Finding a row on the page', 'Text hidden until opened', 'Correct Text is not always ready to use']) assert.ok(rowOf(rows, item), item);
  }
});
