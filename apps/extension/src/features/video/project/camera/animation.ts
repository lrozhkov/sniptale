import type { CameraShadowDirection } from './shadow-direction';
import {
  getVideoClipSourceTime,
  getCameraLayoutTime,
  getCameraLayoutRate,
  getCameraLayoutTimelineTime,
} from '../timeline/rate';
import { isCameraHiddenAt } from './visibility';
import {
  DEFAULT_CAMERA_APPEARANCE,
  interpolateCameraCrop,
  type CameraAppearance,
  type CameraCrop,
} from './appearance';
import type { VideoProjectClip, VideoProjectVideoClip, VideoProject } from '../types';
import type { VideoProjectTransform } from '../types/layout';
import type { VideoMediaFitMode } from '../types/media';
import { resolveCameraSplitPresentation, type CameraScreenBehavior } from './split';
import { cameraTransitionPhaseProgress } from './transition-phase';

type CameraPosition = NonNullable<VideoProjectVideoClip['cameraPositions']>[number];

export type CameraPositionEdit =
  | { kind: 'shadow-direction'; direction: CameraShadowDirection }
  | { kind: 'screen-behavior'; behavior: CameraScreenBehavior }
  | { kind: 'offset'; offsetSeconds: number }
  | { kind: 'mirror'; mirrored: boolean }
  | { kind: 'appearance'; appearance: CameraAppearance }
  | { kind: 'crop'; crop: CameraCrop | null }
  | { kind: 'hide'; start: number; end: number; id?: string }
  | { kind: 'show'; id: string }
  | { kind: 'add' }
  | { kind: 'select'; id: string | null }
  | { kind: 'remove'; id: string }
  | { kind: 'update'; id: string; sourceTime?: number; transition?: CameraPosition['transition'] };

export function cameraSourceTime(clip: VideoProjectVideoClip, time: number): number {
  if (clip.cameraTiming?.timeDomain === 'result') return getCameraLayoutTime(clip, time);
  return (
    clip.sourceStart +
    Math.max(0, Math.min(clip.duration, time - clip.startTime)) * (clip.playbackRate ?? 1)
  );
}

/** Authored camera intervals advance in result seconds or in the legacy source clock. */
export function cameraTimingRate(clip: VideoProjectVideoClip): number {
  return clip.cameraTiming?.timeDomain === 'result'
    ? getCameraLayoutRate(clip)
    : (clip.playbackRate ?? 1);
}

/** Convert a camera destination or visibility boundary back to its timeline position. */
export function cameraTimelineTime(clip: VideoProjectVideoClip, time: number): number {
  return clip.cameraTiming?.timeDomain === 'result'
    ? getCameraLayoutTimelineTime(clip, time)
    : clip.startTime + (time - clip.sourceStart) / cameraTimingRate(clip);
}

export function activeCameraPosition(
  clip: VideoProjectVideoClip,
  time: number
): CameraPosition | undefined {
  const sourceTime = cameraSourceTime(clip, time);
  return clip.cameraPositions?.findLast((position) => position.sourceTime <= sourceTime + 1e-7);
}

export function resolveCameraClip(
  clip: VideoProjectVideoClip,
  time: number
): VideoProjectVideoClip {
  const sourceTime = cameraSourceTime(clip, time);
  const positions = clip.cameraPositions ?? [];
  const appearance = clip.cameraAppearance ?? DEFAULT_CAMERA_APPEARANCE;
  const hasCrop = positions.some(
    (position) => position.crop !== undefined || position.phase?.from?.crop !== undefined
  );
  if (clip.cameraTiming?.transitions === 'bounded') {
    const index = positions.findLastIndex((position) => position.sourceTime <= sourceTime);
    const position = positions[index];
    if (!position) return clip;
    const previous = position.phase?.from ?? positions[index - 1];
    const from = previous
      ? {
          ...clip,
          transform: previous.transform,
          fitMode: previous.fitMode,
          ...(hasCrop
            ? { cameraAppearance: { ...appearance, ...(previous.crop ?? appearance) } }
            : {}),
        }
      : clip;
    return interpolateCameraPosition(
      from,
      position,
      sourceTime,
      hasCrop ? appearance : undefined,
      effectiveCameraTransitionDuration(clip, position)
    );
  }
  let visual = clip;
  for (let index = 0; index < positions.length; index += 1) {
    const position = positions[index];
    if (!position || position.sourceTime > sourceTime) break;
    const evaluationTime = Math.min(sourceTime, positions[index + 1]?.sourceTime ?? Infinity);
    visual = interpolateCameraPosition(
      visual,
      position,
      evaluationTime,
      hasCrop ? appearance : undefined
    );
  }
  return visual;
}

