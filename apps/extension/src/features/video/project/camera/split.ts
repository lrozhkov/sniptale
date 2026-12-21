import type { VideoProjectTransform } from '../types/layout';
import { getCameraLayoutTime } from '../timeline/rate';
import { cameraTransitionPhaseProgress, type CameraTransitionPhase } from './transition-phase';

import { isBoundedNumber, isRecord } from '../validation/primitives';

/** A scene-relative split keeps the screen and camera on disjoint panels. */
export type CameraSplitSide = 'left' | 'right' | 'top' | 'bottom';

export type CameraPanel = { x: number; y: number; width: number; height: number };
export type CameraScreenBehavior = 'shrink' | 'shift' | 'overlay';
export type CameraScreenPanel = CameraPanel & { clip?: CameraPanel; cameraOverlay?: boolean };

export function isCameraScreenBehavior(value: unknown): value is CameraScreenBehavior {
  return value === 'shrink' || value === 'shift' || value === 'overlay';
}

export const FULL_CAMERA_PANEL: CameraPanel = { x: 0, y: 0, width: 1, height: 1 };

export function hasCameraSplitScreenTransform(
  screen: CameraScreenPanel | null | undefined
): screen is CameraScreenPanel {
  return Boolean(
    screen &&
    (screen.x !== 0 ||
      screen.y !== 0 ||
      screen.width !== 1 ||
      screen.height !== 1 ||
      Boolean(screen.clip))
  );
}

export function isCameraSplitActive(screen: CameraScreenPanel | null | undefined): boolean {
  return Boolean(screen?.cameraOverlay) || hasCameraSplitScreenTransform(screen);
}

export function isCameraSplitSide(value: unknown): value is CameraSplitSide {
  return value === 'left' || value === 'right' || value === 'top' || value === 'bottom';
}

export const CAMERA_SPLIT_RATIOS = ['1/2', '1/3', '1/4'] as const;
export const CAMERA_SPLIT_FRAMING_PROJECT_VERSION = 59;

export interface CameraSplitFraming {
  ratio: (typeof CAMERA_SPLIT_RATIOS)[number];
  /** Normalized source displacement along each axis. Shift uses the active axis. */
  screenPan: { x: number; y: number };
}

export const DEFAULT_CAMERA_SPLIT_FRAMING: CameraSplitFraming = {
  ratio: '1/2',
  screenPan: { x: 0, y: 0 },
};

export function isCameraSplitFraming(value: unknown): value is CameraSplitFraming {
  if (!isRecord(value)) return false;
  const { ratio, screenPan } = value;
  return (
    (ratio === '1/2' || ratio === '1/3' || ratio === '1/4') &&
    isRecord(screenPan) &&
    isBoundedNumber(screenPan['x'], -1, 1) &&
    isBoundedNumber(screenPan['y'], -1, 1)
  );
}

/** A retained predecessor can independently require the newer project schema. */
export function usesCameraSplitFraming(clip: unknown): boolean {
  if (!isRecord(clip)) return false;
  return (
    clip['cameraSplitFraming'] !== undefined ||
    (Array.isArray(clip['cameraPositions']) &&
      clip['cameraPositions'].some(
        (position: unknown) =>
          isRecord(position) &&
          (position['cameraSplitFraming'] !== undefined ||
            (isRecord(position['phase']) &&
              isRecord(position['phase']['from']) &&
              position['phase']['from']['cameraSplitFraming'] !== undefined))
      ))
  );
}

function splitPanes(side: CameraSplitSide, ratio: CameraSplitFraming['ratio'], gutter: number) {
  const available = 1 - gutter;
  const divisor = ratio === '1/4' ? 4 : ratio === '1/3' ? 3 : 2;
  const cameraSpan = available / divisor;
  const screenSpan = available - cameraSpan;
  const leading = side === 'left' || side === 'top';
  const pane = (origin: number, span: number): CameraPanel =>
    side === 'left' || side === 'right'
      ? { x: origin, y: 0, width: span, height: 1 }
      : { x: 0, y: origin, width: 1, height: span };
  return {
    camera: pane(leading ? 0 : screenSpan + gutter, cameraSpan),
    screen: pane(leading ? cameraSpan + gutter : 0, screenSpan),
  };
}

/** Absent behavior retains the released split projection. */
export function cameraSplitPanels(
  side: CameraSplitSide,
  behavior?: CameraScreenBehavior,
  framing = DEFAULT_CAMERA_SPLIT_FRAMING,
  gutter = 0.02
): {
  screen: CameraScreenPanel;
  camera: CameraPanel;
} {
  const panels = splitPanes(side, framing.ratio, gutter);
  if (!behavior) return panels;
  if (behavior === 'overlay')
    return { ...panels, screen: { ...FULL_CAMERA_PANEL, cameraOverlay: true } };
  const pane = panels.screen;
  const shift = behavior === 'shift';
  const scale = shift ? 1 : Math.min(pane.width, pane.height);
  const pan = shift ? framing.screenPan : DEFAULT_CAMERA_SPLIT_FRAMING.screenPan;
  return {
    ...panels,
    screen: {
      x: pane.x + ((pane.width - scale) * (1 - pan.x)) / 2,
      y: pane.y + ((pane.height - scale) * (1 - pan.y)) / 2,
      width: scale,
      height: scale,
      ...(shift ? { clip: pane } : {}),
    },
  };
}

