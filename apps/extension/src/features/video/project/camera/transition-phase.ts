import { MAX_CAMERA_HIDDEN_RANGES } from './visibility';

export const CAMERA_PHASE_PROJECT_SCHEMA_VERSION = 58;
/** Bound both parsing and materialization of retained pose records and phase slices. */
export const MAX_CAMERA_PROJECT_PHASE_UNITS = 262_144;

interface CameraPhaseBudgetClip {
  type: string;
  cameraTiming?: { timeDomain?: 'result' };
  cameraHiddenRanges?: readonly unknown[];
  cameraPositions?: readonly { phase?: CameraTransitionPhase }[];
}

function retainedCameraUnits(clip: CameraPhaseBudgetClip) {
  if (clip.type !== 'VIDEO' || clip.cameraTiming?.timeDomain !== 'result') return 0;
  const ranges = clip.cameraHiddenRanges?.length ?? 0;
  let units = ranges > MAX_CAMERA_HIDDEN_RANGES ? ranges : 0;
  for (const position of clip.cameraPositions ?? []) {
    if (position.phase) units += 1 + position.phase.slices.length;
  }
  return units;
}

/** Use the durable camera budget before a clip-copy operation changes editor state. */
export function canCopyProjectCameraData(
  clips: readonly CameraPhaseBudgetClip[],
  copies: readonly CameraPhaseBudgetClip[]
) {
  const additional = copies.reduce((units, clip) => units + retainedCameraUnits(clip), 0);
  return additional === 0 || isProjectCameraDataWithinBudget(clips, additional);
}

export function isProjectCameraDataWithinBudget(
  clips: readonly CameraPhaseBudgetClip[],
  initialUnits = 0
) {
  if (initialUnits > MAX_CAMERA_PROJECT_PHASE_UNITS) return false;
  let units = initialUnits;
  for (const clip of clips) {
    units += retainedCameraUnits(clip);
    if (units > MAX_CAMERA_PROJECT_PHASE_UNITS) return false;
  }
  return true;
}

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
