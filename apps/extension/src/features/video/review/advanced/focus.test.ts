import {
  resolveSceneSpotlightTarget,
  sceneSpotlightOpeningPath,
} from '../../composition/scene-spotlight';
import {
  type QuickEditSpotlight,
  createQuickEditSpotlight,
  parseQuickEditSpotlight,
  resizeQuickEditAspectLockedArea,
} from '../../project/scene/focus-appearance';

import { expect, it } from 'vitest';
import { evaluateQuickEditSpotlightAtTime } from './focus';
import {
  createQuickEditZoomRegion,
  resolveQuickEditZoomLink,
  updateQuickEditZoomRegion,
} from './zoom';
import { evaluateQuickEditCameraAtTime } from './scene';

it('validates spotlight bounds and settings and preserves its payload', () => {
  const spotlight = createQuickEditSpotlight();
  expect(parseQuickEditSpotlight(spotlight)).toEqual(spotlight);
  for (const bad of [
    { ...spotlight, blur: Infinity },
    { ...spotlight, effect: 'unknown' },
    { ...spotlight, strength: -1 },
    { ...spotlight, area: { ...spotlight.area, x: 0.9 } },
  ])
    expect(parseQuickEditSpotlight(bad)).toBeNull();
});

it('moves a following lens on the source clock and keeps a docked lens fixed', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 2 }),
    spotlight: {
      ...createQuickEditSpotlight(),
      effect: 'magnify' as const,
      area: { x: 0.1, y: 0.2, width: 0.2, height: 0.2 },
    },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    followCursor: true,
    cursorFocus: {
      timeMap: [
        {
          kind: 'speed' as const,
          sourceStart: 0,
          sourceEnd: 4,
          resultStart: 0,
          resultEnd: 2,
          rate: 2,
        },
      ],
      path: {
        version: 1 as const,
        mode: 'follow' as const,
        gapPolicy: 'hold' as const,
        smoothing: 0,
        sensitivity: 0.5,
        segments: [
          {
            id: 'path',
            binding: { kind: 'project' as const },
            start: 0,
            end: 4,
            keys: [
              {
                id: 'a',
                time: 0,
                x: 0.2,
                y: 0.3,
                anchor: 'manual' as const,
                interpolation: 'linear' as const,
              },
              {
                id: 'b',
                time: 4,
                x: 0.8,
                y: 0.7,
                anchor: 'manual' as const,
                interpolation: 'linear' as const,
              },
            ],
          },
        ],
      },
    },
  };
  const sample = (following: boolean) =>
    evaluateQuickEditSpotlightAtTime({
      regions: [{ ...region, followCursor: following }],
      time: 1,
      output: { width: 100, height: 100 },
      video: { x: 0, y: 0, width: 100, height: 100 },
      scale: 1,
    })!;
  expect(sample(true).opening).toEqual({ x: 40, y: 40, width: 20, height: 20 });
  expect(sample(false).opening).toEqual({ x: 10, y: 20, width: 20, height: 20 });
  expect(sample(true).lens).toEqual({ scale: 2, optics: 'flat' });
});
it('contracts monotonically over the full scene without moving the camera', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 's', at: 0, duration: 60 }),
    spotlight: { ...createQuickEditSpotlight(), reveal: 'contract' as const },
    enter: { type: 'linear' as const, duration: 30 },
    exit: { type: 'linear' as const, duration: 30 },
  };
  const sample = (time: number) =>
    evaluateQuickEditSpotlightAtTime({
      regions: [region],
      time,
      output: { width: 1000, height: 800 },
      video: { x: 100, y: 100, width: 800, height: 600 },
      scale: 1,
    });
  expect(sample(0)!.opening.x).toBeLessThan(0);
  expect(sample(0)!.opening.y).toBeLessThan(0);
  let width = sample(0)!.opening.width;
  for (let i = 0; i <= 1800; i++) {
    const frame = sample(i / 60)!;
    expect(frame.opening.width).toBeLessThanOrEqual(width);
    width = frame.opening.width;
  }
  expect(sample(30)?.opening).toEqual({ x: 300, y: 250, width: 400, height: 300 });
  expect(sample(45)?.dim).toBeCloseTo(0.325);
  expect(sample(60)).toBeNull();
  expect(evaluateQuickEditCameraAtTime([region], 30).scale).toBe(1);
});
it('rejects cross-type links and removes both incompatible edges on a type change', () => {
  const a = { ...createQuickEditZoomRegion({ id: 'a', at: 0 }), linkTo: 'b' };
  const b = { ...createQuickEditZoomRegion({ id: 'b', at: 3 }), linkTo: 'c' };
  const c = createQuickEditZoomRegion({ id: 'c', at: 6 });
  const changed = updateQuickEditZoomRegion([a, b, c], 'b', {
    spotlight: createQuickEditSpotlight(),
  });
  expect(changed[0]?.linkTo).toBeUndefined();
  expect(changed[1]?.linkTo).toBeUndefined();
  expect(
    resolveQuickEditZoomLink([a, { ...b, spotlight: createQuickEditSpotlight() }], 'a')
  ).toBeNull();
});

