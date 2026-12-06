// @vitest-environment jsdom
import * as canonicalProvider from '../../workflows/video/preview-source';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { buildReviewCameraTimeMap } from '../../features/video/review/timeline';
import { projectReviewWebcam } from '../../features/video/review/timeline-placement';
import type { createReviewWebcamPlayback } from './webcam-playback';
import { createReviewWebcamPreviewSource, mountReviewWebcamPreview } from './webcam-preview';

type Playback = Parameters<typeof createReviewWebcamPlayback>[0];
const mocks = vi.hoisted(() => ({
  recover: vi.fn(),
  read: vi.fn<(id: string) => Promise<Blob | null>>(),
  cadence:
    vi.fn<
      (blob: Blob, signal: AbortSignal) => Promise<{ duration: number; frameDuration: number }>
    >(),
  playback: vi.fn<(args: Playback) => () => void>(),
  draw: vi.fn(),
  stop: vi.fn(),
  createUrl: vi.fn(),
  revokeUrl: vi.fn(),
}));
const packets = vi.hoisted(() => ({
  lookup: vi.fn<(time: number) => Promise<{ timestamp: number } | null>>(),
  dispose: vi.fn(),
  first: vi.fn<() => Promise<number>>(),
  config: vi.fn<() => Promise<VideoDecoderConfig>>(),
  copy: vi.fn<VideoFrame['copyTo']>(),
}));
vi.mock('mediabunny', async (original) => ({
  ...(await original<typeof import('mediabunny')>()),
  Input: class {
    async getPrimaryVideoTrack() {
      return {
        getFirstTimestamp: packets.first,
        getDecoderConfig: packets.config,
        getTimeResolution: async () => 1_000_000,
        computePacketStats: async () => ({ averagePacketRate: 10 }),
      };
    }
    dispose = packets.dispose;
  },
  EncodedPacketSink: class {
    getPacket(time: number) {
      return packets.lookup(time);
    }
  },
}));
vi.mock('../../composition/persistence/projects/asset-publication', () => ({
  recoverProjectMediaPublications: mocks.recover,
}));
vi.mock('../../workflows/video-review/asset-bytes', () => ({
  resolveReviewAssetBytes: mocks.read,
}));
vi.mock('../../workflows/video-review/render-webcam', () => ({
  drawReviewWebcam: mocks.draw,
  inspectReviewWebcamMetadata: mocks.cadence,
}));
vi.mock('./webcam-playback', () => ({ createReviewWebcamPlayback: mocks.playback }));
let loaded: HTMLMediaElement[];
let cleanups: Set<() => void>;
beforeEach(() => {
  vi.resetAllMocks();
  packets.lookup.mockResolvedValue({ timestamp: 0.4 });
  packets.first.mockResolvedValue(0);
  packets.config.mockResolvedValue({ codec: 'vp09.00.10.08' });
  packets.copy.mockResolvedValue([
    { offset: 0, stride: 100 },
    { offset: 10_000, stride: 50 },
    { offset: 12_500, stride: 50 },
  ]);
  loaded = [];
  cleanups = new Set();
  mocks.read.mockResolvedValue(new Blob(['camera']));
  mocks.cadence.mockResolvedValue({ duration: 10, frameDuration: 0.1 });
  mocks.playback.mockReturnValue(mocks.stop);
  mocks.createUrl.mockReturnValue('blob:camera');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = mocks.createUrl;
      static revokeObjectURL = mocks.revokeUrl;
    }
  );
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (
    this: HTMLMediaElement
  ) {
    loaded.push(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup() {
  const settings = createQuickEditWebcam(
    'project-asset:camera',
    { width: 100, height: 100 },
    { width: 160, height: 90 }
  );
  const canvas = document.createElement('canvas');
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(canvas, 'getContext').mockReturnValue(context);
  const view = { canvas, output: { width: 160, height: 90 }, settings, placement: undefined };
  const events = { ready: vi.fn(), loaded: vi.fn(), failed: vi.fn(), evidenceChanged: vi.fn() };
  const cleanup = mountReviewWebcamPreview(
    document.createElement('video'),
    settings.assetId,
    () => view,
    events
  );
  cleanups.add(cleanup);
  return {
    view,
    events,
    context,
    dispose: () => {
      cleanup();
      cleanups.delete(cleanup);
    },
  };
}
async function camera(duration = 10) {
  await vi.waitFor(() => expect(loaded.length).toBeGreaterThan(0));
  const node = loaded[0];
  if (!(node instanceof HTMLVideoElement)) throw new Error('Expected camera decoder');
  Object.defineProperties(node, {
    duration: { value: duration },
    videoWidth: { value: 100 },
    videoHeight: { value: 100 },
  });
  return node;
}

it('uses metadata cadence, invalidates paused paint on settings/geometry and releases the decoder', async () => {
  const { view, events, context, dispose } = setup();
  const node = await camera();
  node.dispatchEvent(new Event('loadedmetadata'));
  expect(events.loaded).toHaveBeenCalledWith(10);
  const playback = mocks.playback.mock.calls[0]![0];
  expect(playback.frameDuration).toBe(0.1);
  const frame = {
    time: 1,
    placement: view.settings.placement,
    representedMediaTime: 1,
    generation: 1,
    tolerance: 0.2,
    acceptedAt: 0,
  };
  playback.paint(frame);
  playback.paint(frame);
  expect(mocks.draw).toHaveBeenCalledTimes(1);
  view.output = { width: 320, height: 180 };
  playback.paint(frame);
  view.settings = { ...view.settings, mirrored: true };
  expect(playback.settings()).toBe(view.settings);
  playback.paint(frame);
  expect(mocks.draw).toHaveBeenCalledTimes(3);
  playback.paint(null);
  expect(events.ready).toHaveBeenLastCalledWith(false);
  expect(context.clearRect).toHaveBeenCalledTimes(4);
  dispose();
  expect(mocks.stop).toHaveBeenCalledOnce();
  expect(mocks.revokeUrl).toHaveBeenCalledWith('blob:camera');
  expect(node.hasAttribute('src')).toBe(false);
  playback.paint(frame);
  expect(mocks.draw).toHaveBeenCalledTimes(3);
  node.dispatchEvent(new Event('error'));
  expect(events.failed).not.toHaveBeenCalled();
});

it('ignores late acquisition after disposal without allocating a URL', async () => {
  let release!: (blob: Blob | null) => void;
  mocks.read.mockReturnValue(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const { dispose, events } = setup();
  dispose();
  release(new Blob(['camera']));
  await Promise.resolve();
  await Promise.resolve();
  expect(mocks.cadence).not.toHaveBeenCalled();
  expect(mocks.createUrl).not.toHaveBeenCalled();
  expect(events.failed).not.toHaveBeenCalled();
});

it.each(['missing', 'metadata'] as const)(
  'reports %s resource failure without starting playback',
  async (failure) => {
    if (failure === 'missing') mocks.read.mockResolvedValue(null);
    else mocks.cadence.mockRejectedValue(new Error('metadata unavailable'));
    const { events } = setup();
    await vi.waitFor(() => expect(events.failed).toHaveBeenCalledOnce());
    expect(mocks.playback).not.toHaveBeenCalled();
    expect(mocks.createUrl).not.toHaveBeenCalled();
  }
);

it('keeps ordinary missing-byte preview loading write-free', async () => {
  mocks.read.mockResolvedValue(null);
  const { events } = setup();
  await vi.waitFor(() => expect(events.failed).toHaveBeenCalledOnce());
  expect(mocks.recover).not.toHaveBeenCalled();
});

function manualSetup() {
  const settings = createQuickEditWebcam(
    'project-asset:camera',
    { width: 100, height: 100 },
    { width: 160, height: 90 }
  );
  const main = document.createElement('video');
  const events = { ready: vi.fn(), loaded: vi.fn(), failed: vi.fn(), evidenceChanged: vi.fn() };
  const source = createReviewWebcamPreviewSource(main, settings.assetId, () => settings, events);
  cleanups.add(source.dispose);
  const reservations: Array<{ role: string; bytes: number; release: ReturnType<typeof vi.fn> }> =
    [];
  const resources = {
    canvas: vi.fn(),
    bytes: vi.fn((role: string, bytes: number) => {
      const lease = { role, bytes, release: vi.fn() };
      reservations.push(lease);
      return lease;
    }),
  };
  return { source, main, settings, events, resources, reservations };
}
function fakeFrames(
  format: VideoPixelFormat = 'RGBA',
  colorSpace: VideoColorSpaceInit = {
    matrix: 'bt709',
    primaries: 'bt709',
    transfer: 'bt709',
    fullRange: false,
  }
) {
  const instances: FakeFrame[] = [];
  let timestamp = 0;
  class FakeFrame {
    format = format;
    codedWidth = 100;
    codedHeight = 100;
    duration = 100_000;
    colorSpace = colorSpace;
    visibleRect = new DOMRect(0, 0, 100, 100);
    copyTo = packets.copy;
    timestamp: number;
    displayWidth = 100;
    displayHeight = 100;
    allocationSize() {
      return 60000;
    }
    close = vi.fn();
    constructor(
      _source: CanvasImageSource,
      options?: VideoFrameInit & Partial<VideoFrameBufferInit>
    ) {
      if (_source instanceof FakeFrame) expect(options?.timestamp).toBe(_source.timestamp);
      else if (_source instanceof Uint8Array) expect(options?.timestamp).toBeDefined();
      else expect(options).toBeUndefined();
      this.timestamp = options?.timestamp ?? timestamp;
      this.format = options?.format ?? (_source instanceof FakeFrame ? _source.format : format);
      this.colorSpace =
        options?.colorSpace ?? (_source instanceof FakeFrame ? _source.colorSpace : colorSpace);
      instances.push(this);
    }
    clone() {
      const copy = new FakeFrame(document.createElement('canvas'));
      copy.timestamp = this.timestamp;
      return copy;
    }
  }
  vi.stubGlobal('VideoFrame', FakeFrame);
  return {
    instances,
    timestamp(value: number) {
      timestamp = value;
    },
  };
}
async function admitManual(state: ReturnType<typeof manualSetup>, duration = 10) {
  const node = await camera(duration);
  Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
  node.dispatchEvent(new Event('loadedmetadata'));
  const playback = mocks.playback.mock.calls[0]![0];
  playback.paint({
    time: 0,
    placement: state.settings.placement,
    representedMediaTime: 0,
    generation: 2,
    tolerance: 0.2,
    acceptedAt: performance.now(),
  });
  return { node, playback };
}

it.each([10, Infinity])(
  'captures admitted timestamps and releases leases with native duration %s',
  async (duration) => {
    const frames = fakeFrames();
    const state = manualSetup();
    const { playback } = await admitManual(state, duration);
    expect(loaded).toHaveLength(1);
    expect(mocks.draw).not.toHaveBeenCalled();
    expect(frames.instances).toHaveLength(0);
    frames.timestamp(10000);
    const capture = state.source.captureAccepted({ generation: 2 }, state.resources);
    expect(capture.status).toBe('ready');
    if (capture.status !== 'ready') throw new Error('Expected admitted frame');
    expect(capture.frame.representedMediaTime).toBe(0.01);
    expect(capture.frame.drawable.videoFrame?.()).toBe(frames.instances[1]);
    expect(frames.instances[1]!.close).not.toHaveBeenCalled();
    const drawImage = vi.fn();
    const context = { drawImage } as unknown as CanvasRenderingContext2D;
    frames.timestamp(900000);
    capture.frame.drawable.draw(context, 0, 0, 100, 100);
    expect(drawImage.mock.calls[0]![0].timestamp).toBe(10000);
    expect(state.reservations.map(({ role, bytes }) => ({ role, bytes }))).toEqual([
      { role: 'webcam.retained', bytes: 60000 },
      { role: 'webcam.active', bytes: 60000 },
    ]);
    capture.frame.release();
    capture.frame.release();
    expect(frames.instances[1]!.close).toHaveBeenCalledOnce();
    playback.paint(null);
    expect(frames.instances[0]!.close).toHaveBeenCalledOnce();
    expect(state.reservations.every((entry) => entry.release.mock.calls.length === 1)).toBe(true);
  }
);

it('retains immutable camera pixels through brief underflow and clears them on seek or expiry', async () => {
  const frames = fakeFrames();
  const state = manualSetup();
  const { node } = await admitManual(state);
  vi.spyOn(performance, 'now').mockReturnValue(0);
  mocks.playback.mock.calls[0]![0].paint({
    time: 0,
    placement: state.settings.placement,
    representedMediaTime: 0,
    generation: 2,
    tolerance: 0.2,
    acceptedAt: 0,
  });
  const first = state.source.captureAccepted({}, state.resources);
  if (first.status !== 'ready') throw new Error('Expected admitted frame');
  first.frame.release();
  Object.defineProperty(state.main, 'paused', { configurable: true, value: false });
  Object.defineProperty(node, 'readyState', { configurable: true, value: 1 });
  state.main.currentTime = 0.1;
  frames.timestamp(100000);
  vi.spyOn(performance, 'now').mockReturnValue(100);
  const bridge = state.source.captureAccepted({}, state.resources);
  if (bridge.status !== 'ready') throw new Error('Expected retained frame');
  expect(bridge.frame.representedMediaTime).toBe(0);
  bridge.frame.release();
  vi.spyOn(performance, 'now').mockReturnValue(251);
  expect(state.source.captureAccepted({}, state.resources).status).toBe('unavailable');
  expect(frames.instances[0]!.close).toHaveBeenCalledOnce();
});

it('rejects mismatched capture timestamps and stale generations without leaking snapshots', async () => {
  const frames = fakeFrames();
  const state = manualSetup();
  await admitManual(state);
  expect(state.source.captureAccepted({ generation: 1 }, state.resources).status).toBe(
    'unavailable'
  );
  expect(frames.instances).toHaveLength(0);
  frames.timestamp(3000000);
  expect(state.source.captureAccepted({}, state.resources).status).toBe('unavailable');
  expect(frames.instances[0]!.close).toHaveBeenCalledOnce();
  expect(state.reservations).toHaveLength(0);
});

it('reports capture failure without reserving storage when the browser constructor fails', async () => {
  const state = manualSetup();
  await admitManual(state);
  vi.stubGlobal(
    'VideoFrame',
    class {
      constructor() {
        throw new Error('capture failed');
      }
    }
  );
  expect(state.source.captureAccepted({}, state.resources).status).toBe('failed');
  expect(state.events.failed).toHaveBeenCalledOnce();
  expect(state.reservations).toHaveLength(0);
});

it('clears retained pixels on admission invalidation and keeps an active caller lease independent', async () => {
  const frames = fakeFrames();
  const state = manualSetup();
  const { playback } = await admitManual(state);
  const listener = vi.fn();
  const unsubscribe = state.source.subscribeAdmission(listener);
  const result = state.source.captureAccepted({}, state.resources);
  if (result.status !== 'ready') throw new Error('Expected admitted frame');
  playback.paint(null);
  expect(listener).toHaveBeenLastCalledWith(null);
  expect(frames.instances[0]!.close).toHaveBeenCalledOnce();
  expect(frames.instances[1]!.close).not.toHaveBeenCalled();
  state.source.dispose();
  state.source.dispose();
  result.frame.release();
  expect(frames.instances[1]!.close).toHaveBeenCalledOnce();
  unsubscribe();
  expect(state.source.captureAccepted({}, state.resources).status).toBe('unavailable');
});

it('releases retained pixels when active-clone reservation fails', async () => {
  const frames = fakeFrames();
  const state = manualSetup();
  await admitManual(state);
  const reserve = state.resources.bytes.getMockImplementation()!;
  state.resources.bytes.mockImplementation((role, bytes) => {
    if (role === 'webcam.active') throw new Error('Allocation plan exceeded');
    return reserve(role, bytes);
  });
  expect(state.source.captureAccepted({}, state.resources).status).toBe('failed');
  expect(state.events.failed).toHaveBeenCalledOnce();
  expect(frames.instances[0]!.close).toHaveBeenCalledOnce();
  expect(state.reservations[0]!.release).toHaveBeenCalledOnce();
});

it('loads a recorded WebM whose native duration is Infinity from inspected track metadata', async () => {
  const { events } = setup();
  const node = await camera(Infinity);
  node.dispatchEvent(new Event('loadedmetadata'));
  expect(events.failed).not.toHaveBeenCalled();
  expect(events.loaded).toHaveBeenCalledWith(10);
  expect(mocks.playback.mock.lastCall?.[0]).toMatchObject({ duration: 10 });
});

function canonicalCamera() {
  vi.stubGlobal('VideoDecoder', class {});
  class Frame {
    format = 'RGBA';
    colorSpace = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
    codedWidth = 100;
    codedHeight = 100;
    displayWidth = 100;
    displayHeight = 100;
    timestamp = 400000;
    duration = 200000;
    allocationSize() {
      return 40000;
    }
    close = vi.fn();
    clone() {
      return new Frame();
    }
  }
  vi.stubGlobal('VideoFrame', Frame);
  const frame = new Frame();
  const release = vi.fn();
  const acquire = vi.fn().mockResolvedValue({
    bindings: new Map([
      [
        'camera',
        {
          source: {
            sourceWidth: 100,
            sourceHeight: 100,
            orientation: { rotation: 90, flip: true },
            toVideoFrame: () => frame,
            draw: vi.fn(),
          },
          timestamp: 0.4,
          nextTimestamp: 0.6,
          target: 0.5,
          url: 'blob:camera',
        },
      ],
    ]),
    release,
  });
  const dispose = vi.fn();
  vi.spyOn(canonicalProvider, 'createPreviewSourceProvider').mockReturnValue({
    acquire,
    retainSources: vi.fn(),
    dispose,
  });
  const f = manualSetup();
  f.main.currentTime = 99;
  return { ...f, frame, release, acquire, dispose };
}

it.each(['source', 'result'] as const)(
  'admits buffered capture after hidden predecoding on the %s clock',
  async (domain) => {
    const f = canonicalCamera();
    if (domain === 'result') f.settings.timeDomain = domain;
    f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
    f.settings.offsetSeconds = 0.75;
    const sourceAt = (time: number) => (domain === 'result' ? time + 2 : time);
    await vi.waitFor(() => expect(f.events.loaded).toHaveBeenCalledWith(10));

    f.source.prepareHiddenFrame(f.settings, 1, sourceAt, 0.6);
    expect(f.acquire).not.toHaveBeenCalled();
    f.source.prepareHiddenFrame(f.settings, 1.5, sourceAt, 0.6);
    f.source.prepareHiddenFrame(f.settings, 1.6, sourceAt, 0.6);
    await vi.waitFor(() => expect(f.release).toHaveBeenCalledOnce());

    expect(f.acquire).toHaveBeenCalledOnce();
    expect(f.acquire.mock.calls[0]![0][0].time).toBeCloseTo(domain === 'result' ? 3.15 : 1.15, 2);
    expect(f.events.ready).not.toHaveBeenCalled();
    expect(f.source.canOverlapCapture).toBe(true);
    expect(f.resources.bytes).not.toHaveBeenCalled();
  }
);

it('prepares the first visible camera sample within the planned source lead', async () => {
  const f = canonicalCamera();
  f.settings.timeDomain = 'result';
  f.settings.hiddenRanges = [
    { id: 'initially-hidden', start: 0, end: 2 },
    { id: 'hidden-again', start: 2.1, end: 5 },
  ];
  f.settings.offsetSeconds = 0.75;
  await vi.waitFor(() => expect(f.events.loaded).toHaveBeenCalledWith(10));

  const offer = vi.fn<NonNullable<Parameters<typeof f.source.prepareHiddenFrame>[4]>>();
  f.source.prepareHiddenFrame(f.settings, 1, (time) => time, 1.2, offer);
  expect(f.acquire).not.toHaveBeenCalled();
  const [firstUse, prepare] = offer.mock.calls[0]!;
  expect(firstUse).toBe(2);
  const cancelled = new AbortController();
  cancelled.abort();
  expect(prepare(cancelled.signal)).toBe(false);
  expect(f.acquire).not.toHaveBeenCalled();
  const running = prepare();
  expect(f.acquire).toHaveBeenCalledOnce();
  await running;
  await vi.waitFor(() => expect(f.source.canOverlapCapture).toBe(true));
  expect(f.acquire.mock.calls[0]![0][0].time).toBeCloseTo(1.15, 2);
});

it.each(['missing-binding', 'unsupported'] as const)(
  'refuses buffered capture when hidden predecoding returns %s',
  async (outcome) => {
    const f = canonicalCamera();
    f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
    const lease =
      outcome === 'missing-binding' ? { bindings: new Map(), release: f.release } : null;
    f.acquire.mockResolvedValueOnce(lease);
    await vi.waitFor(() => expect(f.events.loaded).toHaveBeenCalledWith(10));

    f.source.prepareHiddenFrame(f.settings, 1.5, (time) => time, 0.6);
    await f.acquire.mock.results[0]!.value;

    expect(f.release).toHaveBeenCalledTimes(lease ? 1 : 0);
    expect(f.source.canOverlapCapture).toBe(false);
    expect(f.events.ready).not.toHaveBeenCalled();
  }
);

it('releases a late hidden camera frame without enabling buffered capture after seek', async () => {
  const f = canonicalCamera();
  f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
  const lease = await f.acquire.getMockImplementation()!();
  const late = Promise.withResolvers<typeof lease>();
  f.acquire.mockReturnValueOnce(late.promise);
  await vi.waitFor(() => expect(f.events.loaded).toHaveBeenCalledWith(10));

  f.source.prepareHiddenFrame(f.settings, 1.5, (time) => time, 0.6);
  f.main.dispatchEvent(new Event('seeking'));
  late.resolve(lease);
  await vi.waitFor(() => expect(f.release).toHaveBeenCalledOnce());

  expect(f.source.canOverlapCapture).toBe(false);
  expect(f.events.ready).not.toHaveBeenCalled();
});

it.each(['seeking', 'pause'] as const)(
  'cancels the speculative camera interest on %s and ignores its failure',
  async (event) => {
    const f = canonicalCamera();
    f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
    let decline!: (reason: Error) => void;
    f.acquire.mockReturnValueOnce(
      new Promise((_, reject) => {
        decline = reject;
      })
    );
    await vi.waitFor(() => expect(f.events.loaded).toHaveBeenCalledWith(10));

    f.source.prepareHiddenFrame(f.settings, 1.5, (time) => time, 0.6);
    const interest = f.acquire.mock.calls[0]![1];
    expect(interest.aborted).toBe(false);
    f.main.dispatchEvent(new Event(event));
    expect(interest.aborted).toBe(true);
    decline(new Error('speculative decoder did not respond'));

    const frame = await f.source.captureFrame(
      { sourceTime: 2.25, settings: f.settings, playing: true },
      f.resources,
      new AbortController().signal
    );
    expect(f.events.failed).not.toHaveBeenCalled();
    expect(frame.status).toBe('ready');
    if (frame.status === 'ready') frame.frame.release();
  }
);

it('does not warm a retired hidden interest while a visible capture owns the decoder', async () => {
  const f = canonicalCamera();
  f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
  const offer = vi.fn<NonNullable<Parameters<typeof f.source.prepareHiddenFrame>[4]>>();
  const release = Promise.withResolvers<void>();
  const read = f.acquire.getMockImplementation()!;
  f.acquire.mockImplementationOnce(async (...args) => {
    await release.promise;
    return read(...args);
  });
  await vi.waitFor(() => expect(f.events.loaded).toHaveBeenCalledWith(10));
  f.source.prepareHiddenFrame(f.settings, 1.5, (time) => time, 0.6, offer);
  const capture = f.source.captureFrame(
    { sourceTime: 3, settings: f.settings, playing: true },
    f.resources,
    new AbortController().signal
  );
  try {
    await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledOnce());
    expect(offer.mock.calls[0]![1]()).toBe(false);
    expect(f.acquire).toHaveBeenCalledOnce();
  } finally {
    release.resolve();
    const result = await capture;
    if (result.status === 'ready') result.frame.release();
  }
});

it('predecodes again when playback returns to a hidden range after a visible camera frame', async () => {
  const f = canonicalCamera();
  f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
  const first = await f.source.captureFrame(
    { sourceTime: 3, settings: f.settings, playing: true },
    f.resources,
    new AbortController().signal
  );
  if (first.status !== 'ready') throw new Error('Expected initial camera frame');
  first.frame.release();
  f.main.dispatchEvent(new Event('seeking'));
  f.source.prepareHiddenFrame(f.settings, 1.5, (time) => time, 0.6);

  await vi.waitFor(() => expect(f.release).toHaveBeenCalledTimes(2));
  expect(f.acquire.mock.calls[1]![0][0].time).toBeCloseTo(1.9, 2);
  expect(f.events.ready).toHaveBeenCalledOnce();
});

it('selects a canonical camera interval without waiting for HTML metadata or clock', async () => {
  const f = canonicalCamera();
  const { acquire, release, frame } = f;
  expect(f.source.canOverlapCapture).toBe(false);
  const captured = await f.source.captureFrame(
    { sourceTime: 0.5, settings: f.settings, playing: false },
    f.resources,
    new AbortController().signal
  );
  expect(mocks.playback).not.toHaveBeenCalled();
  expect(f.events.loaded).toHaveBeenCalledWith(10);
  expect(acquire.mock.calls[0]![0]).toEqual([
    { id: 'camera', url: 'blob:camera', time: 0.5, rangeStart: 0, rangeEnd: 10 },
  ]);
  expect(captured.status).toBe('ready');
  if (captured.status !== 'ready') throw new Error('Expected camera frame');
  expect(captured.frame.representedMediaTime).toBe(0.4);
  expect(f.source.canOverlapCapture).toBe(true);
  expect(captured.frame.drawable.orientation).toEqual({ rotation: 90, flip: true });
  expect(release).not.toHaveBeenCalled();
  loaded[0]!.dispatchEvent(new Event('loadedmetadata'));
  loaded[0]!.dispatchEvent(new Event('error'));
  expect(f.events.ready).toHaveBeenLastCalledWith(true);
  expect(f.events.failed).not.toHaveBeenCalled();
  const gpu = captured.frame.drawable.videoFrame!();
  f.source.dispose();
  expect(frame.close).not.toHaveBeenCalled();
  expect(vi.mocked(gpu.close)).not.toHaveBeenCalled();
  captured.frame.release();
  captured.frame.release();
  expect(frame.close).toHaveBeenCalledOnce();
  expect(vi.mocked(gpu.close)).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

it('keeps canonical camera decoding sequential while the primary video is held', async () => {
  const f = canonicalCamera();
  const cameraMap = buildReviewCameraTimeMap(10, [
    {
      kind: 'freeze',
      id: 'hold',
      start: 0.5,
      end: 0.5,
      frameTime: 0.5,
      requestedStart: 0.5,
      requestedEnd: 0.5,
      frameDuration: 0.1,
      duration: 1,
      shiftCamera: false,
    },
  ]);
  const settings = projectReviewWebcam(f.settings, cameraMap);
  if (!settings) throw new Error('Expected projected camera settings');
  const capture = async (resultTime: number, playing: boolean) => {
    const request = { sourceTime: 0.5, resultTime, playing, settings };
    const result = await f.source.captureFrame(request, f.resources, new AbortController().signal);
    if (result.status !== 'ready') throw new Error('Expected canonical camera frame');
    result.frame.release();
  };
  expect(f.main.paused).toBe(true);
  await capture(0.5, true);
  await capture(0.54, true);
  await capture(0.14, false);

  expect(f.acquire.mock.calls.map(([demands, , options]) => [demands[0].time, options])).toEqual([
    [0.5, { discontinuity: false }],
    [0.54, { discontinuity: false }],
    [0.14, { discontinuity: true }],
  ]);
});

it.each([false, true])(
  'preserves admitted camera captures with cancellation %s',
  async (cancel) => {
    const f = canonicalCamera();
    const runAcquire = f.acquire.getMockImplementation()!;
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let holding = true;
    let queued: ReturnType<typeof Promise.withResolvers<void>> | undefined;
    f.acquire.mockImplementation(async (...args) => {
      if (!holding) return runAcquire(...args);
      if (f.acquire.mock.calls.length === 1) {
        entered.resolve();
        await release.promise;
        holding = false;
        queued?.resolve();
      } else {
        queued?.reject(new canonicalProvider.PreviewSourceSupersededError());
        const current = Promise.withResolvers<void>();
        queued = current;
        await current.promise;
      }
      return runAcquire(...args);
    });
    const capture = (time: number, signal = new AbortController().signal) =>
      f.source.captureFrame(
        { sourceTime: time, resultTime: time, settings: f.settings, playing: true },
        f.resources,
        signal
      );
    const first = capture(0.5);
    await entered.promise;
    const second = new AbortController();
    const captures = [first, capture(0.6, second.signal), capture(0.7)];
    const settled = Promise.allSettled(captures);
    await Promise.resolve();
    if (cancel) second.abort();
    release.resolve();
    const results = await settled;
    for (const result of results)
      if (result.status === 'fulfilled' && result.value.status === 'ready')
        result.value.frame.release();
    expect(
      results.map((result) =>
        result.status === 'fulfilled' ? result.value.status : result.reason.name
      )
    ).toEqual(['ready', cancel ? 'AbortError' : 'ready', 'ready']);
    expect(f.acquire.mock.calls.map(([demands]) => demands[0].time)).toEqual(
      cancel ? [0.5, 0.7] : [0.5, 0.6, 0.7]
    );
    expect(f.events.failed).not.toHaveBeenCalled();
  }
);

it.each(['ready', 'outgoing failure', 'seek', 'unavailable', 'late', 'changed settings'] as const)(
  'hands off the camera cut while the staged input is %s',
  async (operation) => {
    const f = canonicalCamera();
    f.settings.offsetSeconds = 0.75;
    let settings = f.settings;
    const capture = (sourceTime: number, resultTime: number, liveResultTime = resultTime) =>
      f.source.captureFrame(
        { sourceTime, resultTime, liveResultTime, settings, playing: true },
        f.resources,
        new AbortController().signal
      );
    const initial = await capture(1.25, 1.25);
    if (initial.status !== 'ready') throw new Error('Expected the outgoing camera frame');
    initial.frame.release();
    const lease = await f.acquire.mock.results[0]!.value;
    const binding = lease.bindings.get('camera')!;
    const stagedLease = {
      bindings: new Map([['camera', { ...binding, timestamp: 2.5 }]]),
      release: vi.fn(),
    };
    const pending = Promise.withResolvers<typeof stagedLease | null>();
    const future = {
      acquire: vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(stagedLease),
      retainSources: vi.fn(),
      dispose: vi.fn(),
    };
    vi.mocked(canonicalProvider.createPreviewSourceProvider).mockReturnValueOnce(future);
    const stage = new AbortController();
    f.source.prepareIncomingFrame(f.settings, 3.25, 1.4, stage.signal);
    expect(future.acquire.mock.calls[0]![0][0].time).toBe(2.5);

    if (operation === 'ready' || operation === 'outgoing failure') {
      pending.resolve(stagedLease);
      await vi.waitFor(() => expect(stagedLease.release).toHaveBeenCalledOnce());
      const lateOutgoing = Promise.withResolvers<typeof lease>();
      f.acquire.mockReturnValueOnce(lateOutgoing.promise);
      const outgoing = capture(1.35, 1.35);
      await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledTimes(2));
      expect(f.source.canStageIncomingFrame(settings, 1.4)).toBe(true);
      expect(f.source.canStageIncomingFrame(settings, 1.5)).toBe(false);
      const ahead = await capture(3.25, 1.4, 1.35);
      if (ahead.status !== 'ready') throw new Error('Expected the staged camera frame');
      expect(ahead.frame.representedMediaTime).toBe(2.5);
      ahead.frame.release();
      const before = capture(1.36, 1.36);
      const incoming = await capture(3.25, 1.4);
      if (incoming.status !== 'ready') throw new Error('Expected the incoming camera frame');
      expect(incoming.frame.representedMediaTime).toBe(2.5);
      expect(future.acquire).toHaveBeenCalledTimes(3);
      expect(f.dispose).not.toHaveBeenCalled();
      stage.abort();
      expect(future.dispose).not.toHaveBeenCalled();
      expect(f.source.canStageIncomingFrame(settings, 1.4)).toBe(true);
      incoming.frame.release();
      if (operation === 'outgoing failure') {
        lateOutgoing.reject(new Error('Outgoing decoder failed'));
        expect(await outgoing).toEqual({ status: 'unavailable' });
      } else {
        lateOutgoing.resolve(lease);
        const previous = await outgoing;
        if (previous.status !== 'ready') throw new Error('Expected the earlier camera frame');
        expect(previous.frame.representedMediaTime).toBe(0.4);
        previous.frame.release();
      }
      const previous = await before;
      if (previous.status !== 'ready') throw new Error('Expected the outgoing camera frame');
      expect(previous.frame.representedMediaTime).toBe(0.4);
      previous.frame.release();
      expect(f.dispose).toHaveBeenCalledOnce();
    } else {
      if (operation === 'seek') stage.abort();
      if (operation === 'unavailable') {
        pending.resolve(null);
        await vi.waitFor(() => expect(future.dispose).toHaveBeenCalledOnce());
      }
      if (operation === 'changed settings') {
        pending.resolve(stagedLease);
        await vi.waitFor(() => expect(stagedLease.release).toHaveBeenCalledOnce());
        settings = { ...settings, offsetSeconds: 1 };
      }
      const continued = await capture(3.25, 1.4);
      if (continued.status !== 'ready') throw new Error('Expected the original camera route');
      expect(f.acquire.mock.lastCall![0][0].time).toBe(3.25 - settings.offsetSeconds);
      expect(future.acquire).toHaveBeenCalledOnce();
      expect(future.dispose).toHaveBeenCalledOnce();
      expect(f.dispose).not.toHaveBeenCalled();
      continued.frame.release();
      if (operation === 'seek' || operation === 'late') {
        pending.resolve(stagedLease);
        await vi.waitFor(() => expect(stagedLease.release).toHaveBeenCalledOnce());
      }
    }
    expect(f.events.failed).not.toHaveBeenCalled();
    f.source.dispose();
  }
);

it('keeps the staged camera decoder through admitted reads when preparation ends', async () => {
  const f = canonicalCamera();
  const capture = (sourceTime: number, resultTime: number, liveResultTime = resultTime) =>
    f.source.captureFrame(
      { sourceTime, resultTime, liveResultTime, settings: f.settings, playing: true },
      f.resources,
      new AbortController().signal
    );
  const initial = await capture(0.5, 0.5);
  if (initial.status !== 'ready') throw new Error('Expected the current camera frame');
  initial.frame.release();
  const lease = await f.acquire.mock.results[0]!.value;
  const held = Promise.withResolvers<typeof lease>();
  const staged = {
    acquire: vi
      .fn()
      .mockResolvedValueOnce(lease)
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue(lease),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  vi.mocked(canonicalProvider.createPreviewSourceProvider).mockReturnValueOnce(staged);
  const preparation = new AbortController();
  await f.source.prepareIncomingFrame(f.settings, 2, 1, preparation.signal);
  const first = capture(2, 1, 0.95);
  await vi.waitFor(() => expect(staged.acquire).toHaveBeenCalledTimes(2));
  const second = capture(2.04, 1.04, 0.96);
  const captures = Promise.all([first, second]);
  await Promise.resolve();
  preparation.abort();
  const disposedDuringReads = staged.dispose.mock.calls.length;
  held.resolve(lease);
  for (const result of await captures) {
    expect(result.status).toBe('ready');
    if (result.status === 'ready') result.frame.release();
  }
  expect(disposedDuringReads).toBe(0);
  expect(staged.acquire.mock.calls.map(([demands]) => demands[0].time)).toEqual([2, 2, 2.04]);
  expect(staged.dispose).toHaveBeenCalledOnce();
  expect(f.events.failed).not.toHaveBeenCalled();
});

it.each(['abort', 'dispose'] as const)(
  'releases late canonical camera after %s',
  async (operation) => {
    const f = canonicalCamera();
    const gate = Promise.withResolvers<Awaited<ReturnType<typeof f.acquire>>>();
    const late = { bindings: new Map(), release: vi.fn() };
    f.acquire.mockReturnValueOnce(gate.promise);
    const controller = new AbortController();
    const pending = f.source.captureFrame(
      { sourceTime: 0.5, settings: f.settings, playing: false },
      f.resources,
      controller.signal
    );
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledOnce());
    if (operation === 'abort') controller.abort();
    else f.source.dispose();
    gate.resolve(late);
    await rejected;
    expect(late.release).toHaveBeenCalledOnce();
    expect(f.reservations).toHaveLength(0);
    expect(f.events.failed).not.toHaveBeenCalled();
  }
);

it('freezes camera settings and crop while metadata is pending', async () => {
  const read = Promise.withResolvers<Blob | null>();
  mocks.read.mockReturnValueOnce(read.promise);
  const f = canonicalCamera();
  f.settings.offsetSeconds = 0.25;
  const placement = { ...f.settings.placement, x: 0.2 };
  const crop = { zoom: 2, panX: 0.1, panY: 0.2 };
  const pending = f.source.captureFrame(
    { sourceTime: 0.75, settings: f.settings, playing: false, placement, crop },
    f.resources,
    new AbortController().signal
  );
  f.main.currentTime = 99;
  f.settings.offsetSeconds = 9;
  placement.x = 0.8;
  crop.zoom = 3;
  read.resolve(new Blob(['camera']));
  const result = await pending;
  expect(f.acquire.mock.calls[0]![0][0].time).toBe(0.5);
  if (result.status !== 'ready') throw new Error('Expected camera');
  expect(result.frame.placement.x).toBe(0.2);
  expect(result.frame.crop?.zoom).toBe(2);
  result.frame.release();
});

it.each(['EOF', 'negative', 'hidden', 'disabled'] as const)(
  'hides canonical camera at %s',
  async (kind) => {
    const f = canonicalCamera();
    if (kind === 'hidden') f.settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 1 }];
    if (kind === 'disabled') f.settings.enabled = false;
    const result = await f.source.captureFrame(
      {
        sourceTime: kind === 'EOF' ? 10 : 0.5,
        settings: { ...f.settings, offsetSeconds: kind === 'negative' ? 1 : 0 },
        playing: false,
      },
      f.resources,
      new AbortController().signal
    );
    expect(result.status).toBe('hidden');
    expect(f.acquire).not.toHaveBeenCalled();
    expect(f.events.ready).toHaveBeenLastCalledWith(false);
  }
);

it.each(['decode', 'missing-binding', 'invalid-frame'] as const)(
  'rejects canonical camera %s without HTML fallback',
  async (kind) => {
    const f = canonicalCamera();
    if (kind === 'decode') f.acquire.mockRejectedValueOnce(new Error('decode failed'));
    if (kind === 'missing-binding')
      f.acquire.mockResolvedValueOnce({ bindings: new Map(), release: f.release });
    if (kind === 'invalid-frame') vi.spyOn(f.frame, 'allocationSize').mockReturnValue(0);
    await expect(
      f.source.captureFrame(
        { sourceTime: 0.5, settings: f.settings, playing: false },
        f.resources,
        new AbortController().signal
      )
    ).rejects.toThrow();
    expect(mocks.playback).not.toHaveBeenCalled();
    expect(f.events.failed).toHaveBeenCalledOnce();
    if (kind !== 'decode') expect(f.release).toHaveBeenCalledOnce();
    if (kind === 'invalid-frame') expect(f.frame.close).toHaveBeenCalledOnce();
  }
);

it('starts HTML compatibility only after actual canonical unsupported', async () => {
  const f = canonicalCamera();
  f.acquire.mockResolvedValueOnce(null);
  const result = await f.source.captureFrame(
    { sourceTime: 0.5, settings: f.settings, playing: false },
    f.resources,
    new AbortController().signal
  );
  expect(result.status).toBe('unavailable');
  expect(f.events.evidenceChanged).toHaveBeenCalledOnce();
  expect(f.source.canOverlapCapture).toBe(false);
  const node = await camera();
  node.dispatchEvent(new Event('loadedmetadata'));
  expect(mocks.playback).toHaveBeenCalledOnce();
  Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
  mocks.playback.mock.lastCall![0].paint({
    time: 0.5,
    placement: f.settings.placement,
    representedMediaTime: 0.4,
    generation: 2,
    tolerance: 0.2,
    acceptedAt: performance.now(),
  });
  const compatible = await f.source.captureFrame(
    { sourceTime: 0.5, settings: f.settings, playing: false },
    f.resources,
    new AbortController().signal
  );
  expect(compatible.status).toBe('ready');
  if (compatible.status !== 'ready') throw new Error('Expected compatibility camera');
  compatible.frame.release();
  expect(f.source.canOverlapCapture).toBe(false);
  expect(f.acquire).toHaveBeenCalledOnce();
  expect(f.events.failed).not.toHaveBeenCalled();
});

it.each([
  { packet: 1, admitted: true, expected: 'unavailable' },
  { packet: 0.9, admitted: false, expected: 'ready' },
] as const)(
  'checks unsupported camera membership at1.02 with packetPTS$packet and legacy admission$admitted',
  async ({ packet, admitted, expected }) => {
    const f = canonicalCamera();
    f.acquire.mockResolvedValue(null);
    const frames = fakeFrames();
    frames.timestamp(900_000);
    const node = await camera();
    Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
    Object.defineProperty(f.main, 'paused', { configurable: true, value: false });
    f.main.currentTime = 1.02;
    const request = { sourceTime: 1.02, settings: f.settings, playing: true };
    await f.source.captureFrame(request, f.resources, new AbortController().signal);
    const playback = mocks.playback.mock.lastCall![0];
    playback.paint(
      admitted
        ? {
            time: 0.9,
            representedMediaTime: 0.9,
            placement: f.settings.placement,
            generation: 1,
            tolerance: 0.2,
            acceptedAt: performance.now(),
          }
        : null
    );
    packets.lookup.mockResolvedValue({ timestamp: packet });
    const result = await f.source.captureFrame(request, f.resources, new AbortController().signal);
    expect(result.status).toBe(expected);
    if (result.status === 'ready') {
      expect(result.frame.representedMediaTime).toBe(0.9);
      result.frame.release();
    }
  }
);

async function htmlCamera(timestamp: number) {
  const f = canonicalCamera();
  f.acquire.mockResolvedValue(null);
  const frames = fakeFrames();
  frames.timestamp(timestamp);
  const node = await camera();
  Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
  const capture = (time: number, signal = new AbortController().signal) =>
    f.source.captureFrame(
      { sourceTime: time, settings: f.settings, playing: false },
      f.resources,
      signal
    );
  return { ...f, frames, node, capture };
}

it('normalizes only inferred VP8 camera color before GPU borrowing, retaining native PTS', async () => {
  const f = canonicalCamera();
  f.acquire.mockResolvedValue(null);
  const frames = fakeFrames('I420', {
    primaries: 'smpte170m',
    transfer: 'smpte170m',
    matrix: 'smpte170m',
    fullRange: false,
  });
  frames.timestamp(900_000);
  packets.config.mockResolvedValue({ codec: 'vp8', colorSpace: {} });
  packets.lookup.mockResolvedValue({ timestamp: 0.9 });
  const node = await camera();
  Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
  const result = await f.source.captureFrame(
    { sourceTime: 1.02, settings: f.settings, playing: false },
    f.resources,
    new AbortController().signal
  );
  if (result.status !== 'ready') throw new Error('Expected verified VP8 camera');
  expect(result.frame.drawable.videoFrame?.().colorSpace).toMatchObject({
    primaries: 'bt709',
    transfer: 'bt709',
    matrix: 'smpte170m',
    fullRange: false,
  });
  expect(result.frame.representedMediaTime).toBe(0.9);
  expect(packets.copy).toHaveBeenCalledOnce();
  result.frame.release();
  for (const frame of frames.instances) expect(frame.close).toHaveBeenCalledOnce();
  for (const lease of f.reservations) expect(lease.release).toHaveBeenCalledOnce();
});

it.each(['explicit', 'conforming', 'other-codec'] as const)(
  'does not copy %s HTML camera color',
  async (mode) => {
    const f = canonicalCamera();
    f.acquire.mockResolvedValue(null);
    const colorSpace =
      mode === 'explicit'
        ? {
            primaries: 'smpte170m' as const,
            transfer: 'smpte170m' as const,
            matrix: 'smpte170m' as const,
            fullRange: false,
          }
        : {
            primaries: 'bt709' as const,
            transfer: 'bt709' as const,
            matrix: 'smpte170m' as const,
            fullRange: false,
          };
    const frames = fakeFrames('I420', colorSpace);
    frames.timestamp(900_000);
    packets.config.mockResolvedValue({
      codec: mode === 'other-codec' ? 'avc1.42001e' : 'vp8',
      ...(mode === 'explicit' ? { colorSpace } : {}),
    });
    packets.lookup.mockResolvedValue({ timestamp: 0.9 });
    const node = await camera();
    Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
    const result = await f.source.captureFrame(
      { sourceTime: 1.02, settings: f.settings, playing: false },
      f.resources,
      new AbortController().signal
    );
    if (result.status !== 'ready') throw new Error('Expected verified camera');
    expect(result.frame.drawable.videoFrame?.().colorSpace).toEqual(colorSpace);
    expect(packets.copy).not.toHaveBeenCalled();
    result.frame.release();
  }
);

it.each(['abort', 'failure', 'dispose', 'replace'] as const)(
  'releases native VP8 normalization resources on %s',
  async (mode) => {
    const f = canonicalCamera();
    f.acquire.mockResolvedValue(null);
    const frames = fakeFrames('I420', {
      primaries: 'smpte170m',
      transfer: 'smpte170m',
      matrix: 'smpte170m',
      fullRange: false,
    });
    frames.timestamp(900_000);
    packets.config.mockResolvedValue({ codec: 'vp8' });
    packets.lookup.mockResolvedValue({ timestamp: 0.9 });
    const node = await camera();
    Object.defineProperty(node, 'readyState', { configurable: true, value: 2 });
    let started!: () => void;
    const copying = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    packets.copy.mockImplementationOnce(async () => {
      started();
      await gate;
      if (mode === 'failure') throw new Error('copy failed');
      return [
        { offset: 0, stride: 100 },
        { offset: 10_000, stride: 50 },
        { offset: 12_500, stride: 50 },
      ];
    });
    const abort = new AbortController();
    const pending = f.source.captureFrame(
      { sourceTime: 1.02, settings: f.settings, playing: false },
      f.resources,
      abort.signal
    );
    await copying;
    expect(
      f.reservations.reduce(
        (bytes, lease) => bytes + (lease.release.mock.calls.length ? 0 : lease.bytes),
        0
      )
    ).toBe(180_000);
    if (mode === 'abort') abort.abort();
    if (mode === 'dispose') f.source.dispose();
    if (mode === 'replace') f.settings.assetId = 'project-asset:replacement';
    finish();
    if (mode === 'replace') expect((await pending).status).toBe('unavailable');
    else await expect(pending).rejects.toThrow();
    expect(f.events.failed).toHaveBeenCalledTimes(mode === 'failure' ? 1 : 0);
    expect(f.events.ready).not.toHaveBeenCalled();
    for (const frame of frames.instances) expect(frame.close).toHaveBeenCalledOnce();
    for (const lease of f.reservations) expect(lease.release).toHaveBeenCalledOnce();
  }
);

it.each([
  { packet: 1.0343666666666667, native: 1_034_367, target: 1.04 },
  { packet: -0.1, native: -100_000, target: 0 },
  { packet: 1 / 60, native: 16_667, target: 0 },
])('preserves packet PTS $packet with verified native identity $native', async (value) => {
  packets.first.mockResolvedValue(value.packet > 0 && value.target === 0 ? value.packet : 0);
  packets.lookup.mockResolvedValue({ timestamp: value.packet });
  const f = await htmlCamera(value.native);
  const result = await f.capture(value.target);
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error('Expected verified camera');
  expect(result.frame.representedMediaTime).toBe(value.packet);
  expect(f.events.ready).toHaveBeenLastCalledWith(true);
  result.frame.release();
});

it('rejects the adjacent native packet and requests physical boundary recovery without retiming main', async () => {
  packets.lookup.mockResolvedValue({ timestamp: 0.100001 });
  const f = await htmlCamera(100_000);
  expect((await f.capture(0.1)).status).toBe('unavailable');
  const alignment = vi.fn();
  mocks.playback.mock.lastCall![0].registerAlignment?.(alignment);
  expect(alignment).toHaveBeenLastCalledWith({ time: 0.1, seekTime: 0.100001, offsetSeconds: 0 });
  expect(f.events.ready).not.toHaveBeenCalled();
  f.frames.timestamp(100_001);
  const result = await f.capture(0.1);
  expect(result.status).toBe('ready');
  if (result.status === 'ready') result.frame.release();
  expect(alignment).toHaveBeenLastCalledWith(null);
  expect(f.main.currentTime).toBe(99);
});

it('wakes pending evidence without changing verified visibility and hides only at authored EOF', async () => {
  packets.lookup.mockResolvedValue({ timestamp: 0.9 });
  const f = await htmlCamera(900_000);
  const result = await f.capture(1.02);
  if (result.status !== 'ready') throw new Error('Expected verified camera');
  result.frame.release();
  const count = f.events.ready.mock.calls.length;
  const evidenceCount = f.events.evidenceChanged.mock.calls.length;
  const playback = mocks.playback.mock.lastCall![0];
  playback.paint(null);
  playback.onFrame?.();
  expect(f.events.evidenceChanged).toHaveBeenCalledTimes(evidenceCount + 1);
  expect(f.events.ready).toHaveBeenCalledTimes(count);
  expect((await f.capture(10)).status).toBe('hidden');
  expect(f.events.ready).toHaveBeenLastCalledWith(false);
  expect(packets.lookup).toHaveBeenCalledOnce();
});

it.each(['ready', 'abort', 'dispose', 'seek', 'offset', 'replace'] as const)(
  'retains the frozen native image through deferred packet lookup: %s',
  async (outcome) => {
    let resolve!: (packet: { timestamp: number }) => void;
    let queried!: () => void;
    const started = new Promise<void>((done) => {
      queried = done;
    });
    packets.lookup.mockImplementationOnce(() => {
      queried();
      return new Promise((done) => {
        resolve = done;
      });
    });
    const f = await htmlCamera(900_000);
    const abort = new AbortController();
    const pending = f.capture(1.02, abort.signal);
    await started;
    expect(f.frames.instances).toHaveLength(1);
    expect(f.reservations.at(-1)?.bytes).toBe(60_000);
    f.frames.timestamp(1_200_000);
    if (outcome === 'abort') abort.abort();
    if (outcome === 'dispose') f.source.dispose();
    if (outcome === 'seek') f.main.dispatchEvent(new Event('seeking'));
    if (outcome === 'offset') f.settings.offsetSeconds = 0.5;
    if (outcome === 'replace') f.settings.assetId = 'project-asset:replacement';
    resolve({ timestamp: 0.9 });
    if (outcome === 'abort' || outcome === 'dispose') await expect(pending).rejects.toThrow();
    else {
      const result = await pending;
      expect(result.status).toBe(outcome === 'ready' ? 'ready' : 'unavailable');
      if (result.status === 'ready') {
        expect(result.frame.representedMediaTime).toBe(0.9);
        f.source.dispose();
        expect(result.frame.drawable.videoFrame?.().timestamp).toBe(900_000);
        result.frame.release();
      }
    }
    expect(f.events.failed).not.toHaveBeenCalled();
    for (const frame of f.frames.instances) expect(frame.close).toHaveBeenCalledOnce();
    for (const lease of f.reservations) expect(lease.release).toHaveBeenCalledOnce();
    f.source.dispose();
    expect(packets.dispose).toHaveBeenCalledOnce();
  }
);

it.each([null, { timestamp: NaN }, { timestamp: 10 }, { timestamp: 2 }])(
  'fails invalid packet metadata %j without publishing or silently accepting HTML',
  async (packet) => {
    packets.lookup.mockResolvedValue(packet);
    const f = await htmlCamera(900_000);
    await expect(f.capture(1.02)).rejects.toThrow('Camera packet timestamp is unavailable.');
    expect(f.events.failed).toHaveBeenCalledOnce();
    expect(f.events.ready).not.toHaveBeenCalled();
    for (const frame of f.frames.instances) expect(frame.close).toHaveBeenCalledOnce();
    for (const lease of f.reservations) expect(lease.release).toHaveBeenCalledOnce();
  }
);

it('retains RGB camera borrowers after source disposal when VideoFrame is absent', async () => {
  vi.stubGlobal('VideoFrame', undefined);
  const rgbContext = document.createElement('canvas').getContext('2d')!;
  vi.spyOn(rgbContext, 'drawImage').mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(rgbContext);
  const f = manualSetup();
  await admitManual(f);
  const result = f.source.captureAccepted({}, f.resources);
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error('Expected RGB camera');
  expect(result.frame.drawable.videoFrame).toBeUndefined();
  expect(result.frame.representedMediaTime).toBe(0);
  const drawImage = vi.fn();
  const context = { drawImage } as unknown as CanvasRenderingContext2D;
  f.source.dispose();
  result.frame.drawable.draw(context, 0, 0, 100, 100);
  const image = drawImage.mock.calls[0]![0] as HTMLCanvasElement;
  expect(image.width).toBe(100);
  expect(f.reservations.some((lease) => lease.release.mock.calls.length === 0)).toBe(true);
  result.frame.release();
  result.frame.release();
  expect(image.width).toBe(0);
  for (const lease of f.reservations) expect(lease.release).toHaveBeenCalledOnce();
});

it.each(['retained', 'active', 'draw'] as const)(
  'rolls back RGB camera %s failure',
  async (failure) => {
    vi.stubGlobal('VideoFrame', undefined);
    const context = document.createElement('canvas').getContext('2d')!;
    const copy = vi.spyOn(context, 'drawImage').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const f = manualSetup();
    await admitManual(f);
    const bytes = f.resources.bytes.getMockImplementation()!;
    if (failure === 'draw')
      copy.mockImplementationOnce(() => {
        throw new Error('copy failed');
      });
    else
      f.resources.bytes.mockImplementation((role, count) => {
        if (role === `webcam.${failure}`) throw new Error('reservation refused');
        return bytes(role, count);
      });
    expect(f.source.captureAccepted({}, f.resources).status).toBe('failed');
    f.source.dispose();
    for (const lease of f.reservations) expect(lease.release).toHaveBeenCalledOnce();
  }
);
