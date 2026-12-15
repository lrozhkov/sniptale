import { reviewFocusTrack } from '../../features/video/review/advanced/focus-layout';
import { projectReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/timing';
import { reviewTransitionDisplayRange } from '../../features/video/review/transition-edit';
import {
  projectReviewVisualAnchor,
  reviewVisualAnchorSourceRange,
} from '../../features/video/review/visual-anchor';
import { projectQuickEditSourceStyles } from '../../features/video/review/advanced/source-style';
import {
  reviewInteractionFamily,
  reviewMarkerVisualAnchor,
} from '../../features/video/review/interaction-timeline';
import { resolveReviewTimelineSelection } from './timeline-batch-selection';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
  resolveQuickEditSimpleEditConflict,
  type QuickEditSimpleEditConflict,
} from '../../features/video/review/advanced/effective';
import { originalAudioRangeViews } from '../../features/video/review/advanced/original-audio-mutes';
import { createTrackProjection, reviewOriginalAudioResultRange } from './track-projection';
import { heldAudioDisplayRange } from '../../features/video/review/held-audio-edit';
import {
  projectReviewVoiceover,
  reviewAudioClipResultRange,
  reviewVoiceoverRange,
} from '../../features/video/review/voiceover-edits';
import {
  buildReviewTimeMap,
  createReviewDisplayMap,
  type ReviewTimeSegment,
} from '../../features/video/review/timeline';
import {
  projectReviewFocus,
  reviewFocusLinkPositions,
} from '../../features/video/review/focus-edits';
import {
  projectReviewCursorMotions,
  projectReviewWebcam,
} from '../../features/video/review/timeline-placement';
import { retimeReviewVoiceover } from '../../features/video/review/voiceover-timing';
import { createContext, useEffect, useRef, useState } from 'react';
import type {
  ReviewDocument,
  ReviewEdit,
  ReviewOperation,
  ReviewSelection,
  ReviewSource,
} from '../../features/video/review/types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import type {
  QuickEditAdvancedState,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import { resolveQuickEditZoomLink } from '../../features/video/review/advanced/zoom';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import { resolveCursorMotionPointPresentedTime } from './keyframe-markers';
import {
  hasReviewWebcamAnchors,
  reviewWebcamAuthoringDisplay,
  reviewWebcamDisplayHiddenRanges,
  reviewWebcamDisplayPositions,
} from '../../features/video/review/webcam-anchors';

type SelectionInterval = { start: number; end: number; domain: 'source' | 'result' };
type SelectionNavigation = {
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  duration: number;
  markers: readonly ReviewTelemetryMarker[];
  sourceTime: number;
  resultTime: number;
  segments?: readonly ReviewTimeSegment[];
};
type SelectionGeometry = Omit<SelectionNavigation, 'sourceTime' | 'resultTime'>;

/** Paused timeline geometry for a selected interval with no playable result frames. */
export type ReviewAuthoredSelectionDisplay = {
  time: number;
  range?: { start: number; end: number };
};

type ReviewSelectionSeekTarget = {
  domain: 'source' | 'result';
  time: number;
  displayTime?: number;
};

/** Supplies the retained placement to the timeline zoom owner. */
export function reviewHeldAudioSelectionPlacement(
  selection: ReviewSelection,
  advanced: QuickEditAdvancedState
) {
  if (selection.kind !== 'audio' || advanced.ui.mode !== 'advanced' || !advanced.ui.tracks.audio)
    return undefined;
  if (reviewIndependentAudioSelectionRange(selection, advanced)) return undefined;
  return advanced.audio[selection.lane].find((item) => item.id === selection.id && !item.dormant)
    ?.freezePlacement;
}

/** Uses the audible Result range for independent audio navigation and timeline zoom. */
export function reviewIndependentAudioSelectionRange(
  selection: ReviewSelection,
  advanced: QuickEditAdvancedState
) {
  if (selection.kind !== 'audio' || !advanced.audioTimeline) return undefined;
  const clip = advanced.audio[selection.lane].find((item) => item.id === selection.id);
  return clip && reviewAudioClipResultRange(clip, advanced.audioTimeline, selection.lane);
}

function anchoredWebcamSelectionRange(
  selection: ReviewSelection,
  advanced: QuickEditAdvancedState,
  display: ReturnType<typeof createReviewDisplayMap>
) {
  if (selection.kind !== 'webcam-position' && selection.kind !== 'webcam-hidden') return undefined;
  const camera = advanced.webcam;
  if (!camera || !hasReviewWebcamAnchors(camera)) return undefined;
  const authoring = reviewWebcamAuthoringDisplay(display, advanced.cameraTimeline);
  if (selection.kind === 'webcam-hidden')
    return reviewWebcamDisplayHiddenRanges(camera, authoring).find(
      (item) => item.id === selection.id
    );
  const positions = reviewWebcamDisplayPositions(camera, authoring);
  const index = positions.findIndex((item) => item.id === selection.id);
  return index < 0
    ? undefined
    : {
        start: positions[index]!.time,
        end: positions[index + 1]?.time ?? authoring.duration,
      };
}

/** Resolve current lane membership and cursor samples before deriving selected-item bounds. */
export function reviewTimelineSelectionInterval(
  keys: readonly string[],
  selection: ReviewSelection,
  context: SelectionGeometry,
  cursorFocusKeys: readonly { id: string; sourceTime: number }[]
) {
  const selections =
    keys.length > 1
      ? keys.map((key) => {
          const item = resolveReviewTimelineSelection(key, context.advanced);
          if (item?.kind !== 'cursor-focus') return item;
          const point = cursorFocusKeys.find((point) => point.id === item.id);
          return point ? { ...item, time: point.sourceTime } : null;
        })
      : [selection];
  if (selections.some((item) => !item)) return null;
  return reviewSelectionInterval(
    selections.filter((item) => item !== null),
    context
  );
}

