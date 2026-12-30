import type { RefObject } from 'react';
import { isConnector, isLiveField } from '@sniptale/runtime-contracts/video/rectangle';
import type { RectangleValues } from '../../features/video/project/motion/rectangle';
import type {
  QuickEditCursorMotion,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import { projectReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/timing';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import {
  MIN_FOCUS_KEY_GAP,
  resolveQuickEditFocusKeyPresentedTime,
  type QuickEditFocusKey,
} from '../../features/video/review/advanced/focus-keyframes';
import { resultAtVisualPhase, visualPhaseAt } from '../../features/video/review/visual-anchor';
import { projectReviewCursorMotions } from '../../features/video/review/timeline-placement';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { isReviewDeleteShortcut } from './keyboard-context';

interface ReviewKeyframeMarkerItem {
  id: string;
  positionPercent: number;
  label: string;
  title: string;
  selected: boolean;
  secondary?: boolean;
  unreachable?: boolean;
  draggable?: boolean;
  boundary?: 'start' | 'end' | undefined;
}

const clampPercent = (value: number) => Math.max(0, Math.min(100, value));
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const END_EDGE_POSITION_PERCENT = 99.95;

/** Identifies a Focus key attached to an interval boundary. */
export function focusKeyBoundaryKind(key: QuickEditFocusKey): 'start' | 'end' | null {
  if (key.at === 0) return 'start';
  if (key.at === 1) return 'end';
  return null;
}

/**
 * Resolves the allowed phase interval [minAt, maxAt] for moving an existing Focus key.
 * Ordinary interior Focus keys stay strictly inside (0, 1) so dragging to a pill edge
 * never turns them into pinned Start/End boundary keys, while already near-edge keys
 * can still move away from the edge.
 */
export function resolveFocusKeyMoveBounds(
  keys: readonly QuickEditFocusKey[],
  index: number
): { minAt: number; maxAt: number } | null {
  const key = keys[index];
  if (!key || focusKeyBoundaryKind(key) !== null) return null;
  const minEdge = Math.min(key.at, MIN_FOCUS_KEY_GAP);
  const maxEdge = Math.max(key.at, 1 - MIN_FOCUS_KEY_GAP);
  const minAt = index > 0 ? keys[index - 1]!.at + MIN_FOCUS_KEY_GAP : minEdge;
  const maxAt = index < keys.length - 1 ? keys[index + 1]!.at - MIN_FOCUS_KEY_GAP : maxEdge;
  return { minAt, maxAt };
}

function focusBoundaryLabel(boundary: 'start' | 'end'): string {
  return translate(
    boundary === 'start' ? 'gallery.videoReview.focusKeyStart' : 'gallery.videoReview.focusKeyEnd'
  );
}

/** Names boundary keys and keeps interior numbers stable when a boundary is added. */
export function resolveFocusKeyLabel(
  region: QuickEditZoomRegion,
  key: QuickEditFocusKey,
  index: number
): string {
  const boundary = focusKeyBoundaryKind(key);
  if (boundary) return focusBoundaryLabel(boundary);
  const first = region.keys?.[0];
  const startsAtBoundary = first && focusKeyBoundaryKind(first) === 'start';
  return translate('gallery.videoReview.focusKey').replace(
    '{number}',
    String(index + (startsAtBoundary ? 0 : 1))
  );
}

/** Names the fixed endpoints and numbers the editable interior points from one. */
export function resolveCursorMotionPointName(
  index: number,
  count: number
): { boundary: 'start' | 'end' | null; label: string } {
  const boundary = index === 0 ? 'start' : index === count - 1 ? 'end' : null;
  const label = boundary
    ? focusBoundaryLabel(boundary)
    : translate('gallery.videoReview.cursorMotionPoint').replace('{number}', String(index));
  return { boundary, label };
}

/**
 * Resolves the exact presented result time for a selected Focus key when reachable,
 * falling back to the region midpoint when unkeyed or cut-hidden.
 */
export function resolveReviewFocusSampleTime(
  region: QuickEditZoomRegion,
  keyId: string | undefined,
  segments?: readonly ReviewTimeSegment[]
): number {
  if (keyId) {
    const key = region.keys?.find((item) => item.id === keyId);
    if (key) {
      const presented = resolveQuickEditFocusKeyPresentedTime(region, key.at, segments);
      if (presented !== null) return presented;
    }
  }
  return (region.start + region.end) / 2;
}

export function* visibleCursorMotionClocks(
  motion: QuickEditCursorMotion,
  segments?: readonly ReviewTimeSegment[]
) {
  const projected = projectReviewCursorMotions([motion], segments) ?? [];
  for (let index = 0; index < projected.length; index++) {
    const slice = projected[index]!;
    const { projection } = slice;
    const clock = projection?.source ?? slice.phaseClock ?? slice;
    const span = clock.end - clock.start;
    if (!(span > 0) || !(slice.end > slice.start)) continue;
    yield {
      slice,
      phaseAt: (time: number) =>
        clamp01((projection ? visualPhaseAt(projection.clock, time) : time - clock.start) / span),
      resultAt: (phase: number) =>
        projection
          ? resultAtVisualPhase(projection.clock, phase * span)
          : clock.start + phase * span,
      final: index === projected.length - 1,
    };
  }
}

/**
 * Resolves a CursorMotion point's normalized phase `at` to its exact presented result time,
 * or null when hidden by a Cut or removed Freeze.
 */
export function resolveCursorMotionPointPresentedTime(
  motion: QuickEditCursorMotion,
  pointAt: number,
  segments?: readonly ReviewTimeSegment[]
): number | null {
  if (!Number.isFinite(pointAt) || pointAt < 0 || pointAt > 1) return null;
  const eps = 1e-9;
  for (const { slice, resultAt, final } of visibleCursorMotionClocks(motion, segments)) {
    const raw = resultAt(pointAt);
    const isFinalEnd = pointAt >= 1 - eps && final && Math.abs(raw - slice.end) <= 1e-7;
    if (raw >= slice.start - eps && (raw < slice.end - eps || isFinalEnd)) {
      return Math.min(slice.end - 1e-6, Math.max(slice.start, raw));
    }
  }
  return null;
}

/**
 * Inverts a visible result time inside a CursorMotion back to normalized phase `at` in [0, 1],
 * or null when outside all visible projected slices.
 */
export function resolveCursorMotionPhaseAtResultTime(
  motion: QuickEditCursorMotion,
  resultTime: number,
  segments?: readonly ReviewTimeSegment[]
): number | null {
  if (!Number.isFinite(resultTime)) return null;
  const eps = 1e-9;
  for (const { slice, phaseAt, final } of visibleCursorMotionClocks(motion, segments)) {
    if (
      resultTime >= slice.start - eps &&
      (resultTime < slice.end - eps || (final && resultTime <= slice.end + eps))
    ) {
      const clampedResult = Math.max(slice.start, Math.min(slice.end, resultTime));
      return phaseAt(clampedResult);
    }
  }
  return null;
}

export const SHAPE_OVERVIEW_KEY_MERGE_EPSILON = 1e-3;
type ShapeOverviewField = keyof RectangleValues;
export interface ReviewShapeOverviewKeyBucket {
  id: string;
  at: number;
  target: number;
  firstField: ShapeOverviewField;
  firstKeyId: string;
  fields: ShapeOverviewField[];
  fieldLabels: string[];
  label: string;
}

const LIVE_OVERVIEW_FIELD_ORDER: readonly ShapeOverviewField[] = [
  'sourceX',
  'sourceY',
  'sourceWidth',
  'sourceHeight',
  'opacity',
  'radius',
  'shadow',
  'x',
  'y',
  'width',
  'height',
  'rotation',
];

const SHAPE_OVERVIEW_FIELD_ORDER: readonly ShapeOverviewField[] = [
  'fill',
  'opacity',
  'width',
  'height',
  'x',
  'y',
  'rotation',
  'radius',
];

/** Localized labels for shape and live-region keyframeable properties. */
export function resolveReviewShapePropertyLabels(
  kind?: ReviewShapeClip['kind']
): Record<ShapeOverviewField, string> {
  return {
    sourceX: translate('gallery.videoReview.sourceX'),
    sourceY: translate('gallery.videoReview.sourceY'),
    sourceWidth: translate('gallery.videoReview.sourceWidth'),
    sourceHeight: translate('gallery.videoReview.sourceHeight'),
    shadow: translate('gallery.videoReview.shadow'),
    x: translate('gallery.videoReview.annotationX'),
    y: translate('gallery.videoReview.annotationY'),
    width: translate('gallery.videoReview.annotationWidth'),
    height: translate('gallery.videoReview.annotationHeight'),
    opacity: translate('gallery.videoReview.shapeOpacity'),
    fill:
      kind && isConnector(kind)
        ? translate('gallery.videoReview.shapeInk')
        : translate('gallery.videoReview.shapeFill'),
    rotation: translate('gallery.videoReview.annotationRotation'),
    radius: translate('gallery.videoReview.key_cornerRadius'),
  };
}

/** Maps a shape key's authored elapsed time to its presented result time, or null when cut-hidden. */
export function mapReviewShapeKeyTarget(
  at: number,
  slices: ReturnType<typeof projectReviewAnnotationTextClip>['slices'],
  duration?: number
): number | null {
  for (const slice of slices) {
    const rate = 'rate' in slice && typeof slice.rate === 'number' ? slice.rate : 1;
    const target = resultAtVisualPhase(slice, at);
    const terminal = duration === undefined || (at === duration && slice === slices.at(-1));
    if (target >= slice.start && (target < slice.end || (terminal && target === slice.end))) {
      return Math.min(target, slice.end - 1e-8 / Math.max(1, rate));
    }
  }
  return null;
}

function resolveReviewShapeOverviewFields(clip: ReviewShapeClip): ShapeOverviewField[] {
  const order = clip.sourceX !== undefined ? LIVE_OVERVIEW_FIELD_ORDER : SHAPE_OVERVIEW_FIELD_ORDER;
  return order.filter(
    (name) =>
      !(name === 'radius' && clip.kind !== 'rectangle') &&
      !(clip.fullFrame && !isLiveField(name) && name !== 'fill' && name !== 'opacity')
  );
}

/**
 * Projects and groups visible keyframe timestamps across shape/live properties into overview buckets.
 * Coincident keys within `SHAPE_OVERVIEW_KEY_MERGE_EPSILON` merge into one bucket; cut-hidden keys are skipped.
 */
export function projectReviewShapeOverviewKeys(
  clip: ReviewShapeClip,
  segments?: readonly ReviewTimeSegment[],
  fields?: readonly ShapeOverviewField[],
  labels?: Readonly<Partial<Record<ShapeOverviewField, string>>>
): ReviewShapeOverviewKeyBucket[] {
  if (!clip.keys) return [];
  const targetFields = fields ?? resolveReviewShapeOverviewFields(clip);
  const keyedFields = targetFields.filter((name) => Boolean(clip.keys?.[name]?.length));
  if (keyedFields.length === 0) return [];
  const resolvedLabels = labels ?? resolveReviewShapePropertyLabels(clip.kind);
  const { slices } = projectReviewAnnotationTextClip(clip, segments);
  const buckets: {
    at: number;
    target: number;
    firstField: ShapeOverviewField;
    firstKeyId: string;
    fields: ShapeOverviewField[];
    fieldLabels: string[];
  }[] = [];
  for (const fieldName of keyedFields) {
    const keys = clip.keys[fieldName];
    if (!keys?.length) continue;
    const fieldLabel = resolvedLabels[fieldName] ?? fieldName;
    for (const key of keys) {
      const target = mapReviewShapeKeyTarget(key.at, slices, clip.end - clip.start);
      if (target === null) continue;
      const existing = buckets.find(
        (bucket) => Math.abs(bucket.at - key.at) < SHAPE_OVERVIEW_KEY_MERGE_EPSILON
      );
      if (existing) {
        if (!existing.fields.includes(fieldName)) {
          existing.fields.push(fieldName);
          existing.fieldLabels.push(fieldLabel);
        }
      } else {
        buckets.push({
          at: key.at,
          target,
          firstField: fieldName,
          firstKeyId: key.id,
          fields: [fieldName],
          fieldLabels: [fieldLabel],
        });
      }
    }
  }
  buckets.sort((a, b) => a.at - b.at);
  return buckets.map((bucket) => ({
    ...bucket,
    id: `overview:${bucket.fields.join(',')}:${bucket.firstKeyId}`,
    label: bucket.fieldLabels.join(', ') + ' · ' + formatPreciseTime(bucket.at),
  }));
}

const UNREACHABLE_HIDDEN_MARKER_CLASS = [
  'opacity-0 pointer-events-none',
  'group-hover/pill:opacity-45 group-hover/pill:pointer-events-auto',
  'group-focus-within/pill:opacity-45 group-focus-within/pill:pointer-events-auto',
].join(' ');

const REACHABLE_HIDDEN_MARKER_CLASS = [
  'opacity-0 pointer-events-none',
  'group-hover/pill:opacity-100 group-hover/pill:pointer-events-auto',
  'group-focus-within/pill:opacity-100 group-focus-within/pill:pointer-events-auto',
].join(' ');

const SECONDARY_MARKER_TONE_CLASS = [
  'border-[var(--sniptale-color-text-muted)]',
  'bg-[var(--sniptale-color-surface-panel)]',
  'opacity-70',
].join(' ');

// A held pointer becomes a drag only after the timeline gesture threshold.
export function keyframeCursor(dragging: boolean) {
  return dragging ? 'grabbing' : 'grab';
}

// Limit overlapping hit areas in timeline space without measuring the DOM during a drag.
function markerSpacing(markers: readonly ReviewKeyframeMarkerItem[]) {
  const positions = [...new Set(markers.map((item) => clampPercent(item.positionPercent)))];
  positions.sort((a, b) => a - b);
  return new Map(
    positions.map((position, index) => {
      const before = positions[index - 1] ?? -Infinity;
      const after = positions[index + 1] ?? Infinity;
      // Split at the midpoint on each side. A close neighbour must not steal the free side.
      const half = (gap: number) => (Number.isFinite(gap) ? `min(14px, ${gap / 2}%)` : '14px');
      return [position, { left: half(position - before), right: half(after - position) }] as const;
    })
  );
}

/**
 * Shared keyframe markers for Focus, CursorMotion and individual property curves.
 * Revealed on pill selection, hover, or focus-within (`group/pill` on parent pill).
 */
export function ReviewKeyframeMarkers({
  pillSelected,
  draggingId,
  dataAttr,
  markers,
  onSelect,
  suppressClickIdRef,
  verticalBand = 'center',
  disabled = false,
}: {
  pillSelected: boolean;
  draggingId?: string | undefined;
  dataAttr: 'focus-key' | 'motion-point' | 'property-key';
  markers: readonly ReviewKeyframeMarkerItem[];
  onSelect(id: string): void;
  suppressClickIdRef?: RefObject<string | null>;
  verticalBand?: 'center' | 'top' | undefined;
  disabled?: boolean | undefined;
}) {
  if (!markers.length) return null;
  const property = dataAttr === 'property-key';
  const spacing = markerSpacing(markers);
  return (
    <div className="pointer-events-none absolute inset-y-0 -inset-x-px z-20 @container/keyframes">
      {markers.map((marker) => {
        const positionPercent = clampPercent(marker.positionPercent);
        const isBoundary = marker.boundary !== undefined;
        const isDraggable =
          !isBoundary && !marker.secondary && !marker.unreachable && marker.draggable !== false;
        const isEndEdge = positionPercent >= END_EDGE_POSITION_PERCENT;
        const visibility = marker.unreachable
          ? pillSelected
            ? 'opacity-45 pointer-events-auto'
            : UNREACHABLE_HIDDEN_MARKER_CLASS
          : pillSelected
            ? 'opacity-100 pointer-events-auto'
            : REACHABLE_HIDDEN_MARKER_CLASS;
        const tone = marker.secondary
          ? SECONDARY_MARKER_TONE_CLASS
          : marker.selected
            ? 'border-[var(--sniptale-color-surface-panel)] bg-[var(--sniptale-timeline-head)]'
            : 'border-[var(--sniptale-timeline-head)] bg-[var(--sniptale-color-surface-panel)]';
        const cursor =
          disabled || marker.unreachable
            ? 'default'
            : keyframeCursor(isDraggable && draggingId === marker.id);
        const dataProps = property
          ? { 'data-property-key': marker.id }
          : dataAttr === 'focus-key'
            ? { 'data-focus-key': marker.id }
            : { 'data-motion-point': marker.id };
        const hit = spacing.get(positionPercent)!;
        const buttonGeometry = [
          'flex h-5 items-center justify-center bg-transparent p-0',
          isBoundary ? 'z-30' : 'z-20',
          verticalBand === 'top' ? '-top-1.5' : 'top-1/2 -translate-y-1/2',
          // Leave the middle of each trim handle available, including on compact lanes.
          verticalBand === 'top' && (positionPercent === 0 || isEndEdge)
            ? 'max-h-[calc(50%+4px)]'
            : '',
          verticalBand === 'top' && isEndEdge
            ? '@max-[20px]/keyframes:top-auto @max-[20px]/keyframes:bottom-0'
            : '',
        ].join(' ');
        return (
          <button
            key={marker.id}
            type="button"
            disabled={disabled}
            {...dataProps}
            data-local-space-activation="true"
            data-keyframe-dragging={cursor === 'grabbing' ? '' : undefined}
            data-focus-boundary-mark={marker.boundary}
            data-focus-boundary-selected={isBoundary && marker.selected ? 'true' : undefined}
            data-keyframe-band={verticalBand}
            data-keyframe-secondary={marker.secondary ? 'true' : undefined}
            data-keyframe-unreachable={marker.unreachable ? 'true' : undefined}
            title={marker.title}
            aria-label={marker.label}
            aria-pressed={marker.selected}
            className={[
              'review-keyframe-marker absolute',
              buttonGeometry,
              'transition-opacity focus-visible:outline-none focus-visible:ring-1',
              'focus-visible:ring-[var(--sniptale-color-accent)]',
              visibility,
            ].join(' ')}
            style={{
              cursor,
              width: `calc(${hit.left} + ${hit.right})`,
              marginLeft: `calc(0px - ${hit.left})`,
              left: `${positionPercent}%`,
            }}
            onPointerDown={(event) => {
              if (isDraggable) return;
              event.stopPropagation();
              if (suppressClickIdRef) suppressClickIdRef.current = null;
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (disabled) return;
              const suppressed = suppressClickIdRef?.current === marker.id;
              if (suppressClickIdRef) suppressClickIdRef.current = null;
              if (!suppressed) onSelect(marker.id);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
            }}
            onKeyDown={(event) => {
              // Property markers can focus a different key from the one selected in the inspector.
              if (property && isReviewDeleteShortcut(event.nativeEvent)) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || disabled)
                  return;
                event.preventDefault();
                event.stopPropagation();
                const node = event.currentTarget;
                const neighbor =
                  event.key === 'ArrowLeft' ? node.previousElementSibling : node.nextElementSibling;
                if (neighbor instanceof HTMLButtonElement) neighbor.focus();
                return;
              }
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              if (disabled) return;
              onSelect(marker.id);
            }}
          >
            <span
              aria-hidden="true"
              className={[
                'block shrink-0 rotate-45 rounded-[2px] border',
                marker.secondary
                  ? 'size-2 @max-[20px]/keyframes:size-1.5'
                  : verticalBand === 'top' || isBoundary
                    ? 'size-2.5 @max-[20px]/keyframes:size-2'
                    : 'size-3',
                marker.unreachable ? 'border-dashed' : '',
                tone,
              ].join(' ')}
            />
          </button>
        );
      })}
    </div>
  );
}
