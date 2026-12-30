import { z } from 'zod';
import { graphicLayerStyleSchema } from './layer-style';
import { parseGraphicGroups } from './graphic-groups';
import { parseShapeParent } from '../../project/motion/shape-parent';
import { MAX_RECTANGLE_KEYS, rectangleKeyCount } from '../../project/motion/rectangle';
import type { RampFormat } from '../speed-ramp-storage';
import { parseReviewShape } from './shape';
import { isCanonicalReviewVisualAnchor, parseReviewVisualAnchor } from '../visual-anchor';
import { reviewSegmentResultTime, type ReviewTimeSegment } from '../time-segment';
import {
  readVerifiedRuntimeAnimationSource,
  readVerifiedRuntimeAnimationSourceProof,
  verifyRuntimeAnimationSource,
} from '../../../../contracts/effect-runtime/animation';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  parseAnimationTemplateSource,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';
import { isPlainRecord, isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { EFFECT_BUNDLE_LIMITS } from '../../project/effect-bundle/limits';
import {
  MAX_TOTAL_TEXT_ANCHOR_SPANS,
  REVIEW_ANNOTATION_PHASE_TEMPO_MAX,
  REVIEW_ANNOTATION_PHASE_TEMPO_MIN,
  textLoopFields,
  textTransitionFields,
  type TextMotionFields,
  type TextMotionValues,
} from './types';
import {
  isLegacyBundledPhaseTemplateId,
  recordVerifiedAnnotationSourceDigest,
  resolveReviewAnnotationEffectPhases,
} from './timing';
import { parseReviewTextAppearance, textFontSize } from './text-appearance';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationPhaseTempo,
  ReviewShapeClip,
  ReviewAnnotationTextClip,
  ReviewTextLoop,
  ReviewTextTransition,
  ReviewAnnotationEffectAsset,
  ReviewAnnotationEffects,
  ReviewAnnotationEffectSnapshot,
} from './types';

export const annotationLimits = {
  position: [-16, 16],
  extent: [0.000001, 16],
  rotation: [-Math.PI * 2, Math.PI * 2],
  fontSize: [textFontSize.min, textFontSize.max],
} as const;
const MAX_INSTANCES = 512;
const MAX_RETAINED_BYTES = 512 * 1024 * 1024;
const MAX_TIME = 86_400;
const MAX_CONCURRENT_TEXT_WORK = 8192;
const TEXT_CLIP_PAINT_COST = 64;
export { MAX_TOTAL_TEXT_ANCHOR_SPANS };
const identity = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 256 &&
  value.trim() === value &&
  !['__proto__', 'constructor', 'prototype'].includes(value);
const finite = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const digest = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

const axis = z.number().min(annotationLimits.position[0]).max(annotationLimits.position[1]);
const extent = z.number().min(annotationLimits.extent[0]).max(annotationLimits.extent[1]);
export const annotationTransformSchema = z.object({
  x: axis,
  y: axis,
  width: extent,
  height: extent,
  rotation: z.number().min(annotationLimits.rotation[0]).max(annotationLimits.rotation[1]),
} satisfies Record<keyof ReviewAnnotationEffect['transform'], z.ZodNumber>);

function parseTransform(raw: unknown): ReviewAnnotationEffect['transform'] | null {
  const parsed = annotationTransformSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parseControls(raw: unknown): ReviewAnnotationEffect['controls'] | null {
  const values = raw;
  if (!isRecord(values) || Object.keys(values).length > 256) return null;
  const controls: Record<string, string | number> = {};
  let characters = 0;
  for (const [key, value] of Object.entries(values)) {
    if (
      !identity(key) ||
      (typeof value !== 'string' && typeof value !== 'number') ||
      (typeof value === 'number' && !Number.isFinite(value))
    )
      return null;
    if (typeof value === 'string') {
      characters += value.length;
      if (
        value.length > EFFECT_BUNDLE_LIMITS.maxJsonStringCharacters ||
        characters > EFFECT_BUNDLE_LIMITS.maxJsonBytes
      )
        return null;
    }
    controls[key] = value;
  }
  return controls;
}

function parseAnchors(raw: unknown): ReviewAnnotationEffect['anchors'] | null {
  if (raw === undefined) return undefined;
  if (!isRecord(raw) || Object.keys(raw).length > 256) return null;
  const anchors: NonNullable<ReviewAnnotationEffect['anchors']> = {};
  for (const [key, point] of Object.entries(raw)) {
    if (
      !identity(key) ||
      !isRecord(point) ||
      !finite(point['x'], -16, 16) ||
      !finite(point['y'], -16, 16)
    )
      return null;
    anchors[key] = { x: point['x'], y: point['y'] };
  }
  return anchors;
}

export function parsePhaseTempo(raw: unknown): ReviewAnnotationPhaseTempo | undefined | null {
  if (raw === undefined) return undefined;
  if (!isPlainRecord(raw)) return null;
  const tempo: ReviewAnnotationPhaseTempo = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== 'enter' && key !== 'hold' && key !== 'exit') return null;
    if (value === undefined) continue;
    if (!finite(value, REVIEW_ANNOTATION_PHASE_TEMPO_MIN, REVIEW_ANNOTATION_PHASE_TEMPO_MAX))
      return null;
    if (value !== 1) tempo[key] = value;
  }
  return Object.keys(tempo).length > 0 ? tempo : undefined;
}

