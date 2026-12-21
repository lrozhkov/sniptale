import { expect, it } from 'vitest';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  computeQuickEditSceneSize,
  computeQuickEditSceneLayout,
  computeQuickEditSourceWindowTransform,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { classifyReviewExportMagnification, planReviewExportSource } from './export-source-plan';
import { hasMagnificationDemand } from '../../features/video/composition/export-enhancement/prepared-source';
import { projectedDensityBound } from '../../features/video/composition/export-enhancement/projection-density';
import { resolveReviewSpatialFilterLevels } from '../../features/video/composition/canvas/spatial-filter-levels';
import { gpuPreviewFilterSupport } from '../../features/video/composition/canvas/gpu-preview-filter';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE,
} from '../../features/video/project/motion/spatial';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
function fixture() {
  const advanced = createQuickEditAdvancedState();
  return {
    advanced,
    sourceSize: { width: 1280, height: 720 },
    output: { width: 1280, height: 720 },
  };
}
it('proves static no-growth windows without inferring dynamic or historical absence', () => {
  const args = fixture();
  expect(classifyReviewExportMagnification(args)).toBe('none');
  expect(classifyReviewExportMagnification({ ...args, recordingHistory: true })).toBe('unknown');
  args.advanced.ui.mode = 'advanced';
  args.advanced.ui.tracks.zoom = true;
  args.advanced.zoom.enabled = true;
  args.advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'late', at: 100, duration: 1 })];
  expect(classifyReviewExportMagnification(args)).toBe('unknown');
});
it('detects actual output enlargement through canonical geometry', () => {
  const args = fixture();
  expect(
    classifyReviewExportMagnification({ ...args, output: { width: 2560, height: 1440 } })
  ).toBe('growth');
});
it('keeps original sample identity and exact output clock in body demands', () => {
  const args = fixture(),
    effective = resolveQuickEditEffectiveState(args.advanced);
  const identity = { sourceKey: {}, sourceTime: 17.25, passTime: 3.5, sourceSize: args.sourceSize };
  const plan = planReviewExportSource({
    identity,
    output: args.output,
    resultTime: 3.5,
    scene: {
      sourceSize: args.sourceSize,
      background: effective.background,
      zoomRegions: [],
    },
  });
  expect(plan.demands).toHaveLength(1);
  expect(plan.demands[0]).toMatchObject(identity);
  expect(hasMagnificationDemand(plan.demands)).toBe(false);
});
it.each(['flat', 'optical'] as const)(
  'keeps the automatic browser-window and %s lens geometry identical to ordinary rendering',
  (optics) => {
    const sourceSize = { width: 1904, height: 984 };
    const background = {
      enabled: true as const,
      type: 'solid' as const,
      color: '#203147ff',
      layout: { padding: 64, cornerRadius: 16 },
    };
    const windowHeader = DEFAULT_WINDOW_HEADER;
    const output = computeQuickEditSceneSize({ source: sourceSize, background, windowHeader });
    const region = createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 5 });
    region.enter.duration = region.exit.duration = 0;
    region.spotlight = {
      ...createQuickEditSpotlight(),
      effect: 'magnify',
      magnification: 2,
      lensShape: 'circle',
      lensOptics: optics,
      area: { x: 0.56, y: 0.12, width: 0.37, height: 0.37 },
    };
    const zoomRegions = [region];
    const scene = { sourceSize, background, windowHeader, zoomRegions };
    const geometry = { source: sourceSize, background, windowHeader, output };
    const camera = evaluateQuickEditCameraAtTime(zoomRegions, 1, geometry);
    const layout = computeQuickEditSceneLayout({ ...geometry, camera });
    const reference = evaluateQuickEditSpotlightsAtTime({
      regions: zoomRegions,
      time: 1,
      output,
      video: computeQuickEditSourceWindowTransform(layout),
      scale: camera.scale,
    });
    const plan = planReviewExportSource({
      identity: { sourceKey: {}, sourceTime: 1, passTime: 1, sourceSize },
      output,
      resultTime: 1,
      scene,
    });
    expect(plan.layout).toEqual(layout);
    expect(plan.spotlightFrames).toEqual(reference);
    expect(plan.lenses[0]?.bounds).toEqual(reference[0]?.opening);
  }
);

