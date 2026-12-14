// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Phase two of the site copy check: turn one page's HTML into located pieces of text.
// Public web only: it needs no WordPress or admin access to the site.
//
// Two things downstream depend on, and the two ways this module is built to fail safe.
//
// Location. Every segment carries a `role` (see ROLES). The sheet's "Where on the Page"
// column and the finding's severity both come from it: a typo in an h1 or a button is on a
// page that sells and is critical, the same typo in a paragraph is standard. So a role is
// only given when the markup says so, and the fallback for text that is not clearly
// anything is `paragraph`, the lowest-severity reading, never a heading or a button.
//
// Exactness. A later step throws away any finding whose quoted text is not an exact
// substring of a segment, because the sheet's whole value is that a developer can Ctrl+F
// the wrong words on the live page. So a segment is text a browser would show, in the order
// it shows it: entities decoded once, whitespace collapsed the way a browser collapses it,
// characters Ctrl+F ignores (soft hyphens, zero-width spaces) removed, and never a space
// invented inside a word. Every doubt about the markup resolves to LESS text (a segment is
// split, dropped, or not emitted), never to text the page does not carry.
//
// No HTML parser dependency, for the same reason as pages.mjs: this is ordinary
// WordPress theme and page-builder output, not arbitrary documents. A tag walk with a small stack is
// proportionate. The price is that a markup change produces fewer or smaller segments; it
// cannot produce a segment that was never on the page.
//
// The NAMED entity table is long on purpose, because an entity left undecoded (&raquo;,
// &eacute;) would reach the sheet as the literal text "&raquo;" and be reported as a typo.
// Tags are never replaced with a space: that would turn un<strong>believ</strong>able into
// "un believ able" and make the segment unfindable on the page. Here inline tags vanish and
// only block boundaries separate text.

export const ROLES = Object.freeze([
  'title', 'meta-description', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button', 'link',
  'list-item', 'table-cell', 'quote', 'caption', 'paragraph',
]);

// --- text helpers ---------------------------------------------------------------

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  // Beyond the basics: what WordPress themes and editors actually emit in copy.
  copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', bull: '•', middot: '·', rarr: '→', larr: '←',
  times: '×', deg: '°', euro: '€', pound: '£', cent: '¢', yen: '¥', sect: '§', para: '¶',
  ensp: ' ', emsp: ' ', thinsp: ' ', shy: '\u00ad',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', aacute: 'á', acirc: 'â', ccedil: 'ç',
  iacute: 'í', oacute: 'ó', ouml: 'ö', auml: 'ä', uuml: 'ü', ntilde: 'ñ', uacute: 'ú',
  Eacute: 'É', Egrave: 'È', Agrave: 'À', Aacute: 'Á', Ccedil: 'Ç', Iacute: 'Í', Oacute: 'Ó',
  Ouml: 'Ö', Auml: 'Ä', Uuml: 'Ü', Ntilde: 'Ñ', Uacute: 'Ú',
  // HTML5 also defines these seven in all capitals. Entity names are otherwise
  // case-sensitive (&Eacute; is É, &eacute; is é) and so are these: &Amp; and &Copy; are not
  // defined, a browser shows them as written, and so must the segment, or the quote fails
  // Ctrl+F.
  AMP: '&', LT: '<', GT: '>', QUOT: '"', COPY: '©', REG: '®', TRADE: '™',
};
// Own properties only: &constructor; must not resolve through Object.prototype.
const entityOf = (name) => (Object.hasOwn(NAMED, name) ? NAMED[name] : undefined);

