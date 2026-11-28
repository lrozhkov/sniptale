import {
  createSourceInteractionActionLookup,
  projectSourceInteractionActions,
} from './source-interaction-documents';
import { projectReviewVisualAnchor } from '../review/visual-anchor';
import type { ReviewTimeSegment } from '../review/time-segment';
import { recordingEventProjectActions } from './recording-events/project-facts';
import {
  areVideoClipInteractionClocksContinuous,
  areVideoClipSourceClocksContinuous,
  getVideoClipInteractionRate,
  getVideoClipInteractionTime,
  getVideoClipInteractionTimelineTime,
} from './timeline/rate';
import { recordingIdForProjectAsset } from './source-interactions';
import type { VideoProject, VideoProjectActionEvent, VideoProjectVideoClip } from './types';

/** One appearance of an authored fact on the current timeline. Never persisted. */
export interface VideoProjectActionOccurrence {
  event: VideoProjectActionEvent;
  eventId: string;
  timeDomain?: 'result';
  clipId: string | null;
  /** Captured down time projected through the owning run, including before a retained tail. */
  time: number;
  sourceInstanceId: string | null;
  playbackRun: { id: string; clipIds: readonly string[] } | null;
}

const CONTINUITY_EPSILON = 0.000_001;

type ClipPlaybackRun = NonNullable<VideoProjectActionOccurrence['playbackRun']>;

const clipInteractionSegments = new WeakMap<VideoProjectVideoClip, readonly ReviewTimeSegment[]>();

function getClipInteractionSegments(clip: VideoProjectVideoClip): readonly ReviewTimeSegment[] {
  const cached = clipInteractionSegments.get(clip);
  if (cached) return cached;
  const segments: readonly ReviewTimeSegment[] = [
    {
      sourceStart: getVideoClipInteractionTime(clip, clip.startTime),
      sourceEnd: getVideoClipInteractionTime(clip, clip.startTime + clip.duration),
      resultStart: clip.startTime,
      resultEnd: clip.startTime + clip.duration,
      kind: 'keep',
      rate: getVideoClipInteractionRate(clip),
    },
  ];
  clipInteractionSegments.set(clip, segments);
  return segments;
}

function touches(
  left: VideoProjectVideoClip,
  right: VideoProjectVideoClip,
  resultClock = false
): boolean {
  return (
    left.id !== right.id &&
    left.trackId === right.trackId &&
    left.assetId === right.assetId &&
    Math.abs(left.startTime + left.duration - right.startTime) <= CONTINUITY_EPSILON &&
    (resultClock
      ? areVideoClipInteractionClocksContinuous(left, right)
      : areVideoClipSourceClocksContinuous(left, right))
  );
}

function resolveRuns(clips: readonly VideoProjectVideoClip[], resultClock = false) {
  const runs = new Map<string, ClipPlaybackRun>();
  const successors = new Map(
    clips.map((left) => [left.id, clips.filter((right) => touches(left, right, resultClock))])
  );
  const predecessors = new Map(
    clips.map((right) => [right.id, clips.filter((left) => touches(left, right, resultClock))])
  );
  const linkedNext = (clip: VideoProjectVideoClip) => {
    const next = successors.get(clip.id);
    return next?.length === 1 && predecessors.get(next[0]!.id)?.length === 1 ? next[0] : undefined;
  };
  const linkedPrevious = (clip: VideoProjectVideoClip) => {
    const previous = predecessors.get(clip.id);
    return previous?.length === 1 && successors.get(previous[0]!.id)?.length === 1
      ? previous[0]
      : undefined;
  };
  for (const clip of clips) {
    if (runs.has(clip.id)) continue;
    let first = clip;
    const visited = new Set([first.id]);
    let previous = linkedPrevious(first);
    while (previous && !visited.has(previous.id)) {
      first = previous;
      visited.add(first.id);
      previous = linkedPrevious(first);
    }
    const clipIds: string[] = [];
    let current: VideoProjectVideoClip | undefined = first;
    while (current && !clipIds.includes(current.id)) {
      clipIds.push(current.id);
      current = linkedNext(current);
    }
    const run = { id: first.id, clipIds };
    for (const id of clipIds) runs.set(id, run);
  }
  return runs;
}

