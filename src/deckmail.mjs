// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Phase five of the site copy check: the email that goes with the sheet. It is a note to a
// client, and its job is to make them open the sheet and act on it: say plainly what was found
// and how far the check looked, show the few most serious items in full so the client can see the
// kind of thing this is without opening anything, and explain the one column that makes the
// sheet safe to trust, the Dismiss column, because brand names, product names and personal
// names will be flagged and none of them is an error.
//
// WHO IS WRITING, AND WHAT THEY MAY NOT SAY. The person who runs this check reports. They have
// no access to a client's site and do not do the implementation, so the email says: this is
// what we found, this is what needs correcting, this needs your confirmation, and stops. It never
// says that they will edit, update, fix, back up or clear anything, and it never names who will
// make the corrections. It never asks for a login, a password, a credential or access of any
// kind (an emailed request for one is forbidden by the design). The tests run those rules over every shape of email
// this file can produce, scanning the module's own sentences: what it writes, not the page copy
// it quotes (a client with a members' area has a page called Log In, and quoting it is not asking
// anyone for one). A new sentence of the module's own cannot break them unseen.
//
// HONESTY ABOUT COVERAGE. If any page could not be read, the email says so in its own words and
// names the pages, and ties the headline count to the pages that were read. If none could be
// read, it is a different email altogether and does not call the site clean. A client must never
// be left believing a site was fully checked when it was not. It agrees with the Read Me tab of
// the sheet (sheet.mjs) on every fact they share and is built from the same `meta`, which is
// checked by the Read Me's own rules: an email cannot be made from a run the Read Me would
// refuse to describe.
//
// Text that comes from the client's site (the quotes, the reason a page failed) is untrusted and
// unbounded. It is shown in quotes, on one line, and cut to a readable length around the place
// where the wrong text and the correction differ, so the error itself is never the part that is
// cut. The sheet holds the exact text.
//
// Pure functions. Nothing here sends anything, and nothing reads the clock, the network or the
// environment: `now` is passed in. This module returns text, and nothing in this build sends it.

import { readMeCsv } from './sheet.mjs';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.trim() !== '';
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SEVERITIES = ['critical', 'standard', 'minor'];
const RANK = { critical: 0, standard: 1, minor: 2 };
const STANDARD_NAME = { AU: 'Australian English', US: 'American English' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const SHEET_PLACEHOLDER = '[sheet link]';
const FAILED_SHOWN = 10;
const REASON_MAX = 80;
const WHY_MAX = 240;
const QUOTE_MAX = 260;
const QUOTE_LEAD = 60;
const STALE_DAYS = 7;

const oneLine = (s) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim();
const dateOf = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

// A cut never ends on half of a surrogate pair.
function safeEnd(s, end) {
  return end > 0 && end < s.length && /[\ud800-\udbff]/.test(s[end - 1]) ? end - 1 : end;
}
function safeStart(s, start) {
  return start > 0 && start < s.length && /[\udc00-\udfff]/.test(s[start]) ? start + 1 : start;
}

function clip(s, max) {
  const t = oneLine(s);
  return t.length > max ? `${t.slice(0, safeEnd(t, max - 1))}…` : t;
}

// The wrong text and its correction, each on one line and, when long, cut to the same window
// around the first place they differ: a page's paragraph can be a thousand characters, and the
// error is a word or two of it. Short text is shown whole, and so is the whole of the difference
// unless it is itself longer than a window.
function quotePair(wrongRaw, correctRaw) {
  const wrong = oneLine(wrongRaw);
  const correct = oneLine(correctRaw);
  if (wrong.length <= QUOTE_MAX && correct.length <= QUOTE_MAX) return [wrong, correct];
  let p = 0;
  while (p < wrong.length && p < correct.length && wrong[p] === correct[p]) p += 1;
  let s = 0;
  while (s < wrong.length - p && s < correct.length - p && wrong[wrong.length - 1 - s] === correct[correct.length - 1 - s]) s += 1;
  const start = Math.max(0, p - QUOTE_LEAD);
  const cut = (str) => {
    const from = safeStart(str, start);
    const to = safeEnd(str, Math.min(str.length, str.length - s + QUOTE_LEAD, from + QUOTE_MAX));
    return `${from > 0 ? '…' : ''}${str.slice(from, to)}${to < str.length ? '…' : ''}`;
  };
  return [cut(wrong), cut(correct)];
}

// A first word that is an honorific ("Dr.", "Mr", the Indian "Shri", "Smt") or a role ("Info
// Team", "Accounts") is not a name, and "Hello Dr.," is worse than "Hello,". The Indian
// honorifics are here because "Hello Shri," would be the first line of a client's email.
const NOT_A_NAME = /^(?:.*\.|mr|mrs|ms|miss|mx|dr|prof|sir|shri|sri|shree|smt|sh|kum|thiru|janab|info|admin|team|accounts|office|support|sales|hello|enquiries|marketing|reception|contact|customer|webmaster)$/i;

// "Name <addr>" gives a first name; a bare address, or a name written "Surname, First" that
// cannot be read with confidence, gives none and the greeting is a plain "Hello,".
function recipient(to) {
  if (to === undefined || to === null) return { address: null, first: null };
  if (typeof to !== 'string') throw new TypeError('The recipient must be text: a name and an address, or an address');
  if (to.trim() === '') return { address: null, first: null };
  if (/[\r\n]/.test(to) || !to.includes('@')) throw new TypeError('The recipient must be one address on one line, with no line break in it');
  const named = /^\s*"?([^"<>,@]+?)"?\s*<[^<>\s]+@[^<>\s]+>\s*$/.exec(to);
  const token = named ? named[1].trim().split(/\s+/)[0] : null;
  return { address: to.trim(), first: token !== null && !NOT_A_NAME.test(token) ? token : null };
}

