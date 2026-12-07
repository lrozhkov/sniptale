// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createVideoProjectMotionRegion } from '../../../features/video/project/motion';
import { DEFAULT_CAMERA_DEPTH } from '../../../features/video/project/motion/spatial';
import { createReviewFramePreparationScheduler } from '../../../workflows/video/preview-frame-preparation';
import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';
import {
  createProject,
  createImageClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { resolveVideoCompositionFrame } from '../../../features/video/composition/timeline/frame';
import type {
  GpuPreviewLayer,
  GpuPreviewRenderer,
} from '../../../features/video/composition/canvas/gpu-preview';
import type { GpuPreviewTargetFactory } from '../../../features/video/composition/canvas/preview-presentation';
import type { PreviewSceneRenderInput, PreviewScenePresentation } from '../stage/scene/types';
import { createGpuPreviewRenderer } from '../../../features/video/composition/canvas/gpu-preview';
import { renderNativeCompositionScene as renderPreviewScene } from '../../../workflows/video/native-composition/render-scene';
import { createVideoPreviewFrameMaterializer } from './materializer';
import { validateGpuPreviewFrame } from '../../../features/video/composition/canvas/gpu-preview-plan';

vi.mock('../../../features/video/composition/canvas/gpu-preview', async (original) => ({
  ...(await original<typeof import('../../../features/video/composition/canvas/gpu-preview')>()),
  createGpuPreviewRenderer: vi.fn(),
}));
vi.mock('../../../workflows/video/native-composition/gpu-preview', () => ({
  createNativeGpuPreviewRenderer: () => ({ acceptsNativeFrames: true, dispose: vi.fn() }),
}));
vi.mock('../../../workflows/video/native-composition/render-scene', () => ({
  renderNativeCompositionScene: vi.fn(),
}));
vi.mock('../../../workflows/video-review/decoded-video-sample', () => ({
  createCompositionCutSampleSource: () => ({
    sample: async () => ({ media: new Map(), release() {} }),
    dispose() {},
  }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  document.body.replaceChildren();
});

function fixture(
  type: 'dissolve' | 'fade-black' = 'dissolve',
  sampling?: 'cut',
  rasterSize = { width: 8, height: 4 },
  useMounted = false
) {
  const project = createEmptyVideoProject('GPU joins');
  project.fps = 4;
  project.duration = 2;
  project.clips = [createImageClip({ id: 'intro', trackId: project.tracks[0]!.id, duration: 1 })];
  project.compositionJoins = [
    {
      id: 'join',
      clipId: 'intro',
      edge: 'end',
      ...(sampling ? { sampling } : {}),
      transition: { type, before: 0.5, after: 0.5, color: '#ffffff' },
    },
  ];
  const sources: {
    canvas: HTMLCanvasElement;
    releaseImage: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }[] = [];
  const nativeRenderer: GpuPreviewRenderer = {
    allocatedBytes: 0,
    render: vi.fn(),
    dispose: vi.fn(),
    createSurface: vi.fn((canvas) => {
      const surface = {
        canvas,
        present: vi.fn(async () => {}),
        releaseImage: vi.fn(),
        dispose: vi.fn(),
      };
      sources.push(surface);
      return surface;
    }),
  };
  const nestedSources: {
    canvas: HTMLCanvasElement;
    present: ReturnType<typeof vi.fn>;
    releaseImage: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }[] = [];
  const bitmap = Object.assign(document.createElement('canvas'), { close: vi.fn() });
  const finalRenderer: GpuPreviewRenderer = {
    allocatedBytes: 0,
    render: vi.fn(async () => bitmap),
    dispose: vi.fn(),
    createSurface: vi.fn((canvas) => {
      const surface = {
        canvas,
        present: vi.fn(async (_request: Parameters<GpuPreviewRenderer['render']>[0]) => {}),
        releaseImage: vi.fn(),
        dispose: vi.fn(),
      };
      nestedSources.push(surface);
      return surface;
    }),
  };
  vi.mocked(createGpuPreviewRenderer).mockResolvedValue(finalRenderer);
  vi.mocked(renderPreviewScene).mockImplementation(
    async (input: PreviewSceneRenderInput): Promise<PreviewScenePresentation> => {
      const camera =
        input.cameraOverride ??
        resolveVideoCompositionFrame(input.project, input.currentTime).camera;
      if (input.consumeGpuFrame) {
        const pixels = document.createElement('canvas');
        pixels.dataset['time'] = String(input.currentTime);
        const size = { width: 8, height: 4 };
        await input.consumeGpuFrame(
          nativeRenderer,
          {
            kind: 'group',
            output: size,
            logical: size,
            layers: [
              {
                source: pixels,
                rect: { x: 0, y: 0, ...size },
                inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
              },
            ],
          },
          () => {}
        );
        return { camera, time: input.currentTime, renderer: { backend: 'gpu' } };
      }
      if (!input.acquireGpuOutput)
        return { camera, time: input.currentTime, renderer: { backend: 'gpu' } };
      const target = input.acquireGpuOutput({ width: 8, height: 4 }, nativeRenderer);
      await target.surface.present({
        output: { width: 8, height: 4 },
        logical: { width: 8, height: 4 },
        layers: [],
        signal: input.signal!,
      });
      return {
        camera,
        time: input.currentTime,
        renderer: { backend: 'gpu' },
        output: { canvas: target.canvas, release: target.release },
      };
    }
  );
  const present = vi.fn(async (_request: Parameters<GpuPreviewRenderer['render']>[0]) => {});
  const release = vi.fn();
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = 8;
  finalCanvas.height = 4;
  const acquire = vi.fn<GpuPreviewTargetFactory>(() => ({
    canvas: finalCanvas,
    surface: { canvas: finalCanvas, present, dispose: vi.fn() },
    release,
  }));
  const draw = vi.spyOn(Object.getPrototypeOf(finalCanvas.getContext('2d')!), 'drawImage');
  const returnBackend = vi.fn();
  const mounted = {
    acceptsNativeFrames: true,
    render: vi.fn(),
    dispose: vi.fn(),
    acquireCompositionBackend: vi.fn(async () => ({
      renderer: nativeRenderer,
      release: returnBackend,
      reportDeviceFailure: vi.fn(),
    })),
  };
  const owner = createVideoPreviewFrameMaterializer({
    ...(useMounted ? { gpuPreview: mounted } : {}),
    assetUrls: {},
    ownerDocument: document,
    project,
    rasterSize,
  });
  return {
    project,
    owner,
    mounted,
    returnBackend,
    sources,
    nestedSources,
    nativeRenderer,
    finalRenderer,
    finalCanvas,
    acquire,
    present,
    release,
    draw,
  };
}
function groupLayers(layers: readonly GpuPreviewLayer[]) {
  const group = layers.find(
    (layer) => 'kind' in layer.source && layer.source.kind === 'group'
  )?.source;
  if (!group || !('kind' in group) || group.kind !== 'group')
    throw new Error('Missing GPU endpoint group');
  return group.layers;
}

it('hands off final GPU output and reuses private endpoints across blend weights', async () => {
  const f = fixture();
  try {
    const first = await f.owner.renderFrameWithPresentation(
      1,
      new AbortController().signal,
      undefined,
      f.acquire
    );
    expect(first.canvas).toBe(f.finalCanvas);
    expect(first.presentation.output?.canvas).toBe(f.finalCanvas);
    expect(first.presentation.time).toBe(1);
    expect(first.presentation.camera).toEqual(resolveVideoCompositionFrame(f.project, 1).camera);
    expect(f.acquire).toHaveBeenCalledOnce();
    expect(f.sources).toHaveLength(2);
    expect(vi.mocked(renderPreviewScene).mock.calls.map(([input]) => input.currentTime)).toEqual([
      0.75, 1,
    ]);
    expect(
      vi
        .mocked(renderPreviewScene)
        .mock.calls.every(
          ([input]) => input.acquireGpuOutput !== f.acquire && input.sceneEdges === 'omit'
        )
    ).toBe(true);
    const layers = groupLayers(f.present.mock.calls[0]![0].layers);
    expect(layers.map(({ source, opacity, blend }) => ({ source, opacity, blend }))).toEqual([
      { source: f.sources[0]!.canvas, opacity: 0.5, blend: undefined },
      { source: f.sources[1]!.canvas, opacity: 0.5, blend: 'add' },
    ]);
    first.presentation.output?.release();
    const next = await f.owner.renderFrameWithPresentation(
      1.1,
      new AbortController().signal,
      undefined,
      f.acquire
    );
    expect(renderPreviewScene).toHaveBeenCalledTimes(2);
    const nextLayers = groupLayers(f.present.mock.calls[1]![0].layers);
    expect(nextLayers[0]!.source).toBe(layers[0]!.source);
    expect(nextLayers[1]!.opacity).toBeCloseTo(0.6);
    expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 0)).toBe(true);
    expect(f.draw).not.toHaveBeenCalled();
    next.presentation.output?.release();
  } finally {
    f.owner.dispose();
  }
  expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 1)).toBe(true);
});

