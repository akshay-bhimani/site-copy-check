import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROLES, extractSegments, foldRepeats } from '../src/extract.mjs';

// The three Globex fixtures are invented pages in the shape a WordPress theme and page builder
// emit (see fixtures/README.md), so the whole-page tests below are the ones that prove nesting
// is survived. Everything else is hand-written: the pathological cases (unclosed tags, mid-word
// markup, a link inside a sentence) are exactly the ones a healthy page does not give us.
const fixture = (name) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const home = fixture('globex-home.html');
const course = fixture('globex-courses.html');
const contact = fixture('globex-contact.html');

const URL1 = 'https://example.com/';
const run = (html, extra = {}) => extractSegments(html, { url: URL1, idPrefix: 'p1', ...extra });
const texts = (segments) => segments.map((s) => s.text);
const pairs = (segments) => segments.map((s) => [s.role, s.text]);
const page = (body) => `<html><head></head><body>${body}</body></html>`;

test('ROLES is the frozen list of the fifteen roles, spelled as findings.mjs maps them', () => {
  assert.deepEqual([...ROLES], [
    'title', 'meta-description', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button', 'link',
    'list-item', 'table-cell', 'quote', 'caption', 'paragraph',
  ]);
  assert.ok(Object.isFrozen(ROLES));
});

test('script, style, noscript, svg and comments contribute no text', () => {
  const html = page(`
    <script>var secret = "SCRIPTTEXT";</script>
    <style>.x { content: "STYLETEXT"; }</style>
    <noscript><p>NOSCRIPTTEXT enable javascript</p></noscript>
    <svg viewBox="0 0 1 1"><title>SVGTITLE</title><text>SVGTEXT</text></svg>
    <!-- COMMENTTEXT <p>commented out paragraph</p> -->
    <p>Visible copy.</p>`);
  assert.deepEqual(pairs(run(html)), [['paragraph', 'Visible copy.']]);
});

test('a script or comment that was never closed (a truncated page) swallows the rest, never leaks into text', () => {
  assert.deepEqual(texts(run('<p>Before</p><script>var a = "leaked words here";')), ['Before']);
  assert.deepEqual(texts(run('<p>Before</p><!-- never closed <p>leaked words here</p>')), ['Before']);
  // A tag cut off mid-attribute is not text either.
  assert.deepEqual(texts(run('<p>Before the cut <a href="https://exa')), ['Before the cut']);
});

test('the <title> and the meta description become segments with those roles', () => {
  const html = `<html><head><title>Globex Sailing | Courses &amp; Charters</title>
    <meta property="og:description" content="NOT THIS ONE" />
    <meta content="Build skills with Globex&#8217;s courses." name="description" /></head><body><h1>Hello there</h1></body></html>`;
  assert.deepEqual(pairs(run(html)), [
    ['title', 'Globex Sailing | Courses & Charters'],
    ['meta-description', 'Build skills with Globex’s courses.'],
    ['h1', 'Hello there'],
  ]);
});

test('an <svg><title> is not the page title, and the title text is not repeated as body text', () => {
  const html = '<html><head><title>Real Title</title></head><body><svg><title>Icon label</title></svg><p>Body</p></body></html>';
  assert.deepEqual(pairs(run(html)), [['title', 'Real Title'], ['paragraph', 'Body']]);
});

test('each heading level becomes a segment with its own role', () => {
  const html = page([1, 2, 3, 4, 5, 6].map((n) => `<h${n} class="x">Heading ${'abcdef'[n - 1]}</h${n}>`).join(''));
  assert.deepEqual(pairs(run(html)), [
    ['h1', 'Heading a'], ['h2', 'Heading b'], ['h3', 'Heading c'],
    ['h4', 'Heading d'], ['h5', 'Heading e'], ['h6', 'Heading f'],
  ]);
});

test('a <button> and an <a class="elementor-button"> are role button', () => {
  const html = page(`
    <button type="submit" class="go">Send now</button>
    <a class="elementor-button elementor-size-sm" href="/x"><span class="elementor-button-content-wrapper"><span class="elementor-button-text">Enrol Now</span></span></a>
    <input class="wpcf7-submit" type="submit" value="Send Message" />
    <a href="/plain">An ordinary link</a>`);
  assert.deepEqual(pairs(run(html)), [
    ['button', 'Send now'], ['button', 'Enrol Now'], ['button', 'Send Message'], ['link', 'An ordinary link'],
  ]);
});