function link(sheetUrl) {
  if (sheetUrl === undefined || sheetUrl === null) return SHEET_PLACEHOLDER;
  if (typeof sheetUrl !== 'string') throw new TypeError('sheetUrl must be a web address, or absent');
  if (sheetUrl.trim() === '') return SHEET_PLACEHOLDER;
  if (!/^https?:\/\/\S+$/.test(sheetUrl)) throw new TypeError('sheetUrl must be one web address beginning http:// or https://, with no spaces');
  return sheetUrl;
}

function problemWith(f) {
  if (!isObject(f)) return 'it is not an object';
  if (!text(f.url)) return 'it has no page URL';
  if (!text(f.wrong) || !text(f.correct)) return 'it has no wrong text or no correction';
  if (typeof f.where !== 'string') return 'it has no place on the page';
  if (!SEVERITIES.includes(f.severity)) return `its severity "${String(f.severity)}" is not critical, standard or minor`;
  return null;
}

// Everything the email needs, checked, so that a mistake in the caller is a loud error here and
// not a client's email that says less, or something different, from the sheet.
function checked({ host, findings, summary, meta, now }) {
  if (!text(host)) throw new TypeError('host must be the site, as text');
  if (/[\r\n]/.test(host)) throw new TypeError('host must be on one line: it goes into the Subject');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError('now must be a valid Date: nothing here reads the clock');
  if (!Array.isArray(findings)) throw new TypeError('findings must be an array');
  findings.forEach((f, i) => {
    const problem = problemWith(f);
    if (problem !== null) throw new TypeError(`Finding ${i + 1} cannot be shown in the email: ${problem}`);
  });
  // The Read Me's own checks: a meta it would refuse is a run it could not describe either.
  // The cost, accepted on purpose: the Read Me is the validator, so a change to its wording or
  // its rules moves the error messages this function throws, and its tests are not independent
  // of that module's.
  readMeCsv(meta);
  if (meta.host !== host) throw new TypeError(`host "${host}" is not meta.host "${meta.host}"`);
  const tally = (s) => findings.filter((f) => f.severity === s).length;
  const counts = { total: findings.length, critical: tally('critical'), standard: tally('standard'), minor: tally('minor') };
  const same = (s) => isObject(s) && Object.entries(counts).every(([k, v]) => s[k] === v)
    && isObject(s.byPage) && Object.keys(s.byPage).length === new Set(findings.map((f) => f.url)).size;
  if (!same(summary) || !same(meta.summary)) throw new Error('The summary and the findings are not the same list: their counts or pages disagree');
  const runAt = meta.runAt instanceof Date ? meta.runAt : new Date(meta.runAt);
  return { counts, pages: Object.keys(summary.byPage).length, runAt };
}

// The three or four most serious, in the order the sheet lists them. Four when there are four or
// more critical ones, otherwise three, and never more than there are.
function mostSerious(findings, critical) {
  const ordered = findings
    .map((f, i) => [f, i])
    .sort((a, b) => RANK[a[0].severity] - RANK[b[0].severity] || (a[0].n ?? 0) - (b[0].n ?? 0) || a[1] - b[1])
    .map(([f]) => f);
  return ordered.slice(0, Math.min(4, Math.max(3, critical)));
}

