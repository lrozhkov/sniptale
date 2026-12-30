import { collectSourceQualitySteps, runSecurityStep } from './source-quality.mjs';
import { runFocusedCodeSteps } from './source-guardrails.mjs';
export { resolveFocusedCodeStepFiles } from './source-guardrails.mjs';
import {
  createFailureStep,
  createOkStep,
  createSkippedStep,
  createViolationStep,
} from '../focused-qa-results.mjs';
import { runFocusedDeadExportsCheck } from './dead-exports.mjs';
import { runFocusedOxlintWithProjections } from './oxlint-step.mjs';
import { requiresFullOxlintClosure } from '../../../guards/quality/verify-oxlint.mjs';
import { formatDeadExportsReport } from '../../../guards/quality/dead-code/dead-exports/check.mjs';
import { runFocusedUnitTests } from './test-steps.mjs';
import {
  runDependencyGraphTriggeredChecks,
  runFocusedTriggeredStaticChecks,
  runFocusedTypecheckStep,
} from '../focused-triggered/execution.mjs';
import { collectScheduledFocusedStepResults } from './scheduler.mjs';
import { collectOwnerGuardStep } from '../../shared/owner-guard-step-helpers.mjs';
import { runManifestPermissionsCheck } from '../../../guards/architecture/manifest-permissions/check.mjs';
import { runRuntimeTopologyCheck } from '../../../guards/architecture/runtime-topology/check.mjs';
import {
  timeAsyncStep,
  timeSyncStep,
} from '../../../runtime/observability/step-timing.helpers.mjs';

function runConditionalViolationStep(label, shouldRun, header, runner) {
  if (!shouldRun) {
    return createSkippedStep(label);
  }

  return createViolationStep(label, header, runner());
}

function runDeadExportsStep(targetFiles, { deadExportsRunner = runFocusedDeadExportsCheck } = {}) {
  const deadExportsResult = deadExportsRunner(targetFiles);
  if (deadExportsResult.skipped) {
    return createSkippedStep('Dead exports');
  }

  const { summary } = deadExportsResult;
  const indexDetail = deadExportsResult.sourceIndexStats
    ? `source-index=${deadExportsResult.sourceIndexStats.cacheStatus}; ` +
      `parsed=${deadExportsResult.sourceIndexStats.parsedFileCount}; ` +
      `reused=${deadExportsResult.sourceIndexStats.reusedFileCount}`
    : '';
  if (summary.unusedValueExportCount === 0 && summary.unusedTypeExportCount === 0) {
    return createOkStep('Dead exports', indexDetail);
  }

  return createFailureStep('Dead exports', 'violations found', {
    stderr: formatDeadExportsReport(deadExportsResult.report),
    detail: indexDetail,
  });
}

export function runFocusedPolicySteps({ shouldRunManifestPermissions, shouldRunRuntimeTopology }) {
  return [
    timeSyncStep(() =>
      runConditionalViolationStep(
        'Runtime topology',
        shouldRunRuntimeTopology,
        'Runtime topology violations found:',
        () => runRuntimeTopologyCheck()
      )
    ),
    timeSyncStep(() =>
      runConditionalViolationStep(
        'Manifest permissions',
        shouldRunManifestPermissions,
        'Manifest permission violations found:',
        () => runManifestPermissionsCheck()
      )
    ),
  ];
}

export async function collectFocusedLightLane({
  baseline,
  codeFiles,
  existingTargetFiles,
  jsLikeFiles,
  qualityCodeFiles = codeFiles,
  qualityTargetFiles = existingTargetFiles,
  targetFiles = existingTargetFiles,
  shouldRunManifestPermissions,
  shouldRunRuntimeTopology,
}) {
  return {
    qualitySteps: [
      ...(await collectSourceQualitySteps({ qualityCodeFiles, baseline })),
      ...(await runFocusedCodeSteps(qualityCodeFiles, targetFiles, baseline)),
    ],
    triggeredStaticSteps: runFocusedTriggeredStaticChecks({
      deferOwnerGuards: true,
      targetFiles: existingTargetFiles,
      qualityTargetFiles,
      jsLikeFiles,
    }),
    policySteps: runFocusedPolicySteps({
      shouldRunManifestPermissions,
      shouldRunRuntimeTopology,
    }),
  };
}

export function collectFocusedOwnerLane({ lane }) {
  return { ownerStep: collectOwnerGuardStep(lane, { reuseSyntax: true }) };
}

export async function collectFocusedLintLane({
  codeFiles,
  jsLikeFiles,
  qualityJsLikeFiles = jsLikeFiles,
  shouldRunFullOxlint,
}) {
  const oxlintResult = timeSyncStep(() =>
    runFocusedOxlintWithProjections(qualityJsLikeFiles, { fullClosure: shouldRunFullOxlint })
  );
  return {
    loggingStep: oxlintResult.loggingStep,
    oxlintStep: oxlintResult.oxlintStep,
    securityStep: await timeAsyncStep(() => runSecurityStep(codeFiles)),
  };
}

export async function collectFocusedGraphLane(
  { targetFiles },
  {
    deadExportsRunner = runFocusedDeadExportsCheck,
    dependencyGraphRunner = runDependencyGraphTriggeredChecks,
  } = {}
) {
  return {
    // A deleted or moved module can break an import in an unchanged consumer.
    dependencySteps: await dependencyGraphRunner(targetFiles),
    deadExportsStep: timeSyncStep(() => runDeadExportsStep(targetFiles, { deadExportsRunner })),
  };
}

export async function collectFocusedTypecheckLane(
  { existingTargetFiles, targetFiles },
  { checkerCount, maxConcurrency = 1 } = {}
) {
  return {
    typecheckStep: await runFocusedTypecheckStep(targetFiles ?? existingTargetFiles, {
      checkerCount,
      maxConcurrency,
    }),
  };
}

export async function collectFocusedTestLane(
  {
    addedFiles = [],
    codeFiles,
    existingTargetFiles,
    qualityCodeFiles = codeFiles,
    qualityTargetFiles = existingTargetFiles,
  },
  { maxWorkers, pool } = {}
) {
  return {
    testSteps: await runFocusedUnitTests(
      {
        // Manifest replay proves behavior preservation for exact relocations. Raw files still run
        // through security/dead-export lanes above; path-only files do not expand owner-test scope.
        codeFiles: qualityCodeFiles,
        newFiles: addedFiles.filter((file) => qualityCodeFiles.includes(file)),
        targetFiles: qualityTargetFiles,
      },
      { maxWorkers, pool }
    ),
  };
}

export async function collectFocusedStepResults(context, dependencies) {
  const workerContext = {
    ...context,
    shouldRunManifestPermissions: context.shouldRunManifestPermissions(context.existingTargetFiles),
    shouldRunRuntimeTopology: context.shouldRunRuntimeTopology(context.existingTargetFiles),
    shouldRunFullOxlint: requiresFullOxlintClosure(context.targetFiles),
  };
  return collectScheduledFocusedStepResults(workerContext, dependencies);
}

export { requiresFullOxlintClosure } from '../../../guards/quality/verify-oxlint.mjs';