// One pass, so "&amp;nbsp;" becomes the literal text "&nbsp;", which is what the page shows.
function decodeEntities(text) {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return entityOf(name) ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    // A lone surrogate is not a character; leave the entity visible rather than emit garbage.
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

// Soft hyphen, zero-width space, word joiner: invisible, and ignored by the browser's find,
// so a quote typed from the page would never contain them.
// Built from code points, not typed as characters: written out they are invisible in review
// and in a diff, and an editor that normalises them would turn this class into a silent
// no-op. U+00AD soft hyphen, U+200B zero-width space, U+2060 word joiner.
const INVISIBLE = new RegExp(`[${String.fromCodePoint(0xad, 0x200b, 0x2060)}]`, 'g');
const collapse = (text) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
const HAS_LETTER = /\p{L}/u;
// Cloudflare swaps every email address in the HTML for this placeholder and restores it
// with JavaScript. The page shows an address; the HTML says "protected", which a spell check
// would flag on every page of a site that has an email in its footer. It is not deleted:
// "Email us at [email protected] for details" shows an address between those words, and
// "Email us at for details" is a sentence that exists nowhere. It is a boundary, so the
// words on either side become two segments, each of which is on the page.
const CLOUDFLARE_EMAIL = /\[email\s+protected\]/i;

// --- what to read, and what to leave ---------------------------------------------

// Elements whose content is never page copy. Each ends at its close tag or, if the page
// was cut off, at the end of the document: a truncated script must not leak as text.
// RAW ones hold text, not markup, so the first close tag ends them.
const RAW_NOT_COPY = ['script', 'style', 'noscript', 'iframe', 'textarea'];
const RAW_NOT_COPY_RE = new RegExp(`<(${RAW_NOT_COPY.join('|')})\\b(?:"[^"]*"|'[^']*'|[^'">])*>[\\s\\S]*?(?:</\\1\\s*>|$)`, 'gi');
// NESTED ones can contain themselves (an <svg> inside an <svg>), so the first close tag is
// not necessarily the end: a lazy match would stop early and leak what follows as text.
const NESTED_NOT_COPY = ['svg', 'template', 'object', 'canvas', 'video', 'audio', 'select', 'datalist'];

function stripNested(html, tag) {
  const tags = new RegExp(`<(/?)${tag}\\b(?:"[^"]*"|'[^']*'|[^'">])*>`, 'gi');
  let out = '';
  let kept = 0;
  let start = 0;
  let depth = 0;
  for (const m of html.matchAll(tags)) {
    if (!m[1]) {
      if (m[0].endsWith('/>')) continue;
      if (depth === 0) start = m.index;
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) {
        out += `${html.slice(kept, start)} `;
        kept = m.index + m[0].length;
      }
    }
  }
  // Never closed: the page was cut off inside it, and everything after it is inside it.
  return depth > 0 ? `${out}${html.slice(kept, start)} ` : out + html.slice(kept);
}

const stripNotCopy = (html) => NESTED_NOT_COPY.reduce(stripNested, html.replace(RAW_NOT_COPY_RE, ' '));

// Tags that sit inside a line of text and never break it. Anything not named here or below
// is treated as a boundary, so an unknown block-level tag splits text (safe) instead of
// gluing two blocks into one run of words (which no page contains).
const INLINE = new Set([
  'span', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'big', 'sup', 'sub', 'mark', 'abbr', 'acronym',
  'font', 'cite', 'code', 'kbd', 'samp', 'var', 'time', 'bdi', 'bdo', 'q', 'del', 'ins', 'strike', 'tt',
  'dfn', 'data', 'wbr', 'img', 'picture', 'source',
]);

// Block containers. Each gets a frame of its own, only so its close tag has something to
// pop to: HTML lets <li>, <td>, <th>, <p> go unclosed, and the close tag of the list, table
// or div around them is where they end. Without a frame for the container, </ul> or </div>
// would leave the orphaned <li> or <h2> standing and everything after it would inherit its
// role, grading ordinary body text as a list item or a critical heading.
const CONTAINERS = new Set([
  'div', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'form', 'fieldset', 'figure', 'details',
  'ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr',
]);

