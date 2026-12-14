// @vitest-environment jsdom
import { createPreparedSourceBudget } from '../../features/video/composition/export-enhancement/prepared-source';
import type { CanvasCommentExport } from '../../features/video/review/comments';
import { isCanvasCommentVisibleAt } from '../../features/video/review/comments';
import type {
  QuickEditAdvancedState,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import {
  computeQuickEditSceneLayout,
  evaluateQuickEditCameraAtTime,
} from '../../features/video/review/advanced/scene';
import { quickEditMotionBlurCameras } from '../../features/video/review/advanced/motion-blur';
import {
  evaluateReviewClicks,
  type ReviewClickCue,
} from '../../features/video/review/click-animation';
import { drawReviewSceneFrame, drawReviewExportSharpStage } from './scene-frame';
import { drawReviewSceneOverlays } from './render-scene-overlays';
import { reviewWindowRasterBacking } from './window-header';
import type { ReviewTransitionSample } from './cut-transition-frames';
import { planReviewExportSource } from './export-source-plan';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { expect, it, vi } from 'vitest';
import {
  prepareReviewExportSourceSampling,
  drawReviewPreparedSource,
  reviewExportSamplingAllocation,
  type ReviewExportSamplingFrame,
} from './export-source-sampling';
import { planEnhancedRegion } from '../../features/video/composition/export-enhancement/region-plan';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../features/video/project/motion/spatial';
import {
  EFFECT_RUNTIME_RESOURCE_LIMITS,
  EffectRuntimeResourceError,
} from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import type { ReviewSpatialRenderer } from '../../features/video/composition/canvas/spatial-renderer';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
vi.mock('../../features/video/composition/draw/spotlight', () => ({
  drawSceneSpotlights: vi.fn(
    (
      context: CanvasRenderingContext2D,
      _canvas: unknown,
      _scratch: unknown,
      frames: readonly {
        opening: { x: number; y: number; width: number; height: number };
        sharpPaint?: (context: CanvasRenderingContext2D) => void;
      }[]
    ) => {
      for (const frame of frames) {
        if (!frame.sharpPaint) continue;
        context.save();
        context.beginPath();
        context.rect(frame.opening.x, frame.opening.y, frame.opening.width, frame.opening.height);
        context.clip();
        frame.sharpPaint(context);
        context.restore();
      }
    }
  ),
}));
const scene = {
  sourceSize: { width: 32, height: 18 },
  background: { enabled: false as const },
  zoomRegions: [],
  comments: [],
  image: null,
};
function enhancer() {
  const witness: unknown[] = [];
  return {
    witness,
    withEnhancedRegion: vi.fn<ExportEnhancer['withEnhancedRegion']>(async (request, consume) => {
      witness.push(request);
      const plan = planEnhancedRegion({ ...request, mode: 'bicubic-sharpen' });
      if (!plan.applied) return { applied: false, tileCount: 0 };
      for (const tile of plan.tiles) {
        const image = document.createElement('canvas');
        image.width = tile.destination.width;
        image.height = tile.destination.height;
        const c = image.getContext('2d')!;
        c.fillStyle = '#ff0000';
        c.fillRect(0, 0, image.width, image.height);
        await consume({
          image,
          sourceRect: { x: 0, y: 0, width: image.width, height: image.height },
          destination: tile.destination,
        });
        image.width = image.height = 0;
      }
      return { applied: true, tileCount: plan.tiles.length };
    }),
  };
}
it('uses original decoded pixels and clocks before composition and owns copied tiles through draw', async () => {
  const model = enhancer();
  const events: string[] = [];
  const sample = {
    timestamp: 17.233,
    draw: vi.fn((c: CanvasRenderingContext2D) => {
      events.push('original');
      c.fillStyle = '#00ff00';
      c.fillRect(0, 0, 32, 18);
    }),
  };
  const frame = await prepareReviewExportSourceSampling({
    enhancer: model,
    scene,
    output: { width: 64, height: 36 },
    sample,
    sourceTime: 17.25,
    resultTime: 3.5,
    signal: new AbortController().signal,
  });
  expect(frame).not.toBeNull();
  expect(sample.draw).toHaveBeenCalledOnce();
  expect(events).toEqual(['original']);
  expect(frame!.sampling.sourceKey).toBe(sample);
  expect(frame!.sampling.sourceTime).toBe(17.233);
  expect(frame!.sampling.passTime).toBe(3.5);
  const request = model.withEnhancedRegion.mock.calls[0]![0];
  const raw = request.source as HTMLCanvasElement;
  expect([...raw.getContext('2d')!.getImageData(0, 0, 1, 1).data]).toEqual([0, 255, 0, 255]);
  const output = document.createElement('canvas');
  output.width = 64;
  output.height = 36;
  expect(
    drawReviewPreparedSource(output.getContext('2d')!, frame!.sampling, 'body:0', {
      x: 0,
      y: 0,
      width: 64,
      height: 36,
    })
  ).toBe(true);
  expect([...output.getContext('2d')!.getImageData(3, 3, 1, 1).data]).toEqual([255, 0, 0, 255]);
  frame!.dispose();
  frame!.dispose();
  expect(raw.width).toBe(0);
  expect(() => frame!.sampling.visitPreparedTiles('body:0', vi.fn())).toThrow('disposed');
});
it('does not capture or initialize a backend when continuous geometry has no growth', async () => {
  const model = enhancer(),
    sample = { draw: vi.fn() };
  expect(
    await prepareReviewExportSourceSampling({
      enhancer: model,
      scene,
      output: scene.sourceSize,
      sample,
      sourceTime: 0,
      resultTime: 0,
      signal: new AbortController().signal,
    })
  ).toBeNull();
  expect(sample.draw).not.toHaveBeenCalled();
  expect(model.withEnhancedRegion).not.toHaveBeenCalled();
});

it('composes a dense original-source body below the unchanged joined header', async () => {
  const model = enhancer(),
    header = document.createElement('canvas');
  header.width = 32;
  header.height = 8;
  const h = header.getContext('2d')!;
  h.fillStyle = '#0000ff';
  h.fillRect(0, 0, 32, 8);
  const value = { ...scene, windowHeader: DEFAULT_WINDOW_HEADER, headerImage: header };
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 288;
  const sample = {
    draw: (context: CanvasRenderingContext2D, x: number, y: number, w: number, height: number) => {
      context.fillStyle = '#00ff00';
      context.fillRect(x, y, w, height);
    },
  };
  const frame = await prepareReviewExportSourceSampling({
    enhancer: model,
    scene: value,
    output: canvas,
    sample,
    sourceTime: 0,
    resultTime: 0,
    signal: new AbortController().signal,
  });
  expect(frame).not.toBeNull();
  try {
    paintLegacyExportReference({
      scene: value,
      context: canvas.getContext('2d')!,
      canvas,
      sample,
      resultTime: 0,
      sourceTime: 0,
      spatialRenderer: undefined,
      scratch: null,
      blurEnabled: false,
      exportSampling: frame!,
    });
    const layout = frame!.plan.layout,
      window = layout.windowRect,
      video = layout.videoTransform;
    expect([
      ...canvas
        .getContext('2d')!
        .getImageData(Math.floor(window.x + window.width / 2), Math.ceil(window.y + 1), 1, 1).data,
    ]).toEqual([0, 0, 255, 255]);
    expect([
      ...canvas
        .getContext('2d')!
        .getImageData(
          Math.floor(video.x + video.width / 2),
          Math.floor(video.y + video.height / 2),
          1,
          1
        ).data,
    ]).toEqual([255, 0, 0, 255]);
  } finally {
    frame!.dispose();
  }
});
it('paints a lens from its own denser original-source demand rather than magnifying the prepared body', async () => {
  const model = enhancer();
  model.withEnhancedRegion.mockImplementation(async (request, consume) => {
    const plan = planEnhancedRegion({ ...request, mode: 'bicubic-sharpen' });
    if (!plan.applied) return { applied: false, tileCount: 0 };
    for (const tile of plan.tiles) {
      const image = document.createElement('canvas');
      image.width = tile.destination.width;
      image.height = tile.destination.height;
      const c = image.getContext('2d')!;
      c.fillStyle = request.targetSize.width / request.roi.width > 2.5 ? '#0000ff' : '#ff0000';
      c.fillRect(0, 0, image.width, image.height);
      await consume({
        image,
        sourceRect: { x: 0, y: 0, width: image.width, height: image.height },
        destination: tile.destination,
      });
    }
    return { applied: true, tileCount: plan.tiles.length };
  });
  const region = createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 10 });
  region.spotlight = {
    ...createQuickEditSpotlight(),
    effect: 'magnify',
    magnification: 2,
    lensOptics: 'flat',
  };
  const value = { ...scene, zoomRegions: [region] };
  const sample = {
    draw: (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
      c.fillStyle = '#00ff00';
      c.fillRect(x, y, w, h);
    },
  };
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const frame = await prepareReviewExportSourceSampling({
    enhancer: model,
    scene: value,
    output: canvas,
    sample,
    sourceTime: 1,
    resultTime: 1,
    signal: new AbortController().signal,
  });
  expect(frame!.plan.lenses).toHaveLength(1);
  expect(model.withEnhancedRegion).toHaveBeenCalledTimes(2);
  try {
    paintLegacyExportReference({
      scene: value,
      context: canvas.getContext('2d')!,
      canvas,
      sample,
      resultTime: 1,
      sourceTime: 1,
      spatialRenderer: undefined,
      scratch: null,
      blurEnabled: false,
      exportSampling: frame!,
    });
    expect([...canvas.getContext('2d')!.getImageData(32, 18, 1, 1).data]).toEqual([0, 0, 255, 255]);
    expect([...canvas.getContext('2d')!.getImageData(2, 2, 1, 1).data]).toEqual([255, 0, 0, 255]);
  } finally {
    frame!.dispose();
  }
});
it('keeps a borrowed original raster alive until cancelled inference settles and then releases it', async () => {
  const controller = new AbortController();
  let finish!: () => void;
  let source: HTMLCanvasElement | undefined;
  const model = {
    withEnhancedRegion: vi.fn<ExportEnhancer['withEnhancedRegion']>(async (request) => {
      source = request.source as HTMLCanvasElement;
      await new Promise<void>((r) => (finish = r));
      return { applied: false, tileCount: 0 };
    }),
  };
  const pending = prepareReviewExportSourceSampling({
    enhancer: model,
    scene,
    output: { width: 64, height: 36 },
    sample: { draw: vi.fn() },
    sourceTime: 0,
    resultTime: 0,
    signal: controller.signal,
  });
  await vi.waitFor(() => expect(model.withEnhancedRegion).toHaveBeenCalledOnce());
  controller.abort();
  expect(source!.width).toBe(32);
  finish();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(source!.width).toBe(0);
});
it('keeps logical 3D source rectangles separate from dense body and sharp-lens raster storage', async () => {
  const model = enhancer(),
    camera = createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 10 });
  camera.enter.duration = camera.exit.duration = 0;
  camera.transform.scale = 2;
  camera.perspective = { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: 25 };
  const lens = createQuickEditZoomRegion({ id: 'lens', at: 0, duration: 10 });
  lens.enter.duration = lens.exit.duration = 0;
  lens.spotlight = {
    ...createQuickEditSpotlight(),
    effect: 'magnify',
    magnification: 2,
    lensOptics: 'flat',
  };
  const value = { ...scene, zoomRegions: [camera, lens] },
    canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const sample = {
    draw: (context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
      context.fillStyle = '#00ff00';
      context.fillRect(x, y, w, h);
    },
  };
  const prepared = await prepareReviewExportSourceSampling({
    enhancer: model,
    scene: value,
    output: canvas,
    sample,
    sourceTime: 1,
    resultTime: 1,
    signal: new AbortController().signal,
  });
  const draw = vi.fn();
  const renderer = {
    surface: (_role: string, width: number, height: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return { canvas, context: canvas.getContext('2d')! };
    },
    draw,
  } as unknown as ReviewSpatialRenderer;
  try {
    paintLegacyExportReference({
      scene: value,
      context: canvas.getContext('2d')!,
      canvas,
      sample,
      resultTime: 1,
      sourceTime: 1,
      spatialRenderer: renderer,
      scratch: null,
      blurEnabled: false,
      exportSampling: prepared!,
    });
    const requests = draw.mock.calls.map(
      (call) =>
        call[1] as {
          source: HTMLCanvasElement;
          sourceRect: { width: number; height: number };
          projection?: readonly number[];
        }
    );
    expect(requests.some((r) => r.source.width > r.sourceRect.width)).toBe(true);
    expect(requests.some((r) => r.projection !== undefined)).toBe(true);
    const allocation = reviewExportSamplingAllocation(prepared!.plan, canvas, value.background);
    expect(allocation.active).toBe(true);
    for (const r of requests) {
      expect(r.source.width).toBeGreaterThan(0);
      expect(r.source.width).toBeLessThanOrEqual(
        Math.max(allocation.plane.width, allocation.overlay.width)
      );
      expect(r.source.height).toBeLessThanOrEqual(
        Math.max(allocation.plane.height, allocation.overlay.height)
      );
      expect(r.sourceRect.width).toBeGreaterThan(0);
    }
  } finally {
    prepared!.dispose();
  }
});

