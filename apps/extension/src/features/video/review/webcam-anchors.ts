import { getOrderedCameraHiddenRanges } from '../project/camera/visibility';
import {
  MAX_WEBCAM_ANCHOR_SPANS,
  boundedQuickEditWebcamPositionTime,
  getProjectedWebcamPhase,
  quickEditWebcamTransitionDuration,
  setProjectedWebcamPhase,
  setProjectedWebcamHolds,
  type QuickEditWebcam,
  type QuickEditWebcamPosition,
  type ReviewWebcamPointAnchor,
} from './advanced/webcam';
import {
  anchorReviewVisualBounded,
  anchorReviewVisualDisplay,
  anchorReviewVisualSource,
  displayReviewVisualAnchor,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  moveReviewVisualDisplayRange,
  projectReviewVisualAnchor,
  reviewVisualAnchorDuration,
  type ReviewVisualPlacement,
} from './visual-anchor';
import type { ReviewTimeSegment } from './time-segment';
import { usesIndependentReviewCameraTime, type createReviewDisplayMap } from './timeline';

type SceneDisplay = ReturnType<typeof createReviewDisplayMap>;
type WebcamDisplay = SceneDisplay & { cameraTimeline?: readonly ReviewTimeSegment[] };

/** Retains the scene ruler while attaching the clock used to edit camera items. */
export function reviewWebcamAuthoringDisplay(
  display: SceneDisplay,
  cameraTimeline: readonly ReviewTimeSegment[] | undefined
): WebcamDisplay {
  if (!cameraTimeline || !usesIndependentReviewCameraTime(cameraTimeline)) return display;
  const end = cameraTimeline.at(-1)?.resultEnd ?? 0;
  return { ...display, duration: display.resultToDisplay(end, 'end'), cameraTimeline };
}

export function hasReviewWebcamAnchors(webcam: QuickEditWebcam) {
  return (
    webcam.positions.some((position) => position.pointAnchor !== undefined) ||
    webcam.hiddenRanges.some((range) => range.visualAnchor !== undefined)
  );
}

const MAX_WEBCAM_PROJECTION_UNITS = 262_144;

type WebcamVisualAnchor = NonNullable<ReviewVisualPlacement['visualAnchor']>;

function firstIndex<T>(items: readonly T[], skip: (item: T) => boolean) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (skip(items[middle]!)) low = middle + 1;
    else high = middle;
  }
  return low;
}

function firstSegmentEndingAfter(
  segments: readonly ReviewTimeSegment[],
  time: number,
  end: 'sourceEnd' | 'resultEnd'
) {
  return segments[firstIndex(segments, (segment) => segment[end] <= time)];
}

function freezeFrameTime(segment: ReviewTimeSegment) {
  return segment.frameTime ?? segment.sourceStart;
}

function createWebcamProjectionIndex(segments: readonly ReviewTimeSegment[]) {
  const source: ReviewTimeSegment[] = [];
  const freezes = new Map<string, ReviewTimeSegment>();
  const covered = new Map<string, { time: number; sourceTime: number; duration: number }>();
  let uniqueHolds = true;
  for (const segment of segments) {
    if (segment.kind === 'freeze') {
      const id = segment.freezeId;
      if (!id) continue;
      if (freezes.has(id) || covered.has(id)) uniqueHolds = false;
      freezes.set(id, segment);
    } else {
      source.push(segment);
      for (const { id, duration } of segment.coveredFreezes ?? []) {
        if (freezes.has(id) || covered.has(id)) uniqueHolds = false;
        covered.set(id, { time: segment.resultStart, sourceTime: segment.sourceStart, duration });
      }
    }
  }
  return {
    source,
    freezes,
    covered,
    freezesByFrame: [...freezes.values()].sort((a, b) => freezeFrameTime(a) - freezeFrameTime(b)),
    uniqueHolds,
  };
}

const webcamProjectionIndexes = new WeakMap<
  readonly ReviewTimeSegment[],
  ReturnType<typeof createWebcamProjectionIndex>
>();

