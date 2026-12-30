import { parseReviewAudioClip } from './audio-clip-validation';
import { readSpeedRamps } from './speed-ramp-storage';
import { expect, it } from 'vitest';
import { buildReviewAudioTimeMap, buildReviewTimeMap, createReviewDisplayMap } from './timeline';
import { anchorReviewVisual, type ReviewVisualPlacement } from './visual-anchor';
import {
  editHeldAudioPlacement,
  editIndependentHeldAudioPlacement,
  heldAudioDisplayRange,
  heldAudioPhaseAtDisplay,
} from './held-audio-edit';
import type { QuickEditAudioClip } from './advanced/types';
import { projectReviewVoiceover } from './voiceover-edits';

const freeze = {
  id: 'hold',
  kind: 'freeze' as const,
  start: 6,
  end: 6,
  requestedStart: 6,
  requestedEnd: 6,
  duration: 2,
  frameTime: 6,
  frameDuration: 0.1,
};
const cut = {
  id: 'cut',
  kind: 'cut' as const,
  start: 2,
  end: 4,
  requestedStart: 2,
  requestedEnd: 4,
};

function fixture() {
  const clip: QuickEditAudioClip = {
    id: 'take',
    assetId: 'asset',
    timeDomain: 'result',
    timelineStart: 2.4,
    duration: 8.5,
    sourceOffset: 0.25,
    volume: 1,
    muted: false,
    fadeIn: 0.2,
    fadeOut: 0.3,
    freezePlacement: anchorReviewVisual<ReviewVisualPlacement>(
      { start: 2.4, end: 10.9 },
      buildReviewTimeMap(14, [freeze])
    ).visualAnchor!,
  };
  return { clip, display: createReviewDisplayMap(14, [freeze, cut]) };
}

it('preserves the native phase when editing a clip across a skipped Freeze', () => {
  const { clip } = fixture();
  const edits = [{ ...freeze, shiftAudio: false }];
  const display = createReviewDisplayMap(14, edits);
  const segments = buildReviewAudioTimeMap(14, edits)!;
  for (const [edge, target, from, duration, offset] of [
    ['move', 3.4, 3.4, 8.5, 0.25],
    ['start', 3.4, 3.4, 7.5, 1.25],
    ['end', 9.9, 2.4, 7.5, 0.25],
  ] as const) {
    const edited = editIndependentHeldAudioPlacement({ clip, display, segments, edge, target });
    const played = projectReviewVoiceover([edited], segments);
    expect(played).toHaveLength(1);
    expect(played[0]!.timelineStart).toBeCloseTo(from);
    expect(played[0]!.duration).toBeCloseTo(duration);
    expect(played[0]!.sourceOffset).toBeCloseTo(offset);
  }
});

it('preserves the native audio clock while trimming either edge around a surviving hold', () => {
  const { clip, display } = fixture();
  expect(heldAudioPhaseAtDisplay(clip.freezePlacement!, display, 3)).toBeCloseTo(0.6, 8);
  expect(heldAudioPhaseAtDisplay(clip.freezePlacement!, display, 7)).toBeCloseTo(4.6, 8);
  const from = editHeldAudioPlacement({ clip, display, edge: 'start', target: 3 });
  expect(from.sourceOffset).toBeCloseTo(0.85, 8);
  expect(from.duration).toBeCloseTo(7.9, 8);
  expect(heldAudioDisplayRange(from.freezePlacement!, display)).toEqual({
    start: 3,
    end: expect.closeTo(10.9, 8),
  });
  expect(heldAudioPhaseAtDisplay(from.freezePlacement!, display, 7)).toBeCloseTo(4, 8);
  const end = editHeldAudioPlacement({ clip: from, display, edge: 'end', target: 7 });
  expect(end.sourceOffset).toBeCloseTo(0.85, 8);
  expect(end.duration).toBeCloseTo(4, 8);
  expect(heldAudioDisplayRange(end.freezePlacement!, display)).toEqual({ start: 3, end: 7 });
});

