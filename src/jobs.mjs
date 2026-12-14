// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Where a job's files live on disk and how they are read and written. A job is one run of
// the spell check against one site. Each of its phases leaves its state in the job's folder,
// so the next phase, possibly a later process, can pick it up. Standard library only.

import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJsonAtomic, writeTextAtomic } from './state.mjs';

// Beside state/ at the project root, resolved the way state.mjs resolves its own folder.
export function jobsDir() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', 'jobs');
}

// The id is a folder name and appears in the chat, so it is limited to lower-case letters,
// digits and dashes whatever the host contains. The day is UTC so an id does not depend on
// the machine's time zone.
//
// A drawn id claims its folder with mkdir, which fails with EEXIST when the name is taken.
// That makes the claim atomic across processes as well as within one: exactly one caller can
// create a given folder, so two jobs for one host on one day cannot share an id and overwrite
// each other. The 4-hex suffix has 65,536 values, so a clash is rare and a few redraws are
// enough; a host that has used up that many ids in one day is reported, not looped on.
//
// An explicit suffix is the caller's own id and is returned as given, with no folder claimed.
const CLAIM_ATTEMPTS = 8;

export function newJobId(host, now, { suffix, root = jobsDir() } = {}) {
  const slug = String(host).toLowerCase().replace(/[^a-z0-9]/g, '-');
  const stem = `spellcheck-${slug}-${now.toISOString().slice(0, 10)}-`;
  if (suffix !== undefined) return `${stem}${suffix}`;
  mkdirSync(root, { recursive: true });
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt += 1) {
    const id = `${stem}${randomBytes(2).toString('hex')}`;
    try {
      mkdirSync(jobDir(id, root));
      return id;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  const err = new Error(`${host} already has too many jobs today: ${CLAIM_ATTEMPTS} ids were drawn and all were taken`);
  err.code = 'JOB_ID_EXHAUSTED';
  throw err;
}

export const jobDir = (jobId, root = jobsDir()) => join(root, jobId);

// Atomic, so a phase that dies halfway leaves the previous version of the file, not a
// fragment. writeJsonAtomic, through writeTextAtomic, creates the job folder when it is missing.
export function writeJobJson(jobId, name, value, root = jobsDir()) {
  writeJsonAtomic(join(jobDir(jobId, root), name), value);
}

// A file that is absent gives `fallback`. A file that is present but not JSON throws, naming
// the file, so a damaged job is visible to the phase that reads it. listJobs is the one caller
// that skips damage instead, because a listing that stops at one bad job hides the rest.
export function readJobJson(jobId, name, fallback, root = jobsDir()) {
  return readJson(join(jobDir(jobId, root), name), fallback);
}

// `name` may contain a slash (for example review/001.md); the folders are created as needed.
export function writeJobText(jobId, name, text, root = jobsDir()) {
  writeTextAtomic(join(jobDir(jobId, root), name), text);
}

// Newest first by createdAt, read from each folder's job.json. A folder with no job.json, an
// unreadable one, or one that is not a JSON object (an array, string, number or null is
// not a job) is skipped, never thrown on. A job.json written before the phase existed
// reports phase 'unknown', not undefined. The jobs folder itself missing, or unreadable, is an
// empty list: this is a read-only listing that runs on demand, and it should answer rather
// than crash.
export function listJobs(root = jobsDir()) {
  let folders;
  try {
    folders = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  const jobs = [];
  for (const folder of folders) {
    let job;
    try {
      job = readJson(join(root, folder.name, 'job.json'), null);
    } catch {
      continue;
    }
    if (!job || typeof job !== 'object' || Array.isArray(job)) continue;
    jobs.push({
      jobId: folder.name,
      host: job.host ?? null,
      phase: job.phase ?? 'unknown',
      createdAt: job.createdAt ?? null,
    });
  }
  // createdAt is ISO-8601 in one format, so a plain comparison orders it correctly and the
  // result does not depend on the machine's locale.
  const newestFirst = (a, b) => {
    const x = String(a.createdAt ?? '');
    const y = String(b.createdAt ?? '');
    return x < y ? 1 : x > y ? -1 : 0;
  };
  return jobs.sort(newestFirst);
}
