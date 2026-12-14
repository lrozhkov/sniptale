import { defaultVirtualCamera } from '../../project/motion/virtual-camera';
import { interpolateCameraSpatial } from '../../project/motion/spatial';
import { expect, it } from 'vitest';
import {
  quickEditPlaneProjection,
  spatialDepthPlane,
  invertQuickEditProjection,
  projectQuickEditPoint,
} from './spatial-geometry';
import { quickEditSpatialTargetCamera } from '../../review/advanced/spatial';
import { DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE } from '../../project/motion/spatial';
import { createQuickEditZoomRegion } from '../../review/advanced/zoom';

it('projects identity and inverse points without losing the decorated header coordinates', () => {
  const base = { x: 80, y: 30, width: 900, height: 600 };
  const target = { x: -200, y: -100, width: 1800, height: 1200 };
  for (const rotateX of [-60, 0, 60])
    for (const rotateY of [-60, 0, 60]) {
      const region = {
        ...createQuickEditZoomRegion({ id: 'z', at: 0 }),
        perspective: {
          ...DEFAULT_QUICK_EDIT_PERSPECTIVE,
          enabled: true,
          rotateX,
          rotateY,
          strength: 1,
        },
      };
      const matrix = quickEditPlaneProjection(
        base,
        target,
        quickEditSpatialTargetCamera(region).spatial ?? {
          rotation: [0, 0, 0, 1],
          perspective: 0,
          windowMotion: 0,
          lockBackground: false,
          focus: [],
        }
      );
      const inverse = invertQuickEditProjection(matrix)!;
      for (const point of [
        { x: 80, y: 30 },
        { x: 980, y: 630 },
        { x: 350, y: 300 },
      ]) {
        const projected = projectQuickEditPoint(matrix, point)!;
        expect(Number.isFinite(projected.x)).toBe(true);
        const restored = projectQuickEditPoint(inverse, projected)!;
        expect(restored.x).toBeCloseTo(point.x, 6);
        expect(restored.y).toBeCloseTo(point.y, 6);
      }
    }
});

it('ordinary zoom endpoint retains its original crop while the background remains locked', async () => {
  const {
    computeQuickEditSceneLayout,
    computeQuickEditSpatialWindow,
    computeQuickEditSpatialRasterLayout,
  } = await import('../../review/advanced/scene');
  const region = createQuickEditZoomRegion({ id: 'plain', at: 0 });
  const spatial = {
    rotation: [0, 0, 0, 1] as const,
    perspective: 0,
    windowMotion: 0,
    lockBackground: true,
    focus: [],
  };
  const background = {
    enabled: true as const,
    type: 'solid' as const,
    color: '#000000',
    zoomBehavior: 'follow-video' as const,
    layout: { padding: 30, cornerRadius: 12 },
  };
  const layout = computeQuickEditSceneLayout({
    output: { width: 800, height: 450 },
    source: { width: 800, height: 450 },
    background,
    camera: { ...region.transform, spatial },
  });
  expect(computeQuickEditSpatialWindow(layout, background)).toEqual(layout.windowRect);
  expect(computeQuickEditSpatialRasterLayout(layout, background).videoTransform).toEqual(
    layout.videoTransform
  );
});

it('keeps the entire transition front-facing between the strongest supported tilts', async () => {
  const { interpolateCameraSpatial: interpolateQuickEditSpatial } =
    await import('../../project/motion/spatial');
  const { quickEditRotationMatrix } = await import('./spatial-geometry');
  const poses = [];
  for (const rotateX of [-60, 60])
    for (const rotateY of [-60, 60])
      for (const rotateZ of [-180, 0, 180])
        poses.push({
          ...createQuickEditZoomRegion({ id: 'pose', at: 0 }),
          perspective: {
            ...DEFAULT_QUICK_EDIT_PERSPECTIVE,
            enabled: true,
            rotateX,
            rotateY,
            rotateZ,
          },
        });
  for (const from of poses)
    for (const to of poses)
      for (const t of [0, 0.25, 0.5, 0.75, 1])
        expect(
          quickEditRotationMatrix(interpolateQuickEditSpatial(from, to, t).rotation)[8]
        ).toBeGreaterThanOrEqual(0.249999);
});

it('rejects a degenerate inverse or a point behind the camera', () => {
  expect(invertQuickEditProjection([0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
  expect(projectQuickEditPoint([1, 0, 0, 0, 1, 0, 0, 0, -1], { x: 2, y: 3 })).toBeNull();
  expect(projectQuickEditPoint([1, 0, 0, 0, 1, 0, 0, 0, Infinity], { x: 2, y: 3 })).toBeNull();
});

it.each([
  [900, 600],
  [600, 900],
])('keeps the target centered and corners invertible at %i × %i', (width, height) => {
  const base = { x: 72, y: 30, width, height };
  const target = { x: -120, y: -75, width: width * 1.5, height: height * 1.5 };
  const frame = interpolateCameraSpatial(null, {}, 1);
  const neutral = defaultVirtualCamera();
  const identity = quickEditPlaneProjection(base, base, { ...frame, camera: neutral });
  identity.forEach((value, i) => expect(value).toBeCloseTo(i % 4 === 0 ? 1 : 0, 6));
  for (const x of [0, 0.5, 1])
    for (const y of [0, 0.5, 1])
      for (const targetX of [0, 1])
        for (const targetY of [0, 1]) {
          const camera = { ...neutral, x, y, targetX, targetY, z: 0.65, fov: 24 };
          const matrix = quickEditPlaneProjection(base, target, { ...frame, camera });
          const aim = projectQuickEditPoint(matrix, {
            x: base.x + width * targetX,
            y: base.y + height * targetY,
          })!;
          expect(aim.x).toBeCloseTo(target.x + target.width / 2, 6);
          expect(aim.y).toBeCloseTo(target.y + target.height / 2, 6);
          const inverse = invertQuickEditProjection(matrix)!;
          for (const origX of [base.x, base.x + width])
            for (const origY of [base.y, base.y + height]) {
              const projected = projectQuickEditPoint(matrix, { x: origX, y: origY })!;
              const point = projectQuickEditPoint(inverse, projected)!;
              expect(point.x).toBeCloseTo(origX, 6);
              expect(point.y).toBeCloseTo(origY, 6);
            }
        }
});

it('computes signed focal distance for a flat or tilted recording', () => {
  const frame = interpolateCameraSpatial(null, {}, 1);
  const window = { x: 0, y: 0, width: 400, height: 300 };
  const camera = { ...defaultVirtualCamera(), focusDistance: 0.75 };
  expect(spatialDepthPlane({ ...frame, camera }, window)).toEqual({ x: 0, y: 0, offset: 0.25 });
  const tilted = { ...camera, x: 0, y: 0, targetX: 1, targetY: 1, focusDistance: Math.SQRT2 };
  const plane = spatialDepthPlane({ ...frame, camera: tilted }, window);
  expect(plane.offset! + plane.x * 0.8 + plane.y * 0.6).toBeCloseTo(0, 8);
  expect(plane.offset).toBeLessThan(-0.7);
});
