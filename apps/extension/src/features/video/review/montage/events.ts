import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { resolveReviewInteractions } from '../interaction-timeline';
import type { QuickEditCursorMotion } from '../advanced/types';
import type { ReviewTelemetryMarker } from '../telemetry-types';
import type { ReviewTimeSegment } from '../time-segment';
import { prepareTrackClock, spanSegments } from './clock';
import type { ReviewSequence, SequenceClip, SequenceRange } from './model';

const local = new WeakMap<ReviewSequence, { press: Set<string>; cursor: Set<string> }>();
function localItems(sequence: ReviewSequence) {
  const cached = local.get(sequence);
  if (cached) return cached;
  const ids = { press: new Set<string>(), cursor: new Set<string>() };
  for (const track of sequence.tracks)
    for (const owner of [track, ...track.clips]) {
      for (const binding of owner.bindings ?? []) {
        if (binding.position === 'layer' && (binding.kind === 'press' || binding.kind === 'cursor'))
          ids[binding.kind].add(binding.itemId);
      }
    }
  local.set(sequence, ids);
  return ids;
}

export function canvasEvents(
  sequence: ReviewSequence | undefined,
  markers: ReviewTelemetryMarker[]
) {
  if (!sequence) return markers;
  const { press } = localItems(sequence);
  return markers.filter((marker) => !marker.sequenceEvent && !press.has(marker.ref.id));
}

export function canvasCursorMotions(
  sequence: ReviewSequence | undefined,
  motions: QuickEditCursorMotion[] | undefined
) {
  if (!sequence || !motions) return motions;
  const { cursor } = localItems(sequence);
  return motions.filter((motion) => !cursor.has(motion.id.replace(/:slice:\d+$/, '')));
}

/** The initial recording can keep its native history reader through neutral cuts. */
export function needsSequenceEventProjection(sequence: ReviewSequence) {
  const track = sequence.tracks[0];
  const source = sequence.sources[0];
  if (
    !track ||
    !source ||
    sequence.tracks.length !== 1 ||
    sequence.sources.length !== 1 ||
    !track.visible ||
    track.hidden.length ||
    track.joins.length ||
    track.clips[0]?.occurrenceId !== 'initial-occurrence' ||
    track.clips[0].start !== 0 ||
    track.clips.at(-1)?.sourceEnd !== source.duration
  )
    return true;
  return track.clips.some(
    (clip, index) =>
      clip.occurrenceId !== 'initial-occurrence' ||
      clip.cut ||
      clip.rate !== 1 ||
      clip.holds.length ||
      clip.syncOffset ||
      clip.sourceStart !== clip.start ||
      (index && track.clips[index - 1]!.sourceEnd !== clip.sourceStart)
  );
}

type Part = ReviewTimeSegment & { clipId: string };
export type SequenceEventRun = SequenceRange & {
  excluded?: true;
  sourceId: string;
  trackId: string;
  occurrenceId: string;
  segments: Part[];
  sourceStart: number;
  sourceEnd: number;
};

function physicalParts(clip: SequenceClip, segments: ReviewTimeSegment[], limit: number) {
  const offset = clip.syncOffset ?? 0;
  return segments.flatMap((part): Part[] => {
    const first = part.sourceStart - offset;
    const last = part.sourceEnd - offset;
    if (part.kind === 'freeze') {
      if (first < 0 || first > limit) return [];
      return [{ ...part, clipId: clip.id, sourceStart: first, sourceEnd: first }];
    }
    const sourceStart = Math.max(0, first);
    const sourceEnd = Math.min(limit, last);
    if (sourceStart >= sourceEnd) return [];
    return [
      {
        ...part,
        clipId: clip.id,
        sourceStart,
        sourceEnd,
        resultStart: part.resultStart + (sourceStart - first) / part.rate,
        resultEnd: part.resultEnd - (last - sourceEnd) / part.rate,
      },
    ];
  });
}

