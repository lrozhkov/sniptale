import type {
  GpuPreviewDeviceTiming,
  GpuPreviewFenceState,
  GpuPreviewPhase,
  GpuPreviewPresentationMode,
} from '../../features/video/composition/canvas/gpu-preview-types';

/** Observational wall-clock phases; intervals can overlap and are not additive GPU timings. */
export type PreviewPerformancePhase =
  | 'request'
  | 'prepare'
  | 'capture'
  | 'sourceReadWait'
  | 'sourceAcquire'
  | 'sequenceDecode'
  | 'sequenceDraw'
  | 'sequenceFilter'
  | 'inputs'
  | 'admission'
  | 'render'
  | 'ready'
  | 'publish'
  | 'gpuSetup'
  | 'gpuCompletion'
  | 'annotationFrame'
  | 'annotationModel'
  | GpuPreviewPhase;

export type PreviewPerformanceOutcome = 'completed' | 'discarded' | 'aborted' | 'failed';
export type PreviewGpuTransferKind = 'upload' | 'texture';
/** Plane counts describe handoff to publication. A later Canvas read is counted separately. */
export type SequenceFilterRoute =
  | 'plane'
  | 'planeFallback'
  | 'gpu'
  | 'software'
  | 'deviceFallback'
  | 'budgetFallback'
  | 'shared';
export type PreviewGlTransitionFixedSide = 'prepared-hit' | 'on-demand-reuse' | 'no-reuse';
export type PreviewGlTransitionPrepare = 'prepared' | 'skipped';
export type PreviewGpuBarrier = 'fence' | 'validation';
export type PreviewGpuBarrierOutcome = 'completed' | 'failed';
export type PreviewGpuBarrierGate = 'fence' | 'validation' | 'both';
export type PreviewGpuDeviceWorkStatus = 'measured' | 'pending' | 'unavailable' | 'unsampled';
export type PreviewGpuFenceState = GpuPreviewFenceState;
export type PreviewGpuDeviceTiming = GpuPreviewDeviceTiming;
export type PreviewGpuPresentationMode = GpuPreviewPresentationMode;
type PreviewGpuFrameTransfers = {
  uploads: number;
  uploadBytes: number;
  textures: number;
  textureBytes: number;
};

type PreviewGpuFrameHandle = {
  fenceState?(state: PreviewGpuFenceState): void;
  barrier(barrier: PreviewGpuBarrier, outcome: PreviewGpuBarrierOutcome): void;
  deviceWork(gpuMs: number | undefined, timing?: PreviewGpuDeviceTiming): void;
  /** Measure CPU synchronous offscreen-bitmap handoff for this exact frame. */
  beginHandoff?(): ((outcome: PreviewGpuBarrierOutcome) => void) | undefined;
  /** Measure CPU synchronous visible publication receipt for this exact frame. */
  beginPublish?(): ((outcome: PreviewGpuBarrierOutcome) => void) | undefined;
  finish?(outcome: PreviewPerformanceOutcome): void;
};

/** No lease or scheduler authority is transferred to this optional diagnostic receiver. */
export type PreviewPerformanceObserver = {
  (phase: PreviewPerformancePhase): ((outcome: PreviewPerformanceOutcome) => void) | undefined;
  /** Request a nonblocking, rate-limited device measurement; undefined duration is unavailable. */
  sampleGpuWork?(): ((gpuMs: number | undefined) => void) | undefined;
  /** Read current wall-clock time relative to the active recording origin, or undefined if inactive. */
  readTimeMs?(): number | undefined;
  /** Observe same-frame queue fence, validation, backlog, and bound device work. */
  beginGpuFrame?(options: {
    priorOutstanding: number;
    deviceWorkSampled: boolean;
    resultTime?: number;
    deviceKey?: object;
    transfers?: PreviewGpuFrameTransfers;
    presentationMode?: PreviewGpuPresentationMode;
    acquireTextureAtMs?: number;
    acquireTextureMs?: number;
    workingWidth?: number;
    workingHeight?: number;
  }): PreviewGpuFrameHandle | undefined;
  recordGpuAllocation?(bytes: number): void;
  recordSequenceFilter?(route: SequenceFilterRoute, width: number, height: number): void;
  recordGpuTransfer?(kind: PreviewGpuTransferKind, bytes: number): void;
  recordGlTransitionFrame?(
    fixedSide: PreviewGlTransitionFixedSide,
    workingWidth: number,
    workingHeight: number
  ): void;
  recordGlTransitionPrepare?(outcome: PreviewGlTransitionPrepare): void;
};
