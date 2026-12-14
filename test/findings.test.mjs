import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROLES, extractSegments } from '../src/extract.mjs';
import { mechanicalFindings } from '../src/spellrules.mjs';
import { CELL_MAX, findingsCsv } from '../src/sheet.mjs';
import { FINDING_TYPES, anchorVerdicts, severityOf, whereOf, buildFindings, summarise } from '../src/findings.mjs';

const URL_A = 'https://example.com/';
const URL_B = 'https://example.com/about';
const seg = (id, text, role = 'paragraph', { url = URL_A, order = 1, ...rest } = {}) => ({ id, url, role, order, text, ...rest });
const byId = (...segments) => new Map(segments.map((s) => [s.id, s]));
const verdict = (segmentId, wrong, correct, type = 'Spelling', why = 'It is misspelt.') => ({ segmentId, wrong, correct, type, why });
const mech = (id, wrong, correct, type = 'Spacing', why = 'A rule.') => ({ segmentId: id, wrong, correct, type, why });
const SPELLING_STANDARD = 'Spelling standard (AU/US)';

// --- anchoring ------------------------------------------------------------------------

test('a verdict whose wrong text is on the page is accepted', () => {
  const s = seg('s1', 'We help you recieve your certificate.');
  const v = verdict('s1', 'recieve', 'receive');
  const { accepted, rejected } = anchorVerdicts([v], byId(s));
  assert.deepEqual(accepted, [v]);
  assert.deepEqual(rejected, []);
});

test('a verdict quoting text that is not on the page is rejected, with a reason', () => {
  const s = seg('s1', 'We help you recieve your certificate.');
  const { accepted, rejected } = anchorVerdicts([verdict('s1', 'recieved', 'received')], byId(s));
  assert.equal(accepted.length, 0);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason, /not on the page/i);
  assert.equal(rejected[0].wrong, 'recieved', 'the rejected entry still carries what the model said');
  assert.equal(rejected[0].segmentId, 's1');
});

test('a verdict naming an unknown segment is rejected', () => {
  const { accepted, rejected } = anchorVerdicts([verdict('s99', 'teh', 'the')], byId(seg('s1', 'teh page')));
  assert.equal(accepted.length, 0);
  assert.match(rejected[0].reason, /unknown segment/i);
});

test('a segment id that is also an Object.prototype name is unknown, not found (a Map has no such keys)', () => {
  const map = byId(seg('s1', 'teh page'));
  for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const { accepted, rejected } = anchorVerdicts([verdict(id, 'teh', 'the')], map);
    assert.equal(accepted.length, 0, id);
    assert.match(rejected[0].reason, /unknown segment/i, id);
  }
});

test('a verdict whose correct text equals its wrong text is rejected', () => {
  const { accepted, rejected } = anchorVerdicts([verdict('s1', 'teh', 'teh')], byId(seg('s1', 'teh page')));
  assert.equal(accepted.length, 0);
  assert.match(rejected[0].reason, /identical/i);
});

test('a change of case alone is a real correction and is accepted', () => {
  const { accepted } = anchorVerdicts([verdict('s1', 'enrol now', 'Enrol now', 'Capitalisation')], byId(seg('s1', 'Then enrol now.')));
  assert.equal(accepted.length, 1);
});

test('an empty or whitespace-only wrong is rejected', () => {
  for (const wrong of ['', ' ', '  \t', undefined, null, 42]) {
    const { accepted, rejected } = anchorVerdicts([verdict('s1', wrong, 'x')], byId(seg('s1', 'a page with spaces')));
    assert.equal(accepted.length, 0, String(wrong));
    assert.match(rejected[0].reason, /wrong/i, String(wrong));
  }
});

test('a missing, empty or whitespace-only correct is rejected', () => {
  for (const correct of [undefined, null, '', '   ', 7]) {
    const { accepted, rejected } = anchorVerdicts([verdict('s1', 'teh', correct)], byId(seg('s1', 'teh page')));
    assert.equal(accepted.length, 0, String(correct));
    assert.match(rejected[0].reason, /correct/i, String(correct));
  }
});

test('entries that are not verdict objects are rejected and counted, not dropped or thrown on', () => {
  const { accepted, rejected } = anchorVerdicts([null, 'teh', 42, [], undefined], byId(seg('s1', 'teh page')));
  assert.equal(accepted.length, 0);
  assert.equal(rejected.length, 5);
  for (const r of rejected) assert.equal(typeof r.reason, 'string');
});

// The near misses a model really produces. Each is a quote a developer could not Ctrl+F.
const NEAR_MISSES = [
  ['a paraphrase of the page', 'Our courses are the best around', 'We offer the best courses'],
  ['a case change', 'welcome to our site', 'Welcome To Our Site'],
  ['a curly apostrophe where the page has a straight one', "Don't miss out", 'Don’t miss out'],
  ['a straight apostrophe where the page has a curly one', 'We’re open', "We're open"],
  ['a leading space the page does not have at that point', 'Welcome to our site', ' Welcome'],
  ['a trailing space where the segment ends', 'Visit us today', 'today '],
  ['a doubled space the page collapsed to one', 'Visit us today', 'Visit  us'],
  ['a newline where the page has a space', 'Visit us today', 'Visit\nus'],
  ['extra punctuation the page does not have', 'Visit us today', 'Visit us today.'],
  ['an ellipsis the model typed for three full stops', 'Wait... what', 'Wait… what'],
  ['three full stops where the page has an ellipsis', 'Wait… what', 'Wait... what'],
  ['a decomposed accent where the page has a composed one', 'A café menu', 'café'],
  ['a straight quote where the page has a curly one', 'Say “hello” now', 'Say "hello" now'],
  ['a quote of the corrected text instead of the wrong text', 'We recieve it', 'We receive it'],
  ['a dash typed as a hyphen', 'Open 9–5 daily', 'Open 9-5 daily'],
];

