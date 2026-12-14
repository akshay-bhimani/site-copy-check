// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Phase three of the site copy check, the half that needs no model: the errors plain code
// finds better than a language model does, because they are rules, not judgements. A doubled
// word, a space before a comma, a sentence that stops mid-clause, mojibake, an unclosed
// bracket, and above all which spelling standard the site uses and where it breaks its own
// convention. Reliable, identical on every run, and free.
//
// Consistency is a counting problem, not a judgement problem. A model asked "is organise
// wrong?" has to guess the site's convention; code that has counted 34 Australian spellings
// against 2 American ones knows. That is why the standard is decided here, once per site, and
// handed to the model as a fact it must not argue with.
//
// Two properties the next steps depend on, and the way each is kept.
//
// Exactness. A later step discards any finding whose `wrong` is not an exact substring of its
// segment's text, because the sheet's value is that a developer can Ctrl+F the wrong words on
// the live page. Every rule here therefore finds its match in a copy of the text that is
// MASKED (URLs, email addresses and domains overwritten character for character
// with a filler), and quotes the ORIGINAL text at the same offsets. The mask can hide a match;
// it can never move one, so it cannot make a quote that is not on the page.
//
// Precision. A rule that fires 200 times on a clean page is worse than no rule: each firing
// costs the client's developer a look, and they stop reading at row three. So each rule is
// written against the real copy it will meet, and where a rule cannot be made precise it is
// narrowed (see the notes on each) rather than shipped noisy. Every finding carries a
// `correct` that differs from `wrong`, because a finding without one is thrown away downstream;
// where the code cannot know the true fix it proposes the smallest mechanical one and says so
// in `why`.

const TYPE = Object.freeze({
  repeat: 'Repeated word',
  spacing: 'Spacing',
  truncated: 'Truncated sentence',
  garbled: 'Garbled characters',
  unbalanced: 'Unbalanced punctuation',
  spelling: 'Spelling standard (AU/US)',
});

// --- the Australian / American table ------------------------------------------------------

// Plain data: to teach it a word, add a line
// to the end of this list, `{ au: 'cosy', us: 'cozy' }`, and nothing else. Lower case, one word
// per side, every inflection as its own line (the matcher is whole-word, so `organise` does not
// find `organised`).
//
// `homograph: true` marks a pair whose AMERICAN form is also an ordinary Australian word, used
// in another sense: Australians write "a program", "a practice", "to license", "a story", "a
// check", "to tire", "to curb", "a meter", "a dialog box". The Australian form is still
// evidence of Australian copy and still wrong on an American site; the American form is neither
// evidence of American copy nor an error on an Australian one. Without this flag the standard
// check files "programs" on the pages of an Australian training provider that sells "programs" as an
// error, and counts it as an American spelling. "Labor" is the same: the Australian Labor Party.
// `auHomograph: true` is the mirror image, for an Australian form that is also an American word
// ("analyses", the plural of "analysis"): neither evidence of Australian copy nor an error on an
// American site.
//
// What does NOT belong here: a word spelled the same in both standards (advise, revise,
// exercise, central, enrolled, cancellation), and a word Australians spell either way (theatre,
// speciality, acknowledgement, ageing). Listing one files correct copy as an error.
const pairs = (au, us, endings, extra = {}) => endings.map((e) => ({ au: au + e, us: us + e, ...extra }));

// -ise/-ize: the stem is the word up to the -is-/-iz-, so `organis` + `ation` is organisation.
// Not every ending is a word for every stem (there is no "emphasiser"); the extras are harmless
// because they never occur in text, and a US-side extra is checked against real words in the
// test ("central" and "advise" must not appear on either side).
const ISE = ['e', 'es', 'ed', 'ing', 'ation', 'ations', 'er', 'ers', 'able'];
const ISE_STEMS = [
  'organ', 'recogn', 'real', 'special', 'custom', 'minim', 'maxim', 'optim', 'util', 'summar', 'priorit',
  'final', 'author', 'standard', 'categor', 'central', 'character', 'emphas', 'energ', 'harmon', 'initial',
  'legal', 'local', 'mobil', 'modern', 'normal', 'person', 'public', 'rational', 'revolution', 'stabil',
  'sanit', 'synchron', 'visual', 'apolog', 'capital', 'critic', 'digit', 'familiar', 'general', 'hospital',
  'memor', 'monet', 'material', 'neutral', 'patron', 'penal', 'social', 'subsid', 'sympath', 'theor',
  'trivial', 'victim', 'equal', 'global', 'formal', 'random', 'item', 'jeopard', 'colon', 'computer',
  'fertil', 'immun', 'industrial', 'international', 'liberal', 'magnet', 'militar', 'national', 'plagiar',
  'polar', 'popular', 'pressur', 'privat', 'revital', 'scrutin', 'sensit', 'steril', 'stigmat', 'symbol',
  'terror', 'urban', 'vandal', 'vapor', 'verbal',
];

