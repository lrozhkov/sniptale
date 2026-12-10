import { returnEffectRuntimeRetryInputs } from '../../contracts/effect-runtime/retry-inputs';
import { closeEffectRuntimeBitmaps } from '../../contracts/effect-runtime/bitmap-lifetime';
import {
  createEffectRuntimeFailure,
  getEffectRuntimeIdentity,
} from '../../contracts/effect-runtime/identity';
import { isEffectRuntimeModelRequestKind } from '../../contracts/effect-runtime/types';
import type {
  EffectRuntimeFrameFailure,
  EffectRuntimeFrameResult,
  EffectRuntimeRendererResetCode,
  EffectRuntimeCommandResult,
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
  execute(value: unknown, modelAdmission?: ModelAdmission): Promise<EffectRuntimeCommandResult>;
  snapshot(): { activeRequests: number; consecutiveFailures: number; circuitOpen: boolean };
}

interface ModelAdmission {
  signal: AbortSignal;
  authorize?(): Promise<boolean>;
}

interface SessionDependencies {
  compositionBackend?: 'gpu-scene' | 'gpu-scene-plan';
  prepare?(request: EffectRuntimeRenderRequest): Promise<EffectRuntimeWorkerMessage>;
  verifierWorkerFactory?(): EffectRuntimeWorkerLike;
  workerFactory(): EffectRuntimeWorkerLike;
}

interface SessionEpoch {
  readonly generation: number;
  readonly workerReferences: Set<string>;
  hasFailureReporter: boolean;
  resetCause?: EffectRuntimeRendererResetCode;
  resetByModel?: true;
}

interface SessionState {
  activeRequests: number;
  modelPending: boolean;
  consecutiveFailures: number;
  epoch: SessionEpoch;
  startupFailureEpoch: SessionEpoch | null;
}

type SessionRenderer = Pick<
  ReturnType<typeof createEffectRuntimeWorkerSession>,
  'execute' | 'takeUnavailableFailure'
>;

function createSessionEpoch(generation: number): SessionEpoch {
  return { generation, workerReferences: new Set(), hasFailureReporter: false };
}

function isModelRequest(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    isEffectRuntimeModelRequestKind(value.kind)
  );
}

