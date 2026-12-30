import { windowChannels } from '@sniptale/runtime-contracts/video/background';
import { hasWindowKeys } from '../../project/scene/window-motion';
import type { SourceImageFilterStack } from '../../../image-filters/contract';
import { reviewSegmentResultTime, type ReviewTimeSegment } from '../time-segment';
import { readSpeedRamps } from '../speed-ramp-storage';
import { parseReviewVisualAnchor, type ReviewVisualPlacement } from '../visual-anchor';
import { parseQuickEditSourceStyleTransition } from './source-style-transitions';
import type {
  QuickEditAdvancedContent,
  QuickEditBackgroundSettings,
  QuickEditSourceAppearance,
  QuickEditSourceStyle,
  QuickEditSourceStyleSlice,
  QuickEditSourceStyleFamily,
  QuickEditSourceStyleInherit,
  QuickEditSourceStyleTransition,
  QuickEditWindowHeader,
} from './types';

// A sequence resolves source styles on each video before compositing the frame.
export function sequenceCanvasContent<T extends QuickEditAdvancedContent>(content: T): T {
  const background = content.background;
  const layout = background.enabled && background.layout;
  const legacyFrame =
    layout &&
    (layout.padding ||
      layout.cornerRadius ||
      layout.shadow ||
      hasWindowKeys(background.motion?.keys));
  if (!content.windowHeader && !content.sourceStyles && !legacyFrame) return content;
  const canvas = { ...content };
  // The composition already owns the video frames. Keep only the paint and its animation.
  if (legacyFrame && background.enabled) {
    const { blur } = background.layout;
    const motion = background.motion;
    const keys = motion?.keys && { ...motion.keys };
    if (keys) for (const channel of windowChannels) delete keys[channel];
    canvas.background = {
      ...background,
      layout: { padding: 0, cornerRadius: 0, ...(blur === undefined ? {} : { blur }) },
      ...(motion && keys ? { motion: { ...motion, keys } } : {}),
    };
  }
  delete canvas.windowHeader;
  delete canvas.sourceStyles;
  return canvas;
}

export type { QuickEditSourceAppearance, QuickEditSourceStyleSlice } from './types';

/**
 * Boundary tolerance matching `visual-anchor.ts` phase validation so adjacent edges
 * derived from display/rate math do not falsely collide.
 */
export const SOURCE_STYLE_EDGE_EPSILON = 1e-7;

/** Collection cap matching persisted zoom/audio lanes and storage validation. */
export const MAX_QUICK_EDIT_SOURCE_STYLES = 512;

/** Timeline coordinate ceiling matching persisted quick-editor validation. */
const MAX_SOURCE_STYLE_TIME = 86_400;

type VisualSpan = NonNullable<ReviewVisualPlacement['visualAnchor']>[number];
type AppearanceSource = QuickEditSourceAppearance;

/** Template shape accepted by `createQuickEditSourceStyle`, including existing styles. */
interface QuickEditSourceStyleAppearanceTemplate {
  readonly inherit?: QuickEditSourceStyleInherit | undefined;
  readonly background?: QuickEditBackgroundSettings | undefined;
  readonly windowHeader?: QuickEditWindowHeader | undefined;
  readonly sourceFilters?: SourceImageFilterStack | undefined;
  readonly enter?: QuickEditSourceStyleTransition | undefined;
  readonly exit?: QuickEditSourceStyleTransition | undefined;
}

interface ProjectedStyleCacheEntry {
  readonly baseSlices: readonly QuickEditSourceStyleSlice[];
  readonly hasInheritingSlices: boolean;
  lastBaseBackground?: QuickEditBackgroundSettings;
  lastBaseWindowHeader?: QuickEditWindowHeader | undefined;
  lastBaseSourceFilters?: SourceImageFilterStack | undefined;
  lastResolvedSlices?: readonly QuickEditSourceStyleSlice[];
}

const DISABLED_BACKGROUND: QuickEditBackgroundSettings = Object.freeze({ enabled: false });
const EMPTY_SLICES: readonly QuickEditSourceStyleSlice[] = Object.freeze([]);

const projectedStyleCollections = new WeakMap<
  readonly QuickEditSourceStyle[],
  WeakMap<readonly ReviewTimeSegment[], ProjectedStyleCacheEntry>
>();

const styleAppearances = new WeakMap<QuickEditSourceStyle, QuickEditSourceAppearance>();
const baseAppearances = new WeakMap<AppearanceSource, QuickEditSourceAppearance>();

interface AxisSpan {
  readonly start: number;
  readonly end: number;
}

interface AxisBuckets {
  source: AxisSpan[];
  freezes: Map<string, AxisSpan[]>;
}

function isValidStyleId(id: string): boolean {
  return typeof id === 'string' && id.length > 0 && id.length <= 256 && id.trim() === id;
}

function isBoundedSourceStyleTime(value: number): boolean {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_SOURCE_STYLE_TIME
  );
}

function compareStyleIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function createAxisBuckets(): AxisBuckets {
  return { source: [], freezes: new Map() };
}

function pushAxisSpan(buckets: AxisBuckets, span: VisualSpan): void {
  if (span.freezeId === undefined) {
    buckets.source.push({ start: span.start, end: span.end });
    return;
  }
  let list = buckets.freezes.get(span.freezeId);
  if (!list) {
    list = [];
    buckets.freezes.set(span.freezeId, list);
  }
  list.push({ start: span.start, end: span.end });
}

