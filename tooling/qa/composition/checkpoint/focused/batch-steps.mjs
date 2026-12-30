import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { mergeCoverage } from '../../../proof/coverage/coverage-timeout-retry.mjs';
import { createFullUnitProofInputs } from '../../../proof/unit/unit-test-proof.mjs';
import { runUnitTests, runTestsInOrder } from '../../../proof/unit/verify-unit-tests.mjs';
import { createQaScopeFingerprint, PRODUCT_QA_SUITE } from '../../scope/qa-scope.mjs';
import { createProcessStep, createFailureStep } from '../focused-qa-results.mjs';
import { timeSyncStep } from '../../../runtime/observability/step-timing.helpers.mjs';
import { createFocusedCoverageResult } from './coverage-result.mjs';

export function partitionOwners(testFiles, directTestFiles, budget) {
  const remaining = new Set(testFiles);
  if (
    !Number.isSafeInteger(budget) ||
    budget <= 0 ||
    !testFiles.length ||
    remaining.size !== testFiles.length
  )
    throw new Error('Invalid focused test inventory.');
  const direct = directTestFiles.filter((file) => remaining.delete(file));
  const owners = [...remaining];
  const groups = [];
  for (let offset = 0; offset < owners.length; offset += budget) {
    groups.push(owners.slice(offset, offset + budget));
  }
  if (!groups.length) groups.push([]);
  groups[0].unshift(...direct);
  return groups;
}

export async function collectOwnerBatches({
  codeFiles,
  testFiles,
  coverageTargetFiles,
  directTestFiles,
  ownerTestBudget,
  maxWorkers,
  pool,
  runUnitTestsImpl = runUnitTests,
  inputDigest = () =>
    createFullUnitProofInputs({ pool }).inputDigest + createQaScopeFingerprint(testFiles),
}) {
  const groups = partitionOwners(testFiles, directTestFiles, ownerTestBudget);
  const started = Date.now();
  const expected = inputDigest();
  const coverage = coverageTargetFiles.length > 0;
  const root = fs.mkdtempSync(path.join(tmpdir(), 'sniptale-focused-'));
  const detail =
    'profile=checkpoint-owner; batch sizes=' +
    groups.map((group) => group.length).join(',') +
    '; owner budget=' +
    ownerTestBudget;
  const unchanged = () => inputDigest() === expected;
  try {
    const attempts = groups.map((directFiles, index) => ({
      directory: path.join(root, String(index + 1)),
      directFiles,
    }));
    const result = await runTestsInOrder(
      attempts.map(({ directory, directFiles }, index) => ({
        name: 'batch ' + (index + 1) + '/' + groups.length + '; tests=' + directFiles.length,
        run: () => {
          if (index > 0 && !unchanged())
            return { status: 1, interrupted: true, stderr: 'Focused test inputs changed.' };
          return runUnitTestsImpl({
            directFiles,
            coverage,
            coverageMode: 'diff',
            coverageTargets: coverageTargetFiles,
            coverageDirectory: directory,
            maxWorkers,
            pool,
            suite: PRODUCT_QA_SUITE,
          });
        },
      }))
    );
    const unit = {
      ...createProcessStep('Unit tests', result),
      detail,
      durationMs: Date.now() - started,
    };
    const fail = (reason) =>
      createFailureStep('Test coverage', 'incomplete focused proof', { stderr: reason });
    if (!unchanged()) return [unit, fail('Focused test inputs changed during execution.')];
    if (unit.status !== 'ok')
      return [unit, fail('One or more test batches did not complete successfully. ' + detail)];
    return [
      unit,
      timeSyncStep(() => {
        try {
          let coverageReportText = null;
          if (coverage) {
            const destination = path.join(root, 'coverage-final.json');
            mergeCoverage(attempts, destination, process.cwd(), coverageTargetFiles);
            coverageReportText = fs.readFileSync(destination, 'utf8');
          }
          const step = createFocusedCoverageResult({
            codeFiles,
            coverageTargetFiles,
            directTestFiles: testFiles,
            shouldRunCoverage: coverage,
            unitTestStep: unit,
            coverageReportText,
          });
          return unchanged()
            ? step
            : fail('Focused test inputs changed before coverage validation.');
        } catch (error) {
          return fail(error.message);
        }
      }),
    ];
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
