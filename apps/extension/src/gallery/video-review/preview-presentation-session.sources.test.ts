// @vitest-environment jsdom
import type { useReviewCutTransitionProvider } from './cut-transition-preview';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { planReviewCutTransitions, reviewCutTransitionAt } from '../../features/video/review/cuts';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { reviewPreviewSceneKey } from '../../workflows/video-review/preview-scene';
import type { ReviewPreviewRangeRequest } from '../../workflows/video-review/preview-rendered-range';
import * as cameraSources from './webcam-preview';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VideoSample } from 'mediabunny';
import { createManualPresentationOwner } from './preview-presentation-session';
import { resolveGalleryPreviewRollout } from './preview-rollout';
import {
  createReviewDisplayCadence,
  ReviewObsoletePresentation,
} from '../../workflows/video/preview-presentation';
import type {
  PresentationInput,
  Description,
  RenderFrame,
  ReviewPreviewPresentationStatus,
} from './preview-presentation-state';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import {
  resolvePreviewSourceRequest,
  type PreviewSourceProvider,
  type PreviewSourceLease,
} from '../../workflows/video/preview-source';

type HtmlSourceProvider = ReturnType<
  typeof import('../../workflows/video/preview-html-source').createPreviewHtmlSourceProvider
>;
const io = vi.hoisted(() => ({
  htmlProvider:
    vi.fn<
      typeof import('../../workflows/video/preview-html-source').createPreviewHtmlSourceProvider
    >(),
  provider:
    vi.fn<typeof import('../../workflows/video/preview-source').createPreviewSourceProvider>(),
  scheduler:
    vi.fn<
      typeof import('../../workflows/video/preview-presentation').createReviewPreviewPresentation
    >(),
  decoded: vi.fn<typeof import('./preview-presentation-frame').captureDecodedReviewPreviewFrame>(),
  legacy: vi.fn<typeof import('./preview-presentation-frame').captureReviewPreviewFrame>(),
  contextLost: vi.fn<(callback: (() => void) | undefined) => void>(),
  preparedScene: vi.fn<(enabled?: boolean) => void>(),
  disposeRenderer: vi.fn(),
  prepareRenderer: vi.fn<(scene: Description['scene'], revision?: object) => void>(),
  prepareFixedCutSide: vi.fn(),
  prepareFrameInputs: vi.fn(),
  offerSceneProgram: vi.fn(),
  hasPreparedCutSide: vi.fn(),
  hasPreparedCutDependency: vi.fn(() => false),
  clearFixedCutSides: vi.fn(),
  renderPresentation: vi.fn(),
  supportsReadyVideo: vi.fn(() => false),
  readyVideo: vi.fn<typeof import('./preview-ready-video').createReviewReadyVideoLayer>(),
}));
vi.mock('./preview-ready-video', () => ({
  supportsReviewReadyVideo: io.supportsReadyVideo,
  createReviewReadyVideoLayer: io.readyVideo,
}));
vi.mock('../../workflows/video/preview-source', async (original) => ({
  ...(await original<typeof import('../../workflows/video/preview-source')>()),
  createPreviewSourceProvider: io.provider,
}));
vi.mock('../../workflows/video/preview-html-source', () => ({
  createPreviewHtmlSourceProvider: io.htmlProvider,
}));
vi.mock('../../workflows/video/preview-presentation', async (original) => ({
  ...(await original<typeof import('../../workflows/video/preview-presentation')>()),
  createReviewPresentationPaintClock: () => ({}),
  createReviewPreviewPresentation: io.scheduler,
}));
vi.mock('./preview-presentation-frame', async (original) => ({
  ...(await original<typeof import('./preview-presentation-frame')>()),
  captureReviewPreviewFrame: io.legacy,
  captureDecodedReviewPreviewFrame: io.decoded,
}));
vi.mock('../../workflows/video-review/render-preview', () => ({
  createReviewPreviewRenderer: (options: {
    onContextLost?: () => void;
    preparedScene?: boolean;
  }) => {
    io.contextLost(options.onContextLost);
    io.preparedScene(options.preparedScene);
    return {
      maximumInFlight: () => 2,
      dispose: io.disposeRenderer,
      prepareFixedCutSide: io.prepareFixedCutSide,
      prepareFrameInputs: io.prepareFrameInputs,
      offerSceneProgram: io.offerSceneProgram,
      hasPreparedCutSide: io.hasPreparedCutSide,
      hasPreparedCutDependency: io.hasPreparedCutDependency,
      clearFixedCutSides: io.clearFixedCutSides,
      renderPresentation: io.renderPresentation,
      prepare: async (
        scene: Description['scene'],
        _dimensions: Description['dimensions'],
        _signal: AbortSignal,
        revision?: object
      ) => {
        io.prepareRenderer(scene, revision);
        return {
          generation: 1,
          watermarkBounds: null,
          allocationAssets: {
            headerBitmap: null,
            backgroundBitmap: null,
            watermark: null,
            previousWatermarkCache: null,
          },
          release: vi.fn(),
        };
      },
    };
  },
}));

const cleanups: Array<() => void> = [];
beforeEach(() => {
  // Keep the explicit legacy diagnostic cases independent of the production default.
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '0');
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', '0');
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function sourceSession(
  createProvider?: () => PreviewSourceProvider,
  webcam?: PresentationInput['webcam']
) {
  vi.stubGlobal('VideoDecoder', class {});
  vi.stubGlobal('VideoFrame', class {});
  vi.stubGlobal('navigator', { gpu: {}, userAgent: 'test' });
  io.scheduler.mockReturnValue({
    dispose: vi.fn(),
    invalidate: vi.fn(),
    update: vi.fn(),
    readyFrameCount: vi.fn(() => 12),
    wake: vi.fn(),
    withdraw: vi.fn(),
  });
  const binding = {
    source: { sourceWidth: 2, sourceHeight: 2, draw: vi.fn() },
    timestamp: 1.2,
    nextTimestamp: 1.4,
    target: 1.25,
    url: 'blob:fixed-source',
  };
  const lease: PreviewSourceLease = { bindings: new Map([['source', binding]]), release: vi.fn() };
  const captured = {
    value: {
      generation: 1,
      fps: 60,
      sourceTime: 1.25,
      resultTime: 1,
      source: { timestamp: 1.2, backing: { width: 2, height: 2 }, draw: vi.fn() },
    },
    release: vi.fn(),
  };
  io.decoded.mockReturnValue(captured);
  io.legacy.mockReturnValue(captured);
  const acquire = vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(lease);
  const provider: PreviewSourceProvider = { acquire, retainSources: vi.fn(), dispose: vi.fn() };
  io.provider.mockImplementation(createProvider ?? (() => provider));
  const htmlBinding = {
    membership: 'packet-floor' as const,
    source: binding.source,
    target: binding.target,
    timestamp: binding.timestamp,
    url: binding.url,
  };
  const htmlLease = { bindings: new Map([['source', htmlBinding]]), release: vi.fn() };
  const htmlAcquire = vi.fn<HtmlSourceProvider['acquire']>().mockResolvedValue(htmlLease);
  const htmlProvider: HtmlSourceProvider = {
    acquire: htmlAcquire,
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  io.htmlProvider.mockReturnValue(htmlProvider);
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });
  video.currentTime = 1.25;
  const input: PresentationInput = {
    ...(webcam ? { webcam } : {}),
    video: { current: video },
    host: { current: document.createElement('div') },
    sourceIdentity: 'blob:fixed-source',
    scene: {
      source: { width: 2, height: 2 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
    },
    canonical: { width: 200, height: 100 },
    css: { width: 200, height: 100 },
    preferences: { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, renderer: 'gpu' },
    playing: true,
    pausedSourceTime: 1.25,
    pausedResultTime: 1,
    sourceToResult: (source) => source - 0.25,
  };
  const description: Description = {
    scene: input.scene,
    dimensions: { canonical: input.canonical, backing: input.canonical },
    cameraTransform: undefined,
    sourceTime: 1.25,
  };
  const cut: ReturnType<typeof useReviewCutTransitionProvider> = {
    plans: [],
    blend: null,
    read: () => null,
    retry: vi.fn(),
    current: null,
    hasEndpoints: () => true,
    retainReadyEndpoints: () => true,
    prepareEndpoints: () => false,
  };
  const report = vi.fn<(status: ReviewPreviewPresentationStatus) => void>();
  const session = createManualPresentationOwner(
    () => ({
      input,
      cut,
      placement: null,
    }),
    report,
    vi.fn(),
    vi.fn()
  );
  cleanups.push(() => session.dispose());
  const hooks = io.scheduler.mock.calls[0]![0];
  const signal = new AbortController().signal;
  const prepare = () =>
    hooks.prepare({ scene: description, generation: '1', quality: 'selected', time: 1 }, signal);
  return {
    session,
    cut,
    report,
    hooks,
    input,
    description,
    video,
    binding,
    lease,
    acquire,
    provider,
    htmlProvider,
    htmlAcquire,
    htmlBinding,
    htmlLease,
    captured,
    signal,
    prepare,
  };
}

it.each([
  [undefined, undefined, true],
  ['1', '0', true],
  ['0', '1', false],
] as const)(
  'uses the Gallery setting %s with shared settings %s',
  async (gallery, shared, enabled) => {
    vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', gallery);
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', shared);
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', shared);
    expect(resolveGalleryPreviewRollout()).toEqual({
      preparedScene: enabled,
      readyImages: enabled,
    });
    const f = sourceSession();
    const prepared = await f.prepare();
    expect(io.preparedScene).toHaveBeenCalledWith(enabled);
    expect(io.provider).toHaveBeenCalledWith({ preparedPlayback: enabled });
    expect(f.hooks.allowImmediateInteractionFrames).toBe(enabled);
    prepared.release();
  }
);

it.each([
  ['current', true, true, 30, 720, 1, 1280 * 720],
  ['current', true, true, 60, 720, 1, (1280 * 720) / 2],
  ['current', true, false, 30, 720, 1, undefined],
  ['current', false, true, 30, 720, 1, undefined],
  ['720p', true, true, 30, 720, 1, 1280 * 720],
  ['1080p', true, true, 30, 720, 1, 1280 * 720],
  ['1080p', true, true, 60, 720, 1, (1280 * 720) / 2],
  ['1080p', true, false, 30, 720, 1, undefined],
  ['1080p', false, true, 30, 720, 1, undefined],
  ['1080p', true, true, 30, 540, 1, 960 * 540],
  ['1080p', true, true, 30, 270, 2, 960 * 540],
  ['1080p', true, true, 60, 540, 1, (1280 * 720) / 2],
  ['current', true, true, 30, 540, 1, 960 * 540],
] as const)(
  'selects a working pixel limit for %s with flags %s and Play %s at %s FPS, %s CSS height and DPR %s',
  async (rasterPreset, enabled, playing, fps, cssHeight, dpr, expected) => {
    if (enabled) {
      vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
      vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', '1');
    }
    const f = sourceSession();
    f.input.preferences = { ...f.input.preferences, rasterPreset };
    f.input.canonical = { width: 1920, height: 1080 };
    f.input.css = { width: (cssHeight * 16) / 9, height: cssHeight };
    vi.stubGlobal('devicePixelRatio', dpr);
    f.input.playing = playing;
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    });
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    const frame = { ...f.captured.value, fps };
    const rendered = await f.hooks.render(prepared.value, frame, request, f.signal);
    expect(io.renderPresentation.mock.calls[0]![1].effectPixelLimit).toBe(expected);
    rendered.release();
    prepared.release();
  }
);

it('keeps the exact staged Play generation and result sample through the transport handoff', async () => {
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  f.input.playing = false;
  f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time: 1 };
  f.input.readPosition = () => ({
    epoch: 3,
    mapRevision: 1,
    resultTime: 1,
    source: { kind: 'video', sourceTime: 1, mediaTime: 1, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 1 },
  });
  f.input.seekRevision = 2;
  f.session.update(f.description, 1, false);
  const preparation = new AbortController();
  const ready = f.session.prepareVisualStart(
    { position: f.input.readPosition(), seekRevision: 2 },
    preparation.signal
  );
  expect(ready).toBeDefined();
  const accepted = vi.fn();
  void ready?.then(accepted);
  f.input.preparingPlayback = true;
  f.session.update(f.description, 2, false);
  const scheduler = io.scheduler.mock.results[0]!.value;
  const staged = vi.mocked(scheduler.update).mock.lastCall![0];
  expect(staged).toMatchObject({ visible: true, playing: true, priming: true });
  const request = {
    scene: f.description,
    generation: staged.generation,
    quality: 'selected' as const,
    time: 1,
  };
  const prepared = await f.hooks.prepare(request, f.signal);
  request.time = f.hooks.sampleTime(request);
  expect(request.time).toBeCloseTo(1 + 1 / 30, 8);
  expect(accepted).not.toHaveBeenCalled();
  f.hooks.onPrimed?.(request);
  await ready;
  expect(accepted).toHaveBeenCalledOnce();
  f.input.preparingPlayback = false;
  f.input.playing = true;
  f.session.update(f.description, 3, false);
  expect(scheduler.update).toHaveBeenLastCalledWith(
    expect.objectContaining({
      generation: staged.generation,
      playing: true,
      visible: true,
      priming: false,
    })
  );
  prepared.release();
});

it.each([false, true])(
  'uses continuous decoder intake for staged Play unless a real seek intervenes (%s)',
  async (afterSeek) => {
    vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
    const settings = createQuickEditWebcam(
      'camera',
      { width: 2, height: 2 },
      { width: 200, height: 100 }
    );
    const camera = {
      allocationBytes: 16,
      representedMediaTime: 1,
      generation: 1,
      source: { width: 2, height: 2 },
      placement: settings.placement,
      drawable: { draw: vi.fn() },
      release: vi.fn(),
    };
    const captureFrame = vi
      .fn<ReturnType<typeof cameraSources.createReviewWebcamPreviewSource>['captureFrame']>()
      .mockResolvedValue({ status: 'ready', frame: camera });
    const cameraFactory = vi
      .spyOn(cameraSources, 'createReviewWebcamPreviewSource')
      .mockReturnValue({
        canOverlapCapture: true,
        prepareHiddenFrame: vi.fn(),
        prepareIncomingFrame: vi.fn(),
        canStageIncomingFrame: vi.fn(() => false),
        cancelWarmFrame: vi.fn(),
        captureFrame,
        captureAccepted: vi.fn(),
        subscribeAdmission: () => () => {},
        dispose: vi.fn(),
      });
    const f = sourceSession(undefined, {
      settings,
      disabled: false,
      editor: {
        selection: { kind: 'webcam' },
        placement: settings.placement,
        crop: { zoom: 1, panX: 0, panY: 0 },
        resourceAttempt: 0,
        place: vi.fn(),
        retry: vi.fn(),
        selectVisible: vi.fn(),
        time: 1,
        sourceTime: 1,
      },
    });
    cameraFactory.mock.lastCall![3].loaded(10);
    f.input.playing = false;
    f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time: 1 };
    let position = 1;
    f.input.readPosition = () => ({
      epoch: 3,
      mapRevision: 1,
      resultTime: position,
      source: { kind: 'video', sourceTime: position, mediaTime: position, segmentId: 'video:0' },
      media: { sourceId: f.input.sourceIdentity, time: position },
    });
    f.input.seekRevision = 2;
    f.description.fps = 30;
    f.session.update(f.description, 1, false);
    const paused = await f.prepare();
    const pausedRequest = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    pausedRequest.time = f.hooks.sampleTime(pausedRequest);
    (await f.hooks.capture(paused.value, pausedRequest.time, f.signal, pausedRequest)).release();
    paused.release();
    expect(f.acquire.mock.lastCall?.[2]).toMatchObject({ discontinuity: true });
    expect(captureFrame.mock.lastCall?.[0]).toMatchObject({ playing: false });
    if (afterSeek) {
      position = 2;
      f.input.seekRevision = 3;
      f.input.pausedResultTime = position;
      f.input.pausedSourceTime = position;
      f.video.currentTime = position;
      f.video.dispatchEvent(new Event('seeking'));
      f.session.update(f.description, 2, false);
    }
    const preparation = new AbortController();
    const ready = f.session.prepareVisualStart(
      { position: f.input.readPosition(), seekRevision: f.input.seekRevision },
      preparation.signal
    );
    expect(ready).toBeDefined();
    f.input.preparingPlayback = true;
    f.session.update(f.description, 3, false);
    const staged = vi.mocked(io.scheduler.mock.results[0]!.value.update).mock.lastCall![0];
    const request = {
      scene: f.description,
      generation: staged.generation,
      quality: 'selected' as const,
      time: position,
    };
    const prepared = await f.hooks.prepare(request, f.signal);
    try {
      request.time = f.hooks.sampleTime(request);
      expect(request.time).toBeCloseTo(position + 1 / 30, 8);
      const frame = await f.hooks.capture(prepared.value, request.time, f.signal, request);
      frame.release();
      expect(f.acquire.mock.lastCall?.[2]).toMatchObject({ discontinuity: afterSeek });
      expect(captureFrame.mock.lastCall?.[0]).toMatchObject({
        playing: !afterSeek,
        resultTime: request.time,
        ...(!afterSeek ? { liveResultTime: position } : {}),
      });
    } finally {
      preparation.abort();
      await ready;
      prepared.release();
    }
  }
);

it('publishes the next raster in the existing display canvas without rewriting its DOM', async () => {
  const f = sourceSession();
  const host = f.input.host.current!;
  const canvas = document.createElement('canvas');
  const publishImage = vi.fn(() => canvas);
  const firstRelease = vi.fn();
  const nextRelease = vi.fn();
  const output = {
    canvas,
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    publishImage,
  };
  io.renderPresentation
    .mockResolvedValueOnce({ ...output, release: firstRelease })
    .mockResolvedValueOnce({ ...output, release: nextRelease });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const publish = async () => {
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    const result = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
    f.hooks.publish(result.value, request);
    result.release();
  };

  await publish();
  expect(host.firstElementChild).toBe(canvas);
  const mutated = vi.fn();
  const observer = new MutationObserver(mutated);
  observer.observe(host, { subtree: true, childList: true, attributes: true });
  await publish();
  expect(publishImage).toHaveBeenLastCalledWith(canvas);
  expect(mutated).not.toHaveBeenCalled();
  expect(observer.takeRecords()).toEqual([]);
  observer.disconnect();
  expect(host.firstElementChild).toBe(canvas);
  expect(firstRelease).toHaveBeenCalledOnce();
  expect(nextRelease).not.toHaveBeenCalled();
  prepared.release();
});

it.each(['oversized', 'scheduled', 'pending', 'ready'] as const)(
  'does not start another full range when adaptive live work is smaller (%s)',
  async (state) => {
    vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    const canonical = { width: 1920, height: 1080 };
    const backing = { width: 1280, height: 720 };
    const small = { width: 839, height: 472 };
    f.input.canonical = canonical;
    f.input.css = state === 'oversized' ? small : backing;
    f.input.preferences = { ...f.input.preferences, rasterPreset: '720p' };
    f.input.playing = false;
    f.description.dimensions = { canonical, backing };
    f.description.fps = 30;
    vi.stubGlobal('devicePixelRatio', 1);
    const ready = {
      hasFrame: vi.fn(() => false),
      dispose: vi.fn(),
      read: vi.fn().mockResolvedValue(undefined),
    };
    const pending = Promise.withResolvers<typeof ready>();
    const prepareRange = vi.fn(
      (_request: ReviewPreviewRangeRequest, _signal: AbortSignal) => pending.promise
    );
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 8,
      edits: [],
      time: 1,
      renderedRange: { revision: 1, prepare: prepareRange },
    };
    f.cut.plans = [
      {
        id: 'transition',
        type: 'gl',
        easing: 'LINEAR',
        selection: createGlTransitionSelection('Accordion')!,
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 8 },
      },
    ];
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    f.hooks.sampleTime(request);
    const frame = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
    vi.useFakeTimers();
    try {
      f.hooks.publish(frame.value, request);
      frame.release();
      prepared.release();
      if (state === 'scheduled') await vi.advanceTimersByTimeAsync(500);
      if (state === 'pending' || state === 'ready') {
        await vi.advanceTimersByTimeAsync(1000);
        expect(prepareRange).toHaveBeenCalledOnce();
        const [range, signal] = prepareRange.mock.calls[0]!;
        expect(range.dimensions.backing).toEqual(backing);
        expect(signal.aborted).toBe(false);
        if (state === 'ready') {
          pending.resolve(ready);
          await pending.promise;
          await vi.advanceTimersByTimeAsync(0);
        }
      }
      f.input.css = small;
      f.session.update(f.description, 2, false);
      await vi.advanceTimersByTimeAsync(1000);
      if (state === 'pending') {
        expect(prepareRange.mock.calls[0]![1].aborted).toBe(true);
        pending.resolve(ready);
        await pending.promise;
        await vi.advanceTimersByTimeAsync(0);
        expect(ready.dispose).toHaveBeenCalledOnce();
      }
      const expected = state === 'pending' || state === 'ready' ? 1 : 0;
      expect(prepareRange).toHaveBeenCalledTimes(expected);
      f.input.preparingPlayback = true;
      f.session.update(f.description, 3, false);
      f.input.preparingPlayback = false;
      f.input.playing = true;
      f.session.update(f.description, 4, false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(prepareRange).toHaveBeenCalledTimes(expected);
      if (state === 'ready') {
        expect(prepareRange.mock.calls[0]![1].aborted).toBe(false);
        expect(ready.dispose).not.toHaveBeenCalled();
      }
    } finally {
      vi.useRealTimers();
    }
  }
);

