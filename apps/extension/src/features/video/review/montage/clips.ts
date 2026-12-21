import { STILL_CLIP_SECONDS } from './model';
import { MIN_SEQUENCE_RATE, MAX_SEQUENCE_RATE } from '../speed';
import { reviewSegmentAtResult, reviewSegmentSourceTime } from '../timeline';
import { clipEnd, endsAt, spanDuration, spanSegments } from './clock';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceHold,
  SequenceIds,
  SequenceMediaSpan,
  SequenceRange,
  SequenceSource,
  SequenceTrack,
} from './model';

interface InsertionIdentity {
  clipId: string;
  occurrenceId: string;
}

/** All entries including the very first screen start with the same full-length clip. */
function material(source: SequenceSource, start: number, ids: InsertionIdentity): SequenceClip {
  return {
    id: ids.clipId,
    occurrenceId: ids.occurrenceId,
    sourceId: source.id,
    start,
    sourceStart: 0,
    sourceEnd: source.duration,
    rate: 1,
    holds: [],
  };
}

/** A new lane has no duration until material is placed on it. */
export function videoTrack(id: string, clip?: SequenceClip): SequenceTrack {
  return {
    id,
    locked: false,
    visible: true,
    clips: clip ? [clip] : [],
    joins: [],
    styles: [],
    appearance: { background: { enabled: false } },
    position: { layout: { kind: 'full' }, placement: { x: 0, y: 0, width: 1, height: 1 } },
    positions: [],
    hidden: [],
    audio: { muted: false, volume: 1 },
    gains: [],
  };
}

export function createSequence(
  source: SequenceSource,
  ids: InsertionIdentity & { trackId: string }
): ReviewSequence {
  return {
    sources: [source],
    tracks: [videoTrack(ids.trackId, material(source, 0, ids))],
    sounds: [],
    backgrounds: [],
  };
}

/** Split at an output instant. Both pieces reference the original occurrence and physical sample. */
export function splitAt<T extends SequenceMediaSpan & Pick<SequenceClip, 'id' | 'cut'>>(
  clip: T,
  time: number,
  ids: SequenceIds
): [T, T] {
  if (clip.cut || !(clip.start < time && time < clipEnd(clip)))
    throw new RangeError('split-outside-clip');
  const segments = spanSegments(clip);
  const part = reviewSegmentAtResult(segments, time);
  if (!part) throw new RangeError('split-outside-clip');
  const boundary = part.kind === 'freeze' ? part.sourceStart : reviewSegmentSourceTime(part, time);
  const before: SequenceHold[] = [];
  const after: SequenceHold[] = [];
  let index = 0;
  for (const segment of segments) {
    if (segment.kind !== 'freeze') continue;
    const hold = clip.holds[index++]!;
    if (segment.resultEnd <= time) before.push(hold);
    else if (segment.resultStart >= time) after.push(hold);
    else {
      const duration = time - segment.resultStart;
      const { id, offset } = hold.origin ?? { id: hold.id, offset: 0 };
      before.push({ ...hold, duration });
      after.push({
        ...hold,
        id: ids(),
        origin: { id, offset: offset + duration },
        duration: segment.resultEnd - time,
      });
    }
  }
  return [
    { ...clip, sourceEnd: boundary, holds: before },
    { ...clip, id: ids(), start: time, sourceStart: boundary, holds: after },
  ];
}

/** The outgoing join belongs to the new right half. The split itself is always direct. */
export function divideClip(
  track: SequenceTrack,
  clipId: string,
  time: number,
  ids: SequenceIds
): SequenceTrack {
  const index = track.clips.findIndex((clip) => clip.id === clipId);
  const target = track.clips[index];
  if (!target) throw new RangeError('missing-clip');
  const [left, right] = splitAt(target, time, ids);
  return {
    ...track,
    clips: [...track.clips.slice(0, index), left, right, ...track.clips.slice(index + 1)],
    joins: track.joins.map((join) =>
      join.leftId === clipId ? { ...join, leftId: right.id } : join
    ),
  };
}

type MapPoint = (time: number, edge: 'start' | 'end') => number;

function retime<T extends SequenceRange>(items: readonly T[], project: MapPoint): T[] {
  return items
    .map((item) => ({
      ...item,
      start: project(item.start, 'start'),
      end: project(item.end, 'end'),
    }))
    .filter((item) => item.start < item.end);
}