function itemLines(f, i) {
  const [wrong, correct] = quotePair(f.wrong, f.correct);
  const lines = [`${i + 1}. ${oneLine(f.url)}`, `   ${oneLine(f.where)}`, `   Now: "${wrong}"`, `   Use: "${correct}"`];
  if (text(f.why)) lines.push(`   Why: ${clip(f.why, WHY_MAX)}`);
  if (Number.isInteger(f.seenOnPages) && f.seenOnPages > 1) lines.push(`   The same text appears on ${f.seenOnPages} pages.`);
  return lines.join('\n');
}

function severitySentence(counts) {
  const { total, critical, standard, minor } = counts;
  const present = [['critical', critical], ['standard', standard], ['minor', minor]].filter(([, n]) => n > 0);
  if (total === 1) return `It is ${present[0][0]}.`;
  if (present.length === 1) return `${total === 2 ? 'Both are' : `All ${total} are`} ${present[0][0]}.`;
  const parts = present.map(([name, n]) => `${n} ${n === 1 ? 'is' : 'are'} ${name}`);
  return `Of these, ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.`;
}

function severityMeanings(counts, standard) {
  const lines = [`Spelling was checked as ${STANDARD_NAME[standard]}.`];
  if (counts.critical > 0) lines.push('Critical means the mistake is in text that sells: a page title, a meta description, a main heading or sub-heading, a button, or any text that carries a price.');
  if (counts.standard > 0) lines.push('Standard means it is anywhere else on the page.');
  if (counts.minor > 0) lines.push('Minor means a word spelt correctly in the other English standard, which may be a deliberate choice.');
  return lines.join('\n');
}

// What the email says about how far the check looked. Failed pages are named once each, as the
// Read Me names them, with the server's reason cut to a short line.
function coverageBlock(meta, runAt, now) {
  const { asked, read, failed } = meta.coverage;
  const named = new Map();
  for (const f of failed) if (!named.has(f.url)) named.set(f.url, text(f.reason) ? clip(f.reason, REASON_MAX) : 'no reason recorded');
  const missing = asked - read;
  const lines = [];
  if (asked === 0) {
    // Said once, by the caller: there is nothing to add to "No pages were asked for".
  } else if (read === 0) {
    if (named.size > 0) lines.push(asked === 1 ? 'The page that was tried:' : 'The pages that were tried:');
  } else if (read === asked) {
    lines.push(asked === 1 ? 'The page was read and checked.' : asked === 2 ? 'Both pages were read and checked.' : `All ${asked} pages were read and checked.`);
  } else {
    // asked is at least 2 here, so "pages" is right, and missing may be 1.
    const gap = missing === 1 ? 'The other page could not be read, so this check says nothing about it' : `The other ${missing} could not be read, so this check says nothing about them`;
    lines.push(`${read} of the ${asked} pages ${read === 1 ? 'was' : 'were'} read and checked. ${gap}, in either direction${named.size > 0 ? ':' : '.'}`);
  }
  if (asked > 0) {
    const shown = [...named].slice(0, FAILED_SHOWN);
    for (const [url, reason] of shown) lines.push(`  ${oneLine(url)} (${reason})`);
    const rest = named.size - shown.length;
    if (rest > 0) lines.push(`  and ${rest} more ${rest === 1 ? 'is' : 'are'} named in the Read Me tab of the sheet.`);
    const unaccounted = missing - named.size;
    if (unaccounted > 0) {
      const more = named.size > 0 ? 'more ' : '';
      lines.push(`${unaccounted} ${more}${unaccounted === 1 ? 'page was' : 'pages were'} not read, and ${unaccounted === 1 ? 'is' : 'are'} not named in the record of the run.`);
    }
  }
  if (meta.source === 'crawl') {
    lines.push("The pages were found by following links from the homepage, because the site's sitemap was missing or could not be trusted. A page that no other page links to is not reached this way, so it may have been missed.");
  }
  for (const note of meta.notes ?? []) lines.push(clip(note, 300));
  if (now.getTime() - runAt.getTime() > STALE_DAYS * 86_400_000) {
    lines.push(`This check was run on ${dateOf(runAt)}. The site may have changed since.`);
  }
  return lines.join('\n');
}

// The sign-off is the sender's own name, so it is not written here. It comes from the caller
// (the `report` command reads it from copycheck.config.json). With none given, the draft ends in
// a visible placeholder, like the [sheet link], so an unsigned draft cannot pass for a finished one.
export const DEFAULT_SIGN_OFF = 'Kind regards,\n[your name]';

function signature(signOff) {
  if (signOff === undefined || signOff === null) return DEFAULT_SIGN_OFF;
  if (typeof signOff !== 'string' || signOff.trim() === '') throw new TypeError('signOff must be text: the lines that end the email');
  return signOff.replace(/\r\n?/g, '\n').trim();
}
const NOTHING_CHANGED = 'Nothing on your site has been changed. The sheet only reports what is on the pages today.';