it.each([
  'current-direct',
  'switch-to-current',
  'ready',
  'pause-and-resume',
  'replace-while-waiting',
  'play-refused',
  'play-refused-no-subscription',
  'pending-prepared-play',
  'immediate-prepared-play',
  'replace-idle-range',
  'expired-idle-range',
] as const)(
  'uses direct Current and retains a fixed-raster prepared range through Play (%s)',
  async (status) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', '1');
    const preparedPlayback =
      status === 'pending-prepared-play' ||
      status === 'immediate-prepared-play' ||
      status === 'replace-idle-range' ||
      status === 'expired-idle-range';
    if (preparedPlayback) vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    if (status !== 'current-direct')
      f.input.preferences = { ...f.input.preferences, rasterPreset: '1080p' };
    const ready = {
      hasFrame: vi.fn(() => false),
      dispose: vi.fn(),
      read: vi.fn().mockResolvedValue(undefined),
    };
    const pending = Promise.withResolvers<typeof ready>();
    const prepare = vi.fn(
      (
        _range: ReviewPreviewRangeRequest,
        _signal: AbortSignal,
        _waitForRenderTurn: () => void | Promise<void>
      ) => pending.promise
    );
    f.input.playing = false;
    const presentation = planReviewPresentationSequence({
      settings: createNewWorkspacePresentationSettings(),
      mainDuration: 8,
      fragmentOffset: 0,
      includeBookends: true,
      rate: { numerator: 30, denominator: 1 },
    });
    if (!presentation.ok) throw new Error('Expected a valid fade plan');
    f.description.scene.outerFadePlan = presentation.plan;
    f.description.sceneKey = reviewPreviewSceneKey(f.description.scene, 'paused');
    let foreground = false;
    const listeners = new Set<() => void>();
    const setForeground = (busy: boolean) => {
      foreground = busy;
      for (const listener of listeners) listener();
    };
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 10,
      edits: [],
      time: 1,
      renderedRange: {
        revision: 1,
        prepare,
        playback: {
          isBusy: () => foreground,
          subscribe(listener: () => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      },
    };
    if (status === 'play-refused-no-subscription')
      f.input.cut.renderedRange = { revision: 1, prepare };
    f.cut.plans = [
      {
        id: 'transition',
        type: 'gl',
        easing: 'LINEAR',
        selection: createGlTransitionSelection('Accordion')!,
        seam: 2,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 2 },
        right: { start: 4, end: 10 },
      },
    ];
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    f.hooks.sampleTime(request);
    const output = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
    if (preparedPlayback) vi.useFakeTimers();
    f.hooks.publish(output.value, request);
    output.release();
    prepared.release();
    if (status === 'immediate-prepared-play') {
      try {
        expect(prepare).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(250);
        f.input.preparingPlayback = true;
        f.session.update(f.description, 2, false);
        await vi.advanceTimersByTimeAsync(1000);
        expect(prepare).not.toHaveBeenCalled();
        f.input.preparingPlayback = false;
        f.input.playing = true;
        f.session.update(f.description, 3, false);
        await vi.advanceTimersByTimeAsync(1000);
        expect(prepare).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
      return;
    }
    if (status === 'expired-idle-range') {
      try {
        await vi.advanceTimersByTimeAsync(500);
        f.input.readPosition = () => ({
          epoch: 0,
          mapRevision: 0,
          resultTime: 3,
          source: { kind: 'video', sourceTime: 3, mediaTime: 3, segmentId: 'video:0' },
          media: null,
        });
        await vi.advanceTimersByTimeAsync(500);
        expect(prepare).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
      return;
    }
    if (status === 'replace-idle-range') {
      try {
        await vi.advanceTimersByTimeAsync(500);
        const replacement = vi.fn().mockResolvedValue(undefined);
        f.input.cut.renderedRange = { revision: 2, prepare: replacement };
        f.session.update(f.description, 2, false);
        await vi.advanceTimersByTimeAsync(500);
        expect(prepare).not.toHaveBeenCalled();
        expect(replacement).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(250);
        expect(replacement).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(replacement).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
      return;
    }
    if (status === 'pending-prepared-play') {
      try {
        expect(prepare).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1000);
      } finally {
        vi.useRealTimers();
      }
    }
    if (status === 'current-direct') {
      expect(prepare).not.toHaveBeenCalled();
      expect(listeners.size).toBe(0);
      return;
    }
    expect(prepare).toHaveBeenCalledOnce();
    const [range, signal, waitForRenderTurn] = prepare.mock.calls[0]!;
    expect(range).toMatchObject({ start: 1.5, frames: 30, fps: 30 });
    expect(signal.aborted).toBe(false);
    if (status === 'ready' || status === 'switch-to-current') {
      pending.resolve(ready);
      await pending.promise;
    }

    const playingScene = { ...f.description.scene };
    const playing = {
      ...f.description,
      scene: playingScene,
      sceneKey: reviewPreviewSceneKey(playingScene, 'playing'),
    };
    setForeground(true);
    const resumed = vi.fn();
    const turn =
      status === 'ready' ||
      status === 'switch-to-current' ||
      status === 'play-refused-no-subscription'
        ? undefined
        : Promise.resolve(waitForRenderTurn()).then(resumed);
    await Promise.resolve();
    expect(resumed).not.toHaveBeenCalled();
    f.input.preparingPlayback = true;
    f.session.update(playing, 2, false);
    expect(io.scheduler.mock.results[0]!.value.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ playing: false, visible: false })
    );
    if (status !== 'pending-prepared-play') {
      expect(signal.aborted).toBe(false);
      expect(ready.dispose).not.toHaveBeenCalled();
    }
    if (status === 'play-refused-no-subscription') {
      const waiting = Promise.resolve(waitForRenderTurn()).then(resumed);
      await Promise.resolve();
      expect(resumed).not.toHaveBeenCalled();
      f.input.preparingPlayback = false;
      f.session.update(f.description, 3, false);
      await waiting;
      expect(resumed).toHaveBeenCalledOnce();
      expect(signal.aborted).toBe(false);
      expect(prepare).toHaveBeenCalledOnce();
      return;
    }
    f.input.preparingPlayback = false;
    if (status !== 'play-refused') {
      f.input.playing = true;
      f.session.update(playing, 2, false);
    }
    if (status === 'pending-prepared-play') {
      expect(signal.aborted).toBe(true);
      await turn;
      expect(resumed).toHaveBeenCalledOnce();
      pending.resolve(ready);
      await pending.promise;
      expect(ready.dispose).toHaveBeenCalledOnce();
      expect(ready.read).not.toHaveBeenCalled();
      expect(listeners.size).toBe(0);
      expect(prepare).toHaveBeenCalledOnce();
      return;
    }
    expect(signal.aborted).toBe(false);
    expect(prepare).toHaveBeenCalledOnce();
    expect(ready.dispose).not.toHaveBeenCalled();

    if (status === 'switch-to-current') {
      f.input.preferences = { ...f.input.preferences, rasterPreset: 'current' };
      f.session.update(playing, 3, false);
      expect(signal.aborted).toBe(true);
      expect(ready.dispose).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledOnce();
      return;
    }

    if (status === 'pause-and-resume' || status === 'play-refused') {
      setForeground(false);
      await turn;
      f.input.playing = false;
      f.session.update(f.description, 3, false);
      expect(resumed).toHaveBeenCalledOnce();
      expect(signal.aborted).toBe(false);
      expect(prepare).toHaveBeenCalledOnce();
    }

    const prepareNext = vi.fn().mockResolvedValue(undefined);
    f.input.playing = false;
    f.input.cut.renderedRange = { revision: 2, prepare: prepareNext };
    f.session.update(f.description, 4, false);
    expect(signal.aborted).toBe(true);
    expect(prepareNext).toHaveBeenCalledOnce();
    if (status !== 'ready') {
      await turn;
      expect(resumed).toHaveBeenCalledOnce();
      pending.resolve(ready);
      await pending.promise;
    }
    expect(ready.dispose).toHaveBeenCalledOnce();
    expect(ready.read).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  }
);

it('keeps the matched video through Play and releases it on revision change', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', '1');
  io.supportsReadyVideo.mockReturnValue(true);
  const f = sourceSession();
  f.input.preferences = { ...f.input.preferences, rasterPreset: '1080p' };
  f.input.playing = false;
  f.input.readPosition = () => ({
    epoch: 0,
    mapRevision: 0,
    resultTime: 1.5,
    source: { kind: 'video', sourceTime: 1.5, mediaTime: 1.5, segmentId: 'video:0' },
    media: null,
  });
  const element = document.createElement('video');
  const layer = {
    element,
    dispose: vi.fn(() => element.remove()),
    advance: vi.fn(),
    publish: vi.fn(),
  };
  io.readyVideo.mockImplementation(({ host }) => {
    host.append(element);
    return layer;
  });
  const video = {
    url: 'blob:ready',
    start: 1.5,
    end: 2.5,
    handoffEnd: 2.6,
    fps: 30,
    size: f.input.canonical,
  };
  const ready = { video, hasFrame: vi.fn(() => false), read: vi.fn(), dispose: vi.fn() };
  const prepare = vi.fn(async (_range: ReviewPreviewRangeRequest, _signal: AbortSignal) => ready);
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 10,
    edits: [],
    time: 1,
    renderedRange: { revision: 1, prepare },
  };
  f.cut.plans = [
    {
      id: 'transition',
      type: 'gl',
      easing: 'LINEAR',
      selection: createGlTransitionSelection('Accordion')!,
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 10 },
    },
  ];
  f.description.sceneKey = reviewPreviewSceneKey(f.description.scene, 'paused');
  io.renderPresentation.mockResolvedValue({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    release: vi.fn(),
    resultTime: 1.5,
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const request = { scene: f.description, generation: '1', quality: 'selected' as const, time: 1 };
  const first = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
  f.hooks.publish(first.value, request);
  first.release();
  await Promise.resolve();
  expect(prepare.mock.calls[0]?.[0]).toMatchObject({ start: 1.5, frames: 30, handoffFrames: 3 });
  expect(io.readyVideo).toHaveBeenCalledOnce();
  expect(f.input.host.current?.contains(element)).toBe(true);

  f.input.preparingPlayback = true;
  f.session.update(f.description, 2, false);
  expect(layer.dispose).not.toHaveBeenCalled();
  expect(ready.dispose).not.toHaveBeenCalled();
  f.input.preparingPlayback = false;
  f.session.update(f.description, 3, false);
  expect(io.readyVideo).toHaveBeenCalledOnce();
  f.input.preparingPlayback = true;
  f.session.update(f.description, 4, false);
  expect(layer.dispose).not.toHaveBeenCalled();
  f.input.preparingPlayback = false;
  f.input.playing = true;
  f.session.update(f.description, 5, false);
  const next = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
  f.hooks.publish(next.value, request);
  next.release();
  expect(f.input.host.current?.contains(element)).toBe(true);
  expect(layer.publish).toHaveBeenCalledWith(1.5, expect.objectContaining({ epoch: 0, time: 1.5 }));
  f.input.playing = false;
  f.input.cut.renderedRange = { revision: 2, prepare: vi.fn().mockResolvedValue(undefined) };
  f.session.update(f.description, 6, false);
  prepared.release();
  expect(layer.dispose).toHaveBeenCalledOnce();
  expect(layer.dispose.mock.invocationCallOrder[0]).toBeLessThan(
    ready.dispose.mock.invocationCallOrder[0]!
  );
  expect(f.input.host.current?.contains(element)).toBe(false);
});

it.each(['ready', 'pending'] as const)(
  'replaces a %s rendered range when paused seek reaches another range in the same revision',
  async (status) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', '1');
    const f = sourceSession();
    f.input.preferences = { ...f.input.preferences, rasterPreset: '1080p' };
    f.input.playing = false;
    const first = {
      hasFrame: vi.fn(() => false),
      dispose: vi.fn(),
      read: vi.fn().mockResolvedValue(undefined),
    };
    const second = { ...first, dispose: vi.fn() };
    const pending = Promise.withResolvers<typeof first>();
    const prepare = vi
      .fn((_range: ReviewPreviewRangeRequest, _signal: AbortSignal) =>
        Promise.resolve<typeof first | undefined>(undefined)
      )
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(second);
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 15,
      time: 1,
      edits: [],
      renderedRange: { revision: 1, prepare },
    };
    const transition = {
      type: 'gl' as const,
      easing: 'LINEAR' as const,
      selection: createGlTransitionSelection('Accordion')!,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 10 },
    };
    f.cut.plans = [
      { ...transition, id: 'first', seam: 2 },
      {
        ...transition,
        id: 'next',
        seam: 8,
        left: { start: 4, end: 10 },
        right: { start: 11, end: 15 },
      },
    ];
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    f.hooks.sampleTime(request);
    const output = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
    f.hooks.publish(output.value, request);
    output.release();
    prepared.release();
    expect(prepare.mock.calls.map(([range]) => range.start)).toEqual([1.5]);
    if (status === 'ready') {
      pending.resolve(first);
      await pending.promise;
    }

    f.input.pausedResultTime = 7;
    f.session.update(f.description, 2, false);
    expect(prepare.mock.calls.map(([range]) => range.start)).toEqual([1.5, 7.5]);
    expect(prepare.mock.calls[0]![1].aborted).toBe(true);
    if (status === 'pending') {
      pending.resolve(first);
      await pending.promise;
    }
    expect(first.dispose).toHaveBeenCalledOnce();
    await prepare.mock.results[1]!.value;

    f.input.pausedResultTime = 7.25;
    f.session.update(f.description, 3, false);
    expect(prepare).toHaveBeenCalledTimes(2);
    f.input.pausedResultTime = 11;
    f.session.update(f.description, 4, false);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(second.dispose).not.toHaveBeenCalled();
    f.input.pausedResultTime = 1;
    f.session.update(f.description, 5, false);
    expect(prepare.mock.calls.map(([range]) => range.start)).toEqual([1.5, 7.5, 1.5]);
    expect(second.dispose).toHaveBeenCalledOnce();
  }
);

it.each(['available', 'missing', 'failed', 'outside', 'obsolete'] as const)(
  'plans with a prepared range picture in the %s state before acquiring live inputs',
  async (picture) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', '1');
    const f = sourceSession();
    f.input.preferences = { ...f.input.preferences, rasterPreset: '1080p' };
    f.input.playing = false;
    const image: ImageBitmap = { ...f.description.dimensions.backing, close: vi.fn() };
    const pending = Promise.withResolvers<ImageBitmap>();
    const ready = {
      hasFrame: vi.fn((time: number) => time === 2),
      read: vi.fn(async (_time: number, _signal: AbortSignal) => {
        if (picture === 'obsolete') return pending.promise;
        if (picture === 'failed') throw new Error('Prepared picture decode failed');
        if (picture === 'available') return image;
      }),
      dispose: vi.fn(),
    };
    const prepareRange = vi.fn(async () => ready);
    const plan = {
      id: 'transition',
      type: 'gl' as const,
      easing: 'LINEAR' as const,
      selection: createGlTransitionSelection('Accordion')!,
      seam: 2,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 2 },
      right: { start: 4, end: 10 },
    };
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 10,
      edits: [],
      time: 1,
      renderedRange: { revision: 1, prepare: prepareRange },
    };
    f.cut.plans = [plan];
    const canvas = document.createElement('canvas');
    io.renderPresentation.mockResolvedValue({
      canvas,
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      isRetiredProvider: () => false,
      retainedProviderBytes: () => 0,
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const initial = await f.prepare();
    const paused = { scene: f.description, generation: '1', quality: 'selected' as const, time: 1 };
    const shown = await f.hooks.render(initial.value, f.captured.value, paused, f.signal);
    vi.useFakeTimers();
    try {
      f.hooks.publish(shown.value, paused);
      await vi.advanceTimersByTimeAsync(1000);
    } finally {
      vi.useRealTimers();
    }
    shown.release();
    initial.release();
    expect(prepareRange).toHaveBeenCalledOnce();
    await prepareRange.mock.results[0]!.value;

    f.input.preparingPlayback = true;
    f.session.update(f.description, 2, false);
    expect(ready.dispose).not.toHaveBeenCalled();
    f.input.preparingPlayback = false;
    f.input.playing = true;
    const requested = picture === 'outside' ? 2 + 1 / 60 : 2;
    f.input.readPosition = () => ({
      epoch: 4,
      mapRevision: 1,
      resultTime: requested,
      source: { kind: 'video', sourceTime: 4, mediaTime: 4, segmentId: 'video:0' },
      media: { sourceId: f.input.sourceIdentity, time: 4 },
    });
    const borrow = vi.fn(() => vi.fn());
    const endpoint = { timestamp: 2, draw: vi.fn(), close: vi.fn() };
    const liveRead = vi.fn((time: number) => {
      const blend = reviewCutTransitionAt(time, [plan]);
      if (!blend) return null;
      const live = picture === 'missing' || picture === 'failed' || picture === 'outside';
      return {
        blend,
        frames: live ? { left: endpoint, right: endpoint } : null,
        lease: live ? { active: true, retain: borrow } : undefined,
        failed: false,
        allocationBytes: null,
      };
    });
    f.cut.read = liveRead;
    f.session.update(f.description, 2, false);
    const request = { ...paused, generation: '2', time: requested };
    const prepared = await f.hooks.prepare(request, f.signal);
    const time = f.hooks.sampleTime(request);
    expect(time).toBe(requested);
    const capture = f.hooks.capture(prepared.value, time, f.signal, request);
    if (picture === 'obsolete') {
      expect(ready.read).toHaveBeenCalledWith(2, f.signal);
      f.input.cut.renderedRange = { revision: 2, prepare: prepareRange };
      f.session.update(f.description, 3, false);
      pending.resolve(image);
      await expect(capture).rejects.toBeInstanceOf(ReviewObsoletePresentation);
      expect(ready.dispose).toHaveBeenCalledOnce();
      expect(image.close).toHaveBeenCalledOnce();
      prepared.release();
      return;
    }
    const frame = await capture;
    const rendered = await f.hooks.render(prepared.value, frame.value, request, f.signal);
    frame.release();
    if (picture === 'available') {
      expect(rendered.value).toMatchObject({
        completed: { resultTime: 2, outputKind: 'gpu-surface' },
      });
      expect(liveRead).not.toHaveBeenCalled();
      expect(io.renderPresentation).toHaveBeenCalledOnce();
      expect(image.close).not.toHaveBeenCalled();
      f.input.cut.renderedRange = { revision: 2, prepare: prepareRange };
      f.session.update(f.description, 3, false);
      expect(f.hooks.publish(rendered.value, request)).toBe(false);
    } else {
      expect(io.renderPresentation).toHaveBeenCalledTimes(2);
      expect(borrow).toHaveBeenCalled();
    }
    expect(ready.dispose).toHaveBeenCalledTimes(
      picture === 'failed' || picture === 'available' ? 1 : 0
    );
    if (picture === 'outside') expect(ready.read).not.toHaveBeenCalled();
    else expect(ready.read).toHaveBeenCalledWith(2, f.signal);
    rendered.release();
    prepared.release();
    expect(image.close).toHaveBeenCalledTimes(picture === 'available' ? 1 : 0);
  }
);

it.each(['source cut', 'standalone'] as const)(
  'plans entry to a %s transition on the existing output lattice while playback is still in the preceding span',
  async (kind) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    f.description.fps = 30;
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 10,
      time: 1,
      edits:
        kind === 'source cut'
          ? [
              {
                id: 'join',
                kind: 'cut',
                start: 4.75,
                end: 5,
                requestedStart: 4.75,
                requestedEnd: 5,
              },
            ]
          : [],
    };
    const plan = {
      id: 'join',
      type: 'gl' as const,
      easing: 'LINEAR' as const,
      selection: createGlTransitionSelection('Accordion')!,
      seam: 4.75,
      before: 0.6,
      after: 0.6,
      ...(kind === 'standalone' ? { sourceSplit: 4.75 } : {}),
      left: { start: 0, end: 4.75 },
      right: { start: kind === 'source cut' ? 5 : 4.75, end: 10 },
    };
    f.cut.plans = [plan];
    const endpoint = { timestamp: 4.75, draw: vi.fn(), close: vi.fn() };
    const lease = { active: true, retain: vi.fn() };
    f.cut.read = (position) => {
      const blend = reviewCutTransitionAt(position, [plan]);
      if (blend)
        return {
          blend,
          frames: { left: endpoint, right: endpoint },
          lease,
          failed: false,
          allocationBytes: null,
        };
      return null;
    };
    let time = 3.765;
    f.input.readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: time,
      media: null,
      source: { kind: 'video', sourceTime: time, mediaTime: time, segmentId: 'video:0' },
    });
    const canvas = document.createElement('canvas');
    io.renderPresentation.mockResolvedValue({
      canvas,
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      publishImage: () => canvas,
      bufferedPlayback: true,
      canStageAdditionalFrames: true,
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const request = () => ({
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time,
    });
    const initial = request();
    expect(f.hooks.sampleTime(initial)).toBe(time);
    const output = await f.hooks.render(prepared.value, f.captured.value, initial, f.signal);
    f.hooks.publish(output.value, initial);
    output.release();
    expect(f.hooks.maximumQueuedFrames?.()).toBe(12);
    const outgoing = Array.from({ length: 12 }, () => f.hooks.sampleTime(request()));
    expect(outgoing[0]).toBeCloseTo(3.766666667, 8);
    expect(outgoing.at(-1)).toBeCloseTo(4.133333333, 8);
    const entry = request();
    entry.time = f.hooks.sampleTime(entry);
    expect(entry.time).toBeCloseTo(125 / 30, 8);
    expect(f.hooks.publicationReady?.(entry, entry.time - 0.01)).toBe(false);
    expect(f.hooks.publicationReady?.(entry, entry.time)).toBe(true);
    expect(f.hooks.canBufferPlayback?.()).toBe(false);
    time += 0.02;
    expect(f.hooks.sampleTime(request())).toBeCloseTo(126 / 30, 8);
    prepared.release();
  }
);

it('retains the playing description as the renderer revision across frame requests', async () => {
  const f = sourceSession();
  (await f.prepare()).release();
  (await f.prepare()).release();
  expect(io.prepareRenderer).toHaveBeenCalledTimes(2);
  for (const [, revision] of io.prepareRenderer.mock.calls) expect(revision).toBe(f.description);
  const changed: Description = { ...f.description };
  (
    await f.hooks.prepare(
      { scene: changed, generation: '2', quality: 'selected', time: 1.1 },
      f.signal
    )
  ).release();
  expect(io.prepareRenderer.mock.lastCall?.[1]).toBe(changed);
  f.input.playing = false;
  (await f.prepare()).release();
  expect(io.prepareRenderer.mock.lastCall?.[1]).toBeUndefined();
});

it.each([
  { time: 9.9970835, playing: true },
  { time: 10, playing: false },
])(
  'uses the admitted source duration when HTML reports only the last PTS, playing $playing',
  async ({ time, playing }) => {
    const f = sourceSession();
    Object.defineProperty(f.video, 'duration', { configurable: true, value: 9.967 });
    f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time };
    f.input.playing = playing;
    f.description.sourceTime = time;
    f.input.readPosition = () => ({
      epoch: 2,
      mapRevision: 3,
      resultTime: time,
      media: null,
      source: { kind: 'video', sourceTime: time, mediaTime: time, segmentId: 'video:0' },
    });
    f.acquire.mockImplementation(async (demands) => {
      resolvePreviewSourceRequest(demands[0]!, 10, undefined, 1_000);
      return f.lease;
    });
    const prepared = await f.prepare();
    try {
      (
        await f.hooks.capture(prepared.value, playing ? f.hooks.sampleTime() : time, f.signal)
      ).release();
      expect(f.acquire.mock.lastCall?.[0][0]).toMatchObject({ time, rangeEnd: 10, holdEnd: true });
    } finally {
      prepared.release();
    }
  }
);

it.each([null, 8, 16] as const)(
  'warms a separate incoming decoder at the mapped source jump or %sx exit',
  async (rate) => {
    if (rate) vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    f.input.scene = { ...f.input.scene, source: { width: 1920, height: 1080 } };
    f.description.scene = f.input.scene;
    const speculative = vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease);
    const incoming = {
      acquire: speculative,
      dispose: vi.fn(),
      retainSources: vi.fn(),
    };
    io.provider.mockReturnValueOnce(f.provider).mockReturnValueOnce(incoming);
    const rateStart = rate ? 6 - 8 / rate : 6;
    const incomingTime = rate ? rateStart + 8 : 10;
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 20,
      edits: rate
        ? [
            {
              kind: 'speed',
              id: 'rush',
              start: rateStart,
              end: incomingTime,
              requestedStart: rateStart,
              requestedEnd: incomingTime,
              rate,
              audio: 'speed',
            },
          ]
        : [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
      time: 0,
    };
    const warmAt = rate ? 3.25 : 5.25;
    let time = warmAt;
    f.input.readPosition = () => {
      const rushing = rate !== null && time >= rateStart && time < 6;
      const sourceTime =
        time >= 6
          ? incomingTime + time - 6
          : rushing
            ? rateStart + (time - rateStart) * rate
            : time;
      return {
        epoch: 2,
        mapRevision: 3,
        resultTime: time,
        source: {
          kind: 'video',
          mediaTime: rushing ? sourceTime + 0.0005 : sourceTime,
          sourceTime,
          segmentId: time >= 6 ? 'video:2' : rushing ? 'video:1' : 'video:0',
        },
        media: null,
      };
    };
    const prepared = await f.prepare();
    await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    expect(f.acquire.mock.lastCall?.[0][0]?.time).toBe(warmAt);
    await vi.waitFor(() => expect(speculative).toHaveBeenCalledOnce());
    expect(speculative.mock.lastCall?.[0].at(-1)?.time).toBe(incomingTime);
    if (rate) {
      expect(speculative.mock.lastCall?.[0]).toHaveLength((8 / rate) * 30 + 1);
      expect(speculative.mock.lastCall?.[2]).toEqual({ retainSelectedSamples: true });
      time = rateStart + 1 / 30;
      const prefetched = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
      expect(speculative.mock.lastCall?.[0][0]?.time).toBeCloseTo(rateStart + rate / 30 + 0.0005);
      expect(f.acquire).toHaveBeenCalledTimes(2);
      prefetched.release();
    }
    expect(f.provider.dispose).not.toHaveBeenCalled();
    let finishOutgoing!: (lease: PreviewSourceLease) => void;
    f.acquire.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOutgoing = resolve;
        })
    );
    time = 5.75;
    const request = { scene: f.description, generation: '1', quality: 'selected' as const, time };
    request.time = f.hooks.sampleTime(request);
    const outgoing = f.hooks.capture(prepared.value, request.time, f.signal);
    expect(f.hooks.captureObsolete?.(request)).toBe(false);
    await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledTimes(3));
    time = 6;
    expect(f.hooks.captureObsolete?.(request)).toBe(rate !== null);
    const firstIncoming = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    expect(speculative.mock.lastCall?.[0][0]?.time).toBe(incomingTime);
    expect(speculative).toHaveBeenCalledTimes(rate ? 3 : 2);
    expect(f.provider.dispose).not.toHaveBeenCalled();
    finishOutgoing(f.lease);
    (await outgoing).release();
    expect(f.provider.dispose).toHaveBeenCalledOnce();
    firstIncoming.release();
  }
);

