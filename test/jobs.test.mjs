import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newJobId, jobDir, jobsDir, writeJobJson, readJobJson, writeJobText, listJobs } from '../src/jobs.mjs';

const withDir = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'jobs-test-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const DAY = new Date('2026-10-30T12:00:00Z');

test('newJobId is derived from host and day, with an injected suffix', () => {
  assert.equal(newJobId('globex.example.au', DAY, { suffix: 'a1b2' }),
    'spellcheck-globex-example-au-2026-10-30-a1b2');
});

test('newJobId lower-cases the host and replaces every other character with a dash', () => {
  assert.equal(newJobId('Shop_One.Example.COM', DAY, { suffix: 'ffff' }),
    'spellcheck-shop-one-example-com-2026-10-30-ffff');
});

test('an explicit suffix is returned unchanged and claims no folder, even when that folder exists', () => {
  withDir((root) => {
    const taken = 'spellcheck-globex-example-au-2026-10-30-a1b2';
    mkdirSync(join(root, taken));
    assert.equal(newJobId('globex.example.au', DAY, { suffix: 'a1b2', root }), taken);
    assert.deepEqual(readdirSync(root), [taken]);
  });
});

test('newJobId claims a folder for each id it draws, so no two draws share one', () => {
  withDir((root) => {
    const jobs = join(root, 'jobs'); // does not exist yet: the first draw creates it
    const ids = Array.from({ length: 100 }, () => newJobId('globex.example.au', DAY, { root: jobs }));
    assert.equal(new Set(ids).size, 100);
    for (const id of ids) {
      assert.match(id, /-[0-9a-f]{4}$/);
      assert.ok(existsSync(jobDir(id, jobs)), `folder for ${id}`);
    }
    assert.deepEqual(readdirSync(jobs).sort(), [...ids].sort());
  });
});

test('a second draw cannot return an id whose folder an earlier draw already claimed', () => {
  withDir((root) => {
    const first = newJobId('globex.example.au', DAY, { root });
    const second = newJobId('globex.example.au', DAY, { root });
    assert.notEqual(second, first);
    assert.ok(existsSync(jobDir(first, root)));
    assert.ok(existsSync(jobDir(second, root)));
  });
});

test('jobsDir resolves to <project root>/jobs', () => {
  assert.equal(jobsDir(), resolve(fileURLToPath(new URL('..', import.meta.url)), 'jobs'));
});

test('write then read a job file round-trips', () => {
  withDir((root) => {
    writeJobJson('job-a', 'job.json', { phase: 'collected', host: 'globex.example.au' }, root);
    assert.deepEqual(readJobJson('job-a', 'job.json', null, root), { phase: 'collected', host: 'globex.example.au' });
  });
});

test('readJobJson returns the fallback when the file is absent', () => {
  withDir((root) => {
    assert.deepEqual(readJobJson('x', 'job.json', null, root), null);
  });
});

test('readJobJson throws on corrupt JSON, and the error names the file', () => {
  withDir((root) => {
    mkdirSync(join(root, 'job-x'));
    writeFileSync(join(root, 'job-x', 'job.json'), '{ nope');
    assert.throws(() => readJobJson('job-x', 'job.json', null, root),
      (err) => err.code === 'INVALID_JSON' && /job\.json is not valid JSON/.test(err.message));
  });
});

test('writeJobText creates nested folders', () => {
  withDir((root) => {
    writeJobText('job-a', 'review/001.md', 'hello', root);
    assert.equal(readFileSync(join(jobDir('job-a', root), 'review', '001.md'), 'utf8'), 'hello');
  });
});

test('listJobs is newest first and skips a folder with no job.json', () => {
  withDir((root) => {
    // The folder names sort oldest first, so a listing left in readdir order fails here.
    writeJobJson('job-a', 'job.json', { host: 'a.com', createdAt: '2026-10-28T09:00:00Z', phase: 'collected' }, root);
    writeJobJson('job-b', 'job.json', { host: 'b.com', createdAt: '2026-10-30T09:00:00Z', phase: 'prompted' }, root);
    mkdirSync(join(root, 'job-c'));
    const jobs = listJobs(root);
    assert.deepEqual(jobs.map((j) => j.jobId), ['job-b', 'job-a']);
    assert.deepEqual(jobs[0], { jobId: 'job-b', host: 'b.com', phase: 'prompted', createdAt: '2026-10-30T09:00:00Z' });
  });
});

test('listJobs skips a job.json that is not valid JSON', () => {
  withDir((root) => {
    writeJobJson('job-good', 'job.json', { host: 'a.com', createdAt: '2026-10-30T09:00:00Z', phase: 'collected' }, root);
    mkdirSync(join(root, 'job-bad'));
    writeFileSync(join(root, 'job-bad', 'job.json'), '{ not json');
    assert.deepEqual(listJobs(root).map((j) => j.jobId), ['job-good']);
  });
});

test('listJobs skips a job.json that is an array, a string, a number or null', () => {
  withDir((root) => {
    writeJobJson('job-good', 'job.json', { host: 'a.com', createdAt: '2026-10-30T09:00:00Z', phase: 'collected' }, root);
    for (const [name, text] of [['job-arr', '[]'], ['job-str', '"text"'], ['job-num', '42'], ['job-null', 'null']]) {
      mkdirSync(join(root, name));
      writeFileSync(join(root, name, 'job.json'), text);
    }
    assert.deepEqual(listJobs(root).map((j) => j.jobId), ['job-good']);
  });
});

test('listJobs reports a missing phase as unknown, never undefined', () => {
  withDir((root) => {
    writeJobJson('job-a', 'job.json', { host: 'a.com', createdAt: '2026-10-30T09:00:00Z' }, root);
    assert.equal(listJobs(root)[0].phase, 'unknown');
  });
});

test('listJobs returns an empty list when the jobs folder does not exist', () => {
  withDir((root) => {
    assert.deepEqual(listJobs(join(root, 'never-made')), []);
  });
});
