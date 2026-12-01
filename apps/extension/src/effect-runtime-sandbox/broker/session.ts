import { returnEffectRuntimeRetryInputs } from '../../contracts/effect-runtime/retry-inputs';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import {
  createEffectRuntimeFailure,
  getEffectRuntimeIdentity,
} from '../../contracts/effect-runtime/identity';
import type {
  EffectRuntimeFrameFailure,
  EffectRuntimeFrameResult,
  EffectRuntimeRendererResetCode,
  EffectRuntimeSceneResult,
  EffectRuntimeRenderRequest,
  EffectRuntimeWorkerMessage,
} from '../../contracts/effect-runtime/types';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime';
import { EffectRuntimePreparationError, prepareEffectRuntimeWorkerRequest } from './prepare-frame';
import { createEffectRuntimeDocumentCache } from './cache/documents';
import { createEffectRuntimeAssetSelectionCache } from './cache/asset-selections';
import { createEffectRuntimeDocumentVerifier } from './document-verifier';
import { parseEffectRuntimeRenderRequest } from './request-boundary';
import type { EffectRuntimeRequestParseResult } from './request-resolution';
import { closeEffectRuntimeWorkerRequestBitmaps } from './worker-message-boundary';
import { createEffectRuntimeWorkerSession } from './worker-request';
import type { EffectRuntimeWorkerLike } from './worker-startup';

export interface EffectRuntimeBrokerSession {
  execute(value: unknown): Promise<EffectRuntimeSceneResult>;
  snapshot(): { activeRequests: number; consecutiveFailures: number; circuitOpen: boolean };
}

interface SessionDependencies {
  compositionBackend?: 'gpu-scene' | 'gpu-scene-plan';
  prepare?(request: EffectRuntimeRenderRequest): Promise<EffectRuntimeWorkerMessage>;
  verifierWorkerFactory?(): EffectRuntimeWorkerLike;
  workerFactory(): EffectRuntimeWorkerLike;
}

interface SessionEpoch {
  readonly generation: number;
  hasFailureReporter: boolean;
  resetCause?: EffectRuntimeRendererResetCode;
}

interface SessionState {
  activeRequests: number;
  consecutiveFailures: number;
  epoch: SessionEpoch;
  startupFailureEpoch: SessionEpoch | null;
}

type SessionRenderer = Pick<
  ReturnType<typeof createEffectRuntimeWorkerSession>,
  'execute' | 'takeUnavailableFailure'
>;

export function createEffectRuntimeBrokerSession(
  dependencies: SessionDependencies
): EffectRuntimeBrokerSession {
  const state: SessionState = {
    activeRequests: 0,
    consecutiveFailures: 0,
    epoch: { generation: 0, hasFailureReporter: false },
    startupFailureEpoch: null,
  };
  const documentCache = createEffectRuntimeDocumentCache();
  const assetSelectionCache = createEffectRuntimeAssetSelectionCache();
  const documentVerifier = dependencies.verifierWorkerFactory
    ? createEffectRuntimeDocumentVerifier({
        workerFactory: dependencies.verifierWorkerFactory,
      })
    : undefined;
  const workerSession = createEffectRuntimeWorkerSession({
    onReset: (cause, unavailable) => {
      const retired = state.epoch;
      retired.resetCause = cause;
      if (unavailable && !retired.hasFailureReporter) state.startupFailureEpoch = retired;
      state.epoch = { generation: retired.generation + 1, hasFailureReporter: false };
      documentVerifier?.reset();
      documentCache.clear();
      assetSelectionCache.clear();
    },
    workerFactory: dependencies.workerFactory,
  });
  if (
    dependencies.compositionBackend === 'gpu-scene' ||
    dependencies.compositionBackend === 'gpu-scene-plan'
  ) {
    workerSession.preload();
    documentVerifier?.preload();
  }
  const parseRequest = (value: unknown) =>
    parseEffectRuntimeRenderRequest(value, documentCache, assetSelectionCache, {
      ...(documentVerifier ? { documentVerifier } : {}),
      getCacheEpoch: () => state.epoch.generation,
    });
  const renderer: SessionRenderer = {
    execute: workerSession.execute,
    takeUnavailableFailure(value) {
      if (state.startupFailureEpoch) {
        state.startupFailureEpoch.hasFailureReporter = true;
        state.startupFailureEpoch = null;
      }
      return workerSession.takeUnavailableFailure(value);
    },
  };
  return {
    execute: (value) => {
      if (workerSession.unavailable) {
        closeEffectRuntimeBitmaps(value);
        return Promise.resolve(renderer.takeUnavailableFailure(value));
      }
      return executeSessionRequest(value, dependencies, state, renderer, parseRequest);
    },
    snapshot: () => ({
      activeRequests: state.activeRequests,
      circuitOpen:
        workerSession.unavailable ||
        state.consecutiveFailures >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxConsecutiveFailures,
      consecutiveFailures: state.consecutiveFailures,
    }),
  };
}

