/** Axis-aligned rectangle in CSS pixels. */
export type Box = { x: number; y: number; width: number; height: number };

/** Translation offset in CSS pixels. */
export type Delta = { x: number; y: number };

/** Alignment or equal-spacing distribution action for a selection of boxes. */
export type LayoutAction =
  | 'left'
  | 'centerX'
  | 'right'
  | 'top'
  | 'centerY'
  | 'bottom'
  | 'spreadX'
  | 'spreadY';

/**
 * Visual guide segment in CSS pixels.
 * `axis: 'x'` is a vertical line at `x = position` from `y = from` to `y = to`;
 * `axis: 'y'` is a horizontal line at `y = position` from `x = from` to `x = to`.
 * When present, `distance` is the measured span in CSS pixels for a label.
 */
export type Guide = {
  axis: 'x' | 'y';
  position: number;
  from: number;
  to: number;
  distance?: number;
};

type Axis = 'x' | 'y';

type AxisLock =
  | { readonly kind: 'align'; readonly anchor: 0 | 1 | 2; readonly target: number }
  | { readonly kind: 'spacing'; readonly position: number };

/** Per-axis hysteresis locks preserved across consecutive snap evaluations. */
export type Locks = {
  readonly x?: AxisLock;
  readonly y?: AxisLock;
};

type SpacingSpan = {
  readonly from: number;
  readonly to: number;
  readonly distance: number;
  readonly first: Box | 'moving';
  readonly second: Box | 'moving';
};

type SnapCandidate =
  | {
      readonly kind: 'align';
      readonly snappedStart: number;
      readonly distance: number;
      readonly lock: Extract<AxisLock, { readonly kind: 'align' }>;
    }
  | {
      readonly kind: 'spacing';
      readonly snappedStart: number;
      readonly distance: number;
      readonly lock: Extract<AxisLock, { readonly kind: 'spacing' }>;
      readonly spans: readonly SpacingSpan[];
    };

const CAPTURE_CSS_PX = 6;
const HOLD_CSS_PX = 10;
const EPSILON = 1e-6;

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function boxStart(box: Box, axis: Axis): number {
  return axis === 'x' ? box.x : box.y;
}

function boxSize(box: Box, axis: Axis): number {
  return axis === 'x' ? box.width : box.height;
}

function boxEnd(box: Box, axis: Axis): number {
  return boxStart(box, axis) + boxSize(box, axis);
}

function boxCenter(box: Box, axis: Axis): number {
  return boxStart(box, axis) + boxSize(box, axis) / 2;
}

function otherAxis(axis: Axis): Axis {
  return axis === 'x' ? 'y' : 'x';
}

function boxAnchors(box: Box, axis: Axis): readonly [number, number, number] {
  const start = boxStart(box, axis);
  const size = boxSize(box, axis);
  return [start, start + size / 2, start + size];
}

function anchorOffset(size: number, anchor: 0 | 1 | 2): number {
  if (anchor === 0) return 0;
  if (anchor === 1) return size / 2;
  return size;
}

function crossOverlap(a: Box, b: Box, axis: Axis): { from: number; to: number } | null {
  const cross = otherAxis(axis);
  const aSize = boxSize(a, cross);
  const bSize = boxSize(b, cross);
  const from = Math.max(boxStart(a, cross), boxStart(b, cross));
  const to = Math.min(boxEnd(a, cross), boxEnd(b, cross));
  if (aSize <= EPSILON || bSize <= EPSILON) {
    return from <= to + EPSILON ? { from, to } : null;
  }
  return to - from > EPSILON ? { from, to } : null;
}

/** Compute the tight axis-aligned bounding box containing all input boxes. */
export function unionBox(boxes: Box[]): Box {
  if (boxes.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    const x1 = Math.min(box.x, box.x + box.width);
    const x2 = Math.max(box.x, box.x + box.width);
    const y1 = Math.min(box.y, box.y + box.height);
    const y2 = Math.max(box.y, box.y + box.height);
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }
  return {
    x: cleanZero(minX),
    y: cleanZero(minY),
    width: cleanZero(maxX - minX),
    height: cleanZero(maxY - minY),
  };
}

