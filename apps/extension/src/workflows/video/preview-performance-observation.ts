/** Observational wall-clock phases; intervals can overlap and are not additive GPU timings. */
export type PreviewPerformancePhase =
  | 'request'
  | 'prepare'
  | 'capture'
  | 'inputs'
  | 'admission'
  | 'render'
  | 'ready'
  | 'publish'
  | 'gpuSetup'
  | 'gpuCompletion'
  | 'annotationFrame'
  | 'annotationModel';

export type PreviewPerformanceOutcome = 'completed' | 'discarded' | 'aborted' | 'failed';

/** No lease or scheduler authority is transferred to this optional diagnostic receiver. */
export type PreviewPerformanceObserver = (
  phase: PreviewPerformancePhase
) => ((outcome: PreviewPerformanceOutcome) => void) | undefined;
