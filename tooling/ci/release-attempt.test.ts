import { expect, it, vi } from 'vitest';

import { verifyReleaseAttempt } from './release-attempt.mjs';

const sha = 'a'.repeat(40);
const run = {
  id: 21,
  run_number: 4,
  run_attempt: 2,
  status: 'completed',
  head_sha: sha,
  conclusion: 'failure',
};
const source = { kind: 'source', id: '21', attempt: '1', sha };
const nested = {
  run_id: 21,
  name: 'Checks / Release result',
  status: 'completed',
  head_sha: sha,
  conclusion: 'success',
  run_attempt: 1,
};
const outer = { ...nested, name: 'Release result' };

function pages(...jobs: unknown[]) {
  return () => [{ total_count: jobs.length, jobs }];
}

it('selects both gates of the producer even after a later report retry', () => {
  const read = vi.fn(() => [
    { total_count: 2, jobs: [nested] },
    { total_count: 2, jobs: [{ ...outer, run_attempt: undefined }] },
  ]);
  expect(verifyReleaseAttempt(run, source, read)).toBe('4');
  expect(read).toHaveBeenCalledWith('21', '1');
  expect(() => verifyReleaseAttempt(run, source, () => read().slice(0, 1))).toThrow('incomplete');
});

it('refuses split, incomplete, duplicate, failed or mismatched release attempts', () => {
  for (const jobs of [
    [],
    [nested],
    [outer],
    [nested, outer, outer],
    [nested, { ...outer, run_attempt: 2 }],
    [nested, { ...outer, conclusion: 'failure' }],
    [{ ...nested, status: 'in_progress' }, outer],
    [{ ...nested, conclusion: 'skipped' }, outer],
    [{ ...nested, run_id: 12 }, outer],
    [{ ...nested, head_sha: 'b'.repeat(40) }, outer],
  ])
    expect(() => verifyReleaseAttempt(run, source, pages(...jobs))).toThrow();
  for (const change of [
    { id: '99' },
    { attempt: [1] },
    { attempt: '01' },
    { attempt: '3' },
    { sha: 'b'.repeat(40) },
  ]) {
    expect(() => verifyReleaseAttempt(run, { ...source, ...change }, pages(nested, outer))).toThrow(
      'identity'
    );
  }
});

it.each([
  ['diagnostic', 'Diagnostic result'],
  ['finalizer', 'Prepare release'],
])('requires the current successful %s attempt', (kind, name) => {
  const success = { ...run, conclusion: 'success' };
  const expected = { ...source, kind, attempt: '2' };
  const jobs = pages({ ...outer, name, run_attempt: 2 });
  expect(verifyReleaseAttempt(success, expected, jobs)).toBe('4');
  expect(() => verifyReleaseAttempt(run, expected, jobs)).toThrow('identity');
  expect(() => verifyReleaseAttempt(success, { ...source, kind }, jobs)).toThrow('identity');
  expect(() => verifyReleaseAttempt(success, source, jobs)).toThrow('Release result');
});
