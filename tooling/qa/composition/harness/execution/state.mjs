import { authenticBrowserResult, sealBrowserResult } from '../../../../test/e2e/bench/proof.mjs';
import {
  readRepositoryJson,
  resolveRepositoryWritePath,
} from '../../../policy/paths/repository-contained-paths.mjs';
import { writeAtomicProofJson } from '../../../proof/contracts/proof-input.mjs';

import {
  HARNESS_QA_GUIDANCE,
  createQaScopeFingerprint,
  isBrowserSpecFile,
} from '../../scope/qa-scope.mjs';
import {
  hasValidProducerRunId,
  requireProducerRunId,
} from '../../../proof/contracts/qa-proof-state-provenance.mjs';
import {
  createQaProofRuntimeIdentity,
  resolveQaProofRuntimeIdentityMismatch,
} from '../../../proof/contracts/qa-proof-runtime-identity.mjs';

export const HARNESS_STATE_PATH = '.tmp/qa/release-harness-state.json';
const HARNESS_WRAPPER_VERSION = 'qa-release-harness-v4';

function collectHarnessTargetFiles(context) {
  return [
    ...(context.harnessVerificationTargetFiles ??
      context.harnessTargetFiles ??
      context.targetFiles ??
      []),
  ];
}

function collectHarnessFingerprint(context) {
  return context.harnessFingerprint ?? createQaScopeFingerprint(collectHarnessTargetFiles(context));
}

export function createHarnessState({
  context,
  success,
  skipped = false,
  errorMessage = '',
  producerRunId,
}) {
  const targetFiles = collectHarnessTargetFiles(context);
  const state = {
    version: HARNESS_WRAPPER_VERSION,
    generatedAt: new Date().toISOString(),
    success,
    skipped,
    harnessFingerprint: collectHarnessFingerprint(context),
    targetFiles,
    ...createQaProofRuntimeIdentity(),
    errorMessage,
    producerRunId: requireProducerRunId(producerRunId),
  };
  return targetFiles.some(isBrowserSpecFile) ? sealBrowserResult('harness', state) : state;
}

export function writeHarnessState(state) {
  const destination = resolveRepositoryWritePath(process.cwd(), HARNESS_STATE_PATH);
  writeAtomicProofJson(destination, state);
}

export function readHarnessState() {
  try {
    return readRepositoryJson(process.cwd(), HARNESS_STATE_PATH);
  } catch {
    return null;
  }
}

export function assertFreshHarnessState(context, consumerLabel) {
  const targetFiles = collectHarnessTargetFiles(context);
  if (targetFiles.length === 0) {
    return;
  }

  const state = readHarnessState();
  const mismatchReason = resolveHarnessMismatchReason(state, context);
  if (!mismatchReason) {
    return { producerRunId: state.producerRunId, targetCount: targetFiles.length };
  }

  throw new Error(
    [
      `Run npm run qa:release-harness for changed tooling/** before ${consumerLabel}`,
      `(${mismatchReason}).`,
      HARNESS_QA_GUIDANCE,
    ].join(' ')
  );
}

function resolveHarnessMismatchReason(state, context) {
  if (!state) {
    return 'no release-harness state found';
  }

  if (state.version !== HARNESS_WRAPPER_VERSION) {
    return 'release-harness state version is stale';
  }
  if (!hasValidProducerRunId(state)) return 'release-harness state has no valid producer run ID';

  const runtimeMismatch = resolveQaProofRuntimeIdentityMismatch(
    state,
    createQaProofRuntimeIdentity()
  );
  if (runtimeMismatch) return `release-harness ${runtimeMismatch}`;

  if (state.success !== true || state.skipped !== false) {
    return state.success === false && state.errorMessage
      ? `last release-harness run failed: ${state.errorMessage}`
      : 'last release-harness run did not complete successfully';
  }

  if (state.harnessFingerprint !== collectHarnessFingerprint(context)) {
    return 'release-harness state fingerprint does not match current harness changes';
  }

  const stateTargets = JSON.stringify(state.targetFiles ?? []);
  const currentTargets = JSON.stringify(collectHarnessTargetFiles(context));
  if (stateTargets !== currentTargets) {
    return 'release-harness state target files do not match current harness changes';
  }

  if (
    collectHarnessTargetFiles(context).some(isBrowserSpecFile) &&
    !authenticBrowserResult('harness', state)
  ) {
    return 'unauthenticated tooling receipt';
  }
  return null;
}
