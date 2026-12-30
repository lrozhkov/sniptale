import fs from 'node:fs';
import { isThemeResource } from '../../../proof/focused-coverage/production-targets.mjs';
import {
  resolveMappedCoverageOwnerTests,
  collectFocusedCoverageOwnerMappingViolations,
} from '../../../proof/focused-coverage/focused-coverage-owner-map.mjs';

import { recordSuccessfulUnitTestPlan } from '../../../proof/unit/unit-test-cache.mjs';
import { createProcessStep, createSkippedStep } from '../focused-qa-results.mjs';
import {
  timeAsyncStep,
  timeSyncStep,
} from '../../../runtime/observability/step-timing.helpers.mjs';
import { resolveCoverageTargetFiles } from '../../../proof/coverage/test-coverage/check.mjs';
import {
  resolveFocusedCoverageOwnerScope,
  getOwnerTestBudget,
} from '../../../proof/focused-coverage/focused-coverage-owner-resolver/check.mjs';
import { runUnitTests, runTestsInOrder } from '../../../proof/unit/verify-unit-tests.mjs';
import { isProductQaFile, PRODUCT_QA_SUITE } from '../../scope/qa-scope.mjs';
import {
  filterImportOnlyDiffFiles,
  filterImportOrMockOnlyDiffFiles,
} from '../../../analysis/imports/import-only-diff/check.mjs';
import { createFocusedCoverageResult } from './coverage-result.mjs';
import { isVitestTestFile } from '../../../proof/unit/unit-test-plan.mjs';
import { isHighRiskFocusedProofFile } from './high-risk-proof.mjs';
import { collectOwnerBatches, partitionOwners } from './batch-steps.mjs';
import { collectFullProofSteps } from './full-proof-steps.mjs';
import { createFocusedEarlyExitSteps } from './blocked-steps.mjs';
import { createImportOnlyCodeFocusedSteps } from './import-only-steps.mjs';
import { fromRelativePath } from '../../../analysis/repository/shared-paths.mjs';

const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

export function resolveFocusedCoverageTargetFiles(files = []) {
  return resolveCoverageTargetFiles({ files, changedWorkspaceFiles: files });
}

export function collectFocusedDiffTestFiles(files = []) {
  return filterImportOrMockOnlyDiffFiles(
    files.filter(
      (file) =>
        isProductQaFile(file) &&
        TEST_FILE_PATTERN.test(file) &&
        fs.existsSync(fromRelativePath(file))
    )
  );
}

function createNoCodeFocusedSteps() {
  return [
    timeSyncStep(() => createSkippedStep('Unit tests')),
    timeSyncStep(() =>
      createSkippedStep('Test coverage', 'skipped: no changed production files in rollout scope')
    ),
  ];
}

async function runDirectTestsWithoutCoverage({
  directTestFiles,
  maxWorkers,
  pool,
  runUnitTestsImpl,
  targetFiles,
}) {
  const unitTestStep = await collectRunnableFocusedUnitStep({
    coverageTargetFiles: [],
    profile: 'checkpoint-direct',
    testFiles: directTestFiles,
    shouldRunCoverage: false,
    maxWorkers,
    pool,
    runUnitTestsImpl,
  });
  recordFocusedUnitPlan({
    coverageTargetFiles: [],
    testFiles: directTestFiles,
    shouldRunCoverage: false,
    targetFiles,
    unitTestStep,
  });

  return unitTestStep;
}

function recordFocusedUnitPlan({
  coverageTargetFiles,
  testFiles,
  shouldRunCoverage,
  targetFiles,
  unitTestStep,
}) {
  if (unitTestStep.status === 'ok' && testFiles.length > 0) {
    recordSuccessfulUnitTestPlan({
      targetFiles,
      relatedFiles: testFiles,
      coverage: shouldRunCoverage,
      coverageMode: shouldRunCoverage ? 'diff' : 'manual',
      coverageTargets: coverageTargetFiles,
      source: 'focused',
    });
  }
}

async function collectRunnableFocusedUnitStep({
  coverageTargetFiles,
  maxWorkers,
  pool,
  profile = 'checkpoint-owner',
  directTestFiles,
  testFiles,
  shouldRunCoverage,
  runUnitTestsImpl = runUnitTests,
}) {
  if (testFiles.length === 0) {
    return timeSyncStep(() =>
      createSkippedStep('Unit tests', 'skipped: no local test owner in diff')
    );
  }

  return timeAsyncStep(async () => {
    let result;
    try {
      const groups =
        directTestFiles && !shouldRunCoverage
          ? partitionOwners(testFiles, directTestFiles, getOwnerTestBudget(directTestFiles))
          : [testFiles];
      result = await runTestsInOrder(
        groups.map((directFiles, index) => ({
          name: 'diagnostic group ' + (index + 1) + '/' + groups.length,
          run: () =>
            runUnitTestsImpl({
              directFiles,
              coverage: shouldRunCoverage,
              coverageMode: 'diff',
              coverageTargets: coverageTargetFiles,
              suite: PRODUCT_QA_SUITE,
              ...(maxWorkers == null ? {} : { maxWorkers }),
              ...(pool == null ? {} : { pool }),
            }),
        }))
      );
    } catch (error) {
      result = { status: 1, stderr: error.message };
    }
    const step = createProcessStep('Unit tests', result);
    return step.status === 'ok'
      ? {
          ...step,
          detail: `profile=${profile}; direct tests=${testFiles.length}`,
        }
      : step;
  });
}