function webcamProjectionIndex(segments: readonly ReviewTimeSegment[]) {
  const previous = webcamProjectionIndexes.get(segments);
  if (previous) return previous;
  const index = createWebcamProjectionIndex(segments);
  webcamProjectionIndexes.set(segments, index);
  return index;
}

function webcamSourceWindow(
  anchor: WebcamVisualAnchor,
  index: ReturnType<typeof createWebcamProjectionIndex>
) {
  const span = anchor[0];
  if (anchor.length !== 1 || !span || span.freezeId !== undefined) return undefined;
  return {
    sourceStart: firstIndex(index.source, (segment) => segment.sourceEnd <= span.start),
    sourceEnd: firstIndex(index.source, (segment) => segment.sourceStart < span.end),
    freezeStart: firstIndex(
      index.freezesByFrame,
      (segment) => freezeFrameTime(segment) < span.start
    ),
    freezeEnd: firstIndex(index.freezesByFrame, (segment) => freezeFrameTime(segment) < span.end),
  };
}

/** Single source spans only visit overlapping segments and held samples. */
export function reviewWebcamWorkFitsSegments(
  webcam: QuickEditWebcam,
  segments: readonly ReviewTimeSegment[]
) {
  const index = webcamProjectionIndex(segments);
  if (!index.uniqueHolds) return false;
  const cost = (anchor: WebcamVisualAnchor | undefined) => {
    if (!anchor) return 0;
    const window = webcamSourceWindow(anchor, index);
    return window
      ? 1 + window.sourceEnd - window.sourceStart + window.freezeEnd - window.freezeStart
      : segments.length + anchor.length;
  };
  let units = 0;
  for (const { transitionAnchor } of webcam.positions) {
    units += cost(transitionAnchor);
    if (units > MAX_WEBCAM_PROJECTION_UNITS) return false;
  }
  for (const { visualAnchor } of webcam.hiddenRanges) {
    units += cost(visualAnchor);
    if (units > MAX_WEBCAM_PROJECTION_UNITS) return false;
  }
  return true;
}

function capturePoint(
  time: number,
  segments: readonly ReviewTimeSegment[]
): ReviewWebcamPointAnchor | null {
  const segment = firstSegmentEndingAfter(segments, time, 'resultEnd');
  if (!segment || time < segment.resultStart) return null;
  const offset = time - segment.resultStart;
  if (segment.kind === 'freeze') {
    return segment.freezeId
      ? { sourceTime: segment.sourceStart, freezeId: segment.freezeId, offset }
      : null;
  }
  return { sourceTime: segment.sourceStart + offset * segment.rate };
}

/** Capture the current authoring clock before changing its visible spans. */
export function anchorReviewWebcam(
  webcam: QuickEditWebcam,
  segments: readonly ReviewTimeSegment[]
): QuickEditWebcam | null {
  if (hasReviewWebcamAnchors(webcam)) return webcam;
  if (!webcam.positions.length && !webcam.hiddenRanges.length) return webcam;
  const sourceClock = webcam.timeDomain !== 'result';
  let remaining = MAX_WEBCAM_ANCHOR_SPANS;
  const anchor = <T extends ReviewVisualPlacement>(range: T) => {
    if (sourceClock) return { ...range, visualAnchor: anchorReviewVisualSource(range) };
    const result = anchorReviewVisualBounded(
      range,
      segments,
      Math.min(remaining, MAX_REVIEW_VISUAL_ANCHOR_SPANS)
    );
    if (!result?.item.visualAnchor) return null;
    remaining -= result.spanCount;
    return result.item;
  };
  const hiddenRanges: QuickEditWebcam['hiddenRanges'] = [];
  for (const range of webcam.hiddenRanges) {
    const captured = anchor(range);
    if (!captured) return null;
    hiddenRanges.push(captured);
  }
  const positions: QuickEditWebcamPosition[] = [];
  for (const [index, position] of webcam.positions.entries()) {
    const pointAnchor = sourceClock
      ? { sourceTime: position.time }
      : capturePoint(position.time, segments);
    if (!pointAnchor) return null;
    const duration = quickEditWebcamTransitionDuration(position, webcam.positions[index + 1]);
    const transition =
      position.transition.type !== 'none' && duration > 0
        ? anchor<ReviewVisualPlacement>({ start: position.time, end: position.time + duration })
        : undefined;
    if (transition === null) return null;
    positions.push({
      ...position,
      pointAnchor,
      ...(transition?.visualAnchor
        ? { transitionAnchor: transition.visualAnchor, transitionPhaseDuration: duration }
        : {}),
    });
  }
  return { ...webcam, timeDomain: 'result', positions, hiddenRanges };
}