it('prepares the next incoming source as the live display clock advances without admitting another frame', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  const incomingSource = () => ({
    acquire: vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  });
  const first = incomingSource();
  const second = incomingSource();
  io.provider
    .mockReturnValueOnce(f.provider)
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(second);
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    time: 0,
    edits: [
      { kind: 'cut', id: 'one', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 },
      {
        kind: 'cut',
        id: 'two',
        start: 10.45,
        end: 12.45,
        requestedStart: 10.45,
        requestedEnd: 12.45,
      },
    ],
  };
  let time = 5.25;
  f.input.readPosition = () => ({
    epoch: 2,
    mapRevision: 3,
    resultTime: time,
    media: null,
    source: { kind: 'video', mediaTime: time, sourceTime: time, segmentId: 'video:0' },
  });
  const prepared = await f.prepare();
  try {
    (await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).release();
    await vi.waitFor(() => expect(first.acquire).toHaveBeenCalledOnce());
    expect(second.acquire).not.toHaveBeenCalled();
    time = 5.55;
    f.hooks.observePlaybackClock?.();
    f.hooks.observePlaybackClock?.();
    await vi.waitFor(() => expect(second.acquire).toHaveBeenCalledOnce());
    expect(second.acquire.mock.calls[0]?.[0][0]?.time).toBe(12.45);
    expect(io.provider).toHaveBeenCalledTimes(3);
    expect(first.dispose).not.toHaveBeenCalled();
  } finally {
    prepared.release();
  }
});

it.each(['handoff', 'seek', 'unavailable second source'] as const)(
  'warms both source jumps before adjacent hard cuts, then handles %s',
  async (operation) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    const incomingSource = () => ({
      acquire: vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease),
      retainSources: vi.fn(),
      dispose: vi.fn(),
    });
    const first = incomingSource();
    const second = incomingSource();
    if (operation === 'unavailable second source')
      second.acquire.mockRejectedValueOnce(new Error('Decode refused.'));
    io.provider
      .mockReturnValueOnce(f.provider)
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 20,
      time: 0,
      edits: [
        { kind: 'cut', id: 'one', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 },
        {
          kind: 'cut',
          id: 'two',
          start: 10.1,
          end: 12.1,
          requestedStart: 10.1,
          requestedEnd: 12.1,
        },
      ],
    };
    let time = 5.25;
    f.input.readPosition = () => {
      const segmentId = time < 6 ? 'video:0' : time < 6.1 ? 'video:2' : 'video:4';
      const sourceTime = time < 6 ? time : time < 6.1 ? 10 + (time - 6) : 12.1 + (time - 6.1);
      return {
        epoch: 2,
        mapRevision: 3,
        resultTime: time,
        media: null,
        source: { kind: 'video', sourceTime, mediaTime: sourceTime, segmentId },
      };
    };
    const prepared = await f.prepare();
    const capture = () => f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    try {
      (await capture()).release();
      await vi.waitFor(() => expect(first.acquire).toHaveBeenCalledOnce());
      time = 5.3;
      (await capture()).release();
      await vi.waitFor(() => expect(second.acquire).toHaveBeenCalledOnce());
      expect(first.acquire.mock.calls[0]?.[0][0]?.time).toBe(10);
      expect(second.acquire.mock.calls[0]?.[0][0]?.time).toBe(12.1);
      expect(io.provider).toHaveBeenCalledTimes(3);

      if (operation === 'seek') {
        f.input.seekRevision = 1;
        f.session.update(f.description, 2, false);
        for (const owner of [first, second]) {
          expect(owner.acquire.mock.calls[0]?.[1].aborted).toBe(true);
          expect(owner.dispose).toHaveBeenCalledOnce();
        }
        return;
      }

      time = 6;
      (await capture()).release();
      expect(first.acquire.mock.lastCall?.[0][0]?.time).toBe(10);
      expect(f.provider.dispose).toHaveBeenCalledOnce();
      if (operation === 'unavailable second source') {
        time = 6.1;
        (await capture()).release();
        expect(second.acquire).toHaveBeenCalledOnce();
        expect(first.acquire.mock.lastCall?.[0][0]?.time).toBe(12.1);
        return;
      }
      const pending = Promise.withResolvers<PreviewSourceLease>();
      const started = Promise.withResolvers<void>();
      first.acquire.mockImplementationOnce(() => {
        started.resolve();
        return pending.promise;
      });
      time = 6.05;
      const outgoing = capture();
      await started.promise;
      time = 6.1;
      (await capture()).release();
      expect(second.acquire.mock.lastCall?.[0][0]?.time).toBe(12.1);
      expect(io.provider).toHaveBeenCalledTimes(3);
      expect(first.dispose).not.toHaveBeenCalled();
      pending.resolve(f.lease);
      (await outgoing).release();
      expect(first.dispose).toHaveBeenCalledOnce();
    } finally {
      prepared.release();
    }
  }
);

it('abandons late speed predecoding and warms just the exit first frame', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  const pending = Promise.withResolvers<PreviewSourceLease>();
  const prefetch = {
    acquire: vi.fn<PreviewSourceProvider['acquire']>().mockReturnValue(pending.promise),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  const exit = {
    acquire: vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  io.provider
    .mockReturnValueOnce(f.provider)
    .mockReturnValueOnce(prefetch)
    .mockReturnValueOnce(exit);
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    time: 0,
    edits: [
      {
        kind: 'speed',
        id: 'rush',
        start: 5.5,
        end: 13.5,
        requestedStart: 5.5,
        requestedEnd: 13.5,
        rate: 16,
        audio: 'speed',
      },
    ],
  };
  let time = 3.25;
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: time,
    media: null,
    source: {
      kind: 'video',
      sourceTime: time,
      mediaTime: time,
      segmentId: time < 5.5 ? 'video:0' : 'video:1',
    },
  });
  const prepared = await f.prepare();
  (await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).release();
  await vi.waitFor(() => expect(prefetch.acquire).toHaveBeenCalledOnce());
  expect(prefetch.acquire.mock.lastCall?.[0]).toHaveLength(16);
  const prefetchSignal = prefetch.acquire.mock.lastCall?.[1];
  time = 5.5;
  (await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).release();
  expect(prefetchSignal?.aborted).toBe(true);
  expect(prefetch.dispose).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(exit.acquire).toHaveBeenCalledOnce());
  expect(exit.acquire.mock.lastCall?.[0]).toEqual([expect.objectContaining({ time: 13.5 })]);
  const late = { ...f.lease, release: vi.fn() };
  pending.resolve(late);
  await vi.waitFor(() => expect(late.release).toHaveBeenCalledOnce());
  expect(exit.dispose).not.toHaveBeenCalled();
});

it('plans only the incoming frame when the fast interval cannot fit in decoded storage', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  f.input.scene = { ...f.input.scene, source: { width: 3840, height: 2160 } };
  f.description.scene = f.input.scene;
  const acquire = vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease);
  io.provider.mockReturnValueOnce(f.provider).mockReturnValueOnce({ ...f.provider, acquire });
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    time: 0,
    edits: [
      {
        kind: 'speed',
        id: 'rush',
        start: 5,
        end: 13,
        requestedStart: 5,
        requestedEnd: 13,
        rate: 8,
        audio: 'speed',
      },
    ],
  };
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: 3.25,
    media: null,
    source: { kind: 'video', sourceTime: 3.25, mediaTime: 3.25, segmentId: 'video:0' },
  });
  const prepared = await f.prepare();
  (await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).release();

  await vi.waitFor(() => expect(acquire).toHaveBeenCalledOnce());
  expect(acquire.mock.lastCall?.[0]).toEqual([expect.objectContaining({ time: 13 })]);
  expect(acquire.mock.lastCall?.[2]).toBeUndefined();
});

it('cancels and releases an incoming read after replacing the playing scene', async () => {
  const f = sourceSession();
  let resolve!: (lease: PreviewSourceLease) => void;
  const read = vi.fn<PreviewSourceProvider['acquire']>(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const incoming = { acquire: read, dispose: vi.fn(), retainSources: vi.fn() };
  io.provider.mockReturnValueOnce(f.provider).mockReturnValueOnce(incoming);
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    edits: [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
    time: 5.5,
  };
  f.input.readPosition = () => ({
    epoch: 2,
    mapRevision: 3,
    resultTime: 5.5,
    source: { kind: 'video', sourceTime: 5.5, mediaTime: 5.5, segmentId: 'video:0' },
    media: null,
  });
  f.session.update(f.description, 1, false);
  await f.prepare();
  f.hooks.sampleTime();
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  const signal = read.mock.calls[0]![1];
  f.session.update(
    {
      ...f.description,
      dimensions: { ...f.description.dimensions, backing: { width: 120, height: 60 } },
    },
    2,
    false
  );
  expect(signal.aborted).toBe(true);
  expect(incoming.dispose).toHaveBeenCalledOnce();
  expect(f.provider.dispose).not.toHaveBeenCalled();
  const release = vi.fn();
  resolve({ ...f.lease, release });
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});

it('abandons encoded lookahead before dispatch when Gallery pauses', async () => {
  const f = sourceSession();
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    edits: [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
    time: 5.5,
  };
  f.input.readPosition = () => ({
    epoch: 2,
    mapRevision: 3,
    resultTime: 5.5,
    source: { kind: 'video', sourceTime: 5.5, mediaTime: 5.5, segmentId: 'video:0' },
    media: null,
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  vi.useFakeTimers();
  try {
    f.hooks.sampleTime();
    f.hooks.sampleTime();
    expect(io.provider).toHaveBeenCalledOnce();
    f.input.playing = false;
    f.session.update(f.description, 2, false);
    await vi.runOnlyPendingTimersAsync();
    expect(io.provider).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    prepared.release();
  }
});

it('sends the accepted slow segment bounds for a decoded pause without moving its clock', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  const time = 5.066666666666666;
  const target = 4 + (time - 4) / 16;
  f.description.sourceTime = target;
  f.input.playing = false;
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    time,
    edits: [
      {
        kind: 'speed',
        id: 'slow',
        start: 4,
        end: 4.133333333333334,
        requestedStart: 4,
        requestedEnd: 4.133333333333334,
        rate: 0.0625,
        audio: 'speed',
      },
    ],
  };
  f.input.readPosition = () => ({
    epoch: 2,
    mapRevision: 3,
    resultTime: time,
    media: null,
    source: { kind: 'video', sourceTime: target, mediaTime: target, segmentId: 'video:1' },
  });
  const prepared = await f.prepare();
  (await f.hooks.capture(prepared.value, time, f.signal)).release();
  expect(f.acquire.mock.lastCall?.[0][0]).toMatchObject({
    time: target,
    sourceTimeGrid: { start: 4, end: 4.133333333333334 },
  });
});

it('preserves three admitted frames without superseding a queued read on the same decoder', async () => {
  const f = sourceSession();
  const prepared = await f.prepare();
  let finish!: (lease: PreviewSourceLease) => void;
  f.acquire.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const time = f.hooks.sampleTime();
  const finishWait = vi.fn();
  const finishAcquire = vi.fn().mockImplementationOnce(() => {
    throw new Error('diagnostic receiver failed');
  });
  const performanceObserver = vi.fn((phase: string) => {
    if (phase === 'sourceReadWait') return finishWait;
    if (phase === 'sourceAcquire') return finishAcquire;
    return undefined;
  });
  const captures = Array.from({ length: 3 }, () =>
    f.hooks.capture(prepared.value, time, f.signal, {
      scene: f.description,
      generation: '1',
      quality: 'selected',
      time,
      performanceObserver,
    })
  );
  await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledTimes(2));
  expect(performanceObserver.mock.calls).toEqual([
    ['sourceAcquire'],
    ['sourceReadWait'],
    ['sourceReadWait'],
  ]);
  expect(finishWait).not.toHaveBeenCalled();
  expect(finishAcquire).not.toHaveBeenCalled();
  finish(f.lease);
  const frames = await Promise.all(captures);
  expect(f.acquire).toHaveBeenCalledTimes(4);
  expect(finishWait.mock.calls).toEqual([['completed'], ['completed']]);
  expect(finishAcquire.mock.calls).toEqual([['completed'], ['completed'], ['completed']]);
  for (const frame of frames) frame.release();
});

it('keeps decoded playback live through native correction and cancels on a transport seek', async () => {
  const f = sourceSession();
  let epoch = 2;
  Object.defineProperty(f.video, 'paused', { configurable: true, value: false });
  f.input.readPosition = () => ({
    epoch,
    mapRevision: 3,
    resultTime: 1,
    source: { kind: 'video', sourceTime: 1.25, mediaTime: 1.25, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 1.25 },
  });
  f.session.update(f.description, 1, false);
  await f.prepare();
  f.hooks.sampleTime();
  const invalidate = io.scheduler.mock.results[0]!.value.invalidate;
  vi.mocked(invalidate).mockClear();
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).not.toHaveBeenCalled();
  epoch++;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledOnce();
});

it('keeps a paused decoded request when the native element seeks to the same transport position', async () => {
  const f = sourceSession();
  f.input.playing = false;
  let epoch = 5,
    mapRevision = 3,
    sourceId = f.input.sourceIdentity;
  f.input.readPosition = () => ({
    epoch,
    mapRevision,
    resultTime: 1,
    source: { kind: 'video', sourceTime: 1.25, mediaTime: 1.25, segmentId: 'video:0' },
    media: { sourceId, time: 1.25 },
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  f.acquire.mockClear();
  // The paused scheduler uses the accepted result time directly, before its first display tick.
  const acquire = f.hooks.capture(prepared.value, f.input.pausedResultTime, f.signal);
  const invalidate = vi.mocked(io.scheduler.mock.results[0]!.value.invalidate);
  invalidate.mockClear();
  f.video.dispatchEvent(new Event('seeking'));
  f.video.dispatchEvent(new Event('seeked'));
  expect(invalidate).not.toHaveBeenCalled();
  const output = await acquire;
  output.release();
  expect(f.acquire).toHaveBeenCalledOnce();
  f.video.currentTime = 3;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledOnce();
  f.video.currentTime = 1.25;
  epoch++;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledTimes(2);
  epoch--;
  mapRevision++;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledTimes(3);
  mapRevision--;
  sourceId = 'blob:replacement';
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledTimes(4);
});

it.each([false, true])(
  'captures the atomic decoded target while main native seek is pending (initial seek: %s)',
  async (initiallySeeking) => {
    const f = sourceSession();
    Object.defineProperty(f.video, 'readyState', { configurable: true, value: 1 });
    Object.defineProperty(f.video, 'seeking', { configurable: true, value: initiallySeeking });
    f.video.currentTime = 99;
    f.input.readPosition = () => ({
      epoch: 2,
      mapRevision: 3,
      resultTime: 6.25,
      source: { kind: 'freeze', sourceTime: 4, mediaTime: 3.98, segmentId: 'hold' },
      media: { sourceId: f.input.sourceIdentity, time: 99 },
    });
    Object.assign(f.binding, { timestamp: 3.96, nextTimestamp: 4, target: 3.98 });
    const prepared = await f.prepare();
    Object.defineProperty(f.video, 'readyState', { configurable: true, value: 0 });
    expect(() => f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).toThrow();
    Object.defineProperty(f.video, 'readyState', { configurable: true, value: 1 });
    Object.defineProperty(f.video, 'seeking', { configurable: true, value: true });
    await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    expect(f.acquire).toHaveBeenCalledTimes(2);
    for (const call of f.acquire.mock.calls)
      expect(call[0]).toEqual([
        expect.objectContaining({ url: f.input.sourceIdentity, time: 3.98 }),
      ]);
    expect(io.decoded).toHaveBeenCalledOnce();
    expect(io.decoded.mock.lastCall?.[0].time).toBe(6.25);
    expect(io.decoded.mock.lastCall?.[0].binding.target).toBe(3.98);
    expect(io.decoded.mock.lastCall?.[0].binding.timestamp).toBe(3.96);
    expect(io.legacy).not.toHaveBeenCalled();
  }
);

it('retries an initially empty source when metadata arrives and removes that listener on disposal', async () => {
  const f = sourceSession();
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 0 });
  await f.prepare().catch((error: unknown) => f.hooks.onError(error));
  expect(f.acquire).not.toHaveBeenCalled();
  const invalidate = io.scheduler.mock.results[0]!.value.invalidate;
  vi.mocked(invalidate).mockClear();
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 1 });
  f.video.dispatchEvent(new Event('loadedmetadata'));
  expect(invalidate).toHaveBeenCalledOnce();
  const prepared = await f.prepare();
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(io.decoded).toHaveBeenCalledOnce();
  const remove = vi.spyOn(f.video, 'removeEventListener');
  f.session.dispose();
  expect(remove).toHaveBeenCalledWith('loadedmetadata', expect.any(Function));
});

it('requires a native current frame for preparation and direct HTML capture without source decoding', async () => {
  const f = sourceSession();
  vi.stubGlobal('VideoDecoder', undefined);
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 1 });
  await expect(f.prepare()).rejects.toThrow();
  expect(io.legacy).not.toHaveBeenCalled();
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 2 });
  Object.defineProperty(f.video, 'seeking', { configurable: true, value: true });
  await expect(f.prepare()).rejects.toThrow();
  Object.defineProperty(f.video, 'seeking', { configurable: true, value: false });
  const prepared = await f.prepare();
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 1 });
  expect(() => f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).toThrow();
  expect(io.legacy).not.toHaveBeenCalled();
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 2 });
  Object.defineProperty(f.video, 'seeking', { configurable: true, value: true });
  expect(() => f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).toThrow();
  expect(io.legacy).not.toHaveBeenCalled();
  Object.defineProperty(f.video, 'seeking', { configurable: true, value: false });
  f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(io.legacy).toHaveBeenCalledOnce();
  expect(f.acquire).not.toHaveBeenCalled();
});

it('uses the independent HTML provider at metadata when precise decoding is unsupported', async () => {
  const f = sourceSession();
  Object.defineProperty(f.video, 'readyState', { configurable: true, value: 1 });
  Object.defineProperty(f.video, 'seeking', { configurable: true, value: true });
  f.acquire.mockResolvedValue(null);
  const prepared = await f.prepare();
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.htmlAcquire).toHaveBeenCalledTimes(2);
  expect(io.decoded).toHaveBeenCalledOnce();
  expect(io.legacy).not.toHaveBeenCalled();
});

it.each([true, false])(
  'publishes decoded boundary capability only when independent decoding is supported (%s)',
  async (supported) => {
    const f = sourceSession();
    if (!supported) f.acquire.mockResolvedValue(null);
    const prepared = await f.prepare();
    const captured = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    const canvas = document.createElement('canvas');
    f.hooks.publish(
      {
        completed: { canvas, renderer: { backend: 'gpu' }, release: vi.fn() },
        watermarkBounds: null,
        source: supported ? 'decoded' : 'compatibility',
        retain: vi.fn(),
      },
      { scene: f.description, generation: '1', quality: 'selected', time: 1 }
    );
    expect(canvas.dataset['previewFront']).toBe('true');
    expect(f.report.mock.lastCall?.[0].renderer).toEqual({
      backend: 'gpu',
      ...(supported ? { decodedSourceIdentity: f.input.sourceIdentity } : {}),
    });
    expect(f.htmlAcquire).toHaveBeenCalledTimes(supported ? 0 : 2);
    captured.release();
  }
);

it('freezes the source/result clock pair before decoded acquisition and reuses the session provider', async () => {
  const f = sourceSession();
  const prepared = await f.prepare();
  const time = f.hooks.sampleTime();
  f.video.currentTime = 1.8;
  await f.hooks.capture(prepared.value, time, f.signal);
  expect(f.acquire.mock.calls[0]?.[0]).toEqual([
    expect.objectContaining({ url: 'blob:fixed-source', time: 1.25 }),
  ]);
  expect(io.decoded.mock.calls[0]?.[0]).toMatchObject({ binding: f.binding, time: 1 });
  expect(io.legacy).not.toHaveBeenCalled();
  f.video.currentTime = 1.25;
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(io.provider).toHaveBeenCalledOnce();
  f.session.dispose();
  expect(f.provider.dispose).toHaveBeenCalledOnce();
});

it('releases an aborted acquisition before a decoded capture can borrow it', async () => {
  const f = sourceSession();
  const prepared = await f.prepare();
  vi.mocked(f.lease.release).mockClear();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(gate.promise);
  const controller = new AbortController();
  const pending = Promise.resolve(
    f.hooks.capture(prepared.value, f.hooks.sampleTime(), controller.signal)
  );
  controller.abort();
  gate.resolve(f.lease);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.lease.release).toHaveBeenCalledOnce();
  expect(io.decoded).not.toHaveBeenCalled();
});

it.each(['gpu', 'legacy'] as const)(
  'keeps %s decode failure on the precise route instead of recapturing HTML',
  async (renderer) => {
    const f = sourceSession();
    f.input.preferences = { ...f.input.preferences, renderer };
    f.description.renderer = renderer;
    const prepared = await f.prepare();
    const failure = new Error('Preview source frame is unavailable.');
    f.acquire.mockRejectedValueOnce(failure);
    await expect(f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).rejects.toBe(
      failure
    );
    expect(io.legacy).not.toHaveBeenCalled();
    expect(f.htmlAcquire).not.toHaveBeenCalled();
  }
);

it('retires the precise owner on retry and reacquires across a Standard renderer change', async () => {
  const f = sourceSession();
  const prepared = await f.prepare();
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  f.session.retry();
  expect(f.provider.dispose).toHaveBeenCalledOnce();
  f.input.preferences = { ...f.input.preferences, renderer: 'legacy' };
  f.description.renderer = 'legacy';
  const legacy = await f.prepare();
  const result = f.hooks.capture(legacy.value, f.hooks.sampleTime(), f.signal);
  expect(result).toBeInstanceOf(Promise);
  await result;
  expect(io.decoded).toHaveBeenCalledTimes(2);
  expect(io.legacy).not.toHaveBeenCalled();
  expect(io.provider).toHaveBeenCalledTimes(2);
});

it.each(['decoder-absent', 'frame-absent'] as const)(
  'preserves synchronous HTML recovery when source decoding is %s',
  async (reason) => {
    const f = sourceSession();
    vi.stubGlobal(reason === 'decoder-absent' ? 'VideoDecoder' : 'VideoFrame', undefined);
    const prepared = await f.prepare();
    const capture = f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    expect(capture).not.toBeInstanceOf(Promise);
    expect(io.legacy).toHaveBeenCalledOnce();
    expect(io.decoded).not.toHaveBeenCalled();
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.htmlAcquire).not.toHaveBeenCalled();
  }
);

it('keeps the physical provider across a seek and explicitly marks the next source discontinuity', async () => {
  const f = sourceSession();
  const prepared = await f.prepare();
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.acquire.mock.calls.at(-1)?.[2]).toEqual({ discontinuity: false });
  f.video.dispatchEvent(new Event('seeking'));
  f.video.dispatchEvent(new Event('seeked'));
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.acquire.mock.calls.at(-1)?.[2]).toEqual({ discontinuity: true });
  expect(io.provider).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'preserves strict source acquisition at a fractional EOF (material overshoot: %s)',
  async (materialOvershoot) => {
    const actual = await vi.importActual<typeof import('../../workflows/video/preview-source')>(
      '../../workflows/video/preview-source'
    );
    const sourceEnd = 16.981333333333332;
    const nativeEnd = 16.981333;
    const opened = vi.fn();
    const f = sourceSession(() =>
      actual.createPreviewSourceProvider({
        open: async () => {
          opened();
          return {
            end: sourceEnd,
            timeResolution: 90000,
            async *samples(start) {
              const timestamps = [0, 16.966666666666665];
              const first = Math.max(
                0,
                timestamps.findLastIndex((value) => value <= start)
              );
              for (const timestamp of timestamps.slice(first))
                yield new VideoSample(new Uint8Array(16), {
                  format: 'RGBA',
                  codedWidth: 2,
                  codedHeight: 2,
                  timestamp,
                  duration: sourceEnd - timestamp,
                });
            },
            dispose: vi.fn(),
          };
        },
      })
    );
    Object.defineProperty(f.video, 'duration', { configurable: true, value: nativeEnd });
    f.video.currentTime = nativeEnd;
    f.input.playing = false;
    f.input.pausedSourceTime = f.description.sourceTime =
      sourceEnd + (materialOvershoot ? 0.001 : 0);
    f.input.pausedResultTime = 15.405671868409954;
    io.decoded.mockImplementation((args) => ({
      value: {
        ...f.captured.value,
        sourceTime: args.binding.target,
        resultTime: args.time,
        source: { ...f.captured.value.source, timestamp: args.binding.timestamp },
      },
      release: args.releaseSource,
    }));
    if (materialOvershoot) {
      await expect(f.prepare()).rejects.toThrow('Preview source frame is unavailable.');
      expect(opened).not.toHaveBeenCalled();
      expect(io.decoded).not.toHaveBeenCalled();
      return;
    }
    const prepared = await f.prepare();
    const terminal = await f.hooks.capture(prepared.value, f.input.pausedResultTime, f.signal);
    expect(io.decoded.mock.lastCall?.[0].binding).toMatchObject({
      target: nativeEnd,
      timestamp: 16.966666666666665,
      nextTimestamp: sourceEnd,
      heldAtEnd: true,
    });
    expect(terminal.value).toMatchObject({ resultTime: f.input.pausedResultTime });
    expect(f.description.sourceTime).toBe(sourceEnd);
    expect(f.video.currentTime).toBe(nativeEnd);
    terminal.release();
  }
);

