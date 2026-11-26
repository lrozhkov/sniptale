import { REVIEW_TRANSITION_MIN_SIDE } from '../../features/video/review/transition-edit';
import { SOURCE_STYLE_EDGE_EPSILON } from '../../features/video/review/advanced/source-style';
import type { QuickEditSourceStyle } from '../../features/video/review/advanced/types';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineSnap } from './timeline-magnets';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import { ReviewTimelineLabel } from './timeline-label';
import { reviewTimelineItemTone, reviewTimelineResizeHandleClassName } from './controls';
import { useMemo, useRef, useState } from 'react';
import { Film, Scissors, Gauge, Snowflake, Blend } from 'lucide-react';
import { translate } from '../../platform/i18n';
import type { ReviewAnchor, ReviewAnnotation, ReviewEdit } from '../../features/video/review/types';
import { reviewTimeLabel } from './controls';
import { ReviewTrackRow } from './track-row';
import { ReviewCommentMarkers } from './timeline-comment-markers';
import { useReviewDragEscape } from './timeline-drag';
import { snapReviewEditDrag } from './timeline-edit-snap';
import {
  ReviewSourceStyleBlock,
  type ReviewSourceStyleTimelineItem,
} from './source-style-timeline';
import { sourceStyleDisplayRange, type SourceStyleDisplayEditEdge } from './use-source-styles';

type SelectionProps = {
  sourceCompact?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  rangeEnabled?: boolean;
  drawingRange?: Extract<ReviewAnchor, { kind: 'range' }> | null | undefined;
  drawingKind?: 'cut' | 'speed' | undefined;
  freezeRangeEnabled?: boolean | undefined;
  snapClock?: { output(time: number): number; fromDisplay?(time: number): number } | undefined;
  duration: number;
  time: number;
  selection: ReviewAnchor;
  annotations: readonly ReviewAnnotation[];
  edits?: readonly ReviewEdit[];
  selectedEditId?: string | undefined;
  sourceStyles?: readonly QuickEditSourceStyle[] | undefined;
  sourceDisplay?: ReturnType<typeof createReviewDisplayMap> | undefined;
  selectedSourceStyleId?: string | null | undefined;
  onSelectSourceStyle?: ((id: string) => void) | undefined;
  onChangeSourceStyle?:
    | ((
        id: string,
        range: { start: number; end: number },
        edge?: SourceStyleDisplayEditEdge
      ) => boolean | void | Promise<boolean | void>)
    | undefined;
  boundaries?: readonly number[];
  snapTimes?: readonly number[] | undefined;
  snapToKeyframes?: boolean;
  onEdit?(edit: ReviewEdit): void;
  onChangeEdit?(edit: ReviewEdit, range: ReviewAnchor): void | Promise<void>;
  onSeek(time: number): void;
  onSelect(value: ReviewAnchor): void;
  onComment(annotation: ReviewAnnotation): void;
};
const percent = (time: number, duration: number) => `${(time / duration) * 100}%`;

/** One source lane; existing edits can be moved or resized directly. */
export function ReviewSourceLane(props: SelectionProps) {
  const [guide, setGuide] = useState<number | null>(null);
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
  const height =
    packing.count > 3
      ? 'h-[116px]'
      : packing.count === 3
        ? 'h-[88px]'
        : packing.count === 2
          ? 'h-[60px]'
          : props.sourceCompact
            ? 'h-8'
            : 'h-12';
  return (
    <ReviewTrackRow track="source" label={translate('gallery.videoReview.sourceVideo')} icon={Film}>
      <div
        data-ui="gallery.videoReview.sourceLane"
        style={
          packing.count > reviewSourceRowClasses.length
            ? { height: 32 + (packing.count - 1) * 28 }
            : undefined
        }
        className={`relative ${height} rounded bg-[var(--sniptale-color-surface-hover)]
          ${props.annotations.length ? 'mt-6' : 'mt-1'}`}
      >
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
          />
        ))}
        {styleItems.map((item) => (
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
            row={packing.count > 1 ? packing.rows.get(`style:${item.style.id}`) : undefined}
            selected={props.selectedSourceStyleId === item.style.id}
            rangeEnabled={props.rangeEnabled}
            beforeAction={props.beforeAction}
            {...(props.onSelectSourceStyle ? { onSelect: props.onSelectSourceStyle } : {})}
            {...(props.onChangeSourceStyle ? { onChange: props.onChangeSourceStyle } : {})}
            onSnap={setGuide}
          />
        ))}
        <ReviewCommentMarkers {...props} />
      </div>
    </ReviewTrackRow>
  );
}

const reviewSourceRowClasses = [
  'top-1 h-6 z-[6]',
  'top-8 h-6 z-[5]',
  'top-[60px] h-6 z-[5]',
  'top-[88px] h-6 z-[5]',
];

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
  width: number;
  edge: 'start' | 'end' | 'move' | 'split';
  split?: number;
  range: { start: number; end: number };
  moved: boolean;
  node: HTMLDivElement;
  pointerId: number;
};