/** Bounds include gaps between selected items and retain exact positions inside inserted freezes. */
export function reviewSelectionInterval(
  selections: readonly ReviewSelection[],
  context: SelectionGeometry
) {
  const effectiveEdits = resolveQuickEditEffectiveEdits(
    context.document.edits,
    context.advanced.ui.mode
  );
  const display = createReviewDisplayMap(context.duration, effectiveEdits);
  const intervals = selections.map((selection) => {
    const heldAudio = reviewHeldAudioSelectionPlacement(selection, context.advanced);
    const authored = heldAudio
      ? heldAudioDisplayRange(heldAudio, display)
      : anchoredWebcamSelectionRange(selection, context.advanced, display);
    return authored
      ? [{ start: authored.start, end: authored.end, domain: 'display' as const }]
      : selectionIntervals(selection, context);
  });
  if (!intervals.length || intervals.some((ranges) => !ranges.length)) return null;
  let start = Infinity;
  let end = -Infinity;
  for (const range of intervals.flat()) {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end < range.start)
      return null;
    const convert =
      range.domain === 'display'
        ? (time: number) => time
        : range.domain === 'source'
          ? display.sourceToDisplay
          : display.resultToDisplay;
    start = Math.min(start, convert(range.start));
    end = Math.max(end, convert(range.end, range.start === range.end ? 'start' : 'end'));
  }
  start = Math.max(0, start);
  end = Math.min(display.duration, end);
  if (end - start < 0.05 - 1e-9) return null;
  const result = { start: display.displayToResult(start), end: display.displayToResult(end) };
  const sourceStart = display.displayToSource(start);
  const sourceEnd = display.displayToSource(end);
  const hasResult = result.end - result.start >= 0.05 - 1e-9;
  const collapsedHeldAudio =
    !hasResult &&
    selections.some((selection) => reviewHeldAudioSelectionPlacement(selection, context.advanced));
  return {
    start: sourceStart,
    end: sourceEnd,
    ...(hasResult ? { result } : {}),
    ...(collapsedHeldAudio ? { displayRange: { start, end } } : {}),
  };
}

export type ReviewSelectionSeekIntent =
  | { kind: 'preserve' }
  | { kind: 'default' }
  | { kind: 'inspector-list' }
  | { kind: 'timeline-pointer'; displayTime: number };

export type ReviewTimelinePointerCapture = {
  capture(pointerId: number, startX: number, displayTime: number): void;
  move(pointerId: number, clientX: number): void;
  release(pointerId: number): void;
  clear(pointerId?: number): void;
};

/** One-shot pointer capture from the timeline plane; consumed once by selection commands. */
export const ReviewTimelinePointerCaptureContext =
  createContext<ReviewTimelinePointerCapture | null>(null);

/** Selection seeks according to origin: inspector midpoint, timeline pointer hit, or preserved playhead. */
export function reviewSelectionSeekTarget(
  selection: ReviewSelection,
  context: SelectionNavigation,
  intent: ReviewSelectionSeekIntent = { kind: 'default' }
): ReviewSelectionSeekTarget | null {
  if (intent.kind === 'preserve') return null;
  const heldAudio = reviewHeldAudioSelectionPlacement(selection, context.advanced);
  if (
    heldAudio ||
    ((selection.kind === 'webcam-position' || selection.kind === 'webcam-hidden') &&
      context.advanced.webcam &&
      hasReviewWebcamAnchors(context.advanced.webcam))
  ) {
    const edits = resolveQuickEditEffectiveEdits(context.document.edits, context.advanced.ui.mode);
    const display = createReviewDisplayMap(context.duration, edits);
    const range = heldAudio
      ? heldAudioDisplayRange(heldAudio, display)
      : anchoredWebcamSelectionRange(selection, context.advanced, display);
    return range
      ? seekAuthoredDisplayRange(
          selection.kind === 'webcam-position',
          range,
          display,
          context,
          intent,
          Boolean(heldAudio)
        )
      : null;
  }
  const intervals = selectionIntervals(selection, context).filter(
    (range) =>
      Number.isFinite(range.start) && Number.isFinite(range.end) && range.end >= range.start
  );
  if (!intervals.length) return null;
  const sorted = intervals.toSorted((a, b) => a.start - b.start);
  const first = sorted[0]!;
  const isPoint = sorted.length === 1 && first.start === first.end;
  if (intent.kind === 'inspector-list') {
    if (selection.kind === 'webcam-position' || isPoint) {
      return { domain: first.domain, time: first.start };
    }
    const minStart = first.start;
    const maxEnd = Math.max(...sorted.map((range) => range.end));
    const mid = (minStart + maxEnd) / 2;
    if (sorted.some((range) => mid >= range.start && mid < range.end)) {
      return { domain: first.domain, time: mid };
    }
    let longest = first;
    for (const range of sorted) {
      if (range.end - range.start > longest.end - longest.start) longest = range;
    }
    return { domain: longest.domain, time: (longest.start + longest.end) / 2 };
  }
  const alreadyWithinSelection = () =>
    sorted.some((range) => {
      const time = range.domain === 'source' ? context.sourceTime : context.resultTime;
      return range.end === range.start
        ? Math.abs(time - range.start) <= 0.001
        : time >= range.start && time < range.end;
    });
  if (intent.kind === 'timeline-pointer') {
    if (selection.kind === 'webcam-position') {
      const time = first.domain === 'source' ? context.sourceTime : context.resultTime;
      return Math.abs(time - first.start) <= 0.001
        ? null
        : { domain: first.domain, time: first.start };
    }
    if (alreadyWithinSelection()) return null;
    if (isPoint) return { domain: first.domain, time: first.start };
    if (Number.isFinite(intent.displayTime)) {
      const effectiveEdits = resolveQuickEditEffectiveEdits(
        context.document.edits,
        context.advanced.ui.mode
      );
      const display = createReviewDisplayMap(context.duration, effectiveEdits);
      const clampedDisplay = Math.max(0, Math.min(display.duration, intent.displayTime));
      let best: { domain: SelectionInterval['domain']; time: number; distance: number } | null =
        null;
      for (const range of sorted) {
        const hitTime =
          range.domain === 'result'
            ? display.displayToResult(clampedDisplay)
            : display.displayToSource(clampedDisplay);
        const clamped = Math.max(range.start, Math.min(range.end, hitTime));
        const distance = Math.abs(clamped - hitTime);
        if (!best || distance < best.distance - 1e-9) {
          best = { domain: range.domain, time: clamped, distance };
        }
      }
      if (best) return { domain: best.domain, time: best.time };
    }
    return { domain: first.domain, time: first.start };
  }
  if (alreadyWithinSelection()) return null;
  return { domain: first.domain, time: first.start };
}

