import type { RefObject } from 'react';
import type {
  QuickEditCursorMotion,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import {
  MIN_FOCUS_KEY_GAP,
  resolveQuickEditFocusKeyPresentedTime,
  type QuickEditFocusKey,
} from '../../features/video/review/advanced/focus-keyframes';
import { projectReviewCursorMotions } from '../../features/video/review/timeline-placement';
import { translate } from '../../platform/i18n';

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

function* visibleCursorMotionClocks(
  motion: QuickEditCursorMotion,
  segments?: readonly ReviewTimeSegment[]
) {
  const projected = projectReviewCursorMotions([motion], segments) ?? [];
  for (let index = 0; index < projected.length; index++) {
    const slice = projected[index]!;
    const clock = slice.phaseClock ?? slice;
    const span = clock.end - clock.start;
    if (!(span > 0) || !(slice.end > slice.start)) continue;
    yield { slice, clock, span, final: index === projected.length - 1 };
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
  for (const { slice, clock, span, final } of visibleCursorMotionClocks(motion, segments)) {
    const raw = clock.start + pointAt * span;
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
  for (const { slice, clock, span, final } of visibleCursorMotionClocks(motion, segments)) {
    if (
      resultTime >= slice.start - eps &&
      (resultTime < slice.end - eps || (final && resultTime <= slice.end + eps))
    ) {
      const clampedResult = Math.max(slice.start, Math.min(slice.end, resultTime));
      return clamp01((clampedResult - clock.start) / span);
    }
  }
  return null;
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
  'opacity-70 hover:opacity-100',
].join(' ');

/**
 * Shared keyframe markers for Focus, CursorMotion and individual property curves.
 * Revealed on pill selection, hover, or focus-within (`group/pill` on parent pill).
 */
export function ReviewKeyframeMarkers({
  pillSelected,
  dataAttr,
  markers,
  onSelect,
  suppressClickIdRef,
  verticalBand = 'center',
  disabled = false,
}: {
  pillSelected: boolean;
  dataAttr: 'focus-key' | 'motion-point' | 'property-key';
  markers: readonly ReviewKeyframeMarkerItem[];
  onSelect(id: string): void;
  suppressClickIdRef?: RefObject<string | null>;
  verticalBand?: 'center' | 'top' | undefined;
  disabled?: boolean | undefined;
}) {
  if (!markers.length) return null;
  const property = dataAttr === 'property-key';
  return (
    <div className="pointer-events-none absolute inset-y-0 -inset-x-px z-20 @container/keyframes">
      {markers.map((marker) => {
        const isBoundary = marker.boundary !== undefined;
        const isEndBoundary = marker.boundary === 'end';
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
            ? 'border-[var(--sniptale-color-accent-emphasis)] bg-[var(--sniptale-color-accent)]'
            : 'border-[var(--sniptale-color-accent)] bg-[var(--sniptale-color-surface-panel)]';
        const cursor =
          disabled || marker.unreachable
            ? 'cursor-default'
            : isBoundary || marker.draggable === false
              ? 'cursor-pointer'
              : 'cursor-ew-resize';
        const dataProps = property
          ? { 'data-property-key': marker.id }
          : dataAttr === 'focus-key'
            ? { 'data-focus-key': marker.id }
            : { 'data-motion-point': marker.id };
        const useSeparateGlyph = isBoundary || verticalBand === 'top';
        const buttonGeometry = isBoundary
          ? [
              'top-0 z-30 flex h-[5px] w-3 -translate-x-1/2 -translate-y-1/2',
              'items-center justify-center bg-transparent p-0',
              isEndBoundary
                ? '@max-[12px]/keyframes:top-auto @max-[12px]/keyframes:bottom-0 @max-[12px]/keyframes:translate-y-1/2'
                : '',
            ]
              .filter(Boolean)
              .join(' ')
          : verticalBand === 'top'
            ? 'top-[4px] z-20 flex h-[5px] w-3 -translate-x-1/2 items-center justify-center bg-transparent p-0'
            : [
                'top-1/2 z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border',
                marker.unreachable ? 'border-dashed' : '',
                tone,
              ].join(' ');
        return (
          <button
            key={marker.id}
            type="button"
            disabled={disabled}
            {...dataProps}
            data-local-space-activation="true"
            data-focus-boundary-mark={marker.boundary}
            data-focus-boundary-selected={isBoundary && marker.selected ? 'true' : undefined}
            data-keyframe-secondary={marker.secondary ? 'true' : undefined}
            data-keyframe-unreachable={marker.unreachable ? 'true' : undefined}
            title={marker.title}
            aria-label={marker.label}
            aria-pressed={marker.selected}
            className={[
              'absolute',
              buttonGeometry,
              'transition-opacity focus-visible:outline-none focus-visible:ring-1',
              'focus-visible:ring-[var(--sniptale-color-accent)]',
              visibility,
              cursor,
            ].join(' ')}
            style={{
              left: `${clampPercent(marker.positionPercent)}%`,
            }}
            onPointerDown={(event) => {
              if (!isBoundary && marker.draggable !== false) return;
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
            {useSeparateGlyph ? (
              <span
                aria-hidden="true"
                className={[
                  'block shrink-0 rotate-45 border',
                  marker.secondary
                    ? 'h-1.5 w-1.5 @max-[12px]/keyframes:h-1 @max-[12px]/keyframes:w-1'
                    : 'h-2 w-2 @max-[12px]/keyframes:h-1.5 @max-[12px]/keyframes:w-1.5',
                  marker.unreachable ? 'border-dashed' : '',
                  tone,
                ].join(' ')}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
