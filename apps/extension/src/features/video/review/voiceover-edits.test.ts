import { expect, it } from 'vitest';
import {
  areReviewVoiceoverSlicesContinuous,
  anchorReviewAudioClip,
  anchorReviewAudioClipBounded,
  anchorReviewVoiceover,
  anchorReviewVoiceoverAtSource,
  captureReviewAudioCutPhase,
  normalizeReviewVoiceoverTempo,
  resultRangeOverlapsFreeze,
  reviewVoiceoverPlaybackDuration,
  projectReviewVoiceover,
  projectReviewVoiceoverAnchors,
  moveReviewVoiceover,
  trimReviewVoiceover,
  trimReviewVoiceoverNative,
  reviewVoiceoverOffset,
  reviewVoiceoverRange,
  reviewVoiceoverNativeIntervals,
  reviewVoiceoverNativeTime,
  reviewVoiceoverSourceAtResultEnd,
} from './voiceover-edits';
import { parseReviewAudioClip } from './audio-clip-validation';
import { parseVoiceoverAnchors, parseVoiceoverSegments } from './voiceover-validation';
import { SpeedRamp, speedRamp } from './speed-ramp';
import { readSpeedRamps } from './speed-ramp-storage';
import { parseReviewOperation } from './validation';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import { loadQuickEditAdvancedContentState } from './advanced/validation';
import { buildReviewTimeMap } from './timeline';
import type { ReviewEdit } from './types';
import type { QuickEditAudioClip } from './advanced/types';

const cut = (start: number, end: number): ReviewEdit => ({
  id: 'cut',
  kind: 'cut',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
});
const original = buildReviewTimeMap(12, []);
const clip: QuickEditAudioClip = {
  id: 'voice',
  assetId: 'asset',
  timelineStart: 3,
  sourceOffset: 2,
  duration: 4,
  volume: 1,
  muted: false,
  fadeIn: 0,
  fadeOut: 0,
};

it('projects native phrase bounds through trim and tempo exactly once', () => {
  expect(
    reviewVoiceoverNativeIntervals({ ...clip, tempo: 2 }, { start: 3, end: 5 }, original)
  ).toEqual([{ start: 3.5, end: 4.5 }]);
  expect(reviewVoiceoverNativeIntervals(clip, { start: 0, end: 3 }, original)).toEqual([
    { start: 3, end: 4 },
  ]);
  expect(reviewVoiceoverNativeIntervals(clip, { start: 6, end: 8 }, original)).toEqual([]);
});

it('retains only audible phrase slices across cuts and source gaps', () => {
  const recording = anchorReviewVoiceover(clip, original);
  const map = buildReviewTimeMap(12, [cut(4, 5)]);
  expect(reviewVoiceoverNativeIntervals(recording, { start: 2, end: 6 }, map)).toEqual([
    { start: 3, end: 4 },
    { start: 4, end: 6 },
  ]);
  expect(reviewVoiceoverNativeIntervals(recording, { start: 3, end: 4 }, map)).toEqual([]);
  const gapped = {
    ...clip,
    sourceAnchor: [
      { start: 3, end: 5, offset: 0, duration: 2 },
      { start: 8, end: 10, offset: 2, duration: 2 },
    ],
  };
  expect(reviewVoiceoverNativeIntervals(gapped, { start: 2, end: 6 }, original)).toEqual([
    { start: 3, end: 5 },
    { start: 8, end: 10 },
  ]);
});

it('projects source-anchored phrases through Speed and excludes dormant recordings', () => {
  const recording = anchorReviewVoiceover(clip, original);
  const map = buildReviewTimeMap(12, [{ ...cut(3, 7), kind: 'speed', rate: 2, audio: 'speed' }]);
  expect(reviewVoiceoverNativeIntervals(recording, { start: 3, end: 5 }, map)).toEqual([
    { start: 4, end: 6 },
  ]);
  expect(
    reviewVoiceoverNativeIntervals({ ...recording, dormant: true }, { start: 2, end: 6 }, original)
  ).toEqual([]);
});

it('resolves a result playhead to native audio seconds without bridging an authored gap', () => {
  expect(reviewVoiceoverNativeTime({ ...clip, tempo: 2 }, 3.75, original)).toBe(3.5);
  expect(reviewVoiceoverNativeTime(clip, 2, original)).toBeNull();
  const gapped = {
    ...clip,
    sourceAnchor: [
      { start: 3, end: 5, offset: 0, duration: 2 },
      { start: 8, end: 10, offset: 2, duration: 2 },
    ],
  };
  expect(reviewVoiceoverNativeTime(gapped, 6, original)).toBeNull();
  expect(reviewVoiceoverNativeTime(gapped, 8.5, original)).toBe(4.5);
  expect(reviewVoiceoverNativeTime(gapped, 10, original)).toBe(6);
  expect(reviewVoiceoverNativeTime({ ...clip, dormant: true }, 3, original)).toBeNull();
});

it.each([0.5, 0.75, 1.5, 2, 4] as const)(
  'creates parseable native audio across decimal Speed %sx boundaries',
  (rate) => {
    const map = buildReviewTimeMap(30, [{ ...cut(10, 20), kind: 'speed', rate, audio: 'speed' }]);
    for (const start of [0.4, 8.1, 9.7, 10, 10.1, 15.1]) {
      for (const duration of [0.3, 3.3, 7.3, 10.1]) {
        const recording = anchorReviewVoiceover({ ...clip, timelineStart: start, duration }, map);
        expect(
          parseVoiceoverAnchors(recording.sourceAnchor, recording.timelineStart, duration)
        ).toEqual(recording.sourceAnchor);
        const audible = projectReviewVoiceover([recording], map);
        expect(audible.every((slice) => Math.abs(slice.playbackRate! - 1) < 1e-7)).toBe(true);
        expect(audible.reduce((sum, slice) => sum + slice.duration, 0)).toBeCloseTo(
          Math.min(duration, map.at(-1)!.resultEnd - start)
        );
      }
    }
  }
);

it('extends a voice trim across Speed without moving the fixed edge or changing native tempo', () => {
  const map = buildReviewTimeMap(20, [{ ...cut(2, 6), kind: 'speed', rate: 2, audio: 'speed' }]);
  const recording = anchorReviewVoiceover({ ...clip, timelineStart: 4, duration: 2 }, map);
  const extended = trimReviewVoiceover(recording, 'start', 4, 20, 10, map);
  expect(reviewVoiceoverRange(extended)).toEqual({ start: 4, end: 8 });
  expect(extended).toMatchObject({ sourceOffset: 1, duration: 3 });
  expect(projectReviewVoiceover([extended], map)).toMatchObject([
    { timelineStart: 3, sourceOffset: 1, duration: 3, playbackRate: 1 },
  ]);
});

it('keeps a completely cut recording intact and automatically restores its full audio', () => {
  const anchored = anchorReviewVoiceover(clip, original);
  expect(anchored).toMatchObject(clip);
  expect(projectReviewVoiceover([anchored], buildReviewTimeMap(12, [cut(2, 8)]))).toEqual([]);
  expect(projectReviewVoiceover([anchored], original)).toMatchObject([clip]);
  expect(anchorReviewVoiceover(anchored, buildReviewTimeMap(12, [cut(2, 8)]))).toBe(anchored);
  expect(clip).not.toHaveProperty('sourceAnchor');
});

it('suppresses only the cut portion of a recording and preserves later speech', () => {
  const clips = [clip, { ...clip, id: 'later', timelineStart: 10, duration: 2 }].map((value) =>
    anchorReviewVoiceover(value, original)
  );
  const output = projectReviewVoiceover(clips, buildReviewTimeMap(12, [cut(3, 5)]));
  expect(output).toMatchObject([
    { timelineStart: 3, sourceOffset: 4, duration: 2 },
    { timelineStart: 8, duration: 2 },
  ]);
  expect(projectReviewVoiceover([clips[0]!], buildReviewTimeMap(12, [cut(7, 8)]))).toMatchObject([
    clip,
  ]);
  expect(clips[0]).toMatchObject({ sourceOffset: 2, duration: 4 });
});