test('a button sitting inside a sentence is its own segment, not part of the sentence', () => {
  const html = page('<p>Ready to start? <a class="elementor-button" href="/x">Book today</a> We will call you.</p>');
  assert.deepEqual(pairs(run(html)), [
    ['paragraph', 'Ready to start?'], ['button', 'Book today'], ['paragraph', 'We will call you.'],
  ]);
});

test('entities are decoded and whitespace is collapsed', () => {
  const html = page('<p>Tom&nbsp;&amp;&nbsp;Jerry&#8217;s\n\t  &quot;big&quot;   day &#x2014; &raquo; caf&eacute; &copy; 2026</p>');
  assert.deepEqual(texts(run(html)), ['Tom & Jerry’s "big" day — » café © 2026']);
});

test('an entity that is not a character is left as written, not turned into garbage', () => {
  assert.deepEqual(texts(run(page('<p>Odd &#xD800; and &#0; and &bogus; here</p>'))), ['Odd &#xD800; and &#0; and &bogus; here']);
});

test('an escaped entity is decoded once: the page shows &nbsp; literally, so does the segment', () => {
  assert.deepEqual(texts(run(page('<p>Type &amp;nbsp; for a space &amp;#8217; here</p>'))), ['Type &nbsp; for a space &#8217; here']);
});

test('invisible characters a browser ignores when searching are dropped, so a quote still matches', () => {
  assert.deepEqual(texts(run(page('<p>un&shy;believ&#8203;ab&#8288;le and &#173;raw&#x200B;&#x2060;</p>'))), ['unbelievable and raw']);
});

test('a nested <strong> inside a paragraph does not split the sentence', () => {
  const html = page('<p>We offer <strong>accredited</strong> training, <em>delivered</em> <span class="x">on <b>site</b></span>.</p>');
  assert.deepEqual(texts(run(html)), ['We offer accredited training, delivered on site.']);
});

test('inline markup in the middle of a word does not put a space in it', () => {
  // A space here would make the segment impossible to Ctrl+F on the live page.
  assert.deepEqual(texts(run(page('<p>un<strong>believ</strong>able and <span>H</span>ello</p>'))), ['unbelievable and Hello']);
});

test('a <br> inside a paragraph is whitespace, so the sentence is not cut in two', () => {
  assert.deepEqual(texts(run(page('<p>First line<br>second line<br/>third</p>'))), ['First line second line third']);
});

test('a segment with no letters is dropped', () => {
  const html = page('<p>•</p><p>2024</p><p>→</p><li>—</li><td>1,300+</td><p>Real words</p>');
  assert.deepEqual(texts(run(html)), ['Real words']);
});

test('ids are stable and ordered within a page', () => {
  const html = '<html><head><title>T</title></head><body><h1>One</h1><p>Two</p><p>•</p><p>Three</p></body></html>';
  const a = run(html);
  assert.deepEqual(a.map((s) => s.id), ['p1s1', 'p1s2', 'p1s3', 'p1s4']);
  assert.deepEqual(a.map((s) => s.order), [1, 2, 3, 4]);
  assert.deepEqual(texts(a), ['T', 'One', 'Two', 'Three']);
  assert.ok(a.every((s) => s.url === URL1));
  assert.deepEqual(run(html), a);
  assert.equal(run(html, { idPrefix: 'zz' })[0].id, 'zzs1');
});

test('empty and non-string input give no segments, never a throw', () => {
  for (const bad of ['', '   ', null, undefined, 42]) assert.deepEqual(run(bad), []);
});

// --- nesting: the whole problem ---------------------------------------------------

test('a <li> inside a <ul> inside a <div> is counted once', () => {
  const html = page('<div class="w"><div class="x"><ul><li>First item</li><li>Second item</li></ul></div></div>');
  assert.deepEqual(pairs(run(html)), [['list-item', 'First item'], ['list-item', 'Second item']]);
});

