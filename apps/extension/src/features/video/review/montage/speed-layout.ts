import { sameSpeedMotion, type SpeedRamp, type StoredSpeedRamp } from '../speed-ramp';
import { reviewSegmentResultTime, reviewSegmentSourceTime } from '../time-segment';
import { clipEnd, endsAt, spanDuration, spanSegments } from './clock';
import type { SequenceClip, SequenceRange, SequenceTrack } from './model';
import { MIN_SEQUENCE_RATE, MAX_SEQUENCE_RATE } from '../speed';

export type SpeedSpacing = 'ripple' | 'free' | 'shift' | 'overwrite';
export type SpeedChange = {
  range: SequenceRange;
  rate: number;
  ramp?: StoredSpeedRamp;
  spacing?: SpeedSpacing;
  anchorEnd?: true;
  audio?: 'speed' | 'mute';
};
type Edge = 'start' | 'end';

function motionLength(clip: SequenceClip) {
  return clip.ramp
    ? clip.ramp.windowEnd - clip.ramp.windowStart
    : (clip.sourceEnd - clip.sourceStart) / clip.rate;
}

/** The dragged edge can use empty time, never an adjacent clip's material. */
export function minimumClipRate(
  track: SequenceTrack,
  clip: SequenceClip,
  edge: Edge,
  spacing: SpeedSpacing
) {
  const index = track.clips.findIndex((item) => item.id === clip.id);
  const material = clip.sourceEnd - clip.sourceStart;
  if (index < 0 || !material) return clip.rate;
  const previous = track.clips[index - 1],
    next = track.clips[index + 1];
  let room = Infinity;
  if (edge === 'start') {
    const limit =
      spacing === 'overwrite'
        ? 0
        : spacing === 'shift'
          ? track.clips.slice(0, index).reduce((sum, item) => sum + clipEnd(item) - item.start, 0)
          : previous
            ? clipEnd(previous)
            : 0;
    room = spacing === 'ripple' ? track.clips[0]!.start : clip.start - limit;
  } else if (spacing === 'free' && next) room = next.start - clipEnd(clip);
  if (spacing === 'overwrite') {
    const protectedClip =
      edge === 'start'
        ? track.clips.slice(0, index).findLast((item) => !!item.cut)
        : track.clips.slice(index + 1).find((item) => !!item.cut);
    if (protectedClip)
      room =
        edge === 'start'
          ? clip.start - clipEnd(protectedClip)
          : protectedClip.start - clipEnd(clip);
  }
  if (room <= 0 && !clip.ramp) return clip.rate;
  return Math.max(MIN_SEQUENCE_RATE, material / (motionLength(clip) + Math.max(0, room)));
}

export function stretchRate(
  track: SequenceTrack,
  clip: SequenceClip,
  edge: Edge,
  delta: number,
  spacing: SpeedSpacing
) {
  const material = clip.sourceEnd - clip.sourceStart;
  if (!material || !delta) return clip.rate;
  const length = Math.max(
    material / MAX_SEQUENCE_RATE,
    motionLength(clip) + (edge === 'start' ? -delta : delta)
  );
  return Math.min(
    MAX_SEQUENCE_RATE,
    Math.max(minimumClipRate(track, clip, edge, spacing), material / length)
  );
}

/** A local time map keeps holds in wall seconds and all moving samples on the same source frame. */
function clipClock(before: SequenceClip, after: SequenceClip) {
  if (sameSpeedMotion(before, after)) return (time: number) => time + (after.start - before.start);
  const input = spanSegments(before),
    output = spanSegments(after);
  return (time: number) => {
    if (time <= before.start) return after.start;
    if (time >= clipEnd(before)) return clipEnd(after);
    const index = input.findIndex((part) => time < part.resultEnd);
    if (index < 0) return clipEnd(after);
    const part = input[index]!;
    const next = output[index]!;
    if (part.kind === 'freeze') return next.resultStart + (time - part.resultStart);
    if (!part.ramp && !next.ramp)
      return next.resultStart + (time - part.resultStart) * (before.rate / after.rate);
    const source = reviewSegmentSourceTime(part, time);
    return reviewSegmentResultTime(
      next,
      Math.min(next.sourceEnd, Math.max(next.sourceStart, source))
    );
  };
}

