import { SpeedRamp, type StoredSpeedRamp } from '../../features/video/review/speed-ramp';
import {
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
} from '../../features/video/review/time-segment';
import type { QuickEditSimpleEditConflict } from '../../features/video/review/advanced/effective';
import { nearestReviewBoundary } from '../../features/video/review/cuts';
import {
  clipEnd,
  endsAt,
  prepareTrackClock,
  spanDuration,
  spanSegments,
} from '../../features/video/review/montage/clock';
import {
  discardRanges,
  rippleRanges,
  rangeSpeedMotion,
} from '../../features/video/review/montage/clips';
import { editSequence, type SequenceCommand } from '../../features/video/review/montage/commands';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceRange,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { resultToAuthoredTime } from '../../features/video/review/montage/output';
import type { ReviewAnchor } from '../../features/video/review/types';
import { reviewInsertionRange } from './range-placement';

/** Both moved and removed clips can leave space between displayed clip edges. */
export function sequenceGapAt(track: SequenceTrack, time: number) {
  let start = 0;
  for (const clip of track.clips) {
    if (clip.cut?.mode === 'ripple') continue;
    if (clip.start > time) return time >= start ? { start, end: clip.start } : undefined;
    start = Math.max(start, clipEnd(clip));
  }
  const end = track.gaps?.at(-1)?.end ?? start;
  if (time >= start && time < end) return { start, end };
}

/** Both cut controls and the timeline use these same half-open intersections. */
export function intervalImpact(track: SequenceTrack, range: SequenceRange) {
  const spans = rippleRanges(track, range);
  const footage = discardRanges(track, range);
  const duration = (parts: SequenceRange[]) =>
    parts.reduce((seconds, part) => seconds + (part.end - part.start), 0);
  const removed = duration(spans);
  const cleared = duration(footage);
  const start = spans[0]?.start ?? range.start;
  const end = spans.at(-1)?.end ?? range.end;
  const affected = track.clips.filter(
    (clip) => !clip.cut && clipEnd(clip) > start && !endsAt(clip, start)
  );
  const later = affected.filter((clip) => clipEnd(clip) > end && !endsAt(clip, end));
  const touched = affected.filter((clip) => clip.start < end);
  return { spans, footage, removed, cleared, start, end, later, touched };
}

/** Scale only material. A hold always keeps its own wall time. */
export function sequenceSpeedPieces(
  track: SequenceTrack,
  range: SequenceRange,
  rate: number,
  stored?: StoredSpeedRamp
) {
  const bounds =
    stored && (stored.windowStart !== 0 || stored.windowEnd !== stored.seconds)
      ? rangeSpeedMotion(track, range)
      : stored;
  if (stored && !bounds) throw new RangeError('discontinuous-motion');
  const motion =
    stored && bounds && SpeedRamp.restore(stored, rate, bounds.sourceStart, bounds.sourceEnd);
  return track.clips.flatMap((clip) => {
    if (
      clip.still ||
      clip.cut ||
      clip.start >= range.end ||
      clipEnd(clip) <= range.start ||
      endsAt(clip, range.start)
    )
      return [];
    let before = 0;
    let after = 0;
    for (const part of spanSegments(clip)) {
      const start = Math.max(range.start, part.resultStart);
      const end = Math.min(range.end, part.resultEnd);
      if (end <= start) continue;
      before += end - start;
      if (part.kind === 'freeze') after += end - start;
      else {
        const a =
          start === part.resultStart ? part.sourceStart : reviewSegmentSourceTime(part, start);
        const b = end === part.resultEnd ? part.sourceEnd : reviewSegmentSourceTime(part, end);
        after += motion ? motion.window(a, b).duration : (b - a) / rate;
      }
    }
    return [{ clip, before, after }];
  });
}

/** Ripple removes elapsed time. Clearing in place requires visible material. */
export function sequenceEditRange(
  kind: 'speed' | 'cut' | 'background',
  track: SequenceTrack,
  duration: number,
  anchor: ReviewAnchor
) {
  if (
    track.locked ||
    anchor.kind !== 'range' ||
    !Number.isFinite(anchor.start) ||
    !Number.isFinite(anchor.end) ||
    anchor.start < 0 ||
    anchor.start >= anchor.end
  )
    return;
  if (kind !== 'speed') {
    const spans = kind === 'cut' ? rippleRanges(track, anchor) : discardRanges(track, anchor);
    if (!spans.length) return;
    return { start: spans[0]!.start, end: spans.at(-1)!.end };
  }
  if (anchor.end > duration) return;
  const requested = reviewInsertionRange({
    time: anchor.start,
    duration,
    seconds: anchor.end - anchor.start,
    range: anchor,
  });
  if (!requested || !sequenceSpeedPieces(track, requested, 1).length) return;
  return { start: requested.start, end: requested.end };
}