const HEADING = /^h[1-6]$/;
const ROLE_OF_TAG = {
  h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6',
  li: 'list-item', td: 'table-cell', th: 'table-cell', blockquote: 'quote', figcaption: 'caption', caption: 'caption',
};
// A <p>, a container or loose text inside one of these is that thing, not a plain paragraph.
// WordPress wraps every blockquote line in <p>, Elementor wraps list text in divs, and a
// button or card link whose label sits in a wrapper div is how most CTAs here are built: a
// button must stay a button (a critical role) however its label is wrapped.
//
// Headings are deliberately NOT here, and that is a ruling, not an oversight. A block
// container inside a heading ends the heading. <h2>Title<div>Loose</div> with no </h2> looks
// exactly like a well-formed <h2>Title<div>Loose</div></h2> until the document ends, the two
// cannot be told apart from the markup, and on these sites headings carry inline markup, not
// block containers, so the common case is the unclosed one. The cost is that a truly
// well-formed <h2><div>text</div></h2> is graded paragraph. That under-grades rather than
// over-grades, and under-grading is the safe direction: the finding still reaches the sheet,
// and a critical typo shown as standard still gets fixed, while body text shown as critical
// floods the top of the sheet and buries the real ones.
//
// A button is a short thing, so what inherits button is bounded: see BUTTON_MAX_CHARS.
const INHERITED = new Set(['list-item', 'table-cell', 'quote', 'caption', 'button', 'link']);

// Anchors that are calls to action. Elementor's button widget is an <a>, and what makes it
// a button is its class; so is a hand-styled one (class "blue-btn"). Matching the word
// as a class segment (btn, button) rather than a fixed list catches the themes' own names.
// The cost of a miss is a button graded as a link; the cost of a false hit is a link graded
// as a button, and a link the designer styled as a button is one.
// A call to action is short: "Enquire Now", "Book a course", "Download the brochure". A card
// blurb is not. The class heuristic above and the inheritance below can hand button to a lot
// of text (a wrapper called "button-wrap" round a whole card), and button is a critical role,
// so a segment longer than this is never a button, whatever its markup says. It falls back
// to the role it would otherwise have had: link inside an anchor, paragraph otherwise. This
// is a property of what buttons are, not a patch for one markup shape. Over-grading floods
// the top of the sheet with ordinary copy and buries the real criticals; under-grading only
// sorts a finding lower, and it is still in the sheet.
const BUTTON_MAX_CHARS = 60;

const BUTTON_CLASS = /(?:^|[-_])(?:btn|button)(?:$|[-_])/;

const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTR = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

