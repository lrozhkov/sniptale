import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import type { QuickEditSourceAppearance } from '../../features/video/review/advanced/source-style';
import type {
  QuickEditCameraSceneInput,
  QuickEditSourceStyle,
} from '../../features/video/review/advanced/types';
import { projectReviewWebcam } from '../../features/video/review/timeline-placement';
import {
  addAnchoredReviewWebcamPosition,
  anchorReviewWebcam,
  hasReviewWebcamAnchors,
  moveAnchoredReviewWebcamPosition,
  reviewWebcamAuthoringDisplay,
  reviewWebcamDisplayHiddenRanges,
  reviewWebcamDisplayPositions,
  reviewWebcamWorkFitsSegments,
  setAnchoredReviewWebcamTransition,
  setReviewWebcamDisplayHiddenRange,
} from '../../features/video/review/webcam-anchors';
import {
  reviewSegmentResultTime,
  type ReviewTimeSegment,
} from '../../features/video/review/time-segment';
import { reviewInsertionRange, reviewInsertionTarget } from './range-placement';
import {
  reviewCommandInsertion,
  type ReviewCommandContext,
  type ReviewCommandPort,
} from './command-context';
import {
  buildReviewCameraTimeMap,
  createReviewDisplayMap,
  usesIndependentReviewCameraTime,
} from '../../features/video/review/timeline';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createQuickEditWebcam,
  quickEditWebcamCropAt,
  moveQuickEditWebcamPosition,
  type QuickEditWebcamCrop,
  parseQuickEditWebcam,
  quickEditWebcamBounds,
  type QuickEditWebcam,
  type QuickEditWebcamPlacement,
  type QuickEditWebcamPosition,
} from '../../features/video/review/advanced/webcam';
import {
  DEFAULT_CAMERA_SPLIT_FRAMING,
  type CameraSplitFraming,
  isCameraScreenBehavior,
  cameraSplitPanels,
  type CameraScreenBehavior,
  type CameraSplitSide,
} from '../../features/video/project/camera/split';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import {
  attachReviewWebcam,
  findReviewWebcam,
  recoverReviewWebcam,
} from '../../workflows/video-review/webcam-source';
import type { useReviewAdvanced } from './use-advanced';
import type { LoadedReview } from './use-session';

type ReviewWebcamSelection = Extract<
  ReviewSelection,
  {
    kind: 'webcam' | 'webcam-position' | 'webcam-hidden';
  }
>;

/** Deletion retains camera bytes through history; intervals and placements never delete main time. */
export function removeReviewWebcamItem(
  camera: QuickEditWebcam,
  selection: ReviewWebcamSelection
): QuickEditWebcam {
  if (selection.kind === 'webcam') return { ...camera, enabled: false };
  if (selection.kind === 'webcam-position')
    return { ...camera, positions: camera.positions.filter((item) => item.id !== selection.id) };
  return {
    ...camera,
    hiddenRanges: camera.hiddenRanges.filter((item) => item.id !== selection.id),
  };
}

function setReviewWebcamSplit(
  camera: QuickEditWebcam,
  positionId: string | undefined,
  split: CameraSplitSide | null
): QuickEditWebcam {
  if (positionId)
    return {
      ...camera,
      positions: camera.positions.map((position) =>
        position.id === positionId
          ? {
              ...position,
              split,
              ...(split ? { screenBehavior: position.screenBehavior ?? 'shrink' } : {}),
            }
          : position
      ),
    };
  return split
    ? { ...camera, split, screenBehavior: camera.screenBehavior ?? 'shrink' }
    : { ...camera, split: undefined };
}