function seekAuthoredDisplayRange(
  point: boolean,
  range: { start: number; end: number },
  display: ReturnType<typeof createReviewDisplayMap>,
  context: SelectionNavigation,
  intent: ReviewSelectionSeekIntent,
  retainHiddenFreezePosition: boolean
): ReviewSelectionSeekTarget | null {
  const hold = display.parts.find(
    ({ segment }) =>
      segment.kind === 'freeze' &&
      context.resultTime >= segment.resultStart &&
      context.resultTime < segment.resultEnd
  );
  const playhead = hold
    ? display.resultToDisplay(context.resultTime)
    : display.sourceToDisplay(context.sourceTime);
  if (intent.kind !== 'inspector-list') {
    const alreadyThere =
      point && intent.kind === 'timeline-pointer'
        ? Math.abs(playhead - range.start) <= 0.001
        : playhead >= range.start && playhead < range.end;
    if (alreadyThere) return null;
  }
  const at = point
    ? range.start
    : intent.kind === 'inspector-list'
      ? (range.start + range.end) / 2
      : intent.kind === 'timeline-pointer' && Number.isFinite(intent.displayTime)
        ? Math.max(range.start, Math.min(range.end, intent.displayTime))
        : range.start;
  const part = display.parts.find(({ start, end }) => at >= start && at < end);
  if (part?.segment.kind === 'freeze') {
    if (part.segment.resultStart < part.segment.resultEnd)
      return { domain: 'result', time: display.displayToResult(at) };
    if (retainHiddenFreezePosition)
      return { domain: 'source', time: part.segment.sourceStart, displayTime: at };
  }
  return { domain: 'source', time: display.displayToSource(at) };
}