function parseAnnotationLayer(raw: Record<string, unknown>) {
  const id = raw['id'];
  const graphicTrack = raw['graphicTrack'];
  if (!identity(id)) return null;
  if (graphicTrack !== undefined && graphicTrack !== null && !identity(graphicTrack)) return null;
  // Text and effects can use another layer as a mask. Only shapes support geometry combinations.
  const style = graphicLayerStyleSchema.safeParse(raw['layerStyle']);
  if (!style.success || style.data?.mask?.sourceId === id || style.data?.combine) return null;
  return {
    ...(style.data ? { layerStyle: style.data } : {}),
    id,
    ...(graphicTrack !== undefined ? { graphicTrack } : {}),
  };
}

/** Validate one authored instance, including its aggregate control limits and layer links. */
export function parseReviewAnnotationEffect(
  raw: unknown,
  format?: RampFormat
): ReviewAnnotationEffect | null {
  if (!isRecord(raw)) return null;
  const layer = parseAnnotationLayer(raw);
  if (
    !layer ||
    !identity(raw['snapshotId']) ||
    typeof raw['enabled'] !== 'boolean' ||
    (raw['timeDomain'] !== undefined && raw['timeDomain'] !== 'result') ||
    !finite(raw['start'], 0, MAX_TIME) ||
    !finite(raw['end'], 0, MAX_TIME) ||
    raw['end'] <= raw['start'] ||
    (raw['attachment'] !== 'content' && raw['attachment'] !== 'viewport') ||
    !finite(raw['order'], 0, Number.MAX_SAFE_INTEGER) ||
    !Number.isSafeInteger(raw['order'])
  )
    return null;
  const binding = raw['binding'];
  if (binding !== undefined && binding !== 'recording' && binding !== 'timeline') return null;
  if (
    binding === 'timeline' &&
    (raw['visualAnchor'] !== undefined || raw['timeDomain'] !== 'result')
  )
    return null;
  const visualAnchor = parseReviewVisualAnchor(raw['visualAnchor'], raw['end'] - raw['start'], {
    format,
  });
  if (visualAnchor === null) return null;
  const transform = parseTransform(raw['transform']);
  const controls = parseControls(raw['controls']);
  const anchors = parseAnchors(raw['anchors']);
  const phaseTempo = parsePhaseTempo(raw['phaseTempo']);
  if (!transform || !controls || anchors === null || phaseTempo === null) return null;
  return {
    ...layer,
    snapshotId: raw['snapshotId'],
    ...(binding ? { binding } : {}),
    enabled: raw['enabled'],
    ...(raw['timeDomain'] === 'result' ? { timeDomain: 'result' as const } : {}),
    start: raw['start'],
    end: raw['end'],
    ...(visualAnchor ? { visualAnchor } : {}),
    attachment: raw['attachment'],
    transform,
    controls,
    ...(anchors ? { anchors } : {}),
    ...(phaseTempo ? { phaseTempo } : {}),
    order: raw['order'],
  };
}

function motionSchema<Fields extends TextMotionFields>(fields: Fields) {
  const validators = Object.entries(fields).map(([name, field]): [string, z.ZodType] => [
    name,
    'values' in field ? z.enum(field.values) : z.number().min(field.min).max(field.max),
  ]);
  // Only the trusted declarations are mapped here. All incoming values pass through the schema.
  const shape = Object.fromEntries(validators) as {
    [Key in keyof Fields]: z.ZodType<TextMotionValues<Fields>[Key]>;
  };
  return z.object(shape);
}

export const textLoopSchema = motionSchema(textLoopFields);
export const textTransitionSchema = motionSchema(textTransitionFields);