test('every near-miss quote is rejected, with a reason, and counted', () => {
  for (const [label, text, wrong] of NEAR_MISSES) {
    assert.ok(!text.includes(wrong), `${label}: fixture is not a near miss`);
    const { accepted, rejected } = anchorVerdicts([verdict('s1', wrong, 'corrected')], byId(seg('s1', text)));
    assert.equal(accepted.length, 0, `${label}: should be rejected`);
    assert.equal(rejected.length, 1, `${label}: should be counted`);
    assert.ok(rejected[0].reason.length > 0, label);
  }
});

test('a quote that spans two segments is rejected, even though both halves are on the page', () => {
  const a = seg('s1', 'Enrol today', 'h2', { order: 1 });
  const b = seg('s2', 'and save', 'paragraph', { order: 2 });
  const { accepted, rejected } = anchorVerdicts([verdict('s1', 'Enrol today and save', 'x'), verdict('s2', 'today and save', 'x')], byId(a, b));
  assert.equal(accepted.length, 0);
  assert.equal(rejected.length, 2);
});

test('a quote that is on the page but in a different segment from the one named is rejected', () => {
  const a = seg('s1', 'First paragraph');
  const b = seg('s2', 'teh second paragraph');
  const { accepted, rejected } = anchorVerdicts([verdict('s1', 'teh', 'the')], byId(a, b));
  assert.equal(accepted.length, 0);
  assert.equal(rejected.length, 1);
});

test('the exact text is accepted verbatim: curly quotes, punctuation and inner spaces are kept', () => {
  const s = seg('s1', 'We’re open — call us , today');
  const wrongs = ['We’re', 'us , today', '— call'];
  const { accepted, rejected } = anchorVerdicts(wrongs.map((w) => verdict('s1', w, 'fixed')), byId(s));
  assert.equal(rejected.length, 0);
  assert.deepEqual(accepted.map((v) => v.wrong), wrongs);
});

test('every verdict is either accepted or rejected, none lost, and order is kept', () => {
  const s = seg('s1', 'one two three');
  const input = [verdict('s1', 'one', 'ONE'), verdict('s1', 'nope', 'x'), verdict('s1', 'three', 'THREE'), verdict('zz', 'one', 'x')];
  const { accepted, rejected } = anchorVerdicts(input, byId(s));
  assert.equal(accepted.length + rejected.length, input.length);
  assert.deepEqual(accepted.map((v) => v.wrong), ['one', 'three']);
  assert.deepEqual(rejected.map((v) => v.segmentId), ['s1', 'zz']);
});

test('segmentsById must be a Map and verdicts an array; anything else is a programming error, not an empty result', () => {
  assert.throws(() => anchorVerdicts([], { s1: seg('s1', 'x') }), TypeError);
  assert.throws(() => anchorVerdicts([], null), TypeError);
  assert.throws(() => anchorVerdicts({}, new Map()), TypeError);
  assert.throws(() => anchorVerdicts(undefined, new Map()), TypeError);
  assert.deepEqual(anchorVerdicts([], new Map()), { accepted: [], rejected: [], defaulted: 0 });
});

// --- the gate takes the rules' findings too, and says how much it had to fix or refuse ---

test('a correct that differs from wrong only in whitespace is rejected, but the anchor itself stays byte-strict', () => {
  const s = seg('s1', 'teh page and the  next');
  const nbsp = String.fromCodePoint(0xa0);
  const zwsp = String.fromCodePoint(0x200b);
  const shy = String.fromCodePoint(0xad);
  const noops = ['teh ', ' teh', `teh${nbsp}`, `${nbsp}teh`, `teh${zwsp}`, `te${shy}h`, 'teh\n'];
  for (const correct of noops) {
    const { accepted, rejected } = anchorVerdicts([verdict('s1', 'teh', correct)], byId(s));
    assert.equal(accepted.length, 0, JSON.stringify(correct));
    assert.match(rejected[0].reason, /only in whitespace/i, JSON.stringify(correct));
  }
  // inner whitespace is whitespace too: a browser would show the two identically
  const two = anchorVerdicts([verdict('s1', 'a b', 'a  b')], byId(seg('s1', 'say a b now')));
  assert.equal(two.accepted.length, 0);
  // a real change that merely involves whitespace is still a change
  const real = anchorVerdicts([verdict('s1', 'now ,', 'now,')], byId(seg('s1', 'say now , please')));
  assert.equal(real.accepted.length, 1);
  // and the quote is still compared exactly: a no-break space the page does not have is not on the page
  const strict = anchorVerdicts([verdict('s1', `teh${nbsp}page`, 'the page')], byId(s));
  assert.equal(strict.accepted.length, 0);
  assert.match(strict.rejected[0].reason, /not on the page/i);
});

test('rules findings go through the same gate: a mechanical finding with an empty or no-op correct is rejected and counted', () => {
  // spellrules.mjs can emit correct: '' for a lone replacement character with no neighbour
  const s = seg('s1', 'Â');
  const [garbled] = mechanicalFindings(s, { standard: 'AU' });
  assert.equal(garbled.wrong, 'Â');
  assert.equal(garbled.correct, '');
  const good = seg('s2', 'We help help you');
  const { accepted, rejected } = anchorVerdicts([garbled, ...mechanicalFindings(good, { standard: 'AU' })], byId(s, good));
  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason, /correct/i);
});

test('an off-list or non-string type becomes Other, on purpose, and is counted', () => {
  const s = seg('s1', 'teh and wich and recieve and seperate');
  const { accepted, defaulted } = anchorVerdicts([
    verdict('s1', 'teh', 'the', 'Spelling'),
    verdict('s1', 'wich', 'which', 'Capitalisation'),
    verdict('s1', 'recieve', 'receive', 42),
    { segmentId: 's1', wrong: 'seperate', correct: 'separate', why: 'x' },
  ], byId(s));
  assert.deepEqual(accepted.map((v) => v.type), ['Spelling', 'Other', 'Other', 'Other']);
  assert.equal(defaulted, 3);
  const rows = buildFindings({ segments: [s], mechanical: [], accepted });
  assert.deepEqual(rows.map((r) => r.type).sort(), ['Other', 'Other', 'Other', 'Spelling']);
});

