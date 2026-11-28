import {
  encodeRecordingKeyboardRhythm,
  iterateRecordingKeyboardRhythm,
} from '../project/keyboard-rhythm';
import {
  decodeRecordingEventCadence,
  encodeRecordingEventCadence,
} from '../project/recording-events/records';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ReviewTelemetryMarker } from './telemetry-types';
import type { ReviewTimeSegment } from './time-segment';
import {
  anchorReviewVisualBounded,
  isCanonicalReviewVisualAnchor,
  MAX_COMPOSED_VISUAL_ANCHOR_RATE,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  MIN_COMPOSED_VISUAL_ANCHOR_RATE,
  parseReviewVisualAnchor,
  projectReviewVisualAnchor,
  reviewVisualAnchorDuration,
  type ReviewVisualPlacement,
} from './visual-anchor';

import type {
  ReviewInteractionFamily,
  ReviewAuthoredPress,
  ReviewInteractionTimeline,
} from './interaction-types';

/** Aggregate physical-span budget across all presses and overrides in one timeline. */
export const MAX_TOTAL_INTERACTION_ANCHOR_SPANS = 16_384;
/** Pre-allocation work guard for cut-time anchoring across items and kept segments. */
export const MAX_INTERACTION_ANCHOR_WORK_STEPS = 65_536;
/** Pre-allocation cap on total projected result slices across active anchored interactions. */
export const MAX_PROJECTED_INTERACTION_SLICES = 16_384;
/** Pre-allocation cap on segment-walk steps across active anchored interactions. */
export const MAX_INTERACTION_PROJECTION_WORK_STEPS = 65_536;

const markerVisualAnchors = new WeakMap<
  ReviewTelemetryMarker,
  NonNullable<ReviewVisualPlacement['visualAnchor']>
>();

/** Associates an immutable visual anchor with a projected telemetry marker without widening its wire contract. */
export function attachReviewMarkerVisualAnchor<T extends ReviewTelemetryMarker>(
  marker: T,
  visualAnchor: ReviewVisualPlacement['visualAnchor']
): T {
  if (visualAnchor?.length) markerVisualAnchors.set(marker, visualAnchor);
  return marker;
}

/** Reads the visual anchor attached to a projected telemetry marker, if any. */
export function reviewMarkerVisualAnchor(
  marker: ReviewTelemetryMarker
): NonNullable<ReviewVisualPlacement['visualAnchor']> | undefined {
  return markerVisualAnchors.get(marker);
}

/** True when any press or override carries a v45+ visual anchor. */
export function hasReviewInteractionVisualAnchors(
  timeline: ReviewInteractionTimeline | undefined
): boolean {
  if (!timeline) return false;
  return (
    timeline.presses.some((press) => press.visualAnchor !== undefined) ||
    timeline.overrides.some(
      (override) =>
        override.visualAnchor !== undefined || override.source?.visualAnchor !== undefined
    )
  );
}

const validTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86400;
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256;