/** Apply one projection to all track-local clocks, including intervals spanning several edits. */
export function retimeTrack(track: SequenceTrack, project: MapPoint): SequenceTrack {
  const styles = track.styles.flatMap((style) => {
    if (style.binding === 'timeline') return [style];
    const start = project(style.start, 'start');
    const end = project(style.end, 'end');
    return start < end ? [{ ...style, start, end }] : [];
  });
  return {
    ...track,
    clips: track.clips.map((clip) => ({ ...clip, start: project(clip.start, 'start') })),
    ...(track.gaps ? { gaps: retime(track.gaps, project) } : {}),
    styles: styles.sort((a, b) => a.start - b.start),
    gains: retime(track.gains, project),
    hidden: retime(track.hidden, project),
    positions: track.positions.map((key) => ({ ...key, time: project(key.time, 'start') })),
  };
}

function order(a: SequenceClip, b: SequenceClip) {
  return a.start - b.start || clipEnd(a) - clipEnd(b);
}

/** A style can bridge a new clip. Source silence and hidden pixels stay with the two old halves. */
function openSpace(track: SequenceTrack, time: number, duration: number, ids: SequenceIds) {
  const crosses = (item: SequenceRange) => item.start < time && time < item.end;
  const gains = track.gains.flatMap((item) =>
    crosses(item)
      ? [
          { ...item, end: time, phaseOut: (item.phaseOut ?? 0) + (item.end - time) },
          { ...item, id: ids(), start: time, phaseIn: (item.phaseIn ?? 0) + (time - item.start) },
        ]
      : [item]
  );
  const hidden = track.hidden.flatMap((item) =>
    crosses(item)
      ? [
          { start: item.start, end: time },
          { start: time, end: item.end },
        ]
      : [item]
  );
  return retimeTrack({ ...track, gains, hidden }, (at, edge) =>
    at > time || (at === time && edge === 'start') ? at + duration : at
  );
}

export function insideSavedCut(track: SequenceTrack, time: number) {
  return track.clips.some(
    (item, index) =>
      !!item.cut &&
      item.start <= time &&
      time < clipEnd(item) &&
      !endsAt(item, time) &&
      (item.start < time || track.clips[index - 1]?.cut?.id === item.cut.id)
  );
}

/** Reserve the entire insertion at once, even when it contains gaps and many clips. */
export function reserveClipSpace(
  track: SequenceTrack,
  time: number,
  duration: number,
  ripple: boolean,
  ids: SequenceIds
) {
  const crossing = track.clips.find(
    (item) => item.start < time && time < clipEnd(item) && !endsAt(item, time)
  );
  if (crossing && !ripple) throw new RangeError('occupied-clip');
  const split = crossing ? divideClip(track, crossing.id, time, ids) : track;
  return ripple ? openSpace(split, time, duration, ids) : split;
}

/** Insert into a gap or open a space. An exact boundary never creates a zero-length half. */
function insert(track: SequenceTrack, clip: SequenceClip, ripple: boolean, ids: SequenceIds) {
  const shifted = reserveClipSpace(track, clip.start, spanDuration(clip), ripple, ids);
  return { ...shifted, clips: [...shifted.clips, clip].sort(order) };
}

export function insertMaterial(
  track: SequenceTrack | undefined,
  source: SequenceSource,
  target: {
    trackId: string;
    time: number;
    ripple: boolean;
    still?: true;
    insertRange?: SequenceRange;
  },
  ids: SequenceIds
): SequenceTrack {
  const clip = material(source, target.time, { clipId: ids(), occurrenceId: ids() });
  const range = target.insertRange;
  if (
    range &&
    !(
      range.start >= 0 &&
      range.end > range.start &&
      (target.still ? range.start === 0 && range.end <= 172800 : range.end <= source.duration)
    )
  )
    throw new RangeError('invalid-insert-range');
  if (target.still) {
    if (source.hasAudio) throw new RangeError('invalid-still');
    clip.still = true;
    clip.sourceEnd = 0;
    clip.holds = stillHolds(
      range?.end ?? STILL_CLIP_SECONDS,
      Math.min(source.duration, 1 / 30),
      ids
    );
  } else if (range) {
    clip.sourceStart = range.start;
    clip.sourceEnd = range.end;
  }
  return track
    ? placeClip(track, clip, clip.start, false, target.ripple, ids)
    : videoTrack(target.trackId, clip);
}