it.each([1.5, 2, 3])('plans the original visible source ROI before camera scale %s', (scale) => {
  const args = fixture(),
    effective = resolveQuickEditEffectiveState(args.advanced);
  const region = createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 10 });
  region.enter.duration = region.exit.duration = 0;
  region.transform.scale = scale;
  const plan = planReviewExportSource({
    identity: { sourceKey: {}, sourceTime: 2, passTime: 1, sourceSize: args.sourceSize },
    output: args.output,
    resultTime: 1,
    scene: {
      sourceSize: args.sourceSize,
      background: effective.background,
      zoomRegions: [region],
    },
  });
  expect(plan.exposures[0]!.body.originalPixelROI.width).toBeCloseTo(
    args.sourceSize.width / scale,
    8
  );
  expect(plan.exposures[0]!.body.targetRasterSize.width).toBeGreaterThanOrEqual(args.output.width);
  expect(plan.exposures[0]!.body.targetRasterSize.width).toBeLessThanOrEqual(args.output.width + 1);
});
it('composes 3D, optical spotlight and click density once while retaining source and pass clocks', () => {
  const args = fixture(),
    effective = resolveQuickEditEffectiveState(args.advanced);
  const camera = createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 10 });
  camera.enter.duration = camera.exit.duration = 0;
  camera.transform.scale = 2;
  camera.perspective = { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: 15 };
  const lens = createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 10 });
  lens.enter.duration = lens.exit.duration = 0;
  lens.spotlight = {
    ...createQuickEditSpotlight(),
    effect: 'magnify',
    magnification: 2,
    lensOptics: 'optical',
  };
  const identity = { sourceKey: {}, sourceTime: 7.25, passTime: 1, sourceSize: args.sourceSize };
  const plan = planReviewExportSource({
    identity,
    output: args.output,
    resultTime: 1,
    scene: {
      sourceSize: args.sourceSize,
      background: effective.background,
      zoomRegions: [camera, lens],

      clickCues: [
        {
          settings: {
            ...REVIEW_CLICK_DEFAULT,
            effect: 'magnify',
            magnification: 2,
            lensOptics: 'optical',
          },
          point: { x: 0.5, y: 0.5 },
          anchor: 0,
          start: 0,
          end: 10,
        },
      ],
    },
  });
  expect(plan.layout.spatial).toBeDefined();
  expect(plan.lenses.map((l) => l.kind)).toEqual(['scene', 'click']);
  for (const d of plan.demands) {
    expect(d.sourceKey).toBe(identity.sourceKey);
    expect(d.sourceTime).toBe(7.25);
    expect(d.passTime).toBe(1);
    expect(d.originalPixelROI.x).toBeGreaterThanOrEqual(0);
  }
  const body = plan.exposures[0]!.body;
  expect(
    plan.lenses[0]!.demand.targetRasterSize.width / plan.lenses[0]!.demand.originalPixelROI.width
  ).toBeGreaterThan(body.targetRasterSize.width / body.originalPixelROI.width);
});
it('plans every camera exposure for a scene lens while click magnification retains its sharp nominal camera', () => {
  const args = fixture(),
    effective = resolveQuickEditEffectiveState(args.advanced);
  const camera = createQuickEditZoomRegion({ id: 'blur', at: 0, duration: 10 });
  camera.enter.duration = 1;
  camera.transform.scale = 3;
  camera.motionBlur = { enter: { enabled: true, strength: 0.7 } };
  const lens = createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 10 });
  lens.enter.duration = lens.exit.duration = 0;
  lens.spotlight = { ...createQuickEditSpotlight(), effect: 'magnify', magnification: 2 };
  const plan = planReviewExportSource({
    identity: { sourceKey: {}, sourceTime: 4, passTime: 0.5, sourceSize: args.sourceSize },
    resultTime: 0.5,
    output: args.output,
    scene: {
      sourceSize: args.sourceSize,
      background: effective.background,
      zoomRegions: [camera, lens],

      clickCues: [
        {
          settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 2 },
          point: { x: 0.5, y: 0.5 },
          anchor: 0,
          start: 0,
          end: 10,
        },
      ],
    },
  });
  expect(plan.exposures.length).toBeGreaterThan(1);
  expect(plan.lenses.find((l) => l.kind === 'scene')!.demands).toHaveLength(plan.exposures.length);
  expect(plan.lenses.find((l) => l.kind === 'click')!.demands).toHaveLength(1);
  expect(new Set(plan.demands.map((d) => d.id)).size).toBe(plan.demands.length);
  expect(plan.demands.every((d) => d.sourceTime === 4 && d.passTime === 0.5)).toBe(true);
});

