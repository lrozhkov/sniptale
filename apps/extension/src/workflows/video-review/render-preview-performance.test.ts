import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import type {
  EffectRuntimeFrameResult,
  EffectRuntimeRenderCommand,
} from '../../contracts/effect-runtime/types';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import * as graphics from '../../features/video/composition/draw/annotation-graphics';
import {
  createReviewRectangle,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import { legacyReviewTextAppearance } from '../../features/video/review/annotation-effects/text-appearance';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { createCanvasComment } from '../../features/video/review/comments';
import {
  addReviewTextFragment,
  createReviewCaptionSettings,
  createReviewTextDocument,
} from '../../features/video/review/text-document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewPreviewRenderer } from './render-preview';
import { reviewPresentedGeometry } from './gpu-preview-geometry';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  createPreviewRenderResources,
  PreviewRenderResourceError,
} from './preview-render-resources';
import { resolvePreviewRenderAllocation } from './preview-render-allocation';

const io = vi.hoisted(() => ({
  order: [] as string[],
  frame: vi.fn(),
  cameraPlan: vi.fn(),
  cameraPlanPrepare: vi.fn(),
  overlays: vi.fn(),
  webcam: vi.fn(),
  keys: vi.fn(),
  blackout: vi.fn(),
  transition: vi.fn(),
  watermark: vi.fn(),
  header: vi.fn(),
  spatial: vi.fn(),
  background: vi.fn(),
  captionPreparation: vi.fn(),
  textFonts: vi.fn(),
  libraryFonts: vi.fn(),
  gpu: vi.fn(),
}));
vi.mock('../fonts/prepare', () => ({
  prepareLibraryFonts: io.libraryFonts,
  getPreparedFont: () => ({ minWeight: 100, maxWeight: 900, italic: false }),
}));
vi.mock('../../features/video/review/advanced/camera-plan-preparation', async (original) => {
  const actual =
    await original<typeof import('../../features/video/review/advanced/camera-plan-preparation')>();
  return {
    ...actual,
    prepareReviewCameraPlans: (...args: Parameters<typeof actual.prepareReviewCameraPlans>) => {
      io.cameraPlanPrepare(...args);
      return actual.prepareReviewCameraPlans(...args);
    },
  };
});
vi.mock('../../features/video/composition/draw/annotation-text-fonts', async (original) => {
  const actual =
    await original<typeof import('../../features/video/composition/draw/annotation-text-fonts')>();
  return {
    ...actual,
    prepareReviewAnnotationTextFonts: (
      ...args: Parameters<typeof actual.prepareReviewAnnotationTextFonts>
    ) => {
      io.textFonts(...args);
      return actual.prepareReviewAnnotationTextFonts(...args);
    },
  };
});
vi.mock('../../features/video/composition/motion/follow-cursor', async (original) => {
  const actual =
    await original<typeof import('../../features/video/composition/motion/follow-cursor')>();
  return {
    ...actual,
    planWorkingZoneCamera: (...args: Parameters<typeof actual.planWorkingZoneCamera>) => {
      io.cameraPlan();
      return actual.planWorkingZoneCamera(...args);
    },
  };
});
vi.mock('./render-captions', async (original) => {
  const actual = await original<typeof import('./render-captions')>();
  return {
    ...actual,
    prepareReviewCaptions: (...args: Parameters<typeof actual.prepareReviewCaptions>) => {
      io.captionPreparation(...args);
      return actual.prepareReviewCaptions(...args);
    },
  };
});
vi.mock('../../features/video/composition/canvas/gpu-preview', async (original) => ({
  ...(await original<typeof import('../../features/video/composition/canvas/gpu-preview')>()),
  createGpuPreviewRenderer: io.gpu,
}));
vi.mock('./scene-frame', () => ({ drawReviewSceneFrame: io.frame }));
vi.mock('./render-scene-overlays', () => ({ drawReviewSceneOverlays: io.overlays }));
vi.mock('./render-webcam', () => ({ drawReviewWebcam: io.webcam }));
vi.mock('./render-key-animation', () => ({ drawReviewKeys: io.keys }));
vi.mock('./cut-transition-frames', async (original) => ({
  ...(await original<typeof import('./cut-transition-frames')>()),
  paintReviewCutTransition: io.transition,
  paintReviewCutBlackout: io.blackout,
}));
vi.mock('../../features/video/composition/canvas/watermark', () => ({
  createWatermarkRenderer: io.watermark,
  measureWatermark: async (...args: unknown[]) => ({
    cache: null,
    source: null,
    paint: (assets: unknown) => io.watermark(args[0], args[1], assets, args[2], args[3]),
  }),
}));
vi.mock('./window-header', async (original) => ({
  ...(await original<typeof import('./window-header')>()),
  loadReviewWindowHeader: io.header,
  reviewWindowHeaderUrl: () => 'local-header',
}));
vi.mock('../../features/video/composition/canvas/spatial-renderer', () => ({
  createReviewSpatialRenderer: io.spatial,
}));
vi.mock('./scene-background', () => ({ createReviewBackgroundPainter: io.background }));