it('preserves exact moving-cut clocks and camera while using source-over group semantics', async () => {
  const f = fixture('dissolve', 'cut');
  const camera = { ...resolveVideoCompositionFrame(f.project, 0.85).camera, viewportX: 0.125 };
  try {
    const frame = await f.owner.renderFrameWithPresentation(
      0.85,
      new AbortController().signal,
      camera,
      f.acquire
    );
    expect(vi.mocked(renderPreviewScene).mock.calls.map(([input]) => input.currentTime)).toEqual([
      0.85, 1,
    ]);
    expect(
      vi.mocked(renderPreviewScene).mock.calls.every(([input]) => input.cameraOverride === camera)
    ).toBe(true);
    expect(frame.presentation.camera).toBe(camera);
    expect(frame.presentation.time).toBe(0.85);
    const layers = groupLayers(f.present.mock.calls[0]![0].layers);
    expect(layers[0]!.opacity).toBe(1);
    expect(layers[1]!.opacity).toBeCloseTo(0.35);
    expect(layers[1]!.blend).toBe('over');
    expect(f.draw).not.toHaveBeenCalled();
    frame.presentation.output?.release();
  } finally {
    f.owner.dispose();
  }
});

it.each(['abort', 'dispose'] as const)(
  'pins the retained pair through the final GPU fence after %s',
  async (reason) => {
    const f = fixture();
    const fence = Promise.withResolvers<void>();
    f.present.mockReturnValueOnce(fence.promise);
    const controller = new AbortController();
    const run = f.owner.renderFrameWithPresentation(1, controller.signal, undefined, f.acquire);
    const rejected = expect(run).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(f.present).toHaveBeenCalledOnce());
    if (reason === 'abort') controller.abort();
    else f.owner.dispose();
    expect(f.sources).toHaveLength(2);
    expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 0)).toBe(true);
    expect(f.release).not.toHaveBeenCalled();
    fence.resolve();
    await rejected;
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 1)).toBe(true);
    expect(f.draw).not.toHaveBeenCalled();
    f.owner.dispose();
  }
);