test('a missing or non-string why is defaulted to empty and counted once per verdict', () => {
  const s = seg('s1', 'teh and wich');
  const { accepted, defaulted } = anchorVerdicts([
    { segmentId: 's1', wrong: 'teh', correct: 'the', type: 'Spelling' },
    { segmentId: 's1', wrong: 'wich', correct: 'which' },
  ], byId(s));
  assert.deepEqual(accepted.map((v) => v.why), ['', '']);
  assert.equal(defaulted, 2, 'a verdict missing both type and why is one defaulted verdict');
});

test('every type the rules produce and the judging prompt offers is on the list, and nothing is defaulted for them', () => {
  const rules = ['Repeated word', 'Spacing', 'Truncated sentence', 'Garbled characters', 'Unbalanced punctuation', SPELLING_STANDARD];
  const model = ['Spelling', 'Grammar', 'Truncated sentence', 'Punctuation', 'Wrong word'];
  for (const t of [...rules, ...model]) assert.ok(FINDING_TYPES.includes(t), t);
  const s = seg('s1', 'teh');
  const { defaulted } = anchorVerdicts([...rules, ...model].map((t, i) => verdict('s1', 'teh', `the${i}`, t)), byId(s));
  assert.equal(defaulted, 0);
});

test('a rejection echoes a readable amount of what the model said, not all of it', () => {
  const s = seg('s1', 'teh page');
  const huge = 'x'.repeat(5_000_000);
  const { rejected } = anchorVerdicts([
    verdict('s1', huge, 'y'),
    verdict('i'.repeat(1000), 'teh', 'the'),
    verdict('s1', 'nope', 'z'.repeat(1_000_000)),
    verdict('s1', 'nope', 'y', 't'.repeat(10_000), 'w'.repeat(10_000)),
    { value: 'junk' },
    'q'.repeat(100_000),
  ], byId(s));
  assert.equal(rejected.length, 6);
  for (const r of rejected) assert.ok(JSON.stringify(r).length < 2000, `${JSON.stringify(r).length} characters`);
  assert.match(rejected[1].reason, /Unknown segment/);
  assert.ok(rejected[1].reason.length < 200);
});

test('a short rejection is echoed whole', () => {
  const { rejected } = anchorVerdicts([verdict('s1', 'nope', 'yes', 'Spelling', 'because')], byId(seg('s1', 'teh')));
  assert.deepEqual({ ...rejected[0], reason: 'r' }, { segmentId: 's1', wrong: 'nope', correct: 'yes', type: 'Spelling', why: 'because', reason: 'r' });
});

test('a segment with no text can anchor nothing', () => {
  const { accepted, rejected } = anchorVerdicts([verdict('s1', 'x', 'y')], new Map([['s1', { id: 's1', role: 'paragraph' }]]));
  assert.equal(accepted.length, 0);
  assert.equal(rejected.length, 1);
});

// --- severity -------------------------------------------------------------------------

test('a heading error is critical', () => {
  assert.equal(severityOf('h1', 'Spelling'), 'critical');
  assert.equal(severityOf('h2', 'Spelling'), 'critical');
});

test('a meta description error is critical', () => {
  assert.equal(severityOf('meta-description', 'Spelling'), 'critical');
  assert.equal(severityOf('title', 'Spelling'), 'critical');
  assert.equal(severityOf('button', 'Spelling'), 'critical');
});

test('a body paragraph error is standard', () => {
  assert.equal(severityOf('paragraph', 'Spelling'), 'standard');
});

test('h3 to h6, links, list items, table cells, quotes and captions are standard', () => {
  for (const role of ['h3', 'h4', 'h5', 'h6', 'link', 'list-item', 'table-cell', 'quote', 'caption']) {
    assert.equal(severityOf(role, 'Spelling'), 'standard', role);
  }
});

test('a role nobody has heard of is standard, never critical', () => {
  for (const role of ['constructor', 'toString', 'nonsense', '', undefined, null]) assert.equal(severityOf(role, 'Spelling'), 'standard', String(role));
});

test('a price in a body paragraph makes it critical', () => {
  assert.equal(severityOf('paragraph', 'Spacing', 'Call for $1,250 per seat'), 'critical');
});

test('what counts as a price: $ or AUD or USD directly followed by a digit', () => {
  for (const t of ['Only $99', 'A$99 each', 'US$5', 'From AUD 1,250', 'AUD1250', 'USD 40 a month', 'costs $ 5',
    'From £40', 'Only €19.99', 'Just ₹500', '₹ 1,200 per month', 'Rs 500 only', 'Rs. 1,200', 'Rs.99', 'Fees: Rs500']) {
    assert.equal(severityOf('paragraph', 'Spacing', t), 'critical', t);
  }
  for (const t of ['Pay in $', 'Costs 5$', 'Cash $ only', 'AUD is the code', 'SAUD 5', 'No price here', 'the dollar sign $ alone', '',
    'Pay in £', 'The ₹ symbol', 'Rs is short for rupees', 'Mrs 5 came', 'Rss 5', 'XRs 5']) {
    assert.equal(severityOf('paragraph', 'Spacing', t), 'standard', t);
  }
});

test('an AU/US standard finding in an H1 is still minor', () => {
  assert.equal(severityOf('h1', SPELLING_STANDARD), 'minor');
  assert.equal(severityOf('button', SPELLING_STANDARD), 'minor');
  assert.equal(severityOf('paragraph', SPELLING_STANDARD, 'Only $99'), 'minor');
});

test('no other type grades minor: a spacing error in an h1 is critical, and there is no Style type', () => {
  assert.equal(severityOf('h1', 'Spacing'), 'critical');
  assert.equal(severityOf('h1', 'Style'), 'critical');
  assert.equal(severityOf('paragraph', 'Style'), 'standard');
  assert.equal(severityOf('paragraph', undefined), 'standard');
});

// --- where ----------------------------------------------------------------------------

test('whereOf gives the sheet’s phrase for each role', () => {
  assert.equal(whereOf('title'), 'Page title');
  assert.equal(whereOf('meta-description'), 'Meta description');
  assert.equal(whereOf('h1'), 'Main heading (H1)');
  for (const n of [2, 3, 4, 5, 6]) assert.equal(whereOf(`h${n}`), `Heading (H${n})`);
  assert.equal(whereOf('button'), 'Button / CTA');
  assert.equal(whereOf('list-item'), 'List item');
  assert.equal(whereOf('table-cell'), 'Table cell');
  assert.equal(whereOf('quote'), 'Quote');
  assert.equal(whereOf('caption'), 'Caption');
  assert.equal(whereOf('paragraph'), 'Body paragraph');
});

