import { reviewSegmentSourceTime } from '../timeline';
import { sameReviewValue } from '../history-equality';
import { previousInstant, prepareTrackClock, clipEnd } from './clock';
import { compositionItem } from './composition';
import { createTrackJoinSampler } from './appearance';
import type {
  CompositionFragment,
  SequenceComposition,
  SequenceClip,
  SequenceTrack,
  SequenceRange,
  FragmentMontage,
} from './model';

type Sample = NonNullable<ReturnType<ReturnType<typeof prepareTrackClock>['sample']>>;
export type FragmentSample = Sample & {
  fragmentWindow?: { end: number; retained: boolean };
  fragmentJoin?: ReturnType<ReturnType<typeof createTrackJoinSampler>>;
};

/** Keep the complete clips on both sides of any transition intersecting the selection.
 * No document bindings, sounds or nested layouts enter the snapshot. */
export function captureTrackRange(
  track: SequenceTrack,
  range: SequenceRange
): CompositionFragment | undefined {
  const { start, end } = range;
  if (!(start >= 0 && end > start && Number.isFinite(end))) return;
  const video = track.clips.filter((clip) => !clip.cut);
  const members = new Set(
    video.filter((clip) => clip.start < end && clipEnd(clip) > start).map((clip) => clip.id)
  );
  if (!members.size) return;
  const byId = new Map(video.map((clip) => [clip.id, clip]));
  const joins = track.joins.filter((join) => {
    const right = byId.get(join.rightId);
    if (
      !right ||
      !byId.has(join.leftId) ||
      right.start - join.settings.before >= end ||
      right.start + join.settings.after <= start
    )
      return false;
    members.add(join.leftId);
    members.add(join.rightId);
    return true;
  });
  const clips = video
    .filter((clip) => members.has(clip.id))
    .map((clip) => ({
      id: clip.id,
      occurrenceId: clip.occurrenceId,
      sourceId: clip.sourceId,
      sourceStart: clip.sourceStart,
      sourceEnd: clip.sourceEnd,
      start: clip.start,
      rate: clip.rate,
      ...(clip.ramp && { ramp: clip.ramp }),
      holds: clip.holds,
      ...(clip.syncOffset === undefined ? {} : { syncOffset: clip.syncOffset }),
      ...(clip.framing ? { framing: clip.framing } : {}),
    }));
  return { sourceId: clips[0]!.sourceId, start, end, mode: 'hold', montage: { clips, joins } };
}

function prepareMontage(
  montage: FragmentMontage,
  prefix: string,
  used: Set<string>,
  fragment: CompositionFragment
) {
  const ids = new Map<string, string>();
  const clips = montage.clips.map((clip, i) => {
    let id = prefix + '-' + i;
    while (used.has(id)) id += '-';
    ids.set(clip.id, id);
    used.add(id);
    return { ...clip, id, occurrenceId: id };
  });
  const joins = montage.joins.map((join) => ({
    ...join,
    leftId: ids.get(join.leftId)!,
    rightId: ids.get(join.rightId)!,
  }));
  const clock = prepareTrackClock(clips);
  const joinAt = createTrackJoinSampler({ clips, joins }, clock.sample);
  // Quantize only this copy's seams, on its own result clock. Never snap to the excluded end.
  const edges = clock.entries
    .flatMap(({ clip, end }) => [clip.start, end])
    .filter((edge) => edge > fragment.start && edge < fragment.end);
  return (
    time: number,
    origin: number,
    rate: number,
    result: number,
    held: boolean
  ): FragmentSample | null => {
    if (!held && edges.length) {
      const tick = Math.round(result * 1e6);
      const encoded = (edge: number) => Math.round((origin + (edge - fragment.start) / rate) * 1e6);
      let lo = 0;
      let hi = edges.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (encoded(edges[mid]!) <= tick) lo = mid + 1;
        else hi = mid;
      }
      const edge = edges[lo - 1];
      if (edge !== undefined && encoded(edge) === tick) time = edge;
    }
    const sample = clock.sample(time);
    return sample ? { ...sample, fragmentJoin: joinAt(time, sample) } : null;
  };
}

interface Run {
  montage?: ReturnType<typeof prepareMontage>;
  fragment: CompositionFragment;
  start: number;
  end: number;
  id: string;
}

// A rotation changes the layout clock only. The same fragment keeps its own origin
// until the next source edit, including when a card temporarily goes behind the scene.
export function fragmentClock(
  value: SequenceComposition | undefined,
  trackId: string,
  duration: number,
  used: Set<string>
) {
  const runs: (Run | undefined)[] = [];
  if (value) {
    const scenes = [value.initial, ...value.points];
    let last: Run | undefined;
    scenes.forEach((scene, i) => {
      const fragment = compositionItem(value, scene, trackId).fragment;
      const start = value.points[i - 1]?.time ?? 0;
      const end = Math.min(duration, value.points[i]?.time ?? duration);
      if (!fragment) last = undefined;
      else if (last && sameReviewValue(last.fragment, fragment)) last.end = end;
      else {
        let id = JSON.stringify(['fragment', trackId, fragment.sourceId, i]);
        while (used.has(id)) id += '-';
        used.add(id);
        last = {
          fragment,
          start,
          end,
          id,
          ...(fragment.montage
            ? { montage: prepareMontage(fragment.montage, id, used, fragment) }
            : {}),
        };
      }
      runs.push(last);
    });
  }
  return (index: number, time: number): FragmentSample | null | undefined => {
    const run = runs[index + 1];
    if (!run) return undefined;
    const { fragment, start, end, id } = run;
    const length = fragment.end - fragment.start;
    const elapsed = Math.max(0, time - start);
    if (fragment.mode === 'hide' && elapsed >= length) return null;
    const rate = fragment.mode === 'fit' && end > start ? length / (end - start) : 1;
    const loop = fragment.mode === 'repeat' ? Math.floor(elapsed / length) : 0;
    const origin = start + loop * length;
    const held = fragment.mode === 'still' || (fragment.mode === 'hold' && elapsed >= length);
    const sourceTime =
      fragment.mode === 'still'
        ? fragment.start
        : Math.min(
            previousInstant(fragment.end),
            fragment.start + Math.max(0, time - origin) * rate
          );
    if (run.montage) {
      const current = run.montage(sourceTime, origin, rate, time, held);
      if (!current || current.segment.kind === 'freeze') return current;
      const { segment } = current;
      const out =
        fragment.end >= segment.resultEnd
          ? segment.sourceEnd
          : Math.min(segment.sourceEnd, reviewSegmentSourceTime(segment, fragment.end));
      return {
        ...current,
        fragmentWindow: { end: out, retained: held && fragment.mode === 'hold' },
      };
    }
    const clip: SequenceClip = {
      id,
      occurrenceId: id,
      sourceId: fragment.sourceId,
      start: origin,
      sourceStart: fragment.start,
      sourceEnd: fragment.end,
      rate,
      holds: [],
    };
    return {
      clip,
      time,
      address: { clipId: id, sourceTime },
      segment: {
        resultStart: origin,
        resultEnd: end,
        sourceStart: fragment.start,
        sourceEnd: fragment.end,
        kind: held ? 'freeze' : rate === 1 ? 'keep' : 'speed',
        rate: held ? 0 : rate,
        ...(held ? { frameTime: sourceTime, freezeId: id } : {}),
      },
    };
  };
}