/** Reads one complete authored entrance or exit. Project parsing retains its legacy key policy. */
export function parseTextTransition(raw: unknown): ReviewTextTransition | null {
  const parsed = textTransitionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseTextLoop(raw: unknown): ReviewTextLoop | null {
  const parsed = textLoopSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseTextClip(raw: unknown, format?: RampFormat): ReviewAnnotationTextClip | null {
  if (!isRecord(raw)) return null;
  const layer = parseAnnotationLayer(raw);
  if (
    !layer ||
    typeof raw['enabled'] !== 'boolean' ||
    typeof raw['text'] !== 'string' ||
    raw['text'].length > 4096 ||
    (raw['phaseIn'] !== undefined && !finite(raw['phaseIn'], 0, MAX_TIME)) ||
    (raw['phaseOut'] !== undefined && !finite(raw['phaseOut'], 0, MAX_TIME)) ||
    (raw['motionRotation'] !== undefined &&
      !finite(raw['motionRotation'], ...annotationLimits.rotation)) ||
    !finite(raw['start'], 0, MAX_TIME) ||
    !finite(raw['end'], 0, MAX_TIME) ||
    raw['end'] <= raw['start'] ||
    !Number.isSafeInteger(raw['order']) ||
    !finite(raw['order'], 0, Number.MAX_SAFE_INTEGER) ||
    !finite(raw['fontSize'], ...annotationLimits.fontSize) ||
    typeof raw['color'] !== 'string' ||
    !/^#[a-f0-9]{6}$/iu.test(raw['color'])
  )
    return null;
  const parent = raw['parent'] === undefined ? undefined : parseShapeParent(raw['parent']);
  const clipped = raw['clipToBox'];
  if (
    parent === null ||
    (clipped !== undefined && (clipped !== true || parent)) ||
    ((parent || clipped) && raw['attachment'] === 'content')
  )
    return null;
  const attachment = raw['attachment'];
  if (attachment !== undefined && attachment !== 'content' && attachment !== 'viewport')
    return null;
  const binding = raw['binding'];
  if (binding !== undefined && binding !== 'recording' && binding !== 'timeline') return null;
  if (binding === 'timeline' && raw['visualAnchor'] !== undefined) return null;
  const visualAnchor = parseReviewVisualAnchor(raw['visualAnchor'], raw['end'] - raw['start'], {
    format,
  });
  if (visualAnchor === null) return null;
  if (visualAnchor && !isCanonicalReviewVisualAnchor(visualAnchor)) return null;
  const transform = parseTransform(raw['transform']);
  const entrance = parseTextTransition(raw['entrance']);
  const exit = parseTextTransition(raw['exit']);
  const loop = parseTextLoop(raw['loop']);
  const appearance =
    raw['appearance'] === undefined ? undefined : parseReviewTextAppearance(raw['appearance']);
  if (!transform || !entrance || !exit || !loop || appearance === null) return null;
  return {
    ...layer,
    enabled: raw['enabled'],
    text: raw['text'],
    ...(raw['phaseIn'] !== undefined ? { phaseIn: raw['phaseIn'] } : {}),
    ...(raw['phaseOut'] !== undefined ? { phaseOut: raw['phaseOut'] } : {}),
    ...(raw['motionRotation'] !== undefined ? { motionRotation: raw['motionRotation'] } : {}),
    start: raw['start'],
    end: raw['end'],
    ...(binding ? { binding } : {}),
    ...(visualAnchor ? { visualAnchor } : {}),
    ...(attachment ? { attachment } : {}),
    ...(parent ? { parent } : clipped ? { clipToBox: true as const } : {}),
    transform,
    color: raw['color'],
    fontSize: raw['fontSize'],
    ...(appearance ? { appearance } : {}),
    order: raw['order'],
    entrance,
    loop,
    exit,
  };
}

function sortedWorkEvents(intervals: readonly { start: number; end: number; work: number }[]) {
  return intervals
    .flatMap(({ start, end, work }) => [
      { time: start, work },
      { time: end, work: -work },
    ])
    .sort((a, b) => a.time - b.time || a.work - b.work);
}

function workFitsIntervals(intervals: readonly { start: number; end: number; work: number }[]) {
  const events = sortedWorkEvents(intervals);
  let work = 0;
  for (const event of events) {
    work += event.work;
    if (work > MAX_CONCURRENT_TEXT_WORK) return false;
  }
  return true;
}

interface SweepHeapEntry {
  key: number;
  clipIndex: number;
}

function heapPush(heap: SweepHeapEntry[], entry: SweepHeapEntry) {
  let index = heap.length;
  heap.push(entry);
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (heap[parent]!.key <= entry.key) break;
    heap[index] = heap[parent]!;
    index = parent;
  }
  heap[index] = entry;
}

function heapPop(heap: SweepHeapEntry[]): SweepHeapEntry {
  const top = heap[0]!;
  const last = heap.pop()!;
  if (heap.length > 0) {
    let index = 0;
    const half = heap.length >> 1;
    while (index < half) {
      let child = (index << 1) + 1;
      const right = child + 1;
      if (right < heap.length && heap[right]!.key < heap[child]!.key) child = right;
      if (last.key <= heap[child]!.key) break;
      heap[index] = heap[child]!;
      index = child;
    }
    heap[index] = last;
  }
  return top;
}

interface SortedSpanTrack {
  work: number;
  spans: readonly { start: number; end: number }[];
}

interface UnanchoredSweepCursor {
  events: readonly { time: number; work: number }[];
  index: number;
  work: number;
}

function advanceUnanchoredBefore(cursor: UnanchoredSweepCursor, limitTime: number): boolean {
  const { events } = cursor;
  while (cursor.index < events.length && events[cursor.index]!.time < limitTime) {
    const t = events[cursor.index]!.time;
    while (cursor.index < events.length && events[cursor.index]!.time === t) {
      cursor.work += events[cursor.index]!.work;
      cursor.index += 1;
    }
    if (cursor.work > MAX_CONCURRENT_TEXT_WORK) return false;
  }
  return true;
}

function advanceUnanchoredAt(cursor: UnanchoredSweepCursor, time: number): void {
  const { events } = cursor;
  while (cursor.index < events.length && events[cursor.index]!.time === time) {
    cursor.work += events[cursor.index]!.work;
    cursor.index += 1;
  }
}

/** Sweeps one monotonic segment against active/pending span heaps and unanchored events in O(C) memory. */
function sweepSegmentTrack(args: {
  tracks: readonly SortedSpanTrack[];
  positions: Int32Array;
  pending: SweepHeapEntry[];
  active: SweepHeapEntry[];
  trackWork: number;
  unanchored: UnanchoredSweepCursor;
  origin: number;
  limit: number;
  segment: ReviewTimeSegment;
}): { ok: boolean; trackWork: number } {
  const { tracks, positions, pending, active, unanchored, origin, limit, segment } = args;
  const { resultStart, resultEnd } = segment;
  let { trackWork } = args;
  const toResult = (pos: number) =>
    segment.kind === 'freeze' ? resultStart + pos : reviewSegmentResultTime(segment, pos);
  const advanceClip = (clipIndex: number) => {
    const nextPos = positions[clipIndex]! + 1;
    positions[clipIndex] = nextPos;
    const spans = tracks[clipIndex]!.spans;
    if (nextPos < spans.length) heapPush(pending, { key: spans[nextPos]!.start, clipIndex });
  };

  let deferred: SweepHeapEntry[] | undefined;
  const deferOrAdvance = (clipIndex: number) => {
    const span = tracks[clipIndex]!.spans[positions[clipIndex]!]!;
    if (span.end <= limit) {
      advanceClip(clipIndex);
    } else {
      deferred ??= [];
      deferred.push({ key: span.start, clipIndex });
    }
  };

  while (
    active.length > 0 &&
    (active[0]!.key <= origin || toResult(Math.min(limit, active[0]!.key)) <= resultStart)
  ) {
    const { clipIndex } = heapPop(active);
    trackWork -= tracks[clipIndex]!.work;
    deferOrAdvance(clipIndex);
  }
  while (pending.length > 0 && pending[0]!.key <= origin) {
    const { clipIndex } = heapPop(pending);
    const span = tracks[clipIndex]!.spans[positions[clipIndex]!]!;
    if (span.end <= origin) {
      advanceClip(clipIndex);
      continue;
    }
    if (toResult(Math.min(limit, span.end)) <= resultStart) {
      deferOrAdvance(clipIndex);
      continue;
    }
    trackWork += tracks[clipIndex]!.work;
    heapPush(active, { key: span.end, clipIndex });
  }
  if (trackWork + unanchored.work > MAX_CONCURRENT_TEXT_WORK) return { ok: false, trackWork };

  for (;;) {
    const nextUnanchored =
      unanchored.index < unanchored.events.length &&
      unanchored.events[unanchored.index]!.time < resultEnd
        ? unanchored.events[unanchored.index]!.time
        : Infinity;
    let nextEnd = Infinity;
    if (active.length > 0 && active[0]!.key < limit) {
      const mapped = toResult(active[0]!.key);
      if (mapped < resultEnd) nextEnd = mapped;
    }
    let nextStart = Infinity;
    if (pending.length > 0 && pending[0]!.key < limit) {
      const mapped = toResult(pending[0]!.key);
      if (mapped < resultEnd) nextStart = mapped;
    }
    const t = Math.min(nextUnanchored, nextEnd, nextStart);
    if (!Number.isFinite(t)) break;

    // Half-open [start, end): ends at t release budget before starts at t claim it.
    while (
      unanchored.index < unanchored.events.length &&
      unanchored.events[unanchored.index]!.time === t &&
      unanchored.events[unanchored.index]!.work < 0
    ) {
      unanchored.work += unanchored.events[unanchored.index]!.work;
      unanchored.index += 1;
    }
    while (active.length > 0 && active[0]!.key < limit && toResult(active[0]!.key) <= t) {
      const { clipIndex } = heapPop(active);
      trackWork -= tracks[clipIndex]!.work;
      advanceClip(clipIndex);
    }

    while (
      unanchored.index < unanchored.events.length &&
      unanchored.events[unanchored.index]!.time === t &&
      unanchored.events[unanchored.index]!.work > 0
    ) {
      unanchored.work += unanchored.events[unanchored.index]!.work;
      unanchored.index += 1;
    }
    while (pending.length > 0 && pending[0]!.key < limit && toResult(pending[0]!.key) <= t) {
      const { clipIndex } = heapPop(pending);
      const span = tracks[clipIndex]!.spans[positions[clipIndex]!]!;
      const sliceStart = toResult(span.start);
      const sliceEnd = toResult(Math.min(limit, span.end));
      if (sliceEnd <= sliceStart) {
        deferOrAdvance(clipIndex);
        continue;
      }
      trackWork += tracks[clipIndex]!.work;
      heapPush(active, { key: span.end, clipIndex });
    }

    if (trackWork + unanchored.work > MAX_CONCURRENT_TEXT_WORK) return { ok: false, trackWork };
  }
  if (deferred) {
    for (const entry of deferred) heapPush(pending, entry);
  }
  return { ok: true, trackWork };
}

/**
 * Checks active text clips against the shared per-frame paint budget on projected result intervals.
 * Streams segment-by-segment in O((S + N) log C) time and O(C) heap memory without allocating slices.
 */
export function reviewAnnotationTextWorkFitsSegments(
  clips: readonly ReviewAnnotationTextClip[] | undefined,
  segments: readonly ReviewTimeSegment[]
): boolean {
  if (!clips?.length) return true;
  const unanchoredIntervals: { start: number; end: number; work: number }[] = [];
  const sourceTracks: SortedSpanTrack[] = [];
  const freezeAnchored: {
    work: number;
    anchor: NonNullable<ReviewAnnotationTextClip['visualAnchor']>;
  }[] = [];
  let totalAnchorSpans = 0;
  for (const clip of clips) {
    if (clip.visualAnchor) {
      totalAnchorSpans += clip.visualAnchor.length;
      if (totalAnchorSpans > MAX_TOTAL_TEXT_ANCHOR_SPANS) return false;
    }
    if (!clip.enabled || !clip.text.trim()) continue;
    const work = Math.max(TEXT_CLIP_PAINT_COST, clip.text.length);
    if (!clip.visualAnchor) {
      if (clip.end > clip.start)
        unanchoredIntervals.push({ start: clip.start, end: clip.end, work });
      continue;
    }
    if (!isCanonicalReviewVisualAnchor(clip.visualAnchor)) return false;
    let hasSource = false;
    let hasFreeze = false;
    for (const span of clip.visualAnchor) {
      if (span.freezeId === undefined) hasSource = true;
      else hasFreeze = true;
    }
    if (hasSource) {
      const spans = hasFreeze
        ? clip.visualAnchor.filter((span) => span.freezeId === undefined)
        : clip.visualAnchor;
      sourceTracks.push({ work, spans });
    }
    if (hasFreeze) freezeAnchored.push({ work, anchor: clip.visualAnchor });
  }
  if (sourceTracks.length === 0 && freezeAnchored.length === 0) {
    return unanchoredIntervals.length === 0 || workFitsIntervals(unanchoredIntervals);
  }

  let freezeTracksById: Map<string, SortedSpanTrack[]> | undefined;
  if (freezeAnchored.length > 0) {
    let presentFreezeIds: Set<string> | undefined;
    for (const segment of segments) {
      if (segment.kind === 'freeze' && segment.freezeId) {
        if (!presentFreezeIds) presentFreezeIds = new Set();
        presentFreezeIds.add(segment.freezeId);
      }
    }
    if (presentFreezeIds) {
      for (const { work, anchor } of freezeAnchored) {
        const byId = new Map<string, { start: number; end: number }[]>();
        for (const span of anchor) {
          if (!span.freezeId || !presentFreezeIds.has(span.freezeId)) continue;
          let list = byId.get(span.freezeId);
          if (!list) {
            list = [];
            byId.set(span.freezeId, list);
          }
          list.push(span);
        }
        for (const [freezeId, spans] of byId) {
          if (!freezeTracksById) freezeTracksById = new Map();
          let list = freezeTracksById.get(freezeId);
          if (!list) {
            list = [];
            freezeTracksById.set(freezeId, list);
          }
          list.push({ work, spans });
        }
      }
    }
  }

  const uEvents = sortedWorkEvents(unanchoredIntervals);
  const unanchored: UnanchoredSweepCursor = { events: uEvents, index: 0, work: 0 };

  const sourcePositions = new Int32Array(sourceTracks.length);
  const sourcePending: SweepHeapEntry[] = [];
  const sourceActive: SweepHeapEntry[] = [];
  let sourceWork = 0;
  const resetSourceHeaps = () => {
    sourcePositions.fill(0);
    sourcePending.length = 0;
    sourceActive.length = 0;
    sourceWork = 0;
    for (let i = 0; i < sourceTracks.length; i += 1) {
      heapPush(sourcePending, { key: sourceTracks[i]!.spans[0]!.start, clipIndex: i });
    }
  };
  resetSourceHeaps();

  let prevSourceSegmentEnd = -Infinity;
  for (const segment of segments) {
    if (segment.kind === 'cut' || segment.resultEnd <= segment.resultStart) continue;
    if (!advanceUnanchoredBefore(unanchored, segment.resultStart)) return false;
    advanceUnanchoredAt(unanchored, segment.resultStart);

    if (segment.kind === 'freeze') {
      const freezeTracks = segment.freezeId ? freezeTracksById?.get(segment.freezeId) : undefined;
      if (!freezeTracks?.length) {
        if (unanchored.work > MAX_CONCURRENT_TEXT_WORK) return false;
        if (!advanceUnanchoredBefore(unanchored, segment.resultEnd)) return false;
        continue;
      }
      const freezePositions = new Int32Array(freezeTracks.length);
      const freezePending: SweepHeapEntry[] = [];
      const freezeActive: SweepHeapEntry[] = [];
      for (let i = 0; i < freezeTracks.length; i += 1) {
        heapPush(freezePending, { key: freezeTracks[i]!.spans[0]!.start, clipIndex: i });
      }
      const result = sweepSegmentTrack({
        tracks: freezeTracks,
        positions: freezePositions,
        pending: freezePending,
        active: freezeActive,
        trackWork: 0,
        unanchored,
        origin: 0,
        limit: segment.resultEnd - segment.resultStart,
        segment,
      });
      if (!result.ok) return false;
      continue;
    }

    if (sourceTracks.length === 0) {
      if (unanchored.work > MAX_CONCURRENT_TEXT_WORK) return false;
      if (!advanceUnanchoredBefore(unanchored, segment.resultEnd)) return false;
      continue;
    }
    if (segment.sourceStart < prevSourceSegmentEnd) resetSourceHeaps();
    prevSourceSegmentEnd = segment.sourceEnd;

    const result = sweepSegmentTrack({
      tracks: sourceTracks,
      positions: sourcePositions,
      pending: sourcePending,
      active: sourceActive,
      trackWork: sourceWork,
      unanchored,
      origin: segment.sourceStart,
      limit: segment.sourceEnd,
      segment,
    });
    if (!result.ok) return false;
    sourceWork = result.trackWork;
  }

  return advanceUnanchoredBefore(unanchored, Infinity);
}

export function textWorkFitsUnanchored(
  clips: readonly Pick<
    ReviewAnnotationTextClip,
    'start' | 'end' | 'enabled' | 'text' | 'visualAnchor'
  >[]
) {
  const intervals: { start: number; end: number; work: number }[] = [];
  for (const clip of clips) {
    if (clip.visualAnchor || !clip.enabled || !clip.text.trim()) continue;
    intervals.push({
      start: clip.start,
      end: clip.end,
      work: Math.max(TEXT_CLIP_PAINT_COST, clip.text.length),
    });
  }
  return intervals.length === 0 || workFitsIntervals(intervals);
}

/** Canonical JSON instances; disabled and wholly cut annotations remain authored content. */
export function parseReviewAnnotationEffects(
  raw: unknown,
  segments?: readonly ReviewTimeSegment[],
  format?: RampFormat
): ReviewAnnotationEffects | null {
  if (
    !isRecord(raw) ||
    typeof raw['enabled'] !== 'boolean' ||
    !Array.isArray(raw['instances']) ||
    raw['instances'].length > MAX_INSTANCES ||
    (raw['textClips'] !== undefined &&
      (!Array.isArray(raw['textClips']) ||
        raw['instances'].length + raw['textClips'].length > MAX_INSTANCES))
  )
    return null;
  const shapes = raw['shapeClips'] ?? [];
  if (
    raw['shapeClips'] === null ||
    !Array.isArray(shapes) ||
    raw['instances'].length +
      (Array.isArray(raw['textClips']) ? raw['textClips'].length : 0) +
      shapes.length >
      MAX_INSTANCES
  )
    return null;
  const instances: ReviewAnnotationEffect[] = [];
  const ids = new Set<string>();
  const orders = new Set<number>();
  for (const value of raw['instances']) {
    const instance = parseReviewAnnotationEffect(value, format);
    if (!instance || ids.has(instance.id) || orders.has(instance.order)) return null;
    ids.add(instance.id);
    orders.add(instance.order);
    instances.push(instance);
  }
  const textClips: ReviewAnnotationTextClip[] = [];
  let totalTextAnchorSpans = 0;
  if (Array.isArray(raw['textClips'])) {
    for (const value of raw['textClips']) {
      const clip = parseTextClip(value, format);
      if (!clip || ids.has(clip.id) || orders.has(clip.order)) return null;
      if (clip.visualAnchor) {
        totalTextAnchorSpans += clip.visualAnchor.length;
        if (totalTextAnchorSpans > MAX_TOTAL_TEXT_ANCHOR_SPANS) return null;
      }
      ids.add(clip.id);
      orders.add(clip.order);
      textClips.push(clip);
    }
  }
  const shapeClips: ReviewShapeClip[] = [];
  let remainingKeys = MAX_RECTANGLE_KEYS;
  for (const rawShape of shapes) {
    const shape = parseReviewShape(rawShape, format);
    if (!shape || ids.has(shape.id) || orders.has(shape.order)) return null;
    remainingKeys -= rectangleKeyCount(shape);
    totalTextAnchorSpans += shape.visualAnchor?.length ?? 0;
    if (remainingKeys < 0 || totalTextAnchorSpans > MAX_TOTAL_TEXT_ANCHOR_SPANS) return null;
    ids.add(shape.id);
    orders.add(shape.order);
    shapeClips.push(shape);
  }
  const regions = new Set(shapeClips.filter((shape) => shape.privacy).map((shape) => shape.id));
  if (regions.size) {
    for (const clip of [...instances, ...textClips, ...shapeClips]) {
      const link = clip.layerStyle?.combine ?? clip.layerStyle?.mask;
      if (link && regions.has(link.sourceId)) return null;
      if ('parent' in clip && clip.parent && regions.has(clip.parent.id)) return null;
    }
  }
  if (textClips.some((c) => c.parent)) {
    const parents = new Set(shapeClips.map((shape) => shape.id));
    if (textClips.some((c) => c.parent && !parents.has(c.parent.id))) return null;
  }
  if (
    segments
      ? !reviewAnnotationTextWorkFitsSegments(textClips, segments)
      : !textWorkFitsUnanchored(textClips)
  )
    return null;
  const canvas = raw['canvasGraphics'];
  let canvasGraphics;
  if (canvas !== undefined) {
    if (!isRecord(canvas)) return null;
    const { enabled, visible, locked } = canvas;
    if (typeof enabled !== 'boolean' || typeof visible !== 'boolean' || typeof locked !== 'boolean')
      return null;
    canvasGraphics = { enabled, visible, locked };
  }
  const lane: ReviewAnnotationEffects = {
    ...(canvasGraphics ? { canvasGraphics } : {}),
    enabled: raw['enabled'],
    instances: instances.sort((a, b) => a.order - b.order),
    ...(shapeClips.length ? { shapeClips: shapeClips.sort((a, b) => a.order - b.order) } : {}),
    ...(textClips.length ? { textClips: textClips.sort((a, b) => a.order - b.order) } : {}),
  };
  const groups = parseGraphicGroups(raw['graphicGroups'], lane);
  if (groups === null) return null;
  if (groups) lane.graphicGroups = groups;
  return lane;
}

/** Each animation snapshot owns its complete checked local package. */
export function readReviewAnnotationEffectDocument(
  source: string,
  digest?: string
): AnimationTemplate | null {
  const verified = digest ? readVerifiedRuntimeAnimationSource(source, digest) : null;
  if (verified && digest) {
    recordVerifiedAnnotationSourceDigest(verified, digest);
    return verified;
  }
  const result = parseAnimationTemplateSource(source);
  if (!result.ok) return null;
  if (result.template.phases === undefined && isLegacyBundledPhaseTemplateId(result.template.id)) {
    const actualDigest = bytesToHex(sha256(new TextEncoder().encode(source)));
    recordVerifiedAnnotationSourceDigest(result.template, actualDigest);
  }
  return result.template;
}

function parseSnapshot(raw: unknown): ReviewAnnotationEffectSnapshot | null {
  if (
    !isRecord(raw) ||
    raw['schemaVersion'] !== 'sniptale.animation.v1' ||
    raw['kind'] !== 'standalone' ||
    !digest(raw['sha256']) ||
    raw['id'] !== `effect:${raw['sha256']}` ||
    !identity(raw['documentId']) ||
    typeof raw['source'] !== 'string' ||
    raw['source'].length > EFFECT_BUNDLE_LIMITS.maxJsonBytes ||
    !finite(raw['retainedByteLength'], 1, MAX_RETAINED_BYTES) ||
    !Number.isSafeInteger(raw['retainedByteLength']) ||
    !Array.isArray(raw['assets']) ||
    raw['assets'].length !== 0
  )
    return null;
  const verified = readVerifiedRuntimeAnimationSourceProof(raw['source'], raw['sha256']);
  const sourceBytes = verified
    ? verified.byteLength
    : new TextEncoder().encode(raw['source']).byteLength;
  if (sourceBytes !== raw['retainedByteLength']) return null;
  const document = verified ? verified.document : readReviewAnnotationEffectDocument(raw['source']);
  if (!document || document.id !== raw['documentId']) return null;
  return {
    id: raw['id'],
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: raw['documentId'],
    sha256: raw['sha256'],
    source: raw['source'],
    retainedByteLength: raw['retainedByteLength'],
    assets: [],
  };
}

/** Structural registry admission only; byte digests/signatures are verified outside IndexedDB transactions. */
export function parseReviewAnnotationEffectSnapshots(
  raw: unknown
): ReviewAnnotationEffectSnapshot[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_INSTANCES) return null;
  const snapshots: ReviewAnnotationEffectSnapshot[] = [];
  const ids = new Set<string>();
  let retained = 0;
  for (const value of raw) {
    const snapshot = parseSnapshot(value);
    if (!snapshot || ids.has(snapshot.id)) return null;
    retained += snapshot.retainedByteLength;
    if (retained > MAX_RETAINED_BYTES) return null;
    ids.add(snapshot.id);
    snapshots.push(snapshot);
  }
  return snapshots.sort((a, b) => a.id.localeCompare(b.id));
}