test('a list item that holds a nested list contributes its own text, and each child once', () => {
  const html = page('<ul><li>Parent<ul><li>Child one</li><li>Child two</li></ul> and tail</li></ul>');
  assert.deepEqual(pairs(run(html)), [
    ['list-item', 'Parent'], ['list-item', 'Child one'], ['list-item', 'Child two'], ['list-item', 'and tail'],
  ]);
});

test('an unclosed <p> and <li> (legal HTML) still give one segment each, in order', () => {
  assert.deepEqual(pairs(run(page('<p>One<p>Two<ul><li>A<li>B</ul>'))), [
    ['paragraph', 'One'], ['paragraph', 'Two'], ['list-item', 'A'], ['list-item', 'B'],
  ]);
});

test('text sitting straight in a <div> is a paragraph, and is not repeated by its ancestors', () => {
  const html = page('<div><div><div>Loose words</div></div></div>');
  assert.deepEqual(pairs(run(html)), [['paragraph', 'Loose words']]);
});

test('a link inside a sentence stays in the sentence', () => {
  const html = page('<p>Read our <a href="/privacy">privacy policy</a> before you enrol.</p>');
  assert.deepEqual(pairs(run(html)), [['paragraph', 'Read our privacy policy before you enrol.']]);
});

test('a list item that is only a link is a link, and a row of links is one segment each', () => {
  const html = page(`
    <ul><li><a href="/a">Courses</a></li></ul>
    <p><a href="/x">Privacy</a> | <a href="/y">Terms</a></p>`);
  assert.deepEqual(pairs(run(html)), [['link', 'Courses'], ['link', 'Privacy'], ['link', 'Terms']]);
});

test('a heading that is only a link keeps the heading role: it is a heading first', () => {
  assert.deepEqual(pairs(run(page('<h3><a href="/c">Dinghy Sailing</a></h3>'))), [['h3', 'Dinghy Sailing']]);
});

test('an anchor wrapped round a whole card gives the heading and the text separately', () => {
  const html = page('<a href="/c"><div><h3>Card title</h3><p>Card blurb here.</p></div></a>');
  // The blurb is text of a link, so it is graded as one; the heading keeps its own role.
  assert.deepEqual(pairs(run(html)), [['h3', 'Card title'], ['link', 'Card blurb here.']]);
});

test('text before a card link keeps its place in document order', () => {
  assert.deepEqual(texts(run(page('<div>Intro words <a href="/c"><div><h3>Card title</h3></div></a></div>'))), ['Intro words', 'Card title']);
});

test('table cells (td and th) are table-cell, and a paragraph inside one is too', () => {
  const html = page('<table><caption>Course list</caption><tr><th>Code</th><th>Course Name</th></tr><tr><td>GSS-201</td><td><p>Start Sailing Level 2</p></td></tr></table>');
  assert.deepEqual(pairs(run(html)), [
    ['caption', 'Course list'], ['table-cell', 'Code'], ['table-cell', 'Course Name'],
    ['table-cell', 'GSS-201'], ['table-cell', 'Start Sailing Level 2'],
  ]);
});

test('a paragraph inside a list item is a list-item, inside a blockquote is a quote', () => {
  const html = page('<ul><li><p>Item text</p></li></ul><blockquote><p>Said by someone.</p><cite>Someone</cite></blockquote>');
  assert.deepEqual(pairs(run(html)), [['list-item', 'Item text'], ['quote', 'Said by someone.'], ['quote', 'Someone']]);
});

test('figcaption and a wp-caption-text paragraph are captions', () => {
  const html = page('<figure><img src="a.jpg" alt="NOT TEXT"><figcaption>A caption.</figcaption></figure><p class="wp-caption-text">Another one.</p>');
  assert.deepEqual(pairs(run(html)), [['caption', 'A caption.'], ['caption', 'Another one.']]);
});

test('a paragraph after an unclosed heading does not inherit the heading role', () => {
  assert.deepEqual(pairs(run(page('<h2>Title<p>Body text here.</p>'))), [['h2', 'Title'], ['paragraph', 'Body text here.']]);
});