it('releases a late initial probe after the presentation session is disposed', async () => {
  const f = sourceSession();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(gate.promise);
  const pending = f.prepare();
  f.session.dispose();
  gate.resolve(f.lease);
  await expect(pending).rejects.toBeInstanceOf(Error);
  expect(f.lease.release).toHaveBeenCalledOnce();
  expect(io.decoded).not.toHaveBeenCalled();
  expect(io.legacy).not.toHaveBeenCalled();
});

it.each(['cold', 'warm', 'retry'] as const)(
  'presents actual terminal PTS and resumes playback with the actual provider (%s)',
  async (mode) => {
    const actual = await vi.importActual<typeof import('../../workflows/video/preview-source')>(
      '../../workflows/video/preview-source'
    );
    const opened = vi.fn();
    const starts: number[] = [];
    const factory = () =>
      actual.createPreviewSourceProvider({
        open: async () => {
          opened();
          return {
            end: 8,
            async *samples(start) {
              starts.push(start);
              const timestamps = [0, 1, 2, 7.9];
              const first = Math.max(
                0,
                timestamps.findLastIndex((time) => time <= start)
              );
              for (const timestamp of timestamps.slice(first))
                yield new VideoSample(new Uint8Array(16), {
                  format: 'RGBA',
                  codedWidth: 2,
                  codedHeight: 2,
                  timestamp,
                  duration: 0.001,
                });
            },
            dispose: vi.fn(),
          };
        },
      });
    const f = sourceSession(factory);
    Object.defineProperty(f.video, 'duration', { configurable: true, value: 8 });
    io.decoded.mockImplementation((args) => ({
      value: {
        generation: args.sequence,
        fps: 60,
        sourceTime: args.binding.target,
        resultTime: args.time,
        source: {
          timestamp: args.binding.timestamp,
          backing: { width: 2, height: 2 },
          draw: args.binding.source.draw,
        },
      },
      release: args.releaseSource,
    }));
    if (mode !== 'cold') {
      const initial = await f.prepare();
      const frame = await f.hooks.capture(initial.value, f.hooks.sampleTime(), f.signal);
      frame.release();
    }
    if (mode === 'retry') f.session.retry();
    f.input.playing = false;
    f.input.pausedSourceTime = f.description.sourceTime = 8;
    f.input.pausedResultTime = 7.75;
    f.video.currentTime = 8;
    const prepared = await f.prepare();
    const terminal = await f.hooks.capture(prepared.value, 7.75, f.signal);
    expect(terminal.value).toMatchObject({
      sourceTime: 8,
      resultTime: 7.75,
      source: { timestamp: 7.9 },
    });
    expect(io.decoded.mock.lastCall?.[0].binding).toMatchObject({
      heldAtEnd: true,
      target: 8,
      timestamp: 7.9,
      nextTimestamp: 8,
    });
    terminal.release();
    expect(starts.at(-1)).toBeLessThan(8);
    expect(starts.at(-1)).toBeGreaterThan(7.9);
    f.input.playing = true;
    f.video.currentTime = 1.25;
    f.video.dispatchEvent(new Event('seeking'));
    f.video.dispatchEvent(new Event('seeked'));
    const replay = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    expect(replay.value).toMatchObject({
      sourceTime: 1.25,
      resultTime: 1,
      source: { timestamp: 1 },
    });
    expect(Reflect.get(io.decoded.mock.lastCall?.[0].binding ?? {}, 'heldAtEnd')).toBeUndefined();
    replay.release();
    expect(opened).toHaveBeenCalledTimes(mode === 'retry' ? 2 : 1);
    expect(io.legacy).not.toHaveBeenCalled();
  }
);

it.each(['gpu', 'legacy'] as const)(
  'keeps canonical %s source selection without WebGPU and freezes both clocks',
  async (renderer) => {
    const f = sourceSession();
    f.input.preferences = { ...f.input.preferences, renderer };
    f.description.renderer = renderer;
    vi.stubGlobal('navigator', { userAgent: 'test' });
    const prepared = await f.prepare();
    expect(f.acquire).toHaveBeenCalledOnce();
    const sampledResultTime = f.hooks.sampleTime();
    f.video.currentTime = 99;
    await f.hooks.capture(prepared.value, sampledResultTime, f.signal);
    expect(f.acquire.mock.lastCall?.[0]).toEqual([
      expect.objectContaining({ url: f.input.sourceIdentity, time: 1.25 }),
    ]);
    expect(io.decoded.mock.lastCall?.[0]).toMatchObject({ binding: f.binding, time: 1 });
    expect(io.legacy).not.toHaveBeenCalled();
  }
);

it('keeps primary decoding strict and independent of pending camera acquisition', async () => {
  const settings = createQuickEditWebcam(
    'camera',
    { width: 2, height: 2 },
    { width: 200, height: 100 }
  );
  const camera = {
    allocationBytes: 16,
    representedMediaTime: 0.4,
    generation: 1,
    source: { width: 2, height: 2 },
    placement: settings.placement,
    drawable: { draw: vi.fn() },
    release: vi.fn(),
  };
  const captureFrame = vi
    .fn<ReturnType<typeof cameraSources.createReviewWebcamPreviewSource>['captureFrame']>()
    .mockResolvedValue({ status: 'unavailable' });
  const cameraFactory = vi.spyOn(cameraSources, 'createReviewWebcamPreviewSource').mockReturnValue({
    canOverlapCapture: false,
    prepareHiddenFrame: vi.fn(),
    prepareIncomingFrame: vi.fn(),
    canStageIncomingFrame: vi.fn(() => false),
    cancelWarmFrame: vi.fn(),
    captureFrame,
    captureAccepted: vi.fn(),
    subscribeAdmission: () => () => {},
    dispose: vi.fn(),
  });
  const f = sourceSession(undefined, {
    settings,
    disabled: false,
    editor: {
      selection: { kind: 'webcam' },
      placement: settings.placement,
      crop: { zoom: 1, panX: 0, panY: 0 },
      resourceAttempt: 0,
      place: vi.fn(),
      retry: vi.fn(),
      selectVisible: vi.fn(),
      time: 1.25,
      sourceTime: 1.25,
    },
  });
  cameraFactory.mock.lastCall![3].loaded(10);
  f.description.scene = {
    ...f.description.scene,
    webcam: settings,
    captions: { document: { version: 1, fragments: [] }, settings: undefined, segments: [] },
  };
  expect(f.hooks.maximumInFlight?.(f.description)).toBe(1);
  const prepared = await f.prepare();
  const captions = io.prepareRenderer.mock.lastCall?.[0];
  expect(captions?.webcamDuration).toBe(10);
  (await f.prepare()).release();
  expect(io.prepareRenderer.mock.lastCall?.[0]).toBe(captions);

  await expect(f.hooks.capture(prepared.value, 1, f.signal)).rejects.toThrow();
  expect(io.provider).toHaveBeenCalledOnce();
  expect(io.legacy).not.toHaveBeenCalled();
  expect(io.decoded).not.toHaveBeenCalled();
  captureFrame.mockResolvedValue({ status: 'ready', frame: camera });
  f.acquire.mockRejectedValueOnce(new Error('primary decode failed'));
  await expect(f.hooks.capture(prepared.value, 1, f.signal)).rejects.toThrow(
    'primary decode failed'
  );
  expect(camera.release).toHaveBeenCalledOnce();
  expect(io.legacy).not.toHaveBeenCalled();
  expect(io.provider).toHaveBeenCalledOnce();

  const pendingCamera = Promise.withResolvers<{ status: 'ready'; frame: typeof camera }>();
  captureFrame.mockReturnValueOnce(pendingCamera.promise);
  let live: ReturnType<NonNullable<PresentationInput['readPosition']>> = {
    epoch: 1,
    mapRevision: 1,
    resultTime: 1.5,
    media: null,
    source: { kind: 'freeze', mediaTime: 1.25, sourceTime: 1.25, segmentId: 'freeze:camera' },
  };
  f.input.readPosition = () => live;
  f.session.update(f.description, 1, false);
  const held = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: f.hooks.sampleTime(),
  };
  held.time = f.hooks.sampleTime(held);
  const capturing = f.hooks.capture(prepared.value, held.time, f.signal, held);
  live = {
    ...live,
    resultTime: 2,
    source: { kind: 'video', mediaTime: 1.5, sourceTime: 1.5, segmentId: 'video:2' },
  };
  f.hooks.sampleTime();
  pendingCamera.resolve({ status: 'ready', frame: camera });
  (await capturing).release();
  expect(f.acquire.mock.lastCall?.[0][0]?.time).toBe(1.25);
  expect(f.acquire.mock.lastCall?.[2]).toMatchObject({ sampleIdentity: true });

  cameraFactory.mock.lastCall![3].loaded(11);
  (await f.prepare()).release();
  expect(io.prepareRenderer.mock.lastCall?.[0]).not.toBe(captions);
  expect(io.prepareRenderer.mock.lastCall?.[0].webcamDuration).toBe(11);
});

it.each(['ready', 'primary failure', 'camera failure'] as const)(
  'captures both decoded frame inputs together and releases their leases on %s',
  async (outcome) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const settings = createQuickEditWebcam(
      'camera',
      { width: 2, height: 2 },
      { width: 200, height: 100 }
    );
    const warmCamera = {
      allocationBytes: 16,
      representedMediaTime: 1.25,
      generation: 1,
      source: { width: 2, height: 2 },
      placement: settings.placement,
      drawable: { draw: vi.fn() },
      release: vi.fn(),
    };
    const captureFrame = vi
      .fn<ReturnType<typeof cameraSources.createReviewWebcamPreviewSource>['captureFrame']>()
      .mockResolvedValue({ status: 'ready', frame: warmCamera });
    const cameraFactory = vi
      .spyOn(cameraSources, 'createReviewWebcamPreviewSource')
      .mockReturnValue({
        canOverlapCapture: true,
        prepareHiddenFrame: vi.fn(),
        prepareIncomingFrame: vi.fn(),
        canStageIncomingFrame: vi.fn(),
        cancelWarmFrame: vi.fn(),
        captureFrame,
        captureAccepted: vi.fn(),
        subscribeAdmission: () => () => {},
        dispose: vi.fn(),
      });
    const f = sourceSession(undefined, {
      settings,
      disabled: false,
      editor: {
        selection: { kind: 'webcam' },
        placement: settings.placement,
        crop: { zoom: 1, panX: 0, panY: 0 },
        resourceAttempt: 0,
        place: vi.fn(),
        retry: vi.fn(),
        selectVisible: vi.fn(),
        time: 1.25,
        sourceTime: 1.25,
      },
    });
    cameraFactory.mock.lastCall![3].loaded(10);
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    (await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).release();

    const primaryLease = { ...f.lease, release: vi.fn() };
    const cameraLease = { ...warmCamera, release: vi.fn() };
    const primary = Promise.withResolvers<PreviewSourceLease>();
    const camera = Promise.withResolvers<{ status: 'ready'; frame: typeof cameraLease }>();
    f.acquire.mockClear().mockReturnValueOnce(primary.promise);
    captureFrame.mockClear().mockReturnValueOnce(camera.promise);
    io.decoded.mockImplementation((args) => ({ ...f.captured, release: args.releaseSource }));

    const frame = f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
    expect(captureFrame).toHaveBeenCalledOnce();
    expect(f.acquire).toHaveBeenCalledOnce();
    const primarySignal = f.acquire.mock.lastCall![1];
    const cameraSignal = captureFrame.mock.lastCall![2];
    if (outcome === 'ready') {
      primary.resolve(primaryLease);
      camera.resolve({ status: 'ready', frame: cameraLease });
      const completed = await frame;
      expect(completed.value).toMatchObject({
        source: { timestamp: 1.2 },
        camera: { representedMediaTime: 1.25 },
      });
      completed.release();
    } else {
      const failure = new Error(outcome);
      if (outcome === 'primary failure') primary.reject(failure);
      else camera.reject(failure);
      await expect(frame).rejects.toBe(failure);
      expect(primarySignal.aborted && cameraSignal.aborted).toBe(true);
      // The other provider may settle after the failed frame has been retired.
      if (outcome === 'primary failure') camera.resolve({ status: 'ready', frame: cameraLease });
      else primary.resolve(primaryLease);
    }
    if (outcome !== 'primary failure')
      await vi.waitFor(() => expect(primaryLease.release).toHaveBeenCalledOnce());
    if (outcome !== 'camera failure')
      await vi.waitFor(() => expect(cameraLease.release).toHaveBeenCalledOnce());
  }
);

it.each(['ordinary movie', 'later transition', 'already crossed cut'] as const)(
  'stages the incoming camera on the accepted cut clock and cancels it on seek with %s',
  async (mode) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const settings = createQuickEditWebcam(
      'camera',
      { width: 2, height: 2 },
      { width: 200, height: 100 }
    );
    const prepareHiddenFrame = vi.fn();
    let cameraAvailable = false;
    const cameraStarted = vi.fn();
    const prepareIncomingFrame = vi
      .fn<
        ReturnType<typeof cameraSources.createReviewWebcamPreviewSource>['prepareIncomingFrame']
      >()
      .mockImplementation(() => {
        if (!cameraAvailable) return;
        cameraStarted();
        return Promise.resolve();
      });
    const canStageIncomingFrame = vi
      .fn<(webcam: typeof settings, resultTime: number) => boolean>()
      .mockReturnValue(false);
    let canonicalCameraReady = true;
    const cameraFactory = vi
      .spyOn(cameraSources, 'createReviewWebcamPreviewSource')
      .mockReturnValue({
        get canOverlapCapture() {
          return canonicalCameraReady;
        },
        prepareHiddenFrame,
        prepareIncomingFrame,
        canStageIncomingFrame,
        cancelWarmFrame: vi.fn(),
        captureFrame: vi.fn(),
        captureAccepted: vi.fn(),
        subscribeAdmission: () => () => {},
        dispose: vi.fn(),
      });
    const f = sourceSession(undefined, {
      settings,
      disabled: false,
      editor: {
        selection: { kind: 'webcam' },
        placement: settings.placement,
        crop: { zoom: 1, panX: 0, panY: 0 },
        resourceAttempt: 0,
        place: vi.fn(),
        retry: vi.fn(),
        selectVisible: vi.fn(),
        time: 5.25,
        sourceTime: 5.25,
      },
    });
    cameraFactory.mock.lastCall![3].loaded(20);
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 20,
      time: 0,
      edits: [
        { kind: 'cut', id: 'camera-cut', start: 6, end: 8, requestedStart: 6, requestedEnd: 8 },
        ...(mode === 'later transition'
          ? [
              {
                kind: 'cut' as const,
                id: 'later-cut',
                start: 13,
                end: 14,
                requestedStart: 13,
                requestedEnd: 14,
                transition: { type: 'dissolve' as const, before: 0.5, after: 0.5 },
              },
            ]
          : []),
      ],
    };
    f.cut.plans = planReviewCutTransitions(f.input.cut.duration, f.input.cut.edits);
    if (mode === 'later transition') {
      expect(f.cut.plans[0]?.seam).toBe(11);
      f.cut.read = (at) => {
        const blend = reviewCutTransitionAt(at, f.cut.plans);
        if (!blend) return null;
        const sample = (timestamp: number) => ({ timestamp, draw: vi.fn(), close: vi.fn() });
        return {
          blend,
          failed: false,
          allocationBytes: [16, 16],
          frames: { left: sample(12.9), right: sample(14) },
          lease: { active: true, retain: () => () => {} },
        };
      };
    }
    let time = 5.25;
    f.input.readPosition = () => {
      const sourceTime = time < 6 ? time : time + 2;
      return {
        epoch: 1,
        mapRevision: 1,
        resultTime: time,
        media: null,
        source: {
          kind: 'video',
          mediaTime: sourceTime,
          sourceTime,
          segmentId: time < 6 ? 'video:0' : 'video:2',
        },
      };
    };
    f.description.scene = { ...f.description.scene, webcam: settings };
    f.description.fps = 30;
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      bufferedPlayback: true,
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const incoming = Promise.withResolvers<PreviewSourceLease>();
    const incomingLease = { ...f.lease, release: vi.fn() };
    if (mode === 'already crossed cut') {
      f.acquire.mockImplementation(([demand]) =>
        demand?.time === 8 ? incoming.promise : Promise.resolve(f.lease)
      );
    }
    expect(f.hooks.sampleTime()).toBe(5.25);
    expect(prepareHiddenFrame).toHaveBeenLastCalledWith(
      settings,
      5.25,
      expect.any(Function),
      1 + 4 / 30,
      expect.any(Function)
    );
    f.hooks.sampleTime();
    await vi.waitFor(() => expect(prepareIncomingFrame).toHaveBeenCalled());
    expect(cameraStarted).not.toHaveBeenCalled();
    cameraAvailable = true;
    if (mode === 'already crossed cut') {
      time = 6.01;
      vi.useFakeTimers();
      try {
        incoming.resolve(incomingLease);
        await vi.waitFor(() => expect(incomingLease.release).toHaveBeenCalledOnce());
        await vi.runOnlyPendingTimersAsync();
        expect(cameraStarted).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        prepared.release();
      }
      return;
    }
    f.hooks.sampleTime();
    await vi.waitFor(() => expect(cameraStarted).toHaveBeenCalledOnce());
    const [camera, sourceTime, resultTime, signal, sample] = prepareIncomingFrame.mock.lastCall!;
    expect(camera).toBe(settings);
    expect([sourceTime, resultTime]).toEqual([8, 6]);
    expect(signal.aborted).toBe(false);
    expect(sample).toMatchObject({ time: 8 });
    expect(io.offerSceneProgram).toHaveBeenCalledWith(
      f.description,
      expect.objectContaining({ kind: 'raster-pipeline', variant: 'masked-video', firstUse: 6 }),
      expect.any(AbortSignal)
    );

    const request = () => ({
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time,
    });
    const initial = request();
    f.hooks.sampleTime(initial);
    const output = await f.hooks.render(prepared.value, f.captured.value, initial, f.signal);
    f.hooks.publish(output.value, initial);
    output.release();
    expect(f.hooks.maximumQueuedFrames?.()).toBeUndefined();
    expect(f.hooks.canBufferPlayback?.()).toBe(true);
    expect(f.hooks.fillPlaybackDeadlines?.()).toBe(4);
    time = 5.901;
    expect(f.hooks.canBufferPlayback?.()).toBe(true);
    expect(f.hooks.fillPlaybackDeadlines?.()).toBe(4);
    canStageIncomingFrame.mockReturnValue(true);
    expect(f.hooks.fillPlaybackDeadlines?.()).toBe(3);
    expect(f.hooks.canBufferPlayback?.()).toBe(true);
    expect(canStageIncomingFrame).toHaveBeenLastCalledWith(settings, 6);
    const phases = [request(), request(), request()];
    for (const phase of phases) phase.time = f.hooks.sampleTime(phase);
    expect(phases.map((phase) => phase.time)).toEqual([6 - 2 / 30, 6 - 1 / 30, 6]);
    expect(f.hooks.publicationReady?.(phases[1]!, phases[1]!.time)).toBe(true);
    expect(f.hooks.publicationReady?.(phases[2]!, time)).toBe(false);
    expect(f.hooks.publicationReady?.(phases[2]!, 6)).toBe(true);

    if (mode === 'later transition') {
      time = 10.7;
      expect(f.cut.read(time)?.lease?.active).toBe(true);
      expect(f.hooks.canBufferPlayback?.()).toBe(true);
      canonicalCameraReady = false;
      expect(f.hooks.canBufferPlayback?.()).toBeUndefined();
      canonicalCameraReady = true;
      f.hooks.sampleTime();
      await vi.waitFor(() =>
        expect(prepareIncomingFrame).toHaveBeenLastCalledWith(
          settings,
          14,
          11,
          expect.any(AbortSignal),
          expect.objectContaining({ time: 14 })
        )
      );
      expect(signal.aborted).toBe(true);
    }

    const activeStage = prepareIncomingFrame.mock.lastCall![3];
    const scheduler = io.scheduler.mock.results[0]!.value;
    f.input.seekRevision = 1;
    f.session.update(f.description, 2, false);
    expect(activeStage.aborted).toBe(true);
    expect(scheduler.update).toHaveBeenLastCalledWith(expect.objectContaining({ generation: '2' }));
    if (mode === 'later transition') expect(f.hooks.sampleTime(request())).toBeLessThan(11);
    else expect(f.hooks.canBufferPlayback?.()).not.toBe(true);
    prepared.release();
  }
);