function stillHolds(seconds: number, frameDuration: number, ids: SequenceIds) {
  const holds: SequenceHold[] = [];
  for (let remaining = seconds; remaining > 0; remaining -= 600) {
    holds.push({
      id: ids(),
      at: 0,
      frameTime: 0,
      frameDuration,
      duration: Math.min(600, remaining),
      shiftCamera: false,
      shiftAudio: false,
    });
  }
  return holds;
}

export function duplicateClip(
  clip: SequenceClip,
  time: number,
  ids: SequenceIds,
  occurrenceId?: string
): SequenceClip {
  return {
    ...clip,
    id: ids(),
    occurrenceId: occurrenceId ?? ids(),
    start: time,
    holds: clip.holds.map((hold) => ({
      ...hold,
      id: ids(),
      origin: hold.origin ?? { id: hold.id, offset: 0 },
    })),
    ...(clip.bindings
      ? { bindings: clip.bindings.map((binding) => ({ ...binding, id: ids() })) }
      : {}),
  };
}

/** Consume free space before shifting the first affected clip and its successors. */
export function insertionSpace(track: SequenceTrack, time: number, duration: number) {
  const next = track.clips.find((item) => clipEnd(item) > time && !endsAt(item, time));
  if (!next || next.start >= time + duration) return { at: time, shift: 0 };
  if (next.start <= time) return { at: time, shift: duration };
  return { at: next.start, shift: time + duration - next.start };
}

export function placeClip(
  track: SequenceTrack,
  clip: SequenceClip,
  time: number,
  copy: boolean,
  ripple: boolean,
  ids: SequenceIds
) {
  const moved = copy ? duplicateClip(clip, time, ids) : { ...clip, start: time };
  if (!copy && ripple) {
    const { at, shift } = insertionSpace(track, time, spanDuration(moved));
    if (at > time && !endsAt(moved, at)) {
      const shifted = openSpace(track, at, shift, ids);
      return insert(shifted, moved, false, ids);
    }
  }
  return insert(track, moved, ripple, ids);
}

function touches(clip: SequenceClip, range: SequenceRange) {
  return clip.start < range.end && clipEnd(clip) > range.start && !endsAt(clip, range.start);
}

function partition(
  track: SequenceTrack,
  range: SequenceRange,
  ids: SequenceIds,
  affected: (clip: SequenceClip) => boolean
) {
  if (!(range.start >= 0 && range.end > range.start && Number.isFinite(range.end))) {
    throw new RangeError('invalid-range');
  }
  let split = track;
  for (const edge of [range.start, range.end]) {
    const crossing = split.clips.find(
      (clip) => clip.start < edge && edge < clipEnd(clip) && !endsAt(clip, edge)
    );
    if (crossing && affected(crossing)) split = divideClip(split, crossing.id, edge, ids);
  }
  return split;
}

/** Preserve every hole and hold. Map positions from the unmodified track exactly once. */
function rateProjection(
  clips: readonly SequenceClip[],
  affected: ReadonlySet<string>,
  rate: number
) {
  const segments = clips.filter((clip) => affected.has(clip.id)).flatMap(spanSegments);
  const changes: { start: number; end: number; factor: number; delta: number }[] = [];
  let delta = 0;
  for (const part of segments) {
    if (part.kind === 'freeze') continue;
    const start = part.resultStart;
    const end = part.resultEnd;
    const factor = part.rate / rate;
    changes.push({ start, end, factor, delta });
    delta += (end - start) * (factor - 1);
  }
  return (time: number) => {
    let lo = 0;
    let hi = changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (changes[mid]!.end <= time) lo = mid + 1;
      else hi = mid;
    }
    const change = changes[lo];
    if (!change) return time + delta;
    return time + change.delta + Math.max(0, time - change.start) * (change.factor - 1);
  };
}

function stretchClipStart(clip: SequenceClip, rate: number) {
  const material = clip.sourceEnd - clip.sourceStart;
  const start = clip.start + (material / clip.rate - material / rate);
  // Three arithmetic operations can put an exact origin a few ULPs before zero.
  return Math.abs(start) <= 4 * Number.EPSILON * (clip.start + material / clip.rate) ? 0 : start;
}

