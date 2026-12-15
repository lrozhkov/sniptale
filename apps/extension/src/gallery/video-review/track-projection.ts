import {
  buildReviewAudioTimeMap,
  buildReviewTimeMap,
  createReviewDisplayMap,
  reviewSegmentAtResult,
} from '../../features/video/review/timeline';
import type { ReviewEdit } from '../../features/video/review/types';

/** Navigation stays on the source axis while skipping removed head and tail spans. */
export function reviewTimelineNavigationBounds(duration: number, edits: readonly ReviewEdit[]) {
  const kept = buildReviewTimeMap(duration, edits).filter((segment) => segment.kind !== 'cut');
  return { start: kept[0]?.sourceStart ?? 0, end: kept.at(-1)?.sourceEnd ?? duration };
}

/** Advanced clips retain result times while every lane displays the original source axis. */
function createTimelineAxis(duration: number, edits: readonly ReviewEdit[]) {
  const segments = buildReviewTimeMap(duration, edits);
  const resultDuration = segments.at(-1)?.resultEnd ?? 0;
  const source = (time: number, edge: 'start' | 'end' = 'start') => {
    const visible = segments.filter((segment) => segment.kind !== 'cut');
    const part = visible.find((segment) =>
      edge === 'end'
        ? time > segment.resultStart && time <= segment.resultEnd
        : time >= segment.resultStart && time < segment.resultEnd
    );
    return part
      ? part.sourceStart + (time - part.resultStart) * part.rate
      : time <= 0
        ? (visible[0]?.sourceStart ?? 0)
        : (visible.at(-1)?.sourceEnd ?? duration);
  };
  const output = (time: number) => {
    const part = segments.find(
      (segment) => time >= segment.sourceStart && time < segment.sourceEnd
    );
    return part
      ? part.resultStart + (part.kind === 'cut' ? 0 : (time - part.sourceStart) / part.rate)
      : time <= 0
        ? 0
        : resultDuration;
  };
  return {
    duration,
    resultDuration,
    /** Visible music pieces share continuous output/sample time across source cuts. */
    slices: (start: number, end: number) =>
      segments
        .flatMap((part) => {
          if (part.kind === 'cut') return [];
          const from = Math.max(start, part.resultStart);
          const to = Math.min(end, part.resultEnd);
          return to > from
            ? [
                {
                  start: from,
                  end: to,
                  sourceStart:
                    from === part.resultStart
                      ? part.sourceStart
                      : part.sourceStart + (from - part.resultStart) * part.rate,
                  sourceEnd:
                    to === part.resultEnd
                      ? part.sourceEnd
                      : part.sourceStart + (to - part.resultStart) * part.rate,
                },
              ]
            : [];
        })
        .reduce<{ start: number; end: number; sourceStart: number; sourceEnd: number }[]>(
          (pieces, piece) => {
            const previous = pieces.at(-1);
            if (previous && previous.sourceEnd === piece.sourceStart) {
              previous.end = piece.end;
              previous.sourceEnd = piece.sourceEnd;
            } else pieces.push(piece);
            return pieces;
          },
          []
        ),
    source,
    output,
    cuts: segments.filter((segment) => segment.kind === 'cut'),
    position: (time: number, edge?: 'start' | 'end') => source(time, edge) / duration,
    delta: (at: number, pixels: number, width: number) =>
      output(at + (pixels / width) * duration) - output(at),
  };
}
/** Focus gestures use the original source clock, independent of cuts and video Speed. */
export function createTrackProjection(duration: number, edits: readonly ReviewEdit[]) {
  const base = createTimelineAxis(duration, edits);
  const display = createReviewDisplayMap(duration, edits);
  let audioPlacementDisplay: typeof display | undefined;
  const focus = createTimelineAxis(duration, []);
  const displacedSource = (at: number, pixels: number, width: number) =>
    display.displayToSource(display.sourceToDisplay(at) + (pixels / width) * display.duration);
  return {
    ...base,
    display,
    audioTimeline: buildReviewAudioTimeMap(duration, edits),
    audioPlacementDisplay: () =>
      (audioPlacementDisplay ??= base.cuts.length
        ? createReviewDisplayMap(
            duration,
            edits.filter((edit) => edit.kind !== 'cut')
          )
        : display),
    fromDisplay: display.displayToResult,
    originalDuration: duration,
    rawSource: base.source,
    position: (time: number, edge?: 'start' | 'end') =>
      display.resultToDisplay(time, edge) / display.duration,
    delta: (at: number, pixels: number, width: number) =>
      base.output(displacedSource(at, pixels, width)) - base.output(at),
    focus: {
      ...focus,
      position: (time: number, edge?: 'start' | 'end') =>
        display.sourceToDisplay(time, edge) / display.duration,
      delta: (at: number, pixels: number, width: number) => displacedSource(at, pixels, width) - at,
    },
  };
}
export type ReviewTrackProjection = ReturnType<typeof createTrackProjection>;

