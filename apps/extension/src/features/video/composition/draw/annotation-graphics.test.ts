import { drawStyledLayer, figureBounds, paintCombination, type Matte } from './layer-mask';
import { expect, it, vi } from 'vitest';
import { removeReviewGraphics, reorderGraphicLayers } from '../../review/annotation-effects/types';
import { createReviewRectangle } from '../../review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../review/annotation-effects/text-animation';
import { buildReviewTimeMap } from '../../review/timeline';
import { drawReviewGraphic, reviewGraphicsAt } from './annotation-graphics';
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
      ...(kind === 'arrow' ? { headSize: 6 } : {}),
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
    if (kind === 'arrow') {
      expect(context.moveTo).toHaveBeenLastCalledWith(160, 0);
      expect(context.lineTo).toHaveBeenCalledWith(154, 3);
      expect(context.lineTo).toHaveBeenCalledWith(154, -3);
    }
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

it('samples the video even when an opaque rectangle covers the entire source', () => {
  const lift = createReviewRectangle(0, 4, 0, true);
  const cover = { ...createReviewRectangle(0, 4, 1), x: 0, y: 0, width: 1, height: 1, opacity: 1 };
  const lane = { enabled: true, instances: [], shapeClips: [lift, cover] };
  const graphics = reviewGraphicsAt(lane, 1);
  expect(graphics).toContainEqual(
    expect.objectContaining({
      id: lift.id,
      frame: expect.objectContaining({ sourceX: lift.sourceX }),
    })
  );
  expect(graphics).toContainEqual(expect.objectContaining({ id: cover.id }));
});

it('samples a moving source only once and keeps the lower shape editable', () => {
  const oval = {
    ...createReviewRectangle(0, 4, 1),
    kind: 'ellipse' as const,
    keys: {
      x: [
        { at: 0, id: 'left', value: 0, transition: 'linear' as const },
        { at: 2, id: 'right', value: 0.6, transition: 'linear' as const },
      ],
    },
  };
  const target = {
    ...createReviewRectangle(0, 4, 0),
    layerStyle: { combine: { sourceId: oval.id, operation: 'subtract' as const } },
  };
  const lane = { enabled: true, instances: [], shapeClips: [target, oval] };
  const stack = reviewAnnotationLayers([], reviewGraphicsAt(lane, 1), 1);
  expect(stack).toHaveLength(1);
  expect(stack[0]?.matte?.frame.x).toBeCloseTo(0.3);
  expect(lane.shapeClips[1]).toBe(oval);
});

it('detaches a deleted matte without resetting the target blend', () => {
  const matte = createReviewRectangle(0, 4, 1);
  const target = {
    ...createReviewRectangle(0, 4, 0),
    layerStyle: {
      blend: 'screen' as const,
      mask: { sourceId: matte.id, feather: 0, inverted: true },
    },
  };
  const lane = { enabled: true, instances: [], shapeClips: [target, matte] };
  const result = removeReviewGraphics(lane, new Set([matte.id]));
  expect(result.shapeClips?.[0]?.layerStyle).toEqual({ blend: 'screen' });
  expect(target.layerStyle.mask.sourceId).toBe(matte.id);
});

it('isolates feathered masks, handles missing frames and releases surfaces on errors', () => {
  const size = { width: 100, height: 100 };
  const frame = createReviewRectangle(0, 2, 0);
  const matte: Matte = { kind: 'ellipse', id: frame.id, frame, attachment: 'viewport', order: 0 };
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    roundRect: vi.fn(),
    fillRect: vi.fn(),
  };
  const release = vi.fn();
  const resources = { canvas: () => ({ context, canvas: {}, release }) } as unknown as Parameters<
    typeof drawStyledLayer
  >[1];
  const draw = vi.fn();
  for (const inverted of [false, true]) {
    const mask = { sourceId: frame.id, inverted, feather: 6 };
    draw.mockClear();
    drawStyledLayer(ctx, resources, { mask }, undefined, size, size, draw);
    expect(draw).toHaveBeenCalledTimes(inverted ? 1 : 0);
    drawStyledLayer(ctx, resources, { mask }, matte, size, size, draw);
    expect(draw).toHaveBeenLastCalledWith(context);
    expect(context).toMatchObject({
      filter: 'blur(6px)',
      globalCompositeOperation: inverted ? 'destination-out' : 'destination-in',
    });
  }
  expect(ctx.drawImage).toHaveBeenCalledTimes(2);
  expect(() =>
    drawStyledLayer(
      ctx,
      resources,
      { mask: { sourceId: frame.id, inverted: false, feather: 0 } },
      matte,
      size,
      size,
      () => {
        throw new Error('paint');
      }
    )
  ).toThrow('paint');
  expect(release).toHaveBeenCalledTimes(3);
  expect(ctx.restore).toHaveBeenCalledTimes(5);
  drawStyledLayer(ctx, resources, { blend: 'screen' }, undefined, size, size, draw);
  expect(draw).toHaveBeenLastCalledWith(ctx);
  expect(ctx.globalCompositeOperation).toBe('screen');
  for (const operation of ['union', 'xor', 'intersect', 'subtract'] as const) {
    const style = { combine: { operation, sourceId: frame.id } };
    const base: Matte = {
      ...matte,
      kind: 'rectangle',
      id: 'target',
      frame: { ...frame, x: 0, width: 0.1 },
      layerStyle: style,
    };
    const far = { ...matte, frame: { ...frame, x: 0.8, width: 0.1 } };
    const bounds = figureBounds(base, far, size);
    expect(bounds.width > 80).toBe(operation === 'union' || operation === 'xor');
    context.fillRect.mockClear();
    paintCombination(context as unknown as CanvasRenderingContext2D, base, undefined, size, size);
    expect(context.fillRect).toHaveBeenCalledTimes(operation === 'intersect' ? 0 : 1);
    draw.mockClear();
    drawStyledLayer(ctx, resources, style, far, size, size, draw, base);
    expect(draw).not.toHaveBeenCalled();
    expect(context.fillRect).toHaveBeenLastCalledWith(0, 0, 100, 100);
  }
});

it('keeps a converted connector visible when a video track references its old outline', () => {
  const shape = {
    ...createReviewRectangle(0, 3, 0),
    graphicTrack: null,
    kind: 'arrow' as const,
    strokeWidth: 4,
  };
  const clips = reviewGraphicsAt(
    { enabled: true, instances: [], shapeClips: [shape], trackMattes: new Set([shape.id]) },
    1
  );
  expect(reviewAnnotationLayers([], clips, 1)).toHaveLength(1);
});