// A left extension can move a control past an earlier one in the preceding gap.
// Check the same projection before preview and commit, before retime removes empty spans.
function leftStretchMap(track: SequenceTrack, clip: SequenceClip, rate: number): MapPoint | null {
  const start = stretchClipStart(clip, rate);
  const end = clipEnd(clip);
  const offset = start - clip.start;
  const project = rateProjection([clip], new Set([clip.id]), rate);
  const map: MapPoint = (time, edge) => {
    if (time >= end || time < clip.start || (time === clip.start && edge === 'end')) return time;
    return time === clip.start ? start : project(time) + offset;
  };
  if (offset >= 0) return map;
  for (const ranges of [track.styles, track.gains, track.hidden]) {
    let previous = 0;
    for (const item of ranges) {
      const left = map(item.start, 'start');
      const right = map(item.end, 'end');
      if (left < previous || left >= right) return null;
      previous = right;
    }
  }
  let previous = -Infinity;
  for (const key of track.positions) {
    const time = map(key.time, 'start');
    if (time <= previous) return null;
    previous = time;
  }
  return map;
}

/** Stretch only moving material. A freeze retains its duration in project seconds. */
export function stretchClip(
  track: SequenceTrack,
  clip: SequenceClip,
  edge: 'start' | 'end',
  delta: number
): SequenceClip | null {
  const material = clip.sourceEnd - clip.sourceStart;
  if (!material || !delta) return clip;
  const seconds = material / clip.rate;
  const previous = edge === 'start' ? track.clips[track.clips.indexOf(clip) - 1] : undefined;
  const available = Math.max(0, clip.start - (previous ? clipEnd(previous) : 0));
  const change = edge === 'start' ? Math.min(-delta, available) : delta;
  if (!change) return clip;
  const duration = Math.max(material / MAX_SEQUENCE_RATE, seconds + change);
  const rate = Math.min(MAX_SEQUENCE_RATE, Math.max(MIN_SEQUENCE_RATE, material / duration));
  const start = edge === 'start' ? stretchClipStart(clip, rate) : clip.start;
  if (start < clip.start && !leftStretchMap(track, clip, rate)) return null;
  return { ...clip, start, rate };
}

export function changeSpeed(
  track: SequenceTrack,
  range: SequenceRange,
  rate: SequenceClip['rate'],
  ids: SequenceIds,
  sound?: { mode: 'speed' | 'mute'; sources: ReadonlySet<string> },
  anchorEnd = false
) {
  const changesAudio = (clip: SequenceClip) =>
    !!sound &&
    !clip.audio?.detached &&
    sound.sources.has(clip.sourceId) &&
    (clip.audio?.speedMode ?? 'speed') !== sound.mode;
  const changed = (clip: SequenceClip) =>
    !clip.still && !clip.cut && (clip.rate !== rate || changesAudio(clip));
  const split = partition(track, range, ids, changed);
  const selected = split.clips.filter((clip) => !clip.cut && touches(clip, range));
  if (!selected.length) throw new RangeError('no-material');
  const affected = new Set(selected.filter(changed).map((clip) => clip.id));
  if (!affected.size) return track;
  let map: MapPoint;
  if (anchorEnd) {
    const clip = selected[0]!;
    if (selected.length !== 1 || clip.start !== range.start || !endsAt(clip, range.end))
      throw new RangeError('invalid-range');
    const anchored = leftStretchMap(split, clip, rate);
    if (!anchored) throw new RangeError('occupied-effect');
    map = anchored;
  } else map = rateProjection(split.clips, affected, rate);
  const shifted = retimeTrack(split, map);
  return {
    ...shifted,
    clips: shifted.clips.map((clip) => {
      if (!affected.has(clip.id)) return clip;
      if (!sound || !changesAudio(clip)) return { ...clip, rate };
      return { ...clip, rate, audio: { ...clip.audio, speedMode: sound.mode } };
    }),
  };
}

