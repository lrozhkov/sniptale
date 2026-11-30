import {
  isCameraShadowDirection,
  type CameraShadowDirection,
} from '../../project/camera/shadow-direction';
import {
  parseCameraHiddenRanges,
  isCameraHiddenAt,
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
  cameraSplitPanels,
  FULL_CAMERA_PANEL,
  interpolateCameraScreen,
  isCameraScreenBehavior,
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

interface QuickEditWebcamPosition {
  id: string;
  /** Original main-video seconds; cuts and speeds never rewrite this anchor. */
  time: number;
  placement: QuickEditWebcamPlacement;
  split?: CameraSplitSide | null;
  screenBehavior?: CameraScreenBehavior;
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
  positions: QuickEditWebcamPosition[];
  hiddenRanges: CameraHiddenRange[];
}

const MAX_TIME = 86_400;
const MAX_ITEMS = 512;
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

function parsePosition(value: unknown): QuickEditWebcamPosition | null {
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
  const crop = value['crop'];
  if (crop !== undefined && !isCameraCrop(crop)) return null;
  if (value['split'] !== undefined && value['split'] !== null && !isCameraSplitSide(value['split']))
    return null;
  return {
    ...(crop === undefined ? {} : { crop: { zoom: crop.zoom, panX: crop.panX, panY: crop.panY } }),
    id: value['id'],
    time: value['time'],
    placement,
    ...(value['split'] === undefined ? {} : { split: value['split'] }),
    ...(value['screenBehavior'] === undefined ? {} : { screenBehavior: value['screenBehavior'] }),
    transition: { type: transition['type'], duration: transition['duration'] },
  };
}

function parseItems<T extends { id: string }>(
  value: unknown,
  parse: (item: unknown) => T | null,
  follows: (previous: T, next: T) => boolean
): T[] | null {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null;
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
export function parseQuickEditWebcam(value: unknown): QuickEditWebcam | null {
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
  const positions = parseItems(value['positions'], parsePosition, (a, b) => a.time < b.time);
  const hiddenRanges = parseCameraHiddenRanges(value['hiddenRanges']);
  if (!placement || !positions || !hiddenRanges) return null;
  const appearance = value['appearance'];
  if (value['screenBehavior'] !== undefined && !isCameraScreenBehavior(value['screenBehavior']))
    return null;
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

function webcamPositionProgress(
  current: QuickEditWebcamPosition,
  next: QuickEditWebcamPosition | undefined,
  sourceTime: number
): number {
  const duration = Math.min(current.transition.duration, (next?.time ?? Infinity) - current.time);
  return current.transition.type === 'none' || duration === 0
    ? 1
    : Math.min(1, Math.max(0, (sourceTime - current.time) / duration));
}

/** Evaluates authored layout without camera coverage, so hidden positions remain editable. */
export function quickEditWebcamPlacementAt(webcam: QuickEditWebcam, sourceTime: number) {
  const index = webcam.positions.findLastIndex((position) => position.time <= sourceTime);
  const current = webcam.positions[index];
  if (!current) return webcam.split ? cameraSplitPanels(webcam.split).camera : webcam.placement;
  const previousPosition = webcam.positions[index - 1];
  const previous = previousPosition
    ? previousPosition.split
      ? cameraSplitPanels(previousPosition.split).camera
      : previousPosition.placement
    : webcam.split
      ? cameraSplitPanels(webcam.split).camera
      : webcam.placement;
  const destination = current.split ? cameraSplitPanels(current.split).camera : current.placement;
  const progress = webcamPositionProgress(current, webcam.positions[index + 1], sourceTime);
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
  const index = webcam.positions.findLastIndex((position) => position.time <= sourceTime);
  const current = webcam.positions[index];
  if (!current)
    return webcam.split
      ? cameraSplitPanels(webcam.split, webcam.screenBehavior).screen
      : FULL_CAMERA_PANEL;
  const previousSplit = webcam.positions[index - 1]?.split ?? (index === 0 ? webcam.split : null);
  const from = previousSplit
    ? cameraSplitPanels(
        previousSplit,
        webcam.positions[index - 1]?.screenBehavior ??
          (index === 0 ? webcam.screenBehavior : undefined)
      ).screen
    : FULL_CAMERA_PANEL;
  const to = current.split
    ? cameraSplitPanels(current.split, current.screenBehavior).screen
    : FULL_CAMERA_PANEL;
  const progress = webcamPositionProgress(current, webcam.positions[index + 1], sourceTime);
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
    isCameraHiddenAt(webcam.hiddenRanges, visualTime)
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
  const index = webcam.positions.findLastIndex((position) => position.time <= time);
  const current = webcam.positions[index];
  const base = {
    zoom: webcam.appearance.zoom,
    panX: webcam.appearance.panX,
    panY: webcam.appearance.panY,
  };
  if (!current) return base;
  const previous = webcam.positions[index - 1]?.crop ?? base;
  const next = current.crop ?? base;
  const duration = Math.min(
    current.transition.duration,
    (webcam.positions[index + 1]?.time ?? Infinity) - current.time
  );
  const progress =
    current.transition.type === 'none' || !duration
      ? 1
      : Math.min(1, Math.max(0, (time - current.time) / duration));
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
