import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineSnap } from './timeline-magnets';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Diamond } from 'lucide-react';
import { translate, formatNumber } from '../../platform/i18n';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import { boundedQuickEditWebcamPositionTime } from '../../features/video/review/advanced/webcam';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import {
  advanceReviewTimelineDragIntent,
  createReviewTimelineDragIntent,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import { useReviewGestureGuide } from './timeline-resize-guide';
import type { ReviewTrackProjection } from './track-projection';
import { moveReviewWebcamPosition, type useReviewWebcamEditor } from './webcam-editor';

/** The writer applies rounding and adjacent-point bounds to the original request. */
type PositionPreview = { requested: number; bounded: number };

type Drag = {
  node: HTMLButtonElement;
  pointerId: number;
  x: number;
  latestX: number;
  altKey: boolean;
  dragIntent: ReviewTimelineDragIntent;
  resolve(clientX: number, altKey: boolean): PositionPreview;
  preview: PositionPreview | null;
  admission: ReturnType<typeof deferReviewGesture>;
};

/** One captured gesture previews locally and writes one bounded source-time anchor on release. */
export function ReviewWebcamPositionMarker(props: {
  camera: NonNullable<ReturnType<typeof useReviewWebcamEditor>['camera']>;
  cameraDuration: number;
  selected: boolean;
  commands: Pick<ReturnType<typeof useReviewWebcamEditor>, 'select' | 'navigate' | 'movePosition'>;
  index: number;
  display: ReviewTrackProjection['display'];
  admit: ReviewBeforeAction;
}) {
  const { camera, cameraDuration, commands, selected, index, display, admit } = props;
  const { duration } = display;
  const position = camera.positions[index]!;
  const authored = position.pointAnchor !== undefined;
  const sourceClock = camera.timeDomain !== 'result';
  const toDisplay = (time: number) =>
    authored ? time : sourceClock ? display.sourceToDisplay(time) : display.resultToDisplay(time);
  const fromDisplay = (time: number) =>
    authored ? time : sourceClock ? display.displayToSource(time) : display.displayToResult(time);
  const displayTime = toDisplay(position.time);
  const boundedTime = (time: number) =>
    boundedQuickEditWebcamPositionTime(camera.positions, index, time, cameraDuration) ??
    position.time;
  const visibleMagnet = (time: number) => {
    const epsilon = 1e-6;
    const requested = fromDisplay(time);
    const stored = boundedTime(requested);
    const represented = toDisplay(stored);
    if (Math.abs(represented - time) <= epsilon) return time;
    if (Math.abs(stored - requested) > 0.0005 + epsilon) return Number.NaN;
    if (authored || sourceClock) return time;
    const start = Math.min(time, represented);
    const end = Math.max(time, represented);
    // Rounding can cross a Speed boundary. A Cut removes the span between its edges.
    return display.parts.some(
      (part) =>
        part.segment.kind === 'cut' &&
        Math.min(part.end, end) - Math.max(part.start, start) > epsilon
    )
      ? Number.NaN
      : time;
  };
  const snap = useReviewTimelineSnap({
    fromDisplay: visibleMagnet,
    fromSource: (time, edge) => visibleMagnet(display.sourceToDisplay(time, edge)),
  });
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const cancel = () => {
    const current = drag.current;
    drag.current = null;
    current?.admission.cancel();
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    setPreview(null);
  };
  useReviewDragEscape(drag, () => setPreview(null));
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      drag.current?.admission.cancel();
    };
  }, []);
  const updateModifier = (altKey: boolean) => {
    const current = drag.current;
    if (!current || current.preview === null || current.altKey === altKey) return;
    current.altKey = altKey;
    current.preview = current.resolve(current.latestX, altKey);
    setPreview(current.preview.bounded);
  };
  const shownTime = preview === null ? displayTime : toDisplay(preview);
  const gesture = drag.current;
  const positionId = position.id;
  const draftPatch = useMemo<
    ((advanced: QuickEditAdvancedState) => QuickEditAdvancedState) | undefined
  >(() => {
    if (!gesture || preview === null) return undefined;
    const segments = display.parts.map((part) => part.segment);
    return (advanced) => {
      if (!advanced.webcam) return advanced;
      const moved = moveReviewWebcamPosition(advanced.webcam, positionId, preview, {
        sourceDuration: cameraDuration,
        segments: advanced.cameraTimeline ?? segments,
        display,
      });
      if (!moved) return advanced;
      return {
        ...advanced,
        webcam: moved.camera,
      };
    };
  }, [gesture, preview, positionId, cameraDuration, display]);
  const beginKeyDrop = useReviewGestureGuide(
    gesture,
    gesture && preview !== null ? shownTime : null,
    draftPatch
  );
  const timeLabel = formatNumber(shownTime, { maximumFractionDigits: 3 });
  const label = `${translate('gallery.videoReview.webcamPosition')} ${index + 1} · ${timeLabel} s`;
  return (
    <button
      type="button"
      data-ui="gallery.videoReview.webcamPosition"
      data-review-action-key={`webcam-position:${position.id}`}
      data-review-draggable="true"
      data-review-dragging={preview !== null ? 'true' : undefined}
      data-review-snap-start={displayTime}
      data-review-snap-end={displayTime}
      aria-label={label}
      title={label}
      data-review-hint={reviewTimelineHint(
        `${translate('gallery.videoReview.webcamPosition')} ${index + 1}`,
        shownTime
      )}
      aria-pressed={selected}
      className={
        'absolute inset-y-0 z-20 flex w-7 -translate-x-1/2 items-center justify-center rounded-sm border ' +
        'outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-accent)] ' +
        'hover:bg-[var(--sniptale-color-surface-hover)] ' +
        (selected
          ? 'review-timeline-item-selected text-[var(--sniptale-color-text-primary)]'
          : 'border-transparent text-[var(--sniptale-color-text-secondary)]')
      }
      style={{
        left: `${(shownTime / duration) * 100}%`,
        touchAction: 'none',
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        const x = event.clientX;
        const width = event.currentTarget.parentElement!.getBoundingClientRect().width;
        const secondsPerPixel = duration / Math.max(1, width);
        const bounds = {
          start: toDisplay(boundedTime(fromDisplay(0))),
          end: toDisplay(boundedTime(fromDisplay(duration))),
        };
        const nextDrag: Drag = {
          node: event.currentTarget,
          pointerId: event.pointerId,
          x,
          latestX: x,
          altKey: event.altKey,
          dragIntent: createReviewTimelineDragIntent(x, 'key'),
          resolve: (clientX, altKey) => {
            const time = displayTime + (clientX - nextDrag.x) * secondsPerPixel;
            const target = altKey
              ? time
              : snap(time, [], SNAP_THRESHOLD_PX * secondsPerPixel, bounds).time;
            const requested = fromDisplay(target);
            return { requested, bounded: boundedTime(requested) };
          },
          preview: null,
          admission: deferReviewGesture(
            admit,
            () => {
              commands.select({ kind: 'webcam-position', id: position.id });
            },
            'click'
          ),
        };
        drag.current = nextDrag;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (
          current.preview === null &&
          !advanceReviewTimelineDragIntent(current.dragIntent, event.clientX)
        ) {
          if (!current.dragIntent.armed) {
            current.x = current.dragIntent.anchorX;
            current.latestX = event.clientX;
          }
          return;
        }
        current.latestX = event.clientX;
        current.altKey = event.altKey;
        current.preview = current.resolve(event.clientX, event.altKey);
        setPreview(current.preview.bounded);
      }}
      onPointerUp={(event) => {
        event.stopPropagation();
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        drag.current = null;
        if (current.node.hasPointerCapture(current.pointerId))
          current.node.releasePointerCapture(current.pointerId);
        setPreview(null);
        const accepted =
          current.preview === null ? null : current.resolve(event.clientX, event.altKey);
        if (!accepted) {
          current.admission.commit(() => current.admission.select());
          return;
        }
        const drop = beginKeyDrop();
        current.admission.commit(
          () => {
            const target = commands.movePosition(position.id, accepted.requested);
            if (typeof target === 'number' && Number.isFinite(target)) drop.accept(target);
            else drop.reject();
          },
          () => drop.reject()
        );
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onClick={(event) => {
        if (event.detail === 0) admit(() => commands.navigate(position.id));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Alt') {
          updateModifier(true);
          return;
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 1 : 0.1;
        admit(() =>
          commands.movePosition(
            position.id,
            fromDisplay(displayTime + (event.key === 'ArrowLeft' ? -step : step))
          )
        );
      }}
      onKeyUp={(event) => {
        if (event.key === 'Alt') updateModifier(false);
      }}
    >
      <Diamond
        size={18}
        strokeWidth={1.5}
        className="fill-[var(--sniptale-color-surface-panel)]"
        aria-hidden
      />
    </button>
  );
}