it('moves the unchanged asset near a Cut and extends only as far as the asset budget', () => {
  const { clip, display } = fixture();
  const moved = editHeldAudioPlacement({ clip, display, edge: 'move', target: 5 });
  expect(moved).toMatchObject({ duration: 8.5, sourceOffset: 0.25 });
  expect(heldAudioDisplayRange(moved.freezePlacement!, display)).toEqual({ start: 5, end: 13.5 });
  const extended = editHeldAudioPlacement({
    clip: moved,
    display,
    edge: 'end',
    target: 14.5,
    assetDuration: 9,
  });
  expect(extended.duration).toBe(8.75);
  expect(heldAudioDisplayRange(extended.freezePlacement!, display)).toEqual({
    start: 5,
    end: 13.75,
  });
  const extendedLeft = editHeldAudioPlacement({ clip: moved, display, edge: 'start', target: 4 });
  expect(extendedLeft).toMatchObject({ duration: 8.75, sourceOffset: 0 });
  expect(heldAudioDisplayRange(extendedLeft.freezePlacement!, display)).toEqual({
    start: 4.75,
    end: 13.5,
  });
});

it('authors the move using the Speed hidden beneath a Cut so removal restores the correct tempo', () => {
  const { clip } = fixture();
  const fast = {
    id: 'fast',
    kind: 'speed' as const,
    start: 3,
    end: 4,
    requestedStart: 3,
    requestedEnd: 4,
    rate: 16 as const,
    audio: 'mute' as const,
  };
  const authored = createReviewDisplayMap(14, [freeze, fast]);
  const display = createReviewDisplayMap(14, [freeze, fast, cut]);
  const moved = editHeldAudioPlacement({
    clip,
    display,
    placementDisplay: authored,
    edge: 'move',
    target: 2.5,
  });
  expect(moved.freezePlacement).toEqual(
    expect.arrayContaining([expect.objectContaining({ start: 3, end: 4, rate: 16 })])
  );
  const audible = projectReviewVoiceover([moved], buildReviewTimeMap(14, [freeze, fast]), 'fill');
  expect(audible.every((slice) => slice.playbackRate === 1)).toBe(true);
  expect(audible.reduce((total, slice) => total + slice.duration, 0)).toBeCloseTo(8.5, 8);
});

it('trims held narration by the phase of a retained speed ramp without speeding up the take', () => {
  const speed = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 10,
    requestedStart: 2,
    requestedEnd: 10,
    rate: 4,
    audio: 'speed',
    ramp: {
      version: 1,
      mode: 'speed',
      curve: 'smooth',
      sourceStart: 2,
      sourceEnd: 10,
      seconds: 2.45,
      inSeconds: 0.4,
      outSeconds: 0.8,
      windowStart: 0,
      windowEnd: 2.45,
    },
  } as const;
  const display = createReviewDisplayMap(12, [speed, freeze]);
  const map = buildReviewTimeMap(12, [speed, freeze]);
  const clip = {
    ...fixture().clip,
    timelineStart: 2,
    duration: 4.45,
    freezePlacement: anchorReviewVisual<ReviewVisualPlacement>({ start: 2, end: 6.45 }, map)
      .visualAnchor!,
  };
  const target = display.sourceToDisplay(2.3125);
  expect(heldAudioPhaseAtDisplay(clip.freezePlacement, display, target)).toBeCloseTo(0.2, 12);
  const trimmed = editHeldAudioPlacement({ clip, display, edge: 'start', target });
  expect(trimmed.sourceOffset).toBeCloseTo(0.45, 12);
  expect(trimmed.duration).toBeCloseTo(4.25, 12);
  expect(trimmed.freezePlacement![0]!.ramp!.windowStart).toBeCloseTo(0.2, 12);
  const played = projectReviewVoiceover([trimmed], map);
  expect(played).toHaveLength(1);
  expect(played[0]!.playbackRate).toBe(1);
  expect(played[0]!.timelineStart).toBeCloseTo(2.2, 12);
  expect(
    parseReviewAudioClip(trimmed, { maxFreezePlacementSpans: 8, format: readSpeedRamps })
  ).toEqual(trimmed);
  expect(parseReviewAudioClip(trimmed, { maxFreezePlacementSpans: 8 })).toBeNull();
});