function selectionIntervals(
  selection: ReviewSelection,
  context: SelectionGeometry
): SelectionInterval[] {
  const { document, advanced, duration, markers } = context;
  const ranges = (
    value: { start: number; end: number } | undefined,
    domain: SelectionInterval['domain'] = 'source'
  ) => (value ? [{ ...value, domain }] : []);
  const point = (time: number | undefined, domain: SelectionInterval['domain'] = 'source') =>
    time === undefined ? [] : ranges({ start: time, end: time }, domain);
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, advanced.ui.mode);
  const segments = context.segments ?? buildReviewTimeMap(duration, effectiveEdits);
  switch (selection.kind) {
    case 'none':
      return [];
    case 'cursor-focus':
      return point(selection.time);
    case 'edit': {
      const edit = effectiveEdits.find((item) => item.id === selection.id);
      if (edit?.kind === 'transition' && segments.some((segment) => segment.kind === 'freeze')) {
        const display = createReviewDisplayMap(duration, effectiveEdits);
        const view = reviewTransitionDisplayRange(edit, display);
        const occupiesHold = display.parts.some(
          (part) =>
            part.segment.kind === 'freeze' &&
            part.segment.resultEnd > part.segment.resultStart &&
            (part.segment.freezeId === edit.freezeStart?.freezeId ||
              (part.start < view.end && part.end > view.start))
        );
        if (occupiesHold)
          return ranges(
            { start: display.displayToResult(view.start), end: display.displayToResult(view.end) },
            'result'
          );
      }
      if (edit?.kind !== 'freeze') return ranges(edit);
      const hold = segments.find((part) => part.freezeId === edit.id);
      return hold ? ranges({ start: hold.resultStart, end: hold.resultEnd }, 'result') : [];
    }
    case 'source-style': {
      const styles = advanced.sourceStyles;
      const style = styles?.find((item) => item.id === selection.id);
      if (!style) return [];
      const projected = projectQuickEditSourceStyles(styles, segments).filter(
        (slice) => slice.styleId === style.id
      );
      if (projected.length) {
        return projected.flatMap((slice) =>
          ranges({ start: slice.start, end: slice.end }, 'result')
        );
      }
      return ranges(reviewVisualAnchorSourceRange(style.visualAnchor), 'source');
    }
    case 'annotation': {
      const anchor = document.annotations.find((item) => item.id === selection.id)?.anchor;
      return anchor?.kind === 'point'
        ? point(anchor.time)
        : ranges(anchor?.kind === 'range' ? anchor : undefined);
    }
    case 'canvas-comment': {
      const item = document.canvasComments.find((item) => item.id === selection.id);
      return item ? ranges({ start: item.start ?? 0, end: item.end ?? duration }) : [];
    }
    case 'annotation-effect': {
      const clip =
        advanced.annotationEffects?.shapeClips?.find((item) => item.id === selection.id) ??
        advanced.annotationEffects?.textClips?.find((item) => item.id === selection.id);
      if (clip) {
        if (clip.visualAnchor) {
          const { slices } = projectReviewAnnotationTextClip(clip, segments);
          return slices.length
            ? slices.flatMap((part) => ranges(part, 'result'))
            : ranges(reviewVisualAnchorSourceRange(clip.visualAnchor), 'source');
        }
        return ranges(clip, 'result');
      }
      const item = advanced.annotationEffects?.instances.find((item) => item.id === selection.id);
      if (item?.visualAnchor) {
        const slices = projectReviewVisualAnchor(item.visualAnchor, segments);
        return slices.length
          ? slices.flatMap((part) => ranges(part, 'result'))
          : ranges(reviewVisualAnchorSourceRange(item.visualAnchor), 'source');
      }
      return ranges(item, item?.timeDomain ?? 'source');
    }
    case 'text': {
      const item = advanced.text?.fragments.find((item) => item.id === selection.id);
      return ranges(item, item?.timeDomain === 'source' ? 'source' : 'result');
    }
    case 'telemetry': {
      const item = markers.find(
        (item) => item.ref.kind === selection.ref.kind && item.ref.id === selection.ref.id
      );
      const visualAnchor = item ? reviewMarkerVisualAnchor(item) : undefined;
      if (visualAnchor) {
        const slices = projectReviewVisualAnchor(visualAnchor, segments);
        return slices.length
          ? slices.flatMap((part) => ranges(part, 'result'))
          : ranges(reviewVisualAnchorSourceRange(visualAnchor), 'source');
      }
      return ranges(item, item?.timeDomain ?? 'source');
    }
    case 'cursor-motion': {
      const item = advanced.cursorMotions?.find((item) => item.id === selection.id);
      if (!item) return [];
      if (selection.pointId) {
        const targetPoint = item.points.find((p) => p.id === selection.pointId);
        if (targetPoint) {
          const presented = resolveCursorMotionPointPresentedTime(item, targetPoint.at, segments);
          return presented !== null ? point(presented, 'result') : [];
        }
      }
      const slices = projectReviewCursorMotions([item], segments) ?? [];
      if (slices.length) return slices.flatMap((part) => ranges(part, 'result'));
      return item.visualAnchor
        ? ranges(reviewVisualAnchorSourceRange(item.visualAnchor), 'source')
        : [];
    }
    case 'zoom': {
      const item = advanced.zoom.regions.find((item) => item.id === selection.id);
      if (!item) return [];
      if (selection.keyId) {
        const key = item.keys?.find((k) => k.id === selection.keyId);
        if (key) {
          const presented = resolveQuickEditFocusKeyPresentedTime(
            { ...item, dormant: false },
            key.at,
            segments
          );
          return presented !== null ? point(presented, 'result') : [];
        }
      }
      const projected = projectReviewFocus([{ ...item, dormant: false }], segments);
      if (projected.length) return projected.flatMap((part) => ranges(part, 'result'));
      return item.sourceAnchor ? ranges(item.sourceAnchor, 'source') : [];
    }
    case 'zoom-link': {
      const link = resolveQuickEditZoomLink(
        reviewFocusLinkPositions(advanced.zoom.regions, segments),
        selection.id
      );
      if (!link) return [];
      const source = projectReviewFocus([link.source], segments).at(-1);
      const target = projectReviewFocus([link.target], segments)[0];
      return source && target ? ranges({ start: source.end, end: target.start }, 'result') : [];
    }
    case 'original-audio': {
      const range = originalAudioRangeViews(
        advanced.audio,
        resolveQuickEditEffectiveFeatures(advanced).voiceoverApplied,
        advanced.audioTimeline
      ).find((item) => item.id === selection.id);
      if (!range) return [];
      const result = reviewOriginalAudioResultRange(advanced.audioTimeline, range);
      return result ? ranges(result, 'result') : ranges(range);
    }
    case 'audio': {
      const item = advanced.audio[selection.lane].find((item) => item.id === selection.id);
      return (
        item
          ? projectReviewVoiceover(
              [item],
              advanced.audioTimeline ?? segments,
              selection.lane === 'music' ? 'fill' : 'continue'
            )
          : []
      ).map((item) => ({
        start: item.timelineStart,
        end: item.timelineStart + item.duration,
        domain: 'result',
      }));
    }
    case 'webcam':
      return ranges({ start: 0, end: duration });
    case 'webcam-position':
    case 'webcam-hidden': {
      const camera = projectReviewWebcam(advanced.webcam, advanced.cameraTimeline ?? segments);
      const domain = camera?.timeDomain ?? 'source';
      if (selection.kind === 'webcam-hidden')
        return ranges(
          camera?.hiddenRanges.find((item) => item.id === selection.id),
          domain
        );
      const index = camera?.positions.findIndex((item) => item.id === selection.id) ?? -1;
      const item = camera?.positions[index];
      return item
        ? ranges(
            {
              start: item.time,
              end:
                camera?.positions[index + 1]?.time ??
                (domain === 'result' ? (segments.at(-1)?.resultEnd ?? duration) : duration),
            },
            domain
          )
        : [];
    }
  }
}

