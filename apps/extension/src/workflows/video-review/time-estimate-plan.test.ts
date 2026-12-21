import { expect, it } from 'vitest';
import { createReviewRenderTimeTracking, planReviewExportTime } from './time-estimate-plan';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';

it('uses fragment-local transition timing and global blur-region timing', () => {
  const region: QuickEditZoomRegion = {
    id: 'blur',
    start: 12,
    end: 14,
    transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none', duration: 0 },
    exit: { type: 'none', duration: 0 },
    spotlight: {
      area: { x: 0, y: 0, width: 1, height: 1 },
      effect: 'blur',
      strength: 1,
      blur: 12,
      roundness: 0,
      reveal: 'fade',
      exitReveal: 'fade',
    },
  };
  const plan = planReviewExportTime({
    duration: 10,
    fragmentOffset: 10,
    zoomRegions: [region],
    webcam: false,
    transitions: [
      {
        id: 'cut',
        type: 'dissolve',
        seam: 7,
        before: 0.2,
        after: 0.2,
        left: { start: 0, end: 7 },
        right: { start: 9, end: 12 },
      },
    ],
  });
  expect(plan.find((part) => part.start === 2)?.cost).toBeGreaterThan(1);
  expect(plan.find((part) => part.start === 6.8)?.cost).toBeGreaterThan(1);
  expect(plan[0]?.cost).toBe(1);
});

it('does not charge hidden regions and recognizes the second decoder for webcam', () => {
  const plan = planReviewExportTime({
    duration: 10,
    fragmentOffset: 0,
    zoomRegions: [],
    transitions: [],
    webcam: true,
  });
  expect(plan[0]?.cost).toBeGreaterThan(1);
});

it('charges motion blur passes at enabled outgoing key boundaries in a trimmed export', () => {
  const region: QuickEditZoomRegion = {
    id: 'keyed',
    start: 12,
    end: 16,
    transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none', duration: 0 },
    exit: { type: 'none', duration: 0 },
    keys: [
      {
        id: 'start',
        at: 0,
        family: 'zoom',
        transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'key',
        at: 0.75,
        family: 'zoom',
        transition: 'linear',
        motionBlur: { enabled: true, strength: 0.8 },
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'end',
        at: 1,
        family: 'zoom',
        transform: { scale: 3, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  const plan = planReviewExportTime({
    duration: 7,
    fragmentOffset: 11,
    zoomRegions: [region],
    transitions: [],
    webcam: false,
  });
  expect(plan).toEqual([
    { start: 0, end: 1, cost: 1 },
    { start: 1, end: 4, cost: 1 },
    { start: 4, end: 5, cost: 3 },
    { start: 5, end: 7, cost: 1 },
  ]);
});

it('does not construct tracking without a consumer and preserves one update budget across windows', () => {
  const plan = { duration: 10, fragmentOffset: 0, zoomRegions: [], transitions: [], webcam: false };
  expect(createReviewRenderTimeTracking(plan, undefined)).toBeUndefined();
  let clock = 0;
  const estimates: Array<number | null> = [];
  const progress: number[] = [];
  const tracking = createReviewRenderTimeTracking(
    plan,
    (estimate) => estimates.push(estimate?.remainingMs ?? null),
    (fraction) => progress.push(fraction),
    () => clock
  )!;
  for (let i = 1; i <= 8; i++) {
    tracking.startAudio();
    tracking.finishAudio({ resultStart: (i - 1) / 4, resultEnd: i / 4 });
    clock += 300;
    tracking.renderProgress(i / 40);
  }
  expect(progress).toHaveLength(8);
  expect(estimates).toHaveLength(4);
  expect(estimates.some((estimate) => estimate !== null && estimate > 0)).toBe(true);
});

it('charges additional camera passes only in the separately enabled phase including linked gaps', () => {
  const region: QuickEditZoomRegion = {
    id: 'a',
    start: 0,
    end: 3,
    linkTo: 'b',
    transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'linear', duration: 1 },
    exit: { type: 'linear', duration: 1 },
    motionBlur: { link: { enabled: true, strength: 0.5 } },
  };
  const second = {
    ...region,
    id: 'b',
    start: 6,
    end: 9,
    transform: { ...region.transform, scale: 1.15 },
  };
  delete second.linkTo;
  const plan = planReviewExportTime({
    duration: 9,
    fragmentOffset: 0,
    zoomRegions: [region, second],
    transitions: [],
    webcam: false,
  });
  expect(plan.find((part) => part.start === 3)?.cost).toBeGreaterThan(2);
  expect(plan.find((part) => part.start === 1)?.cost).toBe(1);
});

it('assigns higher work to a late optical lens and a 3D phase than an ordinary frame', () => {
  const geometry = createQuickEditZoomRegion({ id: 'spatial', at: 5, duration: 5 });
  const lens = createQuickEditZoomRegion({ id: 'lens', at: 5, duration: 5 });
  const work = planReviewExportTime({
    duration: 10,
    fragmentOffset: 0,
    transitions: [],
    webcam: false,
    zoomRegions: [
      { ...geometry, effect: '3d' },
      {
        ...lens,
        spotlight: {
          area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
          effect: 'magnify',
          lensOptics: 'optical',
          magnification: 2,
          strength: 1,
          blur: 0,
          roundness: 100,
          reveal: 'fade',
          exitReveal: 'fade',
        },
      },
    ],
  });
  expect(work.find((part) => part.start <= 1 && part.end > 1)?.cost).toBe(1);
  expect(work.find((part) => part.start <= 7 && part.end > 7)?.cost).toBeGreaterThan(3);
});