function resolveFocusedScope({ codeFiles, directTestFiles, focusedScopeOverride, newFiles }) {
  return (
    focusedScopeOverride ??
    resolveFocusedCoverageOwnerScope({
      codeFiles,
      directTestFiles,
      newFiles,
    })
  );
}

async function createRunnableFocusedSteps({
  codeFiles,
  focusedScope,
  maxWorkers,
  pool,
  runUnitTestsImpl,
  targetFiles,
}) {
  const shouldRunCoverage = focusedScope.verdict === 'run-local-coverage';
  const unitTestStep = await collectRunnableFocusedUnitStep({
    coverageTargetFiles: focusedScope.coverageTargetFiles,
    testFiles: focusedScope.testFiles,
    shouldRunCoverage,
    maxWorkers,
    pool,
    runUnitTestsImpl,
  });
  const coverageStep = timeSyncStep(() =>
    createFocusedCoverageResult({
      codeFiles,
      coverageTargetFiles: focusedScope.coverageTargetFiles,
      directTestFiles: focusedScope.testFiles,
      shouldRunCoverage,
      unitTestStep,
    })
  );
  if (coverageStep.status !== 'failed') {
    recordFocusedUnitPlan({
      coverageTargetFiles: focusedScope.coverageTargetFiles,
      testFiles: focusedScope.testFiles,
      shouldRunCoverage,
      targetFiles,
      unitTestStep,
    });
  }
  return [unitTestStep, coverageStep];
}

function mergeIndependentTests(primary, extra) {
  if (!extra) return primary;
  const failed = [primary, extra].filter((step) => step.status === 'failed');
  const durationMs = (primary.durationMs ?? 0) + (extra.durationMs ?? 0);
  const detail = [primary.detail, extra.detail].filter(Boolean).join('; ');
  if (!failed.length) return { ...primary, detail, durationMs };
  return {
    ...failed[0],
    detail,
    durationMs,
    summary: failed.map((step) => step.summary).join('; '),
    stdout: failed
      .map((step) => step.stdout)
      .filter(Boolean)
      .join('\n'),
    stderr: failed
      .map((step) => step.stderr)
      .filter(Boolean)
      .join('\n'),
  };
}

async function collectExceptionalScope({
  codeFiles,
  focusedScope,
  maxWorkers,
  pool,
  runUnitTestsImpl,
  directTestFiles,
}) {
  const tests = [...new Set([...directTestFiles, ...(focusedScope.testFiles ?? [])])];
  const ambiguous = focusedScope.verdict === 'defer-ambiguous-existing';
  const options = { codeFiles, maxWorkers, pool, runUnitTestsImpl, directTestFiles };
  const independent = async (files) =>
    files.length
      ? collectRunnableFocusedUnitStep({
          ...options,
          coverageTargetFiles: [],
          profile: 'checkpoint-independent',
          testFiles: files,
          shouldRunCoverage: false,
        })
      : null;
  if (ambiguous || focusedScope.ownerTestBudget) {
    const allowRun = ambiguous && !codeFiles.some(isHighRiskFocusedProofFile);
    const full = await collectFullProofSteps({ codeFiles, pool, maxWorkers, allowRun });
    if (full?.unit.status === 'ok' || (allowRun && full)) {
      // Only a completed product run covers the product inventory. It cannot cover node:test.
      const remaining = tests.filter(
        (file) =>
          !full.testFiles?.has(file) &&
          !(full.attempted && isVitestTestFile(file, PRODUCT_QA_SUITE))
      );
      const extra = full.interrupted ? null : await independent(remaining);
      const unit = mergeIndependentTests(full.unit, extra);
      const reason = focusedScope.detail;
      return [
        {
          ...unit,
          detail: [unit.detail, reason].filter(Boolean).join('; '),
          ...(unit.status === 'failed'
            ? { stderr: [unit.stderr, reason].filter(Boolean).join('\n') }
            : {}),
        },
        full.coverage,
      ];
    }
    if (focusedScope.ownerTestBudget) {
      return collectOwnerBatches({
        ...options,
        testFiles: tests,
        coverageTargetFiles: focusedScope.coverageTargetFiles,
        ownerTestBudget: focusedScope.ownerTestBudget,
      });
    }
  }
  const blocked = createFocusedEarlyExitSteps({ codeFiles, focusedScope });
  if (!blocked) return null;
  return [mergeIndependentTests(blocked[0], await independent(tests)), blocked[1]];
}

