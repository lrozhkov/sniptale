import { createFailureStep, createSkippedStep } from '../focused-qa-results.mjs';
import { timeSyncStep } from '../../../runtime/observability/step-timing.helpers.mjs';
import {
  createHighRiskAmbiguousProofSteps,
  isHighRiskFocusedProofFile,
} from './high-risk-proof.mjs';
function createBlockedNewFileSteps(scope) {
  return [
    timeSyncStep(() =>
      createFailureStep('Unit tests', 'new coverage-eligible file has no local test owner', {
        stderr: `${scope.detail}\nAdd an adjacent test or focused coverage owner mapping.\n`,
      })
    ),
    timeSyncStep(() => createSkippedStep('Test coverage', 'blocked: missing local test owner')),
  ];
}

function createBlockedInvalidOwnerMapSteps(scope) {
  return [
    timeSyncStep(() =>
      createFailureStep('Unit tests', 'focused coverage owner map is invalid', {
        stderr: `${scope.detail}\nFix focused coverage owner mappings before running Vitest.\n`,
      })
    ),
    timeSyncStep(() => createSkippedStep('Test coverage', 'blocked: invalid owner map')),
  ];
}

export function createFocusedEarlyExitSteps({ codeFiles, focusedScope }) {
  if (focusedScope.verdict === 'block-new-file-no-owner') {
    return createBlockedNewFileSteps(focusedScope);
  }
  if (focusedScope.verdict === 'block-invalid-owner-map') {
    return createBlockedInvalidOwnerMapSteps(focusedScope);
  }
  if (focusedScope.verdict === 'defer-ambiguous-existing') {
    if (codeFiles.some(isHighRiskFocusedProofFile)) {
      return createHighRiskAmbiguousProofSteps(focusedScope);
    }
    return [
      createFailureStep('Unit tests', 'missing required product proof', {
        stderr: focusedScope.detail,
      }),
      createSkippedStep('Test coverage', 'blocked: missing product proof'),
    ];
  }
  return null;
}
