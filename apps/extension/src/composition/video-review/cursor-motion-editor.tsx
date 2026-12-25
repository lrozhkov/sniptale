import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { useVideoItems, videoItemOwner } from './sequence-rows';
import {
  anchorReviewVisual,
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
} from '../../features/video/review/visual-anchor';
import { reviewTimelineHint } from './timeline-hints';
import { reviewInsertionRange } from './range-placement';
import {
  reviewCommandInsertion,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewCursorMotions } from '../../features/video/review/timeline-placement';
import { createTrackProjection } from './track-projection';
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';
import {
  ChevronRight,
  Clock3,
  MousePointer2,
  Palette,
  Trash2,
  Copy,
  CirclePlus,
  CornerDownRight,
  Waypoints,
  Eye,
  EyeOff,
} from 'lucide-react';
import { appleCursorDataUrl } from '../../features/video/project/cursor-motion/paint';
import { translate, formatNumber, useAppLocale } from '../../platform/i18n';
import {
  cursorMotionSegment,
  evaluateCursorMotion,
  type CursorMotionPointEasing,
} from '../../features/video/project/cursor-motion';
import { ReviewIntervalMap } from './interval-timing';
import type {
  QuickEditAdvancedState,
  QuickEditCursorMotion,
  QuickEditCursorMotionInherit,
} from '../../features/video/review/advanced/types';
import {
  isQuickEditCursorMotionAppearanceInherited,
  isQuickEditCursorMotionPathInherited,
  resolveEffectiveQuickEditCursorAppearance,
  type ReviewCursorHistoryCapability,
} from '../../features/video/review/advanced/cursor-appearance';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import {
  ReviewButton,
  ReviewDetails,
  ReviewInterval,
  reviewTextButtonClassName,
  reviewIconButtonClassName,
  reviewDeleteButtonClassName,
  reviewTimelineResizeHandleClassName,
  reviewTrackStatusButtonClassName,
  reviewTimeLabel,
} from './controls';
import { CursorStyleFields } from '../../ui/cursor-style-fields';
import { bubblePointHistory } from './keyboard-context';
import { ReviewInspectorDetailDrawer } from './preset-drawer';
import {
  ReviewTrackRow,
  ReviewTrackCuts,
  ReviewTrackVisibilityButton,
  reviewTrackMetrics,
} from './track-row';
import type { ReviewTrackProjection } from './track-projection';
import { ReviewInspectorSections, reviewInspectorActions } from './inspector-sections';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { DraftNumericRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
  type ReviewMagnetHighlight,
} from './timeline-magnets';
import { useReviewGestureGuide, useReviewResizeBoundary } from './timeline-resize-guide';
import {
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  reviewTimelineLaneTime,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import {
  ReviewKeyframeMarkers,
  resolveCursorMotionPhaseAtResultTime,
  resolveCursorMotionPointName,
  resolveCursorMotionPointPresentedTime,
} from './keyframe-markers';
import {
  CursorCurveSchematic,
  CursorPointSchematic,
  projectCursorSchematicPoint,
} from './cursor-path-editor';
import { MIN_FOCUS_KEY_GAP } from '../../features/video/review/advanced/focus-keyframes';

const EMPTY_CURSOR_MOTIONS: QuickEditCursorMotion[] = [];
const NO_RECORDED_CURSOR_HISTORY: ReviewCursorHistoryCapability = {
  status: 'none',
  hasRecordedTrack: false,
  embeddedFallback: false,
  canRenderRecordedOverlay: false,
};

function updateCursorMotionInherit(
  motion: QuickEditCursorMotion,
  key: keyof QuickEditCursorMotionInherit,
  inherit: boolean
): QuickEditCursorMotion {
  const nextInherit: QuickEditCursorMotionInherit = { ...motion.inherit };
  if (inherit) nextInherit[key] = true;
  else delete nextInherit[key];
  const { inherit: _previous, ...rest } = motion;
  return Object.keys(nextInherit).length > 0 ? { ...rest, inherit: nextInherit } : rest;
}

function editableCursorMotions(
  motions: readonly QuickEditCursorMotion[] | undefined,
  segments: ReturnType<typeof buildReviewTimeMap>
) {
  return (
    motions?.flatMap<QuickEditCursorMotion>((motion) =>
      motion.visualAnchor ? [motion] : (projectReviewCursorMotions([motion], segments) ?? [])
    ) ?? EMPTY_CURSOR_MOTIONS
  );
}

function isCursorMotionBoundaryPoint(
  points: readonly QuickEditCursorMotion['points'][number][],
  index: number
): boolean {
  const point = points[index];
  return !point || index <= 0 || index >= points.length - 1 || point.at <= 0 || point.at >= 1;
}

function hasCursorMotionInteriorPoints(motion: QuickEditCursorMotion): boolean {
  return motion.points.some((_, index) => !isCursorMotionBoundaryPoint(motion.points, index));
}

function moveCursorMotionPoint(
  motion: QuickEditCursorMotion,
  targetPointId: string,
  nextAt: number
): { motion: QuickEditCursorMotion; at: number } | null {
  if (isQuickEditCursorMotionPathInherited(motion) || !Number.isFinite(nextAt)) return null;
  const index = motion.points.findIndex((p) => p.id === targetPointId);
  if (index < 0 || isCursorMotionBoundaryPoint(motion.points, index)) return null;
  const minAt = motion.points[index - 1]!.at + MIN_FOCUS_KEY_GAP;
  const maxAt = motion.points[index + 1]!.at - MIN_FOCUS_KEY_GAP;
  if (minAt > maxAt) return null;
  const clamped = Math.max(minAt, Math.min(maxAt, nextAt));
  const current = motion.points[index]!;
  if (Math.abs(clamped - current.at) <= 1e-9) return { motion, at: current.at };
  return {
    at: clamped,
    motion: {
      ...motion,
      points: motion.points.map((p) => (p.id === targetPointId ? { ...p, at: clamped } : p)),
    },
  };
}

function admitCurrentCursorMotions(
  commands: ReviewCommandPort,
  run: (context: ReviewCommandContext) => void
) {
  const context = commands.capture();
  if (!context) return;
  commands.admit(context, (accepted) => {
    const unchanged = commands.isCurrent(
      accepted,
      'temporal',
      (current) =>
        JSON.stringify(current.advanced.cursorMotions) ===
        JSON.stringify(accepted.advanced.cursorMotions)
    );
    if (unchanged) run(accepted);
  });
}

/** Shared live deletion owner for inspector and keyboard removal of interior Cursor Motion points. */
export function deleteReviewCursorMotionPoint(args: {
  commands: ReviewCommandPort;
  motionId: string;
  pointId: string;
  onChange(motions: QuickEditCursorMotion[]): void;
  select(
    selection: ReviewSelection,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  canStart?(): boolean;
}): void {
  if (args.canStart && !args.canStart()) return;
  admitCurrentCursorMotions(args.commands, (accepted) => {
    const currentMotions = accepted.advanced.cursorMotions ?? [];
    const target = currentMotions.find((motion) => motion.id === args.motionId);
    if (!target || isQuickEditCursorMotionPathInherited(target)) return;
    const index = target.points.findIndex((point) => point.id === args.pointId);
    if (index < 0 || isCursorMotionBoundaryPoint(target.points, index)) return;
    const remaining = target.points.filter((point) => point.id !== args.pointId);
    const nextPoints =
      remaining.length === 2
        ? remaining.map(({ easing: _keyEasing, ...point }) => point)
        : remaining;
    args.onChange(
      currentMotions.map((motion) =>
        motion.id === target.id ? { ...motion, points: nextPoints } : motion
      )
    );
    args.select({ kind: 'cursor-motion', id: target.id }, accepted, { kind: 'preserve' });
  });
}

function cursorLane(
  motions: readonly QuickEditCursorMotion[],
  sequence: ReviewSequence | undefined,
  trackId = sequence?.tracks[0]?.id
) {
  if (!sequence || sequence.tracks.length < 2) return motions;
  return motions.filter((motion) => videoItemOwner(sequence, 'cursor', motion.id) === trackId);
}

export function useReviewCursorMotions(args: {
  sequence?: ReviewSequence | undefined;
  videoTrackId?: string | undefined;
  commands: ReviewCommandPort;
  advanced: QuickEditAdvancedState;
  time: number;
  insertionRange?: { start: number; end: number } | null;
  insertionPoint?(sourceTime: number): { x: number; y: number } | null;
  pause?(): void;
  blockedRanges?: readonly { start: number; end: number }[];
  duration: number;
  selection: ReviewSelection;
  onChange(motions: QuickEditCursorMotion[]): void;
  projection?: ReviewTrackProjection;
  segments?: readonly import('../../features/video/review/timeline').ReviewTimeSegment[];
  onEnabledChange(enabled: boolean): void;
  select(
    selection: ReviewSelection,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  seek(time: number, play?: boolean): void;
  canStart(): boolean;
  setMessage(message: string): void;
  historyCapability?: ReviewCursorHistoryCapability | undefined;
  onRetryHistory?: (() => void) | undefined;
}) {
  const historyCapability = args.historyCapability ?? NO_RECORDED_CURSOR_HISTORY;
  const trackAppearance = resolveEffectiveQuickEditCursorAppearance(
    args.advanced.cursorAppearance,
    historyCapability.canRenderRecordedOverlay
  );
  const motions = args.advanced.cursorMotions ?? EMPTY_CURSOR_MOTIONS;
  const { sequence, videoTrackId, segments } = args;
  const lane = useMemo(
    () => cursorLane(motions, sequence, videoTrackId),
    [motions, sequence, videoTrackId]
  );
  const visibleMotions = useMemo(
    () => projectReviewCursorMotions(lane, segments) ?? EMPTY_CURSOR_MOTIONS,
    [lane, segments]
  );
  const peers = (id: string) => {
    if (!sequence) return lane;
    const owner = videoItemOwner(sequence, 'cursor', id);
    return owner === videoTrackId ? lane : cursorLane(motions, sequence, owner);
  };
  const occupiedByPeers = (id: string) =>
    projectReviewCursorMotions(
      peers(id).filter((motion) => motion.id !== id),
      segments
    ) ?? [];
  // Overlapping project intervals on independent video tracks need explicit phase clocks.
  const placed = (motion: QuickEditCursorMotion, clock = segments) =>
    sequence && sequence.tracks.length > 1 && clock && !motion.phaseClock
      ? anchorReviewVisual(motion, clock)
      : motion;
  const selection = args.selection;
  const selected =
    selection.kind === 'cursor-motion' ? motions.find((m) => m.id === selection.id) : undefined;
  const selectedPathInherited = selected ? isQuickEditCursorMotionPathInherited(selected) : false;
  const selectedIsKeyed =
    selected && !selectedPathInherited ? hasCursorMotionInteriorPoints(selected) : false;
  const pointId =
    selectedIsKeyed && selection.kind === 'cursor-motion' ? selection.pointId : undefined;
  const selectRef = useRef(args.select);
  selectRef.current = args.select;
  useEffect(() => {
    if (
      selection.kind === 'cursor-motion' &&
      selection.pointId !== undefined &&
      selected &&
      selectedPathInherited
    ) {
      selectRef.current({ kind: 'cursor-motion', id: selected.id }, undefined, {
        kind: 'preserve',
      });
    }
  }, [selection, selected, selectedPathInherited]);
  const update = (id: string, patch: Partial<QuickEditCursorMotion>) =>
    args.onChange(motions.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const setBinding = (binding: 'timeline' | 'recording') => {
    if (!selected || !segments || !sequence || !args.canStart()) return;
    const slices = projectReviewCursorMotions([selected], segments);
    const first = slices?.[0];
    const last = slices?.at(-1);
    if (!first || !last) return;
    const { visualAnchor: _anchor, phaseClock: _phase, ...fields } = selected;
    const next = {
      ...fields,
      start: first.start,
      end: last.end,
      binding,
      timeDomain: 'result' as const,
    };
    const placement = binding === 'recording' ? anchorReviewVisual(next, segments) : placed(next);
    args.onChange(motions.map((item) => (item.id === selected.id ? placement : item)));
  };
  const setAppearanceInherited = (id: string, inherit: boolean) => {
    if (!args.canStart()) return;
    const target = motions.find((item) => item.id === id);
    if (!target || isQuickEditCursorMotionAppearanceInherited(target) === inherit) return;
    args.onChange(
      motions.map((item) =>
        item.id === id ? updateCursorMotionInherit(item, 'appearance', inherit) : item
      )
    );
  };
  const setPathInherited = (id: string, inherit: boolean) => {
    if (!args.canStart()) return;
    if (inherit && !historyCapability.canRenderRecordedOverlay) return;
    const target = motions.find((item) => item.id === id);
    if (!target || isQuickEditCursorMotionPathInherited(target) === inherit) return;
    args.onChange(
      motions.map((item) =>
        item.id === id ? updateCursorMotionInherit(item, 'path', inherit) : item
      )
    );
    if (
      inherit &&
      selection.kind === 'cursor-motion' &&
      selection.id === id &&
      selection.pointId !== undefined
    ) {
      args.select({ kind: 'cursor-motion', id }, undefined, { kind: 'preserve' });
    }
  };
  const choose = (id: string, intent?: ReviewSelectionSeekIntent) => {
    const m = motions.find((m) => m.id === id);
    if (!m) return;
    args.select({ kind: 'cursor-motion', id }, undefined, intent);
  };
  const selectPoint = (motionId: string, targetPointId: string) => {
    const m = motions.find((item) => item.id === motionId);
    if (
      !m ||
      isQuickEditCursorMotionPathInherited(m) ||
      !hasCursorMotionInteriorPoints(m) ||
      !m.points.some((point) => point.id === targetPointId)
    )
      return;
    args.select({ kind: 'cursor-motion', id: motionId, pointId: targetPointId });
  };
  const admitCurrentMotions = (run: (context: ReviewCommandContext) => void) =>
    admitCurrentCursorMotions(args.commands, run);
  const add = () => {
    if (!args.canStart()) return;
    admitCurrentMotions((accepted) => {
      const insertion = reviewCommandInsertion(accepted, 'result');
      if (!insertion) return;
      const segments = buildReviewTimeMap(accepted.scope.sourceDuration, accepted.document.edits);
      const currentMotions = editableCursorMotions(accepted.advanced.cursorMotions, segments);
      if (currentMotions.length >= 512) return;
      const range = reviewInsertionRange({
        ...insertion,
        seconds: 3,
        occupied: [
          ...(projectReviewCursorMotions(
            cursorLane(currentMotions, accepted.document.sequence, videoTrackId),
            segments
          ) ?? []),
          ...(args.blockedRanges ?? []),
        ],
        minimum: 0.1,
      });
      if (!range) {
        args.setMessage(translate('gallery.videoReview.cursorMotionNoSpace'));
        return;
      }
      const { start, end } = range;
      const projection = createTrackProjection(
        accepted.scope.sourceDuration,
        accepted.document.edits
      );
      const point = args.insertionPoint?.(projection.source(start)) ?? { x: 0.5, y: 0.5 };
      const initialStyle = resolveEffectiveQuickEditCursorAppearance(
        accepted.advanced.cursorAppearance,
        historyCapability.canRenderRecordedOverlay
      );
      const id = crypto.randomUUID();
      const first = crypto.randomUUID();
      const m: QuickEditCursorMotion = {
        id,
        start,
        end,
        timeDomain: 'result',
        enabled: true,
        inherit: { appearance: true },
        shape: initialStyle.shape,
        size: initialStyle.size,
        color: initialStyle.color,
        outline: initialStyle.outline,
        shadow: initialStyle.shadow,
        easing: 'smooth',
        points: [
          { id: first, at: 0, x: point.x, y: point.y },
          {
            id: crypto.randomUUID(),
            at: 1,
            x: Math.min(0.9, point.x + 0.2),
            y: Math.min(0.9, point.y + 0.1),
          },
        ],
      };
      args.onChange([...currentMotions, placed(m, segments)]);
      args.select({ kind: 'cursor-motion', id }, accepted, { kind: 'preserve' });
    });
  };
  const move = (id: string, start: number, end: number, displayClock = false) => {
    if (displayClock && args.projection) {
      const display = args.projection.display;
      const range = anchorReviewVisualDisplay({ start, end }, display);
      if (
        end - start >= 0.1 &&
        !peers(id).some(
          (motion) =>
            motion.id !== id &&
            displayReviewVisualAnchor(motion, display) < end &&
            displayReviewVisualAnchor(motion, display, motion.end - motion.start) > start
        )
      )
        update(id, range);
      return;
    }
    if (
      start < 0 ||
      end > args.duration ||
      end - start < 0.1 ||
      occupiedByPeers(id).some((m) => m.start < end && m.end > start)
    )
      return;
    const original = motions.find((motion) => motion.id === id);
    if (!original) return;
    const { visualAnchor: _anchor, ...fields } = original;
    update(id, placed({ ...fields, start, end }));
  };
  const remove = (id: string) => {
    args.onChange(motions.filter((m) => m.id !== id));
    args.select({ kind: 'none' });
  };
  const copy = (id: string) => {
    if (motions.length >= 512 || !args.canStart()) return;
    const original = motions.find((m) => m.id === id);
    if (!original) return;
    const length = original.end - original.start;
    const { visualAnchor: _anchor, ...fields } = original;
    const display = args.projection?.display;
    let start = display
      ? display.displayToResult(displayReviewVisualAnchor(original, display, length))
      : original.end;
    const projected = projectReviewCursorMotions(peers(id), segments) ?? [];
    for (const m of projected.slice().sort((a, b) => a.start - b.start))
      if (m.start < start + length && m.end > start) start = m.end;
    if (start + length > args.duration) {
      args.setMessage(translate('gallery.videoReview.cursorMotionNoSpace'));
      return;
    }
    const idCopy = crypto.randomUUID();
    args.onChange([
      ...motions,
      placed({
        ...structuredClone(fields),
        id: idCopy,
        start,
        end: start + length,
        points: original.points.map((p) => ({ ...p, id: crypto.randomUUID() })),
      }),
    ]);
    args.select({ kind: 'cursor-motion', id: idCopy }, undefined, { kind: 'preserve' });
  };
  const seekMotion = (time: number) => {
    const display = args.projection?.display;
    const current = selected ? Math.min(time, selected.end - 0.000001) : time;
    args.seek(
      selected?.visualAnchor && display
        ? display.displayToResult(
            displayReviewVisualAnchor(selected, display, current - selected.start)
          )
        : current,
      false
    );
  };
  const pickPoint = (id: string, _time: number) => {
    if (!selected || selectedPathInherited) return;
    if (selectedIsKeyed) {
      selectPoint(selected.id, id);
      return;
    }
    // A two-point path has no point selection in the inspector, but both ends are seekable.
    const point = selected.points.find((item) => item.id === id);
    if (!point) return;
    const time = resolveCursorMotionPointPresentedTime(selected, point.at, segments);
    if (time !== null) args.seek(time, false);
  };
  const selectedSlice = selected?.visualAnchor
    ? projectReviewCursorMotions([selected], args.segments)?.find(
        (motion) => motion.start <= args.time && args.time < motion.end
      )
    : undefined;
  const overlayTime =
    selectedSlice?.phaseClock && selected
      ? selected.start +
        ((args.time - selectedSlice.phaseClock.start) * (selected.end - selected.start)) /
          (selectedSlice.phaseClock.end - selectedSlice.phaseClock.start)
      : args.time;
  const insertPointInMotion = (
    accepted: ReviewCommandContext,
    motionId: string,
    resultTime: number
  ) => {
    const segments = buildReviewTimeMap(accepted.scope.sourceDuration, accepted.document.edits);
    const currentMotions = editableCursorMotions(accepted.advanced.cursorMotions, segments);
    const target = currentMotions.find((motion) => motion.id === motionId);
    if (!target || isQuickEditCursorMotionPathInherited(target) || target.points.length >= 256)
      return;
    const resolvedAt = resolveCursorMotionPhaseAtResultTime(target, resultTime, segments);
    if (resolvedAt === null) return;
    const at = Math.max(MIN_FOCUS_KEY_GAP, Math.min(1 - MIN_FOCUS_KEY_GAP, resolvedAt));
    if (target.points.some((p) => Math.abs(p.at - at) < MIN_FOCUS_KEY_GAP)) return;
    const point = evaluateCursorMotion([target], target.start + at * (target.end - target.start));
    if (!point) return;
    const id = crypto.randomUUID();
    args.onChange(
      currentMotions.map((motion) =>
        motion.id === target.id
          ? {
              ...motion,
              points: [...target.points, { id, at, x: point.x, y: point.y }].sort(
                (a, b) => a.at - b.at
              ),
            }
          : motion
      )
    );
    args.select({ kind: 'cursor-motion', id: target.id, pointId: id }, accepted, {
      kind: 'preserve',
    });
  };
  const addPoint = () => {
    admitCurrentMotions((accepted) => {
      const selectedId = accepted.selection.kind === 'cursor-motion' ? accepted.selection.id : null;
      if (!selectedId || accepted.position.resultTime === null) return;
      insertPointInMotion(accepted, selectedId, accepted.position.resultTime);
    });
  };
  const addPointAtResultTime = (motionId: string, resultTime: number) => {
    admitCurrentMotions((accepted) => {
      insertPointInMotion(accepted, motionId, resultTime);
    });
  };
  const movePoint = (motionId: string, targetPointId: string, nextAt: number): number | null => {
    if (!args.canStart() || args.advanced.ui.lockedTracks?.cursorMotion) return null;
    const motion = motions.find((item) => item.id === motionId);
    if (!motion) return null;
    const moved = moveCursorMotionPoint(motion, targetPointId, nextAt);
    if (!moved || moved.motion === motion) return null;
    const presented = resolveCursorMotionPointPresentedTime(motion, moved.at, args.segments);
    if (presented === null) return null;
    update(motionId, { points: moved.motion.points });
    args.seek(presented, false);
    return presented;
  };
  const updatePointEasing = (
    motionId: string,
    targetPointId: string,
    easing: CursorMotionPointEasing
  ) => {
    const motion = motions.find((item) => item.id === motionId);
    if (!motion || isQuickEditCursorMotionPathInherited(motion)) return;
    const index = motion.points.findIndex((p) => p.id === targetPointId);
    if (index < 0 || index >= motion.points.length - 1) return;
    update(motionId, {
      points: motion.points.map((p, i) => (i === index ? { ...p, easing } : p)),
    });
  };
  const findNearestVisiblePointAt = (
    motion: QuickEditCursorMotion,
    targetPointId: string
  ): number | null => {
    const index = motion.points.findIndex((p) => p.id === targetPointId);
    if (index <= 0 || index >= motion.points.length - 1) return null;
    const current = motion.points[index]!;
    if (resolveCursorMotionPointPresentedTime(motion, current.at, args.segments) !== null)
      return null;
    const minAt = motion.points[index - 1]!.at + MIN_FOCUS_KEY_GAP;
    const maxAt = motion.points[index + 1]!.at - MIN_FOCUS_KEY_GAP;
    if (minAt > maxAt) return null;
    const slices = projectReviewCursorMotions([motion], args.segments) ?? [];
    let bestAt: number | null = null;
    let bestDistance = Infinity;
    for (let i = 0; i < slices.length; i++) {
      const slice = slices[i]!;
      const clock = slice.phaseClock ?? slice;
      const span = clock.end - clock.start;
      if (!(span > 0) || !(slice.end > slice.start)) continue;
      const low = Math.max(0, Math.min(1, (slice.start - clock.start) / span));
      const rawHigh = Math.max(0, Math.min(1, (slice.end - clock.start) / span));
      const high = Math.max(low, rawHigh - 1e-6);
      const winLow = Math.max(low, minAt);
      const winHigh = Math.min(high, maxAt);
      if (winLow > winHigh) continue;
      const candidate = Math.max(winLow, Math.min(winHigh, current.at));
      const distance = Math.abs(candidate - current.at);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestAt = candidate;
      }
    }
    return bestAt;
  };
  const recoverPoint = (motionId: string, targetPointId: string): boolean => {
    const motion = motions.find((item) => item.id === motionId);
    if (!motion || isQuickEditCursorMotionPathInherited(motion)) return false;
    const nextAt = findNearestVisiblePointAt(motion, targetPointId);
    if (nextAt === null) return false;
    movePoint(motionId, targetPointId, nextAt);
    selectPoint(motionId, targetPointId);
    return true;
  };
  const canRecoverPoint = (motionId: string, targetPointId: string): boolean => {
    const motion = motions.find((item) => item.id === motionId);
    return (
      !!motion &&
      !isQuickEditCursorMotionPathInherited(motion) &&
      findNearestVisiblePointAt(motion, targetPointId) !== null
    );
  };
  const deletePoint = (motionId: string, targetPointId: string) =>
    deleteReviewCursorMotionPoint({
      commands: args.commands,
      motionId,
      pointId: targetPointId,
      onChange: args.onChange,
      select: args.select,
      canStart: args.canStart,
    });
  const canAddPoint = (() => {
    if (!selected || selectedPathInherited || selected.points.length >= 256) return false;
    const resolvedAt = resolveCursorMotionPhaseAtResultTime(selected, args.time, args.segments);
    if (resolvedAt === null) return false;
    const at = Math.max(MIN_FOCUS_KEY_GAP, Math.min(1 - MIN_FOCUS_KEY_GAP, resolvedAt));
    return !selected.points.some((p) => Math.abs(p.at - at) < MIN_FOCUS_KEY_GAP);
  })();
  return {
    enabled: args.advanced.cursorMotionEnabled !== false,
    toggle: () => {
      if (args.canStart()) args.onEnabledChange(args.advanced.cursorMotionEnabled === false);
    },
    motions,
    selected,
    pointId,
    time: args.time,
    duration: args.duration,
    trackAppearance,
    historyCapability,
    onRetryHistory: args.onRetryHistory,
    canAdd:
      motions.length < 512 &&
      !!reviewInsertionRange({
        time: args.time,
        duration: args.duration,
        seconds: 3,
        range: args.insertionRange,
        occupied: [...visibleMotions, ...(args.blockedRanges ?? [])],
        minimum: 0.1,
      }),
    canAddPoint,
    add,
    choose,
    selectPoint,
    update,
    setBinding: sequence && segments ? setBinding : undefined,
    setAppearanceInherited,
    setPathInherited,
    move,
    movePoint,
    updatePointEasing,
    recoverPoint,
    canRecoverPoint,
    remove,
    copy,
    pickPoint,
    addPoint,
    addPointAtResultTime,
    deletePoint,
    overlay:
      selected && !selectedPathInherited
        ? {
            authoredMotion: true,
            path: {
              version: 1 as const,
              mode: 'follow' as const,
              smoothing: 0.5,
              sensitivity: 0.5,
              gapPolicy: 'hold' as const,
              segments: [cursorMotionSegment(selected)],
            },
            ...(selectedIsKeyed && pointId !== undefined ? { selectedKeyId: pointId } : {}),
            time: overlayTime,
            onSelect: pickPoint,
            onSeek: seekMotion,
            onChange: (
              path: import('../../features/video/project/cursor-focus-path/types').CursorFocusPath
            ) => {
              const keys = path.segments[0]?.keys;
              if (keys)
                update(selected.id, {
                  points: keys.map((k, index) => {
                    const prev = selected.points.find((p) => p.id === k.id);
                    const isTerminal = index === keys.length - 1;
                    return {
                      id: k.id,
                      at:
                        index === 0
                          ? 0
                          : isTerminal
                            ? 1
                            : Math.max(
                                0,
                                Math.min(
                                  1,
                                  (k.time - selected.start) / (selected.end - selected.start)
                                )
                              ),
                      x: k.x,
                      y: k.y,
                      ...(!isTerminal && prev?.easing !== undefined ? { easing: prev.easing } : {}),
                    };
                  }),
                });
            },
          }
        : undefined,
  };
}
export type ReviewCursorMotionEditor = ReturnType<typeof useReviewCursorMotions>;

type CursorTrackCommands = Pick<
  ReviewCursorMotionEditor,
  | 'toggle'
  | 'add'
  | 'choose'
  | 'selectPoint'
  | 'update'
  | 'move'
  | 'movePoint'
  | 'addPointAtResultTime'
  | 'pickPoint'
>;
type CursorTrackVisual = Pick<
  ReviewCursorMotionEditor,
  'motions' | 'enabled' | 'pointId' | 'duration'
> & { selectedId: string | undefined };

export function ReviewCursorMotionTrack({
  editor,
  ...props
}: {
  editor: ReviewCursorMotionEditor;
  busy: boolean;
  compact?: boolean;
  projection: ReviewTrackProjection;
}) {
  const locale = useAppLocale();
  const {
    toggle,
    add,
    choose,
    selectPoint,
    update,
    move,
    movePoint,
    addPointAtResultTime,
    pickPoint,
  } = editor;
  const current = useRef<CursorTrackCommands>({
    toggle,
    add,
    choose,
    selectPoint,
    update,
    move,
    movePoint,
    addPointAtResultTime,
    pickPoint,
  });
  useLayoutEffect(() => {
    current.current = {
      toggle,
      add,
      choose,
      selectPoint,
      update,
      move,
      movePoint,
      addPointAtResultTime,
      pickPoint,
    };
  }, [toggle, add, choose, selectPoint, update, move, movePoint, addPointAtResultTime, pickPoint]);
  const commands = useMemo<CursorTrackCommands>(
    () => ({
      toggle: () => current.current.toggle(),
      add: () => current.current.add(),
      choose: (id) => current.current.choose(id),
      selectPoint: (motionId, pointId) => current.current.selectPoint(motionId, pointId),
      update: (id, patch) => current.current.update(id, patch),
      move: (id, start, end, displayClock) => current.current.move(id, start, end, displayClock),
      movePoint: (motionId, pointId, nextAt) =>
        current.current.movePoint(motionId, pointId, nextAt),
      addPointAtResultTime: (motionId, resultTime) =>
        current.current.addPointAtResultTime(motionId, resultTime),
      pickPoint: (id, time) => current.current.pickPoint(id, time),
    }),
    []
  );
  const visibleMotions = useVideoItems(editor.motions, 'cursor');
  const motions = useMemo(
    () => (visibleMotions === editor.motions ? editor.motions : [...visibleMotions]),
    [visibleMotions, editor.motions]
  );
  return (
    <CursorMotionTrackBody
      {...props}
      compact={props.compact ?? false}
      motions={motions}
      enabled={editor.enabled}
      pointId={editor.pointId}
      duration={editor.duration}
      selectedId={editor.selected?.id}
      commands={commands}
      locale={locale}
    />
  );
}

const CursorMotionTrackBody = memo(function CursorMotionTrackBody({
  commands,
  motions,
  enabled,
  pointId,
  duration,
  selectedId,
  busy,
  projection,
  compact,
}: CursorTrackVisual & {
  commands: CursorTrackCommands;
  busy: boolean;
  projection: ReviewTrackProjection;
  compact: boolean;
  locale: ReturnType<typeof useAppLocale>;
}) {
  const editor = { ...commands, motions, enabled, pointId, duration, selectedId };
  const activeDrag = useRef<{ node: HTMLDivElement; pointerId: number } | null>(null);
  return (
    <ReviewTrackRow
      track="cursorMotion"
      muted={!editor.enabled}
      label={translate('gallery.videoReview.cursorMotionTrack')}
      icon={MousePointer2}
      controls={
        <ReviewTrackVisibilityButton
          track="cursorMotion"
          label={translate('gallery.videoReview.cursorMotionEnabled')}
          enabled={editor.enabled}
          disabled={busy}
          className={`${reviewTrackStatusButtonClassName} !h-7 !min-h-7 !w-7 !px-1`}
          onToggle={editor.toggle}
          icon={editor.enabled ? Eye : EyeOff}
        />
      }
    >
      <div
        className="relative rounded bg-[var(--sniptale-color-surface-hover)]"
        style={{ height: reviewTrackMetrics(compact).step }}
        data-ui="gallery.videoReview.cursorMotionTrack"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget && !busy) editor.add();
        }}
      >
        {editor.motions.map((m) => (
          <CursorMotionPill
            key={m.id}
            motion={m}
            editor={editor}
            busy={busy}
            compact={compact}
            projection={projection}
            activeDrag={activeDrag}
          />
        ))}
        <ReviewTrackCuts projection={projection} />
      </div>
    </ReviewTrackRow>
  );
});
function CursorMotionPill({
  motion: m,
  editor,
  busy,
  compact,
  projection,
  activeDrag,
}: {
  motion: QuickEditCursorMotion;
  projection: ReviewTrackProjection;
  editor: CursorTrackVisual & CursorTrackCommands;
  busy: boolean;
  compact: boolean;
  activeDrag: RefObject<{ node: HTMLDivElement; pointerId: number } | null>;
}) {
  const display = projection.display;
  const displayClock = !!m.visualAnchor;
  const clipMagnet = useReviewTimelineMagnet({
    domain: displayClock ? 'display' : 'result',
    filterDisplay: displayClock
      ? undefined
      : (displayTime) =>
          !display.parts.some(
            (part) =>
              part.segment.kind === 'cut' &&
              displayTime > part.start + 1e-6 &&
              displayTime < part.end - 1e-6
          ),
  });
  const pointMagnet = useReviewTimelineMagnet({
    domain: 'display',
  });
  const [draft, setDraft] = useState<{ start: number; end: number }>();
  const [pointDraft, setPointDraft] = useState<{ id: string; at: number } | null>(null);
  const drag = useRef<{
    x: number;
    latestX: number;
    bypass: boolean;
    width: number;
    laneLeft: number;
    edge: 'start' | 'end' | 'move';
    start: number;
    end: number;
    point?: string;
    at?: number;
    initialDisplay?: number;
    draftAt?: number;
    minAt?: number;
    maxAt?: number;
    after?: { start: number; end: number };
    moved: boolean;
    dragIntent: ReviewTimelineDragIntent;
    node: HTMLDivElement;
    pointerId: number;
  } | null>(null);
  const clearActiveDrag = (owner: { node: HTMLDivElement; pointerId: number }) => {
    if (activeDrag.current?.node === owner.node && activeDrag.current.pointerId === owner.pointerId)
      activeDrag.current = null;
  };
  useEffect(
    () => () => {
      const current = drag.current;
      if (
        current &&
        activeDrag.current?.node === current.node &&
        activeDrag.current.pointerId === current.pointerId
      )
        activeDrag.current = null;
    },
    [activeDrag]
  );
  const suppressPillClick = useRef(false);
  const suppressMarkerClickId = useRef<string | null>(null);
  useReviewDragEscape(drag, () => {
    activeDrag.current = null;
    clipMagnet.highlight(null);
    suppressPillClick.current = true;
    suppressMarkerClickId.current = null;
    setDraft(undefined);
    setPointDraft(null);
  });
  const segments = useMemo(() => display.parts.map((part) => part.segment), [display]);
  const displayStart = displayReviewVisualAnchor(m, display);
  const displayEnd = displayReviewVisualAnchor(m, display, m.end - m.start);
  const range = draft
    ? displayClock
      ? draft
      : {
          start: display.resultToDisplay(draft.start),
          end: display.resultToDisplay(draft.end, 'end'),
        }
    : { start: displayStart, end: displayEnd };
  const resizing = draft ? drag.current : null;
  useReviewResizeBoundary(
    resizing,
    resizing && resizing.edge !== 'move' ? range[resizing.edge] : null,
    { start: displayStart, end: displayEnd },
    range
  );
  const limit = displayClock ? display.duration : editor.duration;
  const selected = editor.selectedId === m.id;
  const prevSelected = useRef(selected);
  const doubleClickArmed = useRef(false);
  const lastDragMoved = useRef(false);
  if (prevSelected.current !== selected) {
    if (!selected) doubleClickArmed.current = false;
    prevSelected.current = selected;
  }
  const isOwnedDrag = (
    current: typeof drag.current,
    event: PointerEvent<HTMLDivElement>
  ): current is NonNullable<typeof drag.current> =>
    !!current && current.pointerId === event.pointerId && current.node === event.currentTarget;
  const cancelDrag = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!isOwnedDrag(d, event)) return;
    drag.current = null;
    clearActiveDrag(d);
    suppressPillClick.current = false;
    suppressMarkerClickId.current = null;
    if (d.node.hasPointerCapture(d.pointerId)) d.node.releasePointerCapture(d.pointerId);
    clipMagnet.highlight(null);
    setDraft(undefined);
    setPointDraft(null);
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (busy || event.button !== 0 || drag.current || activeDrag.current) return;
    event.stopPropagation();
    const target = event.target instanceof Element ? event.target : null;
    const point = target?.closest<HTMLElement>('[data-motion-point]')?.dataset['motionPoint'];
    const edge = target?.closest<HTMLElement>('[data-motion-edge]')?.dataset['motionEdge'];
    suppressPillClick.current = edge === 'start' || edge === 'end';
    suppressMarkerClickId.current = null;
    lastDragMoved.current = false;
    const laneBounds = event.currentTarget.parentElement!.getBoundingClientRect();
    if (point) {
      if (isQuickEditCursorMotionPathInherited(m)) return;
      doubleClickArmed.current = false;
      const index = m.points.findIndex((p) => p.id === point);
      const item = index >= 0 ? m.points[index] : undefined;
      if (!item || index <= 0 || index >= m.points.length - 1) return;
      if (resolveCursorMotionPointPresentedTime(m, item.at, segments) === null) return;
      drag.current = {
        x: event.clientX,
        latestX: event.clientX,
        bypass: event.altKey,
        width: laneBounds.width,
        laneLeft: laneBounds.left,
        edge: 'move',
        start: displayClock ? displayStart : m.start,
        end: displayClock ? displayEnd : m.end,
        point,
        at: item.at,
        initialDisplay: displayReviewVisualAnchor(m, display, item.at * (m.end - m.start)),
        draftAt: item.at,
        minAt: m.points[index - 1]!.at + MIN_FOCUS_KEY_GAP,
        maxAt: m.points[index + 1]!.at - MIN_FOCUS_KEY_GAP,
        moved: false,
        dragIntent: createReviewTimelineDragIntent(event.clientX, 'key'),
        node: event.currentTarget,
        pointerId: event.pointerId,
      };
      activeDrag.current = { node: event.currentTarget, pointerId: event.pointerId };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (edge) doubleClickArmed.current = false;
    const mode = edge === 'start' || edge === 'end' ? edge : 'move';
    drag.current = {
      x: event.clientX,
      latestX: event.clientX,
      bypass: event.altKey,
      width: laneBounds.width,
      laneLeft: laneBounds.left,
      edge: mode,
      start: displayClock ? displayStart : m.start,
      end: displayClock ? displayEnd : m.end,
      moved: false,
      dragIntent: createReviewTimelineDragIntent(
        event.clientX,
        mode === 'move' ? 'move' : 'resize'
      ),
      node: event.currentTarget,
      pointerId: event.pointerId,
    };
    activeDrag.current = { node: event.currentTarget, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const pointDisplayTime = (at: number) =>
    displayReviewVisualAnchor(m, display, at * (m.end - m.start));
  const applyPointMove = (
    d: NonNullable<typeof drag.current>,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    d.latestX = clientX;
    d.bypass = bypass;
    if (!d.point || d.minAt === undefined || d.maxAt === undefined || d.minAt > d.maxAt) {
      if (commitUi) pointMagnet.highlight(null);
      return;
    }
    const deltaDisplay = ((clientX - d.x) / Math.max(1, d.width)) * display.duration;
    const rawDisplayTime = Math.max(
      0,
      Math.min(display.duration, (d.initialDisplay ?? 0) + deltaDisplay)
    );
    const match = pointMagnet.point({
      time: rawDisplayTime,
      bounds: { start: displayStart, end: displayEnd },
      bypass,
    });
    const resolvePointAt = (displayTime: number) => {
      const resultTime = display.displayToResult(displayTime);
      const resolved = resolveCursorMotionPhaseAtResultTime(m, resultTime, segments);
      if (resolved === null) return null;
      const at = Math.max(d.minAt!, Math.min(d.maxAt!, resolved));
      const presented = resolveCursorMotionPointPresentedTime(m, at, segments);
      if (presented === null) return null;
      return {
        at,
        clamped: Math.abs(at - resolved) > 1e-6,
        displayTime: pointDisplayTime(at),
      };
    };
    let chosen = match.candidate !== null ? resolvePointAt(match.time) : null;
    let acceptedTarget: ReviewMagnetHighlight | null = null;
    if (
      chosen &&
      match.candidate !== null &&
      !chosen.clamped &&
      Math.abs(chosen.displayTime - match.time) <= 1e-6
    ) {
      acceptedTarget = match.target;
    } else {
      chosen = resolvePointAt(rawDisplayTime);
    }
    if (commitUi) pointMagnet.highlight(acceptedTarget);
    if (!chosen) return;
    d.draftAt = chosen.at;
    if (commitUi) setPointDraft({ id: d.point, at: chosen.at });
  };
  const applyClipMove = (
    d: NonNullable<typeof drag.current>,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    d.latestX = clientX;
    d.bypass = bypass;
    const anchor = d.edge === 'end' ? d.end : d.start;
    const displacement = ((clientX - d.x) / d.width) * display.duration;
    const delta = displayClock
      ? displacement
      : display.displayToResult(display.resultToDisplay(anchor) + displacement) - anchor;
    let start = d.edge === 'end' ? d.start : Math.max(0, Math.min(limit - 0.1, d.start + delta));
    let end =
      d.edge === 'start'
        ? d.end
        : d.edge === 'move'
          ? start + d.end - d.start
          : Math.max(start + 0.1, Math.min(limit, d.end + delta));
    if (d.edge === 'move' && end > limit) {
      start -= end - limit;
      end = limit;
    }
    const length = d.end - d.start;
    const startBounds =
      d.edge === 'start'
        ? { start: 0, end: Math.max(0, end - 0.1) }
        : d.edge === 'move'
          ? { start: 0, end: Math.max(0, limit - length) }
          : undefined;
    const endBounds =
      d.edge === 'end'
        ? { start: Math.min(limit, start + 0.1), end: limit }
        : d.edge === 'move'
          ? { start: Math.min(limit, length), end: limit }
          : undefined;
    const match = clipMagnet.range({
      edge: d.edge,
      start,
      end,
      startBounds,
      endBounds,
      bypass,
    });
    let acceptedTarget: ReviewMagnetHighlight | null = null;
    if (match.candidate !== null) {
      let nextStart = start;
      let nextEnd = end;
      if (d.edge === 'end') {
        nextEnd = match.time;
      } else if (d.edge === 'start') {
        nextStart = match.time;
      } else if (match.edge === 'end') {
        nextEnd = match.time;
        nextStart = nextEnd - length;
      } else {
        nextStart = match.time;
        nextEnd = nextStart + length;
      }
      if (nextStart >= -1e-6 && nextEnd <= limit + 1e-6 && nextEnd - nextStart >= 0.1 - 1e-6) {
        const clampedStart = Math.max(0, nextStart);
        const clampedEnd = Math.min(limit, nextEnd);
        const acceptedEdgeValue = match.edge === 'end' ? clampedEnd : clampedStart;
        if (
          clampedEnd - clampedStart >= 0.1 - 1e-6 &&
          Math.abs(acceptedEdgeValue - match.time) <= 1e-6
        ) {
          start = clampedStart;
          end = clampedEnd;
          acceptedTarget = match.target;
        }
      }
    }
    const valid = end - start >= 0.1 - 1e-6;
    if (commitUi) clipMagnet.highlight(valid ? acceptedTarget : null);
    if (valid) {
      d.after = { start, end };
      if (commitUi) setDraft(d.after);
    }
  };
  useReviewTimelineMagnetModifier(clipMagnet, (bypass) => {
    const d = drag.current;
    if (!d || !d.moved) return;
    if (d.point) applyPointMove(d, d.latestX, bypass);
    else applyClipMove(d, d.latestX, bypass);
  });
  const pathInherited = isQuickEditCursorMotionPathInherited(m);
  const isKeyed = !pathInherited && hasCursorMotionInteriorPoints(m);
  let draftPointDisplayTime: number | null = null;
  const pointMarkers = isKeyed
    ? m.points
        .map((p, i) => {
          const { boundary, label } = resolveCursorMotionPointName(i, m.points.length);
          const draft = pointDraft && pointDraft.id === p.id ? pointDraft : null;
          const at = draft ? draft.at : p.at;
          const presented = resolveCursorMotionPointPresentedTime(m, at, segments);
          const unreachable = presented === null;
          const displayAt = pointDisplayTime(at);
          if (draft && !unreachable) draftPointDisplayTime = displayAt;
          const title = unreachable
            ? `${label} · ${translate('gallery.videoReview.focusKeyHidden')}`
            : `${label} · ${reviewTimeLabel(presented)}`;
          return {
            id: p.id,
            positionPercent:
              ((displayAt - displayStart) / Math.max(0.001, displayEnd - displayStart)) * 100,
            label,
            title,
            selected: selected && editor.pointId === p.id,
            unreachable,
            draggable: !unreachable && boundary === null,
            boundary: boundary ?? undefined,
          };
        })
        .filter((marker) => !m.binding || !marker.unreachable)
    : [];
  const pointGesture =
    drag.current?.point && pointDraft?.id === drag.current.point ? drag.current : null;
  const draftPointId =
    pointGesture && draftPointDisplayTime !== null ? (pointDraft?.id ?? null) : null;
  const draftPointAt =
    pointGesture && draftPointDisplayTime !== null ? (pointDraft?.at ?? null) : null;
  const pointDraftPatch = useMemo<
    ((advanced: QuickEditAdvancedState) => QuickEditAdvancedState) | undefined
  >(() => {
    if (!pointGesture || !draftPointId || draftPointAt === null) return undefined;
    const motionId = m.id;
    return (advanced) => {
      const list = advanced.cursorMotions;
      if (!list?.length) return advanced;
      const target = list.find((item) => item.id === motionId);
      if (!target) return advanced;
      const moved = moveCursorMotionPoint(target, draftPointId, draftPointAt);
      if (!moved || moved.motion === target) return advanced;
      return {
        ...advanced,
        cursorMotions: list.map((item) => (item.id === motionId ? moved.motion : item)),
      };
    };
  }, [pointGesture, m.id, draftPointId, draftPointAt]);
  const beginKeyDrop = useReviewGestureGuide(
    pointGesture,
    pointGesture ? draftPointDisplayTime : null,
    pointDraftPatch
  );
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={translate('gallery.videoReview.cursorMotionTrack')}
      data-review-hint={reviewTimelineHint(
        translate('gallery.videoReview.cursorMotionTrack'),
        m.start,
        m.end
      )}
      data-review-removal-key={`cursor-motion:${m.id}`}
      data-review-draggable={!busy ? 'true' : undefined}
      data-review-dragging={draft !== undefined ? 'true' : undefined}
      data-review-snap-domain="display"
      data-review-snap-start={displayStart}
      data-review-snap-end={displayEnd}
      className={[
        'group/pill review-timeline-item review-interaction-item',
        'absolute touch-none select-none rounded border px-3 text-xs',
        selected ? 'review-timeline-item-selected' : 'border-[var(--sniptale-color-border-soft)]',
        'text-[var(--sniptale-color-text-primary)]',
      ].join(' ')}
      style={{
        top: reviewTrackMetrics(compact).inset,
        height: reviewTrackMetrics(compact).body,
        left: `${(range.start / display.duration) * 100}%`,
        width: `${((range.end - range.start) / display.duration) * 100}%`,
      }}
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        const target = event.target instanceof Element ? event.target : null;
        const onInteractiveChild = !!target?.closest(
          '[data-motion-edge],[data-motion-point],button'
        );
        if (event.detail <= 1) doubleClickArmed.current = selected && !onInteractiveChild;
        else if (onInteractiveChild) doubleClickArmed.current = false;
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        const armed = doubleClickArmed.current;
        doubleClickArmed.current = false;
        if (busy || !armed || lastDragMoved.current || pathInherited) return;
        if (
          event.target instanceof Element &&
          event.target.closest('[data-motion-edge],[data-motion-point],button')
        )
          return;
        const displayTime = reviewTimelineLaneTime(event, display.duration);
        if (displayTime === null) return;
        editor.addPointAtResultTime(m.id, display.displayToResult(displayTime));
      }}
      onClick={() => {
        suppressMarkerClickId.current = null;
        if (!suppressPillClick.current) editor.choose(m.id);
        suppressPillClick.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') editor.choose(m.id);
      }}
      onPointerDown={down}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!isOwnedDrag(d, e)) return;
        e.stopPropagation();
        if (!d.moved) {
          if (!advanceReviewTimelineDragIntent(d.dragIntent, e.clientX)) {
            if (!d.dragIntent.armed) d.x = d.dragIntent.anchorX;
            return;
          }
          suppressPillClick.current = true;
          d.moved = true;
        }
        if (d.point) {
          applyPointMove(d, e.clientX, e.altKey);
          return;
        }
        applyClipMove(d, e.clientX, e.altKey);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!isOwnedDrag(d, e)) return;
        if (d.moved) {
          if (e.clientX !== d.latestX || e.altKey !== d.bypass) {
            if (d.point) applyPointMove(d, e.clientX, e.altKey, false);
            else applyClipMove(d, e.clientX, e.altKey, false);
          }
        }
        drag.current = null;
        clearActiveDrag(d);
        clipMagnet.highlight(null);
        lastDragMoved.current = d.moved;
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId);
        if (d.point) {
          suppressPillClick.current = true;
          suppressMarkerClickId.current = d.point;
          if (
            d.moved &&
            d.draftAt !== undefined &&
            Math.abs(d.draftAt - (d.at ?? d.draftAt)) > 1e-9
          ) {
            const drop = beginKeyDrop();
            const accepted = editor.movePoint(m.id, d.point, d.draftAt);
            if (typeof accepted === 'number' && Number.isFinite(accepted)) drop.accept(accepted);
            else drop.reject();
          } else if (!d.moved) {
            editor.selectPoint(m.id, d.point);
          }
        } else if (d.after) {
          editor.move(m.id, d.after.start, d.after.end, displayClock);
        }
        setDraft(undefined);
        setPointDraft(null);
      }}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
    >
      <div className="pointer-events-none flex h-full items-center justify-center gap-1 truncate">
        <MousePointer2 size={12} />
        <span>{translate('gallery.videoReview.cursorMotionTrack')}</span>
      </div>
      {(['start', 'end'] as const).map((edge) => (
        <span
          key={edge}
          data-motion-edge={edge}
          className={`${reviewTimelineResizeHandleClassName} ${edge === 'start' ? 'left-0' : 'right-0'}`}
        />
      ))}
      <ReviewKeyframeMarkers
        pillSelected={selected}
        dataAttr="motion-point"
        draggingId={pointGesture?.point}
        markers={pointMarkers}
        verticalBand="top"
        disabled={busy}
        suppressClickIdRef={suppressMarkerClickId}
        onSelect={(id) => {
          suppressPillClick.current = false;
          if (!busy) editor.selectPoint(m.id, id);
        }}
      />
    </div>
  );
}
function CursorMotionPathSchematic({
  points,
  easing,
}: {
  points: readonly QuickEditCursorMotion['points'][number][];
  easing: QuickEditCursorMotion['easing'];
}) {
  if (points.length === 0) return null;
  const coords = points.map((p) => projectCursorSchematicPoint(p));
  let pathD = `M${coords[0]!.x} ${coords[0]!.y}`;
  if (coords.length === 2 && easing === 'smooth') {
    const [a, b] = coords;
    const midX = (a!.x + b!.x) / 2;
    const midY = Math.max(8, (a!.y + b!.y) / 2 - 14);
    pathD = `M${a!.x} ${a!.y} Q${midX} ${midY} ${b!.x} ${b!.y}`;
  } else if (easing === 'smooth' && coords.length > 2) {
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1]!;
      const curr = coords[i]!;
      const midX = (prev.x + curr.x) / 2;
      const midY = (prev.y + curr.y) / 2;
      pathD += ` Q${prev.x} ${prev.y} ${midX} ${midY}`;
    }
    const last = coords[coords.length - 1]!;
    pathD += ` L${last.x} ${last.y}`;
  } else {
    for (let i = 1; i < coords.length; i++) {
      pathD += ` L${coords[i]!.x} ${coords[i]!.y}`;
    }
  }
  const mid = coords[Math.floor(coords.length / 2)]!;
  return (
    <svg
      viewBox="0 0 184 72"
      aria-hidden="true"
      data-ui="gallery.videoReview.cursorMotionPathSchematic"
      className={[
        'block h-[66px] w-full rounded-[var(--sniptale-editor-radius,6px)]',
        'bg-[var(--sniptale-color-field)] text-[var(--sniptale-color-accent)]',
      ].join(' ')}
    >
      <path d={pathD} stroke="currentColor" fill="none" strokeWidth="2" strokeDasharray="4 3" />
      {coords.map((pt, index) => {
        const isMid = coords.length === 2 ? false : index === Math.floor(coords.length / 2);
        return (
          <circle
            key={points[index]!.id}
            cx={pt.x}
            cy={pt.y}
            r={isMid ? 5.5 : 3.2}
            fill="currentColor"
            stroke={isMid ? 'var(--sniptale-color-surface-panel)' : 'none'}
            strokeWidth={isMid ? 2 : 0}
          />
        );
      })}
      {coords.length === 2 ? (
        <circle
          cx={(coords[0]!.x + coords[1]!.x) / 2}
          cy={
            easing === 'smooth'
              ? Math.max(8, (coords[0]!.y + coords[1]!.y) / 2 - 7)
              : (coords[0]!.y + coords[1]!.y) / 2
          }
          r="5"
          fill="currentColor"
          stroke="var(--sniptale-color-surface-panel)"
          strokeWidth="2"
        />
      ) : (
        <circle
          cx={mid.x}
          cy={mid.y}
          r="5.5"
          fill="currentColor"
          stroke="var(--sniptale-color-surface-panel)"
          strokeWidth="2"
        />
      )}
    </svg>
  );
}