export const AU_US_PAIRS = [
  // -ise/-ize and -isation/-ization
  ...ISE_STEMS.flatMap((s) => pairs(`${s}is`, `${s}iz`, ISE)),
  // analyse/analyze and paralyse/paralyze (-yse/-yze). "analyses" and "paralyses" are also the
  // plurals of "analysis" and "paralysis" in American English, so those two Australian forms are
  // marked `auHomograph`: not evidence of Australian copy, not an error on an American site.
  // The American verb forms ("analyzes", "paralyzes") are ordinary evidence.
  ...pairs('analys', 'analyz', ['e', 'ed', 'ing', 'er', 'ers']),
  { au: 'analyses', us: 'analyzes', auHomograph: true },
  ...pairs('paralys', 'paralyz', ['e', 'ed', 'ing']),
  { au: 'paralyses', us: 'paralyzes', auHomograph: true },
  { au: 'unauthorised', us: 'unauthorized' },
  { au: 'uncategorised', us: 'uncategorized' },
  { au: 'unrecognised', us: 'unrecognized' },
  { au: 'unorganised', us: 'unorganized' },
  { au: 'unrealised', us: 'unrealized' },
  { au: 'unoptimised', us: 'unoptimized' },

  // -our/-or
  ...pairs('colour', 'color', ['', 's', 'ed', 'ing', 'ful', 'less']),
  ...pairs('favour', 'favor', ['', 's', 'ed', 'ing', 'able', 'ably', 'ite', 'ites']),
  ...pairs('honour', 'honor', ['', 's', 'ed', 'ing', 'able', 'ably']),
  ...pairs('behaviour', 'behavior', ['', 's', 'al', 'ally']),
  // "Labor" is the Australian Labor Party and the Labor government: correct in Australian copy.
  ...pairs('labour', 'labor', ['', 's'], { homograph: true }),
  ...pairs('labour', 'labor', ['ed', 'ing', 'er', 'ers']),
  ...pairs('neighbour', 'neighbor', ['', 's', 'ed', 'ing', 'hood', 'hoods', 'ly']),
  ...pairs('flavour', 'flavor', ['', 's', 'ed', 'ing', 'some']),
  ...pairs('humour', 'humor', ['', 's', 'ed', 'ing', 'less']),
  ...pairs('rumour', 'rumor', ['', 's', 'ed']),
  ...pairs('harbour', 'harbor', ['', 's', 'ed', 'ing']),
  ...pairs('endeavour', 'endeavor', ['', 's', 'ed', 'ing']),
  ...pairs('savour', 'savor', ['', 's', 'ed', 'ing', 'y']),
  ...pairs('clamour', 'clamor', ['', 's', 'ed', 'ing']),
  ...pairs('armour', 'armor', ['', 's', 'ed']),
  ...pairs('mould', 'mold', ['', 's', 'ed', 'ing']),
  ...['vapour', 'odour', 'parlour', 'rigour', 'vigour', 'splendour', 'tumour', 'valour', 'candour', 'fervour', 'saviour', 'demeanour']
    .map((au) => ({ au, us: au.replace(/our$/, 'or') })),
  { au: 'vapours', us: 'vapors' }, { au: 'odours', us: 'odors' }, { au: 'tumours', us: 'tumors' },

  // -re/-er
  ...[['centre', 'center'], ['centres', 'centers'], ['centred', 'centered'], ['centring', 'centering'], ['epicentre', 'epicenter']]
    .map(([au, us]) => ({ au, us })),
  ...pairs('fibre', 'fiber', ['', 's']),
  { au: 'fibreglass', us: 'fiberglass' },
  ...pairs('litre', 'liter', ['', 's']),
  ...pairs('millilitre', 'milliliter', ['', 's']),
  ...pairs('kilolitre', 'kiloliter', ['', 's']),
  ...pairs('kilometre', 'kilometer', ['', 's']),
  ...pairs('centimetre', 'centimeter', ['', 's']),
  ...pairs('millimetre', 'millimeter', ['', 's']),
  ...pairs('metre', 'meter', ['', 's'], { homograph: true }),
  ...pairs('calibre', 'caliber', ['', 's']),
  ...pairs('lustre', 'luster', ['']),
  ...pairs('sombre', 'somber', ['']),
  ...pairs('meagre', 'meager', ['']),
  ...pairs('spectre', 'specter', ['', 's']),
  ...[['manoeuvre', 'maneuver'], ['manoeuvres', 'maneuvers'], ['manoeuvred', 'maneuvered'], ['manoeuvring', 'maneuvering']]
    .map(([au, us]) => ({ au, us })),

  // -ce/-se
  ...pairs('defence', 'defense', ['', 's', 'less']),
  ...pairs('offence', 'offense', ['', 's']),
  ...pairs('pretence', 'pretense', ['']),
  { au: 'licence', us: 'license', homograph: true },
  { au: 'licences', us: 'licenses', homograph: true },
  { au: 'practise', us: 'practice', homograph: true },
  { au: 'practises', us: 'practices', homograph: true },
  { au: 'practised', us: 'practiced' },
  { au: 'practising', us: 'practicing' },

  // -lling/-ling and -lled/-led: a final -l doubled in Australian English before a suffix
  ...[['travelling', 'traveling'], ['travelled', 'traveled'], ['traveller', 'traveler'], ['travellers', 'travelers'],
    ['cancelled', 'canceled'], ['cancelling', 'canceling'], ['labelled', 'labeled'], ['labelling', 'labeling'],
    ['modelled', 'modeled'], ['modelling', 'modeling'], ['levelled', 'leveled'], ['levelling', 'leveling'],
    ['fuelled', 'fueled'], ['fuelling', 'fueling'], ['signalled', 'signaled'], ['signalling', 'signaling'],
    ['channelled', 'channeled'], ['channelling', 'channeling'], ['tunnelled', 'tunneled'], ['tunnelling', 'tunneling'],
    ['counsellor', 'counselor'], ['counsellors', 'counselors'], ['counselling', 'counseling'], ['counselled', 'counseled'],
    ['totalled', 'totaled'], ['totalling', 'totaling'], ['equalled', 'equaled'], ['equalling', 'equaling'],
    ['trialled', 'trialed'], ['trialling', 'trialing'], ['dialled', 'dialed'], ['dialling', 'dialing'],
    ['panelled', 'paneled'], ['panelling', 'paneling'], ['stencilled', 'stenciled'], ['marvellous', 'marvelous'],
    ['jewellery', 'jewelry'], ['jeweller', 'jeweler'], ['woollen', 'woolen']]
    .map(([au, us]) => ({ au, us })),
  // A single -l in Australian English, doubled in American
  ...[['enrol', 'enroll'], ['enrols', 'enrolls'], ['enrolment', 'enrollment'], ['enrolments', 'enrollments'],
    ['fulfil', 'fulfill'], ['fulfils', 'fulfills'], ['fulfilment', 'fulfillment'],
    ['skilful', 'skillful'], ['skilfully', 'skillfully'], ['wilful', 'willful'], ['wilfully', 'willfully'],
    ['instil', 'instill'], ['instils', 'instills'], ['distil', 'distill'], ['instalment', 'installment'],
    ['instalments', 'installments']]
    .map(([au, us]) => ({ au, us })),

  // -logue/-log
  ...pairs('catalogue', 'catalog', ['', 's', 'd']),
  { au: 'cataloguing', us: 'cataloging' },
  ...pairs('dialogue', 'dialog', ['', 's'], { homograph: true }),
  ...pairs('monologue', 'monolog', ['', 's']),

  // One-offs
  { au: 'aluminium', us: 'aluminum' },
  { au: 'programme', us: 'program', homograph: true },
  { au: 'programmes', us: 'programs', homograph: true },
  { au: 'cheque', us: 'check', homograph: true },
  { au: 'cheques', us: 'checks', homograph: true },
  { au: 'tyre', us: 'tire', homograph: true },
  { au: 'tyres', us: 'tires', homograph: true },
  { au: 'kerb', us: 'curb', homograph: true },
  { au: 'kerbs', us: 'curbs', homograph: true },
  { au: 'grey', us: 'gray', homograph: true },
  { au: 'greys', us: 'grays', homograph: true },
  { au: 'greyish', us: 'grayish' },
  { au: 'judgement', us: 'judgment', homograph: true },
  { au: 'judgements', us: 'judgments', homograph: true },
  { au: 'storey', us: 'story', homograph: true },
  { au: 'storeys', us: 'stories', homograph: true },
  { au: 'multistorey', us: 'multistory' },
  { au: 'plough', us: 'plow' },
  { au: 'ploughs', us: 'plows' },
  { au: 'ploughed', us: 'plowed' },
  { au: 'ploughing', us: 'plowing' },
  { au: 'sceptic', us: 'skeptic' },
  { au: 'sceptics', us: 'skeptics' },
  { au: 'sceptical', us: 'skeptical' },
  { au: 'scepticism', us: 'skepticism' },
  { au: 'artefact', us: 'artifact' },
  { au: 'artefacts', us: 'artifacts' },
  { au: 'cosy', us: 'cozy' },
  { au: 'pyjamas', us: 'pajamas' },
  { au: 'moustache', us: 'mustache' },
  { au: 'sulphur', us: 'sulfur' },
  { au: 'sulphate', us: 'sulfate' },
  { au: 'paediatric', us: 'pediatric' },
  { au: 'paediatrician', us: 'pediatrician' },
  { au: 'anaesthetic', us: 'anesthetic' },
  { au: 'anaesthesia', us: 'anesthesia' },
  { au: 'anaemia', us: 'anemia' },
  { au: 'diarrhoea', us: 'diarrhea' },
  { au: 'oedema', us: 'edema' },
  { au: 'oestrogen', us: 'estrogen' },
  { au: 'haemorrhage', us: 'hemorrhage' },
  { au: 'haemoglobin', us: 'hemoglobin' },
  { au: 'orthopaedic', us: 'orthopedic' },
  { au: 'gynaecology', us: 'gynecology' },
  { au: 'leukaemia', us: 'leukemia' },
  { au: 'foetus', us: 'fetus' },
  { au: 'faeces', us: 'feces' },
  { au: 'encyclopaedia', us: 'encyclopedia' },
  { au: 'mediaeval', us: 'medieval' },
];