it('keeps both audible sides of an interior cut at their original sample and fade phases', () => {
  const recording = anchorReviewVoiceover({ ...clip, fadeIn: 1, fadeOut: 1 }, original);
  const slices = projectReviewVoiceover([recording], buildReviewTimeMap(12, [cut(4, 5)]));
  expect(slices).toMatchObject([
    { timelineStart: 3, sourceOffset: 2, duration: 1, fadePhase: { offset: 0, duration: 4 } },
    { timelineStart: 4, sourceOffset: 4, duration: 2, fadePhase: { offset: 2, duration: 4 } },
  ]);
  expect(recording).toMatchObject({ sourceOffset: 2, duration: 4, fadeIn: 1, fadeOut: 1 });
});

it('preserves whole recordings authored over existing cuts and speeds', () => {
  const speed: ReviewEdit = { ...cut(0, 4), id: 'speed', kind: 'speed', rate: 2, audio: 'speed' };
  const previous = buildReviewTimeMap(12, [speed, cut(4, 6)]);
  const anchored = anchorReviewVoiceover({ ...clip, timelineStart: 1 }, previous);
  expect(anchored.sourceAnchor).toEqual([
    { start: 2, end: 4, offset: 0, duration: 1 },
    { start: 6, end: 9, offset: 1, duration: 3 },
  ]);
  expect(reviewVoiceoverRange(anchored)).toEqual({ start: 2, end: 9 });
  const audible = projectReviewVoiceover([anchored], original);
  expect(audible).toMatchObject([
    { timelineStart: 2, sourceOffset: 2, duration: 1 },
    { timelineStart: 5, sourceOffset: 3, duration: 3 },
  ]);
});

it('moves and explicitly trims retained recordings without cut-dependent clamping', () => {
  const anchored = anchorReviewVoiceover(clip, original);
  const moved = moveReviewVoiceover(anchored, 8, 12);
  expect(reviewVoiceoverRange(moved)).toEqual({ start: 8, end: 12 });
  expect(moved).toMatchObject({ duration: 4, sourceOffset: 2 });
  const left = trimReviewVoiceover(moved, 'start', 9, 12, 10);
  expect(left).toMatchObject({ timelineStart: 9, sourceOffset: 3, duration: 3 });
  const extended = trimReviewVoiceover(left, 'start', 7, 12, 10);
  expect(extended).toMatchObject({ timelineStart: 7, sourceOffset: 1, duration: 5 });
  expect(trimReviewVoiceover(anchored, 'end', 10, 12, 7)).toMatchObject({ duration: 5 });
  expect(trimReviewVoiceover(anchored, 'end', 1, 12)).toMatchObject({ duration: 0.001 });
});

it('preserves dormant and out-of-video audio instead of deleting records', () => {
  const dormant = { ...clip, dormant: true };
  expect(anchorReviewVoiceover(dormant, original)).toBe(dormant);
  const tail = anchorReviewVoiceover({ ...clip, timelineStart: 11 }, original);
  expect(tail.duration).toBe(4);
  expect(tail.sourceAnchor?.at(-1)?.end).toBe(15);
  const outside = anchorReviewVoiceover({ ...clip, timelineStart: 14 }, original);
  expect(outside.sourceAnchor).toEqual([{ start: 14, end: 18, offset: 0, duration: 4 }]);
  expect(projectReviewVoiceover([clip])).toEqual([clip]);
});

it('validates anchor coverage and mapping continuity without dropping malformed fields', () => {
  const anchored = anchorReviewVoiceover(clip, original);
  expect(parseVoiceoverAnchors(anchored.sourceAnchor, 3, 4)).toEqual(anchored.sourceAnchor);
  expect(parseVoiceoverSegments(original)).toEqual(original);
  for (const invalid of [
    null,
    [],
    [{}],
    [{ ...original[0], rate: 0 }],
    [{ ...original[0], sourceStart: 1 }],
    [{ ...original[0], resultEnd: 8 }],
    [{ ...original[0], kind: 'wrong' }],
  ])
    expect(parseVoiceoverSegments(invalid)).toBeNull();
  for (const invalid of [
    null,
    [],
    [{}],
    [{ start: 3, end: 3, offset: 0, duration: 4 }],
    [{ start: 3, end: 7, offset: 1, duration: 4 }],
    [{ start: 3, end: 7, offset: 0, duration: 2 }],
  ])
    expect(parseVoiceoverAnchors(invalid, 3, 4)).toBeNull();
});

it.each([2, 0.5] as const)(
  'matches playback geometry at %sx without changing the recording',
  (rate) => {
    const recording = anchorReviewVoiceover({ ...clip, timelineStart: 2, duration: 2 }, original);
    const map = buildReviewTimeMap(12, [{ ...cut(2, 8), kind: 'speed', rate, audio: 'speed' }]);
    expect(reviewVoiceoverRange(recording)).toEqual({ start: 2, end: 4 });
    expect(reviewVoiceoverPlaybackDuration(recording, map)).toBe(2);
    expect(projectReviewVoiceover([recording], map)[0]).toMatchObject({
      sourceOffset: clip.sourceOffset,
      playbackRate: 1,
    });
    const moved = moveReviewVoiceover(recording, 8, 12, map);
    expect(reviewVoiceoverRange(moved)).toEqual({ start: 8, end: 10 });
    expect(moved).toMatchObject({ duration: 2, sourceOffset: clip.sourceOffset });
    expect(reviewVoiceoverPlaybackDuration(moved, map)).toBe(2);
    expect(reviewVoiceoverPlaybackDuration(recording, original)).toBe(2);
  }
);

it('keeps native tempo across partial Speed boundaries and leaves authored source geometry unchanged', () => {
  const recording = anchorReviewVoiceover({ ...clip, timelineStart: 1, duration: 3 }, original);
  const map = buildReviewTimeMap(12, [{ ...cut(2, 4), kind: 'speed', rate: 2, audio: 'speed' }]);
  expect(reviewVoiceoverRange(recording)).toEqual({
    start: 1,
    end: 4,
  });
  expect(reviewVoiceoverPlaybackDuration(recording, map)).toBe(3);
  const later = anchorReviewVoiceover({ ...clip, timelineStart: 8, duration: 2 }, original);
  expect(reviewVoiceoverPlaybackDuration(later, map)).toBe(2);
  expect(reviewVoiceoverPlaybackDuration(recording, buildReviewTimeMap(12, [cut(2, 3)]))).toBe(2);
});

it('normalizes the whole affected voice and preserves sample coverage and source gaps', () => {
  const speed: ReviewEdit = { ...cut(0, 4), kind: 'speed', rate: 0.5, audio: 'speed' };
  const map = buildReviewTimeMap(12, [speed, cut(4, 6)]);
  const recording = anchorReviewVoiceover({ ...clip, timelineStart: 1, duration: 10 }, map);
  const normalized = normalizeReviewVoiceoverTempo(recording, speed, null);
  expect(normalized.sourceAnchor).toEqual([
    { start: 0.5, end: 7.5, offset: 0, duration: 7 },
    { start: 9.5, end: 12.5, offset: 7, duration: 3 },
  ]);
  expect(normalized).toMatchObject({ sourceOffset: 2, duration: 10, timelineStart: 0.5 });
  expect(parseVoiceoverAnchors(normalized.sourceAnchor, 0.5, 10)).toEqual(normalized.sourceAnchor);
  expect(recording.sourceAnchor?.[0]?.end).toBe(4);
  expect(normalizeReviewVoiceoverTempo(recording, speed, { ...speed, audio: 'mute' })).toBe(
    recording
  );
  const unrelated: ReviewEdit = { ...speed, start: 10, end: 12 };
  expect(normalizeReviewVoiceoverTempo(recording, unrelated, null)).toBe(recording);
  expect(normalizeReviewVoiceoverTempo(recording, cut(0, 4), null)).toBe(recording);
});

