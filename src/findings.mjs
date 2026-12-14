// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Phase three of the site copy check, the gate between everything found and everything
// reported. Three jobs: keep out any finding that is not on the page, grade what is left by
// where on the page it sits, and put it in the order a developer will work through it.
//
// Anchoring is the rule this module exists for. A language model is asked to judge the same
// segments the rules read, and it invents quotes: it paraphrases, it changes a case, it
// straightens a curly apostrophe, it joins the end of one paragraph to the start of the next.
// The sheet's whole value is that a developer can Ctrl+F the wrong text on the live page and
// land on it, and one row they cannot find costs the trust in every other row. So a verdict is
// accepted only when its `wrong` is a character-for-character substring of the one segment it
// names. There is no normalising, no trimming, no case folding, no fuzzy match: every one of
// those turns "close to the page" into "on the page", and the cost of a wrong guess falls on the
// developer, while the cost of rejecting a real finding is one row the sheet does not have.
// A rejection is never silent: it is returned, with its reason and with what the model said (cut
// to a readable length), so the caller can count it and say so.
//
// Severity is where the text sits, not how bad the error looks (see severityOf). Order,
// dedupe and the row number are the last step, so one fix is one row and the sheet reads
// top-down by what matters.
//
// THE CONTRACT FOR WHOEVER RUNS THIS (the report command). anchorVerdicts is the one
// gate for everything that reaches the sheet, the rules' findings as much as the model's. A
// mechanical finding has exactly the shape of a verdict ({segmentId, wrong, correct, type, why}),
// so:
//
//   const { accepted, rejected, defaulted } = anchorVerdicts([...mechanical, ...modelVerdicts], byId);
//   const findings = buildFindings({ segments, mechanical: [], accepted });
//
// (Passing the two lists separately, each through the gate, is the same thing.) What comes out
// of the gate is safe to print. Report `rejected.length` and `defaulted` wherever the job says
// how far it got (meta, the Read Me): a rejected row is a finding the sheet does not have, and a
// defaulted one is a model that broke the schema, and neither may be silent. buildFindings
// re-checks every finding against the same rules and THROWS if one gets past: with the gate
// in front it cannot happen, so a throw means a caller skipped the gate. Do not catch it.
//
// Pure functions. Nothing here reads the clock, the network or the environment.

import { CELL_MAX } from './sheet.mjs';

// --- anchoring ------------------------------------------------------------------------

// The types a finding may carry: the six the rules produce (spellrules.mjs) and the five the
// judging prompt offers the model. Anything else becomes OTHER, on purpose, and is counted.
export const FINDING_TYPES = Object.freeze([
  'Repeated word', 'Spacing', 'Truncated sentence', 'Garbled characters', 'Unbalanced punctuation',
  'Spelling standard (AU/US)',
  'Spelling', 'Grammar', 'Punctuation', 'Wrong word',
]);
const KNOWN_TYPE = new Set(FINDING_TYPES);

// The longest `wrong`, `correct` or `why` that can be a row. Google Sheets keeps 50,000
// characters in a cell (CELL_MAX, imported from sheet.mjs so the two cannot drift apart), and
// sheet.mjs throws on a longer one as the last backstop, which would cost the client the whole
// report for one row. So the limit is enforced here, where it costs one row. One less than the
// cell, because sheet.mjs puts a one-character apostrophe in front of a cell that starts with
// = + - or @ and a cell at the limit would be over it. A `wrong` or `correct` over the limit is
// refused at the gate: a quote that long is not findable with Ctrl+F in any useful sense, which
// fails this module's governing property on its own terms, the same judgement as a quote that
// is not on the page. A `why` is a note, not the thing being located, so it is cut rather than
// refused: losing its tail costs nothing, and refusing the finding would lose a real error.
const FIELD_MAX = CELL_MAX - 1;
const OTHER = 'Other';

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isVerdictShape = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// What a rejection echoes of the model's own words is cut, because a rejection ends up in a
// report and possibly an email, and what a model sends back is not bounded.
const ECHO_MAX = 120;
const clip = (v, max = ECHO_MAX) => {
  const s = String(v);
  return s.length > max ? `${s.slice(0, max)}…` : s;
};
const echo = (v) => {
  if (typeof v === 'string') return clip(v, 2 * ECHO_MAX);
  return v !== null && typeof v === 'object' ? (Array.isArray(v) ? '[array]' : '[object]') : v;
};

