import {
  defaultVirtualCamera,
  parseVirtualCamera,
  interpolateVirtualCamera,
  type VirtualCamera,
} from './virtual-camera';
import { perspectiveFields, depthFields } from '@sniptale/runtime-contracts/video/spatial';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

export type CameraBackgroundZoomBehavior = 'fixed' | 'follow-video' | 'window' | 'content';

/** Admit only the authored camera modes supported by both renderers. */
export function parseCameraBackgroundZoomBehavior(
  value: unknown
): CameraBackgroundZoomBehavior | null {
  return value === 'window' || value === 'content' || value === 'fixed' || value === 'follow-video'
    ? value
    : null;
}

/** Shared window policy; each editor resolves its own topology and effective background state. */
export function resolveCameraWindowWeight(
  behavior: CameraBackgroundZoomBehavior | undefined,
  follows: boolean,
  spatial: boolean
): 'window' | 'content' | 'spatial' {
  if (behavior === 'window' || follows) return 'window';
  return behavior === 'content' || !spatial ? 'content' : 'spatial';
}

/** Explicit cursor composition; omission preserves previously authored camera behavior. */
export interface CursorCompositionSettings {
  mode: 'off' | 'orbit' | 'left' | 'right';
  amount: number;
  smoothness: number;
}

/** Cursor composition keeps one focal strength across renderer and interval proof. */
export const CURSOR_COMPOSITION_PERSPECTIVE_STRENGTH = 1;

export const DEFAULT_CURSOR_COMPOSITION: CursorCompositionSettings = {
  mode: 'orbit',
  amount: 0.5,
  smoothness: 0.6,
};

/** Admit complete settings at workspace, history, and import boundaries. */
export function parseCursorCompositionSettings(
  value: unknown
): CursorCompositionSettings | null | undefined {
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    (value['mode'] !== 'off' &&
      value['mode'] !== 'orbit' &&
      value['mode'] !== 'left' &&
      value['mode'] !== 'right') ||
    !bounded(value['amount'], 0, 1) ||
    !bounded(value['smoothness'], 0, 1)
  )
    return null;
  return { mode: value['mode'], amount: value['amount'], smoothness: value['smoothness'] };
}

/** Determine disposable spatial admission without changing saved manual angles. */
export function hasCursorComposition(value: CursorCompositionSettings | undefined): boolean {
  return value !== undefined && value.mode !== 'off' && value.amount > 0;
}

export type CameraPerspective =
  | ManualPerspective
  | {
      enabled: true;
      camera: VirtualCamera;
      rotateX?: never;
      rotateY?: never;
      rotateZ?: never;
      strength?: never;
    };

export interface ManualPerspective {
  camera?: never;
  enabled: boolean;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  strength: number;
}

/** Bounded motion between the authored opening pose and a second pose. */
export interface CameraSpatialMotion {
  enabled: boolean;
  end: ManualPerspective;
  easing: 'linear' | 'ease-in-out';
}

/** Shared admission for both editor documents and history. */
export function parseCameraSpatialMotion(value: unknown): CameraSpatialMotion | undefined | null {
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    typeof value['enabled'] !== 'boolean' ||
    (value['easing'] !== 'linear' && value['easing'] !== 'ease-in-out')
  )
    return null;
  const end = parseCameraPerspective(value['end']);
  return end && !end.camera ? { enabled: value['enabled'], end, easing: value['easing'] } : null;
}

/** Both editors use the same pose clock and keep entry/exit envelopes separate. */
export function cameraSpatialMotionPose<
  T extends CameraSpatialSettings & { spatialMotion?: CameraSpatialMotion },
>(settings: T, progress: number): T {
  if (!settings.spatialMotion?.enabled) return settings;
  const t = Math.max(0, Math.min(1, progress));
  const weight = settings.spatialMotion.easing === 'linear' ? t : t * t * (3 - 2 * t);
  const a = settings.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
  if (a.camera) return settings;
  const b = settings.spatialMotion.end;
  const mix = (x: number, y: number) => x + (y - x) * weight;
  return {
    ...settings,
    perspective: {
      enabled: a.enabled || b.enabled,
      rotateX: mix(a.rotateX, b.rotateX),
      rotateY: mix(a.rotateY, b.rotateY),
      rotateZ: mix(a.rotateZ, b.rotateZ),
      strength: mix(a.strength, b.strength),
    },
  };
}