it('marks export magnification unknown when active sourceStyles can alter window geometry', () => {
  const args = fixture();
  args.advanced.sourceStyles = [
    createQuickEditSourceStyle({
      id: 'style-1',
      placement: { start: 1, end: 3, visualAnchor: anchorReviewVisualSource({ start: 1, end: 3 }) },
      appearance: {
        background: {
          enabled: true,
          type: 'solid',
          color: '#102030ff',
          layout: { padding: 40, cornerRadius: 12 },
        },
      },
    })!,
  ];
  // Basic mode suppresses styles, so static copy classification stays 'none'.
  expect(classifyReviewExportMagnification(args)).toBe('none');
  args.advanced.ui.mode = 'advanced';
  expect(classifyReviewExportMagnification(args)).toBe('unknown');
});

function spatialMotionBlurFixture(options?: {
  scale?: number;
  rotateX?: number;
  rotateY?: number;
  endRotateX?: number;
  endRotateY?: number;
  strength?: number;
  depthOfField?: boolean;
}) {
  const sourceSize = { width: 1904, height: 984 };
  const output = { width: 1904, height: 1072 };
  const scale = options?.scale ?? 1.5;
  const spatial = createQuickEditZoomRegion({ id: 'spatial-3d', at: 21.974, duration: 8.458 });
  spatial.effect = '3d';
  spatial.enter = { type: 'none', duration: 0 };
  spatial.exit = { type: 'none', duration: 0 };
  spatial.perspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    rotateX: options?.rotateX ?? 26.97,
    rotateY: options?.rotateY ?? -13.14,
    strength: options?.strength ?? 0.5,
  };
  spatial.spatialMotion = {
    enabled: true,
    easing: 'linear',
    end: {
      ...DEFAULT_CAMERA_PERSPECTIVE,
      enabled: true,
      rotateX: options?.endRotateX ?? 14.43,
      rotateY: options?.endRotateY ?? 45.72,
      strength: options?.strength ?? 0.5,
    },
  };
  if (options?.depthOfField) {
    spatial.depthOfField = { ...DEFAULT_CAMERA_DEPTH, enabled: true, strength: 0.8 };
  }
  const zoom = createQuickEditZoomRegion({ id: 'zoom-blur', at: 24.01, duration: 4.558 });
  zoom.enter = { type: 'none', duration: 0 };
  zoom.exit = { type: 'none', duration: 0 };
  zoom.transform = { scale, centerX: 0.5, centerY: 0.5 };
  zoom.keys = [
    {
      id: 'k0',
      family: 'zoom',
      at: 0.526257,
      transition: 'ease-in-out',
      transform: { scale, centerX: 0.5, centerY: 0.5 },
      motionBlur: { enabled: true, strength: 0.5 },
    },
    {
      id: 'k1',
      family: 'zoom',
      at: 0.934,
      transform: { scale, centerX: 0.5, centerY: 0.5 },
    },
  ];
  return {
    sourceSize,
    output,
    resultTime: 27.991,
    identity: { sourceKey: {}, sourceTime: 28.9833, passTime: 27.991, sourceSize },
    scene: {
      sourceSize,
      windowHeader: DEFAULT_WINDOW_HEADER,
      background: {
        enabled: true as const,
        type: 'solid' as const,
        color: '#102030ff',
        layout: { padding: 40, cornerRadius: 12 },
      },
      zoomRegions: [spatial, zoom],
    },
  };
}