test('whereOf says a link role is text that sits inside a link, not the link’s own label', () => {
  const label = whereOf('link');
  assert.notEqual(label, 'Link text');
  assert.match(label, /inside a link/i);
});

test('whereOf covers every role extract.mjs can emit', () => {
  for (const role of ROLES) {
    const label = whereOf(role);
    assert.equal(typeof label, 'string', role);
    assert.ok(label.length > 0, role);
    assert.ok(!/unknown/i.test(label), `${role} -> ${label}`);
  }
  assert.equal(new Set(ROLES.map(whereOf)).size, ROLES.length, 'two roles share a label');
});

test('whereOf says Unknown for a role it does not know, including Object.prototype names', () => {
  for (const role of ['nonsense', 'constructor', 'toString', undefined, null]) assert.equal(whereOf(role), 'Unknown', String(role));
});

// --- building -------------------------------------------------------------------------

test('rejected verdicts never appear in buildFindings output', () => {
  const s = seg('s1', 'We recieve and teh rest');
  const { accepted, rejected } = anchorVerdicts([verdict('s1', 'recieve', 'receive'), verdict('s1', 'invented quote', 'x')], byId(s));
  assert.equal(rejected.length, 1);
  const findings = buildFindings({ segments: [s], mechanical: [], accepted });
  assert.deepEqual(findings.map((f) => f.wrong), ['recieve']);
});

test('a finding has exactly the sheet’s fields, filled from its segment', () => {
  const s = seg('s1', 'Enrol now , please', 'button', { url: URL_B, seenOnPages: 7 });
  const [f] = buildFindings({ segments: [s], mechanical: [mech('s1', 'now ,', 'now,', 'Spacing', 'No space before a comma.')], accepted: [] });
  assert.deepEqual(f, {
    n: 1, url: URL_B, type: 'Spacing', where: 'Button / CTA', wrong: 'now ,', correct: 'now,',
    why: 'No space before a comma.', severity: 'critical', seenOnPages: 7,
  });
});

test('seenOnPages is 1 when the segment was never folded', () => {
  const s = seg('s1', 'teh page');
  const [f] = buildFindings({ segments: [s], mechanical: [mech('s1', 'teh', 'the')], accepted: [] });
  assert.equal(f.seenOnPages, 1);
});

test('a price in the segment makes the finding critical, wherever in the segment the error is', () => {
  const s = seg('s1', 'Call for $1,250 per seat , today');
  const [f] = buildFindings({ segments: [s], mechanical: [mech('s1', 'seat ,', 'seat,')], accepted: [] });
  assert.equal(f.severity, 'critical');
});

test('an AU/US finding in a heading with a price is minor, from real mechanical output', () => {
  const s = seg('s1', 'Organise your $99 plan', 'h1');
  const mechanical = mechanicalFindings(s, { standard: 'US' });
  assert.equal(mechanical[0].type, SPELLING_STANDARD);
  const [f] = buildFindings({ segments: [s], mechanical, accepted: [] });
  assert.equal(f.severity, 'minor');
});

test('findings are ordered critical, standard, minor and then by page order', () => {
  const p1h = seg('a1', 'Heading teh one', 'h2', { url: URL_A, order: 1 });
  const p1p = seg('a2', 'Body wich one', 'paragraph', { url: URL_A, order: 2 });
  const p1m = seg('a3', 'We organise it', 'paragraph', { url: URL_A, order: 3 });
  const p2h = seg('b1', 'Heading teh two', 'h2', { url: URL_B, order: 1 });
  const p2p = seg('b2', 'Body wich two', 'paragraph', { url: URL_B, order: 2 });
  // Deliberately handed over scrambled: the output order comes from the segments, not the input.
  const mechanical = [
    mech('b2', 'wich', 'which'), mech('a3', 'organise', 'organize', SPELLING_STANDARD), mech('a2', 'wich', 'which'),
    mech('b1', 'teh', 'the'), mech('a1', 'teh', 'the'),
  ];
  const out = buildFindings({ segments: [p1h, p1p, p1m, p2h, p2p], mechanical, accepted: [] });
  assert.deepEqual(out.map((f) => `${f.severity}:${new URL(f.url).pathname}:${f.where}`), [
    'critical:/:Heading (H2)', 'critical:/about:Heading (H2)',
    'standard:/:Body paragraph', 'standard:/about:Body paragraph',
    'minor:/:Body paragraph',
  ]);
});

test('within a segment, findings follow the text; ties keep the rules before the model', () => {
  const s = seg('s1', 'alpha teh beta recieve gamma');
  const out = buildFindings({
    segments: [s],
    mechanical: [mech('s1', 'recieve', 'receive')],
    accepted: [verdict('s1', 'teh', 'the', 'Spelling')],
  });
  assert.deepEqual(out.map((f) => f.wrong), ['teh', 'recieve']);
});

test('page order is the order pages first appear in segments, then segment order within the page', () => {
  const b1 = seg('b1', 'teh b', 'paragraph', { url: URL_B, order: 1 });
  const a2 = seg('a2', 'wich a two', 'paragraph', { url: URL_A, order: 2 });
  const a1 = seg('a1', 'recieve a one', 'paragraph', { url: URL_A, order: 1 });
  const out = buildFindings({
    segments: [b1, a2, a1],
    mechanical: [mech('a1', 'recieve', 'receive'), mech('b1', 'teh', 'the'), mech('a2', 'wich', 'which')],
    accepted: [],
  });
  // B appeared first; within A, order 1 comes before order 2 although a2 sits first in the array.
  assert.deepEqual(out.map((f) => f.wrong), ['teh', 'recieve', 'wich']);
});