export interface CameraDepthOfField {
  enabled: boolean;
  mode: 'area' | 'depth';
  x: number;
  y: number;
  width: number;
  softness: number;
  strength: number;
}

export type SpatialQuaternion = readonly [number, number, number, number];
/** Disposable evaluated pose; never admitted from persisted camera objects. */
export interface CameraSpatialFrame {
  camera?: VirtualCamera;
  rotation: SpatialQuaternion;
  perspective: number;
  windowMotion: number;
  lockBackground: boolean;
  focus: readonly { settings: CameraDepthOfField; weight: number }[];
}

/** Spatial coordinates in the consuming scene plane. */
export interface CameraSpatialRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Authored settings only; clocks and scene coordinates belong to each editor. */
export interface CameraSpatialSettings {
  spatialMotion?: CameraSpatialMotion;
  cursorComposition?: CursorCompositionSettings;
  perspective?: CameraPerspective;
  depthOfField?: CameraDepthOfField;
}

export const DEFAULT_CAMERA_PERSPECTIVE: ManualPerspective = {
  enabled: false,
  rotateX: 0,
  rotateY: 0,
  rotateZ: 0,
  strength: 0.5,
};
export const DEFAULT_CAMERA_DEPTH: CameraDepthOfField = {
  enabled: false,
  mode: 'depth',
  x: depthFields.x.initial,
  y: depthFields.y.initial,
  width: depthFields.width.initial,
  softness: depthFields.softness.initial,
  strength: depthFields.strength.initial,
};
const identityRotation: SpatialQuaternion = [0, 0, 0, 1];

/** An enabled neutral pose has no spatial transform and must not change framing or GPU admission. */
export function hasCameraPerspective(
  value: CameraPerspective | undefined
): value is CameraPerspective {
  return (
    !!value?.enabled &&
    (!!value.camera || value.rotateX !== 0 || value.rotateY !== 0 || value.rotateZ !== 0)
  );
}
const bounded = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export function validCameraMode(region: Record<string, unknown>): boolean {
  const pose = region['perspective'];
  const virtual = isRecord(pose) && 'camera' in pose;
  const keys = region['keys'];
  if (
    Array.isArray(keys) &&
    keys.some(
      (key) =>
        isRecord(key) &&
        key['family'] === '3d' &&
        (isRecord(key['perspective']) && 'camera' in key['perspective']) !== virtual
    )
  )
    return false;
  if (!virtual) return true;
  const cursor = parseCursorCompositionSettings(region['cursorComposition']);
  return (
    region['effect'] === '3d' &&
    !region['spatialMotion'] &&
    !region['depthOfField'] &&
    !region['followCursor'] &&
    (cursor === undefined || cursor?.mode === 'off')
  );
}

/** Optional settings are strict at workspace/history/import admission. */
export function parseCameraPerspective(value: unknown): CameraPerspective | null | undefined {
  if (isRecord(value) && 'camera' in value) {
    const camera = parseVirtualCamera(value['camera']);
    return camera && value['enabled'] === true && Object.keys(value).length === 2
      ? { enabled: true, camera }
      : null;
  }
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    typeof value['enabled'] !== 'boolean' ||
    !bounded(value['rotateX'], perspectiveFields.rotateX.min, perspectiveFields.rotateX.max) ||
    !bounded(value['rotateY'], perspectiveFields.rotateY.min, perspectiveFields.rotateY.max) ||
    !bounded(value['rotateZ'], perspectiveFields.rotateZ.min, perspectiveFields.rotateZ.max) ||
    !bounded(value['strength'], perspectiveFields.strength.min, perspectiveFields.strength.max)
  )
    return null;
  return {
    enabled: value['enabled'],
    rotateX: value['rotateX'],
    rotateY: value['rotateY'],
    rotateZ: value['rotateZ'],
    strength: value['strength'],
  };
}

