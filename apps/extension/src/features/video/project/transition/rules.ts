import { resolveClipLogicalLaneId } from '../timeline/logical-lanes';
import type { VideoProject } from '../types/index';
import { VideoProjectClipType, type VideoProjectClip } from '../types/index';

export function canCreateTransitionBoundary(
  leadingClip: VideoProjectClip,
  trailingClip: VideoProjectClip
): boolean {
  if (
    (leadingClip.type === VideoProjectClipType.AUDIO) !==
    (trailingClip.type === VideoProjectClipType.AUDIO)
  )
    return false;

  const leadingEnd = getClipEndTime(leadingClip);
  const trailingEnd = getClipEndTime(trailingClip);
  return (
    trailingClip.startTime > leadingClip.startTime + 0.0001 &&
    leadingEnd > trailingClip.startTime + 0.0001 &&
    leadingEnd < trailingEnd - 0.0001
  );
}

function getClipEndTime(clip: VideoProjectClip): number {
  return clip.startTime + clip.duration;
}

/** A new visual junction starts at a cut on a single editable lane. */
export function visualCutDuration(
  project: VideoProject,
  leading: VideoProjectClip,
  trailing: VideoProjectClip
) {
  if (
    leading.type === 'AUDIO' ||
    trailing.type === 'AUDIO' ||
    leading.trackId !== trailing.trackId ||
    resolveClipLogicalLaneId(leading) !== resolveClipLogicalLaneId(trailing) ||
    Math.abs(getClipEndTime(leading) - trailing.startTime) > 0.0001
  )
    return null;
  const track = project.tracks.find(({ id }) => id === leading.trackId);
  if (!track || track.locked || track.role === 'CAMERA') return null;
  return Math.min(0.5, leading.duration / 2, trailing.duration / 2);
}