function alignDelta(
  source: Box,
  target: Box,
  action: Exclude<LayoutAction, 'spreadX' | 'spreadY'>
): Delta {
  switch (action) {
    case 'left':
      return { x: cleanZero(target.x - source.x), y: 0 };
    case 'centerX':
      return { x: cleanZero(boxCenter(target, 'x') - boxCenter(source, 'x')), y: 0 };
    case 'right':
      return { x: cleanZero(boxEnd(target, 'x') - boxEnd(source, 'x')), y: 0 };
    case 'top':
      return { x: 0, y: cleanZero(target.y - source.y) };
    case 'centerY':
      return { x: 0, y: cleanZero(boxCenter(target, 'y') - boxCenter(source, 'y')) };
    case 'bottom':
      return { x: 0, y: cleanZero(boxEnd(target, 'y') - boxEnd(source, 'y')) };
  }
}

function spreadOffsets(boxes: Box[], axis: Axis): Delta[] {
  const offsets: Delta[] = boxes.map(() => ({ x: 0, y: 0 }));
  if (boxes.length < 3) return offsets;
  const order = boxes
    .map((box, index) => ({ box, index }))
    .sort((a, b) => {
      const centerDiff = boxCenter(a.box, axis) - boxCenter(b.box, axis);
      if (Math.abs(centerDiff) > EPSILON) return centerDiff;
      return a.index - b.index;
    });
  const first = order[0];
  const last = order[order.length - 1];
  if (!first || !last) return offsets;

  let innerSize = 0;
  for (let i = 1; i < order.length - 1; i += 1) {
    const entry = order[i];
    if (entry) innerSize += boxSize(entry.box, axis);
  }
  const available = boxStart(last.box, axis) - boxEnd(first.box, axis);
  const gap = (available - innerSize) / (order.length - 1);

  let cursor = boxEnd(first.box, axis) + gap;
  for (let i = 1; i < order.length - 1; i += 1) {
    const entry = order[i];
    if (!entry) continue;
    const shift = cleanZero(cursor - boxStart(entry.box, axis));
    offsets[entry.index] = axis === 'x' ? { x: shift, y: 0 } : { x: 0, y: shift };
    cursor += boxSize(entry.box, axis) + gap;
  }
  return offsets;
}

/**
 * Compute per-box translation offsets for alignment or equal-gap distribution.
 * Preserves input order. Without `frame`, aligns each box to the selection's union box;
 * with `frame`, translates the selection as a rigid group to align its union box to `frame`.
 * `spreadX` and `spreadY` equalize edge-to-edge gaps for 3+ boxes while keeping extremes fixed.
 */
export function layoutOffsets(boxes: Box[], action: LayoutAction, frame?: Box): Delta[] {
  if (boxes.length === 0) return [];
  if (action === 'spreadX') return spreadOffsets(boxes, 'x');
  if (action === 'spreadY') return spreadOffsets(boxes, 'y');

  const union = unionBox(boxes);
  if (frame !== undefined) {
    const shift = alignDelta(union, frame, action);
    return boxes.map(() => ({ x: shift.x, y: shift.y }));
  }
  return boxes.map((box) => alignDelta(box, union, action));
}

function collectAlignCandidates(
  rawBox: Box,
  others: readonly Box[],
  frame: Box,
  axis: Axis
): Extract<SnapCandidate, { readonly kind: 'align' }>[] {
  const rawStart = boxStart(rawBox, axis);
  const size = boxSize(rawBox, axis);
  const targets: number[] = [...boxAnchors(frame, axis)];
  for (const other of others) {
    targets.push(...boxAnchors(other, axis));
  }
  const candidates: Extract<SnapCandidate, { readonly kind: 'align' }>[] = [];
  const anchors: readonly (0 | 1 | 2)[] = [0, 1, 2];
  for (const target of targets) {
    for (const anchor of anchors) {
      const snappedStart = target - anchorOffset(size, anchor);
      candidates.push({
        kind: 'align',
        snappedStart,
        distance: Math.abs(snappedStart - rawStart),
        lock: { kind: 'align', anchor, target },
      });
    }
  }
  return candidates;
}

function hasInterveningPeer(
  peers: readonly Box[],
  axis: Axis,
  from: number,
  to: number,
  ignoreA: Box,
  ignoreB: Box
): boolean {
  for (const peer of peers) {
    if (peer === ignoreA || peer === ignoreB) continue;
    if (boxEnd(peer, axis) > from + EPSILON && boxStart(peer, axis) < to - EPSILON) {
      return true;
    }
  }
  return false;
}

