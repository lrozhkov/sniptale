import { parseQuickEditFocusKeys, motionFocusFamily } from './focus-keyframes';
import { parseQuickEditBorder, parseQuickEditSpotlight } from '../scene/focus-appearance';
import { resolveMotionConnectionSource } from './connections';
import { DEFAULT_CURSOR_COMPOSITION, normalizeMotionSpatialSettings } from './spatial';
import { parseMotionPhaseTransitions } from './transitions';
import type { MotionPhaseTransitions } from './transitions';
import { motionTransitionSettings } from './timing';
import { parseMotionBlurPhases } from './blur';
import { parseMotionSourceBinding, projectMotionSourceBinding } from './source-binding';
import {
  VideoMotionFocusMode,
  VideoMotionOverlayZoomMode,
  VideoTemporalEasing,
  type VideoProject,
  type VideoProjectMotionArea,
  type VideoProjectMotionRegion,
} from '../types/index';
import {
  clampFocusAreaOrigin,
  clampFocusAreaSize,
  clampNumber,
  getProjectCenter,
  normalizeMotionFocusArea,
  motionFocusAreaPoint,
  MAX_MOTION_AREA_COORDINATE,
} from './focus-area';
import {
  resolveMotionBlurAmount,
  resolveMotionFocusMode,
  resolveMotionScale,
  resolveMotionStartTime,
} from './normalization';
import { isMotionAnimation } from './timing';
import { parseCameraFollowSettings } from '../camera/cursor-policy';

export const DEFAULT_VIDEO_MOTION_OVERLAY_ZOOM_MODE = VideoMotionOverlayZoomMode.LOCK_OVERLAYS;

function normalizeMotionConnection(value: unknown): VideoProjectMotionRegion['incomingConnection'] {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('fromRegionId' in value) ||
    typeof value.fromRegionId !== 'string' ||
    !value.fromRegionId ||
    !('easing' in value)
  )
    return undefined;
  const easing = Object.values(VideoTemporalEasing).find((candidate) => candidate === value.easing);
  return easing ? { fromRegionId: value.fromRegionId, easing } : undefined;
}

export {
  resolveMotionConnectionCandidate,
  resolveMotionConnectionSource,
  resolveMotionConnectionEdges,
  resolveMotionConnectionVideo,
  motionWindowConnectionClips,
} from './connections';

export function createMotionFocusAreaFromPointScale(
  project: Pick<VideoProject, 'height' | 'width'>,
  focusPoint: { x: number; y: number },
  scale: number
): VideoProjectMotionArea {
  const safeScale = clampNumber(Number.isFinite(scale) ? scale : 1, 1, 4);
  const width = clampFocusAreaSize(project.width, project.width / safeScale);
  const height = clampFocusAreaSize(project.height, project.height / safeScale);

  return (
    normalizeMotionFocusArea(project, {
      height,
      width,
      x: focusPoint.x - width / 2,
      y: focusPoint.y - height / 2,
    }) ?? {
      height,
      width,
      x: clampFocusAreaOrigin(focusPoint.x - width / 2, width, project.width),
      y: clampFocusAreaOrigin(focusPoint.y - height / 2, height, project.height),
    }
  );
}

export function getMotionFocusAreaCenter(area: VideoProjectMotionArea) {
  return motionFocusAreaPoint(area, 0.5, 0.5);
}

function resolveMotionDuration(project: Pick<VideoProject, 'duration'>, duration: number): number {
  return clampNumber(
    Number.isFinite(duration) ? duration : 0,
    0.1,
    Math.max(0.1, project.duration || 0.1)
  );
}

function resolveMotionFocusPoint(
  project: Pick<VideoProject, 'height' | 'width'>,
  region: VideoProjectMotionRegion
) {
  return region.focusPoint &&
    Number.isFinite(region.focusPoint.x) &&
    Number.isFinite(region.focusPoint.y)
    ? {
        x: clampNumber(
          region.focusPoint.x,
          region.focusArea?.axes ? -MAX_MOTION_AREA_COORDINATE : 0,
          region.focusArea?.axes ? MAX_MOTION_AREA_COORDINATE : project.width
        ),
        y: clampNumber(
          region.focusPoint.y,
          region.focusArea?.axes ? -MAX_MOTION_AREA_COORDINATE : 0,
          region.focusArea?.axes ? MAX_MOTION_AREA_COORDINATE : project.height
        ),
      }
    : getProjectCenter(project);
}

