import {
  speechPieces,
  speechRange,
  speechSampleAt,
} from '../../features/video/review/montage/material-time';
import { sequenceRanges } from './graphic-lane-layout';
import { reviewTimelineHint } from './timeline-hints';
import { useReviewTimelineMagnet, useReviewTimelineMagnetModifier } from './timeline-magnets';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import {
  reviewTrackMetrics,
  ReviewTrackRow,
  ReviewTrackCuts,
  ReviewTrackVisibilityButton,
} from './track-row';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { Captions, CaptionsOff } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReviewTextFragment } from '../../features/video/review/text-document';
import { packReviewTextRows } from '../../features/video/review/text-projection';
import type { useReviewText } from './use-review-text';
import { deferReviewGesture, type ReviewBeforeAction } from './note-transitions';
import {
  createReviewTimelineDragIntent,
  updateReviewRangeDrag,
  useReviewDragEscape,
  type ReviewTimelineDragIntent,
} from './timeline-drag';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  reviewTimeLabel,
  reviewTimelineItemTone,
  reviewTimelineResizeHandleClassName,
  reviewTrackStatusButtonClassName,
} from './controls';

/** Independent text shares track rows, source-axis gestures and the existing inspector. */
type TextTrackProps = {
  editor: ReturnType<typeof useReviewText>;
  selectedId?: string | undefined;
  busy: boolean;
  compact?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  onSelect(id: string): void;
  onToggleCaptions?: (() => void) | undefined;
};

type TextLaneModel = Pick<TextTrackProps, 'selectedId' | 'busy' | 'compact'> &
  Pick<TextTrackProps['editor'], 'document' | 'projection' | 'sourceInterval'> & {
    captionsEnabled: boolean;
    canToggleCaptions: boolean;
  };
type TextLaneCommands = {
  change: TextTrackProps['editor']['change'];
  onSelect: TextTrackProps['onSelect'];
  beforeAction: ReviewBeforeAction;
  onToggleCaptions(): void;
};
type TextLaneProps = TextLaneModel & TextLaneCommands;

/** Publish command receivers only after commit; visual props retain their own identities. */
export function ReviewTextTrack(props: TextTrackProps) {
  const receivers = {
    change: props.editor.change,
    onSelect: props.onSelect,
    beforeAction: props.beforeAction,
    onToggleCaptions: props.onToggleCaptions,
  };
  const committed = useRef(receivers);
  useLayoutEffect(() => {
    committed.current = receivers;
  });
  const commands = useMemo<TextLaneCommands>(
    () => ({
      change: (...args) => committed.current.change(...args),
      onSelect: (id) => committed.current.onSelect(id),
      beforeAction: (action) => {
        const before = committed.current.beforeAction;
        if (before) before(action);
        else action();
      },
      onToggleCaptions: () => committed.current.onToggleCaptions?.(),
    }),
    []
  );
  return (
    <ReviewTextLane
      document={props.editor.document}
      projection={props.editor.projection}
      sourceInterval={props.editor.sourceInterval}
      captionsEnabled={props.editor.captions.enabled}
      canToggleCaptions={!!props.onToggleCaptions}
      selectedId={props.selectedId}
      busy={props.busy}
      compact={props.compact}
      {...commands}
    />
  );
}

