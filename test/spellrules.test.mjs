import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AU_US_PAIRS, REPEAT_TYPO_WORDS, detectStandard, mechanicalFindings } from '../src/spellrules.mjs';
import { extractSegments } from '../src/extract.mjs';

const seg = (text, role = 'paragraph', id = 's1') => ({ id, url: 'https://example.com/', role, order: 1, text });
const find = (text, { role = 'paragraph', standard = 'AU' } = {}) => mechanicalFindings(seg(text, role), { standard });
const ofType = (list, type) => list.filter((f) => f.type === type);
const wrongs = (list) => list.map((f) => f.wrong);
const copy = (word, n) => Array.from({ length: n }, () => `We ${word} it.`).map((t, i) => seg(t, 'paragraph', `c${i}`));

// --- the table ----------------------------------------------------------------------

test('AU_US_PAIRS has at least sixty pairs, each an {au, us} of two different lower-case words', () => {
  assert.ok(Array.isArray(AU_US_PAIRS));
  assert.ok(AU_US_PAIRS.length >= 60, `only ${AU_US_PAIRS.length} pairs`);
  for (const p of AU_US_PAIRS) {
    assert.match(p.au, /^[a-z]+$/, `au form ${p.au}`);
    assert.match(p.us, /^[a-z]+$/, `us form ${p.us}`);
    assert.notEqual(p.au, p.us);
  }
});

test('AU_US_PAIRS carries every pair it was built for', () => {
  const named = ['enrol/enroll', 'fulfil/fulfill', 'skilful/skillful', 'aluminium/aluminum', 'programme/program',
    'cheque/check', 'tyre/tire', 'kerb/curb', 'grey/gray', 'judgement/judgment', 'licence/license',
    'defence/defense', 'offence/offense', 'practise/practice', 'metre/meter', 'litre/liter',
    'catalogue/catalog', 'storey/story', 'plough/plow',
    // one from each family
    'organise/organize', 'organisation/organization', 'colour/color', 'centre/center', 'travelling/traveling', 'dialogue/dialog'];
  const have = new Set(AU_US_PAIRS.map((p) => `${p.au}/${p.us}`));
  for (const n of named) assert.ok(have.has(n), `${n} missing`);
});

test('no word is listed on both sides, and no spelling both standards share is listed at all', () => {
  const au = new Set(AU_US_PAIRS.map((p) => p.au));
  const us = new Set(AU_US_PAIRS.map((p) => p.us));
  assert.equal(au.size, AU_US_PAIRS.length, 'an Australian form is listed twice');
  for (const w of us) assert.ok(!au.has(w), `${w} is both an Australian and an American form`);
  // Words that look like family members but are spelled -ise/-our/-re in BOTH standards, or
  // that an Australian copywriter writes the American way. Listing one files correct copy as an error.
  for (const w of ['advise', 'revise', 'exercise', 'promise', 'central', 'enrolled', 'enrolling', 'humorous', 'tired', 'cancellation', 'theatre']) {
    assert.ok(!au.has(w) && !us.has(w), `${w} must not be in the table`);
  }
});

// --- the standard -------------------------------------------------------------------

test('an .au host defaults to Australian English', () => {
  const r = detectStandard([], { host: 'globex.example.au' });
  assert.equal(r.standard, 'AU');
  assert.match(r.reason, /\.au domain/);
});

test('a .com host defaults to American English', () => {
  const r = detectStandard([], { host: 'example.com' });
  assert.equal(r.standard, 'US');
  assert.match(r.reason, /American English/);
});

test('a .com site whose own copy is overwhelmingly Australian adopts Australian', () => {
  const segs = [...copy('organise', 12), ...copy('organize', 1)];
  const r = detectStandard(segs, { host: 'example.com' });
  assert.equal(r.standard, 'AU');
  assert.equal(r.auHits, 12);
  assert.equal(r.usHits, 1);
  assert.match(r.reason, /12 Australian spellings against 1 American one\b/);
});

test('three Australian spellings on a .com site do not overturn the default', () => {
  const r = detectStandard(copy('organise', 3), { host: 'example.com' });
  assert.equal(r.standard, 'US');
  assert.equal(r.auHits, 3);
});

test('the five-hit floor is inclusive: five Australian spellings and no American ones adopt Australian', () => {
  assert.equal(detectStandard(copy('organise', 5), { host: 'example.com' }).standard, 'AU');
  assert.equal(detectStandard(copy('organise', 4), { host: 'example.com' }).standard, 'US');
});

test('the 70% share is inclusive: 7 against 3 overturns, 6 against 3 does not', () => {
  const seven = [...copy('organise', 7), ...copy('organize', 3)];
  assert.equal(detectStandard(seven, { host: 'example.com' }).standard, 'AU');
  const mixed = [...copy('organise', 6), ...copy('organize', 3)];
  assert.equal(detectStandard(mixed, { host: 'example.com' }).standard, 'US');
});

test('an .au site whose own copy is American adopts American, and a few American spellings do not', () => {
  assert.equal(detectStandard([...copy('organize', 12), ...copy('organise', 1)], { host: 'x.example.au' }).standard, 'US');
  assert.equal(detectStandard(copy('organize', 4), { host: 'x.example.au' }).standard, 'AU');
});

test('the reason reads as a client would expect', () => {
  const au = detectStandard([...copy('organise', 34), ...copy('organize', 2)], { host: 'globex.example.au' });
  assert.equal(au.reason, 'Australian English, from the .au domain (34 Australian spellings against 2 American ones)');
  const us = detectStandard(copy('organize', 6), { host: 'example.com' });
  assert.match(us.reason, /^American English — the default for this site, and its own copy agrees/);
});