it('keeps continuous speech in one processing span across an obsolete creation-Speed boundary', () => {
  const speed: ReviewEdit = { ...cut(0, 8), kind: 'speed', rate: 2, audio: 'speed' };
  const map = buildReviewTimeMap(12, [speed]);
  const recording = anchorReviewVoiceover({ ...clip, timelineStart: 0, duration: 5.5 }, map);
  expect(projectReviewVoiceover([recording], map)).toMatchObject([
    { id: clip.id, playbackRate: 1, duration: 5.5, sourceOffset: 2 },
  ]);
  expect(projectReviewVoiceover([recording], map)).toHaveLength(1);
  const normalized = normalizeReviewVoiceoverTempo(recording, speed, null);
  expect(projectReviewVoiceover([normalized], original)).toHaveLength(1);
});

it.each([2, 0.5] as const)('video Speed %sx never changes a retained voice tempo', (rate) => {
  const recording = anchorReviewVoiceover({ ...clip, timelineStart: 2, duration: 2 }, original);
  const map = buildReviewTimeMap(12, [{ ...cut(2, 8), kind: 'speed', rate, audio: 'speed' }]);
  const audible = projectReviewVoiceover([recording], map);
  expect(audible.every((part) => part.playbackRate === 1)).toBe(true);
  expect(audible.reduce((sum, part) => sum + part.duration, 0)).toBeCloseTo(2);
});

it('moving a recording made under slow Speed out of a partial cut keeps its native tempo', () => {
  const speed: ReviewEdit = { ...cut(0, 4), kind: 'speed', rate: 0.5, audio: 'speed' };
  const recording = anchorReviewVoiceover(
    { ...clip, timelineStart: 6, duration: 2 },
    buildReviewTimeMap(12, [speed])
  );
  const map = buildReviewTimeMap(12, [speed, cut(3.5, 4)]);
  const moved = moveReviewVoiceover(recording, 8, 12, map);
  expect(projectReviewVoiceover([moved], map)).toMatchObject([
    { playbackRate: 1, duration: 2, sourceOffset: 2 },
  ]);
});

it.each([0.25, 0.5, 1, 2, 4])(
  'own tempo %sx survives Speed crossings, cuts and source-axis trims',
  (tempo) => {
    const map = buildReviewTimeMap(48, [{ ...cut(2, 8), kind: 'speed', rate: 2, audio: 'speed' }]);
    const recording = anchorReviewVoiceover({ ...clip, timelineStart: 1, duration: 4, tempo }, map);
    const audible = projectReviewVoiceover([recording], map);
    expect(audible).toHaveLength(1);
    expect(audible[0]).toMatchObject({ playbackRate: tempo, duration: 4 / tempo, sourceOffset: 2 });
    const moved = moveReviewVoiceover(recording, 9, 48, map);
    expect(projectReviewVoiceover([moved], map)[0]).toMatchObject({
      playbackRate: tempo,
      duration: 4 / tempo,
    });
    expect(projectReviewVoiceover([moved], buildReviewTimeMap(48, []))[0]).toMatchObject({
      playbackRate: tempo,
      duration: 4 / tempo,
    });
    const trimmed = trimReviewVoiceover(moved, 'start', 9 + 1 / tempo, 48, 10);
    expect(trimmed).toMatchObject({ sourceOffset: 3, duration: 3, tempo });
    expect(projectReviewVoiceover([trimmed], map)[0]?.duration).toBeCloseTo(3 / tempo);
  }
);

it('places new audio through cuts and speed without losing hidden samples or end tails', () => {
  const map = buildReviewTimeMap(12, [
    cut(2, 4),
    { ...cut(4, 8), kind: 'speed', rate: 2, audio: 'speed' },
  ]);
  const recording = anchorReviewVoiceoverAtSource(
    { ...clip, timelineStart: 3, sourceOffset: 0, duration: 10 },
    map
  );
  expect(recording.sourceAnchor).toEqual([
    { start: 3, end: 4, offset: 0, duration: 1 },
    { start: 4, end: 8, offset: 1, duration: 2 },
    { start: 8, end: 12, offset: 3, duration: 4 },
    { start: 12, end: 15, offset: 7, duration: 3 },
  ]);
  expect(parseVoiceoverAnchors(recording.sourceAnchor, 3, 10)).toEqual(recording.sourceAnchor);
  expect(projectReviewVoiceover([recording], map)).toMatchObject([
    { timelineStart: 2, sourceOffset: 1, duration: 6, playbackRate: 1 },
  ]);
  const restored = buildReviewTimeMap(12, [
    { ...cut(4, 8), kind: 'speed', rate: 2, audio: 'speed' },
  ]);
  expect(projectReviewVoiceover([recording], restored)).toMatchObject([
    { timelineStart: 3, sourceOffset: 0, duration: 7, playbackRate: 1 },
  ]);
  const trimmed = anchorReviewVoiceoverAtSource(
    { ...clip, timelineStart: 3, sourceOffset: 0, duration: 2 },
    map,
    2
  );
  expect(trimmed.timelineStart).toBe(6);
  expect(trimmed.sourceAnchor).toEqual([
    { start: 6, end: 8, offset: 0, duration: 1 },
    { start: 8, end: 9, offset: 1, duration: 1 },
  ]);
});

it.each([0, 2, 12, 14])(
  'retains new audio at source %s even if the entire video is cut',
  (start) => {
    const map = buildReviewTimeMap(12, [cut(0, 12)]);
    const recording = anchorReviewVoiceoverAtSource({ ...clip, timelineStart: start }, map);
    expect(recording.timelineStart).toBe(start);
    expect(recording.duration).toBe(4);
    expect(parseVoiceoverAnchors(recording.sourceAnchor, start, 4)).toEqual(recording.sourceAnchor);
    expect(projectReviewVoiceover([recording], map)).toEqual([]);
  }
);

it.each([2, 3, 9, 12])(
  'moves a retained long take to source %s without clamping it back to zero',
  (start) => {
    const map = buildReviewTimeMap(12, [cut(2, 4)]);
    const recording = anchorReviewVoiceoverAtSource(
      { ...clip, timelineStart: 0, duration: 20 },
      map
    );
    const moved = moveReviewVoiceover(recording, start, 12, map);
    expect(moved.timelineStart).toBe(start);
    expect(moved.duration).toBe(20);
    expect(parseVoiceoverAnchors(moved.sourceAnchor, start, 20)).toEqual(moved.sourceAnchor);
  }
);

it('moves a retained take to the endpoint when the final source segment is cut', () => {
  const map = buildReviewTimeMap(12, [cut(6, 12)]);
  const recording = anchorReviewVoiceoverAtSource({ ...clip, timelineStart: 0, duration: 20 }, map);
  const moved = moveReviewVoiceover(recording, 12, 12, map);
  expect(moved.timelineStart).toBe(12);
  expect(moved.duration).toBe(20);
  expect(projectReviewVoiceover([moved], map)).toEqual([]);
});

it('projects already normalized anchors through the same Gallery slice owner', () => {
  const take = anchorReviewVoiceoverAtSource({ ...clip, timelineStart: 1 }, original);
  const before = structuredClone(take);
  expect(projectReviewVoiceoverAnchors(take, take.sourceAnchor!, original)).toEqual(
    projectReviewVoiceover([take], original)
  );
  expect(take).toEqual(before);
});