/** Authored presentation is independent of immutable capture facts. */
export function parseReviewInteractionTimeline(
  raw: unknown,
  options?: {
    allowVisualAnchors?: boolean;
    minAnchorRate?: number;
    maxAnchorRate?: number;
    allowFreezeRefs?: boolean;
  }
): ReviewInteractionTimeline | undefined | null {
  const allowVisualAnchors = options?.allowVisualAnchors === true;
  const anchorOptions =
    options?.minAnchorRate !== undefined ||
    options?.maxAnchorRate !== undefined ||
    options?.allowFreezeRefs !== undefined
      ? {
          ...(options.minAnchorRate !== undefined ? { minRate: options.minAnchorRate } : {}),
          ...(options.maxAnchorRate !== undefined ? { maxRate: options.maxAnchorRate } : {}),
          ...(options.allowFreezeRefs !== undefined
            ? { allowFreezeRefs: options.allowFreezeRefs }
            : {}),
        }
      : undefined;
  if (raw === undefined) return undefined;
  if (
    !isRecord(raw) ||
    !Array.isArray(raw['presses']) ||
    !Array.isArray(raw['overrides']) ||
    raw['presses'].length > 10000 ||
    raw['overrides'].length > 10000
  )
    return null;
  const presses: ReviewAuthoredPress[] = [],
    overrides: ReviewInteractionTimeline['overrides'] = [];
  const ids = new Set<string>();
  let totalAnchorSpans = 0;
  for (const p of raw['presses']) {
    if (
      !isRecord(p) ||
      (p['timeDomain'] !== undefined && p['timeDomain'] !== 'result') ||
      !validId(p['id']) ||
      ids.has(p['id']) ||
      (p['family'] !== 'keyboard' && p['family'] !== 'mouse') ||
      !validTime(p['start']) ||
      !validTime(p['end']) ||
      p['end'] <= p['start'] ||
      typeof p['label'] !== 'string' ||
      !p['label'].trim() ||
      p['label'].length > 120 ||
      typeof p['button'] !== 'number' ||
      ![0, 1, 2].includes(p['button']) ||
      typeof p['x'] !== 'number' ||
      !Number.isFinite(p['x']) ||
      p['x'] < 0 ||
      p['x'] > 1 ||
      typeof p['y'] !== 'number' ||
      !Number.isFinite(p['y']) ||
      p['y'] < 0 ||
      p['y'] > 1
    )
      return null;
    if (p['visualAnchor'] !== undefined && (!allowVisualAnchors || p['timeDomain'] !== 'result'))
      return null;
    const visualAnchor = parseReviewVisualAnchor(
      p['visualAnchor'],
      p['end'] - p['start'],
      anchorOptions
    );
    if (visualAnchor === null || (visualAnchor && !isCanonicalReviewVisualAnchor(visualAnchor)))
      return null;
    if (visualAnchor) {
      totalAnchorSpans += visualAnchor.length;
      if (totalAnchorSpans > MAX_TOTAL_INTERACTION_ANCHOR_SPANS) return null;
    }
    const keys = p['keys'];
    if (
      keys !== undefined &&
      (!Array.isArray(keys) ||
        !keys.length ||
        keys.length > 8 ||
        keys.some((k) => typeof k !== 'string' || !k.trim() || k.length > 64))
    )
      return null;
    ids.add(p['id']);
    presses.push({
      ...(p['timeDomain'] === 'result' ? { timeDomain: 'result' as const } : {}),
      ...(visualAnchor ? { visualAnchor } : {}),
      id: p['id'],
      family: p['family'],
      start: p['start'],
      end: p['end'],
      label: p['label'],
      ...(Array.isArray(keys)
        ? { keys: keys.filter((key): key is string => typeof key === 'string') }
        : {}),
      button: p['button'],
      x: p['x'],
      y: p['y'],
    });
  }
  ids.clear();
  for (const p of raw['overrides']) {
    if (
      !isRecord(p) ||
      (p['timeDomain'] !== undefined && p['timeDomain'] !== 'result') ||
      !isRecord(p['ref']) ||
      !validId(p['ref']['id']) ||
      !validTime(p['start']) ||
      !validTime(p['end']) ||
      p['end'] < p['start'] ||
      typeof p['enabled'] !== 'boolean'
    )
      return null;
    if (
      p['visualAnchor'] !== undefined &&
      (!allowVisualAnchors || p['timeDomain'] !== 'result' || p['end'] <= p['start'])
    )
      return null;
    const visualAnchor = parseReviewVisualAnchor(
      p['visualAnchor'],
      p['end'] - p['start'],
      anchorOptions
    );
    if (visualAnchor === null || (visualAnchor && !isCanonicalReviewVisualAnchor(visualAnchor)))
      return null;
    if (visualAnchor) {
      totalAnchorSpans += visualAnchor.length;
      if (totalAnchorSpans > MAX_TOTAL_INTERACTION_ANCHOR_SPANS) return null;
    }
    const kind = p['ref']['kind'];
    if (kind !== 'action' && kind !== 'signal' && kind !== 'cursor') return null;
    const key = JSON.stringify([kind, p['ref']['id']]);
    if (ids.has(key)) return null;
    ids.add(key);
    if (isRecord(p['source']) && p['source']['visualAnchor'] !== undefined) return null;
    const source =
      p['source'] === undefined
        ? undefined
        : parseReviewInteractionTimeline({ presses: [p['source']], overrides: [] })?.presses[0];
    if (p['source'] !== undefined && (!source || kind !== 'action' || source.id !== p['ref']['id']))
      return null;
    const range = p['sourceRange'];
    if (
      range !== undefined &&
      (!isRecord(range) ||
        !validTime(range['start']) ||
        !validTime(range['end']) ||
        range['end'] < range['start'])
    )
      return null;
    overrides.push({
      ...(p['timeDomain'] === 'result' ? { timeDomain: 'result' as const } : {}),
      ...(visualAnchor ? { visualAnchor } : {}),
      ...(isRecord(range) && validTime(range['start']) && validTime(range['end'])
        ? { sourceRange: { start: range['start'], end: range['end'] } }
        : {}),
      ...(source ? { source } : {}),
      ref: { kind, id: p['ref']['id'] },
      start: p['start'],
      end: p['end'],
      enabled: p['enabled'],
    });
  }
  return { presses, overrides };
}

