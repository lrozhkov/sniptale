import {
  projectReviewVoiceoverAnchors,
  reviewVoiceoverCrossingFreezes,
} from '../review/voiceover-edits';
import { retimeReviewVoiceover } from '../review/voiceover-timing';
import type { QuickEditAudioClip } from '../review/advanced/types';
import type { ReviewTimeSegment } from '../review/time-segment';
import type {
  VideoProjectAudioClip,
  VideoProjectSourceVoiceoverClock,
  VideoProjectVideoClip,
} from './types/model';
import { normalizeClipPlaybackRate } from './timeline/rate';

type Placement = VideoProjectAudioClip | VideoProjectVideoClip;

export function sourceVoiceoverPlacementRange(placement: Placement) {
  const rate = normalizeClipPlaybackRate(placement.playbackRate ?? 1);
  const offset = placement.playbackWindow?.offset ?? 0;
  const holdAt = placement.playbackWindow?.holdAt ?? Infinity;
  return {
    rate,
    start: placement.sourceStart + Math.min(offset, holdAt) * rate,
    end:
      placement.sourceStart +
      Math.min(placement.sourceDuration, Math.min(offset + placement.duration, holdAt) * rate),
  };
}

/**
 * Projects an admitted whole take onto one current placement. The caller owns
 * binding admission and the immutable capture reference; returned slices are disposable.
 */
export function projectSourceVoiceoverPlacement(
  take: QuickEditAudioClip,
  reference: readonly ReviewTimeSegment[],
  placement: Placement,
  playbackClock?: VideoProjectSourceVoiceoverClock
): QuickEditAudioClip[] {
  if (take.dormant || !take.sourceAnchor?.length || !reference.length) return [];
  const { start, end, rate } = sourceVoiceoverPlacementRange(placement);
  if (end <= start) return [];
  const normalized = retimeReviewVoiceover(take, occurrenceClock(reference, start, end, rate));
  const anchors = normalized.sourceAnchor ?? [];
  const span: ReviewTimeSegment = {
    kind: rate === 1 ? 'keep' : 'speed',
    rate,
    sourceStart: start,
    sourceEnd: end,
    resultStart: placement.startTime,
    resultEnd: placement.startTime + (end - start) / rate,
  };
  const projection = playbackClock
    ? independentOccurrence(span, anchors, playbackClock)
    : { segments: [span], fillPhase: undefined };
  return projectReviewVoiceoverAnchors(
    take,
    anchors,
    projection.segments,
    projection.fillPhase ? 'fill' : 'source',
    projection.fillPhase
  ).flatMap((view, index) => {
    const skipped = Math.max(0, -view.timelineStart);
    if (skipped >= view.duration) return [];
    const samples = skipped * (view.playbackRate ?? 1);
    return [
      {
        ...view,
        id: `voice:${JSON.stringify([take.id, placement.id, index])}`,
        ...(skipped > 0
          ? {
              timelineStart: 0,
              sourceOffset: view.sourceOffset + samples,
              duration: view.duration - skipped,
              ...(view.fadePhase
                ? { fadePhase: { ...view.fadePhase, offset: view.fadePhase.offset + samples } }
                : {}),
            }
          : {}),
      },
    ];
  });
}

interface IndexedHolds {
  times: readonly number[];
  prefix: readonly number[];
}

function indexHolds(holds: VideoProjectSourceVoiceoverClock['audio']): IndexedHolds {
  const times: number[] = [];
  const prefix = [0];
  for (const hold of holds) {
    times.push(hold.sourceTime);
    prefix.push(prefix.at(-1)! + hold.duration);
  }
  return { times, prefix };
}

const clockIndexes = new WeakMap<
  VideoProjectSourceVoiceoverClock,
  { scene: IndexedHolds; audio: IndexedHolds }
>();

