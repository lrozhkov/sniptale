import type { QuickEditSimpleEditConflict } from '../../features/video/review/advanced/effective';
import { nearestReviewBoundary } from '../../features/video/review/cuts';
import {
  clipEnd,
  endsAt,
  prepareTrackClock,
  spanDuration,
  spanSegments,
} from '../../features/video/review/montage/clock';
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

/** Scale only material. A hold always keeps its own wall time. */
export function sequenceSpeedPieces(track: SequenceTrack, range: SequenceRange, rate: number) {
  return track.clips.flatMap((clip) => {
    if (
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
      after += (end - start) * (part.kind === 'freeze' ? 1 : part.rate / rate);
    }
    return [{ clip, before, after }];
  });
}

/** Only explicit ranges can change material. A selection may cross a direct seam. */
export function sequenceEditRange(
  kind: 'speed' | 'cut' | 'background',
  track: SequenceTrack,
  duration: number,
  anchor: ReviewAnchor
) {
  if (track.locked || anchor.kind !== 'range' || anchor.end > duration) return;
  const requested = reviewInsertionRange({
    time: anchor.start,
    duration,
    seconds: anchor.end - anchor.start,
    range: anchor,
  });
  if (!requested) return;
  const { start, end } = requested;
  if (kind === 'speed') {
    if (!sequenceSpeedPieces(track, requested, 1).length) return;
  } else {
    let edge = start;
    for (const item of prepareTrackClock(track.clips).entries) {
      if (item.end <= start || item.clip.start >= end) continue;
      if (item.clip.cut || item.clip.start > edge) return;
      edge = item.end;
    }
    if (
      edge < end ||
      track.clips.some(
        (clip) => clip.cut?.mode === 'ripple' && clip.start > start && clip.start < end
      )
    )
      return;
  }
  return { start, end };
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
    if (!entry || entry.clip.cut || entry.clip.start === time)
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
    const sourceTime = clip.sourceStart + (time - clip.start) * clip.rate;
    const snapped = nearestReviewBoundary(sourceTime, [clip.sourceStart, ...keys, clip.sourceEnd]);
    const result =
      snapped === clip.sourceEnd
        ? entry.end
        : clip.start + (snapped - clip.sourceStart) / clip.rate;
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
