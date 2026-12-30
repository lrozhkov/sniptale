import { runDependencyGraphCheck } from '../../../analysis/dependency-graph/dependency-graph-runner.mjs';
import {
  createFailureStep,
  createOkStep,
  createProcessStep,
} from '../../checkpoint/focused-qa-results.mjs';
import { FULL_TYPECHECK_PROJECT_IDS } from '../../../proof/typecheck/typecheck-project-map.mjs';
import {
  createTypecheckStateFingerprint,
  recordSuccessfulTypecheck,
  resolveReusableTypecheckState,
} from '../../../proof/typecheck/verify-typecheck-cache.mjs';
import { runTypecheck } from '../../../proof/typecheck/execution/check.mjs';
import {
  measureAsyncStep,
  measureSyncStep,
} from '../../../runtime/observability/step-timing.helpers.mjs';
export { collectUnitTestAndCoverageStepResults } from './unit-test-steps.mjs';

function createBoundaryStepResult(boundaryResult, durationMs) {
  if (boundaryResult.exitCode !== 0) {
    return createFailureStep('Dependency boundaries', 'failed', {
      stderr: boundaryResult.output ? `${boundaryResult.output}\n` : '',
      durationMs,
    });
  }

  return {
    ...createOkStep('Dependency boundaries'),
    durationMs,
  };
}

function createCycleStepResult(cycles, durationMs) {
  if (cycles.length > 0) {
    return createFailureStep('Cycles', 'circular dependencies found', {
      stderr: [
        'Circular dependencies found:\n\n',
        ...cycles.map((cycle) => `- ${cycle.join(' -> ')}\n`),
      ].join(''),
      durationMs,
    });
  }

  return {
    ...createOkStep('Cycles'),
    durationMs,
  };
}

export async function collectDependencyGraphStepResults({
  graphRunner = runDependencyGraphCheck,
} = {}) {
  const { durationMs, value: graphResult } = await measureAsyncStep(() => graphRunner());
  const boundaryStep = createBoundaryStepResult(graphResult.boundary, durationMs);
  if (graphResult.extraction) {
    const { parsed, reused } = graphResult.extraction;
    boundaryStep.detail = `graph syntax: parsed=${parsed}; reused=${reused}`;
  }
  return [boundaryStep, createCycleStepResult(graphResult.cycles, durationMs)];
}

export async function collectBoundaryCheckStepResult({ targetFiles }) {
  const [boundaryStep] = await collectDependencyGraphStepResults({ targetFiles });
  return boundaryStep;
}

export async function collectCycleCheckStepResult({ targetFiles }) {
  const [, cycleStep] = await collectDependencyGraphStepResults({ targetFiles });
  return cycleStep;
}

export function collectTypecheckStepResult({ checkerCount, targetFiles }) {
  const startedAtMs = Date.now();
  const reusableTypecheckState = resolveReusableTypecheckState({
    checkedProjectIds: FULL_TYPECHECK_PROJECT_IDS,
    mode: 'full',
    targetFiles,
  });

  if (reusableTypecheckState.matched) {
    return {
      ...createOkStep('Typecheck', `reused ${reusableTypecheckState.source} workspace state`),
      durationMs: Date.now() - startedAtMs,
    };
  }

  const snapshot = createTypecheckStateFingerprint({ targetFiles });
  const { durationMs, value: typecheckResult } = measureSyncStep(() =>
    runTypecheck({ checkerCount, mode: 'full', targetFiles })
  );
  const step = createProcessStep('Typecheck', typecheckResult);
  if (step.status === 'failed') return { ...step, durationMs };

  recordSuccessfulTypecheck({
    snapshot,
    checkedProjectIds: typecheckResult.checkedProjectIds,
    mode: typecheckResult.typecheckMode,
    targetFiles,
    source: 'full-verify',
  });
  return {
    ...createOkStep(
      'Typecheck',
      `typescript=${typecheckResult.typecheckToolVersion}; ` +
        `checkers=${typecheckResult.typecheckCheckerCount}`
    ),
    durationMs,
  };
}