function pushMatchingAxisSpan(target: AxisBuckets, reference: AxisBuckets, span: VisualSpan): void {
  if (span.freezeId === undefined) {
    if (reference.source.length) {
      target.source.push({ start: span.start, end: span.end });
    }
    return;
  }
  if (!reference.freezes.has(span.freezeId)) return;
  let list = target.freezes.get(span.freezeId);
  if (!list) {
    list = [];
    target.freezes.set(span.freezeId, list);
  }
  list.push({ start: span.start, end: span.end });
}

/**
 * Exact O(n log n) sweep enforcing both:
 * 1. Pairwise overlap tolerance: `min(a.end, b.end) - max(a.start, b.start) <= eps`.
 * 2. Per-axis multiplicity bound: at most two simultaneous positive spans at any
 *    coordinate (`secondMaxEnd <= span.start`), treating epsilon strictly as roundoff
 *    jitter around one shared boundary between two adjacent authored spans rather than
 *    arbitrary stacked tracks.
 *
 * Tracking both the highest and second-highest ends guarantees tiny intervals (<= eps)
 * can neither hide a longer pairwise overlap nor stack beyond depth 2, keeping projected
 * source slices strictly bounded by `spans + 2 * sourceSegments`.
 */
function hasAnyAxisSpanOverlap(spans: readonly AxisSpan[]): boolean {
  if (spans.length < 2) return false;
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  let maxEnd = -Infinity;
  let secondMaxEnd = -Infinity;
  for (const span of sorted) {
    if (span.end <= span.start) continue;
    if (Math.min(maxEnd, span.end) - span.start > SOURCE_STYLE_EDGE_EPSILON) return true;
    if (secondMaxEnd > span.start) return true;
    if (span.end >= maxEnd) {
      secondMaxEnd = maxEnd;
      maxEnd = span.end;
    } else if (span.end > secondMaxEnd) {
      secondMaxEnd = span.end;
    }
  }
  return false;
}

/**
 * A single-span check rejects pairwise overlaps over epsilon. It sorts only the
 * intersections with the target to detect three spans covering the same time.
 */
function hasSingleSpanAxisConflict(others: readonly AxisSpan[], target: AxisSpan): boolean {
  if (target.end <= target.start) return false;
  let firstClipped: AxisSpan | undefined;
  let clipped: AxisSpan[] | undefined;
  for (const span of others) {
    if (span.end <= span.start) continue;
    const start = Math.max(span.start, target.start);
    const end = Math.min(span.end, target.end);
    const overlap = end - start;
    if (overlap > SOURCE_STYLE_EDGE_EPSILON) return true;
    if (overlap > 0) {
      if (!firstClipped) {
        firstClipped = { start, end };
      } else {
        if (!clipped) clipped = [firstClipped];
        clipped.push({ start, end });
      }
    }
  }
  if (!clipped) return false;
  clipped.sort((a, b) => a.start - b.start || a.end - b.end);
  let maxEnd = clipped[0]!.end;
  for (let i = 1; i < clipped.length; i += 1) {
    const interval = clipped[i]!;
    if (interval.start < maxEnd) return true;
    if (interval.end > maxEnd) maxEnd = interval.end;
  }
  return false;
}

function hasCrossAxisSpanOverlap(
  existing: readonly AxisSpan[],
  candidate: readonly AxisSpan[]
): boolean {
  if (!existing.length || !candidate.length) return false;
  if (candidate.length === 1) {
    return hasSingleSpanAxisConflict(existing, candidate[0]!);
  }
  return hasAnyAxisSpanOverlap([...existing, ...candidate]);
}

function hasAnyBucketOverlap(buckets: AxisBuckets): boolean {
  if (hasAnyAxisSpanOverlap(buckets.source)) return true;
  for (const freezeSpans of buckets.freezes.values()) {
    if (hasAnyAxisSpanOverlap(freezeSpans)) return true;
  }
  return false;
}

function hasCrossBucketOverlap(existing: AxisBuckets, candidate: AxisBuckets): boolean {
  if (hasCrossAxisSpanOverlap(existing.source, candidate.source)) return true;
  for (const [freezeId, candidateSpans] of candidate.freezes) {
    const existingSpans = existing.freezes.get(freezeId);
    if (existingSpans && hasCrossAxisSpanOverlap(existingSpans, candidateSpans)) return true;
  }
  return false;
}

function validateAnchoredPlacement(placement: ReviewVisualPlacement): VisualSpan[] | null {
  if (
    !isBoundedSourceStyleTime(placement.start) ||
    !isBoundedSourceStyleTime(placement.end) ||
    placement.end <= placement.start ||
    placement.visualAnchor === undefined
  ) {
    return null;
  }
  const normalized = parseReviewVisualAnchor(
    placement.visualAnchor,
    placement.end - placement.start,
    { format: readSpeedRamps }
  );
  if (!normalized || hasInternalSourceStyleSpanOverlap(normalized)) return null;
  return normalized;
}

/** Rejects malformed styles whose own authored spans overlap on the same source or freeze axis. */
export function hasInternalSourceStyleSpanOverlap(visualAnchor: readonly VisualSpan[]): boolean {
  if (visualAnchor.length < 2) return false;
  const buckets = createAxisBuckets();
  for (const span of visualAnchor) {
    pushAxisSpan(buckets, span);
  }
  return hasAnyBucketOverlap(buckets);
}

/**
 * Single-pass indexed sweep across an entire style collection, detecting both internal
 * and cross-style overlaps on the source axis and every freeze axis in O(N log N).
 */
export function hasSourceStyleCollectionOverlap(
  styles: readonly Pick<QuickEditSourceStyle, 'visualAnchor'>[]
): boolean {
  if (!styles.length) return false;
  const buckets = createAxisBuckets();
  for (const style of styles) {
    for (const span of style.visualAnchor) {
      pushAxisSpan(buckets, span);
    }
  }
  return hasAnyBucketOverlap(buckets);
}

