import { createReviewCut, createReviewSpeed } from './cuts';
import { buildReviewTimeMap, mapReviewAnchor } from './timeline';
import { createQuickEditZoomRegion } from './advanced/zoom';
import type { QuickEditZoomRegion } from './advanced/types';
import type { ReviewEdit } from './types';
import type { ReviewTelemetryMarker } from './telemetry';

/** Action shortcuts use source intervals for edits and result intervals for focus. */
export function planReviewActionEdits(args: {
  marker: ReviewTelemetryMarker;
  duration: number;
  edits: readonly ReviewEdit[];
  regions: readonly QuickEditZoomRegion[];
  boundaries: readonly number[] | undefined;
  snapToKeyframes: boolean;
}) {
  const { marker, duration, edits } = args;
  const segments = buildReviewTimeMap(duration, edits);
  const original = mapReviewAnchor(
    marker.end > marker.start
      ? { kind: 'range', start: marker.start, end: marker.end }
      : { kind: 'point', time: marker.start },
    segments
  );
  const short =
    marker.eventType === 'CLICK' ||
    marker.eventType === 'DOUBLE_CLICK' ||
    marker.end - marker.start < 0.25;
  const first = marker.sequenceEvent?.start ?? 0;
  const last = Math.min(duration, marker.sequenceEvent?.end ?? duration);
  const start = short ? Math.max(first, Math.min(marker.start - 0.25, last - 2)) : marker.start;
  const end = Math.min(last, short ? start + 2 : marker.end);
  const range = { kind: 'range' as const, start, end };
  const mapped = mapReviewAnchor(range, segments);
  const overlapping = edits.some((edit) => edit.start < end && edit.end > start);
  const editArgs = {
    id: 'action-preview',
    selection: range,
    duration,
    edits,
    boundaries: args.boundaries ?? [],
    snapToKeyframes: args.snapToKeyframes,
  };
  const removed = original.excludedFromResult || !!marker.sequenceEvent?.excluded;
  const cut = removed ? null : createReviewCut(editArgs);
  const speed = removed ? null : createReviewSpeed({ ...editArgs, rate: 2, audio: 'speed' });
  const focusStart = mapped.ranges[0]?.start;
  const focusEnd = mapped.ranges.at(-1)?.end;
  const cutOverlap = mapped.partiallyExcluded || mapped.excludedFromResult;
  const occupied =
    focusStart !== undefined &&
    focusEnd !== undefined &&
    args.regions.some(
      (region) => !region.dormant && region.start < focusEnd && region.end > focusStart
    );
  const focus =
    !removed &&
    !cutOverlap &&
    !occupied &&
    focusStart !== undefined &&
    focusEnd !== undefined &&
    focusEnd - focusStart >= 0.001
      ? focusForAction(marker, focusStart, focusEnd, { start, end })
      : null;
  return {
    range,
    removed,
    cut,
    speed,
    focus,
    editReason: !args.boundaries?.length ? 'loading' : overlapping ? 'overlap' : 'range',
    focusReason: cutOverlap ? 'removed' : occupied ? 'focus-overlap' : 'range',
    contextual: short,
  } as const;
}

function focusForAction(
  marker: ReviewTelemetryMarker,
  start: number,
  end: number,
  sourceAnchor: NonNullable<QuickEditZoomRegion['sourceAnchor']>
): QuickEditZoomRegion {
  const region = createQuickEditZoomRegion({
    id: 'action-focus',
    sourceAnchor,
    at: start,
    duration: end - start,
    endMax: end,
  });
  return {
    ...region,
    transform: {
      scale: marker.eventType === 'CLICK' || marker.eventType === 'DOUBLE_CLICK' ? 2.5 : 1.5,
      centerX: marker.focusPoint?.x ?? 0.5,
      centerY: marker.focusPoint?.y ?? 0.5,
    },
  };
}