it('joins derived voice slices only within the established clock and rate tolerance', () => {
  const first = { ...clip, timelineStart: 0, sourceOffset: 0.5, duration: 1, playbackRate: 2 };
  const second = { ...first, timelineStart: 1, sourceOffset: 2.5 };
  expect(areReviewVoiceoverSlicesContinuous(first, second)).toBe(true);
  for (const delta of [0.5e-7, -0.5e-7]) {
    expect(
      areReviewVoiceoverSlicesContinuous(first, {
        ...second,
        timelineStart: second.timelineStart + delta,
        sourceOffset: second.sourceOffset + delta,
      })
    ).toBe(true);
  }
  for (const property of ['timelineStart', 'sourceOffset', 'playbackRate'] as const) {
    expect(
      areReviewVoiceoverSlicesContinuous(first, { ...second, [property]: second[property] + 2e-7 })
    ).toBe(false);
  }
});

it.each(['start', 'end'] as const)(
  'shares native %s trim geometry with Gallery source-time trim',
  (edge) => {
    const map = buildReviewTimeMap(20, [
      { ...cut(2, 6), kind: 'speed', rate: 2, audio: 'speed' },
      cut(9, 11),
    ]);
    const recording = anchorReviewVoiceoverAtSource({ ...clip, timelineStart: 3, tempo: 1.5 }, map);
    for (const time of [0, 2, 3, 4, 6, 8, 10, 12, 20]) {
      const offset = reviewVoiceoverOffset(recording, time, map);
      expect(trimReviewVoiceoverNative(recording, edge, offset, 12, map)).toEqual(
        trimReviewVoiceover(recording, edge, time, 20, 12, map)
      );
    }
  }
);

it('keeps exact source boundaries when a text-sized take ends one ULP after a Speed boundary', () => {
  const edits: ReviewEdit[] = [
    {
      id: 'early',
      kind: 'speed',
      start: 0.11496873836120566,
      end: 13.106436173177446,
      requestedStart: 0.11496873836120566,
      requestedEnd: 13.106436173177446,
      rate: 2,
      audio: 'speed',
    },
    {
      id: 'later',
      kind: 'speed',
      start: 39.16601686838407,
      end: 56.33468179699078,
      requestedStart: 39.16601686838407,
      requestedEnd: 56.33468179699078,
      rate: 2,
      audio: 'speed',
    },
  ];
  const recording = {
    ...clip,
    timelineStart: 25.984308908076937,
    duration: 41.25461561527931 - 25.984308908076937,
  };
  const anchored = anchorReviewVoiceover(recording, buildReviewTimeMap(70, edits));
  expect(
    parseVoiceoverAnchors(anchored.sourceAnchor, anchored.timelineStart, anchored.duration)
  ).not.toBeNull();
  const before = edits[1]!;
  const normalized = normalizeReviewVoiceoverTempo(anchored, before, {
    ...before,
    start: before.start + 1,
    end: before.end + 1,
  });
  expect(
    parseVoiceoverAnchors(normalized.sourceAnchor, normalized.timelineStart, normalized.duration)
  ).not.toBeNull();
  expect(normalized.sourceAnchor!.reduce((sum, span) => sum + span.duration, 0)).toBeCloseTo(
    recording.duration,
    12
  );
});

it('retains source-policy silence while continuous playback preserves all crossing samples', () => {
  const recording = anchorReviewVoiceover(clip, original);
  const before = structuredClone(recording);
  const hold: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 1 / 30,
  };
  const map = buildReviewTimeMap(12, [hold]);
  expect(parseVoiceoverSegments(map)).toEqual(map);
  expect(projectReviewVoiceover([recording], map, 'source')).toMatchObject([
    { timelineStart: 3, duration: 1, sourceOffset: 2 },
    { timelineStart: 6, duration: 3, sourceOffset: 3 },
  ]);
  expect(reviewVoiceoverNativeTime(recording, 5, map)).toBe(4);
  expect(reviewVoiceoverNativeTime(recording, 6, map)).toBe(5);
  expect(projectReviewVoiceover([recording], original)).toMatchObject([clip]);
  expect(recording).toEqual(before);
  for (const change of [
    { rate: 1 },
    { sourceEnd: 4.1 },
    { frameTime: -1 },
    { frameDuration: 0 },
    { freezeId: '' },
    { resultEnd: 4 },
  ]) {
    const invalid = structuredClone(map);
    Object.assign(invalid[1]!, change);
    expect(parseVoiceoverSegments(invalid)).toBeNull();
  }
});

it('continues intact music across a freeze even when retiming splits an anchor at that boundary', () => {
  const recording = anchorReviewVoiceover(clip, original);
  const map = buildReviewTimeMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ]);
  const before = structuredClone(recording);
  expect(projectReviewVoiceover([recording], map, 'continue')).toMatchObject([
    { id: clip.id, timelineStart: 3, duration: 4, sourceOffset: 2 },
  ]);
  expect(projectReviewVoiceover([recording], map, 'source')).toMatchObject([
    { timelineStart: 3, duration: 1, sourceOffset: 2 },
    { timelineStart: 6, duration: 3, sourceOffset: 3 },
  ]);
  expect(recording).toEqual(before);
});

it('fills music holds with subsequent asset samples while retaining timeline placement and fades', () => {
  const recording = anchorReviewVoiceover({ ...clip, fadeOut: 1 }, original);
  const hold = (start: number, duration: number): ReviewEdit => ({
    id: `hold:${start}`,
    kind: 'freeze',
    start,
    end: start,
    requestedStart: start,
    requestedEnd: start,
    duration,
    frameTime: start,
    frameDuration: 1 / 30,
  });
  const map = buildReviewTimeMap(12, [hold(4, 2), hold(5, 1)]);
  expect(projectReviewVoiceover([recording], map, 'fill')).toMatchObject([
    {
      id: clip.id,
      timelineStart: 3,
      sourceOffset: 2,
      duration: 7,
      fadePhase: { offset: 0, duration: 7 },
    },
  ]);
  expect(
    projectReviewVoiceover([recording], buildReviewTimeMap(12, [hold(2, 2)]), 'fill')
  ).toMatchObject([{ timelineStart: 5, sourceOffset: 2, duration: 4 }]);
  expect(
    projectReviewVoiceover([recording], buildReviewTimeMap(12, [hold(8, 2)]), 'fill')
  ).toMatchObject([{ timelineStart: 3, sourceOffset: 2, duration: 4 }]);
  const resultClip = { ...clip, timeDomain: 'result' as const };
  expect(projectReviewVoiceover([resultClip], map, 'fill')).toEqual([resultClip]);
  expect(recording.duration).toBe(4);
});

it('anchors non-hold result audio clips on the source clock and keeps hold-overlapping clips in result time', () => {
  const hold: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const mapWithFreeze = buildReviewTimeMap(12, [hold]);
  expect(resultRangeOverlapsFreeze(1, 3, mapWithFreeze)).toBe(false);
  expect(resultRangeOverlapsFreeze(3, 4, mapWithFreeze)).toBe(false);
  expect(resultRangeOverlapsFreeze(6, 8, mapWithFreeze)).toBe(false);
  expect(resultRangeOverlapsFreeze(4.5, 5.5, mapWithFreeze)).toBe(true);
  expect(resultRangeOverlapsFreeze(3, 5, mapWithFreeze)).toBe(true);

  const beforeHold = anchorReviewAudioClip(
    { ...clip, id: 'before', timelineStart: 1, duration: 2, timeDomain: 'result' },
    mapWithFreeze
  );
  expect(beforeHold.timeDomain).toBeUndefined();
  expect(beforeHold.sourceAnchor).toEqual([{ start: 1, end: 3, offset: 0, duration: 2 }]);

  const afterHold = anchorReviewAudioClip(
    { ...clip, id: 'after', timelineStart: 7, duration: 2, timeDomain: 'result' },
    mapWithFreeze
  );
  expect(afterHold.timeDomain).toBeUndefined();
  expect(afterHold.sourceAnchor).toEqual([{ start: 5, end: 7, offset: 0, duration: 2 }]);
  expect(projectReviewVoiceover([afterHold], mapWithFreeze, 'fill')).toMatchObject([
    { id: 'after', timelineStart: 7, duration: 2, sourceOffset: 2 },
  ]);

  const insideHold: QuickEditAudioClip = {
    ...clip,
    id: 'inside-hold',
    timelineStart: 4.5,
    duration: 1,
    timeDomain: 'result',
  };
  expect(anchorReviewAudioClip(insideHold, mapWithFreeze)).toEqual(insideHold);
  const crossingHold: QuickEditAudioClip = {
    ...clip,
    id: 'crossing-hold',
    timelineStart: 3,
    duration: 4,
    timeDomain: 'result',
  };
  expect(anchorReviewAudioClip(crossingHold, mapWithFreeze)).toEqual(crossingHold);
});

