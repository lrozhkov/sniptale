// @vitest-environment jsdom
import { preparePreviewSourceFrames } from '../../../../workflows/video/native-composition/source-frames';
import { resolveVideoCompositionRenderPasses } from '../../../../features/video/composition/timeline/render';
import { resolveVideoEditorPreviewFrameRate } from '../../../../features/video/preview/preferences';
import { VideoSample } from 'mediabunny';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createProject,
  createVideoClip,
} from '../../../../features/video/project/timeline/project-meta.test.helpers';
import { createPreviewEffectRuntimeFeedbackTestStub } from '../scene/test-support';
import { usePreviewStageMediaRuntime } from './runtime';
import { useNativePreviewSourceRuntime, type NativePreviewSourceRuntime } from './source-runtime';
import * as sourceProvider from '../../../../workflows/video/preview-source';
import * as htmlSource from '../../../../workflows/video/preview-html-source';
import type {
  PreviewSourceLease,
  PreviewSourceProvider,
} from '../../../../workflows/video/preview-source';

vi.mock('../runtime/playback/prepare', () => ({
  usePreviewStagePlaybackPreviewRuntime: () => ({
    previewStatus: { completedFrames: 0, mode: 'live', phase: 'idle', totalFrames: 0 },
  }),
}));
vi.mock('../runtime/effect-audio', () => ({
  usePreviewEffectAudio: () => ({
    prepareSourceVoiceover: vi.fn(async () => undefined),
    readOutputDelay: () => undefined,
  }),
}));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('VideoDecoder', class {});
  vi.stubGlobal('VideoFrame', class {});
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  ['gpu', true],
  ['gpu', false],
  ['legacy', true],
  ['legacy', false],
] as const)('preserves %s source routing with playing=%s', async (renderer, playing) => {
  const clip = createVideoClip();
  const project = createProject([clip]);
  project.assets[0]!.metadata.hasAudio = false;
  const video = document.createElement('video');
  const seek = vi.fn();
  const play = vi.fn(async () => undefined);
  Object.defineProperties(video, {
    currentTime: { configurable: true, get: () => 0, set: seek },
    readyState: { configurable: true, value: 4 },
    duration: { configurable: true, value: 8 },
    paused: { configurable: true, value: true },
    play: { configurable: true, value: play },
    pause: { configurable: true, value: vi.fn() },
  });
  let current: ReturnType<typeof usePreviewStageMediaRuntime> | undefined;
  function Harness() {
    current = usePreviewStageMediaRuntime({
      activeClips: [clip],
      assetUrls: { [clip.assetId]: 'blob:source-fixture' },
      currentTime: 2,
      effectRuntimeFeedback: createPreviewEffectRuntimeFeedbackTestStub(),
      isPlaying: playing,
      onPresentationTime: vi.fn(),
      playbackRange: null,
      previewRenderer: renderer,
      previewRasterSize: { width: 1280, height: 720 },
      project,
      renderGenerationRef: { current: 0 },
      registerPreviewRuntime: vi.fn(),
    });
    current.videoRefs.current[clip.id] = video;
    return null;
  }
  await act(async () => root.render(<Harness />));
  expect(play).not.toHaveBeenCalled();
  expect(seek).not.toHaveBeenCalled();
  expect(current?.sourceRuntime.selected).toBe(true);
  expect(current?.videoBankClips).toEqual([]);
});

function sourceLease(): PreviewSourceLease {
  return { bindings: new Map(), release: vi.fn() };
}