/** Captures bounded visual anchors for unanchored result-clock interactions before a Cut changes result time. */
export function anchorReviewInteractionTimelineBounded(
  timeline: ReviewInteractionTimeline,
  segments: readonly ReviewTimeSegment[],
  sourceDuration: number,
  maxTotalSpans = MAX_TOTAL_INTERACTION_ANCHOR_SPANS,
  maxWorkSteps = MAX_INTERACTION_ANCHOR_WORK_STEPS
): ReviewInteractionTimeline | null {
  let existingSpans = 0;
  let unanchoredResultItems = 0;
  for (const item of [...timeline.presses, ...timeline.overrides]) {
    if (item.visualAnchor) {
      if (
        item.visualAnchor.length > MAX_REVIEW_VISUAL_ANCHOR_SPANS ||
        !isCanonicalReviewVisualAnchor(item.visualAnchor)
      )
        return null;
      existingSpans += item.visualAnchor.length;
      if (existingSpans > maxTotalSpans) return null;
    } else if (item.timeDomain === 'result' && item.end > item.start) {
      unanchoredResultItems += 1;
    }
  }
  if (unanchoredResultItems === 0) return timeline;
  const keptSegments = segments.filter((segment) => segment.kind !== 'cut');
  if (segments.length + unanchoredResultItems * keptSegments.length > maxWorkSteps) return null;
  let remainingSpans = maxTotalSpans - existingSpans;
  const anchorItems = <T extends ReviewVisualPlacement & { timeDomain?: 'result' }>(
    items: readonly T[]
  ): T[] | null => {
    const next: T[] = [];
    for (const item of items) {
      if (item.visualAnchor || item.timeDomain !== 'result' || item.end <= item.start) {
        next.push(item);
        continue;
      }
      const anchored = anchorReviewVisualBounded(
        item,
        keptSegments,
        Math.min(MAX_REVIEW_VISUAL_ANCHOR_SPANS, remainingSpans)
      );
      if (!anchored) return null;
      const generated = anchored.item.visualAnchor;
      if (
        generated &&
        (!parseReviewVisualAnchor(generated, item.end - item.start) ||
          !isCanonicalReviewVisualAnchor(generated) ||
          generated.some((span) => span.freezeId === undefined && span.end > sourceDuration))
      ) {
        return null;
      }
      remainingSpans -= anchored.spanCount;
      next.push(anchored.item);
    }
    return next;
  };
  const presses = anchorItems(timeline.presses);
  if (!presses) return null;
  const overrides = anchorItems(timeline.overrides);
  if (!overrides) return null;
  return { presses, overrides };
}

/**
 * Pre-allocation guard over active anchored interactions.
 * Bounds both total segment-walk work and projected slice allocations without allocating slices.
 */