/** Resolve each endpoint in its own file, then restore the authored side of a suppressed hold. */
export async function sequenceBasicRange(
  displayed: SequenceTrack,
  original: SequenceTrack,
  requested: SequenceRange,
  read: (sourceId: string) => Promise<readonly number[]>
) {
  const clock = prepareTrackClock(displayed.clips);
  const indices = new Map<string, Promise<readonly number[]>>();
  async function snap(time: number, edge: 'start' | 'end') {
    const entry = clock.entryAt(time);
    if (!entry || entry.clip.still || entry.clip.cut || entry.clip.start === time)
      return resultToAuthoredTime(original, time, edge);
    const { clip } = entry;
    let index = indices.get(clip.sourceId);
    if (!index) {
      index = read(clip.sourceId);
      indices.set(clip.sourceId, index);
    }
    const boundaries = await index;
    if (!boundaries.length) throw new RangeError('missing-boundaries');
    const keys = boundaries
      .map((key) => key + (clip.syncOffset ?? 0))
      .filter((key) => key > clip.sourceStart && key < clip.sourceEnd);
    const segments = spanSegments(clip);
    const part = segments.find(
      (p) => p.kind !== 'freeze' && p.resultStart <= time && p.resultEnd >= time
    );
    if (!part) throw new RangeError('missing-boundaries');
    const sourceTime = reviewSegmentSourceTime(part, time);
    const snapped = nearestReviewBoundary(sourceTime, [clip.sourceStart, ...keys, clip.sourceEnd]);
    const result =
      snapped === clip.sourceEnd
        ? entry.end
        : reviewSegmentResultTime(
            segments.find(
              (p) => p.kind !== 'freeze' && p.sourceStart <= snapped && p.sourceEnd >= snapped
            ) ?? part,
            snapped
          );
    return resultToAuthoredTime(original, result, edge);
  }
  const [start, end] = await Promise.all([
    snap(requested.start, 'start'),
    snap(requested.end, 'end'),
  ]);
  if (!(start < end)) throw new RangeError('invalid-range');
  return { start, end };
}

export function sequenceCutRange(track: SequenceTrack, cutId: string) {
  const clips = track.clips.filter((clip) => clip.cut?.id === cutId);
  const first = clips[0];
  if (!first) throw new RangeError('missing-cut');
  return {
    start: first.start,
    end: clips.reduce((end, clip) => end + spanDuration(clip), first.start),
  };
}

/** One command may affect hidden advanced items even when it visibly changes one track only. */
export function sequenceSimpleConflict(
  sequence: ReviewSequence,
  command: SequenceCommand
): QuickEditSimpleEditConflict | null {
  if (
    command.kind === 'cut' &&
    sequence.tracks
      .find((track) => track.id === command.trackId)
      ?.clips.some(
        (clip) =>
          !clip.cut &&
          !clip.still &&
          clip.holds.length &&
          spanSegments(clip).some(
            (part) =>
              part.kind === 'freeze' &&
              part.resultStart < command.range.end &&
              part.resultEnd > command.range.start
          )
      )
  )
    return 'hidden-freeze';
  const after = editSequence(sequence, command, () => crypto.randomUUID());
  for (const track of sequence.tracks) {
    const next = after.tracks.find((item) => item.id === track.id);
    if (!next || next === track) continue;
    if (next.joins.length < track.joins.length) return 'hidden-cut-transition';
    if (
      next.styles.length < track.styles.length ||
      next.positions.length < track.positions.length ||
      next.gains.length < track.gains.length ||
      next.hidden.length < track.hidden.length
    )
      return 'hidden-advanced-item';
  }
  return null;
}

export function sequenceCutMarks(track: SequenceTrack) {
  const marks = new Map<string, { first: SequenceClip; duration: number }>();
  for (const clip of track.clips) {
    if (!clip.cut) continue;
    const mark = marks.get(clip.cut.id) ?? { first: clip, duration: 0 };
    mark.duration += spanDuration(clip);
    marks.set(clip.cut.id, mark);
  }
  return [...marks.values()];
}
