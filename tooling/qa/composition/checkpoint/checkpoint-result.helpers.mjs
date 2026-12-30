import { selectedBrowserAdmission } from '../../../test/e2e/selected-proof.mjs';
import { createCheckpointState, writeCheckpointState } from './verify-checkpoint.state.helpers.mjs';
import { assertQaResultContract, isBlockingQaStep } from '../catalog/contract.mjs';

export function persistCheckpointResult(
  candidate,
  {
    producerRunId,
    contractValidator = assertQaResultContract,
    stateWriter = writeCheckpointState,
  } = {}
) {
  const selected = selectedBrowserAdmission(candidate.context);
  if (selected) candidate = { ...candidate, steps: [...candidate.steps, selected.step] };
  const blocker = candidate.steps.find(isBlockingQaStep);
  const result = blocker ? { ...candidate, readyForBuild: false, skipped: false } : candidate;
  contractValidator({ wrapperId: 'qa:checkpoint', result });
  stateWriter(
    createCheckpointState({
      context: result.context,
      success: !blocker,
      errorMessage: blocker ? `${blocker.label} ${blocker.status}` : '',
      skipped: result.skipped,
      selectedBrowser: selected?.evidence,
      producerRunId,
    })
  );
  return result;
}

export function createSkippedCheckpointResult(context, steps, { readyForBuild = false } = {}) {
  return {
    context,
    executionMode: readyForBuild ? 'harness-only' : 'no-targets',
    readyForBuild,
    skipped: !readyForBuild,
    steps,
  };
}

export function createBlockedCheckpointResult(context, steps, executionMode = 'product') {
  return {
    context,
    executionMode,
    readyForBuild: false,
    skipped: false,
    steps,
  };
}

export function createNoProductCheckpointResult({
  context,
  formatStep,
  harnessFreshnessStep,
  hasHarnessTargets,
}) {
  const steps = [formatStep, harnessFreshnessStep].filter(Boolean);
  return createSkippedCheckpointResult(context, steps, {
    readyForBuild: hasHarnessTargets,
  });
}

export function createReadyCheckpointResult({ context, steps }) {
  return {
    context,
    executionMode: 'product',
    readyForBuild: true,
    skipped: false,
    steps,
  };
}

export function createCheckpointPrerequisiteResult(prerequisites, hasHarnessTargets) {
  const { context } = prerequisites;
  const executionMode =
    context.targetFiles.length > 0 ? 'product' : hasHarnessTargets ? 'harness-only' : 'no-targets';
  if (prerequisites.blockedSteps) {
    return createBlockedCheckpointResult(context, prerequisites.blockedSteps, executionMode);
  }
  if (context.targetFiles.length > 0) return null;
  return createNoProductCheckpointResult({
    context,
    formatStep: prerequisites.formatStep,
    hasHarnessTargets,
    harnessFreshnessStep: prerequisites.harnessFreshnessStep,
  });
}