/** Builds the history deletion represented by a text or edit selection. */
export function selectedHistoryRemoval(
  selection: ReviewSelection,
  document: ReviewDocument,
  mode: 'basic' | 'advanced' = 'advanced',
  source?: ReviewSource | undefined
): ReviewOperation | null {
  const at = Date.now();
  if (selection.kind === 'edit') {
    const before = document.edits.find((item) => item.id === selection.id);
    if (!before) return null;
    if (
      mode !== 'advanced' &&
      (before.kind === 'freeze' ||
        before.kind === 'transition' ||
        resolveQuickEditSimpleEditConflict({
          mode,
          edits: document.edits,
          before,
          after: null,
          document,
          source,
        }) !== null)
    )
      return null;
    return { id: crypto.randomUUID(), at, target: 'edit', before, after: null };
  }
  if (selection.kind === 'annotation') {
    const before = document.annotations.find((item) => item.id === selection.id);
    return before
      ? { id: crypto.randomUUID(), at, target: 'annotation', before, after: null }
      : null;
  }
  return null;
}

/** Invalid selections never remain as hidden keyboard targets after history changes. */
export function reviewSelectionExists(
  selection: ReviewSelection,
  document: ReviewDocument,
  advanced: QuickEditAdvancedState,
  markers: readonly ReviewTelemetryMarker[] = [],
  cursorFocusPath?: CursorFocusPath,
  cursorFocusKeys: readonly { id: string }[] = [],
  pendingKeyPressId?: string | null
): boolean {
  if (selection.kind === 'none') return false;
  if (selection.kind === 'cursor-motion')
    return !!advanced.cursorMotions?.some((m) => m.id === selection.id);
  if (selection.kind === 'cursor-focus')
    return (
      cursorFocusKeys.some((key) => key.id === selection.id) ||
      ((cursorFocusPath ?? advanced.cursorFocusPath)?.segments.some((segment) =>
        segment.keys.some((key) => key.id === selection.id)
      ) ??
        false)
    );
  if (selection.kind === 'webcam') return !!advanced.webcam?.enabled;
  if (selection.kind === 'webcam-position')
    return (
      !!advanced.webcam?.enabled &&
      advanced.webcam.positions.some((item) => item.id === selection.id)
    );
  if (selection.kind === 'webcam-hidden')
    return (
      !!advanced.webcam?.enabled &&
      advanced.webcam.hiddenRanges.some((item) => item.id === selection.id)
    );
  if (selection.kind === 'telemetry')
    return (
      (!!pendingKeyPressId &&
        selection.ref.kind === 'action' &&
        selection.ref.id === pendingKeyPressId) ||
      markers.some(
        (marker) => marker.ref.kind === selection.ref.kind && marker.ref.id === selection.ref.id
      )
    );
  if (selection.kind === 'edit')
    return resolveQuickEditEffectiveEdits(document.edits, advanced.ui.mode).some(
      (item) => item.id === selection.id
    );
  if (selection.kind === 'source-style')
    return !!advanced.sourceStyles?.some((item) => item.id === selection.id);
  if (selection.kind === 'annotation')
    return document.annotations.some((item) => item.id === selection.id);
  if (selection.kind === 'canvas-comment')
    return document.canvasComments.some((item) => item.id === selection.id);
  if (selection.kind === 'annotation-effect')
    return (
      !!advanced.annotationEffects?.instances.some((item) => item.id === selection.id) ||
      !!advanced.annotationEffects?.shapeClips?.some((item) => item.id === selection.id) ||
      !!advanced.annotationEffects?.textClips?.some((item) => item.id === selection.id)
    );
  if (selection.kind === 'text')
    return !!advanced.text?.fragments.some((item) => item.id === selection.id);
  if (selection.kind === 'zoom')
    return advanced.zoom.regions.some((item) => item.id === selection.id);
  if (selection.kind === 'zoom-link') {
    const regions = advanced.zoom.regions;
    const source = regions.find((r) => r.id === selection.id);
    const target = regions.find((r) => r.id === source?.linkTo);
    if (source && target && (source.binding === 'timeline' || target.binding === 'timeline'))
      return !source.dormant && !target.dormant;
    return resolveQuickEditZoomLink(regions, selection.id) !== null;
  }
  if (selection.kind === 'original-audio')
    return originalAudioRangeViews(
      advanced.audio,
      resolveQuickEditEffectiveFeatures(advanced).voiceoverApplied,
      advanced.audioTimeline
    ).some((range) => range.id === selection.id);
  if (selection.kind === 'audio')
    return advanced.audio[selection.lane].some((item) => item.id === selection.id);
  return false;
}

/**
 * One active selection owner: Delete, the inspector, handles, and keyboard
 * navigation read it from here, so a stale edit never hides behind a newer
 * selection. Not persistent content; invalid ids clear to none.
 */
export function useReviewSelection() {
  const [selection, setSelection] = useState<ReviewSelection>({ kind: 'none' });
  return { selection, setSelection };
}