test('the reason says so when the copy overrides the default, and when it leans the other way without enough to overrule', () => {
  const over = detectStandard(copy('organise', 12), { host: 'example.com' });
  assert.match(over.reason, /^Australian English — the site's own copy uses it/);
  assert.match(over.reason, /American default/);
  const mixed = detectStandard([...copy('organise', 6), ...copy('organize', 3)], { host: 'example.com' });
  assert.equal(mixed.standard, 'US');
  assert.equal(mixed.reason, 'American English — the default for this site, though the copy uses more Australian spellings (6 Australian spellings against 3 American ones), which is not enough to change the standard');
});

test('a host may arrive as a URL, with www, a port or capitals', () => {
  for (const host of ['https://www.Globex.example.AU/courses?x=1', 'WWW.GLOBEX.EXAMPLE.AU', 'globex.example.au:8080', 'globex.example.au.']) {
    assert.equal(detectStandard([], { host }).standard, 'AU', host);
  }
  assert.equal(detectStandard([], { host: 'au.example.com' }).standard, 'US', 'au as a subdomain is not the .au domain');
  assert.equal(detectStandard([], {}).standard, 'US', 'no host: the American default');
});

test('an American form that Australian English also uses is not evidence of American copy', () => {
  // "practice", "license", "program", "check", "story" are ordinary Australian words.
  const segs = ['Our practice is a licensed program with a check and a story.'].map((t) => seg(t));
  const r = detectStandard(segs, { host: 'shop.example.au' });
  assert.equal(r.usHits, 0);
});

test('hits are counted on word boundaries and case-insensitively, inflections included', () => {
  const r = detectStandard([seg('Organised. ORGANISING! organisations, Disorganised and recognised.')], { host: 'example.com' });
  assert.equal(r.auHits, 4, 'the "dis" word is a different word and is not counted');
});

test('a URL or an email address is not copy', () => {
  const r = detectStandard([seg('See https://colour.example.com/organise or write to colour@organise.example.')], { host: 'example.com' });
  assert.equal(r.auHits, 0);
});

// --- the mechanical checks ------------------------------------------------------------

test('every finding carries the segment id, and the five fields the later tasks read', () => {
  const f = mechanicalFindings(seg('Go to the the shop', 'paragraph', 'p9s4'), { standard: 'AU' });
  assert.equal(f.length, 1);
  assert.deepEqual(Object.keys(f[0]).sort(), ['correct', 'segmentId', 'type', 'why', 'wrong']);
  assert.equal(f[0].segmentId, 'p9s4');
});

test('mechanicalFindings refuses a standard it does not know', () => {
  assert.throws(() => mechanicalFindings(seg('x'), {}), TypeError);
  assert.throws(() => mechanicalFindings(seg('x'), { standard: 'UK' }), TypeError);
});

test('a clean sentence produces nothing', () => {
  assert.deepEqual(find('Globex teaches sailors across Australia, from Hobart to Darwin. Call 1300 975 707.'), []);
});

test('Repeated word: the same word twice in a row, case-insensitive', () => {
  const f = find('Go to the The shop');
  assert.equal(f.length, 1);
  assert.equal(f[0].type, 'Repeated word');
  assert.equal(f[0].wrong, 'the The');
  assert.equal(f[0].correct, 'the');
  assert.ok('Go to the The shop'.includes(f[0].wrong));
});

test('"had had" and "that that" are not repeated words', () => {
  assert.deepEqual(find('She said that that plan had had its day.'), []);
  assert.deepEqual(find('She said That that plan Had had its day.'), []);
});

test('a repeated word is not found across punctuation, inside a hyphenated word, or in digits', () => {
  assert.deepEqual(ofType(find('Rail, rail and well well-known. Level 2 2'), 'Repeated word'), []);
  assert.deepEqual(ofType(find('They arrived. Arrived late'), 'Repeated word'), []);
});

test('Spacing: a space before a comma, full stop, semicolon, colon, question or exclamation mark', () => {
  for (const [text, wrong, correct] of [
    ['Call us , today', 'us ,', 'us,'],
    ['It ends here .', 'here .', 'here.'],
    ['One thing ; another', 'thing ;', 'thing;'],
    ['Note : read this', 'Note :', 'Note:'],
    ['Is it open ?', 'open ?', 'open?'],
    ['Enrol now !', 'now !', 'now!'],
  ]) {
    const f = ofType(find(text), 'Spacing');
    assert.equal(f.length, 1, text);
    assert.equal(f[0].wrong, wrong);
    assert.equal(f[0].correct, correct);
    assert.ok(text.includes(f[0].wrong));
  }
});

test('Spacing: a missing space after a comma, semicolon or colon, or after a full stop that starts a sentence', () => {
  for (const [text, wrong, correct] of [
    ['Call us,today', 'us,today', 'us, today'],
    ['One;two things', 'One;two', 'One; two'],
    ['Note:read this', 'Note:read', 'Note: read'],
    ['We help.Contact us', 'help.Contact', 'help. Contact'],
  ]) {
    const f = ofType(find(text), 'Spacing');
    assert.equal(f.length, 1, text);
    assert.equal(f[0].wrong, wrong);
    assert.equal(f[0].correct, correct);
    assert.ok(text.includes(f[0].wrong));
  }
});

test('a URL containing a dot is not a spacing error', () => {
  assert.deepEqual(ofType(find('Visit https://www.example.com/a.b,c?x=1:2 or www.Example.com/Page, today.'), 'Spacing'), []);
  assert.deepEqual(ofType(find('Write to John.Smith@example.com or visit globex.example.au/Contact today.'), 'Spacing'), []);
});

test('a URL followed by a stray space-before-full-stop is still a spacing error', () => {
  const f = ofType(find('Visit https://example.com .'), 'Spacing');
  assert.equal(f.length, 1);
  assert.equal(f[0].wrong, 'https://example.com .');
});

test('"e.g." and "i.e." are not spacing errors', () => {
  assert.deepEqual(ofType(find('Bring tools, e.g. a hammer, i.e. something heavy, etc. and a hat, e.g., a cap.'), 'Spacing'), []);
  assert.deepEqual(ofType(find('Open 9 a.m. to 5 p.m. daily, U.S. time.'), 'Spacing'), []);
});

test('a decimal, a thousands separator, a time and a name like ASP.NET are not spacing errors', () => {
  assert.deepEqual(ofType(find('It costs $3.50 or 1,250 units at 10:30, built on ASP.NET and Node.js.'), 'Spacing'), []);
  assert.deepEqual(ofType(find('Add a .pdf or use .NET; see :) and ;) too.'), 'Spacing'), []);
});

test('an ellipsis is not a spacing error', () => {
  assert.deepEqual(ofType(find('Wait ... what? Well... maybe.'), 'Spacing'), []);
});

test('Truncated sentence: ends with a comma', () => {
  const f = find('We offer training, auditing, and compliance,');
  const t = ofType(f, 'Truncated sentence');
  assert.equal(t.length, 1);
  assert.ok('We offer training, auditing, and compliance,'.includes(t[0].wrong));
  assert.ok(t[0].wrong.endsWith(','));
  assert.ok(t[0].correct.endsWith('.'));
  assert.notEqual(t[0].correct, t[0].wrong);
});

test('Truncated sentence: ends on a word that cannot end a sentence', () => {
  for (const last of ['and', 'or', 'the', 'a', 'an', 'of', 'to', 'for', 'with', 'but']) {
    const text = `We provide professional support for accredited training programs ${last}`;
    const t = ofType(find(text), 'Truncated sentence');
    assert.equal(t.length, 1, last);
    assert.ok(text.includes(t[0].wrong), last);
    assert.ok(t[0].wrong.endsWith(last));
    assert.notEqual(t[0].correct, t[0].wrong);
  }
});

test('Truncated sentence: a sentence closed by a full stop straight after "and" or "the" is cut off too', () => {
  const text = 'We help with registration and. Then we audit.';
  const t = ofType(find(text), 'Truncated sentence');
  assert.equal(t.length, 1);
  assert.ok(text.includes(t[0].wrong));
});

test('Truncated sentence: a paragraph of 12 or more words with no terminal punctuation', () => {
  const text = 'This paragraph carries a good dozen words and simply stops without any ending at all';
  assert.ok(text.split(' ').length >= 12);
  const t = ofType(find(text), 'Truncated sentence');
  assert.equal(t.length, 1);
  assert.ok(text.includes(t[0].wrong));
  assert.equal(t[0].correct, `${t[0].wrong}.`);
});

test('a heading with no full stop is not a truncated sentence', () => {
  assert.deepEqual(find('Dinghy Sailing Courses for Beginners', { role: 'h2' }), []);
  assert.deepEqual(find('Sailing Lessons and Skippered Coastal Charters for Adults, Juniors and School Groups', { role: 'h1' }), []);
});

test('headings, buttons and links may end on "with", "for" or "to": that is how they are written', () => {
  for (const role of ['h1', 'h2', 'h3', 'button', 'link', 'title', 'table-cell']) {
    assert.deepEqual(ofType(find('Who We Work With', { role }), 'Truncated sentence'), [], role);
    assert.deepEqual(ofType(find('What We Stand For', { role }), 'Truncated sentence'), [], role);
  }
});

test('a list item may end on "for" or "with" (it carries no full stop), but not on "and"', () => {
  assert.deepEqual(ofType(find('Know what to look for', { role: 'list-item' }), 'Truncated sentence'), []);
  assert.equal(ofType(find('Safety, compliance and', { role: 'list-item' }), 'Truncated sentence').length, 1);
});

test('a short unpunctuated paragraph is not a truncated sentence, and nor are an address, a breadcrumb or a footer line', () => {
  assert.deepEqual(find('Small Classes Friendly Instructors'), []);
  assert.deepEqual(find('C/O Northwind Digital: 4/12 Example Quay, Marlin Bay, New South Wales Australia Pacific Region NSW 2000'), []);
  assert.deepEqual(find('Home » Courses » Sailing » Dinghy Sailing » Adult Beginners » Weekend Mornings » Course Dates Overview'), []);
  assert.deepEqual(find('© 2026 Globex Pty Ltd. All Rights Reserved. Privacy Policy | Terms & Conditions | Student Handbook | Contact'), []);
});

test('a paragraph that ends with a question mark, a colon, an ellipsis or a closing quote after a full stop is complete', () => {
  const lead = 'This paragraph carries a good dozen words and then it clearly goes on and on to';
  for (const end of [' stops?', ' stops.', ' stops:', ' stops…', ' stops...', ' stops."', ' stops.’’', ' stops.)', ' stops!']) {
    assert.deepEqual(ofType(find(lead + end), 'Truncated sentence'), [], end);
  }
  assert.equal(ofType(find(`${lead} stops`), 'Truncated sentence').length, 1, 'the lead is long enough to be cut off');
});

test('Garbled characters: mojibake and the replacement character', () => {
  for (const [text, bad] of [
    ['We donâ€™t close', 'donâ€™t'],
    ['Price: Â£50 only', 'Â£50'],
    ['A cafÃ© near here', 'cafÃ©'],
    ['A caf\uFFFD near here', 'caf\uFFFD'],
  ]) {
    const g = ofType(find(text), 'Garbled characters');
    assert.equal(g.length, 1, text);
    assert.equal(g[0].wrong, bad);
    assert.ok(text.includes(g[0].wrong));
    assert.notEqual(g[0].correct, g[0].wrong);
    assert.ok(g[0].correct.length > 0);
  }
});

test('Garbled characters: the correction is the repaired text where it can be recovered', () => {
  assert.equal(ofType(find('We donâ€™t close'), 'Garbled characters')[0].correct, 'don’t');
  assert.equal(ofType(find('A cafÃ© near here'), 'Garbled characters')[0].correct, 'café');
  assert.equal(ofType(find('Price: Â£50 only'), 'Garbled characters')[0].correct, '£50');
});

test('an Ã or Â that opens an ordinary word is not mojibake', () => {
  assert.deepEqual(ofType(find('SÃO PAULO and ÂN'), 'Garbled characters'), []);
});

test('Unbalanced punctuation: an unmatched ( ) [ ]', () => {
  for (const [text, frag] of [
    ['Call us (during office hours for details', '(during office hours'],
    ['Call us during office hours) for details', 'office hours)'],
    ['See the list [below for details', '[below for details'],
    ['See the list below] for details', 'below]'],
  ]) {
    const u = ofType(find(text), 'Unbalanced punctuation');
    assert.equal(u.length, 1, text);
    assert.ok(text.includes(u[0].wrong), text);
    assert.ok(u[0].wrong.includes(frag), text);
    assert.notEqual(u[0].correct, u[0].wrong);
  }
});

test('Unbalanced punctuation: an odd number of straight double quotes', () => {
  const text = 'He said "we are open and ready to help';
  const u = ofType(find(text), 'Unbalanced punctuation');
  assert.equal(u.length, 1);
  assert.ok(text.includes(u[0].wrong));
  assert.ok(u[0].wrong.startsWith('"'));
  assert.equal(u[0].correct, `${u[0].wrong}"`);
});

test('balanced brackets and quotes, list markers, emoticons and inch marks are not unbalanced', () => {
  for (const text of [
    'Call us (during office hours) or [email us] for "details" today.',
    '1) Enrol 2) Study 3) Graduate',
    'a) Enrol now b) Study later',
    'Great course :) and fun ;)',
    'Use a 12" ruler or a 6" one.',
    '(Optional) and (see "notes") are fine.',
    'Nested (outer (inner) still outer) works.',
  ]) {
    assert.deepEqual(ofType(find(text), 'Unbalanced punctuation'), [], text);
  }
});

test('Spelling standard (AU/US): a US spelling on an Australian site, a UK one on an American site', () => {
  const au = find('We organize the colors.', { standard: 'AU' });
  assert.deepEqual(wrongs(au), ['organize', 'colors']);
  assert.deepEqual(au.map((f) => f.correct), ['organise', 'colours']);
  assert.ok(au.every((f) => f.type === 'Spelling standard (AU/US)'));
  const us = find('We organise the colours.', { standard: 'US' });
  assert.deepEqual(us.map((f) => f.correct), ['organize', 'colors']);
});

test('the standard finding keeps the original capitalisation', () => {
  assert.equal(find('Organize now', { standard: 'AU' })[0].correct, 'Organise');
  assert.equal(find('ORGANIZE NOW', { standard: 'AU' })[0].correct, 'ORGANISE');
  assert.equal(find('organize now', { standard: 'AU' })[0].correct, 'organise');
  assert.equal(find('Organisation of Colours', { standard: 'US' }).map((f) => f.correct).join(), 'Organization,Colors');
});

test('the standard rule never flags the site\'s own standard, nor an Australian word that is also the American spelling', () => {
  assert.deepEqual(find('We organise the colours. Our practice is a licensed program with a check.', { standard: 'AU' }), []);
  assert.deepEqual(find('We organize the colors.', { standard: 'US' }), []);
});

test('a homograph is flagged on an American site only in its Australian spelling', () => {
  const f = find('Our practise and licence, with a cheque and a tyre, in a two-storey house.', { standard: 'US' });
  assert.deepEqual(f.map((x) => x.correct), ['practice', 'license', 'check', 'tire', 'story']);
});

test('the standard finding matches whole words only', () => {
  assert.deepEqual(find('Organizer? Reorganize. Disorganize.', { standard: 'AU' }).map((f) => f.wrong), ['Organizer']);
  assert.deepEqual(find('The central area advises on exercise.', { standard: 'AU' }), []);
});

test('the standard finding says why, in a sentence', () => {
  const f = find('We organize it.', { standard: 'AU' })[0];
  assert.match(f.why, /Australian/);
  assert.match(f.why, /organize/);
});

test('the same wrong text twice in one segment is one finding', () => {
  assert.equal(find('We organize, and we organize again.', { standard: 'AU' }).length, 1);
});

test('findings come back in the order they sit in the text', () => {
  const f = find('We organize the the shop .', { standard: 'AU' });
  assert.deepEqual(f.map((x) => x.type), ['Spelling standard (AU/US)', 'Repeated word', 'Spacing']);
});

// --- whole pages ----------------------------------------------------------------------

const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const PAGES = ['globex-home', 'globex-courses', 'globex-contact'].map((n) => ({
  name: n,
  segments: extractSegments(fixture(`${n}.html`), { url: `https://globex.example.au/${n}`, idPrefix: `${n}:` }),
}));
const ALL = PAGES.flatMap((p) => p.segments);

test('the Globex pages are detected as Australian, with a reason a client can read', () => {
  const r = detectStandard(ALL, { host: 'globex.example.au' });
  assert.equal(r.standard, 'AU');
  assert.ok(r.auHits >= 20, `auHits ${r.auHits}`);
  assert.equal(r.usHits, 0);
  assert.equal(r.reason, `Australian English, from the .au domain (${r.auHits} Australian spellings against 0 American ones)`);
});

test('every mechanical finding quotes text that is in the segment (whole pages, both standards)', () => {
  let checked = 0;
  for (const standard of ['AU', 'US']) {
    for (const s of ALL) {
      for (const f of mechanicalFindings(s, { standard })) {
        checked += 1;
        assert.ok(s.text.includes(f.wrong), `${s.id}: "${f.wrong}" is not in "${s.text.slice(0, 80)}"`);
        assert.equal(f.segmentId, s.id);
        assert.ok(f.wrong.length > 0);
        assert.ok(typeof f.correct === 'string' && f.correct.length > 0 && f.correct !== f.wrong, `${s.id}: correct`);
        assert.ok(f.why.length > 10);
      }
    }
  }
  assert.ok(checked > 0, 'the property was never exercised');
});

test('the property also holds for adversarial text: every rule firing at once, odd punctuation, no crash', () => {
  const text = 'the the , organize ;colour:x (a [b "c Â£ cafÃ© \uFFFD and the. Then to,';
  for (const standard of ['AU', 'US']) {
    for (const role of ['paragraph', 'h1', 'button', 'list-item']) {
      const out = mechanicalFindings(seg(text, role), { standard });
      assert.ok(out.length > 4);
      for (const f of out) assert.ok(text.includes(f.wrong), `"${f.wrong}"`);
    }
  }
  for (const odd of ['', ' ', '.', ',', '"', '(', ')', '\uFFFD', 'a', 'and', 'the the']) {
    for (const f of mechanicalFindings(seg(odd), { standard: 'AU' })) assert.ok(odd.includes(f.wrong), `"${odd}"`);
  }
});

test('correct Australian copy raises no spelling-standard finding on the Globex pages', () => {
  const spelling = ALL.flatMap((s) => mechanicalFindings(s, { standard: 'AU' })).filter((f) => f.type === 'Spelling standard (AU/US)');
  assert.deepEqual(spelling, []);
});

test('a citation tag after a complete last sentence is not a truncated paragraph', () => {
  const body = 'Checking the forecast and the tide matters far more than owning the newest boat for most people who sail.';
  assert.deepEqual(ofType(find(`${body} BOM`), 'Truncated sentence'), []);
  assert.deepEqual(ofType(find(`${body} Marlin Bay Volunteer Coast Watch`), 'Truncated sentence'), []);
  assert.equal(ofType(find(`${body} Contact us today for a free quote`), 'Truncated sentence').length, 1);
});

test('fuzz: whatever the text, every finding quotes the segment exactly and proposes something different', () => {
  // A seeded generator, so a failure names the same string on every run.
  let seed = 20261102;
  const rand = (n) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed % n;
  };
  const bits = ['the', 'the', 'and', 'or', 'a', 'to', 'of', 'Organize', 'organise', 'colour', 'Color', 'practice', 'licence',
    ' ', ' ', ' ', ' ', ',', '.', ';', ':', '!', '?', '"', '(', ')', '[', ']', '\'', '’', '…', '...', ' ,', ' .', ' :',
    'https://example.com/a.b,c', 'www.Example.com', 'john.smith@example.com', 'globex.example.au', 'e.g.', 'i.e.', 'U.S.', 'etc.',
    'Â', 'Ã', 'â€™', 'â€', 'Â£', '\uFFFD', 'cafÃ©', '1)', 'a)', ':)', '12"', '3.50', '1,000', '|', '»', '©',
    'Hello', 'World', 'Dinghy', 'Sailing', '2026', 'BOM', 'Who', 'with'];
  let checked = 0;
  for (let n = 0; n < 4000; n += 1) {
    let text = '';
    for (let k = 1 + rand(14); k > 0; k -= 1) text += bits[rand(bits.length)] + (rand(3) ? ' ' : '');
    text = text.replace(/\s+/g, ' ').trim();
    for (const standard of ['AU', 'US']) {
      for (const role of ['paragraph', 'h2', 'list-item']) {
        for (const f of mechanicalFindings(seg(text, role, 'z9'), { standard })) {
          checked += 1;
          assert.ok(text.includes(f.wrong), `${JSON.stringify(f.wrong)} is not in ${JSON.stringify(text)}`);
          assert.equal(f.segmentId, 'z9');
          assert.equal(typeof f.correct, 'string');
          assert.notEqual(f.correct, f.wrong, `${f.type} on ${JSON.stringify(text)}`);
          assert.ok(f.wrong.length > 0 && !f.wrong.includes('\u0001'), JSON.stringify(f));
        }
      }
    }
  }
  assert.ok(checked > 2000, `only ${checked} findings were exercised`);
});