const size = { width: 1920, height: 1080 };
const dimensions = { canonical: size, backing: { width: 640, height: 360 } };
function scene(): Parameters<ReturnType<typeof createReviewPreviewRenderer>['prepare']>[0] {
  return {
    source: { ...size },
    background: { enabled: false },
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };
}
function frame(): Parameters<ReturnType<typeof createReviewPreviewRenderer>['render']>[1] {
  return {
    generation: 7,
    sourceTime: 1,
    resultTime: 2,
    source: { timestamp: 0.98, backing: dimensions.backing, draw: vi.fn() },
  };
}
function setup(refuseBackdrop = false) {
  const leases: { release: ReturnType<typeof vi.fn>; context: CanvasRenderingContext2D }[] = [];
  const reservations: ReturnType<typeof vi.fn>[] = [];
  const resources: RenderResources = {
    canvas: vi.fn((role, bounds) => {
      if (refuseBackdrop && role === 'graphics-backdrop') throw new PreviewRenderResourceError();
      const context = {
        globalAlpha: 1,
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        clearRect: vi.fn(),
        scale: vi.fn(),
        drawImage: vi.fn(),
        fillRect: vi.fn(() => io.order.push('outer-fade')),
        measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
        beginPath: vi.fn(),
        rotate: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        quadraticCurveTo: vi.fn(),
        closePath: vi.fn(),
        arc: vi.fn(),
        stroke: vi.fn(),
        strokeText: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        fillText: vi.fn(() => io.order.push('captions')),
      } as unknown as CanvasRenderingContext2D;
      const release = vi.fn();
      leases.push({ release, context });
      return { canvas: { ...bounds } as HTMLCanvasElement, context, release };
    }),
    bytes: vi.fn(() => {
      const release = vi.fn();
      reservations.push(release);
      return { release };
    }),
  };
  return { resources, leases, reservations };
}

