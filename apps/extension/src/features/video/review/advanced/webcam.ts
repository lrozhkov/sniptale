import {
  isCameraShadowDirection,
  type CameraShadowDirection,
} from '../../project/camera/shadow-direction';
import {
  getOrderedCameraHiddenRanges,
  isCameraHiddenRange,
  isCameraHiddenAt,
  MAX_CAMERA_HIDDEN_RANGES,
  type CameraHiddenRange,
} from '../../project/camera/visibility';
import { parseQuickEditShadow } from './shadow-validation';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  DEFAULT_CAMERA_APPEARANCE,
  cameraWindowFrame,
  isCameraAppearance,
  isCameraCrop,
  interpolateCameraCrop,
  type CameraCrop,
  type CameraAppearance,
} from '../../project/camera/appearance';
import { isBoundedNumber } from '../../project/validation/primitives';
import {
  cameraTransitionPhaseProgress,
  type CameraTransitionPhase,
} from '../../project/camera/transition-phase';
import {
  isCanonicalReviewVisualAnchor,
  parseReviewVisualAnchor,
  type ReviewVisualPlacement,
} from '../visual-anchor';
import {
  cameraSplitPanels,
  FULL_CAMERA_PANEL,
  interpolateCameraScreen,
  isCameraScreenBehavior,
  isCameraSplitFraming,
  type CameraSplitFraming,
  type CameraScreenBehavior,
  type CameraScreenPanel,
  isCameraSplitSide,
  type CameraSplitSide,
} from '../../project/camera/split';

/** Normalized against the complete output scene, independently of Focus transforms. */
export interface QuickEditWebcamPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type QuickEditWebcamCrop = CameraCrop;

export type ReviewWebcamPointAnchor =
  | { sourceTime: number }
  | { sourceTime: number; freezeId: string; offset: number };

export interface QuickEditWebcamPosition {
  id: string;
  /** Authored time. A point anchor locates it on the retained timeline. */
  time: number;
  pointAnchor?: ReviewWebcamPointAnchor;
  transitionAnchor?: NonNullable<ReviewVisualPlacement['visualAnchor']>;
  /** Phase duration at authoring, including any part beyond the final retained frame. */
  transitionPhaseDuration?: number;
  placement: QuickEditWebcamPlacement;
  split?: CameraSplitSide | null;
  screenBehavior?: CameraScreenBehavior;
  splitFraming?: CameraSplitFraming;
  crop?: QuickEditWebcamCrop;
  transition: { type: 'none' | 'ease-in-out' | 'shrink'; duration: number };
}

/** Authored camera content. Disabled content still retains its immutable source. */
export interface QuickEditWebcam {
  /** Placement and visibility clock; camera pixels always retain source time. */
  timeDomain?: 'result';
  assetId: string;
  enabled: boolean;
  /** Positive values delay the camera: cameraTime = mainSourceTime - offsetSeconds. */
  offsetSeconds: number;
  mirrored: boolean;
  appearance: CameraAppearance;
  shadow?: { intensity: number; color: string };
  shadowDirection?: CameraShadowDirection;
  placement: QuickEditWebcamPlacement;
  split?: CameraSplitSide | undefined;
  screenBehavior?: CameraScreenBehavior;
  splitFraming?: CameraSplitFraming;
  positions: QuickEditWebcamPosition[];
  hiddenRanges: (CameraHiddenRange & ReviewVisualPlacement)[];
}

const MAX_TIME = 86_400;
const MAX_ITEMS = 512;
export const MAX_WEBCAM_ANCHOR_SPANS = 16_384;
const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

