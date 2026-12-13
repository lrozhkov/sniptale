import { projectVideoProjectCommentAnchor } from '../../../../features/video/project/comments/projection';
import { motionKeyProjectTime } from '../../../../features/video/project/motion/timing';
import type { VideoEditorPlaybackRange } from '../../../interaction/playback/range';
import { clampTimelineScale } from '../../../contracts/timeline-scale';
import { getClipEndTime } from '../../../../features/video/project/timeline';
import type { VideoProject } from '../../../../features/video/project/types';

const TIMELINE_MAGNET_THRESHOLD_PX = 8;

interface TimelineSnapResult {
  targetTime: number | null;
  time: number;
}

interface TimelineSnapOptions {
  additionalTimes?: number[];
  excludedClipId?: string;
  includeMotionRegions?: boolean;
}

export function snapTimelineTime(
  time: number,
  project: VideoProject,
  pixelsPerSecond: number,
  options: TimelineSnapOptions = {}
): number {
  return resolveTimelineSnap(time, project, pixelsPerSecond, options).time;
}

export function resolveTimelineSnap(
  time: number,
  project: VideoProject,
  pixelsPerSecond: number,
  options: TimelineSnapOptions = {}
): TimelineSnapResult {
  const threshold = TIMELINE_MAGNET_THRESHOLD_PX / clampTimelineScale(pixelsPerSecond);
  const candidate = getTimelineMagnetTimes(project, options).reduce<{
    distance: number;
    time: number;
  } | null>((best, targetTime) => {
    const distance = Math.abs(targetTime - time);
    return distance <= threshold && (!best || distance < best.distance)
      ? { distance, time: targetTime }
      : best;
  }, null);
  return candidate
    ? { targetTime: candidate.time, time: candidate.time }
    : { targetTime: null, time };
}

function getTimelineMagnetTimes(project: VideoProject, options: TimelineSnapOptions): number[] {
  return [
    0,
    project.duration,
    ...(options.additionalTimes ?? []),
    ...project.clips
      .filter((clip) => clip.id !== options.excludedClipId)
      .flatMap((clip) => [clip.startTime, getClipEndTime(clip)]),
    ...(options.includeMotionRegions === false
      ? []
      : (project.motionRegions ?? [])
          .filter((region) => region.duration > 0)
          .flatMap((region) => [region.startTime, region.startTime + region.duration])),
  ];
}

/** Resolve retained clocks once per gesture. The playhead remains live. */
export function timelineEditTargets(
  project: VideoProject,
  clipId: string,
  range?: VideoEditorPlaybackRange | null
) {
  const targets = new Set<number>(range ? [range.start, range.end] : []);
  for (const document of project.commentDocuments ?? []) {
    for (const note of document.annotations) {
      for (const span of projectVideoProjectCommentAnchor(project, document, note.anchor)) {
        targets.add(span.start);
        targets.add(span.end);
      }
    }
  }
  for (const region of project.motionRegions ?? []) {
    if (region.sourceBinding?.clipId === clipId || region.sourceBinding?.dormant) continue;
    for (const key of region.keys ?? []) {
      const time = motionKeyProjectTime(project, region, key.at);
      if (time !== null) targets.add(time);
    }
  }
  return [...targets].filter((time) => time >= 0 && time <= project.duration);
}
