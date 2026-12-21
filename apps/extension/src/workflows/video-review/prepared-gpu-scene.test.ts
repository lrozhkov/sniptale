import { expect, it, vi } from 'vitest';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { reviewPresentedGeometry } from './gpu-preview-geometry';
import { prepareReviewGpuScene } from './prepared-gpu-scene';
import type { PreviewScene } from './preview-scene';

it('rechecks source separation on each bind of the same prepared scene', async () => {
  const source = { width: 640, height: 360 };
  const dimensions = { canonical: source, backing: source };
  const shape = createReviewRectangle(0, 4, 0, true);
  Object.assign(shape, {
    sourceX: 0.1,
    sourceY: 0.5,
    sourceWidth: 0.6,
    sourceHeight: 0.12,
    shadow: 0,
  });
  shape.keys = {
    sourceY: [
      { id: 'one', at: 1, value: 0.5, transition: 'linear' },
      { id: 'two', at: 2, value: 0.1, transition: 'linear' },
    ],
  };
  const label = createReviewAnnotationTextClip('name', 'Row', 0, 3, 1);
  label.parent = shapeParent(shape.id, shape);
  label.transform = { x: 0.15, y: 0.1, width: 0.35, height: 0.12, rotation: 0 };
  const scene: PreviewScene = {
    source,
    background: { enabled: false },
    comments: [],
    keys: [],
    clicks: [],
    zoomRegions: [],
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [],
        shapeClips: [shape],
        textClips: [label, createReviewAnnotationTextClip('earlier', 'Earlier', 0, 0.5, 2)],
      },
      segments: [],
      snapshots: [],
    },
  };
  const picture = {};
  const frame = (at: number, flatSample: boolean) => {
    const geometry = reviewPresentedGeometry(scene, dimensions, at);
    return {
      scene,
      dimensions,
      geometry,
      base: geometry.layout,
      source: picture,
      sourceTime: at,
      resultTime: at,
      artwork: { background: {}, decoration: null },
      radius: 0,
      header: null,
      flatSample,
      primitives: { raster: vi.fn(() => ({ source: {} })) },
      signal: new AbortController().signal,
    } as unknown as Parameters<typeof prepareReviewGpuScene>[0];
  };
  const prepared = prepareReviewGpuScene(frame(1, true));
  for (const [at, flat, expected] of [
    [1, true, 2],
    [2, true, 1],
    [1, false, 1],
    [3, true, 1],
    [1, true, 2],
  ] as const) {
    const output = await prepared.bind(frame(at, flat));
    expect(output?.layers.filter((l) => l.source === picture)).toHaveLength(at === 3 ? 2 : 1);
    const isolated = output?.layers.filter(
      ({ source }) =>
        'kind' in source &&
        source.kind === 'group' &&
        source.layers.some((l) => l.source === picture)
    );
    expect(isolated).toHaveLength(expected - 1);
    prepared.releaseFrame();
  }
});

it('separates stationary background from foreground layers for split frames while reusing slot groups', async () => {
  const source = { width: 640, height: 360 };
  const dimensions = { canonical: source, backing: source };
  const zoom = createQuickEditZoomRegion({ id: 'spot', at: 0, duration: 4 });
  zoom.spotlight = { ...createQuickEditSpotlight(), effect: 'dim', strength: 0.5 };
  const background = updateQuickEditBackground({ enabled: false }, { enabled: true });
  const scene: PreviewScene = {
    source,
    background,
    comments: [],
    keys: [],
    clicks: [],
    zoomRegions: [zoom],
  };
  const bgCanvas = { id: 'bg' };
  const decorCanvas = { id: 'decor' };
  const headerBitmap = { id: 'header' };
  const dimCanvas = { id: 'dim' };
  const picture = { id: 'video' };
  const spotlight = vi.fn(() => ({ dim: dimCanvas, blur: dimCanvas, radius: 0, dispose: vi.fn() }));
  const retain = vi.fn();
  const makeFrame = (
    at: number,
    revision: number,
    options?: { omitBackground?: boolean; omitSpotlights?: boolean }
  ) => {
    const geometry = reviewPresentedGeometry(scene, dimensions, at);
    return {
      scene,
      dimensions,
      geometry,
      base: geometry.layout,
      source: picture,
      sourceTime: at,
      resultTime: at,
      artwork: {
        background: bgCanvas,
        decoration: decorCanvas,
        rect: { x: 0, y: 0, ...source },
        backgroundRevision: revision,
        decorationRevision: decorCanvas,
        retainedDrift: false,
        backgroundSettings: background,
      },
      radius: 12,
      header: headerBitmap,
      flatSample: !options?.omitBackground,
      ...options,
      primitives: { raster: vi.fn(() => ({})), spotlight, retain },
      signal: new AbortController().signal,
    } as unknown as Parameters<typeof prepareReviewGpuScene>[0];
  };

  const prepared = prepareReviewGpuScene(makeFrame(1, 1));
  const ordinary1 = await prepared.bind(makeFrame(1, 1));
  expect(ordinary1).not.toBeNull();
  expect(ordinary1!.layers.map((layer) => layer.source)).toEqual([
    bgCanvas,
    decorCanvas,
    headerBitmap,
    picture,
    dimCanvas,
  ]);
  prepared.releaseFrame();

  const splitFrame1 = makeFrame(1.5, 2, { omitBackground: true, omitSpotlights: true });
  const split1 = await prepared.bind(splitFrame1);
  const bg1 = prepared.bindBackground(splitFrame1);
  expect(split1).not.toBeNull();
  expect(split1).not.toBe(ordinary1);
  expect(split1!.layers.map((layer) => layer.source)).toEqual([decorCanvas, headerBitmap, picture]);
  expect(bg1.source).toBe(bgCanvas);
  expect(bg1.cache).toEqual({ key: 'background', revision: 2 });
  expect(spotlight).toHaveBeenCalledTimes(1);
  prepared.releaseFrame();
  expect(split1!.layers.some((layer) => layer.source === picture)).toBe(false);

  const splitFrame2 = makeFrame(2, 3, { omitBackground: true, omitSpotlights: true });
  const split2 = await prepared.bind(splitFrame2);
  const bg2 = prepared.bindBackground(splitFrame2);
  expect(split2).toBe(split1);
  expect(bg2).toBe(bg1);
  expect(bg2.cache).toEqual({ key: 'background', revision: 3 });
  prepared.releaseFrame();

  const ordinary2 = await prepared.bind(makeFrame(2.5, 4));
  expect(ordinary2).toBe(ordinary1);
  expect(ordinary2!.layers[0]!.source).toBe(bgCanvas);
  expect(ordinary2!.layers[0]!.cache).toEqual({ key: 'background', revision: 4 });
  prepared.releaseFrame();
});