it('moves linked openings and blends dim into blur without a camera jump', () => {
  const a = {
    ...createQuickEditZoomRegion({ id: 'a', at: 0 }),
    linkTo: 'b',
    spotlight: createQuickEditSpotlight(),
  };
  const b = {
    ...createQuickEditZoomRegion({ id: 'b', at: 4 }),
    spotlight: {
      ...createQuickEditSpotlight(),
      effect: 'blur' as const,
      area: { x: 0.5, y: 0.5, width: 0.25, height: 0.25 },
    },
  };
  const frame = evaluateQuickEditSpotlightAtTime({
    regions: [a, b],
    time: 3,
    output: { width: 100, height: 100 },
    video: { x: 0, y: 0, width: 100, height: 100 },
    scale: 0.5,
  })!;
  expect(frame.opening).toEqual({ x: 37.5, y: 37.5, width: 37.5, height: 37.5 });
  expect(frame.dim).toBeCloseTo(0.325);
  expect(frame.blur).toBe(3);
  expect(evaluateQuickEditCameraAtTime([a, b], 3).scale).toBe(1);
});

it('animates entry and exit openings independently with the shared phase clock', () => {
  const spotlight: QuickEditSpotlight = {
    ...createQuickEditSpotlight(),
    reveal: 'contract',
    exitReveal: 'fade',
  };
  const region = {
    ...createQuickEditZoomRegion({ id: 'asymmetric', at: 0, duration: 10 }),
    enter: { type: 'linear' as const, duration: 2 },
    exit: { type: 'linear' as const, duration: 2 },
    spotlight,
  };
  const sample = (time: number) =>
    evaluateQuickEditSpotlightAtTime({
      regions: [region],
      time,
      output: { width: 1000, height: 800 },
      video: { x: 100, y: 100, width: 800, height: 600 },
      scale: 1,
    })!;
  const expandedWidth = sample(1).opening.width;
  expect(expandedWidth).toBeGreaterThan(400);
  expect(sample(9).opening.width).toBe(400);
  region.spotlight.reveal = 'fade';
  region.spotlight.exitReveal = 'contract';
  expect(sample(1).opening.width).toBe(400);
  expect(sample(9).opening.width).toBe(expandedWidth);
});

it('defaults a saved single animation at ingress and rejects malformed exit animation', () => {
  const { exitReveal: _exit, ...saved } = createQuickEditSpotlight();
  expect(parseQuickEditSpotlight({ ...saved, reveal: 'contract' })).toMatchObject({
    reveal: 'contract',
    exitReveal: 'contract',
  });
  expect(parseQuickEditSpotlight({ ...saved, exitReveal: 'unknown' })).toBeNull();
  expect(parseQuickEditSpotlight({ ...saved, exitReveal: null })).toBeNull();
  const value = { ...createQuickEditSpotlight(), exitReveal: 'contract' as const };
  expect(parseQuickEditSpotlight(value)).toEqual(value);
});