beforeEach(() => {
  io.order.length = 0;
  io.frame.mockImplementation((_context, request) => {
    io.order.push('scene');
    request.drawOverlays?.(null);
  });
  io.overlays.mockImplementation(() => io.order.push('overlays'));
  io.webcam.mockImplementation(() => io.order.push('webcam'));
  io.keys.mockImplementation(() => io.order.push('keys'));
  io.blackout.mockImplementation(() => io.order.push('blackout'));
  io.transition.mockImplementation(() => io.order.push('transition'));
  io.watermark.mockImplementation(async () => ({
    bounds: { x: 1, y: 1, width: 10, height: 10 },
    draw: () => io.order.push('watermark'),
    dispose: vi.fn(),
  }));
  io.background.mockImplementation(() => ({ draw: vi.fn(), dispose: vi.fn() }));
  io.spatial.mockImplementation(() => ({ dispose: vi.fn() }));
  io.header.mockResolvedValue({ width: 640, height: 30, close: vi.fn() });
  vi.stubGlobal('document', {
    fonts: { ready: Promise.resolve(), load: vi.fn(async () => [{ status: 'loaded' }]) },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function graphicsGesture(count: number) {
  const shapeClips = Array.from({ length: count }, (_, order) => {
    const shape = createReviewRectangle(0, 4, order);
    return order === 2 ? switchReviewShape(shape, 'arrow') : shape;
  }).filter((clip) => clip.order !== 1);
  const textClips = count > 1 ? [createReviewAnnotationTextClip('fixed', 'Title', 0, 4, 1)] : [];
  const lane = { enabled: true, instances: [], shapeClips, textClips };
  const annotationEffects = { segments: buildReviewTimeMap(4, []), snapshots: [], lane };
  const baseline = { ...scene(), annotationEffects };
  function move(x: number) {
    return {
      ...baseline,
      annotationEffects: {
        ...annotationEffects,
        lane: { ...lane, shapeClips: shapeClips.map((clip) => ({ ...clip, x })) },
      },
    };
  }
  return { baseline, move };
}

it.each([1, 5, 20])(
  'reuses one clean paused canvas behind %i ordered graphics and redraws the exact frame',
  async (count) => {
    const { resources, leases } = setup();
    const paint = vi.spyOn(graphics, 'drawReviewGraphic');
    const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
    const { baseline, move } = graphicsGesture(count);
    const signal = new AbortController().signal;
    const captured = frame();
    captured.source.pausedSampleIdentity = {};
    captured.source.videoFrame = vi.fn();
    captured.source.prepare = vi.fn(async () => {});
    (await renderer.prepare(baseline, dimensions, signal)).release();
    const plans = io.cameraPlanPrepare.mock.calls.length;
    for (const x of [0.1, 0.3]) {
      const prepared = renderer.prepareGraphicsMove(baseline, move(x), dimensions, signal)!;
      expect(prepared.allocationAssets.graphicsBackdrop).toEqual(dimensions.backing);
      const output = await renderer.render(prepared, captured);
      expect(output.sceneGeneration).toBe(prepared.generation);
      expect(paint.mock.calls.map(([, clip]) => clip.order)).toEqual(
        Array.from({ length: count }, (_, index) => index)
      );
      for (const [, clip] of paint.mock.calls) {
        if ('kind' in clip) expect(clip.frame.x).toBeCloseTo(x);
        else expect(clip.id).toBe('fixed');
      }
      paint.mockClear();
      output.release();
      prepared.release();
    }
    expect(io.frame).toHaveBeenCalledOnce();
    expect(captured.source.prepare).toHaveBeenCalledOnce();
    expect(captured.source.videoFrame).not.toHaveBeenCalled();
    expect(io.cameraPlanPrepare).toHaveBeenCalledTimes(plans);
    expect(io.overlays.mock.calls[0]![0].annotationText.includeViewport).toBe(false);
    const allocations = vi.mocked(resources.canvas);
    const backdrop = allocations.mock.calls.findIndex(([role]) => role === 'graphics-backdrop');
    expect(leases[backdrop]!.context.drawImage).toHaveBeenCalledOnce();
    expect(leases.at(-1)!.context.drawImage).toHaveBeenCalledWith(
      allocations.mock.results[backdrop]!.value.canvas,
      0,
      0
    );
    expect(leases[backdrop]!.release).not.toHaveBeenCalled();
    const exact = await renderer.prepare(move(0.3), dimensions, signal);
    expect(leases[backdrop]!.release).toHaveBeenCalledOnce();
    expect(exact.allocationAssets.graphicsBackdrop).toBeUndefined();
    (await renderer.render(exact, captured)).release();
    expect(io.frame).toHaveBeenCalledTimes(2);
    expect(io.overlays.mock.calls[1]![0].annotationText.includeViewport).toBe(true);
    exact.release();
    renderer.dispose();
    expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
  }
);

it('invalidates paused pixels on source, project time and camera changes', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const { baseline, move } = graphicsGesture(1);
  baseline.sourceFilters = { version: 1, filters: [createSourceImageFilter('grain', 'grain')] };
  const signal = new AbortController().signal;
  (await renderer.prepare(baseline, dimensions, signal)).release();
  const prepared = renderer.prepareGraphicsMove(baseline, move(0.2), dimensions, signal)!;
  const captured = frame();
  const draw = async () => (await renderer.render(prepared, captured)).release();
  captured.source.pausedSampleIdentity = {};
  await draw();
  captured.source.pausedSampleIdentity = {};
  await draw();
  captured.resultTime += 0.1;
  await draw();
  captured.sourceTime += 0.1;
  await draw();
  captured.cameraTransform = { scale: 1.2, centerX: 0.5, centerY: 0.5 };
  await draw();
  delete captured.source.pausedSampleIdentity;
  await draw();
  await draw();
  expect(io.frame).toHaveBeenCalledTimes(7);
  expect(io.frame.mock.calls[2]![1]).toMatchObject({
    sourceFilters: baseline.sourceFilters,
    currentTime: 2.1,
  });
  expect(io.overlays.mock.calls.at(-1)![0].annotationText.includeViewport).toBe(true);
  prepared.release();
  renderer.dispose();
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('reclaims the paused backdrop on every commit and resumes playback with two surfaces', async () => {
  const f = setup();
  const bytes = dimensions.backing.width * dimensions.backing.height * 4;
  const limits = (count: number) => ({
    maximumManagedBytes: count * bytes,
    maximumCanvases: count,
  });
  const resources = createPreviewRenderResources({
    ...limits(2),
    createCanvas: () => {
      const lease = f.resources.canvas('test', { width: 1, height: 1 });
      return Object.assign(lease.canvas, { getContext: () => lease.context });
    },
  });
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const signal = new AbortController().signal;
  const captured = frame();
  captured.source.pausedSampleIdentity = {};
  const { baseline, move } = graphicsGesture(1);
  let current = baseline;
  const ready = await renderer.prepare(current, dimensions, signal);
  let front = await renderer.render(ready, captured);
  ready.release();
  for (const x of [0.1, 0.3, 0.4]) {
    resources.replaceLimits(limits(3));
    const draft = move(x);
    const prepared = renderer.prepareGraphicsMove(current, draft, dimensions, signal)!;
    const preview = await renderer.render(prepared, captured);
    prepared.release();
    front.release();
    current = draft;
    const exact = await renderer.prepare(current, dimensions, signal);
    resources.replaceLimits(limits(2));
    front = await renderer.render(exact, { ...captured, playback: true });
    expect(front.canvas).not.toBe(preview.canvas);
    preview.release();
    exact.release();
    expect(resources.counters.peakManagedBytes).toBe(3 * bytes);
    expect(resources.counters.managedBytes).toBe(2 * bytes);
  }
  front.release();
  renderer.dispose();
  resources.dispose();
  expect(resources.counters.managedBytes).toBe(0);
});

it('cancels a pending source without retaining or publishing its stale backdrop', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const { baseline, move } = graphicsGesture(1);
  const signal = new AbortController().signal;
  (await renderer.prepare(baseline, dimensions, signal)).release();
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const captured = frame();
  captured.source.pausedSampleIdentity = {};
  captured.source.prepare = () => {
    started.resolve();
    return gate.promise;
  };
  const controller = new AbortController();
  const stale = renderer.prepareGraphicsMove(baseline, move(0.1), dimensions, controller.signal)!;
  const pending = renderer.render(stale, captured, controller.signal);
  await started.promise;
  controller.abort();
  const latest = renderer.prepareGraphicsMove(baseline, move(0.4), dimensions, signal)!;
  gate.resolve();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.frame).not.toHaveBeenCalled();
  (await renderer.render(latest, captured)).release();
  expect(io.frame).toHaveBeenCalledOnce();
  latest.release();
  renderer.dispose();
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('refuses dependent or incompatible graphics and discards a superseded pose', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const { baseline, move } = graphicsGesture(5);
  const signal = new AbortController().signal;
  (await renderer.prepare(baseline, dimensions, signal)).release();
  const prepare = (draft: ReturnType<typeof scene>) =>
    renderer.prepareGraphicsMove(baseline, draft, dimensions, signal);
  const draft = move(0.5);
  const shape = draft.annotationEffects.lane.shapeClips[0]!;
  shape.layerStyle = { blend: 'screen' };
  expect(prepare(draft)).toBeNull();
  delete shape.layerStyle;
  shape.sourceX = 0.1;
  expect(prepare(draft)).toBeNull();
  delete shape.sourceX;
  shape.order = 9;
  expect(prepare(draft)).toBeNull();
  const changedText = move(0.2);
  changedText.annotationEffects.lane.textClips = changedText.annotationEffects.lane.textClips.map(
    (clip) => ({ ...clip, text: 'Changed' })
  );
  expect(prepare(changedText)).toBeNull();
  expect(prepare({ ...move(0.2), source: dimensions.backing })).toBeNull();
  expect(renderer.prepareGraphicsMove({ ...baseline }, move(0.2), dimensions, signal)).toBeNull();
  expect(
    renderer.prepareGraphicsMove(baseline, move(0.2), { ...dimensions, backing: size }, signal)
  ).toBeNull();
  const previous = prepare(move(0.2))!;
  const latest = prepare(move(0.4))!;
  await expect(renderer.render(previous, frame())).rejects.toThrow('stale');
  (await renderer.render(latest, frame())).release();
  expect(io.frame).toHaveBeenCalledOnce();
  previous.release();
  latest.release();
  renderer.dispose();
});

it('keeps painting viewport graphics if clean canvas admission is refused', async () => {
  const { resources } = setup(true);
  const paint = vi.spyOn(graphics, 'drawReviewGraphic');
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const { baseline, move } = graphicsGesture(1);
  const signal = new AbortController().signal;
  const captured = frame();
  captured.source.pausedSampleIdentity = {};
  (await renderer.prepare(baseline, dimensions, signal)).release();
  for (const x of [0.2, 0.3]) {
    const prepared = renderer.prepareGraphicsMove(baseline, move(x), dimensions, signal)!;
    (await renderer.render(prepared, captured)).release();
    prepared.release();
  }
  expect(io.frame).toHaveBeenCalledTimes(2);
  expect(paint).toHaveBeenCalledTimes(2);
  renderer.dispose();
});

it('does not traverse immutable camera trajectories again for the next preview frame', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const input = scene();
  const region = createQuickEditZoomRegion({ id: 'camera-cache', at: 0 });
  const readScale = vi.fn(() => 1.25);
  Object.defineProperty(region.transform, 'scale', { enumerable: true, get: readScale });
  input.zoomRegions = [region];
  const first = await renderer.prepare(input, dimensions, new AbortController().signal);
  const reads = readScale.mock.calls.length;
  expect(reads).toBeGreaterThan(0);
  const next = await renderer.prepare({ ...input }, dimensions, new AbortController().signal);
  expect(next.generation).toBe(first.generation);
  expect(readScale).toHaveBeenCalledTimes(reads);
  renderer.dispose();
});

it('prepares follow-camera plans before playback reaches an effect', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const region = createQuickEditZoomRegion({ id: 'later-follow', at: 5, duration: 3 });
  region.cursorFocus = {
    scene: { source: size, background: { enabled: false } },
    path: {
      version: 1,
      mode: 'follow',
      smoothing: 0.5,
      sensitivity: 0.5,
      gapPolicy: 'hold',
      segments: [
        {
          id: 'path',
          binding: { kind: 'project' },
          start: 0,
          end: 10,
          keys: [{ id: 'point', time: 0, x: 0.5, y: 0.5, anchor: 'manual', interpolation: 'hold' }],
        },
      ],
    },
  };
  const input = { ...scene(), zoomRegions: [region] };
  const prepared = await renderer.prepare(input, dimensions, new AbortController().signal);
  expect(region.perspective).toBeUndefined();
  expect(region.cursorComposition?.mode).toBe('orbit');
  expect(io.spatial).toHaveBeenCalledOnce();
  expect(io.cameraPlan).toHaveBeenCalled();
  const count = io.cameraPlan.mock.calls.length;
  (await renderer.render(prepared, { ...frame(), resultTime: 6 })).release();
  expect(io.cameraPlan).toHaveBeenCalledTimes(count);
  renderer.dispose();
});

it('awaits captured source normalization before composing the publication', async () => {
  const { resources } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const prepared = await renderer.prepare(scene(), dimensions, new AbortController().signal);
  const captured = frame();
  const prepare = vi.fn(async () => {
    io.order.push('source-ready');
  });
  captured.source.prepare = prepare;
  io.frame.mockImplementationOnce(() => {
    expect(io.order).toContain('source-ready');
  });
  const completed = await renderer.render(prepared, captured);
  expect(prepare).toHaveBeenCalledOnce();
  completed.release();
  prepared.release();
  renderer.dispose();
});

it('composes video, 3D, depth and temporal exposure on GPU before source normalization', async () => {
  vi.stubGlobal('navigator', { gpu: {} });
  const bitmap = { close: vi.fn() };
  const gpuRender = vi.fn(async () => bitmap);
  io.gpu.mockResolvedValue({ render: gpuRender, dispose: vi.fn(), allocatedBytes: 0 });
  const { resources, leases } = setup();
  const owner = createReviewPreviewRenderer({ resources });
  const region = createQuickEditZoomRegion({ id: 'gpu-camera', at: 0, duration: 4 });
  region.transform.scale = 1.5;
  region.enter.duration = 2;
  region.motionBlur = { enter: { enabled: true, strength: 1 } };
  region.perspective = { enabled: true, rotateX: 0.1, rotateY: 0.3, rotateZ: 0, strength: 0.5 };
  region.depthOfField = {
    enabled: true,
    mode: 'depth',
    x: 0.5,
    y: 0.5,
    width: 0.2,
    softness: 0.3,
    strength: 0.5,
  };
  const prepared = await owner.prepare(
    { ...scene(), zoomRegions: [region] },
    dimensions,
    new AbortController().signal
  );
  const raw = { timestamp: 1_000_000, close: vi.fn(), copyTo: vi.fn() } as unknown as VideoFrame;
  const prepare = vi.fn();
  const source = {
    timestamp: 1,
    backing: dimensions.backing,
    draw: vi.fn(),
    videoFrame: () => raw,
    prepare,
  };
  const result = await owner.render(prepared, { ...frame(), source, sourceTime: 1, resultTime: 1 });
  expect(gpuRender).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
  expect(source.draw).not.toHaveBeenCalled();
  expect(raw.copyTo).not.toHaveBeenCalled();
  expect(raw.close).not.toHaveBeenCalled();
  expect(io.frame).not.toHaveBeenCalled();
  expect(io.spatial).not.toHaveBeenCalled();
  expect(result.geometry?.resultTime).toBe(1);
  expect(result.geometry?.generation).toBe(frame().generation);
  expect(result.geometry?.sceneGeneration).toBe(prepared.generation);
  expect(bitmap.close).toHaveBeenCalledOnce();
  result.release();
  prepared.release();
  owner.dispose();
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it.each(['no-adapter', 'device-failure'] as const)(
  'lazily restores the complete spatial Canvas backend after GPU %s',
  async (failure) => {
    vi.stubGlobal('navigator', { gpu: {} });
    const { GpuPreviewDeviceError } =
      await import('../../features/video/composition/canvas/gpu-preview');
    io.gpu.mockResolvedValue(
      failure === 'no-adapter'
        ? null
        : {
            render: vi.fn(async () => {
              throw new GpuPreviewDeviceError('Device lost');
            }),
            dispose: vi.fn(),
            allocatedBytes: 0,
          }
    );
    const { resources } = setup();
    const owner = createReviewPreviewRenderer({ resources });
    const region = createQuickEditZoomRegion({ id: 'fallback-camera', at: 0, duration: 4 });
    region.perspective = { enabled: true, rotateX: 0.1, rotateY: 0.3, rotateZ: 0, strength: 0.5 };
    const prepared = await owner.prepare(
      { ...scene(), zoomRegions: [region] },
      dimensions,
      new AbortController().signal
    );
    expect(io.spatial).not.toHaveBeenCalled();
    const raw = { timestamp: 2_000_000, close: vi.fn() } as unknown as VideoFrame;
    const prepare = vi.fn();
    const source = {
      timestamp: 2,
      backing: dimensions.backing,
      draw: vi.fn(),
      prepare,
      videoFrame: () => raw,
    };
    io.frame.mockImplementationOnce((_context, request) => {
      expect(request.spatialRenderer).toBeDefined();
      expect(request.layout.spatial).toBeDefined();
    });
    const result = await owner.render(prepared, {
      ...frame(),
      source,
      sourceTime: 2,
      resultTime: 2,
    });
    expect(io.spatial).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenCalledOnce();
    expect(io.frame).toHaveBeenCalledOnce();
    expect(raw.close).not.toHaveBeenCalled();
    expect(result.renderer).toEqual({
      backend: 'legacy',
      fallback: failure === 'no-adapter' ? 'unavailable' : 'device-failed',
    });
    expect(result.geometry).toEqual({
      ...reviewPresentedGeometry({ ...scene(), zoomRegions: [region] }, dimensions, 2),
      generation: 7,
      sceneGeneration: prepared.generation,
    });
    result.release();
    prepared.release();
    owner.dispose();
  }
);

it.each(['gpu', 'legacy'] as const)(
  'admits enhanced export frames with the %s backend allocation',
  async (backend) => {
    vi.stubGlobal('navigator', { gpu: {} });
    const { resolvePreviewRenderAllocation, calculatePreviewRenderAllocation } =
      await import('./preview-render-allocation');
    const { resources } = setup();
    const sourceScene = scene();
    const graph = resolvePreviewRenderAllocation({
      scene: sourceScene,
      dimensions,
      resultTime: 0,
      sourceTime: 0,
      sourceAllocationBytes: null,
      sourceBacking: size,
      camera: { retainedBytes: null, activeBytes: null },
      transitionBytes: null,
      previousFront: null,
      assets: {
        headerBitmap: null,
        backgroundBitmap: null,
        watermark: null,
        previousWatermarkCache: null,
      },
    });
    const replaceLimits = vi.fn();
    const enhancement = {
      mode: 'bicubic-sharpen' as const,
      withEnhancedRegion: vi.fn(),
      dispose: vi.fn(),
    };
    const owner = createReviewPreviewRenderer({
      resources,
      renderer: backend,
      exportEnhancer: enhancement,
      allocation: { describe: () => graph, replaceLimits },
    });
    const prepared = await owner.prepare(sourceScene, dimensions, new AbortController().signal);
    owner.admit(prepared, { ...frame(), exportEnhancer: enhancement });
    const expected = calculatePreviewRenderAllocation(graph);
    const { reviewGpuPreviewAllocation } = await import('./gpu-preview-geometry');
    const gpu =
      backend === 'gpu'
        ? reviewGpuPreviewAllocation(sourceScene, dimensions)
        : { maximumManagedBytes: 0, maximumCanvases: 0 };
    expect(replaceLimits.mock.calls.at(-1)![0]).toEqual({
      maximumManagedBytes: expected.maximumManagedBytes + gpu.maximumManagedBytes,
      maximumCanvases: expected.maximumCanvases + gpu.maximumCanvases,
    });
    expect(io.gpu).not.toHaveBeenCalled();
    prepared.release();
    owner.dispose();
  }
);

it('honors Standard without acquiring the available GPU backend', async () => {
  vi.stubGlobal('navigator', { gpu: {} });
  io.gpu.mockResolvedValue({
    render: vi.fn(async () => ({ close: vi.fn() })),
    dispose: vi.fn(),
    allocatedBytes: 0,
  });
  const { resources } = setup();
  const owner = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const prepared = await owner.prepare(scene(), dimensions, new AbortController().signal);
  const raw = { timestamp: 1_000_000, close: vi.fn() } as unknown as VideoFrame;
  const result = await owner.render(prepared, {
    ...frame(),
    source: { ...frame().source, videoFrame: () => raw },
  });
  expect(io.gpu).not.toHaveBeenCalled();
  expect(io.frame).toHaveBeenCalled();
  result.release();
  prepared.release();
  owner.dispose();
  expect(raw.close).not.toHaveBeenCalled();
});

it('keeps the GPU device across prepared scene and backing replacements', async () => {
  vi.stubGlobal('navigator', { gpu: {} });
  const bitmap = { close: vi.fn() };
  const gpuRender = vi.fn(async () => bitmap);
  const dispose = vi.fn();
  io.gpu.mockResolvedValue({ render: gpuRender, dispose, allocatedBytes: 0 });
  const { resources, leases } = setup();
  const owner = createReviewPreviewRenderer({ resources });
  const raw = { timestamp: 1_000_000, close: vi.fn() } as unknown as VideoFrame;
  for (const backing of [dimensions.backing, { width: 600, height: 338 }, dimensions.backing]) {
    const prepared = await owner.prepare(
      scene(),
      { ...dimensions, backing },
      new AbortController().signal
    );
    const source = { ...frame().source, videoFrame: () => raw, backing };
    const result = await owner.render(prepared, { ...frame(), source });
    result.release();
    prepared.release();
  }
  expect(gpuRender).toHaveBeenCalledTimes(3);
  expect(io.gpu).toHaveBeenCalledOnce();
  expect(dispose).not.toHaveBeenCalled();
  owner.dispose();
  expect(dispose).toHaveBeenCalledOnce();
  expect(raw.close).not.toHaveBeenCalled();
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('admits retained GPU allocations while preparing the next scene', async () => {
  vi.stubGlobal('navigator', { gpu: {} });
  const f = setup();
  const resources = createPreviewRenderResources({
    maximumManagedBytes: 1,
    maximumCanvases: 1,
    createCanvas: () => {
      const lease = f.resources.canvas('test', { width: 1, height: 1 });
      return Object.assign(lease.canvas, { getContext: () => lease.context });
    },
  });
  const input = scene();
  const graph = resolvePreviewRenderAllocation({
    scene: input,
    dimensions,
    resultTime: 1,
    sourceTime: 1,
    sourceAllocationBytes: null,
    sourceBacking: size,
    camera: { retainedBytes: null, activeBytes: null },
    transitionBytes: null,
    previousFront: null,
    assets: {
      backgroundBitmap: null,
      headerBitmap: null,
      watermark: null,
      previousWatermarkCache: null,
    },
  });
  const retainedBytes = 4 * 1024 * 1024;
  let retained: { release(): void } | null = null;
  io.gpu.mockResolvedValue({
    get allocatedBytes() {
      return retained ? retainedBytes : 0;
    },
    render: vi.fn(async () => {
      retained ??= resources.bytes('test-gpu-texture', retainedBytes);
      return { close: vi.fn() };
    }),
    dispose: () => {
      retained?.release();
      retained = null;
    },
  });
  const owner = createReviewPreviewRenderer({
    resources,
    allocation: { describe: () => graph, replaceLimits: (next) => resources.replaceLimits(next) },
  });
  const first = await owner.prepare(input, dimensions, new AbortController().signal);
  const source = {
    ...frame().source,
    videoFrame: () => ({ timestamp: 1_000_000 }) as VideoFrame,
  };
  (await owner.render(first, { ...frame(), source })).release();
  first.release();
  const next = await owner.prepare(
    input,
    { ...dimensions, backing: { width: 600, height: 338 } },
    new AbortController().signal
  );
  expect(io.gpu).toHaveBeenCalledOnce();
  next.release();
  owner.dispose();
  expect(retained).toBeNull();
  resources.dispose();
  expect(resources.counters.managedBytes).toBe(0);
});

it('publishes the ready title while a font is pending and retires a superseded request', async () => {
  const { resources, leases } = setup();
  const renderer = createReviewPreviewRenderer({ resources });
  const title = createReviewAnnotationTextClip('title', 'На экране', 0, 4, 0);
  const input = (family: 'golos' | 'face-literata' | 'face-jetbrains') => ({
    ...scene(),
    annotationEffects: {
      segments: buildReviewTimeMap(4, []),
      snapshots: [],
      lane: {
        enabled: true,
        instances: [],
        textClips: [{ ...title, appearance: { ...legacyReviewTextAppearance, family } }],
      },
    },
  });
  const signal = new AbortController().signal;
  const ready = await renderer.prepare(input('golos'), dimensions, signal);
  const deferred = Promise.withResolvers<void>();
  io.libraryFonts.mockReturnValueOnce(deferred.promise);
  const pending = renderer.prepare(input('face-literata'), dimensions, signal);
  expect(io.libraryFonts).toHaveBeenCalledOnce();
  const current = await renderer.render(ready, frame());
  expect(io.frame).toHaveBeenCalledOnce();
  current.release();
  ready.release();
  const latest = await renderer.prepare(input('face-jetbrains'), dimensions, signal);
  deferred.resolve();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  for (const resultTime of [2, 2.1, 2.2]) {
    const output = await renderer.render(latest, { ...frame(), resultTime });
    output.release();
  }
  latest.release();
  renderer.dispose();
  expect(io.libraryFonts).toHaveBeenCalledTimes(2);
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('reuses camera plans, captions, and text fonts on control-only edits with the same key', async () => {
  const { resources, leases } = setup();
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/title.sniptale-animation.json',
    'utf8'
  );
  const document = readReviewAnnotationEffectDocument(source)!;
  const sha256 = createHash('sha256').update(source).digest('hex');
  const segments = buildReviewTimeMap(10, []);
  const added = addReviewTextFragment(createReviewTextDocument(), {
    id: 'caption-1',
    start: 0,
    end: 5,
    text: 'Caption text stays unchanged during radius edits',
  });
  if (!added.ok) throw new Error('Expected valid review text document.');
  const region = createQuickEditZoomRegion({ id: 'follow-camera', at: 1, duration: 5 });
  region.cursorFocus = {
    scene: { source: size, background: { enabled: false } },
    path: {
      version: 1,
      mode: 'follow',
      smoothing: 0.5,
      sensitivity: 0.5,
      gapPolicy: 'hold',
      segments: [
        {
          id: 'path',
          binding: { kind: 'project' },
          start: 0,
          end: 10,
          keys: [{ id: 'point', time: 0, x: 0.5, y: 0.5, anchor: 'manual', interpolation: 'hold' }],
        },
      ],
    },
  };
  const comment = {
    ...createCanvasComment({ id: 'comment-1', start: 0, end: 6, position: { x: 0.5, y: 0.8 } }),
    text: 'Camera-coupled note',
    resolvedText: 'Camera-coupled note',
    renderToVideo: true,
  };
  const baseControls = Object.fromEntries(
    document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'en')])
  );
  const baseInstance = {
    id: 'annotation-title',
    snapshotId: `effect:${sha256}`,
    start: 0,
    end: 10,
    enabled: true,
    attachment: 'content' as const,
    order: 0,
    transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.15, rotation: 0 },
    controls: { ...baseControls, radius: 4 },
  };
  const baseTextClip = {
    ...createReviewAnnotationTextClip('text-1', 'Headline', 0, 6, 1),
    appearance: { ...legacyReviewTextAppearance, family: 'golos' as const, weight: 600 },
  };
  const snapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    documentId: document.id,
    schemaVersion: 'sniptale.animation.v1' as const,
    kind: 'standalone' as const,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
  const baseScene = {
    ...scene(),
    zoomRegions: [region],
    comments: [comment],
    captions: {
      document: added.document,
      settings: { ...createReviewCaptionSettings(), enabled: true },
      segments,
    },
    annotationEffects: {
      lane: { enabled: true, instances: [baseInstance], textClips: [baseTextClip] },
      snapshots: [snapshot],
      segments,
    },
  };
  const executor = {
    renderFrame: vi.fn(
      async (request: EffectRuntimeRenderCommand): Promise<EffectRuntimeFrameResult> => ({
        kind: 'frame',
        bitmap: { width: request.renderWidth, height: request.renderHeight, close: vi.fn() },
        width: request.renderWidth,
        height: request.renderHeight,
        requestId: request.requestId,
        effectInstanceId: request.effectInstanceId,
        snapshotId: request.snapshotId,
        sequenceId: request.sequenceId,
        acknowledged: {
          documentId: request.documentRef.id,
          assetSelectionId: request.assetSelectionRef.id,
        },
      })
    ),
    dispose: vi.fn(),
  };
  const createExecutor = vi.fn(() => executor);
  const renderer = createReviewPreviewRenderer({ resources, annotationExecutor: createExecutor });
  const preparedHandles: Awaited<ReturnType<typeof renderer.prepare>>[] = [];
  try {
    const first = await renderer.prepare(baseScene, dimensions, new AbortController().signal);
    preparedHandles.push(first);
    (await renderer.render(first, frame())).release();
    const cameraPrepareAfterFirst = io.cameraPlanPrepare.mock.calls.length;
    const captionsAfterFirst = io.captionPreparation.mock.calls.length;
    const textFontsAfterFirst = io.textFonts.mock.calls.length;
    expect(cameraPrepareAfterFirst).toBeGreaterThan(0);
    expect(captionsAfterFirst).toBe(1);
    expect(textFontsAfterFirst).toBe(1);
    expect(createExecutor).toHaveBeenCalledOnce();

    // Control-only edit keeps the prepared key and unchanged camera/caption/textClip inputs.
    const controlEditedScene = {
      ...baseScene,
      annotationEffects: {
        ...baseScene.annotationEffects,
        lane: {
          ...baseScene.annotationEffects.lane,
          instances: [{ ...baseInstance, controls: { ...baseInstance.controls, radius: 12 } }],
        },
      },
    };
    const second = await renderer.prepare(
      controlEditedScene,
      dimensions,
      new AbortController().signal
    );
    preparedHandles.push(second);
    (await renderer.render(second, frame())).release();
    expect(second.generation).toBeGreaterThan(first.generation);
    expect(createExecutor).toHaveBeenCalledOnce();
    expect(executor.renderFrame.mock.calls.at(-1)![0].controls['radius']).toBe(12);
    expect(io.cameraPlanPrepare).toHaveBeenCalledTimes(cameraPrepareAfterFirst);
    expect(io.captionPreparation).toHaveBeenCalledTimes(captionsAfterFirst);
    expect(io.textFonts).toHaveBeenCalledTimes(textFontsAfterFirst);

    // Changing zoomRegions on the same prepared key recomputes camera plans and refreshes captions, not text fonts.
    const cameraEditedScene = {
      ...controlEditedScene,
      zoomRegions: [{ ...region, transform: { ...region.transform, scale: 1.6 } }],
    };
    const cameraEdited = await renderer.prepare(
      cameraEditedScene,
      dimensions,
      new AbortController().signal
    );
    preparedHandles.push(cameraEdited);
    const cameraPrepareAfterCameraEdit = io.cameraPlanPrepare.mock.calls.length;
    const captionsAfterCameraEdit = io.captionPreparation.mock.calls.length;
    expect(cameraPrepareAfterCameraEdit).toBeGreaterThan(cameraPrepareAfterFirst);
    expect(captionsAfterCameraEdit).toBeGreaterThan(captionsAfterFirst);
    expect(io.textFonts).toHaveBeenCalledTimes(textFontsAfterFirst);

    // Changing textClip font family refreshes annotation text fonts without recomputing camera plans.
    const fontEditedScene = {
      ...cameraEditedScene,
      annotationEffects: {
        ...cameraEditedScene.annotationEffects,
        lane: {
          ...cameraEditedScene.annotationEffects.lane,
          textClips: [
            {
              ...baseTextClip,
              appearance: { ...baseTextClip.appearance, family: 'literata' as const },
            },
          ],
        },
      },
    };
    const fontEdited = await renderer.prepare(
      fontEditedScene,
      dimensions,
      new AbortController().signal
    );
    preparedHandles.push(fontEdited);
    expect(io.textFonts.mock.calls.length).toBeGreaterThan(textFontsAfterFirst);
    expect(io.cameraPlanPrepare).toHaveBeenCalledTimes(cameraPrepareAfterCameraEdit);
  } finally {
    for (const handle of preparedHandles) handle.release();
    renderer.dispose();
  }
  expect(executor.dispose).toHaveBeenCalledOnce();
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});