it('declares density-scaled expanded click overlay dimensions used by spatial painting', async () => {
  const output = document.createElement('canvas');
  output.width = 320;
  output.height = 180;
  const sourceSize = { width: 640, height: 360 };
  const value = {
    ...scene,
    sourceSize,
    windowHeader: { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: '' },
    zoomRegions: [
      {
        ...createQuickEditZoomRegion({ id: 'tilt', at: 0, duration: 8, endMax: 8 }),
        enter: { type: 'none' as const, duration: 0 },
        exit: { type: 'none' as const, duration: 0 },
        perspective: { enabled: true, rotateX: 12, rotateY: -18, rotateZ: 5, strength: 0.7 },
      },
    ],
    clickCues: [
      {
        settings: {
          ...REVIEW_CLICK_DEFAULT,
          effect: 'magnify' as const,
          lensOptics: 'optical' as const,
          magnification: 2,
          radius: 120,
        },
        point: { x: 0.5, y: 0.025 },
        anchor: 1,
        start: 0,
        end: 2,
      },
    ],
  };
  const plan = planReviewExportSource({
    identity: { sourceKey: {}, sourceTime: 1, passTime: 1, sourceSize },
    scene: value,
    output,
    resultTime: 1,
  });
  const allocation = reviewExportSamplingAllocation(plan, output, value.background);
  const draw = vi.fn();
  const renderer = {
    surface: (_role: string, width: number, height: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return { canvas, context: canvas.getContext('2d')! };
    },
    draw,
  } as unknown as ReviewSpatialRenderer;
  const model = enhancer();
  const prepared = await prepareReviewExportSourceSampling({
    enhancer: model,
    scene: value,
    output,
    sample: { timestamp: 1, draw: vi.fn() },
    sourceTime: 1,
    resultTime: 1,
    signal: new AbortController().signal,
  });
  try {
    expect(prepared).not.toBeNull();
    paintLegacyExportReference({
      scene: value,
      context: output.getContext('2d')!,
      canvas: output,
      sample: { draw: vi.fn() },
      resultTime: 1,
      sourceTime: 1,
      spatialRenderer: renderer,
      scratch: null,
      blurEnabled: false,
      exportSampling: prepared!,
    });
    const overlay = draw.mock.calls.at(-1)![1];
    expect(overlay.sharp).toBe(true);
    expect(overlay.sourceRect.y).toBeLessThan(0);
    expect(allocation.overlay).toEqual({
      width: overlay.source.width,
      height: overlay.source.height,
    });
    expect(allocation.overlay.height).toBeGreaterThan(
      Math.ceil(output.height * plan.overlayDensity)
    );
  } finally {
    prepared?.dispose();
  }
});

