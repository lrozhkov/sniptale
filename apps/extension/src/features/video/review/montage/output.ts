import type { ReviewEdit } from '../types';
import { retimeTrack } from './clips';
import { endsAt, sequenceDuration, spanSegments } from './clock';
import type { ReviewSequence, SequenceClip, SequenceTrack } from './model';

/** Copy packets only for an ordered subset of one original. Cuts here belong to the muxer. */
export function sequenceOutput(
  sequence: ReviewSequence,
  boundaries?: readonly number[],
  audio?: Parameters<typeof sequenceDuration>[1]
) {
  const duration = sequenceDuration(sequence, audio);
  const track = sequence.tracks[0];
  const source = sequence.sources[0];
  const mixed = { cuts: null, duration, mix: true, native: false };
  if (
    !track ||
    !source ||
    sequence.tracks.length !== 1 ||
    sequence.sources.length !== 1 ||
    sequence.backgrounds.length ||
    !duration
  )
    return mixed;
  const cuts: ReviewEdit[] = [];
  let previous: SequenceClip | undefined;
  let offset = 0;
  let mix = !!(
    sequence.sounds.length ||
    track.gains.length ||
    track.audio.muted ||
    track.audio.volume !== 1 ||
    track.audio.audioProcessing ||
    track.audio.ranges?.length ||
    track.audio.mutes?.length
  );
  function remove(start: number, end: number) {
    if (start === end) return;
    cuts.push({
      id: 'skip-' + cuts.length,
      kind: 'cut',
      start,
      end,
      requestedStart: start,
      requestedEnd: end,
    });
  }
  let render = !!(
    !!sequence.composition ||
    track.webcam?.enabled ||
    !track.visible ||
    track.hidden.length ||
    track.joins.length ||
    track.styles.length ||
    track.positions.length ||
    track.position.layout.kind !== 'full' ||
    track.position.crop ||
    track.decoration ||
    track.appearance.background.enabled ||
    track.appearance.windowHeader ||
    track.appearance.sourceFilters
  );
  for (const clip of track.clips) {
    if (clip.cut?.mode === 'ripple') continue;
    if (
      clip.cut ||
      clip.rate !== 1 ||
      clip.holds.length ||
      clip.sourceId !== source.id ||
      (previous ? !endsAt(previous, clip.start) : clip.start !== 0) ||
      clip.sourceStart < offset ||
      clip.sourceEnd <= clip.sourceStart
    )
      return mixed;
    remove(offset, clip.sourceStart);
    offset = clip.sourceEnd;
    previous = clip;
    render ||= !!clip.appearance || !!clip.syncOffset || !!clip.fadeIn || !!clip.fadeOut;
    mix ||= !!clip.audio;
  }
  if (!previous || !endsAt(previous, duration)) return mixed;
  remove(offset, source.duration);
  // Exact keys are required at the muxer. Allow for sub-microsecond rounding of edit math.
  function packetTime(time: number) {
    if (time === 0 || time === source!.duration || boundaries?.includes(time)) return time;
    return boundaries?.find((key) => Math.abs(key - time) < 0.000001);
  }
  for (const cut of cuts) {
    const start = packetTime(cut.start);
    const end = packetTime(cut.end);
    if (start === undefined || end === undefined || start >= end) return mixed;
    cut.start = cut.requestedStart = start;
    cut.end = cut.requestedEnd = end;
  }
  return { cuts: render ? null : cuts, duration, mix, native: !render && !cuts.length };
}

/** A file's independent sample boundaries are local to each occurrence on the output. */
export function sequenceBoundaries(
  sequence: ReviewSequence,
  sourceId: string,
  keys: readonly number[]
) {
  const points = new Set([0, sequenceDuration(sequence)]);
  for (const track of sequence.tracks)
    for (const clip of track.clips) {
      if (clip.cut || clip.sourceId !== sourceId) continue;
      for (const physical of keys) {
        const key = physical + (clip.syncOffset ?? 0);
        if (key < clip.sourceStart || key > clip.sourceEnd) continue;
        let time = clip.start + (key - clip.sourceStart) / clip.rate;
        for (const hold of clip.holds) if (hold.at < key) time += hold.duration;
        points.add(time);
      }
    }
  return [...points].sort((a, b) => a - b);
}

function hiddenHolds(track: SequenceTrack) {
  return track.clips.flatMap((clip) =>
    clip.still || clip.cut?.mode === 'ripple' || !clip.holds.length
      ? []
      : spanSegments(clip).filter((part) => part.kind === 'freeze')
  );
}

/** Each endpoint at a collapsed hold stays on its own side of the edit. */
export function resultToAuthoredTime(
  track: SequenceTrack,
  time: number,
  edge: 'start' | 'end' = 'start'
) {
  let result = time;
  for (const hold of hiddenHolds(track)) {
    if (result < hold.resultStart || (result === hold.resultStart && edge === 'end')) break;
    result += hold.resultEnd - hold.resultStart;
  }
  return result;
}

/** Suppressing holds in basic mode never rewrites the authored sequence or the other tracks. */
export function effectiveSequence(
  sequence: ReviewSequence,
  mode: 'basic' | 'advanced'
): ReviewSequence {
  if (mode === 'advanced') return sequence;
  let changed = false;
  const tracks = sequence.tracks.map((track) => {
    const holds = hiddenHolds(track);
    if (
      !holds.length &&
      !track.joins.length &&
      !track.styles.length &&
      !track.appearance.background.enabled &&
      !track.appearance.windowHeader &&
      !track.appearance.sourceFilters &&
      !track.clips.some((clip) => clip.appearance || clip.fadeIn || clip.fadeOut)
    )
      return track;
    changed = true;
    const shifted = retimeTrack(track, (time) => {
      let value = time;
      for (const { resultStart, resultEnd } of holds) {
        if (time <= resultStart) break;
        value -= Math.min(time, resultEnd) - resultStart;
      }
      return value;
    });
    const clips = shifted.clips.flatMap((clip) => {
      if (clip.cut?.mode === 'ripple') return [clip];
      if (clip.still) {
        const { appearance: _appearance, fadeIn: _fadeIn, fadeOut: _fadeOut, ...still } = clip;
        return [still];
      }
      if (clip.sourceStart === clip.sourceEnd) return [];
      const { appearance: _appearance, fadeIn: _fadeIn, fadeOut: _fadeOut, ...rest } = clip;
      return [{ ...rest, holds: [] }];
    });
    return {
      ...shifted,
      clips,
      joins: [],
      styles: [],
      appearance: { background: { enabled: false as const } },
    };
  });
  return changed ? { ...sequence, tracks } : sequence;
}