function resolveMotionTargetAction(
  project: Pick<VideoProject, 'actionEvents' | 'clips'>,
  target: VideoProjectMotionRegion['targetAction']
) {
  if (!target) return null;
  const event = project.actionEvents.find((item) => item.id === target.eventId);
  if (!event) return null;
  const anchor = event.anchor;
  if (anchor.kind === 'project') return target.clipId === null ? target : null;
  return project.clips.some(
    (clip) =>
      clip.type === 'VIDEO' &&
      clip.id === target.clipId &&
      clip.sourceInstanceId === anchor.sourceInstanceId &&
      anchor.sourceTime >= clip.sourceStart &&
      anchor.sourceTime < clip.sourceStart + clip.sourceDuration
  )
    ? target
    : null;
}

export function resolveMotionOverlayZoomMode(
  overlayZoomMode: VideoProjectMotionRegion['overlayZoomMode']
): VideoMotionOverlayZoomMode {
  return Object.values(VideoMotionOverlayZoomMode).includes(
    overlayZoomMode as VideoMotionOverlayZoomMode
  )
    ? (overlayZoomMode as VideoMotionOverlayZoomMode)
    : DEFAULT_VIDEO_MOTION_OVERLAY_ZOOM_MODE;
}

export const DEFAULT_MOTION_REGION_DURATION = 2.8;

export function createVideoProjectMotionRegion(
  project: Pick<VideoProject, 'height' | 'width' | 'cursorFocusPath'>,
  startTime: number,
  phaseTransitions?: MotionPhaseTransitions
): VideoProjectMotionRegion {
  return {
    ...(phaseTransitions ? { phaseTransitions: { ...phaseTransitions } } : {}),
    ...(project.cursorFocusPath?.mode === 'follow'
      ? { cursorComposition: { ...DEFAULT_CURSOR_COMPOSITION } }
      : {}),
    duration: DEFAULT_MOTION_REGION_DURATION,
    easing: VideoTemporalEasing.EASE_IN_OUT,
    focusArea: null,
    focusMode:
      project.cursorFocusPath?.mode === 'follow'
        ? VideoMotionFocusMode.CURSOR
        : VideoMotionFocusMode.MANUAL,
    focusPoint: getProjectCenter(project),
    id: crypto.randomUUID(),
    motionBlurAmount: 0,
    overlayZoomMode: DEFAULT_VIDEO_MOTION_OVERLAY_ZOOM_MODE,

    scale: 1.35,
    startTime: Math.max(0, startTime),
    targetAction: null,
    zoomInDuration: 0.35,
    zoomOutDuration: 0.35,
  };
}