function parsePlacement(value: unknown): QuickEditWebcamPlacement | null {
  if (
    !isRecord(value) ||
    !isBoundedNumber(value['x'], 0, 1) ||
    !isBoundedNumber(value['y'], 0, 1) ||
    !isBoundedNumber(value['width'], Number.EPSILON, 1) ||
    !isBoundedNumber(value['height'], Number.EPSILON, 1) ||
    value['x'] + value['width'] > 1 + 1e-9 ||
    value['y'] + value['height'] > 1 + 1e-9
  )
    return null;
  return { x: value['x'], y: value['y'], width: value['width'], height: value['height'] };
}

function parsePointAnchor(value: unknown): ReviewWebcamPointAnchor | null {
  if (!isRecord(value) || !isBoundedNumber(value['sourceTime'], 0, MAX_TIME)) return null;
  const { sourceTime, freezeId, offset } = value;
  if (freezeId === undefined) return offset === undefined ? { sourceTime } : null;
  return identity(freezeId) && isBoundedNumber(offset, 0, MAX_TIME)
    ? { sourceTime, freezeId, offset }
    : null;
}

type ReadWebcamSpans = typeof parseReviewVisualAnchor;

function parsePosition(value: unknown, readSpans: ReadWebcamSpans): QuickEditWebcamPosition | null {
  if (
    !isRecord(value) ||
    !identity(value['id']) ||
    !isBoundedNumber(value['time'], 0.001, MAX_TIME)
  )
    return null;
  const placement = parsePlacement(value['placement']);
  const transition = value['transition'];
  if (
    !placement ||
    !isRecord(transition) ||
    (transition['type'] !== 'none' &&
      transition['type'] !== 'ease-in-out' &&
      transition['type'] !== 'shrink') ||
    !isBoundedNumber(transition['duration'], 0, 60)
  )
    return null;
  if (value['screenBehavior'] !== undefined && !isCameraScreenBehavior(value['screenBehavior']))
    return null;
  const splitFraming = value['splitFraming'];
  if (splitFraming !== undefined && !isCameraSplitFraming(splitFraming)) return null;
  const crop = value['crop'];
  if (crop !== undefined && !isCameraCrop(crop)) return null;
  if (value['split'] !== undefined && value['split'] !== null && !isCameraSplitSide(value['split']))
    return null;
  const pointAnchor =
    value['pointAnchor'] === undefined ? undefined : parsePointAnchor(value['pointAnchor']);
  const transitionPhaseDuration = value['transitionPhaseDuration'];
  if (
    transitionPhaseDuration !== undefined &&
    (!isBoundedNumber(transitionPhaseDuration, Number.MIN_VALUE, transition['duration']) ||
      !pointAnchor)
  )
    return null;
  const transitionAnchor = readSpans(
    value['transitionAnchor'],
    transitionPhaseDuration ?? transition['duration']
  );
  if (
    pointAnchor === null ||
    transitionAnchor === null ||
    (transitionPhaseDuration !== undefined && !transitionAnchor) ||
    (transitionAnchor && (!pointAnchor || transition['type'] === 'none')) ||
    (pointAnchor &&
      transition['type'] !== 'none' &&
      transition['duration'] > 0 &&
      !transitionAnchor)
  )
    return null;
  return {
    ...(crop === undefined ? {} : { crop: { zoom: crop.zoom, panX: crop.panX, panY: crop.panY } }),
    id: value['id'],
    time: value['time'],
    ...(pointAnchor ? { pointAnchor } : {}),
    ...(transitionAnchor ? { transitionAnchor } : {}),
    ...(transitionPhaseDuration === undefined ? {} : { transitionPhaseDuration }),
    placement,
    ...(value['split'] === undefined ? {} : { split: value['split'] }),
    ...(value['screenBehavior'] === undefined ? {} : { screenBehavior: value['screenBehavior'] }),
    ...(splitFraming
      ? {
          splitFraming: {
            ratio: splitFraming.ratio,
            screenPan: { x: splitFraming.screenPan.x, y: splitFraming.screenPan.y },
          },
        }
      : {}),
    transition: { type: transition['type'], duration: transition['duration'] },
  };
}

