import { drawCompositionVisualLayer } from './visual';
import { createReviewAnnotationTextClip } from '../../review/annotation-effects/text-animation';
import {
  drawReviewGraphic,
  reviewRegionBlocked,
  reviewRegionMasked,
  reviewGraphicsAt,
} from './annotation-graphics';
import { createReviewRectangle } from '../../review/annotation-effects/shape';
import { it, expect, vi } from 'vitest';
import { drawLiveRegion, liveRegionLayers, regionRotation } from './live-region';
const frame = { sourceX: 0.25, sourceY: 0.5, sourceWidth: 0.5, sourceHeight: 0.25, shadow: 0 };
const box = { x: 100, y: 50, width: 400, height: 100 };
const size = { width: 1600, height: 800 };
const source = {} as VideoFrame;
const picture = { source };
const inverse = regionRotation(box, 0);
it('projects the same accepted frame into the same box on both paths without another raster', () => {
  const draw = vi.fn(),
    raster = vi.fn();
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  drawLiveRegion(context, { ...size, sample: { draw }, time: 4 }, frame, box, 8);
  expect(draw).toHaveBeenCalledWith(context, -100, -150, 800, 400);
  const layers = liveRegionLayers({ ...size, picture }, frame, box, 8, inverse, 0.5, raster);
  expect(layers).toMatchObject([
    {
      rect: { x: -100, y: -150, width: 800, height: 400 },
      clip: { rect: box, radius: 8 },
      opacity: 0.5,
    },
  ]);
  expect(layers[0]?.source).toBe(source);
  expect(raster).not.toHaveBeenCalled();
});
it('omits shadow and pixels when motion crosses the crop', () => {
  const draw = vi.fn(),
    raster = vi.fn(),
    crop = { x: 0.3, y: 0, width: 0.7, height: 1 };
  const active = { ...frame, shadow: 0.8 };
  drawLiveRegion(
    {} as CanvasRenderingContext2D,
    { ...size, crop, sample: { draw }, time: 5 },
    active,
    box,
    0
  );
  expect(liveRegionLayers({ ...size, crop, picture }, active, box, 0, inverse, 1, raster)).toEqual(
    []
  );
  expect(draw).not.toHaveBeenCalled();
  expect(raster).not.toHaveBeenCalled();
});
it('limits shadow artwork for a large presentation without resampling the video', () => {
  const raster = vi.fn(() => ({ source: {} as HTMLCanvasElement }));
  const layers = liveRegionLayers(
    { ...size, picture },
    { ...frame, shadow: 0.5 },
    { ...box, width: 7680 },
    0,
    inverse,
    1,
    raster
  );
  expect(raster).toHaveBeenCalledWith(
    expect.objectContaining({ width: 768 }),
    expect.any(Function)
  );
  expect(layers[1]?.source).toBe(source);
});