function mockProvider() {
  const acquire = vi.fn<PreviewSourceProvider['acquire']>().mockResolvedValue(sourceLease());
  const provider: PreviewSourceProvider = {
    acquire,
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  const factory = vi.spyOn(sourceProvider, 'createPreviewSourceProvider').mockReturnValue(provider);
  return { acquire, provider, factory };
}

function sourceParams() {
  return {
    project: createProject([createVideoClip()]),
    assetUrls: { 'asset-video': 'blob:source-fixture' },
    enabled: true,
    retryVersion: 0,
  };
}

function SourceHarness({
  params,
  capture,
}: {
  params: Parameters<typeof useNativePreviewSourceRuntime>[0];
  capture(value: NativePreviewSourceRuntime): void;
}) {
  capture(useNativePreviewSourceRuntime(params));
  return null;
}

it.each([
  [undefined, true],
  ['0', false],
  ['1', true],
] as const)(
  'uses the shared prepared source policy %s in the mounted live editor',
  async (setting, enabled) => {
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW', setting);
    vi.stubEnv('VITE_SNIPTALE_PREPARED_PREVIEW_IMAGES', undefined);
    const { factory } = mockProvider();
    let current: NativePreviewSourceRuntime | undefined;
    await act(async () =>
      root.render(
        <SourceHarness
          params={sourceParams()}
          capture={(runtime) => {
            current = runtime;
          }}
        />
      )
    );
    const lease = await current!.acquire(
      [{ id: 'clip-video', url: 'blob:source-fixture', time: 2 }],
      new AbortController().signal
    );
    expect(factory).toHaveBeenCalledExactlyOnceWith({ preparedPlayback: enabled });
    lease?.release();
  }
);

it('keeps the physical provider across effect-only edits while rejecting old logical requests', async () => {
  const { factory, provider, acquire } = mockProvider();
  const params = sourceParams();
  const firstLease = sourceLease();
  const secondLease = sourceLease();
  acquire.mockResolvedValueOnce(firstLease).mockResolvedValueOnce(secondLease);
  let current: NativePreviewSourceRuntime | undefined;
  const capture = (value: NativePreviewSourceRuntime) => {
    current = value;
  };
  await act(async () => root.render(<SourceHarness params={params} capture={capture} />));
  const original = current!;
  const signal = new AbortController().signal;
  const demands = [{ id: 'clip-video', url: 'blob:source-fixture', time: 2 }];
  expect(await original.acquire(demands, signal)).toBe(firstLease);
  const edited = { ...params, project: { ...params.project, backgroundColor: '#123456' } };
  await act(async () => root.render(<SourceHarness params={edited} capture={capture} />));
  await expect(original.acquire(demands, signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(firstLease.release).not.toHaveBeenCalled();
  const pausedDemands = [{ ...demands[0]!, time: 3 }];
  expect(await current!.acquire(pausedDemands, signal, { discontinuity: true })).toBe(secondLease);
  expect(acquire).toHaveBeenLastCalledWith(pausedDemands, signal, { discontinuity: true });
  expect(factory).toHaveBeenCalledOnce();
  expect(provider.dispose).not.toHaveBeenCalled();
  firstLease.release();
  secondLease.release();
});

it('releases a late result after logical project replacement', async () => {
  const { acquire } = mockProvider();
  const pendingLease = Promise.withResolvers<PreviewSourceLease | null>();
  acquire.mockReturnValueOnce(pendingLease.promise);
  const params = sourceParams();
  let current: NativePreviewSourceRuntime | undefined;
  const capture = (value: NativePreviewSourceRuntime) => {
    current = value;
  };
  await act(async () => root.render(<SourceHarness params={params} capture={capture} />));
  const pending = current!.acquire([], new AbortController().signal);
  const edited = { ...params, project: { ...params.project, updatedAt: 3 } };
  await act(async () => root.render(<SourceHarness params={edited} capture={capture} />));
  const lease = sourceLease();
  pendingLease.resolve(lease);
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(lease.release).toHaveBeenCalledOnce();
});

it.each([2, 7.99])(
  'primes exact nominal mapping at %s with physical EOF hold and releases only its own lease',
  async (time) => {
    const { acquire } = mockProvider();
    const lease = sourceLease();
    acquire.mockResolvedValueOnce(lease);
    const params = sourceParams();
    params.project = createProject([createVideoClip({ sourceStart: 1 })]);
    let current: NativePreviewSourceRuntime | undefined;
    await act(async () =>
      root.render(
        <SourceHarness
          params={params}
          capture={(value) => {
            current = value;
          }}
        />
      )
    );
    const signal = new AbortController().signal;
    expect(await current!.prepare(time, signal)).toBe('ready');
    expect(acquire).toHaveBeenCalledWith(
      [
        {
          id: 'clip-video',
          cursor: 'clip:clip-video',
          url: 'blob:source-fixture',
          time: 1 + time,
          rangeStart: 1,
          rangeEnd: 9,
          holdEnd: true,
        },
      ],
      signal,
      { discontinuity: true }
    );
    expect(lease.release).toHaveBeenCalledOnce();
  }
);

it('keeps the managed bank empty through pending HTML admission after upfront decline', async () => {
  const entered = Promise.withResolvers<void>();
  const admission = Promise.withResolvers<PreviewSourceLease>();
  const htmlAcquire = vi.fn().mockImplementation(async () => sourceLease());
  htmlAcquire.mockImplementationOnce(() => {
    entered.resolve();
    return admission.promise;
  });
  vi.spyOn(htmlSource, 'createPreviewHtmlSourceProvider').mockReturnValue({
    acquire: htmlAcquire,
    retainSources: vi.fn(),
    dispose: vi.fn(),
  });
  const { acquire } = mockProvider();
  acquire.mockResolvedValueOnce(null);
  const clip = createVideoClip();
  const params = sourceParams();
  let current: ReturnType<typeof usePreviewStageMediaRuntime> | undefined;
  function Harness() {
    current = usePreviewStageMediaRuntime({
      activeClips: [clip],
      assetUrls: params.assetUrls,
      currentTime: 2,
      effectRuntimeFeedback: createPreviewEffectRuntimeFeedbackTestStub(),
      isPlaying: false,
      onPresentationTime: vi.fn(),
      playbackRange: null,
      previewRenderer: 'gpu',
      previewRasterSize: { width: 1280, height: 720 },
      project: params.project,
      renderGenerationRef: { current: 0 },
      registerPreviewRuntime: vi.fn(),
    });
    return null;
  }
  await act(async () => root.render(<Harness />));
  expect(current!.videoBankClips).toEqual([]);
  const precise = current!.sourceRuntime;
  const pending = precise.prepare(2, new AbortController().signal);
  await entered.promise;
  expect(current!.sourceRuntime.selected).toBe(true);
  expect(current!.videoBankClips).toEqual([]);
  let result: 'ready' | 'retry' | undefined;
  await act(async () => {
    admission.resolve(sourceLease());
    result = await pending;
  });
  expect(result).toBe('ready');
  expect(current!.sourceRuntime.selected).toBe(true);
  expect(current!.videoBankClips).toEqual([]);
  expect(await precise.prepare(2, new AbortController().signal)).toBe('ready');
  expect(await current!.sourceRuntime.prepare(2, new AbortController().signal)).toBe('ready');
  expect(acquire).toHaveBeenCalledOnce();
});

it('rejects retained runtime callbacks after unmount without closing a caller-owned lease', async () => {
  const { acquire, provider } = mockProvider();
  const lease = sourceLease();
  acquire.mockResolvedValueOnce(lease);
  let current: NativePreviewSourceRuntime | undefined;
  await act(async () =>
    root.render(
      <SourceHarness
        params={sourceParams()}
        capture={(value) => {
          current = value;
        }}
      />
    )
  );
  const original = current!;
  expect(await original.acquire([], new AbortController().signal)).toBe(lease);
  await act(async () => root.render(null));
  expect(provider.dispose).toHaveBeenCalledOnce();
  expect(lease.release).not.toHaveBeenCalled();
  await expect(original.acquire([], new AbortController().signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  lease.release();
});

it('suspends the precise provider when source acquisition is disabled', async () => {
  const { provider } = mockProvider();
  const params = sourceParams();
  let current: NativePreviewSourceRuntime | undefined;
  const capture = (value: NativePreviewSourceRuntime) => {
    current = value;
  };
  await act(async () => root.render(<SourceHarness params={params} capture={capture} />));
  const lease = await current!.acquire([], new AbortController().signal);
  lease?.release();
  await act(async () =>
    root.render(<SourceHarness params={{ ...params, enabled: false }} capture={capture} />)
  );
  expect(current!.selected).toBe(false);
  expect(provider.dispose).toHaveBeenCalledOnce();
});

it('retires the previous project decoder even before the new project requests frames', async () => {
  const { provider } = mockProvider();
  const params = sourceParams();
  let current: NativePreviewSourceRuntime | undefined;
  const capture = (value: NativePreviewSourceRuntime) => {
    current = value;
  };
  await act(async () => root.render(<SourceHarness params={params} capture={capture} />));
  const lease = await current!.acquire([], new AbortController().signal);
  lease?.release();
  await act(async () =>
    root.render(
      <SourceHarness
        params={{ ...params, project: { ...params.project, id: 'replacement' } }}
        capture={capture}
      />
    )
  );
  expect(provider.dispose).toHaveBeenCalledOnce();
});

it('retains physical inputs across demand contraction and retires only removed bindings', async () => {
  const retired = new Map<string, ReturnType<typeof vi.fn>>();
  const open = vi.fn(async (url: string) => {
    const dispose = vi.fn();
    retired.set(url, dispose);
    return {
      end: 8,
      async *samples() {
        for (const timestamp of [0, 1, 2, 3])
          yield new VideoSample(new Uint8Array(16), {
            format: 'RGBA',
            codedWidth: 2,
            codedHeight: 2,
            timestamp,
          });
      },
      dispose,
    };
  });
  const provider = sourceProvider.createPreviewSourceProvider({ open });
  vi.spyOn(sourceProvider, 'createPreviewSourceProvider').mockReturnValue(provider);
  const params = {
    ...sourceParams(),
    assetUrls: { 'asset-video': 'blob:source-fixture', 'asset-other': 'blob:other' },
  };
  let runtime = await mountedSourceRuntime(params);
  const signal = new AbortController().signal;
  for (const url of ['blob:source-fixture', 'blob:other']) {
    const lease = await runtime.acquire([{ id: url, url, time: 0.5 }], signal);
    lease?.release();
  }
  const empty = await runtime.acquire([], signal);
  empty?.release();
  const resumed = await runtime.acquire(
    [{ id: 'resumed', url: 'blob:source-fixture', time: 0.5 }],
    signal
  );
  resumed?.release();
  expect(open).toHaveBeenCalledTimes(2);
  expect(retired.get('blob:source-fixture')).not.toHaveBeenCalled();
  expect(retired.get('blob:other')).not.toHaveBeenCalled();
  runtime = await mountedSourceRuntime({
    ...params,
    assetUrls: { 'asset-other': 'blob:other' },
  });
  expect(retired.get('blob:source-fixture')).toHaveBeenCalledOnce();
  expect(retired.get('blob:other')).not.toHaveBeenCalled();
  const remaining = await runtime.acquire(
    [{ id: 'remaining', url: 'blob:other', time: 1.5 }],
    signal
  );
  remaining?.release();
  expect(open).toHaveBeenCalledTimes(2);
});

function controlledReadinessProvider() {
  const entered = Promise.withResolvers<void>();
  const unblock = Promise.withResolvers<void>();
  const provider = sourceProvider.createPreviewSourceProvider({
    open: async () => ({
      end: 20,
      async *samples(start: number) {
        const times =
          start < 1 ? [0, 0.1, 11.483333, 11.5, 11.516667] : [11.483333, 11.5, 11.516667];
        for (let index = 0; index < times.length; index++) {
          if (start < 1 && index === 1) {
            entered.resolve();
            await unblock.promise;
          }
          yield new VideoSample(new Uint8Array(16), {
            format: 'RGBA',
            codedWidth: 2,
            codedHeight: 2,
            timestamp: times[index]!,
            duration: 0.016667,
          });
        }
      },
      dispose: vi.fn(),
    }),
  });
  const realAcquire = provider.acquire.bind(provider);
  const releases = new Map<string, ReturnType<typeof vi.fn>>();
  const acquire = vi
    .spyOn(provider, 'acquire')
    .mockImplementation(async (demands, signal, options) => {
      const lease = await realAcquire(demands, signal, options);
      if (!lease) return null;
      const release = vi.fn(lease.release);
      for (const demand of demands) releases.set(demand.id, release);
      return { bindings: lease.bindings, release };
    });
  vi.spyOn(sourceProvider, 'createPreviewSourceProvider').mockReturnValue(provider);
  return { entered, unblock, acquire, releases };
}
function ordinaryDemand(time: number, id = 'render', rangeEnd = 8) {
  return { id, url: 'blob:source-fixture', time, rangeStart: 0, rangeEnd, holdEnd: true };
}
it.each(['scene-first', 'prime-first'] as const)(
  'coordinates matching seek readiness with actual core (%s)',
  async (order) => {
    const f = controlledReadinessProvider();
    const params = sourceParams();
    params.project = createProject([createVideoClip({ duration: 20, sourceDuration: 20 })]);
    let runtime: NativePreviewSourceRuntime | undefined;
    await act(async () =>
      root.render(
        <SourceHarness
          params={params}
          capture={(value) => {
            runtime = value;
          }}
        />
      )
    );
    const signal = () => new AbortController().signal;
    const seed = runtime!.acquire(
      [{ id: 'seed', url: 'blob:source-fixture', time: 0.05 }],
      signal()
    );
    await f.entered.promise;
    const target = 11.499937;
    const demands = [
      ordinaryDemand(target, 'scene-nominal', 20),
      ordinaryDemand(11.51, 'scene-exposure', 20),
    ];
    let scene: ReturnType<NativePreviewSourceRuntime['acquire']>;
    let prime: Promise<'ready' | 'retry'>;
    if (order === 'scene-first') {
      scene = runtime!.acquire(demands, signal(), { discontinuity: true });
      prime = runtime!.prepare(target, signal());
    } else {
      prime = runtime!.prepare(target, signal());
      scene = runtime!.acquire(demands, signal(), { discontinuity: true });
    }
    const sceneResult = scene.then(
      (lease) => ({ lease }),
      (error) => ({ error })
    );
    const primeResult = prime.then(
      (value) => value,
      (error) => error
    );
    f.unblock.resolve();
    const [sceneValue, primeValue, seedLease] = await Promise.all([sceneResult, primeResult, seed]);
    try {
      expect(sceneValue).toHaveProperty('lease');
      expect(primeValue).toBe(order === 'scene-first' ? 'ready' : 'retry');
      expect(f.acquire).toHaveBeenCalledTimes(order === 'scene-first' ? 2 : 3);
      expect(f.releases.get('scene-nominal')).not.toHaveBeenCalled();
      if ('lease' in sceneValue)
        expect(sceneValue.lease?.bindings.get('scene-nominal')).toMatchObject({
          timestamp: 11.483333,
          nextTimestamp: 11.5,
        });
    } finally {
      seedLease?.release();
      if ('lease' in sceneValue) sceneValue.lease?.release();
    }
  }
);

async function mountedSourceRuntime(
  params: Parameters<typeof useNativePreviewSourceRuntime>[0] = sourceParams()
) {
  let current: NativePreviewSourceRuntime | undefined;
  await act(async () =>
    root.render(
      <SourceHarness
        params={params}
        capture={(value) => {
          current = value;
        }}
      />
    )
  );
  if (!current) throw new Error('Expected mounted source runtime');
  return current;
}
it('aborts only a readiness observer while its matching Scene retains its lease', async () => {
  const f = mockProvider();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(gate.promise);
  const runtime = await mountedSourceRuntime();
  const sceneSignal = new AbortController();
  const waiter = new AbortController();
  const scene = runtime.acquire([ordinaryDemand(2)], sceneSignal.signal);
  const ready = runtime.prepare(2, waiter.signal);
  waiter.abort();
  await expect(ready).rejects.toMatchObject({ name: 'AbortError' });
  expect(sceneSignal.signal.aborted).toBe(false);
  expect(f.acquire).toHaveBeenCalledOnce();
  const lease = sourceLease();
  gate.resolve(lease);
  expect(await scene).toBe(lease);
  expect(lease.release).not.toHaveBeenCalled();
  lease.release();
});
it.each(['target', 'url'] as const)(
  'does not join Scene readiness with a different %s',
  async (difference) => {
    const f = mockProvider();
    const gate = Promise.withResolvers<PreviewSourceLease | null>();
    const ownLease = sourceLease();
    f.acquire.mockReturnValueOnce(gate.promise).mockResolvedValueOnce(ownLease);
    const runtime = await mountedSourceRuntime();
    const scene = runtime.acquire(
      [
        {
          id: 'clip-video',
          url: difference === 'url' ? 'blob:other' : 'blob:source-fixture',
          time: difference === 'target' ? 1 : 2,
        },
      ],
      new AbortController().signal
    );
    expect(await runtime.prepare(2, new AbortController().signal)).toBe('ready');
    expect(f.acquire).toHaveBeenCalledTimes(2);
    expect(ownLease.release).toHaveBeenCalledOnce();
    const sceneLease = sourceLease();
    gate.resolve(sceneLease);
    await scene;
    expect(sceneLease.release).not.toHaveBeenCalled();
    sceneLease.release();
  }
);
it.each([
  new Error('Preview source frame is unavailable.'),
  new DOMException('Decoder read was aborted.', 'AbortError'),
  new DOMException('Preview source request was cancelled.', 'AbortError'),
])('propagates a real failure despite a matching Scene handoff: %s', async (failure) => {
  const f = mockProvider();
  const primeGate = Promise.withResolvers<PreviewSourceLease | null>();
  const sceneGate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(primeGate.promise).mockReturnValueOnce(sceneGate.promise);
  const runtime = await mountedSourceRuntime();
  const prime = runtime.prepare(2, new AbortController().signal);
  const scene = runtime.acquire([ordinaryDemand(2)], new AbortController().signal);
  primeGate.reject(failure);
  await expect(prime).rejects.toBe(failure);
  const lease = sourceLease();
  sceneGate.resolve(lease);
  await scene;
  expect(lease.release).not.toHaveBeenCalled();
  lease.release();
});
it('propagates matching Scene decode failure without another request', async () => {
  const f = mockProvider();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(gate.promise);
  const runtime = await mountedSourceRuntime();
  const failure = new Error('Preview source frame is unavailable.');
  const scene = runtime
    .acquire([ordinaryDemand(2)], new AbortController().signal)
    .catch((error) => error);
  const ready = runtime.prepare(2, new AbortController().signal);
  gate.reject(failure);
  await expect(ready).rejects.toBe(failure);
  expect(await scene).toBe(failure);
  expect(f.acquire).toHaveBeenCalledOnce();
});
it.each(['edit', 'unmount'] as const)('does not publish readiness after Scene %s', async (kind) => {
  const f = mockProvider();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(gate.promise);
  const params = sourceParams();
  const runtime = await mountedSourceRuntime(params);
  const scene = runtime
    .acquire([ordinaryDemand(2)], new AbortController().signal)
    .catch((error) => error);
  const ready = runtime.prepare(2, new AbortController().signal);
  if (kind === 'unmount') await act(async () => root.render(null));
  else
    await mountedSourceRuntime({
      ...params,
      project: { ...params.project, backgroundColor: '#123456' },
    });
  const lease = sourceLease();
  gate.resolve(lease);
  await expect(ready).rejects.toMatchObject({ name: 'AbortError' });
  expect(await scene).toMatchObject({ name: 'AbortError' });
  expect(lease.release).toHaveBeenCalledOnce();
});
it('shares HTML admission with matching Scene readiness after canonical decline', async () => {
  const htmlLease = sourceLease();
  const htmlAcquire = vi.fn().mockResolvedValue(htmlLease);
  vi.spyOn(htmlSource, 'createPreviewHtmlSourceProvider').mockReturnValue({
    acquire: htmlAcquire,
    retainSources: vi.fn(),
    dispose: vi.fn(),
  });
  const f = mockProvider();
  const gate = Promise.withResolvers<PreviewSourceLease | null>();
  f.acquire.mockReturnValueOnce(gate.promise);
  const params = sourceParams();
  let runtime: NativePreviewSourceRuntime | undefined;
  await act(async () =>
    root.render(
      <SourceHarness
        params={params}
        capture={(value) => {
          runtime = value;
        }}
      />
    )
  );
  const scene = runtime!.acquire([ordinaryDemand(2)], new AbortController().signal);
  const ready = runtime!.prepare(2, new AbortController().signal);
  await act(async () => {
    gate.resolve(null);
    expect(await scene).toBe(htmlLease);
    expect(await ready).toBe('ready');
  });
  expect(runtime!.selected).toBe(true);
  expect(htmlAcquire).toHaveBeenCalledOnce();
  expect(htmlLease.release).not.toHaveBeenCalled();
  htmlLease.release();
  expect(f.acquire).toHaveBeenCalledOnce();
});
it('does not enqueue an empty nominal readiness request', async () => {
  const f = mockProvider();
  const runtime = await mountedSourceRuntime({ ...sourceParams(), project: createProject([]) });
  expect(await runtime.prepare(2, new AbortController().signal)).toBe('ready');
  expect(f.acquire).not.toHaveBeenCalled();
});

it('rechecks native capability on retry and releases a late HTML result from the prior route', async () => {
  const { acquire, factory } = mockProvider();
  acquire.mockResolvedValueOnce(null);
  const entered = Promise.withResolvers<void>();
  const late = Promise.withResolvers<PreviewSourceLease>();
  const html = {
    acquire: vi.fn(() => {
      entered.resolve();
      return late.promise;
    }),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  vi.spyOn(htmlSource, 'createPreviewHtmlSourceProvider').mockReturnValue(html);
  const params = sourceParams();
  const demand = [{ id: 'clip', url: 'blob:source-fixture', time: 2 }];
  const signal = new AbortController().signal;
  const original = await mountedSourceRuntime(params);
  const first = original.acquire(demand, signal);
  const refused = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await entered.promise;
  const retry = await mountedSourceRuntime({ ...params, retryVersion: 1 });
  const current = await retry.acquire(demand, signal);
  expect(current).not.toBeNull();
  current?.release();
  expect(factory).toHaveBeenCalledTimes(2);
  expect(html.dispose).toHaveBeenCalledOnce();
  const lease = sourceLease();
  late.resolve(lease);
  await refused;
  expect(lease.release).toHaveBeenCalledOnce();
  expect(html.acquire).toHaveBeenCalledOnce();
});

it.each(['continue', 'cancel'] as const)(
  'releases both previous decoders on HTML takeover and honours a queued %s request',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const decline = Promise.withResolvers<null>();
    const ended: number[] = [];
    const borrowed: VideoSample[] = [];
    const open = vi.fn(async (url: string) => {
      if (url === 'blob:unsupported') {
        entered.resolve();
        return decline.promise;
      }
      return {
        end: 10,
        async *samples(start: number) {
          try {
            for (let tick = Math.floor(start); tick < 10; tick++) {
              const sample = new VideoSample(new Uint8Array(16), {
                format: 'RGBA',
                codedWidth: 2,
                codedHeight: 2,
                timestamp: tick,
              });
              const clone = sample.clone.bind(sample);
              vi.spyOn(sample, 'clone').mockImplementation(() => {
                const copy = clone();
                vi.spyOn(copy, 'close');
                borrowed.push(copy);
                return copy;
              });
              yield sample;
            }
          } finally {
            ended.push(start);
          }
        },
        dispose() {},
      };
    });
    const primary = sourceProvider.createPreviewSourceProvider({ open });
    const factory = vi
      .spyOn(sourceProvider, 'createPreviewSourceProvider')
      .mockReturnValue(primary);
    const html = vi.fn(async () => sourceLease());
    vi.spyOn(htmlSource, 'createPreviewHtmlSourceProvider').mockReturnValue({
      acquire: html,
      retainSources: vi.fn(),
      dispose: vi.fn(),
    });
    const params = sourceParams();
    const runtime = await mountedSourceRuntime({
      ...params,
      assetUrls: { ...params.assetUrls, incoming: 'blob:unsupported' },
    });
    const signal = new AbortController().signal;
    const a = { id: 'a', time: 0.1, url: 'blob:source-fixture', cursor: 'left' };
    const b = { id: 'b', time: 0.1, url: 'blob:unsupported', cursor: 'next' };
    const displayed = await runtime.acquire(
      [a, { ...a, id: 'overlay', cursor: 'overlay', time: 4.1 }],
      signal,
      { outputTime: 0 }
    );
    try {
      expect(displayed?.bindings.size).toBe(2);
      const switching = runtime.acquire([b], signal, { outputTime: 1 });
      await entered.promise;
      const interest = new AbortController();
      const queued = runtime
        .acquire([{ ...b, time: 0.2 }], interest.signal, { outputTime: 1.1 })
        .then(
          (lease) => {
            lease?.release();
            return 'ready';
          },
          (error: unknown) => error
        );
      if (action === 'cancel') interest.abort();
      decline.resolve(null);
      (await switching)?.release();
      if (action === 'continue') expect(await queued).toBe('ready');
      else expect(await queued).toMatchObject({ name: 'AbortError' });
      (await runtime.acquire([{ ...b, time: 0.3 }], signal, { outputTime: 1.2 }))?.release();
      expect(html).toHaveBeenCalledTimes(action === 'continue' ? 3 : 2);
      expect(ended.sort()).toEqual([0.1, 4.1]);
      expect(factory).toHaveBeenCalledOnce();
      expect(borrowed).toHaveLength(2);
      for (const copy of borrowed) expect(copy.close).not.toHaveBeenCalled();
    } finally {
      decline.resolve(null);
      displayed?.release();
      primary.dispose();
    }
    for (const copy of borrowed) expect(copy.close).toHaveBeenCalledOnce();
  }
);

it.each(['different-target', 'outer-abort'] as const)(
  'preserves actual core cancellation for %s',
  async (kind) => {
    const f = controlledReadinessProvider();
    const params = sourceParams();
    params.project = createProject([createVideoClip({ duration: 20, sourceDuration: 20 })]);
    const runtime = await mountedSourceRuntime(params);
    const seed = runtime.acquire(
      [{ id: 'seed', url: 'blob:source-fixture', time: 0.05 }],
      new AbortController().signal
    );
    await f.entered.promise;
    const controller = new AbortController();
    const prime = runtime
      .prepare(kind === 'different-target' ? 2 : 11.499937, controller.signal)
      .then(
        (value) => value,
        (error) => error
      );
    const scene = runtime.acquire(
      [ordinaryDemand(11.499937, 'render', 20)],
      new AbortController().signal,
      { discontinuity: true }
    );
    if (kind === 'outer-abort') controller.abort();
    f.unblock.resolve();
    const [primeResult, sceneLease, seedLease] = await Promise.all([prime, scene, seed]);
    try {
      expect(primeResult).toMatchObject({ name: 'AbortError' });
      expect(f.releases.get('render')).not.toHaveBeenCalled();
    } finally {
      sceneLease?.release();
      seedLease?.release();
    }
  }
);

it('primes the same explicit retained endpoint as the held composition rather than a physical EOF hold', async () => {
  const f = mockProvider();
  const params = sourceParams();
  params.project = createProject([
    createVideoClip({ duration: 1.2, sourceDuration: 1, playbackWindow: { offset: 0, holdAt: 1 } }),
  ]);
  const runtime = await mountedSourceRuntime(params);
  expect(await runtime.prepare(1.1, new AbortController().signal)).toBe('ready');
  expect(f.acquire).toHaveBeenCalledWith(
    [expect.objectContaining({ time: 1, rangeEnd: 1, endpoint: 'retained-end' })],
    expect.any(AbortSignal),
    { discontinuity: true }
  );
  expect(f.acquire.mock.calls[0]![0][0]).not.toHaveProperty('holdEnd');
});

it('does not join ordinary readiness to a retained-range sample with the same URL and target', async () => {
  const f = mockProvider();
  const pending = Promise.withResolvers<PreviewSourceLease>();
  const sceneLease = sourceLease(),
    primeLease = sourceLease();
  f.acquire.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(primeLease);
  const runtime = await mountedSourceRuntime();
  const scene = runtime.acquire(
    [
      {
        id: 'retained',
        url: 'blob:source-fixture',
        time: 2,
        rangeStart: 0,
        rangeEnd: 8,
        rangeFallback: 'first',
      },
    ],
    new AbortController().signal
  );
  const ready = runtime.prepare(2, new AbortController().signal);
  try {
    expect(f.acquire).toHaveBeenCalledTimes(2);
    await expect(ready).resolves.toBe('ready');
    expect(primeLease.release).toHaveBeenCalledOnce();
  } finally {
    pending.resolve(sceneLease);
    await scene;
    await ready;
    expect(sceneLease.release).not.toHaveBeenCalled();
    sceneLease.release();
  }
});

it.each(['scene-first', 'prime-first'] as const)(
  'keeps a current cut and its own seek alive behind a draining decoder (%s)',
  async (order) => {
    const f = controlledReadinessProvider();
    const params = sourceParams();
    params.project = createProject([createVideoClip({ duration: 20, sourceDuration: 20 })]);
    const runtime = await mountedSourceRuntime(params);
    const signal = () => new AbortController().signal;
    const seed = runtime.acquire(
      [{ id: 'seed', url: 'blob:source-fixture', time: 0.05 }],
      signal()
    );
    await f.entered.promise;
    const outputTime = 11.499937;
    const options = { discontinuity: true, outputTime };
    const cut = () =>
      runtime.acquire(
        [
          {
            id: 'incoming',
            url: 'blob:source-fixture',
            time: 11.51,
            rangeStart: 11.49,
            rangeEnd: 20,
            rangeFallback: 'first',
          },
        ],
        signal(),
        options
      );
    const read = () => runtime.prepare(outputTime, signal());
    let scene: ReturnType<typeof cut>;
    let prime: ReturnType<typeof read>;
    if (order === 'scene-first') {
      scene = cut();
      prime = read();
    } else {
      prime = read();
      scene = cut();
    }
    const outcomes = Promise.allSettled([scene, prime]);
    f.unblock.resolve();
    const [cutResult, ready] = await outcomes;
    (await seed)?.release();
    try {
      if (cutResult.status === 'rejected') throw cutResult.reason;
      expect(cutResult.value?.bindings.get('incoming')?.timestamp).toBe(11.5);
      expect(ready).toEqual({ status: 'fulfilled', value: 'retry' });
      expect(await read()).toBe('ready');
      const nominal = await f.acquire.mock.results.at(-1)?.value;
      expect(nominal?.bindings.get('clip-video')?.timestamp).toBe(11.483333);
      expect(f.releases.get('clip-video')).toHaveBeenCalledOnce();
      expect(f.releases.get('incoming')).not.toHaveBeenCalled();
    } finally {
      if (cutResult.status === 'fulfilled') cutResult.value?.release();
    }
  }
);

it.each([undefined, 'first'] as const)(
  'retains the authored source at frame 59 in 24 FPS preview with cut fallback %s',
  async (fallback) => {
    const params = sourceParams();
    const clip = createVideoClip({
      startTime: 14 / 30,
      duration: 2,
      sourceDuration: 1.5,
      playbackWindow: { offset: 0, holdAt: 1.5 },
    });
    params.project = { ...createProject([clip]), fps: 30 };
    const time = 59 / params.project.fps;
    const provider = sourceProvider.createPreviewSourceProvider({
      open: async () => ({
        end: 2,
        async *samples() {
          for (const timestamp of [0, 1.4, 1.5])
            yield new VideoSample(new Uint8Array(16), {
              format: 'RGBA',
              codedWidth: 2,
              codedHeight: 2,
              timestamp,
              duration: 0.1,
            });
        },
        dispose: vi.fn(),
      }),
    });
    vi.spyOn(sourceProvider, 'createPreviewSourceProvider').mockReturnValue(provider);
    const runtime = await mountedSourceRuntime(params);
    expect(await runtime.prepare(time, new AbortController().signal)).toBe('ready');
    const project = {
      ...params.project,
      fps: resolveVideoEditorPreviewFrameRate(params.project.fps, '24'),
    };
    const frames = await preparePreviewSourceFrames(
      {
        project,
        currentTime: time,
        canvas: document.createElement('canvas'),
        stage: null,
        imageBank: {},
        videoRefs: { current: {} },
        sourceRuntime: runtime,
        assetUrls: params.assetUrls,
      },
      resolveVideoCompositionRenderPasses(project, time),
      fallback
    );
    try {
      expect([...frames!.bindings.values()].map(({ timestamp }) => timestamp)).toEqual([1.4]);
    } finally {
      frames?.release();
    }
  }
);

it('uses the same mounted source owner through HTML when the native decoder is unavailable', async () => {
  vi.stubGlobal('VideoDecoder', undefined);
  vi.stubGlobal('VideoFrame', class {});
  const decoded = mockProvider();
  const lease = sourceLease();
  const html = {
    acquire: vi.fn(async () => lease),
    retainSources: vi.fn(),
    dispose: vi.fn(),
  };
  vi.spyOn(htmlSource, 'createPreviewHtmlSourceProvider').mockReturnValue(html);
  const runtime = await mountedSourceRuntime(sourceParams());
  expect(runtime.selected).toBe(true);
  const result = await runtime.acquire(
    [{ id: 'clip', url: 'blob:source-fixture', time: 2 }],
    new AbortController().signal
  );
  expect(result).toBe(lease);
  expect(decoded.factory).not.toHaveBeenCalled();
  expect(html.acquire).toHaveBeenCalledOnce();
  result?.release();
});