function parseHiddenRange(
  value: unknown,
  readSpans: ReadWebcamSpans
): QuickEditWebcam['hiddenRanges'][number] | null {
  if (!isRecord(value) || !isCameraHiddenRange(value)) return null;
  const { id, start, end } = value;
  const visualAnchor = readSpans(value['visualAnchor'], end - start);
  return visualAnchor === null
    ? null
    : { id, start, end, ...(visualAnchor ? { visualAnchor } : {}) };
}

function parseItems<T extends { id: string }>(
  value: unknown,
  parse: (item: unknown) => T | null,
  follows: (previous: T, next: T) => boolean,
  maxItems = MAX_ITEMS
): T[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const result: T[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    const item = parse(raw);
    const previous = result.at(-1);
    if (!item || ids.has(item.id) || (previous && !follows(previous, item))) return null;
    ids.add(item.id);
    result.push(item);
  }
  return result;
}

/** Strict persisted boundary: malformed present camera content never disappears silently. */
export function parseQuickEditWebcam(
  value: unknown,
  options?: { allowAnchors?: boolean }
): QuickEditWebcam | null {
  if (
    !isRecord(value) ||
    !identity(value['assetId']) ||
    !value['assetId'].startsWith('project-asset:') ||
    value['assetId'].length === 'project-asset:'.length ||
    typeof value['enabled'] !== 'boolean' ||
    (value['timeDomain'] !== undefined && value['timeDomain'] !== 'result') ||
    typeof value['mirrored'] !== 'boolean' ||
    !isBoundedNumber(value['offsetSeconds'], -MAX_TIME, MAX_TIME) ||
    !isCameraAppearance(value['appearance'])
  )
    return null;
  const placement = parsePlacement(value['placement']);
  let remainingSpans = MAX_WEBCAM_ANCHOR_SPANS;
  const readSpans: ReadWebcamSpans = (raw, duration) => {
    if (raw === undefined) return undefined;
    if (!options?.allowAnchors || !Array.isArray(raw) || raw.length > remainingSpans) return null;
    const spans = parseReviewVisualAnchor(raw, duration);
    if (!spans || !isCanonicalReviewVisualAnchor(spans)) return null;
    remainingSpans -= spans.length;
    return spans;
  };
  const positions = parseItems(
    value['positions'],
    (item) => parsePosition(item, readSpans),
    (a, b) => a.time < b.time || (a.time === b.time && !!a.pointAnchor && !!b.pointAnchor)
  );
  const hiddenRanges = parseItems(
    value['hiddenRanges'],
    (item) => parseHiddenRange(item, readSpans),
    (a, b) => (!!a.visualAnchor && !!b.visualAnchor) || a.end <= b.start,
    MAX_CAMERA_HIDDEN_RANGES
  );
  if (!placement || !positions || !hiddenRanges) return null;
  const hasAnchors =
    positions.some((item) => item.pointAnchor) || hiddenRanges.some((item) => item.visualAnchor);
  if (
    hasAnchors &&
    (!options?.allowAnchors ||
      value['timeDomain'] !== 'result' ||
      positions.some((item) => !item.pointAnchor) ||
      hiddenRanges.some((item) => !item.visualAnchor))
  )
    return null;
  const appearance = value['appearance'];
  if (value['screenBehavior'] !== undefined && !isCameraScreenBehavior(value['screenBehavior']))
    return null;
  const splitFraming = value['splitFraming'];
  if (splitFraming !== undefined && !isCameraSplitFraming(splitFraming)) return null;
  const direction = value['shadowDirection'];
  if (direction !== undefined && !isCameraShadowDirection(direction)) return null;
  const shadow = value['shadow'];
  if (value['split'] !== undefined && !isCameraSplitSide(value['split'])) return null;
  let parsedShadow: QuickEditWebcam['shadow'];
  if (shadow !== undefined) {
    const parsed = parseQuickEditShadow(shadow);
    if (!parsed) return null;
    parsedShadow = parsed;
  }
  return {
    assetId: value['assetId'],
    ...(value['timeDomain'] === 'result' ? { timeDomain: 'result' as const } : {}),
    enabled: value['enabled'],
    offsetSeconds: value['offsetSeconds'],
    mirrored: value['mirrored'],
    appearance: {
      shape: appearance.shape,
      roundness: appearance.roundness,
      zoom: appearance.zoom,
      panX: appearance.panX,
      panY: appearance.panY,
    },
    ...(parsedShadow ? { shadow: parsedShadow } : {}),
    ...(direction ? { shadowDirection: { mode: direction.mode, angle: direction.angle } } : {}),
    placement,
    ...(value['split'] === undefined ? {} : { split: value['split'] }),
    ...(value['screenBehavior'] === undefined ? {} : { screenBehavior: value['screenBehavior'] }),
    ...(splitFraming
      ? {
          splitFraming: {
            ratio: splitFraming.ratio,
            screenPan: { x: splitFraming.screenPan.x, y: splitFraming.screenPan.y },
          },
        }
      : {}),
    positions,
    hiddenRanges,
  };
}