it('retains the current color-join source through final completion and applies color with GPU opacity', async () => {
  const f = fixture('fade-black');
  const fence = Promise.withResolvers<void>();
  f.present.mockReturnValueOnce(fence.promise);
  try {
    const run = f.owner.renderFrameWithPresentation(
      1.25,
      new AbortController().signal,
      undefined,
      f.acquire
    );
    await vi.waitFor(() => expect(f.present).toHaveBeenCalledOnce());
    expect(vi.mocked(renderPreviewScene).mock.calls.map(([input]) => input.currentTime)).toEqual([
      1.25,
    ]);
    expect(f.sources).toHaveLength(1);
    expect(f.sources[0]!.releaseImage).not.toHaveBeenCalled();
    const layers = f.present.mock.calls[0]![0].layers;
    expect(layers[0]!.source).toBe(f.sources[0]!.canvas);
    const artwork = layers[1]!;
    expect(artwork.opacity).toBeCloseTo(0.5);
    expect(artwork.source).toBeInstanceOf(HTMLCanvasElement);
    if (!(artwork.source instanceof HTMLCanvasElement))
      throw new Error('Missing solid color source');
    expect([artwork.source.width, artwork.source.height]).toEqual([1, 1]);
    expect(Array.from(artwork.source.getContext('2d')!.getImageData(0, 0, 1, 1).data)).toEqual([
      255, 255, 255, 255,
    ]);
    fence.resolve();
    const frame = await run;
    expect(f.sources[0]!.releaseImage).toHaveBeenCalledOnce();
    expect(f.release).not.toHaveBeenCalled();
    expect(f.draw).not.toHaveBeenCalled();
    frame.presentation.output?.release();
  } finally {
    fence.resolve();
    f.owner.dispose();
  }
});

it('retires cached endpoints after source and camera edits before preparing a new immutable pair', async () => {
  const f = fixture();
  try {
    const signal = new AbortController().signal;
    const first = await f.owner.renderFrameWithPresentation(1, signal, undefined, f.acquire);
    first.presentation.output?.release();
    const changed = {
      ...f.project,
      clips: f.project.clips.map((clip) =>
        'transform' in clip
          ? { ...clip, transform: { ...clip.transform, x: clip.transform.x + 0.1 } }
          : clip
      ),
    };
    expect(f.owner.updateProject(changed)).toBe(true);
    expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 1)).toBe(true);
    const second = await f.owner.renderFrameWithPresentation(1, signal, undefined, f.acquire);
    second.presentation.output?.release();
    expect(renderPreviewScene).toHaveBeenCalledTimes(4);
    const camera = { ...resolveVideoCompositionFrame(changed, 1).camera, viewportX: 0.25 };
    const third = await f.owner.renderFrameWithPresentation(1, signal, camera, f.acquire);
    third.presentation.output?.release();
    expect(renderPreviewScene).toHaveBeenCalledTimes(6);
    expect(third.presentation.camera).toBe(camera);
    expect(f.draw).not.toHaveBeenCalled();
  } finally {
    f.owner.dispose();
  }
});

