import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarise } from '../src/findings.mjs';
import { readMeCsv } from '../src/sheet.mjs';
import { DEFAULT_SIGN_OFF, draftEmail } from '../src/deckmail.mjs';

const HOST = 'globex.example.au';
const SHEET = 'https://docs.google.com/spreadsheets/d/EXAMPLE-SHEET-ID/edit';
const NOW = new Date('2026-11-02T10:00:00Z');
const RUN_AT = '2026-11-02T09:30:00Z';
const base = 'https://globex.example.au';
const DASH = String.fromCharCode(0x2014);
const ELLIPSIS = String.fromCharCode(0x2026);

const finding = (o = {}) => ({
  n: 1, url: `${base}/`, type: 'Spelling', where: 'Body paragraph', wrong: 'recieve', correct: 'receive',
  why: 'It is misspelt.', severity: 'standard', seenOnPages: 1, ...o,
});

// A run as the report command would hand it over: the findings, their summary, and the meta the Read Me uses.
function run({ findings, asked = 27, read = asked, failed = [], source = 'sitemap', notes, standard = 'AU' } = {}) {
  const coverage = { asked, read, failed };
  const summary = summarise(findings, coverage);
  const meta = {
    host: HOST, jobId: 'copycheck-20261102-0930', runAt: RUN_AT, standard,
    standardReason: standard === 'AU' ? 'Australian English: the site is a .example.au and its copy uses it.' : 'American English: the site uses it.',
    source, coverage, rejectedCount: 2, defaulted: 0, summary,
    ...(notes ? { notes } : {}),
  };
  return { to: 'Dana Whitlock <dana@globex.example>', host: HOST, findings, summary, meta, sheetUrl: SHEET, now: NOW };
}

const FINDINGS = [
  finding({ n: 1, url: `${base}/`, type: 'Spelling', where: 'Main heading (H1)', wrong: 'Trainnig that gets you job-ready', correct: 'Training that gets you job-ready', why: 'Training is misspelt.', severity: 'critical' }),
  finding({ n: 2, url: `${base}/courses/keelboat-sailing/`, type: 'Repeated word', where: 'Button / CTA', wrong: 'Enrol now now', correct: 'Enrol now', why: 'The word now is repeated.', severity: 'critical' }),
  finding({ n: 3, url: `${base}/courses/powerboat-handling/`, type: 'Spelling', where: 'Body paragraph', wrong: 'Fees start from $4,950 and incldue all materials.', correct: 'Fees start from $4,950 and include all materials.', why: 'Include is misspelt, in text that carries a price.', severity: 'critical' }),
  finding({ n: 4, url: `${base}/about/`, type: 'Grammar', where: 'Body paragraph', wrong: 'Our trainers has decades of experience', correct: 'Our trainers have decades of experience', why: 'The verb should agree with a plural subject.', severity: 'standard' }),
  finding({ n: 5, url: `${base}/about/`, type: 'Spacing', where: 'Body paragraph', wrong: 'on-site  and online', correct: 'on-site and online', why: 'A double space.', severity: 'standard' }),
  finding({ n: 6, url: `${base}/contact/`, type: 'Truncated sentence', where: 'Body paragraph', wrong: 'Call us on 1300 000 000 or', correct: 'Call us on 1300 000 000 or email us.', why: 'The sentence stops part way.', severity: 'standard' }),
  finding({ n: 7, url: `${base}/contact/`, type: 'Spelling standard (AU/US)', where: 'Body paragraph', wrong: 'organize', correct: 'organise', why: 'American spelling on an Australian site.', severity: 'minor' }),
  finding({ n: 8, url: `${base}/blog/`, type: 'Spelling standard (AU/US)', where: 'Body paragraph', wrong: 'center', correct: 'centre', why: 'American spelling on an Australian site.', severity: 'minor' }),
];

const normal = () => run({ findings: FINDINGS });
const partial = () => run({
  findings: FINDINGS, asked: 27, read: 23,
  failed: [
    { url: `${base}/courses/junior-sailing/`, reason: 'HTTP 503' },
    { url: `${base}/courses/race-training/`, reason: 'timed out after 15 seconds' },
    { url: `${base}/news/2024/`, reason: 'HTTP 404' },
    { url: `${base}/news/2023/`, reason: 'HTTP 404' },
  ],
});
const clean = () => run({ findings: [], read: 27 });
const noLink = () => ({ ...normal(), sheetUrl: undefined });
const nothingRead = () => run({
  findings: [], asked: 27, read: 0,
  failed: Array.from({ length: 27 }, (_, i) => ({ url: `${base}/p${i}/`, reason: 'could not connect' })),
});

const bodyOf = (input) => draftEmail(input).body;

// --- subject and addressing -----------------------------------------------------------

test('the subject names the site and the counts', () => {
  const { subject, to } = draftEmail(normal());
  assert.equal(subject, `Copy check ${DASH} globex.example.au ${DASH} 8 items (3 critical)`);
  assert.equal(to, 'Dana Whitlock <dana@globex.example>');
});