export function reviewInteractionWorkFitsSegments(
  timeline: ReviewInteractionTimeline | undefined,
  segments: readonly ReviewTimeSegment[],
  limits?: {
    maxProjectedSlices?: number;
    maxWorkSteps?: number;
    budget?: { remainingWorkSteps: number; remainingProjectedSlices: number };
  }
): boolean {
  if (!timeline) return true;
  const budget = limits?.budget;
  const maxProjectedSlices =
    budget?.remainingProjectedSlices ??
    limits?.maxProjectedSlices ??
    MAX_PROJECTED_INTERACTION_SLICES;
  const maxWorkSteps =
    budget?.remainingWorkSteps ?? limits?.maxWorkSteps ?? MAX_INTERACTION_PROJECTION_WORK_STEPS;
  const overriddenActions = new Set<string>();
  let totalAnchorSpans = 0;
  const activeAnchors: NonNullable<ReviewVisualPlacement['visualAnchor']>[] = [];
  for (const override of timeline.overrides) {
    if (override.ref.kind === 'action') overriddenActions.add(override.ref.id);
    if (override.visualAnchor) {
      totalAnchorSpans += override.visualAnchor.length;
      if (totalAnchorSpans > MAX_TOTAL_INTERACTION_ANCHOR_SPANS) return false;
      if (override.enabled) {
        if (!isCanonicalReviewVisualAnchor(override.visualAnchor)) return false;
        activeAnchors.push(override.visualAnchor);
      }
    }
  }
  for (const press of timeline.presses) {
    if (press.visualAnchor) {
      totalAnchorSpans += press.visualAnchor.length;
      if (totalAnchorSpans > MAX_TOTAL_INTERACTION_ANCHOR_SPANS) return false;
      if (!overriddenActions.has(press.id)) {
        if (!isCanonicalReviewVisualAnchor(press.visualAnchor)) return false;
        activeAnchors.push(press.visualAnchor);
      }
    }
  }
  if (activeAnchors.length === 0) return true;
  if (activeAnchors.length * segments.length > maxWorkSteps) return false;
  const keptSource: { start: number; end: number }[] = [];
  let freezes: Map<string, number> | undefined;
  let monotonic = true;
  let lastSourceEnd = -Infinity;
  for (const segment of segments) {
    if (segment.kind === 'cut') continue;
    if (segment.kind === 'freeze') {
      if (segment.freezeId) {
        if (!freezes) freezes = new Map();
        freezes.set(segment.freezeId, segment.resultEnd - segment.resultStart);
      }
      continue;
    }
    if (segment.sourceStart < lastSourceEnd) monotonic = false;
    lastSourceEnd = segment.sourceEnd;
    keptSource.push({ start: segment.sourceStart, end: segment.sourceEnd });
  }
  let projectedSlices = 0;
  let workSteps = 0;
  if (monotonic) {
    let extraSpans = 0;
    for (const anchor of activeAnchors) {
      extraSpans += Math.max(0, anchor.length - 1);
    }
    workSteps = activeAnchors.length * segments.length + extraSpans;
    if (workSteps > maxWorkSteps) return false;
    for (const anchor of activeAnchors) {
      for (const span of anchor) {
        if (span.freezeId !== undefined) {
          const freezeDuration = freezes?.get(span.freezeId);
          if (freezeDuration !== undefined && Math.min(freezeDuration, span.end) > span.start) {
            projectedSlices += 1;
            if (projectedSlices > maxProjectedSlices) return false;
          }
          continue;
        }
        if (keptSource.length === 0) continue;
        let lo = 0;
        let hi = keptSource.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (keptSource[mid]!.end <= span.start) lo = mid + 1;
          else hi = mid;
        }
        const first = lo;
        hi = keptSource.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (keptSource[mid]!.start < span.end) lo = mid + 1;
          else hi = mid;
        }
        projectedSlices += lo - first;
        if (projectedSlices > maxProjectedSlices) return false;
      }
    }
  } else {
    for (const anchor of activeAnchors) {
      let hasFreezeSpan = false;
      for (const span of anchor) {
        if (span.freezeId !== undefined) {
          hasFreezeSpan = true;
          workSteps += 1;
          if (workSteps > maxWorkSteps) return false;
          const freezeDuration = freezes?.get(span.freezeId);
          if (freezeDuration !== undefined && Math.min(freezeDuration, span.end) > span.start) {
            projectedSlices += 1;
            if (projectedSlices > maxProjectedSlices) return false;
          }
        }
      }
      if (keptSource.length === 0) continue;
      const sourceSpans = hasFreezeSpan
        ? anchor.filter((span) => span.freezeId === undefined)
        : anchor;
      if (sourceSpans.length === 0) continue;
      for (const segment of keptSource) {
        workSteps += 1;
        let lo = 0;
        let hi = sourceSpans.length;
        while (lo < hi) {
          workSteps += 1;
          if (workSteps > maxWorkSteps) return false;
          const mid = (lo + hi) >>> 1;
          if (sourceSpans[mid]!.end <= segment.start) lo = mid + 1;
          else hi = mid;
        }
        if (workSteps > maxWorkSteps) return false;
        for (let i = lo; i < sourceSpans.length; i += 1) {
          const span = sourceSpans[i]!;
          if (span.start >= segment.end) break;
          workSteps += 1;
          projectedSlices += 1;
          if (workSteps > maxWorkSteps || projectedSlices > maxProjectedSlices) return false;
        }
      }
    }
  }
  if (budget) {
    budget.remainingWorkSteps -= workSteps;
    budget.remainingProjectedSlices -= projectedSlices;
  }
  return true;
}

