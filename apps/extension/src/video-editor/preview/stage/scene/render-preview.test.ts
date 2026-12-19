// @vitest-environment jsdom
import { isVideoCompositionFrameSource } from '../../../../features/video/composition/draw/media-source';
import { createVideoProjectMotionRegion } from '../../../../features/video/project/motion';
import { createQuickEditWatermark } from '../../../../features/video/project/scene/watermark';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  createEmptyVideoProject,
  createVideoProjectAsset,
} from '../../../../features/video/project/factories/creation';
import { createVideoClipFromAsset } from '../../../../features/video/project/factories/clip';
import { VideoProjectAssetType } from '../../../../features/video/project/types';
import { drawPreviewVisualPasses } from '../../../../workflows/video/native-composition/render-visual';
import { renderPreviewScene, PreviewGpuSerialFallback } from './render-preview';
import type { NativeGpuPreviewRenderer } from './types';
const splitProof = vi.hoisted(() => ({
  resolve: vi.fn(() => null),
  paint: vi.fn(),
  spotlight: vi.fn(),
  camera: vi.fn(),
}));
vi.mock('../../../../features/video/composition/camera-split', () => ({
  resolveActiveCameraSplit: splitProof.resolve,
  paintCameraSplitScreen: splitProof.paint,
  drawDeferredCameraSplitSpotlights: splitProof.spotlight,
}));
vi.mock('../../../../features/video/composition/draw', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../features/video/composition/draw')>()),
  drawCompositionVisualLayer: splitProof.camera,
}));
vi.mock('../../../../workflows/video/native-composition/render-visual', () => ({
  drawPreviewVisualPasses: vi.fn(() => null),
}));
beforeEach(() => vi.clearAllMocks());
function setup() {
  const project = createEmptyVideoProject();
  const asset = createVideoProjectAsset(
    'Video',
    VideoProjectAssetType.VIDEO,
    { kind: 'project-asset', projectAssetId: 'video' },
    {
      width: 1280,
      height: 720,
      duration: 5,
      mimeType: 'video/webm',
      size: 10,
      hasAudio: false,
      audioPeaks: null,
    }
  );
  project.assets = [asset];
  const clip = createVideoClipFromAsset(project.tracks[0]!.id, asset, 1280, 720, 0);
  project.clips = [clip];
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  return {
    video,
    job: {
      project,
      canvas: document.createElement('canvas'),
      currentTime: 1,
      imageBank: {},
      stage: null,
      videoRefs: { current: { [clip.id]: video } },
    },
  };
}

it('applies deferred camera spotlight masks after painting the split camera in preview', async () => {
  const { job } = setup();
  const context = job.canvas.getContext('2d')!;
  const split = {
    clipId: 'camera',
    layer: { kind: 'video', clipId: 'camera' },
    screen: { x: 0.51, y: 0, width: 0.49, height: 1 },
    camera: { x: 0, y: 0, width: 0.49, height: 1 },
  };
  splitProof.resolve.mockReturnValueOnce(split as never);
  vi.mocked(drawPreviewVisualPasses).mockResolvedValueOnce({
    bounds: { width: 1280, height: 720 },
    context,
    dpr: 1,
    viewport: { offsetX: 0, offsetY: 0, width: 1280, height: 720, scale: 1 },
  } as Awaited<ReturnType<typeof drawPreviewVisualPasses>>);
  await renderPreviewScene(job);
  expect(splitProof.paint).toHaveBeenCalledOnce();
  expect(typeof splitProof.paint.mock.calls[0]![3]).toBe('function');
  expect(splitProof.spotlight).toHaveBeenCalledWith(expect.objectContaining({ context, split }));
  expect(splitProof.camera.mock.invocationCallOrder[0]!).toBeLessThan(
    splitProof.spotlight.mock.invocationCallOrder[0]!
  );
});

