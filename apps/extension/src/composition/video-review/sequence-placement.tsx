import { useContext, useMemo, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import {
  clipEnd,
  sequenceDuration,
  spanDuration,
  previousInstant,
} from '../../features/video/review/montage/clock';
import type {
  ReviewSequence,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { snapTimelineTime, SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import { SequenceControlsContext } from './use-sequence-controls';
import { gestureTime } from './sequence-clip';
import { InsertMonitorContext } from './sequence-insert-preview';

function freeRanges(track: SequenceTrack | undefined, duration: number) {
  const gaps: SequenceRange[] = [];
  let end = 0;
  // Saved cuts still own their space and must remain restorable.
  for (const clip of track?.clips ?? []) {
    if (clip.start - end >= 0.001) gaps.push({ start: end, end: clip.start });
    end = Math.max(end, clipEnd(clip));
  }
  if (duration - end >= 0.001) gaps.push({ start: end, end: duration });
  return { gaps, end };
}

type Point =
  | { kind: 'cursor' | 'start' | 'track' | 'end' }
  | { kind: 'custom'; time: number; exact: boolean }
  | { kind: 'gap'; gap: SequenceRange };

// A ripple insert inside a clip splits it. Prefer the existing seam when
// the cut would otherwise leave at most one frame on either side.
function insertTime(track: SequenceTrack | undefined, at: number, frame: number, exact = false) {
  if (exact) return at;
  const time = gestureTime(track, at, 1 / frame);
  const clip = track?.clips.find((item) => !item.cut && item.start < at && at < clipEnd(item));
  if (!clip) return time;
  const end = clipEnd(clip);
  const edge = at - clip.start <= end - at ? clip.start : end;
  return Math.abs(at - edge) <= frame + 0.5e-6 ? edge : time;
}

/** Keep the original trim while auditioning different destinations. */
export function useInsertPosition(
  sequence: ReviewSequence,
  trackId: string,
  cursor: number,
  requested: SequenceRange,
  still: boolean,
  disabled: boolean,
  onBack: () => void
) {
  const monitor = useContext(InsertMonitorContext);
  const [point, setPoint] = useState<Point>({ kind: 'cursor' });
  const track = sequence.tracks.find((row) => row.id === trackId);
  const total = Math.max(cursor, sequenceDuration(sequence), monitor?.duration ?? 0);
  const { gaps, end } = freeRanges(track, total);
  const fps = useContext(SequenceControlsContext)?.focus.frameRate ?? monitor?.frameRate;
  const frame = fps && Number.isFinite(fps) && fps > 0 ? 1 / fps : 1 / 30;
  const gap = point.kind === 'gap' ? point.gap : null;
  const time =
    point.kind === 'custom'
      ? insertTime(track, point.time, frame, point.exact)
      : point.kind === 'start'
        ? 0
        : point.kind === 'track'
          ? end
          : point.kind === 'end'
            ? total
            : (gap?.start ?? insertTime(track, cursor, frame));
  const limit = gap ? gap.end - gap.start : undefined;
  const range =
    limit === undefined
      ? requested
      : still
        ? { start: 0, end: limit }
        : { start: requested.start, end: Math.min(requested.end, requested.start + limit) };
  // A subtraction at a large source offset can add an ulp to a fitted clip.
  // Never open space on the right because of that rounding.
  if (gap && time + (range.end - range.start) > gap.end) range.end = previousInstant(range.end);
  const edges = useMemo(
    () => [
      0,
      total,
      cursor,
      ...(track?.clips.flatMap((clip) => [clip.start, clipEnd(clip)]) ?? []),
    ],
    [track, total, cursor]
  );
  const trimTargets = useMemo(() => {
    const points = new Set(edges);
    for (const row of sequence.tracks) {
      if (row === track || !row.visible) continue;
      for (const clip of row.clips) {
        if (clip.cut) continue;
        points.add(clip.start);
        points.add(clipEnd(clip));
      }
    }
    for (const point of sequence.composition?.points ?? []) points.add(point.time);
    for (const sound of sequence.sounds) {
      points.add(sound.start);
      points.add(sound.start + spanDuration(sound));
    }
    return [...points].filter((at) => at > time && (!gap || at <= gap.end)).map((at) => at - time);
  }, [edges, sequence, track, time, gap]);
  const length = range.end - range.start;
  const aligned = snapTimelineTime(length, trimTargets, 0.5e-6).candidate !== null;
  const options = [
    { value: 'cursor', label: translate('gallery.videoReview.insertCursor') },
    { value: 'start', label: translate('gallery.videoReview.insertBeginning') },
    ...(track && end > 0 && end < total
      ? [{ value: 'track', label: translate('gallery.videoReview.insertTrackEnd') }]
      : []),
    { value: 'end', label: translate('gallery.videoReview.insertProjectEnd') },
    ...gaps.map((g) => ({
      value: 'gap-' + g.start,
      label:
        translate('gallery.videoReview.insertGap') +
        ' · ' +
        formatPreciseTime(g.start) +
        ' – ' +
        formatPreciseTime(g.end),
    })),
    ...(point.kind === 'custom'
      ? [{ value: 'custom', label: translate('gallery.videoReview.insertCustom') }]
      : []),
  ];
  function choose(value: string) {
    const found = gaps.find((g) => 'gap-' + g.start === value);
    if (found) setPoint({ kind: 'gap', gap: found });
    else if (value === 'start' || value === 'end' || value === 'track' || value === 'cursor')
      setPoint({ kind: value });
  }
  function place(next: number, exact = false) {
    setPoint({ kind: 'custom', exact, time: Math.min(total, Math.max(0, next)) });
  }
  function pointer(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (disabled || !bounds.width) return;
    const raw = ((event.clientX - bounds.left) / bounds.width) * total;
    const snapped = snapTimelineTime(raw, edges, (SNAP_THRESHOLD_PX * total) / bounds.width);
    place(event.altKey ? raw : snapped.time, event.altKey || snapped.candidate !== null);
  }
  const label = translate('gallery.videoReview.insertWhere');
  const layer = monitor?.lane.current;
  const marker =
    layer && total > 0
      ? createPortal(
          <div
            className="review-insert-axis"
            role="slider"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={time}
            aria-valuetext={formatPreciseTime(time)}
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled}
            onPointerDown={(event) => {
              if (event.button !== 0 || disabled) return;
              event.stopPropagation();
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              pointer(event);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) pointer(event);
            }}
            onKeyDown={(event) => {
              if (disabled) return;
              if (event.key === 'ArrowLeft') place(time - frame, true);
              else if (event.key === 'ArrowRight') place(time + frame, true);
              else if (event.key === 'Home') place(0, true);
              else if (event.key === 'End') place(total, true);
              else if (event.key === 'Escape') onBack();
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <span
              className="review-insert-span"
              data-aligned={aligned ? 'true' : undefined}
              data-overflow={time + length > total + 0.5e-6 ? 'true' : undefined}
              style={{
                left: (time / total) * 100 + '%',
                width: (Math.min(total - time, range.end - range.start) / total) * 100 + '%',
              }}
            />
            <span
              className="review-insert-pin"
              style={{ left: 'clamp(0px, ' + (time / total) * 100 + '%, 100% - 2px)' }}
            />
          </div>,
          layer
        )
      : null;
  return {
    time,
    range,
    limit,
    trimTargets,
    marker,
    changeTrack: () => {
      if (point.kind === 'gap') place(point.gap.start);
    },
    select:
      total > 0 ? (
        <ProductSelect
          controlSize="sm"
          aria-label={label}
          disabled={disabled}
          menuWidth={310}
          value={gap ? 'gap-' + gap.start : point.kind}
          options={options}
          onChange={choose}
        />
      ) : null,
  };
}