/** Merges immutable identities without allowing even a resource binding to rewrite a retained source. */
export function mergeReviewAnnotationEffectSnapshots(
  current: readonly ReviewAnnotationEffectSnapshot[],
  additional: readonly ReviewAnnotationEffectSnapshot[]
): ReviewAnnotationEffectSnapshot[] | null {
  const retained = parseReviewAnnotationEffectSnapshots([...current]);
  const incoming = parseReviewAnnotationEffectSnapshots([...additional]);
  if (!retained || !incoming) return null;
  const merged = new Map(retained.map((snapshot) => [snapshot.id, snapshot]));
  for (const snapshot of incoming) {
    const previous = merged.get(snapshot.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(snapshot)) return null;
    merged.set(snapshot.id, snapshot);
  }
  return parseReviewAnnotationEffectSnapshots([...merged.values()]);
}

/** Compact per-snapshot validation schema derived from an admitted animation template. */
export interface ReviewAnnotationEffectControlDescriptor {
  readonly id: string;
  readonly kind: 'number' | 'string';
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly (string | number)[];
}

export interface ReviewAnnotationEffectPhaseFlags {
  readonly enter: boolean;
  readonly hold: boolean;
  readonly exit: boolean;
}

export interface ReviewAnnotationEffectSchemaDescriptor {
  readonly snapshotId: string;
  readonly handleIds: readonly string[];
  readonly controls: readonly ReviewAnnotationEffectControlDescriptor[];
  readonly phases: ReviewAnnotationEffectPhaseFlags | null;
}