it('buffers exact result phases once the independent camera is ready', async () => {
  const settings = createQuickEditWebcam(
    'camera',
    { width: 2, height: 2 },
    { width: 200, height: 100 }
  );
  const release = vi.fn();
  const captureFrame = vi.fn().mockResolvedValue({
    status: 'ready',
    frame: {
      allocationBytes: 16,
      representedMediaTime: 0.4,
      generation: 1,
      source: { width: 2, height: 2 },
      placement: settings.placement,
      drawable: { draw: vi.fn() },
      release,
    },
  });
  let ready = false;
  const camera = vi.spyOn(cameraSources, 'createReviewWebcamPreviewSource').mockReturnValue({
    get canOverlapCapture() {
      return ready;
    },
    prepareHiddenFrame: vi.fn(),
    prepareIncomingFrame: vi.fn(),
    canStageIncomingFrame: vi.fn(() => false),
    cancelWarmFrame: vi.fn(),
    captureFrame,
    captureAccepted: vi.fn(),
    subscribeAdmission: () => () => {},
    dispose: vi.fn(),
  });
  const f = sourceSession(undefined, {
    settings,
    disabled: false,
    editor: {
      selection: { kind: 'webcam' },
      placement: settings.placement,
      crop: { zoom: 1, panX: 0, panY: 0 },
      resourceAttempt: 0,
      place: vi.fn(),
      retry: vi.fn(),
      selectVisible: vi.fn(),
      time: 1,
      sourceTime: 1,
    },
  });
  camera.mock.lastCall![3].loaded(10);
  f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time: 0 };
  let time = 1.001;
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: time,
    media: null,
    source: { kind: 'video', mediaTime: time, sourceTime: time, segmentId: 'video:0' },
  });
  f.description.scene = { ...f.description.scene, webcam: settings };
  f.description.fps = 30;
  io.renderPresentation.mockResolvedValue({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    bufferedPlayback: true,
    release: vi.fn(),
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const request = () => ({
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time,
  });
  const initial = request();
  f.hooks.sampleTime(initial);
  const output = await f.hooks.render(prepared.value, f.captured.value, initial, f.signal);
  f.hooks.publish(output.value, initial);
  output.release();
  expect(f.hooks.canBufferPlayback?.()).toBeUndefined();

  ready = true;
  expect(f.hooks.canBufferPlayback?.()).toBe(true);
  expect(f.hooks.fillPlaybackDeadlines?.()).toBe(4);
  const next = request();
  next.time = f.hooks.sampleTime(next);
  expect(next.time).toBeCloseTo(1 + 1 / 30, 8);
  const captured = await f.hooks.capture(prepared.value, next.time, f.signal, next);
  expect(captureFrame.mock.lastCall?.[0]).toMatchObject({ resultTime: next.time });
  expect(captureFrame.mock.lastCall?.[0].sourceTime).toBeCloseTo(next.time, 3);
  expect(f.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(next.time, 3);
  expect(f.hooks.publicationReady?.(next)).toBe(false);
  time = next.time;
  expect(f.hooks.publicationReady?.(next)).toBe(true);
  captured.release();
  expect(release).toHaveBeenCalledOnce();
  ready = false;
  expect(f.hooks.canBufferPlayback?.()).toBeUndefined();
  prepared.release();
});

it.each(['gpu', 'legacy'] as const)(
  'prepares verified HTML binding after upfront configuration decline for %s',
  async (renderer) => {
    const f = sourceSession();
    f.acquire.mockResolvedValueOnce(null);
    f.input.preferences = { ...f.input.preferences, renderer };
    f.description.renderer = renderer;
    const prepared = await f.prepare();
    expect(f.htmlAcquire).toHaveBeenCalledOnce();
    expect(f.htmlLease.release).toHaveBeenCalledOnce();
    vi.mocked(f.htmlLease.release).mockClear();
    const sampled = f.hooks.sampleTime();
    f.video.currentTime = 99;
    await f.hooks.capture(prepared.value, sampled, f.signal);
    expect(f.htmlAcquire.mock.lastCall?.[0]).toEqual([
      expect.objectContaining({
        id: 'source',
        url: f.input.sourceIdentity,
        time: 1.25,
        rangeStart: 0,
      }),
    ]);
    expect(io.decoded.mock.lastCall?.[0]).toMatchObject({ binding: f.htmlBinding, time: 1 });
    expect(io.decoded.mock.lastCall?.[0].binding).not.toHaveProperty('nextTimestamp');
    expect(io.legacy).not.toHaveBeenCalled();
    expect(f.acquire).toHaveBeenCalledOnce();
  }
);

it('does not replace a genuine initial canonical failure with HTML compatibility', async () => {
  const f = sourceSession();
  const failure = new Error('canonical decode failed');
  f.acquire.mockRejectedValueOnce(failure);
  await expect(f.prepare()).rejects.toBe(failure);
  expect(f.htmlAcquire).not.toHaveBeenCalled();
  expect(io.htmlProvider).not.toHaveBeenCalled();
  expect(io.legacy).not.toHaveBeenCalled();
});
it.each(['prepare', 'capture'] as const)(
  'keeps a real verified HTML %s failure managed and resets on retry',
  async (phase) => {
    const f = sourceSession();
    f.acquire.mockResolvedValueOnce(null);
    const failure = new Error('verified source failed');
    if (phase === 'prepare') {
      f.htmlAcquire.mockRejectedValueOnce(failure);
      await expect(f.prepare()).rejects.toBe(failure);
    } else {
      const prepared = await f.prepare();
      f.htmlAcquire.mockRejectedValueOnce(failure);
      await expect(f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal)).rejects.toBe(
        failure
      );
    }
    expect(io.legacy).not.toHaveBeenCalled();
    expect(io.decoded).not.toHaveBeenCalled();
    f.session.retry();
    expect(f.htmlProvider.dispose).toHaveBeenCalledOnce();
    await f.prepare();
    expect(f.acquire).toHaveBeenCalledTimes(2);
    expect(io.legacy).not.toHaveBeenCalled();
  }
);
it.each(['abort', 'dispose', 'retry'] as const)(
  'releases a late compatible probe after %s without capturing raw',
  async (kind) => {
    const f = sourceSession();
    f.acquire.mockResolvedValueOnce(null);
    const gate = Promise.withResolvers<typeof f.htmlLease>();
    f.htmlAcquire.mockReturnValueOnce(gate.promise);
    const controller = new AbortController();
    const pending = f.hooks.prepare(
      { scene: f.description, generation: '1', quality: 'selected', time: 1 },
      controller.signal
    );
    await vi.waitFor(() => expect(f.htmlAcquire).toHaveBeenCalledOnce());
    if (kind === 'abort') controller.abort();
    if (kind === 'dispose') f.session.dispose();
    if (kind === 'retry') f.session.retry();
    gate.resolve(f.htmlLease);
    await expect(pending).rejects.toBeInstanceOf(Error);
    expect(f.htmlLease.release).toHaveBeenCalledOnce();
    expect(io.decoded).not.toHaveBeenCalled();
    expect(io.legacy).not.toHaveBeenCalled();
  }
);
it.each(['abort', 'dispose', 'retry'] as const)(
  'releases a late compatible frame after %s before a renderer borrows it',
  async (kind) => {
    const f = sourceSession();
    f.acquire.mockResolvedValueOnce(null);
    const prepared = await f.prepare();
    f.htmlLease.release.mockClear();
    const gate = Promise.withResolvers<typeof f.htmlLease>();
    f.htmlAcquire.mockReturnValueOnce(gate.promise);
    const controller = new AbortController();
    const pending = f.hooks.capture(prepared.value, f.hooks.sampleTime(), controller.signal);
    if (kind === 'abort') controller.abort();
    if (kind === 'dispose') f.session.dispose();
    if (kind === 'retry') f.session.retry();
    gate.resolve(f.htmlLease);
    await expect(pending).rejects.toBeInstanceOf(Error);
    expect(f.htmlLease.release).toHaveBeenCalledOnce();
    expect(io.decoded).not.toHaveBeenCalled();
    expect(io.legacy).not.toHaveBeenCalled();
  }
);
it('retains the compatible lease through frame release and resets it for Standard', async () => {
  const f = sourceSession();
  f.acquire.mockResolvedValue(null);
  const prepared = await f.prepare();
  f.htmlLease.release.mockClear();
  io.decoded.mockImplementationOnce((args) => ({
    value: {
      generation: 1,
      fps: 60,
      sourceTime: args.binding.target,
      resultTime: args.time,
      source: {
        timestamp: args.binding.timestamp,
        backing: { width: 2, height: 2 },
        draw: vi.fn(),
      },
    },
    release: args.releaseSource,
  }));
  const borrowed = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.htmlLease.release).not.toHaveBeenCalled();
  f.session.retry();
  expect(f.htmlProvider.dispose).toHaveBeenCalledOnce();
  expect(f.htmlLease.release).not.toHaveBeenCalled();
  borrowed.release();
  expect(f.htmlLease.release).toHaveBeenCalledOnce();
  f.input.preferences = { ...f.input.preferences, renderer: 'legacy' };
  f.description.renderer = 'legacy';
  const legacy = await f.prepare();
  await f.hooks.capture(legacy.value, f.hooks.sampleTime(), f.signal);
  expect(io.htmlProvider).toHaveBeenCalledTimes(2);
  expect(io.legacy).not.toHaveBeenCalled();
});

it('keeps the admitted description and sequence while a compatible drag replaces the pending scene', async () => {
  const f = sourceSession();
  f.input.playing = false;
  const key = reviewPreviewSceneKey(f.description.scene, 'gesture-context');
  const first = { ...f.description, interactionKey: key };
  const second = { ...first, scene: { ...first.scene, comments: [] } };
  f.session.update(first, 1, true);
  const preparing = f.hooks.prepare(
    { scene: first, generation: '1', quality: 'selected', time: 1 },
    f.signal
  );
  f.session.update(second, 2, true);
  const prepared = await preparing;
  const captured = await f.hooks.capture(prepared.value, 1, f.signal);
  expect(io.decoded.mock.calls.at(-1)![0]).toMatchObject({ description: first, sequence: 1 });
  expect(io.decoded.mock.calls.at(-1)![0].description).toBe(first);
  captured.release();
  prepared.release();
});

it.each([false, true])(
  'carries the transition program and first-use deadline without requesting endpoint assets, annotations %s',
  async (annotated) => {
    const f = sourceSession();
    f.input.scene = {
      ...f.input.scene,
      zoomRegions: annotated
        ? [createQuickEditZoomRegion({ id: 'zoom', at: 5.2, duration: 1, endMax: 20 })]
        : [],
      ...(annotated
        ? {
            annotationEffects: {
              lane: { enabled: true, instances: [] },
              snapshots: [],
              segments: [],
            },
          }
        : {}),
    };
    f.description.scene = f.input.scene;
    const glPlan = {
      id: 'gl-cut',
      type: 'gl' as const,
      easing: 'LINEAR' as const,
      selection: createGlTransitionSelection('DefocusBlur')!,
      seam: 6,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 6 },
      right: { start: 10, end: 20 },
    };
    const nextGlPlan = { ...glPlan, id: 'later-gl', seam: 6.4 };
    f.cut.plans = [glPlan, nextGlPlan];
    const readCut = vi.fn(() => null);
    f.cut.read = readCut;
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 20,
      edits: [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
      time: 5,
    };
    f.input.readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: 5,
      source: { kind: 'video', sourceTime: 5, mediaTime: 5, segmentId: 'video:0' },
      media: null,
    });
    io.renderPresentation.mockImplementation(async () => ({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    }));
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    f.hooks.sampleTime();
    readCut.mockClear();
    const unready = await f.hooks.render(
      prepared.value,
      { ...f.captured.value, fps: 30, resultTime: 5, sourceTime: 5 },
      { scene: f.description, generation: '1', quality: 'selected', time: 5 },
      f.signal
    );
    unready.release();
    const first = io.renderPresentation.mock.calls[0]![1];
    expect(first.boundary).toBeUndefined();
    expect(first.transitionPrograms).toEqual([
      { key: glPlan, selection: glPlan.selection, firstUse: 5.5 },
      { key: nextGlPlan, selection: nextGlPlan.selection, firstUse: 5.9 },
    ]);

    const admitted = await f.hooks.render(
      prepared.value,
      { ...f.captured.value, fps: 30, resultTime: 5.02, sourceTime: 5.02 },
      { scene: f.description, generation: '1', quality: 'selected', time: 5.02 },
      f.signal
    );
    admitted.release();
    expect(io.renderPresentation.mock.calls[1]![1].boundary).toBeUndefined();
    expect(io.renderPresentation.mock.calls[1]![1].transitionPrograms[0].key).toBe(glPlan);
    expect(io.renderPresentation.mock.calls[1]![1].preparationSignal).toBe(first.preparationSignal);
    expect(readCut).not.toHaveBeenCalled();

    f.cut.plans = [
      {
        id: 'dissolve-cut',
        type: 'dissolve',
        seam: 6,
        before: 0.5,
        after: 0.5,
        left: { start: 0, end: 6 },
        right: { start: 10, end: 20 },
      },
    ];
    f.hooks.sampleTime();
    const nonGl = await f.hooks.render(
      prepared.value,
      { ...f.captured.value, fps: 30, resultTime: 5, sourceTime: 5 },
      { scene: f.description, generation: '1', quality: 'selected', time: 5 },
      f.signal
    );
    nonGl.release();
    if (annotated) expect(io.renderPresentation.mock.calls[2]![1].boundary).toBeUndefined();
    else
      expect(io.renderPresentation.mock.calls[2]![1].boundary).toMatchObject({
        resultTime: 5.5 + 1 / 60,
      });
    expect(first.preparationSignal.aborted).toBe(true);
    expect(io.renderPresentation.mock.calls[2]![1].transitionPrograms).toBeUndefined();
    prepared.release();
  }
);

it('keeps already borrowed transition endpoints when the provider retires before GPU completion', async () => {
  const f = sourceSession();
  const plan = {
    id: 'dissolve-cut',
    type: 'dissolve' as const,
    seam: 6,
    before: 0.5,
    after: 0.5,
    left: { start: 0, end: 6 },
    right: { start: 10, end: 20 },
  };
  const releaseEndpoints = vi.fn();
  const releaseCapture = vi.fn();
  const lease = {
    active: true,
    retain: vi.fn(() => (lease.active ? releaseEndpoints : undefined)),
  };
  const endpoint = { timestamp: 5.97, draw: vi.fn(), close: vi.fn() };
  const frames = { left: endpoint, right: { ...endpoint, timestamp: 10 } };
  f.cut.plans = [plan];
  f.cut.read = vi.fn((time) => {
    const blend = reviewCutTransitionAt(time, [plan]);
    return blend ? { blend, frames, failed: false, lease, allocationBytes: null } : null;
  });
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    edits: [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
    time: 5,
  };
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: 5,
    source: { kind: 'video', sourceTime: 5, mediaTime: 5, segmentId: 'video:0' },
    media: null,
  });
  const started = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  let releaseDetached: (() => void) | undefined;
  io.renderPresentation.mockImplementationOnce(async (_prepared, frame: RenderFrame) => {
    started.resolve();
    await ready.promise;
    releaseDetached = frame.boundary?.retainInputs?.();
    return {
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    };
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  f.hooks.sampleTime();
  const result = f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: 5, sourceTime: 5 },
    { scene: f.description, generation: '1', quality: 'selected', time: 5 },
    f.signal,
    () => releaseCapture
  );
  try {
    await started.promise;
    expect(lease.retain).toHaveBeenCalledOnce();
    lease.active = false;
    ready.resolve();
    (await result).release();
    expect(releaseDetached).toBeTypeOf('function');
    expect(releaseEndpoints).not.toHaveBeenCalled();
    expect(releaseCapture).not.toHaveBeenCalled();
    releaseDetached!();
    releaseDetached = undefined;
    expect(releaseEndpoints).toHaveBeenCalledOnce();
    expect(releaseCapture).toHaveBeenCalledOnce();
  } finally {
    ready.resolve();
    releaseDetached?.();
    prepared.release();
  }
});

it.each(['available', 'missing', 'expired', 'seek', 'sampled'] as const)(
  'admits both declared fixed sides by their own deadline, first side %s',
  async (firstSide) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    const sampled = firstSide === 'sampled';
    const firstAvailable = firstSide === 'available' || sampled;
    const readyCount = vi.mocked(io.scheduler.mock.results[0]!.value.readyFrameCount);
    readyCount.mockReturnValue(0);
    f.input.cut = { file: new File([], 'clip.webm'), duration: 20, edits: [], time: 5 };
    f.input.readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: 5,
      source: { kind: 'video', sourceTime: 5, mediaTime: 5, segmentId: 'video:0' },
      media: null,
    });
    f.input.scene = f.description.scene = {
      ...f.input.scene,
      annotationEffects: {
        lane: {
          enabled: true,
          ...(sampled
            ? {
                textClips: [
                  {
                    ...createReviewAnnotationTextClip('overlay', 'Title', 5.4, 6.3, 1),
                    attachment: 'viewport' as const,
                  },
                ],
              }
            : {}),
          instances: [
            {
              id: 'moving-title',
              snapshotId: 'title',
              enabled: true,
              start: 5,
              end: 7,
              attachment: 'content',
              order: 0,
              controls: {},
              transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
            },
          ],
        },
        snapshots: [],
        segments: [],
      },
    };
    const plan = {
      id: 'dissolve-cut',
      ...(sampled
        ? {
            type: 'gl' as const,
            selection: createGlTransitionSelection('BowTie')!,
            easing: 'LINEAR' as const,
          }
        : { type: 'dissolve' as const }),
      seam: 6,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 6 },
      right: { start: 10, end: 20 },
    };
    const release = vi.fn();
    const lease = { active: true, retain: vi.fn(() => release) };
    const endpoint = { timestamp: 5.97, draw: vi.fn(), close: vi.fn() };
    const frames = { left: endpoint, right: { ...endpoint, timestamp: 10 } };
    f.cut.plans = [plan];
    f.cut.read = vi.fn((time) => {
      const blend = reviewCutTransitionAt(time, [plan]);
      if (blend?.beforeSeam && firstSide === 'missing') return null;
      return blend ? { blend, frames, failed: false, lease, allocationBytes: null } : null;
    });
    io.renderPresentation.mockImplementation(async () => ({
      canvas: f.input.host.current,
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      release: vi.fn(),
    }));
    const first = Promise.withResolvers<boolean>();
    const second = Promise.withResolvers<boolean>();
    io.prepareFixedCutSide.mockImplementation((_prepared, transition) =>
      transition.blend.beforeSeam ? first.promise : second.promise
    );
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    async function render(time: number, scene: typeof prepared.value) {
      const output = await f.hooks.render(
        scene,
        {
          ...f.captured.value,
          fps: 30,
          resultTime: time,
          sourceTime: time,
        },
        { scene: f.description, generation: '1', quality: 'selected', time },
        f.signal
      );
      output.release();
    }
    try {
      vi.useFakeTimers();
      await render(5, prepared.value);
      prepared.release();
      const next = await f.prepare();
      try {
        await render(5.02, next.value);
      } finally {
        next.release();
      }
      expect(io.prepareFixedCutSide).not.toHaveBeenCalled();
      await vi.runOnlyPendingTimersAsync();
      expect(io.prepareFixedCutSide).not.toHaveBeenCalled();
      readyCount.mockReturnValue(12);
      const ready = await f.prepare();
      try {
        await render(5.04, ready.value);
      } finally {
        ready.release();
      }
      if (firstSide === 'expired') {
        f.input.readPosition = () => ({
          epoch: 1,
          mapRevision: 1,
          resultTime: 5.6,
          source: null,
          media: null,
        });
      }
      if (firstSide === 'seek') f.input.seekRevision = 2;
      await vi.runOnlyPendingTimersAsync();
      if (firstSide === 'seek') {
        expect(io.prepareFixedCutSide).not.toHaveBeenCalled();
        return;
      }
      if (firstAvailable) {
        expect(
          io.prepareFixedCutSide.mock.calls.map(([, transition]) => transition.blend.beforeSeam)
        ).toEqual([true]);
        first.resolve(false);
        await vi.runOnlyPendingTimersAsync();
        await vi.runOnlyPendingTimersAsync();
      }
      expect(
        io.prepareFixedCutSide.mock.calls.map(([, transition]) => transition.blend.beforeSeam)
      ).toEqual(firstAvailable ? [true, false] : [false]);
      if (sampled) {
        expect(io.prepareFixedCutSide.mock.calls.map((call) => call[4]?.resultTime)).toEqual([
          5.5 + 0.5 / 30,
          6,
        ]);
      }
      for (const [revision] of io.prepareFixedCutSide.mock.calls)
        expect(revision).toBe(f.description);
      expect(f.cut.read).toHaveBeenLastCalledWith(6, false);
      expect(release).toHaveBeenCalledTimes(firstAvailable ? 1 : 0);

      f.input.playing = false;
      f.session.update(f.description, 1, false);
      for (const call of io.prepareFixedCutSide.mock.calls) expect(call[3].aborted).toBe(true);
      expect(io.clearFixedCutSides).toHaveBeenCalledOnce();
      expect(release).toHaveBeenCalledTimes(firstAvailable ? 1 : 0);
      first.resolve(false);
      second.resolve(false);
      await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(firstAvailable ? 2 : 1));
    } finally {
      vi.useRealTimers();
      first.resolve(false);
      second.resolve(false);
      prepared.release();
    }
  }
);

it.each([
  'retained window',
  'spatial scene',
  'freeze',
  'approaching freeze',
  'leaving freeze before cut',
  'GL cut',
  'hard cut',
  'dissolve',
  'fade-black',
  'speed change',
] as const)(
  'stages %s frames on the result clock and waits for each presentation time',
  async (mode) => {
    const f = sourceSession();
    const hold = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 0.5,
      end: 0.5,
      requestedStart: 0.5,
      requestedEnd: 0.5,
      duration: 2,
      frameTime: 0.48,
      frameDuration: 1 / 30,
    };
    if (mode === 'approaching freeze') {
      Object.assign(hold, {
        start: 1.03,
        end: 1.03,
        requestedStart: 1.03,
        requestedEnd: 1.03,
        frameTime: 1.03,
        frameDuration: 1 / 60,
      });
    }
    f.input.cut = {
      file: new File([], 'clip.webm'),
      duration: 10,
      edits: mode === 'freeze' || mode === 'approaching freeze' ? [hold] : [],
      time: 0,
    };
    if (mode === 'leaving freeze before cut') {
      hold.duration = 0.53;
      f.input.cut.edits = [
        hold,
        { id: 'later', kind: 'cut', start: 1.1, end: 3, requestedStart: 1.1, requestedEnd: 3 },
      ];
    }
    if (mode === 'speed change') {
      f.input.cut.edits = [
        {
          id: 'rate',
          kind: 'speed',
          start: 1.05,
          end: 4.05,
          requestedStart: 1.05,
          requestedEnd: 4.05,
          rate: 2,
          audio: 'speed',
        },
      ];
    }
    const withTransition = mode === 'GL cut' || mode === 'dissolve' || mode === 'fade-black';
    if (withTransition || mode === 'hard cut') {
      f.input.cut.edits = [
        { id: 'join', kind: 'cut', start: 1.5, end: 3, requestedStart: 1.5, requestedEnd: 3 },
      ];
      if (mode === 'GL cut')
        f.cut.plans = [
          {
            id: 'join',
            type: 'gl',
            easing: 'LINEAR',
            selection: createGlTransitionSelection('Accordion')!,
            seam: 1.5,
            before: 0.3,
            after: 0.3,
            left: { start: 0, end: 1.5 },
            right: { start: 3, end: 10 },
          },
        ];
      else if (mode === 'dissolve' || mode === 'fade-black')
        f.cut.plans = [
          {
            id: 'join',
            type: mode,
            seam: 1.5,
            before: 0.3,
            after: 0.3,
            left: { start: 0, end: 1.5 },
            right: { start: 3, end: 10 },
          },
        ];
    }
    let time = 1.001;
    f.input.readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: time,
      media: null,
      source:
        mode === 'freeze' || mode === 'leaving freeze before cut'
          ? {
              kind: 'freeze',
              mediaTime: hold.frameTime,
              sourceTime: hold.start,
              segmentId: 'freeze:hold',
            }
          : mode === 'speed change' && time >= 1.05
            ? {
                kind: 'video',
                mediaTime: 1.05 + 2 * (time - 1.05),
                sourceTime: 1.05 + 2 * (time - 1.05),
                segmentId: 'video:1',
              }
            : { kind: 'video', mediaTime: time, sourceTime: time, segmentId: 'video:0' },
    });
    f.description.fps = 30;
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      bufferedPlayback: true,
      ...(mode === 'retained window' ? { preparedWindow: true } : {}),
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const request = () => ({
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time,
    });
    const initial = request();
    expect(f.hooks.sampleTime(initial)).toBe(time);
    expect(f.hooks.fillPlaybackDeadlines?.()).toBeUndefined();
    const output = await f.hooks.render(prepared.value, f.captured.value, initial, f.signal);
    f.hooks.publish(output.value, initial);
    output.release();
    expect(f.hooks.fillPlaybackDeadlines?.()).toBe(
      mode === 'hard cut' || mode === 'leaving freeze before cut' ? 3 : 4
    );
    if (mode === 'leaving freeze before cut') {
      const queued = request();
      queued.time = f.hooks.sampleTime(queued);
      expect(queued.time).toBeCloseTo(1 + 1 / 30, 8);
      expect(f.hooks.publicationReady?.(queued)).toBe(false);
      const frame = await f.hooks.capture(prepared.value, queued.time, f.signal, queued);
      expect(f.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(
        queued.time - hold.duration + 0.0005,
        8
      );
      frame.release();
      prepared.release();
      return;
    }
    if (mode === 'approaching freeze') {
      // The audio output position trails the native hold by 29 ms on a 60 Hz recording.
      const queued = request();
      queued.time = f.hooks.sampleTime(queued);
      expect(queued.time).toBeCloseTo(1 + 1 / 30, 8);
      expect(f.hooks.publicationReady?.(queued)).toBe(false);
      const invalidate = io.scheduler.mock.results[0]!.value.invalidate;
      vi.mocked(invalidate).mockClear();
      Object.defineProperty(f.video, 'paused', { configurable: true, value: true });
      f.video.currentTime = hold.frameTime;
      f.video.dispatchEvent(new Event('seeking'));
      expect(invalidate).not.toHaveBeenCalled();
      expect(f.hooks.publicationReady?.(queued)).toBe(false);
      f.video.currentTime -= hold.frameDuration;
      f.video.dispatchEvent(new Event('seeking'));
      expect(invalidate).toHaveBeenCalledOnce();
      prepared.release();
      return;
    }
    if (withTransition || mode === 'hard cut') {
      expect(f.hooks.bufferedDisplayClock?.()).toMatchObject({ time, fps: 30 });
      expect(f.hooks.canBufferPlayback?.()).toBe(true);
      const initialTime = time;
      const period = 1000 / 60;
      for (const origin of [0.544, 2.344]) {
        const project = createReviewDisplayCadence();
        for (let tick = 0; tick < 8; tick++) {
          const refresh = tick * period;
          // The first observation across the preparation window boundary is 8 ms behind.
          time = origin + refresh / 1000 - (tick === 4 ? 0.008 : 0);
          const clock = f.hooks.bufferedDisplayClock?.();
          expect(clock).toBeDefined();
          const interval = project(clock!, refresh, refresh);
          if (tick >= 3) {
            expect(interval.expectedTime).toBeCloseTo(
              origin + (refresh + 2.5 * period) / 1000 + 0.0002,
              7
            );
            expect(interval.latestTime).toBeCloseTo(time + (3 * period) / 1000, 7);
          }
        }
      }
      time = initialTime;
    }
    const first = request(),
      second = request(),
      extra = request();
    first.time = f.hooks.sampleTime(first);
    if (mode === 'freeze') {
      const frame = await f.hooks.capture(prepared.value, first.time, f.signal);
      expect(f.acquire.mock.lastCall?.[0][0]?.time).toBe(hold.frameTime);
      frame.release();
    }
    second.time = f.hooks.sampleTime(second);
    if (mode === 'speed change') {
      const clock = f.hooks.bufferedDisplayClock?.();
      expect(second.time).toBeCloseTo(1 + 2 / 30, 8);
      const frame = await f.hooks.capture(prepared.value, second.time, f.signal, second);
      expect(f.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(
        1.05 + (second.time - 1.05) * 2 + 0.0005,
        8
      );
      frame.release();
      expect(f.hooks.publicationReady?.(second)).toBe(false);
      time = 1.04;
      expect(f.hooks.publicationReady?.(first, first.time)).toBe(true);
      expect(f.hooks.publicationReady?.(first, second.time)).toBe(false);
      expect(f.hooks.publicationReady?.(second, first.time)).toBe(false);
      expect(f.hooks.publicationReady?.(second, second.time)).toBe(true);
      const incoming = await f.hooks.render(
        prepared.value,
        {
          ...f.captured.value,
          fps: 30,
          resultTime: second.time,
          sourceTime: 1.05 + (second.time - 1.05) * 2,
        },
        second,
        f.signal
      );
      expect(f.hooks.publish(incoming.value, second, false, first.time)).toBe(false);
      expect(f.hooks.publish(incoming.value, second, false, second.time)).toBeUndefined();
      incoming.release();
      time = second.time;
      expect(f.hooks.bufferedDisplayClock?.()).toMatchObject({
        epoch: clock?.epoch,
        mapRevision: clock?.mapRevision,
      });
      expect(f.hooks.publicationReady?.(second)).toBe(true);
      prepared.release();
      return;
    }
    expect(f.hooks.canBufferPlayback?.()).toBe(true);
    f.hooks.sampleTime(request());
    f.hooks.sampleTime(request());
    if (withTransition) f.hooks.sampleTime(request());
    expect(f.hooks.canBufferPlayback?.()).toBe(false);
    f.hooks.sampleTime(extra);
    expect(first.time).toBeCloseTo(1 + 1 / 30, 8);
    expect(second.time).toBeCloseTo(1 + 2 / 30, 8);
    expect(f.hooks.canCapture?.(extra)).toBe(false);
    expect(f.hooks.publicationReady?.(first)).toBe(false);
    time = first.time;
    expect(f.hooks.publicationReady?.(first)).toBe(true);
    expect(f.hooks.publicationReady?.(second)).toBe(false);
    if (withTransition) {
      time = 1.28;
      f.cut.read = (t) => {
        const blend = reviewCutTransitionAt(t, f.cut.plans);
        return blend
          ? { blend, frames: null, allocationBytes: null, lease: undefined, failed: false }
          : null;
      };
      expect(f.hooks.canBufferPlayback?.()).toBeUndefined();
    }
    if (mode === 'freeze') {
      // A seek outside the decoded hold cancels the queue without changing the transport epoch.
      Object.defineProperty(f.video, 'paused', { configurable: true, value: true });
      f.video.currentTime = hold.frameTime - hold.frameDuration;
      const invalidate = io.scheduler.mock.results[0]!.value.invalidate;
      vi.mocked(invalidate).mockClear();
      f.video.dispatchEvent(new Event('seeking'));
      expect(invalidate).toHaveBeenCalledOnce();
      time = 1.04;
      const resumed = request();
      resumed.time = f.hooks.sampleTime(resumed);
      expect(f.hooks.canCapture?.(resumed)).toBe(true);
      expect(resumed.time).toBeLessThanOrEqual(time + 1 / 30);
      f.video.dispatchEvent(new Event('seeked'));
      expect(invalidate).toHaveBeenCalledTimes(2);
      const ready = request();
      ready.time = f.hooks.sampleTime(ready);
      expect(ready.time).toBe(resumed.time);
      expect(f.hooks.canCapture?.(ready)).toBe(true);
    }
    prepared.release();
  }
);