function collectSpacingCandidates(
  rawBox: Box,
  others: readonly Box[],
  axis: Axis
): Extract<SnapCandidate, { readonly kind: 'spacing' }>[] {
  const peers = others
    .filter((other) => crossOverlap(rawBox, other, axis) !== null)
    .sort((a, b) => {
      const startDiff = boxStart(a, axis) - boxStart(b, axis);
      if (Math.abs(startDiff) > EPSILON) return startDiff;
      return boxEnd(a, axis) - boxEnd(b, axis);
    });
  if (peers.length < 2) return [];

  const rawStart = boxStart(rawBox, axis);
  const size = boxSize(rawBox, axis);
  const candidates: Extract<SnapCandidate, { readonly kind: 'spacing' }>[] = [];

  // Only neighboring occupied intervals can bound an empty gap.
  let edge = peers[0]!;
  for (const second of peers.slice(1)) {
    const first = edge;
    const firstStart = boxStart(first, axis);
    const firstEnd = boxEnd(first, axis);
    const secondStart = boxStart(second, axis);
    const secondEnd = boxEnd(second, axis);
    if (secondEnd > firstEnd) edge = second;
    const gap = secondStart - firstEnd;
    if (gap <= EPSILON) continue;

    // Case 1: moving box sits evenly between first and second.
    if (gap - size > EPSILON) {
      const midGap = (gap - size) / 2;
      const snappedStart = firstEnd + midGap;
      candidates.push({
        kind: 'spacing',
        snappedStart,
        distance: Math.abs(snappedStart - rawStart),
        lock: { kind: 'spacing', position: snappedStart },
        spans: [
          { from: firstEnd, to: snappedStart, distance: midGap, first, second: 'moving' },
          {
            from: snappedStart + size,
            to: secondStart,
            distance: midGap,
            first: 'moving',
            second,
          },
        ],
      });
    }

    // Case 2: moving box extends the pair to the trailing side of second.
    const afterStart = secondEnd + gap;
    if (
      Math.abs(afterStart - rawStart) <= HOLD_CSS_PX &&
      !hasInterveningPeer(peers, axis, secondEnd, afterStart + size, first, second)
    ) {
      candidates.push({
        kind: 'spacing',
        snappedStart: afterStart,
        distance: Math.abs(afterStart - rawStart),
        lock: { kind: 'spacing', position: afterStart },
        spans: [
          { from: firstEnd, to: secondStart, distance: gap, first, second },
          { from: secondEnd, to: afterStart, distance: gap, first: second, second: 'moving' },
        ],
      });
    }

    // Case 3: moving box extends the pair to the leading side of first.
    const beforeStart = firstStart - gap - size;
    if (
      Math.abs(beforeStart - rawStart) <= HOLD_CSS_PX &&
      !hasInterveningPeer(peers, axis, beforeStart, firstStart, first, second)
    ) {
      candidates.push({
        kind: 'spacing',
        snappedStart: beforeStart,
        distance: Math.abs(beforeStart - rawStart),
        lock: { kind: 'spacing', position: beforeStart },
        spans: [
          {
            from: beforeStart + size,
            to: firstStart,
            distance: gap,
            first: 'moving',
            second: first,
          },
          { from: firstEnd, to: secondStart, distance: gap, first, second },
        ],
      });
    }
  }
  return candidates;
}

function matchesLock(candidate: SnapCandidate, previous: AxisLock): boolean {
  if (candidate.kind === 'align' && previous.kind === 'align') {
    return (
      candidate.lock.anchor === previous.anchor &&
      Math.abs(candidate.lock.target - previous.target) <= EPSILON
    );
  }
  if (candidate.kind === 'spacing' && previous.kind === 'spacing') {
    return Math.abs(candidate.lock.position - previous.position) <= EPSILON;
  }
  return false;
}