/** True when two styles share overlapping source frames or offsets inside the same freeze. */
export function quickEditSourceStylesOverlap(
  left: Pick<QuickEditSourceStyle, 'visualAnchor'>,
  right: Pick<QuickEditSourceStyle, 'visualAnchor'>
): boolean {
  if (!left.visualAnchor.length || !right.visualAnchor.length) return false;
  const rightBuckets = createAxisBuckets();
  for (const span of right.visualAnchor) {
    pushAxisSpan(rightBuckets, span);
  }
  const leftBuckets = createAxisBuckets();
  for (const span of left.visualAnchor) {
    pushMatchingAxisSpan(leftBuckets, rightBuckets, span);
  }
  return hasCrossBucketOverlap(leftBuckets, rightBuckets);
}

/** Shared non-overlap admission predicate for interactive edits and candidate checks. */
export function quickEditSourceStyleConflicts(
  styles: readonly QuickEditSourceStyle[],
  candidate: Pick<QuickEditSourceStyle, 'visualAnchor'> & { id?: string }
): boolean {
  if (!candidate.visualAnchor.length) return false;
  if (!styles.length) return hasInternalSourceStyleSpanOverlap(candidate.visualAnchor);
  const candidateBuckets = createAxisBuckets();
  for (const span of candidate.visualAnchor) {
    pushAxisSpan(candidateBuckets, span);
  }
  const existingBuckets = createAxisBuckets();
  for (const style of styles) {
    if (candidate.id !== undefined && style.id === candidate.id) continue;
    for (const span of style.visualAnchor) {
      pushMatchingAxisSpan(existingBuckets, candidateBuckets, span);
    }
  }
  if (hasCrossBucketOverlap(existingBuckets, candidateBuckets)) return true;
  if (existingBuckets.source.length === 0 && hasAnyAxisSpanOverlap(candidateBuckets.source)) {
    return true;
  }
  for (const [freezeId, candidateSpans] of candidateBuckets.freezes) {
    if (!existingBuckets.freezes.has(freezeId) && hasAnyAxisSpanOverlap(candidateSpans)) {
      return true;
    }
  }
  return false;
}

function normalizeSourceStyleInherit(
  value: QuickEditSourceStyleInherit | undefined
): QuickEditSourceStyleInherit | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const inherit: QuickEditSourceStyleInherit = {};
  let hasFlag = false;
  for (const key of Object.keys(value)) {
    const entry =
      key === 'background'
        ? value.background
        : key === 'windowHeader'
          ? value.windowHeader
          : key === 'sourceFilters'
            ? value.sourceFilters
            : null;
    if (entry === null) return null;
    if (entry === undefined) continue;
    if (entry !== true) return null;
    if (key === 'background') inherit.background = true;
    else if (key === 'windowHeader') inherit.windowHeader = true;
    else if (key === 'sourceFilters') inherit.sourceFilters = true;
    hasFlag = true;
  }
  return hasFlag ? inherit : undefined;
}

function hasValidSourceStyleMetadata(style: QuickEditSourceStyle): boolean {
  if (style.inherit !== undefined) {
    if (
      typeof style.inherit !== 'object' ||
      style.inherit === null ||
      Array.isArray(style.inherit)
    ) {
      return false;
    }
    const keys = Object.keys(style.inherit);
    if (keys.length === 0) return false;
    for (const key of keys) {
      if (key === 'background') {
        if (style.inherit.background !== true) return false;
      } else if (key === 'windowHeader') {
        if (style.inherit.windowHeader !== true) return false;
      } else if (key === 'sourceFilters') {
        if (style.inherit.sourceFilters !== true) return false;
      } else {
        return false;
      }
    }
  }
  if (style.inherit?.background) {
    if (style.background !== undefined) return false;
  } else if (style.background === undefined) {
    return false;
  }
  if (style.inherit?.windowHeader && style.windowHeader !== undefined) return false;
  if (style.inherit?.sourceFilters && style.sourceFilters !== undefined) return false;
  if (style.enter !== undefined && !parseQuickEditSourceStyleTransition(style.enter)) return false;
  if (style.exit !== undefined && !parseQuickEditSourceStyleTransition(style.exit)) return false;
  return true;
}

/** True when a source-style interval inherits the given appearance family from track base. */
export function isQuickEditSourceStyleFamilyInherited(
  style: Pick<QuickEditSourceStyle, 'inherit'>,
  family: QuickEditSourceStyleFamily
): boolean {
  return style.inherit?.[family] === true;
}

/** Copies the three appearance families into an independent immutable snapshot. */
export function snapshotQuickEditSourceAppearance(
  source: AppearanceSource
): QuickEditSourceAppearance {
  return {
    background: structuredClone(source.background),
    ...(source.windowHeader ? { windowHeader: structuredClone(source.windowHeader) } : {}),
    ...(source.sourceFilters ? { sourceFilters: structuredClone(source.sourceFilters) } : {}),
  };
}

/**
 * Builds a validated, anchored source style from a visual placement and appearance
 * snapshot, inheritance flags, or an existing style template (preserving authored
 * inheritance and Enter/Exit transitions on move/trim/clone).
 */