function buildReviewAnnotationEffectSchemaDescriptor(
  snapshotId: string,
  document: AnimationTemplate,
  sourceDigest?: string
): ReviewAnnotationEffectSchemaDescriptor {
  const handles = document.objectLayout?.handles ?? [];
  const handleIds = handles.map((handle) => handle.id);
  const bound = new Set(handles.flatMap((handle) => [handle.xControl, handle.yControl]));
  const controls: ReviewAnnotationEffectControlDescriptor[] = [];
  for (const control of document.controls) {
    if (bound.has(control.id)) continue;
    const isNumber = control.kind === 'number';
    controls.push({
      id: control.id,
      kind: isNumber ? 'number' : 'string',
      ...(isNumber && control.min !== undefined ? { min: control.min } : {}),
      ...(isNumber && control.max !== undefined ? { max: control.max } : {}),
      ...(control.options ? { options: control.options.map((option) => option.value) } : {}),
    });
  }
  const resolved = resolveReviewAnnotationEffectPhases(document, sourceDigest);
  const phases: ReviewAnnotationEffectPhaseFlags | null = resolved
    ? {
        enter: resolved.enterEnd > document.animation.ip,
        hold: resolved.exitStart > resolved.enterEnd,
        exit: document.animation.op > resolved.exitStart,
      }
    : null;
  return { snapshotId, handleIds, controls, phases };
}