export function interpolateCameraScreen(
  from: CameraScreenPanel,
  to: CameraScreenPanel,
  weight: number
): CameraScreenPanel {
  return {
    ...interpolateCameraPanel(from, to, weight),
    ...((weight < 1 && from.cameraOverlay) || (weight > 0 && to.cameraOverlay)
      ? { cameraOverlay: true }
      : {}),
    ...((weight < 1 && from.clip) || (weight > 0 && to.clip)
      ? {
          clip: interpolateCameraPanel(
            from.clip ?? FULL_CAMERA_PANEL,
            to.clip ?? FULL_CAMERA_PANEL,
            weight
          ),
        }
      : {}),
  };
}

function interpolateCameraPanel(from: CameraPanel, to: CameraPanel, weight: number): CameraPanel {
  const mix = (a: number, b: number) => a + (b - a) * weight;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
  };
}

type SceneSize = { width: number; height: number };

interface CameraSplitPose {
  cameraSplit?: CameraSplitSide | null;
  cameraScreenBehavior?: CameraScreenBehavior | undefined;
  cameraSplitFraming?: CameraSplitFraming | undefined;
  transform: VideoProjectTransform;
}

/** Geometry and source timing needed to project a camera split. */
interface CameraSplitPresentationInput {
  startTime: number;
  sourceStart: number;
  duration: number;
  playbackRate?: number;
  playbackWindow?: NonNullable<Parameters<typeof getCameraLayoutTime>[0]['playbackWindow']>;
  transform: VideoProjectTransform;
  cameraSplit?: CameraSplitSide | undefined;
  cameraScreenBehavior?: CameraScreenBehavior | undefined;
  cameraSplitFraming?: CameraSplitFraming | undefined;
  cameraTiming?: {
    transitions: 'bounded';
    timeDomain?: 'result';
    layoutClock?: NonNullable<
      NonNullable<Parameters<typeof getCameraLayoutTime>[0]['cameraTiming']>['layoutClock']
    >;
  };
  cameraPositions?: readonly (CameraSplitPose & {
    sourceTime: number;
    transition: { kind: 'instant' | 'smooth' | 'shrink'; duration: number };
    phase?: CameraTransitionPhase & { from?: CameraSplitPose };
  })[];
}

/** Evaluate the screen and camera panes from authored destinations, including docked returns. */
export function resolveCameraSplitPresentation(
  scene: SceneSize,
  clip: CameraSplitPresentationInput,
  time: number
): { screen: CameraScreenPanel; camera: VideoProjectTransform } | null {
  const sourceTime =
    clip.cameraTiming?.timeDomain === 'result'
      ? getCameraLayoutTime(clip, time)
      : clip.sourceStart +
        Math.max(0, Math.min(clip.duration, time - clip.startTime)) * (clip.playbackRate ?? 1);
  const positions = clip.cameraPositions ?? [];
  const index = positions.findLastIndex((position) => position.sourceTime <= sourceTime);
  const current = positions[index];
  const previous = current?.phase?.from ?? positions[index - 1];
  const fromBase = index === 0 && !previous;
  const fromSide = previous?.cameraSplit ?? (fromBase ? clip.cameraSplit : null);
  const toSide = current?.cameraSplit ?? (current ? null : clip.cameraSplit);
  if (!fromSide && !toSide) return null;
  const fromTransform = previous?.transform ?? clip.transform;
  const toTransform = current?.transform ?? clip.transform;
  const normalize = (transform: VideoProjectTransform): CameraPanel => ({
    x: transform.x / scene.width,
    y: transform.y / scene.height,
    width: transform.width / scene.width,
    height: transform.height / scene.height,
  });
  const fromLayout = previous ?? (fromBase ? clip : undefined);
  const toLayout = current ?? clip;
  const from = fromSide
    ? cameraSplitPanels(fromSide, fromLayout?.cameraScreenBehavior, fromLayout?.cameraSplitFraming)
    : { screen: FULL_CAMERA_PANEL, camera: normalize(fromTransform) };
  const to = toSide
    ? cameraSplitPanels(toSide, toLayout.cameraScreenBehavior, toLayout.cameraSplitFraming)
    : { screen: FULL_CAMERA_PANEL, camera: normalize(toTransform) };
  const duration =
    current && current.transition.kind !== 'instant'
      ? Math.min(
          current.transition.duration,
          clip.cameraTiming?.transitions === 'bounded'
            ? (positions[index + 1]?.sourceTime ?? Infinity) - current.sourceTime
            : Infinity
        )
      : 0;
  const progress = current?.phase
    ? cameraTransitionPhaseProgress(current.phase, sourceTime)
    : current && duration > 0
      ? Math.min(1, Math.max(0, (sourceTime - current.sourceTime) / duration))
      : 1;
  const eased = progress * progress * (3 - 2 * progress);
  const panel = interpolateCameraPanel(from.camera, to.camera, eased);
  const scale =
    current?.transition.kind === 'shrink' ? 1 - 0.55 * Math.sin(Math.PI * progress) ** 2 : 1;
  const width = panel.width * scene.width * scale;
  const height = panel.height * scene.height * scale;
  return {
    screen: interpolateCameraScreen(from.screen, to.screen, eased),
    camera: {
      x: (panel.x + panel.width / 2) * scene.width - width / 2,
      y: (panel.y + panel.height / 2) * scene.height - height / 2,
      width,
      height,
      rotation: fromTransform.rotation + (toTransform.rotation - fromTransform.rotation) * eased,
      opacity: fromTransform.opacity + (toTransform.opacity - fromTransform.opacity) * eased,
    },
  };
}