it.each([
  'timely',
  'context-loss',
  'terminal-error',
  'epoch',
  'map',
  'seek',
  'file',
  'source',
] as const)(
  'offers upcoming endpoint pairs only for the accepted preparation scope (%s)',
  async (status) => {
    vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    const first = {
      id: 'ready',
      type: 'dissolve' as const,
      seam: 1.25,
      before: 0.25,
      after: 0.25,
      left: { start: 0, end: 1.25 },
      right: { start: 1.25, end: 2.1 },
    };
    const next = {
      ...first,
      id: 'next',
      seam: 2.1,
      before: 0.6,
      left: { start: 1.25, end: 2.1 },
      right: { start: 2.1, end: 10 },
    };
    const pending = Promise.withResolvers<void>();
    const retainReadyEndpoints = vi.fn(
      (plan: typeof first, _signal: AbortSignal) => plan === first
    );
    const prepareEndpoints = vi.fn((_plan: typeof first, _signal: AbortSignal) => pending.promise);
    Object.assign(f.cut, { plans: [first, next], retainReadyEndpoints, prepareEndpoints });
    f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time: 0.75 };
    let epoch = 1,
      mapRevision = 1;
    f.input.readPosition = () => ({
      epoch,
      mapRevision,
      resultTime: 0.75,
      source: { kind: 'video', mediaTime: 0.75, sourceTime: 0.75, segmentId: 'video:0' },
      media: null,
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    vi.useFakeTimers();
    try {
      const request = {
        scene: f.description,
        generation: '1',
        quality: 'selected' as const,
        time: 0.75,
      };
      f.hooks.sampleTime(request);
      const interest = retainReadyEndpoints.mock.calls.find(([plan]) => plan === next)?.[1];
      expect(interest).toBeDefined();
      if (status === 'context-loss') io.contextLost.mock.lastCall![0]!();
      if (status === 'terminal-error') f.hooks.onError(new Error('Terminal presentation failure'));
      if (status === 'epoch') epoch++;
      if (status === 'map') mapRevision++;
      if (status === 'seek') f.input.seekRevision = 2;
      if (status === 'file')
        f.input.cut = { ...f.input.cut!, file: new File([], 'replacement.webm') };
      if (status === 'source') f.input.sourceIdentity = 'blob:replacement';
      await vi.runOnlyPendingTimersAsync();
      if (status !== 'timely') {
        expect(prepareEndpoints).not.toHaveBeenCalled();
        if (status === 'context-loss' || status === 'terminal-error')
          expect(interest?.aborted).toBe(true);
        return;
      }
      expect(prepareEndpoints).toHaveBeenCalledExactlyOnceWith(next, expect.any(AbortSignal));
      const signal = prepareEndpoints.mock.calls[0]![1];
      expect(signal.aborted).toBe(false);
      f.input.playing = false;
      f.session.update(f.description, 2, false);
      expect(signal.aborted).toBe(true);
    } finally {
      pending.resolve();
      vi.useRealTimers();
      prepared.release();
    }
  }
);

it.each(['recording', 'recording and camera'] as const)(
  'prepares both sides of a freeze on one display grid with %s',
  async (tracks) => {
    const withCamera = tracks === 'recording and camera';
    const settings = createQuickEditWebcam(
      'camera',
      { width: 2, height: 2 },
      { width: 200, height: 100 }
    );
    const captureFrame = vi.fn().mockResolvedValue({
      status: 'ready',
      frame: {
        allocationBytes: 16,
        representedMediaTime: 0.4,
        generation: 1,
        source: { width: 2, height: 2 },
        placement: settings.placement,
        drawable: { draw: vi.fn() },
        release: vi.fn(),
      },
    });
    const camera =
      withCamera &&
      vi.spyOn(cameraSources, 'createReviewWebcamPreviewSource').mockReturnValue({
        canOverlapCapture: true,
        prepareHiddenFrame: vi.fn(),
        prepareIncomingFrame: vi.fn(),
        canStageIncomingFrame: vi.fn(() => false),
        cancelWarmFrame: vi.fn(),
        captureFrame,
        captureAccepted: vi.fn(),
        subscribeAdmission: () => () => {},
        dispose: vi.fn(),
      });
    const f = sourceSession(
      undefined,
      withCamera
        ? {
            settings,
            disabled: false,
            editor: {
              selection: { kind: 'webcam' },
              placement: settings.placement,
              crop: { zoom: 1, panX: 0, panY: 0 },
              resourceAttempt: 0,
              place: vi.fn(),
              retry: vi.fn(),
              selectVisible: vi.fn(),
              time: 1,
              sourceTime: 1,
            },
          }
        : undefined
    );
    if (camera) {
      camera.mock.lastCall![3].loaded(10);
      f.description.scene = { ...f.description.scene, webcam: settings };
    }
    const hold = {
      id: 'authored',
      kind: 'freeze' as const,
      start: 1.05,
      end: 1.05,
      requestedStart: 1.05,
      requestedEnd: 1.05,
      duration: 0.1,
      frameTime: 1.033,
      frameDuration: 1 / 30,
      shiftCamera: false,
    };
    const cut = {
      kind: 'cut' as const,
      id: 'after-hold',
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
    };
    f.input.cut = {
      file: new File([], 'hold.webm'),
      duration: 10,
      edits: withCamera ? [hold, cut] : [hold],
      time: 0,
    };
    let time = 1.001;
    f.input.readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: time,
      media: null,
      source:
        time < hold.start
          ? { kind: 'video', sourceTime: time, mediaTime: time, segmentId: 'video:0' }
          : time < hold.start + hold.duration
            ? {
                kind: 'freeze',
                sourceTime: hold.start,
                mediaTime: hold.frameTime,
                segmentId: 'freeze:authored',
              }
            : {
                kind: 'video',
                sourceTime: time - hold.duration,
                mediaTime: time - hold.duration,
                segmentId: 'video:2',
              },
    });
    f.description.fps = 30;
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      bufferedPlayback: true,
      release: vi.fn(),
    });
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    function stage() {
      const request = { scene: f.description, generation: '1', quality: 'selected' as const, time };
      request.time = f.hooks.sampleTime(request);
      return request;
    }
    const initial = stage();
    const front = await f.hooks.render(prepared.value, f.captured.value, initial, f.signal);
    f.hooks.publish(front.value, initial);
    front.release();
    const clock = f.hooks.bufferedDisplayClock?.();
    expect(clock).toBeDefined();
    expect(stage().time).toBeCloseTo(1 + 1 / 30, 8);
    const held = stage();
    expect(held.time).toBeCloseTo(1 + 2 / 30, 8);
    const heldFrame = await f.hooks.capture(prepared.value, held.time, f.signal, held);
    expect(f.acquire.mock.lastCall?.[0][0]?.time).toBe(hold.frameTime);
    if (withCamera)
      expect(captureFrame.mock.lastCall![0]).toMatchObject({
        resultTime: held.time,
        sourceTime: hold.frameTime,
        liveResultTime: time,
      });
    heldFrame.release();
    expect(f.hooks.publicationReady?.(held, held.time)).toBe(true);
    time = 1.13;
    expect(f.hooks.bufferedDisplayClock?.()).toMatchObject({
      epoch: clock?.epoch,
      mapRevision: clock?.mapRevision,
    });
    const lastHeld = stage();
    expect(lastHeld.time).toBeCloseTo(1 + 4 / 30, 8);
    const resumed = stage();
    expect(resumed.time).toBeCloseTo(1 + 5 / 30, 8);
    const moving = await f.hooks.capture(prepared.value, resumed.time, f.signal, resumed);
    expect(f.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(
      resumed.time - hold.duration + 0.0005,
      8
    );
    expect(f.hooks.publicationReady?.(lastHeld, resumed.time)).toBe(false);
    expect(f.hooks.publicationReady?.(resumed, resumed.time)).toBe(true);
    moving.release();
    if (withCamera) {
      expect(captureFrame.mock.lastCall![0]).toMatchObject({
        resultTime: resumed.time,
        liveResultTime: time,
      });
      time = cut.start + hold.duration - 1 / 120;
      expect(f.hooks.canBufferPlayback?.()).toBe(false);
    }
    prepared.release();
  }
);

it('gates only older cross-segment GPU deadline frames before draw', async () => {
  const f = sourceSession();
  const zoom = createQuickEditZoomRegion({ id: 'after-cut', at: 6.94, duration: 1, endMax: 20 });
  f.input.scene = { ...f.input.scene, zoomRegions: [zoom] };
  f.description.scene = f.input.scene;
  const incoming = {
    acquire: vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease),
    dispose: vi.fn(),
    retainSources: vi.fn(),
  };
  io.provider.mockReturnValueOnce(f.provider).mockReturnValueOnce(incoming);
  f.description.fps = 30;
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    edits: [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
    time: 5.9,
  };
  let live = {
    epoch: 2,
    mapRevision: 3,
    resultTime: 5.9,
    source: { kind: 'video' as const, sourceTime: 5.9, mediaTime: 5.9, segmentId: 'video:0' },
    media: null,
  };
  f.input.readPosition = () => live;
  const rendered = vi.fn();
  io.renderPresentation.mockImplementation(
    async (_prepared: unknown, frame: { beforePresentationDraw?: () => void }) => {
      frame.beforePresentationDraw?.();
      rendered();
      return {
        canvas: document.createElement('canvas'),
        outputKind: 'gpu-surface',
        renderer: { backend: 'gpu' },
        release: vi.fn(),
      };
    }
  );
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const initialRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.9,
  };
  f.hooks.sampleTime(initialRequest);
  await vi.waitFor(() => expect(incoming.acquire).toHaveBeenCalledOnce());
  await Promise.resolve();
  await Promise.resolve();
  const initial = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: 5.9, sourceTime: 5.9 },
    initialRequest,
    f.signal
  );
  expect(io.renderPresentation.mock.calls[0]![1].beforePresentationDraw).toBeUndefined();
  f.hooks.publish(initial.value, initialRequest);
  initial.release();

  const outgoingRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.9,
  };
  const midRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.9,
  };
  const futureRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.9,
  };
  const outgoingTime = f.hooks.sampleTime(outgoingRequest);
  const midTime = f.hooks.sampleTime(midRequest);
  const futureTime = f.hooks.sampleTime(futureRequest);
  expect(outgoingTime).toBeLessThan(6);
  expect(midTime).toBeGreaterThan(outgoingTime);
  expect(futureTime).toBe(6);

  live = {
    ...live,
    resultTime: 5.98,
    source: { kind: 'video', sourceTime: 5.98, mediaTime: 5.98, segmentId: 'video:0' },
  };
  const sameSegment = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: outgoingTime, sourceTime: outgoingTime },
    outgoingRequest,
    f.signal
  );
  expect(io.renderPresentation.mock.lastCall![1].beforePresentationDraw).toEqual(
    expect.any(Function)
  );
  sameSegment.release();

  const execution = Promise.withResolvers<void>();
  io.renderPresentation.mockImplementationOnce(
    async (_prepared: unknown, frame: { beforePresentationDraw?: () => void }) => {
      await execution.promise;
      frame.beforePresentationDraw?.();
      throw new Error('The obsolete frame reached draw.');
    }
  );
  const obsolete = Promise.resolve(
    f.hooks.render(
      prepared.value,
      { ...f.captured.value, fps: 30, resultTime: midTime, sourceTime: midTime },
      midRequest,
      f.signal
    )
  ).catch((error: unknown) => error);
  const warmTime = zoom.start + 1 / 60;
  expect(io.renderPresentation.mock.lastCall![1].boundary?.resultTime).toBe(warmTime);

  const projectedIncoming = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: futureTime, sourceTime: 10 },
    futureRequest,
    f.signal
  );
  expect(io.renderPresentation.mock.lastCall![1].beforePresentationDraw).toEqual(
    expect.any(Function)
  );
  expect(io.renderPresentation.mock.lastCall![1].boundary).toBeUndefined();
  projectedIncoming.release();

  live = {
    ...live,
    resultTime: 6.02,
    source: { kind: 'video', sourceTime: 10.02, mediaTime: 10.02, segmentId: 'video:2' },
  };
  rendered.mockClear();
  execution.resolve();
  const rejection = await obsolete;
  expect(rejection).toBeInstanceOf(ReviewObsoletePresentation);
  expect(rejection).toMatchObject({ name: 'AbortError' });
  expect(rendered).not.toHaveBeenCalled();

  const successor = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: futureTime, sourceTime: 10 },
    futureRequest,
    f.signal
  );
  expect(io.renderPresentation.mock.lastCall![1].boundary?.resultTime).toBe(warmTime);
  successor.release();
  rendered.mockClear();

  live = { ...live, epoch: 3 };
  const afterSeek = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: outgoingTime, sourceTime: outgoingTime },
    outgoingRequest,
    f.signal
  );
  expect(rendered).toHaveBeenCalledOnce();
  afterSeek.release();

  live = { ...live, epoch: 2, mapRevision: 4 };
  const afterMapChange = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: outgoingTime, sourceTime: outgoingTime },
    outgoingRequest,
    f.signal
  );
  expect(rendered).toHaveBeenCalledTimes(2);
  afterMapChange.release();

  live = { ...live, epoch: 2 };
  f.input.playing = false;
  f.session.update(f.description, 2, false);
  const paused = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: outgoingTime, sourceTime: outgoingTime },
    outgoingRequest,
    f.signal
  );
  expect(io.renderPresentation.mock.lastCall![1].beforePresentationDraw).toBeUndefined();
  paused.release();
  prepared.release();
});

it('preserves decoded playback on paused freeze-entry seek', async () => {
  const f = sourceSession();
  const freeze = {
    kind: 'freeze' as const,
    id: 'hold',
    requestedStart: 28.986226,
    requestedEnd: 28.986226,
    start: 28.986226,
    end: 28.986226,
    duration: 2,
    frameTime: 28.983333,
    frameDuration: 1 / 30,
  };
  f.input.cut = { file: new File([], 'clip.webm'), duration: 40, edits: [freeze], time: 28.96 };
  let position: ReturnType<NonNullable<PresentationInput['readPosition']>> = {
    epoch: 2,
    mapRevision: 3,
    resultTime: 28.96,
    source: { kind: 'video', sourceTime: 28.96, mediaTime: 28.96, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 28.96 },
  };
  f.input.readPosition = () => position;
  Object.defineProperty(f.video, 'paused', { configurable: true, value: false });
  f.video.currentTime = 28.96;
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const initial = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  initial.release();
  const invalidate = io.scheduler.mock.results[0]!.value.invalidate;
  vi.mocked(invalidate).mockClear();
  f.report.mockClear();

  Object.defineProperty(f.video, 'paused', { configurable: true, value: true });
  f.video.currentTime = freeze.frameTime;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).not.toHaveBeenCalled();
  expect(f.report).not.toHaveBeenCalled();
  const kept = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.acquire.mock.lastCall?.[2]).toEqual({ discontinuity: false });
  kept.release();

  position = {
    epoch: 2,
    mapRevision: 3,
    resultTime: 29.5,
    source: {
      kind: 'freeze',
      sourceTime: freeze.frameTime,
      mediaTime: freeze.frameTime,
      segmentId: 'hold',
    },
    media: { sourceId: f.input.sourceIdentity, time: freeze.frameTime },
  };
  f.video.currentTime = freeze.frameTime + 0.0004;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).not.toHaveBeenCalled();
  expect(f.report).not.toHaveBeenCalled();

  position = {
    epoch: 2,
    mapRevision: 3,
    resultTime: 28.96,
    source: { kind: 'video', sourceTime: 28.96, mediaTime: 28.96, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 28.96 },
  };
  f.video.currentTime = 28.985;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledOnce();
  expect(f.report).toHaveBeenCalledWith(expect.objectContaining({ phase: 'pending' }));

  vi.mocked(invalidate).mockClear();
  position = {
    ...position,
    resultTime: 28.94,
    source: { kind: 'video', sourceTime: 28.94, mediaTime: 28.94, segmentId: 'video:0' },
  };
  f.video.currentTime = freeze.frameTime;
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledOnce();

  vi.mocked(invalidate).mockClear();
  position = {
    epoch: 3,
    mapRevision: 3,
    resultTime: 28.96,
    source: { kind: 'video', sourceTime: 28.96, mediaTime: 28.96, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 28.96 },
  };
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledOnce();

  vi.mocked(invalidate).mockClear();
  position = { ...position, epoch: 2, mapRevision: 4 };
  f.video.dispatchEvent(new Event('seeking'));
  expect(invalidate).toHaveBeenCalledOnce();

  position = { ...position, epoch: 2, mapRevision: 3 };
  const reset = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.acquire.mock.lastCall?.[2]).toEqual({ discontinuity: true });
  reset.release();
  prepared.release();
});

it.each(['paused', 'legacy', 'unsupported', 'missing-map', 'invalid-map'] as const)(
  'invalidates paused freeze-entry seek when %s',
  async (mode) => {
    const f = sourceSession();
    const freeze = {
      kind: 'freeze' as const,
      id: 'hold',
      requestedStart: 28.986226,
      requestedEnd: 28.986226,
      start: 28.986226,
      end: 28.986226,
      duration: 2,
      frameTime: 28.983333,
      frameDuration: 1 / 30,
    };
    if (mode === 'legacy') {
      f.input.preferences = { ...f.input.preferences, renderer: 'legacy' };
      f.description.renderer = 'legacy';
    }
    if (mode === 'unsupported') f.acquire.mockResolvedValue(null);
    if (mode !== 'missing-map')
      f.input.cut = {
        file: new File([], 'clip.webm'),
        duration: 40,
        edits: [freeze],
        time: 28.96,
        ...(mode === 'invalid-map'
          ? {
              readTimeMap: () => ({
                mapRevision: 3,
                duration: 40,
                edits: [freeze],
                segments: [
                  {
                    sourceStart: freeze.start,
                    sourceEnd: freeze.end,
                    resultStart: freeze.start,
                    resultEnd: freeze.start + freeze.duration,
                    kind: 'freeze' as const,
                    rate: 0,
                    freezeId: freeze.id,
                    frameTime: freeze.frameTime,
                    frameDuration: 0,
                  },
                ],
              }),
            }
          : {}),
      };
    f.input.readPosition = () => ({
      epoch: 2,
      mapRevision: 3,
      resultTime: 28.96,
      source: { kind: 'video', sourceTime: 28.96, mediaTime: 28.96, segmentId: 'video:0' },
      media: { sourceId: f.input.sourceIdentity, time: 28.96 },
    });
    Object.defineProperty(f.video, 'paused', { configurable: true, value: false });
    f.video.currentTime = 28.96;
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    f.hooks.sampleTime();
    if (mode === 'paused') {
      f.input.playing = false;
      f.session.update(f.description, 2, false);
    }
    const invalidate = io.scheduler.mock.results[0]!.value.invalidate;
    vi.mocked(invalidate).mockClear();
    Object.defineProperty(f.video, 'paused', { configurable: true, value: true });
    f.video.currentTime = freeze.frameTime;
    f.video.dispatchEvent(new Event('seeking'));
    expect(invalidate).toHaveBeenCalledOnce();
    prepared.release();
  }
);

