import { REVIEW_KEY_DEFAULT, type ReviewKeyStyle } from './action-feedback/key-animation';
import {
  getVideoProjectClickStyle,
  getVideoProjectKeyStyle,
  getVideoProjectFeedbackRuns,
  projectVideoProjectFeedbackInterval,
} from './action-feedback/projection';
import { REVIEW_CLICK_DEFAULT } from './action-feedback/validation';
import type { ReviewClickStyle } from './action-feedback/types';
import { reviewAnchoredCueWindows, reviewCueWindow } from '../review/cue-window';
import { projectReviewVisualAnchor } from '../review/visual-anchor';
import {
  createSourceInteractionActionLookup,
  type SourceInteractionActionLookup,
} from './source-interaction-documents';
import { getVideoClipInteractionRate, getVideoClipInteractionTime } from './timeline/rate';
import { getActionClickStyle, getActionKeyStyle } from './action-style';
import {
  resolveVideoProjectActionOccurrences,
  type VideoProjectActionOccurrence,
} from './action-occurrences';
import type {
  VideoProject,
  VideoProjectActionEvent,
  VideoProjectActionPoint,
  VideoProjectActionPresentation,
  VideoProjectActionPreset,
  VideoProjectVideoClip,
} from './types';

type FeedbackRunsResult = ReturnType<typeof getVideoProjectFeedbackRuns>;

interface CachedFeedbackRuns {
  runs: FeedbackRunsResult;
  runIndexByClipId: ReadonlyMap<string, number>;
}

interface PresentationResolveContext {
  clipsById: ReadonlyMap<string, VideoProject['clips'][number]>;
  feedbackRuns: Map<string, CachedFeedbackRuns>;
  interactionLookup: SourceInteractionActionLookup;
  skipDisabled: boolean;
}

function getCachedFeedbackRuns(
  context: PresentationResolveContext,
  project: VideoProject,
  anchor: Exclude<VideoProjectActionEvent['anchor'], { kind: 'project' }>,
  timeDomain: 'result' | undefined,
  respectCutBoundaries: boolean
): CachedFeedbackRuns {
  const key =
    anchor.kind === 'source'
      ? JSON.stringify([
          'source',
          anchor.assetId,
          anchor.sourceInstanceId,
          timeDomain ?? '',
          respectCutBoundaries,
        ])
      : JSON.stringify([
          'recording-source',
          anchor.recordingId,
          anchor.sourceInstanceId,
          timeDomain ?? '',
          respectCutBoundaries,
        ]);
  let cached = context.feedbackRuns.get(key);
  if (!cached) {
    const runs = getVideoProjectFeedbackRuns(project, anchor, timeDomain, { respectCutBoundaries });
    const runIndexByClipId = new Map<string, number>();
    for (let i = 0; i < runs.length; i += 1) {
      for (const clip of runs[i]!.clips) {
        if (!runIndexByClipId.has(clip.id)) {
          runIndexByClipId.set(clip.id, i);
        }
      }
    }
    cached = { runs, runIndexByClipId };
    context.feedbackRuns.set(key, cached);
  }
  return cached;
}

