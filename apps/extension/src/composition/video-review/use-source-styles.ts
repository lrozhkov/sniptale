import type { BackgroundImageSource } from '../background-resources/picker';
import { useMemo, useState, type SetStateAction } from 'react';
import { parseSourceImageFilterStack } from '../../features/image-filters/contract';
import {
  updateQuickEditBackground,
  type QuickEditBackgroundPatch,
} from '../../features/video/review/advanced/background';
import {
  MAX_QUICK_EDIT_SOURCE_STYLES,
  SOURCE_STYLE_EDGE_EPSILON,
  admitQuickEditSourceStyle,
  createQuickEditSourceStyle,
  isQuickEditSourceStyleFamilyInherited,
  quickEditSourceStyleConflicts,
  quickEditSourceStyleInheritsFreeze,
} from '../../features/video/review/advanced/source-style';
import {
  parseQuickEditSourceStyleTransition,
  type QuickEditSourceStyleTransitionEdge,
} from '../../features/video/review/advanced/source-style-transitions';
import type {
  QuickEditAdvancedState,
  QuickEditBackgroundSettings,
  QuickEditSourceStyle,
  QuickEditSourceStyleFamily,
  QuickEditSourceStyleInherit,
  QuickEditSourceStyleTransition,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import type { ReviewEdit, ReviewSelection } from '../../features/video/review/types';
import {
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  reviewVisualAnchorDuration,
  type ReviewVisualPlacement,
} from '../../features/video/review/visual-anchor';
import { translate } from '../../platform/i18n';
import {
  reviewCommandSourceTime,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import type { ReviewPlaybackRange } from './playback-range';
import { reviewInsertionRange, reviewInsertionTarget } from './range-placement';
import type { useReviewAdvanced } from './use-advanced';
import type { useReviewBackgroundImport } from './use-review-background';
import type { ReviewSelectionSeekIntent } from './use-review-selection';

type ReviewDisplayMap = ReturnType<typeof createReviewDisplayMap>;
type Session = ReturnType<
  typeof import('../../workflows/video-review/session').createVideoReviewSession
>;

const SOURCE_STYLE_MIN_DURATION = 0.05;
const SOURCE_STYLE_DEFAULT_DURATION = 2;
const EMPTY_SOURCE_STYLES: QuickEditSourceStyle[] = [];

type SourceStylePlacementIssue = 'limit' | 'occupied' | 'invalid-range';
export type SourceStyleDisplayEditEdge = 'start' | 'end' | 'move';
type VisualSpan = NonNullable<ReviewVisualPlacement['visualAnchor']>[number];

/** Projects one authored source style onto its display-axis interval, retaining cut and freeze widths. */
export function sourceStyleDisplayRange(
  style: Pick<QuickEditSourceStyle, 'start' | 'end' | 'visualAnchor'>,
  display: ReviewDisplayMap
): { start: number; end: number } | null {
  if (!style.visualAnchor.length) return null;
  const start = displayReviewVisualAnchor(style, display, 0);
  const end = displayReviewVisualAnchor(
    style,
    display,
    reviewVisualAnchorDuration(style.visualAnchor)
  );
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start <= SOURCE_STYLE_EDGE_EPSILON)
    return null;
  return { start, end };
}

/**
 * Projects each authored visual span onto display intervals so freeze-specific styles
 * remain placeable inside a freeze spanned only by a source-axis continuity style.
 */
export function sourceStyleOccupiedDisplaySpans(
  styles: readonly QuickEditSourceStyle[],
  display: ReviewDisplayMap
): { start: number; end: number }[] {
  const occupied: { start: number; end: number }[] = [];
  for (const style of styles) {
    for (const span of style.visualAnchor) {
      if (span.freezeId !== undefined) {
        const part = display.parts.find(({ segment }) => segment.freezeId === span.freezeId);
        if (!part) continue;
        const start = Math.min(part.end, part.start + span.start);
        const end = Math.min(part.end, part.start + span.end);
        if (end - start > SOURCE_STYLE_EDGE_EPSILON) occupied.push({ start, end });
      } else {
        for (const part of display.parts) {
          if (part.segment.kind === 'freeze') continue;
          const from = Math.max(part.segment.sourceStart, span.start);
          const to = Math.min(part.segment.sourceEnd, span.end);
          if (to - from > SOURCE_STYLE_EDGE_EPSILON) {
            occupied.push({
              start: part.start + (from - part.segment.sourceStart),
              end: part.start + (to - part.segment.sourceStart),
            });
          }
        }
      }
    }
  }
  return occupied;
}

function displayRangeFromSelection(
  selection:
    | { start: number; end: number; result?: { start: number; end: number } }
    | null
    | undefined,
  display: ReviewDisplayMap
): { start: number; end: number } | null {
  if (!selection) return null;
  const start = selection.result
    ? display.resultToDisplay(selection.result.start)
    : display.sourceToDisplay(selection.start);
  const end = selection.result
    ? display.resultToDisplay(selection.result.end, 'end')
    : display.sourceToDisplay(selection.end, 'end');
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

function displayTimeFromPlayhead(
  sourceTime: number | null,
  resultTime: number | null | undefined,
  display: ReviewDisplayMap
): number | null {
  if (resultTime != null && Number.isFinite(resultTime)) return display.resultToDisplay(resultTime);
  if (sourceTime != null && Number.isFinite(sourceTime)) return display.sourceToDisplay(sourceTime);
  return null;
}

/** Plans one non-overlapping Style placement on the display axis without jumping out of occupied spans. */
function planSourceStyleInsertion(args: {
  styles: readonly QuickEditSourceStyle[];
  display: ReviewDisplayMap;
  displayTime: number;
  displayRange?: { start: number; end: number } | null | undefined;
}): { range: { start: number; end: number }; placement: ReviewVisualPlacement } | null {
  if (args.styles.length >= MAX_QUICK_EDIT_SOURCE_STYLES) return null;
  if (!Number.isFinite(args.displayTime) || args.display.duration <= 0) return null;
  const occupied = sourceStyleOccupiedDisplaySpans(args.styles, args.display);
  const range = reviewInsertionRange({
    time: args.displayTime,
    duration: args.display.duration,
    seconds: SOURCE_STYLE_DEFAULT_DURATION,
    range: args.displayRange,
    occupied,
    minimum: SOURCE_STYLE_MIN_DURATION,
  });
  if (!range) return null;
  const placement = anchorReviewVisualDisplay({ start: range.start, end: range.end }, args.display);
  if (!placement.visualAnchor?.length) return null;
  if (quickEditSourceStyleConflicts(args.styles, { visualAnchor: placement.visualAnchor }))
    return null;
  return { range: { start: range.start, end: range.end }, placement };
}

/** Explains why Style placement at the current playhead or range is unavailable. */
function reviewSourceStylePlacementIssue(args: {
  styles: readonly QuickEditSourceStyle[];
  display: ReviewDisplayMap;
  displayTime: number | null;
  displayRange?: { start: number; end: number } | null | undefined;
}): SourceStylePlacementIssue | null {
  if (args.styles.length >= MAX_QUICK_EDIT_SOURCE_STYLES) return 'limit';
  const displayTime = args.displayTime;
  if (displayTime === null || !Number.isFinite(displayTime) || args.display.duration <= 0)
    return 'invalid-range';
  if (
    planSourceStyleInsertion({
      styles: args.styles,
      display: args.display,
      displayTime,
      displayRange: args.displayRange,
    })
  )
    return null;
  const occupied = sourceStyleOccupiedDisplaySpans(args.styles, args.display);
  const target = reviewInsertionTarget(displayTime, args.displayRange);
  if (target) {
    if (
      occupied.some(
        (item) =>
          item.start < target.end - SOURCE_STYLE_EDGE_EPSILON &&
          item.end > target.start + SOURCE_STYLE_EDGE_EPSILON
      )
    )
      return 'occupied';
    return 'invalid-range';
  }
  if (
    occupied.some(
      (item) =>
        item.start <= displayTime + SOURCE_STYLE_EDGE_EPSILON &&
        item.end > displayTime + SOURCE_STYLE_EDGE_EPSILON
    )
  )
    return 'occupied';
  return 'invalid-range';
}

function appendMergedVisualSpan(spans: VisualSpan[], next: Omit<VisualSpan, 'offset'>): void {
  const previous = spans.at(-1);
  if (
    previous &&
    previous.freezeId === next.freezeId &&
    previous.rate === next.rate &&
    next.start <= previous.end + SOURCE_STYLE_EDGE_EPSILON
  ) {
    previous.end = Math.max(previous.end, next.end);
    return;
  }
  const offset = previous ? previous.offset + (previous.end - previous.start) / previous.rate : 0;
  spans.push({ ...next, offset });
}

function peerFreezeSpansById(
  styles: readonly QuickEditSourceStyle[] | undefined,
  excludeId: string
): Map<string, { start: number; end: number }[]> {
  const byFreeze = new Map<string, { start: number; end: number }[]>();
  if (!styles?.length) return byFreeze;
  for (const peer of styles) {
    if (peer.id === excludeId) continue;
    for (const span of peer.visualAnchor) {
      if (span.freezeId === undefined) continue;
      let list = byFreeze.get(span.freezeId);
      if (!list) {
        list = [];
        byFreeze.set(span.freezeId, list);
      }
      list.push({ start: span.start, end: span.end });
    }
  }
  return byFreeze;
}

function subtractOccupiedIntervals(
  rangeStart: number,
  rangeEnd: number,
  occupied: readonly { start: number; end: number }[]
): { start: number; end: number }[] {
  if (rangeEnd - rangeStart <= SOURCE_STYLE_EDGE_EPSILON) return [];
  const relevant = occupied
    .map((span) => ({
      start: Math.max(rangeStart, span.start),
      end: Math.min(rangeEnd, span.end),
    }))
    .filter((span) => span.end - span.start > SOURCE_STYLE_EDGE_EPSILON)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (!relevant.length) return [{ start: rangeStart, end: rangeEnd }];
  const gaps: { start: number; end: number }[] = [];
  let cursor = rangeStart;
  for (const span of relevant) {
    if (span.start - cursor > SOURCE_STYLE_EDGE_EPSILON) {
      gaps.push({ start: cursor, end: span.start });
    }
    if (span.end > cursor) cursor = span.end;
  }
  if (rangeEnd - cursor > SOURCE_STYLE_EDGE_EPSILON) {
    gaps.push({ start: cursor, end: rangeEnd });
  }
  return gaps;
}

/**
 * Shared display-to-anchor placement builder for preview and commit.
 * Edge resizes preserve unchanged authored spans and holes, anchoring only newly contacted display coverage
 * and materializing retained offsets only in inherited freezes whose boundary or continuity is changed by the edge;
 * whole-interval moves re-anchor the target interval as before.
 */
function buildSourceStyleDisplayPlacement(args: {
  style: QuickEditSourceStyle;
  styles?: readonly QuickEditSourceStyle[];
  display: ReviewDisplayMap;
  edge: SourceStyleDisplayEditEdge;
  currentRange: { start: number; end: number } | null;
  targetRange: { start: number; end: number };
}): { start: number; end: number; placement: ReviewVisualPlacement } | null {
  const { style, styles, display, edge, currentRange, targetRange } = args;
  const clampedStart = Math.max(0, Math.min(display.duration, targetRange.start));
  const clampedEnd = Math.max(0, Math.min(display.duration, targetRange.end));
  if (clampedEnd - clampedStart + 1e-9 < SOURCE_STYLE_MIN_DURATION) return null;

  if (edge === 'move' || !currentRange) {
    const placement = anchorReviewVisualDisplay({ start: clampedStart, end: clampedEnd }, display);
    if (!placement.visualAnchor?.length) return null;
    return { start: clampedStart, end: clampedEnd, placement };
  }

  const unchangedStart = Math.max(clampedStart, currentRange.start);
  const unchangedEnd = Math.min(clampedEnd, currentRange.end);
  const addedRange =
    edge === 'start' && clampedStart < currentRange.start - SOURCE_STYLE_EDGE_EPSILON
      ? { start: clampedStart, end: Math.min(clampedEnd, currentRange.start) }
      : edge === 'end' && clampedEnd > currentRange.end + SOURCE_STYLE_EDGE_EPSILON
        ? { start: Math.max(clampedStart, currentRange.end), end: clampedEnd }
        : null;

  const sourceIntervalsByPart = new Map<number, { start: number; end: number }[]>();
  const survivingSourceSpans: VisualSpan[] = [];
  for (let index = 0; index < display.parts.length; index += 1) {
    const part = display.parts[index]!;
    if (part.segment.kind === 'freeze') continue;
    const partFrom = Math.max(part.start, clampedStart);
    const partTo = Math.min(part.end, clampedEnd);
    if (partTo - partFrom <= SOURCE_STYLE_EDGE_EPSILON) continue;
    const base = part.segment.sourceStart;
    const axisIntervals: { start: number; end: number }[] = [];

    const keepFrom = Math.max(partFrom, unchangedStart);
    const keepTo = Math.min(partTo, unchangedEnd);
    if (keepTo - keepFrom > SOURCE_STYLE_EDGE_EPSILON) {
      const axisFrom = base + (keepFrom - part.start);
      const axisTo = base + (keepTo - part.start);
      for (const span of style.visualAnchor) {
        if (span.freezeId !== undefined) continue;
        const from = Math.max(axisFrom, span.start);
        const to = Math.min(axisTo, span.end);
        if (to - from > SOURCE_STYLE_EDGE_EPSILON) axisIntervals.push({ start: from, end: to });
      }
    }

    if (addedRange) {
      const addFrom = Math.max(partFrom, addedRange.start);
      const addTo = Math.min(partTo, addedRange.end);
      if (addTo - addFrom > SOURCE_STYLE_EDGE_EPSILON) {
        axisIntervals.push({
          start: base + (addFrom - part.start),
          end: base + (addTo - part.start),
        });
      }
    }

    if (axisIntervals.length) {
      axisIntervals.sort((a, b) => a.start - b.start || a.end - b.end);
      sourceIntervalsByPart.set(index, axisIntervals);
      for (const interval of axisIntervals) {
        survivingSourceSpans.push({
          start: interval.start,
          end: interval.end,
          offset: 0,
          rate: part.segment.rate,
        });
      }
    }
  }

  const willInheritFreeze = (freezeId: string, sourceTime: number) =>
    quickEditSourceStyleInheritsFreeze(
      { visualAnchor: survivingSourceSpans },
      freezeId,
      sourceTime
    );

  const peerFreezes = peerFreezeSpansById(styles, style.id);
  const visualAnchor: VisualSpan[] = [];
  for (let index = 0; index < display.parts.length; index += 1) {
    const part = display.parts[index]!;
    const { segment } = part;
    if (segment.kind !== 'freeze') {
      const axisIntervals = sourceIntervalsByPart.get(index);
      if (!axisIntervals?.length) continue;
      for (const interval of axisIntervals) {
        appendMergedVisualSpan(visualAnchor, {
          start: interval.start,
          end: interval.end,
          rate: segment.rate,
        });
      }
      continue;
    }

    const partFrom = Math.max(part.start, clampedStart);
    const partTo = Math.min(part.end, clampedEnd);
    if (partTo - partFrom <= SOURCE_STYLE_EDGE_EPSILON) continue;
    const axisIntervals: { start: number; end: number }[] = [];

    const keepFrom = Math.max(partFrom, unchangedStart);
    const keepTo = Math.min(partTo, unchangedEnd);
    if (keepTo - keepFrom > SOURCE_STYLE_EDGE_EPSILON) {
      const axisFrom = keepFrom - part.start;
      const axisTo = keepTo - part.start;
      for (const span of style.visualAnchor) {
        if (span.freezeId !== segment.freezeId) continue;
        const from = Math.max(axisFrom, span.start);
        const to = Math.min(axisTo, span.end);
        if (to - from > SOURCE_STYLE_EDGE_EPSILON) axisIntervals.push({ start: from, end: to });
      }

      if (
        segment.freezeId &&
        quickEditSourceStyleInheritsFreeze(style, segment.freezeId, segment.sourceStart)
      ) {
        const partialFreeze =
          keepFrom > part.start + SOURCE_STYLE_EDGE_EPSILON ||
          keepTo < part.end - SOURCE_STYLE_EDGE_EPSILON;
        if (partialFreeze || !willInheritFreeze(segment.freezeId, segment.sourceStart)) {
          const retained = subtractOccupiedIntervals(
            axisFrom,
            axisTo,
            peerFreezes.get(segment.freezeId) ?? []
          );
          axisIntervals.push(...retained);
        }
      }
    }

    if (addedRange) {
      const addFrom = Math.max(partFrom, addedRange.start);
      const addTo = Math.min(partTo, addedRange.end);
      if (addTo - addFrom > SOURCE_STYLE_EDGE_EPSILON) {
        axisIntervals.push({
          start: addFrom - part.start,
          end: addTo - part.start,
        });
      }
    }

    axisIntervals.sort((a, b) => a.start - b.start || a.end - b.end);
    for (const interval of axisIntervals) {
      appendMergedVisualSpan(visualAnchor, {
        start: interval.start,
        end: interval.end,
        rate: 1,
        ...(segment.freezeId
          ? { freezeId: segment.freezeId, sourceTime: segment.sourceStart }
          : {}),
      });
    }
  }

  if (!visualAnchor.length) return null;

  const totalOffset = reviewVisualAnchorDuration(visualAnchor);
  if (totalOffset <= SOURCE_STYLE_EDGE_EPSILON) return null;
  const actualRange = sourceStyleDisplayRange(
    { start: 0, end: totalOffset, visualAnchor },
    display
  );
  if (!actualRange || actualRange.end - actualRange.start + 1e-9 < SOURCE_STYLE_MIN_DURATION)
    return null;
  const resultStart = display.displayToResult(actualRange.start);
  return {
    start: actualRange.start,
    end: actualRange.end,
    placement: {
      start: resultStart,
      end: resultStart + totalOffset,
      visualAnchor,
    },
  };
}

/**
 * Validates and clamps a move or edge-resize draft for one source style, allowing
 * moves to land in a valid destination across peers without resizing inadvertently.
 */
export function planSourceStyleDisplayEdit(args: {
  style: QuickEditSourceStyle;
  styles: readonly QuickEditSourceStyle[];
  display: ReviewDisplayMap;
  edge: SourceStyleDisplayEditEdge;
  currentRange: { start: number; end: number };
  requestedRange: { start: number; end: number };
}): { start: number; end: number; placement: ReviewVisualPlacement } | null {
  const { style, styles, display, edge, currentRange, requestedRange } = args;
  const duration = display.duration;
  if (duration <= 0) return null;
  const peers = styles.filter((item) => item.id !== style.id);
  const peerSpans = sourceStyleOccupiedDisplaySpans(peers, display);

  const tryRange = (start: number, end: number) => {
    const built = buildSourceStyleDisplayPlacement({
      style,
      styles,
      display,
      edge,
      currentRange,
      targetRange: { start, end },
    });
    if (!built?.placement.visualAnchor?.length) return null;
    if (
      quickEditSourceStyleConflicts(styles, {
        id: style.id,
        visualAnchor: built.placement.visualAnchor,
      })
    )
      return null;
    return built;
  };

  if (edge === 'start') {
    let minStart = 0;
    for (const span of peerSpans) {
      if (
        span.start < currentRange.end - SOURCE_STYLE_EDGE_EPSILON &&
        span.end <= currentRange.start + SOURCE_STYLE_EDGE_EPSILON
      ) {
        minStart = Math.max(minStart, span.end);
      }
    }
    const maxStart = currentRange.end - SOURCE_STYLE_MIN_DURATION;
    if (maxStart + 1e-9 < minStart) return null;
    const start = Math.max(minStart, Math.min(maxStart, requestedRange.start));
    return tryRange(start, currentRange.end);
  }

  if (edge === 'end') {
    let maxEnd = duration;
    for (const span of peerSpans) {
      if (
        span.end > currentRange.start + SOURCE_STYLE_EDGE_EPSILON &&
        span.start >= currentRange.end - SOURCE_STYLE_EDGE_EPSILON
      ) {
        maxEnd = Math.min(maxEnd, span.start);
      }
    }
    const minEnd = currentRange.start + SOURCE_STYLE_MIN_DURATION;
    if (maxEnd + 1e-9 < minEnd) return null;
    const end = Math.min(maxEnd, Math.max(minEnd, requestedRange.end));
    return tryRange(currentRange.start, end);
  }

  // Whole-interval move: preserve exact display width; prefer a valid final destination before path-barrier clamping.
  const length = currentRange.end - currentRange.start;
  if (length <= SOURCE_STYLE_EDGE_EPSILON || length > duration + 1e-9) return null;
  const requestedStart = Math.max(0, Math.min(duration - length, requestedRange.start));
  const requestedEnd = requestedStart + length;
  const direct = tryRange(requestedStart, requestedEnd);
  if (direct) return direct;

  let start = requestedStart;
  let end = requestedEnd;
  if (start > currentRange.start) {
    let barrier = Infinity;
    for (const span of peerSpans) {
      if (span.start >= currentRange.end - SOURCE_STYLE_EDGE_EPSILON && span.start < end) {
        barrier = Math.min(barrier, span.start);
      }
    }
    if (Number.isFinite(barrier)) {
      if (barrier - length < -1e-9) return null;
      end = barrier;
      start = Math.max(0, barrier - length);
    }
  } else if (start < currentRange.start) {
    let barrier = -Infinity;
    for (const span of peerSpans) {
      if (span.end <= currentRange.start + SOURCE_STYLE_EDGE_EPSILON && span.end > start) {
        barrier = Math.max(barrier, span.end);
      }
    }
    if (Number.isFinite(barrier)) {
      if (barrier + length > duration + 1e-9) return null;
      start = barrier;
      end = Math.min(duration, barrier + length);
    }
  }
  if (start === requestedStart && end === requestedEnd) return null;
  return tryRange(start, end);
}

/** Owns Source Style commands, conflict admission, and inspector-facing mutation callbacks. */
export function useReviewSourceStyles(args: {
  commands: ReviewCommandPort;
  session: Session;
  advanced: QuickEditAdvancedState;
  advancedState: Omit<ReturnType<typeof useReviewAdvanced>, 'setSourceStyles'> & {
    setSourceStyles(
      ...args: Parameters<ReturnType<typeof useReviewAdvanced>['setSourceStyles']>
    ): void | Promise<boolean>;
  };
  sourceDuration: number;
  edits: readonly ReviewEdit[];
  time: number;
  resultTime?: number | null | undefined;
  insertionRange?: ReviewPlaybackRange | { start: number; end: number } | null | undefined;
  selection: ReviewSelection;
  select(
    next: SetStateAction<ReviewSelection>,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void | boolean;
  backgroundImport: ReturnType<typeof useReviewBackgroundImport>;
  canEdit(): boolean;
}) {
  const items = args.advanced.sourceStyles ?? EMPTY_SOURCE_STYLES;
  const selectedId = args.selection.kind === 'source-style' ? args.selection.id : null;
  const selected = useMemo(
    () => (selectedId ? (items.find((item) => item.id === selectedId) ?? null) : null),
    [items, selectedId]
  );
  const display = useMemo(
    () => createReviewDisplayMap(args.sourceDuration, args.edits),
    [args.sourceDuration, args.edits]
  );
  const displayTime = displayTimeFromPlayhead(args.time, args.resultTime, display);
  const displayRange = displayRangeFromSelection(args.insertionRange, display);
  const issue = reviewSourceStylePlacementIssue({
    styles: items,
    display,
    displayTime,
    displayRange,
  });
  const canAdd = args.advanced.ui.mode === 'advanced' && args.canEdit() && issue === null;
  const addHint = issue ? translate(`gallery.videoReview.placement_${issue}`) : undefined;

  const [backgroundGesture, setBackgroundGesture] = useState<{
    session: Session;
    styleId: string;
    base: QuickEditBackgroundSettings;
    value: QuickEditBackgroundSettings;
  } | null>(null);

  const activePreview =
    backgroundGesture &&
    backgroundGesture.session === args.session &&
    selected &&
    backgroundGesture.styleId === selected.id &&
    !isQuickEditSourceStyleFamilyInherited(selected, 'background') &&
    selected.background !== undefined &&
    backgroundGesture.base === selected.background
      ? { styleId: backgroundGesture.styleId, value: backgroundGesture.value }
      : null;

  const add = () => {
    if (!args.canEdit()) return false;
    const context = args.commands.capture();
    if (!context) return false;
    let added = false;
    args.commands.admit(context, (accepted) => {
      if (accepted.advanced.ui.mode !== 'advanced' || !args.canEdit()) return;
      const currentContent = args.advancedState.readCurrentContent();
      const currentStyles = currentContent.sourceStyles ?? [];
      const currentEdits = args.session.getSnapshot().document.edits;
      const acceptedDisplay = createReviewDisplayMap(accepted.scope.sourceDuration, currentEdits);
      const acceptedTime = displayTimeFromPlayhead(
        reviewCommandSourceTime(accepted),
        accepted.position.resultTime,
        acceptedDisplay
      );
      if (acceptedTime === null) return;
      const acceptedSelection =
        accepted.playbackRange ??
        (accepted.selection.kind === 'none' && accepted.timelineSelection.kind === 'range'
          ? accepted.timelineSelection
          : null);
      const acceptedRange = displayRangeFromSelection(acceptedSelection, acceptedDisplay);
      const planned = planSourceStyleInsertion({
        styles: currentStyles,
        display: acceptedDisplay,
        displayTime: acceptedTime,
        displayRange: acceptedRange,
      });
      if (!planned) return;
      const created = createQuickEditSourceStyle({
        id: crypto.randomUUID(),
        placement: planned.placement,
        inherit: {
          background: true,
          windowHeader: true,
          sourceFilters: true,
        },
      });
      if (!created) return;
      const admitted = admitQuickEditSourceStyle(currentStyles, created);
      if (!admitted) return;
      void args.advancedState.setSourceStyles(() => admitted, true);
      args.select({ kind: 'source-style', id: created.id }, accepted, { kind: 'preserve' });
      added = true;
    });
    return added;
  };

  const selectStyle = (
    id: string,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    if (context) {
      if (intent) args.select({ kind: 'source-style', id }, context, intent);
      else args.select({ kind: 'source-style', id }, context);
      return;
    }
    const captured = args.commands.capture();
    if (captured) {
      args.commands.admit(captured, (accepted) => {
        if (intent) args.select({ kind: 'source-style', id }, accepted, intent);
        else args.select({ kind: 'source-style', id }, accepted);
      });
    }
  };

  const editableStyle = (id: string) => {
    if (!args.canEdit()) return null;
    const currentContent = args.advancedState.readCurrentContent();
    const currentStyles = currentContent.sourceStyles ?? [];
    const existing = currentStyles.find((style) => style.id === id);
    return existing ? { currentContent, currentStyles, existing } : null;
  };

  const moveOrResize = (
    id: string,
    nextDisplayRange: { start: number; end: number },
    edge?: SourceStyleDisplayEditEdge
  ): boolean | Promise<boolean> => {
    const input = editableStyle(id);
    if (!input) return false;
    const { currentStyles, existing } = input;
    const currentEdits = args.session.getSnapshot().document.edits;
    const acceptedDisplay = createReviewDisplayMap(args.sourceDuration, currentEdits);
    if (
      !Number.isFinite(nextDisplayRange.start) ||
      !Number.isFinite(nextDisplayRange.end) ||
      nextDisplayRange.start < -SOURCE_STYLE_EDGE_EPSILON ||
      nextDisplayRange.end > acceptedDisplay.duration + SOURCE_STYLE_EDGE_EPSILON ||
      nextDisplayRange.end - nextDisplayRange.start + 1e-9 < SOURCE_STYLE_MIN_DURATION
    )
      return false;
    const currentRange = sourceStyleDisplayRange(existing, acceptedDisplay);
    const effectiveEdge: SourceStyleDisplayEditEdge =
      edge ??
      (currentRange &&
      Math.abs(nextDisplayRange.start - currentRange.start) <= SOURCE_STYLE_EDGE_EPSILON &&
      Math.abs(nextDisplayRange.end - currentRange.end) > SOURCE_STYLE_EDGE_EPSILON
        ? 'end'
        : currentRange &&
            Math.abs(nextDisplayRange.end - currentRange.end) <= SOURCE_STYLE_EDGE_EPSILON &&
            Math.abs(nextDisplayRange.start - currentRange.start) > SOURCE_STYLE_EDGE_EPSILON
          ? 'start'
          : 'move');
    const built = buildSourceStyleDisplayPlacement({
      style: existing,
      styles: currentStyles,
      display: acceptedDisplay,
      edge: effectiveEdge,
      currentRange,
      targetRange: {
        start: Math.max(0, nextDisplayRange.start),
        end: Math.min(acceptedDisplay.duration, nextDisplayRange.end),
      },
    });
    if (!built) return false;
    const updated = createQuickEditSourceStyle({
      id: existing.id,
      placement: built.placement,
      appearance: existing,
    });
    if (!updated) return false;
    const admitted = admitQuickEditSourceStyle(currentStyles, updated);
    if (!admitted) return false;
    // A buffered edit is synchronous. A sequence edit owns the pending
    // geometry until its document is accepted or the operation is refused.
    return args.advancedState.setSourceStyles(() => admitted, true) ?? true;
  };

  const remove = (id: string): boolean => {
    if (!args.canEdit()) return false;
    const currentStyles = args.advancedState.readCurrentContent().sourceStyles ?? [];
    if (!currentStyles.some((style) => style.id === id)) return false;
    void args.advancedState.setSourceStyles(
      (styles) => styles.filter((style) => style.id !== id),
      true
    );
    if (selectedId === id) args.select({ kind: 'none' });
    return true;
  };

  const setFamilyInherited = (
    id: string,
    family: QuickEditSourceStyleFamily,
    inherit: boolean,
    base?: import('../../features/video/review/advanced/types').QuickEditSourceAppearance
  ): boolean => {
    const input = editableStyle(id);
    if (!input) return false;
    const { currentStyles, existing } = input;
    const currentContent = base ?? input.currentContent;
    if (inherit && family === 'background') setBackgroundGesture(null);
    if (isQuickEditSourceStyleFamilyInherited(existing, family) === inherit) return false;

    const nextInheritObj: QuickEditSourceStyleInherit = { ...existing.inherit };
    if (inherit) {
      nextInheritObj[family] = true;
    } else {
      delete nextInheritObj[family];
    }
    const nextInherit = Object.keys(nextInheritObj).length ? nextInheritObj : undefined;

    const {
      inherit: _previousInherit,
      background: existingBackground,
      windowHeader: existingWindowHeader,
      sourceFilters: existingSourceFilters,
      ...rest
    } = existing;

    const nextBackground =
      family === 'background'
        ? inherit
          ? undefined
          : structuredClone(currentContent.background)
        : existingBackground;
    const nextWindowHeader =
      family === 'windowHeader'
        ? inherit
          ? undefined
          : currentContent.windowHeader !== undefined
            ? structuredClone(currentContent.windowHeader)
            : undefined
        : existingWindowHeader;
    const nextSourceFilters =
      family === 'sourceFilters'
        ? inherit
          ? undefined
          : currentContent.sourceFilters !== undefined
            ? structuredClone(currentContent.sourceFilters)
            : undefined
        : existingSourceFilters;

    const candidate: QuickEditSourceStyle = {
      ...rest,
      ...(nextInherit ? { inherit: nextInherit } : {}),
      ...(nextBackground !== undefined ? { background: nextBackground } : {}),
      ...(nextWindowHeader !== undefined ? { windowHeader: nextWindowHeader } : {}),
      ...(nextSourceFilters !== undefined ? { sourceFilters: nextSourceFilters } : {}),
    };
    const admitted = admitQuickEditSourceStyle(currentStyles, candidate);
    if (!admitted) return false;
    void args.advancedState.setSourceStyles(() => admitted, true);
    return true;
  };

  const updateTransition = (
    id: string,
    edge: QuickEditSourceStyleTransitionEdge,
    value: QuickEditSourceStyleTransition | null
  ): boolean => {
    if (!args.canEdit()) return false;
    if (edge !== 'enter' && edge !== 'exit') return false;
    const parsed = value === null ? undefined : parseQuickEditSourceStyleTransition(value);
    if (parsed === null) return false;
    const currentStyles = args.advancedState.readCurrentContent().sourceStyles ?? [];
    const existing = currentStyles.find((style) => style.id === id);
    if (!existing) return false;
    let candidate: QuickEditSourceStyle;
    if (edge === 'enter') {
      const { enter: _previous, ...rest } = existing;
      candidate = parsed !== undefined ? { ...rest, enter: structuredClone(parsed) } : rest;
    } else {
      const { exit: _previous, ...rest } = existing;
      candidate = parsed !== undefined ? { ...rest, exit: structuredClone(parsed) } : rest;
    }
    const admitted = admitQuickEditSourceStyle(currentStyles, candidate);
    if (!admitted) return false;
    void args.advancedState.setSourceStyles(() => admitted, true);
    return true;
  };

  const updateBackground = (id: string, patch: QuickEditBackgroundPatch) => {
    if (!args.canEdit()) return;
    setBackgroundGesture(null);
    const target = (args.advancedState.readCurrentContent().sourceStyles ?? []).find(
      (style) => style.id === id
    );
    if (
      !target ||
      isQuickEditSourceStyleFamilyInherited(target, 'background') ||
      !target.background
    )
      return;
    void args.advancedState.setSourceStyles((styles) =>
      styles.map((style) =>
        style.id === id &&
        !isQuickEditSourceStyleFamilyInherited(style, 'background') &&
        style.background
          ? { ...style, background: updateQuickEditBackground(style.background, patch) }
          : style
      )
    );
  };

  const previewBackground = (id: string, patch: QuickEditBackgroundPatch | null) => {
    if (!patch) {
      setBackgroundGesture(null);
      return;
    }
    if (!args.canEdit()) return;
    const target = (args.advancedState.readCurrentContent().sourceStyles ?? []).find(
      (style) => style.id === id
    );
    if (
      !target ||
      isQuickEditSourceStyleFamilyInherited(target, 'background') ||
      !target.background
    ) {
      setBackgroundGesture(null);
      return;
    }
    setBackgroundGesture({
      session: args.session,
      styleId: id,
      base: target.background,
      value: updateQuickEditBackground(target.background, patch),
    });
  };

  const updateWindowHeader = (id: string, windowHeader: QuickEditWindowHeader | undefined) => {
    if (!args.canEdit()) return;
    const target = (args.advancedState.readCurrentContent().sourceStyles ?? []).find(
      (style) => style.id === id
    );
    if (!target || isQuickEditSourceStyleFamilyInherited(target, 'windowHeader')) return;
    void args.advancedState.setSourceStyles((styles) =>
      styles.map((style) => {
        if (style.id !== id || isQuickEditSourceStyleFamilyInherited(style, 'windowHeader'))
          return style;
        const { windowHeader: _previous, ...rest } = style;
        return windowHeader ? { ...rest, windowHeader } : rest;
      })
    );
  };

  const updateSourceFilters = (id: string, value: QuickEditAdvancedState['sourceFilters']) => {
    if (!args.canEdit()) return;
    const target = (args.advancedState.readCurrentContent().sourceStyles ?? []).find(
      (style) => style.id === id
    );
    if (!target || isQuickEditSourceStyleFamilyInherited(target, 'sourceFilters')) return;
    const sourceFilters = value === undefined ? undefined : parseSourceImageFilterStack(value);
    if (sourceFilters === null) return;
    void args.advancedState.setSourceStyles((styles) =>
      styles.map((style) => {
        if (style.id !== id || isQuickEditSourceStyleFamilyInherited(style, 'sourceFilters'))
          return style;
        const { sourceFilters: _previous, ...rest } = style;
        return sourceFilters ? { ...rest, sourceFilters } : rest;
      })
    );
  };

  const importBackgroundImage = (
    id: string,
    file: BackgroundImageSource,
    originMediaId?: string
  ) => {
    if (!args.canEdit()) return Promise.resolve();
    const target = (args.advancedState.readCurrentContent().sourceStyles ?? []).find(
      (style) => style.id === id
    );
    if (
      !target ||
      isQuickEditSourceStyleFamilyInherited(target, 'background') ||
      !target.background
    )
      return Promise.resolve();
    return args.backgroundImport.importImage(file, originMediaId, { kind: 'source-style', id });
  };

  return {
    items,
    selected,
    selectedId,
    canAdd,
    addHint,
    add,
    select: selectStyle,
    moveOrResize,
    remove,
    setFamilyInherited,
    updateTransition,
    updateBackground,
    backgroundPreview: activePreview,
    previewBackground,
    updateWindowHeader,
    updateSourceFilters,
    importBackgroundImage,
    backgroundImportPending: args.backgroundImport.pending,
    backgroundImportFailed: args.backgroundImport.failed,
  };
}

export type ReviewSourceStyleEditor = ReturnType<typeof useReviewSourceStyles>;
