import { planReviewCutTransitions } from '../../features/video/review/cuts';
import { REVIEW_TRANSITION_MIN_SIDE } from '../../features/video/review/transition-edit';
import { SOURCE_STYLE_EDGE_EPSILON } from '../../features/video/review/advanced/source-style';
import type { QuickEditSourceStyle } from '../../features/video/review/advanced/types';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineMagnet, useReviewTimelineMagnetModifier } from './timeline-magnets';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import { ReviewTimelineLabel } from './timeline-label';
import { reviewTimelineItemTone, reviewTimelineResizeHandleClassName } from './controls';
import { Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Scissors, Gauge, Snowflake, Blend } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type {
  ReviewAnchor,
  ReviewAnnotation,
  ReviewEdit,
  ReviewTransitionSettings,
} from '../../features/video/review/types';
import { reviewTimeLabel } from './controls';
import { SequenceControlsContext, ReviewVideoRows, ReviewSequenceClips } from './sequence-controls';
import {
  ReviewCommentMarkers,
  type ReviewHoveredAnnotationSource,
} from './timeline-comment-markers';
import {
  finishReviewRangeDrag,
  reviewRangeDragHandle,
  startReviewRangeDrag,
  updateReviewRangeDrag,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import { snapReviewEditDrag } from './timeline-edit-snap';
import {
  ReviewSourceStyleBlock,
  reviewSourceRangeStyle,
  reviewSourceRowClass,
  visibleSourceRowCount,
  type ReviewSourceStyleTimelineItem,
} from './source-style-timeline';
import { sourceStyleDisplayRange, type SourceStyleDisplayEditEdge } from './use-source-styles';

export type ReviewSourceLaneContentProps = {
  selection: ReviewAnchor;
  annotations: readonly ReviewAnnotation[];
  selectedAnnotationId?: string | null | undefined;
  hoveredAnnotation?: ReviewHoveredAnnotationSource | null | undefined;
  hoveredAnnotationId?: string | null | undefined;
  edits?: readonly ReviewEdit[];
  selectedEditId?: string | undefined;
  sourceStyles?: readonly QuickEditSourceStyle[] | undefined;
  sourceDisplay?: ReturnType<typeof createReviewDisplayMap> | undefined;
  sourceDuration?: number | undefined;
  sourceEdits?: readonly ReviewEdit[] | undefined;
  selectedSourceStyleId?: string | null | undefined;
  onSelectSourceStyle?: ((id: string) => void) | undefined;
  onChangeSourceStyle?:
    | ((
        id: string,
        range: { start: number; end: number },
        edge?: SourceStyleDisplayEditEdge
      ) => boolean | void | Promise<boolean | void>)
    | undefined;
  onChangeCutTransition?:
    | ((
        edit: ReviewEdit,
        transition: ReviewTransitionSettings
      ) => boolean | void | Promise<boolean | void>)
    | undefined;
  onPreviewCutTransition?:
    | ((preview: { editId: string; transition: ReviewTransitionSettings } | null) => void)
    | undefined;
};

type SelectionProps = Omit<ReviewSourceLaneContentProps, 'selection'> & {
  selection?: ReviewAnchor;
  sourceCompact?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  rangeEnabled?: boolean;
  drawingRange?: Extract<ReviewAnchor, { kind: 'range' }> | null | undefined;
  drawingKind?: 'cut' | 'speed' | undefined;
  freezeRangeEnabled?: boolean | undefined;
  snapClock?: { output(time: number): number; fromDisplay?(time: number): number } | undefined;
  duration: number;
  time: number | (() => number);
  boundaries?: readonly number[];
  snapTimes?: readonly number[] | undefined;
  snapToKeyframes?: boolean;
  onEdit?(edit: ReviewEdit): void;
  onChangeEdit?(edit: ReviewEdit, range: ReviewAnchor): boolean | void | Promise<boolean | void>;
  onSeek(time: number): void;
  onSelect(value: ReviewAnchor): void;
  onComment(annotation: ReviewAnnotation): void;
};
const percent = (time: number, duration: number) => `${(time / duration) * 100}%`;

/** One source lane; existing edits can be moved or resized directly. */
export function ReviewSourceLane(props: SelectionProps) {
  const [guide, setGuide] = useState<number | null>(null);
  const [draggingCutId, setDraggingCutId] = useState<string | null>(null);
  const [transitionDraft, setTransitionDraft] = useState<{
    id: string;
    start: number;
    end: number;
  } | null>(null);
  const edits = props.edits;
  const sourceDisplay = useMemo(
    () => props.sourceDisplay ?? createReviewDisplayMap(props.duration, edits ?? []),
    [props.sourceDisplay, props.duration, edits]
  );
  const sourceInputs = useMemo(
    () =>
      resolveSourceCutTransitionInputs(
        props.duration,
        edits ?? [],
        sourceDisplay,
        props.sourceDuration,
        props.sourceEdits
      ),
    [props.duration, edits, sourceDisplay, props.sourceDuration, props.sourceEdits]
  );
  const selectedCutTransition = useMemo(() => {
    if (!props.selectedEditId || draggingCutId === props.selectedEditId) return null;
    const edit = edits?.find((item) => item.id === props.selectedEditId);
    return edit?.kind === 'cut' && edit.transition ? edit : null;
  }, [edits, props.selectedEditId, draggingCutId]);
  const styleItems = useMemo<ReviewSourceStyleTimelineItem[]>(
    () =>
      (props.sourceStyles ?? []).flatMap((style) => {
        const range = sourceStyleDisplayRange(style, sourceDisplay);
        return range ? [{ style, start: range.start, end: range.end }] : [];
      }),
    [props.sourceStyles, sourceDisplay]
  );
  const packing = useMemo(
    () =>
      packReviewSourceRows(
        transitionDraft
          ? (edits ?? []).map((edit) =>
              edit.id === transitionDraft.id ? { ...edit, ...transitionDraft } : edit
            )
          : (edits ?? []),
        styleItems
      ),
    [edits, transitionDraft, styleItems]
  );
  const hasTimedAnnotations = useMemo(
    () =>
      props.annotations.some(
        (annotation) => annotation.anchor.kind === 'point' || annotation.anchor.kind === 'range'
      ),
    [props.annotations]
  );
  const separateStyles = !!useContext(SequenceControlsContext) && styleItems.length > 0;
  const styles = styleItems.map((item) => (
    <ReviewSourceStyleBlock
      key={`style:${item.style.id}`}
      item={item}
      peerRanges={styleItems
        .filter((peer) => peer.style.id !== item.style.id)
        .map((peer) => ({ start: peer.start, end: peer.end }))}
      styles={props.sourceStyles ?? []}
      display={sourceDisplay}
      duration={props.duration}
      time={props.time}
      edits={edits}
      snapTimes={props.snapTimes}
      snapClock={props.snapClock}
      separateLane={separateStyles}
      row={
        separateStyles
          ? 0
          : packing.count > 1
            ? packing.rows.get(`style:${item.style.id}`)
            : undefined
      }
      selected={props.selectedSourceStyleId === item.style.id}
      rangeEnabled={props.rangeEnabled}
      beforeAction={props.beforeAction}
      {...(props.onSelectSourceStyle ? { onSelect: props.onSelectSourceStyle } : {})}
      {...(props.onChangeSourceStyle ? { onChange: props.onChangeSourceStyle } : {})}
      onSnap={setGuide}
    />
  ));
  const height = separateStyles
    ? props.sourceCompact
      ? 'h-8'
      : 'h-12'
    : packing.count > 3
      ? 'h-[116px]'
      : packing.count === 3
        ? 'h-[88px]'
        : packing.count === 2
          ? 'h-[60px]'
          : props.sourceCompact
            ? 'h-8'
            : 'h-12';
  return (
    <ReviewVideoRows
      compact={props.sourceCompact}
      styles={styles}
      selectedStyleId={props.selectedSourceStyleId}
    >
      <div
        data-review-clip-row=""
        data-ui="gallery.videoReview.sourceLane"
        style={
          packing.count > visibleSourceRowCount
            ? { height: 32 + (packing.count - 1) * 28 }
            : undefined
        }
        className={`relative ${height} rounded bg-[var(--sniptale-color-surface-hover)]
          ${hasTimedAnnotations ? 'mt-6' : 'mt-1'}`}
      >
        <ReviewSequenceClips />
        {guide !== null ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 z-20 w-px
              bg-[var(--sniptale-color-accent-emphasis)]"
            style={{ left: percent(guide, props.duration) }}
          />
        ) : null}
        {props.drawingRange ? (
          <div
            data-ui="gallery.videoReview.sourceDrawPreview"
            aria-hidden="true"
            className={[
              'pointer-events-none absolute inset-y-0 rounded border',
              reviewTimelineItemTone(false, props.drawingKind),
            ].join(' ')}
            style={{
              left: percent(props.drawingRange.start, props.duration),
              width: percent(props.drawingRange.end - props.drawingRange.start, props.duration),
            }}
          />
        ) : null}
        {edits?.map((edit) => (
          <ReviewEditBlock
            key={`edit:${edit.id}`}
            {...props}
            onSnap={setGuide}
            edit={edit}
            row={packing.count > 1 ? packing.rows.get(`edit:${edit.id}`) : undefined}
            {...(edit.kind === 'freeze'
              ? { rangeEnabled: props.freezeRangeEnabled ?? props.rangeEnabled ?? true }
              : {})}
            {...(edit.kind === 'transition' ? { onPreview: setTransitionDraft } : {})}
            {...(edit.kind === 'cut'
              ? {
                  onDragStateChange: (active: boolean) =>
                    setDraggingCutId((current) =>
                      active ? edit.id : current === edit.id ? null : current
                    ),
                }
              : {})}
          />
        ))}
        {selectedCutTransition && selectedCutTransition.transition ? (
          <ReviewCutTransitionHandles
            key={`cut-transition:${selectedCutTransition.id}`}
            edit={selectedCutTransition}
            transition={selectedCutTransition.transition}
            display={sourceDisplay}
            duration={props.duration}
            sourceDuration={sourceInputs.sourceDuration}
            sourceEdits={sourceInputs.sourceEdits}
            row={
              packing.count > 1 ? packing.rows.get(`edit:${selectedCutTransition.id}`) : undefined
            }
            disabled={props.rangeEnabled === false}
            beforeAction={props.beforeAction}
            onPreview={props.onPreviewCutTransition}
            onChange={props.onChangeCutTransition}
          />
        ) : null}
        {!separateStyles && styles}
        {hasTimedAnnotations ? (
          <ReviewCommentMarkers
            annotations={props.annotations}
            duration={props.duration}
            edits={props.edits}
            selectedAnnotationId={props.selectedAnnotationId}
            hoveredAnnotation={props.hoveredAnnotation}
            hoveredAnnotationId={props.hoveredAnnotationId}
            onComment={props.onComment}
          />
        ) : null}
      </div>
    </ReviewVideoRows>
  );
}