async function executeSessionRequest(
  value: unknown,
  dependencies: SessionDependencies,
  state: SessionState,
  renderer: SessionRenderer,
  parseRequest: (value: unknown) => Promise<EffectRuntimeRequestParseResult>
): Promise<EffectRuntimeSceneResult> {
  if (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    ((value.kind === 'prepareGpuFrame' &&
      dependencies.compositionBackend !== 'gpu-scene' &&
      dependencies.compositionBackend !== 'gpu-scene-plan') ||
      (dependencies.compositionBackend === 'gpu-scene-plan' && value.kind !== 'prepareGpuFrame'))
  ) {
    closeEffectRuntimeBitmaps(value);
    return createEffectRuntimeFailure(value, 'inputRejected');
  }
  const unavailable = rejectUnavailableRequest(value, state);
  if (unavailable) return unavailable;
  state.activeRequests += 1;
  const epoch = state.epoch;
  const resetFailure = (identity: unknown): EffectRuntimeFrameFailure => {
    if (state.startupFailureEpoch === epoch) return renderer.takeUnavailableFailure(identity);
    const failure = createEffectRuntimeFailure(identity, epoch.resetCause ?? 'stale');
    if (epoch.resetCause === undefined) return failure;
    if (epoch.hasFailureReporter) return { ...failure, rendererReset: true };
    epoch.hasFailureReporter = true;
    return failure;
  };
  let request: EffectRuntimeRenderRequest | null = null;
  try {
    const parsed = await parseRequest(value);
    if (state.epoch !== epoch) {
      closeEffectRuntimeBitmaps(value);
      return resetFailure(value);
    }
    if (!parsed.ok) {
      if (parsed.failure.code === 'cacheMiss')
        return returnEffectRuntimeRetryInputs(value, parsed.failure.missingRef);
      closeEffectRuntimeBitmaps(value);
      if (parsed.failure.code !== 'circuitOpen' && parsed.failure.code !== 'stale')
        recordFailure(state);
      return parsed.failure;
    }
    request = parsed.request;
    const workerRequest = await prepareSessionWorkerRequest(request, dependencies);
    if (state.epoch !== epoch) {
      if (!('kind' in workerRequest)) closeEffectRuntimeWorkerRequestBitmaps(workerRequest);
      return resetFailure(request);
    }
    if ('kind' in workerRequest) {
      recordFailure(state);
      return workerRequest;
    }
    let admitted = false;
    const admit = () => {
      admitted = state.epoch === epoch;
      if (admitted) epoch.hasFailureReporter = true;
      return admitted;
    };
    const result =
      request.kind === 'prepareGpuFrame'
        ? await renderer.execute(workerRequest, 'gpu-scene', admit)
        : await renderer.execute(workerRequest, 'bitmap', admit);
    if (!admitted) return resetFailure(request);
    if (result.kind !== 'error') state.consecutiveFailures = 0;
    else if (result.code !== 'cacheMiss') recordFailure(state);
    return result;
  } catch {
    if (request) closeEffectRuntimeBitmaps(request.inputFrames);
    else closeEffectRuntimeBitmaps(value);
    if (state.epoch !== epoch) return resetFailure(request ?? value);
    recordFailure(state);
    return createEffectRuntimeFailure(request ?? getEffectRuntimeIdentity(value), 'crashed');
  } finally {
    state.activeRequests -= 1;
  }
}

function rejectUnavailableRequest(
  value: unknown,
  state: SessionState
): EffectRuntimeFrameResult | null {
  if (state.consecutiveFailures >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxConsecutiveFailures) {
    closeEffectRuntimeBitmaps(value);
    return createEffectRuntimeFailure(value, 'circuitOpen');
  }
  if (state.activeRequests < EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth) return null;
  closeEffectRuntimeBitmaps(value);
  recordFailure(state);
  return createEffectRuntimeFailure(value, 'queueDepthExceeded');
}

async function prepareSessionWorkerRequest(
  request: EffectRuntimeRenderRequest,
  dependencies: SessionDependencies
): Promise<EffectRuntimeWorkerMessage | EffectRuntimeFrameResult> {
  try {
    return await (dependencies.prepare ?? prepareEffectRuntimeWorkerRequest)(request);
  } catch (error) {
    closeEffectRuntimeBitmaps(request.inputFrames);
    return createEffectRuntimeFailure(
      request,
      error instanceof EffectRuntimePreparationError ? error.code : 'inputRejected'
    );
  }
}

function recordFailure(state: SessionState): void {
  state.consecutiveFailures = Math.min(
    EFFECT_RUNTIME_RESOURCE_LIMITS.maxConsecutiveFailures,
    state.consecutiveFailures + 1
  );
}