it('skips initial background clear during split transform and keeps overlay split unwarped', async () => {
  const { resolvePreparedPreviewSceneCanvas } =
    await import('../../../../workflows/video/native-composition/canvas');
  const bgModule = await import('../../../../features/video/project/scene/background');
  const drawBg = vi.spyOn(bgModule, 'drawSceneBackground').mockImplementation(() => {});
  try {
    const { job } = setup();
    Object.defineProperties(job.canvas, {
      clientWidth: { value: 1280, configurable: true },
      clientHeight: { value: 720, configurable: true },
    });
    const shrinkSplit = {
      clipId: 'camera',
      layer: { kind: 'video', clipId: 'camera' },
      screen: { x: 0, y: 0.255, width: 0.49, height: 0.49 },
      camera: { x: 0.51, y: 0, width: 0.49, height: 1 },
    };
    splitProof.resolve.mockReturnValueOnce(shrinkSplit as never);
    vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async (args) => {
      expect(args.skipBackground).toBe(true);
      return resolvePreparedPreviewSceneCanvas({
        canvas: args.canvas,
        currentTime: args.currentTime ?? 0,
        imageBank: args.imageBank,
        project: args.project,
        shouldClearCanvas: true,
        ...(args.skipBackground ? { skipBackground: true } : {}),
        stage: args.stage,
      });
    });
    splitProof.paint.mockImplementationOnce(
      (
        target: CanvasRenderingContext2D,
        _viewport: unknown,
        _screen: unknown,
        paintBackground: (ctx: CanvasRenderingContext2D) => void
      ) => {
        expect(drawBg).not.toHaveBeenCalled();
        paintBackground(target);
      }
    );
    await renderPreviewScene(job);
    expect(splitProof.paint).toHaveBeenCalledOnce();
    expect(drawBg).toHaveBeenCalledOnce();

    drawBg.mockClear();
    splitProof.paint.mockClear();
    const overlaySplit = {
      clipId: 'camera',
      layer: { kind: 'video', clipId: 'camera' },
      screen: { x: 0, y: 0, width: 1, height: 1, cameraOverlay: true },
      camera: { x: 0.51, y: 0, width: 0.49, height: 1 },
    };
    splitProof.resolve.mockReturnValueOnce(overlaySplit as never);
    vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async (args) => {
      expect(args.skipBackground).toBeUndefined();
      return resolvePreparedPreviewSceneCanvas({
        canvas: args.canvas,
        currentTime: args.currentTime ?? 0,
        imageBank: args.imageBank,
        project: args.project,
        shouldClearCanvas: true,
        ...(args.skipBackground ? { skipBackground: true } : {}),
        stage: args.stage,
      });
    });
    await renderPreviewScene(job);
    expect(drawBg).toHaveBeenCalledOnce();
    expect(splitProof.paint).not.toHaveBeenCalled();
  } finally {
    drawBg.mockRestore();
  }
});
it('retains the presented canvas when a seek loses video readiness between enqueue and drawing', async () => {
  const { video, job } = setup();
  const pending = renderPreviewScene(job);
  Object.defineProperty(video, 'readyState', { value: 1, configurable: true });
  expect(await pending).toBe(false);
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  expect(await renderPreviewScene(job)).toBe(false);
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});
it('still paints scene backgrounds in timeline gaps', async () => {
  const { video, job } = setup();
  Object.defineProperty(video, 'readyState', { value: 1 });
  await renderPreviewScene({ ...job, currentTime: 6 });
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});

it('renders inspector framing through the shared camera transform instead of scaling a flattened bitmap', async () => {
  const { job } = setup();
  const cameraOverride = {
    focusPoint: { x: 640, y: 360 },
    scale: 0.5,
    viewportX: -640,
    viewportY: -360,
    viewportWidth: 2560,
    viewportHeight: 1440,
    regionId: 'selected',
    motionBlurAmount: 0,
    overlayZoomMode: 'LOCK_OVERLAYS' as const,
  };
  await renderPreviewScene({ ...job, ...{ cameraOverride } });
  const args = vi.mocked(drawPreviewVisualPasses).mock.calls[0]![0];
  expect(args.overlayFrame.camera).toEqual(cameraOverride);
  expect(args.passes.every((pass) => pass.frame.camera === cameraOverride)).toBe(true);
});

it('does not start a frame from unavailable media even when it becomes ready during async work', async () => {
  const { video, job } = setup();
  Object.defineProperty(video, 'readyState', { value: 1, configurable: true });
  const pending = renderPreviewScene(job);
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  expect(await pending).toBe(false);
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  await renderPreviewScene(job);
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});

it('retains the complete frame while a video is seeking despite current-data readiness', async () => {
  const { video, job } = setup();
  Object.defineProperty(video, 'seeking', { value: true, configurable: true });
  expect(await renderPreviewScene(job)).toBe(false);
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  Object.defineProperty(video, 'seeking', { value: false });
  await renderPreviewScene(job);
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});

it('discards async results if seeking starts and finishes during their calculation', async () => {
  const { video, job } = setup();
  const pending = renderPreviewScene(job);
  video.dispatchEvent(new Event('seeking'));
  video.dispatchEvent(new Event('seeked'));
  expect(await pending).toBe(false);
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  await renderPreviewScene(job);
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});

it('draws prepared captions after the scene in final viewport coordinates regardless of camera zoom', async () => {
  const { job } = setup();
  const context = job.canvas.getContext('2d')!;
  const fillText = vi.spyOn(context, 'fillText');
  const translate = vi.spyOn(context, 'translate');
  const scale = vi.spyOn(context, 'scale');
  vi.mocked(drawPreviewVisualPasses).mockResolvedValueOnce({
    context,
    viewport: { offsetX: 12, offsetY: 18, scale: 0.5, width: 960, height: 540 },
  } as Awaited<ReturnType<typeof drawPreviewVisualPasses>>);
  const draw = vi.fn((target: CanvasRenderingContext2D, time: number) => {
    target.fillText(`Caption ${time}`, 100, 200);
  });
  const captionRenderer = {
    prepare: vi.fn().mockResolvedValue({ plan: { cues: [{}] }, draw }),
    clear: vi.fn(),
  };
  await renderPreviewScene({ ...job, captionRenderer });
  expect(captionRenderer.prepare).toHaveBeenCalledWith(job.project, job.project, undefined);
  expect(translate).toHaveBeenCalledWith(12, 18);
  expect(scale).toHaveBeenCalledWith(0.5, 0.5);
  expect(fillText).toHaveBeenCalledWith('Caption 1', 100, 200);
  expect(vi.mocked(drawPreviewVisualPasses).mock.invocationCallOrder[0]).toBeLessThan(
    draw.mock.invocationCallOrder[0]!
  );
});
it('keeps the presented scene when caption preparation fails or completes after cancellation', async () => {
  const { job } = setup();
  const captionRenderer = {
    prepare: vi.fn().mockRejectedValue(new Error('font unavailable')),
    clear: vi.fn(),
  };
  await expect(renderPreviewScene({ ...job, captionRenderer })).rejects.toThrow('font unavailable');
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  let ready!: () => void;
  const gate = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const draw = vi.fn();
  captionRenderer.prepare.mockImplementation(async () => {
    await gate;
    return { plan: { cues: [{}] }, draw };
  });
  const controller = new AbortController();
  const pending = renderPreviewScene({ ...job, captionRenderer, signal: controller.signal });
  controller.abort();
  ready();
  await pending;
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
});