type ProjectedPlacement =
  | { kind: 'empty' }
  | { kind: 'unmapped' }
  | { kind: 'source'; start: number; end: number }
  | { kind: 'result'; start: number; end: number }
  | {
      kind: 'anchored-result';
      start: number;
      end: number;
      visualAnchor: NonNullable<ReviewVisualPlacement['visualAnchor']>;
    };

function projectAnchoredPlacement(
  anchor: NonNullable<ReviewVisualPlacement['visualAnchor']>,
  authoredDuration: number,
  segments: readonly ReviewTimeSegment[],
  isAuthoredPress: boolean
): ProjectedPlacement {
  const slices = projectReviewVisualAnchor(anchor, segments);
  if (!slices.length) return { kind: 'empty' };
  const first = anchor[0]!;
  const last = anchor.at(-1)!;
  if (anchor.every((span) => span.freezeId === undefined)) {
    let contiguousSource = first.offset <= 1e-7;
    for (let i = 1; i < anchor.length && contiguousSource; i += 1) {
      const prev = anchor[i - 1]!;
      const cur = anchor[i]!;
      if (Math.abs(cur.start - prev.end) > 1e-7) contiguousSource = false;
      if (Math.abs(cur.offset - (prev.offset + (prev.end - prev.start) / prev.rate)) > 1e-7)
        contiguousSource = false;
      if (!isAuthoredPress && Math.abs(cur.rate - first.rate) > 1e-7) contiguousSource = false;
    }
    if (
      contiguousSource &&
      (isAuthoredPress || Math.abs(reviewVisualAnchorDuration(anchor) - authoredDuration) <= 1e-6)
    ) {
      return { kind: 'source', start: first.start, end: last.end };
    }
  }
  let contiguousResult = slices[0]!.offset <= 1e-7;
  for (let i = 1; i < slices.length && contiguousResult; i += 1) {
    const prev = slices[i - 1]!;
    const cur = slices[i]!;
    if (Math.abs(cur.start - prev.end) > 1e-7) contiguousResult = false;
    if (Math.abs(cur.offset - (prev.offset + (prev.end - prev.start) * prev.rate)) > 1e-7)
      contiguousResult = false;
  }
  const lastSlice = slices.at(-1)!;
  const retainedDuration = lastSlice.offset + (lastSlice.end - lastSlice.start) * lastSlice.rate;
  const preservesObservedPhase =
    isAuthoredPress ||
    (Math.abs(retainedDuration - authoredDuration) <= 1e-6 &&
      slices.every((slice) => Math.abs(slice.rate - slices[0]!.rate) <= 1e-7));
  if (contiguousResult && preservesObservedPhase) {
    return { kind: 'result', start: slices[0]!.start, end: lastSlice.end };
  }
  if (slices.length > MAX_REVIEW_VISUAL_ANCHOR_SPANS) return { kind: 'unmapped' };
  const start = slices[0]!.start;
  const end = start + authoredDuration;
  if (!validTime(start) || !validTime(end) || end <= start) return { kind: 'unmapped' };
  const projectedAnchor: NonNullable<ReviewVisualPlacement['visualAnchor']> = [];
  for (const slice of slices) {
    if (!(slice.rate > 0) || !Number.isFinite(slice.rate)) return { kind: 'unmapped' };
    const spanRate = 1 / slice.rate;
    const prev = projectedAnchor.at(-1);
    if (
      prev &&
      Math.abs(slice.start - prev.end) <= 1e-7 &&
      Math.abs(slice.offset - (prev.offset + (prev.end - prev.start) / prev.rate)) <= 1e-7 &&
      Math.abs(spanRate - prev.rate) <= 1e-7
    ) {
      prev.end = slice.end;
      continue;
    }
    projectedAnchor.push({
      start: slice.start,
      end: slice.end,
      offset: slice.offset,
      rate: spanRate,
    });
  }
  const validated = parseReviewVisualAnchor(projectedAnchor, end - start, {
    minRate: MIN_COMPOSED_VISUAL_ANCHOR_RATE,
    maxRate: MAX_COMPOSED_VISUAL_ANCHOR_RATE,
    allowFreezeRefs: false,
  });
  if (!validated || !isCanonicalReviewVisualAnchor(validated)) return { kind: 'unmapped' };
  return { kind: 'anchored-result', start, end, visualAnchor: validated };
}