// Invisible and whitespace characters, for ONE question only: do these two strings differ in
// anything a reader could see? A `correct` that is `wrong` plus a trailing space, a no-break
// space for a space, or a zero-width space is a row that prints "teh" -> "teh" on a client's
// sheet. The anchor itself never uses this: what the model quoted is compared byte for byte.
// The zero-width JOINER and NON-JOINER (U+200D, U+200C) are deliberately not in this set: in
// Devanagari, Gujarati and Persian they change how a word is written (a half-form conjunct, a
// separated letter), so a correction that differs only by one is a real correction.
const INVISIBLE = new RegExp(`[${String.fromCodePoint(0xad, 0x200b, 0x2060)}]`, 'g');
const fold = (s) => s.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();

// Why a verdict cannot go on the sheet, or null when it can. The order is the order a person
// would check it: who is it about, what does it say is wrong, what does it say to do, and only
// then whether the quote is on the page.
function refusal(v, segmentsById) {
  if (!isVerdictShape(v)) return 'Not a verdict: expected an object with segmentId, wrong, correct, type and why';
  const segment = segmentsById.get(v.segmentId);
  if (!segment) return `Unknown segment "${clip(v.segmentId, 60)}": the page has no such piece of text`;
  if (!isText(v.wrong)) return 'The "wrong" text is empty or missing';
  if (!isText(v.correct)) return 'The "correct" text is empty or missing';
  if (v.wrong.length > FIELD_MAX) return `The "wrong" text is ${v.wrong.length} characters long: a quote that long cannot be found with Ctrl+F in any useful sense, and a cell of the sheet keeps at most ${FIELD_MAX}`;
  if (v.correct.length > FIELD_MAX) return `The "correct" text is ${v.correct.length} characters long: a correction is a replacement for words, not a rewrite, and a cell of the sheet keeps at most ${FIELD_MAX}`;
  if (v.correct === v.wrong) return 'The "correct" text is identical to the "wrong" text, so there is nothing to change';
  if (fold(v.correct) === fold(v.wrong)) return 'The "correct" text differs from the "wrong" text only in whitespace, so there is nothing a reader could see change';
  const text = typeof segment.text === 'string' ? segment.text : '';
  if (text.includes(v.wrong)) return null;
  // Said separately because it is the commonest harmless-looking miss, and the one a person
  // reading the rejection list would otherwise assume was a bug here.
  const padded = v.wrong.trim() !== v.wrong && text.includes(v.wrong.trim());
  return `The "wrong" text is not on the page: it is not an exact substring of segment ${clip(v.segmentId, 60)}${padded ? ' (it differs only in surrounding whitespace)' : ''}`;
}

// The type and why a finding is built with. A type that is not on the list, or not a string,
// is OTHER; a missing, empty or whitespace-only `why` is empty; a `why` longer than a cell is
// cut (see FIELD_MAX). An empty `why` counts as defaulted at the gate, because the sheet must
// not understate how many of its rows carry no explanation. Same
// rule at the gate (where each is counted) and in buildFindings (where, after the gate, it
// changes nothing).
const typeOf = (f) => (KNOWN_TYPE.has(f.type) ? f.type : OTHER);
const whyOf = (f) => {
  if (!isText(f.why)) return '';
  if (f.why.length <= FIELD_MAX) return f.why;
  // Never end on half of a surrogate pair.
  let end = FIELD_MAX - 1;
  if (/[\ud800-\udbff]/.test(f.why[end - 1])) end -= 1;
  return `${f.why.slice(0, end)}…`;
};