function resolveAxisSnap(
  rawBox: Box,
  others: readonly Box[],
  frame: Box,
  axis: Axis,
  previous?: AxisLock
): SnapCandidate | undefined {
  const alignCandidates = collectAlignCandidates(rawBox, others, frame, axis);
  const spacingCandidates = collectSpacingCandidates(rawBox, others, axis);
  const allCandidates: SnapCandidate[] = [...alignCandidates, ...spacingCandidates];

  if (previous) {
    let held: SnapCandidate | undefined;
    for (const candidate of allCandidates) {
      if (candidate.distance <= HOLD_CSS_PX + EPSILON && matchesLock(candidate, previous)) {
        if (!held || candidate.distance < held.distance) {
          held = candidate;
        }
      }
    }
    if (held) return held;
  }

  let best: SnapCandidate | undefined;
  for (const candidate of allCandidates) {
    if (candidate.distance > CAPTURE_CSS_PX + EPSILON) continue;
    if (!best) {
      best = candidate;
      continue;
    }
    const preferAlignment =
      Math.abs(candidate.distance - best.distance) <= EPSILON &&
      candidate.kind === 'align' &&
      best.kind === 'spacing';
    if (candidate.distance < best.distance - EPSILON || preferAlignment) best = candidate;
  }
  return best;
}

function hasAnchorAt(box: Box, axis: Axis, target: number): boolean {
  for (const anchor of boxAnchors(box, axis)) {
    if (Math.abs(anchor - target) <= EPSILON) return true;
  }
  return false;
}

function buildAlignGuide(
  finalBox: Box,
  others: readonly Box[],
  frame: Box,
  axis: Axis,
  target: number
): Guide {
  const cross = otherAxis(axis);
  let from = boxStart(finalBox, cross);
  let to = boxEnd(finalBox, cross);

  if (hasAnchorAt(frame, axis, target)) {
    from = Math.min(from, boxStart(frame, cross));
    to = Math.max(to, boxEnd(frame, cross));
  }
  for (const other of others) {
    if (hasAnchorAt(other, axis, target)) {
      from = Math.min(from, boxStart(other, cross));
      to = Math.max(to, boxEnd(other, cross));
    }
  }
  return { axis, position: cleanZero(target), from: cleanZero(from), to: cleanZero(to) };
}

function resolveSpanCrossPosition(
  finalBox: Box,
  first: Box | 'moving',
  second: Box | 'moving',
  axis: Axis
): number {
  const boxA = first === 'moving' ? finalBox : first;
  const boxB = second === 'moving' ? finalBox : second;
  const overlap = crossOverlap(boxA, boxB, axis);
  if (overlap) {
    return (overlap.from + overlap.to) / 2;
  }
  return boxCenter(finalBox, otherAxis(axis));
}

function buildSpacingGuides(finalBox: Box, spans: readonly SpacingSpan[], axis: Axis): Guide[] {
  const cross = otherAxis(axis);
  return spans.map((span) => ({
    axis: cross,
    position: cleanZero(resolveSpanCrossPosition(finalBox, span.first, span.second, axis)),
    from: cleanZero(span.from),
    to: cleanZero(span.to),
    distance: cleanZero(span.distance),
  }));
}

function buildNearestDistanceGuides(
  finalBox: Box,
  others: readonly Box[],
  frame: Box,
  axis: Axis
): Guide[] {
  const cross = otherAxis(axis);
  const fStart = boxStart(finalBox, axis);
  const fEnd = boxEnd(finalBox, axis);
  const guides: Guide[] = [];

  let nearestBefore: { from: number; distance: number; position: number } | undefined;
  let nearestAfter: { to: number; distance: number; position: number } | undefined;

  for (const other of others) {
    const overlap = crossOverlap(finalBox, other, axis);
    if (!overlap) continue;
    const mid = (overlap.from + overlap.to) / 2;
    const otherEnd = boxEnd(other, axis);
    const otherStart = boxStart(other, axis);

    const beforeGap = fStart - otherEnd;
    if (beforeGap > EPSILON && (!nearestBefore || beforeGap < nearestBefore.distance)) {
      nearestBefore = { from: otherEnd, distance: beforeGap, position: mid };
    }
    const afterGap = otherStart - fEnd;
    if (afterGap > EPSILON && (!nearestAfter || afterGap < nearestAfter.distance)) {
      nearestAfter = { to: otherStart, distance: afterGap, position: mid };
    }
  }

  const frameOverlap = crossOverlap(finalBox, frame, axis);
  const frameStart = boxStart(frame, axis);
  const frameEnd = boxEnd(frame, axis);
  const movingCrossCenter = boxCenter(finalBox, cross);

  if (nearestBefore) {
    guides.push({
      axis: cross,
      position: cleanZero(nearestBefore.position),
      from: cleanZero(nearestBefore.from),
      to: cleanZero(fStart),
      distance: cleanZero(nearestBefore.distance),
    });
  } else if (frameOverlap && fStart - frameStart > EPSILON && fStart <= frameEnd + EPSILON) {
    guides.push({
      axis: cross,
      position: cleanZero(movingCrossCenter),
      from: cleanZero(frameStart),
      to: cleanZero(fStart),
      distance: cleanZero(fStart - frameStart),
    });
  }

  if (nearestAfter) {
    guides.push({
      axis: cross,
      position: cleanZero(nearestAfter.position),
      from: cleanZero(fEnd),
      to: cleanZero(nearestAfter.to),
      distance: cleanZero(nearestAfter.distance),
    });
  } else if (frameOverlap && frameEnd - fEnd > EPSILON && fEnd >= frameStart - EPSILON) {
    guides.push({
      axis: cross,
      position: cleanZero(movingCrossCenter),
      from: cleanZero(fEnd),
      to: cleanZero(frameEnd),
      distance: cleanZero(frameEnd - fEnd),
    });
  }

  return guides;
}