it.each([1, 2])(
  'cleans up a failure in sample %i and permits a complete retry',
  async (failedSample) => {
    const f = fixture();
    const scene = vi.mocked(renderPreviewScene).getMockImplementation()!;
    if (failedSample === 2) vi.mocked(renderPreviewScene).mockImplementationOnce(scene);
    vi.mocked(renderPreviewScene).mockRejectedValueOnce(new Error('sample failed'));
    try {
      const signal = new AbortController().signal;
      await expect(
        f.owner.renderFrameWithPresentation(1, signal, undefined, f.acquire)
      ).rejects.toThrow('sample failed');
      expect(f.acquire).not.toHaveBeenCalled();
      expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 1)).toBe(true);
      const frame = await f.owner.renderFrameWithPresentation(1, signal, undefined, f.acquire);
      expect(frame.canvas).toBe(f.finalCanvas);
      expect(renderPreviewScene).toHaveBeenCalledTimes(failedSample + 2);
      expect(f.present).toHaveBeenCalledOnce();
      expect(f.draw).not.toHaveBeenCalled();
      frame.presentation.output?.release();
    } finally {
      f.owner.dispose();
    }
  }
);

it('adds the outer scene fade once as GPU artwork after the complete endpoint group', async () => {
  const f = fixture();
  f.project.sceneEdges = {
    intro: { enabled: true, duration: 2 },
    outro: { enabled: false, duration: 0.4 },
  };
  try {
    const frame = await f.owner.renderFrameWithPresentation(
      1,
      new AbortController().signal,
      undefined,
      f.acquire
    );
    const layers = f.present.mock.calls[0]![0].layers;
    expect(groupLayers(layers)).toHaveLength(2);
    expect(layers).toHaveLength(2);
    expect(layers[1]!.opacity).toBeCloseTo(1 - 1 / 1.75);
    expect(
      vi.mocked(renderPreviewScene).mock.calls.every(([input]) => input.sceneEdges === 'omit')
    ).toBe(true);
    expect(f.draw).not.toHaveBeenCalled();
    frame.presentation.output?.release();
  } finally {
    f.owner.dispose();
  }
});

it.each([false, true])(
  'composes a nested cut with one frontend acquisition on mounted device %s',
  async (mounted) => {
    const f = fixture();
    const leases = mounted ? enableMaterials(f.nativeRenderer) : [];
    const base = createImageClip({ trackId: f.project.tracks[0]!.id });
    const project = {
      ...f.project,
      fps: 10,
      duration: 3,
      clips: [
        { ...base, id: 'intro', startTime: 0, duration: 1 },
        { ...base, id: 'left', startTime: 1, duration: 0.9 },
        { ...base, id: 'right', startTime: 1.9, duration: 0.1 },
        { ...base, id: 'outro', startTime: 2, duration: 1 },
      ],
      compositionJoins: [
        {
          id: 'intro',
          clipId: 'intro',
          edge: 'end' as const,
          transition: { type: 'dissolve' as const, before: 0.2, after: 0.3 },
        },
        {
          id: 'cut',
          clipId: 'right',
          edge: 'start' as const,
          sampling: 'cut' as const,
          transition: { type: 'dissolve' as const, before: 0.2, after: 0.1 },
        },
        {
          id: 'outro',
          clipId: 'outro',
          edge: 'start' as const,
          transition: { type: 'dissolve' as const, before: 0.3, after: 0.2 },
        },
      ],
    };
    // A different clip inventory requires a new materializer owner.
    f.owner.dispose();
    const owner = createVideoPreviewFrameMaterializer({
      ...(mounted ? { gpuPreview: f.mounted } : {}),
      assetUrls: {},
      ownerDocument: document,
      project,
      rasterSize: { width: 8, height: 4 },
    });
    try {
      const frame = await owner.renderFrameWithPresentation(
        2,
        new AbortController().signal,
        undefined,
        f.acquire
      );
      expect(f.acquire).toHaveBeenCalledOnce();
      expect(f.present).toHaveBeenCalledOnce();
      const outer = groupLayers(f.present.mock.calls[0]![0].layers);
      expect(outer[1]!.blend).toBe('add');
      if (mounted) {
        expect(f.sources).toHaveLength(0);
        expect(f.nestedSources).toHaveLength(0);
        expect(leases).toHaveLength(3);
        const inner = vi.mocked(f.nativeRenderer.renderMaterial!).mock.calls[1]![0].layers;
        expect(inner[0]!.source).toBe(leases[0]!.source);
        expect(inner[0]!.opacity).toBe(1);
        expect(inner[1]!.blend).toBe('over');
        expect(outer.map((layer) => layer.source)).toEqual([leases[1]!.source, leases[2]!.source]);
      } else {
        expect(f.nestedSources).toHaveLength(1);
        const inner = groupLayers(f.nestedSources[0]!.present.mock.calls[0]![0].layers);
        expect(inner[0]!.opacity).toBe(1);
        expect(inner[1]!.blend).toBe('over');
        expect(outer[0]!.source).toBe(f.nestedSources[0]!.canvas);
        expect(f.nestedSources[0]!.releaseImage).not.toHaveBeenCalled();
      }
      expect(f.draw).not.toHaveBeenCalled();
      frame.presentation.output?.release();
      const outside = await owner.renderFrameWithPresentation(
        0.1,
        new AbortController().signal,
        undefined,
        f.acquire
      );
      outside.presentation.output?.release();
      if (mounted)
        expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
      else expect(f.nestedSources[0]!.dispose).toHaveBeenCalledOnce();
    } finally {
      owner.dispose();
    }
    if (!mounted) expect(f.nestedSources[0]!.releaseImage).toHaveBeenCalledOnce();
    expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 1)).toBe(true);
  }
);