it('clips 3D spatial body ROI to the output viewport while preserving visible edges and filter support', () => {
  const baseArgs = spatialMotionBlurFixture();
  const plan = planReviewExportSource(baseArgs);
  expect(plan.layout.spatial).toBeDefined();
  expect(plan.exposures).toHaveLength(5);
  const sampleGrid = [0.05, 0.25, 0.5, 0.75, 0.95];
  for (const exposure of plan.exposures) {
    const roi = exposure.body.originalPixelROI;
    expect(roi.x).toBeGreaterThanOrEqual(0);
    expect(roi.y).toBeGreaterThanOrEqual(0);
    expect(roi.x + roi.width).toBeLessThanOrEqual(baseArgs.sourceSize.width);
    expect(roi.y + roi.height).toBeLessThanOrEqual(baseArgs.sourceSize.height);
    expect(roi.width).toBeLessThan(baseArgs.sourceSize.width);
    expect(roi.height).toBeLessThan(baseArgs.sourceSize.height);
    const inv = invertQuickEditProjection(exposure.body.sourceToOutputHomography);
    expect(inv).not.toBeNull();
    let coveredVisibleSamples = 0;
    for (const u of sampleGrid) {
      for (const v of sampleGrid) {
        const sourcePoint = projectQuickEditPoint(inv!, {
          x: u * baseArgs.output.width,
          y: v * baseArgs.output.height,
        });
        if (
          !sourcePoint ||
          sourcePoint.x < 0 ||
          sourcePoint.x > baseArgs.sourceSize.width ||
          sourcePoint.y < 0 ||
          sourcePoint.y > baseArgs.sourceSize.height
        )
          continue;
        coveredVisibleSamples += 1;
        expect(sourcePoint.x).toBeGreaterThanOrEqual(roi.x - 1e-6);
        expect(sourcePoint.x).toBeLessThanOrEqual(roi.x + roi.width + 1e-6);
        expect(sourcePoint.y).toBeGreaterThanOrEqual(roi.y - 1e-6);
        expect(sourcePoint.y).toBeLessThanOrEqual(roi.y + roi.height + 1e-6);
      }
    }
    expect(coveredVisibleSamples).toBeGreaterThan(0);
  }
  const planWithDof = planReviewExportSource(spatialMotionBlurFixture({ depthOfField: true }));
  expect(planWithDof.layout.spatial?.focus.length).toBeGreaterThan(0);
  const baseRoi = plan.exposures[0]!.body.originalPixelROI;
  const dofRoi = planWithDof.exposures[0]!.body.originalPixelROI;
  expect(dofRoi.x).toBeGreaterThanOrEqual(0);
  expect(dofRoi.y).toBeGreaterThanOrEqual(0);
  expect(dofRoi.x + dofRoi.width).toBeLessThanOrEqual(baseArgs.sourceSize.width);
  expect(dofRoi.y + dofRoi.height).toBeLessThanOrEqual(baseArgs.sourceSize.height);
  expect(dofRoi.x).toBeLessThanOrEqual(baseRoi.x + 1e-6);
  expect(dofRoi.y).toBeLessThanOrEqual(baseRoi.y + 1e-6);
  expect(dofRoi.x + dofRoi.width).toBeGreaterThanOrEqual(baseRoi.x + baseRoi.width - 1e-6);
  expect(dofRoi.y + dofRoi.height).toBeGreaterThanOrEqual(baseRoi.y + baseRoi.height - 1e-6);
});

