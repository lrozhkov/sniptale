import {
  createSourceInteractionActionLookup,
  isResultSourceInteractionAction,
  projectSourceInteractionActions,
  type SourceInteractionActionLookup,
} from '../../../project/source-interaction-documents';
import { resolveReviewVisualAnchorTime } from '../../../review/visual-anchor';
import { recordingEventProjectActions } from '../../../project/recording-events/project-facts';
import { resolveCursorSourcePointMapping } from './cursor';
import {
  getVideoClipInteractionRate,
  getVideoClipInteractionTime,
  getVideoClipPresentationTime,
} from '../../../project/timeline/rate';
import { REVIEW_KEY_VIEWPORT_WIDTH } from '../../../project/action-feedback/key-animation';
import {
  getVideoProjectClickStyle,
  getVideoProjectKeyStyle,
} from '../../../project/action-feedback/projection';
import { isCameraHiddenAt } from '../../../project/camera/visibility';
import { hasCameraMediaAt, cameraSourceTime } from '../../../project/camera/animation';
import { evaluateProjectGestureFeedback } from '../../../review/project-action-audio';
import type { VideoProjectActionOccurrence } from '../../../project/action-occurrences';
import type { VisualLayerSourcePointMapping } from '../../draw/fitted-media';
import {
  getVideoProjectActionPresentation,
  resolveVideoProjectActionPresentations,
  type ResolvedVideoProjectActionPresentation,
} from '../../../project/action-presentation';
import type { VideoProject } from '../../../project/types/index';
import type { VideoCompositionActionState } from '../../types';

function clampProgress(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function findRenderIntervalAtTime(
  intervals: readonly { clipId: string | null; start: number; end: number }[],
  currentTime: number
): { clipId: string | null; start: number; end: number } | undefined {
  let monotonic = true;
  for (let i = 1; i < intervals.length; i += 1) {
    const prev = intervals[i - 1]!;
    const curr = intervals[i]!;
    if (curr.start < prev.start || curr.end < prev.end) {
      monotonic = false;
      break;
    }
  }
  if (!monotonic) {
    for (const item of intervals) {
      if (currentTime >= item.start && currentTime < item.end) return item;
    }
    return undefined;
  }
  let lo = 0;
  let hi = intervals.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (intervals[mid]!.end <= currentTime) lo = mid + 1;
    else hi = mid;
  }
  const candidate = intervals[lo];
  return candidate && currentTime >= candidate.start && currentTime < candidate.end
    ? candidate
    : undefined;
}

function resolveActionState(
  project: VideoProject,
  clipsById: ReadonlyMap<string, VideoProject['clips'][number]>,
  interactionLookup: SourceInteractionActionLookup,
  presentation: ResolvedVideoProjectActionPresentation,
  currentTime: number
): VideoCompositionActionState | null {
  const { event, duration, animationStart, start, end } = presentation;
  if (!presentation.enabled || currentTime < start || currentTime >= end) {
    return null;
  }

  const interval = findRenderIntervalAtTime(presentation.renderIntervals, currentTime);
  if (!interval) return null;
  const clip = interval.clipId ? clipsById.get(interval.clipId) : undefined;
  const videoClip = clip?.type === 'VIDEO' ? clip : undefined;
  const visualAnchor =
    videoClip &&
    presentation.occurrence.timeDomain === 'result' &&
    getVideoProjectKeyStyle(project, event) === null
      ? interactionLookup.visualAnchor(event)
      : undefined;
  const anchoredPhase =
    visualAnchor && videoClip
      ? resolveReviewVisualAnchorTime(
          visualAnchor,
          [
            {
              sourceStart: getVideoClipInteractionTime(videoClip, videoClip.startTime),
              sourceEnd: getVideoClipInteractionTime(
                videoClip,
                videoClip.startTime + videoClip.duration
              ),
              resultStart: videoClip.startTime,
              resultEnd: videoClip.startTime + videoClip.duration,
              kind: 'keep',
              rate: getVideoClipInteractionRate(videoClip),
            },
          ],
          currentTime
        )
      : null;
  const phaseTime =
    clip?.type === 'VIDEO' && clip.playbackWindow && presentation.occurrence.timeDomain !== 'result'
      ? getVideoClipPresentationTime(clip, currentTime)
      : currentTime;
  const progress =
    anchoredPhase !== null
      ? clampProgress((anchoredPhase - presentation.offset) / duration)
      : clampProgress((phaseTime - animationStart) / duration);
  return {
    occurrence: presentation.occurrence,
    clipId: interval.clipId,
    duration,
    clickStyle: presentation.clickStyle,
    keyStyle: presentation.keyStyle,
    easing: presentation.easing,
    event,
    preset: presentation.preset,
    renderKind: presentation.renderKind,
    point: presentation.point,
    progress,
    start,
  };
}