/** Area is window-normalized; depth uses the same point on the decorated plane. */
export function parseCameraDepth(value: unknown): CameraDepthOfField | null | undefined {
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    typeof value['enabled'] !== 'boolean' ||
    (value['mode'] !== 'area' && value['mode'] !== 'depth') ||
    !bounded(value['x'], depthFields.x.min, depthFields.x.max) ||
    !bounded(value['y'], depthFields.y.min, depthFields.y.max) ||
    !bounded(value['width'], depthFields.width.min, depthFields.width.max) ||
    !bounded(value['softness'], depthFields.softness.min, depthFields.softness.max) ||
    !bounded(value['strength'], depthFields.strength.min, depthFields.strength.max)
  )
    return null;
  return {
    enabled: value['enabled'],
    mode: value['mode'],
    x: value['x'],
    y: value['y'],
    width: value['width'],
    softness: value['softness'],
    strength: value['strength'],
  };
}

/** Add disposable cursor angles to authored angles without changing the saved settings. */
export function cameraPerspectiveWithCursor(
  settings: CameraSpatialSettings,
  offset: { x: number; y: number }
): CameraSpatialSettings {
  if (!settings.cursorComposition) return settings;
  const { perspective: _manualPerspective, depthOfField: _manualDepth, ...retained } = settings;
  if (!hasCursorComposition(settings.cursorComposition)) return retained;
  return {
    ...retained,
    perspective: {
      ...DEFAULT_CAMERA_PERSPECTIVE,
      enabled: true,
      rotateX: offset.x,
      rotateY: offset.y,
      rotateZ:
        ((settings.cursorComposition.mode === 'left'
          ? -2
          : settings.cursorComposition.mode === 'right'
            ? 2
            : 0) *
          settings.cursorComposition.amount) /
        0.5,
      strength: CURSOR_COMPOSITION_PERSPECTIVE_STRENGTH,
    },
  };
}

function rotation(value: ManualPerspective | undefined): SpatialQuaternion {
  if (!value?.enabled) return identityRotation;
  const [x, y, z] = [value.rotateX, value.rotateY, value.rotateZ].map((v) => (v * Math.PI) / 360);
  const sx = Math.sin(x!),
    cx = Math.cos(x!);
  const sy = Math.sin(y!),
    cy = Math.cos(y!);
  const sz = Math.sin(z!),
    cz = Math.cos(z!);
  // Rz * Ry * Rx, represented as a unit quaternion.
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}

/** Bounded tilt axes keep the whole path front-facing; roll crosses ±180 by the short arc. */
function interpolateRotation(
  from: ManualPerspective | undefined,
  to: ManualPerspective | undefined,
  t: number
): SpatialQuaternion {
  const a = from?.enabled ? from : DEFAULT_CAMERA_PERSPECTIVE;
  const b = to?.enabled ? to : DEFAULT_CAMERA_PERSPECTIVE;
  const rollDelta = ((b.rotateZ - a.rotateZ + 540) % 360) - 180;
  return rotation({
    enabled: true,
    rotateX: a.rotateX + (b.rotateX - a.rotateX) * t,
    rotateY: a.rotateY + (b.rotateY - a.rotateY) * t,
    rotateZ: a.rotateZ + rollDelta * t,
    strength: 0,
  });
}

function activeSpatialPerspective(settings: CameraSpatialSettings | null, cursor = false) {
  const perspective = settings?.perspective;
  if (cursor && perspective?.enabled) return perspective;
  return hasCameraPerspective(perspective) ? perspective : undefined;
}

