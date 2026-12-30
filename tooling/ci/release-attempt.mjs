import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

import { isExecutedAsScript } from '../qa/runtime/process/shared-cli.mjs';

export const resultJobs = {
  source: ['Checks / Release result', 'Release result'],
  diagnostic: ['Diagnostic result'],
  finalizer: ['Prepare release'],
};

function loadJobs(id, attempt) {
  const repository = process.env.GITHUB_REPOSITORY;
  const endpoint = `repos/${repository}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`;
  return JSON.parse(
    execFileSync('gh', ['api', '--paginate', '--slurp', endpoint], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
  );
}

// A retry of a downstream report can leave the last full producer intact.
// Never combine its results with a job from another attempt.
export function verifyReleaseAttempt(run, { kind, id, attempt, sha }, readJobs = loadJobs) {
  if (
    !Object.hasOwn(resultJobs, kind) ||
    ![id, attempt].every((field) => typeof field === 'string' && /^[1-9]\d*$/u.test(field)) ||
    !Number.isSafeInteger(run.id) ||
    String(run.id) !== id ||
    !Number.isSafeInteger(run.run_number) ||
    run.run_number < 1 ||
    !Number.isSafeInteger(run.run_attempt) ||
    Number(attempt) > run.run_attempt ||
    run.status !== 'completed' ||
    !/^[a-f0-9]{40}$/u.test(sha) ||
    run.head_sha !== sha ||
    (kind !== 'source' && (String(run.run_attempt) !== attempt || run.conclusion !== 'success'))
  ) {
    throw new Error('Release run identity or attempt is invalid.');
  }
  const pages = readJobs(id, attempt);
  const jobs = pages.flatMap((page) => page.jobs);
  if (
    !pages.length ||
    pages.some((page) => !Array.isArray(page.jobs) || page.total_count !== jobs.length)
  ) {
    throw new Error('Release job inventory is incomplete.');
  }
  for (const name of resultJobs[kind]) {
    const matches = jobs.filter((job) => job.name === name);
    const [job] = matches;
    if (
      matches.length !== 1 ||
      job.run_id !== run.id ||
      job.head_sha !== sha ||
      (job.run_attempt !== undefined && job.run_attempt !== Number(attempt)) ||
      job.status !== 'completed' ||
      job.conclusion !== 'success'
    )
      throw new Error(`Expected one successful ${name} in release attempt ${attempt}.`);
  }
  return String(run.run_number);
}

if (isExecutedAsScript(import.meta.url)) {
  const [kind, id, attempt, sha] = process.argv.slice(2);
  const run = JSON.parse(fs.readFileSync(0, 'utf8'));
  process.stdout.write(`${verifyReleaseAttempt(run, { kind, id, attempt, sha })}\n`);
}
