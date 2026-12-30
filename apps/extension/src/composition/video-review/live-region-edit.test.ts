import { expect, it } from 'vitest';
import { fitQuickEditSourceCrop } from '../../features/video/review/advanced/canvas';
import { liveSourceRect } from '../../features/video/project/motion/live-region';
import { sampleRectangle } from '../../features/video/project/motion/rectangle';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import {
  applyLiveArea,
  fitLiveBox,
  liveLayout,
  liveSample,
  startLiveArea,
} from './live-region-edit';
const size = { width: 1920, height: 1080 };
const canvas = { width: 720, height: 720, crop: { x: 0.5, y: 0.25, width: 0.25, height: 0.5 } };
const layout = liveLayout(size, canvas);
const crop = fitQuickEditSourceCrop(size, canvas, canvas.crop);
it('edits the displayed live region without moving the sampled source after a group rotation', () => {
  const clip = {
    ...createReviewRectangle(0, 4, 0, true),
    outer: { x: 0.7, y: -0.5, rotation: 90, scale: 1.5, aspect: 2 },
  };
  const frame = sampleRectangle(clip, clip, 1);
  const moved = applyLiveArea(clip, 1, { ...frame, x: frame.x + 0.15 }, false, layout, true);
  expect(moved.y).toBeCloseTo(clip.y - 0.2, 10);
  expect(moved.x).toBe(clip.x);
  expect(liveSample(moved)).toEqual(liveSample(clip));
  const result = sampleRectangle(moved, moved, 1);
  expect(result.x).toBeCloseTo(frame.x + 0.15, 10);
  expect(result.y).toBeCloseTo(frame.y, 10);
});

it.each([0.5, 2])(
  'fits a new region to a square crop and edits at the source time at %sx',
  (rate) => {
    const base = startLiveArea(createReviewRectangle(0, 4, 0, true), layout)!;
    expect(liveSourceRect(base, size, crop)).not.toBeNull();
    expect(base.width / base.height).toBeCloseTo(
      (base.sourceWidth! * 1920) / (base.sourceHeight! * 1080),
      9
    );
    const clip = editRectangleKeys(
      { ...base, visualAnchor: [{ start: 0, end: 4, offset: 0, rate: 1 }] },
      [{ property: 'sourceY', value: base.sourceY!, at: 0, transition: 'linear' }]
    );
    const clock = resolveReviewAnnotationTextTime(clip, 1 / rate, [
      { sourceStart: 0, sourceEnd: 4, resultStart: 0, resultEnd: 4 / rate, rate, kind: 'speed' },
    ])!;
    const moved = applyLiveArea(
      clip,
      clock.elapsed,
      { ...liveSample(base), y: 1 },
      true,
      layout,
      true
    );
    expect(moved.keys?.sourceY?.[0]).toEqual(clip.keys?.sourceY?.[0]);
    expect(moved.keys?.sourceY?.[1]?.at).toBe(1);
    expect(moved.keys?.sourceY?.[1]?.value).toBeCloseTo(
      layout.limits.bottom - base.sourceHeight!,
      9
    );
    expect(moved.height).toBe(base.height);
  }
);
it('resizes around the centre, allows free sizing and resets without moving the source', () => {
  const base = startLiveArea(createReviewRectangle(0, 4, 0, true), layout)!;
  const smaller = { ...liveSample(base), height: base.sourceHeight! * 0.5 };
  const locked = applyLiveArea(base, 0, smaller, true, layout, true);
  const free = applyLiveArea(base, 0, smaller, true, layout, false);
  expect(locked.height).toBeCloseTo(base.height / 2, 9);
  expect(locked.y + locked.height / 2).toBeCloseTo(base.y + base.height / 2, 9);
  expect(free.height).toBe(base.height);
  const reset = fitLiveBox(free, (layout.aspect * smaller.width) / smaller.height);
  expect(applyLiveArea(free, 0, reset, false, layout, true)).toEqual(locked);
});
it('refuses an empty sampling footprint and invalid mixed static and keyed bounds as one edit', () => {
  const clip = createReviewRectangle(0, 4, 0, true);
  expect(startLiveArea(clip, { ...layout, limits: { ...layout.limits, right: 0 } })).toBeNull();
  const keyed = editRectangleKeys(clip, [{ property: 'sourceX', value: 0, at: 0 }]);
  expect(
    applyLiveArea(keyed, 0, { ...liveSample(clip), x: 0, width: 1 }, true, liveLayout({}), true)
  ).toBe(keyed);
});

it('preserves a stretched destination and its keys when the source reaches the bottom edge', () => {
  const base = { ...createReviewRectangle(0, 4, 0, true), sourceHeight: 0.2, height: 0.4 };
  const keyed = editRectangleKeys(base, [{ property: 'height', at: 0, value: 0.4 }]);
  const moved = applyLiveArea(
    keyed,
    1,
    { ...liveSample(base), y: 0.8 },
    true,
    liveLayout({}),
    true
  );
  expect(moved).toEqual({ ...keyed, sourceY: 0.8 });
});
