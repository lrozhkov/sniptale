import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineMagnet, useReviewTimelineMagnetModifier } from './timeline-magnets';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Scissors } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { reviewTimelineItemTone, reviewTimelineResizeHandleClassName } from './controls';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import { updateReviewRangeDrag, useReviewGestureCancellation } from './timeline-drag';
import { reviewTrackMetrics } from './track-row';
import type { useReviewWebcamEditor } from './webcam-editor';

type Range = { start: number; end: number };
type Edge = 'start' | 'end';
type Drag = {
  node: HTMLButtonElement;
  pointerId: number;
  x: number;
  latestX: number;
  bypass: boolean;
  width: number;
  moved: boolean;
  edge: Edge;
  range: Range;
  next: Range;
  admission: ReturnType<typeof deferReviewGesture>;
};

/** Hide boundaries use source time and one admitted edit; the main video keeps its clock. */
export function ReviewWebcamHiddenMarker(props: {
  ranges: NonNullable<ReturnType<typeof useReviewWebcamEditor>['camera']>['hiddenRanges'];
  selected: boolean;
  enabled: boolean;
  commands: Pick<ReturnType<typeof useReviewWebcamEditor>, 'select' | 'resizeHidden'>;
  id: string;
  duration: number;
  admit: ReviewBeforeAction;
  compact: boolean;
}) {
  const { commands, ranges, selected, enabled, id, duration, admit } = props;
  const magnet = useReviewTimelineMagnet({ domain: 'display' });
  const range = ranges.find((item) => item.id === id)!;
  const drag = useRef<Drag | null>(null);
  const pending = useRef<ReturnType<typeof deferReviewGesture> | null>(null);
  const [preview, setPreview] = useState<Range | null>(null);
  const cancel = useCallback(() => {
    const current = drag.current;
    drag.current = null;
    magnet.highlight(null);
    pending.current?.cancel();
    pending.current = null;
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    setPreview(null);
  }, [magnet]);
  useReviewGestureCancellation(cancel);
  useEffect(() => {
    if (!enabled) cancel();
  }, [enabled, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !pending.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape, true);
      const current = drag.current;
      drag.current = null;
      pending.current?.cancel();
      pending.current = null;
      if (current?.node.hasPointerCapture(current.pointerId))
        current.node.releasePointerCapture(current.pointerId);
    };
  }, [cancel]);
  const edgeBounds = (original: Range, edge: Edge) => {
    const others = ranges.filter((item) => item.id !== id);
    const left = Math.max(
      0,
      ...others.filter((item) => item.end <= original.start).map((item) => item.end)
    );
    const right = Math.min(
      duration,
      ...others.filter((item) => item.start >= original.end).map((item) => item.start)
    );
    // Keep the parser's minimum span despite binary subtraction at a fractional endpoint.
    const minimum = 0.001 + Number.EPSILON * Math.max(1, duration);
    return edge === 'start'
      ? { start: left, end: original.end - minimum }
      : { start: original.start + minimum, end: right };
  };
  const bounded = (original: Range, edge: Edge, time: number): Range => {
    const limits = edgeBounds(original, edge);
    return edge === 'start'
      ? { start: Math.max(limits.start, Math.min(limits.end, time)), end: original.end }
      : { start: original.start, end: Math.max(limits.start, Math.min(limits.end, time)) };
  };
  const dragPosition = (current: Drag, clientX: number, bypass = false, commitHighlight = true) => {
    const raw =
      current.range[current.edge] + ((clientX - current.x) / Math.max(1, current.width)) * duration;
    const limits = edgeBounds(current.range, current.edge);
    const match = magnet.range({
      edge: current.edge,
      start: current.edge === 'start' ? raw : current.range.start,
      end: current.edge === 'end' ? raw : current.range.end,
      candidates: [],
      threshold: (SNAP_THRESHOLD_PX * duration) / Math.max(1, current.width),
      ...(current.edge === 'start' ? { startBounds: limits } : { endBounds: limits }),
      bypass,
    });
    const next = bounded(current.range, current.edge, match.time);
    const accepted = match.candidate !== null && Math.abs(next[current.edge] - match.time) <= 1e-7;
    if (commitHighlight) magnet.highlight(accepted ? match.target : null);
    return next;
  };
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (!current || !current.moved) return;
    current.bypass = bypass;
    current.next = dragPosition(current, current.latestX, bypass);
    setPreview(current.next);
  });
  const metrics = reviewTrackMetrics(props.compact);
  const visible = preview ?? range;
  return (
    <div
      data-ui="gallery.videoReview.webcamHiddenMarker"
      data-review-removal-key={`webcam-hidden:${id}`}
      data-review-dragging={preview !== null ? 'true' : undefined}
      data-review-snap-start={visible.start}
      data-review-snap-end={visible.end}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className={
        'absolute z-20 flex items-center justify-center overflow-hidden border rounded ' +
        reviewTimelineItemTone(selected, 'cut')
      }
      style={{
        top: metrics.inset,
        height: metrics.body,
        left: `${(visible.start / duration) * 100}%`,
        width: `${((visible.end - visible.start) / duration) * 100}%`,
      }}
    >
      <button
        type="button"
        title={translate('gallery.videoReview.webcamHidden')}
        data-review-hint={reviewTimelineHint(
          translate('gallery.videoReview.webcamHidden'),
          visible.start,
          visible.end
        )}
        aria-label={`${translate('gallery.videoReview.webcamHidden')} ${range.start}–${range.end}`}
        className="absolute inset-0 flex items-center justify-center"
        onClick={(event) => {
          event.stopPropagation();
          admit(() => commands.select({ kind: 'webcam-hidden', id }));
        }}
      >
        <Scissors size={12} aria-hidden />
      </button>
      {(['start', 'end'] as const).map((edge) => (
        <button
          type="button"
          key={edge}
          data-webcam-hidden-id={id}
          data-edge={edge}
          disabled={!enabled}
          aria-label={translate(
            edge === 'start' ? 'gallery.videoReview.resizeStart' : 'gallery.videoReview.resizeEnd'
          )}
          className={`${reviewTimelineResizeHandleClassName} ${edge === 'start' ? 'left-0' : 'right-0'}`}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => {
            event.stopPropagation();
            if (event.button !== 0 || !enabled) return;
            cancel();
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            drag.current = {
              node: event.currentTarget,
              pointerId: event.pointerId,
              x: event.clientX,
              latestX: event.clientX,
              bypass: event.altKey,
              width:
                event.currentTarget.parentElement!.parentElement!.getBoundingClientRect().width,
              moved: false,
              edge,
              range,
              next: range,
              admission: deferReviewGesture(admit, () => {}, 'click'),
            };
            pending.current = drag.current.admission;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            event.stopPropagation();
            const current = drag.current;
            if (!current || current.pointerId !== event.pointerId) return;
            if (!updateReviewRangeDrag(current, event.clientX, 'resize')) return;
            current.latestX = event.clientX;
            current.bypass = event.altKey;
            current.next = dragPosition(current, event.clientX, event.altKey);
            setPreview(current.next);
          }}
          onPointerUp={(event) => {
            event.stopPropagation();
            const current = drag.current;
            if (!current || current.pointerId !== event.pointerId) return;
            drag.current = null;
            if (current.node.hasPointerCapture(current.pointerId))
              current.node.releasePointerCapture(current.pointerId);
            setPreview(null);
            if (!current.moved) {
              magnet.highlight(null);
              current.admission.cancel();
              if (pending.current === current.admission) pending.current = null;
              return;
            }
            current.next = dragPosition(current, event.clientX, event.altKey, false);
            magnet.highlight(null);
            if (
              current.next.start !== current.range.start ||
              current.next.end !== current.range.end
            )
              current.admission.commit(() => {
                if (pending.current === current.admission) pending.current = null;
                commands.resizeHidden(id, current.next);
              });
            else {
              current.admission.cancel();
              if (pending.current === current.admission) pending.current = null;
            }
          }}
          onPointerCancel={(event) => {
            if (drag.current?.pointerId === event.pointerId) cancel();
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.pointerId === event.pointerId) cancel();
          }}
          onKeyDown={(event) => {
            if (!enabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
            event.preventDefault();
            event.stopPropagation();
            const next = bounded(
              range,
              edge,
              range[edge] + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 1 / 30)
            );
            if (next.start !== range.start || next.end !== range.end) {
              cancel();
              const admission = deferReviewGesture(admit, () => {});
              pending.current = admission;
              admission.commit(() => {
                if (pending.current === admission) pending.current = null;
                commands.resizeHidden(id, next);
              });
            }
          }}
        ></button>
      ))}
    </div>
  );
}
