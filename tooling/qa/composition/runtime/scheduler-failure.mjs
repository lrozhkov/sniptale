import { LocalLaneFailure } from '../../runtime/workers/lane-worker-contract.mjs';
import { projectExecutionLabels } from '../catalog/catalog.mjs';

function focusedLightFailure(fail, block) {
  const otherLanes = new Set(['Typecheck', 'Dependency boundaries', 'Cycles']);
  return {
    qualitySteps: [
      fail('Changed-line readability'),
      block('Dead commented code'),
      block('Structural risk'),
      ...projectExecutionLabels('focused-guardrail')
        .filter((label) => label !== 'Logging policy')
        .map(block),
    ],
    // The usual assembly replaces both owner placeholders with their own results.
    triggeredStaticSteps: projectExecutionLabels('focused-triggered')
      .filter((label) => !otherLanes.has(label))
      .map(block),
    policySteps: [],
  };
}

function fullLightFailure({ releaseMode, excludedControlLabels = [] }, fail, block) {
  const excluded = new Set(excludedControlLabels);
  return {
    formatStep: releaseMode ? block('Format') : null,
    lineLengthStep: excluded.has('Changed-line readability')
      ? null
      : block('Changed-line readability'),
    repositoryReadabilityStep:
      releaseMode && !excluded.has('Repository readability')
        ? block('Repository readability')
        : null,
    deadCommentedCodeStep: fail('Dead commented code'),
    structuralRiskStep: excluded.has('Structural risk') ? null : block('Structural risk'),
    namingStep: block('Naming'),
    violationSteps: projectExecutionLabels('release-guardrail')
      .filter((label) => label !== 'Logging policy' && !excluded.has(label))
      .map(block),
    i18nStep: block('i18n'),
    designSystemStep: block('Design system'),
  };
}

// Associate one failure with the lost lane. Its other obligations never
// acquire evidence. Keep the normal owners, projections and ordering.
export function collectLaneFailure(error, mode, lane, context) {
  if (!(error instanceof LocalLaneFailure)) return null;
  const summary = `${lane} ${error.message}`;
  const fail = (label) => ({ label, status: 'failed', summary });
  const block = (label) => ({ label, status: 'blocked', detail: `No result from ${lane} worker.` });
  if (lane === 'typecheck') return { typecheckStep: fail('Typecheck') };
  if (mode === 'harness') {
    if (lane === 'static')
      return { steps: [fail('QA composition integrity'), block('Dependency admission')] };
    if (lane === 'oxlint') return { oxlintStep: fail('Oxlint') };
    if (lane === 'tests') return { unitTestStep: fail('Unit tests') };
    return null;
  }
  if (lane === 'tests') return { testSteps: [fail('Unit tests'), block('Test coverage')] };
  if (lane === 'appOwners') return { ownerStep: fail('App-core owners') };
  if (lane === 'targetPaths') return { ownerStep: fail('Target-only paths') };
  if (lane === 'lint') {
    return {
      oxlintStep: fail('Oxlint'),
      loggingStep: block('Logging policy'),
      securityStep: block('HTML sanitizer ownership'),
    };
  }
  if (lane === 'graph') {
    return {
      dependencySteps: [fail('Dependency boundaries'), block('Cycles')],
      deadExportsStep: block('Dead exports'),
    };
  }
  if (lane !== 'light') return null;
  return mode === 'focused'
    ? focusedLightFailure(fail, block)
    : fullLightFailure(context, fail, block);
}