// --- boundaries the first draft of the tests left open (found by breaking each rule in turn) ---

test('the twelve-word floor is exact: eleven unpunctuated words are fine, twelve are cut off', () => {
  const eleven = 'This paragraph has just eleven words in all and then stops';
  const twelve = 'This paragraph has just twelve words in all and then it stops';
  assert.equal(eleven.split(' ').length, 11);
  assert.equal(twelve.split(' ').length, 12);
  assert.deepEqual(ofType(find(eleven), 'Truncated sentence'), []);
  assert.equal(ofType(find(twelve), 'Truncated sentence').length, 1);
});

test('closing punctuation really closes: a colon, an ellipsis and a question end a long paragraph', () => {
  const lead = 'This paragraph carries a good dozen words and then it clearly goes on to';
  assert.ok(lead.split(' ').length >= 12);
  for (const end of [' stop:', ' stop…', ' stop...', ' stop?']) {
    assert.deepEqual(ofType(find(lead + end), 'Truncated sentence'), [], end);
  }
  assert.equal(ofType(find(`${lead} stop`), 'Truncated sentence').length, 1);
});

test('the long-paragraph rule belongs to paragraphs: a list item, quote, caption, heading or button of any length is left alone', () => {
  const long = 'This line carries a good dozen words and then it simply goes on without any ending at all';
  for (const role of ['list-item', 'quote', 'caption', 'h2', 'button', 'link', 'table-cell']) {
    assert.deepEqual(ofType(find(long, { role }), 'Truncated sentence'), [], role);
  }
});