/** Point editing uses the whole timeline, including its covered source and Freeze spans. */
export function reviewWebcamDisplayPositions(
  webcam: QuickEditWebcam,
  display: WebcamDisplay
): QuickEditWebcamPosition[] {
  const projection = display.cameraTimeline && webcamProjectionIndex(display.cameraTimeline);
  return webcam.positions
    .map((position) => {
      const { pointAnchor } = position;
      if (!pointAnchor) return { ...position, time: display.resultToDisplay(position.time) };
      const location = projection && projectPoint(pointAnchor, projection, false);
      if (location) return { ...position, time: display.resultToDisplay(location.time) };
      const part =
        'freezeId' in pointAnchor
          ? display.parts.find(({ segment }) => segment.freezeId === pointAnchor.freezeId)
          : undefined;
      const time =
        part && 'offset' in pointAnchor
          ? Math.min(part.end, part.start + pointAnchor.offset)
          : display.sourceToDisplay(pointAnchor.sourceTime);
      return { ...position, time };
    })
    .sort((a, b) => a.time - b.time);
}

/** Use the authored interval identity even when playback omits or splits its visibility. */
export function reviewWebcamDisplayHiddenRanges(webcam: QuickEditWebcam, display: WebcamDisplay) {
  const timeline = display.cameraTimeline;
  const projection = timeline && webcamProjectionIndex(timeline);
  return webcam.hiddenRanges
    .map((range) => {
      const slices =
        timeline && projection && range.visualAnchor
          ? projectWebcamSlices(range.visualAnchor, timeline, projection)
          : [];
      const first = slices[0];
      const last = slices.at(-1);
      return first && last
        ? {
            ...range,
            start: display.resultToDisplay(first.start),
            end: display.resultToDisplay(last.end, 'end'),
          }
        : {
            ...range,
            start: displayReviewVisualAnchor(range, display),
            end: displayReviewVisualAnchor(
              range,
              display,
              range.visualAnchor
                ? reviewVisualAnchorDuration(range.visualAnchor)
                : range.end - range.start
            ),
          };
    })
    .sort((a, b) => a.start - b.start);
}

function captureWebcamDisplayRange(range: { start: number; end: number }, display: WebcamDisplay) {
  if (!display.cameraTimeline) return anchorReviewVisualDisplay(range, display);
  const start = display.displayToResult(range.start);
  const end = display.displayToResult(range.end);
  if (start === end) return anchorReviewVisualDisplay(range, display);
  const limit = display.cameraTimeline.at(-1)?.resultEnd ?? 0;
  return end > limit
    ? null
    : (anchorReviewVisualBounded<ReviewVisualPlacement>(
        { start, end },
        display.cameraTimeline,
        MAX_REVIEW_VISUAL_ANCHOR_SPANS
      )?.item ?? null);
}

/** Capture an intentional interval on the timeline, including covered source and Freeze time. */
export function setReviewWebcamDisplayHiddenRange(
  webcam: QuickEditWebcam,
  display: WebcamDisplay,
  id: string,
  range: { start: number; end: number }
): QuickEditWebcam {
  const hidden = captureWebcamDisplayRange(range, display);
  if (!hidden?.visualAnchor?.length) return webcam;
  return {
    ...webcam,
    hiddenRanges: [...webcam.hiddenRanges.filter((item) => item.id !== id), { id, ...hidden }],
  };
}

function captureWebcamDisplayPoint(display: WebcamDisplay, time: number) {
  const part = display.parts.find(({ start, end }) => time >= start && time < end);
  if (!part) return null;
  if (display.cameraTimeline && part.segment.kind !== 'cut')
    return capturePoint(display.displayToResult(time), display.cameraTimeline);
  const { segment } = part;
  const offset = time - part.start;
  return segment.freezeId
    ? { sourceTime: segment.sourceStart, freezeId: segment.freezeId, offset }
    : { sourceTime: segment.sourceStart + offset };
}