export function normalizeVideoProjectMotionRegion(
  project: Pick<VideoProject, 'actionEvents' | 'clips' | 'duration' | 'height' | 'width'>,
  region: VideoProjectMotionRegion
): VideoProjectMotionRegion {
  const keys = parseQuickEditFocusKeys(region.keys, motionFocusFamily(region));
  const sourceBinding = parseMotionSourceBinding(region.sourceBinding);
  const border = parseQuickEditBorder(region.border);
  const borderTarget = region.borderTarget;
  const spotlight = border ? null : parseQuickEditSpotlight(region.spotlight);
  const spotlightTarget = region.spotlightTarget;
  const duration = resolveMotionDuration(project, region.duration);
  const animation = isMotionAnimation(region.animation) ? region.animation : undefined;
  const animationDuration = sourceBinding?.animation.duration ?? animation?.duration ?? duration;
  const focusArea = normalizeMotionFocusArea(project, region.focusArea);
  const focusPoint = resolveMotionFocusPoint(project, region);
  const targetAction = resolveMotionTargetAction(project, region.targetAction);
  const focusMode = resolveMotionFocusMode(region.focusMode);
  const scale = resolveMotionScale(region.scale);
  const incomingConnection = normalizeMotionConnection(region.incomingConnection);
  const startTime = resolveMotionStartTime(project.duration, region.startTime, duration);
  const cameraFollow = parseCameraFollowSettings(region.cameraFollow);
  const motionBlur = parseMotionBlurPhases(region.motionBlur);
  const phaseTransitions = parseMotionPhaseTransitions(region.phaseTransitions);
  const phaseRegion = phaseTransitions ? { ...region, phaseTransitions } : region;
  const enter = motionTransitionSettings(phaseRegion, 'enter');
  const exit = motionTransitionSettings(phaseRegion, 'exit');
  const retainedPhases = sourceBinding?.coordinateSpace === 'source-window';
  const enterDuration =
    retainedPhases || enter.type === 'none' ? region.zoomInDuration : enter.duration;
  const exitDuration =
    retainedPhases || exit.type === 'none' ? region.zoomOutDuration : exit.duration;

  return projectMotionSourceBinding(project, {
    ...(region.overlapPolicy === 'suppress' ? { overlapPolicy: region.overlapPolicy } : {}),
    ...(keys ? { keys } : {}),
    ...(region.effect === '3d' ? { effect: '3d' as const } : {}),
    ...(region.effect === '3d' && region.spatialMotion
      ? { spatialMotion: region.spatialMotion }
      : {}),
    ...(border && (borderTarget === 'viewport' || (borderTarget === 'window' && sourceBinding))
      ? { border, borderTarget }
      : {}),
    ...(spotlight &&
    (spotlightTarget === 'viewport' ||
      ((spotlightTarget === 'window' ||
        spotlightTarget === 'scene' ||
        spotlightTarget === 'source-scene') &&
        sourceBinding))
      ? { spotlight, spotlightTarget }
      : {}),
    ...(cameraFollow ? { cameraFollow } : {}),
    ...(motionBlur ? { motionBlur } : {}),
    ...normalizeMotionSpatialSettings(region),
    ...(phaseTransitions ? { phaseTransitions } : {}),
    ...(sourceBinding ? { sourceBinding } : {}),
    ...(animation ? { animation } : {}),
    ...(incomingConnection ? { incomingConnection } : {}),

    duration,
    easing: Object.values(VideoTemporalEasing).includes(region.easing)
      ? region.easing
      : VideoTemporalEasing.EASE_IN_OUT,
    focusArea,
    focusMode,
    focusPoint,
    id: region.id,
    motionBlurAmount: resolveMotionBlurAmount(region.motionBlurAmount),
    overlayZoomMode: resolveMotionOverlayZoomMode(region.overlayZoomMode),

    scale,
    startTime,
    targetAction,
    zoomInDuration: clampNumber(
      Number.isFinite(enterDuration) ? enterDuration : 0,
      0,
      enter.type === 'none' || (retainedPhases && phaseTransitions?.enter !== undefined)
        ? 60
        : animationDuration
    ),
    zoomOutDuration: clampNumber(
      Number.isFinite(exitDuration) ? exitDuration : 0,
      0,
      exit.type === 'none' || (retainedPhases && phaseTransitions?.exit !== undefined)
        ? 60
        : animationDuration
    ),
  });
}

/** Whole later intervals stay editable but cannot replace an already accepted spatial effect. */
export function resolveActiveSpatialMotionRegions(
  project: Pick<VideoProject, 'motionRegions' | 'clips'>
) {
  const accepted: VideoProjectMotionRegion[] = [];
  for (const region of project.motionRegions ?? []) {
    if (region.effect !== '3d' || region.duration <= 0 || region.sourceBinding?.dormant) continue;
    if (
      accepted.some((other) => {
        if (
          other.sourceBinding?.coordinateSpace === 'source-window' &&
          region.sourceBinding?.coordinateSpace === 'source-window' &&
          other.sourceBinding.clipId !== region.sourceBinding.clipId
        )
          return false;
        const destination = project.motionRegions?.find(
          (r) => r.effect === '3d' && resolveMotionConnectionSource(project, r)?.id === other.id
        );
        const end = destination?.startTime ?? other.startTime + other.duration;
        return region.startTime < end && region.startTime + region.duration > other.startTime;
      })
    )
      continue;
    accepted.push(region);
  }
  return accepted;
}
