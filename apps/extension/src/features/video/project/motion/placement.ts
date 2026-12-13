import { suppressedMotionCopies } from './connections';
import { isCameraMotionRegion } from './normalization';
import type { VideoProject, VideoProjectMotionRegion } from '../types';
import { VideoProjectTrackRole, type VideoProjectVideoClip } from '../types';
import { getVideoProjectUtilityLanes } from '../utility-lanes';
import {
  DEFAULT_MOTION_REGION_DURATION,
  motionWindowConnectionClips,
  resolveMotionConnectionSource,
} from './index';

type MotionRange = Pick<VideoProjectMotionRegion, 'startTime' | 'duration'>;
const MIN_DURATION = 0.1;

function occupiedRanges(
  project: VideoProject,
  movingId?: string,
  clipId?: string,
  spatial = false
): MotionRange[] {
  const suppressed = suppressedMotionCopies(project);
  return (project.motionRegions ?? [])
    .filter((region) => (spatial ? region.effect === '3d' : isCameraMotionRegion(region)))
    .flatMap((region) => {
      if (suppressed.has(region.id) || region.duration <= 0 || region.sourceBinding?.dormant)
        return [];
      const local = clipId && region.sourceBinding?.coordinateSpace === 'source-window';
      const ranges: MotionRange[] =
        region.id === movingId || (local && region.sourceBinding?.clipId !== clipId)
          ? []
          : [region];
      const source = resolveMotionConnectionSource(project, region);
      if (
        source &&
        region.id !== movingId &&
        source.id !== movingId &&
        (!local ||
          motionWindowConnectionClips(project, source, region)?.some((clip) => clip.id === clipId))
      ) {
        ranges.push({
          startTime: source.startTime + source.duration,
          duration: region.startTime - source.startTime - source.duration,
        });
      }
      return ranges;
    });
}

/** A zoom starts at the playhead and fits the free half-open interval following it. */
export function getMotionInsertionRange(
  project: VideoProject,
  time: number,
  clipId?: string,
  spatial = false
): MotionRange | null {
  if (!Number.isFinite(time) || time < 0 || time >= project.duration) return null;
  let end = project.duration;
  for (const range of occupiedRanges(project, undefined, clipId, spatial)) {
    if (time >= range.startTime && time < range.startTime + range.duration) return null;
    if (range.startTime > time) end = Math.min(end, range.startTime);
  }
  return end - time >= MIN_DURATION ? { startTime: time, duration: end - time } : null;
}

export function resolveMotionInsertion(
  project: VideoProject,
  time: number,
  selectedClipId?: string | null,
  selection?: { start: number; end: number } | null
) {
  const lane = getVideoProjectUtilityLanes(project).camera;
  if (project.motionRegions?.length && (lane.locked || !lane.visible)) return null;
  const candidates = project.clips.filter((clip): clip is VideoProjectVideoClip => {
    if (
      clip.type !== 'VIDEO' ||
      (selectedClipId != null && clip.id !== selectedClipId) ||
      time < clip.startTime ||
      time >= clip.startTime + clip.duration
    )
      return false;
    const track = project.tracks.find((item) => item.id === clip.trackId);
    return track?.visible === true && track.role !== VideoProjectTrackRole.CAMERA;
  });
  const clip = candidates[0];
  if (
    !clip ||
    candidates.length !== 1 ||
    project.tracks.find((item) => item.id === clip.trackId)?.locked
  )
    return null;
  const end = clip.startTime + clip.duration;
  const interval =
    selection &&
    selection.start >= clip.startTime &&
    selection.end <= end &&
    selection.end > selection.start
      ? selection
      : null;
  const startTime = interval?.start ?? time;
  const duration = Math.min(
    end - startTime,
    interval ? interval.end - startTime : DEFAULT_MOTION_REGION_DURATION
  );
  const available = (spatial: boolean) => {
    const range = getMotionInsertionRange(project, startTime, clip.id, spatial);
    if (!range) return null;
    const length = Math.min(duration, range.duration);
    return length >= MIN_DURATION ? { startTime, duration: length } : null;
  };
  return {
    clip,
    startTime,
    zoom: available(false),
    spatial: available(true),
    appearance: duration >= MIN_DURATION ? { startTime, duration } : null,
  };
}

/** Clamp drafts and commits to neighbours without crossing an intervening zoom or connection. */
export function constrainMotionTiming(
  project: VideoProject,
  region: VideoProjectMotionRegion,
  requested: MotionRange,
  move: boolean
): MotionRange {
  const clip = project.clips.find((item) => item.id === region.sourceBinding?.clipId);
  let start = clip ? clip.startTime : 0;
  let end = clip ? clip.startTime + clip.duration : project.duration;
  for (const range of isCameraMotionRegion(region) || region.effect === '3d'
    ? occupiedRanges(
        project,
        region.id,
        region.sourceBinding?.coordinateSpace === 'source-window'
          ? region.sourceBinding.clipId
          : undefined,
        region.effect === '3d'
      )
    : []) {
    if (range.startTime + range.duration <= region.startTime) {
      start = Math.max(start, range.startTime + range.duration);
    } else if (range.startTime >= region.startTime + region.duration) {
      end = Math.min(end, range.startTime);
    }
  }
  if (end - start < MIN_DURATION) return { startTime: region.startTime, duration: region.duration };
  const requestedStart = Number.isFinite(requested.startTime)
    ? requested.startTime
    : region.startTime;
  if (move) {
    return {
      startTime: Math.max(start, Math.min(Math.max(start, end - region.duration), requestedStart)),
      duration: region.duration,
    };
  }
  const requestedEnd =
    requestedStart + (Number.isFinite(requested.duration) ? requested.duration : region.duration);
  const nextStart = Math.max(start, Math.min(end - MIN_DURATION, requestedStart));
  const nextEnd = Math.max(nextStart + MIN_DURATION, Math.min(end, requestedEnd));
  return { startTime: nextStart, duration: nextEnd - nextStart };
}