// --- finding the forms in text --------------------------------------------------------------

// Both indexes are built from AU_US_PAIRS when the module loads, so a line added to the list is
// all a new word needs.
const FORM = new Map(); // lower-case form -> { side: 'au' | 'us', pair }
for (const pair of AU_US_PAIRS) {
  FORM.set(pair.au, { side: 'au', pair });
  FORM.set(pair.us, { side: 'us', pair });
}
// Longest first, so `organisation` is never read as the shorter `organis` of a different entry.
const FORMS_RE = new RegExp(
  `(?<![\\p{L}])(?:${[...FORM.keys()].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}])`,
  'giu',
);

// Whether a form is evidence of its standard, and whether it is an error in the other. An
// American form that Australians also write is neither (see `homograph`).
const isEvidence = ({ side, pair }) => !(side === 'us' && pair.homograph) && !(side === 'au' && pair.auHomograph);

// Every standard-bearing word in `masked`, with where it sits.
function* variantWords(masked) {
  for (const m of masked.matchAll(FORMS_RE)) {
    const form = FORM.get(m[0].toLowerCase());
    if (form && isEvidence(form)) yield { at: m.index, word: m[0], side: form.side, pair: form.pair };
  }
}

// --- the standard ---------------------------------------------------------------------------

const FLOOR_HITS = 5;
const FLOOR_SHARE = 0.7;