/** Projects anchored interactions onto lossless source/result clocks (v54/v56) or Montage v57 result anchors. */
export function projectReviewInteractionTimeline(
  timeline: ReviewInteractionTimeline,
  segments: readonly ReviewTimeSegment[]
): ReviewInteractionTimeline | null {
  if (!reviewInteractionWorkFitsSegments(timeline, segments)) return null;
  const actionOverrides = new Map<string, ReviewInteractionTimeline['overrides'][number]>();
  for (const override of timeline.overrides) {
    if (override.ref.kind === 'action') actionOverrides.set(override.ref.id, override);
  }
  const foldedActionIds = new Set<string>();
  const presses: ReviewAuthoredPress[] = [];
  let totalProjectedSpans = 0;
  const admitProjectedAnchor = (
    projected: Extract<ProjectedPlacement, { kind: 'anchored-result' }>
  ): boolean => {
    totalProjectedSpans += projected.visualAnchor.length;
    return totalProjectedSpans <= MAX_TOTAL_INTERACTION_ANCHOR_SPANS;
  };
  for (const press of timeline.presses) {
    const override = actionOverrides.get(press.id);
    if (override) {
      if (!override.enabled) {
        if (press.visualAnchor || override.visualAnchor) {
          foldedActionIds.add(press.id);
          continue;
        }
        presses.push(press);
        continue;
      }
      if (override.visualAnchor) {
        foldedActionIds.add(press.id);
        const projected = projectAnchoredPlacement(
          override.visualAnchor,
          override.end - override.start,
          segments,
          true
        );
        if (projected.kind === 'unmapped') return null;
        if (projected.kind === 'empty') continue;
        if (projected.kind === 'anchored-result' && !admitProjectedAnchor(projected)) return null;
        const { visualAnchor: _anchor, timeDomain: _domain, ...rest } = press;
        presses.push({
          ...rest,
          ...(projected.kind === 'result' || projected.kind === 'anchored-result'
            ? { timeDomain: 'result' as const }
            : {}),
          ...(projected.kind === 'anchored-result' ? { visualAnchor: projected.visualAnchor } : {}),
          start: projected.start,
          end: projected.end,
        });
        continue;
      }
      if (press.visualAnchor) {
        foldedActionIds.add(press.id);
        const { visualAnchor: _anchor, timeDomain: _domain, ...rest } = press;
        presses.push({
          ...rest,
          ...(override.timeDomain === 'result' ? { timeDomain: 'result' as const } : {}),
          start: override.start,
          end: override.end,
        });
        continue;
      }
      presses.push(press);
      continue;
    }
    if (!press.visualAnchor) {
      presses.push(press);
      continue;
    }
    const projected = projectAnchoredPlacement(
      press.visualAnchor,
      press.end - press.start,
      segments,
      true
    );
    if (projected.kind === 'unmapped') return null;
    if (projected.kind === 'empty') continue;
    if (projected.kind === 'anchored-result' && !admitProjectedAnchor(projected)) return null;
    const { visualAnchor: _anchor, timeDomain: _domain, ...rest } = press;
    presses.push({
      ...rest,
      ...(projected.kind === 'result' || projected.kind === 'anchored-result'
        ? { timeDomain: 'result' as const }
        : {}),
      ...(projected.kind === 'anchored-result' ? { visualAnchor: projected.visualAnchor } : {}),
      start: projected.start,
      end: projected.end,
    });
  }
  const overrides: ReviewInteractionTimeline['overrides'] = [];
  for (const override of timeline.overrides) {
    if (override.ref.kind === 'action' && foldedActionIds.has(override.ref.id)) continue;
    if (!override.visualAnchor) {
      overrides.push(override);
      continue;
    }
    const { visualAnchor, timeDomain: _domain, ...rest } = override;
    if (!override.enabled) {
      overrides.push({
        ...rest,
        ...(override.timeDomain === 'result' ? { timeDomain: 'result' as const } : {}),
      });
      continue;
    }
    const projected = projectAnchoredPlacement(
      visualAnchor,
      override.end - override.start,
      segments,
      Boolean(override.source)
    );
    if (projected.kind === 'unmapped') return null;
    if (projected.kind === 'empty') {
      overrides.push({
        ...rest,
        ...(override.timeDomain === 'result' ? { timeDomain: 'result' as const } : {}),
        enabled: false,
      });
      continue;
    }
    if (projected.kind === 'anchored-result' && !admitProjectedAnchor(projected)) return null;
    overrides.push({
      ...rest,
      ...(projected.kind === 'result' || projected.kind === 'anchored-result'
        ? { timeDomain: 'result' as const }
        : {}),
      ...(projected.kind === 'anchored-result' ? { visualAnchor: projected.visualAnchor } : {}),
      start: projected.start,
      end: projected.end,
    });
  }
  return { presses, overrides };
}
export function reviewInteractionFamily(
  marker: ReviewTelemetryMarker
): ReviewInteractionFamily | undefined {
  if (['KEY', 'KEY_HOLD', 'KEY_MODIFIERS', 'typing'].includes(marker.eventType)) return 'keyboard';
  if (
    marker.ref.kind === 'cursor' ||
    marker.eventType.startsWith('cursor-') ||
    ['PAUSE', 'CALLOUT'].includes(marker.eventType)
  )
    return undefined;
  return 'mouse';
}

