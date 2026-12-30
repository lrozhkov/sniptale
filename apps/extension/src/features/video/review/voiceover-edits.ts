import {
  buildVoiceoverTimingSpan,
  capturedAudioMotion,
  motionDelta,
  moveWithinMotion,
  voiceoverGroupStart,
  firstAnchorEndingAfterSource,
  firstSegmentEndingAfterSource,
  retimeReviewVoiceover,
  reviewVoiceoverSampleDelta,
  reviewVoiceoverSourceAtOffset,
} from './voiceover-timing';
import {
  MAX_AUDIO_ANCHOR_SPANS_PER_CLIP,
  MAX_AUDIO_ANCHOR_CONVERSION_STEPS,
  MAX_TOTAL_AUDIO_ANCHOR_SPANS,
} from './voiceover-validation';
import {
  anchorReviewVisualBounded,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  projectReviewVisualAnchor,
  type ReviewVisualPlacement,
} from './visual-anchor';
import type { QuickEditAudioClip, QuickEditVoiceoverAnchor } from './advanced/types';
import {
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  type ReviewTimeSegment,
} from './time-segment';
import type { ReviewEdit } from './types';
import { projectHeldAudioPlacement, withReviewAudioTail } from './held-audio-edit';

/** Shared work and allocation budget for generated audio anchors during Cut/redo replay. */
export interface AudioAnchorConversionBudget {
  remainingSpans: number;
  remainingSteps: number;
}