export function ReviewCursorMotionInspector({
  editor,
  busy,
}: {
  editor: ReviewCursorMotionEditor;
  busy: boolean;
}) {
  const segments = useContext(ReviewIntervalMap) ?? undefined;
  const pointsListRef = useRef<HTMLDivElement>(null);
  const lastSelectedPointIdRef = useRef<string | null>(null);
  const m = editor.selected;
  const pathInherited = m ? isQuickEditCursorMotionPathInherited(m) : false;
  const isKeyed = m && !pathInherited ? hasCursorMotionInteriorPoints(m) : false;
  const selectedIndex = isKeyed && m ? m.points.findIndex((p) => p.id === editor.pointId) : -1;
  const selected = isKeyed && m && selectedIndex >= 0 ? m.points[selectedIndex] : undefined;
  if (selected) lastSelectedPointIdRef.current = selected.id;
  const restorePointFocus = useCallback(() => {
    const id = lastSelectedPointIdRef.current;
    if (!id || !pointsListRef.current) return null;
    return (
      [...pointsListRef.current.querySelectorAll<HTMLElement>('[data-motion-point-row]')].find(
        (node) => node.dataset['motionPointRow'] === id
      ) ?? null
    );
  }, []);
  if (!m) return null;
  const appearanceInherited = isQuickEditCursorMotionAppearanceInherited(m);
  const canUseRecorded = editor.historyCapability.canRenderRecordedOverlay;
  const showPathModeToggle = canUseRecorded || pathInherited;
  const inheritedDynamicShape =
    appearanceInherited && canUseRecorded && editor.trackAppearance.mode === 'dynamic';
  const displayedStyle = appearanceInherited
    ? editor.trackAppearance
    : {
        shape: m.shape,
        size: m.size,
        color: m.color,
        outline: m.outline,
        shadow: m.shadow,
      };
  const previewSize = Math.min(48, Math.max(18, Math.round(displayedStyle.size * 0.65)));
  const update = (patch: Partial<QuickEditCursorMotion>) => editor.update(m.id, patch);
  const updatePointPosition = (pointId: string, patch: { x?: number; y?: number }) =>
    update({
      points: m.points.map((point) =>
        point.id === pointId
          ? {
              ...point,
              ...(patch.x === undefined ? {} : { x: Math.max(0, Math.min(1, patch.x)) }),
              ...(patch.y === undefined ? {} : { y: Math.max(0, Math.min(1, patch.y)) }),
            }
          : point
      ),
    });
  const prevPoint = selectedIndex > 0 ? m.points[selectedIndex - 1] : undefined;
  const nextPoint = selected ? m.points[selectedIndex + 1] : undefined;
  const selectAdjacentPoint = (target: QuickEditCursorMotion['points'][number]) => {
    const presented = resolveCursorMotionPointPresentedTime(m, target.at, segments);
    editor.pickPoint(target.id, presented ?? m.start + target.at * (m.end - m.start));
  };
  const startLabel = translate('gallery.videoReview.cursorMotionStart');
  const endLabel = translate('gallery.videoReview.cursorMotionEnd');
  const xLabel = translate('gallery.videoReview.cursorMotionPointX');
  const yLabel = translate('gallery.videoReview.cursorMotionPointY');
  const animationLabel = translate('videoEditor.sidebar.inspectorGroupAnimation');
  const transitionLabel = translate('gallery.videoReview.focusKeyTransition');
  const startPoint = m.points[0];
  const endPoint = m.points.length >= 2 ? m.points[m.points.length - 1] : undefined;
  const selectedPresented = selected
    ? resolveCursorMotionPointPresentedTime(m, selected.at, segments)
    : null;
  const selectedUnreachable = selected !== undefined && selectedPresented === null;
  const canRecover =
    selectedUnreachable && selected !== undefined && editor.canRecoverPoint(m.id, selected.id);
  const canDeleteSelectedPoint =
    selected !== undefined && !isCursorMotionBoundaryPoint(m.points, selectedIndex);
  const span = Math.max(0.1, m.end - m.start);
  const canEditSelectedPointTime =
    selected !== undefined &&
    !isCursorMotionBoundaryPoint(m.points, selectedIndex) &&
    prevPoint !== undefined &&
    nextPoint !== undefined &&
    !m.visualAnchor &&
    !selectedUnreachable;
  return (
    <fieldset
      disabled={busy}
      className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
      data-ui="gallery.videoReview.cursorMotionInspector"
      data-cursor-appearance-mode={appearanceInherited ? 'inherit' : 'custom'}
      data-cursor-path-mode={pathInherited ? 'recorded' : 'manual'}
    >
      <ReviewInspectorSections
        sectionsOwnDisclosures
        secondColumnFrom="path"
        sections={[
          {
            id: 'appearance',
            label: translate('gallery.videoReview.cursorAppearanceTitle'),
            icon: Palette,
            content: (
              <ReviewDetails
                level="group"
                preferenceId="gallery.videoReview.cursorMotionAppearance"
                label={translate('gallery.videoReview.cursorAppearanceTitle')}
                initiallyOpen
              >
                <div className="sniptale-parameter-stack">
                  <div
                    aria-hidden="true"
                    data-ui="gallery.videoReview.cursorMotionAppearancePreview"
                    className={[
                      'flex h-[66px] w-full items-center justify-center',
                      'rounded-[var(--sniptale-editor-radius,6px)] bg-[var(--sniptale-color-field)]',
                    ].join(' ')}
                  >
                    <img
                      alt=""
                      src={appleCursorDataUrl(
                        displayedStyle.shape,
                        displayedStyle.color,
                        displayedStyle.outline,
                        displayedStyle.shadow
                      )}
                      width={previewSize}
                      height={previewSize}
                      className="object-contain"
                      style={{ width: previewSize, height: previewSize }}
                    />
                  </div>
                  <div
                    data-ui="gallery.videoReview.cursorMotionAppearanceMode"
                    data-cursor-inheritance="appearance"
                    className="min-w-0"
                  >
                    <SegmentedRow<'inherit' | 'custom'>
                      columns={2}
                      ariaLabel={translate('gallery.videoReview.styleFamilyMode')}
                      value={appearanceInherited ? 'inherit' : 'custom'}
                      options={[
                        {
                          value: 'inherit',
                          label: translate('gallery.videoReview.styleModeTrackDefault'),
                          disabled: busy,
                        },
                        {
                          value: 'custom',
                          label: translate('gallery.videoReview.styleModeCustom'),
                          disabled: busy,
                        },
                      ]}
                      onChange={(mode) => {
                        if (!busy) editor.setAppearanceInherited(m.id, mode === 'inherit');
                      }}
                    />
                  </div>
                  {inheritedDynamicShape ? (
                    <p
                      data-ui="gallery.videoReview.cursorMotionDynamicShapeNotice"
                      className="review-inspector-notice"
                    >
                      {translate('gallery.videoReview.cursorAppearanceDynamicShapeHint')}
                    </p>
                  ) : null}
                  <fieldset
                    disabled={busy || appearanceInherited}
                    className="m-0 min-w-0 border-0 p-0"
                  >
                    <CursorStyleFields
                      value={displayedStyle}
                      showShape={!inheritedDynamicShape}
                      disabled={busy || appearanceInherited}
                      onChange={(patch) => {
                        if (!busy && !appearanceInherited) update(patch);
                      }}
                    />
                  </fieldset>
                </div>
              </ReviewDetails>
            ),
          },
          {
            id: 'path',
            label: translate('gallery.videoReview.cursorMotionPathTitle'),
            icon: Waypoints,
            content: (
              <div className="sniptale-parameter-stack">
                <ReviewDetails
                  level="group"
                  preferenceId="gallery.videoReview.cursorMotionPathGroup"
                  label={translate('gallery.videoReview.cursorMotionPathTitle')}
                  initiallyOpen
                >
                  <div className="sniptale-parameter-stack">
                    {showPathModeToggle ? (
                      <div
                        data-ui="gallery.videoReview.cursorMotionPathMode"
                        data-cursor-inheritance="path"
                        className="min-w-0"
                      >
                        <SegmentedRow<'recorded' | 'manual'>
                          columns={2}
                          ariaLabel={translate('gallery.videoReview.cursorMotionPathMode')}
                          value={pathInherited ? 'recorded' : 'manual'}
                          options={[
                            {
                              value: 'recorded',
                              label: translate('gallery.videoReview.cursorPathRecorded'),
                              disabled: busy || !canUseRecorded,
                            },
                            {
                              value: 'manual',
                              label: translate('gallery.videoReview.cursorPathManual'),
                              disabled: busy,
                            },
                          ]}
                          onChange={(mode) => {
                            if (!busy) editor.setPathInherited(m.id, mode === 'recorded');
                          }}
                        />
                      </div>
                    ) : null}
                    {pathInherited ? (
                      <>
                        <p
                          data-ui="gallery.videoReview.cursorMotionRecordedPathNotice"
                          className="review-inspector-notice"
                        >
                          {translate('gallery.videoReview.cursorMotionRecordedPathHint')}
                        </p>
                        {canUseRecorded && editor.historyCapability.status === 'loading' ? (
                          <p role="status" className="review-inspector-notice">
                            {translate('gallery.videoReview.cursorAppearanceHistoryLoading')}
                          </p>
                        ) : null}
                        {canUseRecorded && editor.historyCapability.status === 'partial' ? (
                          <p role="status" className="review-inspector-notice">
                            {translate('gallery.videoReview.cursorAppearanceHistoryPartial')}
                          </p>
                        ) : null}
                        {canUseRecorded && editor.historyCapability.status === 'unavailable' ? (
                          <div role="alert" className="review-inspector-notice space-y-2">
                            <p>
                              {translate('gallery.videoReview.cursorAppearanceHistoryUnavailable')}
                            </p>
                            {editor.onRetryHistory ? (
                              <ReviewButton
                                label={translate('gallery.videoReview.retry')}
                                className={[
                                  reviewTextButtonClassName,
                                  'review-inspector-parameter-command justify-start',
                                ].join(' ')}
                                disabled={busy}
                                onClick={editor.onRetryHistory}
                              />
                            ) : null}
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <CursorMotionPathSchematic points={m.points} easing={m.easing} />
                        <SegmentedRow
                          ariaLabel={translate('gallery.videoReview.cursorMotionEasing')}
                          label={translate('gallery.videoReview.cursorMotionEasing')}
                          value={m.easing}
                          options={[
                            {
                              value: 'linear',
                              label: translate('gallery.videoReview.cursorMotionLinear'),
                            },
                            {
                              value: 'smooth',
                              label: translate('gallery.videoReview.cursorMotionSmooth'),
                            },
                          ]}
                          onChange={(easing) =>
                            update({ easing: easing as QuickEditCursorMotion['easing'] })
                          }
                        />
                      </>
                    )}
                  </div>
                </ReviewDetails>
                {!pathInherited ? (
                  isKeyed ? (
                    <ReviewDetails
                      level="group"
                      preferenceId="gallery.videoReview.cursorMotionPoints"
                      label={translate('gallery.videoReview.cursorMotionPoints')}
                      initiallyOpen
                    >
                      <div className="sniptale-parameter-stack">
                        <ReviewButton
                          label={translate('gallery.videoReview.cursorMotionAddPoint')}
                          disabled={!editor.canAddPoint}
                          onClick={editor.addPoint}
                          className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
                        >
                          <CirclePlus size={15} aria-hidden="true" />
                          <span>{translate('gallery.videoReview.cursorMotionAddPoint')}</span>
                        </ReviewButton>
                        <div
                          ref={pointsListRef}
                          className="sniptale-parameter-stack"
                          role="group"
                          aria-label={translate('gallery.videoReview.cursorMotionPoints')}
                        >
                          {m.points.map((point, index) => {
                            const { label } = resolveCursorMotionPointName(index, m.points.length);
                            const presented = resolveCursorMotionPointPresentedTime(
                              m,
                              point.at,
                              segments
                            );
                            const unreachable = presented === null;
                            return (
                              <ReviewButton
                                key={point.id}
                                label={label}
                                data-motion-point-row={point.id}
                                data-keyframe-unreachable={unreachable ? 'true' : undefined}
                                aria-pressed={selected?.id === point.id}
                                className="review-cursor-point-row"
                                onClick={() => {
                                  editor.pickPoint(
                                    point.id,
                                    presented ?? m.start + point.at * (m.end - m.start)
                                  );
                                }}
                              >
                                <span className="review-cursor-point-body">
                                  <span className="review-cursor-point-name">{label}</span>
                                  <span className="review-cursor-point-values">
                                    {unreachable ? (
                                      translate('gallery.videoReview.focusKeyHidden')
                                    ) : (
                                      <>
                                        {translate('gallery.videoReview.intervalSeconds').replace(
                                          '{value}',
                                          formatNumber(presented, {
                                            maximumFractionDigits: 2,
                                          })
                                        )}
                                        {' · '}
                                        {translate('gallery.videoReview.cursorMotionPointX')}{' '}
                                        {formatNumber(point.x * 100, { maximumFractionDigits: 1 })}%
                                        {' · '}
                                        {translate('gallery.videoReview.cursorMotionPointY')}{' '}
                                        {formatNumber(point.y * 100, { maximumFractionDigits: 1 })}%
                                      </>
                                    )}
                                  </span>
                                </span>
                                <ChevronRight
                                  size={16}
                                  aria-hidden="true"
                                  className="review-cursor-point-chevron"
                                />
                              </ReviewButton>
                            );
                          })}
                        </div>
                      </div>
                    </ReviewDetails>
                  ) : (
                    <div
                      data-ui="gallery.videoReview.cursorMotionEndpoints"
                      className="sniptale-parameter-stack"
                    >
                      {startPoint || endPoint ? (
                        <div
                          className={
                            startPoint && endPoint
                              ? 'sniptale-inspector-columns'
                              : 'sniptale-parameter-stack'
                          }
                        >
                          {startPoint ? (
                            <ReviewDetails
                              level="group"
                              preferenceId="gallery.videoReview.cursorMotionStart"
                              label={startLabel}
                              initiallyOpen
                            >
                              <div className="sniptale-parameter-stack">
                                <DraftNumericRow
                                  label={`${startLabel} ${xLabel}`}
                                  value={startPoint.x * 100}
                                  min={0}
                                  max={100}
                                  step={1}
                                  precision={1}
                                  rangePresentation="field"
                                  unit="%"
                                  onChange={(value) =>
                                    updatePointPosition(startPoint.id, { x: value / 100 })
                                  }
                                />
                                <DraftNumericRow
                                  label={`${startLabel} ${yLabel}`}
                                  value={startPoint.y * 100}
                                  min={0}
                                  max={100}
                                  step={1}
                                  precision={1}
                                  rangePresentation="field"
                                  unit="%"
                                  onChange={(value) =>
                                    updatePointPosition(startPoint.id, { y: value / 100 })
                                  }
                                />
                              </div>
                            </ReviewDetails>
                          ) : null}
                          {endPoint ? (
                            <ReviewDetails
                              level="group"
                              preferenceId="gallery.videoReview.cursorMotionEnd"
                              label={endLabel}
                              initiallyOpen
                            >
                              <div className="sniptale-parameter-stack">
                                <DraftNumericRow
                                  label={`${endLabel} ${xLabel}`}
                                  value={endPoint.x * 100}
                                  min={0}
                                  max={100}
                                  step={1}
                                  precision={1}
                                  rangePresentation="field"
                                  unit="%"
                                  onChange={(value) =>
                                    updatePointPosition(endPoint.id, { x: value / 100 })
                                  }
                                />
                                <DraftNumericRow
                                  label={`${endLabel} ${yLabel}`}
                                  value={endPoint.y * 100}
                                  min={0}
                                  max={100}
                                  step={1}
                                  precision={1}
                                  rangePresentation="field"
                                  unit="%"
                                  onChange={(value) =>
                                    updatePointPosition(endPoint.id, { y: value / 100 })
                                  }
                                />
                              </div>
                            </ReviewDetails>
                          ) : null}
                        </div>
                      ) : null}
                      <ReviewButton
                        label={translate('gallery.videoReview.cursorMotionAddPoint')}
                        disabled={!editor.canAddPoint}
                        onClick={editor.addPoint}
                        className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
                      >
                        <CirclePlus size={15} aria-hidden="true" />
                        <span>{translate('gallery.videoReview.cursorMotionAddPoint')}</span>
                      </ReviewButton>
                    </div>
                  )
                ) : null}
              </div>
            ),
          },
          {
            id: 'time',
            label: translate('videoEditor.sidebar.inspectorGroupTiming'),
            icon: Clock3,
            content: (
              <ReviewDetails
                level="group"
                preferenceId="gallery.videoReview.cursorMotionTiming"
                label={translate('gallery.videoReview.interval')}
                initiallyOpen
              >
                <div className="sniptale-parameter-stack">
                  <ReviewInterval start={m.start} end={m.end} timeBasis="result" />
                  {!m.visualAnchor ? (
                    <>
                      <DraftNumericRow
                        label={startLabel}
                        value={m.start}
                        min={0}
                        max={Math.max(0, m.end - 0.1)}
                        step={0.1}
                        precision={2}
                        stepperPlacement="sides"
                        unit="s"
                        disabled={busy}
                        onChange={(nextStart) => editor.move(m.id, nextStart, m.end, false)}
                      />
                      <DraftNumericRow
                        label={translate('gallery.videoReview.intervalDuration')}
                        value={span}
                        min={0.1}
                        max={Math.max(0.1, editor.duration - m.start)}
                        step={0.1}
                        precision={2}
                        stepperPlacement="sides"
                        unit="s"
                        disabled={busy}
                        onChange={(nextDuration) =>
                          editor.move(m.id, m.start, m.start + nextDuration, false)
                        }
                      />
                    </>
                  ) : null}
                  {editor.setBinding ? (
                    <InspectorTimingBindingField
                      kind="cursor"
                      itemId={m.id}
                      value={m.binding ?? (m.timeDomain === 'result' ? 'timeline' : 'recording')}
                      disabled={busy}
                      onChange={editor.setBinding}
                    />
                  ) : null}
                </div>
              </ReviewDetails>
            ),
          },
          reviewInspectorActions(
            <>
              <ReviewButton
                selectionAction="duplicate"
                label={translate('gallery.videoReview.focusDuplicate')}
                className={`${reviewTextButtonClassName} !w-full justify-start`}
                onClick={() => editor.copy(m.id)}
              >
                <Copy size={15} aria-hidden="true" />
                <span>{translate('gallery.videoReview.focusDuplicate')}</span>
              </ReviewButton>
              <ReviewButton
                selectionAction="delete"
                label={translate('gallery.videoReview.deleteSelected')}
                className={`${reviewDeleteButtonClassName} !w-full justify-start`}
                onClick={() => editor.remove(m.id)}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>{translate('gallery.videoReview.deleteSelected')}</span>
              </ReviewButton>
            </>
          ),
        ]}
      />
      {selected ? (
        <ReviewInspectorDetailDrawer
          bubbleShortcut={bubblePointHistory}
          key={m.id}
          title={resolveCursorMotionPointName(selectedIndex, m.points.length).label}
          onBack={() => editor.choose(m.id, { kind: 'preserve' })}
          {...(prevPoint ? { previous: () => selectAdjacentPoint(prevPoint) } : {})}
          {...(nextPoint ? { next: () => selectAdjacentPoint(nextPoint) } : {})}
          restoreFocus={restorePointFocus}
        >
          <fieldset
            disabled={busy}
            data-ui="gallery.videoReview.cursorMotionPointEditor"
            className="sniptale-parameter-stack m-0 min-w-0 border-0 p-0"
          >
            <div className={nextPoint ? 'sniptale-inspector-columns' : 'sniptale-parameter-stack'}>
              <ReviewDetails
                level="group"
                preferenceId="gallery.videoReview.cursorMotionPointPosition"
                label={resolveCursorMotionPointName(selectedIndex, m.points.length).label}
                initiallyOpen
              >
                <div className="sniptale-parameter-stack">
                  {selectedUnreachable ? (
                    <div
                      role="status"
                      data-ui="gallery.videoReview.cursorMotionPointHiddenNotice"
                      className="review-inspector-notice space-y-2"
                    >
                      <p>{translate('gallery.videoReview.focusKeyHiddenNotice')}</p>
                      {canRecover ? (
                        <ReviewButton
                          data-ui="gallery.videoReview.cursorMotionPointRecover"
                          label={translate('gallery.videoReview.focusKeyRecover')}
                          className={`${reviewTextButtonClassName} review-inspector-parameter-command justify-start`}
                          onClick={() => editor.recoverPoint(m.id, selected.id)}
                        >
                          <CornerDownRight size={14} aria-hidden="true" />
                          <span>{translate('gallery.videoReview.focusKeyRecover')}</span>
                        </ReviewButton>
                      ) : null}
                    </div>
                  ) : null}
                  <CursorPointSchematic
                    x={selected.x}
                    y={selected.y}
                    prev={prevPoint ?? { x: 0.05, y: 6 / 7 }}
                    next={nextPoint}
                    disabled={busy}
                    dataUi="gallery.videoReview.cursorMotionPointSchematic"
                    onCommit={(patch) => updatePointPosition(selected.id, patch)}
                  />
                  <DraftNumericRow
                    label={translate('gallery.videoReview.cursorMotionPointX')}
                    value={selected.x * 100}
                    min={0}
                    max={100}
                    step={1}
                    precision={1}
                    rangePresentation="field"
                    unit="%"
                    onChange={(value) => updatePointPosition(selected.id, { x: value / 100 })}
                  />
                  <DraftNumericRow
                    label={translate('gallery.videoReview.cursorMotionPointY')}
                    value={selected.y * 100}
                    min={0}
                    max={100}
                    step={1}
                    precision={1}
                    rangePresentation="field"
                    unit="%"
                    onChange={(value) => updatePointPosition(selected.id, { y: value / 100 })}
                  />
                  {canEditSelectedPointTime ? (
                    <DraftNumericRow
                      label={translate('gallery.videoReview.timePosition')}
                      value={m.start + selected.at * span}
                      min={m.start + (prevPoint.at + MIN_FOCUS_KEY_GAP) * span}
                      max={m.start + (nextPoint.at - MIN_FOCUS_KEY_GAP) * span}
                      step={0.05}
                      precision={2}
                      stepperPlacement="sides"
                      unit="s"
                      disabled={busy}
                      onChange={(nextTime) => {
                        editor.movePoint(m.id, selected.id, (nextTime - m.start) / span);
                      }}
                    />
                  ) : null}
                </div>
              </ReviewDetails>
              {nextPoint ? (
                <ReviewDetails
                  level="group"
                  preferenceId="gallery.videoReview.cursorMotionPointTransition"
                  label={`${animationLabel} · ${transitionLabel}`}
                  initiallyOpen
                >
                  <div
                    data-ui="gallery.videoReview.cursorMotionPointEasing"
                    className="sniptale-parameter-stack min-w-0"
                  >
                    <CursorCurveSchematic curve={selected.easing ?? m.easing} />
                    <SegmentedRow<CursorMotionPointEasing>
                      columns={3}
                      layout="stacked"
                      ariaLabel={translate('gallery.videoReview.focusCurveType')}
                      label={translate('gallery.videoReview.focusCurveType')}
                      value={selected.easing ?? m.easing}
                      options={[
                        {
                          value: 'linear',
                          label: translate('gallery.videoReview.cursorMotionLinear'),
                        },
                        {
                          value: 'smooth',
                          label: translate('gallery.videoReview.cursorMotionSmooth'),
                        },
                        {
                          value: 'hold',
                          label: translate('gallery.videoReview.focusKeyHold'),
                        },
                      ]}
                      onChange={(easing) => editor.updatePointEasing(m.id, selected.id, easing)}
                    />
                  </div>
                </ReviewDetails>
              ) : null}
            </div>
            {canDeleteSelectedPoint ? (
              <ReviewButton
                label={translate('gallery.videoReview.cursorMotionDeletePoint')}
                onClick={() => editor.deletePoint(m.id, selected.id)}
                className={`${reviewDeleteButtonClassName} review-inspector-parameter-command justify-start`}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>{translate('gallery.videoReview.cursorMotionDeletePoint')}</span>
              </ReviewButton>
            ) : null}
          </fieldset>
        </ReviewInspectorDetailDrawer>
      ) : null}
    </fieldset>
  );
}
export function ReviewCursorMotionAdd({
  editor,
  busy,
}: {
  editor: ReviewCursorMotionEditor;
  busy: boolean;
}) {
  return (
    <ReviewButton
      trackTool
      label={translate('gallery.videoReview.cursorMotionAdd')}
      toolbarLabel={translate('gallery.videoReview.cursorMotionAdd')}
      disabled={busy || !editor.canAdd}
      onClick={editor.add}
      className={reviewIconButtonClassName}
    >
      <MousePointer2 size={16} aria-hidden="true" />
    </ReviewButton>
  );
}

export function ReviewCursorMotionAddPoint({
  editor,
  busy,
}: {
  editor: ReviewCursorMotionEditor;
  busy: boolean;
}) {
  return (
    <ReviewButton
      trackTool
      data-ui="gallery.videoReview.cursorMotionAddPoint"
      label={translate('gallery.videoReview.cursorMotionAddPoint')}
      toolbarLabel={translate('gallery.videoReview.cursorMotionAddPoint')}
      disabled={busy || !editor.canAddPoint}
      onClick={editor.addPoint}
      className={reviewIconButtonClassName}
    >
      <CirclePlus size={16} aria-hidden="true" />
    </ReviewButton>
  );
}
