import { GraphicsRowContext } from './sequence-rows';
import { sequenceRanges } from './graphic-lane-layout';
import { useSequenceExecution } from './use-sequence';
import { GraphicsPicker, type GraphicsPoint } from './graphics-picker';
import {
  GraphicLaneLayoutContext,
  graphicRowsEqual,
  packGraphicLaneRows,
  projectGraphicFocusRegion,
  type GraphicFocusPreview,
  type GraphicLaneLayoutContextValue,
} from './graphic-lane-layout';
import { graphicIcons, graphicName, trackEffectLabel, type PrivacyMode } from './graphic-kind';
import { reviewFocusTrack } from '../../features/video/review/advanced/focus-layout';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import {
  projectReviewShapeOverviewKeys,
  ReviewKeyframeMarkers,
  type ReviewShapeOverviewKeyBucket,
} from './keyframe-markers';
import {
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  moveReviewVisualDisplayRange,
} from '../../features/video/review/visual-anchor';
import { reviewTimelineHint } from './timeline-hints';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import {
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
  type ReviewMagnetHighlight,
} from './timeline-magnets';
import { revealSelectedTrackItem, ReviewTrackVisibilityButton } from './track-row';
import { reviewTrackMetrics, ReviewTrackCuts, ReviewTrackRow } from './track-row';
import {
  useReviewGestureGuide,
  useReviewResizeBoundary,
  type ReviewKeyDragDraft,
} from './timeline-resize-guide';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import {
  createContext,
  useSyncExternalStore,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Eye, EyeOff, Group, Layers, Sticker, Scan, Type, Shapes } from 'lucide-react';
