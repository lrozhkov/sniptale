import type { ReviewTimeSegment } from '../time-segment';
import type { ReviewTextFragment } from '../text-types';
import type { ReviewSequence } from './model';
import { sequenceSpeechClocks } from './audio';
import type { SequenceRange } from './model';

/** One native sample may have several result positions. Preserve all visible portions in output order. */
export function speechPieces(fragment: SequenceRange, segments: readonly ReviewTimeSegment[]) {
  const ranges: SequenceRange[] = [];
  let covered = 0;
  for (const part of segments) {
    const start = Math.max(fragment.start, part.sourceStart);
    const end = Math.min(fragment.end, part.sourceEnd);
    if (end <= start || part.rate <= 0) continue;
    const left = part.resultStart + (start - part.sourceStart) / part.rate;
    const right =
      end === part.sourceEnd
        ? part.resultEnd
        : part.resultStart + (end - part.sourceStart) / part.rate;
    covered += end - start;
    const previous = ranges.at(-1);
    if (previous && left <= previous.end + 1e-7) previous.end = Math.max(previous.end, right);
    else ranges.push({ start: left, end: right });
  }
  return {
    ranges,
    excludedFromResult: !ranges.length,
    partiallyExcluded: covered + 1e-7 < fragment.end - fragment.start,
  };
}

export function speechRange(fragment: ReviewTextFragment) {
  if (!fragment.materialTime) return;
  const pieces = speechPieces(fragment, fragment.materialTime).ranges;
  if (pieces.length) return { start: pieces[0]!.start, end: pieces.at(-1)!.end };
}

export function speechSampleAt(
  fragment: ReviewTextFragment,
  time: number,
  edge: 'start' | 'end' = 'start'
) {
  if (!fragment.materialTime) return time;
  const segment = fragment.materialTime.find((part) =>
    edge === 'end'
      ? part.resultStart < time && part.resultEnd >= time
      : part.resultStart <= time && part.resultEnd > time
  );
  if (!segment) return;
  return segment.sourceStart + (time - segment.resultStart) * segment.rate;
}

/** One recognition request per retained native interval, even if a split exposes the same audio twice. */
export function originalSpeechRanges(
  segments: readonly ReviewTimeSegment[],
  selected?: SequenceRange
) {
  const ranges: SequenceRange[] = [];
  const native = segments
    .flatMap((part) => {
      const start = selected ? Math.max(part.resultStart, selected.start) : part.resultStart;
      const end = selected ? Math.min(part.resultEnd, selected.end) : part.resultEnd;
      if (start >= end) return [];
      return [
        {
          start: part.sourceStart + (start - part.resultStart) * part.rate,
          end:
            end === part.resultEnd
              ? part.sourceEnd
              : part.sourceStart + (end - part.resultStart) * part.rate,
        },
      ];
    })
    .sort((a, b) => a.start - b.start);
  for (const interval of native) {
    const previous = ranges.at(-1);
    if (previous && interval.start <= previous.end)
      previous.end = Math.max(previous.end, interval.end);
    else ranges.push({ ...interval });
  }
  return ranges;
}

/** Project once per document. Keep the saved phrase, source word times and take snapshot unchanged. */
export function projectSpeech(sequence: ReviewSequence | undefined) {
  let clocks: ReturnType<typeof sequenceSpeechClocks> | undefined;
  return (fragment: ReviewTextFragment) => {
    const occurrence = fragment.origin?.occurrenceId;
    if (!sequence || !occurrence || fragment.timeDomain !== 'source') return fragment;
    clocks ??= sequenceSpeechClocks(sequence);
    return { ...fragment, materialTime: clocks.get(occurrence)?.segments ?? [] };
  };
}