/** An original-audio range is authored on physical source, even on an independent clock. */
export function reviewOriginalAudioResultRange(
  segments: ReviewTrackProjection['audioTimeline'],
  range: { start: number; end: number }
) {
  if (!segments) return undefined;
  const first = segments.find(
    (part) =>
      part.kind !== 'cut' &&
      part.kind !== 'freeze' &&
      part.sourceEnd > range.start &&
      part.sourceStart < range.end
  );
  const last = segments.findLast(
    (part) =>
      part.kind !== 'cut' &&
      part.kind !== 'freeze' &&
      part.sourceEnd > range.start &&
      part.sourceStart < range.end
  );
  if (!first || !last) return undefined;
  return {
    start: first.resultStart + Math.max(0, range.start - first.sourceStart) / first.rate,
    end: last.resultEnd - Math.max(0, last.sourceEnd - range.end) / last.rate,
  };
}

/** Fully cut ranges retain their authored display coordinates. */
export function reviewOriginalAudioDisplayRange(
  projection: ReviewTrackProjection | undefined,
  range: { start: number; end: number }
) {
  if (!projection) return range;
  const { audioTimeline, display } = projection;
  const result = reviewOriginalAudioResultRange(audioTimeline, range);
  return result
    ? {
        start: display.resultToDisplay(result.start),
        end: display.resultToDisplay(result.end, 'end'),
      }
    : {
        start: display.sourceToDisplay(range.start),
        end: display.sourceToDisplay(range.end, 'end'),
      };
}

/** Audio holds and the silent tail return a constant source time for waveform sampling. */
export function reviewOriginalAudioSourceTime(projection: ReviewTrackProjection, at: number) {
  const { audioTimeline, display } = projection;
  if (!audioTimeline) return display.displayToSource(at);
  const time = display.displayToResult(at);
  const part = reviewSegmentAtResult(audioTimeline, time);
  if (!part) return audioTimeline.at(-1)?.sourceEnd ?? projection.originalDuration;
  return part.sourceStart + (part.kind === 'freeze' ? 0 : (time - part.resultStart) * part.rate);
}

/** Disposable rows are stable for the authored snapshot, including during gesture previews. */
export function reviewAudioClipRows(
  ranges: readonly { id: string; start: number; end: number; group?: number }[]
): Map<string, number> {
  const rows = new Map<string, number>();
  const ends: number[] = [];
  let group = 0;
  let offset = 0;
  for (const range of [...ranges].sort(
    (a, b) => (a.group ?? 0) - (b.group ?? 0) || a.start - b.start || a.id.localeCompare(b.id)
  )) {
    if ((range.group ?? 0) !== group) {
      group = range.group ?? 0;
      offset += ends.length;
      ends.length = 0;
    }
    const free = ends.findIndex((end) => end <= range.start);
    const row = free < 0 ? ends.length : free;
    ends[row] = range.end;
    rows.set(range.id, offset + row);
  }
  return rows;
}

/** Maps a lane pointer through inserted display time, with a source-axis fallback. */
export function reviewTimelinePointerSource(
  clientX: number,
  rect: { left: number; width: number },
  duration: number,
  projection: ReviewTrackProjection | undefined
): number {
  const position = (clientX - rect.left) / rect.width;
  return projection
    ? projection.display.displayToSource(position * projection.display.duration)
    : position * duration;
}
