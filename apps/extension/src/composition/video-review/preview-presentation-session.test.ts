// @vitest-environment jsdom
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import * as htmlSource from '../../workflows/video/preview-html-source';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createManualPresentationOwner } from './preview-presentation-session';
import {
  resolveGpuPreviewCadenceExperiment,
  resolveGpuPreviewCadenceExperimentConfig,
} from './preview-rollout';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import { sameQuickEditCamera } from '../../features/video/review/advanced/motion-blur';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import {
  reviewPreviewSceneKey,
  type PreviewScene,
} from '../../workflows/video-review/preview-scene';
import type { Description, PresentationInput, RenderFrame } from './preview-presentation-state';
import { normalizeVideoProjectCursorSkin } from '../../features/video/project/cursor';
import type { GpuPreviewRenderer } from '../../features/video/composition/canvas/gpu-preview';
import type { PreviewGpuCanvasFactory } from '../../workflows/video-review/preview-render-resources';
const io = vi.hoisted(() => ({
  renderer:
    vi.fn<
      (
        args: Parameters<
          typeof import('../../workflows/video-review/render-preview').createReviewPreviewRenderer
        >[0]
      ) => { dispose(): void; maximumInFlight(): 1 | 2; cancelWarmAnnotations?(): void }
    >(),
  executor:
    vi.fn<
      typeof import('../../workflows/video/effect-runtime-sandbox').createEffectRuntimeSandboxExecutor
    >(),
  sourceProvider:
    vi.fn<typeof import('../../workflows/video/preview-source').createPreviewSourceProvider>(),
  cursorCache:
    vi.fn<
      typeof import('../../workflows/video-review/recording-render').createReviewRecordedCursorHistoryCache
    >(),
  decodedFrame:
    vi.fn<typeof import('./preview-presentation-frame').captureDecodedReviewPreviewFrame>(),
  dispose: vi.fn(),
  presentation:
    vi.fn<
      typeof import('../../workflows/video/preview-presentation').createReviewPreviewPresentation
    >(),
}));
vi.mock('../../workflows/video-review/render-preview', () => ({
  createReviewPreviewRenderer: io.renderer,
}));
vi.mock('../../workflows/video/effect-runtime-sandbox', () => ({
  createEffectRuntimeSandboxExecutor: io.executor,
}));
vi.mock('../../workflows/video/preview-source', () => ({
  createPreviewSourceProvider: io.sourceProvider,
}));
vi.mock('../../workflows/video-review/recording-render', async (original) => {
  const actual = await original<typeof import('../../workflows/video-review/recording-render')>();
  return {
    ...actual,
    createReviewRecordedCursorHistoryCache: (
      ...args: Parameters<typeof actual.createReviewRecordedCursorHistoryCache>
    ) =>
      io.cursorCache.getMockImplementation()
        ? io.cursorCache(...args)
        : actual.createReviewRecordedCursorHistoryCache(...args),
  };
});
vi.mock('./preview-presentation-frame', async (original) => {
  const actual = await original<typeof import('./preview-presentation-frame')>();
  return {
    ...actual,
    captureDecodedReviewPreviewFrame: (
      ...args: Parameters<typeof actual.captureDecodedReviewPreviewFrame>
    ) =>
      io.decodedFrame.getMockImplementation()
        ? io.decodedFrame(...args)
        : actual.captureDecodedReviewPreviewFrame(...args),
  };
});
vi.mock('../../workflows/video/preview-presentation', () => ({
  createReviewPresentationPaintClock: () => ({}),
  createReviewPreviewPresentation: io.presentation.mockImplementation(() => ({
    dispose: vi.fn(),
    invalidate: vi.fn(),
    update: vi.fn(),
    readyFrameCount: vi.fn(() => 12),
    wake: vi.fn(),
    withdraw: vi.fn(),
  })),
}));

beforeEach(() => {
  // These partial renderer and source fixtures exercise the fallback owner.
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '0');
});