type WebcamEditorArgs = {
  commands: ReviewCommandPort;
  session: LoadedReview['session'];
  advanced: ReturnType<typeof useReviewAdvanced>;
  scene: { width: number; height: number };
  sourceDuration: number;
  time: number;
  sourceTime?: number;
  previewSource?: {
    file: ReviewOriginal;
    time: number;
    resultTime: number;
    layout: QuickEditCameraSceneInput & QuickEditSourceAppearance;
    styles?: readonly QuickEditSourceStyle[] | undefined;
    segments: readonly ReviewTimeSegment[];
  };
  playing?: boolean;
  segments?: readonly ReviewTimeSegment[];
  display?: ReturnType<typeof createReviewDisplayMap>;
  insertionRange?: { start: number; end: number } | null;
  sourceInsertionRange?: { start: number; end: number } | null;
  selection: ReviewSelection;
  select(
    selection: ReviewSelection,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  pause(): void;
  seek(time: number): void;
  seekSource?(time: number): void;
  seekResult?(time: number): void;
  allowed(): boolean;
};

function canResizeHiddenCameraRange(
  camera: QuickEditWebcam | undefined,
  id: string,
  range: { start: number; end: number },
  duration: number
) {
  return (
    !!camera?.enabled &&
    camera.hiddenRanges.some((item) => item.id === id) &&
    canPlaceHiddenCameraRange(camera.hiddenRanges, range, duration, id)
  );
}

function canPlaceHiddenCameraRange(
  ranges: QuickEditWebcam['hiddenRanges'],
  range: { start: number; end: number },
  duration: number,
  id?: string
) {
  return (
    Number.isFinite(range.start) &&
    Number.isFinite(range.end) &&
    range.start >= 0 &&
    range.end <= duration &&
    range.end - range.start >= 0.001 &&
    !ranges.some((item) => item.id !== id && item.start < range.end && item.end > range.start)
  );
}

type WebcamDisplayMap = ReturnType<typeof reviewWebcamAuthoringDisplay>;
type InsertionRange = { start: number; end: number };

function cameraForAuthoredEditing(
  camera: QuickEditWebcam | undefined,
  segments: readonly ReviewTimeSegment[] | undefined
) {
  if (!camera || !segments || hasReviewWebcamAnchors(camera)) return camera;
  const independent = usesIndependentReviewCameraTime(segments);
  const temporalBoundary = camera.timeDomain === 'result' ? 'cut' : 'freeze';
  if (!independent && !segments.some(({ kind }) => kind === temporalBoundary)) return camera;
  const anchored = anchorReviewWebcam(camera, segments);
  if (!anchored || !reviewWebcamWorkFitsSegments(anchored, segments)) return camera;
  return independent && anchored.timeDomain !== 'result'
    ? { ...anchored, timeDomain: 'result' as const }
    : anchored;
}

function editsInDisplay(camera: QuickEditWebcam, display: WebcamDisplayMap) {
  return (
    display.cameraTimeline !== undefined ||
    hasReviewWebcamAnchors(camera) ||
    (camera.timeDomain === 'result' &&
      camera.positions.length === 0 &&
      camera.hiddenRanges.length === 0 &&
      display.parts.some(({ segment }) => segment.kind === 'cut'))
  );
}

function displayInsertion(
  display: WebcamDisplayMap,
  sourceTime: number | null,
  resultTime: number | null,
  sourceRange?: InsertionRange | null,
  resultRange?: InsertionRange | null
) {
  const source = sourceTime === null ? null : display.sourceToDisplay(sourceTime);
  const underCut =
    source !== null &&
    display.parts.some(
      ({ segment, start, end }) => segment.kind === 'cut' && source >= start && source < end
    );
  const time = underCut || resultTime === null ? source : display.resultToDisplay(resultTime);
  if (time === null) return null;
  const range =
    sourceRange && sourceRange.start < sourceRange.end
      ? {
          start: display.sourceToDisplay(sourceRange.start),
          end: display.sourceToDisplay(sourceRange.end, 'end'),
        }
      : resultRange
        ? {
            start: display.resultToDisplay(resultRange.start),
            end: display.resultToDisplay(resultRange.end, 'end'),
          }
        : null;
  return { time, duration: display.duration, range };
}

function resolveWebcamPositionResultTime(
  camera: QuickEditWebcam,
  id: string,
  segments: readonly ReviewTimeSegment[] | undefined,
  display: WebcamDisplayMap | undefined
): number | null {
  if (hasReviewWebcamAnchors(camera)) {
    if (!display) return null;
    const position = reviewWebcamDisplayPositions(camera, display).find((item) => item.id === id);
    if (!position) return null;
    const part = display.parts.find(
      ({ start, end }) =>
        position.time >= start &&
        (position.time < end || (end === display.duration && position.time <= end))
    );
    if (
      part?.segment.kind === 'cut' ||
      (part?.segment.kind === 'freeze' && part.segment.resultEnd <= part.segment.resultStart)
    )
      return null;
    return display.displayToResult(position.time);
  }
  if (camera.timeDomain === 'result') {
    const projected = projectReviewWebcam(camera, segments) ?? camera;
    return projected.positions.find((item) => item.id === id)?.time ?? null;
  }
  const position = camera.positions.find((item) => item.id === id);
  if (!position) return null;
  if (!segments?.length) return position.time;
  const last = segments.at(-1);
  const segment = segments.find(
    (part) =>
      part.kind !== 'freeze' &&
      position.time >= part.sourceStart &&
      (position.time < part.sourceEnd || (part === last && position.time <= part.sourceEnd))
  );
  if (!segment || segment.kind === 'cut') return null;
  return reviewSegmentResultTime(segment, position.time);
}

/** Pure domain move shared between drag draft preview and committed webcam position moves. */
export function moveReviewWebcamPosition(
  stored: QuickEditWebcam,
  id: string,
  time: number,
  options: {
    sourceDuration: number;
    segments?: readonly ReviewTimeSegment[] | undefined;
    display?: ReturnType<typeof createReviewDisplayMap> | undefined;
  }
): {
  camera: QuickEditWebcam;
  authoredDisplay: WebcamDisplayMap | undefined;
  anchored: boolean;
} | null {
  const { sourceDuration, segments, display: sceneDisplay } = options;
  const authored = cameraForAuthoredEditing(stored, segments) ?? stored;
  const authoredDisplay = sceneDisplay && reviewWebcamAuthoringDisplay(sceneDisplay, segments);
  const anchored = authoredDisplay
    ? editsInDisplay(authored, authoredDisplay)
    : hasReviewWebcamAnchors(authored);
  const editable = anchored ? authored : (projectReviewWebcam(stored, segments) ?? stored);
  const moved = hasReviewWebcamAnchors(editable)
    ? authoredDisplay
      ? moveAnchoredReviewWebcamPosition(editable, authoredDisplay, id, time)
      : editable
    : moveQuickEditWebcamPosition(editable, id, time, sourceDuration);
  if (moved === editable) return null;
  const parsed = parseQuickEditWebcam(moved, { allowAnchors: anchored });
  if (!parsed) return null;
  return { camera: parsed, authoredDisplay, anchored };
}

/** Authored camera edits use the existing history writer and selection authority. */
export function useReviewWebcamEditor(args: WebcamEditorArgs) {
  const storedCamera = args.advanced.advanced.webcam;
  const cameraTimeline = args.advanced.advanced.cameraTimeline ?? args.segments;
  const camera = projectReviewWebcam(storedCamera, cameraTimeline);
  const authoredCamera = useMemo(
    () => cameraForAuthoredEditing(storedCamera, cameraTimeline),
    [storedCamera, cameraTimeline]
  );
  const authoredDisplay = useMemo(() => {
    if (!authoredCamera || !args.display) return undefined;
    const display = reviewWebcamAuthoringDisplay(args.display, cameraTimeline);
    return editsInDisplay(authoredCamera, display) ? display : undefined;
  }, [authoredCamera, args.display, cameraTimeline]);
  const editableCamera = authoredDisplay ? authoredCamera : camera;
  const authoredPositions = useMemo(
    () =>
      authoredCamera && authoredDisplay
        ? reviewWebcamDisplayPositions(authoredCamera, authoredDisplay)
        : undefined,
    [authoredCamera, authoredDisplay]
  );
  const authoredHiddenRanges = useMemo(
    () =>
      authoredCamera && authoredDisplay
        ? reviewWebcamDisplayHiddenRanges(authoredCamera, authoredDisplay)
        : undefined,
    [authoredCamera, authoredDisplay]
  );
  const latest = useRef(args);
  latest.current = args;
  const acquisition = useReviewWebcamAcquisition(args);

  const mutate = (
    update: (camera: QuickEditWebcam, display?: WebcamDisplayMap) => QuickEditWebcam,
    context?: ReviewCommandContext
  ) => {
    if (!latest.current.allowed() || acquisition.busy()) return;
    latest.current.advanced.setWebcam((current) => {
      if (!current) return undefined;
      const segments = context
        ? buildReviewCameraTimeMap(context.scope.sourceDuration, context.document.edits)
        : (latest.current.advanced.advanced.cameraTimeline ?? latest.current.segments);
      const authored = cameraForAuthoredEditing(current, segments) ?? current;
      const sceneDisplay = latest.current.display;
      const display = sceneDisplay && reviewWebcamAuthoringDisplay(sceneDisplay, segments);
      const anchored = display
        ? editsInDisplay(authored, display)
        : hasReviewWebcamAnchors(authored);
      const editable = anchored ? authored : (projectReviewWebcam(current, segments) ?? current);
      return parseQuickEditWebcam(update(editable, display), { allowAnchors: anchored }) ?? current;
    });
  };
  const choose = (
    selection: ReviewWebcamSelection,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    if (!latest.current.allowed()) return;
    if (context) {
      if (intent) latest.current.select(selection, context, intent);
      else latest.current.select(selection, context);
      return;
    }
    const captured = args.commands.capture();
    if (captured)
      args.commands.admit(captured, (accepted) => {
        if (intent) latest.current.select(selection, accepted, intent);
        else latest.current.select(selection, accepted);
      });
  };
  const insertion = (context: ReviewCommandContext, editing = true) => {
    const segments = buildReviewCameraTimeMap(context.scope.sourceDuration, context.document.edits);
    const camera = projectReviewWebcam(context.advanced.webcam, segments);
    const placement = reviewCommandInsertion(
      context,
      camera?.timeDomain === 'result' ? 'result' : 'source'
    );
    const authored = editing
      ? cameraForAuthoredEditing(context.advanced.webcam, segments)
      : undefined;
    if (authored && camera) {
      const display = reviewWebcamAuthoringDisplay(
        createReviewDisplayMap(context.scope.sourceDuration, context.document.edits),
        segments
      );
      if (editsInDisplay(authored, display)) {
        const source = reviewCommandInsertion(context, 'source');
        const target = displayInsertion(
          display,
          source?.time ?? null,
          placement?.time ?? null,
          source?.range,
          placement?.range
        );
        return target ? { camera, authored, display, placement: target } : null;
      }
    }
    return camera && placement ? { camera, placement } : null;
  };
  const compatible = (context: ReviewCommandContext) =>
    args.commands.isCurrent(
      context,
      'temporal',
      (current) =>
        JSON.stringify(current.advanced.webcam) === JSON.stringify(context.advanced.webcam)
    );
  const admitInsertion = (
    run: (current: NonNullable<ReturnType<typeof insertion>>, context: ReviewCommandContext) => void
  ) => {
    const context = args.commands.capture();
    if (!context) return;
    args.commands.admit(context, (accepted) => {
      if (!compatible(accepted)) return;
      const current = insertion(accepted);
      if (current) run(current, accepted);
    });
  };
  const toggle = async () => {
    if (!latest.current.allowed() || acquisition.busy()) return;
    if (!camera) return acquisition.attach();
    mutate((current) => ({ ...current, enabled: !current.enabled }));
    if (!camera.enabled) choose({ kind: 'webcam' }, undefined, { kind: 'preserve' });
  };
  const selectedPosition = (authoredPositions ?? editableCamera?.positions)?.find(
    (item) => args.selection.kind === 'webcam-position' && item.id === args.selection.id
  );
  const hidden = (authoredHiddenRanges ?? editableCamera?.hiddenRanges)?.find(
    (item) => args.selection.kind === 'webcam-hidden' && item.id === args.selection.id
  );
  const authoredPlacement = selectedPosition?.placement ?? camera?.placement;
  const split = selectedPosition ? (selectedPosition.split ?? null) : (camera?.split ?? null);
  const splitFraming = (selectedPosition ?? camera)?.splitFraming ?? DEFAULT_CAMERA_SPLIT_FRAMING;
  const editSplitFraming = (update: (framing: CameraSplitFraming) => CameraSplitFraming) =>
    mutate((current) =>
      selectedPosition
        ? {
            ...current,
            positions: current.positions.map((item) =>
              item.id === selectedPosition.id
                ? {
                    ...item,
                    splitFraming: update(item.splitFraming ?? DEFAULT_CAMERA_SPLIT_FRAMING),
                  }
                : item
            ),
          }
        : { ...current, splitFraming: update(current.splitFraming ?? DEFAULT_CAMERA_SPLIT_FRAMING) }
    );
  const placement =
    camera && authoredPlacement
      ? quickEditWebcamBounds(authoredPlacement, args.scene, camera.appearance.shape)
      : undefined;
  const canHide = (range: { start: number; end: number }, replace = false) =>
    !!camera &&
    canPlaceHiddenCameraRange(
      authoredHiddenRanges ?? camera.hiddenRanges,
      range,
      authoredDisplay?.duration ?? args.sourceDuration,
      replace ? hidden?.id : undefined
    );
  const currentInsertion = authoredDisplay
    ? displayInsertion(
        authoredDisplay,
        args.sourceTime ?? null,
        args.time,
        args.sourceInsertionRange,
        args.insertionRange
      )
    : { time: args.time, duration: args.sourceDuration, range: args.insertionRange };
  const addPositionTime = currentInsertion
    ? (reviewInsertionTarget(currentInsertion.time, currentInsertion.range)?.start ??
      currentInsertion.time)
    : args.time;
  const updateHiddenRange = (
    id: string,
    range: { start: number; end: number },
    options?: { context?: ReviewCommandContext; existing?: true }
  ) => {
    mutate((camera, display) => {
      const anchored = display && editsInDisplay(camera, display);
      const ranges = anchored
        ? reviewWebcamDisplayHiddenRanges(camera, display)
        : camera.hiddenRanges;
      const duration = anchored ? display.duration : latest.current.sourceDuration;
      if (options?.existing && (!camera.enabled || !ranges.some((item) => item.id === id)))
        return camera;
      if (!canPlaceHiddenCameraRange(ranges, range, duration, id)) return camera;
      if (
        ranges.some(
          (item) => item.id === id && item.start === range.start && item.end === range.end
        )
      )
        return camera;
      if (anchored) return setReviewWebcamDisplayHiddenRange(camera, display, id, range);
      return {
        ...camera,
        hiddenRanges: [
          ...camera.hiddenRanges.filter((item) => item.id !== id),
          { id, ...range },
        ].sort((a, b) => a.start - b.start),
      };
    }, options?.context);
  };
  return {
    hideRange: currentInsertion
      ? reviewInsertionRange({
          ...currentInsertion,
          seconds: 2,
          occupied: authoredHiddenRanges ?? camera?.hiddenRanges,
        })
      : null,
    addHidden: () => {
      if (!latest.current.allowed() || acquisition.busy()) return;
      admitInsertion((current, accepted) => {
        const hideRange = reviewInsertionRange({
          ...current.placement,
          seconds: 2,
          occupied: current.display
            ? reviewWebcamDisplayHiddenRanges(current.authored, current.display)
            : current.camera.hiddenRanges,
        });
        if (!hideRange) return;
        const id = crypto.randomUUID();
        updateHiddenRange(id, hideRange, { context: accepted });
        choose({ kind: 'webcam-hidden', id }, accepted, { kind: 'preserve' });
      });
    },
    camera,
    ...(authoredPositions
      ? { authoredPositions, authoredPositionDuration: authoredDisplay!.duration }
      : {}),
    ...(authoredHiddenRanges ? { authoredHiddenRanges } : {}),
    pending: acquisition.pending,
    failed: acquisition.failed,
    candidate: acquisition.candidate,
    time: args.time,
    addPositionTime,
    sourceTime: args.sourceTime ?? args.time,
    duration: args.sourceDuration,
    available: !!camera || !!acquisition.candidate,
    retry: acquisition.retry,
    resourceAttempt: acquisition.attempt,
    toggle,
    selection: args.selection,
    selectedPosition,
    hidden,
    placement,
    cropPlacement: split ? cameraSplitPanels(split, undefined, splitFraming).camera : placement,
    splitFraming,
    previewSource: args.previewSource,
    playing: args.playing ?? false,
    setSplitRatio: (ratio: CameraSplitFraming['ratio']) =>
      editSplitFraming((framing) => ({ ...framing, ratio })),
    setScreenPan: (axis: 'x' | 'y', value: number) =>
      editSplitFraming((framing) => ({
        ...framing,
        screenPan: { ...framing.screenPan, [axis]: value },
      })),
    screenBehavior: selectedPosition ? selectedPosition.screenBehavior : camera?.screenBehavior,
    setScreenBehavior: (behavior: CameraScreenBehavior) => {
      if (!isCameraScreenBehavior(behavior)) return;
      mutate((current) =>
        selectedPosition
          ? {
              ...current,
              positions: current.positions.map((item) =>
                item.id === selectedPosition.id ? { ...item, screenBehavior: behavior } : item
              ),
            }
          : { ...current, screenBehavior: behavior }
      );
    },
    split,
    scene: args.scene,
    crop:
      selectedPosition?.crop ??
      (camera
        ? {
            zoom: camera.appearance.zoom,
            panX: camera.appearance.panX,
            panY: camera.appearance.panY,
          }
        : undefined),
    setCrop: (crop: QuickEditWebcamCrop) =>
      mutate((current) => frameReviewWebcam(current, selectedPosition?.id, { crop })),
    movePosition: (id: string, time: number): number | null => {
      if (!latest.current.allowed() || acquisition.busy()) return null;
      const ui = latest.current.advanced.readCurrent?.().ui ?? latest.current.advanced.advanced.ui;
      if (ui.lockedTracks?.webcam) return null;
      const stored =
        latest.current.advanced.readCurrentContent?.().webcam ??
        latest.current.advanced.advanced.webcam;
      if (!stored) return null;
      const segments = latest.current.advanced.advanced.cameraTimeline ?? latest.current.segments;
      const moved = moveReviewWebcamPosition(stored, id, time, {
        sourceDuration: latest.current.sourceDuration,
        segments,
        display: latest.current.display,
      });
      if (!moved) return null;
      const acceptedTime = resolveWebcamPositionResultTime(
        moved.camera,
        id,
        segments,
        moved.authoredDisplay
      );
      let applied = false;
      mutate((current, currentDisplay) => {
        const { sourceDuration } = latest.current;
        const next = hasReviewWebcamAnchors(current)
          ? currentDisplay
            ? moveAnchoredReviewWebcamPosition(current, currentDisplay, id, time)
            : current
          : moveQuickEditWebcamPosition(current, id, time, sourceDuration);
        if (next !== current) applied = true;
        return next;
      });
      if (!applied) return null;
      if (acceptedTime !== null) (latest.current.seekResult ?? latest.current.seek)(acceptedTime);
      return acceptedTime;
    },
    setPositionTransition: (id: string, transition: QuickEditWebcamPosition['transition']) =>
      mutate((current, display) => {
        if (hasReviewWebcamAnchors(current))
          return display
            ? setAnchoredReviewWebcamTransition(current, display, id, transition)
            : current;
        return {
          ...current,
          positions: current.positions.map((item) =>
            item.id === id ? { ...item, transition } : item
          ),
        };
      }),
    select: choose,
    selectVisible: () => {
      const context = args.commands.capture();
      if (!context) return;
      args.commands.admit(context, (accepted) => {
        const current = insertion(accepted, false);
        if (!current) return;
        const position = current.camera.positions.findLast(
          (item) => item.time <= current.placement.time
        );
        choose(
          position ? { kind: 'webcam-position', id: position.id } : { kind: 'webcam' },
          accepted
        );
      });
    },
    patch: (patch: Partial<QuickEditWebcam>) =>
      mutate((current) =>
        (patch.positions || patch.hiddenRanges) && hasReviewWebcamAnchors(current)
          ? current
          : { ...current, ...patch }
      ),
    place: (placement: QuickEditWebcamPlacement) =>
      mutate((current) => frameReviewWebcam(current, selectedPosition?.id, { placement })),
    setSplit: (split: CameraSplitSide | null) =>
      mutate((current) => setReviewWebcamSplit(current, selectedPosition?.id, split)),
    addPosition: () => {
      if (!latest.current.allowed()) return;
      admitInsertion((current, accepted) => {
        const camera = current.camera;
        const time =
          Math.round(
            (reviewInsertionTarget(current.placement.time, current.placement.range)?.start ??
              current.placement.time) * 1000
          ) / 1000;
        if (time < 0.001 || time >= current.placement.duration) return;
        const positions = current.display
          ? reviewWebcamDisplayPositions(current.authored, current.display)
          : camera.positions;
        const existing = positions.find((item) => item.time === time);
        if (existing) {
          choose({ kind: 'webcam-position', id: existing.id }, accepted, { kind: 'preserve' });
          return;
        }
        const id = crypto.randomUUID();
        mutate((editable) => {
          const previous = positions.findLast((item) => item.time <= time);
          const behavior = previous ? previous.screenBehavior : editable.screenBehavior;
          const inheritedFraming = (previous ?? editable).splitFraming;
          const position = {
            id,
            time,
            placement: previous?.placement ?? editable.placement,
            split: previous ? (previous.split ?? null) : (editable.split ?? null),
            ...(behavior ? { screenBehavior: behavior } : {}),
            ...(inheritedFraming ? { splitFraming: inheritedFraming } : {}),
            crop:
              (current.display ? previous?.crop : undefined) ??
              quickEditWebcamCropAt(
                camera,
                current.display ? current.display.displayToResult(time) : time
              ),
            transition: { type: 'ease-in-out' as const, duration: 0.5 },
          };
          if (current.display)
            return addAnchoredReviewWebcamPosition(editable, current.display, position);
          return {
            ...editable,
            positions: [...editable.positions, position].sort((a, b) => a.time - b.time),
          };
        }, accepted);
        choose({ kind: 'webcam-position', id }, accepted, { kind: 'preserve' });
      });
    },
    navigate: (id: string | null) => {
      const target = editableCamera?.positions.find((item) => item.id === id);
      choose(target ? { kind: 'webcam-position', id: target.id } : { kind: 'webcam' });
    },
    canHide,
    canResizeHidden: (id: string, range: { start: number; end: number }) =>
      latest.current.allowed() &&
      !acquisition.busy() &&
      canResizeHiddenCameraRange(
        authoredHiddenRanges && camera
          ? { ...camera, hiddenRanges: authoredHiddenRanges }
          : latest.current.advanced.advanced.webcam,
        id,
        range,
        authoredDisplay?.duration ?? args.sourceDuration
      ),
    resizeHidden: (id: string, range: { start: number; end: number }) =>
      updateHiddenRange(id, range, { existing: true }),
    hide: (range: { start: number; end: number }, replace = false) => {
      if (!canHide(range, replace)) return;
      const id = (replace ? hidden?.id : undefined) ?? crypto.randomUUID();
      updateHiddenRange(id, range);
      choose({ kind: 'webcam-hidden', id }, undefined, { kind: 'preserve' });
    },
    remove: () => {
      if (!latest.current.allowed() || acquisition.busy()) return;
      if (
        args.selection.kind === 'webcam' ||
        args.selection.kind === 'webcam-position' ||
        args.selection.kind === 'webcam-hidden'
      ) {
        const selection = args.selection;
        mutate((current) => removeReviewWebcamItem(current, selection));
        latest.current.select({ kind: 'none' });
      }
    },
  };
}

/** Discovery and private resource admission have one abort/commit lifecycle. */
function useReviewWebcamAcquisition(
  args: Pick<
    WebcamEditorArgs,
    'session' | 'advanced' | 'scene' | 'select' | 'pause' | 'allowed' | 'previewSource'
  >
) {
  const latest = useRef(args);
  latest.current = args;
  const assetId = args.advanced.advanced.webcam?.assetId;
  const [candidate, setCandidate] = useState<Awaited<ReturnType<typeof findReviewWebcam>>>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [attempt, retry] = useState(0);
  const acquisition = useRef<AbortController | null>(null);
  const discoveredSession = useRef<WebcamEditorArgs['session'] | null>(null);
  const automatic = useRef({ session: args.session, attempted: false });
  if (automatic.current.session !== args.session)
    automatic.current = { session: args.session, attempted: false };
  // The project owner discovers and attaches paired recordings exactly once.
  const { aggregateId, sourceMediaId, formatVersion } =
    args.session.getSnapshot().snapshot.workspace;
  // A grouped camera belongs to a sequence track. Reopening or removing it must not
  // also create a private webcam attachment through the earlier single-video path.
  const discover =
    formatVersion !== 5 &&
    formatVersion !== 7 &&
    (!args.previewSource || !('url' in args.previewSource.file));
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    setCandidate(null);
    if (discover && !assetId) {
      void findReviewWebcam(aggregateId, abort.signal, sourceMediaId).then(
        (value) => {
          if (!abort.signal.aborted) {
            discoveredSession.current = args.session;
            setCandidate(value);
          }
        },
        () => {
          if (!abort.signal.aborted) setFailed(true);
        }
      );
    }
    return () => abort.abort();
  }, [args.session, aggregateId, sourceMediaId, assetId, attempt, discover]);
  useEffect(() => {
    setPending(false);
    return () => {
      acquisition.current?.abort();
      acquisition.current = null;
    };
  }, [args.session, aggregateId]);

  const attach = async (recoverAssetId?: string, automatically = false) => {
    if (!latest.current.allowed() || acquisition.current) return;
    if ((!candidate || discoveredSession.current !== args.session) && !recoverAssetId) return;
    automatic.current.attempted = true;
    const abort = new AbortController();
    acquisition.current = abort;
    setPending(true);
    setFailed(false);
    latest.current.pause();
    const assertCurrentTarget = () => {
      abort.signal.throwIfAborted();
      if (
        !latest.current.allowed() ||
        latest.current.session !== args.session ||
        latest.current.session.getSnapshot().snapshot.workspace.aggregateId !== aggregateId ||
        (automatically && !canAutomaticallyAttachWebcam(latest.current))
      )
        throw new Error('Camera attachment target changed.');
    };
    try {
      let adoptedAssetId = recoverAssetId;
      if (!adoptedAssetId && failed && args.session.hasPendingOriginal()) {
        await args.session.saveBuffered();
        assertCurrentTarget();
        adoptedAssetId = args.session.getSnapshot().document.advancedContent.webcam?.assetId;
      }
      if (adoptedAssetId) {
        await recoverReviewWebcam(adoptedAssetId, abort.signal);
        if (!abort.signal.aborted) retry((value) => value + 1);
      } else
        await attachReviewWebcam({
          aggregateId,
          ...(sourceMediaId ? { sourceMediaId } : {}),
          mediaId: candidate!.id,
          signal: abort.signal,
          assertCurrentTarget,
          attach: async (assetId, source) => {
            await latest.current.advanced.flush();
            assertCurrentTarget();
            const before = args.session.getSnapshot().document.advancedContent;
            if (before.webcam) throw new Error('Camera already attached.');
            await args.session.commitDurable({
              id: crypto.randomUUID(),
              at: Date.now(),
              target: 'advancedContent',
              before,
              after: {
                ...before,
                webcam: createQuickEditWebcam(assetId, source, latest.current.scene),
              },
            });
          },
        });
      if (!abort.signal.aborted && !recoverAssetId && !automatically) {
        if (latest.current.advanced.advanced.ui.tracks.webcam === false)
          await latest.current.advanced.setTrackVisibility('webcam', true);
        latest.current.select({ kind: 'webcam' }, undefined, { kind: 'preserve' });
      }
    } catch {
      if (!abort.signal.aborted) setFailed(true);
    } finally {
      if (acquisition.current === abort) acquisition.current = null;
      if (!abort.signal.aborted) setPending(false);
    }
  };
  useEffect(() => {
    if (
      candidate &&
      discoveredSession.current === args.session &&
      !automatic.current.attempted &&
      canAutomaticallyAttachWebcam(args)
    )
      void attach(undefined, true);
  });
  return {
    candidate,
    failed,
    pending,
    busy: () => !!acquisition.current,
    attempt,
    attach: () => attach(),
    retry: () => {
      if (assetId) return attach(assetId);
      if (candidate) return attach();
      automatic.current.attempted = false;
      setFailed(false);
      retry((value) => value + 1);
    },
  };
}

function canAutomaticallyAttachWebcam(
  args: Pick<WebcamEditorArgs, 'session' | 'advanced' | 'allowed'>
) {
  const { webcam, ui } = args.advanced.advanced;
  return (
    args.allowed() &&
    !args.session.hasPendingOriginal() &&
    ui.mode === 'advanced' &&
    !ui.modeSelectionPending &&
    ui.tracks.webcam !== false &&
    !webcam &&
    !args.session
      .getSnapshot()
      .snapshot.workspace.history.some(
        (operation) =>
          operation.target === 'advancedContent' &&
          (!!operation.before.webcam || !!operation.after.webcam)
      )
  );
}

/** Framing updates target one anchor or the base without rewriting timing or the other frame properties. */
function frameReviewWebcam(
  camera: QuickEditWebcam,
  id: string | undefined,
  patch: { placement?: QuickEditWebcamPlacement; crop?: QuickEditWebcamCrop }
): QuickEditWebcam {
  if (id)
    return {
      ...camera,
      positions: camera.positions.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    };
  return {
    ...camera,
    placement: patch.placement ?? camera.placement,
    appearance: patch.crop ? { ...camera.appearance, ...patch.crop } : camera.appearance,
  };
}