/** Pack half-open intervals across edits and styles using typed keys so rows stay minimal. */
function packReviewSourceRows(
  edits: readonly ReviewEdit[],
  styles: readonly ReviewSourceStyleTimelineItem[] = []
) {
  const rows = new Map<string, number>();
  const rowEnds: number[] = [];
  const items = [
    ...edits.map((edit) => ({
      key: `edit:${edit.id}`,
      start: edit.start,
      end: edit.end,
      priority: edit.kind === 'cut' ? 2 : 1,
    })),
    ...styles.map((item) => ({
      key: `style:${item.style.id}`,
      start: item.start,
      end: item.end,
      priority: 0,
    })),
  ].sort(
    (a, b) =>
      a.start - b.start || b.priority - a.priority || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
  for (const item of items) {
    const available = rowEnds.findIndex((end) => end <= item.start + SOURCE_STYLE_EDGE_EPSILON);
    const row = available === -1 ? rowEnds.length : available;
    rowEnds[row] = item.end;
    rows.set(item.key, row);
  }
  return { rows, count: rowEnds.length };
}

type EditDrag = {
  admission: ReturnType<typeof deferReviewGesture>;
  x: number;
  latestX: number;
  bypass: boolean;
  width: number;
  edge: 'start' | 'end' | 'move' | 'split';
  split?: number;
  range: { start: number; end: number };
  moved: boolean;
  dragIntent: ReviewTimelineDragIntent;
  node: HTMLDivElement;
  pointerId: number;
};

function ReviewEditBlock(
  props: SelectionProps & {
    edit: ReviewEdit;
    row?: number | undefined;
    onPreview?(value: { id: string; start: number; end: number } | null): void;
    onDragStateChange?(active: boolean): void;
    onSnap(guide: number | null): void;
  }
) {
  const { edit, duration, onSnap, onPreview, onDragStateChange } = props;
  const isFreeze = edit.kind === 'freeze';
  const keyframeEdges = edit.kind === 'cut' || edit.kind === 'speed';
  const magnet = useReviewTimelineMagnet({ domain: 'display', clock: props.snapClock });
  const [preview, setPreview] = useState<{ start: number; end: number } | null>(null);
  const [dragEdge, setDragEdge] = useState<EditDrag['edge'] | null>(null);
  const [splitPreview, setSplitPreview] = useState<number | null>(null);
  const drag = useRef<EditDrag | null>(null);
  useReviewDragEscape(drag, () => {
    magnet.highlight(null);
    setPreview(null);
    onPreview?.(null);
    setSplitPreview(null);
    setDragEdge(null);
    onDragStateChange?.(false);
    onSnap(null);
  });
  const applyDragMove = (current: EditDrag, clientX: number, bypass: boolean, commitUi = true) => {
    if (current.edge === 'split') return;
    current.latestX = clientX;
    current.bypass = bypass;
    const deltaPx = clientX - current.x;
    const next = snapReviewEditDrag({
      magnet,
      edge: current.edge,
      deltaPx,
      duration,
      widthPx: current.width,
      bypass,
      edits: isFreeze ? props.edits?.filter((item) => item.kind !== 'freeze') : props.edits,
      boundaries: keyframeEdges ? props.boundaries : undefined,
      snapTimes: isFreeze ? undefined : props.snapTimes,
      playhead: typeof props.time === 'number' ? props.time : props.time(),
      current: edit,
      keyframeMove: keyframeEdges && !!props.snapToKeyframes,
    });
    const snappedStart = next.start;
    const snappedEnd = next.end;
    let start = snappedStart;
    let end = snappedEnd;
    if (edit.kind === 'transition') {
      if (current.edge === 'start')
        start = Math.min(start, edit.split - REVIEW_TRANSITION_MIN_SIDE);
      if (current.edge === 'end') end = Math.max(end, edit.split + REVIEW_TRANSITION_MIN_SIDE);
    }
    const valid = start < end;
    const acceptedSnap =
      valid &&
      next.guide !== null &&
      (current.edge === 'start'
        ? Math.abs(start - snappedStart) < 1e-7
        : current.edge === 'end'
          ? Math.abs(end - snappedEnd) < 1e-7
          : Math.abs(start - snappedStart) < 1e-7 && Math.abs(end - snappedEnd) < 1e-7);
    if (commitUi) {
      magnet.highlight(acceptedSnap ? next.target : null);
      onSnap(current.edge === 'move' && acceptedSnap ? next.guide : null);
    }
    if (valid) {
      current.range = { start, end };
      if (commitUi) {
        setPreview({ start, end });
        onPreview?.({ id: edit.id, start, end });
      }
    }
  };
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (!current || !current.moved || current.edge === 'split') return;
    applyDragMove(current, current.latestX, bypass);
  });
  const boundary = drag.current;
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary && (boundary.edge === 'start' || boundary.edge === 'end')
      ? boundary.range[boundary.edge]
      : null,
    edit,
    boundary?.range
  );
  const committing = useRef(false);
  const cancel = () => {
    if (!drag.current) return;
    magnet.highlight(null);
    drag.current.admission.cancel();
    drag.current = null;
    setDragEdge(null);
    onDragStateChange?.(false);
    setPreview(null);
    onPreview?.(null);
    setSplitPreview(null);
    onSnap(null);
  };
  const range = preview ?? edit;
  const { name, value, caption, covered, position } = reviewEditPresentation(
    edit,
    props.edits,
    props.row
  );
  const moveOffset =
    preview && preview.start !== edit.start && preview.end !== edit.end
      ? preview.start - edit.start
      : 0;
  const visibleSplit = edit.kind === 'transition' ? (splitPreview ?? edit.split + moveOffset) : 0;
  const selected = props.selectedEditId === edit.id;
  const dragging = Boolean(dragEdge && dragEdge !== 'split' && drag.current?.moved);
  const bodyCursor =
    edit.kind === 'freeze' ? 'cursor-default px-0' : 'cursor-grab active:cursor-grabbing px-3';
  const changeSplit = (time: number) =>
    edit.kind === 'transition'
      ? Math.max(
          edit.start + REVIEW_TRANSITION_MIN_SIDE,
          Math.min(edit.end - REVIEW_TRANSITION_MIN_SIDE, time)
        )
      : undefined;
  return (
    <div
      data-ui={
        edit.kind === 'freeze' ? 'gallery.videoReview.freezeBlock' : 'gallery.videoReview.editBlock'
      }
      data-edit-kind={edit.kind === 'transition' ? edit.kind : undefined}
      data-review-removal-key={`edit:${edit.id}`}
      data-review-snap-domain="display"
      data-review-snap-start={edit.start}
      data-review-snap-end={edit.end}
      data-cut-suppressed={covered.length ? 'true' : 'false'}
      title={caption}
      data-review-hint={reviewTimelineHint(
        value ? `${name} ${value}` : name,
        range.start,
        range.end,
        covered.length ? translate('gallery.videoReview.cutOverlapHint') : undefined
      )}
      className={[
        'absolute rounded border text-xs',
        position,
        reviewTimelineItemTone(selected, edit.kind === 'freeze' ? 'neutral' : edit.kind),
      ].join(' ')}
      data-drag-edge={dragEdge ?? (splitPreview !== null ? 'split' : undefined)}
      data-review-dragging={dragging ? 'true' : undefined}
      style={reviewSourceRangeStyle(range, duration, props.row, dragEdge)}
      onPointerDown={(event) => {
        if (props.rangeEnabled === false || event.button !== 0 || committing.current) return;
        const edge = reviewRangeDragHandle(event);
        if (edit.kind === 'freeze' && edge !== 'end') {
          (props.beforeAction ?? ((action) => action()))(() => props.onEdit?.(edit));
          return;
        }
        const gesture = edge === 'start' || edge === 'end' || edge === 'split' ? edge : 'move';
        drag.current = {
          admission: deferReviewGesture(props.beforeAction, () => props.onEdit?.(edit), 'click'),
          ...startReviewRangeDrag(event, edit, gesture === 'move' ? 'move' : 'resize'),
          edge: gesture,
        };
        if (gesture === 'start' || gesture === 'end') setDragEdge(gesture);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const wasMoved = current.moved;
        if (
          !updateReviewRangeDrag(
            current,
            event.clientX,
            current.edge === 'move' ? 'move' : 'resize'
          )
        )
          return;
        if (!wasMoved) {
          setDragEdge(current.edge);
          onDragStateChange?.(true);
        }
        if (current.edge === 'split' && edit.kind === 'transition') {
          const next = changeSplit(
            edit.split + ((event.clientX - current.x) * duration) / current.width
          );
          if (next !== undefined) {
            current.split = next;
            setSplitPreview(next);
          }
          return;
        }
        if (current.edge === 'split') return;
        applyDragMove(current, event.clientX, event.altKey);
      }}
      onPointerUp={async (event) => {
        const pending = drag.current;
        if (pending && pending.pointerId === event.pointerId && pending.moved) {
          if (
            pending.edge !== 'split' &&
            (event.clientX !== pending.latestX || event.altKey !== pending.bypass)
          ) {
            applyDragMove(pending, event.clientX, event.altKey, false);
          }
        }
        const current = finishReviewRangeDrag(drag, event, () => {
          magnet.highlight(null);
          setDragEdge(null);
          onDragStateChange?.(false);
          onSnap(null);
        });
        if (!current) return;
        if (!current.moved) {
          setPreview(null);
          onPreview?.(null);
          setSplitPreview(null);
          if (current.edge === 'move' || current.edge === 'split') current.admission.select();
          else current.admission.cancel();
          return;
        }
        current.admission.commit(async () => {
          committing.current = true;
          try {
            if (current.split !== undefined && edit.kind === 'transition') {
              if (current.split !== edit.split)
                await props.onChangeEdit?.(edit, { kind: 'point', time: current.split });
            } else if (
              current.moved &&
              (current.range.start !== edit.start || current.range.end !== edit.end) &&
              props.onChangeEdit
            ) {
              const result =
                current.edge === 'start' || current.edge === 'end'
                  ? commitResize(current, () =>
                      props.onChangeEdit!(edit, { kind: 'range', ...current.range })
                    )
                  : props.onChangeEdit(edit, { kind: 'range', ...current.range });
              await result;
            }
          } catch {
            // Rejection settles resize handoff through commitResize without an unhandled error.
          } finally {
            committing.current = false;
            setPreview(null);
            onPreview?.(null);
            setSplitPreview(null);
          }
        });
        if (!committing.current && edit.kind === 'transition') {
          setPreview(null);
          onPreview?.(null);
          setSplitPreview(null);
        }
      }}
      onPointerCancel={(event) => {
        if (drag.current?.pointerId === event.pointerId) cancel();
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) cancel();
      }}
    >
      <button
        type="button"
        aria-label={caption}
        disabled={props.rangeEnabled === false}
        aria-pressed={selected}
        data-review-draggable={
          edit.kind !== 'freeze' && props.rangeEnabled !== false ? 'true' : undefined
        }
        className={`absolute inset-0 flex items-center justify-center gap-1
            overflow-hidden disabled:cursor-default
            ${bodyCursor}`}
        onClick={(event) => {
          if (event.detail === 0)
            (props.beforeAction ?? ((action) => action()))(() => props.onEdit?.(edit));
        }}
      >
        <ReviewTimelineLabel
          icon={
            edit.kind === 'freeze' ? (
              <Snowflake size={12} />
            ) : edit.kind === 'cut' ? (
              <Scissors size={12} />
            ) : edit.kind === 'transition' ? (
              <Blend size={12} />
            ) : (
              <Gauge size={12} />
            )
          }
          name={name}
          value={value}
        />
      </button>
      {edit.kind === 'transition' ? (
        <button
          type="button"
          role="slider"
          data-edge="split"
          disabled={props.rangeEnabled === false}
          aria-label={translate('gallery.videoReview.transitionSplit')}
          aria-valuemin={range.start + REVIEW_TRANSITION_MIN_SIDE}
          aria-valuemax={range.end - REVIEW_TRANSITION_MIN_SIDE}
          aria-valuenow={visibleSplit}
          aria-valuetext={reviewTimeLabel(visibleSplit)}
          title={translate('gallery.videoReview.transitionSplit')}
          className="review-transition-split"
          style={{
            left: percent(visibleSplit - range.start, range.end - range.start),
          }}
          onKeyDown={(event) => {
            const { key } = event;
            if (committing.current) return;
            if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
            event.stopPropagation();
            event.preventDefault();
            const offset = (key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 1 : 1 / 30);
            const next = changeSplit(edit.split + offset);
            if (next !== undefined && next !== edit.split)
              (props.beforeAction ?? ((action) => action()))(
                () => void props.onChangeEdit?.(edit, { kind: 'point', time: next })
              );
          }}
        />
      ) : null}
      <ReviewSpeedCutMasks edit={edit} cuts={covered} />
      {(['start', 'end'] as const)
        .filter((edge) => edit.kind !== 'freeze' || edge === 'end')
        .map((edge) => (
          <ReviewEditEdge
            key={edge}
            edge={edge}
            disabled={props.rangeEnabled === false}
            duration={duration}
            edit={edit}
            boundaries={keyframeEdges ? props.boundaries : undefined}
            onChangeEdit={props.onChangeEdit}
          />
        ))}
    </div>
  );
}