it('publishes GPU joins when the raster comes from export settings', async () => {
  vi.stubGlobal('VideoFrame', class {});
  const settings = {
    width: 8,
    height: 4,
    format: 'WEBM',
    quality: 'HIGH',
    downloadAfterExport: false,
  };
  const f = fixture('dissolve', undefined, settings);
  f.present.mockImplementation(async (request) => {
    validateGpuPreviewFrame(request, 8192);
  });
  try {
    const frame = await f.owner.renderFrameWithPresentation(
      1,
      new AbortController().signal,
      undefined,
      f.acquire
    );
    expect(frame.canvas).toBe(f.finalCanvas);
    expect(frame.presentation.renderer?.backend).toBe('gpu');
    expect(f.present).toHaveBeenCalledOnce();
    expect(settings).toEqual({
      width: 8,
      height: 4,
      format: 'WEBM',
      quality: 'HIGH',
      downloadAfterExport: false,
    });
    frame.presentation.output?.release();
  } finally {
    f.owner.dispose();
  }
  expect(f.sources.every((source) => source.releaseImage.mock.calls.length === 1)).toBe(true);
});

it('borrows the mounted device for cut endpoints and retains it through final publication', async () => {
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  enableMaterials(f.nativeRenderer);
  const frame = await f.owner.renderFrameWithPresentation(
    1,
    new AbortController().signal,
    undefined,
    f.acquire
  );
  try {
    expect(renderPreviewScene).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(renderPreviewScene).mock.calls.every(([input]) => input.gpuPreview === f.mounted)
    ).toBe(true);
    expect(f.acquire).toHaveBeenCalledWith({ width: 8, height: 4 }, f.nativeRenderer);
    expect(f.mounted.acquireCompositionBackend).toHaveBeenCalledOnce();
    expect(createGpuPreviewRenderer).not.toHaveBeenCalled();
    f.owner.dispose();
    expect(f.returnBackend).not.toHaveBeenCalled();
  } finally {
    frame.presentation.output?.release();
    f.owner.dispose();
  }
  expect(f.returnBackend).toHaveBeenCalledOnce();
  expect(f.nativeRenderer.dispose).not.toHaveBeenCalled();
  expect(f.mounted.dispose).not.toHaveBeenCalled();
});

function enableMaterials(renderer: GpuPreviewRenderer) {
  const leases: {
    source: { kind: 'gpu-material'; width: number; height: number };
    release: ReturnType<typeof vi.fn>;
  }[] = [];
  renderer.renderMaterial = vi.fn(async (request) => {
    const lease = {
      source: { kind: 'gpu-material' as const, ...request.output },
      release: vi.fn(),
    };
    leases.push(lease);
    return lease;
  });
  return leases;
}

it('submits the moving scene inside the final cut and reuses the stationary device texture', async () => {
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const leases = enableMaterials(f.nativeRenderer);
  const signal = new AbortController().signal;
  try {
    for (const time of [0.85, 0.9]) {
      const frame = await f.owner.renderFrameWithPresentation(time, signal, undefined, f.acquire);
      frame.presentation.output?.release();
    }
    expect(leases).toHaveLength(1);
    expect(f.sources).toHaveLength(0);
    expect(f.present).toHaveBeenCalledTimes(2);
    expect(vi.mocked(renderPreviewScene).mock.calls.map(([input]) => input.currentTime)).toEqual([
      1, 0.85, 0.9,
    ]);
    for (const [index, time] of [0.85, 0.9].entries()) {
      const [moving, fixed] = groupLayers(f.present.mock.calls[index]![0].layers);
      const pixels = groupLayers([moving!])[0]!.source;
      expect(pixels instanceof HTMLCanvasElement && pixels.dataset['time']).toBe(String(time));
      expect(fixed!.source).toBe(leases[0]!.source);
      expect(fixed!.opacity).toBeCloseTo(time - 0.5);
      expect(fixed!.blend).toBe('over');
    }
    const after = await f.owner.renderFrameWithPresentation(1.1, signal, undefined, f.acquire);
    expect(leases).toHaveLength(2);
    expect(leases[0]!.release).toHaveBeenCalledOnce();
    expect(groupLayers(f.present.mock.calls[2]![0].layers)[0]!.source).toBe(leases[1]!.source);
    after.presentation.output?.release();
  } finally {
    f.owner.dispose();
  }
  expect(leases.every((lease) => lease.release.mock.calls.length === 1)).toBe(true);
});