test('a capital A or an all-capitals word is a name, not a dangling article', () => {
  assert.deepEqual(ofType(find('Our crews race in the fleet for Division A'), 'Truncated sentence'), []);
  assert.deepEqual(ofType(find('Our trucks are registered in OR'), 'Truncated sentence'), []);
  assert.deepEqual(ofType(find('Choose Plan A. Then pay.'), 'Truncated sentence'), []);
  assert.equal(ofType(find('Our crews race in the fleet for a'), 'Truncated sentence').length, 1);
});


test('only a host that ENDS in .au is an Australian host', () => {
  assert.equal(detectStandard([], { host: 'example.au.com' }).standard, 'US');
  assert.equal(detectStandard([], { host: 'au' }).standard, 'AU');
  assert.equal(detectStandard([], { host: 'shop.example.net.au' }).standard, 'AU');
});

test('a mark after a bullet, arrow or bar is not a space-before-punctuation error', () => {
  for (const text of ['Home » ,', 'Terms | .', 'Courses - :', 'Next → ?']) {
    assert.deepEqual(ofType(find(text), 'Spacing'), [], text);
  }
});

test('a dotted abbreviation, a domain and a bare email survive the other punctuation rules intact', () => {
  assert.deepEqual(ofType(find('Ask Dr. Smith (e.g. at globex.example.au/Contact, or by john@x.example.au) today.'), 'Unbalanced punctuation'), []);
  assert.deepEqual(ofType(find('Join at https://example.com/a(b) now'), 'Unbalanced punctuation'), []);
  assert.deepEqual(ofType(find('See (https://example.com/page).'), 'Unbalanced punctuation'), []);
  assert.deepEqual(ofType(find('Use globex.Example.au or Example.org, today.'), 'Spacing'), []);
});