export function createQuickEditSourceStyle(args: {
  id: string;
  placement: ReviewVisualPlacement;
  appearance?: AppearanceSource | QuickEditSourceStyleAppearanceTemplate;
  inherit?: QuickEditSourceStyleInherit;
  enter?: QuickEditSourceStyleTransition;
  exit?: QuickEditSourceStyleTransition;
}): QuickEditSourceStyle | null {
  const { id, placement, appearance } = args;
  if (!isValidStyleId(id)) return null;
  const visualAnchor = validateAnchoredPlacement(placement);
  if (!visualAnchor) return null;

  const rawInherit =
    'inherit' in args
      ? args.inherit
      : appearance && 'inherit' in appearance
        ? appearance.inherit
        : undefined;
  const inherit = normalizeSourceStyleInherit(rawInherit);
  if (inherit === null) return null;

  const rawBackground = appearance?.background;
  const rawWindowHeader = appearance?.windowHeader;
  const rawSourceFilters = appearance?.sourceFilters;
  if (inherit?.background) {
    if (rawBackground !== undefined) return null;
  } else if (rawBackground === undefined) {
    return null;
  }
  if (inherit?.windowHeader && rawWindowHeader !== undefined) return null;
  if (inherit?.sourceFilters && rawSourceFilters !== undefined) return null;

  const rawEnter =
    'enter' in args
      ? args.enter
      : appearance && 'enter' in appearance
        ? appearance.enter
        : undefined;
  const rawExit =
    'exit' in args ? args.exit : appearance && 'exit' in appearance ? appearance.exit : undefined;
  const enter = rawEnter === undefined ? undefined : parseQuickEditSourceStyleTransition(rawEnter);
  if (enter === null) return null;
  const exit = rawExit === undefined ? undefined : parseQuickEditSourceStyleTransition(rawExit);
  if (exit === null) return null;

  return {
    id,
    start: placement.start,
    end: placement.end,
    visualAnchor,
    ...(inherit ? { inherit } : {}),
    ...(rawBackground !== undefined ? { background: structuredClone(rawBackground) } : {}),
    ...(rawWindowHeader !== undefined ? { windowHeader: structuredClone(rawWindowHeader) } : {}),
    ...(rawSourceFilters !== undefined ? { sourceFilters: structuredClone(rawSourceFilters) } : {}),
    ...(enter !== undefined ? { enter: structuredClone(enter) } : {}),
    ...(exit !== undefined ? { exit: structuredClone(exit) } : {}),
  };
}

/** Inserts or updates one style when its authored spans are valid and conflict-free. */
export function admitQuickEditSourceStyle(
  styles: readonly QuickEditSourceStyle[] | undefined,
  candidate: QuickEditSourceStyle
): QuickEditSourceStyle[] | null {
  if (
    !isValidStyleId(candidate.id) ||
    !validateAnchoredPlacement(candidate) ||
    !hasValidSourceStyleMetadata(candidate)
  ) {
    return null;
  }
  const existing = styles ?? [];
  let replaceIndex = -1;
  const seenIds = new Set<string>();
  for (let i = 0; i < existing.length; i += 1) {
    const style = existing[i]!;
    if (!isValidStyleId(style.id) || seenIds.has(style.id)) return null;
    seenIds.add(style.id);
    if (style.id === candidate.id) replaceIndex = i;
  }
  if (replaceIndex < 0 && existing.length >= MAX_QUICK_EDIT_SOURCE_STYLES) return null;
  if (replaceIndex >= 0 && existing.length > MAX_QUICK_EDIT_SOURCE_STYLES) return null;
  if (quickEditSourceStyleConflicts(existing, candidate)) return null;
  if (replaceIndex >= 0) {
    return [...existing.slice(0, replaceIndex), candidate, ...existing.slice(replaceIndex + 1)];
  }
  return [...existing, candidate];
}

function getStyleAppearance(style: QuickEditSourceStyle): QuickEditSourceAppearance {
  let appearance = styleAppearances.get(style);
  if (!appearance) {
    appearance = Object.freeze({
      background: style.background ?? DISABLED_BACKGROUND,
      ...(style.windowHeader ? { windowHeader: style.windowHeader } : {}),
      ...(style.sourceFilters ? { sourceFilters: style.sourceFilters } : {}),
    });
    styleAppearances.set(style, appearance);
  }
  return appearance;
}

function getBaseAppearance(base: AppearanceSource): QuickEditSourceAppearance {
  let appearance = baseAppearances.get(base);
  if (!appearance) {
    appearance = Object.freeze({
      background: base.background,
      ...(base.windowHeader ? { windowHeader: base.windowHeader } : {}),
      ...(base.sourceFilters ? { sourceFilters: base.sourceFilters } : {}),
    });
    baseAppearances.set(base, appearance);
  }
  return appearance;
}

/**
 * Resolves the effective frozen appearance of one authored style against live track base.
 * Full overrides reuse cached style appearance; all-inherit reuses cached base appearance.
 */
export function resolveQuickEditSourceStyleAppearance(
  base: AppearanceSource,
  style: QuickEditSourceStyle
): QuickEditSourceAppearance {
  const inherit = style.inherit;
  if (!inherit?.background && !inherit?.windowHeader && !inherit?.sourceFilters) {
    return getStyleAppearance(style);
  }
  if (inherit.background && inherit.windowHeader && inherit.sourceFilters) {
    return getBaseAppearance(base);
  }
  const background = inherit.background
    ? base.background
    : (style.background ?? DISABLED_BACKGROUND);
  const windowHeader = inherit.windowHeader ? base.windowHeader : style.windowHeader;
  const sourceFilters = inherit.sourceFilters ? base.sourceFilters : style.sourceFilters;
  return Object.freeze({
    background,
    ...(windowHeader ? { windowHeader } : {}),
    ...(sourceFilters ? { sourceFilters } : {}),
  });
}

/**
 * True when a style implicitly continues across a freeze: it has no explicit anchor for
 * that freeze and its authored source spans cover both approaching and after `sourceTime`.
 */