it('holds GPU graph inputs until the submitted target settles on teardown', async () => {
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const leases = enableMaterials(f.nativeRenderer);
  const fence = Promise.withResolvers<void>();
  f.present.mockReturnValueOnce(fence.promise);
  const run = f.owner.renderFrameWithPresentation(
    0.85,
    new AbortController().signal,
    undefined,
    f.acquire
  );
  try {
    await vi.waitFor(() => expect(f.present).toHaveBeenCalledOnce());
    f.owner.dispose();
    expect(leases).toHaveLength(1);
    expect(leases[0]!.release).not.toHaveBeenCalled();
    expect(f.release).not.toHaveBeenCalled();
  } finally {
    f.owner.dispose();
    const settled = expect(run).rejects.toMatchObject({ name: 'AbortError' });
    fence.resolve();
    await settled;
  }
  expect(leases[0]!.release).toHaveBeenCalledOnce();
  expect(f.release).toHaveBeenCalledOnce();
});

it('draws each distinct leaf once across all eighteen output times of a mounted cut', async () => {
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const materials = enableMaterials(f.nativeRenderer);
  const signal = new AbortController().signal;
  const times = Array.from({ length: 18 }, (_, tick) => (21 + tick) / 30);
  try {
    expect(
      f.owner.updateProject({
        ...f.project,
        fps: 30,
        compositionJoins: [
          {
            ...f.project.compositionJoins![0]!,
            transition: { type: 'dissolve', before: 0.3, after: 0.3 },
          },
        ],
      })
    ).toBe(true);
    for (const time of times) {
      const frame = await f.owner.renderFrameWithPresentation(time, signal, undefined, f.acquire);
      expect(frame.presentation.time).toBe(time);
      frame.presentation.output?.release();
    }
    const poses = vi.mocked(renderPreviewScene).mock.calls.map(([input]) => input.currentTime);
    expect(poses).toHaveLength(19);
    expect(new Set(poses).size).toBe(19);
    expect(materials).toHaveLength(2);
    expect(groupLayers(f.present.mock.calls[9]![0].layers)[1]!.source).toBe(materials[0]!.source);
    expect(f.present).toHaveBeenCalledTimes(18);
  } finally {
    f.owner.dispose();
  }
  for (const material of materials) expect(material.release).toHaveBeenCalledOnce();
});

it.each(['unavailable', 'device-failed'] as const)(
  'reports the mounted GPU cause %s when a cut uses Canvas',
  async (fallbackReason) => {
    const f = fixture('dissolve', 'cut');
    const acquireCompositionBackend = vi.fn(async () => null);
    const owner = createVideoPreviewFrameMaterializer({
      project: f.project,
      ownerDocument: document,
      rasterSize: { width: 8, height: 4 },
      assetUrls: {},
      gpuPreview: { ...f.mounted, acquireCompositionBackend, fallbackReason },
    });
    try {
      const frame = await owner.renderFrameWithPresentation(0.9, new AbortController().signal);
      expect(frame.presentation.renderer).toEqual({ backend: 'legacy', fallback: fallbackReason });
      expect(acquireCompositionBackend).toHaveBeenCalledOnce();
      expect(createGpuPreviewRenderer).not.toHaveBeenCalled();
    } finally {
      owner.dispose();
      f.owner.dispose();
    }
  }
);

it('signals only the final cut submission while its physical fence still holds the output', async () => {
  const f = fixture('dissolve', 'cut');
  const fence = Promise.withResolvers<void>();
  const inFinal = Promise.withResolvers<void>();
  const submitted = vi.fn();
  f.present.mockImplementation(async (request) => {
    expect(submitted).not.toHaveBeenCalled();
    request.onSubmitted?.();
    inFinal.resolve();
    await fence.promise;
  });
  const frame = f.owner.renderFrameWithPresentation(
    1,
    new AbortController().signal,
    undefined,
    f.acquire,
    undefined,
    submitted
  );
  try {
    await inFinal.promise;
    expect(f.sources).toHaveLength(2);
    expect(submitted).toHaveBeenCalledOnce();
    expect(f.release).not.toHaveBeenCalled();
  } finally {
    fence.resolve();
    const result = await frame;
    result.presentation.output?.release();
    f.owner.dispose();
  }
  expect(f.release).toHaveBeenCalledOnce();
});