/** Derives the compact validation schema directly from an admitted effect snapshot. */
export function deriveReviewAnnotationEffectSchemaDescriptor(
  snapshot: ReviewAnnotationEffectSnapshot
): ReviewAnnotationEffectSchemaDescriptor | null {
  const document = readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256);
  if (!document) return null;
  return buildReviewAnnotationEffectSchemaDescriptor(snapshot.id, document);
}

function parseControlDescriptor(raw: unknown): ReviewAnnotationEffectControlDescriptor | null {
  if (!isPlainRecord(raw) || !identity(raw['id'])) return null;
  const kind = raw['kind'];
  if (kind !== 'number' && kind !== 'string') return null;
  for (const key of Object.keys(raw)) {
    if (key !== 'id' && key !== 'kind' && key !== 'min' && key !== 'max' && key !== 'options')
      return null;
  }
  let min: number | undefined;
  let max: number | undefined;
  if (kind === 'string') {
    if ('min' in raw || 'max' in raw) return null;
  } else {
    const rawMin = raw['min'];
    const rawMax = raw['max'];
    if (rawMin !== undefined) {
      if (typeof rawMin !== 'number' || !Number.isFinite(rawMin)) return null;
      min = rawMin;
    }
    if (rawMax !== undefined) {
      if (typeof rawMax !== 'number' || !Number.isFinite(rawMax)) return null;
      max = rawMax;
    }
    if (min !== undefined && max !== undefined && min > max) return null;
  }
  let options: (string | number)[] | undefined;
  if ('options' in raw) {
    const rawOptions = raw['options'];
    if (!Array.isArray(rawOptions) || rawOptions.length > 256) return null;
    options = [];
    for (const value of rawOptions) {
      if (kind === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      } else if (typeof value !== 'string') {
        return null;
      }
      options.push(value);
    }
  }
  return {
    id: raw['id'],
    kind,
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(options !== undefined ? { options } : {}),
  };
}