import { translate, useAppLocale } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  graphicAttachment,
  type ReviewAnnotationEffect,
  type ReviewAnnotationEffectSnapshot,
  type ReviewGraphicGroup,
  type ReviewShapeClip,
  type ReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/types';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import {
  reviewTimeLabel,
  reviewTimelineItemTone,
  reviewTimelineResizeHandleClassName,
  reviewTrackStatusButtonClassName,
} from './controls';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import {
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  reviewTimelineLaneTime,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import { ReviewTimelineLabel } from './timeline-label';
import type { ReviewTrackProjection } from './track-projection';

type Range = Pick<ReviewAnnotationEffect, 'start' | 'end' | 'timeDomain' | 'visualAnchor'>;
type ResultRange = Pick<Range, 'start' | 'end'>;
type TrackRange = Range & { result?: ResultRange; isText?: boolean; authoredDuration?: number };
type TimelineClip = TrackRange & {
  id: string;
  enabled: boolean;
  order: number;
  attachment?: ReviewAnnotationEffect['attachment'];
  graphic?: 'live' | 'text' | 'shape';
  privacyMode?: PrivacyMode;
  snapshotId?: string;
  text?: string;
  clipDuration?: number;
  overviewKeys?: readonly ReviewShapeOverviewKeyBucket[] | undefined;
};
type Drag = {
  id: string | null;
  before: TrackRange;
  after: TrackRange;
  edge: 'start' | 'end' | 'move' | 'draw';
  moved?: boolean;
  dragIntent?: ReviewTimelineDragIntent;
  x: number;
  latestX: number;
  bypass: boolean;
  width: number;
  node: HTMLDivElement;
  pointerId: number;
  ready: boolean;
  ended: boolean;
  admission?: ReturnType<typeof deferReviewGesture>;
};

type CurveStore = ReturnType<typeof useReviewAnnotationEffects>['curveSelection'];
type LayoutStore = {
  read(): { ids: readonly string[] } | null;
  subscribe(listener: () => void): () => void;
};
const emptyCurve = () => null;
const emptyLayout = () => null;
const idleSubscribe = () => () => {};
const EMPTY_FOCUS_REGIONS: readonly QuickEditZoomRegion[] = [];
const EMPTY_FOCUS_ROWS: ReadonlyMap<string, number> = new Map();
type TrackProps = {
  motion?: React.ReactNode;
  focusRegions?: readonly QuickEditZoomRegion[] | undefined;
  onSolo?: ((id: string) => () => void) | undefined;
  onSeekResult?: ((time: number) => void) | undefined;
  curveSelection?: CurveStore;
  layout?: LayoutStore | undefined;
  graphicGroups?: readonly ReviewGraphicGroup[] | undefined;
  instances: readonly ReviewAnnotationEffect[];
  shapeClips?: readonly ReviewShapeClip[] | undefined;
  textClips?: readonly ReviewAnnotationTextClip[] | undefined;
  snapshots: readonly ReviewAnnotationEffectSnapshot[];
  duration: number;
  time: number;
  enabled: boolean;
  busy: boolean;
  drawing?: boolean;
  onPlace?(range: { start: number; end?: number }, anchor: HTMLElement): void;
  compact?: boolean;
  projection?: ReviewTrackProjection;
  selectedId: string | null;
  snapTimes: readonly number[];
  beforeAction?: ReviewBeforeAction | undefined;
  onEnabled(enabled: boolean): void;
  onSelect(id: string): void;
  onAddKeyAtResultTime?: ((id: string, resultTime: number) => void) | undefined;
  onBegin(id: string): boolean;
  onPreview(range: Range): void;
  onCommit(): void | Promise<boolean>;
  onCancel(): void;
};

function boundedRange(
  before: Range,
  edge: Exclude<Drag['edge'], 'draw'>,
  delta: number,
  duration: number
): Range {
  if (edge === 'move') {
    const start = Math.max(
      0,
      Math.min(duration - (before.end - before.start), before.start + delta)
    );
    return { start, end: start + before.end - before.start };
  }
  if (edge === 'start')
    return {
      start: Math.max(0, Math.min(before.end - 0.001, before.start + delta)),
      end: before.end,
    };
  return {
    start: before.start,
    end: Math.min(duration, Math.max(before.start + 0.001, before.end + delta)),
  };
}

function proposeAnnotationRange(
  before: TrackRange,
  edge: Exclude<Drag['edge'], 'draw'>,
  target: number,
  displayDuration: number,
  projection: ReviewTrackProjection | undefined,
  moveAnchor: 'start' | 'end' = 'start'
): TrackRange | null {
  const boundary = edge === 'move' ? moveAnchor : edge;
  if (edge === 'move' && before.isText && before.authoredDuration !== undefined && projection) {
    const moved = moveReviewVisualDisplayRange(
      projection.display,
      before.authoredDuration,
      target,
      moveAnchor
    );
    if (
      !moved ||
      (target > before[boundary] && moved[boundary] < before[boundary] - 1e-9) ||
      (target < before[boundary] && moved[boundary] > before[boundary] + 1e-9)
    )
      return null;
    return { ...moved, isText: true, authoredDuration: before.authoredDuration };
  }
  if (!before.result || !projection) {
    const next = boundedRange(before, edge, target - before[boundary], displayDuration);
    return before.isText ? { ...next, isText: true } : next;
  }
  const { resultDuration, display } = projection;
  const original = before.result;
  const span = original.end - original.start;
  const minimum = Math.min(0.001, span);
  const at = display.displayToResult(target);
  let result: ResultRange;
  if (edge === 'move') {
    const latestStart =
      original.end > resultDuration ? resultDuration - minimum : resultDuration - span;
    const start = Math.max(0, Math.min(at - (boundary === 'end' ? span : 0), latestStart));
    result = { start, end: start + span };
  } else if (edge === 'start') {
    result = {
      start: Math.max(0, Math.min(at, original.end - minimum, resultDuration - minimum)),
      end: original.end,
    };
  } else {
    result = {
      start: original.start,
      end: Math.min(resultDuration, Math.max(at, original.start + minimum)),
    };
  }
  return {
    result,
    isText: true,
    start: display.resultToDisplay(result.start),
    end: display.resultToDisplay(Math.min(result.end, resultDuration), 'end'),
  };
}

/** Source-clock plates; overlap rows are disposable and never change compositing order. */
export function ReviewAnnotationEffectsTrack(incoming: TrackProps) {
  const curve = useSyncExternalStore(
    incoming.curveSelection?.subscribe ?? idleSubscribe,
    incoming.curveSelection?.read ?? emptyCurve
  );
  const layout = useSyncExternalStore(
    incoming.layout?.subscribe ?? idleSubscribe,
    incoming.layout?.read ?? emptyLayout
  );
  const selectedIds = useMemo(() => {
    if (
      !incoming.selectedId ||
      !layout ||
      layout.ids.length <= 1 ||
      layout.ids[0] !== incoming.selectedId
    )
      return null;
    return new Set(layout.ids);
  }, [incoming.selectedId, layout]);
  const locale = useAppLocale();
  const display = incoming.projection?.display;
  const segments = useMemo(() => display?.parts.map((part) => part.segment), [display]);
  const duration = incoming.projection?.resultDuration ?? incoming.duration;
  const instances = useMemo<readonly TimelineClip[]>(
    () => [
      ...incoming.instances.map((item) =>
        display
          ? {
              ...item,
              clipDuration: item.end - item.start,
              ...(item.binding === 'timeline'
                ? { result: { start: item.start, end: item.end } }
                : {}),
              start: item.visualAnchor
                ? displayReviewVisualAnchor(item, display)
                : item.timeDomain === 'result'
                  ? display.resultToDisplay(item.start)
                  : display.sourceToDisplay(item.start),
              end: item.visualAnchor
                ? displayReviewVisualAnchor(item, display, item.end - item.start)
                : item.timeDomain === 'result'
                  ? display.resultToDisplay(item.end, 'end')
                  : display.sourceToDisplay(item.end, 'end'),
            }
          : item
      ),
      ...[...(incoming.textClips ?? []), ...(incoming.shapeClips ?? [])].flatMap<TimelineClip>(
        (clip) => {
          if (!clip.visualAnchor && clip.start >= duration) return [];
          const attachment = graphicAttachment(clip);
          const overviewKeys =
            'keys' in clip && clip.keys
              ? projectReviewShapeOverviewKeys(clip, segments)
              : undefined;
          const graphic: TimelineClip['graphic'] =
            'text' in clip ? 'text' : clip.sourceX !== undefined ? 'live' : 'shape';
          const base = {
            id: clip.id,
            enabled: clip.enabled,
            order: clip.order,
            attachment,
            text:
              'text' in clip
                ? clip.text
                : clip.sourceX !== undefined
                  ? translate('gallery.videoReview.liftRegion', locale)
                  : graphicName(clip),
            graphic,
            ...('kind' in clip && clip.privacy ? { privacyMode: clip.privacy.mode } : {}),
            isText: true,
            ...(overviewKeys?.length ? { overviewKeys } : {}),
          };
          if (clip.visualAnchor) {
            return [
              {
                ...base,
                visualAnchor: clip.visualAnchor,
                authoredDuration: clip.end - clip.start,
                start: display ? displayReviewVisualAnchor(clip, display) : clip.start,
                end: display
                  ? displayReviewVisualAnchor(clip, display, clip.end - clip.start)
                  : clip.end,
              },
            ];
          }
          const end = Math.min(duration, clip.end);
          return [
            {
              ...base,
              clipDuration: clip.end - clip.start,
              ...(display ? { result: { start: clip.start, end: clip.end } } : {}),
              start: display?.resultToDisplay(clip.start) ?? clip.start,
              end: display?.resultToDisplay(end, 'end') ?? end,
            },
          ];
        }
      ),
    ],
    [
      incoming.instances,
      incoming.shapeClips,
      incoming.textClips,
      display,
      segments,
      duration,
      locale,
    ]
  );
  const previousFocusRegions = useRef<readonly QuickEditZoomRegion[]>(EMPTY_FOCUS_REGIONS);
  const nextFocusRegions = useMemo(
    () =>
      incoming.focusRegions?.filter((region) => reviewFocusTrack(region) === 'annotationEffects') ??
      EMPTY_FOCUS_REGIONS,
    [incoming.focusRegions]
  );
  const graphicFocusRegions =
    previousFocusRegions.current.length === nextFocusRegions.length &&
    previousFocusRegions.current.every((region, index) => region === nextFocusRegions[index])
      ? previousFocusRegions.current
      : nextFocusRegions;
  previousFocusRegions.current = graphicFocusRegions;
  const focusRegions = useMemo(
    () =>
      display
        ? graphicFocusRegions.map((region) => projectGraphicFocusRegion(region, display))
        : graphicFocusRegions,
    [graphicFocusRegions, display]
  );
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const eventInputs = {
    time: incoming.time,
    snapTimes: incoming.snapTimes,
    display,
    clock,
    beforeAction: incoming.beforeAction,
    onPlace: incoming.onPlace,
    onEnabled: incoming.onEnabled,
    onSolo: incoming.onSolo,
    onSeekResult: incoming.onSeekResult,
    onSelect: incoming.onSelect,
    onAddKeyAtResultTime: incoming.onAddKeyAtResultTime,
    onBegin: incoming.onBegin,
    onPreview: incoming.onPreview,
    onCommit: incoming.onCommit,
    onCancel: incoming.onCancel,
  };
  const receiver = useRef(eventInputs);
  useLayoutEffect(() => {
    receiver.current = eventInputs;
  });
  const commands = useMemo<AnnotationTrackCommands>(
    () => ({
      readTime: () => {
        const current = receiver.current;
        return (
          current.clock?.read() ??
          (current.display ? current.display.sourceToDisplay(current.time) : current.time)
        );
      },
      readSnapTimes: () => {
        const current = receiver.current;
        const display = current.display;
        return display
          ? current.snapTimes.map((time) => display.sourceToDisplay(time))
          : current.snapTimes;
      },
      beforeAction: (action, refused) =>
        (receiver.current.beforeAction ?? ((next) => next()))(action, refused),
      onEnabled: (enabled) => receiver.current.onEnabled(enabled),
      onSelect: (id) => receiver.current.onSelect(id),
      onAddKeyAtResultTime: (id, resultTime) =>
        receiver.current.onAddKeyAtResultTime?.(id, resultTime),
      onSolo: (id) => receiver.current.onSolo?.(id),
      seekDisplay: (time) => {
        const { display, onSeekResult } = receiver.current;
        onSeekResult?.(display ? display.displayToResult(time) : time);
      },
      seekResult: (time) => {
        receiver.current.onSeekResult?.(time);
      },
      onBegin: (id) => receiver.current.onBegin(id),
      onPreview: (range) => {
        const current = receiver.current;
        current.onPreview(
          range.result ??
            (current.display
              ? {
                  ...anchorReviewVisualDisplay(range, current.display),
                  ...(range.isText ? {} : { timeDomain: 'result' }),
                }
              : { start: range.start, end: range.end })
        );
      },
      onPlace: (range, anchor) => {
        const current = receiver.current;
        current.onPlace?.(
          current.display
            ? {
                start: current.display.displayToSource(range.start),
                ...(range.end === undefined
                  ? {}
                  : { end: current.display.displayToSource(range.end) }),
              }
            : range,
          anchor
        );
      },
      onCommit: () => receiver.current.onCommit(),
      onCancel: () => receiver.current.onCancel(),
    }),
    []
  );
  return (
    <MotionLaneContext.Provider value={incoming.motion}>
      <AnnotationTrackPresentation
        instances={instances}
        focusRegions={focusRegions}
        snapshots={incoming.snapshots}
        duration={display?.duration ?? incoming.duration}
        enabled={incoming.enabled}
        busy={incoming.busy}
        drawing={incoming.drawing}
        compact={incoming.compact}
        projection={incoming.projection}
        curve={curve?.id === incoming.selectedId ? curve : null}
        selectedId={incoming.selectedId}
        selectedIds={selectedIds}
        graphicGroups={incoming.graphicGroups}
        {...commands}
      />
    </MotionLaneContext.Provider>
  );
}

type AnnotationTrackCommands = Pick<
  TrackProps,
  'onEnabled' | 'onSelect' | 'onBegin' | 'onCommit' | 'onCancel'
> & {
  onAddKeyAtResultTime: NonNullable<TrackProps['onAddKeyAtResultTime']>;
  onPlace: NonNullable<TrackProps['onPlace']>;
  beforeAction: NonNullable<TrackProps['beforeAction']>;
  onPreview(range: TrackRange): void;
  onSolo(id: string): (() => void) | undefined;
  seekDisplay(time: number): void;
  seekResult(time: number): void;
  readTime(): number;
  readSnapTimes(): readonly number[];
};

// A new motion command receiver must not invalidate the graphics clips or header.
const MotionLaneContext = createContext<React.ReactNode>(null);
function GraphicMotionLane() {
  return useContext(MotionLaneContext);
}

type AnnotationTrackVisual = {
  instances: readonly TimelineClip[];
  focusRegions: readonly QuickEditZoomRegion[];
  snapshots: TrackProps['snapshots'];
  duration: number;
  enabled: boolean;
  busy: boolean;
  drawing: TrackProps['drawing'];
  compact: TrackProps['compact'];
  projection: TrackProps['projection'];
  curve: ReturnType<CurveStore['read']>;
  selectedId: TrackProps['selectedId'];
  selectedIds: ReadonlySet<string> | null;
  graphicGroups: TrackProps['graphicGroups'];
};

/** Local preview/capture stays in this owner; transport and command closures are not visual inputs. */
const AnnotationTrackPresentation = memo(function AnnotationTrackPresentation(
  props: AnnotationTrackVisual & AnnotationTrackCommands
) {
  const display = props.projection?.display;
  const sequence = useSequenceExecution();
  const magnet = useReviewTimelineMagnet({
    domain: display ? 'display' : 'source',
  });
  const locale = useAppLocale();
  const drag = useRef<Drag | null>(null);
  const doubleClickArmed = useRef<string | null>(null);
  const lastDragMoved = useRef(false);
  if (doubleClickArmed.current && doubleClickArmed.current !== props.selectedId) {
    doubleClickArmed.current = null;
  }
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [preview, setPreview] = useState<
    (Range & { id: string | null; released?: boolean }) | null
  >(null);
  const [focusPreview, setFocusPreview] = useState<GraphicFocusPreview | null>(null);
  const [point, setPoint] = useState<GraphicsPoint | null>(null);
  useLayoutEffect(() => {
    if (
      point &&
      (props.busy ||
        !point.anchor.isConnected ||
        !props.instances.some(
          (c) =>
            c.id === point.anchor.dataset['annotationEffectId'] &&
            c.start <= point.time &&
            point.time < c.end
        ))
    )
      setPoint(null);
  }, [point, props.busy, props.instances]);
  const openPicker = (next: GraphicsPoint) => {
    props.beforeAction(() => {
      if (!next.anchor.isConnected) return;
      props.seekDisplay(next.time);
      setPoint(next);
    });
  };
  const [guide, setGuide] = useState<number | null>(null);
  const boundary = drag.current?.ready && !drag.current.ended ? drag.current : null;
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary &&
      (boundary.edge === 'start' || boundary.edge === 'end') &&
      props.instances.some((instance) => instance.id === boundary.id)
      ? boundary.after[boundary.edge]
      : null,
    boundary?.before,
    boundary?.after
  );
  const reset = () => {
    doubleClickArmed.current = null;
    magnet.highlight(null);
    setPreview(null);
    setGuide(null);
    latest.current.onCancel();
  };
  useReviewDragEscape(drag, reset);
  useEffect(
    () => () => {
      const current = drag.current;
      if (!current) return;
      doubleClickArmed.current = null;
      magnet.highlight(null);
      current.admission?.cancel();
      latest.current.onCancel();
      if (current.node.hasPointerCapture(current.pointerId))
        current.node.releasePointerCapture(current.pointerId);
      drag.current = null;
    },
    [magnet]
  );
  const acceptedLayout = useMemo(
    () => packGraphicLaneRows(props.instances, props.focusRegions),
    [props.instances, props.focusRegions]
  );
  const previewLayout = useMemo(() => {
    if ((!preview || preview.id === null) && !focusPreview) return acceptedLayout;
    return packGraphicLaneRows(props.instances, props.focusRegions, {
      annotation: preview,
      focus: focusPreview,
    });
  }, [acceptedLayout, props.instances, props.focusRegions, preview, focusPreview]);
  const rows = previewLayout.annotationRows;
  const previousFocusRows = useRef<ReadonlyMap<string, number>>(EMPTY_FOCUS_ROWS);
  const focusRows = graphicRowsEqual(previousFocusRows.current, previewLayout.focusRows)
    ? previousFocusRows.current
    : previewLayout.focusRows;
  previousFocusRows.current = focusRows;
  const graphicLayout = useMemo<GraphicLaneLayoutContextValue>(
    () => ({
      focusRows,
      setFocusPreview,
    }),
    [focusRows]
  );
  const movingId = preview?.id;
  const movingRow = movingId ? rows.get(movingId) : undefined;
  useLayoutEffect(() => {
    const current = drag.current;
    if (!current || current.id !== movingId || movingRow === undefined) return;
    return revealSelectedTrackItem(current.node);
  }, [movingId, movingRow]);
  const snapshotIds = [
    ...new Set(
      props.instances.flatMap((instance) => (instance.snapshotId ? [instance.snapshotId] : []))
    ),
  ]
    .sort()
    .join(',');
  const neededSnapshots = useMemo(() => new Set(snapshotIds.split(',')), [snapshotIds]);
  const groups = useMemo(
    () =>
      new Map(
        props.graphicGroups?.flatMap((group) => group.members.map((id) => [id, group] as const))
      ),
    [props.graphicGroups]
  );
  const labels = useMemo(
    () =>
      new Map(
        props.snapshots
          .filter((snapshot) => neededSnapshots.has(snapshot.id))
          .map((snapshot) => {
            const label = trackEffectLabel(snapshot);
            return [
              snapshot.id,
              label?.[locale] ?? label?.en ?? translate('gallery.videoReview.annotationEffects'),
            ];
          })
      ),
    [props.snapshots, neededSnapshots, locale]
  );
  const curve = props.curve;

  const metrics = reviewTrackMetrics(props.compact);
  const height = metrics.step;
  const readSnapCandidates = (excludeId?: string) => [
    0,
    props.duration,
    props.readTime(),
    ...props.readSnapTimes(),
    ...props.instances
      .filter((item) => item.enabled && item.id !== excludeId)
      .flatMap((item) => [item.start, item.end]),
  ];
  const applyDrawMove = (current: Drag, clientX: number, bypass: boolean, commitUi = true) => {
    current.latestX = clientX;
    current.bypass = bypass;
    const candidates = readSnapCandidates();
    const rawEnd = Math.max(
      0,
      Math.min(
        props.duration,
        current.before.start + ((clientX - current.x) / current.width) * props.duration
      )
    );
    const match = magnet.point({
      time: rawEnd,
      candidates,
      threshold: (SNAP_THRESHOLD_PX / current.width) * props.duration,
      bounds: { start: 0, end: props.duration },
      bypass,
    });
    const snappedTime = Math.max(0, Math.min(props.duration, match.time));
    const accepted = match.candidate !== null && Math.abs(snappedTime - match.time) <= 1e-6;
    current.after = {
      start: Math.min(current.before.start, snappedTime),
      end: Math.max(current.before.start, snappedTime),
    };
    if (commitUi) {
      magnet.highlight(accepted ? match.target : null);
      setPreview({ id: null, ...current.after });
      setGuide(accepted ? match.candidate : null);
    }
  };
  const applyClipMove = (
    current: Drag,
    instance: TimelineClip,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    if (current.edge === 'draw') return;
    current.latestX = clientX;
    current.bypass = bypass;
    const boundaryKey = current.edge === 'end' ? 'end' : 'start';
    const target =
      current.before[boundaryKey] + ((clientX - current.x) / current.width) * props.duration;
    let next = proposeAnnotationRange(
      current.before,
      current.edge,
      target,
      props.duration,
      props.projection
    );
    if (!next) {
      if (commitUi) magnet.highlight(null);
      if (current.moved) {
        current.moved = false;
        current.after = current.before;
        if (commitUi) {
          setPreview(null);
          setGuide(null);
        }
      }
      return;
    }
    current.moved = true;
    const candidates = readSnapCandidates(instance.id);
    const threshold = (SNAP_THRESHOLD_PX / current.width) * props.duration;
    const visibleResultEnd = props.projection?.resultDuration ?? props.duration;
    const clippedTail = Boolean(
      current.edge === 'move' && next.result && next.result.end > visibleResultEnd
    );
    const match = magnet.range({
      edge: current.edge,
      start: next.start,
      end: next.end,
      candidates,
      threshold,
      skipEnd: clippedTail,
      bypass,
    });
    const anchor = match.edge;
    let nextGuide: number | null = null;
    let acceptedTarget: ReviewMagnetHighlight | null = null;
    if (match.candidate !== null) {
      const snapped = proposeAnnotationRange(
        current.before,
        current.edge,
        match.time,
        props.duration,
        props.projection,
        anchor
      );
      if (snapped && Math.abs(snapped[anchor] - match.time) <= 0.000001) {
        next = snapped;
        nextGuide = match.candidate;
        acceptedTarget = match.target;
      }
    }
    current.after = next;
    if (commitUi) {
      magnet.highlight(acceptedTarget);
      setPreview({ id: instance.id, ...next });
      setGuide(current.edge === 'move' ? nextGuide : null);
      if (current.ready) props.onPreview(next);
    }
  };
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (!current || current.ended || !current.moved) return;
    if (current.edge === 'draw') {
      applyDrawMove(current, current.latestX, bypass);
      return;
    }
    const instance = props.instances.find((item) => item.id === current.id);
    if (instance) applyClipMove(current, instance, current.latestX, bypass);
  });
  const finish = (cancel: boolean, release?: { clientX: number; altKey: boolean }) => {
    const current = drag.current;
    if (!current) return;
    if (!cancel && release && current.moved) {
      if (release.clientX !== current.latestX || release.altKey !== current.bypass) {
        if (current.edge === 'draw') {
          applyDrawMove(current, release.clientX, release.altKey, false);
        } else {
          const instance = props.instances.find((item) => item.id === current.id);
          if (instance) applyClipMove(current, instance, release.clientX, release.altKey, false);
        }
      }
    }
    current.ended = true;
    lastDragMoved.current = Boolean(current.moved);
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    magnet.highlight(null);
    // Keep the drop and its row packing through admission and history publication.
    const released =
      !cancel && current.moved && current.edge !== 'draw'
        ? { id: current.id, ...current.after, released: true }
        : null;
    setPreview(released);
    const clearDrop = () => {
      if (released) setPreview((value) => (value === released ? null : value));
    };
    setGuide(null);
    if (cancel) {
      doubleClickArmed.current = null;
      drag.current = null;
      current.admission?.cancel();
      props.onCancel();
    } else
      current.admission?.commit(
        () => {
          if (drag.current === current) drag.current = null;
          if (!current.ready) return clearDrop();
          if (current.edge === 'draw') {
            props.onPlace?.(
              current.moved && current.after.end - current.after.start >= 0.001
                ? current.after
                : { start: current.before.start },
              current.node
            );
          } else if (current.moved) {
            if (
              (current.edge === 'start' || current.edge === 'end') &&
              (current.after.start !== current.before.start ||
                current.after.end !== current.before.end)
            )
              commitResize(current);
            props.onPreview(current.after);
            const completion = props.onCommit();
            if (completion) void completion.then(clearDrop, clearDrop);
            else clearDrop();
          } else {
            props.onCancel();
            if (current.id && current.edge === 'move') props.onSelect(current.id);
          }
        },
        () => {
          if (drag.current === current) drag.current = null;
          clearDrop();
        }
      );
  };
  const latestFinish = useRef(finish);
  useLayoutEffect(() => {
    latestFinish.current = finish;
  });
  useEffect(() => {
    if (!props.drawing && drag.current?.edge === 'draw') latestFinish.current(true);
  }, [props.drawing]);
  return (
    <AnnotationTrackFrame busy={props.busy} enabled={props.enabled} onEnabled={props.onEnabled}>
      <div
        data-ui="gallery.videoReview.annotationEffectsLane"
        onContextMenu={(event) => {
          if (props.busy || drag.current) return;
          const anchor = (event.target as Element).closest<HTMLElement>(
            '[data-annotation-effect-id]'
          );
          if (!anchor) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (!bounds.width) return;
          event.preventDefault();
          event.stopPropagation();
          const time = ((event.clientX - bounds.left) / bounds.width) * props.duration;
          openPicker({ anchor, time, x: event.clientX, y: event.clientY });
        }}
        data-review-snap-domain={display ? 'display' : undefined}
        tabIndex={props.drawing && !props.busy ? 0 : undefined}
        aria-label={
          props.drawing ? translate('gallery.videoReview.annotationEffectsDraw') : undefined
        }
        className={[
          'relative rounded bg-[var(--sniptale-color-surface-hover)]',
          props.drawing
            ? [
                'cursor-inherit touch-none focus-visible:outline focus-visible:outline-2',
                'focus-visible:outline-[var(--sniptale-color-accent)]',
              ].join(' ')
            : '',
        ].join(' ')}
        style={{
          height: Math.max(1, acceptedLayout.count, previewLayout.count) * height,
        }}
        onKeyDown={(event) => {
          if (
            !props.drawing ||
            props.busy ||
            event.target !== event.currentTarget ||
            event.key !== 'Enter'
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          const node = event.currentTarget;
          const start = Math.max(0, Math.min(props.readTime(), props.duration - 0.001));
          (props.beforeAction ?? ((action) => action()))(() => props.onPlace?.({ start }, node));
        }}
        onPointerDown={(event) => {
          if (!props.drawing || props.busy || event.button !== 0 || drag.current) return;
          event.preventDefault();
          event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          const width = Math.max(1, bounds.width);
          const candidates = readSnapCandidates();
          const match = magnet.point({
            time: ((event.clientX - bounds.left) / width) * props.duration,
            candidates,
            threshold: (SNAP_THRESHOLD_PX / width) * props.duration,
            bypass: event.altKey,
          });
          const time = Math.max(0, Math.min(props.duration - 0.001, match.time));
          const accepted = match.candidate !== null && Math.abs(time - match.time) <= 1e-6;
          magnet.highlight(accepted ? match.target : null);
          const current: Drag = {
            id: null,
            before: { start: time, end: time },
            after: { start: time, end: time },
            edge: 'draw',
            x: event.clientX,
            latestX: event.clientX,
            bypass: event.altKey,
            width,
            node: event.currentTarget,
            pointerId: event.pointerId,
            ready: false,
            ended: false,
          };
          drag.current = current;
          current.admission = deferReviewGesture(props.beforeAction, () => {
            current.ready = true;
          });
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (
            !current ||
            current.edge !== 'draw' ||
            current.ended ||
            current.pointerId !== event.pointerId
          )
            return;
          event.stopPropagation();
          const moved = Math.abs(event.clientX - current.x) >= 4;
          current.moved ||= moved;
          applyDrawMove(current, event.clientX, event.altKey);
        }}
        onPointerUp={(event) => {
          if (drag.current?.edge !== 'draw' || drag.current.pointerId !== event.pointerId) return;
          event.stopPropagation();
          finish(false, { clientX: event.clientX, altKey: event.altKey });
        }}
        onPointerCancel={() => {
          if (drag.current?.edge === 'draw') finish(true);
        }}
        onLostPointerCapture={() => {
          if (drag.current?.edge === 'draw' && !drag.current.ended) finish(true);
        }}
      >
        {preview?.id === null ? (
          <div
            aria-hidden
            data-annotation-effect-placement
            className={[
              'pointer-events-none absolute inset-y-0 z-20 rounded border',
              'border-[var(--sniptale-color-accent)] bg-[var(--sniptale-color-surface-hover)]',
              'opacity-70',
            ].join(' ')}
            style={{
              left: `${(preview.start / props.duration) * 100}%`,
              width: `${((preview.end - preview.start) / props.duration) * 100}%`,
            }}
          />
        ) : null}
        {props.instances.map((instance) => {
          const selected =
            props.selectedId === instance.id || Boolean(props.selectedIds?.has(instance.id));
          const shown = preview?.id === instance.id;
          const dragging = shown && !preview.released;
          const range = shown ? preview : instance;
          const pieces = sequence && !shown ? sequenceRanges(instance.visualAnchor) : undefined;
          const group = groups.get(instance.id);
          const ShapeIcon = instance.privacyMode ? graphicIcons[instance.privacyMode] : Shapes;
          const label = instance.snapshotId
            ? (labels.get(instance.snapshotId) ??
              translate('gallery.videoReview.annotationEffects'))
            : instance.text?.trim() || translate('gallery.videoReview.annotationText');
          const name = group ? label + ' · ' + group.name : label;
          const value = reviewTimeLabel(pieces?.duration ?? range.end - range.start);
          const interval = `${reviewTimeLabel(range.start)} – ${reviewTimeLabel(range.end)}`;
          // Keep tooltip attributes stable during drag to avoid per-pointermove hint observer churn.
          const hintRange = dragging ? instance : range;
          const hintInterval = dragging
            ? `${reviewTimeLabel(instance.start)} – ${reviewTimeLabel(instance.end)}`
            : interval;
          return (
            <div
              key={instance.id}
              ref={props.selectedId === instance.id ? revealSelectedTrackItem : undefined}
              role="button"
              tabIndex={props.busy ? -1 : 0}
              aria-label={`${name} ${interval}`}
              aria-pressed={selected}
              aria-disabled={props.busy}
              data-annotation-effect-id={instance.id}
              data-graphic-group={group?.id}
              data-review-removal-key={`annotation:${instance.id}`}
              data-review-snap-start={hintRange.start}
              data-review-snap-end={hintRange.end}
              data-annotation-effect-row={rows.get(instance.id)}
              data-review-draggable={!props.busy ? 'true' : undefined}
              data-review-dragging={dragging ? 'true' : undefined}
              data-enabled={instance.enabled}
              title={`${name} ${hintInterval}`}
              data-review-hint={reviewTimelineHint(
                name,
                hintRange.start,
                hintRange.end,
                instance.enabled ? undefined : translate('gallery.videoReview.itemDisabled')
              )}
              className={[
                'group/pill absolute touch-none cursor-grab rounded border px-3 text-[11px]',
                'focus-visible:outline focus-visible:outline-2',
                'focus-visible:outline-[var(--sniptale-color-accent)]',
                reviewTimelineItemTone(selected, 'neutral'),
                instance.enabled ? '' : 'opacity-60',
              ].join(' ')}
              style={{
                clipPath: pieces?.clipPath,
                left: `${(range.start / props.duration) * 100}%`,
                width: `${((range.end - range.start) / props.duration) * 100}%`,
                top: (rows.get(instance.id) ?? 0) * height + metrics.inset,
                height: metrics.body,
              }}
              onKeyDown={(event) => {
                if (props.busy || event.target !== event.currentTarget) return;
                if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
                  event.preventDefault();
                  event.stopPropagation();
                  const anchor = event.currentTarget;
                  const box = anchor.getBoundingClientRect();
                  const current = props.readTime();
                  const time =
                    current >= range.start && current < range.end
                      ? current
                      : (range.start + range.end) / 2;
                  openPicker({
                    anchor,
                    time,
                    x: box.left + box.width / 2,
                    y: box.top + box.height / 2,
                  });
                  return;
                }
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  (props.beforeAction ?? ((action) => action()))(() => props.onSelect(instance.id));
                }
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                event.stopPropagation();
                (props.beforeAction ?? ((action) => action()))(() => {
                  props.onSelect(instance.id);
                  const edge = event.shiftKey ? 'end' : 'move';
                  const target =
                    (edge === 'end' ? instance.end : instance.start) +
                    (event.key === 'ArrowLeft' ? -1 : 1) *
                      (event.ctrlKey || event.metaKey ? 1 : 0.1);
                  const next = proposeAnnotationRange(
                    instance,
                    edge,
                    target,
                    props.duration,
                    props.projection
                  );
                  if (!next || !props.onBegin(instance.id)) return;
                  props.onPreview(next);
                  void props.onCommit();
                });
              }}
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                const target = event.target instanceof Element ? event.target : null;
                const onInteractiveChild = !!target?.closest(
                  '[data-annotation-effect-edge],[data-property-key],button'
                );
                const canDoubleClick =
                  !props.busy &&
                  !props.drawing &&
                  (instance.graphic === 'shape' || instance.graphic === 'live') &&
                  props.selectedId === instance.id &&
                  !onInteractiveChild;
                if (event.detail <= 1) {
                  doubleClickArmed.current = canDoubleClick ? instance.id : null;
                } else if (onInteractiveChild || doubleClickArmed.current !== instance.id) {
                  doubleClickArmed.current = null;
                }
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                const armed = doubleClickArmed.current === instance.id;
                doubleClickArmed.current = null;
                if (props.busy || props.drawing || !armed || lastDragMoved.current) return;
                if (
                  event.target instanceof Element &&
                  event.target.closest('[data-annotation-effect-edge],[data-property-key],button')
                )
                  return;
                const displayTime = reviewTimelineLaneTime(event, props.duration);
                if (displayTime === null) return;
                const resultTime = display ? display.displayToResult(displayTime) : displayTime;
                props.onAddKeyAtResultTime(instance.id, resultTime);
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (props.busy || event.button !== 0) return;
                lastDragMoved.current = false;
                const pending = drag.current;
                if (
                  pending &&
                  (!pending.ended || !(pending.before.result || pending.before.isText))
                )
                  return;
                pending?.admission?.cancel();
                const edge =
                  event.target instanceof Element
                    ? event.target
                        .closest('[data-annotation-effect-edge]')
                        ?.getAttribute('data-annotation-effect-edge')
                    : null;
                if (edge) doubleClickArmed.current = null;
                const timing: Drag['before'] = {
                  start: instance.start,
                  end: instance.end,
                  ...(instance.isText ? { isText: true } : {}),
                  ...(instance.authoredDuration !== undefined
                    ? { authoredDuration: instance.authoredDuration }
                    : {}),
                  ...(instance.result ? { result: instance.result } : {}),
                };
                const mode = edge === 'start' || edge === 'end' ? edge : 'move';
                const current: Drag = {
                  id: instance.id,
                  before: timing,
                  after: { ...timing },
                  edge: mode,
                  dragIntent: createReviewTimelineDragIntent(
                    event.clientX,
                    mode === 'move' ? 'move' : 'resize'
                  ),
                  x: event.clientX,
                  latestX: event.clientX,
                  bypass: event.altKey,
                  width: Math.max(
                    1,
                    event.currentTarget.parentElement?.getBoundingClientRect().width ?? 1
                  ),
                  node: event.currentTarget,
                  pointerId: event.pointerId,
                  ready: false,
                  ended: false,
                };
                drag.current = current;
                current.admission = deferReviewGesture(props.beforeAction, () => {
                  current.ready = props.onBegin(instance.id);
                  if (!current.ready) {
                    if (drag.current === current) {
                      doubleClickArmed.current = null;
                      current.ended = true;
                      drag.current = null;
                      if (current.node.hasPointerCapture(current.pointerId))
                        current.node.releasePointerCapture(current.pointerId);
                      setPreview(null);
                      setGuide(null);
                    }
                    return;
                  }
                  if (current.moved) {
                    props.onPreview(current.after);
                    if (!current.ended) setPreview({ id: instance.id, ...current.after });
                  }
                });
                if (drag.current === current)
                  event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const current = drag.current;
                if (
                  !current ||
                  current.edge === 'draw' ||
                  current.ended ||
                  current.id !== instance.id ||
                  current.pointerId !== event.pointerId
                )
                  return;
                event.stopPropagation();
                if (!current.moved) {
                  const gate = (current.dragIntent ??= createReviewTimelineDragIntent(
                    current.x,
                    current.edge === 'move' ? 'move' : 'resize'
                  ));
                  if (!advanceReviewTimelineDragIntent(gate, event.clientX)) {
                    if (!gate.armed) current.x = gate.anchorX;
                    return;
                  }
                }
                doubleClickArmed.current = null;
                applyClipMove(current, instance, event.clientX, event.altKey);
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                if (drag.current?.pointerId === event.pointerId)
                  finish(false, { clientX: event.clientX, altKey: event.altKey });
              }}
              onPointerCancel={() => finish(true)}
              onLostPointerCapture={() => {
                if (drag.current?.id === instance.id && !drag.current.ended) finish(true);
              }}
            >
              <span
                className={pieces ? 'pointer-events-none absolute inset-y-0' : 'contents'}
                style={pieces?.label}
              >
                <ReviewTimelineLabel
                  icon={
                    group ? (
                      <Group size={12} aria-hidden />
                    ) : instance.graphic === 'text' ? (
                      <Type size={12} aria-hidden />
                    ) : instance.graphic === 'shape' ? (
                      <ShapeIcon size={12} aria-hidden />
                    ) : instance.graphic === 'live' ? (
                      <Scan size={13} aria-hidden />
                    ) : (
                      <Sticker size={12} aria-hidden />
                    )
                  }
                  name={name}
                  value={value}
                />
              </span>
              {!preview &&
                range.end > range.start &&
                (curve?.id === instance.id ? (
                  <PropertyKeyRow
                    curve={curve}
                    start={range.start}
                    duration={range.end - range.start}
                    clipDuration={
                      instance.authoredDuration ??
                      instance.clipDuration ??
                      instance.end - instance.start
                    }
                    busy={props.busy || !!props.drawing}
                    projection={props.projection}
                    beforeAction={props.beforeAction}
                  />
                ) : instance.overviewKeys?.length ? (
                  <ReviewKeyframeMarkers
                    pillSelected={selected}
                    dataAttr="property-key"
                    verticalBand="top"
                    disabled={props.busy || !!props.drawing}
                    markers={instance.overviewKeys.map((item) => {
                      const target = display?.resultToDisplay(item.target) ?? item.target;
                      return {
                        id: item.id,
                        label: item.label,
                        title: item.label,
                        positionPercent: ((target - range.start) / (range.end - range.start)) * 100,
                        selected: false,
                        secondary: true,
                        draggable: false,
                      };
                    })}
                    onSelect={(id) => {
                      const item = instance.overviewKeys?.find((bucket) => bucket.id === id);
                      if (!item) return;
                      props.beforeAction(() => {
                        props.onSelect(instance.id);
                        props.seekResult(item.target);
                      });
                    }}
                  />
                ) : null)}
              <div
                data-annotation-effect-edge="start"
                aria-hidden
                className={`${reviewTimelineResizeHandleClassName} left-0`}
              ></div>
              <div
                data-annotation-effect-edge="end"
                aria-hidden
                className={`${reviewTimelineResizeHandleClassName} right-0`}
              ></div>
            </div>
          );
        })}
        <ReviewTrackCuts projection={props.projection} />
        {guide !== null ? (
          <div
            aria-hidden
            data-annotation-effect-guide
            className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[var(--sniptale-color-accent-emphasis)]"
            style={{ left: `${(guide / props.duration) * 100}%` }}
          />
        ) : null}
      </div>
      {point && !props.busy && (
        <GraphicsPicker
          point={point}
          rows={props.instances
            .filter((c) => c.start <= point.time && point.time < c.end)
            .sort(
              (a, b) =>
                Number(b.enabled) - Number(a.enabled) ||
                Number(a.attachment === 'content') - Number(b.attachment === 'content') ||
                Number(!!a.privacyMode) - Number(!!b.privacyMode) ||
                b.order - a.order
            )
            .map((c) => ({
              id: c.id,
              start: c.start,
              end: c.end,
              enabled: props.enabled && c.enabled,
              label: c.snapshotId
                ? (labels.get(c.snapshotId) ?? translate('gallery.videoReview.annotationEffects'))
                : c.text?.trim() || translate('gallery.videoReview.annotationText'),
            }))}
          onClose={() => setPoint(null)}
          onSelect={props.onSelect}
          onSolo={props.onSolo}
        />
      )}
      <GraphicLaneLayoutContext.Provider value={graphicLayout}>
        <GraphicMotionLane />
      </GraphicLaneLayoutContext.Provider>
    </AnnotationTrackFrame>
  );
});
function AnnotationTrackFrame(
  props: Pick<AnnotationTrackVisual, 'busy' | 'enabled'> & {
    children: React.ReactNode;
    onEnabled: TrackProps['onEnabled'];
  }
) {
  return (
    <ReviewTrackRow
      track="annotationEffects"
      muted={!props.enabled}
      label={translate('gallery.videoReview.annotationEffects')}
      icon={useContext(GraphicsRowContext)?.global ? Layers : Sticker}
      controls={
        <ReviewTrackVisibilityButton
          track={'annotationEffects'}
          label={translate('gallery.videoReview.annotationEffectsEnabled')}
          enabled={props.enabled}
          disabled={props.busy}
          className={`${reviewTrackStatusButtonClassName} !h-7 !min-h-7 !w-7 !px-1`}
          onToggle={() => props.onEnabled(!props.enabled)}
          icon={props.enabled ? Eye : EyeOff}
        />
      }
    >
      {props.children}
    </ReviewTrackRow>
  );
}

