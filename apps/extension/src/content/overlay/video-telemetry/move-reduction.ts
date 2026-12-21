import type { RecordingCursorObservation } from '../../../contracts/video/cursor-observations';
import type { RecordingViewportGeometry } from '../../../features/video/project/types';

type Input = {
  moment: {
    observationTimeSeconds: number;
    sourceClockId: string;
    viewport: RecordingViewportGeometry;
  };
  record: RecordingCursorObservation;
};

function sameView(a: RecordingViewportGeometry, b: RecordingViewportGeometry) {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.devicePixelRatio === b.devicePixelRatio &&
    a.visualViewportScale === b.visualViewportScale &&
    a.visualViewportOffsetX === b.visualViewportOffsetX &&
    a.visualViewportOffsetY === b.visualViewportOffsetY
  );
}

function move(input: Input) {
  const { record } = input;
  return record.kind === 'sample' &&
    record.event === 'move' &&
    record.observed &&
    record.visible &&
    record.button === 'none' &&
    record.relatedLocalSequence === null &&
    record.x !== null &&
    record.y !== null
    ? { x: record.x, y: record.y }
    : null;
}

// 0.7 CSS px per axis keeps the combined interpolation error below one pixel.
const AXIS_ERROR = 0.7;
const MAX_SPAN_SECONDS = 0.1;

/** Intersect the slopes that still pass through every discarded move at its original time. */
export function createMoveReduction() {
  let anchor: Input | undefined;
  let minX = -Infinity,
    maxX = Infinity,
    minY = -Infinity,
    maxY = Infinity;
  return (first: Input, middle: Input, next: Input) => {
    const a = move(first),
      b = move(middle),
      c = move(next);
    if (!a || !b || !c) return false;
    const start = first.moment;
    const elapsed = middle.moment.observationTimeSeconds - start.observationTimeSeconds;
    const span = next.moment.observationTimeSeconds - start.observationTimeSeconds;
    if (
      !(elapsed > 0 && span > elapsed && span <= MAX_SPAN_SECONDS) ||
      start.sourceClockId !== middle.moment.sourceClockId ||
      start.sourceClockId !== next.moment.sourceClockId ||
      !sameView(start.viewport, middle.moment.viewport) ||
      !sameView(start.viewport, next.moment.viewport)
    )
      return false;
    if (anchor !== first) {
      anchor = first;
      minX = minY = -Infinity;
      maxX = maxY = Infinity;
    }
    minX = Math.max(minX, (b.x - a.x - AXIS_ERROR) / elapsed);
    maxX = Math.min(maxX, (b.x - a.x + AXIS_ERROR) / elapsed);
    minY = Math.max(minY, (b.y - a.y - AXIS_ERROR) / elapsed);
    maxY = Math.min(maxY, (b.y - a.y + AXIS_ERROR) / elapsed);
    const vx = (c.x - a.x) / span,
      vy = (c.y - a.y) / span;
    return vx >= minX && vx <= maxX && vy >= minY && vy <= maxY;
  };
}