/** Default overlay preserves camera aspect while staying inside the complete scene. */
export function createQuickEditWebcam(
  assetId: string,
  source: { width: number; height: number },
  scene: { width: number; height: number }
): QuickEditWebcam {
  const aspect = (source.height / source.width) * (scene.width / scene.height);
  const width = Math.min(0.24, 0.94 / aspect);
  const height = width * aspect;
  return {
    assetId,
    enabled: true,
    offsetSeconds: 0,
    mirrored: false,
    appearance: { ...DEFAULT_CAMERA_APPEARANCE, roundness: 20 },
    placement: { x: 0.97 - width, y: 0.97 - height, width, height },
    positions: [],
    hiddenRanges: [],
  };
}

type ProjectedWebcamPhase = CameraTransitionPhase & {
  previous: QuickEditWebcamPosition | undefined;
};

// Projections share the authored positions for reads. Their phases are never serialized.
const projectedWebcamPhases = new WeakMap<QuickEditWebcamPosition, ProjectedWebcamPhase>();

export function setProjectedWebcamPhase(
  position: QuickEditWebcamPosition,
  phase: ProjectedWebcamPhase
) {
  projectedWebcamPhases.set(position, phase);
}

/** Conversion reads the phase from the same projection that Gallery renders. */
export function getProjectedWebcamPhase(position: QuickEditWebcamPosition) {
  return projectedWebcamPhases.get(position);
}

interface ProjectedWebcamHold {
  start: number;
  end: number;
  positions: QuickEditWebcamPosition[];
}

const projectedWebcamHolds = new WeakMap<QuickEditWebcam, readonly ProjectedWebcamHold[]>();

export function setProjectedWebcamHolds(
  webcam: QuickEditWebcam,
  holds: readonly ProjectedWebcamHold[]
) {
  if (holds.length) projectedWebcamHolds.set(webcam, holds);
}

/** A sampled frame can precede a key on the moving timeline. */
export function getProjectedWebcamHoldPositions(webcam: QuickEditWebcam, time: number) {
  const holds = projectedWebcamHolds.get(webcam);
  if (!holds) return undefined;
  let first = 0;
  let end = holds.length;
  while (first < end) {
    const middle = (first + end) >>> 1;
    if (holds[middle]!.end <= time) first = middle + 1;
    else end = middle;
  }
  const hold = holds[first];
  return hold && hold.start <= time ? hold.positions : undefined;
}

function previousWebcamPosition(
  positions: readonly QuickEditWebcamPosition[],
  current: QuickEditWebcamPosition,
  index: number
) {
  const phase = projectedWebcamPhases.get(current);
  return phase ? phase.previous : positions[index - 1];
}

