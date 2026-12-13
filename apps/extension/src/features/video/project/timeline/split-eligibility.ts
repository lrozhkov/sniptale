import type { VideoProject } from '../types';
import { getLinkedClipIds } from './basics';
import { canEditProjectClip } from './clip-editability';
import { getSourceTimedClipSourceOffset } from './rate';

export function canSplitProjectClipAtTime(
  project: VideoProject,
  clipId: string,
  splitTime: number
): boolean {
  if (!Number.isFinite(splitTime) || !Number.isFinite(project.fps) || project.fps <= 0)
    return false;
  const frame = 1 / project.fps;
  const clipIds = getLinkedClipIds(project, clipId);
  if (!canEditProjectClip(project, clipId)) return false;

  return clipIds.every((affectedClipId) => {
    const clip = project.clips.find((item) => item.id === affectedClipId);
    if (!clip) return false;
    const startOffset = splitTime - clip.startTime;
    const endOffset = clip.duration - startOffset;
    // A shorter linked stream belongs wholly to one side when it does not cross the cut.
    if (affectedClipId !== clipId && (startOffset <= 0 || endOffset <= 0)) return true;
    // Subtracting timestamps in long projects can lose a few low bits of an exact frame.
    const tolerance =
      Number.EPSILON *
      16 *
      Math.max(1, Math.abs(splitTime), Math.abs(clip.startTime), Math.abs(clip.duration));
    if (startOffset + tolerance < frame || endOffset + tolerance < frame) return false;
    if (!clip.playbackWindow && (clip.type === 'VIDEO' || clip.type === 'AUDIO')) {
      const offset = getSourceTimedClipSourceOffset(clip, startOffset);
      return offset > 0 && offset < clip.sourceDuration;
    }
    return true;
  });
}