const ReviewTextLane = memo(function ReviewTextLane(props: TextLaneProps) {
  const gesture = useReviewTextTrackGesture(props);
  const preview = gesture.preview;
  useAppLocale();
  const textLabel = translate('gallery.videoReview.speechText');
  const { sourceInterval, projection } = props;
  const latest = useRef({ props, gesture });
  useLayoutEffect(() => {
    latest.current = { props, gesture };
  });
  const fragments = useMemo(
    () =>
      (preview
        ? props.document.fragments.map((fragment) =>
            preview.id === fragment.id ? preview : fragment
          )
        : props.document.fragments
      ).filter((fragment) => !fragment.materialTime || speechRange(fragment)),
    [props.document.fragments, preview]
  );
  const ranges = useMemo(
    () =>
      fragments.map((fragment) => ({
        id: fragment.id,
        ...sourceInterval(fragment),
      })),
    [fragments, sourceInterval]
  );
  const rows = useMemo(() => packReviewTextRows(ranges), [ranges]);
  const rowCount = Math.max(1, ...Array.from(rows.values(), (row) => row + 1));
  const metrics = reviewTrackMetrics(props.compact);
  const step = metrics.step;
  const items = useMemo(
    () =>
      fragments.map((fragment) => {
        const range = sourceInterval(fragment);
        const pieces =
          fragment.materialTime &&
          sequenceRanges(speechPieces(fragment, fragment.materialTime).ranges);
        const resultClock = fragment.timeDomain === 'result' && !fragment.sourceAnchor;
        const left = resultClock
          ? projection.display.resultToDisplay(fragment.start)
          : projection.display.sourceToDisplay(range.start);
        const right = resultClock
          ? projection.display.resultToDisplay(fragment.end, 'end')
          : projection.display.sourceToDisplay(range.end, 'end');
        return (
          <div
            key={fragment.id}
            role="button"
            tabIndex={props.busy ? -1 : 0}
            aria-label={[
              fragment.text || textLabel,
              `${reviewTimeLabel(range.start)}–${reviewTimeLabel(range.end)}`,
            ].join(' · ')}
            aria-pressed={props.selectedId === fragment.id}
            aria-disabled={props.busy}
            data-review-hint={reviewTimelineHint(textLabel, range.start, range.end, fragment.text)}
            data-text-id={fragment.id}
            data-review-removal-key={`text:${fragment.id}`}
            data-review-snap-domain={resultClock ? 'display' : undefined}
            data-review-snap-start={resultClock ? left : range.start}
            data-review-snap-end={resultClock ? right : range.end}
            data-dragging={gesture.draggingId === fragment.id ? 'true' : undefined}
            data-review-draggable={!props.busy ? 'true' : undefined}
            data-review-dragging={gesture.activeDragId === fragment.id ? 'true' : undefined}
            className={[
              'absolute min-w-px touch-none select-none overflow-hidden rounded border px-3 text-left text-[11px]',
              reviewTimelineItemTone(props.selectedId === fragment.id),
            ].join(' ')}
            style={{
              clipPath: pieces?.clipPath,
              top: (rows.get(fragment.id) ?? 0) * step + metrics.inset,
              height: metrics.body,
              left: `${(left / projection.display.duration) * 100}%`,
              width: `${(Math.max(0, right - left) / projection.display.duration) * 100}%`,
            }}
            onKeyDown={(event) => {
              if (props.busy || (event.key !== 'Enter' && event.key !== ' ')) return;
              event.preventDefault();
              const current = latest.current.props;
              (current.beforeAction ?? ((action) => action()))(() => current.onSelect(fragment.id));
            }}
            onPointerDown={(event) => latest.current.gesture.start(event, fragment)}
            onPointerMove={(event) => latest.current.gesture.move(event)}
            onPointerUp={(event) => latest.current.gesture.finish(event)}
            onPointerCancel={(event) => latest.current.gesture.cancel(event.pointerId)}
            onLostPointerCapture={(event) => latest.current.gesture.cancel(event.pointerId)}
          >
            <span
              style={pieces?.label}
              className={
                pieces ? 'absolute inset-y-0 flex items-center' : 'flex h-full items-center'
              }
            >
              <span
                className="block min-w-0 truncate
                  text-[color:var(--review-item-foreground,var(--sniptale-color-text-secondary))]
                  font-[number:var(--review-label-weight,400)]"
              >
                {fragment.text || textLabel}
              </span>
            </span>
            {(['start', 'end'] as const).map((edge) => (
              <span
                key={edge}
                data-text-edge={edge}
                className={`${reviewTimelineResizeHandleClassName} ${edge === 'start' ? 'left-0' : 'right-0'}`}
              ></span>
            ))}
          </div>
        );
      }),
    [
      fragments,
      rows,
      sourceInterval,
      projection,
      props.busy,
      props.selectedId,
      gesture.draggingId,
      gesture.activeDragId,
      metrics.body,
      metrics.inset,
      step,
      textLabel,
    ]
  );
  return (
    <ReviewTrackRow
      track="text"
      muted={!props.captionsEnabled}
      label={translate('gallery.videoReview.textTrack')}
      icon={Captions}
      controls={
        <ReviewTrackVisibilityButton
          track="text"
          label={translate('gallery.videoReview.captionsEnabled')}
          enabled={props.captionsEnabled}
          className={`${reviewTrackStatusButtonClassName} !w-7 !min-h-7 !h-7 !px-0`}
          disabled={props.busy || !props.canToggleCaptions}
          onToggle={() =>
            (props.beforeAction ?? ((action) => action()))(() => props.onToggleCaptions?.())
          }
          icon={props.captionsEnabled ? Captions : CaptionsOff}
        />
      }
    >
      <div
        data-ui="gallery.videoReview.textTrack"
        className="relative rounded bg-[var(--sniptale-color-surface-hover)]"
        style={{ height: rowCount * step }}
      >
        {items}
        <ReviewTrackCuts projection={props.projection} />
      </div>
    </ReviewTrackRow>
  );
});