function interpolateCameraPosition(
  clip: VideoProjectVideoClip,
  position: CameraPosition,
  sourceTime: number,
  baseAppearance?: CameraAppearance,
  effectiveDuration?: number
): VideoProjectVideoClip {
  const from = clip.transform;
  const duration =
    effectiveDuration ??
    (position.transition.kind === 'instant' ? 0 : position.transition.duration);
  const progress = cameraPositionProgress(position, sourceTime, duration);
  if (progress === 0) return clip;
  const eased = progress * progress * (3 - 2 * progress);
  const appearance = baseAppearance
    ? {
        cameraAppearance: {
          ...baseAppearance,
          ...interpolateCameraCrop(
            clip.cameraAppearance ?? baseAppearance,
            position.crop ?? baseAppearance,
            eased
          ),
        },
      }
    : {};
  if (progress >= 1)
    return { ...clip, ...appearance, transform: position.transform, fitMode: position.fitMode };
  const mix = (a: number, b: number) => a + (b - a) * eased;
  const scale =
    position.transition.kind === 'shrink' ? 1 - 0.55 * Math.sin(Math.PI * progress) ** 2 : 1;
  const width = mix(from.width, position.transform.width) * scale;
  const height = mix(from.height, position.transform.height) * scale;
  return {
    ...clip,
    ...appearance,
    // Crop during the move; corner presets end at the source aspect ratio.
    fitMode: 'COVER',
    transform: {
      x:
        mix(from.x + from.width / 2, position.transform.x + position.transform.width / 2) -
        width / 2,
      y:
        mix(from.y + from.height / 2, position.transform.y + position.transform.height / 2) -
        height / 2,
      width,
      height,
      rotation: mix(from.rotation, position.transform.rotation),
      opacity: mix(from.opacity, position.transform.opacity),
    },
  };
}

function cameraPositionProgress(position: CameraPosition, time: number, duration: number) {
  if (position.phase) return cameraTransitionPhaseProgress(position.phase, time);
  return duration > 0 ? Math.min(1, Math.max(0, (time - position.sourceTime) / duration)) : 1;
}

export function resolveCameraVisualClip(
  project: VideoProject,
  clip: VideoProjectClip,
  time: number
): VideoProjectClip {
  if (
    clip.type !== 'VIDEO' ||
    !project.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA')
  )
    return clip;
  const visual = resolveCameraClip(clip, time);
  const split = resolveCameraSplitPresentation(project, clip, time);
  const presented = split
    ? {
        ...visual,
        transform: split.camera,
        fitMode:
          split.screen.width < 1 ||
          split.screen.height < 1 ||
          !!split.screen.clip ||
          !!split.screen.cameraOverlay
            ? ('COVER' as const)
            : visual.fitMode,
        ...(split.screen.width < 1 ||
        split.screen.height < 1 ||
        !!split.screen.clip ||
        !!split.screen.cameraOverlay
          ? {
              cameraAppearance: {
                ...appearanceForSplit(visual),
                shape: 'rounded' as const,
                roundness: 0,
              },
              shadowIntensity: 0,
            }
          : {}),
      }
    : visual;
  return !hasCameraMediaAt(project, clip, time) ||
    isCameraHiddenAt(clip.cameraHiddenRanges ?? [], cameraSourceTime(clip, time))
    ? { ...presented, transform: { ...presented.transform, opacity: 0 } }
    : presented;
}

function appearanceForSplit(clip: VideoProjectVideoClip): CameraAppearance {
  return clip.cameraAppearance ?? DEFAULT_CAMERA_APPEARANCE;
}

