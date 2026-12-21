import { sequenceRanges } from './graphic-lane-layout';
import { useSequenceExecution } from './use-sequence';
import { GraphicLaneLayoutContext, projectGraphicFocusRegion } from './graphic-lane-layout';
import {
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  focusAnchorDuration,
} from '../../features/video/review/visual-anchor';
import { reviewTimelineHint } from './timeline-hints';
import {
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
  type ReviewMagnetHighlight,
  type ReviewTimelineMagnet,
} from './timeline-magnets';
import { revealSelectedTrackItem, ReviewTrackVisibilityButton } from './track-row';
import { reviewTrackMetrics, ReviewTrackRow, ReviewTrackCuts } from './track-row';
import { useReviewGestureGuide, useReviewResizeBoundary } from './timeline-resize-guide';
import {
  packQuickEditFocusRows,
  resolveQuickEditActiveFocusRegions,
  quickEditFocusType,
  reviewFocusTrack,
  resolveQuickEditFocusLink,
} from '../../features/video/review/advanced/focus-layout';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import { ReviewTimelineLabel } from './timeline-label';
import { reviewTimelineItemTone, reviewTimelineResizeHandleClassName } from './controls';
import { ScanEye, RectangleHorizontal, Search, Box, ZoomIn } from 'lucide-react';
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link2, Focus, Eye, EyeOff } from 'lucide-react';
import { translate, formatNumber, useAppLocale } from '../../platform/i18n';
import type { ReviewAnchor, ReviewEdit } from '../../features/video/review/types';
import type {
  QuickEditAdvancedState,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import {
  moveQuickEditZoomRegion,
  trimQuickEditZoomRegion,
} from '../../features/video/review/advanced/zoom';
import { SNAP_THRESHOLD_PX, getSnapCandidates } from '../../features/video/review/snap';
import { reviewTrackStatusButtonClassName, reviewTimeLabel } from './controls';
import { reviewTimelinePointerSource, type ReviewTrackProjection } from './track-projection';
import {
  createReviewTimelineDragIntent,
  reviewTimelineLaneTime,
  updateReviewRangeDrag,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import {
  focusKeyBoundaryKind,
  resolveFocusKeyLabel,
  resolveFocusKeyMoveBounds,
  ReviewKeyframeMarkers,
} from './keyframe-markers';
import {
  moveQuickEditFocusKey,
  resolveQuickEditFocusKeyPresentedTime,
  resolveQuickEditFocusPhaseAtResultTime,
} from '../../features/video/review/advanced/focus-keyframes';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';

type FocusRange = Pick<QuickEditZoomRegion, 'start' | 'end' | 'sourceAnchor' | 'visualAnchor'>;
type FocusAxis = Pick<ReviewTrackProjection, 'duration' | 'source' | 'output'>;

/** Focus feedback uses source seconds, including legacy ranges without a source anchor. */
function focusSourceSpan(
  range: FocusRange | undefined,
  projection: ReviewTrackProjection | undefined
) {
  if (!range) return undefined;
  return (
    range.sourceAnchor ?? {
      start: projection?.rawSource(range.start) ?? range.start,
      end: projection?.rawSource(range.end, 'end') ?? range.end,
    }
  );
}

type ZoomTrackProps = {
  graphics?: boolean | undefined;
  compact?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  sourceSelection?: ReviewAnchor | undefined;
  displayClock?: boolean;
  projection?: ReviewTrackProjection | undefined;
  enabled?: boolean;
  onToggleEnabled?(): void;
  duration: number;
  /** Result-time playhead; absent while the source point was removed by a cut. */
  time: number | null | (() => number | null);
  regions: readonly QuickEditZoomRegion[];
  edits: readonly ReviewEdit[];
  snapTimes?: readonly number[] | undefined;
  /** Source-to-result projection; removed source points return null. */
  toOutputTime(source: number): number | null;
  selectedId: string | null;
  selectedKeyId?: string | null | undefined;
  onSelect(id: string | null): void;
  onSelectKey?(regionId: string, keyId: string): void;
  onMoveKey?(regionId: string, keyId: string, nextAt: number): number | null | void;
  onAddKeyAtResultTime?(regionId: string, resultTime: number): void;
  onLink?(id: string, targetId: string | null): void;
  /** Transient connection-settings selection; a linked gap opens it instead of unlinking. */
  linkSelectedId?: string | null;
  onSelectLink?(id: string): void;
  onDragCommit(
    id: string,
    range: FocusRange & { timeDomain?: 'result' },
    edge: 'start' | 'end' | 'move',
    sourceAnchor?: QuickEditZoomRegion['sourceAnchor']
  ): void;
};

type ZoomDragState =
  | {
      kind: 'region';
      admission: ReturnType<typeof deferReviewGesture>;
      id: string;
      x: number;
      latestX: number;
      bypass: boolean;
      sourceAtPointer: number;
      width: number;
      edge: 'start' | 'end' | 'move';
      range: FocusRange;
      length: number;
      moved: boolean;
      dragIntent: ReviewTimelineDragIntent;
      node: HTMLDivElement;
      pointerId: number;
    }
  | {
      kind: 'key';
      admission: ReturnType<typeof deferReviewGesture>;
      id: string;
      keyId: string;
      x: number;
      latestX: number;
      bypass: boolean;
      width: number;
      laneLeft: number;
      initialAt: number;
      initialDisplay: number;
      draftAt: number;
      minAt: number;
      maxAt: number;
      moved: boolean;
      dragIntent: ReviewTimelineDragIntent;
      node: HTMLDivElement;
      pointerId: number;
    };

/**
 * Drag math for one zoom region: a move picks one snap delta for both edges and
 * keeps the region length, a trim snaps only the dragged edge, and the bounded
 * trim/move helpers enforce the neighbor window.
 */
function zoomDragRange(args: {
  edge: Extract<ZoomDragState, { kind: 'region' }>['edge'];
  delta: number;
  length: number;
  region: QuickEditZoomRegion;
  duration: number;
  widthPx: number;
  magnet: ReviewTimelineMagnet;
  bypass: boolean;
  /** Result-time candidates: projected edit/boundary edges plus the playhead. */
  snapEdges: readonly number[];
  regions: readonly QuickEditZoomRegion[];
  projection?: FocusAxis | undefined;
}): { start: number; end: number; guide: number | null; target: ReviewMagnetHighlight | null } {
  const { region, duration } = args;
  const threshold = (SNAP_THRESHOLD_PX * duration) / args.widthPx;
  const candidates = getSnapCandidates({
    edits: [],
    playhead: null,
    zoomRegions: args.regions.filter((item) => item.id !== region.id && !item.dormant),
    boundaries: args.snapEdges,
  });
  if (args.edge === 'move') {
    const freeStart = Math.max(0, Math.min(duration - args.length, region.start + args.delta));
    const match = args.magnet.range({
      edge: 'move',
      start: freeStart,
      end: freeStart + args.length,
      candidates,
      threshold,
      bypass: args.bypass,
    });
    const guidedStart =
      match.candidate === null
        ? freeStart
        : match.edge === 'start'
          ? match.time
          : match.time - args.length;
    const moved = moveQuickEditZoomRegion({
      regions: args.regions,
      id: region.id,
      requestedStart: guidedStart,
      timelineDuration: duration,
    });
    const accepted =
      match.candidate !== null &&
      Math.abs((match.edge === 'start' ? moved.start : moved.end) - match.time) <= 1e-6;
    return {
      start: moved.start,
      end: moved.end,
      guide: accepted ? match.candidate : null,
      target: accepted ? match.target : null,
    };
  }
  if (args.edge === 'start') {
    const requested = region.start + args.delta;
    const match = args.magnet.range({
      edge: 'start',
      start: requested,
      end: region.end,
      candidates,
      threshold,
      bypass: args.bypass,
    });
    const range = trimQuickEditZoomRegion({
      regions: args.regions,
      id: region.id,
      edge: 'start',
      time: Math.min(match.time, region.end - zoomTrimMinimum(args, 'start')),
      timelineDuration: duration,
    });
    const accepted = match.candidate !== null && Math.abs(range.start - match.time) <= 1e-6;
    return {
      ...range,
      guide: accepted ? match.candidate : null,
      target: accepted ? match.target : null,
    };
  }
  const requestedEnd = region.end + args.delta;
  const match = args.magnet.range({
    edge: 'end',
    start: region.start,
    end: requestedEnd,
    candidates,
    threshold,
    bypass: args.bypass,
  });
  const rangeEnd = trimQuickEditZoomRegion({
    regions: args.regions,
    id: region.id,
    edge: 'end',
    time: Math.max(match.time, region.start + zoomTrimMinimum(args, 'end')),
    timelineDuration: duration,
  });
  const accepted = match.candidate !== null && Math.abs(rangeEnd.end - match.time) <= 1e-6;
  return {
    ...rangeEnd,
    guide: accepted ? match.candidate : null,
    target: accepted ? match.target : null,
  };
}

/** Keep both grips usable without extending an already shorter authored region. */
function zoomTrimMinimum(
  args: {
    region: QuickEditZoomRegion;
    duration: number;
    widthPx: number;
    projection?: FocusAxis | undefined;
  },
  edge: 'start' | 'end'
): number {
  const { region, projection } = args;
  const sourceDuration = projection?.duration ?? args.duration;
  const widthTime = (24 * sourceDuration) / args.widthPx;
  const fixed =
    edge === 'start'
      ? (projection?.source(region.end, 'end') ?? region.end)
      : (projection?.source(region.start) ?? region.start);
  const sourceLimit = Math.max(
    0,
    Math.min(sourceDuration, fixed + (edge === 'start' ? -widthTime : widthTime))
  );
  const limit = projection?.output(sourceLimit) ?? sourceLimit;
  const minimum = edge === 'start' ? region.end - limit : limit - region.start;
  return Math.max(0.001, Math.min(region.end - region.start, minimum));
}

type ZoomTrackCommands = Pick<
  ZoomTrackProps,
  | 'time'
  | 'beforeAction'
  | 'onToggleEnabled'
  | 'toOutputTime'
  | 'onSelect'
  | 'onSelectKey'
  | 'onMoveKey'
  | 'onAddKeyAtResultTime'
  | 'onLink'
  | 'onSelectLink'
  | 'onDragCommit'
>;
type ZoomTrackVisualProps = Omit<ZoomTrackProps, keyof ZoomTrackCommands>;

/** Read the committed playhead only for snap gestures, not for static region presentation. */
function readZoomPlayhead(time: ZoomTrackProps['time']) {
  return typeof time === 'function' ? time() : time;
}

/** Camera stays on row zero; overlapping overlays pack from their current source ranges. */
export function ReviewZoomTrack(incoming: ZoomTrackProps) {
  const {
    time,
    beforeAction,
    onToggleEnabled,
    toOutputTime,
    onSelect,
    onSelectKey,
    onMoveKey,
    onAddKeyAtResultTime,
    onLink,
    onSelectLink,
    onDragCommit,
    ...visualProps
  } = incoming;
  const receivers = {
    time,
    beforeAction,
    onToggleEnabled,
    toOutputTime,
    onSelect,
    onSelectKey,
    onMoveKey,
    onAddKeyAtResultTime,
    onLink,
    onSelectLink,
    onDragCommit,
  };
  const committed = useRef(receivers);
  useLayoutEffect(() => {
    committed.current = receivers;
  });
  const hasBeforeAction = beforeAction !== undefined;
  const hasOnToggleEnabled = onToggleEnabled !== undefined;
  const hasOnSelectKey = onSelectKey !== undefined;
  const hasOnMoveKey = onMoveKey !== undefined;
  const hasOnAddKeyAtResultTime = onAddKeyAtResultTime !== undefined;
  const hasOnLink = onLink !== undefined;
  const hasOnSelectLink = onSelectLink !== undefined;
  const commands = useMemo<ZoomTrackCommands>(
    () => ({
      time: () => readZoomPlayhead(committed.current.time),
      ...(hasBeforeAction
        ? { beforeAction: (...args) => committed.current.beforeAction?.(...args) }
        : {}),
      ...(hasOnToggleEnabled
        ? { onToggleEnabled: (...args) => committed.current.onToggleEnabled?.(...args) }
        : {}),
      toOutputTime: (...args) => committed.current.toOutputTime(...args),
      onSelect: (...args) => committed.current.onSelect(...args),
      ...(hasOnSelectKey
        ? { onSelectKey: (...args) => committed.current.onSelectKey?.(...args) }
        : {}),
      ...(hasOnMoveKey ? { onMoveKey: (...args) => committed.current.onMoveKey?.(...args) } : {}),
      ...(hasOnAddKeyAtResultTime
        ? {
            onAddKeyAtResultTime: (...args) => committed.current.onAddKeyAtResultTime?.(...args),
          }
        : {}),
      ...(hasOnLink ? { onLink: (...args) => committed.current.onLink?.(...args) } : {}),
      ...(hasOnSelectLink
        ? { onSelectLink: (...args) => committed.current.onSelectLink?.(...args) }
        : {}),
      onDragCommit: (...args) => committed.current.onDragCommit(...args),
    }),
    [
      hasBeforeAction,
      hasOnToggleEnabled,
      hasOnSelectKey,
      hasOnMoveKey,
      hasOnAddKeyAtResultTime,
      hasOnLink,
      hasOnSelectLink,
    ]
  );
  return <ReviewZoomTrackPresentation {...visualProps} commands={commands} />;
}

const ReviewZoomTrackPresentation = memo(function ReviewZoomTrackPresentation({
  commands,
  ...visualProps
}: ZoomTrackVisualProps & { commands: ZoomTrackCommands }) {
  useAppLocale();
  const incoming: ZoomTrackProps = { ...visualProps, ...commands };
  const display = incoming.projection?.display;
  const sharedLayout = useContext(GraphicLaneLayoutContext);
  const useSharedGrid = Boolean(incoming.graphics && sharedLayout);
  const regions = useMemo<readonly QuickEditZoomRegion[]>(
    () =>
      display
        ? incoming.regions.map((item) => projectGraphicFocusRegion(item, display))
        : incoming.regions,
    [incoming.regions, display]
  );
  const props: ZoomTrackProps = display
    ? {
        ...incoming,
        duration: display.duration,
        projection: undefined,
        displayClock: true,
        time: () => {
          const value = readZoomPlayhead(incoming.time);
          return value === null ? null : display.resultToDisplay(value);
        },
        regions,
        snapTimes: incoming.snapTimes?.map((time) => display.sourceToDisplay(time)),
        edits: incoming.edits.map((edit) => ({
          ...edit,
          start: display.sourceToDisplay(edit.start),
          end: display.sourceToDisplay(edit.end, 'end'),
        })),
        toOutputTime: (time) => time,
        onDragCommit: (id, range, edge) =>
          incoming.onDragCommit(
            id,
            {
              ...(incoming.regions.find((region) => region.id === id)?.visualAnchor ||
              display.parts.some(
                ({ segment, start, end }) =>
                  segment.kind === 'cut' && range.start < end && range.end > start
              )
                ? anchorReviewVisualDisplay(range, display)
                : {
                    start: display.displayToResult(range.start),
                    end: display.displayToResult(range.end),
                  }),
              timeDomain: 'result',
            },
            edge
          ),
      }
    : incoming;
  const sourceDuration = props.projection?.duration ?? props.duration;
  const magnet = useReviewTimelineMagnet({
    domain: display ? 'display' : 'source',
  });
  const [guide, setGuide] = useState<number | null>(null);
  const [preview, setPreview] = useState<(FocusRange & { id: string }) | null>(null);
  const sharedLayoutRef = useRef(sharedLayout);
  useLayoutEffect(() => {
    sharedLayoutRef.current = sharedLayout;
  });
  const updatePreview = (next: (FocusRange & { id: string }) | null) => {
    setPreview(next);
    if (incoming.graphics) sharedLayoutRef.current?.setFocusPreview(next);
  };
  useEffect(
    () => () => {
      if (incoming.graphics) sharedLayoutRef.current?.setFocusPreview(null);
    },
    [incoming.graphics]
  );
  const [keyDraft, setKeyDraft] = useState<{ regionId: string; keyId: string; at: number } | null>(
    null
  );
  const drag = useRef<ZoomDragState | null>(null);
  useReviewDragEscape(drag, () => {
    magnet.highlight(null);
    updatePreview(null);
    setGuide(null);
    setKeyDraft(null);
  });
  const segments = useMemo<readonly ReviewTimeSegment[] | undefined>(
    () => display?.parts.map((part) => part.segment),
    [display]
  );
  const boundary = drag.current?.kind === 'region' ? drag.current : null;
  const originalRegion = props.regions.find((region) => region.id === boundary?.id);
  const originalSpan = focusSourceSpan(originalRegion, props.projection);
  const resizedSpan = focusSourceSpan(boundary?.range, props.projection);
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary &&
      boundary.edge !== 'move' &&
      props.regions.some((region) => region.id === boundary.id)
      ? (boundary.range.sourceAnchor?.[boundary.edge] ??
          props.projection?.source(boundary.range[boundary.edge], boundary.edge) ??
          boundary.range[boundary.edge])
      : null,
    originalSpan,
    resizedSpan
  );
  const shownRange = (region: QuickEditZoomRegion) =>
    preview?.id === region.id ? preview : region;
  const laneRegions = useMemo(
    () =>
      regions.filter(
        (region) => reviewFocusTrack(region) === (incoming.graphics ? 'annotationEffects' : 'zoom')
      ),
    [regions, incoming.graphics]
  );
  const { shownRegions, activeRegions, activeIds, rows, rowCount } = useMemo(() => {
    const shownRegions = regions.map((region): QuickEditZoomRegion => {
      if (preview?.id !== region.id) return region;
      const { sourceAnchor: _anchor, ...previous } = region;
      return { ...previous, ...preview };
    });
    const activeRegions = resolveQuickEditActiveFocusRegions(shownRegions);
    // Packing uses the same visible intervals as the blocks, independent of their effect clock.
    const rows: ReadonlyMap<string, number> = useSharedGrid
      ? sharedLayout!.focusRows
      : !laneRegions.length
        ? new Map<string, number>()
        : packQuickEditFocusRows(
            shownRegions
              .filter(
                (region) =>
                  reviewFocusTrack(region) === (incoming.graphics ? 'annotationEffects' : 'zoom')
              )
              .map(({ sourceAnchor, dormant, linkTo, ...region }) => ({
                ...region,
                ...sourceAnchor,
                ...(!dormant && linkTo ? { linkTo } : {}),
              }))
          );
    return {
      shownRegions,
      activeRegions,
      activeIds: new Set(activeRegions.map((region) => region.id)),
      rows,
      rowCount: Math.max(1, ...Array.from(rows.values(), (row) => row + 1)),
    };
  }, [regions, incoming.graphics, preview, laneRegions, useSharedGrid, sharedLayout?.focusRows]);
  const movingId =
    preview &&
    drag.current?.kind === 'region' &&
    drag.current.id === preview.id &&
    drag.current.moved
      ? preview.id
      : undefined;
  const movingRow = movingId ? rows.get(movingId) : undefined;
  useLayoutEffect(() => {
    const current = drag.current;
    if (!current || current.kind !== 'region' || current.id !== movingId || movingRow === undefined)
      return;
    return revealSelectedTrackItem(current.node);
  }, [movingId, movingRow]);
  const { edits, toOutputTime, duration } = props;
  // Static projected edit edges; the gesture reads the current playhead separately.
  const snapEdges = useMemo(() => {
    const values = new Set<number>([0, duration]);
    for (const value of [
      ...edits.flatMap((edit) => [edit.start, edit.end]),
      ...(props.snapTimes ?? []),
    ]) {
      const projected = toOutputTime(value);
      if (projected !== null) values.add(projected);
    }
    return [...values].sort((a, b) => a - b);
  }, [edits, toOutputTime, duration, props.snapTimes]);
  const sourceSnapEdges = getSnapCandidates({
    edits,
    boundaries: [0, props.projection?.duration ?? duration, ...(props.snapTimes ?? [])],
    playhead: null,
  });
  if (props.graphics && !laneRegions.length) return null;
  const lane = (
    <div
      data-ui={
        props.graphics ? 'gallery.videoReview.graphicMotionLane' : 'gallery.videoReview.zoomLane'
      }
      data-graphic-shared-grid={useSharedGrid ? 'true' : undefined}
      className={
        useSharedGrid
          ? 'pointer-events-none absolute inset-0'
          : 'relative rounded bg-[var(--sniptale-color-surface-hover)]'
      }
      style={
        useSharedGrid
          ? undefined
          : {
              height: rowCount * reviewTrackMetrics(props.compact).step,
            }
      }
    >
      {shownRegions
        .filter(
          (region) =>
            activeIds.has(region.id) &&
            reviewFocusTrack(region) === (incoming.graphics ? 'annotationEffects' : 'zoom')
        )
        .map((region) => (
          <ReviewZoomGapLink
            key={`link:${region.id}`}
            duration={props.duration}
            enabled={props.enabled}
            linkSelectedId={props.linkSelectedId}
            selected={props.selectedId === region.id || props.linkSelectedId === region.id}
            row={rows.get(region.id) ?? 0}
            compact={props.compact}
            next={nextFocusLink(activeRegions, region)}
            projection={props.projection}
            region={region}
            onLink={props.onLink}
            onSelectLink={props.onSelectLink}
          />
        ))}
      {laneRegions.map((region) => (
        <ReviewZoomRegionBlock
          key={region.id}
          {...props}
          authoredRegion={incoming.regions.find((item) => item.id === region.id) ?? region}
          displayMap={display}
          segments={segments}
          keyDraft={keyDraft?.regionId === region.id ? keyDraft : null}
          onKeyDraft={setKeyDraft}
          snapEdges={snapEdges}
          sourceSnapEdges={sourceSnapEdges}
          row={rows.get(region.id) ?? 0}
          region={region}
          magnet={magnet}
          range={shownRange(region)}
          selected={props.selectedId === region.id}
          dragging={
            preview?.id === region.id &&
            drag.current?.kind === 'region' &&
            drag.current.id === region.id &&
            drag.current.moved
          }
          conflict={!region.dormant && !activeIds.has(region.id)}
          drag={drag}
          onPreview={(value) => updatePreview(value && { id: region.id, ...value })}
          onGuide={setGuide}
          onResizeCommit={commitResize}
        />
      ))}
      {props.sourceSelection?.kind === 'range' ? (
        <div
          aria-hidden="true"
          data-ui="gallery.videoReview.focusRangePreview"
          className="pointer-events-none absolute inset-y-0 z-20 border
              border-[var(--sniptale-color-accent)] bg-[var(--sniptale-color-accent)]/10"
          style={{
            left: `${(props.sourceSelection.start / sourceDuration) * 100}%`,
            width: `${((props.sourceSelection.end - props.sourceSelection.start) / sourceDuration) * 100}%`,
          }}
        />
      ) : null}
      {!useSharedGrid ? <ReviewTrackCuts projection={incoming.projection} /> : null}
      {guide !== null ? (
        <div
          aria-hidden="true"
          data-zoom-guide="true"
          className="pointer-events-none absolute inset-y-0 z-20 w-px
              bg-[var(--sniptale-color-accent-emphasis)]"
          style={{
            left: `${(guide / sourceDuration) * 100}%`,
          }}
        />
      ) : null}
    </div>
  );
  if (props.graphics) return lane;
  return (
    <ReviewTrackRow
      track="zoom"
      muted={props.enabled === false}
      label={translate('gallery.videoReview.zoomTrack')}
      icon={Focus}
      controls={
        <>
          {props.onToggleEnabled ? (
            <ReviewTrackVisibilityButton
              track={'zoom'}
              label={translate('gallery.videoReview.zoomEnabled')}
              enabled={props.enabled !== false}
              onToggle={props.onToggleEnabled}
              className={`${reviewTrackStatusButtonClassName} !h-7 !min-h-7 !w-7 !px-1`}
              icon={props.enabled === false ? EyeOff : Eye}
            />
          ) : null}
        </>
      }
    >
      {lane}
    </ReviewTrackRow>
  );
});

/**
 * One gap affordance between active consecutive regions: an unlinked gap connects on
 * click; a connected gap selects its link settings instead of silently unlinking.
 */
function ReviewZoomGapLink(props: {
  selected: boolean;
  compact?: boolean | undefined;
  row: number;
  duration: number;
  enabled?: boolean | undefined;
  linkSelectedId?: string | null | undefined;
  next: QuickEditZoomRegion | undefined;
  projection: ReviewTrackProjection | undefined;
  region: QuickEditZoomRegion;
  onLink: ((id: string, targetId: string | null) => void) | undefined;
  onSelectLink: ((id: string) => void) | undefined;
}) {
  const { next, region } = props;
  if (!next || next.start <= region.end || quickEditFocusType(region) === 'border') return null;
  if (cutCrossesFocusLink(region, next, props.projection)) return null;
  if (props.enabled === false || (!props.onLink && !props.onSelectLink)) return null;
  const left = props.projection?.position(region.end, 'end') ?? region.end / props.duration;
  const right = props.projection?.position(next.start) ?? next.start / props.duration;
  if (!(right - left > 0)) return null;
  const connected = region.linkTo === next.id;
  const label = translate(
    connected ? 'gallery.videoReview.zoomLinkSettings' : 'gallery.videoReview.zoomConnect'
  );
  const metrics = reviewTrackMetrics(props.compact);
  const top = props.row * metrics.step + metrics.inset;
  return (
    <>
      {connected ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute z-[5] h-px bg-[var(--sniptale-color-text-muted)]"
          style={{
            left: `${left * 100}%`,
            width: `${(right - left) * 100}%`,
            top: top + metrics.body / 2,
          }}
        />
      ) : null}
      {props.selected ? (
        <button
          type="button"
          data-ui="gallery.videoReview.zoomLink"
          data-local-space-activation={connected ? 'true' : undefined}
          data-review-action-key={`zoom-link:${region.id}`}
          title={label}
          data-connected={connected ? 'true' : 'false'}
          aria-label={label}
          aria-pressed={connected && props.linkSelectedId === region.id}
          className={[
            'pointer-events-auto absolute z-[6] flex items-center justify-center rounded border',
            'bg-[var(--sniptale-color-surface-panel)] focus-visible:outline-none focus-visible:ring-1',
            'focus-visible:ring-[var(--sniptale-color-accent)]',
            reviewTimelineItemTone(
              props.linkSelectedId === region.id,
              reviewFocusTrack(region) === 'zoom' ? 'focus' : 'neutral'
            ),
            '!text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
          style={{
            left: `min(calc(${left * 100}% + 2px), calc(${right * 100}% - 22px))`,
            width: 20,
            height: 20,
            top: top + (metrics.body - 20) / 2,
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => {
            if (connected) {
              props.onSelectLink?.(region.id);
              return;
            }
            props.onLink?.(region.id, next.id);
            props.onSelectLink?.(region.id);
          }}
        >
          <Link2 size={13} aria-hidden="true" />
        </button>
      ) : null}
    </>
  );
}

function cutCrossesFocusLink(
  region: QuickEditZoomRegion,
  next: QuickEditZoomRegion,
  projection: ReviewTrackProjection | undefined
): boolean {
  const from = region.sourceAnchor;
  const to = next.sourceAnchor;
  return (
    !!from &&
    !!to &&
    !!projection?.cuts.some((cut) => cut.sourceStart < to.start && cut.sourceEnd > from.end)
  );
}

/** Authored and transient source anchors retain the plate geometry under cuts. */
function reviewZoomBlockPresentation(
  props: ZoomTrackProps & {
    region: QuickEditZoomRegion;
    range: FocusRange;
  }
) {
  const { region, range, projection, duration } = props;
  const anchor = range.sourceAnchor;
  const cutRange = anchor ?? (props.displayClock ? range : undefined);
  const cutOverlap =
    !!cutRange &&
    props.edits.some(
      (edit) => edit.kind === 'cut' && edit.start < cutRange.end && edit.end > cutRange.start
    );
  const authored = !!anchor;
  const sourceDuration = projection?.duration ?? duration;
  const left = authored
    ? (projection?.focus.position(anchor.start) ?? anchor.start / sourceDuration)
    : (projection?.position(range.start) ?? range.start / duration);
  const right = authored
    ? (projection?.focus.position(anchor.end, 'end') ?? anchor.end / sourceDuration)
    : (projection?.position(range.end, 'end') ?? range.end / duration);
  const kindLabel = translate(
    region.effect === '3d'
      ? 'gallery.videoReview.focus3d'
      : region.border
        ? 'gallery.videoReview.focusBorder'
        : region.spotlight?.effect === 'magnify'
          ? 'gallery.videoReview.focusLens'
          : region.spotlight
            ? 'gallery.videoReview.focusSpotlight'
            : 'gallery.videoReview.zoomRegionLabel'
  );
  const label =
    `${kindLabel} ` +
    `${reviewTimeLabel(anchor?.start ?? region.start)} – ${reviewTimeLabel(anchor?.end ?? region.end)}` +
    (cutOverlap ? ` · ${translate('gallery.videoReview.cutOverlapHint')}` : '');
  return {
    cutOverlap,
    kindLabel,
    label,
    style: { left: `${left * 100}%`, width: `${(right - left) * 100}%` },
  };
}

/** Focus gestures preserve source-frame width across cuts and video Speed. */
function projectFocusDrag(
  props: ZoomTrackProps & {
    region: QuickEditZoomRegion;
    snapEdges: readonly number[];
    sourceSnapEdges: readonly number[];
    magnet: ReviewTimelineMagnet;
  },
  current: Extract<ZoomDragState, { kind: 'region' }>,
  pixels: number,
  bypass: boolean
): FocusRange & { guide: number | null; target: ReviewMagnetHighlight | null } {
  const projection = props.projection;
  const axis = projection?.focus;
  const anchored = (region: QuickEditZoomRegion) => {
    if (!projection) return region;
    const source = region.sourceAnchor ?? {
      start: projection.rawSource(region.start),
      end: projection.rawSource(region.end, 'end'),
    };
    return { ...region, start: source.start, end: source.end };
  };
  const region = anchored(props.region);
  const time = readZoomPlayhead(props.time);
  const playhead = time === null ? null : (projection?.source(time) ?? time);
  const edges = projection ? props.sourceSnapEdges : props.snapEdges;
  const snapEdges =
    playhead === null || edges.includes(playhead)
      ? edges
      : [...edges, playhead].sort((a, b) => a - b);
  const next = zoomDragRange({
    edge: current.edge,
    magnet: props.magnet,
    delta:
      axis?.delta(current.sourceAtPointer, pixels, current.width) ??
      (pixels / current.width) * props.duration,
    length: region.end - region.start,
    region,
    duration: axis?.resultDuration ?? props.duration,
    widthPx: current.width,
    projection: axis,
    bypass,
    snapEdges,
    regions: props.regions.map(anchored),
  });
  const guide = next.guide;
  if (!projection) return { start: next.start, end: next.end, guide, target: next.target };
  const sourceAnchor = {
    start: next.start,
    end: next.end,
  };
  const start = projection.output(projection.focus.source(sourceAnchor.start));
  const end = projection.output(projection.focus.source(sourceAnchor.end, 'end'));
  return {
    ...(start < end ? { start, end } : { start: props.region.start, end: props.region.end }),
    sourceAnchor,
    guide,
    target: start < end ? next.target : null,
  };
}

function ReviewZoomRegionBlock(
  props: ZoomTrackProps & {
    row: number;
    region: QuickEditZoomRegion;
    authoredRegion: QuickEditZoomRegion;
    displayMap?: ReviewTrackProjection['display'] | undefined;
    segments?: readonly ReviewTimeSegment[] | undefined;
    keyDraft: { regionId: string; keyId: string; at: number } | null;
    onKeyDraft(draft: { regionId: string; keyId: string; at: number } | null): void;
    range: FocusRange;
    magnet: ReviewTimelineMagnet;
    selected: boolean;
    dragging: boolean;
    conflict: boolean;
    drag: React.RefObject<ZoomDragState | null>;
    snapEdges: readonly number[];
    sourceSnapEdges: readonly number[];
    onPreview(range: FocusRange | null): void;
    onGuide(guide: number | null): void;
    onResizeCommit(gesture: object | null): void;
  }
) {
  const { region, authoredRegion, displayMap, segments, duration, onPreview, onGuide, onKeyDraft } =
    props;
  const { cutOverlap, kindLabel, label, style } = reviewZoomBlockPresentation(props);
  const sequence = useSequenceExecution();
  const pieces =
    sequence && !props.dragging ? sequenceRanges(authoredRegion.visualAnchor) : undefined;
  const locale = useAppLocale();
  const isKeyedZoom =
    quickEditFocusType(authoredRegion) === 'zoom' && (authoredRegion.keys?.length ?? 0) > 0;
  const scaleLabel = `${formatNumber(region.transform.scale, { maximumFractionDigits: 1 }, locale)}×`;
  const tone = reviewTimelineItemTone(
    props.selected,
    reviewFocusTrack(region) === 'zoom' ? 'focus' : 'neutral'
  );
  const suppressMarkerClickId = useRef<string | null>(null);
  const prevSelected = useRef(props.selected);
  const doubleClickArmed = useRef(false);
  const lastDragMoved = useRef(false);
  if (prevSelected.current !== props.selected) {
    if (!props.selected) doubleClickArmed.current = false;
    prevSelected.current = props.selected;
  }
  const keyDisplayTime = (at: number, presented: number | null): number => {
    if (!displayMap) return region.start + at * (region.end - region.start);
    if (presented !== null) return displayMap.resultToDisplay(presented);
    return authoredRegion.visualAnchor
      ? displayReviewVisualAnchor(
          authoredRegion,
          displayMap,
          at * focusAnchorDuration(authoredRegion)
        )
      : authoredRegion.sourceAnchor && authoredRegion.timeDomain !== 'result'
        ? displayMap.sourceToDisplay(
            authoredRegion.sourceAnchor.start +
              at * (authoredRegion.sourceAnchor.end - authoredRegion.sourceAnchor.start)
          )
        : displayMap.resultToDisplay(
            authoredRegion.start + at * (authoredRegion.end - authoredRegion.start)
          );
  };
  const isOwnedDrag = (
    current: ZoomDragState | null,
    event: React.PointerEvent<HTMLDivElement>
  ): current is ZoomDragState =>
    !!current && current.pointerId === event.pointerId && current.node === event.currentTarget;
  const cancel = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = props.drag.current;
    if (!isOwnedDrag(current, event)) return;
    props.drag.current = null;
    suppressMarkerClickId.current = null;
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    props.magnet.highlight(null);
    current.admission.cancel();
    onPreview(null);
    onGuide(null);
    onKeyDraft(null);
  };
  const begin = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || props.drag.current) return;
    event.stopPropagation();
    lastDragMoved.current = false;
    suppressMarkerClickId.current = null;
    const target = event.target;
    const keyId =
      target instanceof Element
        ? target.closest<HTMLElement>('[data-focus-key]')?.dataset['focusKey']
        : undefined;
    const laneBounds = event.currentTarget.parentElement!.getBoundingClientRect();
    if (keyId && authoredRegion.keys?.length) {
      doubleClickArmed.current = false;
      const index = authoredRegion.keys.findIndex((item) => item.id === keyId);
      const key = index >= 0 ? authoredRegion.keys[index] : undefined;
      if (!key) return;
      const presented = resolveQuickEditFocusKeyPresentedTime(authoredRegion, key.at, segments);
      if (presented === null) return;
      const bounds = resolveFocusKeyMoveBounds(authoredRegion.keys, index);
      if (!bounds) return;
      const { minAt, maxAt } = bounds;
      const admission = deferReviewGesture(
        props.beforeAction,
        () => props.onSelectKey?.(region.id, keyId),
        'click'
      );
      props.drag.current = {
        kind: 'key',
        admission,
        id: region.id,
        keyId,
        x: event.clientX,
        latestX: event.clientX,
        bypass: event.altKey,
        width: laneBounds.width,
        laneLeft: laneBounds.left,
        initialAt: key.at,
        initialDisplay: keyDisplayTime(key.at, presented),
        draftAt: key.at,
        minAt,
        maxAt,
        moved: false,
        dragIntent: createReviewTimelineDragIntent(event.clientX, 'key'),
        node: event.currentTarget,
        pointerId: event.pointerId,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const admission = deferReviewGesture(
      props.beforeAction,
      () => props.onSelect(region.id),
      'click'
    );
    const edge =
      target instanceof Element
        ? target.closest('[data-zoom-edge]')?.getAttribute('data-zoom-edge')
        : null;
    if (edge) doubleClickArmed.current = false;
    const mode = edge === 'start' || edge === 'end' ? edge : 'move';
    props.drag.current = {
      kind: 'region',
      admission,
      id: region.id,
      x: event.clientX,
      latestX: event.clientX,
      bypass: event.altKey,
      sourceAtPointer: reviewTimelinePointerSource(
        event.clientX,
        laneBounds,
        duration,
        props.projection
      ),
      width: laneBounds.width,
      edge: mode,
      range: props.range,
      length: region.end - region.start,
      moved: false,
      dragIntent: createReviewTimelineDragIntent(
        event.clientX,
        mode === 'move' ? 'move' : 'resize'
      ),
      node: event.currentTarget,
      pointerId: event.pointerId,
    };
    if (mode !== 'move') onPreview(props.range);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const applyKeyMove = (
    current: Extract<ZoomDragState, { kind: 'key' }>,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    current.latestX = clientX;
    current.bypass = bypass;
    if (current.minAt > current.maxAt) {
      if (commitUi) props.magnet.highlight(null);
      return;
    }
    const deltaDisplay = ((clientX - current.x) / current.width) * duration;
    const rawDisplayTime = Math.max(0, Math.min(duration, current.initialDisplay + deltaDisplay));
    const match = props.magnet.point({
      time: rawDisplayTime,
      threshold: (SNAP_THRESHOLD_PX * duration) / current.width,
      bounds: { start: region.start, end: region.end },
      bypass,
    });
    const resolveKeyAt = (displayTime: number) => {
      const resultTime = displayMap ? displayMap.displayToResult(displayTime) : displayTime;
      const resolved = resolveQuickEditFocusPhaseAtResultTime(authoredRegion, resultTime, segments);
      if (resolved === null) return null;
      const clamped = Math.max(current.minAt, Math.min(current.maxAt, resolved));
      const presented = resolveQuickEditFocusKeyPresentedTime(authoredRegion, clamped, segments);
      if (presented === null) return null;
      return {
        at: clamped,
        clamped: Math.abs(clamped - resolved) > 1e-6,
        displayTime: keyDisplayTime(clamped, presented),
      };
    };
    let chosen = match.candidate !== null ? resolveKeyAt(match.time) : null;
    let acceptedTarget: ReviewMagnetHighlight | null = null;
    if (
      chosen &&
      match.candidate !== null &&
      !chosen.clamped &&
      Math.abs(chosen.displayTime - match.time) <= 1e-6
    ) {
      acceptedTarget = match.target;
    } else {
      chosen = resolveKeyAt(rawDisplayTime);
    }
    if (commitUi) props.magnet.highlight(acceptedTarget);
    if (!chosen) return;
    current.draftAt = chosen.at;
    if (commitUi) onKeyDraft({ regionId: region.id, keyId: current.keyId, at: chosen.at });
  };
  const applyRegionMove = (
    current: Extract<ZoomDragState, { kind: 'region' }>,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    current.latestX = clientX;
    current.bypass = bypass;
    const next = projectFocusDrag(props, current, clientX - current.x, bypass);
    const valid = next.start < next.end;
    if (commitUi) {
      props.magnet.highlight(valid ? next.target : null);
      onGuide(valid && current.edge === 'move' ? next.guide : null);
    }
    if (valid) {
      const { guide: _guide, target: _target, ...range } = next;
      current.range = range;
      if (commitUi) onPreview(range);
    }
  };
  useReviewTimelineMagnetModifier(props.magnet, (bypass) => {
    const current = props.drag.current;
    if (!current || !current.moved || current.id !== region.id) return;
    if (current.kind === 'key') applyKeyMove(current, current.latestX, bypass);
    else applyRegionMove(current, current.latestX, bypass);
  });
  let draftKeyDisplayTime: number | null = null;
  const keyMarkers = (authoredRegion.keys ?? [])
    .map((key, index) => {
      const draft = props.keyDraft && props.keyDraft.keyId === key.id ? props.keyDraft : null;
      const at = draft ? draft.at : key.at;
      const presented = resolveQuickEditFocusKeyPresentedTime(authoredRegion, at, segments);
      const unreachable = presented === null;
      const displayAt = keyDisplayTime(at, presented);
      if (draft && !unreachable) draftKeyDisplayTime = displayAt;
      const boundary = focusKeyBoundaryKind(key);
      const markerLabel = resolveFocusKeyLabel(authoredRegion, key, index);
      const title = unreachable
        ? `${markerLabel} · ${translate('gallery.videoReview.focusKeyHidden')}`
        : `${markerLabel} · ${reviewTimeLabel(presented)}`;
      return {
        id: key.id,
        positionPercent: displayMap
          ? ((displayAt - region.start) / Math.max(0.001, region.end - region.start)) * 100
          : at * 100,
        label: markerLabel,
        title,
        selected: props.selected && props.selectedKeyId === key.id,
        unreachable,
        draggable: !unreachable && boundary === null,
        boundary: boundary ?? undefined,
      };
    })
    .filter((marker) => !sequence || !marker.unreachable);
  const keyGesture =
    props.drag.current?.kind === 'key' &&
    props.drag.current.id === region.id &&
    props.keyDraft?.regionId === region.id &&
    props.keyDraft.keyId === props.drag.current.keyId
      ? props.drag.current
      : null;
  const draftRegionId =
    keyGesture && draftKeyDisplayTime !== null ? props.keyDraft!.regionId : null;
  const draftKeyId = keyGesture && draftKeyDisplayTime !== null ? props.keyDraft!.keyId : null;
  const draftKeyAt = keyGesture && draftKeyDisplayTime !== null ? props.keyDraft!.at : null;
  const keyDraftPatch = useMemo<
    ((advanced: QuickEditAdvancedState) => QuickEditAdvancedState) | undefined
  >(() => {
    if (!keyGesture || !draftRegionId || !draftKeyId || draftKeyAt === null) return undefined;
    return (advanced) => {
      const target = advanced.zoom.regions.find((item) => item.id === draftRegionId);
      if (!target || target.dormant) return advanced;
      const moved = moveQuickEditFocusKey(target, draftKeyId, draftKeyAt);
      if (!moved || moved === target) return advanced;
      return {
        ...advanced,
        zoom: {
          ...advanced.zoom,
          regions: advanced.zoom.regions.map((item) => (item.id === draftRegionId ? moved : item)),
        },
      };
    };
  }, [keyGesture, draftRegionId, draftKeyId, draftKeyAt]);
  const beginKeyDrop = useReviewGestureGuide(
    keyGesture,
    keyGesture ? draftKeyDisplayTime : null,
    keyDraftPatch
  );
  return (
    <div
      role="button"
      ref={props.selected ? revealSelectedTrackItem : undefined}
      data-focus-conflict={props.conflict ? 'true' : undefined}
      data-review-draggable="true"
      data-review-dragging={props.dragging ? 'true' : undefined}
      data-cut-suppressed={cutOverlap ? 'true' : 'false'}
      data-review-removal-key={`focus:${region.id}`}
      data-review-snap-domain={
        !props.range.sourceAnchor && props.displayClock ? 'display' : undefined
      }
      data-review-snap-start={
        props.range.sourceAnchor?.start ??
        props.projection?.source(props.range.start) ??
        props.range.start
      }
      data-review-snap-end={
        props.range.sourceAnchor?.end ??
        props.projection?.source(props.range.end, 'end') ??
        props.range.end
      }
      tabIndex={0}
      aria-label={label}
      title={`${label}${region.spotlight || region.border || isKeyedZoom ? '' : ` · ${scaleLabel}`}`}
      data-review-hint={reviewTimelineHint(
        kindLabel,
        region.start,
        region.end,
        [
          region.spotlight || region.border || isKeyedZoom ? '' : scaleLabel,
          cutOverlap ? translate('gallery.videoReview.cutOverlapHint') : '',
        ]
          .filter(Boolean)
          .join('\n')
      )}
      aria-pressed={props.selected}
      className={`group/pill pointer-events-auto absolute inset-y-0 z-[5] cursor-grab rounded border text-xs
          active:cursor-grabbing ${tone}`}
      style={{
        ...style,
        clipPath: pieces?.clipPath,
        top:
          props.row * reviewTrackMetrics(props.compact).step +
          reviewTrackMetrics(props.compact).inset,
        height: reviewTrackMetrics(props.compact).body,
        bottom: 'auto',
      }}
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        const target = event.target instanceof Element ? event.target : null;
        const onInteractiveChild = !!target?.closest('[data-zoom-edge],[data-focus-key],button');
        if (event.detail <= 1) doubleClickArmed.current = props.selected && !onInteractiveChild;
        else if (onInteractiveChild) doubleClickArmed.current = false;
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        const armed = doubleClickArmed.current;
        doubleClickArmed.current = false;
        if (!armed || lastDragMoved.current || !props.onAddKeyAtResultTime) return;
        if (
          event.target instanceof Element &&
          event.target.closest('[data-zoom-edge],[data-focus-key],button')
        )
          return;
        const displayTime = reviewTimelineLaneTime(event, duration);
        if (displayTime === null) return;
        const resultTime = displayMap ? displayMap.displayToResult(displayTime) : displayTime;
        props.onAddKeyAtResultTime(region.id, resultTime);
      }}
      onClick={() => {
        suppressMarkerClickId.current = null;
      }}
      onPointerDown={begin}
      onPointerMove={(event) => {
        const current = props.drag.current;
        if (!isOwnedDrag(current, event)) return;
        const intent = current.kind === 'key' ? 'key' : current.edge === 'move' ? 'move' : 'resize';
        if (!updateReviewRangeDrag(current, event.clientX, intent)) {
          if (current.kind === 'region' && !current.dragIntent.armed) {
            current.sourceAtPointer = reviewTimelinePointerSource(
              event.clientX,
              event.currentTarget.parentElement!.getBoundingClientRect(),
              duration,
              props.projection
            );
          }
          return;
        }
        if (current.kind === 'key') {
          applyKeyMove(current, event.clientX, event.altKey);
          return;
        }
        applyRegionMove(current, event.clientX, event.altKey);
      }}
      onPointerUp={(event) => {
        const current = props.drag.current;
        if (!isOwnedDrag(current, event)) return;
        if (current.moved) {
          if (event.clientX !== current.latestX || event.altKey !== current.bypass) {
            if (current.kind === 'key') applyKeyMove(current, event.clientX, event.altKey, false);
            else applyRegionMove(current, event.clientX, event.altKey, false);
          }
        }
        props.drag.current = null;
        props.magnet.highlight(null);
        onGuide(null);
        const clearDrop = () => {
          if (props.drag.current) return;
          onPreview(null);
          onKeyDraft(null);
        };
        lastDragMoved.current = current.moved;
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
        if (current.kind === 'key') {
          suppressMarkerClickId.current = current.keyId;
          if (current.moved) {
            if (Math.abs(current.draftAt - current.initialAt) > 1e-9) {
              onKeyDraft({ regionId: current.id, keyId: current.keyId, at: current.draftAt });
              const drop = beginKeyDrop();
              current.admission.commit(
                () => {
                  clearDrop();
                  const accepted = props.onMoveKey?.(current.id, current.keyId, current.draftAt);
                  if (typeof accepted === 'number' && Number.isFinite(accepted))
                    drop.accept(accepted);
                  else drop.reject();
                },
                () => {
                  clearDrop();
                  drop.reject();
                }
              );
            } else {
              clearDrop();
              current.admission.cancel();
            }
          } else {
            current.admission.select();
          }
          return;
        }
        if (current.moved) {
          const changed =
            current.range.sourceAnchor && region.sourceAnchor
              ? current.range.sourceAnchor.start !== region.sourceAnchor.start ||
                current.range.sourceAnchor.end !== region.sourceAnchor.end
              : current.range.start !== region.start || current.range.end !== region.end;
          onPreview(current.range);
          current.admission.commit(() => {
            clearDrop();
            if (current.edge !== 'move' && changed) props.onResizeCommit(current);
            if (current.range.sourceAnchor)
              props.onDragCommit(
                current.id,
                { start: current.range.start, end: current.range.end },
                current.edge,
                current.range.sourceAnchor
              );
            else props.onDragCommit(current.id, current.range, current.edge);
          }, clearDrop);
        } else {
          clearDrop();
          if (current.edge === 'move') current.admission.select();
          else current.admission.cancel();
        }
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        (props.beforeAction ?? ((action) => action()))(() => props.onSelect(region.id));
      }}
    >
      <span
        style={pieces?.label}
        className="pointer-events-none absolute inset-y-0 inset-x-3 text-[10px]"
      >
        <ReviewTimelineLabel
          icon={
            region.effect === '3d' ? (
              <Box size={13} aria-hidden="true" />
            ) : region.border ? (
              <RectangleHorizontal size={13} aria-hidden="true" />
            ) : region.spotlight?.effect === 'magnify' ? (
              <Search size={13} aria-hidden="true" />
            ) : region.spotlight ? (
              <ScanEye size={13} />
            ) : (
              <ZoomIn size={13} aria-hidden="true" />
            )
          }
          name={translate(
            region.effect === '3d'
              ? 'gallery.videoReview.focus3d'
              : region.border
                ? 'gallery.videoReview.focusBorder'
                : region.spotlight?.effect === 'magnify'
                  ? 'gallery.videoReview.focusLens'
                  : region.spotlight
                    ? 'gallery.videoReview.focusSpotlight'
                    : 'gallery.videoReview.zoomRegionLabel'
          )}
          value={
            region.effect === '3d' || region.spotlight || region.border || isKeyedZoom
              ? undefined
              : scaleLabel
          }
        />
      </span>
      <ReviewKeyframeMarkers
        pillSelected={props.selected}
        dataAttr="focus-key"
        draggingId={keyGesture?.keyId}
        markers={keyMarkers}
        verticalBand="top"
        suppressClickIdRef={suppressMarkerClickId}
        onSelect={(keyId) =>
          (props.beforeAction ?? ((action) => action()))(() =>
            props.onSelectKey?.(region.id, keyId)
          )
        }
      />
      {(['start', 'end'] as const).map((edge) => (
        <span
          key={edge}
          data-zoom-edge={edge}
          className={`${reviewTimelineResizeHandleClassName}
              ${edge === 'start' ? 'left-0' : 'right-0'}`}
        ></span>
      ))}
    </div>
  );
}

/** The shared resolver rejects every intervening focus, including other types. */
function nextFocusLink(regions: readonly QuickEditZoomRegion[], region: QuickEditZoomRegion) {
  if (quickEditFocusType(region) === 'border') return undefined;
  const linked = resolveQuickEditFocusLink(regions, region.id);
  if (linked) return linked.target;
  const candidates = regions
    .filter(
      (item) =>
        !item.dormant &&
        item.id !== region.id &&
        quickEditFocusType(item) === quickEditFocusType(region) &&
        item.start > region.end
    )
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const target = candidates[0];
  if (!target) return undefined;
  return resolveQuickEditFocusLink(
    regions.map((item) => (item.id === region.id ? { ...item, linkTo: target.id } : item)),
    region.id
  )?.target;
}
