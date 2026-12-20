import { useRef, useState } from 'react';
import { Palette } from 'lucide-react';
import type { QuickEditSourceStyle } from '../../features/video/review/advanced/types';
import { SOURCE_STYLE_EDGE_EPSILON } from '../../features/video/review/advanced/source-style';
import { SNAP_THRESHOLD_PX, getSnapCandidates } from '../../features/video/review/snap';
import type { createReviewDisplayMap } from '../../features/video/review/timeline';
import type { ReviewEdit } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import {
  reviewTimeLabel,
  reviewTimelineItemTone,
  reviewTimelineResizeHandleClassName,
} from './controls';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import {
  finishReviewRangeDrag,
  reviewRangeDragHandle,
  startReviewRangeDrag,
  updateReviewRangeDrag,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import { reviewTimelineHint } from './timeline-hints';
import { ReviewTimelineLabel } from './timeline-label';
import {
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
  type ReviewMagnetHighlight,
  type ReviewTimelineMagnet,
} from './timeline-magnets';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { planSourceStyleDisplayEdit, type SourceStyleDisplayEditEdge } from './use-source-styles';

type ReviewDisplayMap = ReturnType<typeof createReviewDisplayMap>;

export interface ReviewSourceStyleTimelineItem {
  readonly style: QuickEditSourceStyle;
  readonly start: number;
  readonly end: number;
}

const sourceRowClasses = [
  'top-1 h-6 z-[6]',
  'top-8 h-6 z-[5]',
  'top-[60px] h-6 z-[5]',
  'top-[88px] h-6 z-[5]',
];

export const visibleSourceRowCount = sourceRowClasses.length;

export function reviewSourceRowClass(row: number | undefined, unstacked: string) {
  return row === undefined ? unstacked : (sourceRowClasses[row] ?? 'h-6 z-[5]');
}

const percent = (time: number, duration: number) => `${(time / duration) * 100}%`;

export function reviewSourceRangeStyle(
  range: { start: number; end: number },
  duration: number,
  row: number | undefined,
  dragEdge: string | null
) {
  return {
    left: percent(range.start, duration),
    width: percent(range.end - range.start, duration),
    ...(row !== undefined && row >= visibleSourceRowCount ? { top: 4 + row * 28 } : {}),
    cursor: dragEdge === 'move' ? 'grabbing' : dragEdge ? 'ew-resize' : undefined,
  };
}

type StyleDrag = {
  admission: ReturnType<typeof deferReviewGesture>;
  x: number;
  latestX: number;
  bypass: boolean;
  width: number;
  edge: 'start' | 'end' | 'move';
  range: { start: number; end: number };
  moved: boolean;
  dragIntent: ReviewTimelineDragIntent;
  node: HTMLDivElement;
  pointerId: number;
};

function snapStyleDragRange(args: {
  edge: 'start' | 'end' | 'move';
  current: { start: number; end: number };
  deltaPx: number;
  widthPx: number;
  duration: number;
  bypass: boolean;
  candidates: readonly number[];
  magnet: ReviewTimelineMagnet;
}): { start: number; end: number; guide: number | null; target: ReviewMagnetHighlight | null } {
  const { edge, current, deltaPx, widthPx, duration, bypass, candidates, magnet } = args;
  const delta = (deltaPx / widthPx) * duration;
  const length = current.end - current.start;
  let start = current.start;
  let end = current.end;
  if (edge === 'end') {
    end = Math.max(0, Math.min(duration, current.end + delta));
  } else if (edge === 'start') {
    start = Math.max(0, Math.min(duration, current.start + delta));
  } else {
    start = Math.max(0, Math.min(duration - length, current.start + delta));
    end = start + length;
  }
  if (widthPx <= 0) return { start, end, guide: null, target: null };
  const threshold = (SNAP_THRESHOLD_PX * duration) / widthPx;
  const match = magnet.range({
    edge,
    start,
    end,
    candidates,
    threshold,
    ...(edge === 'move'
      ? {
          startBounds: { start: 0, end: duration - length },
          endBounds: { start: length, end: duration },
        }
      : {}),
    bypass,
  });
  if (match.candidate === null) return { start, end, guide: null, target: null };
  if (edge === 'move') {
    const movedStart = match.edge === 'start' ? match.time : match.time - length;
    return {
      start: movedStart,
      end: movedStart + length,
      guide: match.candidate,
      target: match.target,
    };
  }
  if (edge === 'start') {
    return { start: match.time, end, guide: match.candidate, target: match.target };
  }
  return { start, end: match.time, guide: match.candidate, target: match.target };
}

/** One draggable, edge-resizable Style interval on the Original video source lane. */
export function ReviewSourceStyleBlock(props: {
  item: ReviewSourceStyleTimelineItem;
  peerRanges: readonly { start: number; end: number }[];
  styles: readonly QuickEditSourceStyle[];
  display: ReviewDisplayMap;
  duration: number;
  time: number | (() => number);
  edits?: readonly ReviewEdit[] | undefined;
  snapTimes?: readonly number[] | undefined;
  snapClock?: { output(time: number): number; fromDisplay?(time: number): number } | undefined;
  row?: number | undefined;
  separateLane?: boolean;
  selected: boolean;
  rangeEnabled?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  onSelect?(id: string): void;
  onChange?(
    id: string,
    range: { start: number; end: number },
    edge?: SourceStyleDisplayEditEdge
  ): boolean | void | Promise<boolean | void>;
  onSnap(guide: number | null): void;
}) {
  const { item, duration, onSnap } = props;
  const magnet = useReviewTimelineMagnet({ domain: 'display', clock: props.snapClock });
  const [preview, setPreview] = useState<{ start: number; end: number } | null>(null);
  const [dragEdge, setDragEdge] = useState<StyleDrag['edge'] | null>(null);
  const drag = useRef<StyleDrag | null>(null);
  const committing = useRef(false);

  useReviewDragEscape(drag, () => {
    magnet.highlight(null);
    setPreview(null);
    setDragEdge(null);
    onSnap(null);
  });

  const boundary = drag.current;
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary && (boundary.edge === 'start' || boundary.edge === 'end')
      ? boundary.range[boundary.edge]
      : null,
    item.style,
    boundary?.range
  );

  const cancel = () => {
    if (!drag.current) return;
    magnet.highlight(null);
    drag.current.admission.cancel();
    drag.current = null;
    setDragEdge(null);
    setPreview(null);
    onSnap(null);
  };

  const range = preview ?? { start: item.start, end: item.end };
  const dragging = Boolean(dragEdge && drag.current?.moved);
  const covered =
    props.edits?.filter(
      (edit) =>
        edit.kind === 'cut' &&
        edit.start < range.end - SOURCE_STYLE_EDGE_EPSILON &&
        edit.end > range.start + SOURCE_STYLE_EDGE_EPSILON
    ) ?? [];
  const name = translate('gallery.videoReview.overlayStyle');
  const hint = covered.length ? ` · ${translate('gallery.videoReview.cutOverlapHint')}` : '';
  const caption = `${name} · ${reviewTimeLabel(range.start)} – ${reviewTimeLabel(range.end)}${hint}`;
  const position = props.separateLane
    ? 'inset-y-0.5 z-[5]'
    : reviewSourceRowClass(props.row, 'inset-y-1 z-[5]');

  const snapCandidates = () =>
    getSnapCandidates({
      edits: props.edits ?? [],
      playhead: typeof props.time === 'number' ? props.time : props.time(),
      boundaries: [
        ...(props.snapTimes ?? []),
        ...props.peerRanges.flatMap((peer) => [peer.start, peer.end]),
      ],
    });

  const applyDragMove = (current: StyleDrag, clientX: number, bypass: boolean, commitUi = true) => {
    current.latestX = clientX;
    current.bypass = bypass;
    const snapped = snapStyleDragRange({
      edge: current.edge,
      current: { start: item.start, end: item.end },
      deltaPx: clientX - current.x,
      widthPx: current.width,
      duration,
      bypass,
      candidates: snapCandidates(),
      magnet,
    });
    const planned = planSourceStyleDisplayEdit({
      style: item.style,
      styles: props.styles,
      display: props.display,
      edge: current.edge,
      currentRange: { start: item.start, end: item.end },
      requestedRange: { start: snapped.start, end: snapped.end },
    });
    if (planned) {
      const acceptedSnap =
        snapped.guide !== null &&
        (current.edge === 'start'
          ? Math.abs(planned.start - snapped.start) < 1e-7
          : current.edge === 'end'
            ? Math.abs(planned.end - snapped.end) < 1e-7
            : Math.abs(planned.start - snapped.start) < 1e-7 &&
              Math.abs(planned.end - snapped.end) < 1e-7);
      current.range = { start: planned.start, end: planned.end };
      if (commitUi) {
        setPreview({ start: planned.start, end: planned.end });
        magnet.highlight(acceptedSnap ? snapped.target : null);
        onSnap(current.edge === 'move' && acceptedSnap ? snapped.guide : null);
      }
    } else if (commitUi) {
      magnet.highlight(null);
      onSnap(null);
    }
  };
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (!current || !current.moved) return;
    applyDragMove(current, current.latestX, bypass);
  });

  return (
    <div
      data-ui="gallery.videoReview.sourceStyleBlock"
      data-review-removal-key={`source-style:${item.style.id}`}
      data-review-snap-domain="display"
      data-review-snap-start={item.start}
      data-review-snap-end={item.end}
      data-cut-suppressed={covered.length ? 'true' : 'false'}
      data-drag-edge={dragEdge ?? undefined}
      data-review-dragging={dragging ? 'true' : undefined}
      title={caption}
      data-review-hint={reviewTimelineHint(
        name,
        range.start,
        range.end,
        covered.length ? translate('gallery.videoReview.cutOverlapHint') : undefined
      )}
      className={[
        'absolute rounded border text-xs',
        position,
        reviewTimelineItemTone(props.selected, 'style'),
      ].join(' ')}
      style={reviewSourceRangeStyle(range, duration, props.row, dragEdge)}
      onPointerDown={(event) => {
        if (props.rangeEnabled === false || event.button !== 0 || committing.current) return;
        const edge = reviewRangeDragHandle(event);
        const gesture: StyleDrag['edge'] = edge === 'start' || edge === 'end' ? edge : 'move';
        drag.current = {
          admission: deferReviewGesture(
            props.beforeAction,
            () => props.onSelect?.(item.style.id),
            'click'
          ),
          ...startReviewRangeDrag(event, item, gesture === 'move' ? 'move' : 'resize'),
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
        if (!wasMoved) setDragEdge(current.edge);
        applyDragMove(current, event.clientX, event.altKey);
      }}
      onPointerUp={(event) => {
        const pending = drag.current;
        if (pending && pending.pointerId === event.pointerId && pending.moved) {
          if (event.clientX !== pending.latestX || event.altKey !== pending.bypass) {
            applyDragMove(pending, event.clientX, event.altKey, false);
          }
        }
        const current = finishReviewRangeDrag(drag, event, () => {
          magnet.highlight(null);
          setDragEdge(null);
          onSnap(null);
        });
        if (!current) return;
        if (!current.moved) {
          setPreview(null);
          if (current.edge === 'move') current.admission.select();
          else current.admission.cancel();
          return;
        }
        const changed =
          Math.abs(current.range.start - item.start) > SOURCE_STYLE_EDGE_EPSILON ||
          Math.abs(current.range.end - item.end) > SOURCE_STYLE_EDGE_EPSILON;
        if (!changed) {
          setPreview(null);
          current.admission.cancel();
          return;
        }
        current.admission.commit(async () => {
          committing.current = true;
          setPreview(current.range);
          try {
            const result = props.onChange?.(item.style.id, current.range, current.edge);
            if (result !== false && (current.edge === 'start' || current.edge === 'end'))
              commitResize(current);
            await result;
          } finally {
            committing.current = false;
            setPreview(null);
          }
        });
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
        aria-pressed={props.selected}
        data-review-draggable={props.rangeEnabled !== false ? 'true' : undefined}
        className="absolute inset-0 flex cursor-grab items-center justify-center gap-1
          overflow-hidden px-3 active:cursor-grabbing disabled:cursor-default"
        onClick={(event) => {
          if (event.detail === 0)
            (props.beforeAction ?? ((action) => action()))(() => props.onSelect?.(item.style.id));
        }}
      >
        <ReviewTimelineLabel icon={<Palette size={12} />} name={name} />
      </button>
      {covered.map((cut) => (
        <span
          key={cut.id}
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 border-x border-dashed
            border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]/65"
          style={{
            left: percent(Math.max(cut.start, range.start) - range.start, range.end - range.start),
            width: percent(
              Math.min(cut.end, range.end) - Math.max(cut.start, range.start),
              range.end - range.start
            ),
          }}
        />
      ))}
      {(['start', 'end'] as const).map((edge) => (
        <button
          key={edge}
          type="button"
          data-edge={edge}
          disabled={props.rangeEnabled === false}
          aria-label={translate(
            edge === 'start' ? 'gallery.videoReview.resizeStart' : 'gallery.videoReview.resizeEnd'
          )}
          className={`${reviewTimelineResizeHandleClassName} disabled:cursor-default
            ${edge === 'start' ? 'left-0' : 'right-0'}`}
          onKeyDown={(event) => {
            if (
              props.rangeEnabled === false ||
              committing.current ||
              (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 1 : 1 / 30;
            const offset = event.key === 'ArrowRight' ? step : -step;
            const requested =
              edge === 'start'
                ? { start: item.start + offset, end: item.end }
                : { start: item.start, end: item.end + offset };
            const planned = planSourceStyleDisplayEdit({
              style: item.style,
              styles: props.styles,
              display: props.display,
              edge,
              currentRange: { start: item.start, end: item.end },
              requestedRange: requested,
            });
            if (
              planned &&
              (Math.abs(planned.start - item.start) > SOURCE_STYLE_EDGE_EPSILON ||
                Math.abs(planned.end - item.end) > SOURCE_STYLE_EDGE_EPSILON)
            ) {
              (props.beforeAction ?? ((action) => action()))(
                () =>
                  void props.onChange?.(
                    item.style.id,
                    { start: planned.start, end: planned.end },
                    edge
                  )
              );
            }
          }}
        />
      ))}
    </div>
  );
}
