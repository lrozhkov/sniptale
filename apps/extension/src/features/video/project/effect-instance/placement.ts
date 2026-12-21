import { VIDEO_PROJECT_ATTACHMENT_GEOMETRY } from '../types/export';
import type { VideoProjectRenderScope } from '../export/render-scope';
import {
  getVideoProjectTrackLogicalLaneIds,
  resolveClipLogicalLaneId,
} from '../timeline/logical-lanes';
import type { VideoProject, VideoProjectEffectClip, VideoProjectVideoClip } from '../types';

export function getEffectInsertionError(
  project: VideoProject,
  trackId: string,
  start: number,
  duration: number,
  timelineLaneId?: string | null
): 'effectTargetMissing' | 'effectTargetOccupied' | null {
  const track = project.tracks.find((track) => track.id === trackId);
  if (
    !track ||
    track.locked ||
    track.kind !== 'PRIMARY' ||
    track.role === 'CAMERA' ||
    !Number.isFinite(start) ||
    start < 0 ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return 'effectTargetMissing';
  const lane = resolveClipLogicalLaneId({ timelineLaneId: timelineLaneId ?? null });
  if (!getVideoProjectTrackLogicalLaneIds(project, trackId).includes(lane))
    return 'effectTargetMissing';
  return project.clips.some(
    (clip) =>
      clip.trackId === trackId &&
      resolveClipLogicalLaneId(clip) === lane &&
      clip.startTime < start + duration &&
      clip.startTime + clip.duration > start
  )
    ? 'effectTargetOccupied'
    : null;
}

/** Selects this source placement only; an absent placement does not select another video. */
export function resolveEffectSourceClip(
  project: VideoProjectRenderScope,
  host: Pick<VideoProjectEffectClip, 'attachment'>,
  time: number
): VideoProjectVideoClip | undefined {
  const binding = host.attachment;
  if (binding?.kind !== 'source') return undefined;
  const geometryProject = project[VIDEO_PROJECT_ATTACHMENT_GEOMETRY] ?? project;
  return geometryProject.clips
    .filter(
      (clip): clip is VideoProjectVideoClip =>
        clip.type === 'VIDEO' &&
        clip.assetId === binding.assetId &&
        (clip.sourceInstanceId ?? clip.id) === binding.sourceInstanceId &&
        time >= clip.startTime &&
        time < clip.startTime + clip.duration &&
        geometryProject.tracks.some((track) => track.id === clip.trackId && track.visible)
    )
    .sort((left, right) => right.startTime - left.startTime)[0];
}