async function runCodeFocusedUnitTests(
  { codeFiles, newFiles = [], targetFiles },
  { focusedScopeOverride, maxWorkers, pool, runUnitTestsImpl, dataTestFiles = [] } = {}
) {
  const changedTests = collectFocusedDiffTestFiles(targetFiles);
  const directTestFiles = [...new Set([...changedTests, ...dataTestFiles])].sort();
  if (codeFiles.length === 0) {
    if (directTestFiles.length === 0) return createNoCodeFocusedSteps();
    return [
      await runDirectTestsWithoutCoverage({
        directTestFiles,
        maxWorkers,
        pool,
        runUnitTestsImpl,
        targetFiles,
      }),
      timeSyncStep(() =>
        createSkippedStep('Test coverage', 'skipped: resource inputs have no code coverage target')
      ),
    ];
  }

  const behavioralCodeFiles = filterImportOnlyDiffFiles(codeFiles);
  if (behavioralCodeFiles.length === 0) {
    return createImportOnlyCodeFocusedSteps({
      directTestFiles,
      runDirectTestsWithoutCoverage: () =>
        runDirectTestsWithoutCoverage({
          directTestFiles,
          maxWorkers,
          pool,
          runUnitTestsImpl,
          targetFiles,
        }),
    });
  }

  const focusedScope = resolveFocusedScope({
    codeFiles: behavioralCodeFiles,
    // Resource readers cannot establish ownership of an unrelated changed module.
    directTestFiles: changedTests,
    focusedScopeOverride,
    newFiles,
  });
  const exceptional = await collectExceptionalScope({
    codeFiles: behavioralCodeFiles,
    focusedScope,
    directTestFiles,
    maxWorkers,
    pool,
    runUnitTestsImpl,
  });
  if (exceptional) return exceptional;

  return createRunnableFocusedSteps({
    codeFiles: behavioralCodeFiles,
    focusedScope:
      dataTestFiles.length === 0
        ? focusedScope
        : {
            ...focusedScope,
            testFiles: [...new Set([...focusedScope.testFiles, ...dataTestFiles])].sort(),
          },
    maxWorkers,
    pool,
    runUnitTestsImpl,
    targetFiles,
  });
}

export async function runFocusedUnitTests(context, options = {}) {
  const inputs = context.targetFiles.filter(
    (file) =>
      /^apps\/extension\/src\/platform\/i18n\/catalogs\/[^/]+\.json$/u.test(file) ||
      file === 'apps/extension/src/features/video/audio/effects/catalog.generated.json' ||
      isThemeResource(file)
  );
  if (inputs.length === 0) return runCodeFocusedUnitTests(context, options);
  const violations = collectFocusedCoverageOwnerMappingViolations();
  const testsByInput = inputs.map((file) =>
    resolveMappedCoverageOwnerTests(file).filter(isProductQaFile)
  );
  const missing = inputs.filter((_, index) => testsByInput[index].length === 0);
  if (missing.length > 0 || violations.length > 0) {
    const reason = [
      missing.length ? 'Missing product proof for ' + missing.join(', ') : '',
      violations.length ? JSON.stringify(violations) : '',
    ]
      .filter(Boolean)
      .join('\n');
    const changed = collectFocusedDiffTestFiles(context.targetFiles);
    const known = violations.length ? [] : testsByInput.flat();
    if (!violations.length && context.codeFiles.length) {
      const scope = resolveFocusedScope({
        codeFiles: filterImportOnlyDiffFiles(context.codeFiles),
        directTestFiles: changed,
        focusedScopeOverride: options.focusedScopeOverride,
        newFiles: context.newFiles,
      });
      if (scope.testFiles) known.push(...scope.testFiles);
    }
    const directTestFiles = [...new Set([...changed, ...known])];
    const failure = createProcessStep('Unit tests', { status: 1, stdout: '', stderr: reason });
    const independent = directTestFiles.length
      ? await collectRunnableFocusedUnitStep({
          coverageTargetFiles: [],
          profile: 'checkpoint-resource',
          directTestFiles: changed,
          testFiles: directTestFiles,
          shouldRunCoverage: false,
          maxWorkers: options.maxWorkers,
          pool: options.pool,
          runUnitTestsImpl: options.runUnitTestsImpl,
        })
      : null;
    return [
      mergeIndependentTests(failure, independent),
      createSkippedStep('Test coverage', 'blocked: invalid resource owner'),
    ];
  }
  return runCodeFocusedUnitTests(context, {
    ...options,
    dataTestFiles: [...new Set(testsByInput.flat())],
  });
}