export function createEffectRuntimeBrokerSession(
  dependencies: SessionDependencies
): EffectRuntimeBrokerSession {
  const state: SessionState = {
    activeRequests: 0,
    modelPending: false,
    consecutiveFailures: 0,
    epoch: createSessionEpoch(0),
    startupFailureEpoch: null,
  };
  const documentCache = createEffectRuntimeDocumentCache();
  const assetSelectionCache = createEffectRuntimeAssetSelectionCache();
  let verificationGeneration = 0;
  const createVerifier = () =>
    dependencies.verifierWorkerFactory
      ? createEffectRuntimeDocumentVerifier({ workerFactory: dependencies.verifierWorkerFactory })
      : undefined;
  const documentVerifier = createVerifier();
  let modelVerifier: typeof documentVerifier;
  const workerSession = createEffectRuntimeWorkerSession({
    onReset: (cause, unavailable, advisory) => {
      const retired = state.epoch;
      retired.resetCause = cause;
      if (advisory) retired.resetByModel = true;
      if (unavailable && !retired.hasFailureReporter) state.startupFailureEpoch = retired;
      state.epoch = createSessionEpoch(retired.generation + 1);
      if (!advisory) {
        verificationGeneration++;
        documentVerifier?.reset();
        modelVerifier?.reset();
        documentCache.clear();
        assetSelectionCache.clear();
      }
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
  const parseRequest: ParseRequest = async (value, preparingModel) => {
    // One advisory verification uses an independent worker and deadline.
    if (preparingModel) modelVerifier ??= createVerifier();
    const verifier = preparingModel ? modelVerifier : documentVerifier;
    const parsed = await parseEffectRuntimeRenderRequest(
      value,
      documentCache,
      assetSelectionCache,
      {
        ...(verifier ? { documentVerifier: verifier } : {}),
        getCacheEpoch: () => verificationGeneration,
      }
    );
    if (preparingModel && !parsed.ok && parsed.failure.code === 'circuitOpen')
      return { ok: false, failure: createEffectRuntimeFailure(parsed.failure, 'circuitOpen') };
    return parsed;
  };
  const renderer: SessionRenderer = {
    execute: workerSession.execute,
    takeUnavailableFailure(value) {
      if (isModelRequest(value)) return createEffectRuntimeFailure(value, 'circuitOpen');
      if (state.startupFailureEpoch) {
        state.startupFailureEpoch.hasFailureReporter = true;
        state.startupFailureEpoch = null;
      }
      return workerSession.takeUnavailableFailure(value);
    },
  };
  return {
    execute: (value, modelAdmission) => {
      if (workerSession.unavailable) {
        closeEffectRuntimeBitmaps(value);
        return Promise.resolve(renderer.takeUnavailableFailure(value));
      }
      return executeSessionRequest(
        value,
        dependencies,
        state,
        renderer,
        parseRequest,
        modelAdmission
      );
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

type ParseRequest = (
  value: unknown,
  preparingModel: boolean
) => Promise<EffectRuntimeRequestParseResult>;
const retryRequiredFrame = Symbol();

async function executeSessionRequest(
  value: unknown,
  dependencies: SessionDependencies,
  state: SessionState,
  renderer: SessionRenderer,
  parseRequest: ParseRequest,
  modelAdmission?: ModelAdmission
): Promise<EffectRuntimeCommandResult> {
  const preparingModel = isModelRequest(value);
  const verifyingOnly =
    preparingModel &&
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    value.kind === 'verifyModelInputs';
  if (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    ((preparingModel && dependencies.compositionBackend !== 'gpu-scene') ||
      (value.kind === 'prepareGpuFrame' &&
        dependencies.compositionBackend !== 'gpu-scene' &&
        dependencies.compositionBackend !== 'gpu-scene-plan') ||
      (dependencies.compositionBackend === 'gpu-scene-plan' && value.kind !== 'prepareGpuFrame'))
  ) {
    closeEffectRuntimeBitmaps(value);
    return createEffectRuntimeFailure(value, 'inputRejected');
  }
  const admission = preparingModel ? modelAdmission : undefined;
  const interest = admission?.signal;
  if (
    preparingModel &&
    (interest?.aborted || state.modelPending || (!verifyingOnly && state.activeRequests !== 0))
  ) {
    closeEffectRuntimeBitmaps(value);
    return createEffectRuntimeFailure(value, 'stale');
  }
  const unavailable = rejectUnavailableRequest(value, state, verifyingOnly);
  if (unavailable) return unavailable;
  if (preparingModel) state.modelPending = true;
  else state.activeRequests += 1;
  try {
    const run = () =>
      executeAdmittedRequest(value, dependencies, state, renderer, parseRequest, {
        preparingModel,
        admission,
      });
    const result = await run();
    if (result !== retryRequiredFrame) return result;
    const retry = await run();
    return retry === retryRequiredFrame ? createEffectRuntimeFailure(value, 'stale') : retry;
  } finally {
    if (preparingModel) state.modelPending = false;
    else state.activeRequests -= 1;
  }
}

async function executeAdmittedRequest(
  value: unknown,
  dependencies: SessionDependencies,
  state: SessionState,
  renderer: SessionRenderer,
  parseRequest: ParseRequest,
  model: { preparingModel: boolean; admission: ModelAdmission | undefined }
): Promise<EffectRuntimeCommandResult | typeof retryRequiredFrame> {
  const { preparingModel, admission } = model;
  const interest = admission?.signal;
  const epoch = state.epoch;
  const resetFailure = (
    identity: unknown
  ): EffectRuntimeFrameFailure | typeof retryRequiredFrame => {
    if (!preparingModel && epoch.resetByModel) return retryRequiredFrame;
    if (state.startupFailureEpoch === epoch) return renderer.takeUnavailableFailure(identity);
    const failure = createEffectRuntimeFailure(identity, epoch.resetCause ?? 'stale');
    if (epoch.resetCause === undefined) return failure;
    if (epoch.hasFailureReporter) return { ...failure, rendererReset: true };
    if (!preparingModel) epoch.hasFailureReporter = true;
    return failure;
  };
  let request: EffectRuntimeRenderRequest | null = null;
  try {
    const parsed = await parseRequest(value, preparingModel);
    if (interest?.aborted) {
      closeEffectRuntimeBitmaps(value);
      return createEffectRuntimeFailure(value, 'stale');
    }
    const preserveRequiredRefusal =
      !preparingModel && epoch.resetByModel && !parsed.ok && parsed.failure.code !== 'stale';
    if (state.epoch !== epoch && !preserveRequiredRefusal) {
      closeEffectRuntimeBitmaps(value);
      return resetFailure(value);
    }
    if (!parsed.ok) {
      if (parsed.failure.code === 'cacheMiss')
        return returnEffectRuntimeRetryInputs(value, parsed.failure.missingRef);
      closeEffectRuntimeBitmaps(value);
      if (
        !preparingModel &&
        parsed.failure.code !== 'circuitOpen' &&
        parsed.failure.code !== 'stale'
      )
        recordFailure(state);
      return parsed.failure;
    }
    request = parsed.request;
    if (request.kind === 'verifyModelInputs') {
      if (Object.keys(request.inputFrames).length) {
        closeEffectRuntimeBitmaps(request.inputFrames);
        return createEffectRuntimeFailure(request, 'inputRejected');
      }
      return {
        ...getEffectRuntimeIdentity(request),
        kind: 'model-inputs-verified',
        acknowledged: {
          documentId: request.documentId,
          assetSelectionId: request.assetSelectionId,
        },
      };
    }
    const workerRequest = await prepareSessionWorkerRequest(request, dependencies, epoch);
    if (interest?.aborted) {
      if (!('kind' in workerRequest)) closeEffectRuntimeWorkerRequestBitmaps(workerRequest);
      return createEffectRuntimeFailure(request, 'stale');
    }
    if (state.epoch !== epoch) {
      if (!('kind' in workerRequest)) closeEffectRuntimeWorkerRequestBitmaps(workerRequest);
      return resetFailure(request);
    }
    if ('kind' in workerRequest) {
      if (!preparingModel) recordFailure(state);
      return workerRequest;
    }
    let admitted = false;
    const admit = () => {
      admitted =
        !interest?.aborted &&
        state.epoch === epoch &&
        (!preparingModel || state.activeRequests === 0);
      if (admitted && !preparingModel) epoch.hasFailureReporter = true;
      return admitted;
    };
    if (admission?.authorize && (!admit() || !(await admission.authorize()))) {
      closeEffectRuntimeWorkerRequestBitmaps(workerRequest);
      return createEffectRuntimeFailure(request, 'stale');
    }
    const result = preparingModel
      ? await renderer.execute(workerRequest, 'model', admit)
      : request.kind === 'prepareGpuFrame'
        ? await renderer.execute(workerRequest, 'gpu-scene', admit)
        : await renderer.execute(workerRequest, 'bitmap', admit);
    if (admitted && state.epoch === epoch) rememberWorkerReferences(epoch, request, result);
    if (interest?.aborted && (!admitted || result.kind === 'model-ready'))
      return createEffectRuntimeFailure(request, 'stale');
    if (!admitted) return resetFailure(request);
    if (!preparingModel) {
      if (result.kind !== 'error') state.consecutiveFailures = 0;
      else if (result.code !== 'cacheMiss') recordFailure(state);
    }
    return result;
  } catch {
    if (request) closeEffectRuntimeBitmaps(request.inputFrames);
    else closeEffectRuntimeBitmaps(value);
    if (state.epoch !== epoch) return resetFailure(request ?? value);
    if (!preparingModel) recordFailure(state);
    return createEffectRuntimeFailure(request ?? getEffectRuntimeIdentity(value), 'crashed');
  }
}

function rejectUnavailableRequest(
  value: unknown,
  state: SessionState,
  independent = false
): EffectRuntimeFrameResult | null {
  if (state.consecutiveFailures >= EFFECT_RUNTIME_RESOURCE_LIMITS.maxConsecutiveFailures) {
    closeEffectRuntimeBitmaps(value);
    return createEffectRuntimeFailure(value, 'circuitOpen');
  }
  if (independent || state.activeRequests < EFFECT_RUNTIME_RESOURCE_LIMITS.maxQueueDepth)
    return null;
  closeEffectRuntimeBitmaps(value);
  recordFailure(state);
  return createEffectRuntimeFailure(value, 'queueDepthExceeded');
}

function workerReferenceKey(request: EffectRuntimeRenderRequest) {
  return `${request.documentId}:${request.assetSelectionId}`;
}

function rememberWorkerReferences(
  epoch: SessionEpoch,
  request: EffectRuntimeRenderRequest,
  result: EffectRuntimeCommandResult
) {
  const key = workerReferenceKey(request);
  epoch.workerReferences.delete(key);
  if (result.kind === 'error') return;
  while (epoch.workerReferences.size >= 8) {
    const oldest = epoch.workerReferences.values().next().value;
    if (oldest === undefined) break;
    epoch.workerReferences.delete(oldest);
  }
  epoch.workerReferences.add(key);
}

async function prepareSessionWorkerRequest(
  request: EffectRuntimeRenderRequest,
  dependencies: SessionDependencies,
  epoch: SessionEpoch
): Promise<EffectRuntimeWorkerMessage | EffectRuntimeFrameResult> {
  try {
    // Verification can populate the broker cache while the physical worker remains cold.
    // Explicit full replacement and normal cache miss recovery still retain their authority.
    const known = epoch.workerReferences.has(workerReferenceKey(request));
    return await (dependencies.prepare ?? prepareEffectRuntimeWorkerRequest)(
      known
        ? request
        : { ...request, documentPayloadIncluded: true, assetSelectionPayloadIncluded: true }
    );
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