// Frozen historical painter: sampling pixel proof only; production uses render-preview.
interface ReviewRenderScene {
  sourceSize: { width: number; height: number };
  baseCanvas?: { width: number; height: number };
  windowHeader?: QuickEditAdvancedState['windowHeader'];
  background: QuickEditAdvancedState['background'];
  comments: readonly CanvasCommentExport[];
  clickCues?: readonly ReviewClickCue[] | undefined;
  zoomRegions: readonly QuickEditZoomRegion[];
  sceneScale?: number;
  headerImage?: CanvasImageSource | null;
  image: ImageBitmap | null;
}

function paintLegacyExportReference({
  scene,
  context,
  canvas,
  sample,
  resultTime,
  sourceTime,
  spatialRenderer,
  scratch,
  blurEnabled,
  exportSampling,
}: {
  scene: Readonly<ReviewRenderScene>;
  context: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  sample: Pick<ReviewTransitionSample, 'draw'>;
  resultTime: number;
  sourceTime: number;
  spatialRenderer: ReviewSpatialRenderer | undefined;
  scratch: HTMLCanvasElement | null;
  blurEnabled: boolean;
  exportSampling?: ReviewExportSamplingFrame;
}) {
  const camera =
    exportSampling?.plan.camera ??
    evaluateQuickEditCameraAtTime(scene.zoomRegions, resultTime, {
      source: scene.sourceSize,
      canvas: scene.baseCanvas ?? canvas,
      background: scene.background,
      windowHeader: scene.windowHeader,
      output: canvas,
    });
  const layout =
    exportSampling?.plan.layout ??
    computeQuickEditSceneLayout({
      output: canvas,
      source: scene.sourceSize,
      canvas: scene.baseCanvas ?? canvas,
      windowHeader: scene.windowHeader,
      background: scene.background,
      camera,
    });
  const burned = scene.comments.filter(
    (comment) => comment.renderToVideo && isCanvasCommentVisibleAt(comment, sourceTime)
  );
  const magnify = evaluateReviewClicks(scene.clickCues ?? [], resultTime).some(
    (click) => (click.lens?.scale ?? 1) > 1
  );
  const frameArgs: Parameters<typeof drawReviewSceneFrame>[1] = {
    spatialRenderer,
    canvas,
    layout,
    background: scene.background,
    image: scene.image,
    headerImage: scene.headerImage,
    sample: sample,
    deferComments: true,
    comments: burned,
    sourceTime: sourceTime,
    currentTime: resultTime,
    cameraScale: camera.scale,
    ...(exportSampling ? { exportSampling: { frame: exportSampling } } : {}),
    motionBlur: exportSampling
      ? exportSampling.plan.exposures
      : blurEnabled
        ? quickEditMotionBlurCameras(scene.zoomRegions, resultTime, {
            source: scene.sourceSize,
            canvas: scene.baseCanvas ?? canvas,
            background: scene.background,
            windowHeader: scene.windowHeader,
            output: canvas,
          })
        : undefined,
    sceneScale: scene.sceneScale ?? 1,
    windowRasterBacking: magnify
      ? reviewWindowRasterBacking({
          windowRect: layout.windowRect,
          sourceWidth: scene.sourceSize.width * (layout.sourceCrop?.width ?? 1),
          magnify,
        })
      : undefined,
    drawOverlays: (windowRaster) =>
      drawReviewSceneOverlays({
        scene: {
          canvas,
          layout,
          background: scene.background,
          image: scene.image,
          sample: sample,
          comments: burned,
          sourceTime: sourceTime,
          sceneScale: scene.sceneScale ?? 1,
        },
        renderer: spatialRenderer,
        context,
        canvas,
        spotlightScratch: scratch,
        regions: scene.zoomRegions,
        globalResultTime: resultTime,
        cameraScale: camera.scale,
        sourceWidth: scene.sourceSize.width,
        clicks: scene.clickCues,
        windowRaster,
        ...(exportSampling
          ? {
              exportSampling,
              sharpPaint: (
                target: CanvasRenderingContext2D,
                lens: ReviewExportSamplingFrame['plan']['lenses'][number]
              ) => drawReviewExportSharpStage(target, frameArgs, exportSampling, lens),
            }
          : {}),
      }),
  };
  drawReviewSceneFrame(context, frameArgs);
}