type PropertyCurve = NonNullable<AnnotationTrackVisual['curve']>;
type KeyDrag = {
  node: HTMLButtonElement;
  pointerId: number;
  x: number;
  latestX: number;
  bypass: boolean;
  width: number;
  dragIntent: ReviewTimelineDragIntent;
  admission?: ReturnType<typeof deferReviewGesture>;
  point: PropertyCurve['points'][number];
  ended: boolean;
};

function readKeyDragDraft(update: {
  at: number;
  commit(onSettled?: (resultTime: number | null) => void): void;
  draft?: ReviewKeyDragDraft | undefined;
}): ReviewKeyDragDraft | undefined {
  return typeof update.draft === 'function' ? update.draft : undefined;
}

function PropertyKeyRow(
  props: Pick<AnnotationTrackVisual, 'busy' | 'duration' | 'projection'> & {
    curve: PropertyCurve;
    start: number;
    clipDuration: number;
    beforeAction: AnnotationTrackCommands['beforeAction'];
  }
) {
  const { curve } = props;
  const display = props.projection?.display;
  const magnet = useReviewTimelineMagnet({
    domain: display ? 'display' : 'source',
  });
  const drag = useRef<KeyDrag | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const suppress = useRef<string | null>(null);
  const [preview, setPreview] = useState<{
    id: string;
    target: number;
    at: number;
    draft?: ReviewKeyDragDraft | undefined;
  } | null>(null);
  useReviewDragEscape(drag, () => {
    setDraggingId(null);
    magnet.highlight(null);
    setPreview(null);
  });
  function cancel() {
    setDraggingId(null);
    const d = drag.current;
    drag.current = null;
    d?.admission?.cancel();
    if (d?.node.hasPointerCapture(d.pointerId)) d.node.releasePointerCapture(d.pointerId);
    magnet.highlight(null);
    setPreview(null);
  }
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useLayoutEffect(() => {
    const onBlur = () => cancelRef.current();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      cancelRef.current();
    };
  }, [curve.points, display, props.start, props.duration, props.busy]);
  function lost(event: React.PointerEvent) {
    const d = drag.current;
    if (d && !d.ended && event.pointerId === d.pointerId) cancel();
  }
  function project(d: KeyDrag, x: number, bypass: boolean) {
    const start = display?.resultToDisplay(d.point.target) ?? d.point.target;
    const rawPos = start + ((x - d.x) / d.width) * props.duration;
    if (rawPos < props.start || rawPos > props.start + props.duration) {
      return { update: null, targetHighlight: null as ReviewMagnetHighlight | null };
    }
    const index = curve.points.findIndex((item) => item.id === d.point.id);
    const prev = index > 0 ? curve.points[index - 1] : undefined;
    const nextPoint =
      index >= 0 && index < curve.points.length - 1 ? curve.points[index + 1] : undefined;
    const minBound = prev
      ? Math.max(props.start, (display?.resultToDisplay(prev.target) ?? prev.target) + 1e-6)
      : props.start;
    const maxBound = nextPoint
      ? Math.min(
          props.start + props.duration,
          (display?.resultToDisplay(nextPoint.target) ?? nextPoint.target) - 1e-6
        )
      : props.start + props.duration;
    const match =
      minBound <= maxBound
        ? magnet.point({
            time: rawPos,
            threshold: (SNAP_THRESHOLD_PX / d.width) * props.duration,
            bounds: { start: minBound, end: maxBound },
            bypass,
          })
        : { time: rawPos, candidate: null, distance: Infinity, target: null };
    if (match.candidate !== null) {
      const snappedTarget = display?.displayToResult(match.time) ?? match.time;
      const snappedUpdate = d.point.project?.(snappedTarget);
      if (snappedUpdate) {
        return {
          update: {
            ...snappedUpdate,
            draft: readKeyDragDraft(snappedUpdate),
            target: snappedTarget,
          },
          targetHighlight: match.target,
        };
      }
    }
    const rawTarget = display?.displayToResult(rawPos) ?? rawPos;
    const rawUpdate = d.point.project?.(rawTarget);
    return {
      update: rawUpdate
        ? { ...rawUpdate, draft: readKeyDragDraft(rawUpdate), target: rawTarget }
        : null,
      targetHighlight: null as ReviewMagnetHighlight | null,
    };
  }
  const applyKeyMove = (d: KeyDrag, clientX: number, bypass: boolean) => {
    d.latestX = clientX;
    d.bypass = bypass;
    const projected = project(d, clientX, bypass);
    const next = projected.update;
    magnet.highlight(next ? projected.targetHighlight : null);
    setPreview((current) =>
      next
        ? current &&
          current.id === d.point.id &&
          current.target === next.target &&
          current.at === next.at
          ? current
          : { id: d.point.id, target: next.target, at: next.at, draft: next.draft }
        : null
    );
  };
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const d = drag.current;
    if (!d || d.ended || !d.admission) return;
    applyKeyMove(d, d.latestX, bypass);
  });
  let draftDisplayTime: number | null = null;
  const markers = [
    ...curve.points.map((item) => {
      const draft = preview && preview.id === item.id ? preview : null;
      const point = draft ?? item;
      const target = display?.resultToDisplay(point.target) ?? point.target;
      if (draft) draftDisplayTime = target;
      const label = curve.name + ' · ' + formatPreciseTime(point.at);
      const boundary: 'start' | 'end' | undefined =
        item.at <= 1e-6 ? 'start' : item.at >= props.clipDuration - 1e-6 ? 'end' : undefined;
      return {
        id: point.id,
        label,
        title: label,
        positionPercent: ((target - props.start) / props.duration) * 100,
        selected: curve.selectedId === point.id,
        draggable: !!item.project,
        boundary,
      };
    }),
    ...(curve.overviewPoints ?? []).map((item) => {
      const target = display?.resultToDisplay(item.target) ?? item.target;
      return {
        id: item.id,
        label: item.label,
        title: item.label,
        positionPercent: ((target - props.start) / props.duration) * 100,
        selected: false,
        secondary: true,
        draggable: false,
      };
    }),
  ].sort((a, b) => a.positionPercent - b.positionPercent);
  const keyGesture =
    drag.current && !drag.current.ended && preview?.id === drag.current.point.id
      ? drag.current
      : null;
  const beginKeyDrop = useReviewGestureGuide(
    keyGesture,
    keyGesture ? draftDisplayTime : null,
    keyGesture && draftDisplayTime !== null ? preview?.draft : undefined
  );
  return (
    <div
      role="group"
      aria-label={curve.name}
      data-shape-key-row=""
      className="pointer-events-none absolute inset-0"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (drag.current?.ended) cancel();
        if (props.busy || event.button !== 0 || drag.current) return;
        suppress.current = null;
        const node = (event.target as Element).closest<HTMLButtonElement>('[data-property-key]');
        const point = curve.points.find((p) => p.id === node?.dataset['propertyKey']);
        const width = event.currentTarget.getBoundingClientRect().width;
        if (!node || !point?.project || !(width > 0)) return;
        setPreview(null);
        node.setPointerCapture(event.pointerId);
        drag.current = {
          node,
          pointerId: event.pointerId,
          x: event.clientX,
          latestX: event.clientX,
          bypass: event.altKey,
          width,
          dragIntent: createReviewTimelineDragIntent(event.clientX, 'key'),
          point,
          ended: false,
        };
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d || d.ended || event.pointerId !== d.pointerId) return;
        event.stopPropagation();
        if (!d.admission && !advanceReviewTimelineDragIntent(d.dragIntent, event.clientX)) {
          if (!d.dragIntent.armed) d.x = d.dragIntent.anchorX;
          return;
        }
        if (!d.admission) {
          d.admission = deferReviewGesture(props.beforeAction, () => {});
          setDraggingId(d.point.id);
        }
        suppress.current = d.point.id;
        applyKeyMove(d, event.clientX, event.altKey);
      }}
      onPointerUp={(event) => {
        const d = drag.current;
        if (!d || d.ended || event.pointerId !== d.pointerId) return;
        event.stopPropagation();
        d.ended = true;
        setDraggingId(null);
        magnet.highlight(null);
        const next = d.admission ? project(d, event.clientX, event.altKey).update : null;
        if (!next || !d.admission) {
          cancel();
          return;
        }
        const drop = beginKeyDrop();
        const released = { id: d.point.id, target: next.target, at: next.at };
        setPreview(released);
        const clearDrop = () => setPreview((value) => (value === released ? null : value));
        d.admission.commit(
          () => {
            if (drag.current !== d) {
              clearDrop();
              drop.reject();
              return;
            }
            drag.current = null;
            next.commit((accepted) => {
              clearDrop();
              if (typeof accepted === 'number' && Number.isFinite(accepted)) drop.accept(accepted);
              else drop.reject();
            });
          },
          () => {
            if (drag.current === d) drag.current = null;
            clearDrop();
            drop.reject();
          }
        );
      }}
      onPointerCancel={lost}
      onLostPointerCapture={lost}
    >
      <ReviewKeyframeMarkers
        pillSelected
        dataAttr="property-key"
        verticalBand="top"
        disabled={props.busy}
        suppressClickIdRef={suppress}
        draggingId={draggingId ?? undefined}
        markers={markers}
        onSelect={(id) => {
          const point = curve.points.find((p) => p.id === id);
          if (point) {
            props.beforeAction(() => curve.seek(point.target));
            return;
          }
          const overview = curve.overviewPoints?.find((p) => p.id === id);
          if (overview) {
            props.beforeAction(() => {
              overview.activate();
              curve.seek(overview.target);
            });
          }
        }}
      />
    </div>
  );
}