export function trimClip(
  clip: SequenceClip,
  edge: 'start' | 'end',
  sourceTime: number,
  ids?: SequenceIds
): SequenceClip {
  if (clip.cut || !Number.isFinite(sourceTime) || sourceTime < 0)
    throw new RangeError('invalid-trim');
  // A still's edges are result instants. Long pictures use consecutive bounded holds.
  if (clip.still) {
    const start = edge === 'start' ? sourceTime : clip.start;
    const end = edge === 'end' ? sourceTime : clipEnd(clip);
    const duration = end - start;
    if (!(duration > 0 && duration <= 172800)) throw new RangeError('invalid-trim');
    let draft = 0;
    const next = ids ?? (() => 'draft-' + draft++);
    if (duration < spanDuration(clip)) {
      const pieces = splitAt(clip, sourceTime, next);
      return { ...(edge === 'start' ? pieces[1] : pieces[0]), id: clip.id };
    }
    // Keep existing hold identities and offsets intact for graphics bound to the same image.
    const extra = stillHolds(duration - spanDuration(clip), clip.holds[0]!.frameDuration, next);
    const holds = edge === 'start' ? [...extra, ...clip.holds] : [...clip.holds, ...extra];
    return { ...clip, start, holds };
  }
  const start = edge === 'start' ? sourceTime : clip.sourceStart;
  const end = edge === 'end' ? sourceTime : clip.sourceEnd;
  if (end <= start) throw new RangeError('invalid-trim');
  if (clip.holds.some((hold) => hold.at < start || hold.at > end))
    throw new RangeError('trim-across-hold');
  return {
    ...clip,
    start: clip.start + (start - clip.sourceStart) / clip.rate,
    sourceStart: start,
    sourceEnd: end,
  };
}

/** A replacement consumes only the time it actually fills. A later move must not revive the gap. */
export function retainEmptyGaps(track: SequenceTrack): SequenceTrack {
  if (!track.gaps) return track;
  const gaps: SequenceRange[] = [];
  let index = 0;
  for (const gap of track.gaps) {
    let start = gap.start;
    while (index < track.clips.length && clipEnd(track.clips[index]!) <= start) index++;
    for (let i = index; i < track.clips.length; i++) {
      const clip = track.clips[i]!;
      if (clip.start >= gap.end) break;
      if (clipEnd(clip) <= clip.start) continue;
      if (clip.start > start) gaps.push({ start, end: clip.start });
      start = Math.max(start, clipEnd(clip));
    }
    if (start < gap.end) gaps.push({ start, end: gap.end });
  }
  if (gaps.length) return { ...track, gaps };
  const next = { ...track };
  delete next.gaps;
  return next;
}

/** Surviving pieces in the original clock, before the right side moves left. */
function remainingIntervals(item: SequenceRange, spans: readonly SequenceRange[]) {
  let start = item.start;
  const kept: SequenceRange[] = [];
  for (const span of spans) {
    if (span.start >= item.end) break;
    if (span.end <= start) continue;
    if (start < span.start) kept.push({ start, end: span.start });
    start = span.end;
  }
  if (start < item.end) kept.push({ start, end: item.end });
  return kept;
}

// Keep the original transition and fade clocks on either side of each removed interval.
function cutPhases(
  track: SequenceTrack,
  spans: SequenceRange[],
  ids: SequenceIds,
  project: MapPoint
) {
  function pieces<T extends SequenceRange & { id: string; phaseIn?: number; phaseOut?: number }>(
    item: T
  ) {
    return remainingIntervals(item, spans).map(({ start, end }, index) => ({
      ...item,
      id: index ? ids() : item.id,
      start,
      end,
      ...(start > item.start ? { phaseIn: (item.phaseIn ?? 0) + (start - item.start) } : {}),
      ...(end < item.end ? { phaseOut: (item.phaseOut ?? 0) + (item.end - end) } : {}),
    }));
  }
  const result: SequenceTrack = {
    ...track,
    styles: track.styles.flatMap((style) =>
      style.binding === 'timeline' || (!style.enter && !style.exit) ? [style] : pieces(style)
    ),
    gains: track.gains.flatMap((gain) => (gain.fadeIn || gain.fadeOut ? pieces(gain) : [gain])),
  };
  if (track.bindings) {
    const bindings = track.bindings.flatMap((link) => {
      if (!link.anchor) return [link];
      const anchor = link.anchor.flatMap((part) =>
        remainingIntervals(part, spans).map(({ start, end }) => ({
          start: project(start, 'start'),
          end: project(end, 'end'),
          offset: part.offset + (start - part.start),
          rate: 1,
        }))
      );
      return anchor.length ? [{ ...link, anchor }] : [];
    });
    if (bindings.length) result.bindings = bindings;
    else delete result.bindings;
  }
  return result;
}