it('accounts simultaneous transition endpoint sources in one retained budget', async () => {
  const budget = createPreparedSourceBudget();
  const model = enhancer();
  const sample = { timestamp: 1, draw: vi.fn() };
  const args = {
    enhancer: model,
    budget,
    scene,
    output: { width: 64, height: 36 },
    sample,
    sourceTime: 1,
    resultTime: 1,
    signal: new AbortController().signal,
  };
  const first = await prepareReviewExportSourceSampling(args);
  const one = budget.snapshot();
  const second = await prepareReviewExportSourceSampling({
    ...args,
    sample: { ...sample, timestamp: 2 },
  });
  expect(budget.snapshot()).toEqual({ bytes: one.bytes * 2, entries: one.entries * 2 });
  expect(one.bytes).toBeGreaterThan(0);
  first!.dispose();
  expect(budget.snapshot()).toEqual(one);
  expect(second!.sampling.sourceTime).toBe(2);
  second!.dispose();
  expect(budget.snapshot()).toEqual({ bytes: 0, entries: 0 });
});

function createSpatialZoomBlurSamplingFixture(pose: {
  start: { rotateX: number; rotateY: number; strength: number };
  end: { rotateX: number; rotateY: number; strength: number };
}) {
  const sourceSize = { width: 1904, height: 984 };
  const output = { width: 1904, height: 1072 };
  const spatial = createQuickEditZoomRegion({ id: 'spatial-3d', at: 21.974, duration: 8.458 });
  spatial.effect = '3d';
  spatial.enter = { type: 'none', duration: 0 };
  spatial.exit = { type: 'none', duration: 0 };
  spatial.perspective = {
    ...DEFAULT_CAMERA_PERSPECTIVE,
    enabled: true,
    ...pose.start,
  };
  spatial.spatialMotion = {
    enabled: true,
    easing: 'linear',
    end: {
      ...DEFAULT_CAMERA_PERSPECTIVE,
      enabled: true,
      ...pose.end,
    },
  };
  const zoom = createQuickEditZoomRegion({ id: 'zoom-blur', at: 24.01, duration: 4.558 });
  zoom.enter = { type: 'none', duration: 0 };
  zoom.exit = { type: 'none', duration: 0 };
  zoom.transform = { scale: 1.5, centerX: 0.5, centerY: 0.5 };
  zoom.keys = [
    {
      id: 'k0',
      family: 'zoom',
      at: 0.526257,
      transition: 'ease-in-out',
      transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      motionBlur: { enabled: true, strength: 0.5 },
    },
    {
      id: 'k1',
      family: 'zoom',
      at: 0.934,
      transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    },
  ];
  return {
    sourceSize,
    output,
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
    sourceTime: 28.9833,
    resultTime: 27.991,
  };
}

