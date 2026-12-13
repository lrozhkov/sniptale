import { getEffectClipObjectLayout } from '../../../../features/video/project/effect-instance/layout';
import type React from 'react';

import type { VideoCompositionCameraState } from '../../../../features/video/composition/types';
import type {
  VideoProject,
  VideoProjectClip,
  VideoProjectTransform,
} from '../../../../features/video/project/types/index';
import {
  getPreviewStageInteractionScale,
  mapClientPointToCompositionPoint,
  previewClipCamera,
  shouldLockPreviewClipToViewport,
} from '../canvas/geometry';
import {
  DEFAULT_PREVIEW_STAGE_SNAP_SETTINGS,
  snapClipTransform,
  previewSnapTargets,
  type PreviewStageGuide,
  type PreviewStageSnapSettings,
} from '../canvas/snap';
import {
  startPreviewTransformGesture,
  type PreviewTransformGestureHooks,
} from '../canvas/transform/gesture';
import {
  resizePreviewTransform,
  type PreviewTransformResizeHandle,
} from '../canvas/transform/geometry';
import {
  createPreviewTransformGestureState,
  type PreviewTransformClientPoint,
  type PreviewTransformGestureState,
} from '../canvas/transform/state';

type ResizeHandle = 'rotate' | 'move' | PreviewTransformResizeHandle;
const PREVIEW_RESIZE_MIN_SIZE = 40;

export interface InteractionState extends PreviewTransformGestureState {
  aspectRatio?: number | undefined;
  camera: VideoCompositionCameraState;
  clip: VideoProjectClip;
  mode: ResizeHandle;
  projectivePointer?: {
    origin: { x: number; y: number };
    map(point: PreviewTransformClientPoint): { x: number; y: number } | null;
  };
  scaleX: number;
  scaleY: number;
}

function createPreviewStageInteractionState(params: {
  clip: VideoProjectClip;
  camera: VideoCompositionCameraState;
  currentTime?: number;
  event: React.PointerEvent;
  mode: ResizeHandle;
  project: VideoProject;
  stage: HTMLDivElement;
}): InteractionState | null {
  const { clip, event, mode, project, stage } = params;
  const camera = previewClipCamera(clip, params.camera, project);
  const interactionScale = getPreviewStageInteractionScale(
    stage,
    project,
    camera,
    shouldLockPreviewClipToViewport(clip, camera, project)
  );
  let projectivePointer: InteractionState['projectivePointer'];
  if (
    mode === 'rotate' ||
    (clip.type === 'EFFECT' && clip.attachment?.kind === 'source') ||
    (camera.spatial && !shouldLockPreviewClipToViewport(clip, camera, project))
  ) {
    const map = (point: PreviewTransformClientPoint) =>
      mapClientPointToCompositionPoint({
        camera,
        clip,
        currentTime: params.currentTime ?? 0,
        lockToViewport: shouldLockPreviewClipToViewport(clip, camera, project),
        project,
        stage,
        clientX: point.clientX,
        clientY: point.clientY,
        clampToViewport: false,
      });
    const origin = map(event);
    if (!origin) return null;
    projectivePointer = { origin, map };
  }
  const gestureState = createPreviewTransformGestureState({
    clipId: clip.id,
    origin: { clientX: event.clientX, clientY: event.clientY },
    transform: clip.transform,
  });
  const layout = getEffectClipObjectLayout(project, clip);
  return {
    ...gestureState,
    ...(projectivePointer ? { projectivePointer } : {}),
    aspectRatio: layout?.resize === 'scale' ? layout.width / layout.height : undefined,
    camera,
    clip,
    mode,
    scaleX: interactionScale.scaleX,
    scaleY: interactionScale.scaleY,
  };
}

export function beginPreviewStageInteraction(params: {
  clip: VideoProjectClip;
  camera: VideoCompositionCameraState;
  currentTime?: number;
  cleanupRef: React.MutableRefObject<(() => void) | null>;
  event: React.PointerEvent;
  gestureHooks?: PreviewTransformGestureHooks;
  interactionRef: React.MutableRefObject<InteractionState | null>;
  mode: ResizeHandle;
  onSelectClip: (clipId: string | null) => void;
  onUpdateClipTransform: (clipId: string, patch: Partial<VideoProjectClip['transform']>) => void;
  onGuideChange?: (guides: PreviewStageGuide[]) => void;
  project: VideoProject;
  snapSettings?: PreviewStageSnapSettings;
  stage: HTMLDivElement | null;
  tracks: VideoProject['tracks'];
}): void {
  if (params.event.button === 2) return;
  stopPreviewStagePointerEvent(params.event);
  if (isPreviewStageInteractionBlocked(params.tracks, params.clip.trackId, params.stage)) return;
  params.onSelectClip(params.clip.id);

  const stage = params.stage;
  if (!stage) return;
  params.cleanupRef.current?.();
  const state = createPreviewStageInteractionState({
    clip: params.clip,
    camera: params.camera,
    currentTime: params.currentTime ?? 0,
    event: params.event,
    mode: params.mode,
    project: params.project,
    stage,
  });
  if (!state) return;
  params.interactionRef.current = state;
  startPreviewStageTransform(params, state);
}