function anchorWebcamDisplayTransition(
  position: QuickEditWebcamPosition,
  display: WebcamDisplay,
  time: number,
  nextTime: number | undefined
) {
  const { type, duration } = position.transition;
  if (type === 'none' || duration === 0) return {};
  const target = moveReviewVisualDisplayRange(display, duration, time);
  const end = Math.min(display.duration, nextTime ?? Infinity, target?.end ?? Infinity);
  const anchor = captureWebcamDisplayRange({ start: time, end }, display)?.visualAnchor;
  if (!anchor?.length) return null;
  return {
    transitionAnchor: anchor,
    transitionPhaseDuration:
      nextTime === undefined ? duration : Math.min(duration, reviewVisualAnchorDuration(anchor)),
  };
}

function recaptureWebcamDisplayTransition(
  position: QuickEditWebcamPosition,
  display: WebcamDisplay,
  time: number,
  nextTime: number | undefined
) {
  const transition = anchorWebcamDisplayTransition(position, display, time, nextTime);
  if (!transition) return null;
  const { transitionAnchor: _anchor, transitionPhaseDuration: _duration, ...rest } = position;
  return { ...rest, ...transition };
}

/** Attach a new point to the selected source frame or Freeze offset. */
export function addAnchoredReviewWebcamPosition(
  webcam: QuickEditWebcam,
  display: WebcamDisplay,
  position: QuickEditWebcamPosition
): QuickEditWebcam {
  const pointAnchor = captureWebcamDisplayPoint(display, position.time);
  if (!pointAnchor) return webcam;
  const next = reviewWebcamDisplayPositions(webcam, display).find(
    (item) => item.time > position.time
  );
  const anchored = recaptureWebcamDisplayTransition(
    { ...position, pointAnchor, time: Math.max(0.001, display.displayToResult(position.time)) },
    display,
    position.time,
    next?.time
  );
  return anchored
    ? { ...webcam, positions: [...webcam.positions, anchored].sort((a, b) => a.time - b.time) }
    : webcam;
}

/** Replace the transition authored for one position on the display axis. */
export function setAnchoredReviewWebcamTransition(
  webcam: QuickEditWebcam,
  display: WebcamDisplay,
  id: string,
  transition: QuickEditWebcamPosition['transition']
): QuickEditWebcam {
  const positions = reviewWebcamDisplayPositions(webcam, display);
  const index = positions.findIndex((position) => position.id === id);
  const time = positions[index]?.time;
  if (time === undefined) return webcam;
  return {
    ...webcam,
    positions: webcam.positions.map((position) =>
      position.id === id
        ? (recaptureWebcamDisplayTransition(
            { ...position, transition },
            display,
            time,
            positions[index + 1]?.time
          ) ?? position)
        : position
    ),
  };
}

/** Move one saved point and recapture its transition without rewriting adjacent points. */
export function moveAnchoredReviewWebcamPosition(
  webcam: QuickEditWebcam,
  display: WebcamDisplay,
  id: string,
  requestedTime: number
): QuickEditWebcam {
  const positions = reviewWebcamDisplayPositions(webcam, display);
  const index = positions.findIndex((position) => position.id === id);
  const time = boundedQuickEditWebcamPositionTime(
    positions,
    index,
    requestedTime,
    display.duration
  );
  if (time === undefined || time === positions[index]?.time) return webcam;
  const pointAnchor = captureWebcamDisplayPoint(display, time);
  if (!pointAnchor) return webcam;
  return {
    ...webcam,
    positions: webcam.positions.map((position) => {
      if (position.id !== id) return position;
      return (
        recaptureWebcamDisplayTransition(
          { ...position, pointAnchor },
          display,
          time,
          positions[index + 1]?.time
        ) ?? position
      );
    }),
  };
}