export function quickEditSourceStyleInheritsFreeze(
  style: Pick<QuickEditSourceStyle, 'visualAnchor'>,
  freezeId: string,
  sourceTime: number
): boolean {
  let coversBefore = false;
  let coversAfter = false;
  for (const span of style.visualAnchor) {
    if (span.freezeId === freezeId) return false;
    if (span.freezeId !== undefined) continue;
    if (
      span.start < sourceTime - SOURCE_STYLE_EDGE_EPSILON &&
      span.end >= sourceTime - SOURCE_STYLE_EDGE_EPSILON
    ) {
      coversBefore = true;
    }
    if (
      span.start <= sourceTime + SOURCE_STYLE_EDGE_EPSILON &&
      span.end > sourceTime + SOURCE_STYLE_EDGE_EPSILON
    ) {
      coversAfter = true;
    }
  }
  return coversBefore && coversAfter;
}

interface IndexedSourceSpan {
  readonly start: number;
  readonly end: number;
  readonly styleId: string;
  readonly style: QuickEditSourceStyle;
  readonly appearance: QuickEditSourceAppearance;
  readonly rank: number;
}

interface IndexedFreezeSpan {
  readonly start: number;
  readonly end: number;
  readonly styleId: string;
  readonly style: QuickEditSourceStyle;
  readonly appearance: QuickEditSourceAppearance;
}

type IndexedSourceSegment = ReviewTimeSegment;

interface IndexedFreezeSegment {
  readonly freezeId: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly resultStart: number;
  readonly duration: number;
}

class RankMinHeap {
  private readonly items: number[] = [];
  private readonly positions: Int32Array;

  constructor(capacity: number) {
    this.positions = new Int32Array(capacity);
    this.positions.fill(-1);
  }

  get size(): number {
    return this.items.length;
  }

  insert(rank: number): void {
    if (this.positions[rank]! >= 0) return;
    const index = this.items.length;
    this.items.push(rank);
    this.positions[rank] = index;
    this.siftUp(index);
  }

  remove(rank: number): void {
    const index = this.positions[rank]!;
    if (index < 0) return;
    const last = this.items.pop()!;
    this.positions[rank] = -1;
    if (index < this.items.length) {
      this.items[index] = last;
      this.positions[last] = index;
      this.siftUp(index);
      this.siftDown(this.positions[last]!);
    }
  }

  popMin(): number {
    const min = this.items[0]!;
    this.remove(min);
    return min;
  }

  peekMin(): number | undefined {
    return this.items[0];
  }