export function resolveVideoCompositionActions(
  project: VideoProject,
  currentTime: number
): VideoCompositionActionState[] {
  if (!getVideoProjectActionPresentation(project).enabled) return [];
  const clipsById = new Map(project.clips.map((clip) => [clip.id, clip]));
  const interactionLookup = createSourceInteractionActionLookup(project);
  const states: VideoCompositionActionState[] = [];
  const keys = new Map<
    string,
    {
      presentation: ResolvedVideoProjectActionPresentation;
      cue?: { start: number; end: number };
      start: number;
    }
  >();
  for (const presentation of resolveVideoProjectActionPresentations(project, [], {
    includeSourceClicks: false,
    skipDisabled: true,
  })) {
    if (getVideoProjectClickStyle(project, presentation.event) !== null) continue;
    if (getVideoProjectKeyStyle(project, presentation.event) !== null) {
      if (presentation.enabled) {
        if (presentation.cueWindows?.length) {
          for (const cue of presentation.cueWindows) {
            if (cue.start > currentTime) continue;
            const previous = keys.get(presentation.keyStyle.position);
            if (!previous || previous.start <= cue.start) {
              keys.set(presentation.keyStyle.position, { presentation, cue, start: cue.start });
            }
          }
        } else if (presentation.start <= currentTime) {
          const previous = keys.get(presentation.keyStyle.position);
          if (!previous || previous.start <= presentation.start) {
            keys.set(presentation.keyStyle.position, { presentation, start: presentation.start });
          }
        }
      }
      continue;
    }
    const state = resolveActionState(
      project,
      clipsById,
      interactionLookup,
      presentation,
      currentTime
    );
    const anchor = state?.event.anchor;
    const authoredFeedback =
      anchor?.kind === 'recording-source' &&
      project.actionFeedback?.some(
        (group) =>
          group.recordingId === anchor.recordingId &&
          group.sourceInstanceId === anchor.sourceInstanceId &&
          group.gestureStyles?.some((style) => style.id === anchor.sourceEventId)
      );
    if (
      state &&
      !authoredFeedback &&
      !(
        typeof state.event.data['gestureType'] === 'string' &&
        (state.event.data['gestureType'] !== 'click' ||
          state.event.data['completion'] !== 'released')
      )
    ) {
      states.push(state);
    }
  }
  for (const { presentation, cue } of keys.values()) {
    if (cue) {
      const duration = cue.end - cue.start;
      if (
        duration > 0 &&
        currentTime >= cue.start &&
        currentTime < cue.end &&
        findRenderIntervalAtTime(presentation.renderIntervals, currentTime)
      ) {
        states.push({
          occurrence: presentation.occurrence,
          clipId: null,
          duration,
          clickStyle: presentation.clickStyle,
          keyStyle: presentation.keyStyle,
          easing: presentation.easing,
          event: presentation.event,
          preset: presentation.preset,
          renderKind: presentation.renderKind,
          point: presentation.point,
          progress: clampProgress((currentTime - cue.start) / duration),
          start: cue.start,
          keyStyleViewportWidth: REVIEW_KEY_VIEWPORT_WIDTH,
        });
      }
      continue;
    }
    const state = resolveActionState(
      project,
      clipsById,
      interactionLookup,
      presentation,
      currentTime
    );
    if (state)
      states.push({ ...state, clipId: null, keyStyleViewportWidth: REVIEW_KEY_VIEWPORT_WIDTH });
  }
  const gestureFeedback = evaluateProjectGestureFeedback(project, currentTime);
  if (!gestureFeedback.length) return states;
  const sourceActions = projectSourceInteractionActions(
    project,
    recordingEventProjectActions(project)
  );
  for (const feedback of gestureFeedback) {
    const clip = clipsById.get(feedback.clipId);
    const instanceId = clip?.type === 'VIDEO' ? clip.sourceInstanceId : null;
    const event = sourceActions.find(
      (event) =>
        event.anchor.kind !== 'project' &&
        event.anchor.sourceEventId === feedback.eventId &&
        event.anchor.sourceInstanceId === instanceId
    );
    if (!event || event.presentation?.enabled === false) continue;
    const occurrence = {
      event,
      eventId: event.id,
      clipId: feedback.clipId,
      time: currentTime,
      sourceInstanceId: event.anchor.kind !== 'project' ? event.anchor.sourceInstanceId : null,
      playbackRun: null,
    };
    states.push({
      gestureFeedback: feedback.frame,
      occurrence,
      clipId: feedback.clipId,
      duration: 1,
      event,
      preset: 'CLICK_PRESS',
      renderKind: 'accent',
      point: feedback.frame.point,
      progress: 0,
      start: currentTime,
    });
  }
  return states;
}

/** Exact media geometry for this appearance, shared by framing and direct point editing. */
export function resolveVideoCompositionActionSourceMapping(
  project: VideoProject,
  occurrence: VideoProjectActionOccurrence,
  currentTime: number
): Omit<VisualLayerSourcePointMapping, 'point'> | null {
  const anchor = occurrence.event.anchor;
  if (anchor.kind === 'project') return null;
  const clip = project.clips.find((item) => item.id === occurrence.clipId);
  if (
    clip?.type !== 'VIDEO' ||
    !hasCameraMediaAt(project, clip, currentTime) ||
    clip.sourceInstanceId !== anchor.sourceInstanceId ||
    (anchor.kind === 'source' && clip.assetId !== anchor.assetId) ||
    (!isResultSourceInteractionAction(project, occurrence.event) &&
      (anchor.sourceTime < clip.sourceStart ||
        anchor.sourceTime >= clip.sourceStart + clip.sourceDuration))
  )
    return null;
  if (
    project.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA') &&
    isCameraHiddenAt(clip.cameraHiddenRanges ?? [], cameraSourceTime(clip, currentTime))
  )
    return null;
  return resolveCursorSourcePointMapping(project, clip.id, currentTime);
}