it('honors explicit fill vs continue hold policy in reviewVoiceoverPlaybackDuration', () => {
  const freeze: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const anchored = anchorReviewVoiceover({ ...clip, timelineStart: 3, duration: 4 }, original);
  const mapWithFreeze = buildReviewTimeMap(12, [freeze]);
  expect(reviewVoiceoverPlaybackDuration(anchored, mapWithFreeze, 'continue')).toBeCloseTo(4, 9);
  expect(reviewVoiceoverPlaybackDuration(anchored, mapWithFreeze, 'fill')).toBeCloseTo(6, 9);
});

it('enforces bounded span and step budgets before allocating anchors in anchorReviewAudioClipBounded', () => {
  const speeds: ReviewEdit[] = [0, 2, 4].map((start, index) => ({
    id: `spd-${index}`,
    kind: 'speed',
    start,
    end: start + 1,
    requestedStart: start,
    requestedEnd: start + 1,
    rate: 2,
    audio: 'speed',
  }));
  const map = buildReviewTimeMap(10, speeds);
  // Segments in [0, 5]: speed(0,1), keep(1,2), speed(2,3), keep(3,4), speed(4,5) -> 5 spans.
  const resultClip: QuickEditAudioClip = {
    ...clip,
    timelineStart: 0,
    duration: 3.5,
    timeDomain: 'result',
  };
  const exactBudget = { remainingSpans: 5, remainingSteps: 20 };
  const admitted = anchorReviewAudioClipBounded(resultClip, map, exactBudget);
  expect(admitted?.sourceAnchor).toHaveLength(5);
  expect(exactBudget.remainingSpans).toBe(0);

  // One fewer span rejects before allocating the over-limit list.
  expect(
    anchorReviewAudioClipBounded(resultClip, map, { remainingSpans: 4, remainingSteps: 20 })
  ).toBeNull();
  // Exhausted step budget also rejects before allocation.
  expect(
    anchorReviewAudioClipBounded(resultClip, map, { remainingSpans: 10, remainingSteps: 3 })
  ).toBeNull();
});

