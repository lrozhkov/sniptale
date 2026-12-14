import { expect, it, vi } from 'vitest';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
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
