import { expect, it, vi } from 'vitest';
import { reorderGraphicLayers } from '../../review/annotation-effects/types';
import { createReviewRectangle } from '../../review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../review/annotation-effects/text-animation';
import { buildReviewTimeMap } from '../../review/timeline';
import { drawReviewGraphic, reviewGraphicsAt, reviewRegionBlocked } from './annotation-graphics';
import { reviewAnnotationLayers } from './annotation-text';

it('mixes native graphics and packages in plane order without drawing a shape twice', () => {
  const shape = createReviewRectangle(1, 2, 2);
  const textClips = [createReviewAnnotationTextClip('title', 'Caption', 0, 3, 3)];
  const lane = { enabled: true, instances: [], textClips };
  expect(reviewGraphicsAt(lane, 1)).toBe(textClips);
  const mixed = { ...lane, shapeClips: [shape] };
  const frame = { instance: { order: 1 } };
  const graphics = reviewGraphicsAt(mixed, 1);
  expect(reviewAnnotationLayers([frame], graphics, 1).map((l) => l.kind)).toEqual([
    'package',
    'rectangle',
    'text',
  ]);
  expect(reviewAnnotationLayers([], graphics, 1, 'content')).toEqual([]);
  expect(reviewGraphicsAt(mixed, 2)).toEqual(textClips);
  expect(reviewGraphicsAt({ ...mixed, enabled: false }, 1)).toEqual([]);
  expect(reviewGraphicsAt({ ...lane, shapeClips: [{ ...shape, enabled: false }] }, 1)).toBe(
    textClips
  );
});

it('indexes holds and source spans with canonical half-open boundaries on reverse seeks', () => {
  const shape = createReviewRectangle(0, 4, 0);
  shape.visualAnchor = [
    { start: 0, end: 2, offset: 0, rate: 1 },
    { start: 0, end: 1, offset: 2, rate: 1, freezeId: 'f', sourceTime: 2 },
    { start: 2, end: 3, offset: 3, rate: 1 },
  ];
  shape.keys = {
    x: [
      { at: 0, value: 0, transition: 'linear', id: 'a' },
      { at: 4, value: 1, transition: 'hold', id: 'b' },
    ],
  };
  const lane = { enabled: true, instances: [], shapeClips: [shape] };
  const map = buildReviewTimeMap(4, [
    {
      kind: 'speed',
      start: 0,
      end: 2,
      requestedStart: 0,
      requestedEnd: 2,
      rate: 2,
      audio: 'speed',
      id: 's',
    },
    {
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      frameTime: 1.9,
      frameDuration: 0.1,
      duration: 1,
      id: 'f',
    },
  ]);
  expect(reviewGraphicsAt(lane, 3, map)).toEqual([]);
  for (const [time, x] of [
    [2.5, 0.875],
    [2, 0.75],
    [1.5, 0.625],
    [1, 0.5],
    [0.5, 0.25],
    [0, 0],
  ] as const)
    expect(reviewGraphicsAt(lane, time, map)).toMatchObject([{ frame: { x } }]);
  expect(reviewGraphicsAt(lane, 2)).toMatchObject([{ frame: { x: 0.5 } }]);
});

it.each(['ellipse', 'line', 'arrow'] as const)(
  'draws %s once on the rotated screen plane',
  (kind) => {
    const shape = {
      ...createReviewRectangle(1, 2, 1),
      kind,
      rotation: 90,
      keys: {
        opacity: [
          { at: 0, id: 'start', value: 0, transition: 'linear' as const },
          { at: 1, id: 'end', value: 1, transition: 'linear' as const },
        ],
      },
      ...(kind === 'ellipse' ? {} : { strokeWidth: 5 }),
    };
    const graphics = reviewGraphicsAt({ enabled: true, instances: [], shapeClips: [shape] }, 1.5);
    const context = {
      globalAlpha: 1,
      arc: vi.fn(),
      ellipse: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
    };
    const plane = { width: 640, height: 360 };
    expect(graphics).toHaveLength(1);
    drawReviewGraphic(
      context as unknown as CanvasRenderingContext2D,
      graphics[0]!,
      1,
      plane,
      plane
    );
    expect(context.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(context.ellipse).toHaveBeenCalledTimes(kind === 'ellipse' ? 1 : 0);
    expect(context.globalAlpha).toBeCloseTo(0.5);
    expect(context.stroke).toHaveBeenCalledTimes(kind === 'line' ? 1 : 0);
    expect(context.fill).toHaveBeenCalledTimes(kind === 'line' ? 0 : 1);
    if (kind === 'arrow') expect(context.moveTo).toHaveBeenLastCalledWith(160, 0);
  }
);

it('uses the output origin, opacity and angle, restoring canvas state on failure', () => {
  const shape = { ...createReviewRectangle(0, 1, 1), rotation: 90, opacity: 0.4 };
  const [graphic] = reviewGraphicsAt({ enabled: true, instances: [], shapeClips: [shape] }, 0);
  const methods = {
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    globalAlpha: 0.5,
  };
  const paint = () =>
    drawReviewGraphic(
      methods as unknown as CanvasRenderingContext2D,
      graphic!,
      0,
      { width: 640, height: 360 },
      { x: -32, y: -16, width: 320, height: 180 }
    );
  paint();
  expect(methods.translate.mock.calls).toEqual([
    [-32, -16],
    [320, 180],
  ]);
  expect(methods.scale).toHaveBeenCalledWith(0.5, 0.5);
  expect(methods.rotate).toHaveBeenCalledWith(Math.PI / 2);
  expect(methods.globalAlpha).toBe(0.2);
  methods.fill.mockImplementationOnce(() => {
    throw Error('draw-failed');
  });
  expect(paint).toThrow('draw-failed');
  expect(methods.restore).toHaveBeenCalledTimes(2);
});

it('blocks live sampling under visible screen graphics and releases at their cut', () => {
  const live = createReviewRectangle(0, 4, 0, true);
  const arrow = { ...createReviewRectangle(1, 2, 1), kind: 'arrow' as const, strokeWidth: 4 };
  const title = createReviewAnnotationTextClip('title', 'Caption', 2, 3, 3);
  const lane = { enabled: true, instances: [], shapeClips: [live, arrow], textClips: [title] };
  const blocked = (at: number) => reviewRegionBlocked(reviewGraphicsAt(lane, at), [], at, lane);
  expect([0, 1, 2, 3, 4].map(blocked)).toEqual([false, true, true, false, false]);
  expect(reviewRegionBlocked(reviewGraphicsAt({ ...lane, shapeClips: [arrow] }, 1), [], 1)).toBe(
    false
  );
});

it('changes draw order across graphic types without disturbing unrelated slots or timing', () => {
  const shape = createReviewRectangle(1, 3, 10);
  const other = createReviewRectangle(5, 6, 12);
  const text = createReviewAnnotationTextClip('title', 'Caption', 0, 3, 20);
  const lane = { enabled: true, instances: [], textClips: [text], shapeClips: [shape, other] };
  const before = [text.id, shape.id];
  const after = [shape.id, text.id];
  const moved = reorderGraphicLayers(lane, before, after);
  expect(moved.shapeClips).toEqual([other, { ...shape, order: 20 }]);
  expect(moved.textClips).toEqual([{ ...text, order: 10 }]);
  expect(
    reviewAnnotationLayers([], reviewGraphicsAt(moved, 2), 2).map((layer) => layer.kind)
  ).toEqual(['text', 'rectangle']);
  expect(reorderGraphicLayers(moved, before, after)).toBe(moved);
  expect(reorderGraphicLayers(moved, after, [shape.id, shape.id])).toBe(moved);
});