it('captures pre-Cut Speed phase for v44 anchors, preserves 1x cut footprint, and validates rate', () => {
  const speed: ReviewEdit = {
    id: 'speed-2x',
    kind: 'speed',
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const prevMap = buildReviewTimeMap(10, [speed]);
  const nextMap = buildReviewTimeMap(10, [speed, cut(2, 3)]);
  const imported: QuickEditAudioClip = {
    ...clip,
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    timeDomain: 'result',
  };
  const budget = { remainingSpans: 64, remainingSteps: 256 };
  const anchored = anchorReviewAudioClipBounded(imported, prevMap, budget)!;
  const phased = captureReviewAudioCutPhase(anchored, prevMap, nextMap, budget)!;
  expect(phased.sourceAnchor).toEqual([
    { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
    { start: 3, end: 6, offset: 0.5, duration: 1.5 },
  ]);
  expect(
    parseVoiceoverAnchors(phased.sourceAnchor, phased.timelineStart, phased.duration, {
      allowRate: true,
    })
  ).toEqual(phased.sourceAnchor);
  const projected = projectReviewVoiceover([phased], nextMap, 'continue');
  expect(projected).toHaveLength(1);
  expect(projected[0]!.timelineStart).toBeCloseTo(2, 7);
  expect(projected[0]!.sourceOffset).toBeCloseTo(0.5, 7);
  expect(projected[0]!.duration).toBeCloseTo(1.5, 7);
  expect(projected[0]!.playbackRate).toBe(1);
  expect(projected[0]!.fadePhase?.offset).toBeCloseTo(0.5, 7);
  expect(projected[0]!.fadePhase?.duration).toBeCloseTo(2, 7);

  // Legacy native anchor without rate preserves intentional 1x cut footprint.
  const legacyNative: QuickEditAudioClip = {
    ...clip,
    timelineStart: 2,
    sourceOffset: 0,
    duration: 2,
    sourceAnchor: [{ start: 2, end: 6, offset: 0, duration: 2 }],
  };
  const legacyProjected = projectReviewVoiceover([legacyNative], nextMap, 'continue');
  expect(legacyProjected).toHaveLength(1);
  expect(legacyProjected[0]!.sourceOffset).toBeCloseTo(1, 7);
  expect(legacyProjected[0]!.duration).toBeCloseTo(1, 7);

  // Invalid sourceAnchor[].rate values are rejected when audio rate reception is enabled.
  for (const badRate of [0, -1, 1, Number.NaN, Number.POSITIVE_INFINITY, '2', 3]) {
    expect(
      parseVoiceoverAnchors(
        [{ start: 2, end: 3, offset: 0, duration: 0.5, rate: badRate }],
        2,
        0.5,
        { allowRate: true }
      )
    ).toBeNull();
  }

  // Single unsplit Cut [1.5, 3] covering unrated [1.5, 2] followed by rated [2, 3, rate: 2] preserves
  // both subspans in retimeReviewVoiceover and captureReviewAudioCutPhase, while legacy all-unspecified
  // anchors keep exact 1x footprint and slice IDs.
  const singleCutMap = buildReviewTimeMap(10, [cut(1.5, 3)]);
  const mixedClip: QuickEditAudioClip = {
    ...clip,
    timelineStart: 1,
    sourceOffset: 0,
    duration: 3,
    sourceAnchor: [
      { start: 1, end: 1.5, offset: 0, duration: 0.5 },
      { start: 1.5, end: 2, offset: 0.5, duration: 0.5 },
      { start: 2, end: 3, offset: 1, duration: 0.5, rate: 2 },
      { start: 3, end: 6, offset: 1.5, duration: 1.5 },
    ],
  };
  const retimedMixed = projectReviewVoiceover([mixedClip], singleCutMap, 'continue');
  expect(retimedMixed).toHaveLength(2);
  expect(retimedMixed[0]!.sourceOffset).toBeCloseTo(0, 7);
  expect(retimedMixed[0]!.duration).toBeCloseTo(0.5, 7);
  expect(retimedMixed[1]!.sourceOffset).toBeCloseTo(1.5, 7);
  expect(retimedMixed[1]!.duration).toBeCloseTo(1.5, 7);

  const expandedCutMap = buildReviewTimeMap(10, [cut(1.25, 3.5)]);
  const expanded = captureReviewAudioCutPhase(mixedClip, singleCutMap, expandedCutMap, {
    remainingSpans: 64,
    remainingSteps: 256,
  })!;
  expect(expanded.sourceAnchor).toEqual([
    { start: 1, end: 1.25, offset: 0, duration: 0.25 },
    { start: 1.25, end: 1.5, offset: 0.25, duration: 0.25 },
    { start: 1.5, end: 2, offset: 0.5, duration: 0.5 },
    { start: 2, end: 3, offset: 1, duration: 0.5, rate: 2 },
    { start: 3, end: 3.5, offset: 1.5, duration: 0.5 },
    { start: 3.5, end: 4.5, offset: 2, duration: 1 },
  ]);

  const legacyUnsplit: QuickEditAudioClip = {
    ...clip,
    timelineStart: 1,
    sourceOffset: 0,
    duration: 3,
    sourceAnchor: [
      { start: 1, end: 2, offset: 0, duration: 1 },
      { start: 2, end: 4, offset: 1, duration: 2 },
    ],
  };
  const legacySlices = projectReviewVoiceover([legacyUnsplit], singleCutMap, 'continue');
  expect(legacySlices.map((part) => part.id)).toEqual([
    `${clip.id}:slice:0:0`,
    `${clip.id}:slice:2:3`,
  ]);
  expect(legacySlices[1]!.sourceOffset).toBeCloseTo(2, 7);
  expect(legacySlices[1]!.duration).toBeCloseTo(1, 7);

  // captureReviewAudioCutPhase bounds work and emitted spans before allocating on already-anchored clips.
  const manySpeeds: ReviewEdit[] = Array.from({ length: 10 }, (_, index) => ({
    id: `phase-spd-${index}`,
    kind: 'speed',
    start: index * 2 + 1,
    end: index * 2 + 2,
    requestedStart: index * 2 + 1,
    requestedEnd: index * 2 + 2,
    rate: 2,
    audio: 'speed',
  }));
  const largePrev = buildReviewTimeMap(30, manySpeeds);
  const largeNext = buildReviewTimeMap(30, [...manySpeeds, cut(1, 2)]);
  const alreadyAnchored: QuickEditAudioClip = {
    ...clip,
    timelineStart: 0,
    sourceOffset: 0,
    duration: 20,
    sourceAnchor: [{ start: 0, end: 20, offset: 0, duration: 20 }],
  };
  expect(
    captureReviewAudioCutPhase(alreadyAnchored, largePrev, largeNext, {
      remainingSpans: 5,
      remainingSteps: 256,
    })
  ).toBeNull();
  expect(
    captureReviewAudioCutPhase(alreadyAnchored, largePrev, largeNext, {
      remainingSpans: 64,
      remainingSteps: 5,
    })
  ).toBeNull();
});

it('keeps sourceAnchor[].rate reception opt-in in parseVoiceoverAnchors', () => {
  const baseSpan = { start: 2, end: 3, offset: 0, duration: 0.5 };
  for (const rate of [2, 'unknown']) {
    expect(parseVoiceoverAnchors([{ ...baseSpan, rate }], 2, 0.5)).toEqual([baseSpan]);
  }
  expect(parseVoiceoverAnchors([{ ...baseSpan, rate: 2 }], 2, 0.5, { allowRate: true })).toEqual([
    { ...baseSpan, rate: 2 },
  ]);
  expect(
    parseVoiceoverAnchors([{ ...baseSpan, rate: 'unknown' }], 2, 0.5, { allowRate: true })
  ).toBeNull();
});

it('inverts target result end across authored gaps, non-crossing/crossing Freezes, Cuts, and Speeds', () => {
  const freezeAt = (id: string, at: number, duration = 2): ReviewEdit => ({
    id,
    kind: 'freeze',
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration,
    frameTime: at,
    frameDuration: 0.04,
  });
  const gapped: QuickEditAudioClip = {
    id: 'gapped',
    assetId: 'asset:v',
    timelineStart: 1,
    sourceOffset: 0,
    duration: 5,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [
      { start: 1, end: 2, offset: 0, duration: 1 },
      { start: 4, end: 8, offset: 1, duration: 4 },
    ],
  };

  // Red 2A: non-crossing Freeze at 3 + crossing Freeze at 5 -> result 8.5 maps to source 6.5.
  const bothMap = buildReviewTimeMap(14, [freezeAt('f1', 3), freezeAt('f2', 5)]);
  expect(reviewVoiceoverSourceAtResultEnd(gapped, 8.5, bothMap)).toBeCloseTo(6.5, 6);
  // Drag into authored gap [2, 6] maps to end of prior audible slice (source 2).
  expect(reviewVoiceoverSourceAtResultEnd(gapped, 4, bothMap)).toBeCloseTo(2, 6);
  // Drag before start clamps to min native offset (1.001).
  expect(reviewVoiceoverSourceAtResultEnd(gapped, 0.5, bothMap)).toBeCloseTo(1.001, 6);

  // Red 2B: non-crossing Freeze at 3 alone -> result 9 maps to source 7.
  const oneMap = buildReviewTimeMap(14, [freezeAt('f1', 3)]);
  expect(reviewVoiceoverSourceAtResultEnd(gapped, 9, oneMap)).toBeCloseTo(7, 6);

  // No audible slice exists when fully cut -> returns null.
  expect(
    reviewVoiceoverSourceAtResultEnd(gapped, 5, buildReviewTimeMap(14, [cut(1, 8)]))
  ).toBeNull();

  // Extending past last audible end across a Freeze, Cut, and Speed.
  const extMap = buildReviewTimeMap(14, [
    freezeAt('f-edge', 8, 2),
    cut(9, 10),
    {
      id: 'spd-tail',
      kind: 'speed',
      start: 10,
      end: 12,
      requestedStart: 10,
      requestedEnd: 12,
      rate: 2,
      audio: 'mute',
    },
  ]);
  const simple: QuickEditAudioClip = {
    ...gapped,
    duration: 4,
    sourceAnchor: [{ start: 4, end: 8, offset: 0, duration: 4 }],
  };
  // lastEnd = 8; +1.5s result consumes [8,9] (1s), skips Cut [9,10], consumes 0.5s in 2x Speed [10,12] -> 11.
  expect(reviewVoiceoverSourceAtResultEnd(simple, 9.5, extMap)).toBeCloseTo(11, 6);
});

it('preserves rated cut spans during normalizeReviewVoiceoverTempo while keeping legacy normalization exact', () => {
  const speed23: ReviewEdit = {
    id: 's1',
    kind: 'speed',
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
    rate: 2,
    audio: 'mute',
  };
  const laterSpeed: ReviewEdit = {
    id: 's2',
    kind: 'speed',
    start: 5,
    end: 6,
    requestedStart: 5,
    requestedEnd: 6,
    rate: 2,
    audio: 'mute',
  };
  const baseClip: QuickEditAudioClip = {
    id: 'vo',
    assetId: 'asset:v',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 3,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    sourceAnchor: [
      { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
      { start: 3, end: 5.5, offset: 0.5, duration: 2.5 },
    ],
  };

  // Hidden Speed removal and disjoint later Speed addition leave rated cut clip untouched.
  expect(normalizeReviewVoiceoverTempo(baseClip, speed23, null)).toBe(baseClip);
  expect(normalizeReviewVoiceoverTempo(baseClip, null, laterSpeed)).toBe(baseClip);

  // Partial-cut + visible creation-Speed delete normalizes only the unrated visible span.
  const mixedClip: QuickEditAudioClip = {
    ...baseClip,
    duration: 4,
    sourceAnchor: [
      { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
      { start: 3, end: 4, offset: 0.5, duration: 0.5 },
      { start: 4, end: 7, offset: 1, duration: 3 },
    ],
  };
  const speed24: ReviewEdit = { ...speed23, end: 4, requestedEnd: 4 };
  const normalizedMixed = normalizeReviewVoiceoverTempo(mixedClip, speed24, null);
  expect(normalizedMixed.sourceAnchor).toEqual([
    { start: 2, end: 3, offset: 0, duration: 0.5, rate: 2 },
    { start: 3, end: 3.5, offset: 0.5, duration: 0.5 },
    { start: 3.5, end: 6.5, offset: 1, duration: 3 },
  ]);

  // Earlier unrated creation-Speed shift drops rate on a shifted later rated span.
  const shiftedClip: QuickEditAudioClip = {
    ...baseClip,
    timelineStart: 1,
    duration: 1,
    sourceAnchor: [
      { start: 1, end: 2, offset: 0, duration: 0.5 },
      { start: 3, end: 4, offset: 0.5, duration: 0.5, rate: 2 },
    ],
  };
  const speed12: ReviewEdit = { ...speed23, start: 1, end: 2, requestedStart: 1, requestedEnd: 2 };
  const normalizedShifted = normalizeReviewVoiceoverTempo(shiftedClip, speed12, null);
  expect(normalizedShifted.sourceAnchor).toEqual([
    { start: 1, end: 1.5, offset: 0, duration: 0.5 },
    { start: 2.5, end: 3, offset: 0.5, duration: 0.5 },
  ]);

  // Legacy no-rate v43 clip normalizes identically to v43.
  const legacyClip: QuickEditAudioClip = {
    ...baseClip,
    sourceAnchor: [
      { start: 2, end: 4, offset: 0, duration: 1 },
      { start: 4, end: 6, offset: 1, duration: 2 },
    ],
  };
  expect(normalizeReviewVoiceoverTempo(legacyClip, speed24, null).sourceAnchor).toEqual([
    { start: 2, end: 3, offset: 0, duration: 1 },
    { start: 3, end: 5, offset: 1, duration: 2 },
  ]);
});

it('moves anchored clips across Freeze, Speed/Cut, and terminal Freeze; keeps anchorReviewVoiceover exact', () => {
  const freezeAt = (at: number, duration = 2, id = 'freeze-1'): ReviewEdit => ({
    id,
    kind: 'freeze',
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration,
    frameTime: Math.min(at, 11.96),
    frameDuration: 0.04,
  });
  const speedAt = (start: number, end: number, rate: 2): ReviewEdit => ({
    id: 'speed-1',
    kind: 'speed',
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
    rate,
    audio: 'speed',
  });
  const baseAnchored = anchorReviewVoiceover({ ...clip, timelineStart: 0, duration: 4 }, original);

  // 1. Move across inserted 2s Freeze at source 5: contiguous offsets 0 then 1, raw duration & sourceOffset preserved.
  const freezeMap = buildReviewTimeMap(12, [freezeAt(5, 2)]);
  const movedFreeze = moveReviewVoiceover(baseAnchored, 4, 12, freezeMap);
  expect(movedFreeze.timelineStart).toBe(4);
  expect(movedFreeze.sourceOffset).toBe(2);
  expect(movedFreeze.duration).toBe(4);
  expect(movedFreeze.sourceAnchor).toEqual([
    { start: 4, end: 5, offset: 0, duration: 1 },
    { start: 5, end: 8, offset: 1, duration: 3 },
  ]);
  expect(
    parseVoiceoverAnchors(movedFreeze.sourceAnchor, movedFreeze.timelineStart, movedFreeze.duration)
  ).not.toBeNull();
  expect(parseReviewAudioClip(movedFreeze)).not.toBeNull();
  expect(projectReviewVoiceover([movedFreeze], freezeMap, 'continue')).toMatchObject([
    { timelineStart: 4, sourceOffset: 2, duration: 4, playbackRate: 1 },
  ]);
  expect(projectReviewVoiceover([movedFreeze], freezeMap, 'fill')).toMatchObject([
    { timelineStart: 4, sourceOffset: 2, duration: 6, playbackRate: 1 },
  ]);

  // 2. Move across Freeze + Speed: preserves native tempo and contiguous offsets across the hold.
  const freezeSpeedMap = buildReviewTimeMap(12, [freezeAt(5, 2), speedAt(5, 9, 2)]);
  const movedSpeed = moveReviewVoiceover(baseAnchored, 4, 12, freezeSpeedMap);
  expect(movedSpeed.sourceAnchor).toEqual([
    { start: 4, end: 5, offset: 0, duration: 1 },
    { start: 5, end: 9, offset: 1, duration: 2 },
    { start: 9, end: 10, offset: 3, duration: 1 },
  ]);
  expect(parseReviewAudioClip(movedSpeed)).not.toBeNull();
  expect(projectReviewVoiceover([movedSpeed], freezeSpeedMap, 'continue')).toMatchObject([
    { timelineStart: 4, sourceOffset: 2, duration: 4, playbackRate: 1 },
  ]);
  expect(projectReviewVoiceover([movedSpeed], freezeSpeedMap, 'fill')).toMatchObject([
    { timelineStart: 4, sourceOffset: 2, duration: 6, playbackRate: 1 },
  ]);

  // 3. Move across Freeze + Cut: bridges the Cut with contiguous native offsets and intact hold policy.
  const freezeCutMap = buildReviewTimeMap(12, [freezeAt(5, 2), cut(6, 8)]);
  const movedCut = moveReviewVoiceover(baseAnchored, 4, 12, freezeCutMap);
  expect(movedCut.sourceAnchor).toEqual([
    { start: 4, end: 5, offset: 0, duration: 1 },
    { start: 5, end: 6, offset: 1, duration: 1 },
    { start: 8, end: 10, offset: 2, duration: 2 },
  ]);
  expect(parseReviewAudioClip(movedCut)).not.toBeNull();
  expect(projectReviewVoiceover([movedCut], freezeCutMap, 'continue')).toMatchObject([
    { timelineStart: 4, sourceOffset: 2, duration: 4, playbackRate: 1 },
  ]);
  expect(projectReviewVoiceover([movedCut], freezeCutMap, 'fill')).toMatchObject([
    { timelineStart: 4, sourceOffset: 2, duration: 6, playbackRate: 1 },
  ]);

  // 4. Terminal Freeze at sourceDuration (including after full Cut) never divides by zero-rate Freeze.
  const keepTerminal = moveReviewVoiceover(
    baseAnchored,
    12,
    12,
    buildReviewTimeMap(12, [freezeAt(12, 2)])
  );
  expect(Number.isFinite(keepTerminal.timelineStart)).toBe(true);
  expect(parseReviewAudioClip(keepTerminal)).not.toBeNull();
  const cutTerminal = moveReviewVoiceover(
    baseAnchored,
    12,
    12,
    buildReviewTimeMap(12, [cut(0, 12), freezeAt(12, 2)])
  );
  expect(Number.isFinite(cutTerminal.timelineStart)).toBe(true);
  expect(cutTerminal.timelineStart).toBe(12);
  expect(parseReviewAudioClip(cutTerminal)).not.toBeNull();

  // 5. Unaffected legacy controls: no-Freeze Cut/Speed moves and historical anchorReviewVoiceover stay byte-exact.
  expect(
    moveReviewVoiceover(baseAnchored, 4, 12, buildReviewTimeMap(12, [cut(5, 7)])).sourceAnchor
  ).toEqual([
    { start: 4, end: 5, offset: 0, duration: 1 },
    { start: 7, end: 10, offset: 1, duration: 3 },
  ]);
  expect(
    moveReviewVoiceover(baseAnchored, 4, 12, buildReviewTimeMap(12, [speedAt(5, 9, 2)]))
      .sourceAnchor
  ).toEqual([
    { start: 4, end: 5, offset: 0, duration: 1 },
    { start: 5, end: 9, offset: 1, duration: 2 },
    { start: 9, end: 10, offset: 3, duration: 1 },
  ]);
  const legacyAnchored = anchorReviewVoiceover(
    { ...clip, timelineStart: 4, duration: 4 },
    freezeMap
  );
  expect(legacyAnchored.sourceAnchor).toEqual([
    { start: 4, end: 5, offset: 0, duration: 1 },
    { start: 5, end: 6, offset: 3, duration: 1 },
  ]);
});

it('refuses a plateau-only map that a constant-rate reader could silently shorten', () => {
  const shape = {
    sourceStart: 2,
    sourceEnd: 10,
    curve: 'smooth',
    inSeconds: 0.4,
    outSeconds: 0.8,
  } as const;
  const motion = SpeedRamp.create(shape, { mode: 'speed', rate: 4 });
  const retained = {
    kind: 'speed',
    rate: 4,
    audio: 'speed',
    id: 'speed',
    start: 3,
    end: 7,
    requestedStart: 3,
    requestedEnd: 7,
    [speedRamp]: motion,
  } as const;
  const map = buildReviewTimeMap(12, [retained]);
  expect(map[1]?.ramp?.offset).toBe(0.4);
  expect(map[1]?.resultEnd).toBe(4);
  const old = buildReviewTimeMap(12, [structuredClone(retained)]);
  expect(parseVoiceoverSegments(old)).toEqual(old);
  expect(parseVoiceoverSegments(map)).toBeNull();
  const content = createQuickEditAdvancedContent();
  const after = { ...content, audio: { ...content.audio, voiceoverSegments: map } };
  expect(loadQuickEditAdvancedContentState(after)).toBeNull();
  expect(
    parseReviewOperation({ id: 'o', at: 1, target: 'advancedContent', before: content, after }, 12)
  ).toBeNull();
});

it('round trips the derived motion with and without voiceover and refuses inconsistent samples', () => {
  const motion = SpeedRamp.create(
    {
      sourceStart: 2,
      sourceEnd: 10,
      curve: 'smooth',
      inSeconds: 0.4,
      outSeconds: 0.8,
    },
    { mode: 'duration', duration: 2 }
  );
  const edit = {
    kind: 'speed',
    rate: motion.profile.rate,
    audio: 'speed',
    id: 's',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    [speedRamp]: motion,
  } as const;
  const pause = {
    id: 'f',
    kind: 'freeze',
    start: 6,
    end: 6,
    requestedStart: 6,
    requestedEnd: 6,
    frameTime: 6,
    frameDuration: 0.04,
    duration: 1,
  } as const;
  const map = buildReviewTimeMap(12, [edit, pause]);
  const initial = createQuickEditAdvancedContent();
  for (const voiceover of [[], [clip]]) {
    const content = { ...initial, audio: { ...initial.audio, voiceover, voiceoverSegments: map } };
    expect(
      loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)), readSpeedRamps)
    ).toEqual(content);
    expect(loadQuickEditAdvancedContentState(content)).toBeNull();
  }
  const span = map[1]!;
  const ramp = span.ramp!;
  for (const patch of [
    { ramp: null },
    { ramp: { ...ramp, duration: 1 } },
    { rate: 4 },
    { ramp: { ...ramp, offset: 1 } },
    { ramp: { ...ramp, sourceEnd: 9 } },
    { ramp: { ...ramp, profile: { ...ramp.profile, entryEnd: 20 } } },
    { ramp: { ...ramp, profile: { ...ramp.profile, other: 1 } } },
    { ramp: { ...ramp, profile: { ...ramp.profile, curve: 'unsupported' } } },
    { resultEnd: span.resultEnd + 0.01 },
  ])
    expect(
      parseVoiceoverSegments([map[0], { ...span, ...patch }, ...map.slice(2)], readSpeedRamps)
    ).toBeNull();
  for (const index of [0, 2]) {
    const malformed = map.map((item, i) => (i === index ? { ...item, ramp } : item));
    expect(parseVoiceoverSegments(malformed, readSpeedRamps)).toBeNull();
  }
  expect(parseVoiceoverSegments(map.slice(0, 2), readSpeedRamps)).toBeNull();
  expect(parseVoiceoverSegments(map, readSpeedRamps)).toEqual(map);
});

function speechRamp() {
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  );
  return {
    id: 'moving',
    kind: 'speed',
    rate: 4,
    audio: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    ramp: motion.store(),
  } as const;
}