/** Source-lane cut/speed geometry keeps both edit kinds selectable during an overlap. */
function reviewEditPresentation(
  edit: ReviewEdit,
  edits: readonly ReviewEdit[] | undefined,
  row: number | undefined
) {
  const { name, value, label } = reviewEditCaption(edit);
  const covered =
    edit.kind === 'speed'
      ? (edits?.filter(
          (item) => item.kind === 'cut' && item.start < edit.end && item.end > edit.start
        ) ?? [])
      : [];
  const hint = covered.length ? ` · ${translate('gallery.videoReview.cutOverlapHint')}` : '';
  const position = reviewSourceRowClass(row, 'inset-y-1 z-[5]');
  return {
    name,
    value,
    covered,
    position,
    caption: `${label} · ${reviewTimeLabel(edit.start)} – ${reviewTimeLabel(edit.end)}${hint}`,
  };
}

/** Only the source span hidden by a cut receives the disabled treatment. */
function ReviewSpeedCutMasks(props: { edit: ReviewEdit; cuts: readonly ReviewEdit[] }) {
  const edit = props.edit;
  return props.cuts.map((cut) => (
    <span
      key={cut.id}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 border-x border-dashed
        border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]/65"
      style={{
        left: percent(Math.max(cut.start, edit.start) - edit.start, edit.end - edit.start),
        width: percent(
          Math.min(cut.end, edit.end) - Math.max(cut.start, edit.start),
          edit.end - edit.start
        ),
      }}
    />
  ));
}