function through(holds: IndexedHolds, time: number, inclusive = true): number {
  let low = 0;
  let high = holds.times.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const point = holds.times[mid]!;
    if (point < time || (inclusive && point === time)) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Cumulative held duration already consumed from the uninterrupted take. */
function crossedBefore(
  anchors: NonNullable<QuickEditAudioClip['sourceAnchor']>,
  audio: IndexedHolds,
  time: number,
  inclusive = true
): number {
  let held = 0;
  let index = 0;
  while (index < anchors.length && anchors[index]!.start < time) {
    const first = anchors[index++]!;
    let last = first;
    while (
      index < anchors.length &&
      Math.abs(anchors[index]!.start - last.end) < 1e-7 &&
      Math.abs(anchors[index]!.offset - last.offset - last.duration) < 1e-7
    )
      last = anchors[index++]!;
    const afterStart = through(audio, first.start);
    const beforeEnd = Math.min(through(audio, time, inclusive), through(audio, last.end, false));
    held += audio.prefix[Math.max(afterStart, beforeEnd)]! - audio.prefix[afterStart]!;
  }
  return held;
}

/** Apply the retained clock to current physical source coverage, including restored Cut frames. */
function independentOccurrence(
  span: ReviewTimeSegment,
  anchors: NonNullable<QuickEditAudioClip['sourceAnchor']>,
  clock: VideoProjectSourceVoiceoverClock
) {
  let indexed = clockIndexes.get(clock);
  if (!indexed) {
    indexed = { scene: indexHolds(clock.scene), audio: indexHolds(clock.audio) };
    clockIndexes.set(clock, indexed);
  }
  const sceneStart = through(indexed.scene, span.sourceStart);
  const audioStart = through(indexed.audio, span.sourceStart, !clock.fill);
  const priorHoldDuration = crossedBefore(anchors, indexed.audio, span.sourceStart, !clock.fill);
  const corrections = new Map<number, number>();
  const add = (time: number, delta: number) => {
    corrections.set(time, (corrections.get(time) ?? 0) + delta);
  };
  add(
    span.sourceStart,
    indexed.audio.prefix[audioStart]! -
      indexed.scene.prefix[sceneStart]! -
      (clock.fill ? 0 : priorHoldDuration)
  );
  for (let i = sceneStart; i < clock.scene.length; i++) {
    const hold = clock.scene[i]!;
    if (hold.sourceTime >= span.sourceEnd) break;
    add(hold.sourceTime, -hold.duration);
  }
  const localHolds: ReviewTimeSegment[] = [];
  for (let i = audioStart; i < clock.audio.length; i++) {
    const { sourceTime, duration } = clock.audio[i]!;
    if (sourceTime >= span.sourceEnd) break;
    localHolds.push({
      kind: 'freeze',
      sourceStart: sourceTime,
      sourceEnd: sourceTime,
      resultStart: 0,
      resultEnd: duration,
      rate: 0,
    });
  }
  const crossed = new Set(reviewVoiceoverCrossingFreezes(anchors, localHolds));
  const fillings = new Map<number, number>();
  for (const hold of localHolds) {
    if (clock.fill) {
      add(hold.sourceStart, hold.resultEnd);
      if (crossed.has(hold)) {
        fillings.set(hold.sourceStart, (fillings.get(hold.sourceStart) ?? 0) + hold.resultEnd);
      }
    } else if (!crossed.has(hold)) add(hold.sourceStart, hold.resultEnd);
  }
  const points = [...corrections.keys()].sort((a, b) => a - b);
  const parts: ReviewTimeSegment[] = [];
  let delta = 0;
  for (const [index, point] of points.entries()) {
    delta += corrections.get(point)!;
    const result = span.resultStart + (point - span.sourceStart) / span.rate + delta;
    const end = points[index + 1] ?? span.sourceEnd;
    const fill = fillings.get(point);
    if (fill !== undefined)
      parts.push({
        kind: 'freeze',
        rate: 0,
        sourceStart: point,
        sourceEnd: point,
        resultStart: result - fill,
        resultEnd: result,
      });
    parts.push({
      ...span,
      sourceStart: point,
      sourceEnd: end,
      resultStart: result,
      resultEnd: result + (end - point) / span.rate,
    });
  }
  return {
    segments: parts,
    ...(clock.fill
      ? {
          fillPhase: {
            priorHoldDuration,
            totalHoldDuration: crossedBefore(anchors, indexed.audio, Infinity),
          },
        }
      : {}),
  };
}

function occurrenceClock(
  reference: readonly ReviewTimeSegment[],
  start: number,
  end: number,
  rate: number
): ReviewTimeSegment[] {
  const result: ReviewTimeSegment[] = [];
  let time = 0;
  for (const part of reference) {
    const points = [
      ...new Set([
        part.sourceStart,
        part.sourceEnd,
        Math.max(part.sourceStart, Math.min(part.sourceEnd, start)),
        Math.max(part.sourceStart, Math.min(part.sourceEnd, end)),
      ]),
    ].sort((left, right) => left - right);
    for (let index = 0; index < points.length - 1; index++) {
      const from = points[index]!,
        to = points[index + 1]!;
      if (to <= from) continue;
      const local = from >= start && to <= end;
      const kind = local ? (rate === 1 ? 'keep' : 'speed') : part.kind;
      const speed = local ? rate : part.rate;
      const duration = kind === 'cut' ? 0 : (to - from) / speed;
      result.push({
        kind,
        rate: speed,
        sourceStart: from,
        sourceEnd: to,
        resultStart: time,
        resultEnd: time + duration,
      });
      time += duration;
    }
  }
  return result;
}