it('preserves the last complete spatial frame through paint failure cancellation resize and retry', async () => {
  const { job } = setup();
  const { createDefaultCameraState } =
    await import('../../../../features/video/composition/motion/defaults');
  const staging = document.createElement('canvas');
  job.canvas.width = 320;
  job.canvas.height = 180;
  const presented = job.canvas.getContext('2d')!;
  const publish = vi.spyOn(presented, 'drawImage');
  const cameraOverride = {
    ...createDefaultCameraState(job.project),
    spatial: {
      rotation: [0, 0, 0, 1] as const,
      perspective: 0,
      windowMotion: 0,
      lockBackground: false,
      focus: [],
      reference: { x: 0, y: 0, width: 1280, height: 720 },
    },
  };
  const input = { ...job, cameraOverride, stagingCanvas: () => staging };
  const paint = (canvas: HTMLCanvasElement, width = 640, height = 360) => {
    canvas.width = width;
    canvas.height = height;
    return {
      context: canvas.getContext('2d')!,
      bounds: { width, height },
      dpr: 1,
      viewport: { width, height, offsetX: 0, offsetY: 0, scale: 0.5 },
    };
  };
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas }) => {
    paint(canvas);
    throw new Error('projection failed');
  });
  await expect(renderPreviewScene(input)).rejects.toThrow('projection failed');
  expect(job.canvas.width).toBe(320);
  expect(job.canvas.height).toBe(180);
  expect(publish).not.toHaveBeenCalled();
  const controller = new AbortController();
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas }) => {
    const result = paint(canvas);
    controller.abort();
    return result;
  });
  expect(await renderPreviewScene({ ...input, signal: controller.signal })).toBe(false);
  expect(publish).not.toHaveBeenCalled();
  expect(job.canvas.width).toBe(320);
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas, viewportCanvas }) => {
    expect(canvas).toBe(staging);
    expect(viewportCanvas).toBe(job.canvas);
    return paint(canvas);
  });
  await renderPreviewScene(input);
  expect(job.canvas.width).toBe(640);
  expect(job.canvas.height).toBe(360);
  expect(publish).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledWith(staging, 0, 0);
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas }) => {
    paint(canvas, 1920, 1080);
    throw new Error('resized GPU failed');
  });
  await expect(renderPreviewScene(input)).rejects.toThrow('resized GPU failed');
  expect(job.canvas.width).toBe(640);
  expect(job.canvas.height).toBe(360);
  expect(publish).toHaveBeenCalledOnce();
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas }) =>
    paint(canvas, 1920, 1080)
  );
  await renderPreviewScene(input);
  expect(job.canvas.width).toBe(1920);
  expect(job.canvas.height).toBe(1080);
  expect(publish).toHaveBeenCalledTimes(2);
});

it('avoids staging for plain frames and releases temporary spatial canvas after failure', async () => {
  const { job } = setup();
  const stagingCanvas = vi.fn(() => document.createElement('canvas'));
  await renderPreviewScene({ ...job, stagingCanvas });
  expect(stagingCanvas).not.toHaveBeenCalled();
  const { createDefaultCameraState } =
    await import('../../../../features/video/composition/motion/defaults');
  const cameraOverride = {
    ...createDefaultCameraState(job.project),
    spatial: {
      rotation: [0, 0, 0, 1] as const,
      perspective: 0,
      windowMotion: 0,
      lockBackground: false,
      focus: [],
      reference: { x: 0, y: 0, width: 1280, height: 720 },
    },
  };
  const observed: HTMLCanvasElement[] = [];
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas }) => {
    observed.push(canvas);
    canvas.width = 960;
    canvas.height = 540;
    throw new Error('temporary frame failed');
  });
  await expect(renderPreviewScene({ ...job, cameraOverride })).rejects.toThrow(
    'temporary frame failed'
  );
  expect(observed[0]).not.toBe(job.canvas);
  expect(observed[0]!.width).toBe(0);
  expect(observed[0]!.height).toBe(0);
});