test('n is 1..N over the final order with no gaps', () => {
  const s = seg('s1', 'teh and recieve and wich', 'h2');
  const p = seg('s2', 'seperate again', 'paragraph', { order: 2 });
  const out = buildFindings({
    segments: [s, p],
    mechanical: [mech('s1', 'teh', 'the'), mech('s2', 'seperate', 'separate')],
    accepted: [verdict('s1', 'recieve', 'receive'), verdict('s1', 'wich', 'which'), verdict('s1', 'wich', 'which')],
  });
  assert.deepEqual(out.map((f) => f.n), out.map((_, i) => i + 1));
  assert.equal(out.length, 4, 'one of the repeated wich verdicts collapsed');
});

test('the same error found by both the rules and the model appears once', () => {
  const s = seg('s1', 'We offer a a service', 'paragraph');
  const out = buildFindings({
    segments: [s],
    mechanical: [mech('s1', 'a a', 'a', 'Repeated word', 'Written twice.')],
    accepted: [verdict('s1', 'a a', 'a', 'Grammar', 'The article is repeated, which reads as a slip in a service description.')],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].why, 'The article is repeated, which reads as a slip in a service description.', 'the longer why is kept');
});

test('on a merge the more severe reading wins, and the longer why still comes along', () => {
  const s = seg('s1', 'We organise it');
  const out = buildFindings({
    segments: [s],
    mechanical: [mech('s1', 'organise', 'organize', SPELLING_STANDARD, 'Standard is US.')],
    accepted: [verdict('s1', 'organise', 'organize', 'Spelling', 'x')],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].severity, 'standard');
  assert.equal(out[0].type, 'Spelling');
  assert.equal(out[0].why, 'Standard is US.');
});

test('on a tie in severity the rule-based finding is the one kept', () => {
  const s = seg('s1', 'teh page');
  const out = buildFindings({ segments: [s], mechanical: [mech('s1', 'teh', 'the', 'Spacing', 'rule')], accepted: [verdict('s1', 'teh', 'the', 'Spelling', 'ai')] });
  assert.equal(out[0].type, 'Spacing');
});

test('the same text twice on one page (desktop and mobile menu) is one row, from its most severe place', () => {
  const desk = seg('s1', 'Enrol Nw', 'link', { order: 1 });
  const mobile = seg('s2', 'Enrol Nw', 'button', { order: 9 });
  const out = buildFindings({
    segments: [desk, mobile],
    mechanical: [],
    accepted: [verdict('s1', 'Nw', 'Now'), verdict('s2', 'Nw', 'Now')],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].severity, 'critical');
  assert.equal(out[0].where, 'Button / CTA');
});

test('a merged row sits where the error first appears on the page', () => {
  const first = seg('s1', 'teh first', 'paragraph', { order: 1 });
  const mid = seg('s2', 'wich middle', 'paragraph', { order: 2 });
  const last = seg('s3', 'teh last', 'paragraph', { order: 3 });
  const out = buildFindings({
    segments: [first, mid, last],
    mechanical: [mech('s3', 'teh', 'the'), mech('s2', 'wich', 'which'), mech('s1', 'teh', 'the')],
    accepted: [],
  });
  assert.deepEqual(out.map((f) => f.wrong), ['teh', 'wich']);
});

test('the same error on two different pages is two rows', () => {
  const a = seg('a1', 'teh page', 'paragraph', { url: URL_A });
  const b = seg('b1', 'teh page', 'paragraph', { url: URL_B });
  const out = buildFindings({ segments: [a, b], mechanical: [mech('a1', 'teh', 'the'), mech('b1', 'teh', 'the')], accepted: [] });
  assert.equal(out.length, 2);
});

test('a different correction for the same wrong text is a different row', () => {
  const s = seg('s1', 'their is a problem');
  const out = buildFindings({ segments: [s], mechanical: [], accepted: [verdict('s1', 'their', 'there'), verdict('s1', 'their', 'they are')] });
  assert.equal(out.length, 2);
});

test('a merged row keeps the larger seenOnPages', () => {
  const s = seg('s1', 'teh footer', 'paragraph', { seenOnPages: 12 });
  const t = seg('s2', 'teh footer', 'paragraph', { order: 2 });
  const out = buildFindings({ segments: [s, t], mechanical: [mech('s1', 'teh', 'the'), mech('s2', 'teh', 'the')], accepted: [] });
  assert.equal(out.length, 1);
  assert.equal(out[0].seenOnPages, 12);
});

test('a finding naming a segment that was never handed over is an error, not a silent drop', () => {
  assert.throws(() => buildFindings({ segments: [seg('s1', 'teh')], mechanical: [mech('gone', 'teh', 'the')], accepted: [] }), /gone/);
  assert.throws(() => buildFindings({ segments: [seg('s1', 'teh')], mechanical: [], accepted: [verdict('gone', 'teh', 'the')] }), /gone/);
});

test('a finding whose wrong text is not in its segment is an error, whoever produced it', () => {
  assert.throws(() => buildFindings({ segments: [seg('s1', 'teh page')], mechanical: [mech('s1', 'invented', 'x')], accepted: [] }), /invented/);
});

test('a finding that skipped the gate and has no usable correction is an error, not a row', () => {
  const s = seg('s1', 'teh page');
  const bad = [undefined, null, '', '   ', 7, 'teh', 'teh ', `teh${String.fromCodePoint(0xa0)}`];
  for (const correct of bad) {
    assert.throws(() => buildFindings({ segments: [s], mechanical: [mech('s1', 'teh', correct)], accepted: [] }), /anchorVerdicts/, String(correct));
    assert.throws(() => buildFindings({ segments: [s], mechanical: [], accepted: [verdict('s1', 'teh', correct)] }), /anchorVerdicts/, String(correct));
  }
});

test('a non-string type that reaches buildFindings straight is Other, not a crash and not a row typed 42', () => {
  const s = seg('s1', 'teh page');
  for (const type of [42, null, {}, ['Spelling'], 'No such type']) {
    const [f] = buildFindings({ segments: [s], mechanical: [mech('s1', 'teh', 'the', type)], accepted: [] });
    assert.equal(f.type, 'Other', String(type));
  }
});