it.each([false, true])(
  'preserves mixed lens contour endpoints through Gallery links (reverse=%s)',
  (reverse) => {
    const legacy = { ...createQuickEditSpotlight(), effect: 'magnify' as const, roundness: 0.5 };
    const circle = { ...legacy, lensShape: 'circle' as const };
    const a = {
      ...createQuickEditZoomRegion({ id: 'a', at: 0, duration: 2 }),
      linkTo: 'b',
      spotlight: reverse ? circle : legacy,
    };
    const b = {
      ...createQuickEditZoomRegion({ id: 'b', at: 4, duration: 2 }),
      spotlight: reverse ? legacy : circle,
    };
    const video = { x: 0, y: 0, width: 400, height: 400 };
    const sample = (time: number) =>
      evaluateQuickEditSpotlightAtTime({ regions: [a, b], time, video, output: video, scale: 1 })!;
    expect(sceneSpotlightOpeningPath(sample(2))).toBe(
      sceneSpotlightOpeningPath(resolveSceneSpotlightTarget(a.spotlight, video, 1))
    );
    expect(sceneSpotlightOpeningPath(sample(3))).toContain('C');
    expect(sceneSpotlightOpeningPath(sample(4))).toBe(
      sceneSpotlightOpeningPath(resolveSceneSpotlightTarget(b.spotlight, video, 1))
    );
  }
);

it.each([
  { ratio: 0.5, minimum: 0.01, width: 0.01, height: 0.02 },
  { ratio: 0.5, minimum: 0.005, width: 0.005, height: 0.01 },
  { ratio: 2, minimum: 0.02, width: 0.02, height: 0.01 },
  { ratio: 2, minimum: 0.01, width: 0.01, height: 0.005 },
])(
  'retains the caller minimum and opposite corner for aspect $ratio, minimum $minimum',
  ({ ratio, minimum, width, height }) => {
    const area = { x: 0.25, y: 0.25, width: 0.2, height: 0.2 / ratio };
    const southeast = resizeQuickEditAspectLockedArea(area, 'se', -10, -10, ratio, minimum);
    expect(southeast).toEqual({ x: area.x, y: area.y, width, height });
    const northwest = resizeQuickEditAspectLockedArea(area, 'nw', 10, 10, ratio, minimum);
    expect(northwest.width).toBe(width);
    expect(northwest.height).toBe(height);
    expect(northwest.x + northwest.width).toBeCloseTo(area.x + area.width, 12);
    expect(northwest.y + northwest.height).toBeCloseTo(area.y + area.height, 12);
  }
);

it('contract phases read canvas dimension accessors for every focus effect', () => {
  const output: { width: number; height: number } = Object.create({
    get width() {
      return 960;
    },
    get height() {
      return 540;
    },
  });
  expect(Object.keys(output)).toEqual([]);
  for (const effect of ['dim', 'blur', 'magnify'] as const) {
    const region = {
      ...createQuickEditZoomRegion({ id: effect, at: 0, duration: 12 }),
      enter: { type: 'linear' as const, duration: 2 },
      exit: { type: 'linear' as const, duration: 2 },
      spotlight: {
        ...createQuickEditSpotlight(),
        effect,
        reveal: 'contract' as const,
        exitReveal: 'contract' as const,
      },
    };
    for (const time of [0.6, 10.6]) {
      const args = {
        regions: [region],
        time,
        video: { x: 0, y: 0, width: 960, height: 540 },
        scale: 1,
      };
      const frame = evaluateQuickEditSpotlightAtTime({ ...args, output });
      const expected = evaluateQuickEditSpotlightAtTime({
        ...args,
        output: { width: 960, height: 540 },
      });
      expect(frame).toEqual(expected);
      expect(Object.values(frame!.opening).every(Number.isFinite)).toBe(true);
    }
  }
});

