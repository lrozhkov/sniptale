import { keyframeCursor } from './keyframe-markers';
import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineMagnet, useReviewTimelineMagnetModifier } from './timeline-magnets';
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
  resolve(clientX: number, altKey: boolean, commitHighlight?: boolean): PositionPreview;
  preview: PositionPreview | null;
  admission: ReturnType<typeof deferReviewGesture>;
};

/** One captured gesture previews locally and writes one bounded source-time anchor on release. */
export function ReviewWebcamPositionMarker(props: {
  camera: Pick<
    NonNullable<ReturnType<typeof useReviewWebcamEditor>['camera']>,
    'positions' | 'timeDomain'
  >;
  trackId?: string;
  locked?: boolean;
  cameraDuration: number;
  selected: boolean;
  commands: {
    select(target: { kind: 'webcam-position'; id: string }): void;
    navigate(id: string): void;
    movePosition(id: string, time: number): number | null;
    boundPosition?(time: number, secondsPerPixel: number): number;
    previewPosition?(time: number | null): void;
  };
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
  const boundedTime = (time: number, secondsPerPixel = 0) =>
    commands.boundPosition?.(time, secondsPerPixel) ??
    boundedQuickEditWebcamPositionTime(camera.positions, index, time, cameraDuration) ??
    position.time;
  const acceptsDisplayMagnet = (time: number): boolean => {
    const epsilon = 1e-6;
    const requested = fromDisplay(time);
    const stored = boundedTime(requested);
    const represented = toDisplay(stored);
    if (Math.abs(represented - time) <= epsilon) return true;
    if (Math.abs(stored - requested) > 0.0005 + epsilon) return false;
    if (authored || sourceClock) return true;
    const start = Math.min(time, represented);
    const end = Math.max(time, represented);
    // Rounding can cross a Speed boundary. A Cut removes the span between its edges.
    return !display.parts.some(
      (part) =>
        part.segment.kind === 'cut' &&
        Math.min(part.end, end) - Math.max(part.start, start) > epsilon
    );
  };
  const magnet = useReviewTimelineMagnet({
    domain: 'display',
    filterDisplay: acceptsDisplayMagnet,
    clock: {
      fromDisplay: (time) => (acceptsDisplayMagnet(time) ? time : Number.NaN),
      fromSource: (time, edge) => {
        const mapped = display.sourceToDisplay(time, edge);
        return acceptsDisplayMagnet(mapped) ? mapped : Number.NaN;
      },
    },
  });
  const drag = useRef<Drag | null>(null);
  const [preview, setLocalPreview] = useState<number | null>(null);
  const setPreview = (time: number | null) => {
    setLocalPreview(time);
    commands.previewPosition?.(time);
  };
  const cancel = () => {
    const current = drag.current;
    drag.current = null;
    magnet.highlight(null);
    current?.admission.cancel();
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    setPreview(null);
  };
  useReviewDragEscape(drag, () => {
    magnet.highlight(null);
    setPreview(null);
  });
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    const onBlur = () => cancelRef.current();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      drag.current?.admission.cancel();
    };
  }, []);
  useReviewTimelineMagnetModifier(magnet, (altKey) => {
    const current = drag.current;
    if (!current || current.preview === null) return;
    current.altKey = altKey;
    current.preview = current.resolve(current.latestX, altKey);
    setPreview(current.preview.bounded);
  });
  const shownTime = preview === null ? displayTime : toDisplay(preview);
  const gesture = drag.current;
  const positionId = position.id;
  const draftPatch = useMemo<
    ((advanced: QuickEditAdvancedState) => QuickEditAdvancedState) | undefined
  >(() => {
    if (!gesture || preview === null || props.trackId) return undefined;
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
  }, [gesture, preview, positionId, cameraDuration, display, props.trackId]);
  const beginKeyDrop = useReviewGestureGuide(
    gesture,
    gesture && preview !== null ? shownTime : null,
    draftPatch
  );
  const timeLabel = formatNumber(shownTime, { maximumFractionDigits: 3 });
  const name = translate(
    props.trackId ? 'gallery.videoReview.sequenceArrangement' : 'gallery.videoReview.webcamPosition'
  );
  const title = name + ' ' + (index + 1);
  const label = `${title} · ${timeLabel} s`;
  return (
    <button
      type="button"
      data-ui="gallery.videoReview.webcamPosition"
      data-review-action-key={props.trackId ? undefined : `webcam-position:${position.id}`}
      data-review-draggable={props.locked ? undefined : 'true'}
      data-keyframe-dragging={preview !== null ? '' : undefined}
      data-review-dragging={preview !== null ? 'true' : undefined}
      data-review-snap-start={displayTime}
      data-review-snap-end={displayTime}
      aria-label={label}
      title={label}
      data-review-hint={reviewTimelineHint(title, shownTime)}
      aria-pressed={selected}
      className={
        'review-keyframe-marker absolute inset-y-0 z-20 flex w-7 -translate-x-1/2 items-center justify-center ' +
        'rounded-sm border ' +
        'outline-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-accent)] ' +
        'hover:bg-[var(--sniptale-color-surface-hover)] ' +
        (selected
          ? 'review-timeline-item-selected text-[var(--sniptale-color-text-primary)]'
          : 'border-transparent text-[var(--sniptale-color-text-secondary)]')
      }
      style={{
        cursor: keyframeCursor(selected, !props.locked, preview !== null),
        left: `${(shownTime / duration) * 100}%`,
        touchAction: 'none',
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        if (props.locked) {
          admit(() => commands.select({ kind: 'webcam-position', id: position.id }));
          return;
        }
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
          resolve: (clientX, altKey, commitHighlight = true) => {
            const time = displayTime + (clientX - nextDrag.x) * secondsPerPixel;
            const match = magnet.point({
              time,
              candidates: [],
              threshold: SNAP_THRESHOLD_PX * secondsPerPixel,
              bounds,
              bypass: altKey,
            });
            const requested = fromDisplay(match.time);
            const bounded = boundedTime(requested, secondsPerPixel);
            if (commitHighlight) {
              const accepted =
                match.candidate !== null &&
                acceptsDisplayMagnet(match.time) &&
                Math.abs(bounded - requested) <= 0.0005 + 1e-6;
              magnet.highlight(accepted ? match.target : null);
            }
            return { requested, bounded };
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
          current.preview === null ? null : current.resolve(event.clientX, event.altKey, false);
        magnet.highlight(null);
        if (!accepted) {
          current.admission.commit(() => current.admission.select());
          return;
        }
        const drop = beginKeyDrop();
        current.admission.commit(
          () => {
            const target = commands.movePosition(
              position.id,
              commands.boundPosition ? accepted.bounded : accepted.requested
            );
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
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        if (props.locked) return;
        const step = event.shiftKey ? 1 : 0.1;
        admit(() =>
          commands.movePosition(
            position.id,
            fromDisplay(displayTime + (event.key === 'ArrowLeft' ? -step : step))
          )
        );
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
