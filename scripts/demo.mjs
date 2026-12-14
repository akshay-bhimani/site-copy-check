// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// `npm run demo` — the whole check in a few seconds, with nothing to set up.
//
// It runs the real commands (collect, prompt, report, send) against three invented pages in
// examples/site/. The pages are served from disk by a stand-in for `fetch`, so nothing touches
// the network, and the job is written to a temporary folder that is removed at the end.
//
// The one step this script cannot do is the judgement: in real use you give the review file to
// a language model and save its reply. Here a reply written in advance (examples/verdicts.json)
// stands in for it. Two of its five findings are deliberately wrong, to show the anchoring gate
// throwing them away.

import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/spellcheck.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

const HOST = 'bluegum-bakery.example.au';
const JOB = 'demo';
// A fixed clock, so the output reads the same on every machine and every day.
const NOW = new Date('2026-11-16T04:00:00Z');

const FILES = {
  '/sitemap.xml': ['sitemap.xml', 'application/xml'],
  '/': ['home.html', 'text/html; charset=UTF-8'],
  '/about/': ['about.html', 'text/html; charset=UTF-8'],
  '/catering/': ['catering.html', 'text/html; charset=UTF-8'],
};

// The stand-in for fetch. It answers for the invented site only, from the files in
// examples/site/, and refuses every other address, so the demo cannot reach a real one.
async function fetchFromDisk(address) {
  const url = new URL(address);
  if (url.host !== HOST) throw new Error(`the demo does not use the network: ${url.host} was not fetched`);
  const file = FILES[url.pathname];
  if (!file) return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
  return new Response(readFileSync(here(`../examples/site/${file[0]}`), 'utf8'), { status: 200, headers: { 'content-type': file[1] } });
}

const say = (text = '') => console.log(text);
const rule = (title) => say(`\n=== ${title} ${'='.repeat(Math.max(3, 78 - title.length))}\n`);

const jobsRoot = mkdtempSync(join(tmpdir(), 'site-copy-check-demo-'));
const run = (argv) => main({
  argv,
  fetchImpl: fetchFromDisk,
  now: NOW,
  jobsRoot,
  // Always the committed example, never your own config, so the demo prints the same everywhere.
  configFile: here('../copycheck.config.example.json'),
  // The temporary folder has a different name on every run; print it as a fixed word.
  log: (line = '') => say(String(line).split(jobsRoot).join('<jobs>')),
  error: (line = '') => say(String(line).split(jobsRoot).join('<jobs>')),
});

try {
  rule('1. collect: read the site and apply the rules');
  await run(['collect', HOST, '--job', JOB]);

  rule('2. prompt: write the pages out for a language model');
  await run(['prompt', '--job', JOB]);

  rule('3. the judgement (done by a language model, outside this tool)');
  say('In real use you paste review/001.md into a model and save its JSON reply as verdicts.json.');
  say('The demo uses a reply written in advance: examples/verdicts.json. It holds five findings.');
  say('Three quote text that is on the page. Two do not, on purpose.');
  copyFileSync(here('../examples/verdicts.json'), join(jobsRoot, JOB, 'verdicts.json'));

  rule('4. report: check every finding against the page, build the sheet and the draft');
  await run(['report', '--job', JOB, '--to', `Dana Whitlock <dana@${HOST}>`]);

  const { findings, rejected } = JSON.parse(readFileSync(join(jobsRoot, JOB, 'findings.json'), 'utf8'));
  rule('The findings (the rows of findings.csv)');
  for (const f of findings) {
    say(`${String(f.n).padStart(2)}. [${f.severity}] ${f.type} · ${f.where}`);
    say(`    ${f.url}`);
    say(`    Now: "${f.wrong}"`);
    say(`    Use: "${f.correct}"`);
  }

  rule('Thrown away by the anchoring gate (never reach the sheet)');
  for (const r of rejected.model) say(`  "${r.wrong}"\n    ${r.reason}`);

  rule('The draft email (email.md). It is a file. Nothing sent it.');
  say(readFileSync(join(jobsRoot, JOB, 'email.md'), 'utf8'));

  rule('5. send: exists only to refuse');
  await run(['send', '--job', JOB]);
} finally {
  rmSync(jobsRoot, { recursive: true, force: true });
}
