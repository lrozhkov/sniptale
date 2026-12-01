// @vitest-environment jsdom
import type { useReviewCutTransitionProvider } from './cut-transition-preview';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { reviewCutTransitionAt } from '../../features/video/review/cuts';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { reviewPreviewSceneKey } from '../../workflows/video-review/preview-scene';
import * as cameraSources from './webcam-preview';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { afterEach, expect, it, vi } from 'vitest';
import { VideoSample } from 'mediabunny';
import { createManualPresentationOwner } from './preview-presentation-session';
import { ReviewObsoletePresentation } from './preview-presentation';
import type {
  PresentationInput,
  Description,
  ReviewPreviewPresentationStatus,
} from './preview-presentation-state';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import type {
  PreviewSourceProvider,
  PreviewSourceLease,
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
  scheduler: vi.fn<typeof import('./preview-presentation').createReviewPreviewPresentation>(),
  decoded: vi.fn<typeof import('./preview-presentation-frame').captureDecodedReviewPreviewFrame>(),
  legacy: vi.fn<typeof import('./preview-presentation-frame').captureReviewPreviewFrame>(),
  contextLost: vi.fn<(callback: (() => void) | undefined) => void>(),
  disposeRenderer: vi.fn(),
  prepareRenderer: vi.fn<(scene: Description['scene']) => void>(),
  prepareGlTransition: vi.fn(),
  renderPresentation: vi.fn(),
}));
vi.mock('../../workflows/video/preview-source', async (original) => ({
  ...(await original<typeof import('../../workflows/video/preview-source')>()),
  createPreviewSourceProvider: io.provider,
}));
vi.mock('../../workflows/video/preview-html-source', () => ({
  createPreviewHtmlSourceProvider: io.htmlProvider,
}));
vi.mock('./preview-presentation', async (original) => ({
  ...(await original<typeof import('./preview-presentation')>()),
  createReviewPresentationPaintClock: () => ({}),
  createReviewPreviewPresentation: io.scheduler,
}));
vi.mock('./preview-presentation-frame', async (original) => ({
  ...(await original<typeof import('./preview-presentation-frame')>()),
  captureReviewPreviewFrame: io.legacy,
  captureDecodedReviewPreviewFrame: io.decoded,
}));
vi.mock('../../workflows/video-review/render-preview', () => ({
  createReviewPreviewRenderer: (options: { onContextLost?: () => void }) => {
    io.contextLost(options.onContextLost);
    return {
      maximumInFlight: () => 2,
      dispose: io.disposeRenderer,
      prepareGlTransition: io.prepareGlTransition,
      renderPresentation: io.renderPresentation,
      prepare: async (scene: Description['scene']) => {
        io.prepareRenderer(scene);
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
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function sourceSession(
  createProvider?: () => PreviewSourceProvider,
  webcam?: PresentationInput['webcam']
) {
  vi.stubGlobal('VideoDecoder', class {});
  vi.stubGlobal('VideoFrame', class {});
  vi.stubGlobal('navigator', { gpu: {}, userAgent: 'test' });
  io.scheduler.mockReturnValue({ dispose: vi.fn(), invalidate: vi.fn(), update: vi.fn() });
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

it('warms a separate incoming decoder and adopts it only at the mapped source jump', async () => {
  const f = sourceSession();
  const speculative = vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(f.lease);
  const incoming = {
    acquire: speculative,
    dispose: vi.fn(),
    retainSources: vi.fn(),
  };
  io.provider.mockReturnValueOnce(f.provider).mockReturnValueOnce(incoming);
  f.input.cut = {
    file: new File([], 'clip.webm'),
    duration: 20,
    edits: [{ kind: 'cut', id: 'skip', start: 6, end: 10, requestedStart: 6, requestedEnd: 10 }],
    time: 0,
  };
  let time = 5.5;
  f.input.readPosition = () => ({
    epoch: 2,
    mapRevision: 3,
    resultTime: time,
    source: {
      kind: 'video',
      mediaTime: time < 6 ? time : time + 4,
      sourceTime: time < 6 ? time : time + 4,
      segmentId: time < 6 ? 'video:0' : 'video:2',
    },
    media: null,
  });
  const prepared = await f.prepare();
  await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(f.acquire.mock.lastCall?.[0][0]?.time).toBe(5.5);
  expect(speculative.mock.lastCall?.[0][0]?.time).toBe(10);
  expect(f.provider.dispose).not.toHaveBeenCalled();
  let finishOutgoing!: (lease: PreviewSourceLease) => void;
  f.acquire.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOutgoing = resolve;
      })
  );
  const outgoing = f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledTimes(3));
  time = 6;
  const firstIncoming = await f.hooks.capture(prepared.value, f.hooks.sampleTime(), f.signal);
  expect(speculative.mock.lastCall?.[0][0]?.time).toBe(10);
  expect(speculative).toHaveBeenCalledTimes(2);
  expect(f.provider.dispose).not.toHaveBeenCalled();
  finishOutgoing(f.lease);
  (await outgoing).release();
  expect(f.provider.dispose).toHaveBeenCalledOnce();
  firstIncoming.release();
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
  expect(read).toHaveBeenCalledOnce();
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
  const captures = Array.from({ length: 3 }, () => f.hooks.capture(prepared.value, time, f.signal));
  await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledTimes(2));
  finish(f.lease);
  const frames = await Promise.all(captures);
  expect(f.acquire).toHaveBeenCalledTimes(4);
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
        prepared: prepared.value,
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
  cameraFactory.mock.lastCall![3].loaded(11);
  (await f.prepare()).release();
  expect(io.prepareRenderer.mock.lastCall?.[0]).not.toBe(captions);
  expect(io.prepareRenderer.mock.lastCall?.[0].webcamDuration).toBe(11);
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

it('starts shader-only GL warmup for annotated scenes without endpoint assets or blocking frames', async () => {
  const f = sourceSession();
  f.input.scene = {
    ...f.input.scene,
    zoomRegions: [createQuickEditZoomRegion({ id: 'zoom', at: 5.2, duration: 1, endMax: 20 })],
    annotationEffects: {
      lane: { enabled: true, instances: [] },
      snapshots: [],
      segments: [],
    },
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
  f.cut.plans = [glPlan];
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
  const warmGate = Promise.withResolvers<void>();
  let warmSettled = false;
  io.prepareGlTransition.mockReturnValueOnce(false).mockImplementation(() => {
    void warmGate.promise.then(() => {
      warmSettled = true;
    });
    return true;
  });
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
  expect(io.renderPresentation.mock.calls[0]![1].boundary).toBeUndefined();
  expect(io.prepareGlTransition).toHaveBeenCalledTimes(1);
  expect(io.prepareGlTransition).toHaveBeenCalledWith(prepared.value, glPlan.selection, f.signal);

  const admitted = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: 5.02, sourceTime: 5.02 },
    { scene: f.description, generation: '1', quality: 'selected', time: 5.02 },
    f.signal
  );
  admitted.release();
  expect(warmSettled).toBe(false);
  expect(io.renderPresentation.mock.calls[1]![1].boundary).toBeUndefined();
  expect(io.prepareGlTransition).toHaveBeenCalledTimes(2);

  const next = await f.hooks.render(
    prepared.value,
    { ...f.captured.value, fps: 30, resultTime: 5.05, sourceTime: 5.05 },
    { scene: f.description, generation: '1', quality: 'selected', time: 5.05 },
    f.signal
  );
  next.release();
  expect(warmSettled).toBe(false);
  expect(io.renderPresentation.mock.calls[2]![1].boundary).toBeUndefined();
  expect(io.prepareGlTransition).toHaveBeenCalledTimes(2);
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
  expect(io.renderPresentation.mock.calls[3]![1].boundary).toBeUndefined();
  expect(io.prepareGlTransition).toHaveBeenCalledTimes(2);
  warmGate.resolve();
  prepared.release();
});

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
  const cutStart = 6 - holdDuration;
  const heldFrame = cutStart - 0.04;
  const glPlan = {
    id: 'gl-cut',
    type: 'gl' as const,
    easing: 'LINEAR' as const,
    selection: createGlTransitionSelection(options?.transitionName ?? 'DefocusBlur')!,
    seam: 6,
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
    const incomingSegment = resultTime >= 6;
    const sourceTime = incomingSegment ? resultTime + 4 : resultTime;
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

it.each([
  { duration: 0.25, time: 5.92, beforeHold: false },
  { duration: 0.04, time: 5.975, beforeHold: true },
])(
  'keeps publishing the live Defocus transition during a $duration second hold',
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
    expect(f.hooks.sampleTime(request)).toBe(time);
    const captured = await f.hooks.capture(prepared.value, time, f.signal);
    expect(incoming.acquire).toHaveBeenCalledOnce();
    const rendered = await f.hooks.render(
      prepared.value,
      { ...f.captured.value, fps: 30, resultTime: time, sourceTime: heldFrame },
      request,
      f.signal
    );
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

it('keeps non-Defocus GL seams on the original deadline cadence', async () => {
  const crumple = await defocusSeamFixture({ transitionName: 'Crumple' });
  crumple.setLive(5.93);
  const lateCrumple = {
    scene: crumple.f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  expect(crumple.f.hooks.sampleTime(lateCrumple)).toBeCloseTo(6 - 2 / 30, 10);
  crumple.prepared.release();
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
] as const)('falls back to the original Defocus deadline when %s', async (mode) => {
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
  setLive(5.93);
  const request = {
    scene: f.description,
    generation: '1',
    quality: 'selected' as const,
    time: 5.93,
  };
  const sampled = f.hooks.sampleTime(request);
  if (mode === 'missing-frames') expect(sampled).toBe(5.93);
  else expect(sampled).toBeCloseTo(6 - 2 / 30, 10);
  expect(sampled).toBeLessThan(6);
  expect(initialCanvas.dataset['previewFront']).toBe('true');
  pendingGate.resolve(null);
  prepared.release();
});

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

it('refuses decoded GPU surface lease when source falls back to HTML or webcam is enabled', async () => {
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
  if (mode === 'demand')
    Object.defineProperty(f.video, 'duration', { configurable: true, value: 20 });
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
  setLive(5.93);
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