it('keeps narration at its own tempo while its sample and trim anchors cross a speed ramp', () => {
  const map = buildReviewTimeMap(12, [speechRamp()]);
  const take = anchorReviewVoiceover({ ...clip, timelineStart: 2, duration: 0.8, tempo: 2 }, map);
  expect(take.sourceAnchor?.[0]?.end).toBeCloseTo(3, 12);
  expect(reviewVoiceoverOffset(take, 2.3125, map)).toBeCloseTo(0.4, 12);
  expect(reviewVoiceoverNativeTime(take, 2.2, map)).toBeCloseTo(2.4, 12);
  expect(reviewVoiceoverSourceAtResultEnd(take, 2.2, map)).toBeCloseTo(2.3125, 12);
  const trimmed = trimReviewVoiceover(take, 'start', 2.3125, 12, 12, map);
  expect(trimmed.timelineStart).toBeCloseTo(2.3125, 12);
  expect(trimmed.sourceOffset).toBeCloseTo(2.4, 12);
  expect(trimmed.duration).toBeCloseTo(0.4, 12);
  expect(trimReviewVoiceoverNative(trimmed, 'start', -0.4, 12, map).timelineStart).toBeCloseTo(
    2,
    12
  );
  const moved = moveReviewVoiceover(take, 2.3125, 12, map);
  const audible = projectReviewVoiceover([moved], map);
  expect(audible).toHaveLength(1);
  expect(audible[0]).toMatchObject({
    timelineStart: expect.closeTo(2.2, 12),
    duration: expect.closeTo(0.4, 12),
    sourceOffset: 2,
    playbackRate: 2,
  });
  const free = { ...clip, binding: 'timeline' as const, timeDomain: 'result' as const };
  expect(projectReviewVoiceover([free], map)).toEqual([free]);
});