async function defocusSeamFixture(options?: {
  seam?: number;
  transitionName?: 'DefocusBlur' | 'Crumple';
  sourceFilters?: Description['scene']['sourceFilters'];
  incomingAcquire?: PreviewSourceProvider['acquire'];
  framesReady?: boolean;
  leaseActive?: boolean;
  outgoingHoldDuration?: number;
  initialBackend?: 'legacy';
}) {
  const f = sourceSession();
  if (options?.sourceFilters) {
    f.input.scene = { ...f.input.scene, sourceFilters: options.sourceFilters };
    f.description.scene = f.input.scene;
  }
  f.description.fps = 30;
  f.input.seekRevision = 1;
  const incoming = {
    acquire: vi.fn<PreviewSourceProvider['acquire']>(
      options?.incomingAcquire ?? (() => Promise.resolve(f.lease))
    ),
    dispose: vi.fn(),
    retainSources: vi.fn(),
  };
  io.provider.mockReturnValueOnce(f.provider).mockReturnValueOnce(incoming);
  const holdDuration = options?.outgoingHoldDuration ?? 0;
  const seam = options?.seam ?? 6;
  const cutStart = seam - holdDuration;
  const heldFrame = cutStart - 0.04;
  const glPlan = {
    id: 'gl-cut',
    type: 'gl' as const,
    easing: 'LINEAR' as const,
    selection: createGlTransitionSelection(options?.transitionName ?? 'DefocusBlur')!,
    seam,
    before: holdDuration || 0.5,
    after: 0.5,
    left: holdDuration
      ? { start: heldFrame, end: cutStart, frameTime: heldFrame }
      : { start: 0, end: cutStart },
    right: { start: 10, end: 20 },
  };
  f.cut.plans = [glPlan];
  const sample = (timestamp: number) => ({ timestamp, draw: vi.fn(), close: vi.fn() });
  const frames = { left: sample(heldFrame), right: sample(10) };
  const releaseLease = vi.fn();
  const lease = {
    active: options?.leaseActive ?? true,
    retain: vi.fn(() => (lease.active ? releaseLease : undefined)),
  };
  const readCut = vi.fn((time: number) => {
    const blend = reviewCutTransitionAt(time, f.cut.plans);
    if (!blend) return null;
    return {
      blend,
      allocationBytes: [16, 16] as readonly [number, number],
      frames: (options?.framesReady ?? true) ? frames : null,
      lease,
      failed: false,
    };
  });
  f.cut.read = readCut;
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    edits: [
      {
        kind: 'cut',
        id: 'skip',
        start: cutStart,
        end: 10,
        requestedStart: cutStart,
        requestedEnd: 10,
      },
      ...(holdDuration
        ? [
            {
              kind: 'freeze' as const,
              id: 'hold',
              start: cutStart,
              end: cutStart,
              requestedStart: cutStart,
              requestedEnd: cutStart,
              duration: holdDuration,
              frameTime: heldFrame,
              frameDuration: 0.04,
            },
          ]
        : []),
    ],
    time: 5.05,
  };
  let live: ReturnType<NonNullable<PresentationInput['readPosition']>> = {
    epoch: 2,
    mapRevision: 3,
    resultTime: 5.05,
    source: { kind: 'video', sourceTime: 5.05, mediaTime: 5.05, segmentId: 'video:0' },
    media: null,
  };
  f.input.readPosition = () => live;
  const initialCanvas = document.createElement('canvas');
  io.renderPresentation.mockImplementationOnce(async () => ({
    canvas: initialCanvas,
    outputKind: options?.initialBackend === 'legacy' ? 'canvas' : 'gpu-surface',
    renderer: { backend: options?.initialBackend ?? 'gpu' },
    release: vi.fn(),
  }));
  io.renderPresentation.mockImplementation(async () => ({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    release: vi.fn(),
  }));
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const initialRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.05,
  };
  f.hooks.sampleTime(initialRequest);
  await vi.waitFor(() => expect(incoming.acquire).toHaveBeenCalledOnce());
  await Promise.resolve();
  await Promise.resolve();
  const initial = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: 5.05, sourceTime: 5.05 },
    initialRequest,
    f.signal
  );
  f.hooks.publish(initial.value, initialRequest);
  initial.release();
  readCut.mockClear();
  const setLive = (resultTime: number) => {
    const incomingSegment = resultTime >= seam;
    const sourceTime = incomingSegment ? resultTime + 10 - seam : resultTime;
    const held = holdDuration > 0 && resultTime >= cutStart && !incomingSegment;
    live = {
      ...live,
      resultTime,
      source: held
        ? { kind: 'freeze', sourceTime: cutStart, mediaTime: heldFrame, segmentId: 'freeze:hold' }
        : {
            kind: 'video',
            sourceTime,
            mediaTime: sourceTime,
            segmentId: incomingSegment ? (holdDuration ? 'video:3' : 'video:2') : 'video:0',
          },
    };
  };
  return { f, incoming, prepared, initialCanvas, readCut, lease, setLive, heldFrame };
}

it('retains mandatory input readiness while borrowing transition endpoints', async () => {
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
  const { f, prepared, setLive, lease } = await defocusSeamFixture();
  const ready = Promise.withResolvers<void>();
  const inputs = { ready: ready.promise, prepareGpu: vi.fn(), release: vi.fn(async () => {}) };
  io.prepareFrameInputs.mockReturnValue(inputs);
  setLive(5.92);
  const request = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.92,
  };
  request.time = f.hooks.sampleTime(request);
  const pending = Promise.resolve(f.hooks.capture(prepared.value, request.time, f.signal, request));
  try {
    const frame = await pending;
    expect(frame.ready).toBe(ready.promise);
    expect(lease.retain).toHaveBeenCalled();
    expect(lease.retain.mock.results.at(-1)?.value).not.toHaveBeenCalled();
    frame.release();
    expect(inputs.release).toHaveBeenCalledOnce();
    expect(lease.retain.mock.results.at(-1)?.value).toHaveBeenCalledOnce();
  } finally {
    ready.resolve();
    prepared.release();
  }
});

it.each(['DefocusBlur', 'Crumple'] as const)(
  'admits held and incoming samples on one result grid before the %s cut',
  async (transitionName) => {
    const { f, incoming, prepared, setLive, heldFrame } = await defocusSeamFixture({
      transitionName,
      outgoingHoldDuration: 0.25,
    });
    setLive(5.92);
    try {
      const stage = () => {
        const request = {
          scene: f.description,
          generation: '1',
          quality: 'selected' as const,
          time: 5.92,
        };
        request.time = f.hooks.sampleTime(request);
        return request;
      };
      expect(f.hooks.bufferedDisplayClock?.()).toMatchObject({ time: 5.92, fps: 30 });
      expect(f.hooks.canBufferPlayback?.()).toBe(true);
      const first = stage();
      const second = stage();
      const resumed = stage();
      expect(first.time).toBeCloseTo(6 - 2 / 30, 10);
      expect(second.time).toBeCloseTo(6 - 1 / 30, 10);
      expect(resumed.time).toBe(6);

      const held = await f.hooks.capture(prepared.value, first.time, f.signal, first);
      expect(f.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(heldFrame, 8);
      held.release();
      const moving = await f.hooks.capture(prepared.value, resumed.time, f.signal, resumed);
      expect(incoming.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(10.0005, 8);
      moving.release();

      expect(f.hooks.publicationReady?.(second, second.time)).toBe(true);
      expect(f.hooks.publicationReady?.(resumed, second.time)).toBe(false);
      expect(f.hooks.publicationReady?.(resumed, resumed.time)).toBe(true);
      const outgoing = await f.hooks.capture(prepared.value, second.time, f.signal, second);
      const ready = await f.hooks.render(prepared.value, outgoing.value, second, f.signal);
      try {
        setLive(6.01);
        expect(f.hooks.publicationReady?.(second, resumed.time)).toBe(true);
        expect(f.hooks.publish(ready.value, second, false, resumed.time)).toBeUndefined();
        expect(f.hooks.publicationReady?.(second, 6.5)).toBe(false);
      } finally {
        ready.release();
        outgoing.release();
      }
    } finally {
      prepared.release();
    }
  }
);

it('prioritizes late Defocus seam once and preserves publication gating and grid', async () => {
  const { f, incoming, prepared, initialCanvas, readCut, setLive } = await defocusSeamFixture();
  setLive(5.93);
  const seamRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  const seamTime = f.hooks.sampleTime(seamRequest);
  expect(seamTime).toBe(6);
  expect(readCut).toHaveBeenCalledTimes(1);
  expect(readCut).toHaveBeenCalledWith(6, false);

  seamRequest.time = seamTime;
  const captured = await f.hooks.capture(prepared.value, seamTime, f.signal);
  expect(incoming.acquire).toHaveBeenCalledTimes(2);
  expect(incoming.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(10.0005, 6);
  const rendered = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: seamTime, sourceTime: 10 },
    seamRequest,
    f.signal
  );

  expect(f.hooks.publicationReady?.(seamRequest)).toBe(false);
  expect(f.hooks.publish(rendered.value, seamRequest)).toBe(false);
  expect(initialCanvas.dataset['previewFront']).toBe('true');

  const nextRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  expect(f.hooks.sampleTime(nextRequest)).toBeCloseTo(6 + 1 / 30, 10);

  setLive(6);
  expect(f.hooks.publicationReady?.(seamRequest)).toBe(true);
  expect(f.hooks.publish(rendered.value, seamRequest)).toBeUndefined();
  expect(f.input.host.current?.querySelector('canvas[data-preview-front="true"]')).toBeInstanceOf(
    HTMLCanvasElement
  );
  expect(initialCanvas.dataset['previewFront']).toBe('false');
  rendered.release();
  captured.release();
  prepared.release();
});

it('admits the first regular output sample after an off-grid cut with its actual incoming source time', async () => {
  const seam = 6.015;
  const first = 181 / 30;
  const { f, incoming, prepared, readCut, setLive } = await defocusSeamFixture({ seam });
  const request = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.96,
  };
  setLive(request.time);
  request.time = f.hooks.sampleTime(request);
  expect(request.time).toBeCloseTo(first, 10);
  expect(f.hooks.publicationFirstUse?.(request)).toBeCloseTo(seam, 10);
  expect(readCut).toHaveBeenLastCalledWith(first, false);
  const captured = await f.hooks.capture(prepared.value, request.time, f.signal, request);
  expect(incoming.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(10 + first - seam + 0.0005, 6);
  expect(f.hooks.publicationReady?.(request, first - 0.001)).toBe(false);
  setLive(first);
  expect(f.hooks.publicationReady?.(request, first)).toBe(true);
  captured.release();
  prepared.release();
});

it('declares the prepared sample interval separately from its exact PTS', async () => {
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
  const seam = 6.015;
  const first = 181 / 30;
  const { f, prepared, setLive } = await defocusSeamFixture({ seam });
  setLive(seam);
  const request = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: seam,
  };
  request.time = f.hooks.sampleTime(request);
  expect(request.time).toBeCloseTo(first, 10);
  expect(f.hooks.publicationFirstUse?.(request)).toBeCloseTo(seam, 10);
  expect(f.hooks.publicationIntervalContains?.(request, seam - 0.001)).toBe(false);
  expect(f.hooks.publicationIntervalContains?.(request, seam)).toBe(true);
  expect(f.hooks.publicationReady?.(request, seam)).toBe(false);
  expect(f.hooks.publicationReady?.(request, first)).toBe(true);
  prepared.release();
});

it.each([
  { duration: 0.25, time: 5.92, beforeHold: false },
  { duration: 0.04, time: 5.975, beforeHold: true },
])(
  'keeps publishing the correctly timed Defocus transition during a $duration second hold',
  async ({ duration, time, beforeHold }) => {
    const { f, incoming, prepared, initialCanvas, setLive, heldFrame } = await defocusSeamFixture({
      outgoingHoldDuration: duration,
    });
    const request = { scene: f.description, generation: '1', quality: 'selected' as const, time };
    if (beforeHold) {
      setLive(5.92);
      expect(f.hooks.sampleTime({ ...request, time: 5.92 })).toBeCloseTo(6 - 2 / 30, 10);
    }
    setLive(time);
    request.time = f.hooks.sampleTime(request);
    expect(request.time).toBeCloseTo(6 - (beforeHold ? 1 : 2) / 30, 10);
    const captured = await f.hooks.capture(prepared.value, request.time, f.signal, request);
    expect(incoming.acquire).toHaveBeenCalledOnce();
    const rendered = await f.hooks.render(
      prepared.value,
      { ...f.captured.value, fps: 30, resultTime: request.time, sourceTime: heldFrame },
      request,
      f.signal
    );
    if (request.time > time) {
      expect(f.hooks.publicationReady?.(request)).toBe(false);
      expect(initialCanvas.dataset['previewFront']).toBe('true');
      setLive(request.time);
    }
    expect(f.hooks.publicationReady?.(request)).toBe(true);
    expect(f.hooks.publish(rendered.value, request)).toBeUndefined();
    expect(initialCanvas.dataset['previewFront']).toBe('false');
    rendered.release();
    captured.release();
    prepared.release();
  }
);

it('keeps warm Defocus deadlines on the original cadence grid', async () => {
  const warm = await defocusSeamFixture();
  warm.setLive(5.88);
  const first = {
    scene: warm.f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.88,
  };
  expect(warm.f.hooks.sampleTime(first)).toBeCloseTo(5.9, 10);
  warm.setLive(5.9);
  const second = { ...first, time: 5.9 };
  expect(warm.f.hooks.sampleTime(second)).toBeCloseTo(6 - 2 / 30, 10);
  warm.setLive(5.93);
  const third = { ...first, time: 5.93 };
  expect(warm.f.hooks.sampleTime(third)).toBeCloseTo(6 - 1 / 30, 10);
  const fourth = { ...first, time: 5.93 };
  expect(warm.f.hooks.sampleTime(fourth)).toBeCloseTo(6, 10);
  const fifth = { ...first, time: 5.93 };
  expect(warm.f.hooks.sampleTime(fifth)).toBeCloseTo(6 + 1 / 30, 10);
  warm.prepared.release();
});

it('prepares the same exact join phase for another shader with the same ready inputs', async () => {
  const crumple = await defocusSeamFixture({ transitionName: 'Crumple' });
  crumple.setLive(5.93);
  const lateCrumple = {
    scene: crumple.f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  expect(crumple.f.hooks.sampleTime(lateCrumple)).toBe(6);
  crumple.prepared.release();
});

it('keeps the next frame when the renderer has not prepared the exact join material', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  io.hasPreparedCutSide.mockReturnValue(false);
  const { f, prepared, setLive } = await defocusSeamFixture();
  setLive(5.93);
  const outgoing = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  expect(f.hooks.sampleTime(outgoing)).toBeCloseTo(6 - 2 / 30, 10);
  expect(io.hasPreparedCutSide).toHaveBeenLastCalledWith(
    f.description,
    expect.objectContaining({ blend: expect.objectContaining({ beforeSeam: false }) }),
    6,
    30
  );

  io.hasPreparedCutSide.mockReturnValue(true);
  setLive(5.94);
  const next = { ...outgoing };
  expect(f.hooks.sampleTime(next)).toBe(6);
  prepared.release();
});

it('bypasses Defocus seam priority when any source video filter is enabled', async () => {
  const { f, incoming, prepared, setLive } = await defocusSeamFixture({
    sourceFilters: { version: 1, filters: [createSourceImageFilter('sharpen', 'sharpen-1')] },
  });
  setLive(5.93);
  const request = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  const sampled = f.hooks.sampleTime(request);
  expect(sampled).toBeCloseTo(6 - 2 / 30, 10);
  const captured = await f.hooks.capture(prepared.value, sampled, f.signal);
  expect(incoming.acquire).toHaveBeenCalledOnce();
  captured.release();
  prepared.release();
});

it.each([
  'unready-source',
  'stale-seek',
  'missing-frames',
  'inactive-lease',
  'interacting',
  'paused',
] as const)(
  'keeps the existing front and declines early join publication when %s',
  async (mode) => {
    const pendingGate = Promise.withResolvers<PreviewSourceLease | null>();
    const pendingAcquire = vi
      .fn<PreviewSourceProvider['acquire']>()
      .mockReturnValue(pendingGate.promise);
    const { f, prepared, initialCanvas, setLive } = await defocusSeamFixture({
      ...(mode === 'unready-source' ? { incomingAcquire: pendingAcquire } : {}),
      ...(mode === 'missing-frames' ? { framesReady: false } : {}),
      ...(mode === 'inactive-lease' ? { leaseActive: false } : {}),
    });
    if (mode === 'stale-seek') {
      io.provider.mockReturnValueOnce({
        acquire: pendingAcquire,
        dispose: vi.fn(),
        retainSources: vi.fn(),
      });
      f.input.seekRevision = 2;
    }
    if (mode === 'interacting') f.session.update(f.description, 2, true);
    if (mode === 'paused') {
      f.input.playing = false;
      f.session.update(f.description, 2, false);
    }
    setLive(5.93);
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 5.93,
    };
    const sampled = f.hooks.sampleTime(request);
    if (
      mode === 'missing-frames' ||
      mode === 'inactive-lease' ||
      mode === 'interacting' ||
      mode === 'paused'
    )
      expect(sampled).toBe(5.93);
    else expect(sampled).toBeCloseTo(6 - 2 / 30, 10);
    expect(sampled).toBeLessThan(6);
    expect(initialCanvas.dataset['previewFront']).toBe('true');
    pendingGate.resolve(null);
    prepared.release();
  }
);

it('grants decoded GPU ownership after live publication and revokes it on loss', async () => {
  const f = sourceSession();
  const onDecodedSurfaceOwnership = vi.fn();
  f.input.onDecodedSurfaceOwnership = onDecodedSurfaceOwnership;
  const live: ReturnType<NonNullable<PresentationInput['readPosition']>> = {
    epoch: 4,
    mapRevision: 2,
    resultTime: 1,
    source: { kind: 'video', sourceTime: 1, mediaTime: 1, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 1 },
  };
  f.input.readPosition = () => live;
  io.renderPresentation.mockImplementation(async () => ({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    release: vi.fn(),
  }));
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const request = { scene: f.description, generation: '1', quality: 'selected' as const, time: 1 };
  const render = async (request: {
    scene: Description;
    generation: string;
    quality: 'selected';
    time: number;
  }) => {
    const time = f.hooks.sampleTime(request);
    const frame = await f.hooks.capture(prepared.value, time, f.signal);
    try {
      return await f.hooks.render(prepared.value, frame.value, request, f.signal);
    } finally {
      frame.release();
    }
  };
  const rendered = await render(request);
  expect(onDecodedSurfaceOwnership).not.toHaveBeenCalled();
  f.hooks.publish(rendered.value, request);
  rendered.release();
  expect(onDecodedSurfaceOwnership).toHaveBeenCalledTimes(1);
  const [ownerToken, lease] = onDecodedSurfaceOwnership.mock.calls[0]!;
  expect(lease).toEqual({
    owner: ownerToken,
    sourceIdentity: f.input.sourceIdentity,
    epoch: 4,
    mapRevision: 2,
  });

  // Repeated publish on the same source+epoch+mapRevision does not re-emit per tick.
  const secondRequest = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 1.03,
  };
  const second = await render(secondRequest);
  f.hooks.publish(second.value, secondRequest);
  second.release();
  expect(onDecodedSurfaceOwnership).toHaveBeenCalledTimes(1);

  // Switching to legacy revokes synchronously with the same owner token.
  f.session.update({ ...f.description, renderer: 'legacy' }, 2, false);
  expect(onDecodedSurfaceOwnership).toHaveBeenCalledTimes(2);
  expect(onDecodedSurfaceOwnership).toHaveBeenLastCalledWith(ownerToken, null);

  // Re-grant on GPU, then verify non-gpu-surface output and webcam refuse grant.
  f.session.update(f.description, 3, false);
  const thirdRequest = {
    scene: f.description,
    generation: '3',
    quality: 'selected' as const,
    time: 1.06,
  };
  io.renderPresentation.mockResolvedValueOnce({
    canvas: document.createElement('canvas'),
    outputKind: 'canvas',
    renderer: { backend: 'legacy' },
    release: vi.fn(),
  });
  const canvasFrame = await render(thirdRequest);
  f.hooks.publish(canvasFrame.value, thirdRequest);
  canvasFrame.release();
  expect(onDecodedSurfaceOwnership).toHaveBeenCalledTimes(2);

  // Real GPU publish re-grants, then dispose revokes synchronously.
  const fourthRequest = {
    scene: f.description,
    generation: '3',
    quality: 'selected' as const,
    time: 1.1,
  };
  const fourth = await render(fourthRequest);
  f.hooks.publish(fourth.value, fourthRequest);
  fourth.release();
  expect(onDecodedSurfaceOwnership).toHaveBeenCalledTimes(3);
  expect(onDecodedSurfaceOwnership).toHaveBeenLastCalledWith(ownerToken, {
    owner: ownerToken,
    sourceIdentity: f.input.sourceIdentity,
    epoch: 4,
    mapRevision: 2,
  });
  f.session.dispose();
  expect(onDecodedSurfaceOwnership).toHaveBeenCalledTimes(4);
  expect(onDecodedSurfaceOwnership).toHaveBeenLastCalledWith(ownerToken, null);
  prepared.release();
});

it('refuses decoded GPU surface lease when the primary source falls back to HTML', async () => {
  const f = sourceSession();
  const onDecodedSurfaceOwnership = vi.fn();
  f.input.onDecodedSurfaceOwnership = onDecodedSurfaceOwnership;
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: 1,
    source: { kind: 'video', sourceTime: 1, mediaTime: 1, segmentId: 'video:0' },
    media: { sourceId: f.input.sourceIdentity, time: 1 },
  });
  f.acquire.mockResolvedValue(null);
  io.renderPresentation.mockResolvedValue({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    release: vi.fn(),
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const request = { scene: f.description, generation: '1', quality: 'selected' as const, time: 1 };
  const time = f.hooks.sampleTime(request);
  const frame = await f.hooks.capture(prepared.value, time, f.signal);
  const rendered = await f.hooks.render(prepared.value, frame.value, request, f.signal);
  frame.release();
  f.hooks.publish(rendered.value, request);
  rendered.release();
  expect(onDecodedSurfaceOwnership).not.toHaveBeenCalled();
  prepared.release();
  f.session.dispose();
});

it('grants the decoded surface with a canonical camera and revokes before compatibility capture', async () => {
  vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', '1');
  const settings = createQuickEditWebcam(
    'camera',
    { width: 2, height: 2 },
    { width: 200, height: 100 }
  );
  let independent = false;
  const camera = vi.spyOn(cameraSources, 'createReviewWebcamPreviewSource').mockReturnValue({
    get canOverlapCapture() {
      return independent;
    },
    prepareHiddenFrame: vi.fn(),
    prepareIncomingFrame: vi.fn(),
    canStageIncomingFrame: vi.fn(() => false),
    cancelWarmFrame: vi.fn(),
    captureFrame: vi.fn().mockResolvedValue({
      status: 'ready',
      frame: {
        allocationBytes: 16,
        representedMediaTime: 0.4,
        generation: 1,
        source: { width: 2, height: 2 },
        placement: settings.placement,
        drawable: { draw: vi.fn() },
        release: vi.fn(),
      },
    }),
    captureAccepted: vi.fn(),
    subscribeAdmission: () => () => {},
    dispose: vi.fn(),
  });
  const f = sourceSession(undefined, {
    settings,
    disabled: false,
    editor: {
      selection: { kind: 'webcam' },
      placement: settings.placement,
      crop: { zoom: 1, panX: 0, panY: 0 },
      resourceAttempt: 0,
      place: vi.fn(),
      retry: vi.fn(),
      selectVisible: vi.fn(),
      time: 1,
      sourceTime: 1,
    },
  });
  const events = camera.mock.lastCall![3];
  events.loaded(10);
  f.input.scene = f.description.scene = { ...f.description.scene, webcam: settings };
  const ownership = vi.fn();
  f.input.onDecodedSurfaceOwnership = ownership;
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 2,
    resultTime: 1,
    media: { sourceId: f.input.sourceIdentity, time: 1 },
    source: { kind: 'video', mediaTime: 1, sourceTime: 1, segmentId: 'video:0' },
  });
  io.renderPresentation.mockResolvedValue({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    release: vi.fn(),
  });
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const publish = async () => {
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    const frame = await f.hooks.capture(prepared.value, f.hooks.sampleTime(request), f.signal);
    const rendered = await f.hooks.render(prepared.value, frame.value, request, f.signal);
    f.hooks.publish(rendered.value, request);
    rendered.release();
    frame.release();
  };
  await publish();
  expect(ownership).not.toHaveBeenCalled();

  independent = true;
  await publish();
  expect(ownership).toHaveBeenCalledOnce();
  const [owner] = ownership.mock.calls[0]!;
  expect(ownership).toHaveBeenLastCalledWith(owner, {
    owner,
    sourceIdentity: f.input.sourceIdentity,
    epoch: 1,
    mapRevision: 2,
  });

  independent = false;
  events.evidenceChanged?.();
  expect(ownership).toHaveBeenLastCalledWith(owner, null);
  await publish();
  expect(ownership).toHaveBeenCalledTimes(2);

  independent = true;
  await publish();
  events.failed();
  expect(ownership).toHaveBeenCalledTimes(4);
  expect(ownership).toHaveBeenLastCalledWith(owner, null);
  prepared.release();
});