/** Group only consecutive pieces of one occurrence. A hold never introduces a second attack. */
export function sequenceEventRuns(sequence: ReviewSequence) {
  const sources = new Map(sequence.sources.map((item) => [item.id, item]));
  const runs: SequenceEventRun[] = [];
  const excluded: SequenceEventRun[] = [];
  const byClip = new Map<string, SequenceEventRun>();
  for (const track of sequence.tracks) {
    for (const clip of track.clips) {
      if (!clip.cut) continue;
      const duration = sources.get(clip.sourceId)?.duration;
      if (!duration) continue;
      const segments = physicalParts(clip, spanSegments(clip), duration);
      if (!segments.length) continue;
      excluded.push({
        sourceId: clip.sourceId,
        trackId: track.id,
        occurrenceId: clip.occurrenceId,
        excluded: true,
        segments,
        start: clip.start,
        end: clip.start,
        sourceStart: segments[0]!.sourceStart,
        sourceEnd: segments.at(-1)!.sourceEnd,
      });
    }
    let run: SequenceEventRun | undefined;
    for (const { clip, segments } of prepareTrackClock(track.clips).entries) {
      if (clip.cut) continue;
      const duration = sources.get(clip.sourceId)?.duration;
      if (!duration) continue;
      for (const part of physicalParts(clip, segments, duration)) {
        if (
          !run ||
          run.occurrenceId !== clip.occurrenceId ||
          run.sourceId !== clip.sourceId ||
          run.sourceEnd !== part.sourceStart ||
          run.end !== part.resultStart
        ) {
          run = {
            sourceId: clip.sourceId,
            trackId: track.id,
            occurrenceId: clip.occurrenceId,
            start: part.resultStart,
            end: part.resultEnd,
            sourceStart: part.sourceStart,
            sourceEnd: part.sourceEnd,
            segments: [],
          };
          runs.push(run);
        }
        run.segments.push(part);
        run.sourceEnd = part.sourceEnd;
        run.end = part.resultEnd;
        byClip.set(clip.id, run);
      }
    }
  }
  return { runs, byClip, excluded };
}

/** Keep the authoring key independent of the current clip ID, placement and track. */
export function sequenceEventId(occurrenceId: string, id: string) {
  if (occurrenceId === 'initial-occurrence') return id;
  const key = JSON.stringify([occurrenceId, id]);
  if (key.length <= 252) return 'seq:' + key;
  return 'seq:' + bytesToHex(sha256(new TextEncoder().encode(key)));
}

function partAt(run: SequenceEventRun, time: number) {
  let lo = 0,
    hi = run.segments.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (run.segments[mid]!.sourceEnd <= time) lo = mid + 1;
    else hi = mid;
  }
  return run.segments[lo];
}

export function sourceWindow(
  run: SequenceEventRun,
  range: SequenceRange
): SequenceRange | undefined {
  if (run.excluded)
    return run.start >= range.start && run.start <= range.end
      ? { start: run.sourceStart, end: run.sourceEnd }
      : undefined;
  if (range.start >= run.end || range.end <= run.start) return;
  const at = (time: number) => {
    const part = run.segments.find((part) => part.resultEnd > time);
    if (!part) return run.sourceEnd;
    return part.sourceStart + Math.max(0, time - part.resultStart) * part.rate;
  };
  return { start: at(range.start), end: at(range.end) };
}

function resultAt(run: SequenceEventRun, time: number) {
  const part = partAt(run, time);
  return part ? part.resultStart + Math.max(0, time - part.sourceStart) / part.rate : run.end;
}

export function eventInRun(run: SequenceEventRun, marker: ReviewTelemetryMarker) {
  const part = partAt(run, marker.start);
  if (!part || marker.start < part.sourceStart) return;
  return {
    ...marker,
    ref: { ...marker.ref, id: sequenceEventId(run.occurrenceId, marker.ref.id) },
    sequenceEvent: {
      ...(run.excluded ? { excluded: true as const } : {}),
      trackId: run.trackId,
      clipId: part.clipId,
      sourceId: run.sourceId,
      occurrenceId: run.occurrenceId,
      start: run.start,
      end: run.end,
      sourceStart: marker.start,
      sourceEnd: marker.end,
      ref: marker.ref,
    },
  };
}

/** UI edits, selection and history use result time. The raw timing stays on the source marker. */
export function eventOnTimeline(run: SequenceEventRun, marker: ReviewTelemetryMarker) {
  const raw = eventInRun(run, marker);
  if (!raw) return;
  if (run.excluded)
    return { ...raw, timeDomain: 'result' as const, start: run.start, end: run.start };
  const start = resultAt(run, marker.start);
  const end = resultAt(run, marker.end);
  const [projected] = resolveReviewInteractions([raw], {
    presses: [],
    overrides: [{ ref: raw.ref, timeDomain: 'result', start, end, enabled: true }],
  });
  return projected;
}
