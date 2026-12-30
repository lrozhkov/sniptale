import { createScopedQaContext, HARNESS_QA_SUITE } from '../composition/scope/qa-scope.mjs';
import { collectCurrentDiffContext } from '../runtime/scope/current-diff.helpers.mjs';
import { finishLocalVerification } from '../composition/checkpoint/focused/product-diagnostics.mjs';
import { collectHarnessStepResults } from '../composition/harness/execution/execution.mjs';
import { createHarnessState, writeHarnessState } from '../composition/harness/execution/state.mjs';
import { loadBaseline } from '../policy/baselines/shared-baseline.mjs';
import { isExecutedAsScript } from '../runtime/process/shared-cli.mjs';
import { assertQaResultContract, isBlockingQaStep } from '../composition/catalog/contract.mjs';
import { runObservedWrapper } from './observed/runner.mjs';

export async function runReleaseHarness({
  producerRunId,
  refreshRepositoryContext,
  contextCollector = collectCurrentDiffContext,
  harnessStepCollector = collectHarnessStepResults,
  baselineLoader = loadBaseline,
  stateWriter = writeHarnessState,
  executionContractAsserter = assertQaResultContract,
} = {}) {
  const collectContext = () => ({
    ...createScopedQaContext(contextCollector(), { suite: HARNESS_QA_SUITE }),
    baseline: baselineLoader(),
  });
  let context = collectContext();
  let repository;
  const result = await harnessStepCollector({
    context,
    refreshAfterFormat() {
      repository = refreshRepositoryContext?.();
      context = collectContext();
      return context;
    },
  });
  const verified = await finishLocalVerification(
    {
      context,
      executionMode: result.skipped ? 'no-targets' : 'default',
      steps: result.steps,
    },
    {
      contextCollector,
      repository,
      diagnose: !result.skipped && result.steps.some(isBlockingQaStep),
    }
  );
  const blocker = verified.steps.find(isBlockingQaStep);
  const observedResult = { ...verified, skipped: result.skipped && !blocker };
  executionContractAsserter({ wrapperId: 'qa:release-harness', result: observedResult });
  stateWriter(
    createHarnessState({
      context,
      success: !blocker,
      skipped: result.skipped && !blocker,
      errorMessage: blocker ? `${blocker.label} ${blocker.status}` : '',
      producerRunId,
    })
  );

  return observedResult;
}

if (isExecutedAsScript(import.meta.url)) {
  const outcome = await runObservedWrapper({
    wrapperId: 'qa:release-harness',
    label: 'QA release harness',
    blocking: true,
    execute: async ({ session }) =>
      runReleaseHarness({
        producerRunId: session.runId,
        refreshRepositoryContext: () => session.refreshRepositoryContext(),
      }),
  });
  process.exitCode = outcome.exitCode;
}