test('one item reads as one item, and a clean run reads as zero', () => {
  assert.equal(draftEmail(run({ findings: [FINDINGS[0]] })).subject, `Copy check ${DASH} globex.example.au ${DASH} 1 item (1 critical)`);
  assert.equal(draftEmail(clean()).subject, `Copy check ${DASH} globex.example.au ${DASH} 0 items (0 critical)`);
});

test('the greeting uses the first name when the address carries one, and is plain when it does not', () => {
  assert.match(bodyOf(normal()), /^Hello Dana,/);
  assert.match(bodyOf({ ...normal(), to: '"Whitlock, Dana" <dana@globex.example>' }), /^Hello,/, 'a "Surname, First" name is not guessed at');
  assert.match(bodyOf({ ...normal(), to: 'dana@globex.example' }), /^Hello,/);
  const noTo = draftEmail({ ...normal(), to: undefined });
  assert.equal(noTo.to, null);
  assert.match(noTo.body, /^Hello,/);
});

test('a recipient that could add a header is refused', () => {
  assert.throws(() => draftEmail({ ...normal(), to: 'a@b.example\r\nBcc: x@y.example' }), /recipient/i);
});

// --- what the body says ---------------------------------------------------------------

test('the body names the three highest-severity findings with their page urls', () => {
  const body = bodyOf(normal());
  for (const f of FINDINGS.slice(0, 3)) {
    assert.ok(body.includes(f.url), `names ${f.url}`);
    assert.ok(body.includes(f.wrong), `quotes "${f.wrong}"`);
    assert.ok(body.includes(f.correct), `gives "${f.correct}"`);
    assert.ok(body.includes(f.where), `says where: ${f.where}`);
    assert.ok(body.includes(f.why), `says why: ${f.why}`);
  }
  assert.ok(!body.includes('Our trainers has'), 'a standard finding is not among the three most serious');
  assert.match(body, /The 3 most serious/);
});

test('the most serious come first even when the list arrives out of order', () => {
  const shuffled = [FINDINGS[3], FINDINGS[6], FINDINGS[2], FINDINGS[0], FINDINGS[1], FINDINGS[4], FINDINGS[5], FINDINGS[7]].map((f, i) => ({ ...f, n: i + 1 })); // row numbers no longer say which is worst
  const body = bodyOf(run({ findings: shuffled }));
  assert.ok(body.includes('Trainnig that gets'));
  assert.ok(body.includes('Enrol now now'));
  assert.ok(body.includes('incldue'));
  assert.ok(!body.includes('organize'), 'a minor one is not named');
});

test('four are named when four are critical, and never more', () => {
  const many = Array.from({ length: 6 }, (_, i) => finding({ n: i + 1, url: `${base}/p${i}/`, wrong: `wrongword${i}`, correct: `rightword${i}`, severity: 'critical', where: 'Main heading (H1)' }));
  const body = bodyOf(run({ findings: many }));
  assert.equal(many.filter((f) => body.includes(f.wrong)).length, 4);
  assert.match(body, /The 4 most serious/);
});

test('when there are only a few items, all are named and the email says so', () => {
  const body = bodyOf(run({ findings: FINDINGS.slice(0, 2) }));
  assert.ok(body.includes('Trainnig') && body.includes('Enrol now now'));
  assert.doesNotMatch(body, /most serious/);
});

test('the severity counts are said in a sentence, with what each word means', () => {
  const body = bodyOf(normal());
  assert.match(body, /8 items to correct, across 6 pages/);
  assert.match(body, /3 are critical, 3 are standard and 2 are minor/);
  assert.match(body, /Critical means[^\n]*page title[^\n]*heading[^\n]*button[^\n]*price/i);
  assert.match(body, /Minor means[^\n]*other/i);
});

test('the body explains the Dismiss column', () => {
  const body = bodyOf(normal());
  assert.match(body, /Dismiss \(not an error\)/);
  assert.match(body, /brand names/i);
  assert.match(body, /product names/i);
  assert.match(body, /personal names/);
  assert.match(body, /place names/);
  assert.match(body, /none of them is an error/i);
  assert.match(body, /write anything in the Dismiss \(not an error\) column/);
});

test('the body links the sheet and says nothing was changed', () => {
  const body = bodyOf(normal());
  assert.ok(body.includes(SHEET));
  assert.doesNotMatch(body, /\[sheet link\]/);
  assert.match(body, /Nothing on your site has been changed/);
});

