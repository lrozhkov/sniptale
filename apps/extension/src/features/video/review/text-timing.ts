import { retimeReviewResultRange } from './timeline-placement';
import type { QuickEditAudioClip } from './advanced/types';
import type { ReviewTextDocument, ReviewTextFragment } from './text-types';
import type { ReviewTimeSegment } from './time-segment';
import type { ReviewEdit } from './types';
import {
  anchorReviewVoiceover,
  anchorReviewVoiceoverAtSource,
  normalizeReviewVoiceoverTempo,
  projectReviewVoiceover,
  reviewVoiceoverNativeIntervals,
  reviewVoiceoverRange,
  resultRangeOverlapsFreeze,
} from './voiceover-edits';
import { retimeReviewVoiceover, reviewVoiceoverSampleDelta } from './voiceover-timing';

/** Temporal adapter only: text does not acquire an audio resource or an audio lifetime. */
function textClip(fragment: ReviewTextFragment): QuickEditAudioClip {
  return {
    id: fragment.id,
    assetId: 'text-timing',
    timelineStart: fragment.start,
    sourceOffset: 0,
    duration: fragment.sourceAnchor?.duration ?? fragment.end - fragment.start,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    ...(fragment.sourceAnchor ? { sourceAnchor: fragment.sourceAnchor.spans } : {}),
  };
}

/** Captures the authored text clock before the first new video timing command. */
function anchorText(fragment: ReviewTextFragment, map: readonly ReviewTimeSegment[]) {
  if (fragment.sourceAnchor) return fragment;
  const source = fragment.timeDomain === 'source';
  const duration = source
    ? reviewVoiceoverSampleDelta(fragment.start, fragment.end, 1, map)
    : fragment.end - fragment.start;
  const clip = { ...textClip(fragment), duration };
  const anchored = source
    ? anchorReviewVoiceoverAtSource(clip, map)
    : anchorReviewVoiceover(clip, map);
  if (!anchored.sourceAnchor) return fragment;
  const offset = (time: number) =>
    source ? reviewVoiceoverSampleDelta(fragment.start, time, 1, map) : time - fragment.start;
  return {
    ...fragment,
    sourceAnchor: {
      duration,
      spans: anchored.sourceAnchor,
      ...(fragment.words
        ? {
            words: fragment.words.map((word) => ({
              ...word,
              start: offset(word.start),
              end: offset(word.end),
            })),
          }
        : {}),
    },
  };
}

/** Exact visible slices use the same native-duration projection as an ordinary voice take. */
export function projectAnchoredReviewText(
  fragment: ReviewTextFragment,
  map: readonly ReviewTimeSegment[]
) {
  const voice = fragment.origin?.kind === 'voiceover';
  const slices = projectReviewVoiceover(
    [textClip(fragment)],
    map,
    voice ? 'continue' : 'source'
  ).map((slice) => ({
    start: slice.timelineStart,
    end: slice.timelineStart + slice.duration,
  }));
  const source = reviewTextSourceInterval(fragment, map);
  for (const part of map) {
    if (voice) break;
    if (part.kind !== 'freeze') continue;
    const time = part.sourceStart;
    if (source.start <= time && time < source.end)
      slices.push({ start: part.resultStart, end: part.resultEnd });
  }
  return slices.sort((a, b) => a.start - b.start);
}

/** The timeline retains source positions, including text temporarily hidden by a Cut. */
export function reviewTextSourceInterval(
  fragment: ReviewTextFragment,
  map: readonly ReviewTimeSegment[]
) {
  return reviewVoiceoverRange(retimeReviewVoiceover(textClip(fragment), map));
}

/** New video commands retain native text timing without changing legacy history replay. */
export function retimeReviewTextDocument(
  document: ReviewTextDocument,
  before: readonly ReviewTimeSegment[],
  after: readonly ReviewTimeSegment[],
  previousEdit: ReviewEdit | null,
  nextEdit: ReviewEdit | null,
  preserveResultText = false,
  preserveHeldResultText = false,
  speeds?: readonly Extract<ReviewEdit, { kind: 'speed' }>[]
): ReviewTextDocument {
  return {
    ...document,
    fragments: document.fragments.flatMap((original) => {
      const held =
        preserveHeldResultText &&
        original.timeDomain === 'result' &&
        !original.sourceAnchor &&
        resultRangeOverlapsFreeze(original.start, original.end, before);
      if (
        preserveResultText &&
        original.timeDomain === 'result' &&
        !original.sourceAnchor &&
        (!preserveHeldResultText || held)
      ) {
        const range = retimeReviewResultRange(original, before, after);
        // Held result text has no complete native source span. Its own clock retains
        // the authored duration and word offsets when the surrounding video changes.
        if (held) {
          if (range.start === original.start) return [original];
          const translate = (time: number) => range.start + (time - original.start);
          return [
            {
              ...original,
              start: range.start,
              end: translate(original.end),
              ...(original.words
                ? {
                    words: original.words.map((word) => ({
                      ...word,
                      start: translate(word.start),
                      end: translate(word.end),
                    })),
                  }
                : {}),
            },
          ];
        }
        if (range.end <= range.start) return [];
        let previousWordEnd = range.start;
        return [
          {
            ...original,
            ...range,
            ...(original.words
              ? {
                  words: original.words.flatMap((word) => {
                    const projected = retimeReviewResultRange(word, before, after);
                    const start = Math.max(previousWordEnd, projected.start);
                    const end = Math.min(range.end, projected.end);
                    if (end <= start) return [];
                    previousWordEnd = end;
                    return [{ ...word, start, end }];
                  }),
                }
              : {}),
          },
        ];
      }
      const fragment = anchorText(original, before);
      if (!fragment.sourceAnchor) return original;
      const clip = normalizeReviewVoiceoverTempo(
        textClip(fragment),
        previousEdit,
        nextEdit,
        speeds
      );
      const sourceAnchor = { ...fragment.sourceAnchor, spans: clip.sourceAnchor! };
      const holdPolicy =
        preserveResultText && fragment.origin?.kind === 'voiceover' ? 'continue' : 'source';
      const slices = projectReviewVoiceover([clip], after, holdPolicy);
      const start = slices.length
        ? Math.min(...slices.map((slice) => slice.timelineStart))
        : fragment.start;
      const end = slices.length
        ? Math.max(...slices.map((slice) => slice.timelineStart + slice.duration))
        : fragment.end;
      const { words: _words, ...base } = fragment;
      const words = sourceAnchor.words?.flatMap((word) => {
        const ranges = reviewVoiceoverNativeIntervals(clip, word, after, holdPolicy);
        return ranges.length
          ? [{ text: word.text, start: ranges[0]!.start, end: ranges.at(-1)!.end }]
          : [];
      });
      return {
        ...base,
        timeDomain: 'result' as const,
        start,
        end,
        sourceAnchor,
        ...(words?.length ? { words } : {}),
      };
    }),
  };
}