/** Edits a destination; interpolation is only a render concern. */
export function updateCameraPositionVisual(
  clip: VideoProjectVideoClip,
  time: number,
  patch: { transform?: Partial<VideoProjectTransform>; fitMode?: VideoMediaFitMode }
): VideoProjectVideoClip {
  const position = activeCameraPosition(clip, time);
  if (!position)
    return {
      ...clip,
      ...(patch.fitMode ? { fitMode: patch.fitMode } : {}),
      transform: { ...clip.transform, ...patch.transform },
    };
  return {
    ...clip,
    cameraPositions:
      clip.cameraPositions?.map((item) =>
        item.id === position.id
          ? {
              ...item,
              ...(patch.fitMode ? { fitMode: patch.fitMode } : {}),
              transform: { ...item.transform, ...patch.transform },
            }
          : item
      ) ?? [],
  };
}

export function canAddCameraPosition(project: VideoProject, clipId: string, time: number): boolean {
  const clip = project.clips.find((item) => item.id === clipId);
  if (
    !clip ||
    clip.type !== 'VIDEO' ||
    !project.tracks.some(
      (track) => track.id === clip.trackId && track.role === 'CAMERA' && !track.locked
    )
  )
    return false;
  const sourceTime = cameraSourceTime(clip, time);
  return (
    time > clip.startTime &&
    time < clip.startTime + clip.duration &&
    (clip.cameraPositions?.length ?? 0) < 512 &&
    !clip.cameraPositions?.some(
      (item) => Math.abs(item.sourceTime - sourceTime) < cameraTimingRate(clip) / project.fps
    )
  );
}

/** Convert a canvas rectangle back into its destination while preserving this rendered frame. */
export function resolveCameraDestinationTransform(
  clip: VideoProjectVideoClip,
  time: number,
  transform: Partial<VideoProjectTransform>
): VideoProjectTransform | null {
  const position = activeCameraPosition(clip, time);
  const visual = resolveCameraClip(clip, time).transform;
  const desired = { ...visual, ...transform };
  if (!position) return desired;
  const duration = effectiveCameraTransitionDuration(clip, position);
  const progress = cameraPositionProgress(position, cameraSourceTime(clip, time), duration);
  if (progress >= 1) return desired;
  const weight = progress * progress * (3 - 2 * progress);
  // At the exact transition start the destination has no influence on the displayed frame.
  if (weight < 1e-8) return null;
  const scale =
    position.transition.kind === 'shrink' ? 1 - 0.55 * Math.sin(Math.PI * progress) ** 2 : 1;
  const target = position.transform;
  const width = target.width + (desired.width - visual.width) / (weight * scale);
  const height = target.height + (desired.height - visual.height) / (weight * scale);
  return {
    width,
    height,
    x:
      target.x +
      target.width / 2 +
      (desired.x + desired.width / 2 - visual.x - visual.width / 2) / weight -
      width / 2,
    y:
      target.y +
      target.height / 2 +
      (desired.y + desired.height / 2 - visual.y - visual.height / 2) / weight -
      height / 2,
    rotation: target.rotation + (desired.rotation - visual.rotation) / weight,
    opacity: target.opacity + (desired.opacity - visual.opacity) / weight,
  };
}

/** Effective render duration; authored transition durations remain unchanged. */
export function effectiveCameraTransitionDuration(
  clip: VideoProjectVideoClip,
  position: CameraPosition
): number {
  if (position.transition.kind === 'instant') return 0;
  if (clip.cameraTiming?.transitions !== 'bounded') return position.transition.duration;
  const next = clip.cameraPositions?.find((item) => item.sourceTime > position.sourceTime);
  return Math.min(
    position.transition.duration,
    (next?.sourceTime ?? Infinity) - position.sourceTime
  );
}

/** Coverage uses actual camera media seconds and never freezes an out-of-range frame. */
export function hasCameraMediaAt(
  project: VideoProject,
  clip: VideoProjectClip,
  time: number
): boolean {
  if (clip.type !== 'VIDEO' || !clip.cameraTiming) return true;
  const mediaTime = getVideoClipSourceTime(clip, time, project.fps);
  const duration = project.assets.find((asset) => asset.id === clip.assetId)?.metadata.duration;
  return (
    Number.isFinite(mediaTime) &&
    mediaTime >= 0 &&
    typeof duration === 'number' &&
    Number.isFinite(duration) &&
    mediaTime < duration
  );
}