/** First segment with resultEnd > start; valid because buildReviewTimeMap result times are monotonic. */
export function firstSegmentEndingAfterResult(
  map: readonly ReviewTimeSegment[],
  start: number
): number {
  let low = 0;
  let high = map.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (map[mid]!.resultEnd <= start) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** First segment with sourceEnd >= source (lands at or just before any freeze at source). */
function firstSegmentAtOrAfterSource(map: readonly ReviewTimeSegment[], source: number): number {
  let low = 0;
  let high = map.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (map[mid]!.sourceEnd < source) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Replaces creation-time compensation with native sample timing when a new Speed
 * command affects a retained recording. Later anchors move, preserving sample
 * order and authored source gaps; unrelated recordings and legacy replay do not.
 */
export function normalizeReviewVoiceoverTempo(
  clip: QuickEditAudioClip,
  before: ReviewEdit | null,
  after: ReviewEdit | null,
  speeds?: readonly Extract<ReviewEdit, { kind: 'speed' }>[]
): QuickEditAudioClip {
  if (!clip.sourceAnchor || clip.dormant) return clip;
  const previous = before?.kind === 'speed' ? before : null;
  const next = after?.kind === 'speed' ? after : null;
  if (!previous && !next && !speeds?.length) return clip;
  if (
    previous &&
    next &&
    previous.start === next.start &&
    previous.end === next.end &&
    previous.rate === next.rate &&
    !previous.ramp &&
    !next.ramp
  )
    return clip;
  const anchors = clip.sourceAnchor;
  const hasUnratedCompensation = anchors.some(
    (span) => span.rate === undefined && Math.abs(span.end - span.start - span.duration) > 1e-7
  );
  const overlapsUnrated = anchors.some(
    (span) =>
      span.rate === undefined &&
      (speeds ?? [previous, next]).some(
        (edit) => edit && span.start < edit.end && span.end > edit.start
      )
  );
  if (!hasUnratedCompensation || !overlapsUnrated) return clip;
  let start = anchors[0]!.start;
  const normalized = anchors.map((span, index) => {
    const keepRated =
      span.rate !== undefined &&
      (span.ramp ? start === span.start : Math.abs(start - span.start) < 1e-7);
    const end =
      keepRated && span.ramp
        ? span.end
        : start + (keepRated ? span.end - span.start : span.duration);
    const { rate: _rate, ramp: _ramp, ...rest } = span;
    const result = keepRated ? { ...span, start, end } : { ...rest, start, end };
    const following = anchors[index + 1];
    start = end + (following ? following.start - span.end : 0);
    return result;
  });
  return { ...clip, sourceAnchor: normalized };
}

/** Bounded version of anchorReviewVoiceover; returns null before exceeding budget. */
export function anchorReviewVoiceoverBounded(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[],
  budget: AudioAnchorConversionBudget
): QuickEditAudioClip | null {
  if (clip.timeDomain === 'result' || clip.sourceAnchor || clip.dormant) return clip;
  const tempo = clip.tempo ?? 1;
  const clipStart = clip.timelineStart;
  const clipEnd = clipStart + clip.duration / tempo;
  const anchors: QuickEditVoiceoverAnchor[] = [];
  const startIndex = firstSegmentEndingAfterResult(map, clipStart);
  for (let i = startIndex; i < map.length; i += 1) {
    const segment = map[i]!;
    if (segment.resultStart >= clipEnd) break;
    budget.remainingSteps -= 1;
    if (budget.remainingSteps < 0) return null;
    if (segment.kind === 'cut' || segment.kind === 'freeze') continue;
    const start = Math.max(clipStart, segment.resultStart);
    const end = Math.min(clipEnd, segment.resultEnd);
    if (end <= start) continue;
    if (Number.isFinite(budget.remainingSpans) && anchors.length >= MAX_AUDIO_ANCHOR_SPANS_PER_CLIP)
      return null;
    budget.remainingSpans -= 1;
    if (budget.remainingSpans < 0) return null;
    anchors.push({
      start:
        start === segment.resultStart
          ? segment.sourceStart
          : reviewSegmentSourceTime(segment, start),
      end: end === segment.resultEnd ? segment.sourceEnd : reviewSegmentSourceTime(segment, end),
      offset: (start - clipStart) * tempo,
      duration: (end - start) * tempo,
    });
  }
  const last = map.at(-1);
  const covered = anchors.at(-1);
  // Preserve an authored tail beyond the current video end instead of silently trimming it.
  const offset = covered ? covered.offset + covered.duration : 0;
  if (last && clip.duration - offset > 1e-7) {
    if (Number.isFinite(budget.remainingSpans) && anchors.length >= MAX_AUDIO_ANCHOR_SPANS_PER_CLIP)
      return null;
    budget.remainingSpans -= 1;
    if (budget.remainingSpans < 0) return null;
    const start = covered?.end ?? last.sourceEnd + Math.max(0, clipStart - last.resultEnd);
    anchors.push({
      start,
      end: start + (clip.duration - offset) / tempo,
      offset,
      duration: clip.duration - offset,
    });
  } else if (covered) {
    // Boundary arithmetic must not create a zero-width tail rejected by durable parsing.
    covered.duration += clip.duration - offset;
  }
  return anchors.length
    ? { ...clip, timelineStart: anchors[0]!.start, sourceAnchor: anchors }
    : clip;
}

/** Captures the original video placement without trimming the audio asset or dropping a record. */
export function anchorReviewVoiceover(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  return anchorReviewVoiceoverBounded(clip, map, {
    remainingSpans: Number.POSITIVE_INFINITY,
    remainingSteps: Number.POSITIVE_INFINITY,
  })!;
}

/** True when a result-time interval overlaps any inserted freeze hold. */
export function resultRangeOverlapsFreeze(
  start: number,
  end: number,
  map: readonly ReviewTimeSegment[]
): boolean {
  if (end <= start) return false;
  for (let i = firstSegmentEndingAfterResult(map, start); i < map.length; i += 1) {
    const segment = map[i]!;
    if (segment.resultStart >= end) break;
    if (segment.kind === 'freeze' && start < segment.resultEnd && end > segment.resultStart)
      return true;
  }
  return false;
}

/**
 * Bounded conversion of a result-clock audio clip onto the source clock when it does not
 * overlap any inserted freeze hold. Returns null before allocating over budget.
 */
export function anchorReviewAudioClipBounded(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[],
  budget: AudioAnchorConversionBudget,
  preserveHeldPlacement = false
): QuickEditAudioClip | null {
  if (clip.binding === 'timeline' || clip.sourceAnchor || clip.freezePlacement || clip.dormant)
    return clip;
  if (clip.timeDomain !== 'result') return anchorReviewVoiceoverBounded(clip, map, budget);
  const tempo = clip.tempo ?? 1;
  const clipStart = clip.timelineStart;
  const clipEnd = clipStart + clip.duration / tempo;
  const first = firstSegmentEndingAfterResult(map, clipStart);
  for (let i = first; i < map.length; i += 1) {
    const segment = map[i]!;
    if (segment.resultStart >= clipEnd) break;
    budget.remainingSteps -= 1;
    if (budget.remainingSteps < 0) return null;
    if (
      segment.kind === 'freeze' &&
      clipStart < segment.resultEnd &&
      clipEnd > segment.resultStart
    ) {
      if (!preserveHeldPlacement) return clip;
      const end = firstSegmentEndingAfterResult(map, clipEnd);
      budget.remainingSteps -= Math.min(map.length, end + 1) - first;
      if (budget.remainingSteps < 0) return null;
      const captured = anchorReviewVisualBounded<ReviewVisualPlacement>(
        { start: clipStart, end: clipEnd },
        map,
        Math.min(MAX_REVIEW_VISUAL_ANCHOR_SPANS, budget.remainingSpans)
      );
      if (!captured) return null;
      budget.remainingSpans -= captured.spanCount;
      return captured.item.visualAnchor
        ? { ...clip, freezePlacement: captured.item.visualAnchor }
        : clip;
    }
  }
  const { timeDomain: _timeDomain, ...sourceClip } = clip;
  const anchored = anchorReviewVoiceoverBounded(sourceClip, map, budget);
  if (!anchored) return null;
  return anchored.sourceAnchor ? anchored : clip;
}

/**
 * Anchors a result-clock audio clip on the source clock when it does not overlap
 * any inserted freeze hold; clips overlapping or inside a hold remain in result time.
 */
export function anchorReviewAudioClip(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[],
  preserveHeldPlacement = false
): QuickEditAudioClip {
  return anchorReviewAudioClipBounded(
    clip,
    map,
    { remainingSpans: Number.POSITIVE_INFINITY, remainingSteps: Number.POSITIVE_INFINITY },
    preserveHeldPlacement
  )!;
}

/** Captures an independent insertion while retaining a valid result-clock tail beyond the source. */
export function anchorIndependentAudioClip(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  const end = clip.timelineStart + clip.duration / (clip.tempo ?? 1);
  return clip.timeDomain === 'result' && end <= (map.at(-1)?.resultEnd ?? 0)
    ? anchorReviewAudioClip(clip, map, true)
    : clip;
}

/** Capture both the physical prefix and the external samples after the source ends. */
export function anchorReviewAudioTail(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[],
  budget: AudioAnchorConversionBudget
): QuickEditAudioClip | null {
  const last = map.at(-1);
  if (!last) return clip;
  const end = clip.timelineStart + clip.duration / (clip.tempo ?? 1);
  budget.remainingSteps -= map.length;
  if (budget.remainingSteps < 0) return null;
  const extended = withReviewAudioTail(map, last.sourceEnd + end - last.resultEnd);
  const captured = anchorReviewVisualBounded<ReviewVisualPlacement>(
    { start: clip.timelineStart, end },
    extended,
    Math.min(MAX_REVIEW_VISUAL_ANCHOR_SPANS, budget.remainingSpans)
  );
  if (!captured?.item.visualAnchor) return null;
  budget.remainingSpans -= captured.spanCount;
  return { ...clip, freezePlacement: captured.item.visualAnchor };
}

/**
 * Captures the effective pre-Cut Speed rate on any newly or still cut source interval of an
 * anchored clip during a flagged v44 Cut operation, and clears obsolete rates on uncut spans.
 * Walks clip.sourceAnchor in a single bounded pass without allocating an unbounded pre-Cut array.
 * Returns null if the generated spans or segment visits exceed budget.
 */
export function captureReviewAudioCutPhase(
  clip: QuickEditAudioClip,
  previous: readonly ReviewTimeSegment[],
  next: readonly ReviewTimeSegment[],
  budget: AudioAnchorConversionBudget
): QuickEditAudioClip | null {
  const original = clip.sourceAnchor;
  if (!original?.length || clip.dormant || !previous.length || !next.length) return clip;
  const hasStoredRate = original.some((span) => span.rate !== undefined);
  if (!hasStoredRate) {
    const overlapsSpeed = cutOverlapsPreviousSpeed(previous, next, original[0]!.start, budget);
    if (overlapsSpeed === null) return null;
    if (!overlapsSpeed) return clip;
  }

  const tempo = clip.tempo ?? 1;
  const groups: QuickEditVoiceoverAnchor[] = [];
  for (const anchor of original) {
    budget.remainingSteps -= 1;
    if (budget.remainingSteps < 0) return null;
    const prev = groups.at(-1);
    if (prev && Math.abs(prev.end - anchor.start) < 1e-7) {
      prev.end = anchor.end;
      prev.duration += anchor.duration;
    } else groups.push({ ...anchor });
  }
  const anchors: QuickEditVoiceoverAnchor[] = [];
  let previousEnd: number | undefined;
  let nextIndex = 0;
  let prevIndex = 0;
  let ratedIndex = 0;
  let anyRated = false;
  for (const [index, group] of groups.entries()) {
    let source = voiceoverGroupStart(groups, index, previousEnd);
    let offset = group.offset;
    let remaining = group.duration;
    if (index === 0 || (nextIndex < next.length && next[nextIndex]!.sourceStart > source)) {
      nextIndex = firstSegmentEndingAfterSource(next, source);
    }
    if (index === 0 || (prevIndex < previous.length && previous[prevIndex]!.sourceStart > source)) {
      prevIndex = firstSegmentEndingAfterSource(previous, source);
    }
    if (
      hasStoredRate &&
      ratedIndex > 0 &&
      ratedIndex < original.length &&
      original[ratedIndex]!.start > source
    ) {
      ratedIndex = firstAnchorEndingAfterSource(original, source);
    }
    do {
      budget.remainingSteps -= 1;
      if (budget.remainingSteps < 0) return null;
      while (nextIndex < next.length && next[nextIndex]!.sourceEnd <= source) {
        nextIndex += 1;
        budget.remainingSteps -= 1;
        if (budget.remainingSteps < 0) return null;
      }
      const nextCand = next[nextIndex];
      const nextPart =
        nextCand && source >= nextCand.sourceStart && source < nextCand.sourceEnd
          ? nextCand
          : undefined;
      let rate = nextPart?.kind === 'speed' ? nextPart.rate : 1;
      let ramp = nextPart?.ramp;
      let boundary = nextPart ? nextPart.sourceEnd : Number.POSITIVE_INFINITY;
      let preserveRate = false;
      if (nextPart?.kind === 'cut') {
        while (prevIndex < previous.length && previous[prevIndex]!.sourceEnd <= source) {
          prevIndex += 1;
          budget.remainingSteps -= 1;
          if (budget.remainingSteps < 0) return null;
        }
        const prevCand = previous[prevIndex];
        const prevPart =
          prevCand && source >= prevCand.sourceStart && source < prevCand.sourceEnd
            ? prevCand
            : undefined;
        if (prevPart?.kind === 'speed') {
          rate = prevPart.rate;
          ramp = prevPart.ramp;
          boundary = Math.min(nextPart.sourceEnd, prevPart.sourceEnd);
          preserveRate = true;
        } else if (prevPart?.kind === 'cut') {
          const cutBoundary = Math.min(nextPart.sourceEnd, prevPart.sourceEnd);
          if (hasStoredRate) {
            while (
              ratedIndex < original.length &&
              (original[ratedIndex]!.rate === undefined || original[ratedIndex]!.end <= source)
            ) {
              ratedIndex += 1;
              budget.remainingSteps -= 1;
              if (budget.remainingSteps < 0) return null;
            }
            const rated = original[ratedIndex];
            if (rated && rated.start <= source && source < rated.end) {
              rate = rated.rate!;
              ramp = capturedAudioMotion(rated)?.window(rated.start, rated.end);
              boundary = Math.min(cutBoundary, rated.end);
              preserveRate = true;
            } else if (rated && rated.start > source && rated.start < cutBoundary) {
              boundary = rated.start;
            } else {
              boundary = cutBoundary;
            }
          } else {
            boundary = cutBoundary;
          }
        } else if (prevPart) {
          boundary = Math.min(nextPart.sourceEnd, prevPart.sourceEnd);
        }
      }
      if (preserveRate) anyRated = true;
      if (anchors.length >= MAX_AUDIO_ANCHOR_SPANS_PER_CLIP) return null;
      budget.remainingSpans -= 1;
      if (budget.remainingSpans < 0) return null;
      const span = buildVoiceoverTimingSpan({
        source,
        offset,
        remaining,
        boundary: nextPart ? boundary : undefined,
        ramp,
        rate,
        tempo,
        preserveRate,
      });
      anchors.push(span);
      source = span.end;
      offset += span.duration;
      remaining -= span.duration;
    } while (remaining > 1e-7);
    previousEnd = source;
  }
  if (!hasStoredRate && !anyRated) return clip;
  return { ...clip, timelineStart: anchors[0]!.start, sourceAnchor: anchors };
}

/** True when any cut in next at or after fromSource overlaps a non-unit Speed in previous. */
function cutOverlapsPreviousSpeed(
  previous: readonly ReviewTimeSegment[],
  next: readonly ReviewTimeSegment[],
  fromSource: number,
  budget: AudioAnchorConversionBudget
): boolean | null {
  let prevIndex = firstSegmentEndingAfterSource(previous, fromSource);
  for (let i = firstSegmentEndingAfterSource(next, fromSource); i < next.length; i += 1) {
    const part = next[i]!;
    budget.remainingSteps -= 1;
    if (budget.remainingSteps < 0) return null;
    if (part.kind !== 'cut') continue;
    while (prevIndex < previous.length && previous[prevIndex]!.sourceEnd <= part.sourceStart) {
      prevIndex += 1;
      budget.remainingSteps -= 1;
      if (budget.remainingSteps < 0) return null;
    }
    for (let j = prevIndex; j < previous.length; j += 1) {
      const prevPart = previous[j]!;
      if (prevPart.sourceStart >= part.sourceEnd) break;
      budget.remainingSteps -= 1;
      if (budget.remainingSteps < 0) return null;
      if (prevPart.kind === 'speed') return true;
    }
  }
  return false;
}

/** Places new source-authored audio through Cut (1x) and Speed, retaining every sample. */
export function anchorReviewVoiceoverAtSource(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[],
  trimOffset = 0
): QuickEditAudioClip {
  const start = reviewVoiceoverSourceAtOffset(clip.timelineStart, trimOffset, clip.tempo ?? 1, map);
  return retimeReviewVoiceover(
    {
      ...clip,
      timelineStart: start,
      sourceAnchor: [
        {
          start,
          end: start + clip.duration / (clip.tempo ?? 1),
          offset: 0,
          duration: clip.duration,
        },
      ],
    },
    map
  );
}

/** Source coordinates of the single retained record, including portions hidden by cuts. */
export function reviewVoiceoverRange(clip: QuickEditAudioClip) {
  return {
    start: clip.sourceAnchor?.[0]?.start ?? clip.timelineStart,
    end: clip.sourceAnchor?.at(-1)?.end ?? clip.timelineStart + clip.duration / (clip.tempo ?? 1),
  };
}

/** Automatic suppression never changes the recording's authored mute flag. */
export function isReviewVoiceoverCut(
  clip: QuickEditAudioClip,
  map?: readonly ReviewTimeSegment[]
): boolean {
  const anchors = clip.sourceAnchor;
  if (!anchors?.length || !map?.length) return false;
  let segIndex = firstSegmentEndingAfterSource(map, anchors[0]!.start);
  for (const anchor of anchors) {
    while (segIndex < map.length && map[segIndex]!.sourceEnd <= anchor.start) segIndex += 1;
    for (let i = segIndex; i < map.length; i += 1) {
      const part = map[i]!;
      if (part.sourceStart >= anchor.end) break;
      if (part.kind === 'cut' && anchor.start < part.sourceEnd && anchor.end > part.sourceStart)
        return true;
    }
  }
  return false;
}

/** Visible recording slices retain sample offsets and fade phase; stored recordings remain whole. */
export function projectReviewVoiceover(
  clips: readonly QuickEditAudioClip[],
  map?: readonly ReviewTimeSegment[],
  holdPolicy: 'continue' | 'source' | 'fill' = 'continue'
): QuickEditAudioClip[] {
  return clips.flatMap((clip) => {
    if (clip.freezePlacement && map)
      return projectHeldReviewAudio(
        clip,
        projectHeldAudioPlacement(clip, clip.freezePlacement, map),
        map
      );
    if (!clip.sourceAnchor || !map) {
      const tempo = clip.tempo ?? 1;
      return tempo === 1
        ? [clip]
        : [
            {
              ...clip,
              duration: clip.duration / tempo,
              playbackRate: tempo,
              fadePhase: { offset: 0, duration: clip.duration },
            },
          ];
    }
    const anchors = retimeReviewVoiceover(clip, map).sourceAnchor ?? clip.sourceAnchor;
    return projectReviewVoiceoverAnchors(clip, anchors, map, holdPolicy);
  });
}

export function timelineAudioFits(
  audio: { music: readonly QuickEditAudioClip[]; voiceover: readonly QuickEditAudioClip[] },
  duration: number | (() => number)
) {
  let end = typeof duration === 'number' ? duration : undefined;
  for (const lane of [audio.music, audio.voiceover]) {
    for (const clip of lane) {
      if (clip.binding !== 'timeline') continue;
      end ??= typeof duration === 'number' ? duration : duration();
      // Absorb accumulated float error well below one sample at 192 kHz.
      if (clip.timelineStart + clip.duration / (clip.tempo ?? 1) > end + 1e-7) return false;
    }
  }
  return true;
}

/** Bounds of the visible waveform including any gap between surviving slices. */
export function reviewAudioClipResultRange(
  clip: QuickEditAudioClip,
  map: readonly ReviewTimeSegment[],
  lane: 'music' | 'voiceover'
): { start: number; end: number } | undefined {
  if (clip.dormant) return undefined;
  const slices = projectReviewVoiceover([clip], map, lane === 'music' ? 'fill' : 'continue');
  const first = slices[0];
  const last = slices.at(-1);
  return first && last
    ? { start: first.timelineStart, end: last.timelineStart + last.duration }
    : undefined;
}

export function audioBindingBudget(): AudioAnchorConversionBudget {
  return {
    remainingSpans: MAX_TOTAL_AUDIO_ANCHOR_SPANS,
    remainingSteps: MAX_AUDIO_ANCHOR_CONVERSION_STEPS,
  };
}

/**
 * Switch clocks at the first audible frame. Keep the whole take, including samples
 * that previously fell inside a cut. A hidden take retains its last placement.
 */
export function bindReviewAudioClip(
  clip: QuickEditAudioClip,
  binding: NonNullable<QuickEditAudioClip['binding']>,
  map: readonly ReviewTimeSegment[],
  lane: 'music' | 'voiceover',
  start?: number,
  budget = audioBindingBudget()
): QuickEditAudioClip {
  const timelineStart =
    start ?? reviewAudioClipResultRange(clip, map, lane)?.start ?? clip.timelineStart;
  const { sourceAnchor: _source, freezePlacement: _held, dormant: _hidden, ...rest } = clip;
  const result = { ...rest, binding, timeDomain: 'result' as const, timelineStart };
  if (binding === 'timeline') return result;
  if (timelineStart + clip.duration / (clip.tempo ?? 1) > (map.at(-1)?.resultEnd ?? 0) + 1e-7)
    throw Error('audio-outside-timeline');
  const anchored = anchorReviewAudioClipBounded(result, map, budget, true);
  if (!anchored || (!anchored.sourceAnchor && !anchored.freezePlacement))
    throw Error('invalid-track');
  return anchored;
}

/** Projects surviving source and Freeze spans without moving the retained asset phase. */
function projectHeldReviewAudio(
  clip: QuickEditAudioClip,
  placement: NonNullable<QuickEditAudioClip['freezePlacement']>,
  map: readonly ReviewTimeSegment[]
) {
  const { freezePlacement: _placement, ...recording } = clip;
  const tempo = clip.tempo ?? 1;
  const end = placement.at(-1);
  const segments = end && !end.freezeId ? withReviewAudioTail(map, end.end) : map;
  const slices = projectReviewVisualAnchor(placement, segments).map((slice, index) => {
    const offset = slice.offset * tempo;
    return {
      ...recording,
      id: `${clip.id}:held:${index}`,
      timelineStart: slice.start,
      sourceOffset: clip.sourceOffset + offset,
      duration: slice.end - slice.start,
      playbackRate: tempo * slice.rate,
      fadePhase: { offset, duration: clip.duration },
    };
  });
  return joinContinuousReviewAudio(clip.id, slices);
}

/** Adjacent retimed spans can divide one intact take at an inserted-video boundary. */
function crossesContinuousAudio(
  anchors: readonly QuickEditVoiceoverAnchor[],
  time: number
): boolean {
  let low = 0;
  let high = anchors.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (anchors[mid]!.end <= time - 1e-7) low = mid + 1;
    else high = mid;
  }
  const span = anchors[low];
  if (!span) return false;
  if (span.start < time && time < span.end) return true;
  if (span.start < time && Math.abs(span.end - time) < 1e-7) {
    const right = anchors[low + 1];
    return Boolean(
      right &&
      Math.abs(right.start - time) < 1e-7 &&
      right.end > time &&
      Math.abs(span.offset + span.duration - right.offset) < 1e-7
    );
  }
  return false;
}

/** Freeze holds whose insertion point crosses one continuous anchored audio span. */
export function reviewVoiceoverCrossingFreezes(
  anchors: readonly QuickEditVoiceoverAnchor[],
  map: readonly ReviewTimeSegment[]
): ReviewTimeSegment[] {
  return map.filter(
    (part) => part.kind === 'freeze' && crossesContinuousAudio(anchors, part.sourceStart)
  );
}

/** Music fills inserted video with subsequent asset samples; recorded takes keep their native length. */
export function projectReviewVoiceoverAnchors(
  clip: QuickEditAudioClip,
  anchors: readonly QuickEditVoiceoverAnchor[],
  map: readonly ReviewTimeSegment[],
  holdPolicy: 'continue' | 'source' | 'fill' = 'continue',
  fillPhase?: { priorHoldDuration: number; totalHoldDuration: number }
): QuickEditAudioClip[] {
  const { sourceAnchor: _anchor, ...recording } = clip;
  const crossingHolds = reviewVoiceoverCrossingFreezes(anchors, map);
  const crossingHoldSet = new Set(crossingHolds);
  const tempo = clip.tempo ?? 1;
  const filledSamples =
    holdPolicy === 'fill'
      ? fillPhase
        ? fillPhase.totalHoldDuration * tempo
        : crossingHolds.reduce((sum, part) => sum + (part.resultEnd - part.resultStart) * tempo, 0)
      : 0;
  const slices: QuickEditAudioClip[] = [];
  if (anchors.length && map.length) {
    let segIndex = firstSegmentAtOrAfterSource(map, anchors[0]!.start);
    let holdIndex = 0;
    let runningDelay = fillPhase?.priorHoldDuration ?? 0;
    for (let anchorIndex = 0; anchorIndex < anchors.length; anchorIndex += 1) {
      const anchor = anchors[anchorIndex]!;
      while (
        segIndex < map.length &&
        map[segIndex]!.sourceEnd <= anchor.start &&
        !(map[segIndex]!.kind === 'freeze' && map[segIndex]!.sourceStart === anchor.start)
      )
        segIndex += 1;
      for (let i = segIndex; i < map.length; i += 1) {
        const part = map[i]!;
        if (part.sourceStart >= anchor.end) break;
        if (part.kind === 'cut') continue;
        const filling = part.kind === 'freeze';
        if (
          filling &&
          (holdPolicy !== 'fill' ||
            !crossingHoldSet.has(part) ||
            anchor.start > part.sourceStart ||
            anchor.end <= part.sourceStart)
        )
          continue;
        const start = Math.max(anchor.start, part.sourceStart);
        const end = Math.min(anchor.end, part.sourceEnd);
        if (!filling && end <= start) continue;
        const assetPerSource = anchor.duration / (anchor.end - anchor.start);
        const assetOffset =
          anchor.offset +
          (part.ramp && anchor.start >= part.sourceStart
            ? motionDelta(part.ramp, anchor.start, start) * tempo
            : (start - anchor.start) * assetPerSource);
        const duration = filling
          ? part.resultEnd - part.resultStart
          : part.ramp
            ? motionDelta(part.ramp, start, end)
            : (end - start) / part.rate;
        const placedStart = filling ? part.resultStart : reviewSegmentResultTime(part, start);
        let insertedDelay = 0;
        if (holdPolicy !== 'source') {
          while (
            holdIndex < crossingHolds.length &&
            finishedAudioHold(
              crossingHolds[holdIndex]!,
              start,
              placedStart,
              filling,
              fillPhase !== undefined
            )
          ) {
            runningDelay +=
              crossingHolds[holdIndex]!.resultEnd - crossingHolds[holdIndex]!.resultStart;
            holdIndex += 1;
          }
          insertedDelay = runningDelay;
        }
        slices.push({
          ...recording,
          id: `${clip.id}:slice:${anchorIndex}:${part.sourceStart}`,
          timelineStart: placedStart - (holdPolicy === 'continue' ? insertedDelay : 0),
          sourceOffset:
            clip.sourceOffset + assetOffset + (holdPolicy === 'fill' ? insertedDelay * tempo : 0),
          duration,
          playbackRate: tempo,
          fadePhase: {
            offset: assetOffset + (holdPolicy === 'fill' ? insertedDelay * tempo : 0),
            duration: clip.duration + filledSamples,
          },
        });
      }
    }
  }
  return joinContinuousReviewAudio(clip.id, slices);
}

/** Native occurrence edits can reorder result time without reordering retained source phases. */
function finishedAudioHold(
  hold: ReviewTimeSegment,
  source: number,
  result: number,
  filling: boolean,
  local: boolean
): boolean {
  if (!local) return hold.resultEnd <= result + 1e-7;
  return (
    hold.sourceStart < source ||
    (hold.sourceStart === source && (!filling || hold.resultEnd <= result + 1e-7))
  );
}

function joinContinuousReviewAudio(clipId: string, slices: QuickEditAudioClip[]) {
  const continuous: QuickEditAudioClip[] = [];
  for (const slice of slices) {
    const previous = continuous.at(-1);
    if (previous && areReviewVoiceoverSlicesContinuous(previous, slice)) {
      previous.duration += slice.duration;
    } else continuous.push(slice);
  }
  return continuous.length === 1 ? [{ ...continuous[0]!, id: clipId }] : continuous;
}

/** Retained result slices for an interval measured in the intact audio asset's native seconds. */
export function reviewVoiceoverNativeIntervals(
  clip: QuickEditAudioClip,
  interval: { start: number; end: number },
  map?: readonly ReviewTimeSegment[],
  holdPolicy: 'continue' | 'source' = 'continue'
): Array<{ start: number; end: number }> {
  if (clip.dormant || interval.end <= interval.start) return [];
  return projectReviewVoiceover([clip], map, holdPolicy).flatMap((slice) => {
    const rate = slice.playbackRate ?? 1;
    const start = Math.max(interval.start, slice.sourceOffset);
    const end = Math.min(interval.end, slice.sourceOffset + slice.duration * rate);
    return end > start
      ? [
          {
            start: slice.timelineStart + (start - slice.sourceOffset) / rate,
            end: slice.timelineStart + (end - slice.sourceOffset) / rate,
          },
        ]
      : [];
  });
}

/** Inverse native clock for the audible slice under a result playhead; authored gaps stay unmapped. */
export function reviewVoiceoverNativeTime(
  clip: QuickEditAudioClip,
  time: number,
  map?: readonly ReviewTimeSegment[]
): number | null {
  if (clip.dormant) return null;
  const slices = projectReviewVoiceover([clip], map);
  const slice =
    slices.find(
      (entry) => time >= entry.timelineStart && time < entry.timelineStart + entry.duration
    ) ?? slices.find((entry) => time === entry.timelineStart + entry.duration);
  return slice
    ? slice.sourceOffset + (time - slice.timelineStart) * (slice.playbackRate ?? 1)
    : null;
}

/** Actual audible duration; raw sample seconds are independent of applied Speed. */
export function reviewVoiceoverPlaybackDuration(
  clip: QuickEditAudioClip,
  map?: readonly ReviewTimeSegment[],
  holdPolicy: 'continue' | 'source' | 'fill' = 'continue'
) {
  return projectReviewVoiceover([clip], map, holdPolicy).reduce(
    (duration, slice) => duration + slice.duration,
    0
  );
}

/** Moving a retained recording shifts its complete placement, including currently cut portions. */
export function moveReviewVoiceover(
  clip: QuickEditAudioClip,
  requestedStart: number,
  sourceDuration: number,
  map?: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  clip = retimeReviewVoiceover(clip, map);
  clip = { ...clip, duration: clip.sourceAnchor!.reduce((sum, span) => sum + span.duration, 0) };
  if (
    map &&
    !clip.dormant &&
    map.some(
      (part) =>
        part.kind !== 'cut' &&
        part.kind !== 'freeze' &&
        requestedStart >= part.sourceStart &&
        (requestedStart < part.sourceEnd ||
          (requestedStart === sourceDuration && part.sourceEnd === sourceDuration))
    )
  )
    return placeAudibleVoiceover(clip, requestedStart, sourceDuration, map);
  const range = reviewVoiceoverRange(clip);
  const start = Math.max(0, Math.min(requestedStart, sourceDuration));
  const delta = start - range.start;
  return {
    ...clip,
    timelineStart: start,
    sourceAnchor: clip.sourceAnchor!.map((span) => {
      const start = span.start + delta;
      const end = span.end + delta;
      if (!delta || !span.ramp) return { ...span, start, end };
      // A hidden take moved onto another source interval no longer owns its old Cut clock.
      const { ramp: _motion, rate: _rate, ...rest } = span;
      return { ...rest, start, end };
    }),
  };
}

/** Excludes zero-width Freeze holds from the move placement clock while keeping Freeze-free maps exact. */
function compactFreezeFromPlacementMap(
  map: readonly ReviewTimeSegment[]
): readonly ReviewTimeSegment[] {
  if (!map.some((part) => part.kind === 'freeze')) return map;
  let resultEnd = 0;
  const compacted: ReviewTimeSegment[] = [];
  for (const part of map) {
    if (part.kind === 'freeze') continue;
    const nextResultEnd =
      resultEnd +
      (part.kind === 'cut'
        ? 0
        : (part.ramp?.duration ?? (part.sourceEnd - part.sourceStart) / part.rate));
    compacted.push({ ...part, resultStart: resultEnd, resultEnd: nextResultEnd });
    resultEnd = nextResultEnd;
  }
  return compacted;
}

function placeAudibleVoiceover(
  clip: QuickEditAudioClip,
  requestedStart: number,
  sourceDuration: number,
  map: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  const duration = clip.duration / (clip.tempo ?? 1);
  const requested = Math.max(0, Math.min(requestedStart, sourceDuration));
  const placementMap = compactFreezeFromPlacementMap(map);
  const segment = placementMap.find(
    (part) =>
      part.kind !== 'cut' &&
      part.kind !== 'freeze' &&
      requested >= part.sourceStart &&
      (requested < part.sourceEnd ||
        (requested === sourceDuration && part.sourceEnd === sourceDuration))
  );
  if (!segment || duration <= 0) return clip;
  const outputStart = reviewSegmentResultTime(segment, Math.min(requested, segment.sourceEnd));
  const { sourceAnchor: _anchor, ...recording } = clip;
  const placed = anchorReviewVoiceover({ ...recording, timelineStart: outputStart }, placementMap);
  return placed;
}

function audioAnchorMotion(anchor: QuickEditVoiceoverAnchor, map?: readonly ReviewTimeSegment[]) {
  const part = map?.[firstSegmentEndingAfterSource(map, anchor.start)];
  if (anchor.ramp && (!part || part.kind === 'cut'))
    return capturedAudioMotion(anchor)?.window(anchor.start, anchor.end);
  return part?.ramp && part.sourceStart <= anchor.start && anchor.end <= part.sourceEnd
    ? part.ramp
    : undefined;
}

function sourceAtSample(
  anchor: QuickEditVoiceoverAnchor,
  sample: number,
  tempo: number,
  map?: readonly ReviewTimeSegment[]
) {
  const ramp = audioAnchorMotion(anchor, map);
  if (!ramp) return anchor.start + (sample * (anchor.end - anchor.start)) / anchor.duration;
  if (sample >= anchor.duration) return anchor.end;
  return moveWithinMotion(ramp, anchor.start, sample / tempo);
}

/** Converts a source-frame position into a recording-relative sample offset, extrapolating at trim edges. */
export function reviewVoiceoverOffset(
  clip: QuickEditAudioClip,
  time: number,
  map?: readonly ReviewTimeSegment[]
): number {
  const spans = clip.sourceAnchor!;
  const first = spans[0]!;
  const last = spans.at(-1)!;
  if (map && time < first.start)
    return reviewVoiceoverSampleDelta(first.start, time, clip.tempo ?? 1, map);
  if (map && time > last.end)
    return (
      last.offset + last.duration + reviewVoiceoverSampleDelta(last.end, time, clip.tempo ?? 1, map)
    );
  const span = spans.find((part) => time < part.end) ?? spans.at(-1)!;
  if (span !== spans[0] && time < span.start) return span.offset;
  const ramp = audioAnchorMotion(span, map);
  if (ramp && time >= span.start && time <= span.end)
    return span.offset + motionDelta(ramp, span.start, time) * (clip.tempo ?? 1);
  return span.offset + ((time - span.start) * span.duration) / (span.end - span.start);
}

/**
 * Inverts a target result-time end back to the source-axis trim position using the clip's
 * actual projected audible slices, preserving authored gaps, non-crossing Freezes, and Cuts.
 */
export function reviewVoiceoverSourceAtResultEnd(
  clip: QuickEditAudioClip,
  targetResult: number,
  map: readonly ReviewTimeSegment[],
  holdPolicy: 'continue' | 'source' | 'fill' = 'continue'
): number | null {
  if (!clip.sourceAnchor?.length || !map.length) return null;
  const slices = projectReviewVoiceover([clip], map, holdPolicy);
  if (!slices.length) return null;
  const last = slices.at(-1)!;
  const lastEnd = last.timelineStart + last.duration;
  if (targetResult > lastEnd) {
    let source = clip.sourceAnchor.at(-1)!.end;
    let remaining = targetResult - lastEnd;
    for (
      let i = firstSegmentEndingAfterSource(map, source);
      i < map.length && remaining > 0;
      i += 1
    ) {
      const part = map[i]!;
      const segStart = Math.max(source, part.sourceStart);
      if (part.kind === 'cut' || part.kind === 'freeze') {
        source = Math.max(source, part.sourceEnd);
        continue;
      }
      const available = part.ramp
        ? motionDelta(part.ramp, segStart, part.sourceEnd)
        : (part.sourceEnd - segStart) / part.rate;
      if (remaining <= available)
        return part.ramp
          ? moveWithinMotion(part.ramp, segStart, remaining)
          : segStart + remaining * part.rate;
      remaining -= available;
      source = part.sourceEnd;
    }
    return source + remaining;
  }
  const tempo = clip.tempo ?? 1;
  let nativeOffset: number;
  if (targetResult <= slices[0]!.timelineStart) {
    nativeOffset = 0.001;
  } else {
    const inside = slices.find(
      (slice) =>
        targetResult >= slice.timelineStart && targetResult <= slice.timelineStart + slice.duration
    );
    if (inside) {
      nativeOffset = Math.max(
        0.001,
        inside.sourceOffset -
          clip.sourceOffset +
          (targetResult - inside.timelineStart) * (inside.playbackRate ?? tempo)
      );
    } else {
      let previous = slices[0]!;
      for (const slice of slices) {
        if (slice.timelineStart + slice.duration < targetResult) previous = slice;
        else break;
      }
      nativeOffset = Math.max(
        0.001,
        previous.sourceOffset -
          clip.sourceOffset +
          previous.duration * (previous.playbackRate ?? tempo)
      );
    }
  }
  const span =
    clip.sourceAnchor.find((part) => nativeOffset <= part.offset + part.duration + 1e-7) ??
    clip.sourceAnchor.at(-1)!;
  return sourceAtSample(span, Math.max(0, nativeOffset - span.offset), tempo, map);
}

/** Explicit edge trimming changes the asset range; timeline cuts never call this function. */
export function trimReviewVoiceover(
  clip: QuickEditAudioClip,
  edge: 'start' | 'end',
  time: number,
  sourceDuration: number,
  assetDuration?: number,
  map?: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  clip = { ...clip, duration: clip.sourceAnchor!.reduce((sum, span) => sum + span.duration, 0) };
  const offset = reviewVoiceoverOffset(clip, Math.max(0, Math.min(time, sourceDuration)), map);
  return trimReviewVoiceoverNative(clip, edge, offset, assetDuration, map);
}

/** Trims a whole anchored take at a recording-relative native sample offset. */
export function trimReviewVoiceoverNative(
  clip: QuickEditAudioClip,
  edge: 'start' | 'end',
  offset: number,
  assetDuration?: number,
  map?: readonly ReviewTimeSegment[]
): QuickEditAudioClip {
  clip = { ...clip, duration: clip.sourceAnchor!.reduce((sum, span) => sum + span.duration, 0) };
  const from =
    edge === 'start' ? Math.max(-clip.sourceOffset, Math.min(offset, clip.duration - 0.001)) : 0;
  const to =
    edge === 'end'
      ? Math.max(
          0.001,
          Math.min(offset, (assetDuration ?? clip.sourceOffset + clip.duration) - clip.sourceOffset)
        )
      : clip.duration;
  const anchors = [...clip.sourceAnchor!];
  if (map && from < 0) {
    const end = anchors[0]!.start;
    anchors.unshift({
      start: reviewVoiceoverSourceAtOffset(end, from, clip.tempo ?? 1, map),
      end,
      offset: from,
      duration: -from,
    });
  }
  if (map && to > clip.duration) {
    const start = anchors.at(-1)!.end;
    anchors.push({
      start,
      end: reviewVoiceoverSourceAtOffset(start, to - clip.duration, clip.tempo ?? 1, map),
      offset: clip.duration,
      duration: to - clip.duration,
    });
  }
  const expanded = anchors
    .map((span, index) => {
      const startOffset = index === 0 ? Math.min(from, span.offset) : span.offset;
      const endOffset =
        index === anchors.length - 1
          ? Math.max(to, span.offset + span.duration)
          : span.offset + span.duration;
      const start = Math.max(from, startOffset);
      const end = Math.min(to, endOffset);
      if (end <= start) return [];
      const first = sourceAtSample(span, start - span.offset, clip.tempo ?? 1, map);
      const last = sourceAtSample(span, end - span.offset, clip.tempo ?? 1, map);
      const captured = capturedAudioMotion(span);
      return [
        {
          start: first,
          end: last,
          offset: start - from,
          duration: end - start,
          ...(span.rate !== undefined ? { rate: span.rate } : {}),
          ...(captured && { ramp: captured.store(first, last) }),
        },
      ];
    })
    .flat();
  return retimeReviewVoiceover(
    {
      ...clip,
      timelineStart: expanded[0]!.start,
      sourceOffset: clip.sourceOffset + from,
      duration: to - from,
      sourceAnchor: expanded,
      fadeIn: Math.min(clip.fadeIn, to - from),
      fadeOut: Math.min(clip.fadeOut, to - from),
    },
    map
  );
}

/** Existing projection tolerance in seconds and playback-rate units. */
export const REVIEW_VOICEOVER_CONTINUITY_EPSILON = 1e-7;

/** Derived slices join only when both clocks and the playback rate are continuous. */
export function areReviewVoiceoverSlicesContinuous(
  previous: QuickEditAudioClip,
  slice: QuickEditAudioClip
): boolean {
  return (
    Math.abs(previous.playbackRate! - slice.playbackRate!) < REVIEW_VOICEOVER_CONTINUITY_EPSILON &&
    Math.abs(previous.timelineStart + previous.duration - slice.timelineStart) <
      REVIEW_VOICEOVER_CONTINUITY_EPSILON &&
    Math.abs(
      previous.sourceOffset + previous.duration * previous.playbackRate! - slice.sourceOffset
    ) < REVIEW_VOICEOVER_CONTINUITY_EPSILON &&
    (previous.audioProcessing === slice.audioProcessing ||
      JSON.stringify(previous.audioProcessing) === JSON.stringify(slice.audioProcessing))
  );
}