test('the Cloudflare "[email protected]" placeholder is not page copy, and it splits the text round it', () => {
  // The page shows an address between "Write to" and "today". "Write to today" exists
  // nowhere, so the two halves are two segments, each of which is on the page.
  const html = page('<ul><li><a class="__cf_email__" href="/cdn-cgi/l/email-protection">[email&#160;protected]</a></li></ul><p>Write to <a href="/cdn-cgi/l/email-protection">[email&#160;protected]</a> today</p>');
  assert.deepEqual(pairs(run(html)), [['paragraph', 'Write to'], ['paragraph', 'today']]);
  assert.deepEqual(pairs(run(page('<p>Email us at <span class="__cf_email__">[email&#160;protected]</span> for details</p>'))), [
    ['paragraph', 'Email us at'], ['paragraph', 'for details'],
  ]);
  assert.deepEqual(pairs(run(page('<p>Plain text [email protected] twice [email protected] ok</p>'))), [
    ['paragraph', 'Plain text'], ['paragraph', 'twice'], ['paragraph', 'ok'],
  ]);
});

// What comes AFTER an unclosed element is the assertion that matters: the tests above only
// look inside it. A wrong role here is body text graded as a heading, a list item or a cell.
test('body text after an unclosed <h2> is a paragraph, not a heading', () => {
  assert.deepEqual(pairs(run(page('<h2>Title<div>Loose words</div><div>More words</div><p>Then a paragraph</p>'))), [
    ['h2', 'Title'], ['paragraph', 'Loose words'], ['paragraph', 'More words'], ['paragraph', 'Then a paragraph'],
  ]);
  assert.deepEqual(pairs(run(page('<section><h2>Title<div>Loose words</div></section><div>Tail words</div>'))), [
    ['h2', 'Title'], ['paragraph', 'Loose words'], ['paragraph', 'Tail words'],
  ]);
});

test('text after a list whose <li> were never closed is not a list item', () => {
  assert.deepEqual(pairs(run(page('<ul><li>A<li>B</ul><p>After list</p><div>Tail</div>'))), [
    ['list-item', 'A'], ['list-item', 'B'], ['paragraph', 'After list'], ['paragraph', 'Tail'],
  ]);
  assert.deepEqual(pairs(run(page('<ol><li>A<li>B</ol>Loose after'))), [['list-item', 'A'], ['list-item', 'B'], ['paragraph', 'Loose after']]);
});

test('text after a table whose cells were never closed is not a table cell', () => {
  assert.deepEqual(pairs(run(page('<table><tr><td>A<td>B</table><p>Next</p><div>Tail</div>'))), [
    ['table-cell', 'A'], ['table-cell', 'B'], ['paragraph', 'Next'], ['paragraph', 'Tail'],
  ]);
  assert.deepEqual(pairs(run(page('<table><tbody><tr><th>H<tr><td>C</tbody></table><p>Next</p>'))), [
    ['table-cell', 'H'], ['table-cell', 'C'], ['paragraph', 'Next'],
  ]);
});

test('a closing </div> ends an unclosed <li> or <blockquote> inside it', () => {
  assert.deepEqual(pairs(run(page('<div><ul><li>Item</div><div>Next</div>'))), [['list-item', 'Item'], ['paragraph', 'Next']]);
  assert.deepEqual(pairs(run(page('<div><blockquote>Said</div><p>After</p>'))), [['quote', 'Said'], ['paragraph', 'After']]);
});

test('closing a nested list ends only the inner items: the outer item keeps its tail and its role', () => {
  assert.deepEqual(pairs(run(page('<ul><li>Outer<ul><li>Inner</ul>tail words</li></ul><p>After</p>'))), [
    ['list-item', 'Outer'], ['list-item', 'Inner'], ['list-item', 'tail words'], ['paragraph', 'After'],
  ]);
});

test('text in a div inside a list item or cell keeps that role', () => {
  assert.deepEqual(pairs(run(page('<ul><li><div class="t">Item text</div></li></ul><table><tr><td><div>Cell text</div></td></tr></table>'))), [
    ['list-item', 'Item text'], ['table-cell', 'Cell text'],
  ]);
});