export function quickEditWebcamTransitionDuration(
  current: QuickEditWebcamPosition,
  next: QuickEditWebcamPosition | undefined
) {
  return Math.min(current.transition.duration, (next?.time ?? Infinity) - current.time);
}

function webcamPositionProgress(
  current: QuickEditWebcamPosition,
  next: QuickEditWebcamPosition | undefined,
  sourceTime: number
): number {
  const phase = projectedWebcamPhases.get(current);
  if (phase)
    return current.transition.type === 'none'
      ? 1
      : cameraTransitionPhaseProgress(phase, sourceTime);
  const duration = quickEditWebcamTransitionDuration(current, next);
  return current.transition.type === 'none' || duration === 0
    ? 1
    : Math.min(1, Math.max(0, (sourceTime - current.time) / duration));
}

/** Evaluates authored layout without camera coverage, so hidden positions remain editable. */
export function quickEditWebcamPlacementAt(webcam: QuickEditWebcam, sourceTime: number) {
  const positions = getProjectedWebcamHoldPositions(webcam, sourceTime) ?? webcam.positions;
  const index = positions.findLastIndex((position) => position.time <= sourceTime);
  const current = positions[index];
  if (!current)
    return webcam.split
      ? cameraSplitPanels(webcam.split, undefined, webcam.splitFraming).camera
      : webcam.placement;
  const previousPosition = previousWebcamPosition(positions, current, index);
  const previous = previousPosition
    ? previousPosition.split
      ? cameraSplitPanels(previousPosition.split, undefined, previousPosition.splitFraming).camera
      : previousPosition.placement
    : webcam.split
      ? cameraSplitPanels(webcam.split, undefined, webcam.splitFraming).camera
      : webcam.placement;
  const destination = current.split
    ? cameraSplitPanels(current.split, undefined, current.splitFraming).camera
    : current.placement;
  const progress = webcamPositionProgress(current, positions[index + 1], sourceTime);
  if (progress === 1) return destination;
  if (progress === 0) return previous;
  const eased = progress * progress * (3 - 2 * progress);
  const mix = (a: number, b: number) => a + (b - a) * eased;
  const scale =
    current.transition.type === 'shrink' ? 1 - 0.55 * Math.sin(Math.PI * progress) ** 2 : 1;
  const width = mix(previous.width, destination.width) * scale;
  const height = mix(previous.height, destination.height) * scale;
  return {
    x: mix(previous.x + previous.width / 2, destination.x + destination.width / 2) - width / 2,
    y: mix(previous.y + previous.height / 2, destination.y + destination.height / 2) - height / 2,
    width,
    height,
  };
}

/** Screen panel follows the same authored transition as the camera pane. */
export function quickEditWebcamScreenPlacementAt(
  webcam: QuickEditWebcam,
  sourceTime: number,
  resultTime = sourceTime
): CameraScreenPanel {
  if (webcam.timeDomain === 'result') sourceTime = resultTime;
  const positions = getProjectedWebcamHoldPositions(webcam, sourceTime) ?? webcam.positions;
  const index = positions.findLastIndex((position) => position.time <= sourceTime);
  const current = positions[index];
  if (!current)
    return webcam.split
      ? cameraSplitPanels(webcam.split, webcam.screenBehavior, webcam.splitFraming).screen
      : FULL_CAMERA_PANEL;
  const previous = previousWebcamPosition(positions, current, index);
  const fromLayout = previous ?? webcam;
  const from = fromLayout.split
    ? cameraSplitPanels(fromLayout.split, fromLayout.screenBehavior, fromLayout.splitFraming).screen
    : FULL_CAMERA_PANEL;
  const to = current.split
    ? cameraSplitPanels(current.split, current.screenBehavior, current.splitFraming).screen
    : FULL_CAMERA_PANEL;
  const progress = webcamPositionProgress(current, positions[index + 1], sourceTime);
  const eased = progress * progress * (3 - 2 * progress);
  return interpolateCameraScreen(from, to, eased);
}