it('retains inverse-projection mip support at viewport edges without depth of field', () => {
  const args = spatialMotionBlurFixture({
    rotateX: 22,
    rotateY: 42,
    endRotateX: 16,
    endRotateY: 46,
    strength: 0.7,
  });
  const plan = planReviewExportSource(args);
  let checked = 0;
  for (const exposure of plan.exposures) {
    expect(exposure.layout.spatial?.focus).toHaveLength(0);
    const inverse = invertQuickEditProjection(exposure.projection)!;
    const levels = resolveReviewSpatialFilterLevels({
      inverse,
      output: args.output,
      precision: 16,
      blurWeights: [],
    });
    expect(levels).toBeGreaterThan(1);
    const support = gpuPreviewFilterSupport(args.output, levels - 1);
    const sourceInverse = invertQuickEditProjection(exposure.body.sourceToOutputHomography)!;
    const marginX = support.x / exposure.sourceProjection[0];
    const marginY = support.y / exposure.sourceProjection[4];
    const roi = exposure.body.originalPixelROI;
    const edgePoints = Array.from({ length: 129 }, (_, index) => index / 128).flatMap((t) => [
      { x: 0, y: args.output.height * t },
      { x: args.output.width, y: args.output.height * t },
      { x: args.output.width * t, y: 0 },
      { x: args.output.width * t, y: args.output.height },
    ]);
    for (const point of edgePoints) {
      const sample = projectQuickEditPoint(sourceInverse, point);
      if (
        !sample ||
        sample.x < marginX ||
        sample.x > args.sourceSize.width - marginX ||
        sample.y < marginY ||
        sample.y > args.sourceSize.height - marginY
      )
        continue;
      checked++;
      expect(roi.x).toBeLessThanOrEqual(sample.x - marginX + 1e-6);
      expect(roi.y).toBeLessThanOrEqual(sample.y - marginY + 1e-6);
      expect(roi.x + roi.width).toBeGreaterThanOrEqual(sample.x + marginX - 1e-6);
      expect(roi.y + roi.height).toBeGreaterThanOrEqual(sample.y + marginY - 1e-6);
    }
  }
  expect(checked).toBeGreaterThan(0);
});

it('keeps high-zoom 3D spatial body ROI horizon-safe and bounded within viewport limits', () => {
  const args = spatialMotionBlurFixture({
    scale: 3.35,
    strength: 0.7,
    rotateX: 25,
    rotateY: 45,
    endRotateX: 25,
    endRotateY: 45,
  });
  const plan = planReviewExportSource(args);
  expect(plan.layout.spatial).toBeDefined();
  const body = plan.exposures[0]!.body;
  const roi = body.originalPixelROI;
  expect(roi.x).toBeGreaterThanOrEqual(0);
  expect(roi.y).toBeGreaterThanOrEqual(0);
  expect(roi.x + roi.width).toBeLessThanOrEqual(args.sourceSize.width);
  expect(roi.y + roi.height).toBeLessThanOrEqual(args.sourceSize.height);
  expect(roi.width).toBeLessThan(args.sourceSize.width);
  expect(roi.height).toBeLessThan(args.sourceSize.height);
  const density = projectedDensityBound(body.sourceToOutputHomography, roi);
  expect(Number.isFinite(density)).toBe(true);
  expect(density).toBeGreaterThan(1);
  for (const corner of [
    { x: roi.x, y: roi.y },
    { x: roi.x + roi.width, y: roi.y },
    { x: roi.x, y: roi.y + roi.height },
    { x: roi.x + roi.width, y: roi.y + roi.height },
  ]) {
    expect(projectQuickEditPoint(body.sourceToOutputHomography, corner)).not.toBeNull();
  }
  const rasterBytes = body.targetRasterSize.width * body.targetRasterSize.height * 4;
  expect(rasterBytes).toBeLessThan(EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes);
});
