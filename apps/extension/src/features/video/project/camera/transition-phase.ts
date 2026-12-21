export const CAMERA_PHASE_PROJECT_SCHEMA_VERSION = 58;
/** Bound both parsing and materialization of retained pose records and phase slices. */
export const MAX_CAMERA_PROJECT_PHASE_UNITS = 262_144;

/** The part of an authored transition that remains in the camera layout clock. */
export interface CameraTransitionPhase {
  duration: number;
  slices: readonly { start: number; end: number; offset: number; rate: number }[];
}

/** Missing retained slices skip their elapsed phase when the next slice starts. */
export function cameraTransitionPhaseProgress(phase: CameraTransitionPhase, time: number): number {
  if (phase.duration <= 0) return 1;
  let elapsed = 0;
  for (const slice of phase.slices) {
    if (time < slice.start) return Math.min(1, elapsed / phase.duration);
    if (time < slice.end)
      return Math.min(1, (slice.offset + (time - slice.start) * slice.rate) / phase.duration);
    elapsed = slice.offset + (slice.end - slice.start) * slice.rate;
  }
  return 1;
}