// A wrapper div inside a button or link must not cost it its role: button is a critical role
// and half the calls to action on these sites are built this way.
test('a button or link whose label sits in a wrapper div keeps its role, inside and after', () => {
  assert.deepEqual(pairs(run(page('<a class="btn" href="/x"><div>Enquire Now</div></a><p>After the button</p>'))), [
    ['button', 'Enquire Now'], ['paragraph', 'After the button'],
  ]);
  assert.deepEqual(pairs(run(page('<button><div>Send it</div></button><div>After the button</div>'))), [
    ['button', 'Send it'], ['paragraph', 'After the button'],
  ]);
  assert.deepEqual(pairs(run(page('<a href="/x"><div>Card text</div></a><p>After the link</p>'))), [
    ['link', 'Card text'], ['paragraph', 'After the link'],
  ]);
  assert.deepEqual(pairs(run(page('<a class="elementor-button" href="/x"><span><div><p>Deep label</p></div></span></a><div>Tail</div>'))), [
    ['button', 'Deep label'], ['paragraph', 'Tail'],
  ]);
});

// An unclosed button or link ends where the next block begins, like an unclosed heading. The
// container-close path only ends it when something encloses it; these are the shapes with
// nothing round them, and the role of what comes AFTER is what leaked.
test('text after an unclosed <button> or <a> is not a button or a link', () => {
  assert.deepEqual(pairs(run(page('<button>Go<div>Loose</div><p>After</p>'))), [
    ['button', 'Go'], ['paragraph', 'Loose'], ['paragraph', 'After'],
  ]);
  assert.deepEqual(pairs(run(page('<a class="btn" href="/x">Go<div>Loose</div><p>After</p>'))), [
    ['button', 'Go'], ['paragraph', 'Loose'], ['paragraph', 'After'],
  ]);
  assert.deepEqual(pairs(run(page('<a href="/x">Go<div>Loose</div><p>After</p>'))), [
    ['link', 'Go'], ['paragraph', 'Loose'], ['paragraph', 'After'],
  ]);
});

test('an unclosed <button> inside a container ends at the container, and its own wrapper still works when closed', () => {
  assert.deepEqual(pairs(run(page('<div><button>Go<p>in</p></div><p>After</p>'))), [
    ['button', 'Go'], ['paragraph', 'in'], ['paragraph', 'After'],
  ]);
  // A later, well-formed button must not make this unclosed one look closed.
  assert.deepEqual(pairs(run(page('<button>Go<div>Loose</div><p>After</p><button>Two</button>'))), [
    ['button', 'Go'], ['paragraph', 'Loose'], ['paragraph', 'After'], ['button', 'Two'],
  ]);
  assert.deepEqual(pairs(run(page('<button><div>Send it</div></button><p>After</p>'))), [['button', 'Send it'], ['paragraph', 'After']]);
});

// A call to action is short. A segment over BUTTON_MAX_CHARS (60) is never a button, however
// the markup is classed: it falls back to link inside an anchor, paragraph otherwise.
test('a segment of more than 60 characters is never a button', () => {
  const blurb = 'This blurb describes the whole course in far more words than any call to action would use.';
  const html = page(`<a class="button-wrap" href="/c"><div><h3>Title</h3><p>Enquire Now</p><p>${blurb}</p><p>${blurb} Again.</p></div></a>`);
  assert.deepEqual(pairs(run(html)), [['h3', 'Title'], ['button', 'Enquire Now'], ['link', blurb], ['link', `${blurb} Again.`]]);
  assert.deepEqual(pairs(run(page(`<a class="btn" href="/x">${'a'.repeat(60)}</a><a class="btn" href="/x">${'a'.repeat(61)}</a>`))), [
    ['button', 'a'.repeat(60)], ['link', 'a'.repeat(61)],
  ]);
  assert.deepEqual(pairs(run(page(`<button>${blurb}</button><input type="submit" value="${blurb}">`))), [['paragraph', blurb], ['paragraph', blurb]]);
  assert.deepEqual(pairs(run(page(`<button><div><p>${blurb}</p></div></button><div>Tail</div>`))), [['paragraph', blurb], ['paragraph', 'Tail']]);
});

// Deliberately an under-grade: the nearer anchor frame wins, so this is a link, not a button.
test('an anchor inside a button wrapper is graded link, the safe direction', () => {
  assert.deepEqual(pairs(run(page('<button><a href="/x"><div>Label</div></a></button><p>After</p>'))), [['link', 'Label'], ['paragraph', 'After']]);
});

