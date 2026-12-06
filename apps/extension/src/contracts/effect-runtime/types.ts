import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';

import type { SerializedSvgVector } from './svg-vector';
import type { EffectRuntimeGpuResource, EffectRuntimeGpuPass } from './gpu-plan';

export const EFFECT_RUNTIME_PROTOCOL_VERSION = 7 as const;
/** Count bound shared by the physical Lottie model cache and its advisory demand planner. */
export const EFFECT_RUNTIME_MODEL_CACHE_ENTRIES = 8;
export const EFFECT_RUNTIME_SANDBOX_CONNECTION_FRAGMENT_KEY = 'connectionNonce' as const;
export const EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE = 'sniptale:effect-runtime:connect' as const;
export const EFFECT_RUNTIME_SANDBOX_READY_MESSAGE = 'sniptale:effect-runtime:ready' as const;
export const EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE = 'sniptale:effect-runtime:render' as const;
export const EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL = 'sniptale:effect-runtime:cancel-model' as const;
export const EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION =
  'sniptale:effect-runtime:model-awaiting-admission' as const;
export const EFFECT_RUNTIME_SANDBOX_RUN_MODEL = 'sniptale:effect-runtime:run-model' as const;
export const EFFECT_RUNTIME_WORKER_REQUEST = 'sniptale:effect-runtime:worker-request' as const;
export const EFFECT_RUNTIME_WORKER_MODEL_REQUEST =
  'sniptale:effect-runtime:worker-model-request' as const;
export const EFFECT_RUNTIME_WORKER_RESPONSE = 'sniptale:effect-runtime:worker-response' as const;
export const EFFECT_RUNTIME_WORKER_READY = 'sniptale:effect-runtime:worker-ready' as const;

export type EffectRuntimeErrorCode =
  | 'cacheMiss'
  | 'circuitOpen'
  | 'crashed'
  | 'inputRejected'
  | 'malformed'
  | 'mediaDecodeFailed'
  | 'outputRejected'
  | 'queueDepthExceeded'
  | 'resourceLimit'
  | 'stale'
  | 'timeout';

export type EffectRuntimeStartupFailureCode = 'crashed' | 'malformed';

export type EffectRuntimeRendererResetCode =
  | 'crashed'
  | 'malformed'
  | 'outputRejected'
  | 'stale'
  | 'timeout';

export interface EffectRuntimeFrameIdentity {
  effectInstanceId: string;
  requestId: string;
  sequenceId: number;
  snapshotId: string;
}

export interface EffectRuntimeVisualAssetPayload {
  byteLength: number;
  bytes: ArrayBuffer;
  id: string;
  kind: 'image' | 'svg';
  mimeType: string;
  sha256: string;
}

export interface EffectRuntimeFrameInput {
  bitmap: ImageBitmap;
  height: number;
  width: number;
}

export type EffectRuntimeFrameInputs = Partial<
  Record<'source' | 'from' | 'to', EffectRuntimeFrameInput>
>;

export interface EffectRuntimeDocumentReference {
  id: string;
  source?: string;
}

export interface EffectRuntimeAssetSelectionReference {
  assets?: EffectRuntimeVisualAssetPayload[];
  id: string;
}

export interface EffectRuntimeImmutablePayloads {
  assets: EffectRuntimeVisualAssetPayload[];
  documentSource: string;
}

export interface EffectRuntimeImmutableAcknowledgement {
  assetSelectionId: string;
  documentId: string;
}

export interface EffectRuntimeSceneScale {
  x: number;
  y: number;
}

interface EffectRuntimeFrameRequestFields extends EffectRuntimeFrameIdentity {
  controls: Record<string, number | string>;
  duration: number;
  fps: number;
  frameIndex: number;
  height: number;
  inputFrames: EffectRuntimeFrameInputs;
  progress: number;
  renderHeight: number;
  renderWidth: number;
  sceneScale?: EffectRuntimeSceneScale;
  time: number;
  width: number;
}

/** Parent-owned command. Immutable bytes stay lazy until a session needs them. */
export interface EffectRuntimeRenderCommand extends EffectRuntimeFrameRequestFields {
  assetSelectionRef: Pick<EffectRuntimeAssetSelectionReference, 'id'>;
  documentRef: Pick<EffectRuntimeDocumentReference, 'id'>;
  materializeImmutablePayloads(): Promise<EffectRuntimeImmutablePayloads>;
}

/** Exact protocol-v7 message crossing from the parent into the sandbox. */
export interface EffectRuntimeRenderMessage extends EffectRuntimeFrameRequestFields {
  assetSelectionRef: EffectRuntimeAssetSelectionReference;
  documentRef: EffectRuntimeDocumentReference;
  kind: 'renderFrame' | 'prepareGpuFrame' | 'prepareModel' | 'verifyModelInputs';
  protocolVersion: typeof EFFECT_RUNTIME_PROTOCOL_VERSION;
}