/** One complete caption feeds the tooltip, accessible label and responsive visible parts. */
function reviewEditCaption(edit: ReviewEdit) {
  const name = translate(
    edit.kind === 'freeze'
      ? 'gallery.videoReview.freezeFrame'
      : edit.kind === 'cut'
        ? 'gallery.videoReview.cutLabel'
        : edit.kind === 'transition'
          ? 'gallery.videoReview.transitionMode'
          : 'gallery.videoReview.speedMode'
  );
  const value =
    edit.kind === 'speed' ? `${edit.rate < 0.25 ? `1/${1 / edit.rate}` : edit.rate}×` : undefined;
  return { name, value, label: value ? `${name} ${value}` : name };
}

/** Pointer and keyboard resizing of one edit edge; keyboard steps follow the media boundaries. */
function ReviewEditEdge(props: {
  disabled: boolean;
  edge: 'start' | 'end';
  duration: number;
  edit: ReviewEdit;
  boundaries: readonly number[] | undefined;
  onChangeEdit: SelectionProps['onChangeEdit'];
}) {
  return (
    <button
      type="button"
      data-edge={props.edge}
      disabled={props.disabled}
      aria-label={translate(
        props.edge === 'start' ? 'gallery.videoReview.resizeStart' : 'gallery.videoReview.resizeEnd'
      )}
      className={`${reviewTimelineResizeHandleClassName} disabled:cursor-default
          ${props.edge === 'start' ? 'left-0' : 'right-0'}`}
      onKeyDown={(event) => {
        if (props.disabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        event.stopPropagation();
        const choices = props.boundaries ?? [];
        const step = event.shiftKey ? 1 : 1 / 30;
        const offset = event.key === 'ArrowRight' ? step : -step;
        const next = !props.boundaries
          ? Math.max(
              0,
              Math.min(
                props.edit.kind === 'freeze' ? props.edit.start + 600 : props.duration,
                props.edit[props.edge] + offset
              )
            )
          : event.key === 'ArrowRight'
            ? choices.find((value) => value > props.edit[props.edge])
            : [...choices].reverse().find((value) => value < props.edit[props.edge]);
        if (
          next !== undefined &&
          (props.edit.kind === 'transition'
            ? props.edge === 'start'
              ? next <= props.edit.split - REVIEW_TRANSITION_MIN_SIDE
              : next >= props.edit.split + REVIEW_TRANSITION_MIN_SIDE
            : props.edge === 'start'
              ? next < props.edit.end
              : next > props.edit.start)
        )
          void props.onChangeEdit?.(props.edit, {
            kind: 'range',
            start: props.edit.start,
            end: props.edit.end,
            [props.edge]: next,
          });
      }}
    ></button>
  );
}

type ReviewDisplayMap = ReturnType<typeof createReviewDisplayMap>;

const CUT_TRANSITION_MAX_TOTAL = 60;

type CutTransitionGeometry = {
  seam: number;
  availableLeft: number;
  availableRight: number;
};

function resolveSourceCutTransitionInputs(
  duration: number,
  edits: readonly ReviewEdit[],
  display: ReviewDisplayMap,
  sourceDuration?: number,
  sourceEdits?: readonly ReviewEdit[]
): { sourceDuration: number; sourceEdits: readonly ReviewEdit[] } {
  if (sourceDuration !== undefined && sourceEdits !== undefined)
    return { sourceDuration, sourceEdits };
  const hasFreeze = display.parts.some((part) => part.segment.kind === 'freeze');
  if (!hasFreeze) return { sourceDuration: duration, sourceEdits: edits };
  const derivedDuration = display.parts.reduce(
    (max, part) => Math.max(max, part.segment.sourceEnd),
    0
  );
  const derivedEdits = edits.map((item): ReviewEdit => {
    if (item.kind === 'freeze') {
      const part = display.parts.find((entry) => entry.segment.freezeId === item.id);
      const pos = part ? part.segment.sourceStart : display.displayToSource(item.start);
      return { ...item, start: pos, end: pos };
    }
    if (item.kind === 'transition') {
      return {
        ...item,
        start: display.displayToSource(item.start),
        split: display.displayToSource(item.split),
        end: display.displayToSource(item.end),
      };
    }
    return {
      ...item,
      start: display.displayToSource(item.start),
      end: display.displayToSource(item.end),
    };
  });
  return { sourceDuration: derivedDuration, sourceEdits: derivedEdits };
}

function planSelectedCutTransition(
  sourceDuration: number,
  sourceEdits: readonly ReviewEdit[],
  editId: string,
  transition: ReviewTransitionSettings,
  isolateOtherCuts = false
) {
  if (!(sourceDuration > 0)) return null;
  const edits = sourceEdits.map((item): ReviewEdit => {
    if (item.kind !== 'cut') return item;
    if (item.id === editId) return { ...item, transition };
    if (isolateOtherCuts && item.transition) {
      const { transition: _ignored, ...plain } = item;
      return plain;
    }
    return item;
  });
  return (
    planReviewCutTransitions(sourceDuration, edits).find(
      (plan) => plan.id === editId && plan.sourceSplit === undefined && !plan.standaloneSplice
    ) ?? null
  );
}

function resolveCutTransitionGeometry(
  edit: Extract<ReviewEdit, { kind: 'cut' }>,
  display: ReviewDisplayMap,
  sourceDuration: number,
  sourceEdits: readonly ReviewEdit[]
): CutTransitionGeometry | null {
  const firstCut = display.parts.find(
    (part) =>
      part.segment.kind === 'cut' && part.start >= edit.start - 1e-6 && part.end <= edit.end + 1e-6
  );
  if (!firstCut) return null;
  const leftProbe = planSelectedCutTransition(
    sourceDuration,
    sourceEdits,
    edit.id,
    { type: 'dissolve', before: CUT_TRANSITION_MAX_TOTAL, after: 0 },
    true
  );
  const rightProbe = planSelectedCutTransition(
    sourceDuration,
    sourceEdits,
    edit.id,
    { type: 'dissolve', before: 0, after: CUT_TRANSITION_MAX_TOTAL },
    true
  );
  return {
    seam: leftProbe?.seam ?? rightProbe?.seam ?? firstCut.segment.resultStart,
    availableLeft: leftProbe?.before ?? 0,
    availableRight: rightProbe?.after ?? 0,
  };
}

function cutTransitionSideBounds(
  geometry: CutTransitionGeometry,
  transition: ReviewTransitionSettings,
  side: 'before' | 'after'
) {
  const other = side === 'before' ? transition.after : transition.before;
  const available = side === 'before' ? geometry.availableLeft : geometry.availableRight;
  const max = Math.max(0, Math.min(CUT_TRANSITION_MAX_TOTAL - other, available));
  const min = other > 1e-9 ? 0 : Math.min(REVIEW_TRANSITION_MIN_SIDE, max);
  return { min, max };
}

function cutTransitionSideDisplay(
  edit: Extract<ReviewEdit, { kind: 'cut' }>,
  display: ReviewDisplayMap,
  geometry: CutTransitionGeometry,
  side: 'before' | 'after',
  value: number
) {
  if (side === 'before') {
    const effective = Math.max(0, Math.min(geometry.availableLeft, value));
    return effective <= 1e-9
      ? edit.start
      : display.resultToDisplay(Math.max(0, geometry.seam - effective), 'start');
  }
  const effective = Math.max(0, Math.min(geometry.availableRight, value));
  return effective <= 1e-9 ? edit.end : display.resultToDisplay(geometry.seam + effective, 'end');
}

function cutTransitionDisplayToSide(
  edit: Extract<ReviewEdit, { kind: 'cut' }>,
  display: ReviewDisplayMap,
  geometry: CutTransitionGeometry,
  transition: ReviewTransitionSettings,
  side: 'before' | 'after',
  targetDisplay: number
) {
  const { min, max } = cutTransitionSideBounds(geometry, transition, side);
  if (max <= 0) return 0;
  if (side === 'before') {
    const minDisplay = cutTransitionSideDisplay(edit, display, geometry, 'before', max);
    const clampedDisplay = Math.max(minDisplay, Math.min(edit.start, targetDisplay));
    const raw =
      clampedDisplay >= edit.start - 1e-9
        ? 0
        : geometry.seam - display.displayToResult(clampedDisplay);
    return Math.max(min, Math.min(max, raw));
  }
  const maxDisplay = cutTransitionSideDisplay(edit, display, geometry, 'after', max);
  const clampedDisplay = Math.max(edit.end, Math.min(maxDisplay, targetDisplay));
  const raw =
    clampedDisplay <= edit.end + 1e-9 ? 0 : display.displayToResult(clampedDisplay) - geometry.seam;
  return Math.max(min, Math.min(max, raw));
}

type CutTransitionDrag = {
  admission: ReturnType<typeof deferReviewGesture>;
  side: 'before' | 'after';
  x: number;
  width: number;
  initialDisplay: number;
  initial: ReviewTransitionSettings;
  current: ReviewTransitionSettings;
  moved: boolean;
  node: HTMLButtonElement;
  pointerId: number;
};

/** Small orange before/after drag handles for a selected cut with an enabled transition. */
function ReviewCutTransitionHandles(props: {
  edit: Extract<ReviewEdit, { kind: 'cut' }>;
  transition: ReviewTransitionSettings;
  display: ReviewDisplayMap;
  duration: number;
  sourceDuration: number;
  sourceEdits: readonly ReviewEdit[];
  row?: number | undefined;
  disabled: boolean;
  beforeAction?: ReviewBeforeAction | undefined;
  onPreview?:
    | ((preview: { editId: string; transition: ReviewTransitionSettings } | null) => void)
    | undefined;
  onChange?:
    | ((
        edit: ReviewEdit,
        transition: ReviewTransitionSettings
      ) => boolean | void | Promise<boolean | void>)
    | undefined;
}) {
  const { edit, transition, display, duration, sourceDuration, sourceEdits } = props;
  const geometry = useMemo(
    () => resolveCutTransitionGeometry(edit, display, sourceDuration, sourceEdits),
    [edit, display, sourceDuration, sourceEdits]
  );
  const [draft, setDraft] = useState<ReviewTransitionSettings | null>(null);
  const [activeSide, setActiveSide] = useState<'before' | 'after' | null>(null);
  const drag = useRef<CutTransitionDrag | null>(null);
  const committing = useRef(false);
  const previewing = useRef(false);
  const onPreviewRef = useRef(props.onPreview);
  onPreviewRef.current = props.onPreview;
  const publishPreview = (
    value: { editId: string; transition: ReviewTransitionSettings } | null
  ) => {
    if (value === null && !previewing.current) return;
    previewing.current = value !== null;
    onPreviewRef.current?.(value);
  };
  useEffect(
    () => () => {
      if (previewing.current) {
        previewing.current = false;
        onPreviewRef.current?.(null);
      }
    },
    []
  );
  useReviewDragEscape(drag, () => {
    setActiveSide(null);
    setDraft(null);
    publishPreview(null);
  });
  const visible = draft ?? transition;
  const effectivePlan = useMemo(
    () => planSelectedCutTransition(sourceDuration, sourceEdits, edit.id, visible),
    [sourceDuration, sourceEdits, edit.id, visible]
  );
  const effectiveBefore = effectivePlan?.before ?? 0;
  const effectiveAfter = effectivePlan?.after ?? 0;
  const beforeDisplay = geometry
    ? cutTransitionSideDisplay(edit, display, geometry, 'before', effectiveBefore)
    : edit.start;
  const afterDisplay = geometry
    ? cutTransitionSideDisplay(edit, display, geometry, 'after', effectiveAfter)
    : edit.end;
  const boundary = drag.current;
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary ? (boundary.side === 'before' ? beforeDisplay : afterDisplay) : null,
    boundary ? { start: 0, end: boundary.initial[boundary.side] } : null,
    boundary ? { start: 0, end: boundary.current[boundary.side] } : null
  );
  if (!geometry) return null;
  const cancel = () => {
    if (!drag.current) return;
    drag.current.admission.cancel();
    drag.current = null;
    setActiveSide(null);
    setDraft(null);
    publishPreview(null);
  };
  const position = reviewSourceRowClass(props.row, 'inset-y-1');
  const rowStyle =
    props.row !== undefined && props.row >= visibleSourceRowCount
      ? { top: 4 + props.row * 28 }
      : undefined;
  const beforeBounds = cutTransitionSideBounds(geometry, visible, 'before');
  const afterBounds = cutTransitionSideBounds(geometry, visible, 'after');
  const sides = [
    {
      side: 'before' as const,
      value: effectiveBefore,
      bounds: beforeBounds,
      displayPos: beforeDisplay,
      wingStart: beforeDisplay,
      wingWidth: Math.max(0, edit.start - beforeDisplay),
      transform:
        beforeDisplay <= 1e-9
          ? 'translateX(0)'
          : edit.start - beforeDisplay <= 1e-9
            ? 'translateX(-100%)'
            : 'translateX(-50%)',
    },
    {
      side: 'after' as const,
      value: effectiveAfter,
      bounds: afterBounds,
      displayPos: afterDisplay,
      wingStart: edit.end,
      wingWidth: Math.max(0, afterDisplay - edit.end),
      transform:
        afterDisplay >= duration - 1e-9
          ? 'translateX(-100%)'
          : afterDisplay - edit.end <= 1e-9
            ? 'translateX(0)'
            : 'translateX(-50%)',
    },
  ];
  return (
    <>
      {sides.map(({ side, value, bounds, displayPos, wingStart, wingWidth, transform }) => {
        const label = translate(
          side === 'before'
            ? 'gallery.videoReview.cutTransitionBefore'
            : 'gallery.videoReview.cutTransitionAfter'
        );
        const sideDisabled = props.disabled || bounds.max <= 0;
        return (
          <Fragment key={side}>
            {wingWidth > 1e-9 ? (
              <span
                aria-hidden="true"
                data-ui="gallery.videoReview.cutTransitionWing"
                data-cut-transition-side={side}
                className={`review-cut-transition-wing ${position}`}
                style={{
                  ...rowStyle,
                  left: percent(wingStart, duration),
                  width: percent(wingWidth, duration),
                }}
              />
            ) : null}
            <button
              type="button"
              role="slider"
              data-ui="gallery.videoReview.cutTransitionHandle"
              data-cut-transition-side={side}
              data-edge={`transition-${side}`}
              data-dragging={activeSide === side && drag.current?.moved ? 'true' : undefined}
              disabled={sideDisabled}
              aria-label={label}
              title={label}
              aria-valuemin={bounds.min}
              aria-valuemax={bounds.max}
              aria-valuenow={value}
              aria-valuetext={reviewTimeLabel(value)}
              className={`review-cut-transition-handle ${position}`}
              style={{
                ...rowStyle,
                left: percent(displayPos, duration),
                transform,
              }}
              onPointerDown={(event) => {
                if (sideDisabled || event.button !== 0 || committing.current) return;
                event.stopPropagation();
                const laneBounds = event.currentTarget.parentElement?.getBoundingClientRect();
                if (!laneBounds || laneBounds.width <= 0) return;
                const initialDisplay = cutTransitionSideDisplay(
                  edit,
                  display,
                  geometry,
                  side,
                  value
                );
                setActiveSide(side);
                drag.current = {
                  admission: deferReviewGesture(props.beforeAction, () => {}, 'click'),
                  side,
                  x: event.clientX,
                  width: laneBounds.width,
                  initialDisplay,
                  initial: transition,
                  current: transition,
                  moved: false,
                  node: event.currentTarget,
                  pointerId: event.pointerId,
                };
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={(event) => {
                const current = drag.current;
                if (!current || event.pointerId !== current.pointerId || current.side !== side)
                  return;
                if (!updateReviewRangeDrag(current, event.clientX, 'resize')) return;
                const targetDisplay =
                  current.initialDisplay + ((event.clientX - current.x) / current.width) * duration;
                const nextValue = cutTransitionDisplayToSide(
                  edit,
                  display,
                  geometry,
                  current.initial,
                  side,
                  targetDisplay
                );
                const nextTransition: ReviewTransitionSettings = {
                  ...current.initial,
                  [side]: nextValue,
                };
                current.current = nextTransition;
                setDraft(nextTransition);
                publishPreview({ editId: edit.id, transition: nextTransition });
              }}
              onPointerUp={(event) => {
                const current = drag.current;
                if (!current || event.pointerId !== current.pointerId) return;
                drag.current = null;
                setActiveSide(null);
                if (event.currentTarget.hasPointerCapture?.(event.pointerId))
                  event.currentTarget.releasePointerCapture?.(event.pointerId);
                const unchanged =
                  !current.moved ||
                  (Math.abs(current.current.before - current.initial.before) < 1e-9 &&
                    Math.abs(current.current.after - current.initial.after) < 1e-9);
                if (unchanged) {
                  setDraft(null);
                  publishPreview(null);
                  current.admission.cancel();
                  return;
                }
                current.admission.commit(async () => {
                  committing.current = true;
                  try {
                    if (props.onChange) {
                      const result = commitResize(current, () =>
                        props.onChange!(edit, current.current)
                      );
                      await result;
                    }
                  } catch {
                    // Rejection settles resize handoff through commitResize without an unhandled error.
                  } finally {
                    committing.current = false;
                    setDraft(null);
                    publishPreview(null);
                  }
                });
                if (!committing.current) {
                  setDraft(null);
                  publishPreview(null);
                }
              }}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
              onKeyDown={(event) => {
                if (
                  sideDisabled ||
                  committing.current ||
                  (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                const step = event.shiftKey ? 1 : 1 / 30;
                const direction =
                  side === 'before'
                    ? event.key === 'ArrowLeft'
                      ? 1
                      : -1
                    : event.key === 'ArrowRight'
                      ? 1
                      : -1;
                const { min, max } = cutTransitionSideBounds(geometry, transition, side);
                if (max <= 0) return;
                const currentValue = Math.min(max, transition[side]);
                const nextValue = Math.max(min, Math.min(max, currentValue + direction * step));
                if (Math.abs(nextValue - transition[side]) < 1e-9) return;
                const nextTransition: ReviewTransitionSettings = {
                  ...transition,
                  [side]: nextValue,
                };
                (props.beforeAction ?? ((action) => action()))(
                  () => void props.onChange?.(edit, nextTransition)
                );
              }}
            />
          </Fragment>
        );
      })}
    </>
  );
}