it('retains the complete live frame when sharp overlays fail after successful spatial media painting', async () => {
  const { job } = setup();
  job.project.duration = 5;
  job.project.actionEvents = [
    {
      id: 'manual',
      kind: 'CLICK',
      anchor: { kind: 'project', time: 0.8 },
      point: { x: 100, y: 80 },
      label: 'Click',
      data: {},
    },
  ];
  const { createDefaultCameraState } =
    await import('../../../../features/video/composition/motion/defaults');
  const cameraOverride = {
    ...createDefaultCameraState(job.project),
    spatial: {
      rotation: [0, 0, 0, 1] as const,
      perspective: 1,
      windowMotion: 1,
      lockBackground: false,
      focus: [],
      reference: { x: 0, y: 0, width: 1280, height: 720 },
    },
  };
  job.canvas.width = 320;
  job.canvas.height = 180;
  const presented = job.canvas.getContext('2d')!;
  presented.fillStyle = '#22d3ee';
  presented.fillRect(0, 0, 320, 180);
  const publish = vi.spyOn(presented, 'drawImage');
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ canvas }) => {
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, 640, 360);
    return {
      context,
      bounds: { width: 640, height: 360 },
      dpr: 1,
      viewport: { width: 640, height: 360, offsetX: 0, offsetY: 0, scale: 0.5 },
    };
  });
  const spatialRenderer = vi.fn(() => {
    throw new Error('sharp GPU failed');
  });
  await expect(renderPreviewScene({ ...job, cameraOverride, spatialRenderer })).rejects.toThrow(
    'sharp GPU failed'
  );
  expect(spatialRenderer).toHaveBeenCalledOnce();
  expect(job.canvas.width).toBe(320);
  expect(job.canvas.height).toBe(180);
  expect(publish).not.toHaveBeenCalled();
  expect(Array.from(presented.getImageData(20, 20, 1, 1).data)).toEqual([34, 211, 238, 255]);
});

it('paints watermark without captions and publishes only a completed overlay frame', async () => {
  const { job } = setup();
  job.project.watermark = { ...createQuickEditWatermark('Mark'), mode: 'text' };
  const draw = vi.fn();
  const prepare = vi.fn(async () => ({ bounds: { x: 0, y: 0, width: 20, height: 10 }, draw }));
  const watermarkRenderer = { prepare, clear: vi.fn() };
  const observed: HTMLCanvasElement[] = [];
  vi.mocked(drawPreviewVisualPasses).mockImplementation(async ({ canvas }) => {
    observed.push(canvas);
    canvas.width = 640;
    canvas.height = 360;
    return {
      context: canvas.getContext('2d')!,
      bounds: { width: 640, height: 360 },
      dpr: 1,
      viewport: { width: 640, height: 360, offsetX: 0, offsetY: 0, scale: 0.5 },
    };
  });
  const presented = job.canvas.getContext('2d')!;
  const notified = vi.fn();
  job.canvas.addEventListener('sniptale-preview-frame', notified);
  const publish = vi.spyOn(presented, 'drawImage');
  await renderPreviewScene({ ...job, watermarkRenderer });
  expect(draw).toHaveBeenCalledTimes(1);
  expect(observed[0]).not.toBe(job.canvas);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(notified).toHaveBeenCalledTimes(1);
  expect(prepare).toHaveBeenCalledWith(job.project, job.project, undefined);
  draw.mockImplementationOnce(() => {
    throw new Error('Overlay failed');
  });
  await expect(renderPreviewScene({ ...job, watermarkRenderer })).rejects.toThrow('Overlay failed');
  expect(publish).toHaveBeenCalledTimes(1);
  expect(notified).toHaveBeenCalledTimes(1);
  await renderPreviewScene({ ...job, watermarkRenderer });
  expect(publish).toHaveBeenCalledTimes(2);
  expect(notified).toHaveBeenCalledTimes(2);
  prepare.mockRejectedValueOnce(new Error('Logo unavailable'));
  await expect(renderPreviewScene({ ...job, watermarkRenderer })).rejects.toThrow(
    'Logo unavailable'
  );
  expect(publish).toHaveBeenCalledTimes(2);
  expect(notified).toHaveBeenCalledTimes(2);
  expect(watermarkRenderer.clear).not.toHaveBeenCalled();
  job.project.watermark.mode = 'none';
  await renderPreviewScene({ ...job, watermarkRenderer });
  expect(watermarkRenderer.clear).toHaveBeenCalledTimes(1);
});

it('paints borrowed decoded cut frames while the unused live video is seeking', async () => {
  const { video, job } = setup();
  Object.defineProperty(video, 'seeking', { value: true });
  Object.defineProperty(video, 'readyState', { value: 1 });
  const source = { sourceWidth: 1280, sourceHeight: 720, draw: vi.fn() };
  const clipId = job.project.clips[0]!.id;
  const decodedVideoFrames = new Map([[clipId, source]]);
  await renderPreviewScene({ ...job, decodedVideoFrames });
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
  expect(vi.mocked(drawPreviewVisualPasses).mock.calls[0]![0].clipMediaElements.get(clipId)).toBe(
    source
  );
});

it('prepares the global watermark when passive experimental metadata names a hidden source', async () => {
  const { job } = setup();
  const source = job.project.clips[0]!;
  if (source.type !== 'VIDEO') throw new Error('Missing video');
  job.project.watermark = { ...createQuickEditWatermark('Mark'), mode: 'text' };
  job.project.watermarkSource = {
    assetId: source.assetId,
    sourceInstanceId: source.sourceInstanceId ?? source.id,
  };
  job.project.tracks[0]!.visible = false;
  const watermarkRenderer = { prepare: vi.fn(), clear: vi.fn() };
  await renderPreviewScene({ ...job, watermarkRenderer });
  expect(watermarkRenderer.prepare).toHaveBeenCalledExactlyOnceWith(
    job.project,
    job.project,
    undefined
  );
  expect(watermarkRenderer.clear).not.toHaveBeenCalled();
});