/** Absolute targets blend once; a disabled endpoint contributes identity and zero blur. */
export function interpolateCameraSpatial(
  from: CameraSpatialSettings | null,
  to: CameraSpatialSettings,
  progress: number,
  cursor?: { from: boolean; to: boolean; progress?: number }
): CameraSpatialFrame {
  const a = activeSpatialPerspective(from, cursor?.from);
  const b = activeSpatialPerspective(to, cursor?.to);
  const t = Math.max(0, Math.min(1, progress));
  const spatialT = cursor?.progress === undefined ? t : Math.max(0, Math.min(1, cursor.progress));
  if (a?.camera || b?.camera) {
    // Crossing lens models passes through the untransformed window.
    if (
      (!a?.camera && (a || from?.depthOfField?.enabled)) ||
      (!b?.camera && (b || to.depthOfField?.enabled))
    )
      return spatialT < 0.5
        ? interpolateCameraSpatial(from, {}, 2 * spatialT)
        : interpolateCameraSpatial(null, to, 2 * spatialT - 1);
    const camera = interpolateVirtualCamera(
      a?.camera ?? defaultVirtualCamera(),
      b?.camera ?? defaultVirtualCamera(),
      spatialT
    );
    return {
      camera,
      rotation: identityRotation,
      perspective: 0,
      lockBackground: true,
      windowMotion: (a ? 1 - spatialT : 0) + (b ? spatialT : 0),
      focus:
        camera.blur > 0
          ? [
              {
                weight: 1,
                settings: {
                  enabled: true,
                  mode: 'depth',
                  x: camera.targetX,
                  y: camera.targetY,
                  width: camera.focusRange,
                  softness: 0.15,
                  strength: camera.blur,
                },
              },
            ]
          : [],
    };
  }
  const start = a?.enabled ? a.strength : 0;
  const end = b?.enabled ? b.strength : 0;
  const focus: { settings: CameraDepthOfField; weight: number }[] = [];
  if (from?.depthOfField?.enabled && t < 1)
    focus.push({ settings: from.depthOfField, weight: 1 - t });
  if (to.depthOfField?.enabled && t > 0) focus.push({ settings: to.depthOfField, weight: t });
  if (
    from?.depthOfField?.enabled &&
    to.depthOfField?.enabled &&
    from.depthOfField.mode === to.depthOfField.mode
  ) {
    const left = from.depthOfField,
      right = to.depthOfField;
    const mix = (x: number, y: number) => x + (y - x) * t;
    focus.splice(0, focus.length, {
      weight: 1,
      settings: {
        ...right,
        x: mix(left.x, right.x),
        y: mix(left.y, right.y),
        width: mix(left.width, right.width),
        softness: mix(left.softness, right.softness),
        strength: mix(left.strength, right.strength),
      },
    });
  }
  return {
    rotation: interpolateRotation(a, b, spatialT),
    perspective: start + (end - start) * spatialT,
    windowMotion: (a?.enabled ? 1 - spatialT : 0) + (b?.enabled ? spatialT : 0),
    lockBackground: !!(a?.enabled || b?.enabled),
    focus,
  };
}

/** Normalized project-canvas reference; source binding retains its time-only meaning. */
export interface MotionSpatialSettings extends CameraSpatialSettings {
  spatialReference?: CameraSpatialRect;
}
/** Normalize the authored spatial subset without introducing defaults into legacy regions. */
export function normalizeMotionSpatialSettings(
  settings: MotionSpatialSettings
): MotionSpatialSettings {
  const cursorComposition = parseCursorCompositionSettings(settings.cursorComposition);
  const perspective = parseCameraPerspective(settings.perspective);
  const depthOfField = parseCameraDepth(settings.depthOfField);
  const spatialReference = parseMotionSpatialReference(settings.spatialReference);
  const spatialMotion = parseCameraSpatialMotion(settings.spatialMotion);
  return {
    ...(cursorComposition ? { cursorComposition } : {}),
    ...(perspective ? { perspective } : {}),
    ...(depthOfField ? { depthOfField } : {}),
    ...(spatialReference ? { spatialReference } : {}),
    ...(spatialMotion ? { spatialMotion } : {}),
  };
}

export type MotionSpatialEdit =
  | ({ kind: 'motion' } & CameraSpatialMotion)
  | ({ kind: 'cursor-composition' } & Partial<CursorCompositionSettings>)
  | ({ kind: 'perspective' } & Partial<CameraPerspective>)
  | ({ kind: 'depth' } & Partial<CameraDepthOfField>)
  | ({ kind: 'reference'; reset?: boolean } & Partial<CameraSpatialRect>);

