import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewDocument } from '../../features/video/review/types';
import { reviewPeakSignal } from './mix-cache';
import {
  reviewOutputPeakDips,
  reviewPeakClock,
  reviewPeakDipsInRange,
  shiftReviewPeakDips,
} from './mix-peaks';

function fixture() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const sequence = sequenceFixture(6);
  const scene = { title: '', chapter: false, excluded: true };
  sequence.structure = {
    markers: [],
    scenes: [
      { ...scene, id: 'one', start: 1, end: 1.50001 },
      { ...scene, id: 'kept', start: 2, end: 3, excluded: false },
      { ...scene, id: 'two', start: 3, end: 4 },
    ],
  };
  const document: ReviewDocument = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: advanced,
    sequence,
  };
  return { document, ui: advanced.ui };
}

it('maps the first retained frame after each excluded scene in both directions', () => {
  const { document, ui } = fixture();
  const clock = reviewPeakClock(document, ui);
  for (const [editor, output] of [
    [47_999, 47_999],
    [72_000, 48_000],
    [143_999, 119_999],
    [192_000, 120_000],
  ] as const) {
    expect(clock.toOutput(editor)).toBe(output);
    expect(clock.toEditor(output)).toBe(editor);
  }
  expect(clock.toOutput(48_000)).toBeUndefined();
  expect(clock.toOutput(191_999)).toBeUndefined();
  const basic = reviewPeakClock(document, { ...ui, mode: 'basic' });
  expect(basic.toEditor(48_000)).toBe(48_000);
  expect(basic.toOutput(191_999)).toBe(191_999);
});

it('closes gaps only for full output and keeps negative plateau and release offsets', () => {
  const { document, ui } = fixture();
  const dips = [
    { start: 97_000, end: 97_480, db: 3 },
    { start: 193_000, end: 193_480, db: 6 },
  ];
  document.advancedContent.audio.peakReduction = {
    signal: reviewPeakSignal(document, ui),
    count: 2,
    dips,
  };
  expect(reviewOutputPeakDips(document, ui, false)).toEqual([
    { start: 73_000, end: 73_480, db: 3 },
    { start: 121_000, end: 121_480, db: 6 },
  ]);
  const excerpt = reviewOutputPeakDips(document, ui, true)!;
  expect(shiftReviewPeakDips(excerpt, 0)).toEqual(dips);
  expect(shiftReviewPeakDips(excerpt, 193_100.49 / 48_000)[1]).toEqual({
    start: -100,
    end: 380,
    db: 6,
  });
  expect(shiftReviewPeakDips(excerpt, 193_600 / 48_000)[1]).toEqual({
    start: -600,
    end: -120,
    db: 6,
  });
  document.advancedContent.audio.original.volume = 0.8;
  expect(reviewOutputPeakDips(document, ui, false)).toBeUndefined();
});

it('never relocates excluded plateaus onto retained material', () => {
  const { document, ui } = fixture();
  document.advancedContent.audio.peakReduction = {
    signal: reviewPeakSignal(document, ui),
    count: 2,
    dips: [
      { start: 47_990, end: 48_010, db: 6 },
      { start: 63_000, end: 63_200, db: 6 },
    ],
  };
  expect(reviewOutputPeakDips(document, ui, false)).toBeUndefined();
});

it('keeps only reductions that touch the excerpt, including ramps outside the plateau', () => {
  const dips = [
    { start: 48_000, end: 48_480, db: 6 },
    { start: 96_000, end: 96_480, db: 3 },
  ];
  expect(reviewPeakDipsInRange(dips, { start: 0.995, end: 1 })).toEqual([dips[0]]);
  expect(reviewPeakDipsInRange(dips, { start: 1.01, end: 1.025 })).toEqual([dips[0]]);
  expect(reviewPeakDipsInRange(dips, { start: 1.025, end: 1.995 })).toBeUndefined();
  expect(reviewPeakDipsInRange(dips, { start: 1.995, end: 2 })).toEqual([dips[1]]);
});