function hostOf(host) {
  let h = String(host ?? '').trim().toLowerCase();
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  return h;
}
const isAuHost = (h) => h === 'au' || h.endsWith('.au');

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const NAME = { AU: 'Australian English', US: 'American English' };

// Which spelling the site follows, and the sentence the report prints to say so. The default is
// the domain: an .au site is Australian, anything else American. The site's own copy overrides
// it only when the other form is both frequent enough to mean something (5 hits) and
// overwhelming (70% of all variant hits). The two floors are different failures: 3 stray
// American spellings on a 40-page Australian site are typos, not a change of standard, and 5
// against 4 is a site that has not decided, which is a finding for the client rather than a
// ruling for us. Each way of getting it wrong has a price: an American default on an Australian site files
// dozens of correct spellings as errors and the client stops reading at row three; and a US site
// that has drifted into "organise" throughout is consistent, and "correcting" every instance is
// noise. So the copy is allowed to overrule the domain, but not on a whim.
export function detectStandard(segments, { host } = {}) {
  let auHits = 0;
  let usHits = 0;
  for (const s of Array.isArray(segments) ? segments : []) {
    if (typeof s?.text !== 'string') continue;
    for (const w of variantWords(mask(s.text))) {
      if (w.side === 'au') auHits += 1;
      else usHits += 1;
    }
  }

  const domain = isAuHost(hostOf(host)) ? 'AU' : 'US';
  const other = domain === 'AU' ? 'US' : 'AU';
  const hits = { AU: auHits, US: usHits };
  const total = auHits + usHits;
  const counts = `${plural(auHits, 'Australian spelling', 'Australian spellings')} against ${plural(usHits, 'American one', 'American ones')}`;

  if (hits[other] >= FLOOR_HITS && hits[other] / total >= FLOOR_SHARE) {
    const overruled = domain === 'AU' ? 'the Australian default of the .au domain' : 'the American default for this host';
    return {
      standard: other,
      reason: `${NAME[other]} — the site's own copy uses it (${counts}), which outweighs ${overruled}`,
      auHits,
      usHits,
    };
  }

  let reason;
  if (total === 0) {
    reason = domain === 'AU'
      ? 'Australian English, from the .au domain (no spelling variants in the copy to say otherwise)'
      : 'American English — the default for this site; its own copy has no spelling variants to say otherwise';
  } else if (hits[domain] > hits[other]) {
    reason = domain === 'AU'
      ? `Australian English, from the .au domain (${counts})`
      : `American English — the default for this site, and its own copy agrees (${counts})`;
  } else {
    // The copy points the other way but not far enough to overrule the domain: said plainly, so
    // the client is told the site is inconsistent rather than that we picked a side.
    const lean = hits[domain] === hits[other]
      ? 'uses both spellings equally'
      : `uses more ${other === 'AU' ? 'Australian' : 'American'} spellings`;
    reason = domain === 'AU'
      ? `Australian English, from the .au domain, though the copy ${lean} (${counts}), which is not enough to change the standard`
      : `American English — the default for this site, though the copy ${lean} (${counts}), which is not enough to change the standard`;
  }
  return { standard: domain, reason, auHits, usHits };
}

// --- masking --------------------------------------------------------------------------------