// A block container inside a heading ends the heading; see INHERITED in the source. The
// text after it must never be graded as a heading, and the cost is that a well-formed
// <h2><div>x</div></h2> is graded paragraph: under-graded, still on the sheet.
test('a block container inside a heading ends the heading: its text, and what follows, are paragraphs', () => {
  assert.deepEqual(pairs(run(page('<h2>Head <div>inner</div> tail</h2><p>After</p>'))), [
    ['h2', 'Head'], ['paragraph', 'inner'], ['h2', 'tail'], ['paragraph', 'After'],
  ]);
  assert.deepEqual(pairs(run(page('<h2><div>text</div></h2><div>After</div>'))), [['paragraph', 'text'], ['paragraph', 'After']]);
});

test('an empty <title> or an empty meta description is no segment, not a segment of ""', () => {
  assert.deepEqual(pairs(run('<html><head><title></title><meta name="description" content=""></head><body><p>Body</p></body></html>')), [['paragraph', 'Body']]);
  assert.deepEqual(pairs(run('<html><head><title>  </title><meta name="description" content="  2024 "></head><body></body></html>')), []);
});

test('entity names are case-sensitive, except the seven HTML defines in capitals', () => {
  assert.deepEqual(texts(run(page('<p>&Eacute;cole &eacute;cole A&AMP;B &LT;tag&GT; &QUOT;x&QUOT; &EACUTE; &Bogus; &constructor; &Amp; &aMP; &Lt; &Quot; &COPY; &REG; &TRADE; &Copy; &Trade;</p>'))), [
    'École école A&B <tag> "x" &EACUTE; &Bogus; &constructor; &Amp; &aMP; &Lt; &Quot; © ® ™ &Copy; &Trade;',
  ]);
});

test('a nested <svg>, or any nested non-copy element, does not leak what follows its first close tag', () => {
  assert.deepEqual(texts(run(page('<svg><svg></svg>LEAK</svg><p>Shown</p>'))), ['Shown']);
  assert.deepEqual(texts(run(page('<p>Before</p><svg><g><svg><text>A</text></svg>LEAK TWO</g></svg><p>After</p>'))), ['Before', 'After']);
  assert.deepEqual(texts(run(page('<object><object></object>LEAK</object><p>Shown</p>'))), ['Shown']);
  // A self-closing svg is complete, so it does not swallow the page.
  assert.deepEqual(texts(run(page('<svg class="i"/><p>Shown</p>'))), ['Shown']);
  // Cut off inside one: nothing after it is copy.
  assert.deepEqual(texts(run(page('<p>Shown</p><svg><svg></svg>LEAK'))), ['Shown']);
});

test('a link styled as a button by its class (btn, button, blue-btn) is a button; a menu link is not', () => {
  const html = page('<a class="blue-btn" href="/x">Enquire Now</a><a class="ast-button" href="/y">Get started</a><a class="menu-item" href="/z">Courses</a><a class="buttons-row" href="/w">Other links</a>');
  assert.deepEqual(pairs(run(html)), [['button', 'Enquire Now'], ['button', 'Get started'], ['link', 'Courses'], ['link', 'Other links']]);
});

test('alt text, placeholder and option labels are not page copy', () => {
  const html = page('<img alt="Alt words"><input type="text" placeholder="Placeholder words"><select><option>Option words</option></select><textarea>Textarea words</textarea><p>Shown</p>');
  assert.deepEqual(texts(run(html)), ['Shown']);
});

// --- whole pages -------------------------------------------------------------------

const seg = (html, url = URL1) => extractSegments(html, { url, idPrefix: 'x' });

test('whole page: the course table is read once per cell and the breadcrumb is one paragraph', () => {
  const s = seg(course);
  const cells = s.filter((x) => x.role === 'table-cell');
  assert.ok(cells.some((c) => c.text === 'Start Sailing: Level 2 Dinghy'));
  assert.equal(cells.filter((c) => c.text === 'GSS-201').length, 1);
  assert.equal(cells.filter((c) => c.text === 'Code').length, 1);
  assert.ok(s.some((x) => x.role === 'paragraph' && x.text === 'Home » Courses » Dinghy Sailing'));
  assert.deepEqual(s.filter((x) => x.role === 'h1').map((x) => x.text), ['Dinghy Sailing Courses']);
});