test('two segments sharing an id are an error, not a silent last-one-wins', () => {
  const a = seg('s1', 'teh page', 'paragraph', { url: URL_A });
  const b = seg('s1', 'wich page', 'h1', { url: URL_B });
  assert.throws(() => buildFindings({ segments: [a, b], mechanical: [mech('s1', 'teh', 'the')], accepted: [] }), /share the id "s1"/);
  assert.throws(() => buildFindings({ segments: [a, a], mechanical: [], accepted: [] }), /share the id/);
});

test('"the" and "the " are one fix, one row', () => {
  const s = seg('s1', 'teh page');
  const out = buildFindings({
    segments: [s],
    mechanical: [mech('s1', 'teh', 'the', 'Spacing', 'rule')],
    accepted: [verdict('s1', 'teh', `the${String.fromCodePoint(0xa0)}`, 'Spelling', 'model')],
  });
  assert.equal(out.length, 1);
});

test('a finding without a type or a why still builds, with the type "Other" and an empty why', () => {
  const s = seg('s1', 'teh page');
  const [f] = buildFindings({ segments: [s], mechanical: [], accepted: [{ segmentId: 's1', wrong: 'teh', correct: 'the' }] });
  assert.equal(f.type, 'Other');
  assert.equal(f.why, '');
});

test('nothing in, nothing out', () => {
  assert.deepEqual(buildFindings({ segments: [], mechanical: [], accepted: [] }), []);
  assert.deepEqual(buildFindings({ segments: [seg('s1', 'x')] }), []);
});

test('real mechanical output goes through unchanged: every row is findable on the page', () => {
  const segments = [
    seg('s1', 'We help help you , today', 'h2'),
    seg('s2', 'Colour your world with our centre', 'paragraph', { order: 2 }),
  ];
  const mechanical = segments.flatMap((s) => mechanicalFindings(s, { standard: 'US' }));
  assert.ok(mechanical.length >= 3);
  const out = buildFindings({ segments, mechanical, accepted: [] });
  assert.equal(out.length, mechanical.length);
  for (const f of out) assert.ok(segments.some((s) => s.text.includes(f.wrong)), f.wrong);
});

// --- summary --------------------------------------------------------------------------

test('summarise counts by severity, by type and by page, and carries coverage through', () => {
  const coverage = { fetched: 8, expected: 10, skipped: [{ url: 'https://example.com/x', reason: 'timeout' }] };
  const segments = [
    seg('a1', 'teh heading', 'h1', { url: URL_A }),
    seg('a2', 'recieve body and wich', 'paragraph', { url: URL_A, order: 2 }),
    seg('a3', 'we organise', 'paragraph', { url: URL_A, order: 3 }),
    seg('b1', 'teh other', 'paragraph', { url: URL_B }),
  ];
  const findings = buildFindings({
    segments,
    mechanical: [mech('a1', 'teh', 'the', 'Spelling'), mech('a2', 'recieve', 'receive', 'Spelling'), mech('a3', 'organise', 'organize', SPELLING_STANDARD), mech('b1', 'teh', 'the', 'Spelling')],
    accepted: [verdict('a2', 'wich', 'which', 'Grammar')],
  });
  const s = summarise(findings, coverage);
  assert.equal(s.total, 5);
  assert.equal(s.critical, 1);
  assert.equal(s.standard, 3);
  assert.equal(s.minor, 1);
  assert.deepEqual(s.byType, { Spelling: 3, Grammar: 1, [SPELLING_STANDARD]: 1 });
  assert.deepEqual(s.byPage, { [URL_A]: 4, [URL_B]: 1 });
  assert.equal(s.coverage, coverage, 'coverage is the same object, untouched');
});

test('summarise on no findings is all zeros and still carries coverage', () => {
  const coverage = { fetched: 0 };
  assert.deepEqual(summarise([], coverage), { total: 0, critical: 0, standard: 0, minor: 0, byType: {}, byPage: {}, coverage });
});

test('summarise is safe when a type or page is named like an Object.prototype member', () => {
  const f = (type, url) => ({ n: 1, url, type, where: 'x', wrong: 'a', correct: 'b', why: '', severity: 'standard', seenOnPages: 1 });
  const s = summarise([f('constructor', 'toString'), f('constructor', '__proto__'), f('__proto__', 'toString')], null);
  assert.equal(Object.getPrototypeOf(s.byType), Object.prototype);
  assert.equal(Object.hasOwn(s.byType, 'constructor'), true);
  assert.equal(s.byType.constructor, 2);
  assert.equal(Object.hasOwn(s.byType, '__proto__'), true);
  assert.equal(s.byPage.toString, 2);
  assert.equal(s.coverage, null);
});

test('summarise lists the commonest type first', () => {
  const f = (type) => ({ n: 1, url: URL_A, type, where: 'x', wrong: 'a', correct: 'b', why: '', severity: 'standard', seenOnPages: 1 });
  const s = summarise([f('A'), f('B'), f('B'), f('B'), f('C'), f('C')], undefined);
  assert.deepEqual(Object.keys(s.byType), ['B', 'C', 'A']);
});

test('summarise refuses something that is not a list of findings', () => {
  assert.throws(() => summarise(undefined, {}), TypeError);
  assert.throws(() => summarise({}, {}), TypeError);
});

// --- properties the module's value rests on, each pinned by a mutation ---------------------

test('a correction that differs only by a ZWJ or ZWNJ is a real correction, not a whitespace no-op (Indic conjuncts)', () => {
  // U+200D (ZWJ) and U+200C (ZWNJ) change how Devanagari is written, unlike the zero-width space
  // and soft hyphen, which a reader never sees.
  const ksha = '\u0915\u094d\u0937'; // क्ष, the conjunct
  const withZwj = '\u0915\u094d\u200d\u0937'; // क्‍ष, the half-form
  const withZwnj = '\u0915\u094d\u200c\u0937'; // क्‌ष, the visible virama
  const s = seg('s1', `\u0936\u093f\u0915${ksha}\u093e \u0914\u0930 ${ksha}\u092e\u0924\u093e`);
  const { accepted, rejected } = anchorVerdicts([
    verdict('s1', ksha, withZwj, 'Spelling'),
    verdict('s1', ksha, withZwnj, 'Spelling'),
  ], byId(s));
  assert.deepEqual(rejected, []);
  assert.equal(accepted.length, 2);
  // the reverse direction: a page that carries the ZWJ form, corrected to the plain conjunct
  const zwjPage = seg('s2', `\u0936\u093f\u0915${withZwj}\u093e`);
  assert.equal(anchorVerdicts([verdict('s2', withZwj, ksha, 'Spelling')], byId(zwjPage)).accepted.length, 1);
  // while the invisible-to-everyone characters are still no-ops
  assert.equal(anchorVerdicts([verdict('s1', ksha, `${ksha}\u200b`, 'Spelling')], byId(s)).accepted.length, 0);
});