it.each([24, 60])(
  'paints ordinary estimate fades at output %s fps for a 30 fps project',
  async (sampleFps) => {
    const { job } = setup();
    job.project.fps = 30;
    job.project.duration = 1;
    job.project.sceneEdges = {
      intro: { enabled: false, duration: 0.4 },
      outro: { enabled: true, duration: 0.4, color: '#000000' },
    };
    vi.mocked(drawPreviewVisualPasses).mockImplementation(async ({ canvas }) => {
      canvas.width = 8;
      canvas.height = 4;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 8, 4);
      return {
        context,
        bounds: { width: 8, height: 4 },
        dpr: 1,
        viewport: { width: 8, height: 4, offsetX: 0, offsetY: 0, scale: 1 },
      };
    });
    await renderPreviewScene({
      ...job,
      ...{ sampleFps },
      currentTime: (sampleFps - 2) / sampleFps,
    });
    const expected = sampleFps === 24 ? 27 : 11;
    const preceding = job.canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data;
    for (const channel of preceding.slice(0, 3))
      expect(Math.abs(channel - expected)).toBeLessThanOrEqual(1);
    await renderPreviewScene({
      ...job,
      ...{ sampleFps },
      currentTime: (sampleFps - 1) / sampleFps,
    });
    expect(Array.from(job.canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data)).toEqual([
      0, 0, 0, 255,
    ]);
  }
);