function ReviewEditBlock(
  props: SelectionProps & {
    edit: ReviewEdit;
    row?: number | undefined;
    onPreview?(value: { id: string; start: number; end: number } | null): void;
    onSnap(guide: number | null): void;
  }
) {
  const { edit, duration, onSnap, onPreview } = props;
  const isFreeze = edit.kind === 'freeze';
  const keyframeEdges = edit.kind === 'cut' || edit.kind === 'speed';
  const snap = useReviewTimelineSnap(props.snapClock);
  const [preview, setPreview] = useState<{ start: number; end: number } | null>(null);
  const [dragEdge, setDragEdge] = useState<EditDrag['edge'] | null>(null);
  const [splitPreview, setSplitPreview] = useState<number | null>(null);
  const drag = useRef<EditDrag | null>(null);
  useReviewDragEscape(drag, () => {
    setPreview(null);
    onPreview?.(null);
    setSplitPreview(null);
    setDragEdge(null);
    onSnap(null);
  });
  const boundary = drag.current;
  useReviewResizeBoundary(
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
    drag.current.admission.cancel();
    drag.current = null;
    setDragEdge(null);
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
      style={{
        left: percent(range.start, duration),
        width: percent(range.end - range.start, duration),
        ...(props.row !== undefined && props.row >= reviewSourceRowClasses.length
          ? { top: 4 + props.row * 28 }
          : {}),
        cursor: dragEdge === 'move' ? 'grabbing' : dragEdge ? 'ew-resize' : undefined,
      }}
      onPointerDown={(event) => {
        if (props.rangeEnabled === false || event.button !== 0 || committing.current) return;
        event.stopPropagation();
        const target = event.target;
        const edge =
          target instanceof Element
            ? target.closest('[data-edge]')?.getAttribute('data-edge')
            : null;
        if (edit.kind === 'freeze' && edge !== 'end') {
          (props.beforeAction ?? ((action) => action()))(() => props.onEdit?.(edit));
          return;
        }
        const gesture = edge === 'start' || edge === 'end' || edge === 'split' ? edge : 'move';
        setDragEdge(gesture);
        drag.current = {
          admission: deferReviewGesture(props.beforeAction, () => props.onEdit?.(edit), 'click'),
          x: event.clientX,
          width: event.currentTarget.parentElement!.getBoundingClientRect().width,
          edge: gesture,
          range: { start: edit.start, end: edit.end },
          moved: false,
          node: event.currentTarget,
          pointerId: event.pointerId,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.width <= 0) return;
        current.moved ||= Math.abs(event.clientX - current.x) > 3;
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
        const deltaPx = event.clientX - current.x;
        const next = snapReviewEditDrag({
          snap,
          edge: current.edge,
          deltaPx,
          duration,
          widthPx: current.width,
          bypass: event.altKey,
          edits: isFreeze ? props.edits?.filter((item) => item.kind !== 'freeze') : props.edits,
          boundaries: keyframeEdges ? props.boundaries : undefined,
          snapTimes: isFreeze ? undefined : props.snapTimes,
          playhead: props.time,
          current: edit,
          keyframeMove: keyframeEdges && !!props.snapToKeyframes,
        });
        onSnap(current.edge === 'move' ? next.guide : null);
        if (edit.kind === 'transition') {
          if (current.edge === 'start')
            next.start = Math.min(next.start, edit.split - REVIEW_TRANSITION_MIN_SIDE);
          if (current.edge === 'end')
            next.end = Math.max(next.end, edit.split + REVIEW_TRANSITION_MIN_SIDE);
        }
        if (next.start < next.end) {
          current.range = { start: next.start, end: next.end };
          setPreview(next);
          onPreview?.({ id: edit.id, start: next.start, end: next.end });
        }
      }}
      onPointerUp={async (event) => {
        const current = drag.current;
        drag.current = null;
        setDragEdge(null);
        onSnap(null);
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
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
              (current.range.start !== edit.start || current.range.end !== edit.end)
            )
              await props.onChangeEdit?.(edit, { kind: 'range', ...current.range });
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
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <button
        type="button"
        aria-label={caption}
        disabled={props.rangeEnabled === false}
        aria-pressed={selected}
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
  const position =
    row === undefined ? 'inset-y-1 z-[5]' : (reviewSourceRowClasses[row] ?? 'h-6 z-[5]');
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
  onChangeEdit: ((edit: ReviewEdit, range: ReviewAnchor) => void) | undefined;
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
          props.onChangeEdit?.(props.edit, {
            kind: 'range',
            start: props.edit.start,
            end: props.edit.end,
            [props.edge]: next,
          });
      }}
    ></button>
  );
}
