import type { GpuPreviewPhase } from '../../features/video/composition/canvas/gpu-preview-types';

/** Observational wall-clock phases; intervals can overlap and are not additive GPU timings. */
export type PreviewPerformancePhase =
  | 'request'
  | 'prepare'
  | 'capture'
  | 'sourceReadWait'
  | 'sourceAcquire'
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

/** No lease or scheduler authority is transferred to this optional diagnostic receiver. */
export type PreviewPerformanceObserver = {
  (phase: PreviewPerformancePhase): ((outcome: PreviewPerformanceOutcome) => void) | undefined;
  /** Request a nonblocking, rate-limited device measurement; undefined duration is unavailable. */
  sampleGpuWork?(): ((gpuMs: number | undefined) => void) | undefined;
  recordGpuAllocation?(bytes: number): void;
};