// `verdicts` is what the model returned, and the rules' findings with it (see the contract at
// the top). `segmentsById` is a Map, never a plain object: an object inherits `constructor` and
// `toString`, so a model that names segment "constructor" would be told it exists. Both
// arguments are checked rather than defaulted, because an empty result from a mistaken call
// looks exactly like a clean page.
//
// An accepted verdict is returned as it came, unless its type or why had to be defaulted, in
// which case it is a copy with the default in place, and `defaulted` counts it. Rejected entries
// carry the model's own five fields, cut to a readable length, and a reason.
export function anchorVerdicts(verdicts, segmentsById) {
  if (!Array.isArray(verdicts)) throw new TypeError('verdicts must be an array');
  if (!(segmentsById instanceof Map)) throw new TypeError('segmentsById must be a Map');
  const accepted = [];
  const rejected = [];
  let defaulted = 0;
  for (const v of verdicts) {
    const reason = refusal(v, segmentsById);
    if (reason !== null) {
      rejected.push(isVerdictShape(v)
        ? { segmentId: echo(v.segmentId), wrong: echo(v.wrong), correct: echo(v.correct), type: echo(v.type), why: echo(v.why), reason }
        : { value: echo(v), reason });
    } else if (v.type === typeOf(v) && isText(v.why) && v.why === whyOf(v)) {
      accepted.push(v);
    } else {
      defaulted += 1;
      accepted.push({ ...v, type: typeOf(v), why: whyOf(v) });
    }
  }
  return { accepted, rejected, defaulted };
}

// --- severity and place ---------------------------------------------------------------

// Critical means the error is on a page that sells: what a visitor reads first, and what they
// click. It comes from the role, which comes from the markup, not from how the error looks, so
// a spacing slip in an h1 is critical. h3 to h6 are not: they are sub-structure, and on these
// sites mostly card and widget labels. `link` is deliberately absent. extract.mjs gives that
// role to every menu, footer and card whose whole content is one link, so grading it critical
// would put site furniture at the top of every sheet.
const CRITICAL_ROLES = new Set(['title', 'meta-description', 'h1', 'h2', 'button']);

// A price on the page: a currency sign ($ £ € ₹) or a code (AUD, USD, INR, GBP, EUR, Rs) straight
// before a digit ("$99", "A$99", "AUD 1,250", "£40", "₹500", "Rs. 1,200", "INR 5,000"). Any text
// that carries one is selling,
// whatever its role, so the paragraph that says "Call for $1,250 per seat" is critical. The
// rupee is in because a rupee price is exactly as much
// a page that sells as a dollar one. Case-sensitive on purpose: the codes are written as shown.
const PRICE = /(?:[$£€₹]|\b(?:AUD|USD|INR|GBP|EUR|Rs\.?))\s?\d/;

// The one type that grades minor. It is a consistency finding about a convention the writer may
// have chosen on purpose, so it sits below everything else wherever it is, a heading included.
// Every other type grades by role alone. The string is spellrules.mjs's `TYPE.spelling`, written
// out here because that table is not exported; a test runs real mechanical output through
// severityOf to catch the two drifting apart.
const SPELLING_STANDARD = 'Spelling standard (AU/US)';
//
// `text` is the whole segment the finding sits in, not the quoted words: the price does not
// have to be the error.
export function severityOf(role, type, text = '') {
  if (type === SPELLING_STANDARD) return 'minor';
  if (CRITICAL_ROLES.has(role)) return 'critical';
  if (typeof text === 'string' && PRICE.test(text)) return 'critical';
  return 'standard';
}

// The sheet's "Where on the Page" column. A Map, so a role named "constructor" is Unknown
// rather than a function.
const WHERE = new Map([
  ['title', 'Page title'],
  ['meta-description', 'Meta description'],
  ['h1', 'Main heading (H1)'],
  ['h2', 'Heading (H2)'], ['h3', 'Heading (H3)'], ['h4', 'Heading (H4)'], ['h5', 'Heading (H5)'], ['h6', 'Heading (H6)'],
  ['button', 'Button / CTA'],
  // Not "Link text". A card's blurb inside an anchor arrives as `link`, and a developer reading
  // "Link text" against two hundred characters of description would think the sheet was wrong.
  ['link', 'Text inside a link'],
  ['list-item', 'List item'],
  ['table-cell', 'Table cell'],
  ['quote', 'Quote'],
  ['caption', 'Caption'],
  ['paragraph', 'Body paragraph'],
]);

export const whereOf = (role) => WHERE.get(role) ?? 'Unknown';

// --- building the list ----------------------------------------------------------------

const RANK = { critical: 0, standard: 1, minor: 2 };

