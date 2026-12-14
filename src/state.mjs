// Site Copy Check. Created by Akshay Bhimani, Senior SEO Strategist (https://github.com/akshay-bhimani).
// Copyright (c) 2026 Akshay Bhimani. MIT licence: keep this notice in every copy.
// Original source: https://github.com/akshay-bhimani/site-copy-check
// Small shared helpers for the files a job keeps on disk: reading JSON, and atomic writes.
// Standard library only.

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname } from 'node:path';

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const RENAME_BACKOFF_MS = [50, 150];

// A file that is not there is `fallback`. A file that is there but is not JSON throws an
// error that names the file, so the caller can decide how loud to be.
export function readJson(file, fallback) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error(`${basename(file)} is not valid JSON`);
    err.code = 'INVALID_JSON';
    throw err;
  }
}

// Temp file in the same folder, then rename over the target: a run that dies halfway
// leaves the old file or the new one, never half of each. A rename can fail briefly on
// Windows when a scanner holds the target, so it is retried.
export function writeTextAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, text);
    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(tmp, file);
        return;
      } catch (err) {
        if (attempt >= RENAME_BACKOFF_MS.length) throw err;
        sleepSync(RENAME_BACKOFF_MS[attempt]);
      }
    }
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* the temp file may not exist */ }
    throw err;
  }
}

export const writeJsonAtomic = (file, value) => writeTextAtomic(file, JSON.stringify(value, null, 2));