// The mojibake is built here, not typed: UTF-8 bytes read as Windows-1252, which is exactly the fault.
const mojibake = (good) => new TextDecoder('windows-1252').decode(Buffer.from(good, 'utf8'));

test('mojibake is repaired through the Windows-1252 table, for every character a CMS usually mangles', () => {
  for (const good of ['\u2019', '\u2018', '\u201c', '\u201d', '\u2013', '\u2014', '\u2026', '\u2122', '\u20ac', '\u2022', '\u00a3', '\u00e9', '\u00a9']) {
    const text = `Big ${mojibake(`x${good}y`)} end`;
    const g = ofType(find(text), 'Garbled characters');
    assert.equal(g.length, 1, JSON.stringify(text));
    assert.equal(g[0].wrong, mojibake(`x${good}y`));
    assert.equal(g[0].correct, `x${good}y`);
    assert.ok(text.includes(g[0].wrong));
  }
});

test('a lone mojibake marker is quoted with its neighbour, so the finding can be found and fixed', () => {
  const text = 'Price \u00c2 50 only';
  const g = ofType(find(text), 'Garbled characters');
  assert.equal(g.length, 1);
  assert.ok(text.includes(g[0].wrong));
  assert.notEqual(g[0].correct, '');
  assert.notEqual(g[0].correct, g[0].wrong);
});