function closeGap(track: SequenceTrack, start: number, end: number, ids: SequenceIds) {
  const positions = track.positions.filter((key) => key.time < start || key.time >= end);
  const project = collapse(start, end);
  return retimeTrack({ ...cutPhases(track, [{ start, end }], ids, project), positions }, project);
}

export function deleteClip(
  track: SequenceTrack,
  clip: SequenceClip,
  ripple: boolean,
  ids: SequenceIds
) {
  const next = { ...track, clips: track.clips.filter((item) => item.id !== clip.id) };
  if (!ripple) return next;
  return closeGap(next, clip.start, clipEnd(clip), ids);
}

function collapse(start: number, end: number) {
  return (time: number) => (time <= start ? time : time > end ? time - (end - start) : start);
}

/** Store covered control points relative to their cut. They remain addressable after a track move. */
function covered(track: SequenceTrack, range: SequenceRange) {
  const inside = (time: number) => time >= range.start && time < range.end;
  const intersect = (item: SequenceRange) => item.start < range.end && item.end > range.start;
  const relative = <T extends SequenceRange>(item: T) => ({
    ...item,
    start: item.start - range.start,
    end: item.end - range.start,
  });
  return {
    styles: track.styles
      .filter((style) => style.binding !== 'timeline' && intersect(style))
      .map(relative),
    gains: track.gains.filter(intersect).map(relative),
    hidden: track.hidden.filter(intersect).map(relative),
    positions: track.positions
      .filter((item) => inside(item.time))
      .map((item) => ({ ...item, time: item.time - range.start })),
  };
}

/** Intersect the selection with real media. Saved cuts retain their restore boundaries. */
export function discardRanges(track: SequenceTrack, range: SequenceRange): SequenceRange[] {
  const spans: SequenceRange[] = [];
  for (const clip of track.clips) {
    if (clip.cut || !touches(clip, range)) continue;
    const start = Math.max(clip.start, range.start);
    const end = Math.min(clipEnd(clip), range.end);
    const previous = spans.at(-1);
    if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
    else if (end > start) spans.push({ start, end });
  }
  return spans;
}

/** A ripple removes elapsed track time, including implicit and stored gaps.
 * A restorable background cut owns its interval and must keep its media.
 */
export function rippleRanges(track: SequenceTrack, range: SequenceRange): SequenceRange[] {
  const spans: SequenceRange[] = [];
  let start = range.start;
  let extent = track.gaps?.at(-1)?.end ?? 0;
  for (const clip of track.clips) {
    const end = clipEnd(clip);
    extent = Math.max(extent, end);
    if (clip.cut?.mode !== 'background' || end <= start || clip.start >= range.end) continue;
    if (clip.start > start) spans.push({ start, end: clip.start });
    start = end;
  }
  const end = Math.min(range.end, extent);
  if (end > start) spans.push({ start, end });
  return spans;
}

function discardMaterial(
  track: SequenceTrack,
  range: SequenceRange,
  mode: 'ripple' | 'background',
  ids: SequenceIds
) {
  const spans = mode === 'ripple' ? rippleRanges(track, range) : discardRanges(track, range);
  const next: SequenceTrack = {
    ...track,
    clips: track.clips.filter((item) => item.cut || !touches(item, range)),
  };
  if (!spans.length) throw new RangeError('occupied-cut');
  if (mode === 'ripple') {
    if (spans.length === 1) return closeGap(next, spans[0]!.start, spans[0]!.end, ids);
    // Map the track clock once around protected restoration intervals.
    let removedSeconds = 0;
    const steps = spans.map(({ start, end }) => {
      const landing = start - removedSeconds;
      removedSeconds += end - start;
      return { start, end, landing };
    });
    function preceding(time: number) {
      let lo = 0;
      let hi = steps.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (steps[mid]!.start <= time) lo = mid + 1;
        else hi = mid;
      }
      return steps[lo - 1];
    }
    const positions = next.positions.filter((key) => {
      const step = preceding(key.time);
      return !step || key.time >= step.end;
    });
    const project = (time: number) => {
      const step = preceding(time);
      return step ? step.landing + Math.max(0, time - step.end) : time;
    };
    return retimeTrack({ ...cutPhases(next, spans, ids, project), positions }, project);
  }
  const gaps: SequenceRange[] = [];
  for (const span of [...(track.gaps ?? []), ...spans].sort((a, b) => a.start - b.start)) {
    const last = gaps.at(-1);
    if (last && last.end >= span.start) last.end = Math.max(last.end, span.end);
    else gaps.push({ ...span });
  }
  return { ...next, gaps };
}