it('prepares 3D and 1.5x zoom motion blur with five exposures within 128 MiB', async () => {
  const fixture = createSpatialZoomBlurSamplingFixture({
    start: { rotateX: 26.97, rotateY: -13.14, strength: 0.5 },
    end: { rotateX: 14.43, rotateY: 45.72, strength: 0.5 },
  });
  const budget = createPreparedSourceBudget();
  const model = enhancer();
  const prepared = await prepareReviewExportSourceSampling({
    enhancer: model,
    budget,
    scene: fixture.scene,
    output: fixture.output,
    sample: { timestamp: fixture.sourceTime, draw: vi.fn() },
    sourceTime: fixture.sourceTime,
    resultTime: fixture.resultTime,
    signal: new AbortController().signal,
  });
  expect(prepared).not.toBeNull();
  try {
    expect(prepared!.plan.layout.spatial).toBeDefined();
    expect(prepared!.plan.exposures).toHaveLength(5);
    expect(model.withEnhancedRegion).toHaveBeenCalledOnce();
    const shared = model.withEnhancedRegion.mock.calls[0]![0];
    const usage = budget.snapshot();
    expect(usage.bytes).toBeGreaterThan(0);
    expect(usage.bytes).toBeLessThanOrEqual(EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes);
    expect(usage.entries).toBeGreaterThan(0);
    expect(usage.entries).toBeLessThanOrEqual(
      EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterEntries
    );
    for (const [index, exposure] of prepared!.plan.exposures.entries()) {
      const demandRoi = shared.roi;
      const original = exposure.body.originalPixelROI;
      expect(demandRoi.x).toBeLessThanOrEqual(original.x);
      expect(demandRoi.y).toBeLessThanOrEqual(original.y);
      expect(demandRoi.x + demandRoi.width).toBeGreaterThanOrEqual(
        original.x + original.width - 1e-6
      );
      expect(demandRoi.y + demandRoi.height).toBeGreaterThanOrEqual(
        original.y + original.height - 1e-6
      );
      expect(shared.targetSize.width / demandRoi.width).toBeGreaterThanOrEqual(
        exposure.body.targetRasterSize.width / original.width - 1e-9
      );
      expect(shared.targetSize.height / demandRoi.height).toBeGreaterThanOrEqual(
        exposure.body.targetRasterSize.height / original.height - 1e-9
      );
      expect(demandRoi.width).toBeLessThan(fixture.sourceSize.width);
      expect(demandRoi.height).toBeLessThan(fixture.sourceSize.height);
      const tiles: Array<{
        imageWidth: number;
        imageHeight: number;
        physicalWidth: number;
        physicalHeight: number;
        roi: { x: number; y: number; width: number; height: number };
      }> = [];
      expect(
        prepared!.sampling.visitPreparedTiles(`body:${index}`, (tile) => {
          tiles.push({
            imageWidth: tile.image.width,
            imageHeight: tile.image.height,
            physicalWidth: tile.physicalSourceRect.width,
            physicalHeight: tile.physicalSourceRect.height,
            roi: tile.originalPixelROI,
          });
        })
      ).toBe(true);
      expect(tiles.length).toBeGreaterThan(0);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const tile of tiles) {
        expect(tile.imageWidth).toBeGreaterThan(0);
        expect(tile.imageHeight).toBeGreaterThan(0);
        expect(tile.imageWidth).toBe(tile.physicalWidth);
        expect(tile.imageHeight).toBe(tile.physicalHeight);
        expect(tile.physicalWidth * tile.physicalHeight).toBeLessThanOrEqual(
          EFFECT_RUNTIME_RESOURCE_LIMITS.maxOutputPixels
        );
        expect(tile.roi.x).toBeGreaterThanOrEqual(demandRoi.x - 1e-6);
        expect(tile.roi.y).toBeGreaterThanOrEqual(demandRoi.y - 1e-6);
        expect(tile.roi.x + tile.roi.width).toBeLessThanOrEqual(
          demandRoi.x + demandRoi.width + 1e-6
        );
        expect(tile.roi.y + tile.roi.height).toBeLessThanOrEqual(
          demandRoi.y + demandRoi.height + 1e-6
        );
        minX = Math.min(minX, tile.roi.x);
        minY = Math.min(minY, tile.roi.y);
        maxX = Math.max(maxX, tile.roi.x + tile.roi.width);
        maxY = Math.max(maxY, tile.roi.y + tile.roi.height);
      }
      expect(minX).toBeCloseTo(demandRoi.x, 6);
      expect(minY).toBeCloseTo(demandRoi.y, 6);
      expect(maxX - minX).toBeCloseTo(demandRoi.width, 6);
      expect(maxY - minY).toBeCloseTo(demandRoi.height, 6);
    }
  } finally {
    prepared!.dispose();
  }
  expect(budget.snapshot()).toEqual({ bytes: 0, entries: 0 });
  expect(() => prepared!.sampling.visitPreparedTiles('body:0', vi.fn())).toThrow('disposed');
});

