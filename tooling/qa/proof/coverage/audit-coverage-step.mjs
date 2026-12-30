import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

import { resolveQaResourceProfile } from '../../runtime/scheduling/resource-profile.mjs';
import {
  createFailureStep,
  createOkStep,
} from '../../composition/checkpoint/focused-qa-results.mjs';
import { PRODUCT_QA_SUITE } from '../../composition/scope/qa-scope.mjs';
import { measureAsyncStep } from '../../runtime/observability/step-timing.helpers.mjs';
import { resolveProductUnitTestPool } from '../unit/verify-unit-tests.mjs';
import {
  collectCoverageAuditReport,
  formatCoverageAuditReport,
  writeCanonicalCoverageArtifacts,
  CANONICAL_COVERAGE_DIRECTORY,
} from './coverage-audit-report.mjs';
import {
  createCoverageProofInputs,
  materializeReusableCoverageProof,
  recordSuccessfulCoverageProof,
  resolveReusableCoverageProof,
  readVerifiedCoverageReport,
} from './coverage-proof.mjs';
import { recordSuccessfulFullUnitProof } from '../unit/unit-test-proof.mjs';
import {
  UNIT_ATTEMPTS_FILE,
  readUnitAttemptEvidence,
  runCoverageWithTimeoutRetry,
  writeUnitAttemptEvidence,
} from './coverage-timeout-retry.mjs';

const FULL_COVERAGE_DIRECTORY = '.tmp/coverage/unit';

function withDuration(step, durationMs) {
  return {
    ...step,
    durationMs,
  };
}