it('submits the next isolated cut with the same held texture while the first output is still pending', async () => {
  vi.stubGlobal('VideoFrame', class {});
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const materials = enableMaterials(f.nativeRenderer);
  const controller = new AbortController();
  const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
  const submitted = gates.map(() => Promise.withResolvers<void>());
  let index = 0;
  f.present.mockImplementation(async (request) => {
    const position = index++;
    request.onSubmitted?.();
    submitted[position]!.resolve();
    await gates[position]!.promise;
  });
  const input: PreviewSceneRenderInput = {
    project: f.project,
    currentTime: 0.75,
    isPlaybackFrame: true,
    stage: document.createElement('div'),
    canvas: f.finalCanvas,
    imageBank: {},
    videoRefs: { current: {} },
    signal: controller.signal,
    gpuOnly: true,
    gpuPreview: f.mounted,
    acquireGpuOutput: f.acquire,
    sourceRuntime: {
      selected: true,
      acquire: async () => ({ bindings: new Map(), release: vi.fn() }),
    },
  };
  const next = { ...input, currentTime: 0.875 };
  const after = { ...input, currentTime: 1.125 };
  const a = (await f.owner.prepareFrame(input))!;
  const b = (await f.owner.prepareFrame(next))!;
  const c = (await f.owner.prepareFrame(after))!;
  const first = a.draw(input, controller.signal);
  let second: ReturnType<typeof a.draw> | undefined;
  let third: ReturnType<typeof a.draw> | undefined;
  try {
    await submitted[0]!.promise;
    second = b.draw(next, controller.signal);
    await Promise.race([submitted[1]!.promise, second.then(() => {})]);
    expect(f.present).toHaveBeenCalledTimes(2);
    expect(materials).toHaveLength(1);
    const fixed = f.present.mock.calls.map(([request]) => groupLayers(request.layers)[1]!.source);
    expect(fixed).toEqual([materials[0]!.source, materials[0]!.source]);
    gates[1]!.resolve();
    const later = await second;
    expect(later.presentation.time).toBe(next.currentTime);
    later.presentation.output?.release();
    expect(materials[0]!.release).not.toHaveBeenCalled();
    third = c.draw(after, controller.signal);
    await Promise.race([submitted[2]!.promise, third.then(() => {})]);
    expect(materials).toHaveLength(2);
    expect(materials[0]!.release).not.toHaveBeenCalled();
    gates[0]!.resolve();
    await first;
    expect(materials[0]!.release).toHaveBeenCalledOnce();
    expect(materials[1]!.release).not.toHaveBeenCalled();
  } finally {
    for (const gate of gates) gate.resolve();
    const earlier = await first;
    earlier.presentation.output?.release();
    await second?.catch(() => undefined);
    const last = await third;
    last?.presentation.output?.release();
    a.release();
    b.release();
    c.release();
    f.owner.dispose();
  }
  expect(materials[0]!.release).toHaveBeenCalledOnce();
});

it('draws a single scene directly after a submitted cut without cancelling its pending output', async () => {
  vi.stubGlobal('VideoFrame', class {});
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const materials = enableMaterials(f.nativeRenderer);
  const signal = new AbortController().signal;
  const submitted = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  f.present.mockImplementationOnce(async () => {
    submitted.resolve();
    await gate.promise;
  });
  const input: PreviewSceneRenderInput = {
    project: f.project,
    currentTime: 1.25,
    isPlaybackFrame: true,
    canvas: f.finalCanvas,
    stage: document.createElement('div'),
    imageBank: {},
    videoRefs: { current: {} },
    signal,
    gpuOnly: true,
    gpuPreview: f.mounted,
    acquireGpuOutput: f.acquire,
    sourceRuntime: { selected: true, acquire: async () => ({ bindings: new Map(), release() {} }) },
  };
  const next = { ...input, currentTime: 1.5 };
  const a = (await f.owner.prepareFrame(input))!;
  const b = (await f.owner.prepareFrame(next))!;
  const first = a.draw(input, signal);
  try {
    await Promise.race([submitted.promise, first.then(() => {})]);
    expect(f.present).toHaveBeenCalledOnce();
    expect(b.gpuIsolated).toBe(true);
    const second = await b.draw(next, signal);
    try {
      expect(second.presentation.time).toBe(1.5);
      expect(f.present).toHaveBeenCalledTimes(2);
      expect(vi.mocked(renderPreviewScene).mock.lastCall![0].consumeGpuFrame).toBeUndefined();
      expect(vi.mocked(renderPreviewScene).mock.lastCall![0].acquireGpuOutput).toBe(f.acquire);
      expect(materials[0]!.release).not.toHaveBeenCalled();
    } finally {
      second.presentation.output?.release();
    }
    gate.resolve();
    const completed = await first;
    expect(completed.presentation.time).toBe(1.25);
    expect(materials[0]!.release).toHaveBeenCalledOnce();
  } finally {
    gate.resolve();
    const completed = await first;
    completed.presentation.output?.release();
    a.release();
    b.release();
    f.owner.dispose();
  }
});