it('evaluates spotlight/lens keys, u=1->u=0 links, and manual coordinates under follow', () => {
  const video = { x: 0, y: 0, width: 100, height: 100 };
  const spotlightA = {
    ...createQuickEditZoomRegion({ id: 'sa', at: 0, duration: 4 }),
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    linkTo: 'sb',
    linkEasing: 'linear' as const,
    spotlight: createQuickEditSpotlight(),
    keys: [
      {
        id: 's0',
        at: 0,
        family: 'spotlight' as const,
        transition: 'linear' as const,
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          effect: 'dim' as const,
          strength: 0.8,
          blur: 0,
          roundness: 0.1,
        },
      },
      {
        id: 's1',
        at: 1,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.5, y: 0.5, width: 0.4, height: 0.4 },
          effect: 'blur' as const,
          strength: 0,
          blur: 20,
          roundness: 0.2,
        },
      },
    ],
  };
  const spotlightB = {
    ...createQuickEditZoomRegion({ id: 'sb', at: 6, duration: 4 }),
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    spotlight: createQuickEditSpotlight(),
    keys: [
      {
        id: 'sb0',
        at: 0,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          effect: 'dim' as const,
          strength: 0.4,
          blur: 0,
          roundness: 0.1,
        },
      },
    ],
  };

  // Midpoint inside spotlightA cross-blends dim and blur.
  const mid = evaluateQuickEditSpotlightAtTime({
    regions: [spotlightA, spotlightB],
    time: 2,
    output: video,
    video,
    scale: 1,
  })!;
  expect(mid.opening).toEqual({ x: 30, y: 30, width: 30, height: 30 });
  expect(mid.dim).toBeCloseTo(0.4, 8);
  expect(mid.blur).toBeCloseTo(10, 8);

  // Link gap [4, 6) blends from spotlightA(u=1) blur=20 to spotlightB(u=0) dim=0.4.
  const linkedMid = evaluateQuickEditSpotlightAtTime({
    regions: [spotlightA, spotlightB],
    time: 5,
    output: video,
    video,
    scale: 1,
  })!;
  expect(linkedMid.dim).toBeCloseTo(0.2, 8);
  expect(linkedMid.blur).toBeCloseTo(10, 8);

  // Lens keyframes keep saved manual area when followCursor is toggled on and off.
  const lens = {
    ...createQuickEditZoomRegion({ id: 'lens-k', at: 0, duration: 4 }),
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const },
    followCursor: true,
    keys: [
      {
        id: 'l0',
        at: 0,
        family: 'lens' as const,
        transition: 'linear' as const,
        spotlight: {
          area: { x: 0.1, y: 0.2, width: 0.2, height: 0.2 },
          magnification: 2,
          lensOptics: 'flat' as const,
          lensShape: 'rounded' as const,
          lensEdgeWidth: 6,
          roundness: 0.1,
        },
      },
      {
        id: 'l1',
        at: 1,
        family: 'lens' as const,
        spotlight: {
          area: { x: 0.5, y: 0.4, width: 0.4, height: 0.4 },
          magnification: 4,
          lensOptics: 'optical' as const,
          lensShape: 'rounded' as const,
          lensEdgeWidth: 14,
          roundness: 0.2,
        },
      },
    ],
    cursorFocus: {
      path: {
        version: 1 as const,
        mode: 'follow' as const,
        gapPolicy: 'hold' as const,
        smoothing: 0,
        sensitivity: 0.5,
        segments: [
          {
            id: 'seg',
            binding: { kind: 'project' as const },
            start: 0,
            end: 4,
            keys: [
              {
                id: 'c0',
                time: 0,
                x: 0.8,
                y: 0.8,
                anchor: 'manual' as const,
                interpolation: 'linear' as const,
              },
              {
                id: 'c1',
                time: 4,
                x: 0.8,
                y: 0.8,
                anchor: 'manual' as const,
                interpolation: 'linear' as const,
              },
            ],
          },
        ],
      },
    },
  };
  const followed = evaluateQuickEditSpotlightAtTime({
    regions: [lens],
    time: 2,
    output: video,
    video,
    scale: 1,
  })!;
  // Interpolated size is 30x30, centered at cursor (80, 80) -> x=65, y=65; scale=3, edgeWidth=10.
  expect(followed.opening).toEqual({
    x: expect.closeTo(65, 8),
    y: expect.closeTo(65, 8),
    width: expect.closeTo(30, 8),
    height: expect.closeTo(30, 8),
  });
  expect(followed.lens?.scale).toBeCloseTo(3, 8);
  expect(followed.lens?.edgeWidth).toBeCloseTo(10, 8);

  // Turning followCursor off uses the preserved manual key coordinates without mutation.
  const manual = evaluateQuickEditSpotlightAtTime({
    regions: [{ ...lens, followCursor: false }],
    time: 2,
    output: video,
    video,
    scale: 1,
  })!;
  expect(manual.opening).toEqual({
    x: expect.closeTo(30, 8),
    y: expect.closeTo(30, 8),
    width: expect.closeTo(30, 8),
    height: expect.closeTo(30, 8),
  });
  expect(lens.keys[0]?.spotlight.area).toEqual({ x: 0.1, y: 0.2, width: 0.2, height: 0.2 });
});