/** Broker-resolved request after immutable references have been validated. */
export interface EffectRuntimeRenderRequest extends EffectRuntimeFrameRequestFields {
  assets: EffectRuntimeVisualAssetPayload[];
  assetSelectionId: string;
  assetSelectionPayloadIncluded: boolean;
  document: AnimationTemplate;
  documentId: string;
  documentPayloadIncluded: boolean;
  kind: EffectRuntimeRenderMessage['kind'];
  protocolVersion: typeof EFFECT_RUNTIME_PROTOCOL_VERSION;
}

export interface EffectRuntimeWorkerImageAsset {
  bitmap: ImageBitmap;
  cacheKey: string;
  height: number;
  id: string;
  kind: 'image';
  mimeType: string;
  width: number;
}

export interface EffectRuntimeWorkerSvgAsset {
  cacheKey: string;
  height: number;
  id: string;
  kind: 'svg';
  mimeType: 'image/svg+xml';
  svgVector: SerializedSvgVector;
  width: number;
}

export type EffectRuntimeWorkerAsset = EffectRuntimeWorkerImageAsset | EffectRuntimeWorkerSvgAsset;

export interface EffectRuntimeWorkerAssetSelectionReference {
  assets?: Record<string, EffectRuntimeWorkerAsset>;
  id: string;
}

export interface EffectRuntimeWorkerDocumentReference {
  document?: AnimationTemplate;
  id: string;
}

/** Exact protocol-v7 broker-to-worker message. */
export interface EffectRuntimeWorkerMessage extends EffectRuntimeFrameRequestFields {
  assetSelectionRef: EffectRuntimeWorkerAssetSelectionReference;
  documentRef: EffectRuntimeWorkerDocumentReference;
  protocolVersion: typeof EFFECT_RUNTIME_PROTOCOL_VERSION;
  type: typeof EFFECT_RUNTIME_WORKER_REQUEST | typeof EFFECT_RUNTIME_WORKER_MODEL_REQUEST;
}

/** Worker-resolved request used by the interpreter. */
export interface EffectRuntimeWorkerRequest extends EffectRuntimeFrameRequestFields {
  assets: Record<string, EffectRuntimeWorkerAsset>;
  assetSelectionId: string;
  document: AnimationTemplate;
  documentId: string;
  protocolVersion: typeof EFFECT_RUNTIME_PROTOCOL_VERSION;
  type: EffectRuntimeWorkerMessage['type'];
}

export interface EffectRuntimeFrameSuccess extends EffectRuntimeFrameIdentity {
  acknowledged: EffectRuntimeImmutableAcknowledgement;
  bitmap: ImageBitmap;
  height: number;
  kind: 'frame';
  modelCache?: EffectRuntimeModelCacheReceipt;
  width: number;
}

export interface EffectRuntimeFrameFailure extends EffectRuntimeFrameIdentity {
  code: Exclude<EffectRuntimeErrorCode, 'cacheMiss'>;
  kind: 'error';
  /** Collateral failure from an earlier broker epoch after a renderer worker reset. */
  rendererReset?: true;
  /** Diagnostic cause of the first terminal worker startup refusal. */
  startupFailureCode?: EffectRuntimeStartupFailureCode;
}

export interface EffectRuntimeCacheMissFailure extends EffectRuntimeFrameIdentity {
  code: 'cacheMiss';
  kind: 'error';
  missingRef: 'assetSelection' | 'document';
  retryInputs?: EffectRuntimeFrameInputs;
}

export type EffectRuntimeFrameResult =
  | EffectRuntimeCacheMissFailure
  | EffectRuntimeFrameFailure
  | EffectRuntimeFrameSuccess;

/** Readiness in the addressed worker. This operation never transfers a raster. */
export interface EffectRuntimeModelReady extends EffectRuntimeFrameIdentity {
  acknowledged: EffectRuntimeImmutableAcknowledgement;
  kind: 'model-ready';
  modelCache?: EffectRuntimeModelCacheReceipt;
}

/** The physical worker invalidates older readiness on eviction and orders its completed replies. */
export interface EffectRuntimeModelCacheReceipt {
  revision: number;
  sequence: number;
}

export interface EffectRuntimeModelInputsVerified extends EffectRuntimeFrameIdentity {
  acknowledged: EffectRuntimeImmutableAcknowledgement;
  kind: 'model-inputs-verified';
}

export type EffectRuntimeModelVerificationResult =
  | EffectRuntimeCacheMissFailure
  | EffectRuntimeFrameFailure
  | EffectRuntimeModelInputsVerified;