test('whole page: the meta description keeps its curly apostrophe and the title decodes &amp;', () => {
  assert.ok(seg(course).some((x) => x.role === 'meta-description' && x.text.includes('Globex’s accredited')));
  assert.equal(seg(home).find((x) => x.role === 'title').text, 'Globex Sailing School | Courses & Coastal Charters');
  assert.equal(seg(contact).find((x) => x.role === 'meta-description').text.startsWith('Get in touch with Globex'), true);
});

test('whole pages: no text is repeated through an ancestor, and no markup, code or entity leaks into a segment', () => {
  for (const [name, html] of [['home', home], ['course', course], ['contact', contact]]) {
    const s = seg(html);
    assert.ok(s.length > 20, `${name} yields text`);
    for (const x of s) {
      assert.ok(/\p{L}/u.test(x.text), `${name}: ${x.id} has a letter`);
      assert.equal(x.text, x.text.replace(/\s+/g, ' ').trim(), `${name}: ${x.id} is collapsed`);
      assert.ok(!/[<>]|&[a-z#0-9]+;|\bfunction\s*\(|\bvar \w+\s*=|\{[^}]*:[^}]*;[^}]*\}|gtm\.start|dataLayer/i.test(x.text), `${name}: ${x.id} looks like markup or code: ${x.text.slice(0, 80)}`);
      assert.ok(ROLES.includes(x.role), `${name}: ${x.id} role ${x.role}`);
    }
    // The same text may repeat (a repeated menu), but a longer segment must never be the
    // concatenation of shorter neighbours, which is what counting an ancestor produces.
    for (let i = 0; i + 1 < s.length; i += 1) {
      assert.ok(!s[i].text.includes(s[i + 1].text) || s[i].text === s[i + 1].text || s[i + 1].text.length < 4, `${name}: ${s[i].id} swallows ${s[i + 1].id}`);
    }
    assert.deepEqual(s.map((x) => x.order), s.map((_, i) => i + 1));
  }
});

test('whole pages: the segment count per role is pinned, so a change that counts text through an ancestor shows up', () => {
  const byRole = (html) => {
    const counts = {};
    for (const s of seg(html)) counts[s.role] = (counts[s.role] ?? 0) + 1;
    return counts;
  };
  assert.deepEqual(byRole(home), { title: 1, 'meta-description': 1, h1: 1, h2: 7, h3: 11, h5: 4, button: 6, link: 21, 'list-item': 5, paragraph: 28 });
  assert.deepEqual(byRole(course), { title: 1, 'meta-description': 1, h1: 1, h2: 7, h3: 6, h4: 2, h5: 4, button: 3, link: 21, 'list-item': 5, 'table-cell': 30, paragraph: 21 });
  assert.deepEqual(byRole(contact), { title: 1, 'meta-description': 1, h1: 1, h2: 1, h3: 3, h5: 4, button: 2, link: 21, paragraph: 15 });
  assert.equal(seg(home).length, 85);
  assert.equal(seg(course).length, 102);
  assert.equal(seg(contact).length, 49);
  // 28 <td> and 2 <th> in the source; one cell comes out per source cell. Counts, not
  // uniqueness: "Capsize recovery drill" really is in two source cells.
  assert.equal((course.match(/<t[dh][\s>]/gi) ?? []).length, 30);
  assert.equal(seg(course).filter((s) => s.text === 'Capsize recovery drill').length, 2);
});

test('whole pages: the sitewide header, navigation and footer are repeated across pages, so they fold', () => {
  const all = [['https://t/a', home], ['https://t/b', course], ['https://t/c', contact]].flatMap(([url, html]) => seg(html, url));
  const [a, b, c] = [home, course, contact].map((html) => new Set(texts(seg(html))));
  const common = new Set([...a].filter((t) => b.has(t) && c.has(t)));
  assert.ok(common.size >= 10, `expected shared chrome, got ${common.size}`);
  const folded = foldRepeats(all, { minPages: 3 });
  for (const t of common) assert.equal(folded.filter((x) => x.text === t).length, 1, t);
  assert.ok(folded.length < all.length);
});

test('whole page: the submit input of the contact form is a button', () => {
  const s = seg(contact);
  assert.ok(s.some((x) => x.role === 'button' && x.text === 'Send Message'));
});

// --- foldRepeats -------------------------------------------------------------------

const on = (url, text, n = 1, role = 'paragraph') => ({ id: `${url}s${n}`, url, role, order: n, text });
const sitePages = (n) => Array.from({ length: n }, (_, i) => `https://s/${i + 1}`);

test('foldRepeats keeps one row for a footer line that is on every page, with seenOnPages', () => {
  const urls = sitePages(6);
  const segments = urls.flatMap((u) => [on(u, `Unique to ${u}`, 1), on(u, 'All rights reserved by Globex.', 2)]);
  const out = foldRepeats(segments);
  const footer = out.filter((s) => s.text === 'All rights reserved by Globex.');
  assert.equal(footer.length, 1);
  assert.equal(footer[0].seenOnPages, 6);
  assert.equal(out.length, 7);
  assert.ok(out.filter((s) => s.text !== 'All rights reserved by Globex.').every((s) => s.seenOnPages === 1));
});

test('foldRepeats keeps both when the same words appear on only two pages', () => {
  const out = foldRepeats([on('https://s/1', 'Call us today.'), on('https://s/2', 'Call us today.')]);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((s) => s.seenOnPages), [1, 1]);
});

test('foldRepeats keeps the first occurrence url and id, in the place the first occurrence held', () => {
  const urls = sitePages(5);
  const segments = [on(urls[0], 'Only on the first page.', 1), ...urls.map((u) => on(u, 'Shared line here.', 2)), on(urls[4], 'Last words.', 3)];
  const out = foldRepeats(segments);
  assert.deepEqual(out.map((s) => s.text), ['Only on the first page.', 'Shared line here.', 'Last words.']);
  const shared = out[1];
  assert.equal(shared.url, urls[0]);
  assert.equal(shared.id, `${urls[0]}s2`);
  assert.equal(shared.seenOnPages, 5);
});

test('foldRepeats counts pages, not occurrences: one page repeating a line is not "site-wide"', () => {
  const urls = sitePages(2);
  const segments = [...Array.from({ length: 8 }, (_, i) => on(urls[0], 'Menu label', i + 1)), on(urls[1], 'Menu label', 1)];
  const out = foldRepeats(segments);
  assert.equal(out.length, 9);
  assert.ok(out.every((s) => s.seenOnPages === 1));
});

test('foldRepeats: a line repeated twice on each of five pages is folded to one, counted as five pages', () => {
  const segments = sitePages(5).flatMap((u) => [on(u, 'Menu label', 1), on(u, 'Menu label', 2)]);
  const out = foldRepeats(segments);
  assert.equal(out.length, 1);
  assert.equal(out[0].seenOnPages, 5);
});

test('foldRepeats: the threshold is an absolute page count, minPages, and defaults to five', () => {
  const four = sitePages(4).map((u) => on(u, 'Shared line here.'));
  assert.equal(foldRepeats(four).length, 4);
  assert.equal(foldRepeats(four, { minPages: 4 }).length, 1);
  assert.equal(foldRepeats(four, { minPages: 4 })[0].seenOnPages, 4);
  assert.equal(foldRepeats(sitePages(5).map((u) => on(u, 'Shared line here.'))).length, 1);
});

test('foldRepeats folds on the text alone, so a nav link and the same words in the footer are one', () => {
  const segments = sitePages(5).flatMap((u) => [on(u, 'Contact us', 1, 'link'), on(u, 'Contact us', 2, 'list-item')]);
  const out = foldRepeats(segments);
  assert.equal(out.length, 1);
  assert.equal(out[0].role, 'link');
});

test('foldRepeats does not fold text that differs only in case, and does not mutate its input', () => {
  const segments = sitePages(5).map((u, i) => on(u, i === 0 ? 'Enrol Now' : 'Enrol now'));
  const before = JSON.stringify(segments);
  assert.equal(foldRepeats(segments).length, 5);
  assert.equal(JSON.stringify(segments), before);
  assert.ok(!('seenOnPages' in segments[0]));
});

test('foldRepeats on nothing, and on a bad threshold', () => {
  assert.deepEqual(foldRepeats([]), []);
  assert.deepEqual(foldRepeats(undefined), []);
  assert.throws(() => foldRepeats([], { minPages: 0 }), TypeError);
  assert.throws(() => foldRepeats([], { minPages: 'five' }), TypeError);
});
