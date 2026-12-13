import {
  getLinkedClipIds,
  getTrackClips,
  resolveClipLogicalLaneId,
} from '../../../../features/video/project/timeline';
import type { VideoProject, VideoProjectClip } from '../../../../features/video/project/types';
import { shiftProjectTrackTailBy, trimProjectClipEnd, trimProjectClipStart } from './mutations';

const EPSILON = 0.000001;
const end = (clip: VideoProjectClip) => clip.startTime + clip.duration;
const matches = (time: number, target: number) => Math.abs(time - target) < EPSILON;

function adjacentPair(project: VideoProject, clip: VideoProjectClip, edge: 'start' | 'end') {
  const lane = getTrackClips(project, clip.trackId).filter(
    (item) => resolveClipLogicalLaneId(item) === resolveClipLogicalLaneId(clip)
  );
  const index = lane.findIndex((item) => item.id === clip.id);
  if (index < 0) return null;
  const left = lane[edge === 'start' ? index - 1 : index];
  const right = lane[edge === 'start' ? index : index + 1];
  if (!left || !right || !matches(end(left), right.startTime)) return null;
  return { left, right };
}

/** Shrink first so that the ordinary trim owner can enforce both media handles. */
export function planRollEdit(
  project: VideoProject,
  clip: VideoProjectClip,
  edge: 'start' | 'end',
  time: number
) {
  const pair = adjacentPair(project, clip, edge);
  if (!pair || !Number.isFinite(time)) return null;
  const { left, right } = pair;
  const delta = time - right.startTime;
  const blocked = () => ({ ...pair, delta, next: null });
  if (matches(delta, 0) || time <= left.startTime || time >= end(right)) return blocked();
  const next =
    delta < 0
      ? trimProjectClipStart(trimProjectClipEnd(project, left.id, time), right.id, time)
      : trimProjectClipEnd(trimProjectClipStart(project, right.id, time), left.id, time);
  const a = next.clips.find((item) => item.id === left.id);
  const b = next.clips.find((item) => item.id === right.id);
  if (
    !a ||
    !b ||
    !matches(end(a), time) ||
    !matches(b.startTime, time) ||
    !matches(a.startTime, left.startTime) ||
    !matches(end(b), end(right))
  )
    return blocked();
  return { left: a, right: b, delta, next };
}

export function planRippleTrim(
  project: VideoProject,
  clip: VideoProjectClip,
  edge: 'start' | 'end',
  time: number
) {
  if (!Number.isFinite(time) || time <= clip.startTime || time >= end(clip)) return null;
  const changeStart = edge === 'start';
  const delta = changeStart ? clip.startTime - time : time - end(clip);
  const trim = changeStart ? trimProjectClipStart : trimProjectClipEnd;
  const trimmed = trim(project, clip.id, time);
  const target = trimmed.clips.find((item) => item.id === clip.id);
  if (!target || !matches(changeStart ? target.startTime : end(target), time)) return null;
  const linked = new Set(getLinkedClipIds(project, clip.id));
  const tail = shiftProjectTrackTailBy(
    trimmed,
    clip.trackId,
    changeStart ? time : end(clip),
    delta
  );
  if ('reason' in tail) return null;
  if (!changeStart && tail.clipIds.some((id) => linked.has(id))) return null;
  return { next: tail.project, delta };
}