/** Strict structural parser for Format 6 per-head effect schema descriptors. */
export function parseReviewAnnotationEffectSchemaDescriptors(
  raw: unknown
): ReviewAnnotationEffectSchemaDescriptor[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_INSTANCES) return null;
  const descriptors: ReviewAnnotationEffectSchemaDescriptor[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!isPlainRecord(item) || Object.keys(item).length !== 4) return null;
    const snapshotId = item['snapshotId'];
    if (
      typeof snapshotId !== 'string' ||
      !/^effect:[a-f0-9]{64}$/u.test(snapshotId) ||
      seenIds.has(snapshotId)
    )
      return null;
    const rawHandleIds = item['handleIds'];
    if (!Array.isArray(rawHandleIds) || rawHandleIds.length > 256) return null;
    const handleIds: string[] = [];
    const seenHandles = new Set<string>();
    for (const handleId of rawHandleIds) {
      if (!identity(handleId) || seenHandles.has(handleId)) return null;
      seenHandles.add(handleId);
      handleIds.push(handleId);
    }
    const rawControls = item['controls'];
    if (!Array.isArray(rawControls) || rawControls.length > 256) return null;
    const controls: ReviewAnnotationEffectControlDescriptor[] = [];
    const seenControls = new Set<string>();
    for (const rawControl of rawControls) {
      const control = parseControlDescriptor(rawControl);
      if (!control || seenControls.has(control.id)) return null;
      seenControls.add(control.id);
      controls.push(control);
    }
    const rawPhases = item['phases'];
    let phases: ReviewAnnotationEffectPhaseFlags | null;
    if (rawPhases === null) {
      phases = null;
    } else if (
      isPlainRecord(rawPhases) &&
      Object.keys(rawPhases).length === 3 &&
      typeof rawPhases['enter'] === 'boolean' &&
      typeof rawPhases['hold'] === 'boolean' &&
      typeof rawPhases['exit'] === 'boolean'
    ) {
      phases = {
        enter: rawPhases['enter'],
        hold: rawPhases['hold'],
        exit: rawPhases['exit'],
      };
    } else {
      return null;
    }
    seenIds.add(snapshotId);
    descriptors.push({ snapshotId, handleIds, controls, phases });
  }
  for (let index = 1; index < descriptors.length; index++) {
    if (descriptors[index - 1]!.snapshotId.localeCompare(descriptors[index]!.snapshotId) >= 0)
      return null;
  }
  return descriptors;
}