function attrsOf(raw) {
  const attrs = {};
  for (const m of raw.matchAll(ATTR)) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

const classesOf = (attrs) => String(attrs.class ?? '').toLowerCase().split(/\s+/).filter(Boolean);
const isButtonAnchor = (attrs) => classesOf(attrs).some((c) => BUTTON_CLASS.test(c)) || String(attrs.role ?? '').toLowerCase() === 'button';

// Page-level text that lives in <head>: the title and the meta description. The title is
// found after <svg> is removed, because an <svg><title> is an icon label, not the page's.
function headSegments(html) {
  const found = [];
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  if (title) found.push({ at: title.index, role: 'title', text: collapse(decodeEntities(title[1])) });
  for (const m of html.matchAll(/<meta\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    const attrs = attrsOf(m[1]);
    if (String(attrs.name ?? '').toLowerCase() === 'description') {
      found.push({ at: m.index, role: 'meta-description', text: collapse(attrs.content ?? '') });
      break;
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

// --- the walk -------------------------------------------------------------------

// Text goes into the innermost open frame. A frame is an element that owns text: a heading,
// list item, paragraph, anchor, button, or the page itself. Every boundary tag (opening or
// closing) flushes the innermost frame first, so a <li> that holds a nested <ul> yields its
// own words, then each child once, then its own tail, in document order, and nothing is
// counted through an ancestor. Text on either side of a nested block is therefore never
// joined into one segment, because that joined text is not on the page.
export function extractSegments(html, { url, idPrefix = '' } = {}) {
  const source = typeof html === 'string' ? html : '';
  const cleaned = source
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<![^>]*>|<\?[^>]*>/g, ' ');
  const stripped = stripNotCopy(cleaned);
  const body = stripped.replace(/<title\b[^>]*>[\s\S]*?(?:<\/title\s*>|$)/gi, ' ');

  // Everything goes through here, the head's too: a segment with no letters is dropped, so
  // an empty <title> or content="" is no segment rather than a segment of "".
  const raw = [];
  const emit = (role, text, fallback = 'paragraph') => {
    const clean = collapse(text);
    if (HAS_LETTER.test(clean)) raw.push({ role: role === 'button' && clean.length > BUTTON_MAX_CHARS ? fallback : role, text: clean });
  };
  for (const { role, text } of headSegments(stripped)) emit(role, text);

  const root = { tag: null, role: 'paragraph', strong: false, anchor: false, broken: false, parts: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const push = (frame) => stack.push({
    strong: false, anchor: false, broken: false, unclosed: false, parts: [],
    inLink: frame.tag === 'a' || stack.some((f) => f.tag === 'a'),
    ...frame,
  });
  // Nested case, left alone on purpose: <button><a href><div>Label</div></a></button> finds
  // the nearer anchor frame first and is graded link, not button. That is an under-grade,
  // the safe direction, and no worse than before containers inherited at all. Do not
  // "fix" it into an over-grade.
  const inherited = () => {
    for (let i = stack.length - 1; i >= 0; i -= 1) if ((stack[i].strong || stack[i].anchor) && INHERITED.has(stack[i].role)) return stack[i].role;
    return 'paragraph';
  };

  // A frame's words become one segment, unless the frame is nothing but links (a menu item,
  // a row of footer links): then each link is its own segment, because "Privacy | Terms" is
  // two things on the page and a spell check of the pair is meaningless. A heading that is
  // a single link stays a heading: it is a heading first.
  function flush(frame) {
    const parts = frame.parts;
    frame.parts = [];
    if (!parts.length) return;
    const own = parts.filter((p) => !p.link).map((p) => p.text).join('');
    const links = parts.filter((p) => p.link);
    if (HAS_LETTER.test(own) || !links.length) {
      emit(frame.role, parts.map((p) => p.text).join(''), frame.inLink ? 'link' : 'paragraph');
    } else {
      for (const l of links) emit(links.length === 1 && HEADING.test(frame.role) ? frame.role : 'link', l.text);
    }
  }

  // An anchor with nothing block-level inside is part of the line it sits in, so a link in
  // a sentence never splits the sentence.
  function merge(parent, anchor) {
    const text = anchor.parts.map((p) => p.text).join('');
    anchor.parts = [];
    if (text) parent.parts.push({ text, link: HAS_LETTER.test(text) });
  }

  function popTo(index) {
    while (stack.length > index) {
      const frame = stack.pop();
      if (frame.anchor && !frame.broken) merge(top(), frame);
      else flush(frame);
    }
  }

  // Anything block-level is about to open or close. If we are inside an anchor, it is a
  // wrapper round block content (an Elementor card): the text before it goes out as its own
  // link, and what sits before the anchor in its parent goes out first, to keep order.
  function boundary() {
    const frame = top();
    if (frame.anchor && !frame.broken) {
      frame.broken = true;
      flush(stack[stack.length - 2]);
    }
    flush(frame);
  }

  const text = (piece) => {
    // Every complete tag has been consumed, so a '<' that still starts a tag name here is a
    // tag cut off by the end of the page. Drop it and what follows in this run.
    const cut = piece.search(/<[a-zA-Z/!?]/);
    const kept = cut < 0 ? piece : piece.slice(0, cut);
    if (!kept) return;
    decodeEntities(kept).split(new RegExp(CLOUDFLARE_EMAIL.source, 'gi')).forEach((words, i) => {
      if (i > 0) boundary();
      if (words) top().parts.push({ text: words, link: false });
    });
  };

  const open = (name, attrsRaw, unclosed) => {
    if (INLINE.has(name)) return;
    if (name === 'br') {
      top().parts.push({ text: ' ', link: false });
      return;
    }
    // A button or link that is never closed ends where the next block begins, the same ruling
    // as an unclosed heading. Left standing it would hand its role to every container and
    // paragraph after it, to the end of the page, and button is a critical role.
    if (top().unclosed) popTo(stack.length - 1);
    const attrs = attrsOf(attrsRaw);
    if (name === 'a') {
      // Anchors do not nest: a second one means the first was never closed.
      if (top().anchor && !top().broken) popTo(stack.length - 1);
      if (isButtonAnchor(attrs)) {
        boundary();
        push({ tag: 'a', role: 'button', strong: true, unclosed });
      } else {
        push({ tag: 'a', role: 'link', anchor: true, unclosed });
      }
    } else if (name === 'button') {
      boundary();
      push({ tag: 'button', role: 'button', strong: true, unclosed });
    } else if (name === 'input') {
      boundary();
      if (['submit', 'button'].includes(String(attrs.type ?? '').toLowerCase())) emit('button', attrs.value ?? '');
    } else if (ROLE_OF_TAG[name]) {
      boundary();
      push({ tag: name, role: ROLE_OF_TAG[name], strong: true });
    } else if (name === 'p') {
      boundary();
      const caption = classesOf(attrs).includes('wp-caption-text');
      push({ tag: 'p', role: caption ? 'caption' : inherited(), strong: caption });
    } else if (CONTAINERS.has(name)) {
      boundary();
      push({ tag: name, role: inherited() });
    } else {
      boundary();
    }
  };

  const close = (name) => {
    if (INLINE.has(name) || name === 'br') return;
    if (name === 'a' || name === 'p' || name === 'button' || ROLE_OF_TAG[name] || CONTAINERS.has(name)) {
      const index = stack.findLastIndex((f) => f.tag === name);
      if (index > 0) {
        popTo(index);
        return;
      }
    }
    boundary();
  };

  // Anchors and buttons do not nest, so whether one is closed can be read ahead: the next
  // tag of the same name must be its close tag. This is what tells an unclosed <button> from
  // a well-formed <button><div>label</div></button>, which look the same until the end.
  const matches = [...body.matchAll(TAG)];
  const unclosedAt = new Set();
  for (const name of ['a', 'button']) {
    const same = matches.filter((m) => m[2].toLowerCase() === name);
    same.forEach((m, i) => {
      if (!m[1] && !(same[i + 1] && same[i + 1][1])) unclosedAt.add(m.index);
    });
  }

  let last = 0;
  for (const m of matches) {
    text(body.slice(last, m.index));
    last = m.index + m[0].length;
    const name = m[2].toLowerCase();
    if (m[1]) close(name);
    else open(name, m[3], unclosedAt.has(m.index));
  }
  text(body.slice(last));
  popTo(1);
  flush(root);

  return raw.map((s, i) => ({ id: `${idPrefix}s${i + 1}`, url, role: s.role, order: i + 1, text: s.text }));
}

// --- site-wide repeats ----------------------------------------------------------

// The header, navigation and footer are on every page, so without this a typo in the footer
// is the same finding fifty times. A text carried by `minPages` or more distinct pages is
// kept once, as its first occurrence, with the number of pages that carried it. The rule is
// an absolute page count, not a share of the site: a five-page site and a fifty-page site
// both put the footer on every page, and "two pages out of three" is just a sentence the
// writer reused. Below the threshold every occurrence is kept: the same words on two pages
// are two places a developer has to fix. Matching is on the exact text, case included: "Enrol
// Now" and "Enrol now" are different strings and a fold must not pick which one is the typo.
export function foldRepeats(segments, { minPages = 5 } = {}) {
  if (!Number.isInteger(minPages) || minPages < 1) throw new TypeError('minPages must be a whole number of 1 or more');
  const list = Array.isArray(segments) ? segments : [];
  const pagesOf = new Map();
  for (const s of list) {
    if (!pagesOf.has(s.text)) pagesOf.set(s.text, new Set());
    pagesOf.get(s.text).add(s.url);
  }
  const folded = new Set();
  const out = [];
  for (const s of list) {
    const pages = pagesOf.get(s.text).size;
    if (pages < minPages) {
      out.push({ ...s, seenOnPages: 1 });
    } else if (!folded.has(s.text)) {
      folded.add(s.text);
      out.push({ ...s, seenOnPages: pages });
    }
  }
  return out;
}