/** Floating addition at the normalized edge may differ by at most 1e-9. */
export function parseMotionSpatialReference(value: unknown): CameraSpatialRect | null | undefined {
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    !bounded(value['x'], 0, 1) ||
    !bounded(value['y'], 0, 1) ||
    !bounded(value['width'], 0, 1) ||
    value['width'] === 0 ||
    !bounded(value['height'], 0, 1) ||
    value['height'] === 0 ||
    value['x'] + value['width'] > 1 + 1e-9 ||
    value['y'] + value['height'] > 1 + 1e-9
  )
    return null;
  return { x: value['x'], y: value['y'], width: value['width'], height: value['height'] };
}

/** Validate and merge scalar settings under the current project updater. */
export function editMotionSpatialSettings(
  settings: MotionSpatialSettings,
  edit: unknown
): MotionSpatialSettings | null {
  if (!isRecord(edit)) return null;
  const { kind, reset, ...fields } = edit;
  if (settings.perspective?.camera && kind !== 'perspective' && kind !== 'reference') return null;
  if (kind === 'motion') {
    if (!('effect' in settings) || settings.effect !== '3d') return null;
    const next = parseCameraSpatialMotion(fields);
    return next ? { ...settings, spatialMotion: next } : null;
  }
  if (kind === 'cursor-composition') {
    if (reset !== undefined) return null;
    const next = parseCursorCompositionSettings({
      ...DEFAULT_CURSOR_COMPOSITION,
      ...settings.cursorComposition,
      ...fields,
    });
    if (!next) return null;
    const previous = settings.cursorComposition;
    return previous &&
      previous.mode === next.mode &&
      previous.amount === next.amount &&
      previous.smoothness === next.smoothness
      ? settings
      : { ...settings, cursorComposition: next };
  }
  if (kind === 'perspective') {
    if ('camera' in fields || settings.perspective?.camera) {
      const pose = parseCameraPerspective(fields);
      if (!pose || reset !== undefined) return null;
      if ('family' in settings && !!pose.camera !== !!settings.perspective?.camera) return null;
      if (
        pose.camera &&
        !settings.perspective?.camera &&
        (!('effect' in settings) || settings.effect !== '3d')
      )
        return null;
      const {
        depthOfField: _depth,
        spatialMotion: _motion,
        cursorComposition: _cursor,
        ...rest
      } = settings;
      return { ...rest, perspective: pose };
    }
    const keys = ['enabled', 'rotateX', 'rotateY', 'rotateZ', 'strength'] as const;
    if (reset !== undefined || !keys.some((key) => key in fields)) return null;
    const current = settings.perspective ?? DEFAULT_CAMERA_PERSPECTIVE;
    const next = parseCameraPerspective({ ...current, ...fields });
    if (!next) return null;
    return keys.every((key) => current[key] === next[key])
      ? settings
      : { ...settings, perspective: next };
  }
  if (kind === 'depth') {
    const keys = ['enabled', 'mode', 'x', 'y', 'width', 'softness', 'strength'] as const;
    if (reset !== undefined || !keys.some((key) => key in fields)) return null;
    const current = settings.depthOfField ?? DEFAULT_CAMERA_DEPTH;
    const next = parseCameraDepth({ ...current, ...fields });
    if (!next) return null;
    return keys.every((key) => current[key] === next[key])
      ? settings
      : { ...settings, depthOfField: next };
  }
  if (kind !== 'reference' || (reset !== undefined && typeof reset !== 'boolean')) return null;
  const keys = ['x', 'y', 'width', 'height'] as const;
  if (reset === true) {
    if (keys.some((key) => key in fields)) return null;
    if (settings.spatialReference === undefined) return settings;
    const { spatialReference: _reference, ...retained } = settings;
    return retained;
  }
  if (!keys.some((key) => key in fields)) return null;
  const current = settings.spatialReference ?? { x: 0, y: 0, width: 1, height: 1 };
  const next = parseMotionSpatialReference({ ...current, ...fields });
  if (!next) return null;
  return keys.every((key) => current[key] === next[key])
    ? settings
    : { ...settings, spatialReference: next };
}
