import { cameraForSource } from './motion/layer-camera';
import { mapCompositionPointThroughSourceContent } from './motion/source-window';
import { resolveVideoProjectActionPresentations } from '../project/action-presentation';
import {
  mapSourceNormalizedPointToVisualLayer,
  mapVisualLayerPointToSourceNormalized,
} from './draw/fitted-media';
import { mapCompositionPointThroughCamera, mapViewportPointToComposition } from './motion';
import { resolveVideoCompositionActionSourceMapping } from './timeline/frame/actions';
import type { VideoCompositionCameraState } from './types';
import type { VideoProjectActionOccurrence } from '../project/action-occurrences';
import {
  type VideoProject,
  type VideoProjectClip,
  VideoMotionOverlayZoomMode,
  VideoProjectClipType,
  VideoProjectTrackRole,
} from '../project/types/index';

export function shouldLockVideoClipToViewport(
  clip: Pick<VideoProjectClip, 'type' | 'trackId'>,
  camera: VideoCompositionCameraState,
  project: Pick<VideoProject, 'tracks'>
) {
  if (
    clip.type === VideoProjectClipType.VIDEO &&
    project.tracks.find((track) => track.id === clip.trackId)?.role === VideoProjectTrackRole.CAMERA
  ) {
    return true;
  }
  if (
    (camera.overlayZoomMode ?? VideoMotionOverlayZoomMode.LOCK_OVERLAYS) !==
    VideoMotionOverlayZoomMode.LOCK_OVERLAYS
  ) {
    return false;
  }

  switch (clip.type) {
    case VideoProjectClipType.TEXT:
    case VideoProjectClipType.SUBTITLE:
    case VideoProjectClipType.ANNOTATION:
    case VideoProjectClipType.EFFECT:
    case VideoProjectClipType.SHAPE:
      return true;
    case VideoProjectClipType.VIDEO:
    case VideoProjectClipType.IMAGE:
    case VideoProjectClipType.AUDIO:
      return false;
  }
}

/** Direct editing is unavailable for arbitrary effect warps without an inverse mapping. */
export function canEditVideoActionOccurrence(
  project: VideoProject,
  occurrence: VideoProjectActionOccurrence,
  currentTime: number
): boolean {
  if (!Number.isFinite(currentTime)) return false;
  if (occurrence.clipId === null) return true;
  const clip = project.clips.find((item) => item.id === occurrence.clipId);
  if (!clip || currentTime < clip.startTime || currentTime >= clip.startTime + clip.duration)
    return false;
  return !(project.effectInstances ?? []).some(
    (effect) =>
      effect.enabled &&
      currentTime >= effect.startTime &&
      currentTime < effect.startTime + effect.duration &&
      ((effect.target.kind === 'clip' && effect.target.clipId === clip.id) ||
        (effect.target.kind === 'transition' &&
          project.transitions?.some(
            (transition) =>
              'transitionId' in effect.target &&
              transition.id === effect.target.transitionId &&
              (transition.leadingClipId === clip.id || transition.trailingClipId === clip.id)
          )))
  );
}

/** Bind the selected action's effective point once for this project revision. */
export function prepareVideoActionOccurrencePoint(
  project: VideoProject,
  occurrence: VideoProjectActionOccurrence
) {
  const point =
    resolveVideoProjectActionPresentations(project).find(
      (item) =>
        item.occurrence.eventId === occurrence.eventId &&
        item.occurrence.clipId === occurrence.clipId
    )?.point ?? null;
  if (!point) return null;
  const clip = project.clips.find((item) => item.id === occurrence.clipId);
  const projectPoint = (time: number, camera: VideoCompositionCameraState) => {
    if (!canEditVideoActionOccurrence(project, occurrence, time)) return null;
    if (occurrence.clipId === null) return point;
    const mapping = resolveVideoCompositionActionSourceMapping(project, occurrence, time);
    const mapped = mapping && mapSourceNormalizedPointToVisualLayer({ ...mapping, point });
    if (!mapped || !clip) return mapped;
    const owner = cameraForSource(camera, clip.id);
    if (
      (owner.sourceClipId && owner.sourceClipId !== clip.id) ||
      shouldLockVideoClipToViewport(clip, owner, project)
    )
      return mapViewportPointToComposition(mapped, camera);
    const inner =
      owner.sourceClipId === clip.id
        ? mapCompositionPointThroughSourceContent(project, owner, time, mapped)
        : mapped;
    if (owner === camera) return inner;
    const viewport = mapCompositionPointThroughCamera(inner, owner);
    return viewport && mapViewportPointToComposition(viewport, camera);
  };
  // Receipt selection and the mounted handle read the same projected pose.
  let last:
    | { time: number; camera: VideoCompositionCameraState; point: ReturnType<typeof projectPoint> }
    | undefined;
  return (time: number, camera: VideoCompositionCameraState) => {
    if (!last || last.time !== time || last.camera !== camera)
      last = { time, camera, point: projectPoint(time, camera) };
    return last.point;
  };
}

export function mapVideoActionOccurrencePointToScene(
  project: VideoProject,
  occurrence: VideoProjectActionOccurrence,
  currentTime: number,
  camera: VideoCompositionCameraState
) {
  return prepareVideoActionOccurrencePoint(project, occurrence)?.(currentTime, camera) ?? null;
}

export function mapScenePointToVideoActionOccurrence(
  project: VideoProject,
  occurrence: VideoProjectActionOccurrence,
  currentTime: number,
  camera: VideoCompositionCameraState,
  point: { x: number; y: number }
) {
  if (!canEditVideoActionOccurrence(project, occurrence, currentTime)) return null;
  if (occurrence.clipId === null) return point;
  const clip = project.clips.find((item) => item.id === occurrence.clipId);
  if (!clip) return null;
  const owner = cameraForSource(camera, clip.id);
  const locked =
    (owner.sourceClipId && owner.sourceClipId !== clip.id) ||
    shouldLockVideoClipToViewport(clip, owner, project);
  let mapped: typeof point | null = point;
  if (locked || owner !== camera) {
    mapped = mapCompositionPointThroughCamera(point, camera);
    if (mapped && !locked) mapped = mapViewportPointToComposition(mapped, owner);
  }
  if (mapped && !locked && owner.sourceClipId === clip.id)
    mapped = mapCompositionPointThroughSourceContent(project, owner, currentTime, mapped, true);
  const mapping = resolveVideoCompositionActionSourceMapping(project, occurrence, currentTime);
  return mapping && mapped
    ? mapVisualLayerPointToSourceNormalized({ ...mapping, point: mapped })
    : null;
}