it('retains the nonlinear sample footprint below a Cut through replay and rejects lost phase', () => {
  const before = buildReviewTimeMap(12, [speechRamp()]);
  const after = buildReviewTimeMap(12, [speechRamp(), cut(2, 3)]);
  const take = anchorReviewVoiceover({ ...clip, timelineStart: 2, duration: 1 }, before);
  const budget = { remainingSteps: 64, remainingSpans: 32 };
  const phased = captureReviewAudioCutPhase(take, before, after, budget)!;
  const first = phased.sourceAnchor![0]!;
  expect(first).toMatchObject({
    start: 2,
    end: 3,
    duration: 0.4,
    rate: 4,
    ramp: { windowEnd: 0.4 },
  });
  expect(reviewVoiceoverOffset(phased, 2.3125, after)).toBeCloseTo(0.2, 12);
  expect(projectReviewVoiceover([phased], after)[0]?.sourceOffset).toBeCloseTo(2.4, 12);
  expect(projectReviewVoiceover([phased], before)[0]?.duration).toBeCloseTo(1, 12);
  expect(captureReviewAudioCutPhase(phased, after, after, budget)).toEqual(phased);
  const trimmed = trimReviewVoiceoverNative(phased, 'start', 0.2, 12, after);
  expect(trimmed.sourceAnchor?.[0]?.ramp?.windowStart).toBeCloseTo(0.2, 12);
  const parsed = (value: unknown) =>
    parseReviewAudioClip(value, { allowRate: true, format: readSpeedRamps });
  expect(parsed(phased)).toEqual(phased);
  expect(parseReviewAudioClip(phased, { allowRate: true })).toBeNull();
  const invalid = structuredClone(phased);
  invalid.sourceAnchor![0]!.ramp!.windowEnd = 0.5;
  expect(parsed(invalid)).toBeNull();
  const initial = createQuickEditAdvancedContent();
  const content = {
    ...initial,
    audio: {
      ...initial.audio,
      voiceover: [phased],
      voiceoverSegments: buildReviewTimeMap(12, [cut(2, 3)]),
    },
  };
  expect(loadQuickEditAdvancedContentState(content, readSpeedRamps)).toEqual(content);
  expect(loadQuickEditAdvancedContentState(content)).toBeNull();
  expect(
    loadQuickEditAdvancedContentState(
      {
        ...content,
        audio: { ...content.audio, voiceoverSegments: buildReviewTimeMap(9, [cut(2, 3)]) },
      },
      readSpeedRamps
    )
  ).toBeNull();
});