function projectPoint(
  anchor: ReviewWebcamPointAnchor,
  index: ReturnType<typeof createWebcamProjectionIndex>,
  includeCovered = true
) {
  if ('freezeId' in anchor) {
    const freeze = index.freezes.get(anchor.freezeId);
    if (freeze)
      return anchor.offset < freeze.resultEnd - freeze.resultStart
        ? { time: freeze.resultStart + anchor.offset, sourceTime: freeze.sourceStart }
        : null;
    const held = index.covered.get(anchor.freezeId);
    return includeCovered && held && anchor.offset < held.duration ? held : null;
  }
  const segment = firstSegmentEndingAfter(index.source, anchor.sourceTime, 'sourceEnd');
  if (
    !segment ||
    anchor.sourceTime < segment.sourceStart ||
    (!includeCovered && segment.kind === 'cut')
  )
    return null;
  const sourceTime = anchor.sourceTime;
  return {
    sourceTime,
    time:
      segment.kind === 'cut'
        ? segment.resultStart
        : segment.resultStart + (sourceTime - segment.sourceStart) / segment.rate,
  };
}

/** Keep source visibility and phase on a held frame unless it has explicit Freeze offsets. */
function projectWebcamSlices(
  anchor: WebcamVisualAnchor,
  segments: readonly ReviewTimeSegment[],
  projection: ReturnType<typeof createWebcamProjectionIndex>
) {
  const window = webcamSourceWindow(anchor, projection);
  const retained = projectReviewVisualAnchor(
    anchor,
    window ? projection.source.slice(window.sourceStart, window.sourceEnd) : segments
  );
  const { freezesByFrame } = projection;
  if (!freezesByFrame.length) return retained;
  const firstFreeze = window?.freezeStart ?? 0;
  const lastFreeze = window?.freezeEnd ?? freezesByFrame.length;
  const addressed = new Set(anchor.map((span) => span.freezeId));
  const sourceSpans = anchor.filter((span) => span.freezeId === undefined);
  let index = 0;
  const inherited = [];
  for (let freezeIndex = firstFreeze; freezeIndex < lastFreeze; freezeIndex += 1) {
    const freeze = freezesByFrame[freezeIndex]!;
    if (addressed.has(freeze.freezeId)) continue;
    const frame = freezeFrameTime(freeze);
    while (index < sourceSpans.length && sourceSpans[index]!.end <= frame) index += 1;
    const span = sourceSpans[index];
    if (!span || span.start > frame) continue;
    inherited.push({
      start: freeze.resultStart,
      end: freeze.resultEnd,
      sourceStart: freeze.sourceStart,
      sourceEnd: freeze.sourceEnd,
      offset: span.offset + (frame - span.start) / span.rate,
      rate: 0,
    });
  }
  return inherited.length
    ? [...retained, ...inherited].sort((a, b) => a.start - b.start)
    : retained;
}

function projectSampledWebcamHolds(
  webcam: QuickEditWebcam,
  physicalPositions: {
    sourceTime: number;
    sourcePoint: boolean;
    position: QuickEditWebcamPosition;
  }[],
  freezes: Iterable<ReviewTimeSegment>
) {
  physicalPositions.sort((a, b) => a.sourceTime - b.sourceTime);
  const sourcePositions = physicalPositions.filter((entry) => entry.sourcePoint);
  const explicit = new Set<string>();
  for (const position of webcam.positions) {
    if (position.pointAnchor && 'freezeId' in position.pointAnchor)
      explicit.add(position.pointAnchor.freezeId);
    for (const span of position.transitionAnchor ?? []) {
      if (span.freezeId) explicit.add(span.freezeId);
    }
  }
  const holds = [];
  for (const freeze of freezes) {
    if (!freeze.freezeId || explicit.has(freeze.freezeId)) continue;
    const sample = freezeFrameTime(freeze);
    // A moved Freeze keeps its own authored layout. Only the original frame interval can
    // put a source position between the sampled image and the insertion point.
    if (freeze.sourceStart - sample > (freeze.frameDuration ?? 0) + 1e-7) continue;
    const followingIndex = firstIndex(sourcePositions, (entry) => entry.sourceTime <= sample);
    const following = sourcePositions[followingIndex];
    if (!following || following.sourceTime >= freeze.sourceStart) continue;
    const sampleIndex = firstIndex(physicalPositions, (entry) => entry.sourceTime <= sample);
    const sampled = physicalPositions[sampleIndex - 1]?.position;
    const start = freeze.resultStart;
    const end = freeze.resultEnd;
    if (!sampled) {
      holds.push({ start, end, positions: [] });
      continue;
    }
    const phase = getProjectedWebcamPhase(sampled);
    const slice = phase?.slices[firstIndex(phase.slices, (item) => item.start < start)];
    const holdPhase = phase && slice?.start === start && slice.end === end && slice.rate === 0;
    const heldPosition: QuickEditWebcamPosition = {
      ...sampled,
      time: start,
      transition: holdPhase ? sampled.transition : { type: 'none', duration: 0 },
    };
    if (holdPhase) setProjectedWebcamPhase(heldPosition, { ...phase, slices: [slice] });
    holds.push({ start, end, positions: [heldPosition] });
  }
  return holds;
}