afterEach(() => {
  io.renderer.mockClear();
  io.presentation.mockClear();
  io.dispose.mockClear();
  io.executor.mockClear();
  io.sourceProvider.mockReset();
  io.cursorCache.mockReset();
  io.decodedFrame.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['Preview source frame is unavailable.', 'source-unavailable', 'Error'],
  ['GPU preview overlap is unavailable.', 'gpu-overlap', 'Error'],
  ['Preview frame is already admitted.', 'frame-capacity', 'Error'],
  ['Preview scene is stale.', 'scene-stale', 'Error'],
  [
    'private copyExternalImageToTexture destroyed details',
    'gpu-validation',
    'GpuPreviewValidationError',
  ],
  ['private unknown cause', 'unclassified', 'private error name'],
])('reports one bounded failure context without private data (%s)', (message, reason, name) => {
  vi.stubEnv('DEV', true);
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  io.renderer.mockReturnValue({ dispose: vi.fn(), maximumInFlight: () => 2 });
  const video = document.createElement('video');
  video.currentTime = 7.25;
  const input = {
    sourceIdentity: 'blob:private-source',
    video: { current: video },
    playing: true,
    preferences: { renderer: 'gpu', frameRate: 'current', pausedQuality: 'same' },
  };
  const report = vi.fn();
  const owner = createManualPresentationOwner(
    (() => ({ input, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    report,
    vi.fn(),
    vi.fn()
  );
  const cause = new Error(message);
  cause.name = name!;
  cause.stack = 'Error: private text\n at validatePreviewSourceDemands (file:///private/path:1)';
  const error = new Error('private exception', { cause });
  error.name = 'private identity';
  const hooks = io.presentation.mock.lastCall![0];
  hooks.onError(error);
  hooks.onError(error);
  expect(warning).toHaveBeenCalledOnce();
  expect(warning.mock.lastCall).toEqual([
    '[video-review.preview]',
    'Presentation failed.',
    expect.objectContaining({
      reason,
      operations: ['validatePreviewSourceDemands'],
      nativeTime: 7.25,
      nativeReadyState: 0,
    }),
  ]);
  expect(JSON.stringify(warning.mock.calls)).not.toContain('private');
  expect(warning.mock.lastCall?.[2]).toMatchObject({
    gpuOperations:
      name === 'GpuPreviewValidationError' ? ['copyExternalImageToTexture', 'destroyed'] : [],
  });
  expect(report.mock.lastCall?.[0].phase).toBe('failed');
  owner.dispose();
});

it('keeps GPU targets hidden until pixels and geometry are ready', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const onGeometry = vi.fn();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const size = { width: 10, height: 10 };
  const surfaceDispose = vi.fn();
  const backend: GpuPreviewRenderer = {
    allocatedBytes: 0,
    render: vi.fn<GpuPreviewRenderer['render']>(),
    dispose: vi.fn(),
    createSurface: (canvas) => ({ canvas, present: async () => {}, dispose: surfaceDispose }),
  };
  const renderPresentation = vi.fn(
    async (
      _prepared: unknown,
      _frame: unknown,
      _signal: AbortSignal,
      acquire: PreviewGpuCanvasFactory
    ) => {
      const target = acquire(size, backend);
      expect(target.canvas.parentElement).toBe(host);
      expect(target.canvas.style.opacity).toBe('0');
      expect(target.canvas.style.backgroundColor).toBe('rgb(0, 0, 0)');
      await pending;
      return {
        canvas: target.canvas,
        release: target.release,
        outputKind: 'gpu-surface' as const,
        retainedProviderBytes: () => 800,
        isRetiredProvider: () => false,
        geometry: null,
        sourceTime: 1,
        captionConflicts: [],
        renderer: { backend: 'gpu' as const },
      };
    }
  );
  io.renderer.mockReturnValue(
    Object.assign({ dispose: vi.fn(), maximumInFlight: () => 2 }, { renderPresentation })
  );
  let playing = false;
  const latest = () => ({
    input: {
      video: { current: null },
      host: { current: host },
      sourceIdentity: 'source',
      playing,
      preferences: { renderer: 'gpu' },
      onGeometry,
    },
    placement: null,
  });
  const owner = createManualPresentationOwner(
    latest as unknown as Parameters<typeof createManualPresentationOwner>[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  io.renderer.mock.lastCall![0].allocation!.replaceLimits({
    maximumManagedBytes: 10000,
    maximumCanvases: 3,
  });
  const hooks = io.presentation.mock.lastCall![0];
  const request = { scene: {}, generation: 'test', quality: 'selected' as const, time: 1 };
  const rendered = Promise.resolve(
    hooks.render({ watermarkBounds: null }, {}, request, new AbortController().signal)
  );
  expect(renderPresentation.mock.lastCall?.[1]).toMatchObject({ playback: false });
  await Promise.resolve();
  expect(host.querySelector('[data-preview-front="true"]')).toBeNull();
  expect(onGeometry).not.toHaveBeenCalled();
  finish();
  const completed = await rendered;
  hooks.publish(completed.value, request);
  expect(host.querySelector('[data-preview-front="true"]')).not.toBeNull();
  expect(onGeometry).toHaveBeenCalledWith(null, 1, 'source');
  completed.release();
  playing = true;
  owner.update({} as Parameters<typeof owner.update>[0], 1, true);
  const next = await Promise.all([
    hooks.render({ watermarkBounds: null }, {}, request, new AbortController().signal),
    hooks.render({ watermarkBounds: null }, {}, request, new AbortController().signal),
  ]);
  expect(renderPresentation.mock.lastCall?.[1]).toMatchObject({ playback: true });
  expect(host.children).toHaveLength(3);
  for (const frame of next) {
    hooks.publish(frame.value, request);
    frame.release();
  }
  const warmed = [...host.children];
  const mutations: MutationRecord[] = [];
  const changes = new MutationObserver((records) => mutations.push(...records));
  changes.observe(host, { childList: true });
  const reused = await hooks.render(
    { watermarkBounds: null },
    {},
    request,
    new AbortController().signal
  );
  hooks.publish(reused.value, request);
  reused.release();
  expect([...host.children]).toEqual(warmed);
  expect([...mutations, ...changes.takeRecords()]).toHaveLength(0);
  changes.disconnect();
  owner.dispose();
  expect(surfaceDispose).toHaveBeenCalledTimes(3);
  host.remove();
});
it('selects the Gallery GPU annotation sandbox and preserves retry teardown', () => {
  io.renderer.mockReturnValue({ dispose: io.dispose, maximumInFlight: () => 2 });
  const readAsset = vi.fn();
  const latest = () => ({
    input: { video: { current: null }, readAsset, preferences: { renderer: 'gpu' } },
    placement: null,
  });
  const owner = createManualPresentationOwner(
    latest as unknown as Parameters<typeof createManualPresentationOwner>[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const args = io.renderer.mock.calls[0]![0];
  expect(args.readAsset).toBe(readAsset);
  expect(args.annotationExecutor).toBeTypeOf('function');
  args.annotationExecutor!();
  expect(io.executor).toHaveBeenCalledWith({ compositionBackend: 'gpu-scene' });
  expect(args.annotationWarmExecutor).toBeTypeOf('function');
  owner.dispose();
  owner.dispose();
  expect(io.dispose).toHaveBeenCalledOnce();
});

it('releases its original source clock on device failure and disposal after the latest source changes', () => {
  io.renderer.mockReturnValue({ dispose: io.dispose, maximumInFlight: () => 2 });
  const active = vi.fn();
  const input = {
    sourceIdentity: 'first',
    video: { current: null },
    playing: true,
    onPresentationActive: active,
    preferences: { frameRate: 'current', pausedQuality: 'same' },
    pausedResultTime: 0,
  };
  const latest = () => ({ input, placement: null });
  const owner = createManualPresentationOwner(
    latest as unknown as Parameters<typeof createManualPresentationOwner>[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  owner.update({} as Parameters<typeof owner.update>[0], 1, false);
  expect(active).toHaveBeenLastCalledWith('first', true);
  io.renderer.mock.lastCall![0].onContextLost!();
  expect(active).toHaveBeenLastCalledWith('first', false);
  owner.retry();
  expect(active).toHaveBeenLastCalledWith('first', true);
  input.sourceIdentity = 'second';
  owner.dispose();
  expect(active).toHaveBeenLastCalledWith('first', false);
});

it('selects the Standard Gallery annotation path without GPU composition', () => {
  io.renderer.mockClear();
  io.executor.mockClear();
  io.renderer.mockReturnValue({ dispose: vi.fn(), maximumInFlight: () => 2 });
  const latest = () => ({
    input: { video: { current: null }, preferences: { renderer: 'legacy' } },
    placement: null,
  });
  const owner = createManualPresentationOwner(
    latest as unknown as Parameters<typeof createManualPresentationOwner>[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const args = io.renderer.mock.calls[0]![0];
  expect(args.renderer).toBe('legacy');
  expect(args.annotationWarmExecutor).toBeUndefined();
  args.annotationExecutor!();
  expect(io.executor).toHaveBeenCalledExactlyOnceWith({});
  owner.dispose();
});

it('uses the explicit plan-only factory only while GPU playback is active', () => {
  io.renderer.mockReturnValue({ dispose: vi.fn(), maximumInFlight: () => 2 });
  const input = {
    video: { current: null },
    playing: true,
    preferences: { renderer: 'gpu', frameRate: 'current', pausedQuality: 'same' },
    pausedResultTime: 0,
  };
  const owner = createManualPresentationOwner(
    (() => ({ input, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const args = io.renderer.mock.lastCall![0];
  args.annotationWarmExecutor!();
  expect(io.executor).not.toHaveBeenCalled();
  owner.update({} as Parameters<typeof owner.update>[0], 1, false);
  args.annotationWarmExecutor!();
  expect(io.executor).toHaveBeenCalledExactlyOnceWith({ compositionBackend: 'gpu-scene-plan' });
  owner.dispose();
});

it.each([true, false])('respects primary warm refusal without unowned fallback (%s)', (ready) => {
  io.renderer.mockReturnValue({ dispose: vi.fn(), maximumInFlight: () => 2 });
  const warm = { dispose: vi.fn(), renderFrame: vi.fn() };
  const primary = {
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    createWarmExecutor: vi.fn(() => (ready ? warm : undefined)),
  };
  io.executor.mockReturnValue(primary);
  const input = {
    video: { current: null },
    playing: true,
    preferences: { renderer: 'gpu', frameRate: 'current', pausedQuality: 'same' },
    pausedResultTime: 0,
  };
  const owner = createManualPresentationOwner(
    (() => ({ input, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const args = io.renderer.mock.lastCall![0];
  const foreground = args.annotationExecutor!();
  expect(args.annotationWarmExecutor!(foreground)).toBeUndefined();
  expect(primary.createWarmExecutor).not.toHaveBeenCalled();
  owner.update({} as Parameters<typeof owner.update>[0], 1, false);
  expect(args.annotationWarmExecutor!(foreground)).toBe(ready ? warm : undefined);
  expect(primary.createWarmExecutor).toHaveBeenCalledOnce();
  expect(io.executor).toHaveBeenCalledTimes(1);
  const withoutWarmCapability = { dispose: vi.fn(), renderFrame: vi.fn() };
  expect(args.annotationWarmExecutor!(withoutWarmCapability)).toBe(primary);
  expect(io.executor).toHaveBeenCalledTimes(2);
  expect(io.executor).toHaveBeenLastCalledWith({ compositionBackend: 'gpu-scene-plan' });
  owner.dispose();
});

it('preserves exact annotation inputs on playback refreshes and clears them on pause', () => {
  const cancelWarmAnnotations = vi.fn();
  io.renderer.mockReturnValue({
    dispose: vi.fn(),
    maximumInFlight: () => 2,
    cancelWarmAnnotations,
  });
  const input = {
    video: { current: null },
    playing: true,
    preferences: { renderer: 'gpu', frameRate: 'current', pausedQuality: 'same' },
    pausedResultTime: 0,
  };
  const owner = createManualPresentationOwner(
    (() => ({ input, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const description = {} as Parameters<typeof owner.update>[0];
  owner.update(description, 1, false);
  owner.update({ ...description }, 2, false);
  expect(cancelWarmAnnotations).toHaveBeenLastCalledWith({ preserveCutInputs: true });

  input.playing = false;
  owner.update(description, 3, false);
  expect(cancelWarmAnnotations).toHaveBeenLastCalledWith();
  owner.dispose();
});

it('cancels annotation preparation on seek and resumes the source clock only after readiness', () => {
  const cancelWarm = vi.fn(),
    invalidate = vi.fn(),
    report = vi.fn(),
    active = vi.fn();
  io.renderer.mockReturnValue({
    dispose: vi.fn(),
    maximumInFlight: () => 2,
    cancelWarmAnnotations: cancelWarm,
  });
  io.presentation.mockReturnValueOnce({
    dispose: vi.fn(),
    invalidate,
    update: vi.fn(),
    readyFrameCount: vi.fn(() => 12),
    wake: vi.fn(),
    withdraw: vi.fn(),
  });
  const video = document.createElement('video');
  const input = {
    video: { current: video },
    sourceIdentity: 'seek-proof',
    playing: true,
    onPresentationActive: active,
    preferences: { renderer: 'gpu', frameRate: 'current', pausedQuality: 'same' },
    pausedResultTime: 0,
  };
  const owner = createManualPresentationOwner(
    (() => ({ input, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    report,
    vi.fn(),
    vi.fn()
  );
  owner.update({} as Parameters<typeof owner.update>[0], 1, false);
  cancelWarm.mockClear();
  video.dispatchEvent(new Event('seeking'));
  expect(cancelWarm).toHaveBeenCalledOnce();
  expect(invalidate).toHaveBeenCalledOnce();
  expect(active).toHaveBeenLastCalledWith('seek-proof', false);
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'pending' }));
  video.dispatchEvent(new Event('seeked'));
  expect(active).toHaveBeenLastCalledWith('seek-proof', true);
  expect(invalidate).toHaveBeenCalledTimes(2);
  video.dispatchEvent(new Event('seeked'));
  expect(invalidate).toHaveBeenCalledTimes(2);
  owner.dispose();
  const previous = cancelWarm.mock.calls.length;
  video.dispatchEvent(new Event('seeking'));
  expect(cancelWarm).toHaveBeenCalledTimes(previous);
});

it('revokes decoded GPU ownership synchronously when presentation is lost', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const onDecodedSurfaceOwnership = vi.fn();
  const video = document.createElement('video');
  const surfaceDispose = vi.fn();
  const backend: GpuPreviewRenderer = {
    allocatedBytes: 0,
    render: vi.fn<GpuPreviewRenderer['render']>(),
    dispose: vi.fn(),
    createSurface: (canvas) => ({ canvas, present: async () => {}, dispose: surfaceDispose }),
  };
  const renderPresentation = vi.fn(
    async (
      _prepared: unknown,
      _frame: unknown,
      _signal: AbortSignal,
      acquire: PreviewGpuCanvasFactory
    ) => {
      const target = acquire({ width: 10, height: 10 }, backend);
      return {
        canvas: target.canvas,
        release: target.release,
        outputKind: 'gpu-surface' as const,
        retainedProviderBytes: () => 400,
        isRetiredProvider: () => false,
        geometry: null,
        sourceTime: 1,
        captionConflicts: [],
        renderer: { backend: 'gpu' as const },
      };
    }
  );
  io.renderer.mockReturnValue(
    Object.assign(
      {
        dispose: vi.fn(),
        maximumInFlight: () => 2,
        prepare: vi.fn(async () => ({
          release: vi.fn(),
          allocationAssets: [],
          watermarkBounds: null,
        })),
      },
      { renderPresentation }
    )
  );
  let playing = true;
  const input = {
    video: { current: video },
    host: { current: host },
    sourceIdentity: 'lease-source',
    playing,
    scene: { webcam: undefined },
    preferences: {
      renderer: 'gpu' as 'gpu' | 'legacy',
      frameRate: 'current',
      pausedQuality: 'same',
    },
    readPosition: () => ({
      epoch: 2,
      mapRevision: 3,
      resultTime: 1,
      source: { kind: 'video' as const, sourceTime: 1, mediaTime: 1, segmentId: 'video:0' },
      media: { sourceId: 'lease-source', time: 1 },
    }),
    onDecodedSurfaceOwnership,
  };
  const owner = createManualPresentationOwner(
    (() => ({ input: { ...input, playing }, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const hooks = io.presentation.mock.lastCall![0];
  const description = {
    renderer: 'gpu',
    scene: { webcam: undefined },
    dimensions: { canonical: { width: 10, height: 10 }, backing: { width: 10, height: 10 } },
    sourceTime: 1,
  } as unknown as Parameters<typeof owner.update>[0];
  owner.update(description, 1, false);
  // Without sourceReady (decoded provider), publish must not grant a lease.
  const request = { scene: description, generation: '1', quality: 'selected' as const, time: 1 };
  const rendered = await hooks.render(
    { watermarkBounds: null },
    {},
    request,
    new AbortController().signal
  );
  hooks.publish(rendered.value, request);
  rendered.release();
  expect(onDecodedSurfaceOwnership).not.toHaveBeenCalled();

  // Context loss and error never emit spurious grants and stay safe before grant.
  io.renderer.mock.lastCall![0].onContextLost!();
  hooks.onError(new Error('Preview source frame is unavailable.'));
  video.dispatchEvent(new Event('seeking'));
  playing = false;
  owner.update(
    { renderer: 'legacy', scene: { webcam: undefined } } as unknown as Parameters<
      typeof owner.update
    >[0],
    2,
    false
  );
  input.sourceIdentity = 'switched-source';
  owner.dispose();
  expect(onDecodedSurfaceOwnership).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ sourceIdentity: expect.any(String) })
  );
  host.remove();
});

function createCameraWindowScene(args: {
  pastX: number;
  activeEndX: number;
  futureX: number;
  pathSmoothing?: number;
  commentText?: string;
  magnifier?: boolean;
}): PreviewScene {
  const makePath = (start: number, end: number, startX: number, endX: number) => ({
    version: 1 as const,
    mode: 'follow' as const,
    smoothing: args.pathSmoothing ?? 0,
    sensitivity: 1,
    gapPolicy: 'hold' as const,
    segments: [
      {
        id: `seg:${start}`,
        start,
        end,
        binding: { kind: 'project' as const },
        keys: [
          {
            id: `k1:${start}`,
            time: start,
            x: startX,
            y: 0.5,
            anchor: 'movement' as const,
            interpolation: 'linear' as const,
          },
          {
            id: `k2:${end}`,
            time: end,
            x: endX,
            y: 0.5,
            anchor: 'movement' as const,
            interpolation: 'linear' as const,
          },
        ],
      },
    ],
  });
  const makeFocus = (...sample: Parameters<typeof makePath>) => {
    const path = makePath(...sample);
    return { path, observed: path };
  };
  const past = {
    ...createQuickEditZoomRegion({ id: 'past', at: 15, duration: 5, endMax: 60 }),
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    followCursor: true,
    cursorFocus: makeFocus(15, 20, 0.2, args.pastX),
  };
  const active = {
    ...createQuickEditZoomRegion({ id: 'active', at: 34, duration: 4, endMax: 60 }),
    cursorComposition: { mode: 'off' as const, amount: 0.5, smoothness: 0.6 },
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    followCursor: true,
    cursorFocus: makeFocus(34, 38, 0.2, args.activeEndX),
    ...(args.magnifier
      ? { spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const } }
      : {}),
  };
  const future = {
    ...createQuickEditZoomRegion({ id: 'future', at: 45, duration: 5, endMax: 60 }),
    transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    followCursor: true,
    cursorFocus: makeFocus(45, 50, 0.2, args.futureX),
  };
  return {
    source: { width: 1920, height: 1080 },
    background: { enabled: false },
    zoomRegions: [past, active, future],
    comments: args.commentText
      ? [
          {
            id: 'c1',
            text: args.commentText,
            resolvedText: args.commentText,
            position: { x: 0.5, y: 0.5 },
            renderToVideo: false,
            attachment: 'viewport' as const,
            style: 'card' as const,
            theme: 'dark' as const,
          } as unknown as PreviewScene['comments'][number],
        ]
      : [],
    keys: [],
    clicks: [],
  };
}

function makeDescription(scene: PreviewScene, context: Record<string, unknown>): Description {
  return {
    renderer: 'gpu',
    scene,
    sceneKey: reviewPreviewSceneKey(scene, context),
    dimensions: {
      canonical: { width: 1280, height: 720 },
      backing: { width: 1280, height: 720 },
    },
    cameraTransform: undefined,
    sourceTime: 35.8,
    fps: 30,
  };
}

function createCameraWindowGpuFixture() {
  vi.stubGlobal('VideoDecoder', class {});
  vi.stubGlobal('VideoFrame', class {});
  const host = document.createElement('div');
  document.body.append(host);
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
  Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  const cancelWarm = vi.fn();
  const backend: GpuPreviewRenderer = {
    allocatedBytes: 0,
    render: vi.fn<GpuPreviewRenderer['render']>(),
    dispose: vi.fn(),
    createSurface: (canvas) => ({ canvas, present: async () => {}, dispose: vi.fn() }),
  };
  const renderPresentation = vi.fn(
    async (
      _prepared: unknown,
      _frame: unknown,
      _signal: AbortSignal,
      acquire: PreviewGpuCanvasFactory
    ) => {
      const target = acquire({ width: 1280, height: 720 }, backend);
      return {
        canvas: target.canvas,
        release: target.release,
        outputKind: 'gpu-surface' as const,
        retainedProviderBytes: () => 400,
        isRetiredProvider: () => false,
        geometry: null,
        sourceTime: 35.8,
        captionConflicts: [],
        renderer: { backend: 'gpu' as const },
      };
    }
  );
  io.renderer.mockReturnValue(
    Object.assign(
      {
        dispose: vi.fn(),
        maximumInFlight: () => 2 as const,
        cancelWarmAnnotations: cancelWarm,
        prepare: vi.fn(async () => ({
          release: vi.fn(),
          allocationAssets: {
            headerBitmap: null,
            backgroundBitmap: null,
            watermark: null,
            previousWatermarkCache: null,
          },
          watermarkBounds: null,
          captionConflicts: [],
        })),
      },
      { renderPresentation }
    )
  );
  io.sourceProvider.mockImplementation(
    () =>
      ({
        acquire: vi.fn(async () => ({
          bindings: new Map([['source', { target: 35.8, timestamp: 35.8, source: {} }]]),
          release: vi.fn(),
        })),
        dispose: vi.fn(),
      }) as unknown as ReturnType<typeof io.sourceProvider>
  );
  io.decodedFrame.mockImplementation((args) => ({
    value: {
      generation: args.sequence,
      fps: 30,
      sourceTime: args.time,
      resultTime: args.time,
      source: { backing: { width: 1280, height: 720 }, draw: vi.fn() },
    },
    release: args.releaseSource,
  }));
  return { host, video, cancelWarm };
}

it('requires exact pose equality for recorded camera updates during GPU playback', async () => {
  const { host, video, cancelWarm } = createCameraWindowGpuFixture();
  const report = vi.fn();
  const position = {
    epoch: 1,
    mapRevision: 1,
    resultTime: 35.8,
    source: { kind: 'video' as const, sourceTime: 35.8, mediaTime: 35.8, segmentId: 'video:0' },
    media: { sourceId: 'src', time: 35.8 },
  };
  const ctx = { epoch: 1, mapRevision: 1, seekRevision: 0, playing: true };
  const d0 = makeDescription(
    createCameraWindowScene({ pastX: 0.4, activeEndX: 0.8, futureX: 0.6 }),
    ctx
  );
  const input = {
    video: { current: video },
    host: { current: host },
    sourceIdentity: 'src',
    playing: true,
    interacting: false,
    scene: d0.scene,
    preferences: {
      renderer: 'gpu' as const,
      frameRate: '30' as const,
      pausedQuality: 'same' as const,
    },
    readPosition: () => position,
    pausedSourceTime: 35.8,
    pausedResultTime: 35.8,
    sourceToResult: (t: number) => t,
  };
  const cut = { read: vi.fn(() => null), retry: vi.fn(), current: null, plans: [] };
  let activeRequests: {
    scene: Description;
    generation: string;
    time: number;
    quality: 'selected';
  }[] = [];
  let lastScene: Description | null = null;
  let capturedHooks!: Parameters<typeof io.presentation>[0];
  io.presentation.mockImplementationOnce((hooks) => {
    capturedHooks = hooks;
    return {
      dispose: vi.fn(),
      invalidate: vi.fn(),
      readyFrameCount: vi.fn(() => 12),
      wake: vi.fn(),
      withdraw: vi.fn(),
      update: vi.fn((next: { scene: unknown }) => {
        const scene = next.scene as Description;
        const adopted = lastScene
          ? capturedHooks.canAdoptPlayingScene?.(lastScene, scene, activeRequests)
          : false;
        lastScene = scene;
        return adopted ?? false;
      }),
    };
  });
  const owner = createManualPresentationOwner(
    (() => ({ input, cut, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    report,
    vi.fn(),
    vi.fn()
  );
  io.renderer.mock.lastCall![0].allocation!.replaceLimits({
    maximumManagedBytes: 100_000_000,
    maximumCanvases: 4,
  });
  owner.update(d0, 1, false);

  // Warm initial GPU surface front frame.
  const initReq = { scene: d0, generation: '1', quality: 'selected' as const, time: 35.8 };
  const initPrepared = await capturedHooks.prepare(initReq, new AbortController().signal);
  initReq.time = capturedHooks.sampleTime(initReq);
  const initCaptured = await capturedHooks.capture(
    initPrepared.value,
    initReq.time,
    new AbortController().signal,
    initReq
  );
  const initRendered = await capturedHooks.render(
    initPrepared.value,
    initCaptured.value,
    initReq,
    new AbortController().signal
  );
  capturedHooks.publish(initRendered.value, initReq);
  initRendered.release();
  initCaptured.release();
  initPrepared.release();

  // Admit an in-flight ordinary GPU request at 35.8 s.
  const req1 = { scene: d0, generation: '1', quality: 'selected' as const, time: 35.8 };
  const prep1 = await capturedHooks.prepare(req1, new AbortController().signal);
  req1.time = capturedHooks.sampleTime(req1);
  const cap1 = await capturedHooks.capture(
    prep1.value,
    req1.time,
    new AbortController().signal,
    req1
  );
  activeRequests = [req1];

  // Past + future region segments refresh while active pose at 35.8 s is strictly identical -> adopt.
  const d1 = makeDescription(
    createCameraWindowScene({ pastX: 0.9, activeEndX: 0.8, futureX: 0.95 }),
    ctx
  );
  expect(capturedHooks.canAdoptPlayingScene?.(d0, d1, [req1])).toBe(true);

  cancelWarm.mockClear();
  report.mockClear();
  owner.update(d1, 2, false);
  // Warm annotations are still cancelled because camera segments can change future cohorts.
  expect(cancelWarm).toHaveBeenCalledOnce();
  // Status stays ready rather than flashing pending during non-aborting drain.
  expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'ready' }));

  // Sub-tolerance (1e-8) pose delta: tolerance-based sameQuickEditCamera says true, strict gate rejects.
  const dTiny = makeDescription(
    createCameraWindowScene({ pastX: 0.9, activeEndX: 0.8 + 1e-8, futureX: 0.95 }),
    ctx
  );
  const camBefore = evaluateQuickEditCameraAtTime(d0.scene.zoomRegions, 35.8, {
    ...d0.scene,
    output: d0.dimensions.canonical,
  });
  const camTiny = evaluateQuickEditCameraAtTime(dTiny.scene.zoomRegions, 35.8, {
    ...dTiny.scene,
    output: dTiny.dimensions.canonical,
  });
  expect(sameQuickEditCamera(camBefore, camTiny)).toBe(true);
  expect(Object.is(camBefore.centerX, camTiny.centerX)).toBe(false);
  expect(capturedHooks.canAdoptPlayingScene?.(d1, dTiny, [req1])).toBe(false);

  // Unprepared / not-yet-captured request without receipt -> rejects.
  const unpreparedReq = { scene: d0, generation: '1', quality: 'selected' as const, time: 35.8 };
  expect(capturedHooks.canAdoptPlayingScene?.(d0, d1, [unpreparedReq])).toBe(false);

  // Missing optional sceneKey on Description -> normal hard rejection.
  expect(capturedHooks.canAdoptPlayingScene?.(d0, { ...d1, sceneKey: undefined }, [req1])).toBe(
    false
  );

  cap1.release();
  prep1.release();
  owner.dispose();
  host.remove();
});

it('keeps hard camera updates for unsupported routes and invalidated transport', async () => {
  const { host, video } = createCameraWindowGpuFixture();
  let position: {
    epoch: number;
    mapRevision: number;
    resultTime: number;
    source: { kind: 'video' | 'freeze'; sourceTime: number; mediaTime: number; segmentId: string };
    media: { sourceId: string; time: number };
  } = {
    epoch: 1,
    mapRevision: 1,
    resultTime: 35.8,
    source: { kind: 'video', sourceTime: 35.8, mediaTime: 35.8, segmentId: 'video:0' },
    media: { sourceId: 'src', time: 35.8 },
  };
  const ctx = { epoch: 1, mapRevision: 1, seekRevision: 0, playing: true };
  const d0 = makeDescription(
    createCameraWindowScene({ pastX: 0.4, activeEndX: 0.8, futureX: 0.6 }),
    ctx
  );
  const d1 = makeDescription(
    createCameraWindowScene({ pastX: 0.9, activeEndX: 0.8, futureX: 0.95 }),
    ctx
  );
  const input = {
    video: { current: video },
    host: { current: host },
    sourceIdentity: 'src',
    playing: true,
    interacting: false,
    scene: d0.scene,
    webcam: undefined as PresentationInput['webcam'],
    preferences: {
      renderer: 'gpu' as const,
      frameRate: '30' as const,
      pausedQuality: 'same' as const,
    },
    readPosition: () => position,
    pausedSourceTime: 35.8,
    pausedResultTime: 35.8,
    sourceToResult: (t: number) => t,
  };
  let activeTransition: unknown = null;
  const cut = {
    read: vi.fn((time: number) => (time >= 35.88 ? activeTransition : null)),
    retry: vi.fn(),
    current: null,
    plans: [],
  };
  const owner = createManualPresentationOwner(
    (() => ({ input, cut, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  io.renderer.mock.lastCall![0].allocation!.replaceLimits({
    maximumManagedBytes: 100_000_000,
    maximumCanvases: 4,
  });
  const hooks = io.presentation.mock.lastCall![0];
  owner.update(d0, 1, false);

  // Establish decoded GPU front frame.
  const initReq = { scene: d0, generation: '1', quality: 'selected' as const, time: 35.8 };
  const initPrep = await hooks.prepare(initReq, new AbortController().signal);
  initReq.time = hooks.sampleTime(initReq);
  const initCap = await hooks.capture(
    initPrep.value,
    initReq.time,
    new AbortController().signal,
    initReq
  );
  const initRen = await hooks.render(
    initPrep.value,
    initCap.value,
    initReq,
    new AbortController().signal
  );
  hooks.publish(initRen.value, initReq);
  initRen.release();
  initCap.release();
  initPrep.release();

  // Ordinary captured request (valid baseline).
  const req = { scene: d0, generation: '1', quality: 'selected' as const, time: 35.8 };
  const prep = await hooks.prepare(req, new AbortController().signal);
  req.time = hooks.sampleTime(req);
  const cap = await hooks.capture(prep.value, req.time, new AbortController().signal, req);
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(true);

  const lensBefore = makeDescription(
    createCameraWindowScene({ pastX: 0.4, activeEndX: 0.8, futureX: 0.6, magnifier: true }),
    ctx
  );
  const lensAfter = makeDescription(
    createCameraWindowScene({ pastX: 0.4, activeEndX: 0.9, futureX: 0.6, magnifier: true }),
    ctx
  );
  const lensTime = position.resultTime;
  const lensOutput = lensBefore.dimensions.canonical;
  const cameraAtLens = ({ scene }: Description) =>
    evaluateQuickEditCameraAtTime(scene.zoomRegions, lensTime, { ...scene, output: lensOutput });
  const spotlights = ({ scene }: Description) =>
    evaluateQuickEditSpotlightsAtTime({
      regions: scene.zoomRegions,
      time: lensTime,
      output: lensOutput,
      video: { x: 0, y: 0, ...lensOutput },
      scale: 1,
    });
  expect(cameraAtLens(lensBefore)).toEqual(cameraAtLens(lensAfter));
  expect(spotlights(lensBefore)).not.toEqual(spotlights(lensAfter));
  const lensRequest = { ...req, scene: lensBefore };
  const lensSignal = new AbortController().signal;
  const lensPrepared = await hooks.prepare(lensRequest, lensSignal);
  lensRequest.time = hooks.sampleTime(lensRequest);
  const lensFrame = await hooks.capture(
    lensPrepared.value,
    lensRequest.time,
    lensSignal,
    lensRequest
  );
  expect(hooks.canAdoptPlayingScene?.(lensBefore, lensAfter, [lensRequest])).toBe(false);
  lensFrame.release();
  lensPrepared.release();

  // Enter the pre-seam blend on the same source segment with an earlier ordinary request active.
  const priorPosition = position;
  position = {
    ...position,
    resultTime: 35.9,
    source: { ...position.source, sourceTime: 35.9, mediaTime: 35.9 },
  };
  activeTransition = {
    failed: false,
    blend: {
      plan: { type: 'dissolve', seam: 35.93, before: 0.05, after: 0.1 },
      incoming: 0.5,
      beforeSeam: true,
    },
    frames: { left: {}, right: {} },
    lease: { active: true, retain: () => vi.fn() },
  };
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  expect(cut.read).toHaveBeenLastCalledWith(position.resultTime, false);
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [])).toBe(false);

  // A request captured during the blend also cannot be retained after the blend ends.
  const cutReq = { scene: d0, generation: '1', quality: 'selected' as const, time: 35.8 };
  const cutPrep = await hooks.prepare(cutReq, new AbortController().signal);
  cutReq.time = hooks.sampleTime(cutReq);
  const cutCap = await hooks.capture(
    cutPrep.value,
    cutReq.time,
    new AbortController().signal,
    cutReq
  );
  activeTransition = null;
  position = priorPosition;
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [cutReq])).toBe(false);
  cutCap.release();
  cutPrep.release();

  // Freeze -> rejected.
  position = { ...position, source: { ...position.source, kind: 'freeze' } };
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  position = { ...position, source: { ...position.source, kind: 'video' } };
  position = { ...position, source: { ...position.source, segmentId: 'video:1' } };
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  position = { ...position, source: { ...position.source, segmentId: 'video:0' } };

  const webcam = createQuickEditWebcam(
    'project-asset:camera',
    { width: 160, height: 90 },
    d0.dimensions.canonical
  );
  input.webcam = {
    settings: webcam,
    disabled: false,
    onResourceReady: vi.fn(),
    editor: {
      selection: { kind: 'webcam' },
      placement: webcam.placement,
      crop: { zoom: 1, panX: 0, panY: 0 },
      resourceAttempt: 0,
      place: vi.fn(),
      retry: vi.fn(),
      selectVisible: vi.fn(),
      time: position.resultTime,
      sourceTime: position.resultTime,
    },
  };
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  input.webcam = undefined;

  // Legacy renderer -> rejected.
  expect(hooks.canAdoptPlayingScene?.(d0, { ...d1, renderer: 'legacy' }, [req])).toBe(false);

  // Paused / interacting -> rejected.
  input.playing = false;
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  input.playing = true;
  input.interacting = true;
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  input.interacting = false;

  // Epoch / mapRevision / seekRevision change -> rejected.
  position = { ...position, epoch: 2 };
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  position = { ...position, epoch: 1, mapRevision: 2 };
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);
  position = { ...position, mapRevision: 1 };
  const dSeek = makeDescription(d1.scene, { ...ctx, seekRevision: 1 });
  expect(hooks.canAdoptPlayingScene?.(d0, dSeek, [req])).toBe(false);

  // Path metadata or non-camera comment change -> rejected.
  const dMeta = makeDescription(
    createCameraWindowScene({ pastX: 0.9, activeEndX: 0.8, futureX: 0.95, pathSmoothing: 0.4 }),
    ctx
  );
  expect(hooks.canAdoptPlayingScene?.(d0, dMeta, [req])).toBe(false);
  const dComment = makeDescription(
    createCameraWindowScene({ pastX: 0.9, activeEndX: 0.8, futureX: 0.95, commentText: 'edited' }),
    ctx
  );
  expect(hooks.canAdoptPlayingScene?.(d0, dComment, [req])).toBe(false);

  // GPU context loss -> rejected.
  io.renderer.mock.lastCall![0].onContextLost!();
  expect(hooks.canAdoptPlayingScene?.(d0, d1, [req])).toBe(false);

  cap.release();
  prep.release();
  owner.dispose();
  host.remove();
});

function isCapturedCursorFrame(value: unknown): value is Pick<RenderFrame, 'recordedCursorAt'> {
  if (typeof value !== 'object' || value === null || !('resultTime' in value)) return false;
  return (
    !('recordedCursorAt' in value) ||
    value.recordedCursorAt === undefined ||
    typeof value.recordedCursorAt === 'function'
  );
}

async function captureCursorFrame(
  hooks: Parameters<
    typeof import('../../workflows/video/preview-presentation').createReviewPreviewPresentation
  >[0],
  ...args: Parameters<
    Parameters<
      typeof import('../../workflows/video/preview-presentation').createReviewPreviewPresentation
    >[0]['capture']
  >
): Promise<{ value: Pick<RenderFrame, 'recordedCursorAt'>; release(): void }> {
  const captured = await hooks.capture(...args);
  if (!isCapturedCursorFrame(captured.value)) {
    throw new Error('Expected captured render frame.');
  }
  return { value: captured.value, release: captured.release };
}

it('supplies gated transition recordedCursorAt only for active two-sided recorded cursor blends', async () => {
  const dispose = vi.fn();
  const read = vi.fn(async (time: number) => ({
    recordingId: 'rec-1',
    createdAt: 1,
    updatedAt: 1,
    captureMode: 'TAB' as const,
    viewport: null,
    cursorTrack: {
      captureMode: 'separate' as const,
      skin: normalizeVideoProjectCursorSkin(undefined),
      samples: [
        {
          id: `s-${time}`,
          time,
          x: time >= 20 ? 0.85 : 0.15,
          y: 0.5,
          visible: true,
          recordingPoint: { x: time >= 20 ? 0.85 : 0.15, y: 0.5 },
          captureSegment: 0,
        },
      ],
    },
    actionEvents: [],
    signals: [],
  }));
  io.cursorCache.mockReturnValue({ read, dispose });
  io.renderer.mockReturnValue({
    dispose: vi.fn(),
    maximumInFlight: () => 1,
    prepare: vi.fn(async () => ({
      generation: 1,
      watermarkBounds: { x: 0, y: 0, width: 0, height: 0 },
      allocationAssets: {
        backgroundBitmap: null,
        headerBitmap: null,
        watermark: null,
        previousWatermarkCache: null,
      },
      captionConflicts: [],
      release: vi.fn(),
    })),
  } as unknown as ReturnType<typeof io.renderer>);

  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: 2 });
  Object.defineProperty(video, 'videoWidth', { value: 160 });
  Object.defineProperty(video, 'videoHeight', { value: 90 });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);

  const recordedCursor = {
    cursorTrack: {
      captureMode: 'separate' as const,
      skin: normalizeVideoProjectCursorSkin(undefined),
      samples: [
        {
          id: 's0',
          time: 1,
          x: 0.15,
          y: 0.5,
          visible: true,
          recordingPoint: { x: 0.15, y: 0.5 },
          captureSegment: 0,
        },
      ],
    },
    actionEvents: [],
    signals: [],
  };
  type ActiveTransition = ReturnType<
    ReturnType<typeof import('./cut-transition-preview').useReviewCutTransitionProvider>['read']
  >;
  let activeTransition: ActiveTransition = null;
  const cut = {
    plans: [],
    blend: null,
    current: null,
    retry: vi.fn(),
    read: vi.fn(() => activeTransition),
  };
  const recordingHistory = {
    sourceIdentity: 'blob:source-a',
    project: { duration: 60 } as unknown as NonNullable<
      PresentationInput['recordingHistory']
    >['project'],
    telemetry: { recordingId: 'rec-1' } as unknown as NonNullable<
      PresentationInput['recordingHistory']
    >['telemetry'],
    sourceDuration: 60,
  };
  const input = {
    sourceIdentity: 'blob:source-a',
    recordingHistory,
    video: { current: video },
    host: { current: document.createElement('div') },
    playing: false,
    preferences: { renderer: 'legacy', frameRate: 'current', pausedQuality: 'same' },
    sourceToResult: (time: number) => time,
  };
  const owner = createManualPresentationOwner(
    (() => ({ input, cut, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const hooks = io.presentation.mock.lastCall![0];
  const makeDesc = (mode: 'inherit' | 'dynamic'): Description => ({
    renderer: 'legacy',
    dimensions: { canonical: { width: 160, height: 90 }, backing: { width: 160, height: 90 } },
    cameraTransform: undefined,
    sourceTime: 1,
    fps: 30,
    scene: {
      source: { width: 160, height: 90 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
      cursorAppearance: {
        mode,
        set: 'apple',
        shape: 'arrow',
        size: 48,
        color: '#000000',
        outline: '#ffffff',
        shadow: true,
      },
      recordedCursor,
    },
  });
  const signal = new AbortController().signal;
  const dynamicDesc = makeDesc('dynamic');
  const prep = await hooks.prepare(
    { scene: dynamicDesc, generation: '1', quality: 'selected', time: 1.25 },
    signal
  );

  // Ordinary frame (no transition) does not create cache or attach recordedCursorAt.
  const ordinary = await captureCursorFrame(hooks, prep.value, 1.25, signal);
  expect(ordinary.value.recordedCursorAt).toBeUndefined();
  expect(io.cursorCache).not.toHaveBeenCalled();
  ordinary.release();

  // Video-scoped transition does not attach recordedCursorAt.
  const lease = { active: true, retain: () => () => {} };
  const scenePlan = {
    id: 'cut-v',
    type: 'dissolve' as const,
    seam: 1.5,
    before: 0.5,
    after: 0.5,
    left: { start: 0, end: 1.5, frameTime: 1 },
    right: { start: 40, end: 60, frameTime: 40 },
  };
  const videoScopedTransition: NonNullable<ActiveTransition> = {
    blend: {
      plan: { ...scenePlan, scope: 'video' },
      incoming: 0.5,
      beforeSeam: true,
      black: 0,
    },
    allocationBytes: null,
    frames: {
      left: { timestamp: 1, draw: vi.fn(), close: vi.fn() },
      right: { timestamp: 40, draw: vi.fn(), close: vi.fn() },
    },
    lease,
    failed: false,
  };
  activeTransition = videoScopedTransition;
  const videoScoped = await captureCursorFrame(hooks, prep.value, 1.25, signal);
  expect(videoScoped.value.recordedCursorAt).toBeUndefined();
  expect(io.cursorCache).not.toHaveBeenCalled();
  videoScoped.release();

  // Whole-scene dissolve with active dynamic appearance supplies recordedCursorAt and reuses cache.
  activeTransition = {
    ...videoScopedTransition,
    blend: {
      ...videoScopedTransition.blend,
      plan: scenePlan,
    },
  };
  const sceneScoped = await captureCursorFrame(hooks, prep.value, 1.25, signal);
  expect(sceneScoped.value.recordedCursorAt).toBeDefined();
  expect(io.cursorCache).toHaveBeenCalledOnce();
  expect(
    (await sceneScoped.value.recordedCursorAt!(40, signal))?.cursorTrack?.samples[0]?.recordingPoint
      ?.x
  ).toBe(0.85);
  sceneScoped.release();

  // Non-abort read failure fails soft to null instead of wedging presentation.
  read.mockRejectedValueOnce(new Error('archive-io'));
  const softFail = await captureCursorFrame(hooks, prep.value, 1.3, signal);
  expect(await softFail.value.recordedCursorAt!(40, signal)).toBeNull();
  softFail.release();

  // Inactive cursor appearance ('inherit') does not attach recordedCursorAt.
  const inheritPrep = await hooks.prepare(
    { scene: makeDesc('inherit'), generation: '2', quality: 'selected', time: 1.25 },
    signal
  );
  const inactive = await captureCursorFrame(hooks, inheritPrep.value, 1.25, signal);
  expect(inactive.value.recordedCursorAt).toBeUndefined();
  inactive.release();
  inheritPrep.release();

  // Source identity mismatch disposes previous cache and refuses cross-source reads.
  input.recordingHistory = { ...recordingHistory, sourceIdentity: 'blob:source-other' };
  const mismatched = await captureCursorFrame(hooks, prep.value, 1.25, signal, {
    scene: dynamicDesc,
    generation: '1',
    quality: 'selected',
    time: 1.25,
  });
  expect(mismatched.value.recordedCursorAt).toBeUndefined();
  expect(dispose).toHaveBeenCalledOnce();
  mismatched.release();

  prep.release();
  owner.dispose();
});

it('publishes paused frames inside a cut without stalling while keeping playback cut positions pending', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 160 });
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 90 });
  video.currentTime = 3;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);

  const renderPresentation = vi.fn(async (_prepared: unknown, frame: RenderFrame) => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    return {
      canvas,
      outputKind: 'canvas2d' as const,
      release: vi.fn(),
      generation: frame.generation,
      sourceTime: frame.sourceTime,
      resultTime: frame.resultTime,
      captionConflicts: [],
      geometry: null,
      renderer: { backend: 'legacy' as const },
    };
  });
  io.renderer.mockReturnValue({
    dispose: vi.fn(),
    maximumInFlight: () => 1,
    prepare: vi.fn(async () => ({
      generation: 1,
      watermarkBounds: null,
      allocationAssets: {
        backgroundBitmap: null,
        headerBitmap: null,
        watermark: null,
        previousWatermarkCache: null,
      },
      captionConflicts: [],
      release: vi.fn(),
    })),
    renderPresentation,
  } as unknown as ReturnType<typeof io.renderer>);

  const cutPosition = {
    epoch: 2,
    mapRevision: 1,
    resultTime: null,
    source: null,
    media: { sourceId: 'cut-source', time: 3 },
  };
  const input = {
    sourceIdentity: 'cut-source',
    video: { current: video },
    host: { current: host },
    playing: false,
    preferences: { renderer: 'legacy', frameRate: 'current', pausedQuality: 'same' },
    pausedSourceTime: 3,
    pausedResultTime: 2,
    readPosition: () => cutPosition,
    sourceToResult: () => null,
  };
  const cut = { plans: [], blend: null, current: null, retry: vi.fn(), read: vi.fn(() => null) };
  const report = vi.fn();
  const owner = createManualPresentationOwner(
    (() => ({ input, cut, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    report,
    vi.fn(),
    vi.fn()
  );
  const hooks = io.presentation.mock.lastCall![0];
  const description: Description = {
    renderer: 'legacy',
    dimensions: { canonical: { width: 160, height: 90 }, backing: { width: 160, height: 90 } },
    cameraTransform: undefined,
    sourceTime: 3,
    fps: 30,
    scene: {
      source: { width: 160, height: 90 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
    },
  };
  const signal = new AbortController().signal;
  const request = { scene: description, generation: '1', quality: 'selected' as const, time: 2 };
  try {
    owner.update(description, 1, false);
    const prepared = await hooks.prepare(request, signal);
    try {
      const captured = await hooks.capture(prepared.value, request.time, signal, request);
      try {
        const rendered = await hooks.render(prepared.value, captured.value, request, signal);
        try {
          hooks.publish(rendered.value, request);
        } finally {
          rendered.release();
        }
      } finally {
        captured.release();
      }
    } finally {
      prepared.release();
    }
    expect(renderPresentation).toHaveBeenCalledOnce();
    expect(renderPresentation.mock.calls[0]![1]).toMatchObject({ sourceTime: 3, resultTime: 2 });
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'ready' }));

    input.playing = true;
    owner.update(description, 2, false);
    await expect(hooks.prepare({ ...request, generation: '2' }, signal)).rejects.toThrow();
  } finally {
    owner.dispose();
    host.remove();
  }
});

it('keeps the cadence experiment disabled in ordinary builds and without the opt-in URL parameter', () => {
  vi.stubEnv('MODE', 'production');
  expect(resolveGpuPreviewCadenceExperiment('?gpuPreviewCadenceExperiment=1')).toBe(false);
  vi.stubEnv('MODE', 'test-e2e');
  expect(resolveGpuPreviewCadenceExperiment('?gpuPreviewSync=direct')).toBe(false);
  expect(
    resolveGpuPreviewCadenceExperiment('?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=1')
  ).toBe(true);
});

it('arms cadence experiment in test-e2e direct builds, honors query overrides, and disables other builds', () => {
  // Production never arms even when both dedicated build env and query flags are set.
  vi.stubEnv('MODE', 'production');
  vi.stubEnv('VITE_SNIPTALE_GPU_PREVIEW_CADENCE_EXPERIMENT', '1');
  expect(
    resolveGpuPreviewCadenceExperimentConfig('?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=1')
  ).toEqual({
    armed: false,
    activation: 'none',
    directPresentation: false,
    buildOptIn: false,
    disabledReason: 'non-e2e-build',
  });
  expect(resolveGpuPreviewCadenceExperiment('?gpuPreviewSync=direct')).toBe(false);

  // Dedicated test-e2e build arms automatically for direct-canvas even when query flag is omitted.
  vi.stubEnv('MODE', 'test-e2e');
  expect(resolveGpuPreviewCadenceExperimentConfig('?gpuPreviewSync=direct')).toEqual({
    armed: true,
    activation: 'build-env',
    directPresentation: true,
    buildOptIn: true,
  });
  expect(resolveGpuPreviewCadenceExperiment('?gpuPreviewSync=direct')).toBe(true);

  // Dedicated test-e2e build does NOT arm when presentation is not direct-canvas.
  expect(resolveGpuPreviewCadenceExperimentConfig('')).toEqual({
    armed: false,
    activation: 'none',
    directPresentation: false,
    buildOptIn: true,
    disabledReason: 'non-direct-presentation',
  });
  expect(resolveGpuPreviewCadenceExperiment('')).toBe(false);

  // Explicit query =0 disables even in dedicated build with direct-canvas.
  expect(
    resolveGpuPreviewCadenceExperimentConfig('?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=0')
  ).toEqual({
    armed: false,
    activation: 'query',
    directPresentation: true,
    buildOptIn: true,
    disabledReason: 'query-disabled',
  });
  expect(
    resolveGpuPreviewCadenceExperiment('?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=0')
  ).toBe(false);

  // Explicit query =1 still enables in ordinary test-e2e build without build env.
  vi.stubEnv('VITE_SNIPTALE_GPU_PREVIEW_CADENCE_EXPERIMENT', '');
  expect(resolveGpuPreviewCadenceExperimentConfig('?gpuPreviewSync=direct')).toEqual({
    armed: false,
    activation: 'none',
    directPresentation: true,
    buildOptIn: false,
    disabledReason: 'not-enabled',
  });
  expect(
    resolveGpuPreviewCadenceExperimentConfig('?gpuPreviewSync=direct&gpuPreviewCadenceExperiment=1')
  ).toEqual({
    armed: true,
    activation: 'query',
    directPresentation: true,
    buildOptIn: false,
  });
});

it('uses a private HTML decoder at the mapped ramp sample without a VideoDecoder', async () => {
  const { host, video } = createCameraWindowGpuFixture();
  vi.stubGlobal('VideoDecoder', undefined);
  const acquire = vi.fn(async () => ({
    bindings: new Map([
      [
        'source',
        {
          source: { sourceWidth: 2, sourceHeight: 2, draw: vi.fn() },
          target: 0.59375,
          timestamp: 0.58,
          url: 'src',
          membership: 'packet-floor' as const,
        },
      ],
    ]),
    release: vi.fn(),
  }));
  const dispose = vi.fn();
  vi.spyOn(htmlSource, 'createPreviewHtmlSourceProvider').mockReturnValue({
    acquire,
    dispose,
    retainSources: vi.fn(),
  });
  const scene = createCameraWindowScene({ pastX: 0.4, activeEndX: 0.8, futureX: 0.6 });
  const description = makeDescription(scene, { playing: true });
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, curve: 'smooth', inSeconds: 1, outSeconds: 0 },
    { mode: 'speed', rate: 2 }
  ).store();
  const input = {
    host: { current: host },
    video: { current: video },
    sourceIdentity: 'src',
    playing: true,
    scene,
    preferences: { renderer: 'gpu', frameRate: '30', pausedQuality: 'same' },
    cut: {
      file: new File([], 'clip.webm'),
      duration: 3,
      time: 0.5,
      edits: [
        {
          id: 'speed',
          kind: 'speed',
          start: 0,
          end: 3,
          requestedStart: 0,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
          ramp,
        },
      ],
    },
    readPosition: () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: 0.5,
      source: { kind: 'video', sourceTime: 0.59375, mediaTime: 0.59375, segmentId: 'video:0' },
      media: { sourceId: 'src', time: 0 },
    }),
    sourceToResult: (value: number) => value,
  };
  const cut = { read: vi.fn(() => null), retry: vi.fn(), current: null, plans: [] };
  const owner = createManualPresentationOwner(
    (() => ({ input, cut, placement: null })) as unknown as Parameters<
      typeof createManualPresentationOwner
    >[0],
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  try {
    owner.update(description, 1, false);
    const hooks = io.presentation.mock.lastCall![0];
    const request = {
      scene: description,
      time: 0.5,
      generation: '1',
      quality: 'selected' as const,
    };
    const signal = new AbortController().signal;
    const prep = await hooks.prepare(request, signal);
    const frame = await hooks.capture(prep.value, hooks.sampleTime(request), signal, request);
    expect(acquire).toHaveBeenLastCalledWith(
      [expect.objectContaining({ time: 0.59375, sourceTimeGrid: { start: 0, end: 3 } })],
      signal
    );
    expect(video.currentTime).toBe(0);
    frame.release();
    prep.release();
  } finally {
    owner.dispose();
    host.remove();
  }
  expect(dispose).toHaveBeenCalledOnce();
});