it('refuses over-budget 3D motion blur without retaining resources or calling the backend', async () => {
  const fixture = createSpatialZoomBlurSamplingFixture({
    start: { rotateX: 22, rotateY: 42, strength: 0.7 },
    end: { rotateX: 16, rotateY: 46, strength: 0.7 },
  });
  const plan = planReviewExportSource({
    identity: {
      sourceKey: {},
      sourceTime: fixture.sourceTime,
      passTime: fixture.resultTime,
      sourceSize: fixture.sourceSize,
    },
    scene: fixture.scene,
    output: fixture.output,
    resultTime: fixture.resultTime,
  });
  expect(plan.layout.spatial).toBeDefined();
  expect(plan.exposures).toHaveLength(5);
  const budget = createPreparedSourceBudget();
  // The merged source now fits on its own. Model a simultaneous retained endpoint.
  const release = budget.reserveBytes(110 * 1024 * 1024);
  const model = enhancer();
  await expect(
    prepareReviewExportSourceSampling({
      enhancer: model,
      budget,
      scene: fixture.scene,
      output: fixture.output,
      sample: { timestamp: fixture.sourceTime, draw: vi.fn() },
      sourceTime: fixture.sourceTime,
      resultTime: fixture.resultTime,
      signal: new AbortController().signal,
    })
  ).rejects.toBeInstanceOf(EffectRuntimeResourceError);
  expect(budget.snapshot()).toEqual({ bytes: 110 * 1024 * 1024, entries: 0 });
  release();
  expect(budget.snapshot()).toEqual({ bytes: 0, entries: 0 });
  expect(model.withEnhancedRegion).not.toHaveBeenCalled();
});