  private siftUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (this.items[i]! >= this.items[parent]!) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  private siftDown(index: number): void {
    let i = index;
    const length = this.items.length;
    while (true) {
      const left = i * 2 + 1;
      if (left >= length) break;
      const right = left + 1;
      const smallest = right < length && this.items[right]! < this.items[left]! ? right : left;
      if (this.items[i]! <= this.items[smallest]!) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }

  private swap(a: number, b: number): void {
    const rankA = this.items[a]!;
    const rankB = this.items[b]!;
    this.items[a] = rankB;
    this.items[b] = rankA;
    this.positions[rankB] = a;
    this.positions[rankA] = b;
  }
}

function pushMinEndHeap<T>(heap: T[], item: T, getEnd: (entry: T) => number): void {
  let index = heap.length;
  heap.push(item);
  const itemEnd = getEnd(item);
  while (index > 0) {
    const parent = (index - 1) >>> 1;
    if (itemEnd >= getEnd(heap[parent]!)) break;
    heap[index] = heap[parent]!;
    index = parent;
  }
  heap[index] = item;
}

function popMinEndHeap<T>(heap: T[], getEnd: (entry: T) => number): void {
  const last = heap.pop()!;
  if (!heap.length) return;
  const lastEnd = getEnd(last);
  let index = 0;
  const length = heap.length;
  while (true) {
    const left = index * 2 + 1;
    if (left >= length) break;
    const right = left + 1;
    const smallest = right < length && getEnd(heap[right]!) < getEnd(heap[left]!) ? right : left;
    if (lastEnd <= getEnd(heap[smallest]!)) break;
    heap[index] = heap[smallest]!;
    index = smallest;
  }
  heap[index] = last;
}

function getSourceSpanEnd(span: IndexedSourceSpan): number {
  return span.end;
}

function getSourceSegmentEnd(segment: IndexedSourceSegment): number {
  return segment.sourceEnd;
}

function emitProjectedSourceSlice(
  span: IndexedSourceSpan,
  segment: IndexedSourceSegment,
  rawSlices: Omit<QuickEditSourceStyleSlice, 'id'>[]
): void {
  const start = Math.max(segment.sourceStart, span.start);
  const end = Math.min(segment.sourceEnd, span.end);
  if (end <= start) return;
  rawSlices.push({
    styleId: span.styleId,
    style: span.style,
    appearance: span.appearance,
    start: reviewSegmentResultTime(segment, start),
    end: reviewSegmentResultTime(segment, end),
    sourceStart: start,
    sourceEnd: end,
    continuity: false,
  });
}

function findBestEligibleRank(
  heap: RankMinHeap,
  excludedRanks: ReadonlySet<number> | undefined
): number {
  const top = heap.peekMin();
  if (top === undefined) return -1;
  if (!excludedRanks || !excludedRanks.has(top)) return top;
  const skipped: number[] = [];
  let match = -1;
  while (heap.size > 0) {
    const rank = heap.popMin();
    skipped.push(rank);
    if (!excludedRanks.has(rank)) {
      match = rank;
      break;
    }
  }
  for (const rank of skipped) {
    heap.insert(rank);
  }
  return match;
}

function resolveFreezeContinuityByCoordinate(
  rankedStyles: readonly {
    readonly id: string;
    readonly style: QuickEditSourceStyle;
    readonly appearance: QuickEditSourceAppearance;
  }[],
  sourceSpansByStart: readonly IndexedSourceSpan[],
  freezeSegments: readonly IndexedFreezeSegment[],
  explicitStyleRanksByFreezeId: ReadonlyMap<string, ReadonlySet<number>>
): Map<number, Map<string, number>> {
  const result = new Map<number, Map<string, number>>();
  if (!sourceSpansByStart.length || !freezeSegments.length) return result;

  const freezeIdsBySourceTime = new Map<number, Set<string>>();
  for (const segment of freezeSegments) {
    let ids = freezeIdsBySourceTime.get(segment.sourceStart);
    if (!ids) {
      ids = new Set<string>();
      freezeIdsBySourceTime.set(segment.sourceStart, ids);
    }
    ids.add(segment.freezeId);
  }

  const sortedSourceTimes = Array.from(freezeIdsBySourceTime.keys()).sort((a, b) => a - b);
  const sourceSpansByEnd = [...sourceSpansByStart].sort((a, b) => a.end - b.end);
  const beforeCounts = new Int32Array(rankedStyles.length);
  const afterCounts = new Int32Array(rankedStyles.length);
  const eligibleHeap = new RankMinHeap(rankedStyles.length);

  const updateEligibility = (rank: number, wasEligible: boolean): void => {
    const isEligible = beforeCounts[rank]! > 0 && afterCounts[rank]! > 0;
    if (isEligible === wasEligible) return;
    if (isEligible) {
      eligibleHeap.insert(rank);
    } else {
      eligibleHeap.remove(rank);
    }
  };

  let beforeAddIdx = 0;
  let beforeRemIdx = 0;
  let afterAddIdx = 0;
  let afterRemIdx = 0;
  const spanCount = sourceSpansByStart.length;

  for (const sourceTime of sortedSourceTimes) {
    const beforeThreshold = sourceTime - SOURCE_STYLE_EDGE_EPSILON;
    while (beforeAddIdx < spanCount && sourceSpansByStart[beforeAddIdx]!.start < beforeThreshold) {
      const rank = sourceSpansByStart[beforeAddIdx]!.rank;
      const wasEligible = beforeCounts[rank]! > 0 && afterCounts[rank]! > 0;
      beforeCounts[rank] = beforeCounts[rank]! + 1;
      updateEligibility(rank, wasEligible);
      beforeAddIdx += 1;
    }
    while (beforeRemIdx < spanCount && sourceSpansByEnd[beforeRemIdx]!.end < beforeThreshold) {
      const rank = sourceSpansByEnd[beforeRemIdx]!.rank;
      const wasEligible = beforeCounts[rank]! > 0 && afterCounts[rank]! > 0;
      beforeCounts[rank] = beforeCounts[rank]! - 1;
      updateEligibility(rank, wasEligible);
      beforeRemIdx += 1;
    }

    const afterThreshold = sourceTime + SOURCE_STYLE_EDGE_EPSILON;
    while (afterAddIdx < spanCount && sourceSpansByStart[afterAddIdx]!.start <= afterThreshold) {
      const rank = sourceSpansByStart[afterAddIdx]!.rank;
      const wasEligible = beforeCounts[rank]! > 0 && afterCounts[rank]! > 0;
      afterCounts[rank] = afterCounts[rank]! + 1;
      updateEligibility(rank, wasEligible);
      afterAddIdx += 1;
    }
    while (afterRemIdx < spanCount && sourceSpansByEnd[afterRemIdx]!.end <= afterThreshold) {
      const rank = sourceSpansByEnd[afterRemIdx]!.rank;
      const wasEligible = beforeCounts[rank]! > 0 && afterCounts[rank]! > 0;
      afterCounts[rank] = afterCounts[rank]! - 1;
      updateEligibility(rank, wasEligible);
      afterRemIdx += 1;
    }

    if (eligibleHeap.size === 0) continue;
    const resolvedForTime = new Map<string, number>();
    for (const freezeId of freezeIdsBySourceTime.get(sourceTime)!) {
      const bestRank = findBestEligibleRank(
        eligibleHeap,
        explicitStyleRanksByFreezeId.get(freezeId)
      );
      if (bestRank >= 0) {
        resolvedForTime.set(freezeId, bestRank);
      }
    }
    if (resolvedForTime.size > 0) {
      result.set(sourceTime, resolvedForTime);
    }
  }

  return result;
}

function subtractSortedCoveredIntervals(
  limit: number,
  sortedCovered: readonly AxisSpan[]
): AxisSpan[] {
  if (limit <= 0) return [];
  if (!sortedCovered.length) return [{ start: 0, end: limit }];
  const gaps: AxisSpan[] = [];
  let cursor = 0;
  for (const interval of sortedCovered) {
    if (interval.start - cursor > SOURCE_STYLE_EDGE_EPSILON) {
      gaps.push({ start: cursor, end: interval.start });
    }
    if (interval.end > cursor) cursor = interval.end;
  }
  if (limit - cursor > SOURCE_STYLE_EDGE_EPSILON) {
    gaps.push({ start: cursor, end: limit });
  }
  return gaps;
}

function buildProjectedSourceStyleCacheEntry(
  styles: readonly QuickEditSourceStyle[],
  segments: readonly ReviewTimeSegment[]
): ProjectedStyleCacheEntry {
  const sourceSegments: IndexedSourceSegment[] = [];
  const freezeSegments: IndexedFreezeSegment[] = [];
  const activeFreezeIds = new Set<string>();

  for (const segment of segments) {
    const kind = segment.kind;
    if (kind === 'cut') continue;
    const freezeId = segment.freezeId;
    if (kind === 'freeze') {
      if (!freezeId) continue;
      const resultStart = segment.resultStart;
      const duration = segment.resultEnd - resultStart;
      if (duration <= 0) continue;
      freezeSegments.push({
        freezeId,
        sourceStart: segment.sourceStart,
        sourceEnd: segment.sourceEnd,
        resultStart,
        duration,
      });
      activeFreezeIds.add(freezeId);
    } else if (freezeId === undefined) {
      const sourceStart = segment.sourceStart;
      const sourceEnd = segment.sourceEnd;
      if (sourceEnd <= sourceStart) continue;
      // Snapshot the shared segment once. Many disjoint styles can intersect it.
      sourceSegments.push({
        kind,
        sourceStart,
        sourceEnd,
        resultStart: segment.resultStart,
        resultEnd: segment.resultEnd,
        rate: segment.rate,
        ...(segment.ramp && { ramp: segment.ramp }),
      });
    }
  }

  if (!sourceSegments.length && !freezeSegments.length) {
    return { baseSlices: EMPTY_SLICES, hasInheritingSlices: false };
  }

  let hasInheritingStyles = false;
  const rankedStyles = styles
    .map((style, index) => {
      const inherit = style.inherit;
      if (inherit && (inherit.background || inherit.windowHeader || inherit.sourceFilters)) {
        hasInheritingStyles = true;
      }
      return {
        id: style.id,
        style,
        appearance: getStyleAppearance(style),
        index,
      };
    })
    .sort((a, b) => compareStyleIds(a.id, b.id) || a.index - b.index);

  const sourceSpans: IndexedSourceSpan[] = [];
  const explicitByFreezeId = new Map<string, IndexedFreezeSpan[]>();
  const explicitStyleRanksByFreezeId = new Map<string, Set<number>>();
  const hasFreezes = activeFreezeIds.size > 0;

  for (let rank = 0; rank < rankedStyles.length; rank += 1) {
    const entry = rankedStyles[rank]!;
    for (const span of entry.style.visualAnchor) {
      const freezeId = span.freezeId;
      const start = span.start;
      const end = span.end;
      if (freezeId === undefined) {
        if (end > start) {
          sourceSpans.push({
            start,
            end,
            styleId: entry.id,
            style: entry.style,
            appearance: entry.appearance,
            rank,
          });
        }
      } else if (hasFreezes && activeFreezeIds.has(freezeId)) {
        let excludedRanks = explicitStyleRanksByFreezeId.get(freezeId);
        if (!excludedRanks) {
          excludedRanks = new Set<number>();
          explicitStyleRanksByFreezeId.set(freezeId, excludedRanks);
        }
        excludedRanks.add(rank);
        if (end > start && end > 0) {
          let list = explicitByFreezeId.get(freezeId);
          if (!list) {
            list = [];
            explicitByFreezeId.set(freezeId, list);
          }
          list.push({
            start,
            end,
            styleId: entry.id,
            style: entry.style,
            appearance: entry.appearance,
          });
        }
      }
    }
  }

  const rawSlices: Omit<QuickEditSourceStyleSlice, 'id'>[] = [];

  if (sourceSpans.length > 0) {
    sourceSpans.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  if (sourceSpans.length > 0 && sourceSegments.length > 0) {
    sourceSegments.sort((a, b) => a.sourceStart - b.sourceStart || a.sourceEnd - b.sourceEnd);
    let spanIndex = 0;
    let segmentIndex = 0;
    const activeSpans: IndexedSourceSpan[] = [];
    const activeSegments: IndexedSourceSegment[] = [];

    while (spanIndex < sourceSpans.length || segmentIndex < sourceSegments.length) {
      const nextSpan = spanIndex < sourceSpans.length ? sourceSpans[spanIndex]! : undefined;
      const nextSegment =
        segmentIndex < sourceSegments.length ? sourceSegments[segmentIndex]! : undefined;

      if (!nextSegment && activeSegments.length === 0) break;
      if (!nextSpan && activeSpans.length === 0) break;

      if (nextSpan && (!nextSegment || nextSpan.start <= nextSegment.sourceStart)) {
        spanIndex += 1;
        const x = nextSpan.start;
        while (activeSegments.length > 0 && activeSegments[0]!.sourceEnd <= x) {
          popMinEndHeap(activeSegments, getSourceSegmentEnd);
        }
        for (let k = 0; k < activeSegments.length; k += 1) {
          emitProjectedSourceSlice(nextSpan, activeSegments[k]!, rawSlices);
        }
        if (segmentIndex < sourceSegments.length) {
          pushMinEndHeap(activeSpans, nextSpan, getSourceSpanEnd);
        }
      } else if (nextSegment) {
        segmentIndex += 1;
        const x = nextSegment.sourceStart;
        while (activeSpans.length > 0 && activeSpans[0]!.end <= x) {
          popMinEndHeap(activeSpans, getSourceSpanEnd);
        }
        for (let k = 0; k < activeSpans.length; k += 1) {
          emitProjectedSourceSlice(activeSpans[k]!, nextSegment, rawSlices);
        }
        if (spanIndex < sourceSpans.length) {
          pushMinEndHeap(activeSegments, nextSegment, getSourceSegmentEnd);
        }
      }
    }
  }

  if (freezeSegments.length > 0) {
    for (const spans of explicitByFreezeId.values()) {
      if (spans.length > 1) {
        spans.sort((a, b) => a.start - b.start || a.end - b.end);
      }
    }

    const continuityByTimeAndFreeze = resolveFreezeContinuityByCoordinate(
      rankedStyles,
      sourceSpans,
      freezeSegments,
      explicitStyleRanksByFreezeId
    );

    for (const segment of freezeSegments) {
      const explicitSpans = explicitByFreezeId.get(segment.freezeId);
      const covered: AxisSpan[] = [];
      if (explicitSpans) {
        for (const span of explicitSpans) {
          if (span.start >= segment.duration) break;
          const start = Math.max(0, span.start);
          const end = Math.min(segment.duration, span.end);
          if (end <= start) continue;
          covered.push({ start, end });
          rawSlices.push({
            styleId: span.styleId,
            style: span.style,
            appearance: span.appearance,
            start: segment.resultStart + start,
            end: segment.resultStart + end,
            sourceStart: segment.sourceStart,
            sourceEnd: segment.sourceEnd,
            freezeId: segment.freezeId,
            continuity: false,
          });
        }
      }

      const continuityRank = continuityByTimeAndFreeze
        .get(segment.sourceStart)
        ?.get(segment.freezeId);
      if (continuityRank !== undefined) {
        const continuityEntry = rankedStyles[continuityRank]!;
        for (const gap of subtractSortedCoveredIntervals(segment.duration, covered)) {
          rawSlices.push({
            styleId: continuityEntry.id,
            style: continuityEntry.style,
            appearance: continuityEntry.appearance,
            start: segment.resultStart + gap.start,
            end: segment.resultStart + gap.end,
            sourceStart: segment.sourceStart,
            sourceEnd: segment.sourceEnd,
            freezeId: segment.freezeId,
            continuity: true,
          });
        }
      }
    }
  }

  rawSlices.sort(
    (a, b) => a.start - b.start || a.end - b.end || compareStyleIds(a.styleId, b.styleId)
  );
  const perStyleCounts = new Map<string, number>();
  const baseSlices = Object.freeze(
    rawSlices.map((slice) => {
      const index = perStyleCounts.get(slice.styleId) ?? 0;
      perStyleCounts.set(slice.styleId, index + 1);
      return Object.freeze({
        ...slice,
        id: index === 0 ? slice.styleId : `${slice.styleId}:slice:${index}`,
      });
    })
  );
  return {
    baseSlices,
    hasInheritingSlices: hasInheritingStyles && baseSlices.length > 0,
  };
}

function remapSlicesWithBase(
  slices: readonly QuickEditSourceStyleSlice[],
  base: AppearanceSource
): readonly QuickEditSourceStyleSlice[] {
  const resolvedByStyle = new Map<QuickEditSourceStyle, QuickEditSourceAppearance>();
  return Object.freeze(
    slices.map((slice) => {
      const inherit = slice.style.inherit;
      if (!inherit?.background && !inherit?.windowHeader && !inherit?.sourceFilters) {
        return slice;
      }
      let appearance = resolvedByStyle.get(slice.style);
      if (!appearance) {
        appearance = resolveQuickEditSourceStyleAppearance(base, slice.style);
        resolvedByStyle.set(slice.style, appearance);
      }
      return Object.freeze({ ...slice, appearance });
    })
  );
}

/**
 * Projects authored source styles onto visible half-open result-time slices without
 * mutating the time map or authored anchors. Identical inputs return cached identities.
 * When `base` is provided, slices with inherited families resolve live against `base`
 * and cache by `(base.background, base.windowHeader, base.sourceFilters)` pointer identity.
 * Geometry-only callers may omit `base`.
 */
export function projectQuickEditSourceStyles(
  styles: readonly QuickEditSourceStyle[] | undefined,
  segments: readonly ReviewTimeSegment[],
  base?: AppearanceSource
): readonly QuickEditSourceStyleSlice[] {
  if (!styles?.length || !segments.length) return EMPTY_SLICES;
  let bySegments = projectedStyleCollections.get(styles);
  let entry = bySegments?.get(segments);
  if (!entry) {
    entry = buildProjectedSourceStyleCacheEntry(styles, segments);
    if (!bySegments) {
      bySegments = new WeakMap();
      projectedStyleCollections.set(styles, bySegments);
    }
    bySegments.set(segments, entry);
  }
  if (!base || !entry.hasInheritingSlices) {
    return entry.baseSlices;
  }
  if (
    entry.lastResolvedSlices &&
    entry.lastBaseBackground === base.background &&
    entry.lastBaseWindowHeader === base.windowHeader &&
    entry.lastBaseSourceFilters === base.sourceFilters
  ) {
    return entry.lastResolvedSlices;
  }
  const resolved = remapSlicesWithBase(entry.baseSlices, base);
  entry.lastBaseBackground = base.background;
  entry.lastBaseWindowHeader = base.windowHeader;
  entry.lastBaseSourceFilters = base.sourceFilters;
  entry.lastResolvedSlices = resolved;
  return resolved;
}

/** Half-open `[start, end)` selection for a projected source-style slice at result time. */
export function resolveQuickEditSourceStyleSliceAtTime(
  slices: readonly QuickEditSourceStyleSlice[],
  time: number
): QuickEditSourceStyleSlice | null {
  if (!Number.isFinite(time) || !slices.length) return null;
  for (const slice of slices) {
    if (time < slice.start) return null;
    if (time < slice.end) return slice;
  }
  return null;
}

/**
 * Resolves the effective source appearance at result time without per-frame copying.
 * Active slices return their pre-resolved frozen appearance; absent custom header/filters
 * stay off while inherited families reflect the projected base.
 */
export function resolveQuickEditSourceAppearanceAtTime(
  base: AppearanceSource,
  slices: readonly QuickEditSourceStyleSlice[],
  time: number
): QuickEditSourceAppearance {
  const active = resolveQuickEditSourceStyleSliceAtTime(slices, time);
  return active ? active.appearance : getBaseAppearance(base);
}
