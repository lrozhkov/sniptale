import { isBoundedNumber, isRecord } from '../validation/primitives';

export const MOTION_BLUR_PHASES = ['enter', 'exit', 'link'] as const;
export type MotionBlurPhase = (typeof MOTION_BLUR_PHASES)[number];
export interface MotionBlurSetting {
  enabled: boolean;
  strength: number;
}
export const blurStrength = { min: 0, max: 1, step: 0.01, unit: 'fraction', initial: 0.5 } as const;
export const defaultMotionBlur: MotionBlurSetting = {
  enabled: false,
  strength: blurStrength.initial,
};
export type MotionBlurPhases = Partial<Record<MotionBlurPhase, MotionBlurSetting>>;
/** Scalar edits merge inside the current project updater. */
export interface MotionBlurPhaseEdit {
  phase: MotionBlurPhase;
  enabled?: boolean;
  strength?: number;
}

/** Shared authored admission for one motion blur setting; missing values remain absent. */
export function parseMotionBlurSetting(value: unknown): MotionBlurSetting | undefined | null {
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    typeof value['enabled'] !== 'boolean' ||
    !isBoundedNumber(value['strength'], blurStrength.min, blurStrength.max)
  )
    return null;
  return { enabled: value['enabled'], strength: value['strength'] };
}

/** Shared authored admission; missing settings remain absent and disabled values retain strength. */
export function parseMotionBlurPhases(value: unknown): MotionBlurPhases | undefined | null {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const result: MotionBlurPhases = {};
  for (const phase of MOTION_BLUR_PHASES) {
    const setting = parseMotionBlurSetting(value[phase]);
    if (setting === undefined) continue;
    if (setting === null) return null;
    result[phase] = setting;
  }
  return result;
}

/** Explicit sparse phases override the legacy scalar; absence retains legacy presentation. */
export function motionBlurPhaseSetting(
  phases: MotionBlurPhases | undefined,
  phase: MotionBlurPhase,
  legacy = 0
): MotionBlurSetting {
  return (
    phases?.[phase] ?? {
      enabled: phases === undefined && legacy > 0,
      strength: phases === undefined && legacy > 0 ? legacy : blurStrength.initial,
    }
  );
}

/** Retain untouched current phases and materialize legacy values only after a real edit. */
export function editMotionBlurPhase(
  phases: MotionBlurPhases | undefined,
  legacy: number,
  edit: MotionBlurPhaseEdit
): MotionBlurPhases | undefined | null {
  if (
    !MOTION_BLUR_PHASES.some((phase) => phase === edit.phase) ||
    (edit.enabled !== undefined && typeof edit.enabled !== 'boolean') ||
    (edit.strength !== undefined &&
      !isBoundedNumber(edit.strength, blurStrength.min, blurStrength.max)) ||
    (edit.enabled === undefined && edit.strength === undefined)
  )
    return null;
  const current = motionBlurPhaseSetting(phases, edit.phase, legacy);
  const next = {
    ...current,
    ...(edit.enabled === undefined ? {} : { enabled: edit.enabled }),
    ...(edit.strength === undefined ? {} : { strength: edit.strength }),
  };
  if (next.enabled === current.enabled && next.strength === current.strength) return phases;
  const retained =
    phases ??
    Object.fromEntries(
      MOTION_BLUR_PHASES.map((phase) => [phase, motionBlurPhaseSetting(undefined, phase, legacy)])
    );
  return { ...retained, [edit.phase]: next };
}