/** Binds the shared selection to deletion and invalidation without owning lane state. */
export function useReviewSelectionLifecycle(args: {
  selection: ReviewSelection;
  setSelection(selection: ReviewSelection): void;
  document: ReviewDocument;
  advanced: QuickEditAdvancedState;
  markers?: readonly ReviewTelemetryMarker[];
  cursorFocusPath?: CursorFocusPath;
  cursorFocusKeys?: readonly { id: string }[];
  historyPending?: boolean;
  deleteCursorFocus?(id: string): void;
  deleteCursorMotion?(id: string): void;
  deleteCursorMotionPoint?(motionId: string, pointId: string): void;
  commit(operation: ReviewOperation): Promise<unknown>;
  run(action: () => Promise<unknown>): Promise<unknown>;
  deleteCanvas(id: string): void;
  deleteText?(id: string): void;
  deleteAnnotationEffect?(id: string): void | boolean;
  deleteSourceStyle?(id: string): void;
  deleteZoom(id: string): void | boolean;
  deleteZoomKey?(regionId: string, keyId: string): void;
  deleteZoomLink(id: string): void;
  deleteAudio(lane: 'voiceover' | 'music', id: string): void;
  deleteOriginalAudio?(id: string): void;
  deleteTelemetry?(marker: ReviewTelemetryMarker): void;
  pendingKeyPressId?: string | null | undefined;
  discardPendingKeyPress?: (() => void) | undefined;
  deleteWebcam?(
    selection: Extract<ReviewSelection, { kind: 'webcam' | 'webcam-position' | 'webcam-hidden' }>
  ): void;
  onEditConflict?: ((conflict: QuickEditSimpleEditConflict) => void) | undefined;
  prepareEditRemoval?:
    | (() => Promise<{
        document: ReviewDocument;
        mode: 'basic' | 'advanced';
        source?: ReviewSource | undefined;
      } | null>)
    | undefined;
  clearAnnotation(): void;
}) {
  const remove = () => {
    if (args.selection.kind === 'none') return;
    if (args.selection.kind === 'telemetry') {
      if (
        args.pendingKeyPressId &&
        args.selection.ref.kind === 'action' &&
        args.selection.ref.id === args.pendingKeyPressId
      ) {
        args.discardPendingKeyPress?.();
        return;
      }
      const ref = args.selection.ref;
      const marker = (args.markers ?? []).find(
        (m) => m.ref.kind === ref.kind && m.ref.id === ref.id
      );
      if (marker) args.deleteTelemetry?.(marker);
      return;
    }
    if (args.selection.kind === 'cursor-motion') {
      const { id, pointId } = args.selection;
      if (pointId) {
        args.deleteCursorMotionPoint?.(id, pointId);
        return;
      }
      args.deleteCursorMotion?.(id);
      args.setSelection({ kind: 'none' });
      return;
    }
    if (args.selection.kind === 'zoom' && args.selection.keyId) {
      const { id, keyId } = args.selection;
      args.deleteZoomKey?.(id, keyId);
      return;
    }
    if (args.selection.kind === 'cursor-focus') {
      const selectedId = args.selection.id;
      const key = args.cursorFocusPath?.segments
        .flatMap((segment) => segment.keys)
        .find((key) => key.id === selectedId);
      if (key?.anchor !== 'manual') return;
      args.deleteCursorFocus?.(args.selection.id);
      args.setSelection({ kind: 'none' });
      return;
    }
    if (args.selection.kind === 'edit') {
      const selectedId = args.selection.id;
      void args.run(async () => {
        const resolved = args.prepareEditRemoval
          ? await args.prepareEditRemoval()
          : { document: args.document, mode: args.advanced.ui.mode, source: undefined };
        if (!resolved) return;
        const before = resolved.document.edits.find((item) => item.id === selectedId);
        if (!before) {
          args.setSelection({ kind: 'none' });
          return;
        }
        const removal = selectedHistoryRemoval(
          { kind: 'edit', id: selectedId },
          resolved.document,
          resolved.mode,
          resolved.source
        );
        if (removal) {
          await args.commit(removal);
          args.setSelection({ kind: 'none' });
          return;
        }
        const conflict = resolveQuickEditSimpleEditConflict({
          mode: resolved.mode,
          edits: resolved.document.edits,
          before,
          after: null,
          document: resolved.document,
          source: resolved.source,
        });
        if (conflict) args.onEditConflict?.(conflict);
      });
      return;
    }
    const historyRemoval = selectedHistoryRemoval(
      args.selection,
      args.document,
      args.advanced.ui.mode
    );
    if (historyRemoval) void args.run(() => args.commit(historyRemoval));
    else if (args.selection.kind === 'canvas-comment') args.deleteCanvas(args.selection.id);
    else if (args.selection.kind === 'annotation-effect') {
      if (args.deleteAnnotationEffect?.(args.selection.id) === false) return;
    } else if (args.selection.kind === 'source-style') args.deleteSourceStyle?.(args.selection.id);
    else if (args.selection.kind === 'text') args.deleteText?.(args.selection.id);
    else if (args.selection.kind === 'zoom') {
      if (args.deleteZoom(args.selection.id) === false) return;
    } else if (args.selection.kind === 'zoom-link') args.deleteZoomLink(args.selection.id);
    else if (args.selection.kind === 'original-audio')
      args.deleteOriginalAudio?.(args.selection.id);
    else if (
      args.selection.kind === 'webcam' ||
      args.selection.kind === 'webcam-position' ||
      args.selection.kind === 'webcam-hidden'
    )
      args.deleteWebcam?.(args.selection);
    else if (args.selection.kind === 'audio')
      args.deleteAudio(args.selection.lane, args.selection.id);
    args.setSelection({ kind: 'none' });
  };
  useEffect(() => {
    if (args.selection.kind === 'cursor-focus' && args.historyPending) return;
    if (args.selection.kind === 'zoom' && args.selection.keyId) {
      const { id, keyId } = args.selection;
      const region = args.advanced.zoom.regions.find((item) => item.id === id);
      if (region && !region.keys?.some((key) => key.id === keyId)) {
        args.setSelection({ kind: 'zoom', id });
        return;
      }
    }
    if (args.selection.kind === 'cursor-motion' && args.selection.pointId) {
      const { id, pointId } = args.selection;
      const motion = args.advanced.cursorMotions?.find((item) => item.id === id);
      if (
        motion &&
        (motion.points.length <= 2 || !motion.points.some((point) => point.id === pointId))
      ) {
        args.setSelection({ kind: 'cursor-motion', id });
        return;
      }
    }
    if (
      args.selection.kind !== 'none' &&
      !reviewSelectionExists(
        args.selection,
        args.document,
        args.advanced,
        args.markers,
        args.cursorFocusPath,
        args.cursorFocusKeys,
        args.pendingKeyPressId
      )
    )
      args.setSelection({ kind: 'none' });
  }, [args]);
  const clearAnnotation = useRef(args.clearAnnotation);
  clearAnnotation.current = args.clearAnnotation;
  useEffect(() => {
    if (args.selection.kind !== 'annotation') clearAnnotation.current();
  }, [args.selection.kind]);
  return remove;
}