function prepareFullCoverageDirectory(cwd) {
  const coverageDirectory = path.join(cwd, FULL_COVERAGE_DIRECTORY);
  fs.rmSync(coverageDirectory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
  fs.mkdirSync(path.join(coverageDirectory, '.tmp'), { recursive: true });
}

// A diagnostic run must not replace the canonical reports or publish a successful proof.
export async function collectDiagnosticProductCoverage({
  cwd = process.cwd(),
  maxWorkers = resolveQaResourceProfile().vitestMaxWorkers,
  pool = resolveProductUnitTestPool() ?? 'threads',
  allowRun = true,
} = {}) {
  const started = Date.now();
  const outcome = (step, data = {}) => ({
    step: withDuration(step, Date.now() - started),
    ...data,
  });
  const failure = (message, details = {}) =>
    outcome(createFailureStep('Full product coverage', message, details));
  let directory;
  let attempted = false;
  try {
    const reusable = resolveReusableCoverageProof({ cwd, pool });
    if (!reusable.matched && !allowRun) return null;
    const inputs = reusable.matched ? reusable.inputs : createCoverageProofInputs({ cwd, pool });
    if (!inputs.testFiles.length) throw new Error('Empty product test inventory.');
    const getInputDigest = () => createCoverageProofInputs({ cwd, pool }).inputDigest;
    let result;
    let coverageReportText;
    let detail;
    if (reusable.matched) {
      result = readUnitAttemptEvidence(readVerifiedCoverageReport(reusable, UNIT_ATTEMPTS_FILE));
      coverageReportText = readVerifiedCoverageReport(reusable);
      detail =
        'reused verified ' +
        reusable.source +
        '; full product coverage proof=' +
        reusable.proof.proofDigest;
    } else {
      directory = fs.mkdtempSync(path.join(tmpdir(), 'sniptale-diagnostic-coverage-'));
      attempted = true;
      result = await runCoverageWithTimeoutRetry({
        cwd,
        pool,
        maxWorkers,
        root: directory,
        expectedInputDigest: inputs.inputDigest,
        expectedFiles: inputs.testFiles,
        getInputDigest,
      });
      if (result.status !== 0)
        return {
          ...failure('local product tests failed', {
            stderr: result.stderr,
            stdout: result.stdout,
          }),
          attempted,
          interrupted:
            result.interrupted ||
            result.attempts.some(({ process }) => process.interrupted || process.signal),
        };
      const report = collectCoverageAuditReport({ root: cwd, reportPath: result.reportPath });
      if (report.error) throw new Error(report.error);
      if (report.prod.missing)
        throw new Error('Missing product coverage for ' + report.prod.missing + ' files.');
      coverageReportText = fs.readFileSync(result.reportPath, 'utf8');
      detail = 'local product coverage; ' + formatCoverageAuditReport(report);
    }
    const files = result.attempts[0].report.files;
    const expected = new Set(inputs.testFiles);
    for (const entry of files) {
      const completed =
        entry.state === 'failed'
          ? result.attempts.find((attempt) => attempt.file === entry.file)?.report.files[0]
          : entry;
      if (
        !expected.delete(entry.file) ||
        completed?.state !== 'passed' ||
        !completed.tests.some((test) => test.state === 'passed')
      )
        throw new Error('Incomplete product test evidence for ' + entry.file);
    }
    if (expected.size) throw new Error('Missing product tests: ' + [...expected].join(', '));
    if (getInputDigest() !== inputs.inputDigest)
      throw new Error('Product inputs changed after coverage.');
    if (result.passedOnAttempt2) detail += '; passed on attempt 2';
    return outcome(createOkStep('Full product coverage', detail), {
      coverageReportText,
      testFiles: inputs.testFiles,
      attempted,
    });
  } catch (error) {
    return { ...failure('full coverage unavailable', { stderr: error.message }), attempted };
  } finally {
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  }
}

export async function collectFullCoverageAuditStep({
  maxWorkers = resolveQaResourceProfile().vitestMaxWorkers,
  cwd = process.cwd(),
} = {}) {
  const pool = resolveProductUnitTestPool() ?? 'threads';
  const reusable = resolveReusableCoverageProof({ cwd, pool });
  if (reusable.matched) {
    try {
      const evidence = readUnitAttemptEvidence(
        readVerifiedCoverageReport(reusable, UNIT_ATTEMPTS_FILE)
      );
      materializeReusableCoverageProof(reusable, { cwd });
      recordSuccessfulCoverageProof({
        cwd,
        pool,
        inputs: reusable.inputs,
        reusedFrom: reusable.proof.proofDigest,
      });
      recordSuccessfulFullUnitProof({
        cwd,
        maxWorkers,
        pool,
        source: 'full-product-coverage',
        expectedInputDigest: reusable.proof.fullUnit.inputDigest,
        reusedFrom: reusable.proof.proofDigest,
        suite: PRODUCT_QA_SUITE,
      });
      return withDuration(
        createOkStep(
          'Full product coverage',
          `reused verified ${reusable.source}` +
            (evidence.passedOnAttempt2 ? '; passed on attempt 2' : '')
        ),
        0
      );
    } catch (error) {
      return createFailureStep('Full product coverage', 'coverage reuse failed', {
        stderr: `${error instanceof Error ? error.message : String(error)}\n`,
      });
    }
  }
  const inputs = createCoverageProofInputs({ cwd, pool });
  prepareFullCoverageDirectory(cwd);
  const { durationMs, value: unitResult } = await measureAsyncStep(() =>
    runCoverageWithTimeoutRetry({
      cwd,
      maxWorkers,
      pool,
      expectedInputDigest: inputs.inputDigest,
      getInputDigest: () => createCoverageProofInputs({ cwd, pool }).inputDigest,
    })
  );
  if (unitResult.status !== 0) {
    return withDuration(
      createFailureStep('Full product coverage', 'unit tests failed', {
        stdout: unitResult.stdout ?? '',
        stderr: unitResult.stderr ?? '',
      }),
      durationMs
    );
  }

  const coverageReport = collectCoverageAuditReport({
    root: cwd,
    reportPath: unitResult.reportPath,
  });
  if (coverageReport.error) {
    return withDuration(
      createFailureStep('Full product coverage', 'coverage report failed', {
        stderr: `${coverageReport.error}\n`,
      }),
      durationMs
    );
  }

  try {
    if (createCoverageProofInputs({ cwd, pool }).inputDigest !== inputs.inputDigest) {
      throw new Error('Coverage inputs changed before publication.');
    }
    writeCanonicalCoverageArtifacts({
      report: coverageReport,
      reportPath: unitResult.reportPath,
      root: cwd,
    });
    writeUnitAttemptEvidence(unitResult, path.join(cwd, CANONICAL_COVERAGE_DIRECTORY));
    recordSuccessfulCoverageProof({ cwd, inputs, pool });
    recordSuccessfulFullUnitProof({
      cwd,
      maxWorkers,
      pool,
      expectedInputDigest: inputs.fullUnit.inputDigest,
      source: 'full-product-coverage',
      suite: PRODUCT_QA_SUITE,
    });
  } catch (error) {
    return withDuration(
      createFailureStep('Full product coverage', 'coverage publication failed', {
        stderr: `${error instanceof Error ? error.message : String(error)}\n`,
      }),
      durationMs
    );
  }

  return withDuration(
    {
      ...createOkStep(
        'Full product coverage',
        formatCoverageAuditReport(coverageReport) +
          (unitResult.passedOnAttempt2 ? '; passed on attempt 2' : '')
      ),
      stdout: unitResult.stdout,
      stderr: unitResult.stderr,
    },
    durationMs
  );
}