test('a built row prints wrong and correct byte for byte, including a trailing space, an NBSP and a double space', () => {
  const s = seg('s1', 'Visit teh  page, wich\u00a0now and enrol soon');
  const input = [
    verdict('s1', 'teh  page', 'the  page', 'Wrong word'),
    verdict('s1', 'wich\u00a0now', 'which\u00a0now', 'Grammar'),
    verdict('s1', 'enrol ', 'enroll ', 'Spelling'),
  ];
  const { accepted, rejected } = anchorVerdicts(input, byId(s));
  assert.equal(rejected.length, 0);
  const rows = buildFindings({ segments: [s], mechanical: [], accepted });
  assert.equal(rows.length, 3);
  for (const v of input) {
    const row = rows.find((r) => r.wrong === v.wrong);
    assert.ok(row, `no row for ${JSON.stringify(v.wrong)}`);
    assert.equal(row.correct, v.correct, JSON.stringify(v.correct));
    assert.ok(Buffer.from(row.wrong).equals(Buffer.from(v.wrong)));
    assert.ok(Buffer.from(row.correct).equals(Buffer.from(v.correct)));
  }
});

// A page that makes every rule fire, and the whole-page fixtures, in both standards.
const EVERY_RULE = [
  'We help help you , today',
  'Our team will contact you and',
  'The caf\u00e9 menu is \u00e2\u20ac\u2122 here',
  'Call us (today for a quote',
  'We organise and organize things',
].map((text, i) => seg(`e${i + 1}`, text, 'paragraph', { order: i + 1 }));

test('real mechanical output passes the gate with nothing rejected and nothing defaulted, so a new rule type cannot slip in unlabelled', () => {
  const real = ['globex-home', 'globex-courses', 'globex-contact'].flatMap((n) => extractSegments(
    readFileSync(new URL(`../fixtures/${n}.html`, import.meta.url), 'utf8'),
    { url: `https://globex.example.au/${n}`, idPrefix: `${n}:` },
  ));
  const typesSeen = new Set();
  let checked = 0;
  for (const segments of [real, EVERY_RULE]) {
    for (const standard of ['AU', 'US']) {
      const mechanical = segments.flatMap((s) => mechanicalFindings(s, { standard }));
      for (const f of mechanical) typesSeen.add(f.type);
      checked += mechanical.length;
      const { accepted, rejected, defaulted } = anchorVerdicts(mechanical, byId(...segments));
      assert.deepEqual(rejected, [], `${standard}: rejected`);
      assert.equal(defaulted, 0, `${standard}: a rule type is not in FINDING_TYPES`);
      assert.equal(accepted.length, mechanical.length);
    }
  }
  assert.ok(checked > 10, 'the property was never exercised');
  for (const t of ['Repeated word', 'Spacing', 'Truncated sentence', 'Garbled characters', 'Unbalanced punctuation', SPELLING_STANDARD]) {
    assert.ok(typesSeen.has(t), `the corpus never produced "${t}", so this test says nothing about it`);
    assert.ok(FINDING_TYPES.includes(t), t);
  }
});

// --- nothing the gate lets through can break the sheet -------------------------------------

// The longest field a row can carry: one under the cell, to leave room for the formula guard's
// apostrophe (see FIELD_MAX in findings.mjs).
const LIMIT = CELL_MAX - 1;

test('a wrong and a correct at exactly the limit are accepted, and one character over is rejected and counted', () => {
  const text = 'a'.repeat(LIMIT);
  const s = seg('s1', `${text}b`);
  const ok = anchorVerdicts([verdict('s1', text, 'c'.repeat(LIMIT))], byId(s));
  assert.equal(ok.accepted.length, 1);
  assert.equal(ok.rejected.length, 0);

  const longWrong = anchorVerdicts([verdict('s1', `${text}b`, 'c')], byId(s));
  assert.equal(longWrong.accepted.length, 0);
  assert.equal(longWrong.rejected.length, 1);
  assert.match(longWrong.rejected[0].reason, /"wrong" text is 50000 characters long.*Ctrl\+F/);

  const longCorrect = anchorVerdicts([verdict('s1', 'aaa', 'c'.repeat(LIMIT + 1))], byId(s));
  assert.equal(longCorrect.accepted.length, 0);
  assert.equal(longCorrect.rejected.length, 1);
  assert.match(longCorrect.rejected[0].reason, /"correct" text is 50000 characters long/);
});

test('a row at the limit still fits the sheet once the formula guard has put its apostrophe in front', () => {
  const s = seg('s1', `=${'a'.repeat(LIMIT - 1)}`);
  const { accepted } = anchorVerdicts([verdict('s1', s.text, `+${'c'.repeat(LIMIT - 1)}`)], byId(s));
  assert.equal(accepted.length, 1);
  const rows = buildFindings({ segments: [s], mechanical: [], accepted });
  assert.doesNotThrow(() => findingsCsv(rows));
  assert.doesNotThrow(() => findingsCsv(rows, { guardFormulas: false }));
});