/** Find the first ordered feedback clip that can still contain this project time. */
export function firstClipEndingAfter(
  clips: readonly VideoProjectVideoClip[],
  time: number
): number {
  let lo = 0;
  let hi = clips.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const clip = clips[mid]!;
    if (clip.startTime + clip.duration <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function projectWindowsOntoOrderedClips(
  windows: readonly { anchor: number; start: number; end: number }[],
  clips: readonly VideoProjectVideoClip[],
  timeDomain: 'result' | undefined,
  out: { clipId: string | null; start: number; end: number }[]
): void {
  if (!windows.length || !clips.length) return;
  if (timeDomain !== 'result' && clips.some((clip) => Boolean(clip.playbackWindow))) {
    for (const entry of windows) {
      for (const clip of clips) {
        const interval = projectVideoProjectFeedbackInterval(
          clip,
          entry.start,
          entry.end,
          timeDomain
        );
        if (interval) out.push(interval);
      }
    }
    return;
  }
  let clipCursor = 0;
  for (const entry of windows) {
    if (entry.end <= entry.start) continue;
    if (clipCursor >= clips.length) {
      clipCursor = firstClipEndingAfter(clips, entry.start);
    } else {
      const current = clips[clipCursor]!;
      if (current.startTime + current.duration <= entry.start) {
        if (
          clipCursor + 1 < clips.length &&
          clips[clipCursor + 1]!.startTime + clips[clipCursor + 1]!.duration > entry.start
        ) {
          clipCursor += 1;
        } else {
          clipCursor = firstClipEndingAfter(clips, entry.start);
        }
      } else if (
        clipCursor > 0 &&
        clips[clipCursor - 1]!.startTime + clips[clipCursor - 1]!.duration > entry.start
      ) {
        clipCursor = firstClipEndingAfter(clips, entry.start);
      }
    }
    let idx = clipCursor;
    while (idx < clips.length) {
      const clip = clips[idx]!;
      if (clip.startTime >= entry.end) break;
      const interval = projectVideoProjectFeedbackInterval(
        clip,
        entry.start,
        entry.end,
        timeDomain
      );
      if (interval) out.push(interval);
      idx += 1;
    }
    clipCursor = idx > clipCursor ? idx - 1 : clipCursor;
  }
}

function resolveSourceFeedbackProjection(
  project: VideoProject,
  occurrence: VideoProjectActionOccurrence,
  visualAnchor: ReturnType<SourceInteractionActionLookup['visualAnchor']>,
  offset: number,
  before: number,
  after: number,
  context: PresentationResolveContext
): {
  clips: VideoProjectVideoClip[];
  windows: { anchor: number; start: number; end: number }[];
  renderIntervals: { clipId: string | null; start: number; end: number }[];
  feedbackOccurrence: VideoProjectActionOccurrence;
} {
  const anchor = occurrence.event.anchor;
  if (anchor.kind === 'project') {
    return { clips: [], windows: [], renderIntervals: [], feedbackOccurrence: occurrence };
  }
  const respectCutBoundaries = Boolean(visualAnchor);
  const cached = getCachedFeedbackRuns(
    context,
    project,
    anchor,
    occurrence.timeDomain,
    respectCutBoundaries
  );
  let matchedRuns: FeedbackRunsResult;
  if (respectCutBoundaries) {
    const clipIds =
      occurrence.playbackRun?.clipIds ?? (occurrence.clipId ? [occurrence.clipId] : []);
    const matchedIndices: number[] = [];
    const seenRunIndices = new Set<number>();
    for (const clipId of clipIds) {
      const idx = cached.runIndexByClipId.get(clipId);
      if (idx === undefined || seenRunIndices.has(idx)) continue;
      seenRunIndices.add(idx);
      matchedIndices.push(idx);
    }
    matchedIndices.sort((a, b) => a - b);
    matchedRuns = matchedIndices.map((idx) => cached.runs[idx]!);
  } else {
    const idx = occurrence.clipId ? cached.runIndexByClipId.get(occurrence.clipId) : undefined;
    matchedRuns = idx !== undefined ? [cached.runs[idx]!] : [];
  }
  const clips: VideoProjectVideoClip[] = [];
  const windows: { anchor: number; start: number; end: number }[] = [];
  const renderIntervals: { clipId: string | null; start: number; end: number }[] = [];
  for (const subrun of matchedRuns) {
    const subrunWindows = visualAnchor
      ? reviewAnchoredCueWindows(subrun.visualSegments, visualAnchor, offset, before, after)
      : (() => {
          const single = reviewCueWindow(
            subrun.visualSegments,
            anchor.sourceTime,
            offset,
            before,
            after
          );
          return single ? [single] : [];
        })();
    for (const clip of subrun.clips) clips.push(clip);
    for (const entry of subrunWindows) windows.push(entry);
    projectWindowsOntoOrderedClips(
      subrunWindows,
      subrun.clips,
      occurrence.timeDomain,
      renderIntervals
    );
  }
  const feedbackOccurrence = clips.length
    ? {
        ...occurrence,
        playbackRun: { id: clips[0]!.id, clipIds: clips.map((clip) => clip.id) },
      }
    : occurrence;
  return { clips, windows, renderIntervals, feedbackOccurrence };
}

export type VideoProjectActionPresentationReason =
  | 'track-disabled'
  | 'event-disabled'
  | 'suppressed'
  | 'preset-none'
  | 'keystrokes-disabled'
  | 'unsupported'
  | 'outside-source';

export interface ResolvedVideoProjectActionPresentation {
  clickStyle: ReturnType<typeof getActionClickStyle>;
  keyStyle: ReturnType<typeof getActionKeyStyle>;
  easing: import('./types').VideoTemporalEasing;
  event: VideoProjectActionEvent;
  preset: VideoProjectActionPreset;
  duration: number;
  offset: number;
  point: VideoProjectActionPoint | null;
  enabled: boolean;
  reason: VideoProjectActionPresentationReason | null;
  occurrence: VideoProjectActionOccurrence;
  pointSpace: 'source-normalized' | 'scene';
  renderIntervals: { clipId: string | null; start: number; end: number }[];
  cueWindows?: readonly { start: number; end: number }[];
  suppressedByOccurrence: { eventId: string; clipId: string | null } | null;
  overridden: boolean;
  renderKind: 'accent' | 'keystroke' | null;
  start: number;
  end: number;
  animationStart: number;
}

/** Returns authored settings or the standard defaults without mutating the project. */
export function getVideoProjectActionPresentation(
  project: Pick<VideoProject, 'actionPresentation'>
): VideoProjectActionPresentation {
  return project.actionPresentation
    ? { ...project.actionPresentation }
    : {
        enabled: true,
        clickPreset: 'CLICK_RIPPLE',
        duration: 0.7,
        offset: 0,
        clickSuppressionInterval: 1,
        showKeystrokes: false,
      };
}

/** Resolves every history event, retaining disabled rows and immutable event identity. */
export function resolveVideoProjectActionPresentations(
  project: VideoProject,
  selectedSourceActions: readonly VideoProjectActionEvent[] = [],
  options?: { includeSourceClicks?: boolean; skipDisabled?: boolean }
): ResolvedVideoProjectActionPresentation[] {
  const defaults = getVideoProjectActionPresentation(project);
  const includeSourceClicks = options?.includeSourceClicks !== false;
  const skipDisabled = options?.skipDisabled === true;
  if (skipDisabled && !defaults.enabled) return [];
  const context: PresentationResolveContext = {
    clipsById: new Map(project.clips.map((clip) => [clip.id, clip])),
    feedbackRuns: new Map(),
    interactionLookup: createSourceInteractionActionLookup(project),
    skipDisabled,
  };
  const leaders = new Map<string, VideoProjectActionOccurrence>();
  const rows: ResolvedVideoProjectActionPresentation[] = [];
  for (const occurrence of resolveVideoProjectActionOccurrences(project, selectedSourceActions)) {
    const event = occurrence.event;
    if (skipDisabled && event.presentation?.enabled === false) continue;
    const sourceClick = getVideoProjectClickStyle(project, event);
    if (sourceClick) {
      if (!includeSourceClicks) continue;
      if (skipDisabled && (sourceClick.effect === 'off' || !event.point)) continue;
      const row = resolveSourceClick(project, defaults, occurrence, sourceClick, context);
      if (!skipDisabled || row.enabled) rows.push(row);
      continue;
    }
    const sourceKey = getVideoProjectKeyStyle(project, event);
    if (sourceKey) {
      if (skipDisabled && (!sourceKey.enabled || !event.label)) continue;
      const row = resolveSourceKey(project, defaults, occurrence, sourceKey, context);
      if (!skipDisabled || row.enabled) rows.push(row);
      continue;
    }
    const row = resolveEvent(project, defaults, occurrence, context);
    if (!row) continue;
    if (
      row.enabled &&
      event.kind === 'CLICK' &&
      !(
        typeof event.data['gestureType'] === 'string' &&
        ['hold', 'drag', 'selection', 'native-drag'].includes(event.data['gestureType'])
      )
    ) {
      const key = occurrence.playbackRun?.id ?? 'project';
      const leader = leaders.get(key);
      if (
        leader &&
        occurrence.time - leader.time < defaults.clickSuppressionInterval &&
        event.presentation?.enabled !== true
      ) {
        if (!skipDisabled) {
          rows.push({
            ...row,
            enabled: false,
            reason: 'suppressed' as const,
            suppressedByOccurrence: { eventId: leader.eventId, clipId: leader.clipId },
            renderKind: null,
          });
        }
        continue;
      }
      if (!leader || occurrence.time - leader.time >= defaults.clickSuppressionInterval)
        leaders.set(key, occurrence);
    }
    if (!skipDisabled || row.enabled) rows.push(row);
  }
  return rows;
}

function resolveEvent(
  project: VideoProject,
  defaults: VideoProjectActionPresentation,
  occurrence: VideoProjectActionOccurrence,
  context: PresentationResolveContext
): ResolvedVideoProjectActionPresentation | null {
  const event = occurrence.event;
  const override = event.presentation;
  const preset = override?.preset ?? (event.kind === 'CLICK' ? defaults.clickPreset : 'NONE');
  if (context.skipDisabled && resolveReason(event, defaults, preset, true) !== null) return null;
  const duration = override?.duration ?? defaults.duration;
  const offset = override?.offset ?? defaults.offset;
  const animationStart = occurrence.time + offset;
  const intervals = occurrence.playbackRun
    ? occurrence.playbackRun.clipIds.flatMap((clipId) => {
        const clip = context.clipsById.get(clipId);
        return clip ? [{ clipId, start: clip.startTime, end: clip.startTime + clip.duration }] : [];
      })
    : [{ clipId: null, start: 0, end: project.duration }];
  const visualAnchor = context.interactionLookup.visualAnchor(event);
  const renderIntervals = intervals.flatMap((interval) => {
    const clip = interval.clipId ? context.clipsById.get(interval.clipId) : undefined;
    if (visualAnchor && clip?.type === 'VIDEO' && occurrence.timeDomain === 'result') {
      const slices = projectReviewVisualAnchor(visualAnchor, [
        {
          sourceStart: getVideoClipInteractionTime(clip, clip.startTime),
          sourceEnd: getVideoClipInteractionTime(clip, clip.startTime + clip.duration),
          resultStart: clip.startTime,
          resultEnd: clip.startTime + clip.duration,
          kind: 'keep',
          rate: getVideoClipInteractionRate(clip),
        },
      ]);
      return slices.flatMap((slice) => {
        const origin = slice.start - slice.offset / slice.rate + offset;
        const start = Math.max(0, origin, slice.start, interval.start);
        const end = Math.min(
          project.duration,
          origin + duration / slice.rate,
          slice.end,
          interval.end
        );
        return end > start ? [{ clipId: interval.clipId, start, end }] : [];
      });
    }
    if (clip?.type === 'VIDEO' && clip.playbackWindow) {
      const projected = projectVideoProjectFeedbackInterval(
        clip,
        animationStart,
        animationStart + duration,
        occurrence.timeDomain
      );
      return projected ? [projected] : [];
    }
    const projected = {
      clipId: interval.clipId,
      start: Math.max(0, animationStart, interval.start),
      end: Math.min(project.duration, animationStart + duration, interval.end),
    };
    return projected.end > projected.start ? [projected] : [];
  });
  const start = renderIntervals[0]?.start ?? Math.max(0, animationStart);
  const end = renderIntervals.at(-1)?.end ?? start;
  const reason = resolveReason(event, defaults, preset, renderIntervals.length > 0);
  return {
    event,
    occurrence,
    clickStyle: getActionClickStyle(override?.clickStyle ?? defaults.clickStyle),
    keyStyle: getActionKeyStyle(override?.keyStyle ?? defaults.keyStyle),
    easing: override?.easing ?? defaults.easing ?? 'EASE_OUT',
    preset,
    duration,
    offset,
    point: override?.point ?? event.point,
    pointSpace: event.anchor.kind !== 'project' ? 'source-normalized' : 'scene',
    enabled: reason === null,
    reason,
    suppressedByOccurrence: null,
    overridden: !!override && Object.keys(override).length > 0,
    renderKind: reason ? null : event.kind === 'KEY' ? 'keystroke' : 'accent',
    renderIntervals,
    start,
    end,
    animationStart,
  };
}

const SOURCE_CLICK_PRESETS = {
  off: 'NONE',
  ripple: 'CLICK_RIPPLE',
  press: 'CLICK_PRESS',
  glow: 'SPOTLIGHT',
  magnify: 'DWELL_ZOOM',
} as const;
const SOURCE_CLICK_EASING = {
  linear: 'LINEAR',
  'ease-out': 'EASE_OUT',
  'ease-in-out': 'EASE_IN_OUT',
} as const;

function resolveSourceClick(
  project: VideoProject,
  defaults: VideoProjectActionPresentation,
  occurrence: VideoProjectActionOccurrence,
  style: Readonly<ReviewClickStyle>,
  context: PresentationResolveContext
): ResolvedVideoProjectActionPresentation {
  const event = occurrence.event;
  const visualAnchor = context.interactionLookup.visualAnchor(event);
  const { windows, renderIntervals, feedbackOccurrence } = resolveSourceFeedbackProjection(
    project,
    occurrence,
    visualAnchor,
    style.offset,
    style.before,
    style.after,
    context
  );
  const window = windows[0] ?? null;
  const animationStart = (window?.anchor ?? occurrence.time + style.offset) - style.before;
  const reason = resolveSourceClickReason(event, defaults, style, renderIntervals.length > 0);
  const start = renderIntervals[0]?.start ?? Math.max(0, animationStart);
  return {
    event,
    occurrence: feedbackOccurrence,
    duration: style.before + style.after,
    offset: style.offset,
    clickStyle: {
      color: style.color,
      size: style.radius,
      strokeWidth: style.stroke,
      opacity: style.opacity,
    },
    keyStyle: getActionKeyStyle(defaults.keyStyle),
    easing: SOURCE_CLICK_EASING[style.easing],
    preset: SOURCE_CLICK_PRESETS[style.effect],
    pointSpace: 'source-normalized',
    point: event.point ? { x: event.point.x + style.x, y: event.point.y + style.y } : null,
    enabled: reason === null,
    reason,
    renderKind: reason ? null : 'accent',
    renderIntervals,
    suppressedByOccurrence: null,
    overridden: style !== REVIEW_CLICK_DEFAULT || event.presentation?.enabled !== undefined,
    start,
    end: renderIntervals.at(-1)?.end ?? start,
    animationStart,
  };
}

function resolveSourceClickReason(
  event: VideoProjectActionEvent,
  defaults: VideoProjectActionPresentation,
  style: Readonly<ReviewClickStyle>,
  hasInterval: boolean
): VideoProjectActionPresentationReason | null {
  if (!defaults.enabled) return 'track-disabled';
  if (event.presentation?.enabled === false) return 'event-disabled';
  if (style.effect === 'off') return 'preset-none';
  if (!event.point) return 'unsupported';
  return hasInterval ? null : 'outside-source';
}

function resolveReason(
  event: VideoProjectActionEvent,
  defaults: VideoProjectActionPresentation,
  preset: VideoProjectActionPreset,
  hasInterval: boolean
): VideoProjectActionPresentationReason | null {
  if (!defaults.enabled) return 'track-disabled';
  if (event.presentation?.enabled === false) return 'event-disabled';
  if (
    event.kind === 'CLICK' &&
    event.data['gestureType'] === 'click' &&
    event.data['completion'] !== 'released'
  )
    return 'unsupported';
  if (event.kind === 'SCROLL' || preset === 'SCROLL_EMPHASIS') return 'unsupported';
  if (event.kind === 'KEY') {
    if (event.presentation?.preset === 'NONE') return 'preset-none';
    if (!defaults.showKeystrokes && event.presentation?.enabled !== true)
      return 'keystrokes-disabled';
  } else if (preset === 'NONE') return 'preset-none';
  return hasInterval ? null : 'outside-source';
}

/** Assigns the event kind used when a user chooses an action preset. */
export function resolveActionKindForPreset(
  preset: VideoProjectActionPreset
): VideoProjectActionEvent['kind'] {
  switch (preset) {
    case 'SCROLL_EMPHASIS':
      return 'SCROLL';
    case 'DWELL_ZOOM':
      return 'PAUSE';
    case 'SPOTLIGHT':
      return 'CALLOUT';
    case 'NONE':
    case 'CLICK_PRESS':
    case 'CLICK_RIPPLE':
      return 'CLICK';
  }
}

/** Recorded captions use result-time windows and viewport placement, not source cursor coordinates. */
function resolveSourceKey(
  project: VideoProject,
  defaults: VideoProjectActionPresentation,
  occurrence: VideoProjectActionOccurrence,
  settings: Readonly<ReviewKeyStyle>,
  context: PresentationResolveContext
): ResolvedVideoProjectActionPresentation {
  const event = occurrence.event;
  const visualAnchor = context.interactionLookup.visualAnchor(event);
  const { windows, renderIntervals, feedbackOccurrence } = resolveSourceFeedbackProjection(
    project,
    occurrence,
    visualAnchor,
    settings.offset,
    settings.before,
    settings.after,
    context
  );
  const window = windows[0] ?? null;
  let reason: VideoProjectActionPresentationReason | null = null;
  if (!defaults.enabled) reason = 'track-disabled';
  else if (event.presentation?.enabled === false) reason = 'event-disabled';
  else if (!settings.enabled) reason = 'keystrokes-disabled';
  else if (!event.label) reason = 'unsupported';
  else if (!renderIntervals.length) reason = 'outside-source';
  const animationStart = visualAnchor
    ? Math.max(0, (window?.anchor ?? occurrence.time + settings.offset) - settings.before)
    : (window?.start ?? Math.max(0, occurrence.time + settings.offset - settings.before));
  const start = renderIntervals[0]?.start ?? animationStart;
  const end = renderIntervals.at(-1)?.end ?? start;
  return {
    event,
    occurrence: feedbackOccurrence,
    clickStyle: getActionClickStyle(defaults.clickStyle),
    keyStyle: settings.style,
    easing: 'LINEAR',
    preset: 'NONE',
    duration: window ? window.end - window.start : settings.before + settings.after,
    offset: settings.offset,
    point: null,
    pointSpace: 'scene',
    enabled: reason === null,
    reason,
    renderKind: reason ? null : 'keystroke',
    renderIntervals,
    ...(visualAnchor ? { cueWindows: windows.map(({ start, end }) => ({ start, end })) } : {}),
    suppressedByOccurrence: null,
    overridden: settings !== REVIEW_KEY_DEFAULT || event.presentation?.enabled !== undefined,
    start,
    end,
    animationStart,
  };
}