it('uses the owner on Native Canvas for a held sample and never borrows a different clip', () => {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const draw = vi.fn();
  const owner = { clipId: 'held', compositionTime: 2, clip: { startTime: 1 } };
  const shape = {
    kind: 'shape',
    ...box,
    opacity: 1,
    rotation: 0,
    clip: { rectangle: { live: frame }, style: { borderRadius: 8 } },
  };
  type Layer = Parameters<typeof drawCompositionVisualLayer>[1];
  const layer = { ...shape, sampleOwner: owner } as unknown as Layer;
  const sample = { draw, sourceWidth: size.width, sourceHeight: size.height };
  const media = new Map([['other', sample]]);
  drawCompositionVisualLayer(ctx, layer, 1, 1, {}, media);
  drawCompositionVisualLayer(ctx, shape as unknown as Layer, 1, 1, {}, media);
  expect(draw).not.toHaveBeenCalled();
  media.set('held', sample);
  drawCompositionVisualLayer(ctx, layer, 1, 1, {}, media);
  expect(draw).toHaveBeenCalledWith(ctx, -100, -150, 800, 400);
  class Video {
    videoWidth = 1600;
    videoHeight = 800;
  }
  vi.stubGlobal('HTMLVideoElement', Video);
  try {
    const video = new Video() as HTMLVideoElement;
    drawCompositionVisualLayer(ctx, layer, 1, 1, {}, new Map([['held', video]]));
    expect(ctx.drawImage).toHaveBeenCalledWith(video, -100, -150, 800, 400);
    drawCompositionVisualLayer(ctx, layer, 1, 1, {}, new Map([['held', {} as HTMLAudioElement]]));
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
it('cuts out the shadow interior, clips Gallery pixels and hides a protected sample', () => {
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    getTransform: () => ({ a: 1, b: 0 }),
  } as unknown as CanvasRenderingContext2D;
  const draw = vi.fn();
  const graphic = {
    kind: 'rectangle',
    attachment: 'viewport',
    frame: createReviewRectangle(0, 4, 0, true),
    id: 'copy',
    order: 0,
  } as const;
  const mask = { id: 'mask', spotlight: { effect: 'blur' }, start: 1, end: 2, linkTo: 'next' };
  const regions = [mask, { id: 'next', start: 3 }] as unknown as Parameters<
    typeof reviewRegionBlocked
  >[1];
  expect(reviewRegionBlocked([graphic], regions, 0)).toBe(false);
  expect(reviewRegionBlocked([graphic], regions, 1)).toBe(true);
  expect(reviewRegionBlocked([graphic], regions, 2.5)).toBe(true);
  expect(reviewRegionBlocked([graphic], regions, 3)).toBe(false);
  vi.stubGlobal(
    'Path2D',
    class {
      rect = vi.fn();
      roundRect = vi.fn();
    }
  );
  try {
    drawReviewGraphic(context, graphic, 1, size, size);
    expect(context.fill).not.toHaveBeenCalled();
    drawReviewGraphic(context, graphic, 3, size, size, undefined, {
      sample: { draw },
      time: 3,
      ...size,
    });
    expect(context.clip).toHaveBeenCalledWith(expect.anything(), 'evenodd');
    expect(context.fill).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
    liveRegionLayers({ ...size, picture }, graphic.frame, box, 8, inverse, 1, (_, paint) => {
      paint(context);
      return { source: {} as HTMLCanvasElement };
    });
    expect(context.fill).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('isolates the sample before fractional soft edges can reach pixels outside the crop', () => {
  const crop = { x: 0.25, y: 0, width: 0.6, height: 1 };
  const base = { width: 2000, height: 400, crop };
  const small = { x: 100.75, y: 20, width: 50, height: 100 };
  const area = { ...frame, sourceX: 0.251, sourceY: 0.25, sourceHeight: 0.5 };
  const [outer] = liveRegionLayers({ ...base, picture }, area, small, 0, inverse, 1, vi.fn());
  expect(outer?.rect).toEqual(small);
  expect(outer?.source).toMatchObject({ kind: 'group', output: { width: 50, height: 100 } });
  const group = outer!.source;
  if (!('kind' in group) || group.kind !== 'group') throw Error('missing crop');
  const inner = group.layers[0]!;
  expect(inner.source).toBe(source);
  expect(((0.5 - inner.rect.x) / inner.rect.width) * base.width).toBeGreaterThan(500);
  const draw = vi.fn(),
    release = vi.fn();
  const target = { reset: vi.fn() };
  const canvas = {};
  const resources = {
    canvas: vi.fn(() => ({ context: target, release, canvas })),
    bytes: vi.fn(),
  } as unknown as import('../canvas/render-resources').RenderResources;
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  drawLiveRegion(context, { ...base, sample: { draw }, resources, time: 2 }, area, small, 0);
  expect(draw).toHaveBeenCalledWith(target, -502, -100, 2000, 400);
  expect(context.drawImage).toHaveBeenCalledWith(canvas, 0, 0, 1000, 200, 100.75, 20, 50, 100);
  expect(release).toHaveBeenCalledTimes(1);
});

it('disposes the unpooled crop surface on failure without publishing the full source', () => {
  const scratch = { width: 1, height: 1, getContext: vi.fn(() => null) };
  const context = {
    canvas: { ownerDocument: { createElement: () => scratch } },
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const draw = vi.fn();
  const input = {
    ...size,
    sample: { draw },
    time: 0,
    crop: { x: 0.1, y: 0, width: 0.8, height: 1 },
  };
  expect(() => drawLiveRegion(context, input, frame, box, 0)).toThrow('live-region-canvas');
  expect(draw).not.toHaveBeenCalled();
  expect(context.drawImage).not.toHaveBeenCalled();
  expect(scratch).toMatchObject({ width: 0, height: 0 });
  expect(context.restore).toHaveBeenCalledOnce();
});

it('keeps masked pixels out of the picker even while a live copy fades to zero', () => {
  const area = createReviewRectangle(0, 6, 0, true);
  const lane = {
    enabled: true,
    instances: [
      {
        id: 'effect',
        snapshotId: 's',
        enabled: true,
        start: 3,
        end: 4,
        timeDomain: 'result' as const,
        attachment: 'content' as const,
        transform: { x: 0, y: 0, width: 0.5, height: 0.5, rotation: 0 },
        controls: {},
        order: 3,
      },
    ],
    textClips: [createReviewAnnotationTextClip('t', 'Cover', 1, 2, 1)],
    shapeClips: [area, createReviewRectangle(2, 3, 2)],
  };
  for (const opacity of [0, 1]) {
    const current = { ...lane, shapeClips: [{ ...area, opacity }, lane.shapeClips[1]!] };
    for (const time of [4, 3, 2, 1, 0]) {
      const graphics = reviewGraphicsAt(current, time);
      const masked = time >= 1 && time < 4;
      expect(reviewRegionMasked(graphics, [], time, current)).toBe(masked);
      expect(reviewRegionBlocked(graphics, [], time, current)).toBe(opacity > 0 && masked);
    }
  }
});

it('requires a separated linked title, a unique sample and a known mapping before showing a lift', () => {
  const shape = createReviewRectangle(0, 4, 0, true);
  Object.assign(shape, frame);
  const title = createReviewAnnotationTextClip('t', 'Row', 0, 4, 1);
  title.transform = { x: 0.25, y: 0.1, width: 0.45, height: 0.12, rotation: 0 };
  title.parent = { id: shape.id, pose: shape };
  const lane = { enabled: true, instances: [], textClips: [title], shapeClips: [shape] };
  const plane = { width: 1280, height: 720 };
  const flat = { plane, source: plane, video: { x: 0, y: 0, ...plane } };
  const graphics = reviewGraphicsAt(lane, 1, undefined, plane);
  expect(reviewRegionMasked(graphics, [], 1, lane)).toBe(true);
  expect(reviewRegionBlocked(graphics, [], 1, lane)).toBe(true);
  expect(reviewRegionBlocked(graphics, [], 1, lane, undefined, flat)).toBe(false);
  expect(
    reviewRegionBlocked(graphics, [], 1, lane, undefined, {
      ...flat,
      video: { ...flat.video, y: -300 },
    })
  ).toBe(true);
  const motion = [
    { id: 'a', start: 0, end: 0.25, linkTo: 'b' },
    { id: 'b', start: 0.5, end: 1 },
  ] as unknown as Parameters<typeof reviewRegionBlocked>[1];
  for (const time of [0, 0.25, 0.49, 0.5, 0.99])
    expect(reviewRegionBlocked(graphics, motion, time, lane, undefined, flat)).toBe(true);
  expect(reviewRegionBlocked(graphics, motion, 1, lane, undefined, flat)).toBe(false);
  expect(reviewRegionBlocked(graphics, motion, 1, lane)).toBe(true);
  const wider = reviewGraphicsAt(
    { ...lane, shapeClips: [shape, { ...shape, id: 'second' }] },
    1,
    undefined,
    plane
  );
  expect(reviewRegionBlocked(wider, [], 1, lane, undefined, flat)).toBe(true);
  for (const transform of [
    { ...title.transform, rotation: Math.PI / 2 },
    { ...title.transform, y: 0.45 },
  ]) {
    const changed = { ...lane, textClips: [{ ...title, transform }] };
    expect(
      reviewRegionBlocked(
        reviewGraphicsAt(changed, 1, undefined, plane),
        [],
        1,
        changed,
        undefined,
        flat
      )
    ).toBe(true);
  }
  delete title.parent;
  title.clipToBox = true;
  expect(
    reviewRegionBlocked(reviewGraphicsAt(lane, 1, undefined, plane), [], 1, lane, undefined, flat)
  ).toBe(false);
  expect(reviewRegionMasked(reviewGraphicsAt(lane, 1, undefined, plane), [], 1, lane)).toBe(true);
  title.transform.y = 0.45;
  expect(
    reviewRegionBlocked(reviewGraphicsAt(lane, 1, undefined, plane), [], 1, lane, undefined, flat)
  ).toBe(true);
  title.transform.y = 0.1;
  delete title.clipToBox;
  expect(
    reviewRegionBlocked(reviewGraphicsAt(lane, 1, undefined, plane), [], 1, lane, undefined, flat)
  ).toBe(true);
});

it('isolates a four-pixel fractional edge next to a bounded label without a source crop', () => {
  const size = { width: 1920, height: 1080, isolateSample: true };
  const area = { ...frame, sourceY: 0.4, sourceHeight: 0.5, shadow: 0 };
  const box = { x: 100, y: 600.75, width: 120, height: 4 };
  const [outer] = liveRegionLayers({ ...size, picture }, area, box, 0, inverse, 1, vi.fn());
  expect(outer?.source).toMatchObject({ kind: 'group', output: { height: 4 } });
  expect(outer?.clampSourceEdges).toContain('top');
  const group = outer!.source;
  if (!('kind' in group) || group.kind !== 'group') throw Error('missing isolation');
  const inner = group.layers[0]!;
  expect((0.5 - inner.rect.y) / inner.rect.height).toBeGreaterThanOrEqual(area.sourceY);
});
