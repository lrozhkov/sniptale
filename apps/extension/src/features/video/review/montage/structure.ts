import type { ReviewAnnotation } from '../types';
import type {
  ProjectScene,
  ProjectStructure,
  ReviewSequence,
  SequenceClip,
  SequenceRange,
} from './model';
import { prepareTrackClock, resultAtAddress } from './clock';

export {
  markerColors,
  type ProjectScene,
  type ProjectMarker,
  type ProjectStructure,
} from './model';

export type SceneOperation = SequenceRange & {
  mode: 'duplicate' | 'move' | 'delete';
  at: number;
  music: boolean;
  graphics: boolean;
};
export type StructureCommand = { kind: 'structure' } & (
  | { value: ProjectStructure }
  | { operation: SceneOperation }
);
export const emptyStructure: ProjectStructure = { scenes: [], markers: [] };

/** Resolve both rails against the same source sample, including split descendants. */
function clipFollower(before: ReviewSequence, after: ReviewSequence) {
  const originals = new Map(before.tracks.flatMap((t) => t.clips.map((c) => [c.id, c] as const)));
  const clips = after.tracks.flatMap((t) => t.clips);
  const byId = new Map(clips.map((clip) => [clip.id, clip]));
  return (clipId: string, time: number) => {
    const source = originals.get(clipId);
    if (!source) return;
    const same = byId.get(clipId);
    if (same === source) return { clipId, time };
    const address = prepareTrackClock([source]).sample(time)?.address;
    if (!address) return;
    // Split holds get new ids. Resolve their stable origin and offset before changing the clip id.
    const held = address.hold;
    const original = held && source.holds.find((hold) => hold.id === held.id);
    const locate = (clip: SequenceClip) => {
      if (!held || !original) return resultAtAddress(clip, { ...address, clipId: clip.id });
      const id = original.origin?.id ?? original.id;
      const offset = (original.origin?.offset ?? 0) + held.offset;
      for (const piece of clip.holds) {
        if ((piece.origin?.id ?? piece.id) !== id) continue;
        const result = resultAtAddress(clip, {
          ...address,
          clipId: clip.id,
          hold: { id: piece.id, offset: offset - (piece.origin?.offset ?? 0) },
        });
        if (result !== undefined) return result;
      }
    };
    if (same) {
      const result = locate(same);
      if (result !== undefined) return { time: result, clipId };
    }
    for (const clip of clips) {
      if (clip.occurrenceId !== source.occurrenceId || clip.id === clipId) continue;
      const result = locate(clip);
      if (result !== undefined) return { time: result, clipId: clip.id };
    }
  };
}

export function followTasks(
  before: ReviewSequence,
  after: ReviewSequence,
  tasks: ReviewAnnotation[],
  duration: number
) {
  if (before.tracks === after.tracks || !tasks.some((note) => note.clipId)) return tasks;
  const follow = clipFollower(before, after);
  const next = tasks.map((note) => {
    const { anchor, clipId } = note;
    if (!clipId || (anchor.kind !== 'point' && anchor.kind !== 'range')) return note;
    const start = anchor.kind === 'point' ? anchor.time : anchor.start;
    const target = follow(clipId, start);
    if (!target) {
      const free = { ...note };
      delete free.clipId;
      return free;
    }
    const { time } = target;
    if (time === start && target.clipId === clipId) return note;
    const moved: ReviewAnnotation['anchor'] =
      anchor.kind === 'point'
        ? { kind: 'point', time }
        : { kind: 'range', start: time, end: Math.min(duration, time + (anchor.end - start)) };
    return { ...note, clipId: target.clipId, anchor: moved };
  });
  return next.some((note, i) => note !== tasks[i]) ? next : tasks;
}

export function followMarkers(before: ReviewSequence, after: ReviewSequence) {
  const structure = before.structure;
  if (!structure?.markers.some((m) => m.clipId)) return after;
  const follow = clipFollower(before, after);
  const markers = structure.markers.map((marker) => {
    const { clipId, ...free } = marker;
    if (!clipId) return marker;
    const target = follow(clipId, marker.time);
    return target ? { ...marker, ...target } : free;
  });
  markers.sort((a, b) => a.time - b.time);
  return { ...after, structure: { ...structure, markers } };
}

// Both the picker and the published list use final output seconds.
export function chapterClock(scenes: readonly ProjectScene[], duration: number, offset: number) {
  let skipped = 0;
  const cuts = scenes
    .filter((s) => s.excluded)
    .map((s) => {
      skipped += s.end - s.start;
      return { start: s.start, end: s.end, skipped };
    });
  return (time: number) => {
    if (time >= duration) return undefined;
    let lo = 0,
      hi = cuts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cuts[mid]!.start <= time) lo = mid + 1;
      else hi = mid;
    }
    const last = cuts[lo - 1];
    if (last && time < last.end) return undefined;
    return Math.floor(time + offset - (last?.skipped ?? 0) + 1e-6);
  };
}
export function chapterList(
  structure: ProjectStructure,
  from: 'all' | 'markers' | 'scenes',
  duration: number,
  offset = 0
) {
  const outputTime = chapterClock(structure.scenes, duration, offset);
  const points = [
    ...(from === 'markers'
      ? []
      : structure.scenes
          .filter((s) => s.chapter && !s.excluded)
          .map((s) => ({ time: s.start, title: s.title }))),
    ...(from === 'scenes' ? [] : structure.markers.filter((m) => m.chapter)),
  ];
  const result = new Map<number, string>();
  for (const { time, title } of points.sort((a, b) => a.time - b.time)) {
    const key = outputTime(time);
    if (key === undefined) continue;
    const previous = result.get(key);
    const name = title.trim().replace(/[\r\n]+/g, ' ');
    result.set(
      key,
      previous && name && previous !== name ? previous + ' · ' + name : previous || name
    );
  }
  return [...result].map(([time, title]) => ({ time, title }));
}