/** Shared validation semantics for checking an effect instance against a compact schema descriptor. */
export function reviewAnnotationEffectMatchesSchemaDescriptor(
  instance: ReviewAnnotationEffect,
  descriptor: ReviewAnnotationEffectSchemaDescriptor
): boolean {
  if (instance.snapshotId !== descriptor.snapshotId) return false;
  const anchorIds = Object.keys(instance.anchors ?? {});
  if (
    anchorIds.length !== descriptor.handleIds.length ||
    descriptor.handleIds.some((handleId) => !instance.anchors?.[handleId])
  )
    return false;
  const controls = new Map(descriptor.controls.map((control) => [control.id, control]));
  for (const [key, value] of Object.entries(instance.controls)) {
    const control = controls.get(key);
    if (!control) return false;
    if (control.kind === 'number') {
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        (control.min !== undefined && value < control.min) ||
        (control.max !== undefined && value > control.max)
      )
        return false;
    } else if (typeof value !== 'string') return false;
    if (control.options && !control.options.includes(value)) return false;
  }
  if (instance.phaseTempo !== undefined) {
    if (parsePhaseTempo(instance.phaseTempo) === null) return false;
    if (!descriptor.phases) return false;
    if (instance.phaseTempo.enter !== undefined && !descriptor.phases.enter) return false;
    if (instance.phaseTempo.hold !== undefined && !descriptor.phases.hold) return false;
    if (instance.phaseTempo.exit !== undefined && !descriptor.phases.exit) return false;
  }
  return true;
}

/** Checks every retained instance against its own immutable source, including handle and option bindings. */
export function reviewAnnotationEffectMatchesDocument(
  instance: ReviewAnnotationEffect,
  document: AnimationTemplate,
  sourceDigest?: string
): boolean {
  return reviewAnnotationEffectMatchesSchemaDescriptor(
    instance,
    buildReviewAnnotationEffectSchemaDescriptor(instance.snapshotId, document, sourceDigest)
  );
}

/** Content-free read failure; retained source and authored history are never repaired or dropped. */
export class ReviewAnnotationEffectUnavailableError extends Error {
  constructor(
    public readonly code:
      | 'invalid'
      | 'source-integrity'
      | 'resource-unavailable'
      | 'resource-integrity'
  ) {
    super(`Annotation effect is unavailable: ${code}.`);
    this.name = 'ReviewAnnotationEffectUnavailableError';
  }
}

/** Verifies immutable bytes outside storage transactions through an injected existing asset reader. */
export async function verifyReviewAnnotationEffectSnapshot(
  raw: unknown,
  _readAsset: (reference: string, signal: AbortSignal) => Promise<Blob | undefined>,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const snapshot = parseReviewAnnotationEffectSnapshots([raw])?.[0];
  if (!snapshot) throw new ReviewAnnotationEffectUnavailableError('invalid');
  const verified = readVerifiedRuntimeAnimationSource(snapshot.source, snapshot.sha256);
  if (!verified) {
    const sourceHash = bytesToHex(sha256(new TextEncoder().encode(snapshot.source)));
    signal.throwIfAborted();
    if (sourceHash !== snapshot.sha256)
      throw new ReviewAnnotationEffectUnavailableError('source-integrity');
  }
  const document = await verifyRuntimeAnimationSource(snapshot.source, snapshot.sha256, signal);
  signal.throwIfAborted();
  // Structural parsing already succeeded above; failed full admission means resource integrity failed.
  if (!document) throw new ReviewAnnotationEffectUnavailableError('resource-integrity');
  recordVerifiedAnnotationSourceDigest(document, snapshot.sha256);
  const assets: (ReviewAnnotationEffectAsset & { blob: Blob })[] = [];
  signal.throwIfAborted();
  return {
    snapshot,
    document,
    mode: 'object' as const,
    assets,
  };
}