it.each(['seek', 'abort'] as const)(
  'retains the last complete preview when %s occurs during asynchronous painting',
  async (mode) => {
    const { video, job } = setup();
    const { createDefaultCameraState } =
      await import('../../../../features/video/composition/motion/defaults');
    const controller = new AbortController();
    const staging = document.createElement('canvas');
    job.canvas.width = 320;
    job.canvas.height = 180;
    const publish = vi.spyOn(job.canvas.getContext('2d')!, 'drawImage');
    const cameraOverride = {
      ...createDefaultCameraState(job.project),
      spatial: {
        rotation: [0, 0, 0, 1] as const,
        perspective: 0,
        windowMotion: 0,
        lockBackground: false,
        focus: [],
        reference: { x: 0, y: 0, width: 1280, height: 720 },
      },
    };
    let finish: () => void = () => {
      throw new Error('Missing controlled paint');
    };
    vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(
      ({ canvas }) =>
        new Promise((resolve) => {
          canvas.width = 640;
          canvas.height = 360;
          finish = () =>
            resolve({
              context: canvas.getContext('2d')!,
              bounds: { width: 640, height: 360 },
              dpr: 1,
              viewport: { width: 640, height: 360, offsetX: 0, offsetY: 0, scale: 0.5 },
            });
        })
    );
    const pending = renderPreviewScene({
      ...job,
      cameraOverride,
      stagingCanvas: () => staging,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(drawPreviewVisualPasses).toHaveBeenCalledOnce());
    if (mode === 'seek') video.dispatchEvent(new Event('seeking'));
    else controller.abort();
    finish();
    expect(await pending).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    expect(job.canvas.width).toBe(320);
    expect(job.canvas.height).toBe(180);
  }
);

it('notifies thumbnail consumers only after a completed frame', async () => {
  const { job, video } = setup();
  const presented = vi.fn();
  job.canvas.addEventListener('sniptale-preview-frame', presented);
  await renderPreviewScene(job);
  expect(presented).toHaveBeenCalledOnce();
  Object.defineProperty(video, 'seeking', { value: true });
  await renderPreviewScene(job);
  expect(presented).toHaveBeenCalledOnce();
});

it('prepares images from the exact plan used for all motion-blur passes before painting', async () => {
  const { job } = setup();
  job.project.motionRegions = [
    {
      ...createVideoProjectMotionRegion(job.project, 0),
      scale: 2,
      motionBlurAmount: 0.75,
      zoomInDuration: 2,
    },
  ];
  let ready!: () => void;
  const gate = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const prepareImages = vi.fn(
    (
      _frames: readonly import('../../../../features/video/composition/types').VideoCompositionFrame[]
    ) => gate
  );
  const pending = renderPreviewScene({ ...job, prepareImages });
  expect(prepareImages).toHaveBeenCalledOnce();
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  ready();
  await pending;
  const frames = prepareImages.mock.calls[0]![0];
  const drawn = vi.mocked(drawPreviewVisualPasses).mock.lastCall![0];
  expect(drawn.passes.length).toBeGreaterThan(1);
  expect(frames[0]).toBe(drawn.overlayFrame);
  expect(frames.slice(1)).toEqual(drawn.passes.map((pass) => pass.frame));
});

it('does not paint when image preparation rejects and permits a later retry', async () => {
  const { job } = setup();
  const prepareImages = vi
    .fn()
    .mockRejectedValueOnce(new Error('image decode failed'))
    .mockResolvedValueOnce(undefined);
  await expect(renderPreviewScene({ ...job, prepareImages })).rejects.toThrow(
    'image decode failed'
  );
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  await renderPreviewScene({ ...job, prepareImages });
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});

it.each(['abort', 'seek'] as const)(
  'discards a frame invalidated by %s during image preparation',
  async (event) => {
    const { job, video } = setup();
    const controller = new AbortController();
    let ready!: () => void;
    const prepareImages = () =>
      new Promise<void>((resolve) => {
        ready = resolve;
      });
    const pending = renderPreviewScene({ ...job, prepareImages, signal: controller.signal });
    const outcome = pending.catch((error: unknown) => error);
    if (event === 'abort') controller.abort();
    else video.dispatchEvent(new Event('seeking'));
    ready();
    expect(await outcome).toEqual(
      event === 'abort' ? expect.objectContaining({ name: 'AbortError' }) : false
    );
    expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  }
);

it.each([
  ['empty', 1, false],
  ['caption', 1, true],
  ['watermark', 1, true],
  ['fade', 0, true],
  ['fade', 4.9, true],
  ['fade', 1, false],
  ['omitted-fade', 0, false],
] as const)(
  'admits final GPU artwork for %s at %s only when required',
  async (kind, time, required) => {
    const { job } = setup();
    job.project.duration = 5;
    job.project.sceneEdges = {
      intro: { enabled: true, duration: 0.4 },
      outro: { enabled: true, duration: 0.4 },
    };
    if (kind === 'watermark')
      job.project.watermark = { ...createQuickEditWatermark('Mark'), mode: 'text' };
    const render = vi.fn<NativeGpuPreviewRenderer['render']>(async () => true);
    await renderPreviewScene({
      ...job,
      currentTime: time,
      ...(kind === 'omitted-fade' ? { sceneEdges: 'omit' } : {}),
      captionRenderer: {
        prepare: vi
          .fn()
          .mockResolvedValue({ plan: { cues: kind === 'caption' ? [{}] : [] }, draw: vi.fn() }),
        clear: vi.fn(),
      },
      watermarkRenderer: {
        prepare: vi.fn(async () => ({
          bounds: { x: 0, y: 0, width: 20, height: 10 },
          draw: vi.fn(),
        })),
        clear: vi.fn(),
      },
      gpuPreview: { render, dispose: vi.fn() },
    });
    expect(render).toHaveBeenCalledOnce();
    expect(render.mock.calls[0]![5]).toBe(required);
  }
);

it('admits the GPU transaction before Canvas normalization and skips legacy drawing after publication', async () => {
  const { video, job } = setup();
  Object.defineProperty(video, 'videoWidth', { value: 1904 });
  const constructor = vi.fn();
  vi.stubGlobal('VideoFrame', constructor);
  const render = vi.fn(async () => true);
  try {
    expect(
      await renderPreviewScene({ ...job, gpuPreview: { render, dispose: vi.fn() } })
    ).toMatchObject({ time: 1, camera: expect.objectContaining({ scale: 1 }) });
    expect(render).toHaveBeenCalledOnce();
    expect(constructor).not.toHaveBeenCalled();
    expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('honors the Standard preview choice without entering the available GPU transaction', async () => {
  const { job } = setup();
  const render = vi.fn<NativeGpuPreviewRenderer['render']>(async () => true);
  await renderPreviewScene({
    ...job,
    previewRenderer: 'legacy',
    gpuPreview: { render, dispose: vi.fn() },
  });
  expect(render).not.toHaveBeenCalled();
  expect(drawPreviewVisualPasses).toHaveBeenCalledOnce();
});

it('packs padded native preview frames before composition and releases them after drawing', async () => {
  const { video, job } = setup();
  Object.defineProperty(video, 'videoWidth', { value: 1904 });
  const raw = {
    format: 'NV12',
    visibleRect: { x: 0, y: 0, width: 1904, height: 984 },
    codedWidth: 1904,
    codedHeight: 992,
    displayWidth: 1904,
    displayHeight: 984,
    colorSpace: {},
    timestamp: 15_000_000,
    duration: null,
    allocationSize: () => 1904 * 984 * 1.5,
    copyTo: vi.fn(async () => [
      { offset: 0, stride: 1904 },
      { offset: 1904 * 984, stride: 1904 },
    ]),
    close: vi.fn(),
  };
  const packed = { displayWidth: 1904, displayHeight: 984, close: vi.fn() };
  let created = false;
  vi.stubGlobal(
    'VideoFrame',
    vi.fn(function () {
      if (!created) {
        created = true;
        return raw;
      }
      return packed;
    })
  );
  const drawImage = vi.fn();
  vi.mocked(drawPreviewVisualPasses).mockImplementationOnce(async ({ clipMediaElements }) => {
    const source = clipMediaElements.values().next().value;
    if (!source || !isVideoCompositionFrameSource(source))
      throw new Error('Unnormalized native preview source');
    source.draw({ drawImage } as unknown as CanvasRenderingContext2D, 0, 0, 1280, 720);
    return null;
  });
  try {
    await renderPreviewScene(job);
    expect(raw.copyTo).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledWith(packed, 0, 0, 1280, 720);
    expect(raw.close).toHaveBeenCalledOnce();
    expect(packed.close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('returns the exact evaluated GPU camera override only after a completed frame', async () => {
  const { job } = setup();
  const { resolveVideoCompositionFrame } =
    await import('../../../../features/video/composition/timeline/frame');
  const camera = {
    ...resolveVideoCompositionFrame(job.project, 1).camera,
    viewportX: 123,
    scale: 2.4,
  };
  const gpuPreview = {
    dispose: vi.fn(),
    render: vi.fn(async (_input, passes) => {
      expect(passes.overlayFrame.camera).toBe(camera);
      return true;
    }),
  };
  await expect(renderPreviewScene({ ...job, cameraOverride: camera, gpuPreview })).resolves.toEqual(
    { camera, time: 1, renderer: { backend: 'gpu' } }
  );
  gpuPreview.render.mockResolvedValueOnce(false);
  await expect(renderPreviewScene({ ...job, cameraOverride: camera, gpuPreview })).resolves.toBe(
    false
  );
});

it('returns the camera evaluated from a bounded archive window without expanding inline samples', async () => {
  const { createVideoProjectFromRecording } =
    await import('../../../../features/video/project/factories/creation');
  const { normalizeVideoProjectCursorSkin } =
    await import('../../../../features/video/project/cursor');
  const { prepareCursorTrajectoryProject } =
    await import('../../../../features/video/project/cursor-trajectory/project-window');
  const { resolveVideoCompositionFrame } =
    await import('../../../../features/video/composition/timeline/frame');
  const project = createVideoProjectFromRecording({
    recordingId: 'archive-camera',
    filename: 'capture.webm',
    width: 100,
    height: 100,
    duration: 2,
    mimeType: 'video/webm',
    size: 10,
  });
  const clip = project.clips[0];
  if (!clip || clip.type !== 'VIDEO') throw new Error('Missing video clip');
  const descriptor: import('../../../../features/video/project/cursor-trajectory/types').CursorTrajectoryDescriptor =
    {
      format: 'cursor-trajectory-v1',
      formatVersion: 1,
      algorithm: 'sed-window-v1',
      encoding: 'json-ascii-int-v1',
      trajectoryId: 'a'.repeat(32),
      state: 'complete',
      finalized: true,
      totalBlocks: 1,
      totalRecords: 3,
      totalSamples: 2,
      totalBytes: 1000,
      streamSha256: 'b'.repeat(64),
    };
  project.cursorTrack = {
    captureMode: 'embedded-fallback',
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [],
    sourceObservations: [
      {
        recordingId: 'archive-camera',
        sourceInstanceId: clip.sourceInstanceId!,
        trajectory: descriptor,
        samples: [],
      },
    ],
  };
  project.motionRegions = [
    {
      ...createVideoProjectMotionRegion(project, 0),
      duration: 2,
      scale: 2,
      focusMode: 'CURSOR',
      zoomInDuration: 0,
      zoomOutDuration: 0,
    },
  ];
  const records: import('../../../../features/video/project/cursor-trajectory/types').CursorTrajectoryRecord[] =
    [
      {
        kind: 'segment',
        segmentId: 0,
        activeTimeUs: 0,
        width: 100,
        height: 100,
        reason: 'start',
        clock: {
          source: 'dom-event-time',
          timestampQuantumUs: null,
          resolutionBoundUs: null,
          mappingUncertaintyUs: null,
        },
      },
      ...[10, 90].map((x, i) => ({
        kind: 'sample' as const,
        segmentId: 0,
        observationSeq: i,
        activeTimeUs: i * 1_000_000,
        xQ8: x * 256,
        yQ8: 20 * 256,
        observed: true,
        visible: true,
        event: 'move' as const,
        button: 'none' as const,
        relatedObservationSeq: null,
        anchors: [],
      })),
    ];
  const prepared = await prepareCursorTrajectoryProject(project, 0.75, async () => ({
    fromTimeUs: 0,
    toTimeUs: 2_000_000,
    records,
    initialSegment: null,
  }));
  const camera = resolveVideoCompositionFrame(prepared, 0.75).camera;
  expect(camera.viewportX).not.toBe(resolveVideoCompositionFrame(project, 0.75).camera.viewportX);
  const source = { sourceWidth: 100, sourceHeight: 100, draw() {} };
  const gpuPreview = { dispose: vi.fn(), render: vi.fn(async () => true) };
  const result = await renderPreviewScene({
    canvas: document.createElement('canvas'),
    stage: null,
    project: prepared,
    currentTime: 0.75,
    imageBank: {},
    videoRefs: { current: {} },
    decodedVideoFrames: new Map([[clip.id, source]]),
    gpuPreview,
  });
  expect(result).toEqual({ camera, time: 0.75, renderer: { backend: 'gpu' } });
  expect(prepared.cursorTrack?.samples).toEqual([]);
  expect(JSON.stringify(prepared)).toBe(JSON.stringify(project));
});

it('returns a direct GPU output with the exact completed camera and time without a Canvas publication', async () => {
  const { job } = setup();
  const { resolveVideoCompositionFrame } =
    await import('../../../../features/video/composition/timeline/frame');
  const camera = {
    ...resolveVideoCompositionFrame(job.project, 1).camera,
    viewportX: 17,
    scale: 2,
  };
  const output = { canvas: document.createElement('canvas'), release: vi.fn() };
  const gpuPreview = { dispose: vi.fn(), render: vi.fn(async () => output) };
  const context = vi.spyOn(job.canvas, 'getContext');
  const acquireGpuOutput = vi.fn();
  const result = await renderPreviewScene({
    ...job,
    cameraOverride: camera,
    gpuPreview,
    acquireGpuOutput,
  });
  expect(result).toEqual({ camera, time: 1, output, renderer: { backend: 'gpu' } });
  expect(context).not.toHaveBeenCalled();
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  expect(gpuPreview.render).toHaveBeenCalledWith(
    expect.objectContaining({ acquireGpuOutput }),
    expect.anything(),
    expect.anything(),
    expect.anything(),
    expect.anything(),
    expect.anything()
  );
  expect(output.release).not.toHaveBeenCalled();
  output.release();
});

it.each(['abort', 'seek', 'unavailable'] as const)(
  'releases a completed direct output rejected after %s',
  async (operation) => {
    const { job, video } = setup();
    const output = { canvas: document.createElement('canvas'), release: vi.fn() };
    const began = Promise.withResolvers<void>(),
      finished = Promise.withResolvers<void>();
    const gpuPreview = {
      dispose: vi.fn(),
      render: vi.fn(async () => {
        began.resolve();
        await finished.promise;
        return output;
      }),
    };
    const controller = new AbortController();
    const pending = renderPreviewScene({ ...job, gpuPreview, signal: controller.signal });
    await began.promise;
    if (operation === 'abort') controller.abort();
    else if (operation === 'seek') video.dispatchEvent(new Event('seeking'));
    else Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
    expect(output.release).not.toHaveBeenCalled();
    finished.resolve();
    expect(await pending).toBe(false);
    expect(output.release).toHaveBeenCalledOnce();
    expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  'defers the Canvas frame event until frontend publication (staged: %s)',
  async (staged) => {
    const { job } = setup();
    const watermarkRenderer = {
      prepare: vi.fn(async () => ({
        bounds: { x: 0, y: 0, width: 20, height: 10 },
        draw: vi.fn(),
      })),
      clear: vi.fn(),
    };
    if (staged) job.project.watermark = { ...createQuickEditWatermark('Mark'), mode: 'text' };
    vi.mocked(drawPreviewVisualPasses).mockImplementation(async ({ canvas }) => {
      canvas.width = 640;
      canvas.height = 360;
      return {
        context: canvas.getContext('2d')!,
        bounds: { width: 640, height: 360 },
        dpr: 1,
        viewport: { width: 640, height: 360, offsetX: 0, offsetY: 0, scale: 0.5 },
      };
    });
    const notified = vi.fn();
    job.canvas.addEventListener('sniptale-preview-frame', notified);
    const result = await renderPreviewScene({ ...job, watermarkRenderer, deferFrameEvent: true });
    expect(result).toMatchObject({ time: 1, renderer: { backend: 'legacy' } });
    expect(notified).not.toHaveBeenCalled();
    await renderPreviewScene({ ...job, watermarkRenderer });
    expect(notified).toHaveBeenCalledOnce();
  }
);

it('borrows the prepared geometry and effects without disposing their caller-owned lease', async () => {
  const { job } = setup();
  const { resolveVideoCompositionRenderPasses } =
    await import('../../../../features/video/composition/timeline/render');
  const { resolvePreviewEffectRuntimeRasterScale } =
    await import('../../../../workflows/video/native-composition/canvas');
  const passes = resolveVideoCompositionRenderPasses(job.project, job.currentTime);
  const dispose = vi.fn();
  const effects = {
    kind: 'gpu-scene' as const,
    framesByTime: new Map(),
    overlayFrames: new Map(),
    dispose,
  };
  const cameraOverride = { ...passes.overlayFrame.camera, scale: 1.7 };
  passes.overlayFrame.camera = cameraOverride;
  for (const pass of passes.visualPasses) pass.frame.camera = cameraOverride;
  const prepareImages = vi.fn(async () => undefined);
  const render = vi.fn<NativeGpuPreviewRenderer['render']>(
    async (_input, frame, _finish, _invalidated, supplied) => {
      expect(frame).toBe(passes);
      if (typeof supplied !== 'function') throw new Error('Expected effect resolver.');
      const borrowed = await supplied(async () => {
        throw new Error('Unexpected dependent input.');
      });
      expect(borrowed).toBe(effects);
      return true;
    }
  );
  const presentation = await renderPreviewScene({
    ...job,
    cameraOverride,
    prepareImages,
    gpuPreview: { render, dispose: vi.fn() },
    preparedFrame: {
      passes,
      effects,
      rasterScale: resolvePreviewEffectRuntimeRasterScale(job),
      compositionTime: job.currentTime,
      sourcePresentation: new Map(),
    },
  });
  expect(presentation).toMatchObject({ camera: cameraOverride, time: job.currentTime });
  expect(prepareImages).not.toHaveBeenCalled();
  expect(dispose).not.toHaveBeenCalled();
  effects.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('defers Canvas fallback for an admitted GPU-only job before any legacy draw', async () => {
  const { job } = setup();
  const render = vi.fn<NativeGpuPreviewRenderer['render']>(async () => undefined);
  await expect(
    renderPreviewScene({ ...job, gpuOnly: true, gpuPreview: { render, dispose: vi.fn() } })
  ).rejects.toBeInstanceOf(PreviewGpuSerialFallback);
  expect(drawPreviewVisualPasses).not.toHaveBeenCalled();
});