it('lets the common materializer declare the spatial program before drawing the ordinary output', async () => {
  vi.stubGlobal('VideoFrame', class {});
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const project = {
    ...f.project,
    compositionJoins: [],
    motionRegions: [
      {
        ...createVideoProjectMotionRegion(f.project, 1),
        duration: 1,
        zoomInDuration: 0,
        zoomOutDuration: 0,
        depthOfField: { ...DEFAULT_CAMERA_DEPTH, enabled: true },
      },
    ],
  };
  expect(f.owner.updateProject(project)).toBe(true);
  const controller = new AbortController();
  const compile = Promise.withResolvers<void>();
  f.nativeRenderer.prepareRasterProgram = vi.fn(() => compile.promise);
  const queue = createReviewFramePreparationScheduler();
  queue.observe(0.25);
  const input: PreviewSceneRenderInput = {
    project,
    currentTime: 0.25,
    isPlaybackFrame: true,
    canvas: f.finalCanvas,
    stage: document.createElement('div'),
    imageBank: {},
    videoRefs: { current: {} },
    gpuOnly: true,
    gpuPreview: f.mounted,
    acquireGpuOutput: f.acquire,
    signal: controller.signal,
    sourceRuntime: { selected: true, acquire: async () => ({ bindings: new Map(), release() {} }) },
    effectPreparation: {
      project,
      time: 0.25,
      context: { project, queue, signal: controller.signal },
    },
  };
  const frame = await f.owner.prepareFrame(input);
  try {
    expect(frame).toBeDefined();
    await vi.waitFor(() =>
      expect(f.nativeRenderer.prepareRasterProgram).toHaveBeenCalledWith(
        'raster-effects',
        expect.any(AbortSignal)
      )
    );
    const current = await frame!.draw(input, controller.signal);
    current.presentation.output?.release();
    expect(current.presentation.time).toBe(0.25);
  } finally {
    frame?.release();
    controller.abort();
    compile.resolve();
    f.owner.dispose();
  }
});

it('declares a future image once and keeps the current frame independent of its load', async () => {
  vi.stubGlobal('VideoFrame', class {});
  const f = fixture('dissolve', 'cut', { width: 8, height: 4 }, true);
  const clip = createImageClip({ id: 'future', startTime: 1, duration: 1 });
  const project = createProject([clip]);
  project.width = 8;
  project.height = 4;
  project.duration = 2;
  const created: HTMLImageElement[] = [];
  let loaded = false;
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
    const element = create(tag, options);
    if (tag === 'img') {
      const image = element as HTMLImageElement;
      Object.defineProperties(image, {
        complete: { get: () => loaded },
        naturalWidth: { value: 8 },
        naturalHeight: { value: 4 },
      });
      created.push(image);
    }
    return element;
  });
  const owner = createVideoPreviewFrameMaterializer({
    project,
    ownerDocument: document,
    assetUrls: { [clip.assetId]: 'blob:future' },
    rasterSize: { width: 8, height: 4 },
    gpuPreview: f.mounted,
  });
  const controller = new AbortController();
  const queue = createReviewFramePreparationScheduler();
  queue.observe(0.25);
  const input: PreviewSceneRenderInput = {
    project,
    currentTime: 0.25,
    isPlaybackFrame: true,
    canvas: f.finalCanvas,
    stage: document.createElement('div'),
    imageBank: {},
    videoRefs: { current: {} },
    assetUrls: { [clip.assetId]: 'blob:future' },
    gpuOnly: true,
    gpuPreview: f.mounted,
    acquireGpuOutput: f.acquire,
    signal: controller.signal,
    sourceRuntime: { selected: true, acquire: async () => ({ bindings: new Map(), release() {} }) },
    effectPreparation: {
      project,
      time: 0.25,
      context: { project, queue, signal: controller.signal },
    },
  };
  try {
    expect(created).toHaveLength(0);
    const current = (await owner.prepareFrame(input))!;
    await vi.waitFor(() => expect(created).toHaveLength(1));
    const result = await current.draw(input, controller.signal);
    expect(result.presentation.time).toBe(0.25);
    result.presentation.output?.release();
    current.release();
    loaded = true;
    created[0]!.dispatchEvent(new Event('load'));
    const next = { ...input, currentTime: 1 };
    queue.observe(1);
    const future = (await owner.prepareFrame(next))!;
    const output = await future.draw(next, controller.signal);
    expect(output.presentation.time).toBe(1);
    expect(vi.mocked(renderPreviewScene).mock.lastCall![0].imageBank[clip.assetId]).toBe(
      created[0]
    );
    expect(created).toHaveLength(1);
    output.presentation.output?.release();
    future.release();
  } finally {
    controller.abort();
    owner.dispose();
    f.owner.dispose();
  }
});