const compare = (a, b) => {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

// Everything found, as the rows of the sheet. `mechanical` and `accepted` are already trusted
// to name a segment (spellrules.mjs stamps `segmentId`; anchorVerdicts checked the model's), but this is
// the last gate before the sheet, so it looks once more rather than hope: a finding for a
// segment it was not given, quoting text that is not in it, or with no usable correction is
// something the gate (anchorVerdicts, which applies the same rules) would have rejected, so it is
// a caller that skipped the gate and is thrown: dropping it would be a silent loss and printing
// it would be an unfindable or empty row. The same goes for two segments sharing an id, which
// would let the later one silently take the earlier one's findings.
//
// Order: critical, standard, minor; inside a severity, the page order (pages in the order their
// first segment appears), then the segment's own order, then where the quote sits in the text,
// then rules before model. Rows are numbered last.
//
// Dedupe: the same `url`, `wrong` and `correct` is one fix, so one row. This is what collapses a
// desktop menu and a mobile menu that both render the same words, and the rules and the model
// both finding the same slip. The merged row takes the more severe reading (the rules' on a tie),
// the longer `why`, the larger page count, and the place of the first appearance.
export function buildFindings({ segments = [], mechanical = [], accepted = [] } = {}) {
  for (const [name, list] of [['segments', segments], ['mechanical', mechanical], ['accepted', accepted]]) {
    if (!Array.isArray(list)) throw new TypeError(`${name} must be an array`);
  }
  const byId = new Map();
  for (const s of segments) {
    if (byId.has(s.id)) throw new Error(`Two segments share the id "${clip(s.id, 60)}", so a finding could not say which one it means`);
    byId.set(s.id, s);
  }
  const pageRank = new Map();
  for (const s of segments) if (!pageRank.has(s.url)) pageRank.set(s.url, pageRank.size);

  const merged = new Map();
  [...mechanical, ...accepted].forEach((f, seq) => {
    const reason = refusal(f, byId);
    if (reason !== null) throw new Error(`A finding reached buildFindings without passing anchorVerdicts: ${reason} (wrong: "${clip(f?.wrong, 60)}")`);
    const segment = byId.get(f.segmentId);
    const text = typeof segment.text === 'string' ? segment.text : '';
    const type = typeOf(f);
    const row = {
      url: segment.url,
      type,
      where: whereOf(segment.role),
      wrong: f.wrong,
      correct: f.correct,
      why: whyOf(f),
      severity: severityOf(segment.role, type, text),
      seenOnPages: Number.isInteger(segment.seenOnPages) && segment.seenOnPages > 0 ? segment.seenOnPages : 1,
    };
    const at = [pageRank.get(segment.url), Number(segment.order) || 0, text.indexOf(f.wrong), seq];
    // Folded for the key only: "the" and "the " are one fix, and the row keeps its own text.
    const key = JSON.stringify([row.url, fold(row.wrong), fold(row.correct)]);
    const held = merged.get(key);
    if (!held) {
      merged.set(key, { row, at });
      return;
    }
    // The held row came first in the input, so it keeps a tie.
    const winner = RANK[row.severity] < RANK[held.row.severity] ? row : held.row;
    merged.set(key, {
      row: {
        ...winner,
        why: row.why.length > held.row.why.length ? row.why : held.row.why,
        seenOnPages: Math.max(row.seenOnPages, held.row.seenOnPages),
      },
      at: compare(at, held.at) < 0 ? at : held.at,
    });
  });

  return [...merged.values()]
    .sort((a, b) => RANK[a.row.severity] - RANK[b.row.severity] || compare(a.at, b.at))
    .map(({ row }, i) => ({ n: i + 1, ...row }));
}

// --- the summary ----------------------------------------------------------------------

// Counts by severity, type and page, and `coverage` exactly as given: a job that could not
// finish says how far it got, and this is where that sentence rides along with the numbers.
// The two tallies go through a Map and out through Object.fromEntries, so a type or a URL that
// is named "constructor" or "__proto__" is a count like any other, and the result is still a
// plain object. The commonest first, because that is how the report reads them.
function tally(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
}

export function summarise(findings, coverage) {
  if (!Array.isArray(findings)) throw new TypeError('findings must be an array');
  const of = (severity) => findings.filter((f) => f.severity === severity).length;
  return {
    total: findings.length,
    critical: of('critical'),
    standard: of('standard'),
    minor: of('minor'),
    byType: tally(findings.map((f) => f.type)),
    byPage: tally(findings.map((f) => f.url)),
    coverage,
  };
}
