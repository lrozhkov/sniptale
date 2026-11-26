import type { RefObject } from 'react';
import type {
  QuickEditCursorMotion,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import { projectReviewCursorMotions } from '../../features/video/review/timeline-placement';

interface ReviewKeyframeMarkerItem {
  id: string;
  positionPercent: number;
  label: string;
  title: string;
  selected: boolean;
  unreachable?: boolean;
  draggable?: boolean;
}

const clampPercent = (value: number) => Math.max(0, Math.min(100, value));
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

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
  const projected = projectReviewCursorMotions([motion], segments) ?? [];
  if (!projected.length) return null;
  const eps = 1e-9;
  for (let index = 0; index < projected.length; index++) {
    const slice = projected[index]!;
    const clock = slice.phaseClock ?? slice;
    const span = clock.end - clock.start;
    if (!(span > 0) || !(slice.end > slice.start)) continue;
    const raw = clock.start + pointAt * span;
    const isFinalEnd =
      pointAt >= 1 - eps && index === projected.length - 1 && Math.abs(raw - slice.end) <= 1e-7;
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
  const projected = projectReviewCursorMotions([motion], segments) ?? [];
  if (!projected.length) return null;
  const eps = 1e-9;
  for (let index = 0; index < projected.length; index++) {
    const slice = projected[index]!;
    const clock = slice.phaseClock ?? slice;
    const span = clock.end - clock.start;
    if (!(span > 0) || !(slice.end > slice.start)) continue;
    const isFinal = index === projected.length - 1;
    if (
      resultTime >= slice.start - eps &&
      (resultTime < slice.end - eps || (isFinal && resultTime <= slice.end + eps))
    ) {
      const clampedResult = Math.max(slice.start, Math.min(slice.end, resultTime));
      return clamp01((clampedResult - clock.start) / span);
    }
  }
  return null;
}

const UNREACHABLE_HIDDEN_MARKER_CLASS = [
  'opacity-0 pointer-events-none border-dashed',
  'group-hover/pill:opacity-45 group-hover/pill:pointer-events-auto',
  'group-focus-within/pill:opacity-45 group-focus-within/pill:pointer-events-auto',
].join(' ');

const REACHABLE_HIDDEN_MARKER_CLASS = [
  'opacity-0 pointer-events-none',
  'group-hover/pill:opacity-100 group-hover/pill:pointer-events-auto',
  'group-focus-within/pill:opacity-100 group-focus-within/pill:pointer-events-auto',
].join(' ');

/**
 * Shared rotated-diamond keyframe markers for Focus and CursorMotion pills.
 * Revealed on pill selection, hover, or focus-within (`group/pill` on parent pill).
 */
export function ReviewKeyframeMarkers({
  pillSelected,
  dataAttr,
  markers,
  onSelect,
  suppressClickRef,
}: {
  pillSelected: boolean;
  dataAttr: 'focus-key' | 'motion-point';
  markers: readonly ReviewKeyframeMarkerItem[];
  onSelect(id: string): void;
  suppressClickRef?: RefObject<boolean>;
}) {
  if (!markers.length) return null;
  return (
    <>
      {markers.map((marker) => {
        const visibility = marker.unreachable
          ? pillSelected
            ? 'opacity-45 pointer-events-auto border-dashed'
            : UNREACHABLE_HIDDEN_MARKER_CLASS
          : pillSelected
            ? 'opacity-100 pointer-events-auto'
            : REACHABLE_HIDDEN_MARKER_CLASS;
        const tone = marker.selected
          ? 'border-[var(--sniptale-color-accent-emphasis)] bg-[var(--sniptale-color-accent)]'
          : 'border-[var(--sniptale-color-accent)] bg-[var(--sniptale-color-surface-panel)]';
        const cursor = marker.unreachable
          ? 'cursor-default'
          : marker.draggable === false
            ? 'cursor-pointer'
            : 'cursor-ew-resize';
        const dataProps =
          dataAttr === 'focus-key'
            ? { 'data-focus-key': marker.id }
            : { 'data-motion-point': marker.id };
        return (
          <button
            key={marker.id}
            type="button"
            {...dataProps}
            data-keyframe-unreachable={marker.unreachable ? 'true' : undefined}
            title={marker.title}
            aria-label={marker.label}
            aria-pressed={marker.selected}
            className={[
              'absolute top-1/2 z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border',
              'transition-opacity focus-visible:outline-none focus-visible:ring-1',
              'focus-visible:ring-[var(--sniptale-color-accent)]',
              visibility,
              tone,
              cursor,
            ].join(' ')}
            style={{ left: `${clampPercent(marker.positionPercent)}%` }}
            onClick={(event) => {
              event.stopPropagation();
              if (!suppressClickRef?.current) onSelect(marker.id);
              if (suppressClickRef) suppressClickRef.current = false;
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              onSelect(marker.id);
            }}
          />
        );
      })}
    </>
  );
}