export function cutMaterial(
  track: SequenceTrack,
  range: SequenceRange,
  mode: 'ripple' | 'background',
  ids: SequenceIds,
  options?: { requested?: SequenceRange; cutId?: string; discard?: boolean }
) {
  const split = partition(track, range, ids, (clip) => !clip.cut);
  if (options?.discard) return discardMaterial(split, range, mode, ids);
  const pieces = split.clips.filter((clip) => touches(clip, range));
  if (!pieces.length || pieces.some((clip) => clip.cut)) throw new RangeError('occupied-cut');
  const first = pieces[0]!;
  const end = clipEnd(pieces[pieces.length - 1]!);
  const start = first.start;
  if (pieces.some((clip, i) => i > 0 && !endsAt(pieces[i - 1]!, clip.start)))
    throw new RangeError('cut-crosses-gap');
  const id = options?.cutId ?? ids();
  const collapseTime = mode === 'ripple';
  const projected = collapseTime ? retimeTrack(split, collapse(start, end)) : split;
  const saved = collapseTime ? covered(split, { start, end }) : undefined;
  const selected = new Set(pieces.map((clip) => clip.id));
  return {
    ...projected,
    positions: saved
      ? projected.positions.filter((key) => !saved.positions.some((item) => item.id === key.id))
      : projected.positions,
    clips: projected.clips.map((clip) =>
      selected.has(clip.id)
        ? {
            ...clip,
            cut: {
              id,
              mode,
              ...(clip.id === first.id && options?.requested
                ? { requested: options.requested }
                : {}),
              ...(saved && clip.id === first.id ? { saved } : {}),
            },
          }
        : clip
    ),
  };
}

export function restoreMaterial(track: SequenceTrack, cutId: string): SequenceTrack {
  const pieces = track.clips.filter((clip) => clip.cut?.id === cutId);
  const first = pieces[0];
  if (!first) throw new RangeError('missing-cut');
  const start = first.start;
  const saved = first.cut?.saved;
  const length = pieces.reduce((duration, clip) => duration + spanDuration(clip), 0);
  const shifted = saved
    ? retimeTrack(track, (time, edge) =>
        time > start || (time === start && edge === 'start') ? time + length : time
      )
    : track;
  let time = start;
  const index = track.clips.indexOf(first);
  const clips = shifted.clips.map((clip, i) => {
    if (i < index) return track.clips[i]!;
    if (clip.cut?.id !== cutId) return clip;
    const { cut: _cut, ...visible } = clip;
    const result = { ...visible, start: time };
    time += spanDuration(clip);
    return result;
  });
  if (!saved) return { ...shifted, clips };
  const restore = <T extends SequenceRange & { id: string }>(
    visible: readonly T[],
    removed: readonly T[]
  ) => {
    const savedById = new Map(removed.map((item) => [item.id, item]));
    const retained = visible.map((item) => {
      const was = savedById.get(item.id);
      if (!was) return item;
      if (was.start < 0 && item.end === start) {
        return { ...item, end: start + Math.min(length, was.end) };
      }
      if (was.end > length && item.start === start + length) {
        return { ...item, start: start + Math.max(0, was.start) };
      }
      return item;
    });
    for (const item of removed) {
      if (item.start >= 0 && item.end <= length) {
        retained.push({ ...item, start: item.start + start, end: item.end + start });
      }
    }
    return retained.sort((a, b) => a.start - b.start);
  };
  const hidden: SequenceRange[] = [];
  const ranges = [
    ...shifted.hidden,
    ...saved.hidden.map((item) => ({
      start: start + Math.max(0, item.start),
      end: start + Math.min(length, item.end),
    })),
  ].sort((a, b) => a.start - b.start);
  for (const item of ranges) {
    const previous = hidden.at(-1);
    if (previous && previous.end >= item.start) previous.end = Math.max(previous.end, item.end);
    else hidden.push({ ...item });
  }
  return {
    ...shifted,
    clips,
    hidden,
    styles: restore(shifted.styles, saved.styles),
    gains: restore(shifted.gains, saved.gains),
    positions: [
      ...shifted.positions,
      ...saved.positions.map((key) => ({ ...key, time: key.time + start })),
    ].sort((a, b) => a.time - b.time),
  };
}
