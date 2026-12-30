import { sourceAtMovingTime, SpeedRamp, type StoredSpeedRamp } from '../speed-ramp';
import { speedLayout, stretchRate, type SpeedSpacing } from './speed-layout';
import { STILL_CLIP_SECONDS } from './model';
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
    canvasLayout: true,
    sources: [source],
    tracks: [videoTrack(ids.trackId, material(source, 0, ids))],
    sounds: [],
    backgrounds: [],
  };
}

/** Split at an output instant. Both pieces reference the original occurrence and physical sample. */
export function splitAt<
  T extends SequenceMediaSpan & Pick<SequenceClip, 'id' | 'cut' | 'followers'>,
>(clip: T, time: number, ids: SequenceIds): [T, T] {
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
  const left = { ...clip, sourceEnd: boundary, holds: before };
  const right = { ...clip, id: ids(), start: time, sourceStart: boundary, holds: after };
  if (clip.ramp) {
    const motion = SpeedRamp.restore(clip.ramp, clip.rate, clip.sourceStart, clip.sourceEnd);
    left.ramp = motion.store(clip.sourceStart, boundary);
    right.ramp = motion.store(boundary, clip.sourceEnd);
  }
  if (clip.followers) {
    const boundaryTime = time - clip.start;
    const earlier = clip.followers.filter((link) => link.at < boundaryTime - 1e-7);
    const later = clip.followers
      .filter((link) => link.at >= boundaryTime - 1e-7)
      .map((link) => ({ ...link, at: Math.max(0, link.at - boundaryTime) }));
    if (earlier.length) left.followers = earlier;
    else delete left.followers;
    if (later.length) right.followers = later;
    else delete right.followers;
  }
  return [left, right];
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
  return replaceWithPair(track, index, ...splitAt(target, time, ids));
}