/** Pack from the fixed edge outwards. A gap absorbs the displacement before it reaches another clip. */
export function speedLayout(
  track: SequenceTrack,
  affected: ReadonlySet<string>,
  rate: number,
  anchorEnd: boolean,
  spacing: SpeedSpacing,
  selected: ReadonlySet<string> = affected,
  motion?: SpeedRamp,
  recordingEdge?: number
) {
  const originals = track.clips;
  const clips = originals.map((clip) => {
    if (!affected.has(clip.id)) return clip;
    const changed = { ...clip, rate };
    if (motion) changed.ramp = motion.store(clip.sourceStart, clip.sourceEnd);
    else delete changed.ramp;
    return changed;
  });
  let count = 0,
    shift = 0;
  // The selected block keeps all its pieces. Only the outer edge can erase a neighbour.
  const overwrite = spacing === 'overwrite';
  const first = overwrite ? originals.findIndex((clip) => selected.has(clip.id)) : 0;
  const last = overwrite
    ? originals.findLastIndex((clip) => selected.has(clip.id))
    : originals.length - 1;
  const removed: { clip: SequenceClip; start: number; end: number }[] = [];
  let limit = anchorEnd ? Infinity : 0;
  let displacement = 0;
  for (let n = 0; n < clips.length; n++) {
    const i = anchorEnd ? clips.length - 1 - n : n;
    if (i < first || i > last) continue;
    const old = originals[i]!,
      clip = clips[i]!;
    const length = clip.cut?.mode === 'ripple' ? 0 : spanDuration(clip);
    const delta = length - (old.cut?.mode === 'ripple' ? 0 : spanDuration(old));
    const previous = originals[i + (anchorEnd ? 1 : -1)];
    // Splits of the same selection stay contiguous even when the new interval shrinks.
    const inside =
      !!previous &&
      selected.has(old.id) &&
      selected.has(previous.id) &&
      (spacing === 'ripple' ||
        recordingEdge !== undefined ||
        !!motion ||
        !!old.ramp ||
        !!previous.ramp) &&
      (anchorEnd ? endsAt(old, previous.start) : endsAt(previous, old.start));
    // A partial recording's fixed edge is inside the display edit, so it moves on that clock.
    const aligned = recordingEdge !== undefined && selected.has(old.id) && !inside;
    const fixed = aligned
      ? anchorEnd
        ? recordingEdge - length
        : recordingEdge
      : anchorEnd
        ? old.start - delta
        : old.start;
    let start = fixed;
    if (inside) start = anchorEnd ? limit - length : limit;
    else if (spacing === 'ripple') start += displacement;
    else if (anchorEnd && start + length > limit && !endsAt({ ...clip, start }, limit))
      start = limit - length;
    else if (!anchorEnd && i > 0 && start < limit && !endsAt(clips[i - 1]!, start)) start = limit;
    if (start !== fixed && !inside) {
      if (spacing === 'free') throw new RangeError('occupied-clip');
      if (overwrite && clip.cut) throw new RangeError('occupied-cut');
      count++;
      if (Math.abs(start - fixed) > Math.abs(shift)) shift = start - fixed;
    }
    if (start < 0 && Math.abs(start) <= 8 * Number.EPSILON * Math.max(1, clipEnd(old))) start = 0;
    if (start < 0) throw new RangeError('invalid-placement');
    if (start !== clip.start) clips[i] = { ...clip, start };
    limit = anchorEnd ? start : clipEnd(clips[i]!);
    if (affected.has(clip.id))
      displacement = anchorEnd ? start - old.start : endsAt(old, limit) ? 0 : limit - clipEnd(old);
  }
  if (overwrite && first >= 0) {
    const from = anchorEnd ? clips[first]!.start : clipEnd(originals[last]!);
    const to = anchorEnd ? originals[first]!.start : clipEnd(clips[last]!);
    if (to > from)
      for (const [index, clip] of originals.entries()) {
        if (index >= first && index <= last) continue;
        if (
          clip.cut?.mode === 'ripple' &&
          (anchorEnd
            ? clip.start > from && clip.start <= to
            : clip.start >= from && clip.start < to)
        )
          throw new RangeError('occupied-cut');
        if (
          clip.start >= to ||
          clipEnd(clip) <= from ||
          endsAt(clip, from) ||
          (!anchorEnd && endsAt(clips[last]!, clip.start))
        )
          continue;
        if (clip.cut) throw new RangeError('occupied-cut');
        const start =
          !anchorEnd && endsAt(originals[last]!, clip.start)
            ? clip.start
            : Math.max(from, clip.start);
        const end = endsAt(clip, to) ? clipEnd(clip) : Math.min(to, clipEnd(clip));
        if (end > start) removed.push({ clip, start, end });
      }
  }
  const clocks = new Map<string, (time: number) => number>();
  for (const [index, old] of originals.entries()) {
    const clip = clips[index]!;
    const same = sameSpeedMotion(old, clip);
    if (clip.start === old.start && same) continue;
    const project = clipClock(old, clip);
    clocks.set(old.id, project);
    if (clip.followers && !same)
      clips[index] = {
        ...clip,
        followers: clip.followers.map((link) => ({
          ...link,
          at: Math.max(0, project(old.start + link.at) - clip.start),
        })),
      };
  }
  function map(time: number, edge: Edge) {
    let lo = 0,
      hi = originals.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const start = originals[mid]!.start;
      if (start < time || (edge === 'start' && start === time)) lo = mid + 1;
      else hi = mid;
    }
    const owner = originals[lo - 1];
    if (!owner || time > clipEnd(owner) || (edge === 'start' && time === clipEnd(owner))) {
      if (spacing !== 'ripple') return time;
      if (anchorEnd) return originals[lo] ? time + (clips[lo]!.start - originals[lo]!.start) : time;
      return owner ? time + (clipEnd(clips[lo - 1]!) - clipEnd(owner)) : time;
    }
    return clocks.get(owner.id)?.(time) ?? time;
  }
  // Project-bound styles keep their clock. Never discard an effect to make a speed edit fit.
  for (const ranges of [track.styles, track.gains, track.hidden]) {
    let end = 0;
    for (const range of ranges) {
      const fixed = 'binding' in range && range.binding === 'timeline';
      const left = fixed ? range.start : map(range.start, 'start');
      const right = fixed ? range.end : map(range.end, 'end');
      if (left < end || right <= left) throw new RangeError('occupied-effect');
      end = right;
    }
  }
  let previous = -Infinity;
  for (const key of track.positions) {
    const time = map(key.time, 'start');
    if (time <= previous) throw new RangeError('occupied-effect');
    previous = time;
  }
  return { clips, clocks, map, shift, count, spacing, removed };
}

export type SpeedLayout = ReturnType<typeof speedLayout>;