test('a repeated word is only found at a word start: "cat at" and "eat at" are not "at at"', () => {
  assert.deepEqual(ofType(find('We eat at the cat at home and sit in it in turn'), 'Repeated word'), []);
});

test('initials before a surname are not a missing space after a full stop only when they are one letter', () => {
  assert.deepEqual(ofType(find('Written by J.Smith and A.Rahman'), 'Spacing'), []);
});

test('a URL with no recognised top-level domain is still not copy', () => {
  assert.deepEqual(ofType(find('Open http://intranet/a.b,c;d:e or ftp://files/x,y today'), 'Spacing'), []);
});

test('a citation tag, a number or a URL at the end of a long paragraph is not a truncated sentence', () => {
  const long = 'For more information about our accredited courses and our other services please visit';
  assert.deepEqual(ofType(find(`${long} https://www.globex.example.au/courses`), 'Truncated sentence'), []);
  assert.deepEqual(ofType(find(`${long} us at our harbour office on 1300 975 707`), 'Truncated sentence'), []);
  assert.deepEqual(ofType(find(`${long} the Globex team today, or email info@globex.example.au`), 'Truncated sentence'), []);
});

test('a closing quote or bracket after the full stop still closes the paragraph', () => {
  const lead = 'This paragraph carries a good dozen words and then it clearly goes on and on until it';
  for (const end of [' stops."', ' stops.)', ' stops.\u2019\u2019', ' stops.\u201d']) {
    assert.deepEqual(ofType(find(lead + end), 'Truncated sentence'), [], end);
  }
});

test('a stray closing quote is reported where it sits, and an opening quote that is never closed is reported too', () => {
  const stray = ofType(find('He said hello" and "goodbye'), 'Unbalanced punctuation');
  assert.equal(stray.length, 2);
  assert.ok(stray[0].wrong.includes('hello"'));
  assert.ok(stray[1].wrong.startsWith('"goodbye'));
  const doubled = ofType(find('Say "hello and "goodbye" now'), 'Unbalanced punctuation');
  assert.equal(doubled.length, 1);
  assert.equal(doubled[0].wrong, '"hello and "goodbye"');
  assert.equal(doubled[0].correct, '"hello and "goodbye""');
  assert.match(doubled[0].why, /quotation mark is never closed/);
});

test('a segment with no text, or no segment, produces no findings and no crash', () => {
  assert.deepEqual(mechanicalFindings({ id: 'x', role: 'paragraph' }, { standard: 'AU' }), []);
  assert.deepEqual(mechanicalFindings({ id: 'x', role: 'paragraph', text: 42 }, { standard: 'AU' }), []);
  assert.deepEqual(mechanicalFindings(null, { standard: 'AU' }), []);
});