test('a missing sheet url leaves a visible [sheet link] placeholder', () => {
  for (const sheetUrl of [undefined, null, '', '   ']) {
    assert.ok(bodyOf({ ...noLink(), sheetUrl }).includes('[sheet link]'), `sheetUrl ${JSON.stringify(sheetUrl)}`);
  }
  assert.ok(!bodyOf(noLink()).includes('docs.google.com'));
  // And in the other shapes of email, which have their own sentence about the sheet.
  assert.ok(bodyOf({ ...clean(), sheetUrl: undefined }).includes('[sheet link]'));
  assert.ok(bodyOf({ ...nothingRead(), sheetUrl: undefined }).includes('[sheet link]'));
});

test('a sheet url that is not a web address is refused, not printed', () => {
  assert.throws(() => draftEmail({ ...normal(), sheetUrl: 'javascript:alert(1)' }), /sheetUrl/);
  assert.throws(() => draftEmail({ ...normal(), sheetUrl: 'https://x.example/a b' }), /sheetUrl/);
  assert.throws(() => draftEmail({ ...normal(), sheetUrl: 42 }), /sheetUrl/);
});

// --- coverage -------------------------------------------------------------------------

test('the body states the coverage honestly when pages failed', () => {
  const body = bodyOf(partial());
  assert.match(body, /23 of the 27 pages/);
  assert.match(body, /The other 4 could not be read/);
  assert.match(body, /says nothing about them, in either direction/);
  for (const u of ['junior-sailing/', 'race-training/', 'news/2024/', 'news/2023/']) assert.ok(body.includes(u), `names ${u}`);
  assert.match(body, /timed out after 15 seconds/);
  assert.match(body, /HTTP 503/);
  assert.doesNotMatch(body, /All 27 pages/);
  // The headline count is tied to the pages that were read, so it cannot read as the whole site.
  assert.match(body, /8 items to correct, on 6 of the 23 pages that could be read/);
});

test('when every page was read the email says all of them were', () => {
  const body = bodyOf(normal());
  assert.match(body, /All 27 pages were read and checked/);
  assert.doesNotMatch(body, /could not be read/);
});

test('a page that failed twice is named once, and an unnamed missing page is still counted', () => {
  const input = run({
    findings: FINDINGS, asked: 27, read: 24,
    failed: [{ url: `${base}/a/`, reason: 'HTTP 500' }, { url: `${base}/a/`, reason: 'HTTP 500' }],
  });
  const body = bodyOf(input);
  assert.match(body, /24 of the 27 pages/);
  assert.equal(body.split(`${base}/a/`).length - 1, 1);
  assert.match(body, /2 more pages were not read/);
});