function replaceWithPair(
  track: SequenceTrack,
  index: number,
  left: SequenceClip,
  right: SequenceClip
): SequenceTrack {
  const clipId = track.clips[index]!.id;
  delete left.fadeOut;
  delete right.fadeIn;
  if (left.audio?.fadeOut) {
    left.audio = { ...left.audio };
    delete left.audio.fadeOut;
  }
  if (right.audio?.fadeIn) {
    right.audio = { ...right.audio };
    delete right.audio.fadeIn;
  }
  return {
    ...track,
    clips: [...track.clips.slice(0, index), left, right, ...track.clips.slice(index + 1)],
    joins: track.joins.map((join) =>
      join.leftId === clipId
        ? { ...join, leftId: right.id }
        : join.rightId === clipId
          ? { ...join, rightId: left.id }
          : join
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
  // A shared layer can span a gap after a previous cut. Split its local clock
  // without interpolating the authored motion across the newly inserted footage.
  const bindings = track.bindings?.map((link) => {
    if (!link.anchor) return link;
    const anchor = link.anchor.flatMap((part) => {
      if (part.end <= time) return [part];
      const start = Math.max(time, part.start);
      const right = {
        ...part,
        start: start + duration,
        end: part.end + duration,
        offset: part.offset + (start - part.start),
      };
      return part.start < time ? [{ ...part, end: time }, right] : [right];
    });
    return { ...link, anchor };
  });
  return retimeTrack({ ...track, gains, hidden, ...(bindings && { bindings }) }, (at, edge) =>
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
    overwrite?: true;
    still?: true;
    insertRange?: SequenceRange;
  },
  ids: SequenceIds,
  defaultFit?: ReviewSequence['defaultFit']
): SequenceTrack {
  const clip = material(source, target.time, { clipId: ids(), occurrenceId: ids() });
  if (defaultFit) clip.framing = { fit: defaultFit };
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
  if (target.overwrite && !track) throw new RangeError('missing-track');
  return track
    ? placeClip(track, clip, clip.start, false, target.ripple, ids, target.overwrite)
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
  // The occurrence copy creates new item IDs after the placement is known.
  const { followers: _followers, ...base } = clip;
  return {
    ...base,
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

export type ClipPlacement = 'free' | 'shift' | 'overwrite';

/** Use the destination after lifting the moving clip. A saved cut must remain restorable. */
export function planClipPlacement(
  track: SequenceTrack,
  time: number,
  duration: number,
  mode: ClipPlacement,
  movingId?: string
) {
  const destination = movingId
    ? { ...track, clips: track.clips.filter((clip) => clip.id !== movingId) }
    : track;
  const end = time + duration;
  const occupied = destination.clips.filter(
    (clip) =>
      clip.start < end &&
      clipEnd(clip) > time &&
      !endsAt(clip, time) &&
      end - clip.start > 4 * Number.EPSILON * Math.max(end, clip.start)
  );
  const protectedCut =
    mode === 'shift' ? insideSavedCut(destination, time) : occupied.some((clip) => clip.cut);
  const conflict = track.locked || protectedCut || (mode === 'free' && occupied.length > 0);
  const space =
    !conflict && mode === 'shift' && occupied.length
      ? insertionSpace(destination, time, duration)
      : { at: time, shift: 0 };
  const shifted = space.shift
    ? destination.clips.filter(
        (clip) => !clip.cut && clipEnd(clip) > space.at && !endsAt(clip, space.at)
      )
    : [];
  return {
    ...space,
    conflict,
    protectedCut,
    occupied,
    shifted,
    time,
    end,
    mode,
    trackId: track.id,
  };
}

export function placeClip(
  track: SequenceTrack,
  clip: SequenceClip,
  time: number,
  copy: boolean,
  ripple: boolean,
  ids: SequenceIds,
  overwrite = false
) {
  const moved = copy ? duplicateClip(clip, time, ids) : { ...clip, start: time };
  if (overwrite && (copy || ripple)) throw new RangeError('invalid-placement');
  const plan = planClipPlacement(
    track,
    time,
    spanDuration(moved),
    overwrite ? 'overwrite' : ripple ? 'shift' : 'free'
  );
  if (plan.conflict) throw new RangeError('occupied-clip');
  if (overwrite && plan.occupied.length) {
    const range = { start: time, end: clipEnd(moved) };
    const vacant = cutMaterial(track, range, 'background', ids, { discard: true });
    return insert(vacant, moved, false, ids);
  }
  if (plan.shift && plan.at > time) {
    const shifted = openSpace(track, plan.at, plan.shift, ids);
    return insert(shifted, moved, false, ids);
  }
  return insert(track, moved, plan.shift > 0, ids);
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

export function planStretch(
  track: SequenceTrack,
  clip: SequenceClip,
  edge: 'start' | 'end',
  delta: number,
  spacing: SpeedSpacing
) {
  const rate = stretchRate(track, clip, edge, delta, spacing);
  try {
    const selected = new Set([clip.id]);
    const parent =
      clip.ramp && SpeedRamp.restore(clip.ramp, clip.rate, clip.sourceStart, clip.sourceEnd);
    const material = clip.sourceEnd - clip.sourceStart;
    const motion =
      parent && delta && material
        ? parent.resize({ mode: 'duration', duration: material / rate }, clip).lock(parent.mode)
        : parent;
    const layout = speedLayout(
      track,
      selected,
      motion?.profile.rate ?? rate,
      edge === 'start',
      spacing,
      selected,
      motion
    );
    return { layout, clip: layout.clips[track.clips.findIndex((item) => item.id === clip.id)]! };
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function stretchClip(
  track: SequenceTrack,
  clip: SequenceClip,
  edge: 'start' | 'end',
  delta: number,
  spacing: SpeedSpacing = 'free'
) {
  return planStretch(track, clip, edge, delta, spacing)?.clip ?? null;
}

function speedSelection(
  track: SequenceTrack,
  range: SequenceRange,
  ids: SequenceIds,
  changed: (clip: SequenceClip) => boolean
) {
  // A rounded source duration must not split a sliver off the following clip.
  const whole = track.clips.find(
    (clip) => !clip.cut && clip.start === range.start && endsAt(clip, range.end)
  );
  const split = whole ? track : partition(track, range, ids, changed);
  const selected = whole
    ? [whole]
    : split.clips.filter((clip) => !clip.cut && touches(clip, range));
  if (!selected.length) throw new RangeError('no-material');
  const affected = new Set(selected.filter(changed).map((clip) => clip.id));
  return { split, selected, affected };
}

function continuousRange(
  { split, selected }: ReturnType<typeof speedSelection>,
  range: SequenceRange
) {
  const first = selected[0]!,
    last = selected.at(-1)!;
  const from = split.clips.indexOf(first);
  if (
    first.start !== range.start ||
    !endsAt(last, range.end) ||
    first.sourceStart >= last.sourceEnd ||
    selected.some((clip, index) => {
      const previous = selected[index - 1];
      return (
        clip.still ||
        clip !== split.clips[from + index] ||
        clip.occurrenceId !== first.occurrenceId ||
        clip.sourceId !== first.sourceId ||
        (previous && (previous.sourceEnd !== clip.sourceStart || !endsAt(previous, clip.start)))
      );
    })
  )
    throw new RangeError('discontinuous-motion');
  // A cut through a hold leaves two consecutive pieces at the same source address.
  const pauses: { at: number; duration: number }[] = [];
  let holdSeconds = 0;
  for (const clip of selected) {
    for (const hold of clip.holds) {
      const previous = pauses.at(-1);
      if (previous?.at === hold.at) previous.duration += hold.duration;
      else pauses.push({ at: hold.at, duration: hold.duration });
      holdSeconds += hold.duration;
    }
  }
  return {
    sourceStart: first.sourceStart,
    sourceEnd: last.sourceEnd,
    sourceId: first.sourceId,
    duration: range.end - range.start,
    holdSeconds,
    pauses,
  };
}

function previewIds(track: SequenceTrack) {
  const used = new Set(track.clips.map((clip) => clip.id));
  let index = 0;
  return () => {
    let id: string;
    do id = 'speed-preview-' + index++;
    while (used.has(id));
    return id;
  };
}

/** Resolve both endpoints on the old clock before solving a new parent motion. */
export function rangeSpeedMotion(track: SequenceTrack, range: SequenceRange) {
  try {
    return continuousRange(
      speedSelection(track, range, previewIds(track), () => true),
      range
    );
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function layoutSelection(
  selection: ReturnType<typeof speedSelection>,
  range: SequenceRange,
  rate: number,
  anchorEnd: boolean,
  spacing: SpeedSpacing,
  ramp?: StoredSpeedRamp,
  recordingEdge?: number
) {
  const { split, selected, affected } = selection;
  const bounds = ramp && continuousRange(selection, range);
  const motion =
    ramp && bounds && SpeedRamp.restore(ramp, rate, bounds.sourceStart, bounds.sourceEnd);
  return speedLayout(
    split,
    affected,
    rate,
    anchorEnd,
    spacing,
    new Set(selected.map((clip) => clip.id)),
    motion,
    recordingEdge
  );
}

export function previewRangeSpeed(
  track: SequenceTrack,
  range: SequenceRange,
  rate: number,
  spacing: SpeedSpacing,
  ramp?: StoredSpeedRamp,
  anchorEnd = false,
  recordingEdge?: number
) {
  const selection = speedSelection(
    track,
    range,
    previewIds(track),
    (clip) =>
      !clip.still &&
      !clip.cut &&
      (recordingEdge !== undefined || !!ramp || !!clip.ramp || clip.rate !== rate)
  );
  return {
    track: selection.split,
    layout: layoutSelection(selection, range, rate, anchorEnd, spacing, ramp, recordingEdge),
  };
}

export function changeSpeed(
  track: SequenceTrack,
  range: SequenceRange,
  rate: SequenceClip['rate'],
  ids: SequenceIds,
  sound?: { mode: 'speed' | 'mute'; sources: ReadonlySet<string> },
  anchorEnd = false,
  spacing?: SpeedSpacing,
  ramp?: StoredSpeedRamp,
  recordingEdge?: number
) {
  const changesAudio = (clip: SequenceClip) =>
    !!sound &&
    !clip.audio?.detached &&
    sound.sources.has(clip.sourceId) &&
    (clip.audio?.speedMode ?? 'speed') !== sound.mode;
  const changed = (clip: SequenceClip) =>
    !clip.still &&
    !clip.cut &&
    (recordingEdge !== undefined ||
      !!ramp ||
      !!clip.ramp ||
      clip.rate !== rate ||
      changesAudio(clip));
  const selection = speedSelection(track, range, ids, changed);
  const { split, selected, affected } = selection;
  if (!affected.size && !ramp) return track;
  if (
    anchorEnd &&
    (selected.length !== 1 ||
      selected[0]!.start !== range.start ||
      !endsAt(selected[0]!, range.end))
  )
    throw new RangeError('invalid-range');
  const layout = layoutSelection(
    selection,
    range,
    rate,
    anchorEnd,
    spacing ?? (anchorEnd ? 'free' : 'ripple'),
    ramp,
    recordingEdge
  );
  const shifted = retimeTrack(split, layout.map);
  let clips = layout.clips;
  let joins = split.joins;
  if (layout.removed.length) {
    // Use the ordinary overwrite split, including hold IDs, local links and outgoing joins.
    const removed = layout.removed;
    const victims = new Set(removed.map((part) => part.clip.id));
    const remaining = cutMaterial(
      { ...split, clips: removed.map((part) => part.clip) },
      { start: removed[0]!.start, end: removed.at(-1)!.end },
      'background',
      ids,
      { discard: true }
    );
    clips = [...clips.filter((clip) => !victims.has(clip.id)), ...remaining.clips].sort(order);
    joins = remaining.joins;
  }
  return {
    ...shifted,
    joins,
    clips: clips.map((clip) => {
      if (!affected.has(clip.id)) return clip;
      if (!sound || !changesAudio(clip)) return { ...clip, rate };
      return { ...clip, rate, audio: { ...clip.audio, speedMode: sound.mode } };
    }),
  };
}

export function rollPartner(track: SequenceTrack, clip: SequenceClip, edge: 'start' | 'end') {
  const adjacent = track.clips[track.clips.indexOf(clip) + (edge === 'end' ? 1 : -1)];
  if (!adjacent || adjacent.cut || clip.cut) return;
  return (edge === 'end' ? endsAt(clip, adjacent.start) : endsAt(adjacent, clip.start))
    ? adjacent
    : undefined;
}

/** Translate an edge drag back onto the parent motion. Beyond it, new material plays at 1×. */
export function trimSourceAtDelta(clip: SequenceClip, edge: 'start' | 'end', delta: number) {
  const start = edge === 'start';
  if (clip.still) return (start ? clip.start : clipEnd(clip)) + delta;
  const source = start ? clip.sourceStart : clip.sourceEnd;
  const data = clip.ramp;
  if (!data || delta === 0) return source + delta * clip.rate;
  const parent = SpeedRamp.restore(data, clip.rate, clip.sourceStart, clip.sourceEnd);
  const available = parent.window(data.sourceStart, data.sourceEnd);
  const elapsed = (start ? data.windowStart : data.windowEnd) - available.offset + delta;
  if (elapsed < 0) return data.sourceStart + elapsed;
  if (elapsed > available.duration) return data.sourceEnd + (elapsed - available.duration);
  return sourceAtMovingTime(available, elapsed);
}

export function rollTrim(
  track: SequenceTrack,
  clip: SequenceClip,
  edge: 'start' | 'end',
  sourceTime: number,
  partnerId: string,
  ids?: SequenceIds
) {
  const partner = rollPartner(track, clip, edge);
  if (!partner || partner.id !== partnerId) throw new RangeError('invalid-trim');
  const changed = trimClip(clip, edge, sourceTime, ids);
  const end = edge === 'end';
  const time = end ? clipEnd(changed) : changed.start;
  const otherTime = trimSourceAtDelta(
    partner,
    end ? 'start' : 'end',
    time - (end ? partner.start : clipEnd(partner))
  );
  const other = trimClip(partner, end ? 'start' : 'end', otherTime, ids);
  if (!(end ? endsAt(changed, other.start) : endsAt(other, changed.start)))
    throw new RangeError('invalid-trim');
  return { changed, other };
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
    return {
      ...clip,
      start,
      holds,
      ...(clip.followers && {
        followers: clip.followers.map((link) => ({ ...link, at: link.at + clip.start - start })),
      }),
    };
  }
  const start = edge === 'start' ? sourceTime : clip.sourceStart;
  const end = edge === 'end' ? sourceTime : clip.sourceEnd;
  if (end <= start) throw new RangeError('invalid-trim');
  if (clip.holds.some((hold) => hold.at < start || hold.at > end))
    throw new RangeError('trim-across-hold');
  const data = clip.ramp;
  if (data && (start < data.sourceStart || end > data.sourceEnd)) {
    // The returned edge is the outer piece. The command keeps the parent next to it.
    const available = SpeedRamp.restore(data, clip.rate, clip.sourceStart, clip.sourceEnd).store();
    const extra = { ...clip, rate: 1, holds: [] };
    delete extra.ramp;
    delete extra.followers;
    if (edge === 'start') {
      extra.sourceStart = start;
      extra.sourceEnd = data.sourceStart;
      extra.start =
        clip.start - (data.windowStart - available.windowStart) - (extra.sourceEnd - start);
    } else {
      extra.sourceStart = data.sourceEnd;
      extra.sourceEnd = end;
      extra.start = clipEnd(clip) + (available.windowEnd - data.windowEnd);
    }
    return extra;
  }
  const ramp =
    data && SpeedRamp.restore(data, clip.rate, clip.sourceStart, clip.sourceEnd).store(start, end);
  const next = {
    ...clip,
    start:
      clip.start +
      (ramp && data ? ramp.windowStart - data.windowStart : (start - clip.sourceStart) / clip.rate),
    sourceStart: start,
    sourceEnd: end,
    ...(ramp && { ramp }),
  };
  if (clip.followers) {
    const retained = clip.followers.filter(
      (link) =>
        clip.start + link.at >= next.start - 1e-7 && clip.start + link.at < clipEnd(next) - 1e-7
    );
    if (retained.length)
      next.followers = retained.map((link) => ({
        ...link,
        at: Math.max(0, clip.start + link.at - next.start),
      }));
    else delete next.followers;
  }
  return next;
}

export function applyTrim(
  track: SequenceTrack,
  changed: SequenceClip,
  edge: 'start' | 'end',
  ids?: SequenceIds
) {
  const index = track.clips.findIndex((clip) => clip.id === changed.id);
  const original = track.clips[index]!;
  if (changed.ramp || !original.ramp)
    return { ...track, clips: track.clips.map((clip) => (clip === original ? changed : clip)) };
  const start = edge === 'start';
  const inner = trimClip(
    original,
    edge,
    start ? original.ramp.sourceStart : original.ramp.sourceEnd,
    ids
  );
  const extra = { ...changed, id: (ids ?? previewIds(track))() };
  return start
    ? replaceWithPair(track, index, extra, inner)
    : replaceWithPair(track, index, inner, extra);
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

export function closeGap(track: SequenceTrack, start: number, end: number, ids: SequenceIds) {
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
  return removeSpans(next, spans, mode === 'ripple', ids);
}

/** Remove only selected clip lengths, never the pauses between group members. */
export function removeSelectedClips(
  track: SequenceTrack,
  selected: readonly SequenceClip[],
  ripple: boolean,
  ids: SequenceIds
) {
  const removed = new Set(selected);
  const spans = selected.map((clip) => ({ start: clip.start, end: clipEnd(clip) }));
  const next = { ...track, clips: track.clips.filter((clip) => !removed.has(clip)) };
  return removeSpans(next, spans, ripple, ids);
}

function removeSpans(
  next: SequenceTrack,
  spans: SequenceRange[],
  ripple: boolean,
  ids: SequenceIds
) {
  if (!spans.length) throw new RangeError('occupied-cut');
  if (ripple) {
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
  for (const span of [...(next.gaps ?? []), ...spans].sort((a, b) => a.start - b.start)) {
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
