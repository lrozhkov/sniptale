import { preparedReviewTextBatchBounds } from './prepared-annotation-text';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { projectInteriorGpuLayer } from '../../features/video/composition/canvas/gpu-preview-bounds';
import { expect, it } from 'vitest';
import {
  planReviewGpuAnnotationInputs,
  reviewGpuAnnotationDensity,
  reviewGpuAnnotationLayer,
} from './gpu-preview-annotations';
import { reviewPresentedGeometry } from './gpu-preview-geometry';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import {
  reviewCutTransitionAt,
  type ReviewCutTransitionPlan,
} from '../../features/video/review/cuts';
import type { PreviewScene } from './preview-scene';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { resolveReviewPreviewSceneForSlice } from './preview-source-style';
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

const inputDimensions = {
  canonical: { width: 1920, height: 1080 },
  backing: { width: 839, height: 472 },
};
const transitionDimensions = { ...inputDimensions, backing: { width: 512, height: 288 } };
const segments = buildReviewTimeMap(10, []);
const annotation = (
  id: string,
  attachment: ReviewAnnotationEffect['attachment']
): ReviewAnnotationEffect => ({
  id,
  snapshotId: id,
  enabled: true,
  start: 0,
  end: 10,
  attachment,
  transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0 },
  controls: {},
  order: 0,
});
const content = annotation('content', 'content'),
  viewport = annotation('viewport', 'viewport');
const annotated: PreviewScene = {
  source: { width: 1920, height: 1080 },
  background: { enabled: false },
  zoomRegions: [],
  comments: [],
  keys: [],
  clicks: [],
  annotationEffects: {
    lane: { enabled: true, instances: [content, viewport] },
    segments,
    snapshots: [],
  },
};

it('declares the actual moving annotation use of a physical join at the baseline input raster', () => {
  const plan = {
    id: 'cut',
    type: 'gl',
    easing: 'LINEAR',
    selection: createGlTransitionSelection('BowTie')!,
    seam: 5,
    before: 0.5,
    after: 0.5,
    left: { start: 0, end: 5 },
    right: { start: 7, end: 10 },
  } satisfies ReviewCutTransitionPlan;
  const time = 4.75;
  const demands = planReviewGpuAnnotationInputs({
    scene: annotated,
    dimensions: inputDimensions,
    transitionDimensions,
    resultTime: time,
    firstUse: time,
    fps: 30,
    transition: reviewCutTransitionAt(time, [plan]),
  });
  const geometry = reviewPresentedGeometry(annotated, inputDimensions, time);
  expect(demands).toEqual([
    {
      time,
      firstUse: time,
      fps: 30,
      instances: [content, viewport],
      density: reviewGpuAnnotationDensity(
        annotated.source,
        transitionDimensions,
        geometry.layout.videoTransform
      ),
    },
  ]);
});

it('declares both distinct content densities and the full-raster viewport of a style join', () => {
  const style = createQuickEditSourceStyle({
    id: 'styled',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#123456',
        layout: { padding: 150, cornerRadius: 12 },
      },
    },
    enter: {
      type: 'gl',
      duration: 1,
      selection: createGlTransitionSelection('BowTie')!,
      easing: 'LINEAR',
    },
  })!;
  const slices = projectQuickEditSourceStyles([style], segments);
  const scene = { ...annotated, sourceStyles: slices };
  const time = 2.5;
  const demands = planReviewGpuAnnotationInputs({
    scene,
    dimensions: inputDimensions,
    transitionDimensions,
    resultTime: time,
    firstUse: time,
    fps: 30,
    transition: null,
  });
  expect(demands).toHaveLength(3);
  expect(demands.map((x) => x.instances)).toEqual([[content], [content], [viewport]]);
  const poses = [null, slices[0]!].map((slice) =>
    reviewPresentedGeometry(resolveReviewPreviewSceneForSlice(scene, slice), inputDimensions, time)
  );
  expect(demands.slice(0, 2).map((x) => x.density)).toEqual(
    poses.map((pose) =>
      reviewGpuAnnotationDensity(scene.source, transitionDimensions, pose.layout.videoTransform)
    )
  );
  expect(demands[2]!.density.viewport).toEqual({
    width: inputDimensions.backing.width / inputDimensions.canonical.width,
    height: inputDimensions.backing.height / inputDimensions.canonical.height,
  });
  expect(demands.map((x) => [x.time, x.firstUse])).toEqual([
    [time, time],
    [time, time],
    [time, time],
  ]);
});

it.each([90, 27])(
  'contains the head of a short arrow at %i degrees in the prepared screen raster',
  (rotation) => {
    const plane = { width: 1000, height: 1000 };
    const unexpected = () => {
      throw Error('unexpected resource');
    };
    const bounds = preparedReviewTextBatchBounds({
      plane,
      backing: plane,
      target: plane,
      time: 1,
      primitives: { resources: { canvas: unexpected, bytes: unexpected } },
      clips: [
        {
          kind: 'arrow',
          attachment: 'viewport',
          id: 'a',
          order: 0,
          strokeWidth: 32,
          frame: {
            ...createReviewRectangle(0, 2, 0),
            x: rotation === 90 ? 0.49 : 0.499,
            y: 0.499,
            width: rotation === 90 ? 0.02 : 0.002,
            height: 0.002,
            rotation,
          },
        },
      ],
    });
    expect(bounds).toBeTruthy();
    expect(bounds!.x).toBeLessThanOrEqual(rotation === 90 ? 452 : 393);
    expect(bounds!.x + bounds!.width).toBeGreaterThanOrEqual(548);
    expect(bounds!.y).toBeLessThanOrEqual(414);
    expect(bounds!.width).toBeLessThan(250);
  }
);