// A URL, an email address and a domain all contain full stops, colons and
// commas that are not errors, and none is copy to spell-check. Overwritten with a filler of the
// same length, so every offset in the masked text is an offset in the real one.
const FILL = '\u0001';
const TLD = '(?:com|net|org|edu|gov|io|co|au|nz|uk|us|info|biz|app|dev|ai)(?:\\.(?:au|nz|uk|us|in))?';
// A URL runs to the next space, but the sentence punctuation after it is not part of it:
// "(see https://x.com/a)." keeps its ")" and ".", while "https://x.com/a(b)" keeps its own ")".
// A closer belongs to the URL only if the URL has an opener for it.
const count = (text, ch) => text.split(ch).length - 1;
function urlSpan(url) {
  let end = url.length;
  for (;;) {
    const c = url[end - 1];
    const head = url.slice(0, end);
    if (/[.,;:!?'"’”]/.test(c)) end -= 1;
    else if (c === ')' && count(head, ')') > count(head, '(')) end -= 1;
    else if (c === ']' && count(head, ']') > count(head, '[')) end -= 1;
    else break;
  }
  return FILL.repeat(end) + url.slice(end);
}
const wholly = (m) => FILL.repeat(m.length);
const MASKS = [
  [/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/gi, urlSpan],
  [/\b(?:mailto|tel):\S+/gi, urlSpan],
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, wholly],
  [new RegExp(`(?<![\\p{L}\\p{N}])(?:[\\p{L}\\p{N}-]+\\.)+${TLD}(?![\\p{L}\\p{N}])(?:/\\S+)?`, 'giu'), urlSpan],
];
const mask = (text) => MASKS.reduce((t, [re, span]) => t.replace(re, span), text);

// --- the checks -----------------------------------------------------------------------------

// \p{M} (combining marks) is part of a word: in Devanagari and Gujarati a vowel sign is a
// separate code point, so without it "काम मा" reads as the words "का"+"म" and "म"+"ा", and
// the tail consonant of one word is compared with the head of the next ("म म").
const WORD = '[\\p{L}\\p{M}\\p{N}\'’]';
const INNER_BOUNDARY = '[\\p{L}\\p{M}\\p{N}\'’-]';
const tokens = (text) => [...text.matchAll(/\S+/g)];
const lastTokens = (text, n) => {
  const all = tokens(text);
  if (!all.length) return { at: 0, text: '' };
  const first = all[Math.max(0, all.length - n)];
  return { at: first.index, text: text.slice(first.index) };
};

// "the the". Case-insensitive; the match is bounded so "well well-known" and "rail, rail" are
// not found. "had had" and "that that" are grammatical ("the plan that that manager made").
// Nothing else is allowed: "very very" and "no no" are real repeats and, on a business site,
// almost always slips.
//
// One exception, by ruling: a CAPITALISED repeat is skipped wherever it sits,
// unless the repeated word is one of REPEAT_TYPO_WORDS below. A duplicated name is almost
// always the name ("Sri Sri Traders", "Ram Ram", "Jai Jai", "Bora Bora", "Pago Pago", "Baden
// Baden"); a duplicated function word is almost always a typo ("Our Our services", "This This
// page"). A rule known to misfire
// on names should not fire at all. It cannot be keyed to the position in the sentence:
// card labels, headings and company names ("Ram Ram Enterprises") start with the repeated
// word, so a sentence-start test would exempt nothing that matters. Lower-case repeats are
// never skipped.
const REPEAT_OK = new Set(['had', 'that']);

// Words that are never a name, so a capitalised repeat of one of them still fires. All lower
// case (the lookup lower-cases the entry as well, so a capital cannot make an entry dead). If a
// client's own name trips the check, it is in this list by mistake: remove it. If a function word
// is being let through, add it to the end. "that" is
// deliberately absent: REPEAT_OK allows "That that" in any case, which is the one repeat of a
// function word that is grammatical.
export const REPEAT_TYPO_WORDS = [
  'the', 'a', 'an', 'and', 'or', 'is', 'are', 'was', 'were', 'to', 'of', 'in', 'on', 'for', 'with',
  'this', 'these', 'those', 'it', 'we', 'you', 'your', 'our', 'their', 'his', 'her', 'they',
  'he', 'she', 'i',
];
const isTypoWord = (word) => REPEAT_TYPO_WORDS.some((w) => w.toLowerCase() === word);

// Whether a segment is English copy for the two rules that judge English: a repeated word and a
// finished sentence. They run only when the text is overwhelmingly Latin: at least 80% of its
// letters (a letter here is a letter or a combining mark, because Devanagari and Gujarati vowel
// signs are marks, about 40% of an Indic string, and leaving them out undercounts the script).
//
// What that claims, and the case it was drawn for: a mostly-Hindi or mostly-Gujarati segment
// that carries an English product or company name ("हम Globex Coastal Charters Pty Ltd के साथ
// काम करते हैं ...") is left alone, because a brand name sitting in a Hindi sentence tells us
// nothing about the Hindi. An English paragraph quoting one Hindi word is over 90% Latin and is
// still checked. "Mostly Latin" is the wrong question; "is there enough other script here that
// English rules cannot be trusted?" is the right one, and the answer is yes well before the text
// stops being mostly Latin.
//
// This is a deliberate limit of scope, not a gap. This job checks English spelling and grammar
// against an Australian or American standard, and has no business ruling whether a Gujarati
// sentence is finished ("।" is the Hindi full stop, not a ".") or whether a word is doubled for
// emphasis ("धीरे धीरे", "ધીરે ધીરે", "जल्दी जल्दी" are correct and ordinary). A rule that cannot tell
// correct idiom from error across a whole script produces a page of nonsense on the first client
// whose site carries one. The other rules are unaffected: the spelling check and the mojibake
// check only ever match Latin text, and a space before a comma is wrong in any script, so
// Spacing and Unbalanced punctuation keep running.
const MIN_LATIN_SHARE = 0.8;
const LETTER_OR_MARK = /[\p{L}\p{M}]/u;
const LATIN_LETTER = /\p{Script=Latin}/u;

// A loop, not match(/g): this runs on every segment of every page. Pure ASCII, nearly all copy,
// is settled by a single test without looking at a character.
function mostlyLatin(text) {
  if (/^[\x00-\x7f]*$/.test(text)) return true;
  let letters = 0;
  let latin = 0;
  for (const ch of text) {
    if (!LETTER_OR_MARK.test(ch)) continue;
    letters += 1;
    if (LATIN_LETTER.test(ch)) latin += 1;
  }
  return latin >= letters * MIN_LATIN_SHARE;
}
function repeats(masked) {
  const out = [];
  const re = new RegExp(`(?<!${INNER_BOUNDARY})(\\p{L}${WORD}*)\\s+\\1(?!${INNER_BOUNDARY})`, 'giu');
  for (const m of masked.matchAll(re)) {
    if (REPEAT_OK.has(m[1].toLowerCase())) continue;
    const second = m[0].slice(m[0].length - m[1].length);
    const capitalised = /^\p{Lu}/u.test(m[1]) && /^\p{Lu}/u.test(second);
    if (capitalised && !isTypoWord(m[1].toLowerCase())) continue;
    out.push({ at: m.index, wrong: m[0], correct: m[1], type: TYPE.repeat, why: `"${m[1]}" is written twice in a row.` });
  }
  return out;
}

// A space before , . ; : ! ? and a missing space after , ; : or after a full stop that starts a
// sentence. The stop is the dangerous one: a full stop between letters is a domain, a file name,
// a version, a brand ("Node.js", "ASP.NET"), so it counts as a missing space only when a
// word of two letters or more is followed by a capitalised word ("help.Contact"). That
// misses "end.next" and cannot be made to see it: it reads exactly like "globex.com". The
// misses are the price of never telling a developer that a domain name needs a space.
//
// A space before a mark is only reported when the mark ends a thought: before a letter or digit
// a "." is a file extension or a version (" .pdf", " .NET", " .5") and a ":" or ";" before ")" is
// an emoticon.
function spacing(text, masked) {
  const out = [];
  const before = new RegExp(`(\\S+) ([,.;:!?])(?=(.?))`, 'gu');
  const closers = /[\p{L}\p{M}\p{N})\]"'’”\u0001]/u;
  for (const m of masked.matchAll(before)) {
    const [, maskedWord, mark, next] = m;
    if (!closers.test(maskedWord.at(-1))) continue;
    // Quoted from the real text: in `masked` a URL is a run of filler characters.
    const word = text.slice(m.index, m.index + maskedWord.length);
    const endsThought = next === '' || /\s/.test(next) || /["'’”]/.test(next);
    if (mark !== ',' && !endsThought && !(next === ')' && mark !== ':' && mark !== ';')) continue;
    out.push({
      at: m.index,
      wrong: `${word} ${mark}`,
      correct: `${word}${mark}`,
      type: TYPE.spacing,
      why: `There should be no space before "${mark}".`,
    });
  }
  const after = new RegExp(`(${WORD}+)([,;:])(\\p{L}${WORD}*)`, 'gu');
  for (const m of masked.matchAll(after)) {
    out.push({
      at: m.index,
      wrong: m[0],
      correct: `${m[1]}${m[2]} ${m[3]}`,
      type: TYPE.spacing,
      why: `A space is missing after "${m[2]}".`,
    });
  }
  const stop = new RegExp(`(?<![\\p{L}\\p{N}.])(\\p{L}{2,})\\.(\\p{Lu}\\p{Ll}${WORD}*)`, 'gu');
  for (const m of masked.matchAll(stop)) {
    out.push({
      at: m.index,
      wrong: m[0],
      correct: `${m[1]}. ${m[2]}`,
      type: TYPE.spacing,
      why: 'A space is missing after the full stop.',
    });
  }
  return out;
}

// A sentence that stops. Three signs, each narrowed to where it is reliable.
//
// A comma as the last character: always wrong, whatever the role.
//
// A last word that cannot end a sentence. Two tiers, because headings and buttons are not
// sentences and English ends clean phrases on a preposition ("Who We Work With", "What We Stand
// For", "Things to Look Forward To"): on a heading, button, link, title or table cell the check
// does not run at all. On a list item, which is a phrase with no full stop by house style, only
// the words that can never end a phrase count (and or the a an but); "Know what to look for" is
// complete. In running text (paragraph, quote, caption, meta description) all ten count. A
// sentence closed with a full stop right after and/or/the/a/an is cut off too, anywhere in the
// segment. Not a/an/The in capitals ("Vitamin A", "OR" for Oregon): the capital is a name.
//
// A paragraph of twelve words or more with no closing punctuation. Not an address, a phone
// line, a breadcrumb or a footer (they end in a number, or carry "|" or "»" separators, and a
// number is not a clause), not a line that ends on a URL or email, and not a paragraph whose
// last sentence is complete and is followed by a short tag of under six words: that tail is a
// citation link ("... matters more than owning the newest boat. BOM"). Found by running
// the rule over a blog that cites its sources this way, where it fired five times and was wrong
// five times.
const SENTENCE_ROLES = new Set(['paragraph', 'quote', 'caption', 'meta-description']);
const STRONG = new Set(['and', 'or', 'the', 'a', 'an', 'but']);
const WEAK = new Set(['of', 'to', 'for', 'with']);
const CLOSERS_TAIL = /[\s"'’”)\]]+$/u;
const TERMINAL = /[.!?…:]$/u;
const MIN_PARAGRAPH_WORDS = 12;
const MIN_TAIL_WORDS = 6;
// A short paragraph-role fragment is a card label or a styled phrase ("Who We Work With"), which
// extract.mjs cannot tell from a heading. "of to for with" can end such a phrase legitimately, so
// they only count once the text is long enough to be a sentence. The strong words need no floor:
// "...designed to support safe work practices and" is severed at any length.
const MIN_WEAK_WORDS = 8;

const cannotEnd = (word, strongOnly) => {
  if (word.length > 1 && word === word.toUpperCase()) return false;
  if (word === 'A') return false;
  const w = word.toLowerCase();
  return STRONG.has(w) || (!strongOnly && WEAK.has(w));
};

function truncated(text, masked, role) {
  const out = [];
  const core = text.replace(CLOSERS_TAIL, '');
  const maskedCore = masked.slice(0, core.length);
  if (!core) return out;
  const tail = lastTokens(core, 4);

  if (core.endsWith(',')) {
    out.push({
      at: tail.at, wrong: tail.text, correct: tail.text.replace(/,$/, '.'), type: TYPE.truncated,
      why: 'The text stops after a comma, so the sentence is unfinished: finish it, or end it with a full stop.',
    });
  } else if (!TERMINAL.test(core)) {
    const last = /([\p{L}'’-]+)$/u.exec(core)?.[1];
    const prose = SENTENCE_ROLES.has(role);
    const sentenceLong = tokens(core).filter((t) => /\p{L}/u.test(t[0])).length >= MIN_WEAK_WORDS;
    if (last && (prose || role === 'list-item') && cannotEnd(last, !prose || !sentenceLong)) {
      const body = tail.text.replace(/\s*\S+$/, '');
      out.push({
        at: tail.at, wrong: tail.text, correct: `${body}.`, type: TYPE.truncated,
        why: `The text ends on "${last}", so the sentence stops mid-clause: finish it, or end it before "${last}".`,
      });
    } else if (role === 'paragraph') {
      const words = tokens(core).filter((t) => /\p{L}/u.test(t[0])).length;
      const lastToken = tokens(maskedCore).at(-1)?.[0] ?? '';
      const ordinary = /\p{L}/u.test(lastToken) && !/[|»›©]/u.test(core);
      // What follows the last sentence end. A short tail is a citation or a source link ("... is
      // the newest boat. BOM"), the house style of every health and finance blog, not a cut-off.
      const tailWords = tokens(/[^.!?…]*$/u.exec(maskedCore)[0]).filter((t) => /\p{L}/u.test(t[0])).length;
      if (words >= MIN_PARAGRAPH_WORDS && ordinary && tailWords >= MIN_TAIL_WORDS) {
        out.push({
          at: tail.at, wrong: tail.text, correct: `${tail.text}.`, type: TYPE.truncated,
          why: `A paragraph of ${words} words has no closing punctuation, so the sentence looks cut off.`,
        });
      }
    }
  }

  const mid = /(?<![\p{L}\p{N}'’.-])(?:(\p{L}+)\s+)?(and|or|the|an|a)([.!?]+)(?=\s+[\p{Lu}"“‘'(]|["'’”)\]]*$)/giu;
  for (const m of text.matchAll(mid)) {
    if (!cannotEnd(m[2], true)) continue;
    out.push({
      at: m.index, wrong: m[0], correct: m[1] ? `${m[1]}${m[3]}` : m[3], type: TYPE.truncated,
      why: `The sentence is closed straight after "${m[2]}", so it is cut off: finish it, or end it before "${m[2]}".`,
    });
  }
  return out;
}

// Mojibake: UTF-8 read as Windows-1252, so an apostrophe arrives as "â€™" and a pound sign as
// "Â£". Ã and Â are listed outright; an Ã or Â that begins an ordinary word (SÃO PAULO,
// ÂN) is a real letter, so they only count when a letter does not follow, which every mojibake
// sequence satisfies (it continues with a symbol: Ã©, Â£, Ã¼). The correction is the text
// decoded the way the browser should have: re-encode each character as the Windows-1252 byte it
// stands for and read the bytes as UTF-8. Where that fails (the replacement character has
// lost its original), the marker is dropped and `why` says the real character has to come from
// the source.
// "â" opens the sequence for every punctuation mark and symbol in the U+2000 block (E2 80..,
// E2 84.. for the trade mark), so it counts when followed by anything Windows-1252 puts at bytes
// 0x80-0x9F: â€™ â€œ â€“ â„¢. "â€" is the usual one; "â„¢" is the same fault and is caught too.
const C1 = '\u0080-\u009f€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const GARBLE = new RegExp(`â[${C1}]|Â(?![A-Za-z])|Ã(?![A-Za-z])|\\uFFFD`, 'u');
const CP1252 = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91],
  [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98],
  [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);

function unmojibake(token) {
  const bytes = [];
  for (const ch of token) {
    const cp = ch.codePointAt(0);
    if (cp <= 0xff) bytes.push(cp);
    else if (CP1252.has(cp)) bytes.push(CP1252.get(cp));
    else return null;
  }
  try {
    const fixed = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
    return GARBLE.test(fixed) ? null : fixed;
  } catch {
    return null;
  }
}

function garbled(text) {
  const out = [];
  const all = tokens(text);
  all.forEach((m, i) => {
    if (!GARBLE.test(m[0])) return;
    let wrong = m[0];
    let at = m.index;
    let correct = unmojibake(m[0]);
    if (correct === null) {
      const stripped = m[0].replace(new RegExp(`â[${C1}].?|Â(?![A-Za-z])|Ã(?![A-Za-z])|\\uFFFD`, 'gu'), '');
      if (stripped) {
        correct = stripped;
      } else {
        // Nothing left of the word: take its neighbour so the quote is findable and the fix is not empty.
        const near = all[i - 1] ?? all[i + 1];
        if (near) {
          const [a, b] = near.index < m.index ? [near, m] : [m, near];
          at = a.index;
          wrong = text.slice(a.index, b.index + b[0].length);
          correct = near[0];
        } else {
          correct = '';
        }
      }
    }
    out.push({
      at, wrong, correct, type: TYPE.garbled,
      why: unmojibake(m[0]) === null && /\uFFFD/u.test(m[0])
        ? 'A character has been lost to a character-set error and shows as a replacement mark; the original has to come from the source.'
        : 'Characters have been mis-encoded (a character-set mix-up) and show as symbols instead of the real character.',
    });
  });
  return out;
}

// An unmatched ( ) [ ] or double quote. Brackets pair like a stack. A ")" with nothing open is
// ignored when it closes a list marker ("1) Enrol", "a) Study"), and ":)" ";)" ":(" are not
// brackets. Straight quotes alternate open/close, but each is first read by its neighbours (an
// opening quote follows a space and precedes a word; a closing one follows a word), so
// `hello" and "goodbye` is reported at the stray closing quote, not at the last one. A quote
// right after a digit is an inch mark (12") and never counted. Curly quotes are not checked:
// a site mixes “ ” and ‘ ’ freely and a mismatch there is the model's to judge.
//
// The `correct` is the pairing a reader would expect, not a known fix: the real mate may sit
// further along, and `why` says so.
const isEnumerator = (before) => /(?:^|\s)(?:\d{1,3}|\p{L}|[ivxlcdm]{2,4})$/iu.test(before);
const CLOSE_OF = { '(': ')', '[': ']', '"': '"' };
const OPEN_OF = { ')': '(', ']': '[', '"': '"' };

function unbalancedMarks(masked) {
  const m = masked.replace(/(?<=^|\s)[:;]-?[()](?=\s|$)/g, (s) => FILL.repeat(s.length)).replace(/(?<=\d)"/g, FILL);
  const found = [];
  const stacks = { '(': [], '[': [] };
  for (let i = 0; i < m.length; i += 1) {
    const ch = m[i];
    if (ch === '(' || ch === '[') stacks[ch].push(i);
    else if (ch === ')' || ch === ']') {
      const open = OPEN_OF[ch];
      if (stacks[open].length) stacks[open].pop();
      else if (!(ch === ')' && isEnumerator(m.slice(0, i)))) found.push({ i, ch, kind: 'close' });
    }
  }
  for (const open of Object.keys(stacks)) for (const i of stacks[open]) found.push({ i, ch: open, kind: 'open' });

  const quotes = [...m.matchAll(/"/g)].map((q) => q.index);
  let pending = null;
  const opens = (i) => (i === 0 || /[\s([{—–-]/.test(m[i - 1])) && i + 1 < m.length && !/\s/.test(m[i + 1]);
  const closes = (i) => i > 0 && !/[\s([{—–-]/.test(m[i - 1]) && (i + 1 === m.length || /[\s.,;:!?)\]}]/.test(m[i + 1]));
  for (const i of quotes) {
    if (pending !== null) {
      if (opens(i) && !closes(i)) {
        found.push({ i: pending, ch: '"', kind: 'open' });
        pending = i;
      } else {
        pending = null;
      }
    } else if (closes(i) && !opens(i)) {
      found.push({ i, ch: '"', kind: 'close' });
    } else {
      pending = i;
    }
  }
  if (pending !== null) found.push({ i: pending, ch: '"', kind: 'open' });
  return found;
}

function unbalanced(text, masked) {
  return unbalancedMarks(masked).map(({ i, ch, kind }) => {
    let at;
    let wrong;
    let correct;
    if (kind === 'open') {
      const rest = /^\S*(?:\s+\S+){0,2}/.exec(text.slice(i + 1))[0];
      if (rest) {
        at = i;
        wrong = text.slice(i, i + 1 + rest.length);
      } else {
        const prev = lastTokens(text.slice(0, i), 1);
        at = prev.at;
        wrong = text.slice(prev.at, i + 1);
      }
      correct = wrong + CLOSE_OF[ch];
    } else {
      const lead = /(?:\S+\s+){0,2}\S*$/.exec(text.slice(0, i))[0];
      if (lead) {
        at = i - lead.length;
        wrong = text.slice(at, i + 1);
        correct = OPEN_OF[ch] + wrong;
      } else {
        const next = /^\S*/.exec(text.slice(i + 1))[0];
        at = i;
        wrong = text.slice(i, i + 1 + next.length);
        correct = OPEN_OF[ch] + wrong;
      }
    }
    return {
      at, wrong, correct, type: TYPE.unbalanced,
      why: kind === 'open'
        ? `This ${ch === '"' ? 'quotation mark' : `"${ch}"`} is never closed. Check where it should end.`
        : `This ${ch === '"' ? 'quotation mark' : `"${ch}"`} closes something that was never opened. Check where it should begin.`,
    };
  });
}

// "organize" for "organise" and the reverse, in the capitalisation the writer used.
function recase(original, replacement) {
  if (original.length > 1 && original === original.toUpperCase()) return replacement.toUpperCase();
  if (original[0] !== original[0].toLowerCase()) return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

function spelling(masked, standard) {
  const wrongSide = standard === 'AU' ? 'us' : 'au';
  const out = [];
  for (const w of variantWords(masked)) {
    if (w.side !== wrongSide) continue;
    const right = standard === 'AU' ? w.pair.au : w.pair.us;
    out.push({
      at: w.at,
      wrong: w.word,
      correct: recase(w.word, right),
      type: TYPE.spelling,
      why: `The site's standard is ${NAME[standard]}, and "${w.word.toLowerCase()}" is the ${standard === 'AU' ? 'American' : 'Australian'} spelling.`,
    });
  }
  return out;
}

// --- the entry point ------------------------------------------------------------------------

// The checks over one segment, in the order the findings sit in the text: all six on text that
// is overwhelmingly Latin, four on text in another script (see mostlyLatin). `standard` is
// required, 'AU' or 'US': a missing one would silently drop the spelling check on every page,
// so it is refused. Each finding names its segment (`segmentId`) so the next step can locate it
// without the caller threading ids through, and the same wrong-and-correct pair twice in one
// segment is one finding, since it is one Ctrl+F.
export function mechanicalFindings(segment, { standard } = {}) {
  if (standard !== 'AU' && standard !== 'US') throw new TypeError("standard must be 'AU' or 'US'");
  const text = segment?.text;
  if (typeof text !== 'string' || !text) return [];
  const masked = mask(text);
  const role = segment.role;

  const english = mostlyLatin(text);
  const all = [
    ...(english ? repeats(masked) : []),
    ...spacing(text, masked),
    ...(english ? truncated(text, masked, role) : []),
    ...garbled(text),
    ...unbalanced(text, masked),
    ...spelling(masked, standard),
  ].sort((a, b) => a.at - b.at);

  const seen = new Set();
  const out = [];
  for (const { at, ...f } of all) {
    const key = `${f.type}\u0000${f.wrong}\u0000${f.correct}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ segmentId: segment.id, ...f });
  }
  return out;
}