/** Retained camera settings use result time without rewriting the authored camera. */
export function projectAnchoredReviewWebcam(
  webcam: QuickEditWebcam,
  segments: readonly ReviewTimeSegment[]
): QuickEditWebcam {
  const projection = webcamProjectionIndex(segments);
  const positions = new Map<number, QuickEditWebcamPosition>();
  const physicalPositions: {
    sourceTime: number;
    sourcePoint: boolean;
    position: QuickEditWebcamPosition;
  }[] = [];
  let previous: QuickEditWebcamPosition | undefined;
  const ordered = webcam.positions
    .flatMap((position, index) => {
      const { pointAnchor } = position;
      const location = pointAnchor
        ? projectPoint(pointAnchor, projection)
        : { time: position.time, sourceTime: position.time };
      const hold = pointAnchor && 'freezeId' in pointAnchor ? pointAnchor : undefined;
      return location ? [{ position, index, ...location, hold }] : [];
    })
    .sort(
      (a, b) =>
        a.time - b.time ||
        a.sourceTime - b.sourceTime ||
        Number(!a.hold) - Number(!b.hold) ||
        (a.hold && b.hold
          ? a.hold.freezeId.localeCompare(b.hold.freezeId) || a.hold.offset - b.hold.offset
          : 0)
    );
  for (const { position, index, time, sourceTime } of ordered) {
    const { pointAnchor, transitionAnchor, transitionPhaseDuration, ...placement } = position;
    const projected = { ...placement, time };
    if (pointAnchor) {
      setProjectedWebcamPhase(projected, {
        previous,
        duration:
          transitionPhaseDuration ??
          quickEditWebcamTransitionDuration(position, webcam.positions[index + 1]),
        slices: transitionAnchor ? projectWebcamSlices(transitionAnchor, segments, projection) : [],
      });
    }
    positions.set(time, projected);
    if (pointAnchor)
      physicalPositions.push({
        sourceTime,
        sourcePoint: !('freezeId' in pointAnchor),
        position: projected,
      });
    previous = position;
  }
  const usedIds = new Set(webcam.hiddenRanges.map((range) => range.id));
  let sliceId = 0;
  const nextId = () => {
    let id = `camera-projection:${sliceId++}`;
    while (usedIds.has(id)) id = `camera-projection:${sliceId++}`;
    return id;
  };
  const hiddenRanges = webcam.hiddenRanges.flatMap(({ id, start, end, visualAnchor }) => {
    if (!visualAnchor) return [{ id, start, end }];
    const ranges: Array<{ id: string; start: number; end: number }> = [];
    for (const slice of projectWebcamSlices(visualAnchor, segments, projection)) {
      const previous = ranges.at(-1);
      if (previous && slice.start <= previous.end + 1e-9) {
        previous.end = Math.max(previous.end, slice.end);
      } else {
        ranges.push({ id: previous ? nextId() : id, start: slice.start, end: slice.end });
      }
    }
    return ranges;
  });
  const projected = {
    ...webcam,
    positions: [...positions.values()].sort((a, b) => a.time - b.time),
    hiddenRanges: getOrderedCameraHiddenRanges(hiddenRanges),
  };
  setProjectedWebcamHolds(
    projected,
    projectSampledWebcamHolds(webcam, physicalPositions, projection.freezes.values())
  );
  return projected;
}