// `findings` and `summary` are the buildFindings and summarise results; `meta` is what readMeCsv
// takes. `to` is "Name <address>" or an address, and may be absent (the draft then has no
// recipient yet, and a plain greeting). `sheetUrl` may be absent, and the body then carries a
// visible [sheet link] so that a missing link cannot be mistaken for a finished email. `signOff`
// is the closing lines with the sender's name, and may be absent too. Returns
// {to, subject, body}: text, which nothing here sends.
export function draftEmail({ to, host, findings, summary, meta, sheetUrl, signOff, now } = {}) {
  const { counts, pages, runAt } = checked({ host, findings, summary, meta, now });
  const { address, first } = recipient(to);
  const sheet = link(sheetUrl);
  const SIGN_OFF = signature(signOff);
  const { asked, read } = meta.coverage;
  const { total, critical } = counts;
  const coverage = coverageBlock(meta, runAt, now);
  const hello = first ? `Hello ${first},` : 'Hello,';

  // Nothing could be read: not a clean result, and the email must not be able to read as one.
  if (read === 0) {
    const body = [
      hello,
      asked === 0
        ? `No pages were asked for, so nothing on ${host} has been checked.`
        : `We tried to check the written copy on ${host}, but no page could be read, so nothing has been checked.`,
      'This is not a clean result. It means no page was examined, so the check says nothing about the copy on the site, in either direction.',
      ...(coverage === '' ? [] : [coverage]),
      `The sheet is here, for the record:\n\n${sheet}\n\nIts Findings tab is empty because nothing was checked, not because the site is clean. Its Read Me tab says what happened.`,
      `${NOTHING_CHANGED} The check needs to be run again before anything can be said about the copy on the site.`,
      SIGN_OFF,
    ].join('\n\n');
    return { to: address, subject: `Copy check — ${host} — no pages could be read`, body };
  }

  const partial = read < asked;
  // The subject is the part some clients read and nothing else, so it must not read as a clean
  // site when pages were never looked at: it carries the coverage whenever a page was not read.
  const subject = `Copy check — ${host} — ${plural(total, 'item')} (${critical} critical)${partial ? `, ${read} of ${asked} pages read` : ''}`;

  if (total === 0) {
    const body = [
      hello,
      `We have checked the written copy on ${host} for spelling, grammar, spacing and punctuation, and found nothing to correct on the ${plural(read, 'page')}${partial ? ' that could be read' : ''}. The sheet is here, for the record:\n\n${sheet}\n\nIts Read Me tab says which pages were read and how.`,
      coverage,
      'There is nothing for you to confirm or dismiss. This covers the spelling, grammar, spacing and punctuation of the written copy on those pages, and nothing else.',
      NOTHING_CHANGED,
      SIGN_OFF,
    ].join('\n\n');
    return { to: address, subject, body };
  }

  const shown = mostSerious(findings, critical);
  const lead = shown.length < total
    ? `The ${shown.length} most serious, so you can see the kind of thing this is:`
    : (total === 1 ? 'It is this one:' : 'They are:');
  const headline = `We found ${plural(total, 'item')} to correct, ${partial ? (read === 1 ? 'on the 1 page that could be read' : `on ${pages} of the ${read} pages that could be read`) : `across ${plural(pages, 'page')}`}. ${severitySentence(counts)}`;
  const body = [
    hello,
    `We have checked the written copy on ${host} for spelling, grammar, spacing and punctuation. The full list is in this Google Sheet:\n\n${sheet}`,
    headline,
    severityMeanings(counts, meta.standard),
    `${lead}\n\n${shown.map(itemLines).join('\n\n')}`,
    `How far the check looked\n${coverage}\nThe Read Me tab of the sheet has the full record of how the check was run, including any suggestions that were discarded because they could not be matched exactly to text on the page.`,
    'What needs your confirmation\nPlease open the sheet and read down the Findings tab. Each row is one item: the page it is on, the text exactly as it stands today, and the one correction to use. A few rows cannot carry a ready-made replacement: an unclosed bracket or quotation mark, and a character lost to an encoding fault. Those rows say what to check in the Why column, so please read it before using the correction. Please reply to tell us which of the corrections you agree with.',
    'Some rows will not be errors. Brand names, product names, personal names and place names are often flagged as misspelt, and none of them is an error. If a row is not an error, write anything in the Dismiss (not an error) column on that row and leave it there. That column is the place to push back: a dismissed row is not a correction.',
    NOTHING_CHANGED,
    SIGN_OFF,
  ].join('\n\n');
  return { to: address, subject, body };
}