/** Projects the active object's center onto the source clock used by the quick timeline. */
export function reviewSelectionSourceTime(
  selection: ReviewSelection,
  document: ReviewDocument,
  advanced: QuickEditAdvancedState,
  duration: number,
  markers: readonly ReviewTelemetryMarker[] = [],
  originalAudioVisible = true
): number | null {
  if (!selectionTrackVisible(selection, advanced, originalAudioVisible, markers)) return null;
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, advanced.ui.mode);
  const midpoint = (range: { start: number; end: number } | undefined) =>
    range ? (range.start + range.end) / 2 : null;
  switch (selection.kind) {
    case 'cursor-motion': {
      const motion = advanced.cursorMotions?.find((m) => m.id === selection.id);
      if (!motion) return null;
      if (selection.pointId) {
        const pt = motion.points.find((p) => p.id === selection.pointId);
        if (pt) {
          const segments = buildReviewTimeMap(duration, effectiveEdits);
          const presented = resolveCursorMotionPointPresentedTime(motion, pt.at, segments);
          if (presented !== null)
            return createTrackProjection(duration, effectiveEdits).source(presented);
        }
      }
      return midpoint(motion);
    }
    case 'cursor-focus':
      return selection.time;
    case 'none':
      return null;
    case 'webcam':
      return null;
    case 'webcam-position':
    case 'webcam-hidden': {
      const display = createReviewDisplayMap(duration, effectiveEdits);
      const range = anchoredWebcamSelectionRange(selection, advanced, display);
      if (range)
        return display.displayToSource(
          selection.kind === 'webcam-position' ? range.start : (range.start + range.end) / 2
        );
      return selection.kind === 'webcam-position'
        ? (advanced.webcam?.positions.find((item) => item.id === selection.id)?.time ?? null)
        : midpoint(advanced.webcam?.hiddenRanges.find((item) => item.id === selection.id));
    }
    case 'edit':
      return midpoint(effectiveEdits.find((item) => item.id === selection.id));
    case 'source-style': {
      const style = advanced.sourceStyles?.find((item) => item.id === selection.id);
      return style ? midpoint(reviewVisualAnchorSourceRange(style.visualAnchor)) : null;
    }
    case 'annotation': {
      const anchor = document.annotations.find((item) => item.id === selection.id)?.anchor;
      return anchor?.kind === 'point'
        ? anchor.time
        : midpoint(anchor?.kind === 'range' ? anchor : undefined);
    }
    case 'canvas-comment': {
      const comment = document.canvasComments.find((item) => item.id === selection.id);
      return comment?.visible ? ((comment.start ?? 0) + (comment.end ?? duration)) / 2 : null;
    }
    case 'annotation-effect': {
      const clip =
        advanced.annotationEffects?.shapeClips?.find((item) => item.id === selection.id) ??
        advanced.annotationEffects?.textClips?.find((item) => item.id === selection.id);
      if (clip) {
        if (clip.visualAnchor) return midpoint(reviewVisualAnchorSourceRange(clip.visualAnchor));
        const projection = createTrackProjection(duration, effectiveEdits);
        if (clip.start >= projection.resultDuration) return null;
        return projection.source((clip.start + Math.min(clip.end, projection.resultDuration)) / 2);
      }
      const instance = advanced.annotationEffects?.instances.find(
        (item) => item.id === selection.id
      );
      if (!instance) return null;
      if (instance.visualAnchor)
        return midpoint(reviewVisualAnchorSourceRange(instance.visualAnchor));
      if (instance.timeDomain === 'result') {
        const projection = createTrackProjection(duration, effectiveEdits);
        return (projection.source(instance.start) + projection.source(instance.end, 'end')) / 2;
      }
      return midpoint(instance);
    }
    case 'text': {
      const fragment = advanced.text?.fragments.find((item) => item.id === selection.id);
      if (!fragment) return null;
      if (fragment.timeDomain === 'source') return midpoint(fragment);
      const projection = createTrackProjection(duration, effectiveEdits);
      return (projection.source(fragment.start) + projection.source(fragment.end, 'end')) / 2;
    }
    case 'telemetry': {
      const item = markers.find(
        (item) => item.ref.kind === selection.ref.kind && item.ref.id === selection.ref.id
      );
      if (!item) return null;
      const visualAnchor = reviewMarkerVisualAnchor(item);
      if (visualAnchor) return midpoint(reviewVisualAnchorSourceRange(visualAnchor));
      if (item.timeDomain === 'result') {
        const projection = createTrackProjection(duration, effectiveEdits);
        return (projection.source(item.start) + projection.source(item.end, 'end')) / 2;
      }
      return midpoint(item);
    }
    case 'zoom': {
      const region = advanced.zoom.regions.find(
        (item) => item.id === selection.id && !item.dormant
      );
      if (!region) return null;
      if (selection.keyId) {
        const key = region.keys?.find((k) => k.id === selection.keyId);
        if (key) {
          const segments = buildReviewTimeMap(duration, effectiveEdits);
          const presented = resolveQuickEditFocusKeyPresentedTime(region, key.at, segments);
          if (presented !== null)
            return createTrackProjection(duration, effectiveEdits).source(presented);
        }
      }
      return midpoint(focusSourceRange(region, duration, effectiveEdits));
    }
    case 'zoom-link': {
      const link = resolveQuickEditZoomLink(
        reviewFocusLinkPositions(
          advanced.zoom.regions,
          buildReviewTimeMap(duration, effectiveEdits)
        ),
        selection.id
      );
      return link ? focusLinkSourceTime(link, duration, effectiveEdits) : null;
    }
    case 'original-audio': {
      const range = originalAudioRangeViews(
        advanced.audio,
        resolveQuickEditEffectiveFeatures(advanced).voiceoverApplied,
        advanced.audioTimeline
      ).find((item) => item.id === selection.id);
      if (!range) return null;
      const result = reviewOriginalAudioResultRange(advanced.audioTimeline, range);
      return result
        ? createTrackProjection(duration, effectiveEdits).source((result.start + result.end) / 2)
        : midpoint(range);
    }
    case 'audio': {
      const clip = advanced.audio[selection.lane].find(
        (item) => item.id === selection.id && !item.dormant
      );
      if (!clip) return null;
      if (clip.freezePlacement)
        return midpoint(reviewVisualAnchorSourceRange(clip.freezePlacement));
      if (clip.sourceAnchor && advanced.audio.voiceoverSegments)
        return midpoint(
          reviewVoiceoverRange(retimeReviewVoiceover(clip, advanced.audio.voiceoverSegments))
        );
      const range = reviewVoiceoverRange(clip);
      const projection = createTrackProjection(duration, effectiveEdits);
      return (projection.source(range.start) + projection.source(range.end, 'end')) / 2;
    }
  }
}