test('a why over the limit is cut, not refused, and the finding is kept and counted as defaulted', () => {
  const s = seg('s1', 'teh page');
  const long = 'w'.repeat(LIMIT + 5000);
  const { accepted, rejected, defaulted } = anchorVerdicts([verdict('s1', 'teh', 'the', 'Spelling', long)], byId(s));
  assert.equal(rejected.length, 0);
  assert.equal(accepted.length, 1);
  assert.equal(defaulted, 1);
  assert.equal(accepted[0].why.length, LIMIT);
  assert.ok(accepted[0].why.endsWith('\u2026'));
  assert.ok(long.startsWith(accepted[0].why.slice(0, -1)));
  const exact = anchorVerdicts([verdict('s1', 'teh', 'the', 'Spelling', 'w'.repeat(LIMIT))], byId(s));
  assert.equal(exact.defaulted, 0, 'a why exactly at the limit is not touched');
  const rows = buildFindings({ segments: [s], mechanical: [], accepted });
  assert.equal(rows[0].why, accepted[0].why);
  assert.doesNotThrow(() => findingsCsv(rows));
});

test('a cut why never ends on half of a surrogate pair', () => {
  const s = seg('s1', 'teh page');
  // an odd length of one-unit characters puts the cut inside the first emoji's pair
  const why = `x${'\u{1F600}'.repeat(LIMIT)}`;
  const { accepted } = anchorVerdicts([verdict('s1', 'teh', 'the', 'Spelling', why)], byId(s));
  assert.ok(accepted[0].why.length <= LIMIT);
  assert.doesNotMatch(accepted[0].why.slice(0, -1), /[\ud800-\udbff]$/);
  assert.ok(accepted[0].why.isWellFormed());
});

test('a buildFindings caller that skipped the gate is refused for an over-long field, not trusted', () => {
  const s = seg('s1', `teh ${'a'.repeat(LIMIT)}`);
  assert.throws(() => buildFindings({ segments: [s], mechanical: [mech('s1', s.text, 'x')], accepted: [] }), /characters long/);
  assert.throws(() => buildFindings({ segments: [s], mechanical: [mech('s1', 'teh', 'x'.repeat(LIMIT + 1))], accepted: [] }), /characters long/);
});

test('one over-long paragraph and over-long model fields cost their own rows, not the report', () => {
  // The reviewer's case: one <p> of 15,000 repeats of "teh " is one 59,999-character segment.
  const huge = seg('h1', 'teh '.repeat(15_000).trim(), 'paragraph', { order: 1 });
  const fine = seg('s2', 'We recieve it today', 'h2', { order: 2 });
  assert.ok(huge.text.length > CELL_MAX);
  const segments = [huge, fine];
  const { accepted, rejected, defaulted } = anchorVerdicts([
    ...segments.flatMap((s) => mechanicalFindings(s, { standard: 'AU' })),
    verdict('h1', huge.text, 'the', 'Grammar', 'whole segment quoted'),
    verdict('h1', 'teh', 'x'.repeat(60_000), 'Spelling', 'long correct'),
    verdict('h1', 'teh teh', 'the', 'Grammar', 'y'.repeat(60_000)),
    verdict('s2', 'recieve', 'receive', 'Spelling', 'z'.repeat(60_000)),
  ], byId(...segments));
  assert.equal(rejected.filter((r) => /characters long/.test(r.reason)).length, 2);
  assert.ok(accepted.some((v) => v.wrong === 'recieve'), 'the good row survives');
  assert.ok(defaulted >= 2);
  const rows = buildFindings({ segments, mechanical: [], accepted });
  assert.ok(rows.length >= 2);
  assert.doesNotThrow(() => findingsCsv(rows));
});

test('real buildFindings output from the fixtures and every-rule page passes findingsCsv without a throw', () => {
  const real = ['globex-home', 'globex-courses', 'globex-contact'].flatMap((n) => extractSegments(
    readFileSync(new URL(`../fixtures/${n}.html`, import.meta.url), 'utf8'),
    { url: `https://globex.example.au/${n}`, idPrefix: `${n}:` },
  ));
  let rows = 0;
  for (const segments of [real, EVERY_RULE]) {
    for (const standard of ['AU', 'US']) {
      const mechanical = segments.flatMap((s) => mechanicalFindings(s, { standard }));
      const { accepted } = anchorVerdicts(mechanical, byId(...segments));
      const built = buildFindings({ segments, mechanical: [], accepted });
      rows += built.length;
      assert.doesNotThrow(() => findingsCsv(built), `${standard}`);
      assert.doesNotThrow(() => findingsCsv(built, { guardFormulas: false }), `${standard}`);
    }
  }
  assert.ok(rows > 10, 'the property was never exercised');
});

// --- a blank explanation is a defaulted one, so the sheet does not understate its uncertainty ---

test('an empty or whitespace-only why is counted as defaulted, and the row is built with an empty why', () => {
  const s = seg('s1', 'teh and wich and adn');
  const blanks = ['', '   ', '\n\t ', String.fromCodePoint(0xa0)];
  const { accepted, defaulted } = anchorVerdicts(blanks.map((why, i) => verdict('s1', 'teh', `the${i}`, 'Spelling', why)), byId(s));
  assert.equal(defaulted, blanks.length, 'every blank why counts');
  assert.deepEqual(accepted.map((v) => v.why), ['', '', '', '']);
  const one = anchorVerdicts([verdict('s1', 'teh', 'the', 'Spelling', '')], byId(s));
  assert.equal(one.defaulted, 1);
  assert.equal(one.accepted.length, 1, 'the finding is kept: only the note was missing');
  // a real explanation is still not touched, and a type problem plus a blank why is still one verdict
  assert.equal(anchorVerdicts([verdict('s1', 'teh', 'the', 'Spelling', 'It is misspelt.')], byId(s)).defaulted, 0);
  assert.equal(anchorVerdicts([verdict('s1', 'teh', 'the', 'Nonsense', '')], byId(s)).defaulted, 1);
});

test('the price rule covers INR, GBP and EUR as it covers AUD, USD and Rs', () => {
  for (const t of ['INR 5,000', 'INR5000', 'From GBP 40', 'GBP40 a month', 'EUR 19.99', 'EUR20']) {
    assert.equal(severityOf('paragraph', 'Spacing', t), 'critical', t);
  }
  for (const t of ['INR is the code', 'GBP only', 'The EUR sign', 'SINR 5', 'XGBP 5', 'EURO 5', 'INRS 5']) {
    assert.equal(severityOf('paragraph', 'Spacing', t), 'standard', t);
  }
});