/**
 * Resolve magnetic snapping, hysteresis locks, alignment guides, equal-interval guides,
 * and nearest distance guides in CSS pixels for a dragged selection bounding box.
 */
export function snapLayout(
  box: Box,
  delta: Delta,
  others: Box[],
  frame: Box,
  locks: Locks,
  enabled: boolean,
  axis?: 'x' | 'y'
): { delta: Delta; guides: Guide[]; locks: Locks } {
  const rawDelta: Delta = {
    x: cleanZero(axis === 'y' ? 0 : delta.x),
    y: cleanZero(axis === 'x' ? 0 : delta.y),
  };

  let snappedX = box.x + rawDelta.x;
  let snappedY = box.y + rawDelta.y;
  let snapX: SnapCandidate | undefined;
  let snapY: SnapCandidate | undefined;

  if (enabled) {
    if (axis !== 'y') {
      const rawBox: Box = { x: snappedX, y: snappedY, width: box.width, height: box.height };
      snapX = resolveAxisSnap(rawBox, others, frame, 'x', locks.x);
      if (snapX) snappedX = snapX.snappedStart;
    }
    if (axis !== 'x') {
      // Evaluate Y spacing against the resolved X position so newly aligned columns match.
      const xResolvedBox: Box = { x: snappedX, y: snappedY, width: box.width, height: box.height };
      snapY = resolveAxisSnap(xResolvedBox, others, frame, 'y', locks.y);
      if (snapY) snappedY = snapY.snappedStart;
    }
  }

  const finalBox: Box = { x: snappedX, y: snappedY, width: box.width, height: box.height };
  const finalDelta: Delta = {
    x: cleanZero(axis === 'y' ? 0 : snappedX - box.x),
    y: cleanZero(axis === 'x' ? 0 : snappedY - box.y),
  };

  const nextLocks: { x?: AxisLock; y?: AxisLock } = {};
  const guides: Guide[] = [];

  if (snapX) {
    nextLocks.x = snapX.lock;
    if (snapX.kind === 'align') {
      guides.push(buildAlignGuide(finalBox, others, frame, 'x', snapX.lock.target));
    } else {
      guides.push(...buildSpacingGuides(finalBox, snapX.spans, 'x'));
    }
  }
  if (snapY) {
    nextLocks.y = snapY.lock;
    if (snapY.kind === 'align') {
      guides.push(buildAlignGuide(finalBox, others, frame, 'y', snapY.lock.target));
    } else {
      guides.push(...buildSpacingGuides(finalBox, snapY.spans, 'y'));
    }
  }

  if (axis !== 'y' && snapX?.kind !== 'spacing') {
    guides.push(...buildNearestDistanceGuides(finalBox, others, frame, 'x'));
  }
  if (axis !== 'x' && snapY?.kind !== 'spacing') {
    guides.push(...buildNearestDistanceGuides(finalBox, others, frame, 'y'));
  }

  return { delta: finalDelta, guides, locks: nextLocks };
}