/** One visibility and clock policy consumed by live preview and frame export. */
export function quickEditWebcamFrameAt(
  webcam: QuickEditWebcam,
  sourceTime: number,
  cameraDuration: number,
  resultTime = sourceTime
): { time: number; placement: QuickEditWebcamPlacement; crop?: QuickEditWebcamCrop } | null {
  const time = sourceTime - webcam.offsetSeconds;
  const visualTime = webcam.timeDomain === 'result' ? resultTime : sourceTime;
  if (
    !webcam.enabled ||
    !Number.isFinite(sourceTime) ||
    sourceTime < 0 ||
    !Number.isFinite(cameraDuration) ||
    time < 0 ||
    time >= cameraDuration ||
    isCameraHiddenAt(getOrderedCameraHiddenRanges(webcam.hiddenRanges), visualTime)
  )
    return null;
  return {
    time,
    placement: quickEditWebcamPlacementAt(webcam, visualTime),
    crop: quickEditWebcamCropAt(webcam, visualTime),
  };
}

/** Resolve a centered, inscribed pixel circle without rewriting authored scene-relative positions. */
export function quickEditWebcamBounds(
  placement: QuickEditWebcamPlacement,
  output: { width: number; height: number },
  shape: CameraAppearance['shape']
): QuickEditWebcamPlacement {
  if (shape !== 'circle') return placement;
  const frame = cameraWindowFrame(
    {
      x: placement.x * output.width,
      y: placement.y * output.height,
      width: placement.width * output.width,
      height: placement.height * output.height,
    },
    shape
  );
  return {
    x: frame.x / output.width,
    y: frame.y / output.height,
    width: frame.width / output.width,
    height: frame.height / output.height,
  };
}

/** Crop follows the same source-clock transition as the camera's scene placement. */
export function quickEditWebcamCropAt(webcam: QuickEditWebcam, time: number): QuickEditWebcamCrop {
  const positions = getProjectedWebcamHoldPositions(webcam, time) ?? webcam.positions;
  const index = positions.findLastIndex((position) => position.time <= time);
  const current = positions[index];
  const base = {
    zoom: webcam.appearance.zoom,
    panX: webcam.appearance.panX,
    panY: webcam.appearance.panY,
  };
  if (!current) return base;
  const previous = previousWebcamPosition(positions, current, index)?.crop ?? base;
  const next = current.crop ?? base;
  const progress = webcamPositionProgress(current, positions[index + 1], time);
  const eased = progress * progress * (3 - 2 * progress);
  return interpolateCameraCrop(previous, next, eased);
}

/** Resolve the stored time before the timeline previews or writes the move. */
export function boundedQuickEditWebcamPositionTime(
  positions: readonly QuickEditWebcamPosition[],
  index: number,
  time: number,
  duration: number
): number | undefined {
  const position = positions[index];
  if (!position || !Number.isFinite(time)) return position?.time;
  const min = (positions[index - 1]?.time ?? 0) + 0.001;
  const max = (positions[index + 1]?.time ?? duration) - 0.001;
  return max < min ? position.time : Math.max(min, Math.min(max, Math.round(time * 1000) / 1000));
}

/** Move one anchor without crossing adjacent anchors or changing its content. */
export function moveQuickEditWebcamPosition(
  camera: QuickEditWebcam,
  id: string,
  time: number,
  duration: number
): QuickEditWebcam {
  const index = camera.positions.findIndex((position) => position.id === id);
  const bounded = boundedQuickEditWebcamPositionTime(camera.positions, index, time, duration);
  if (bounded === undefined || bounded === camera.positions[index]?.time) return camera;
  return {
    ...camera,
    positions: camera.positions.map((position) =>
      position.id === id ? { ...position, time: bounded } : position
    ),
  };
}