const interactionRefKey = (ref: { kind: string; id: string }) => JSON.stringify([ref.kind, ref.id]);

/** Every consumer interprets authored timing before applying the shared cut/speed map. */
export function resolveReviewInteractions(
  markers: readonly ReviewTelemetryMarker[],
  timeline: ReviewInteractionTimeline | undefined,
  enabled?: { keyboard?: boolean; mouse?: boolean; actions?: boolean }
): ReviewTelemetryMarker[] {
  const overrides = new Map((timeline?.overrides ?? []).map((p) => [interactionRefKey(p.ref), p]));
  const sourceKeys = new Set(markers.map((m) => interactionRefKey(m.ref)));
  const retained = (timeline?.overrides ?? []).flatMap((o) =>
    o.source && !sourceKeys.has(interactionRefKey(o.ref)) ? [o.source] : []
  );
  const authored: ReviewTelemetryMarker[] = [...(timeline?.presses ?? []), ...retained].map((p) =>
    attachReviewMarkerVisualAnchor(
      {
        ...(p.timeDomain ? { timeDomain: p.timeDomain } : {}),
        ref: { kind: 'action', id: p.id },
        eventType: p.family === 'keyboard' ? 'KEY' : 'CLICK',
        target: p.label,
        start: p.start,
        end: p.end,
        mouseButton: p.button,
        focusPoint: { x: p.x, y: p.y },
        audio: p.family === 'keyboard' ? { family: 'keyboard', keyCount: 1 } : { family: 'mouse' },
      },
      p.visualAnchor
    )
  );
  return [...markers, ...authored]
    .flatMap((marker) => {
      const family = reviewInteractionFamily(marker);
      if (family && (enabled?.[family] ?? enabled?.actions) === false) return [];
      const change = overrides.get(interactionRefKey(marker.ref));
      if (!change) return [marker];
      if (!change.enabled) return [];
      const delta = change.start - marker.start;
      const span = marker.end - marker.start;
      const time = (value: number) =>
        change.start +
        (span > 0
          ? ((value - marker.start) * (change.end - change.start)) / span
          : value - marker.start);
      const keyboardTime = (block: ReturnType<typeof encodeRecordingKeyboardRhythm>) =>
        change.end - change.start === span || span <= 0
          ? { ...block, startTime: block.startTime + delta }
          : encodeRecordingKeyboardRhythm(
              block.id,
              [...iterateRecordingKeyboardRhythm(block)].map((attack) => time(attack.time))
            );
      const cadenceTime = (block: ReturnType<typeof encodeRecordingEventCadence>) =>
        change.end - change.start === span || span <= 0
          ? { ...block, startTimeUs: block.startTimeUs + Math.round(delta * 1000000) }
          : encodeRecordingEventCadence(
              block.id,
              (decodeRecordingEventCadence(block) ?? []).map((value) =>
                Math.round(time(value / 1000000) * 1000000)
              )
            );
      return [
        attachReviewMarkerVisualAnchor(
          {
            ...marker,
            ...(change.timeDomain ? { timeDomain: change.timeDomain } : {}),
            start: change.start,
            end: change.end,
            ...(marker.keyboardAttack
              ? {
                  keyboardAttack: {
                    ...marker.keyboardAttack,
                    time: time(marker.keyboardAttack.time),
                  },
                }
              : {}),
            ...(marker.gesture
              ? {
                  gesture: {
                    ...marker.gesture,
                    downTime: time(marker.gesture.downTime),
                    ...(marker.gesture.upTime !== undefined
                      ? { upTime: time(marker.gesture.upTime) }
                      : {}),
                    ...(marker.gesture.observedEndTime !== undefined
                      ? { observedEndTime: time(marker.gesture.observedEndTime) }
                      : {}),
                    ...(marker.gesture.path
                      ? { path: marker.gesture.path.map((p) => ({ ...p, time: time(p.time) })) }
                      : {}),
                    ...(marker.gesture.gaps
                      ? {
                          gaps: marker.gesture.gaps.map((g) => ({
                            start: time(g.start),
                            end: time(g.end),
                          })),
                        }
                      : {}),
                  },
                }
              : {}),
            ...(marker.keyboardRhythm
              ? {
                  keyboardRhythm: marker.keyboardRhythm.map(keyboardTime),
                }
              : {}),
            ...(marker.keyboardRepeats
              ? {
                  keyboardRepeats: marker.keyboardRepeats.map(keyboardTime),
                }
              : {}),
            ...(marker.recordingCadence
              ? {
                  recordingCadence: {
                    onsets: marker.recordingCadence.onsets.map(cadenceTime),
                    repeats: marker.recordingCadence.repeats.map(cadenceTime),
                  },
                }
              : {}),
          },
          change.visualAnchor
        ),
      ];
    })
    .sort((a, b) => a.start - b.start || a.ref.id.localeCompare(b.ref.id));
}

