import { projectInteriorGpuLayer } from '../../features/video/composition/canvas/gpu-preview-bounds';
import { expect, it } from 'vitest';
import { reviewGpuAnnotationLayer } from './gpu-preview-annotations';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
} from '../../features/video/composition/motion/spatial-geometry';
it.each([0, 0.7, -0.5, Math.PI / 2])(
  'preserves the Canvas placement of external bitmap corners at rotation %s',
  (rotation) => {
    const bitmap = { width: 903, height: 173 } as ImageBitmap;
    const layer = reviewGpuAnnotationLayer(
      {
        instance: { transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.2, rotation } },
        bitmap,
        bitmapBounds: { x: -0.3, y: -0.2, width: 1.5, height: 1.4 },
      },
      { x: 20, y: 10, width: 800, height: 500 }
    );
    expect(layer.source).toBe(bitmap);
    expect(layer.rect).toEqual({ x: -256, y: -70, width: 480, height: 140 });
    const forward = invertQuickEditProjection(layer.inverse)!;
    for (const point of [
      { x: -256, y: -70 },
      { x: 224, y: 70 },
    ]) {
      const result = projectQuickEditPoint(forward, point)!;
      expect(result.x).toBeCloseTo(
        340 + point.x * Math.cos(rotation) - point.y * Math.sin(rotation),
        9
      );
      expect(result.y).toBeCloseTo(
        210 + point.x * Math.sin(rotation) + point.y * Math.cos(rotation),
        9
      );
    }
  }
);
it('projects interior ink through the camera and keeps the original pass at a crop or rounded edge', () => {
  const plane = { x: 0, y: 0, width: 200, height: 100 };
  const rotation = Math.PI / 6;
  const layer = reviewGpuAnnotationLayer(
    {
      instance: { transform: { x: 0.4, y: 0.4, width: 0.2, height: 0.2, rotation } },
      bitmap: { width: 40, height: 20 } as ImageBitmap,
      bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
    },
    plane
  );
  const camera = [0.5, 0, 3, 0, 0.5, 4, 0, 0, 1] as const;
  const interior = projectInteriorGpuLayer(layer, camera, [{ rect: plane, radius: 4 }]);
  expect(interior?.source).toBe(layer.source);
  const point = projectQuickEditPoint(invertQuickEditProjection(interior!.inverse)!, {
    x: 10,
    y: 0,
  });
  expect(point?.x).toBeCloseTo((100 + 10 * Math.cos(rotation) - 3) * 2);
  expect(point?.y).toBeCloseTo((50 + 10 * Math.sin(rotation) - 4) * 2);
  const cropped = { x: 80, y: 20, width: 70, height: 60 };
  expect(projectInteriorGpuLayer(layer, camera, [{ rect: cropped, radius: 0 }])).toBeNull();
  expect(
    projectInteriorGpuLayer(layer, camera, [{ rect: { ...cropped, x: 68 }, radius: 12 }])
  ).toBeNull();
});
it('uses the selected content or viewport plane without refitting a non-square raster', () => {
  const entry = {
    instance: { transform: { x: 0.1, y: 0.2, width: 0.5, height: 0.4, rotation: 0 } },
    bitmap: { width: 811, height: 137 } as ImageBitmap,
    bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
  };
  const content = reviewGpuAnnotationLayer(entry, { x: 40, y: 30, width: 640, height: 360 });
  const viewport = reviewGpuAnnotationLayer(entry, { x: 0, y: 0, width: 1280, height: 720 });
  expect(content.rect.width).toBe(320);
  expect(content.rect.height).toBe(144);
  expect(viewport.rect.width).toBe(640);
  expect(viewport.rect.height).toBe(288);
  expect(content.source).toBe(entry.bitmap);
  expect(viewport.source).toBe(entry.bitmap);
});

it('shares the content wrapper and applies coverage to each annotation draw', async () => {
  const { reviewGpuAnnotationGroup } = await import('./gpu-preview-annotations');
  const source = {
    kind: 'group' as const,
    output: { width: 30, height: 20 },
    logical: { width: 30, height: 20 },
    layers: [],
  };
  const entry = {
    instance: { transform: { x: 0.1, y: 0.2, width: 0.5, height: 0.4, rotation: 0.2 } },
    source,
    bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
  };
  const coverage = { source: { width: 1, height: 1 } as ImageBitmap };
  const inverse = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
  const layer = reviewGpuAnnotationGroup(
    [entry],
    { x: 0, y: 0, width: 100, height: 80 },
    { width: 100, height: 80 },
    inverse,
    coverage
  );
  expect(layer.inverse).toBe(inverse);
  if (!('kind' in layer.source) || layer.source.kind !== 'group') throw new Error('Expected group');
  expect(layer.source.layers).toEqual([
    {
      ...reviewGpuAnnotationLayer(entry, { x: 0, y: 0, width: 100, height: 80 }, source),
      operationClip: coverage,
    },
  ]);
});