function focusSourceRange(
  region: QuickEditZoomRegion | undefined,
  duration: number,
  edits: readonly ReviewEdit[]
) {
  if (!region || region.dormant) return undefined;
  if (region.sourceAnchor) return region.sourceAnchor;
  const projection = createTrackProjection(duration, edits);
  return { start: projection.source(region.start), end: projection.source(region.end, 'end') };
}

/** Hidden advanced lanes keep their selection but cannot anchor viewport navigation. */
function selectionTrackVisible(
  selection: ReviewSelection,
  advanced: QuickEditAdvancedState,
  originalAudioVisible: boolean,
  markers: readonly ReviewTelemetryMarker[]
) {
  const features = resolveQuickEditEffectiveFeatures(advanced);
  switch (selection.kind) {
    case 'cursor-motion':
      return advanced.ui.mode === 'advanced' && advanced.ui.tracks.cursorMotion !== false;
    case 'source-style':
      return features.mode === 'advanced';
    case 'webcam':
    case 'webcam-position':
    case 'webcam-hidden':
      return features.webcamTrackVisible;
    case 'annotation-effect':
      return features.annotationEffectsTrackVisible;
    case 'zoom':
    case 'zoom-link': {
      const region = advanced.zoom.regions.find((item) => item.id === selection.id);
      if (region && reviewFocusTrack(region) === 'annotationEffects')
        return features.annotationEffectsTrackVisible;
      return selection.kind === 'zoom' ? features.zoomTrackVisible : features.zoomApplied;
    }
    case 'audio':
      return features.audioTrackVisible;
    case 'telemetry': {
      const marker = markers.find(
        (item) => item.ref.kind === selection.ref.kind && item.ref.id === selection.ref.id
      );
      const family = marker ? reviewInteractionFamily(marker) : undefined;
      return features.actionsTrackVisible && (!family || reviewTrackEnabled(advanced.ui, family));
    }
    case 'canvas-comment':
      return features.overlaysVisible;
    case 'original-audio':
      return originalAudioVisible;
    default:
      return true;
  }
}

/** Link geometry uses the result gap projected to source, excluding cut-crossing links. */
function focusLinkSourceTime(
  link: { source: QuickEditZoomRegion; target: QuickEditZoomRegion },
  duration: number,
  edits: readonly ReviewEdit[]
) {
  const projection = createTrackProjection(duration, edits);
  const from = link.source.sourceAnchor;
  const to = link.target.sourceAnchor;
  if (
    from &&
    to &&
    projection.cuts.some((cut) => cut.sourceStart < to.start && cut.sourceEnd > from.end)
  )
    return null;
  const start = projection.source(link.source.end, 'end');
  const end = projection.source(link.target.start);
  return end > start ? (start + end) / 2 : null;
}