/** Inverse windows locate original facts without persisting archive samples in the project. */
export function reviewInteractionSourceQueries(
  timeline: ReviewInteractionTimeline | undefined,
  destination: { start: number; end: number }
) {
  return (timeline?.overrides ?? []).flatMap((override) => {
    const source = override.sourceRange ?? override.source;
    if (!override.enabled || !source) return [];
    if (override.visualAnchor?.length) {
      const total = reviewVisualAnchorDuration(override.visualAnchor);
      const original = (phase: number) =>
        source.start + (total > 0 ? (phase * (source.end - source.start)) / total : 0);
      return override.visualAnchor.flatMap((span) => {
        if (span.freezeId !== undefined) {
          const freezeTime = span.sourceTime;
          if (
            freezeTime === undefined ||
            freezeTime < destination.start ||
            freezeTime > destination.end
          )
            return [];
          const startPhase = span.offset;
          const endPhase = span.offset + (span.end - span.start) / span.rate;
          return [
            {
              ref: override.ref,
              range: { start: original(startPhase), end: original(endPhase) },
            },
          ];
        }
        const from = Math.max(span.start, destination.start);
        const to = Math.min(span.end, destination.end);
        if (to < from) return [];
        const startPhase = span.offset + (from - span.start) / span.rate;
        const endPhase = span.offset + (to - span.start) / span.rate;
        return [
          {
            ref: override.ref,
            range: { start: original(startPhase), end: original(endPhase) },
          },
        ];
      });
    }
    if (override.end < destination.start || override.start > destination.end) return [];
    const span = override.end - override.start;
    const original = (value: number) =>
      source.start +
      (span > 0 ? ((value - override.start) * (source.end - source.start)) / span : 0);
    return [
      {
        ref: override.ref,
        range: {
          start: original(Math.max(override.start, destination.start)),
          end: original(Math.min(override.end, destination.end)),
        },
      },
    ];
  });
}