/** One pointer capture owns the disposable preview, admission, Escape and final timing commit. */
function useReviewTextTrackGesture(props: TextLaneProps) {
  const magnet = useReviewTimelineMagnet({ domain: 'display' });
  const drag = useRef<{
    base: ReviewTextFragment;
    attached?: ReviewTextFragment;
    moved: boolean;
    dragIntent: ReviewTimelineDragIntent;
    x: number;
    latestX: number;
    bypass: boolean;
    width: number;
    edge: 'start' | 'end' | 'move';
    node: HTMLElement;
    pointerId: number;
    admission: ReturnType<typeof deferReviewGesture>;
  } | null>(null);
  const [preview, setPreview] = useState<ReviewTextFragment | null>(null);
  const previewRef = useRef<ReviewTextFragment | null>(null);
  const boundary = drag.current;
  const boundaryRange = preview ? props.sourceInterval(preview) : null;
  const commitResize = useReviewResizeBoundary(
    boundary,
    boundary &&
      boundary.edge !== 'move' &&
      boundaryRange &&
      props.document.fragments.some((fragment) => fragment.id === boundary.base.id)
      ? boundaryRange[boundary.edge]
      : null,
    boundary?.base,
    preview
  );
  const clearPreview = () => {
    magnet.highlight(null);
    previewRef.current = null;
    setPreview(null);
  };
  useReviewDragEscape(drag, clearPreview);
  const duration = Math.max(0.01, props.projection.duration);
  const cancel = (pointerId?: number) => {
    const current = drag.current;
    if (pointerId !== undefined && (!current || current.pointerId !== pointerId)) return;
    drag.current = null;
    current?.admission.cancel();
    if (current?.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    clearPreview();
  };
  const start = (event: React.PointerEvent<HTMLDivElement>, fragment: ReviewTextFragment) => {
    if (props.busy || event.button !== 0) return;
    event.stopPropagation();
    const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0) return;
    const edge =
      event.target instanceof Element
        ? event.target.closest('[data-text-edge]')?.getAttribute('data-text-edge')
        : null;
    const extent = speechRange(fragment);
    const { sourceAnchor: _sourceAnchor, materialTime: _materialTime, ...fields } = fragment;
    const base = {
      ...fields,
      timeDomain: 'result' as const,
      start:
        fragment.timeDomain === 'source' ? props.projection.output(fragment.start) : fragment.start,
      end: fragment.timeDomain === 'source' ? props.projection.output(fragment.end) : fragment.end,
      ...extent,
    };
    const mode = edge === 'start' || edge === 'end' ? edge : 'move';
    drag.current = {
      base,
      ...(extent ? { attached: fragment } : {}),
      moved: false,
      dragIntent: createReviewTimelineDragIntent(
        event.clientX,
        mode === 'move' ? 'move' : 'resize'
      ),
      x: event.clientX,
      latestX: event.clientX,
      bypass: event.altKey,
      width: bounds.width,
      edge: mode,
      node: event.currentTarget,
      pointerId: event.pointerId,
      admission: deferReviewGesture(props.beforeAction, () => props.onSelect(fragment.id), 'click'),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const applyDragMove = (
    current: NonNullable<typeof drag.current>,
    clientX: number,
    bypass: boolean,
    commitUi = true
  ) => {
    current.latestX = clientX;
    current.bypass = bypass;
    const base = current.base;
    const limit = base.timeDomain === 'source' ? duration : props.projection.resultDuration;
    const display = props.projection.display;
    const deltaPixels = clientX - current.x;
    const deltaDisplay = (deltaPixels * display.duration) / current.width;
    const baseStartDisplay = display.resultToDisplay(base.start);
    const baseEndDisplay = display.resultToDisplay(base.end, 'end');
    const requestedStartDisplay = Math.max(
      0,
      Math.min(display.duration, baseStartDisplay + deltaDisplay)
    );
    const requestedEndDisplay =
      current.edge === 'move'
        ? (() => {
            const rawShift = Math.max(
              -base.start,
              Math.min(
                limit - base.end,
                display.displayToResult(requestedStartDisplay) - base.start
              )
            );
            return display.resultToDisplay(base.end + rawShift, 'end');
          })()
        : Math.max(0, Math.min(display.duration, baseEndDisplay + deltaDisplay));
    const candidates = [
      0,
      display.duration,
      ...props.document.fragments
        .filter((fragment) => fragment.id !== base.id)
        .flatMap((fragment) => {
          if (fragment.timeDomain === 'result' && !fragment.sourceAnchor)
            return [
              display.resultToDisplay(fragment.start),
              display.resultToDisplay(fragment.end, 'end'),
            ];
          const range = props.sourceInterval(fragment);
          return [display.sourceToDisplay(range.start), display.sourceToDisplay(range.end, 'end')];
        }),
    ];
    const match = magnet.range({
      edge: current.edge,
      start: requestedStartDisplay,
      end: requestedEndDisplay,
      candidates,
      threshold: (SNAP_THRESHOLD_PX * display.duration) / current.width,
      bypass,
    });
    const matchedEdge = match.edge;
    const delta =
      match.candidate !== null
        ? display.displayToResult(match.time) - base[matchedEdge]
        : display.displayToResult(
            current.edge === 'end' ? requestedEndDisplay : requestedStartDisplay
          ) - base[current.edge === 'end' ? 'end' : 'start'];
    const shift = Math.max(-base.start, Math.min(limit - base.end, delta));
    const start =
      current.edge === 'move'
        ? base.start + shift
        : current.edge === 'start'
          ? Math.max(0, Math.min(base.end - 0.01, base.start + delta))
          : base.start;
    const end =
      current.edge === 'move'
        ? base.end + shift
        : current.edge === 'end'
          ? Math.min(limit, Math.max(base.start + 0.01, base.end + delta))
          : base.end;
    const acceptedDisplay = display.resultToDisplay(
      matchedEdge === 'end' ? end : start,
      matchedEdge
    );
    const accepted = match.candidate !== null && Math.abs(acceptedDisplay - match.time) <= 1e-4;
    let next = { ...base, start, end };
    if (current.attached) {
      const attached = current.attached;
      const left = current.edge === 'end' ? attached.start : speechSampleAt(attached, start);
      const right = current.edge === 'start' ? attached.end : speechSampleAt(attached, end, 'end');
      if (left === undefined || right === undefined || left >= right) {
        clearPreview();
        return;
      }
      next = { ...attached, start: left, end: right };
    }
    delete next.sourceAnchor;
    previewRef.current = next;
    if (commitUi) {
      magnet.highlight(accepted ? match.target : null);
      setPreview(next);
    }
  };
  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (!current || !current.moved) return;
    applyDragMove(current, current.latestX, bypass);
  });
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (!updateReviewRangeDrag(current, event.clientX, current.edge === 'move' ? 'move' : 'resize'))
      return;
    applyDragMove(current, event.clientX, event.altKey);
  };
  const finish = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (current.moved) {
      if (event.clientX !== current.latestX || event.altKey !== current.bypass) {
        applyDragMove(current, event.clientX, event.altKey, false);
      }
    }
    drag.current = null;
    const next = previewRef.current;
    clearPreview();
    if (current.node.hasPointerCapture(current.pointerId))
      current.node.releasePointerCapture(current.pointerId);
    if (
      current.moved &&
      next &&
      (next.start !== (current.attached ?? current.base).start ||
        next.end !== (current.attached ?? current.base).end)
    )
      current.admission.commit(() => {
        if (current.edge !== 'move') commitResize(current);
        props.change(
          current.base.id,
          { start: next.start, end: next.end, timeDomain: next.timeDomain },
          current.base.timingRevision
        );
      });
    else if (!current.moved && current.edge === 'move') current.admission.select();
    else current.admission.cancel();
  };
  return {
    preview,
    draggingId: drag.current?.moved ? drag.current.base.id : undefined,
    activeDragId: drag.current?.moved ? drag.current.base.id : undefined,
    start,
    move,
    finish,
    cancel,
  };
}