test('equal numbers of each spelling are an evenly split site, not an agreeing one', () => {
  const tied = [...copy('organise', 3), ...copy('organize', 3)];
  assert.equal(detectStandard(tied, { host: 'x.example.au' }).reason, 'Australian English, from the .au domain, though the copy uses both spellings equally (3 Australian spellings against 3 American ones), which is not enough to change the standard');
  assert.match(detectStandard(tied, { host: 'x.com' }).reason, /uses both spellings equally/);
  assert.match(detectStandard([...copy('organise', 3), ...copy('organize', 2)], { host: 'x.example.au' }).reason, /^Australian English, from the \.au domain \(/);
});

test('a comma or a dangling word is still found when a closing quote or bracket follows it', () => {
  assert.equal(ofType(find('She wrote "we offer training and compliance,"'), 'Truncated sentence').length, 1);
  assert.equal(ofType(find('Our team (training, auditing and)'), 'Truncated sentence').length, 1);
});

// --- fix round 1: rules firing on ordinary correct copy ---

test('a short paragraph-role fragment may end on "with", "for", "to" or "of": it is a card label, not a sentence', () => {
  for (const text of ['Who We Work With', 'What We Stand For', 'Things to Look Forward To', 'The Best of', 'Who We Care For Most Of All']) {
    assert.deepEqual(ofType(find(text, { role: 'paragraph' }), 'Truncated sentence'), [], text);
  }
  for (const role of ['quote', 'caption', 'meta-description']) {
    assert.deepEqual(ofType(find('Who We Work With', { role }), 'Truncated sentence'), [], role);
  }
});

test('the weak last-words need eight words; the strong ones need none', () => {
  const seven = 'We provide support for accredited training of';
  const eight = 'We provide support for all accredited training of';
  assert.equal(seven.split(' ').length, 7);
  assert.equal(eight.split(' ').length, 8);
  assert.deepEqual(ofType(find(seven), 'Truncated sentence'), []);
  assert.equal(ofType(find(eight), 'Truncated sentence').length, 1);
  assert.equal(ofType(find('Safety and'), 'Truncated sentence').length, 1);
  assert.equal(ofType(find('Designed to support safe work practices and'), 'Truncated sentence').length, 1);
});

test('"Labor" is correct Australian copy: not flagged, and not American evidence', () => {
  assert.deepEqual(find('The Labor government and the Australian Labor Party met.', { standard: 'AU' }), []);
  const r = detectStandard(Array.from({ length: 6 }, (_, i) => seg('The Labor Party won.', 'paragraph', `l${i}`)), { host: 'shop.example.au' });
  assert.equal(r.usHits, 0);
  const flip = [...copy('organise', 4), ...Array.from({ length: 5 }, (_, i) => seg('Labor wins.', 'paragraph', `l${i}`))];
  assert.equal(detectStandard(flip, { host: 'example.com' }).standard, 'US', 'five uses of Labor must not flip a site to American');
  // The inflections that are not words in Australian English are still American.
  assert.deepEqual(find('They labored hard.', { standard: 'AU' }).map((f) => f.correct), ['laboured']);
});

test('a capitalised repeated name is a name, wherever it sits, segment-initial included', () => {
  const names = ['Sri Sri', 'Ram Ram', 'Bora Bora', 'Pago Pago', 'Jai Jai', 'Baden Baden'];
  for (const name of names) {
    for (const text of [name, `${name} Enterprises`, `Visit ${name} today.`, `We thank ${name}, and others.`, `Say "${name}" please.`, `It ends. ${name} Traders opens.`]) {
      for (const role of ['paragraph', 'h2', 'button']) {
        assert.deepEqual(ofType(find(text, { role }), 'Repeated word'), [], `${role}: ${text}`);
      }
    }
  }
});

test('a capitalised repeat of a function word is still a typo: "Our Our services", "The The quick brown"', () => {
  assert.equal(ofType(find('Our Our services'), 'Repeated word').length, 1);
  assert.equal(ofType(find('The The quick brown fox'), 'Repeated word').length, 1);
  assert.equal(ofType(find('This This page is new'), 'Repeated word').length, 1);
  assert.equal(ofType(find('We open. The The shop closes.'), 'Repeated word').length, 1);
  assert.equal(ofType(find('Visit YOUR YOUR shop'), 'Repeated word').length, 1);
  for (const w of REPEAT_TYPO_WORDS) {
    const cap = w[0].toUpperCase() + w.slice(1);
    assert.equal(ofType(find(`Hello ${cap} ${cap} there`), 'Repeated word').length, 1, cap);
  }
});

test('a lower-case repeat is never skipped, and a repeat with only one capital is not a name', () => {
  assert.equal(ofType(find('Visit the the shop'), 'Repeated word').length, 1);
  assert.equal(ofType(find('Visit ram ram today'), 'Repeated word').length, 1);
  assert.equal(ofType(find('Visit Sri sri Traders'), 'Repeated word').length, 1);
});

test('REPEAT_TYPO_WORDS is a plain list of lower-case words that anyone can add to', () => {
  assert.ok(Array.isArray(REPEAT_TYPO_WORDS));
  for (const w of REPEAT_TYPO_WORDS) assert.match(w, /^[a-z]+$/);
  assert.ok(['the', 'our', 'this', 'you', 'i'].every((w) => REPEAT_TYPO_WORDS.includes(w)));
  assert.ok(!REPEAT_TYPO_WORDS.includes('that'), '"That that" is allowed by REPEAT_OK, so the list must not claim it');
});

test('an entry added to REPEAT_TYPO_WORDS takes effect, even if it is typed with a capital', () => {
  for (const entry of ['zork', 'Zork']) {
    REPEAT_TYPO_WORDS.push(entry);
    try {
      assert.equal(ofType(find('Hello Zork Zork there'), 'Repeated word').length, 1, entry);
    } finally {
      REPEAT_TYPO_WORDS.pop();
    }
  }
  assert.deepEqual(ofType(find('Hello Zork Zork there'), 'Repeated word'), [], 'and it is gone again once removed');
});

test('"That That" is allowed in any case, as "that that" is', () => {
  assert.deepEqual(ofType(find('Hello That That there'), 'Repeated word'), []);
});

test('Devanagari and Gujarati words are not compared across their combining vowel signs', () => {
  for (const text of ['काम मा', 'नाम मात्र', 'काम मिला', 'નામ મા', 'કામ મળ્યું']) {
    assert.deepEqual(ofType(find(text), 'Repeated word'), [], text);
  }
});

test('a Devanagari word followed by a space and a mark is a spacing error like any other', () => {
  assert.deepEqual(ofType(find('यह मा , है'), 'Spacing').map((f) => f.wrong), ['मा ,']);
});

test('"analyzes" and "paralyzes" are American evidence and an error on an Australian site; "analyses" is neither', () => {
  assert.deepEqual(find('She analyzes it and it paralyzes them.', { standard: 'AU' }).map((f) => f.correct), ['analyses', 'paralyses']);
  assert.equal(detectStandard([seg('She analyzes it and paralyzes them.')], { host: 'x.example.au' }).usHits, 2);
  assert.deepEqual(find('Her analyses were clear, and the paralyses rare.', { standard: 'US' }), []);
  assert.equal(detectStandard([seg('Her analyses were clear.')], { host: 'x.com' }).auHits, 0);
  assert.deepEqual(find('She analyses it and is paralysed.', { standard: 'US' }).map((f) => f.correct), ['paralyzed']);
});

// --- fix round 3: text in another script is outside what two of these rules judge ---

test('idiomatic reduplication in Hindi and Gujarati is not a repeated word', () => {
  for (const text of ['धीरे धीरे', 'जल्दी जल्दी', 'ધીરે ધીરે', 'वह धीरे धीरे चलता है', 'તે ધીરે ધીરે ચાલે છે']) {
    assert.deepEqual(ofType(find(text), 'Repeated word'), [], text);
  }
});

test('a wholly Devanagari or Gujarati segment is not judged for repeats at all: the trade, pinned', () => {
  assert.deepEqual(ofType(find('काम काम'), 'Repeated word'), []);
  assert.deepEqual(ofType(find('કામ કામ'), 'Repeated word'), []);
});

test('a Hindi sentence ending in the danda is not a truncated sentence', () => {
  const hindi = 'हम अपने सभी ग्राहकों को उच्च गुणवत्ता वाली प्रशिक्षण सेवाएं प्रदान करते हैं और हमेशा उनके साथ खड़े रहते हैं।';
  assert.ok(hindi.split(' ').length >= 12);
  assert.deepEqual(ofType(find(hindi), 'Truncated sentence'), []);
  const noMark = hindi.replace('।', '');
  assert.deepEqual(ofType(find(noMark), 'Truncated sentence'), [], 'nor is an unfinished one: not ours to judge');
  assert.deepEqual(ofType(find('हमारी सेवाएं और'), 'Truncated sentence'), []);
});

test('a repeated Latin word in a mostly-Latin segment that contains a Hindi word still fires', () => {
  const text = 'Our training is धीरे and we offer the the best courses';
  assert.equal(ofType(find(text), 'Repeated word').length, 1);
  assert.equal(ofType(find('Welcome to our site काम and and more'), 'Repeated word').length, 1);
  assert.equal(ofType(find('Our team will work and काम and'), 'Truncated sentence').length, 1);
});

test('Spacing, spelling and the mojibake check still run on text in another script', () => {
  assert.equal(ofType(find('यह मा , है'), 'Spacing').length, 1);
  assert.equal(ofType(find('હું અહીં છું , organize'), 'Spacing').length, 1);
  assert.equal(find('काम और organize', { standard: 'AU' }).filter((f) => f.type === 'Spelling standard (AU/US)').length, 1);
  assert.equal(ofType(find('काम caf\u00c3\u00a9'), 'Garbled characters').length, 1);
});

test('the Latin share is 80%: either side of the line, counting letters and combining marks', () => {
  // Two Devanagari letters (KA, KHA), each a single code point with no vowel sign.
  const two = String.fromCodePoint(0x915, 0x916);
  // 8 Latin letters + 2 Devanagari letters = 80% Latin exactly: checked.
  assert.equal(ofType(find(`the the ab ${two}`), 'Repeated word').length, 1);
  // 7 Latin letters + 2 Devanagari letters = 77.8% Latin: left alone.
  assert.equal(ofType(find(`the the a ${two}`), 'Repeated word').length, 0);
  // KA + AA vowel sign + MA is two letters and one mark: three characters that count. 11 Latin
  // letters against them is 78.6% Latin; counting the two letters alone it would be 84.6%, and the
  // segment would wrongly be checked.
  const kaam = String.fromCodePoint(0x915, 0x93e, 0x92e);
  assert.equal(ofType(find(`the the the ab ${kaam}`), 'Repeated word').length, 0);
  // 12 Latin letters against the same three characters is exactly 80%: checked.
  assert.equal(ofType(find(`the the the the ${kaam}`), 'Repeated word').length, 1);
  assert.equal(ofType(find('12345 ,'), 'Truncated sentence').length, 1, 'a segment with no letters is not skipped');
});

test('a Hindi or Gujarati sentence that names an English company is not judged, short or long', () => {
  const long = 'हम Globex Coastal Charters Pty Ltd के साथ काम करते हैं और हमेशा उनके साथ खड़े रहते हैं।';
  const short = 'हम Globex Coastal Charters Pty Ltd के साथ';
  const gujarati = 'અમે Globex Coastal Charters Pty Ltd સાથે ધીરે ધીરે કામ કરીએ છીએ';
  for (const text of [long, short, gujarati, 'हम Globex Coastal Charters Pty Ltd के साथ हैं,']) {
    assert.deepEqual(ofType(find(text), 'Truncated sentence'), [], text);
    assert.deepEqual(ofType(find(text), 'Repeated word'), [], text);
  }
});

test('an English paragraph quoting one Hindi word is still checked', () => {
  const text = 'Our service in काम is the the best thing';
  const r = ofType(find(text), 'Repeated word');
  assert.equal(r.length, 1);
  assert.equal(r[0].wrong, 'the the');
});