export function isEffectRuntimeModelRequestKind(
  kind: unknown
): kind is 'prepareModel' | 'verifyModelInputs' {
  return kind === 'prepareModel' || kind === 'verifyModelInputs';
}

export type EffectRuntimeModelPreparationResult =
  | EffectRuntimeCacheMissFailure
  | EffectRuntimeFrameFailure
  | EffectRuntimeModelReady;

/** Reserve the ready sandbox until its first foreground use, or allow immediate adoption. */
export type EffectRuntimeWarmAdoptionGate = () => boolean | 'reserved';

export interface EffectRuntimeModelUseSchedule {
  readonly revision: object;
  readonly firstUse: number;
  readonly fps: number;
  observedTime(): number;
  readonly uses: readonly { effectInstanceId: string; start: number; end: number }[];
}

export interface EffectRuntimeSandboxExecutor {
  /** Opt in to canonical Lottie-frame reuse. Retire this token on failure/reset; omit after disposal. */
  readonly gpuFrameReuseContext?: object | undefined;
  /** Current physical model owner, which can change independently of retained parent pixels. */
  readonly modelPreparationContext?: object | undefined;

  /** The session owner bounds aggregate active requests; omission retains serial preparation. */
  readonly maximumConcurrentPreparationRequests?: 1 | 2;
  /** Concurrent GPU preparations return independently owned resources, including bitmap fallback. */
  readonly maximumGpuFramesInFlight?: 2;
  /** Independent frames in one advisory cohort; this does not increase queue concurrency. */
  readonly maximumWarmFrames?: 4;
  dispose(): void;
  /** Borrow isolated preparation. A caller gate permits later handoff at its intended frame boundary; omission retains startup-only handoff. */
  createWarmExecutor?(
    canAdopt?: EffectRuntimeWarmAdoptionGate
  ): EffectRuntimeSandboxExecutor | undefined;
  /** Borrow already resident models for advisory pixels. No session startup or immutable-input retry. */
  borrowResidentFrameExecutor?(
    requests: readonly EffectRuntimeRenderCommand[],
    admit: () => boolean
  ): EffectRuntimeSandboxExecutor | undefined;
  /** Prepare readiness without a frame; startup refusal lasts until this executor is replaced. */
  preload?(): void;
  /** Verify immutable inputs in the current broker without starting physical renderer work. */
  verifyModelInputs?(
    request: EffectRuntimeRenderCommand,
    signal?: AbortSignal
  ): Promise<EffectRuntimeModelVerificationResult> | undefined;
  /** The current immutable scene declares the physical model-use intervals, even without a load. */
  observeModelUses?(schedule: Omit<EffectRuntimeModelUseSchedule, 'firstUse'>): void;
  /** A recent successful physical receipt can retire matching preparation demand. */
  hasPreparedModel?(request: EffectRuntimeRenderCommand): boolean;
  /** Offer a checked model to an available executor. Undefined leaves admission pending. */
  prepareModel?(
    request: EffectRuntimeRenderCommand,
    signal?: AbortSignal,
    schedule?: EffectRuntimeModelUseSchedule
  ): Promise<EffectRuntimeModelPreparationResult> | undefined;
  /** A local signal can refuse queued work before transfer; submitted results must still drain. */
  prepareGpuFrame?(
    request: EffectRuntimeRenderCommand,
    signal?: AbortSignal
  ): Promise<EffectRuntimeSceneResult>;
  renderFrame(request: EffectRuntimeRenderCommand): Promise<EffectRuntimeFrameResult>;
}

export interface EffectRuntimeWorkerResponseEnvelope {
  result: EffectRuntimeWorkerResult;
  type: typeof EFFECT_RUNTIME_WORKER_RESPONSE;
}

/** Worker output. The broker forwards bounded plans only on a negotiated scene connection. */
export type EffectRuntimeSceneResult = EffectRuntimeFrameResult | EffectRuntimeGpuPlanResult;
export type EffectRuntimeCommandResult =
  | EffectRuntimeSceneResult
  | EffectRuntimeModelReady
  | EffectRuntimeModelInputsVerified;
export type EffectRuntimeWorkerResult = EffectRuntimeFrameResult | EffectRuntimeModelReady;

/** Closed evaluated data. Each receiver checks identity, dimensions, operations and resources. */
export interface EffectRuntimeGpuPlanResult extends EffectRuntimeFrameIdentity {
  kind: 'gpu-plan';
  acknowledged: EffectRuntimeImmutableAcknowledgement;
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  resources: EffectRuntimeGpuResource[];
  passes: EffectRuntimeGpuPass[];
  rootPass: number;
  inputResources: Partial<Record<'source' | 'from' | 'to', number>>;
}