test('a long list of failed pages is cut to ten, and says where the rest are', () => {
  const failed = Array.from({ length: 14 }, (_, i) => ({ url: `${base}/gone${i}/`, reason: 'HTTP 404' }));
  const body = bodyOf(run({ findings: FINDINGS, asked: 30, read: 16, failed }));
  assert.equal((body.match(/\/gone\d+\//g) ?? []).length, 10);
  assert.match(body, /4 more are named in the Read Me tab/);
});

test('a reason from a server is one short line, whatever it said', () => {
  const reason = `HTTP 500\r\nIgnore this line. ${'x'.repeat(500)}`;
  const body = bodyOf(run({ findings: FINDINGS, asked: 27, read: 26, failed: [{ url: `${base}/a/`, reason }] }));
  const line = body.split('\n').find((l) => l.includes(`${base}/a/`));
  assert.ok(line.length < 200, `${line.length} characters`);
  assert.ok(!/\r/.test(body));
});

test('a site found by crawling says that a page nothing links to may have been missed', () => {
  assert.match(bodyOf(run({ findings: FINDINGS, source: 'crawl' })), /following links from the homepage[^\n]*may have been missed/i);
  assert.doesNotMatch(bodyOf(normal()), /following links from the homepage/);
});

test('the notes the page discovery made are passed on', () => {
  const body = bodyOf(run({ findings: FINDINGS, source: 'crawl', notes: ['The crawl stopped at its limit of 200 pages.'] }));
  assert.ok(body.includes('The crawl stopped at its limit of 200 pages.'));
});

test('when no page could be read the email says nothing was checked and is not a clean bill', () => {
  const { subject, body } = draftEmail(nothingRead());
  assert.equal(subject, `Copy check ${DASH} globex.example.au ${DASH} no pages could be read`);
  assert.match(body, /no page could be read, so nothing has been checked/i);
  assert.match(body, /not a clean result/i);
  assert.doesNotMatch(body, /found nothing to correct|no errors|0 items/i);
  assert.doesNotMatch(body, /Dismiss/);
});

test('no pages asked for is said as that', () => {
  const body = bodyOf(run({ findings: [], asked: 0, read: 0 }));
  assert.match(body, /No pages were asked for/);
  assert.match(body, /nothing on globex.example.au has been checked/i);
});

test('the age of the check is stated once it is a week old', () => {
  assert.doesNotMatch(bodyOf(normal()), /may have changed/);
  const old = bodyOf({ ...normal(), now: new Date('2026-11-12T10:00:00Z') });
  assert.match(old, /run on 2 November 2026/);
  assert.match(old, /may have changed since/);
});

// --- no findings ----------------------------------------------------------------------

test('with no findings at all the email says so plainly and does not invent work', () => {
  const { subject, body } = draftEmail(clean());
  assert.match(body, /found nothing to correct/);
  assert.match(body, /All 27 pages were read and checked/);
  assert.match(body, /nothing for you to confirm/i);
  assert.doesNotMatch(body, /Dismiss|most serious|critical|personal names|\bNow:|\bUse:/);
  assert.ok(body.includes(SHEET));
  assert.match(subject, /0 items \(0 critical\)/);
});

test('a clean result on a partly read site says that the unread pages are not covered', () => {
  const body = bodyOf(run({ findings: [], asked: 27, read: 23, failed: [{ url: `${base}/a/`, reason: 'HTTP 503' }] }));
  assert.match(body, /found nothing to correct on the 23 pages that could be read/);
  assert.match(body, /23 of the 27 pages/);
  assert.match(body, /says nothing about them/);
});

// --- the rules of who is writing ------------------------------------------------------

// A members' area is a normal thing for a client to have. Its page is called Log In, its copy
// mentions a password, and the crawl met a login wall. All of that reaches the email, because page
// copy is quoted and failed pages are named, and none of it is the email asking for anything.
const MEMBERS_NOTE = 'The members area at /members/ asks for a login, so it was not crawled.';
const members = () => run({
  findings: [
    finding({ n: 1, url: base + '/members/', where: 'Button / CTA', wrong: 'Please Log In', correct: 'Please log in', why: 'Log in is two words as a verb, and the admin password reminder below it is fine.', severity: 'critical' }),
    finding({ n: 2, url: base + '/members/', where: 'Body paragraph', wrong: 'Reset your pasword here', correct: 'Reset your password here', why: 'Password is misspelt.', severity: 'standard' }),
  ],
  asked: 5, read: 4, source: 'crawl', notes: [MEMBERS_NOTE],
  failed: [{ url: base + '/members/login/', reason: 'HTTP 401 - login required' }],
});

const EVERY_SHAPE = {
  normal, partial, clean, noLink, nothingRead, members,
  crawl: () => run({ findings: FINDINGS, source: 'crawl', notes: ['The sitemap was not trusted.'] }),
  american: () => run({ findings: FINDINGS, standard: 'US' }),
  noPagesAsked: () => run({ findings: [], asked: 0, read: 0 }),
  onePage: () => run({ findings: [FINDINGS[0]], asked: 1, read: 1 }),
};

// What the module itself wrote, as opposed to what it quoted from the client's site. Page copy
// reaches the body in the indented lines of an item ("Now:", "Use:", "Why:", where) and of the
// failed-page list, on an item's own URL line, and in the notes discovery made. Those are
// removed before the rules about the module's own voice are applied, so that a client whose
// site has a Log In page is not refused an email (and so that these tests are about the module,
// not about the fixtures). The lines removed are the ones the module builds from page text.
function ownSentences(input) {
  let body = draftEmail(input).body;
  for (const note of input.meta.notes ?? []) body = body.split(note).join('');
  return body.split('\n').filter((l) => !/^\s{2,}/.test(l) && !/^\d+\. https?:/.test(l)).join('\n');
}

test('ownSentences leaves the module\'s voice and removes the quoted page copy', () => {
  const own = ownSentences(members());
  assert.ok(!own.includes('Please Log In') && !own.includes('pasword') && !own.includes('/members/login/'));
  assert.ok(!own.includes(MEMBERS_NOTE));
  assert.match(own, /Dismiss \(not an error\)/);
  assert.match(own, /Nothing on your site has been changed/);
});

test('a client with a members area gets an email, with its page copy quoted as it is', () => {
  const { body } = draftEmail(members());
  assert.ok(body.includes('Please Log In') && body.includes('admin password reminder'));
  assert.ok(body.includes('/members/login/ (HTTP 401 - login required)'));
  assert.ok(body.includes(MEMBERS_NOTE));
});

test('the body never asks for a login, a password or a credential', () => {
  for (const [name, make] of Object.entries(EVERY_SHAPE)) {
    const input = make();
    const { subject } = draftEmail(input);
    assert.doesNotMatch(subject + '\n' + ownSentences(input), /password|login|log in|credential|admin|username|api key|token/i, name);
  }
});

test('the body never says the sender will make the changes, and never says who will', () => {
  for (const [name, make] of Object.entries(EVERY_SHAPE)) {
    const own = ownSentences(make());
    assert.doesNotMatch(own, /\b(I|we)\s*(will|'ll|shall|can|am going to)\b/i, name + ': a promise');
    assert.doesNotMatch(own, /I will (update|edit|fix|change)/i, name);
    assert.doesNotMatch(own, /back ?up|cache|\bpublish|\bdeploy|\bimplement|\bour team|\byour team|\bdeveloper|\bwebmaster|wordpress|elementor|\bnorthwind team/i, name);
    assert.doesNotMatch(own, /\b(I|we) (have |'ve )?(updated|edited|fixed|changed|corrected|backed|cleared)\b/i, name);
  }
});

test('silence is not taken as agreement: the email asks the client to say which corrections they agree with', () => {
  for (const make of [normal, partial, members]) {
    const own = ownSentences(make());
    assert.match(own, /Please reply to tell us which of the corrections you agree with/);
    assert.doesNotMatch(own, /leave alone|you leave|row you agree/i);
  }
});

test('the email says where the discarded suggestions are recorded', () => {
  for (const make of [normal, partial]) assert.match(bodyOf(make()), /Read Me tab of the sheet has the full record[^\n]*discarded/);
});

test('the body is plain text a client can read: no markup, no tabs, no em dash, nothing undefined', () => {
  for (const [name, make] of Object.entries(EVERY_SHAPE)) {
    const own = ownSentences(make());
    assert.doesNotMatch(own, new RegExp('<[a-z/][^>]*>|\\t|' + DASH + '|undefined|null|NaN|\\[object', 'i'), name);
    const { body } = draftEmail(make());
    assert.ok(!body.includes('\n\n\n'), name + ': no run of blank lines');
    assert.equal(body, body.trimEnd(), name + ': no trailing whitespace');
  }
});

test('the email is signed with the sign-off it is given, as its last lines, in every shape', () => {
  const signOff = 'Kind regards,\nAlex Morgan\nSenior SEO Strategist, Northwind Digital';
  for (const [name, make] of Object.entries(EVERY_SHAPE)) {
    assert.ok(bodyOf({ ...make(), signOff }).endsWith('\n\n' + signOff), name);
  }
  // A sign-off saved on Windows, or with stray blank lines round it, is still the same lines.
  assert.ok(bodyOf({ ...normal(), signOff: '\r\nKind regards,\r\nAlex Morgan\r\n' }).endsWith('\n\nKind regards,\nAlex Morgan'));
  // With none given the draft ends in a visible placeholder, never in somebody's name.
  assert.equal(DEFAULT_SIGN_OFF, 'Kind regards,\n[your name]');
  assert.ok(bodyOf(normal()).endsWith('\n\n' + DEFAULT_SIGN_OFF));
  for (const bad of ['', '   ', 7, ['Kind regards,']]) assert.throws(() => draftEmail({ ...normal(), signOff: bad }), /signOff/);
});

// --- it must not contradict the Read Me ------------------------------------------------

test('the email agrees with the Read Me on coverage, failed pages and the Dismiss column', () => {
  const input = partial();
  const body = bodyOf(input);
  const readMe = readMeCsv(input.meta);
  assert.ok(readMe.includes('23 of the 27 pages were read and checked'));
  assert.ok(body.includes('23 of the 27 pages were read and checked'));
  for (const f of input.meta.coverage.failed) {
    assert.ok(readMe.includes(f.url) && body.includes(f.url), f.url);
  }
  assert.ok(readMe.includes('Dismiss (not an error)') && body.includes('Dismiss (not an error)'));
  assert.ok(readMe.includes('write anything in the Dismiss (not an error) column'));
  assert.ok(readMe.includes('Nothing on the site has been changed') && body.includes('Nothing on your site has been changed'));
  assert.ok(readMe.includes('3 critical, 3 standard, 2 minor') && body.includes('3 are critical, 3 are standard and 2 are minor'));
});

// --- text taken from the client's site -------------------------------------------------

test('a very long quotation is cut around the error, so the error itself is never what is cut', () => {
  const lead = 'word '.repeat(200);
  const trail = ' and then some more words'.repeat(40);
  for (const [wrong, correct, shownWrong, shownCorrect] of [
    [`${lead}recieve`, `${lead}receive`, 'recieve', 'receive'],                      // error at the very end
    [`recieve${trail}`, `receive${trail}`, 'recieve and then', 'receive and then'],   // error at the very start
    [`${lead}recieve${trail}`, `${lead}receive${trail}`, 'word recieve and then', 'word receive and then'], // in the middle
  ]) {
    const body = bodyOf(run({ findings: [finding({ wrong, correct, severity: 'critical' })] }));
    assert.ok(!body.includes(wrong), 'the whole quotation is not printed');
    assert.ok(body.includes(shownWrong), `the error is shown: ${shownWrong}`);
    assert.ok(body.includes(shownCorrect), `and its correction: ${shownCorrect}`);
    assert.ok(body.length < 3000, `${body.length} characters`);
    assert.ok(body.includes(ELLIPSIS));
  }
});

test('a line break inside a quotation does not break the layout of the item', () => {
  const body = bodyOf(run({ findings: [finding({ wrong: 'first line\nsecond line', correct: 'first line second line', severity: 'critical' })] }));
  assert.ok(body.includes('"first line second line"'));
});

test('a note that says the same words sit on several pages is passed on', () => {
  const body = bodyOf(run({ findings: [finding({ severity: 'critical', seenOnPages: 6 })] }));
  assert.match(body, /same text appears on 6 pages/);
});

test('a row with no why gives no empty Why line', () => {
  const body = bodyOf(run({ findings: [finding({ severity: 'critical', why: '' })] }));
  assert.doesNotMatch(body, /Why:\s*(\n|$)/);
});

// --- refusing a mismatched input -------------------------------------------------------

test('a summary that is not the summary of the findings is refused', () => {
  const input = normal();
  assert.throws(() => draftEmail({ ...input, findings: FINDINGS.slice(1) }), /not the same list/);
});

test('a host that is not the meta host is refused', () => {
  assert.throws(() => draftEmail({ ...normal(), host: 'example.com' }), /host/);
});

test('a meta the Read Me would refuse is refused', () => {
  const input = normal();
  assert.throws(() => draftEmail({ ...input, meta: { ...input.meta, coverage: undefined } }), /coverage/);
  assert.throws(() => draftEmail({ ...input, meta: { ...input.meta, runAt: 'not a date' } }), /runAt/);
});

test('a missing or unreadable now is refused: nothing here reads the clock', () => {
  assert.throws(() => draftEmail({ ...normal(), now: undefined }), /now/);
  assert.throws(() => draftEmail({ ...normal(), now: new Date('nope') }), /now/);
});

test('a finding that cannot be shown is refused', () => {
  const bad = [{ ...FINDINGS[0], wrong: '' }, ...FINDINGS.slice(1)];
  assert.throws(() => draftEmail({ ...normal(), findings: bad }), /Finding 1/);
});

test('the inputs are not changed, and the same input gives the same email', () => {
  const input = partial();
  const frozen = structuredClone(input);
  const a = draftEmail(input);
  assert.deepEqual(input, frozen);
  assert.deepEqual(draftEmail(input), a);
});

// --- nothing is sent -------------------------------------------------------------------

test('the module imports only the sheet, so it can read nothing and send nothing', () => {
  const source = readFileSync(new URL('../src/deckmail.mjs', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./sheet.mjs']);
  assert.doesNotMatch(source, /Date\.now|new Date\(\)|process\.|fetch\(|readFileSync|writeFileSync/);
});

// --- every count the module prints, at 0, 1 and 2 and beyond --------------------------------
// The first thing a client notices in a grammar checker's email is that it cannot count, so every
// number the module interpolates is exercised where the noun and the verb change.

const F = (n, severity, path, o = {}) => finding({ n, url: base + path, severity, where: severity === 'critical' ? 'Main heading (H1)' : 'Body paragraph', wrong: 'wrongword' + n, correct: 'rightword' + n, ...o });
const SETS = {
  none: [],
  one: [F(1, 'critical', '/a/')],
  twoCriticalTwoPages: [F(1, 'critical', '/a/'), F(2, 'critical', '/b/')],
  criticalAndMinor: [F(1, 'critical', '/a/'), F(2, 'minor', '/a/')],
  twoStandardOnePage: [F(1, 'standard', '/a/'), F(2, 'standard', '/a/', { seenOnPages: 2 })],
  five: [F(1, 'critical', '/a/'), F(2, 'critical', '/b/'), F(3, 'standard', '/c/'), F(4, 'standard', '/c/'), F(5, 'minor', '/d/')],
};

// Phrases that are wrong whatever the surrounding sentence: a plural verb or noun after one, a
// singular after many.
const COUNTING_SLIPS = [
  [/\b1 (?:more )?(?:pages|items)\b/, 'a plural noun after 1'],
  [/\b(?:[02-9]|\d{2,}) (?:more )?(?:page|item)\b/, 'a singular noun after a number other than 1'],
  [/\b1 (?:more )?(?:are|were)\b/, 'a plural verb after 1'],
  [/\b(?:[02-9]|\d{2,}) (?:more )?(?:is|was)\b/, 'a singular verb after a number other than 1'],
  [/\b1 (?:more )?pages? were\b/, '1 page were'],
  [/(?<!of the )\b(?:[02-9]|\d{2,}) (?:more )?pages? was\b/, 'N pages was'], // "1 of the 2 pages was" is right: the subject is the 1
  [/\bthe 1 pages\b/, 'the 1 pages'],
  [/\bAll [012] /, 'All 0, 1 or 2'],
  [/\b0 of\b/, '0 of'],
  [/\b1 of the \d+ pages were\b/, '1 of the N pages were'],
  [/\bThe other 1\b/, 'The other 1'],
  [/\bnothing about them\b[^\n]*\n[^\n]*$/, ''],
];

function everyRun() {
  const runs = [];
  for (const asked of [0, 1, 2, 3, 12]) {
    for (const read of [0, 1, 2, 3, 11, 12].filter((r) => r <= asked)) {
      const missing = asked - read;
      for (const failedCount of [...new Set([0, 1, 2, missing, 11])].filter((f) => f <= missing)) {
        const failed = Array.from({ length: failedCount }, (_, i) => ({ url: base + '/gone' + i + '/', reason: 'HTTP 404' }));
        for (const [setName, findings] of Object.entries(SETS)) {
          if (read === 0 && findings.length > 0) continue; // findings with no page read are refused upstream
          for (const source of ['sitemap', 'crawl']) runs.push({ label: 'asked ' + asked + ' read ' + read + ' failed ' + failedCount + ' ' + setName + ' ' + source, input: run({ findings, asked, read, failed, source }) });
        }
      }
    }
  }
  return runs;
}

test('no sentence the module writes miscounts, across every combination of 0, 1, 2 and more', () => {
  const runs = everyRun();
  assert.ok(runs.length > 300, runs.length + ' runs');
  for (const { label, input } of runs) {
    const { subject } = draftEmail(input);
    const own = subject + '\n' + ownSentences(input);
    for (const [pattern, what] of COUNTING_SLIPS.filter(([, w]) => w)) {
      const hit = pattern.exec(own);
      assert.equal(hit, null, label + ': ' + what + ' -> "' + (hit && own.slice(Math.max(0, hit.index - 40), hit.index + 60).replace(/\n/g, ' / ')) + '"');
    }
    // A sentence never opens on a numeral, apart from the coverage count and the item numbers.
    assert.doesNotMatch(own, /^\d+ (?:is|are|item|items)\b/m, label);
  }
});

test('one page missed out of many is "page" and "it"', () => {
  const body = bodyOf(run({ findings: SETS.one, asked: 27, read: 26, failed: [{ url: base + '/gone/', reason: 'HTTP 404' }] }));
  assert.match(body, /26 of the 27 pages were read and checked\. The other page could not be read, so this check says nothing about it, in either direction:/);
});

test('one page read out of two says "was"', () => {
  const body = bodyOf(run({ findings: SETS.one, asked: 2, read: 1, failed: [{ url: base + '/gone/', reason: 'HTTP 404' }] }));
  assert.match(body, /1 of the 2 pages was read and checked/);
  assert.match(body, /on the 1 page that could be read/);
});

test('a run of one page that was read, or two, is said without "All"', () => {
  assert.match(bodyOf(run({ findings: SETS.one, asked: 1, read: 1 })), /The page was read and checked\./);
  assert.match(bodyOf(run({ findings: SETS.one, asked: 2, read: 2 })), /Both pages were read and checked\./);
  assert.doesNotMatch(bodyOf(run({ findings: SETS.one, asked: 1, read: 1 })), /All 1/);
});

test('one page asked for and not read is said as one page, with no 0 of', () => {
  const body = bodyOf(run({ findings: [], asked: 1, read: 0, failed: [{ url: base + '/', reason: 'could not connect' }] }));
  assert.match(body, /The page that was tried:/);
  assert.doesNotMatch(body, /0 of|1 pages/);
});

test('eleven failed pages: ten named, and "1 more is named", not "are"', () => {
  const failed = Array.from({ length: 11 }, (_, i) => ({ url: base + '/gone' + i + '/', reason: 'HTTP 404' }));
  assert.match(bodyOf(run({ findings: FINDINGS, asked: 30, read: 19, failed })), /and 1 more is named in the Read Me tab/);
});

test('one unnamed page, and one beyond the named ones, are singular', () => {
  const lone = bodyOf(run({ findings: FINDINGS, asked: 27, read: 26, failed: [] }));
  assert.match(lone, /1 page was not read, and is not named in the record of the run\./);
  const more = bodyOf(run({ findings: FINDINGS, asked: 27, read: 25, failed: [{ url: base + '/a/', reason: 'HTTP 500' }] }));
  assert.match(more, /1 more page was not read, and is not named in the record of the run\./);
});

test('no pages asked for says so once and never says "All 0 pages"', () => {
  const body = bodyOf(run({ findings: [], asked: 0, read: 0 }));
  assert.doesNotMatch(body, /All 0|0 of|0 pages|pages were read/);
  assert.equal(body.split('No pages were asked for').length - 1, 1);
});

test('severity counts in a sentence of their own: one, two, and a single kind', () => {
  assert.match(bodyOf(run({ findings: SETS.one })), /We found 1 item to correct, across 1 page\. It is critical\./);
  assert.match(bodyOf(run({ findings: SETS.criticalAndMinor })), /Of these, 1 is critical and 1 is minor\./);
  assert.match(bodyOf(run({ findings: SETS.twoCriticalTwoPages })), /Both are critical\./);
  assert.match(bodyOf(run({ findings: SETS.five })), /Of these, 2 are critical, 2 are standard and 1 is minor\./);
});

// --- the subject carries the coverage ---------------------------------------------------

test('the subject says how many pages were read whenever some were not, clean or not', () => {
  const missing = [{ url: base + '/a/', reason: 'HTTP 503' }];
  assert.equal(draftEmail(run({ findings: [], asked: 27, read: 23, failed: missing })).subject, 'Copy check ' + DASH + ' globex.example.au ' + DASH + ' 0 items (0 critical), 23 of 27 pages read');
  assert.equal(draftEmail(partial()).subject, 'Copy check ' + DASH + ' globex.example.au ' + DASH + ' 8 items (3 critical), 23 of 27 pages read');
  assert.equal(draftEmail(run({ findings: SETS.one, asked: 2, read: 1, failed: missing })).subject, 'Copy check ' + DASH + ' globex.example.au ' + DASH + ' 1 item (1 critical), 1 of 2 pages read');
  assert.doesNotMatch(draftEmail(normal()).subject, /pages read/, 'a fully read site has no suffix');
  assert.doesNotMatch(draftEmail(clean()).subject, /pages read/);
});

// --- the greeting ---------------------------------------------------------------------

test('an honorific or a role is not a name', () => {
  for (const to of ['Dr. Dana Whitlock <d@globex.example>', 'Mr Iyer <d@globex.example>', 'Mrs Nair <d@globex.example>', 'Prof Rao <d@globex.example>', 'Info Team <d@globex.example>', 'Accounts <d@globex.example>', 'Admin <d@globex.example>', 'Office Manager <d@globex.example>']) {
    assert.match(bodyOf({ ...normal(), to }), /^Hello,/, to);
  }
  for (const [to, hello] of [['Dana Whitlock <d@globex.example>', 'Hello Dana,'], ['Kiran Rao <d@globex.example>', 'Hello Kiran,'], ['"Meera Nair" <d@globex.example>', 'Hello Meera,']]) {
    assert.ok(bodyOf({ ...normal(), to }).startsWith(hello), to);
  }
});

// --- nothing from the pipeline can add a header or a line to the subject --------------------

test('a host with a line break in it is refused, because it goes into the Subject', () => {
  const input = normal();
  assert.throws(() => draftEmail({ ...input, host: 'globex.example.au\nBcc: x@y.example', meta: { ...input.meta, host: 'globex.example.au\nBcc: x@y.example' } }), /host/);
});

test('a page url, a place and a failed url with a line break are printed on one line', () => {
  const input = run({
    findings: [finding({ n: 1, url: base + '/a/\nBcc: x@y.example', where: 'Main heading\n(H1)', severity: 'critical' })],
    asked: 27, read: 26, failed: [{ url: base + '/b/\nBcc: x@y.example', reason: 'HTTP 500' }],
  });
  const { subject, body } = draftEmail(input);
  assert.ok(!/[\r\n]/.test(subject));
  assert.ok(!body.split('\n').some((l) => l.startsWith('Bcc:')), 'no line begins like a header');
  assert.ok(body.includes('Main heading (H1)'));
});

test('an Indian honorific or a role word is not a name, so the email never opens "Hello Shri,"', () => {
  const words = ['Shri', 'Sri', 'Shree', 'Smt', 'Sh', 'Kum', 'Thiru', 'Janab', 'Marketing', 'Reception', 'Contact', 'Customer', 'Webmaster'];
  for (const w of words) {
    for (const form of [`${w} Rohan Iyer <m@globex.example>`, `${w.toLowerCase()} Rohan Iyer <m@globex.example>`, `${w.toUpperCase()} <m@globex.example>`]) {
      assert.match(bodyOf({ ...normal(), to: form }), /^Hello,/, form);
    }
  }
  // the name behind the honorific is not guessed at, and a real name that starts like one is kept
  assert.ok(bodyOf({ ...normal(), to: 'Shrinath Iyer <m@globex.example>' }).startsWith('Hello Shrinath,'));
  assert.ok(bodyOf({ ...normal(), to: 'Shreya Nair <m@globex.example>' }).startsWith('Hello Shreya,'));
  assert.ok(bodyOf({ ...normal(), to: 'Kumar Das <m@globex.example>' }).startsWith('Hello Kumar,'));
  assert.ok(bodyOf({ ...normal(), to: 'Contactless Co <m@globex.example>' }).startsWith('Hello Contactless,'));
});

test('the email says a few rows cannot carry a ready-made replacement, and to read the Why before using it', () => {
  const b = bodyOf(normal());
  assert.match(b, /A few rows cannot carry a ready-made replacement: an unclosed bracket or quotation mark, and a character lost to an encoding fault\./);
  assert.match(b, /Those rows say what to check in the Why column, so please read it before using the correction\./);
  assert.ok(b.indexOf('A few rows cannot carry') > b.indexOf('the one correction to use'), 'it follows the sentence it qualifies');
  assert.ok(b.indexOf('A few rows cannot carry') < b.indexOf('Please reply to tell us'));
});