/** Resolve retained points and observed gesture continuations without moving their source anchors. */
export function resolveVideoProjectActionOccurrences(
  project: VideoProject,
  selectedSourceActions: readonly VideoProjectActionEvent[] = []
): VideoProjectActionOccurrence[] {
  const preparedActions = recordingEventProjectActions(project);
  const sourceActions = projectSourceInteractionActions(project, [
    ...preparedActions.filter(
      (event) =>
        !selectedSourceActions.some(
          (selected) =>
            selected === event ||
            (selected.id === event.id &&
              selected.anchor.kind === 'recording-source' &&
              event.anchor.kind === 'recording-source' &&
              selected.anchor.recordingId === event.anchor.recordingId &&
              selected.anchor.sourceInstanceId === event.anchor.sourceInstanceId &&
              selected.anchor.sourceEventId === event.anchor.sourceEventId)
        )
    ),
    ...selectedSourceActions,
  ]);
  if (!sourceActions.length) return [];

  const interactionLookup = createSourceInteractionActionLookup(project);
  let instances: Map<string, VideoProjectVideoClip[]> | undefined;
  const getInstances = () => {
    if (instances) return instances;
    instances = new Map<string, VideoProjectVideoClip[]>();
    const assetsById = new Map(project.assets.map((asset) => [asset.id, asset]));
    for (const clip of project.clips) {
      if (clip.type !== 'VIDEO' || !clip.sourceInstanceId) continue;
      const recordingId = recordingIdForProjectAsset(assetsById.get(clip.assetId));
      const keys = [
        JSON.stringify(['source', clip.assetId, clip.sourceInstanceId]),
        ...(recordingId
          ? [JSON.stringify(['recording-source', recordingId, clip.sourceInstanceId])]
          : []),
      ];
      for (const key of keys) {
        const group = instances.get(key) ?? [];
        group.push(clip);
        instances.set(key, group);
      }
    }
    return instances;
  };
  const runsCache = new Map<string, Map<string, ClipPlaybackRun>>();
  const resultRunsCache = new Map<string, Map<string, ClipPlaybackRun>>();
  const orderedInstancesCache = new Map<string, readonly VideoProjectVideoClip[]>();
  const getRuns = (key: string) => {
    let cached = runsCache.get(key);
    if (!cached) {
      cached = resolveRuns(getInstances().get(key) ?? []);
      runsCache.set(key, cached);
    }
    return cached;
  };
  const getResultRuns = (key: string) => {
    let cached = resultRunsCache.get(key);
    if (!cached) {
      cached = resolveRuns(getInstances().get(key) ?? [], true);
      resultRunsCache.set(key, cached);
    }
    return cached;
  };
  const getOrderedClips = (key: string) => {
    let cached = orderedInstancesCache.get(key);
    if (!cached) {
      const clips = getInstances().get(key) ?? [];
      cached = clips
        .map((clip) => ({ clip, startTime: clip.startTime }))
        .sort((a, b) => a.startTime - b.startTime || a.clip.id.localeCompare(b.clip.id))
        .map((entry) => entry.clip);
      orderedInstancesCache.set(key, cached);
    }
    return cached;
  };
  const occurrences = sourceActions.flatMap<VideoProjectActionOccurrence>((event) => {
    const anchor = event.anchor;
    if (anchor.kind === 'project') {
      return [
        {
          event,
          eventId: event.id,
          clipId: null,
          time: anchor.time,
          sourceInstanceId: null,
          playbackRun: null,
        },
      ];
    }
    const key = JSON.stringify([
      anchor.kind,
      anchor.kind === 'source' ? anchor.assetId : anchor.recordingId,
      anchor.sourceInstanceId,
    ]);
    const clips = getInstances().get(key) ?? [];
    if (!clips.length) return [];
    if (interactionLookup.isResultAction(event)) {
      const clipRuns = getResultRuns(key);
      const visualAnchor = interactionLookup.visualAnchor(event);
      if (visualAnchor) {
        const seenRuns = new Set<string>();
        const ordered = getOrderedClips(key);
        return ordered.flatMap((clip) => {
          const run = clipRuns.get(clip.id);
          const runId = run?.id ?? clip.id;
          if (seenRuns.has(runId)) return [];
          const slices = projectReviewVisualAnchor(visualAnchor, getClipInteractionSegments(clip));
          if (!slices.length) return [];
          seenRuns.add(runId);
          const first = slices[0]!;
          return [
            {
              event,
              eventId: event.id,
              timeDomain: 'result' as const,
              clipId: clip.id,
              time: first.start - first.offset / first.rate,
              sourceInstanceId: anchor.sourceInstanceId,
              playbackRun: run ?? null,
            },
          ];
        });
      }
      return clips.flatMap((clip) => {
        const time = getVideoClipInteractionTimelineTime(clip, anchor.sourceTime);
        const end = getVideoClipInteractionTimelineTime(
          clip,
          anchor.sourceTime + (event.capturedDuration ?? 0)
        );
        const downInside =
          time >= clip.startTime - CONTINUITY_EPSILON &&
          time < clip.startTime + clip.duration - CONTINUITY_EPSILON;
        const run = clipRuns.get(clip.id);
        if (!downInside) {
          if (time >= clip.startTime || end <= clip.startTime) return [];
          const earlier = clips.some(
            (other) =>
              other.id !== clip.id &&
              run?.clipIds.includes(other.id) &&
              time >= other.startTime - CONTINUITY_EPSILON &&
              time < other.startTime + other.duration - CONTINUITY_EPSILON
          );
          if (earlier) return [];
        }
        return [
          {
            event,
            eventId: event.id,
            timeDomain: 'result' as const,
            clipId: clip.id,
            time,
            sourceInstanceId: anchor.sourceInstanceId,
            playbackRun: run ?? null,
          },
        ];
      });
    }
    const pointTime = (clip: VideoProjectVideoClip) =>
      clip.startTime +
      (anchor.sourceTime - clip.sourceStart) / (clip.playbackRate ?? 1) -
      (clip.playbackWindow?.offset ?? 0);
    const containsSource = (clip: VideoProjectVideoClip) =>
      anchor.sourceTime >= clip.sourceStart &&
      anchor.sourceTime < clip.sourceStart + clip.sourceDuration;
    const beforeHold = (clip: VideoProjectVideoClip) =>
      clip.playbackWindow?.holdAt === undefined ||
      (anchor.sourceTime - clip.sourceStart) / (clip.playbackRate ?? 1) <=
        clip.playbackWindow.holdAt + CONTINUITY_EPSILON;
    const containsDown = (clip: VideoProjectVideoClip) =>
      containsSource(clip) &&
      (!clip.playbackWindow ||
        (beforeHold(clip) &&
          pointTime(clip) >= clip.startTime - CONTINUITY_EPSILON &&
          pointTime(clip) < clip.startTime + clip.duration - CONTINUITY_EPSILON));
    const clipRuns = getRuns(key);
    const gesture = event.data['gestureType'];
    const down = event.data['downTime'];
    const ends = [
      event.data['upTime'],
      event.data['semanticEndTime'],
      event.data['lastObservedTime'],
    ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    const observedEnd =
      event.kind === 'CLICK' &&
      typeof gesture === 'string' &&
      ['hold', 'drag', 'selection', 'native-drag'].includes(gesture) &&
      typeof down === 'number' &&
      Number.isFinite(down) &&
      down === anchor.sourceTime &&
      ends.length
        ? Math.max(...ends)
        : anchor.sourceTime;
    const anchoredRuns = new Set(
      clips.filter(containsDown).map((clip) => clipRuns.get(clip.id)?.id ?? clip.id)
    );
    const continuations = new Map<string, VideoProjectVideoClip>();
    if (observedEnd > anchor.sourceTime || clips.some((clip) => clip.playbackWindow))
      for (const clip of clips) {
        const runId = clipRuns.get(clip.id)?.id ?? clip.id;
        if (
          anchoredRuns.has(runId) ||
          anchor.sourceTime >= clip.sourceStart + clip.sourceDuration ||
          (clip.playbackWindow
            ? !(containsSource(clip) && beforeHold(clip) && pointTime(clip) < clip.startTime)
            : observedEnd <= clip.sourceStart)
        )
          continue;
        const previous = continuations.get(runId);
        if (
          !previous ||
          clip.startTime < previous.startTime ||
          (clip.startTime === previous.startTime && clip.id.localeCompare(previous.id) < 0)
        )
          continuations.set(runId, clip);
      }
    return clips.flatMap((clip) => {
      const runId = clipRuns.get(clip.id)?.id ?? clip.id;
      if (!containsDown(clip) && continuations.get(runId)?.id !== clip.id) return [];
      return [
        {
          event,
          eventId: event.id,
          clipId: clip.id,
          time: pointTime(clip),
          sourceInstanceId: anchor.sourceInstanceId,
          playbackRun: clipRuns.get(clip.id) ?? null,
        },
      ];
    });
  });
  return occurrences.sort(
    (a, b) =>
      a.time - b.time ||
      a.eventId.localeCompare(b.eventId) ||
      (a.clipId ?? '').localeCompare(b.clipId ?? '')
  );
}