function startPreviewStageTransform(
  params: Parameters<typeof beginPreviewStageInteraction>[0],
  state: InteractionState
): void {
  const onGuideChange = params.onGuideChange ?? (() => undefined);
  const targets = params.snapSettings?.magnetEnabled
    ? previewSnapTargets(params.project, state.clip.id, params.currentTime ?? 0)
    : undefined;
  params.cleanupRef.current = startPreviewTransformGesture({
    ...params.gestureHooks,
    onCommit: (clipId, transform) =>
      params.onUpdateClipTransform(
        clipId,
        state.mode === 'move' && state.clip.type === 'EFFECT'
          ? { x: transform.x, y: transform.y }
          : transform
      ),
    onFinish: () => {
      if (params.interactionRef.current === state) params.interactionRef.current = null;
      params.cleanupRef.current = null;
      onGuideChange([]);
    },
    resolveTransform: (point) =>
      resolvePreviewStageTransform({
        targets,
        onGuideChange,
        point,
        project: params.project,
        settings: params.snapSettings ?? DEFAULT_PREVIEW_STAGE_SNAP_SETTINGS,
        state,
      }),
    state,
  });
}

function resolvePreviewStageTransform(params: {
  targets: ReturnType<typeof previewSnapTargets> | undefined;
  onGuideChange: (guides: PreviewStageGuide[]) => void;
  point: PreviewTransformClientPoint;
  project: VideoProject;
  settings: PreviewStageSnapSettings;
  state: InteractionState;
}): VideoProjectTransform | null {
  const pointer = params.state.projectivePointer;
  const point = pointer?.map(params.point);
  if (pointer && !point) return null;
  if (params.state.mode === 'rotate') {
    if (!pointer || !point) return null;
    const transform = params.state.authoritativeTransform;
    const cx = transform.x + transform.width / 2;
    const cy = transform.y + transform.height / 2;
    if (point.x === cx && point.y === cy) return params.state.previewTransform;
    const angle =
      Math.atan2(point.y - cy, point.x - cx) -
      Math.atan2(pointer.origin.y - cy, pointer.origin.x - cx);
    const degrees = (Math.atan2(Math.sin(angle), Math.cos(angle)) * 180) / Math.PI;
    return { ...transform, rotation: (transform.rotation + degrees) % 360 };
  }
  const delta =
    pointer && point
      ? {
          x: point.x - pointer.origin.x,
          y: point.y - pointer.origin.y,
        }
      : {
          x: (params.point.clientX - params.state.origin.clientX) / params.state.scaleX,
          y: (params.point.clientY - params.state.origin.clientY) / params.state.scaleY,
        };
  const transform = resolveUnsnappedTransform(params.state, params.state.mode, delta);
  if (params.state.clip.type === 'EFFECT' && params.state.clip.attachment?.kind === 'source') {
    params.onGuideChange([]);
    return transform;
  }
  const snapped = snapClipTransform({
    targets: params.targets,
    clip: params.state.clip,
    mode: params.state.mode === 'move' || params.state.aspectRatio ? 'move' : 'resize',
    project: params.project,
    settings: params.settings,
    transform,
  });
  params.onGuideChange(snapped.guides);
  return snapped.transform;
}

function resolveUnsnappedTransform(
  state: InteractionState,
  mode: Exclude<ResizeHandle, 'rotate'>,
  delta: { x: number; y: number }
): VideoProjectTransform {
  if (mode === 'move') {
    return {
      ...state.authoritativeTransform,
      x: state.authoritativeTransform.x + delta.x,
      y: state.authoritativeTransform.y + delta.y,
    };
  }
  return resizePreviewTransform({
    aspectRatio: state.aspectRatio,
    delta,
    handle: mode,
    minSize: PREVIEW_RESIZE_MIN_SIZE,
    transform: state.authoritativeTransform,
  });
}

function stopPreviewStagePointerEvent(event: React.PointerEvent): void {
  event.stopPropagation();
  event.preventDefault();
}

function isPreviewStageInteractionBlocked(
  tracks: VideoProject['tracks'],
  trackId: string,
  stage: HTMLDivElement | null
): boolean {
  const clipTrack = tracks.find((track) => track.id === trackId);
  return Boolean(clipTrack?.locked || !stage);
}