it('forwards freezeSampleIdentity only during live GPU freeze without transitions or fallback', async () => {
  const f = sourceSession();
  const token = Object.freeze({});
  const identityLease = {
    ...f.lease,
    bindings: new Map([['source', { ...f.binding, sampleIdentity: token }]]),
  };
  f.acquire.mockResolvedValue(identityLease);
  let position: ReturnType<NonNullable<PresentationInput['readPosition']>> = {
    epoch: 1,
    mapRevision: 1,
    resultTime: 1,
    source: { kind: 'freeze', sourceTime: 1.25, mediaTime: 1.25, segmentId: 'freeze:0' },
    media: { sourceId: f.input.sourceIdentity, time: 1.25 },
  };
  f.input.readPosition = () => position;
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const captureOnce = async () => {
    io.decoded.mockClear();
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: position.resultTime ?? 1,
    };
    const time = f.hooks.sampleTime(request);
    const frame = await f.hooks.capture(prepared.value, time, f.signal);
    frame.release();
    return io.decoded.mock.calls[0]?.[0]?.freezeSampleIdentity;
  };

  expect(await captureOnce()).toBe(token);
  expect(f.acquire.mock.lastCall?.[2]).toMatchObject({ sampleIdentity: true });

  // Eligibility recheck after await drops freezeSampleIdentity if interaction starts mid-acquire.
  let releasePending!: () => void;
  const pendingAcquire = new Promise<PreviewSourceLease | null>((resolve) => {
    releasePending = () => resolve(identityLease);
  });
  const capturesBeforePending = f.acquire.mock.calls.length;
  f.acquire.mockReturnValueOnce(pendingAcquire);
  const inFlight = captureOnce();
  await vi.waitFor(() => expect(f.acquire.mock.calls).toHaveLength(capturesBeforePending + 1));
  expect(f.acquire.mock.lastCall?.[2]).toEqual({ discontinuity: false, sampleIdentity: true });
  f.input.interacting = true;
  releasePending();
  expect(await inFlight).toBeUndefined();
  f.input.interacting = false;

  position = {
    ...position,
    source: { kind: 'video', sourceTime: 1.25, mediaTime: 1.25, segmentId: 'video:0' },
  };
  expect(await captureOnce()).toBeUndefined();
  expect(f.acquire.mock.lastCall?.[2]).toEqual({ discontinuity: false });

  position = {
    ...position,
    source: { kind: 'freeze', sourceTime: 1.25, mediaTime: 1.25, segmentId: 'freeze:0' },
  };
  const originalRead = f.cut.read;
  const blend = reviewCutTransitionAt(1, [
    {
      id: 'cut-after-freeze',
      type: 'dissolve',
      seam: 1,
      before: 0.25,
      after: 0.25,
      left: { start: 0, end: 1.25 },
      right: { start: 2, end: 3 },
    },
  ])!;
  f.cut.read = () => ({
    blend,
    allocationBytes: null,
    frames: {
      left: { timestamp: 1.25, draw: vi.fn(), close: vi.fn() },
      right: { timestamp: 2, draw: vi.fn(), close: vi.fn() },
    },
    lease: { active: true, retain: () => () => {} },
    failed: false,
  });
  expect(await captureOnce()).toBeUndefined();
  expect(f.acquire.mock.lastCall?.[2]?.sampleIdentity).toBeUndefined();
  f.cut.read = originalRead;

  f.input.interacting = true;
  expect(await captureOnce()).toBeUndefined();
  expect(f.acquire.mock.lastCall?.[2]?.sampleIdentity).toBeUndefined();
  f.input.interacting = false;

  f.input.playing = false;
  f.session.update(f.description, 2, false);
  expect(await captureOnce()).toBeUndefined();
  expect(f.acquire.mock.lastCall?.[2]?.sampleIdentity).toBeUndefined();
  f.input.playing = true;
  f.session.update(f.description, 3, false);

  f.session.update({ ...f.description, renderer: 'legacy' }, 4, false);
  const legacyPrepared = await f.hooks.prepare(
    {
      scene: { ...f.description, renderer: 'legacy' },
      generation: '4',
      quality: 'selected',
      time: 1,
    },
    f.signal
  );
  io.decoded.mockClear();
  const legacyTime = f.hooks.sampleTime({
    scene: { ...f.description, renderer: 'legacy' },
    generation: '4',
    quality: 'selected',
    time: 1,
  });
  const legacyFrame = await f.hooks.capture(legacyPrepared.value, legacyTime, f.signal);
  legacyFrame.release();
  expect(io.decoded.mock.calls[0]?.[0]?.freezeSampleIdentity).toBeUndefined();
  expect(f.acquire.mock.lastCall?.[2]?.sampleIdentity).toBeUndefined();
  legacyPrepared.release();

  f.session.update(f.description, 5, false);
  f.acquire.mockResolvedValue(null);
  const htmlPrepared = await f.prepare();
  io.decoded.mockClear();
  const htmlTime = f.hooks.sampleTime({
    scene: f.description,
    generation: '5',
    quality: 'selected',
    time: 1,
  });
  const htmlFrame = await f.hooks.capture(htmlPrepared.value, htmlTime, f.signal);
  htmlFrame.release();
  expect(io.decoded.mock.calls[0]?.[0]?.freezeSampleIdentity).toBeUndefined();
  htmlPrepared.release();
  prepared.release();
});

it('retains ready incoming decoder across render-only playing refresh', async () => {
  const { f, incoming, prepared, setLive } = await defocusSeamFixture({
    transitionName: 'Crumple',
  });
  setLive(5.77);
  const resized = {
    ...f.description,
    dimensions: { ...f.description.dimensions, backing: { width: 120, height: 60 } },
  };
  f.session.update(resized, 2, false);
  expect(incoming.dispose).not.toHaveBeenCalled();
  expect(incoming.acquire.mock.calls[0]![1].aborted).toBe(false);
  expect(vi.mocked(io.scheduler.mock.results[0]!.value.update)).toHaveBeenLastCalledWith(
    expect.objectContaining({ scene: resized, generation: '2', playing: true })
  );

  const again = {
    ...resized,
    dimensions: { ...resized.dimensions, backing: { width: 140, height: 70 } },
  };
  Object.defineProperty(f.video, 'duration', { configurable: true, value: 19.967 });
  f.session.update(again, 3, false);
  expect(incoming.dispose).not.toHaveBeenCalled();
  const request = { scene: again, generation: '3', quality: 'selected' as const, time: 5.77 };
  const nextPrepared = await f.hooks.prepare(request, f.signal);
  f.hooks.sampleTime(request);
  expect(io.provider).toHaveBeenCalledTimes(2);
  expect(incoming.acquire).toHaveBeenCalledOnce();

  setLive(6);
  const seamRequest = { ...request, time: 6 };
  const seamTime = f.hooks.sampleTime(seamRequest);
  expect(seamTime).toBe(6);
  const captured = await f.hooks.capture(nextPrepared.value, seamTime, f.signal);
  expect(incoming.acquire).toHaveBeenCalledTimes(2);
  expect(incoming.acquire.mock.lastCall?.[0][0]?.time).toBeCloseTo(10.0005, 6);
  expect(incoming.dispose).not.toHaveBeenCalled();
  expect(f.provider.dispose).toHaveBeenCalledOnce();
  expect(io.provider).toHaveBeenCalledTimes(2);
  captured.release();
  nextPrepared.release();
  prepared.release();
});

it.each([
  'source-identity',
  'file',
  'map-revision',
  'edits',
  'freeze',
  'demand',
  'before-preparation-window',
  'handoff-window',
  'seek-revision',
  'renderer',
  'canvas-fallback',
  'interaction',
  'pause',
  'inactive',
] as const)('releases ready incoming decoder on refresh mismatch (%s)', async (mode) => {
  const { f, incoming, prepared, setLive } = await defocusSeamFixture({
    transitionName: 'Crumple',
    ...(mode === 'canvas-fallback' ? { initialBackend: 'legacy' } : {}),
  });
  if (mode === 'before-preparation-window') setLive(4.9);
  else if (mode === 'handoff-window') setLive(6.3);
  else setLive(5.77);
  let next: Description = {
    ...f.description,
    dimensions: { ...f.description.dimensions, backing: { width: 120, height: 60 } },
  };
  if (mode === 'source-identity') f.input.sourceIdentity = 'blob:other-source';
  if (mode === 'file') f.input.cut = { ...f.input.cut!, file: new File([], 'other.webm') };
  if (mode === 'map-revision')
    f.input.cut = {
      ...f.input.cut!,
      readTimeMap: () => ({
        mapRevision: 99,
        duration: 20,
        edits: f.input.cut!.edits,
        segments: [],
      }),
    };
  if (mode === 'edits')
    f.input.cut = {
      ...f.input.cut!,
      edits: [{ kind: 'cut', id: 'skip', start: 6, end: 11, requestedStart: 6, requestedEnd: 11 }],
    };
  if (mode === 'freeze')
    f.input.cut = {
      ...f.input.cut!,
      edits: [
        ...f.input.cut!.edits,
        {
          kind: 'freeze',
          id: 'hold',
          start: 10,
          end: 10,
          requestedStart: 10,
          requestedEnd: 10,
          duration: 1,
          frameTime: 10,
          frameDuration: 0.04,
        },
      ],
    };
  if (mode === 'demand') f.input.cut = { ...f.input.cut!, duration: 21 };
  if (mode === 'seek-revision') f.input.seekRevision = 2;
  if (mode === 'renderer') next = { ...next, renderer: 'legacy' };
  if (mode === 'pause') f.input.playing = false;

  f.session.update(next, 2, mode === 'interaction', mode !== 'inactive');
  expect(incoming.acquire.mock.calls[0]![1].aborted).toBe(true);
  expect(incoming.dispose).toHaveBeenCalledOnce();
  expect(f.provider.dispose).not.toHaveBeenCalled();
  prepared.release();
});

it.each(['context-loss', 'terminal-render-error'] as const)(
  'releases the retained decoder on %s without a new refresh',
  async (failure) => {
    const { f, incoming, prepared, setLive } = await defocusSeamFixture({
      transitionName: 'Crumple',
    });
    setLive(5.77);
    f.session.update(
      {
        ...f.description,
        dimensions: { ...f.description.dimensions, backing: { width: 120, height: 60 } },
      },
      2,
      false
    );
    const signal = incoming.acquire.mock.calls[0]![1];
    expect(signal.aborted).toBe(false);
    expect(incoming.dispose).not.toHaveBeenCalled();

    if (failure === 'context-loss') io.contextLost.mock.lastCall![0]!();
    else f.hooks.onError(new Error('GPU device lost'));

    expect(signal.aborted).toBe(true);
    expect(incoming.dispose).toHaveBeenCalledOnce();
    expect(f.provider.dispose).not.toHaveBeenCalled();
    prepared.release();
  }
);

it('releases a retained decoder when the refreshed preview publishes Canvas', async () => {
  const { f, incoming, prepared, setLive } = await defocusSeamFixture({
    transitionName: 'Crumple',
  });
  setLive(5.77);
  const resized = {
    ...f.description,
    dimensions: { ...f.description.dimensions, backing: { width: 120, height: 60 } },
  };
  f.session.update(resized, 2, false);
  expect(incoming.dispose).not.toHaveBeenCalled();

  const canvas = document.createElement('canvas');
  io.renderPresentation.mockResolvedValueOnce({
    canvas,
    outputKind: 'canvas',
    renderer: { backend: 'legacy' },
    release: vi.fn(),
  });
  const request = { scene: resized, generation: '2', quality: 'selected' as const, time: 5.77 };
  const nextPrepared = await f.hooks.prepare(request, f.signal);
  const time = f.hooks.sampleTime(request);
  const captured = await f.hooks.capture(nextPrepared.value, time, f.signal, request);
  const rendered = await f.hooks.render(nextPrepared.value, captured.value, request, f.signal);
  f.hooks.publish(rendered.value, request);

  expect(canvas.dataset['previewFront']).toBe('true');
  expect(incoming.acquire.mock.calls[0]![1].aborted).toBe(true);
  expect(incoming.dispose).toHaveBeenCalledOnce();
  expect(f.provider.dispose).not.toHaveBeenCalled();
  rendered.release();
  captured.release();
  nextPrepared.release();
  prepared.release();
});

it('drains an admitted incoming read after the refreshed preview falls back to Canvas', async () => {
  const { f, incoming, prepared, setLive } = await defocusSeamFixture({
    transitionName: 'Crumple',
  });
  setLive(5.77);
  const resized = {
    ...f.description,
    dimensions: { ...f.description.dimensions, backing: { width: 120, height: 60 } },
  };
  f.session.update(resized, 2, false);
  const request = { scene: resized, generation: '2', quality: 'selected' as const, time: 5.77 };
  const nextPrepared = await f.hooks.prepare(request, f.signal);
  request.time = f.hooks.sampleTime(request);
  const gpuCapture = await f.hooks.capture(nextPrepared.value, request.time, f.signal, request);
  const gpuFrame = await f.hooks.render(nextPrepared.value, gpuCapture.value, request, f.signal);
  setLive(5.89);
  f.hooks.publish(gpuFrame.value, request);

  const outgoingRequest = { ...request };
  outgoingRequest.time = f.hooks.sampleTime(outgoingRequest);
  expect(outgoingRequest.time).toBeLessThan(6);
  const outgoing = await f.hooks.capture(
    nextPrepared.value,
    outgoingRequest.time,
    f.signal,
    outgoingRequest
  );
  const canvas = document.createElement('canvas');
  io.renderPresentation.mockResolvedValueOnce({
    canvas,
    outputKind: 'canvas',
    renderer: { backend: 'legacy' },
    release: vi.fn(),
  });
  const canvasFrame = await f.hooks.render(
    nextPrepared.value,
    outgoing.value,
    outgoingRequest,
    f.signal
  );

  setLive(5.99);
  const incomingRequest = { ...request };
  incomingRequest.time = f.hooks.sampleTime(incomingRequest);
  expect(incomingRequest.time).toBe(6);
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  incoming.acquire.mockImplementationOnce(() => {
    entered.resolve();
    return gate.promise;
  });
  incoming.dispose.mockImplementation(() =>
    gate.reject(new DOMException('Disposed', 'AbortError'))
  );
  const incomingCapture = Promise.resolve(
    f.hooks.capture(nextPrepared.value, incomingRequest.time, f.signal, incomingRequest)
  );
  void incomingCapture.catch(() => {});
  await entered.promise;
  f.hooks.publish(canvasFrame.value, outgoingRequest);

  expect(canvas.dataset['previewFront']).toBe('true');
  expect(incoming.dispose).not.toHaveBeenCalled();
  expect(f.signal.aborted).toBe(false);
  gate.resolve(f.lease);
  (await incomingCapture).release();
  expect(incoming.dispose).toHaveBeenCalledOnce();
  expect(f.provider.dispose).not.toHaveBeenCalled();
  canvasFrame.release();
  outgoing.release();
  gpuFrame.release();
  gpuCapture.release();
  nextPrepared.release();
  prepared.release();
});

it('preserves stable scene preparation from pause into Play and retires it on a seek or scene edit', async () => {
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  f.input.playing = false;
  f.input.seekRevision = 1;
  f.cut.plans = [
    {
      id: 'future-cut',
      type: 'gl',
      easing: 'LINEAR',
      selection: createGlTransitionSelection('DefocusBlur')!,
      seam: 5,
      before: 0.5,
      after: 0.5,
      left: { start: 0, end: 5 },
      right: { start: 7, end: 20 },
    },
  ];
  const style = createQuickEditSourceStyle({
    id: 'later',
    placement: { start: 5, end: 7, visualAnchor: anchorReviewVisualSource({ start: 5, end: 7 }) },
    inherit: { background: true, windowHeader: true },
    enter: {
      type: 'gl',
      duration: 1,
      easing: 'LINEAR',
      selection: createGlTransitionSelection('BowTie')!,
    },
    appearance: {
      sourceFilters: { version: 1, filters: [createSourceImageFilter('sepia', 'sepia')] },
    },
  })!;
  const styled = {
    ...f.description,
    scene: {
      ...f.description.scene,
      sourceStyles: projectQuickEditSourceStyles([style], buildReviewTimeMap(20, [])),
    },
  };
  let mapRevision = 1;
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision,
    resultTime: 1,
    source: { kind: 'video', sourceTime: 1, mediaTime: 1, segmentId: 'video:0' },
    media: null,
  });
  io.renderPresentation.mockResolvedValue({
    canvas: document.createElement('canvas'),
    outputKind: 'gpu-surface',
    renderer: { backend: 'gpu' },
    release: vi.fn(),
  });
  const render = async (description: Description, generation: number) => {
    f.session.update(description, generation, false);
    const request = {
      scene: description,
      generation: String(generation),
      quality: 'selected' as const,
      time: 1,
    };
    const prepared = await f.hooks.prepare(request, f.signal);
    try {
      const output = await f.hooks.render(prepared.value, f.captured.value, request, f.signal);
      output.release();
      return io.renderPresentation.mock.lastCall![1].scenePreparationSignal as
        | AbortSignal
        | undefined;
    } finally {
      prepared.release();
    }
  };
  const paused = await render(styled, 1);
  expect(paused).toBeDefined();
  expect(paused?.aborted).toBe(false);
  const pausedFrame = io.renderPresentation.mock.lastCall![1];
  expect(pausedFrame.annotationModelSamples).toMatchObject([
    { time: 5, firstUse: 4.5 },
    { firstUse: 5 },
  ]);
  expect(pausedFrame.annotationCutInputs).toBeUndefined();
  expect(pausedFrame.sceneResources.gpuPrograms).toHaveLength(3);
  expect(pausedFrame.sceneResources.gpuPrograms).toEqual(
    expect.arrayContaining([
      { kind: 'source-filter', key: expect.any(Object), firstUse: 4.5, includeBloom: false },
      {
        kind: 'transition',
        key: expect.any(Object),
        firstUse: 4.5,
        selection: createGlTransitionSelection('DefocusBlur')!,
      },
      {
        kind: 'transition',
        key: expect.any(Object),
        firstUse: 5.5,
        selection: createGlTransitionSelection('BowTie')!,
      },
    ])
  );
  expect(pausedFrame.sceneResources.styleMaterials).toEqual([{ sliceIndex: 0, firstUse: 4.5 }]);
  f.input.playing = true;
  const playing = await render(styled, 2);
  expect(playing).toBe(paused);
  expect(io.renderPresentation.mock.lastCall![1].sceneResources).toBe(pausedFrame.sceneResources);
  expect(paused?.aborted).toBe(false);
  f.input.seekRevision = 2;
  const sought = await render(styled, 3);
  expect(paused?.aborted).toBe(true);
  expect(sought).not.toBe(paused);
  mapRevision = 2;
  const edited = await render(styled, 4);
  expect(sought?.aborted).toBe(true);
  expect(edited).not.toBe(sought);
  const changed = await render({ ...styled, scene: { ...styled.scene } }, 5);
  expect(edited?.aborted).toBe(true);
  expect(changed).not.toBe(edited);
  f.session.dispose();
  expect(changed?.aborted).toBe(true);
});

it('keeps the accepted display clock when a future composition cannot admit additional frames', async () => {
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
  const f = sourceSession();
  let time = 1;
  f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time: 0 };
  f.input.readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: time,
    media: null,
    source: { kind: 'video', mediaTime: time, sourceTime: time, segmentId: 'video:0' },
  });
  f.description.fps = 30;
  f.session.update(f.description, 1, false);
  const prepared = await f.prepare();
  const request = () => ({
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time,
  });
  const render = async (buffered: boolean) => {
    io.renderPresentation.mockResolvedValue({
      canvas: document.createElement('canvas'),
      outputKind: 'gpu-surface',
      renderer: { backend: 'gpu' },
      ...(buffered ? { bufferedPlayback: true } : {}),
      release: vi.fn(),
    });
    const next = request();
    next.time = f.hooks.sampleTime(next);
    const output = await f.hooks.render(prepared.value, f.captured.value, next, f.signal);
    f.hooks.publish(output.value, next, false, next.time);
    output.release();
  };
  try {
    await render(true);
    expect(f.hooks.bufferedDisplayClock?.()).toEqual({ epoch: 1, mapRevision: 1, time, fps: 30 });
    const ready = request();
    ready.time = f.hooks.sampleTime(ready);
    time = ready.time;
    await render(false);
    expect(f.hooks.canBufferPlayback?.()).toBeUndefined();
    expect(f.hooks.bufferedDisplayClock?.()).toEqual({ epoch: 1, mapRevision: 1, time, fps: 30 });
    expect(f.hooks.publicationReady?.(ready, ready.time - 0.001)).toBe(false);
    expect(f.hooks.publicationReady?.(ready, ready.time)).toBe(true);
  } finally {
    prepared.release();
  }
});

it.each(['media-first', 'annotation-first'] as const)(
  'prepares exact accepted frame inputs independently of primary media (%s)',
  async (order) => {
    vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '1');
    const f = sourceSession();
    f.input.cut = { file: new File([], 'clip.webm'), duration: 10, edits: [], time: 0 };
    f.input.readPosition = () => ({
      epoch: 1,
      mapRevision: 1,
      resultTime: 1,
      media: null,
      source: { kind: 'video', mediaTime: 1, sourceTime: 1, segmentId: 'video:0' },
    });
    f.description.fps = 30;
    f.session.update(f.description, 1, false);
    const prepared = await f.prepare();
    const ready = Promise.withResolvers<void>();
    const media = Promise.withResolvers<PreviewSourceLease>();
    const inputs = { ready: ready.promise, prepareGpu: vi.fn(), release: vi.fn(async () => {}) };
    io.prepareFrameInputs.mockReturnValue(inputs);
    f.acquire.mockClear();
    f.acquire.mockReturnValue(media.promise);
    const request = {
      scene: f.description,
      generation: '1',
      quality: 'selected' as const,
      time: 1,
    };
    request.time = f.hooks.sampleTime(request);
    const pending = Promise.resolve(
      f.hooks.capture(prepared.value, request.time, f.signal, request)
    );
    let complete = false;
    void pending.then(
      () => {
        complete = true;
      },
      () => {}
    );
    try {
      expect(io.prepareFrameInputs).toHaveBeenCalledWith(
        prepared.value,
        expect.objectContaining({ resultTime: request.time, firstUse: request.time, fps: 30 }),
        expect.any(AbortSignal)
      );
      await vi.waitFor(() => expect(f.acquire).toHaveBeenCalled());
      if (order === 'media-first') media.resolve(f.lease);
      else ready.resolve();
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      expect(complete).toBe(order === 'media-first');
      media.resolve(f.lease);
      const frame = await pending;
      expect(frame).toHaveProperty('ready', ready.promise);
      ready.resolve();
      if (
        !frame.value ||
        typeof frame.value !== 'object' ||
        'rangeOutput' in frame.value ||
        !('annotationInputs' in frame.value)
      )
        throw new Error('Expected a live frame.');
      expect(frame.value.annotationInputs).toBe(inputs);
      frame.release();
      expect(inputs.release).toHaveBeenCalledOnce();
    } finally {
      ready.resolve();
      media.resolve(f.lease);
      (await pending.catch(() => undefined))?.release();
      prepared.release();
    }
  }
);
