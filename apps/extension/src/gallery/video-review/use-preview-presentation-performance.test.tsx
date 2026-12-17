// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  useReviewPreviewPresentation,
  type ReviewPreviewPresentationInput,
} from './use-preview-presentation';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import { createCanvasComment } from '../../features/video/review/comments';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { reviewPresentedGeometry } from '../../workflows/video-review/gpu-preview-geometry';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticReport,
} from './preview-performance';

const io = vi.hoisted(() => ({
  factory: vi.fn(),
  prepare: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
  cut: vi.fn<(time: number) => unknown>(() => null),
  cutRetry: vi.fn(),
  provider: vi.fn(),
  graph: vi.fn(),
  limits: vi.fn(),
  bytes: vi.fn(),
  ledgerDispose: vi.fn(),
  camera: vi.fn(),
  cameraPlans: vi.fn(),
  hookRender: vi.fn(),
  sourceProvider: vi.fn(),
  decodedFrame: vi.fn(),
}));
vi.mock('../../workflows/video/preview-source', async (original) => {
  const actual = await original<typeof import('../../workflows/video/preview-source')>();
  return {
    ...actual,
    createPreviewSourceProvider: (
      ...args: Parameters<typeof actual.createPreviewSourceProvider>
    ) =>
      io.sourceProvider.getMockImplementation()
        ? io.sourceProvider(...args)
        : actual.createPreviewSourceProvider(...args),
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
vi.mock('../../features/video/review/advanced/camera-plan-preparation', async (original) => {
  const actual =
    await original<typeof import('../../features/video/review/advanced/camera-plan-preparation')>();
  return {
    ...actual,
    prepareReviewCameraPlans: (...args: Parameters<typeof actual.prepareReviewCameraPlans>) => {
      io.cameraPlans(...args);
      return actual.prepareReviewCameraPlans(...args);
    },
  };
});
vi.mock('../../workflows/video-review/render-preview', () => ({
  createReviewPreviewRenderer: io.factory,
}));
vi.mock('../../workflows/video-review/preview-render-resources', () => ({
  createPreviewRenderResources: () => ({
    replaceLimits: io.limits,
    bytes: io.bytes,
    canvas: vi.fn(),
    dispose: io.ledgerDispose,
  }),
}));
vi.mock('../../workflows/video-review/preview-render-allocation', () => ({
  resolvePreviewRenderAllocation: io.graph,
  calculatePreviewRenderAllocation: (graph: unknown) => graph,
}));
vi.mock('./cut-transition-preview', () => ({
  useReviewCutTransitionProvider: (...args: unknown[]) => {
    io.provider(...args);
    return { read: io.cut, retry: io.cutRetry, current: null };
  },
}));
vi.mock('./webcam-preview', () => ({ createReviewWebcamPreviewSource: io.camera }));
let root: Root;
let host: HTMLDivElement;
let props: ReviewPreviewPresentationInput;
let result: ReturnType<typeof useReviewPreviewPresentation>;
let time: number;
let nextTick: number;
let ticks: Map<number, FrameRequestCallback>;
let closed: ReturnType<typeof vi.fn>;
let preparedRelease: ReturnType<typeof vi.fn>;
let releases: ReturnType<typeof vi.fn>[];
const assets = {
  headerBitmap: null,
  backgroundBitmap: null,
  watermark: null,
  previousWatermarkCache: null,
};

beforeEach(() => {
  // The mocked compositor exercises the fallback presentation contract.
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '0');
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  time = 0;
  nextTick = 0;
  ticks = new Map();
  releases = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++nextTick, callback);
    return nextTick;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => ticks.delete(id));
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  closed = vi.fn();
  class Frame {
    timestamp = 765432;
    allocationSize() {
      return 1234;
    }
    close = closed;
  }
  vi.stubGlobal('VideoFrame', Frame);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const video = createRef<HTMLVideoElement>();
  video.current = document.createElement('video');
  Object.defineProperty(video.current, 'readyState', { configurable: true, value: 2 });
  video.current.currentTime = 1.234567;
  const output = createRef<HTMLDivElement>();
  output.current = document.createElement('div');
  host.append(output.current);
  const comment = createCanvasComment({ id: 'comment' });
  props = {
    video,
    host: output,
    sourceIdentity: 'source',
    canonical: { width: 200, height: 100 },
    css: { width: 200, height: 100 },
    scene: {
      source: { width: 100, height: 50 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [{ ...comment, renderToVideo: false, resolvedText: 'Live' }],
      keys: [],
      clicks: [],
    },
    preferences: { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, rasterPreset: '360p', frameRate: '30' },
    playing: false,
    pausedSourceTime: 1.234567,
    pausedResultTime: 0.987654,
    sourceToResult: (value) => value - 0.25,
  };
  preparedRelease = vi.fn();
  io.prepare.mockResolvedValue({
    generation: 1,
    watermarkBounds: null,
    allocationAssets: assets,
    release: preparedRelease,
  });
  io.render.mockImplementation((_prepared, frame) => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 360;
    const release = vi.fn();
    releases.push(release);
    return {
      canvas,
      context: { save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), drawImage: vi.fn() },
      release,
      generation: frame.generation,
      sourceTime: frame.sourceTime,
    };
  });
  io.factory.mockImplementation(() => ({
    maximumInFlight: () => 2,
    prepare: io.prepare,
    renderPresentation: io.render,
    dispose: io.dispose,
  }));
  io.bytes.mockImplementation(() => ({ release: vi.fn() }));
  io.graph.mockImplementation((value) => value);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function Harness() {
  io.hookRender();
  result = useReviewPreviewPresentation(props);
  return null;
}
const render = async () => {
  await act(async () => root.render(<Harness />));
};
const step = async (value: number) => {
  time = value;
  await act(async () => {
    const callbacks = [...ticks.values()];
    ticks.clear();
    callbacks.forEach((callback) => callback(time));
    await vi.runOnlyPendingTimersAsync();
    await Promise.resolve();
    await Promise.resolve();
  });
};

it('waits for a mapped result clock and reports completed playing cadence', async () => {
  props.preferences = { ...props.preferences, showFrameRate: true };
  props = { ...props, playing: true, sourceToResult: () => null };
  await render();
  await step(0);
  expect(result.status.phase).toBe('pending');
  expect(io.render).not.toHaveBeenCalled();
  props = { ...props, sourceToResult: (value) => value - 0.25 };
  await render();
  act(() => props.video.current!.dispatchEvent(new Event('timeupdate')));
  await step(50);
  await step(100);
  await step(1200);
  expect(result.status.phase).toBe('ready');
  expect(result.frameStatistics.read().presentedFPS).toBeGreaterThan(0);
  expect(io.render.mock.lastCall![1].resultTime).toBeCloseTo(0.984567, 6);
});

it('publishes a completed renderer buffer directly and releases the hidden previous lease', async () => {
  await render();
  await step(0);
  const canvas = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  props = { ...props, pausedSourceTime: 2, pausedResultTime: 1.75, seekRevision: 1 };
  await render();
  await step(50);
  expect(io.render).toHaveBeenCalledTimes(2);
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBe(canvas);
  expect(props.host.current!.querySelectorAll('canvas')).toHaveLength(2);
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[1]).not.toHaveBeenCalled();
});

it('keeps the last visible frame and releases the candidate when its publication fails', async () => {
  await render();
  await step(0);
  const front = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  vi.spyOn(props.host.current!, 'appendChild').mockImplementationOnce(() => {
    throw new Error('Publication failed');
  });
  props = { ...props, pausedSourceTime: 2, pausedResultTime: 1.75, seekRevision: 1 };
  await render();
  await step(50);
  expect(result.status.phase).toBe('failed');
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(front);
  expect(releases[0]).not.toHaveBeenCalled();
  expect(releases[1]).toHaveBeenCalledOnce();
  act(() => result.retry());
  await step(100);
  expect(result.status.phase).toBe('ready');
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBe(front);
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[2]).not.toHaveBeenCalled();
});

it('replaces the retained canvas only when the completed frame needs a different backing size', async () => {
  await render();
  await step(0);
  const front = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  io.render.mockImplementationOnce((_prepared, frame) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const release = vi.fn();
    releases.push(release);
    return {
      canvas,
      context: { save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), drawImage: vi.fn() },
      release,
      generation: frame.generation,
      sourceTime: frame.sourceTime,
    };
  });
  props = { ...props, pausedSourceTime: 2, pausedResultTime: 1.75, seekRevision: 1 };
  await render();
  await step(50);
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBe(front);
  expect(result.status.actualRaster).toEqual({ width: 1280, height: 720 });
  expect(props.host.current!.querySelectorAll('canvas')).toHaveLength(1);
  expect(front?.parentElement).toBeNull();
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[1]).not.toHaveBeenCalled();
});

it('prepares capture camera geometry once for a description before frame capture', async () => {
  props.playing = true;
  await render();
  await step(100);
  expect(io.cameraPlans).toHaveBeenCalledOnce();
  expect(io.cameraPlans.mock.calls[0]![1].output).toEqual(io.prepare.mock.calls[0]![1].backing);
  await step(200);
  expect(io.render).toHaveBeenCalledTimes(2);
  expect(io.cameraPlans).toHaveBeenCalledOnce();
  props = { ...props, canonical: { width: 400, height: 200 } };
  await render();
  await step(300);
  expect(io.cameraPlans).toHaveBeenCalledTimes(2);
});

it('publishes frames without rerendering unchanged controls when FPS is not requested', async () => {
  props.playing = true;
  await render();
  await step(100);
  await step(200);
  const renders = io.hookRender.mock.calls.length;
  for (const time of [300, 400, 500, 600, 700]) await step(time);
  expect(io.render).toHaveBeenCalledTimes(7);
  expect(io.hookRender).toHaveBeenCalledTimes(renders);
  expect(result.status.phase).toBe('ready');
  props.preferences = { ...props.preferences, showFrameRate: true };
  await render();
  await step(850);
  await step(1000);
  expect(result.frameStatistics.read().presentedFPS).toBeGreaterThan(0);
});

it('keeps manual publication cadence available to an explicit statistics consumer', async () => {
  props.playing = true;
  const statistics = vi.fn();
  props.onStatistics = statistics;
  await render();
  await step(100);
  await step(200);
  expect(statistics.mock.calls.at(-1)![0].presentedFPS).toBe(10);
});

it('paints manual FPS at native readout cadence while reporting frames and failures immediately', async () => {
  props.playing = true;
  props.preferences = { ...props.preferences, showFrameRate: true };
  const statistics = vi.fn();
  props.onStatistics = statistics;
  await render();
  await step(100);
  await step(200);
  await step(250);
  const renders = io.hookRender.mock.calls.length;
  expect(result.frameStatistics.read().presentedFPS).toBe(10);
  for (const now of [300, 400, 500, 600]) await step(now);
  expect(io.render).toHaveBeenCalledTimes(7);
  expect(io.hookRender).toHaveBeenCalledTimes(renders);
  expect(statistics.mock.calls.at(-1)![0].presentedFPS).not.toBe(10);
  await step(750);
  expect(result.frameStatistics.read().presentedFPS).not.toBe(10);
  io.render.mockRejectedValueOnce(new Error('Frame refused'));
  await step(800);
  expect(result.status.phase).toBe('failed');
  expect(statistics.mock.calls.at(-1)![0].phase).toBe('failed');
});

it.each([2, 3])(
  'publishes through %i reusable buffers without front pixel copies or warm DOM replacement',
  async (bufferCount) => {
    const pool = Array.from({ length: bufferCount }, () => document.createElement('canvas'));
    for (const canvas of pool) {
      canvas.width = 720;
      canvas.height = 360;
    }
    const contexts = pool.map(() => ({
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      drawImage: vi.fn(),
    }));
    let index = 0;
    io.render.mockImplementation((_prepared, frame) => {
      const slot = index++ % bufferCount;
      const release = vi.fn();
      releases.push(release);
      return {
        canvas: pool[slot]!,
        context: contexts[slot]!,
        release,
        generation: frame.generation,
      };
    });
    await render();
    await step(0);
    for (let count = 1; count < bufferCount; count++) {
      props = {
        ...props,
        pausedSourceTime: count + 1,
        pausedResultTime: count + 0.75,
        seekRevision: count,
      };
      await render();
      await step(count * 50);
    }
    expect(contexts[0]!.drawImage).not.toHaveBeenCalled();
    expect(props.host.current!.querySelectorAll('canvas')).toHaveLength(bufferCount);
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    observer.observe(props.host.current!, { childList: true });
    for (let count = bufferCount; count < bufferCount + 4; count++) {
      props = {
        ...props,
        pausedSourceTime: count + 1,
        pausedResultTime: count + 0.75,
        seekRevision: count,
      };
      await render();
      await step(count * 50);
      expect([...props.host.current!.querySelectorAll('canvas')]).toEqual(pool);
      expect(
        props.host.current!.querySelectorAll('canvas[data-preview-front="true"]')
      ).toHaveLength(1);
    }
    expect([...mutations, ...observer.takeRecords()]).toHaveLength(0);
    observer.disconnect();
    for (const context of contexts) expect(context.drawImage).not.toHaveBeenCalled();
    for (const release of releases.slice(0, -1)) expect(release).toHaveBeenCalledOnce();
    expect(releases.at(-1)).not.toHaveBeenCalled();
    props = { ...props, visible: false };
    await render();
    expect(props.host.current!.children).toHaveLength(0);
    for (const release of releases) expect(release).toHaveBeenCalledOnce();
  }
);

it('bounds retained publication nodes when the renderer replaces its reusable surfaces', async () => {
  await render();
  for (let count = 0; count < 7; count++) {
    props = {
      ...props,
      pausedSourceTime: count + 2,
      pausedResultTime: count + 1.75,
      seekRevision: count + 1,
    };
    await render();
    await step(count * 50);
    expect(props.host.current!.children.length).toBeLessThanOrEqual(3);
    expect(props.host.current!.querySelectorAll('canvas[data-preview-front="true"]')).toHaveLength(
      1
    );
  }
  expect(props.host.current!.children).toHaveLength(3);
  for (const release of releases.slice(0, -1)) expect(release).toHaveBeenCalledOnce();
  expect(releases.at(-1)).not.toHaveBeenCalled();
});

it('owns the playing clock before capture and releases it on pending, fallback and teardown', async () => {
  const active = vi.fn();
  const geometry = vi.fn();
  props = { ...props, playing: true, onPresentationActive: active, onGeometry: geometry };
  await render();
  expect(active).toHaveBeenLastCalledWith('source', true);
  expect(io.render).not.toHaveBeenCalled();
  await step(0);
  expect(geometry).toHaveBeenLastCalledWith(null, 1.234567, 'source');
  expect(active).toHaveBeenLastCalledWith('source', false); // The legacy raster has no GPU geometry receipt.
  const before = active.mock.calls.length;
  await render();
  await step(40);
  expect(active.mock.calls.length).toBe(before);
  props = { ...props, sourceToResult: () => null };
  await render();
  act(() => props.video.current!.dispatchEvent(new Event('seeking')));
  await step(80);
  expect(active).toHaveBeenLastCalledWith('source', false);
  props = { ...props, visible: false };
  await render();
  expect(active).toHaveBeenLastCalledWith('source', false);
});

it('keeps the Standard follow/orbit receipt and source clock with the completed front frame', async () => {
  const active = vi.fn();
  const report = vi.fn();
  props = {
    ...props,
    playing: true,
    onPresentationActive: active,
    onGeometry: report,
    preferences: { ...props.preferences, renderer: 'legacy' },
    scene: {
      ...props.scene,
      zoomRegions: [
        {
          ...createQuickEditZoomRegion({ id: 'follow', at: 0, duration: 4, endMax: 4 }),
          transform: { scale: 2.5, centerX: 0.5, centerY: 0.5 },
          enter: { type: 'none', duration: 0 },
          exit: { type: 'none', duration: 0 },
          followCursor: true,
          cursorComposition: { mode: 'orbit', amount: 0.5, smoothness: 0.5 },
          cursorFocus: {
            path: {
              version: 1,
              mode: 'follow',
              gapPolicy: 'hold',
              smoothing: 0.5,
              sensitivity: 0.5,
              segments: [
                {
                  id: 'path',
                  binding: { kind: 'project' },
                  start: 0,
                  end: 4,
                  keys: [
                    { id: 'a', time: 0, x: 0.2, y: 0.4, anchor: 'manual', interpolation: 'smooth' },
                    { id: 'b', time: 4, x: 0.8, y: 0.4, anchor: 'manual', interpolation: 'smooth' },
                  ],
                },
              ],
            },
          },
        },
      ],
    },
  };
  const draw = io.render.getMockImplementation()!;
  const receipts: ReturnType<typeof reviewPresentedGeometry>[] = [];
  io.render.mockImplementation((prepared, frame) => {
    const geometry = reviewPresentedGeometry(
      props.scene,
      { canonical: props.canonical, backing: { width: 720, height: 360 } },
      frame.resultTime
    );
    receipts.push(geometry);
    return { ...draw(prepared, frame), geometry, renderer: { backend: 'legacy' } };
  });
  await render();
  await step(0);
  expect(report).toHaveBeenLastCalledWith(
    { ...receipts[0], generation: 1, sceneGeneration: 1 },
    1.234567,
    'source'
  );
  expect(receipts[0]?.scene.zoomRegions[0]?.cursorFocus).toBeDefined();
  expect(receipts[0]?.camera.spatial?.rotation).not.toEqual([0, 0, 0, 1]);
  expect(active.mock.calls).toEqual([['source', true]]);
  props.video.current!.currentTime = 2;
  await step(40);
  expect(report).toHaveBeenLastCalledWith(
    { ...receipts.at(-1), generation: 1, sceneGeneration: 1 },
    2,
    'source'
  );
  expect(receipts.at(-1)?.camera.centerX).not.toBe(receipts[0]?.camera.centerX);
  expect(active.mock.calls).toEqual([['source', true]]);
  expect(props.host.current!.querySelectorAll('canvas[data-preview-front="true"]')).toHaveLength(1);
  props = { ...props, visible: false };
  await render();
  expect(active).toHaveBeenLastCalledWith('source', false);
});

it('keeps one active clock registration while playing rerenders and GPU receipts advance', async () => {
  const active = vi.fn();
  const draw = io.render.getMockImplementation()!;
  io.render.mockImplementation((...args: unknown[]) => ({
    ...draw(...args),
    geometry: { resultTime: 1 },
  }));
  props = { ...props, playing: true, onPresentationActive: active };
  await render();
  await step(0);
  expect(active.mock.calls).toEqual([['source', true]]);
  props = { ...props, pausedSourceTime: 2, pausedResultTime: 1.75 };
  props.video.current!.currentTime = 2;
  await render();
  await step(40);
  expect(io.render.mock.calls.length).toBeGreaterThan(1);
  expect(active.mock.calls).toEqual([['source', true]]);
  props = { ...props, visible: false };
  await render();
  expect(active.mock.calls).toEqual([
    ['source', true],
    ['source', false],
  ]);
});

it('uses prepared playing RAF admission but keeps retry, visibility and latest scenes after paint', async () => {
  props = { ...props, playing: true };
  const frameOnly = async (value: number) => {
    time = value;
    await act(async () => {
      const callbacks = [...ticks.values()];
      ticks.clear();
      callbacks.forEach((callback) => callback(time));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const tasks = () =>
    act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
  await render();
  await frameOnly(0);
  expect(io.render).not.toHaveBeenCalled();
  await tasks();
  expect(io.render).toHaveBeenCalledOnce();
  await frameOnly(40);
  expect(io.render).toHaveBeenCalledTimes(2);
  act(() => result.retry());
  await frameOnly(80);
  expect(io.render).toHaveBeenCalledTimes(2);
  await tasks();
  expect(io.render).toHaveBeenCalledTimes(3);
  props = { ...props, visible: false };
  await render();
  expect(ticks.size).toBe(0);
  props = {
    ...props,
    visible: true,
    scene: {
      ...props.scene,
      comments: props.scene.comments.map((comment) => ({
        ...comment,
        resolvedText: 'latest scene',
      })),
    },
  };
  await render();
  await frameOnly(120);
  expect(io.render).toHaveBeenCalledTimes(3);
  await tasks();
  expect(io.render).toHaveBeenCalledTimes(4);
  expect(io.prepare.mock.lastCall![0].comments[0].resolvedText).toBe('latest scene');
});

it('keeps the GPU session when a scene enters or leaves overlap eligibility', async () => {
  await render();
  await step(0);
  expect(io.factory).toHaveBeenCalledOnce();
  expect(io.factory.mock.calls[0]![0]).toMatchObject({ maximumInFlight: 2 });
  const comments = props.scene.comments;
  props = { ...props, scene: { ...props.scene, comments: [] } };
  await render();
  await step(40);
  expect(io.factory).toHaveBeenCalledOnce();
  props = { ...props, scene: { ...props.scene, comments } };
  await render();
  await step(80);
  expect(io.factory).toHaveBeenCalledOnce();
});

it('publishes the active GPU frame before using the latest recorded camera path', async () => {
  vi.stubGlobal('VideoDecoder', class {});
  io.sourceProvider.mockImplementation(() => ({
    acquire: vi.fn(async () => ({
      bindings: new Map([['source', { target: 35.8, timestamp: 35.8, source: {} }]]),
      release: vi.fn(),
    })),
    dispose: vi.fn(),
  }));
  io.decodedFrame.mockImplementation((args) => ({
    value: {
      generation: args.sequence,
      fps: 30,
      sourceTime: args.time,
      resultTime: args.time,
      source: { backing: { width: 720, height: 360 }, draw: vi.fn() },
    },
    release: args.releaseSource,
  }));

  const makeFollowRegion = (id: string, at: number, endX: number) => {
    const path = {
      version: 1 as const,
      mode: 'follow' as const,
      smoothing: 0,
      sensitivity: 1,
      gapPolicy: 'hold' as const,
      segments: [
        {
          id: `${id}-seg`,
          start: at,
          end: at + 5,
          binding: { kind: 'project' as const },
          keys: [
            {
              id: `${id}-a`,
              time: at,
              x: 0.2,
              y: 0.5,
              anchor: 'movement' as const,
              interpolation: 'linear' as const,
            },
            {
              id: `${id}-b`,
              time: at + 5,
              x: endX,
              y: 0.5,
              anchor: 'movement' as const,
              interpolation: 'linear' as const,
            },
          ],
        },
      ],
    };
    return {
      ...createQuickEditZoomRegion({ id, at, duration: 5, endMax: 60 }),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none' as const, duration: 0 },
      exit: { type: 'none' as const, duration: 0 },
      followCursor: true,
      cursorFocus: { path, observed: path },
    };
  };

  let livePosition = {
    epoch: 1,
    mapRevision: 1,
    resultTime: 35.8,
    source: { kind: 'video' as const, sourceTime: 35.8, mediaTime: 35.8, segmentId: 'video:0' },
    media: { sourceId: 'source', time: 35.8 },
  };
  const gpuOutput = (frame: { generation: number; sourceTime: number }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 360;
    const release = vi.fn();
    releases.push(release);
    return {
      canvas,
      context: { save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), drawImage: vi.fn() },
      release,
      outputKind: 'gpu-surface' as const,
      retainedProviderBytes: () => 400,
      isRetiredProvider: () => false,
      generation: frame.generation,
      sourceTime: frame.sourceTime,
      renderer: { backend: 'gpu' as const },
    };
  };
  io.render.mockImplementation((_prepared, frame) => gpuOutput(frame));

  Object.defineProperty(props.video.current!, 'duration', { configurable: true, value: 60 });
  props = {
    ...props,
    playing: true,
    readPosition: () => livePosition,
    scene: {
      ...props.scene,
      zoomRegions: [makeFollowRegion('past', 15, 0.4), makeFollowRegion('future', 45, 0.6)],
    },
  };

  const frameOnly = async (value: number) => {
    time = value;
    await act(async () => {
      const callbacks = [...ticks.values()];
      ticks.clear();
      callbacks.forEach((callback) => callback(time));
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    });
  };

  // Publish initial GPU surface to enter prepared-playing-frame cadence.
  await render();
  await step(0);
  expect(io.render).toHaveBeenCalledOnce();
  expect(result.status.phase).toBe('ready');

  // Hold the next ordinary GPU presentation in flight before publish.
  let resolveInFlight!: (value: ReturnType<typeof gpuOutput>) => void;
  let inFlightFrame!: { generation: number; sourceTime: number };
  io.render.mockImplementationOnce((_prepared, frame) => {
    inFlightFrame = frame;
    return new Promise((resolve) => {
      resolveInFlight = resolve;
    });
  });
  await frameOnly(40);
  expect(io.render).toHaveBeenCalledTimes(2);
  const inFlightSignal = io.render.mock.calls[1]![2] as AbortSignal;
  expect(inFlightSignal.aborted).toBe(false);

  // Issue a camera-path-segments-only refresh while the GPU frame is mid-render.
  props = {
    ...props,
    scene: {
      ...props.scene,
      zoomRegions: [makeFollowRegion('past', 15, 0.9), makeFollowRegion('future', 45, 0.95)],
    },
  };
  await render();

  // Control baseline would abort the in-flight frame here; candidate drains it intact.
  expect(inFlightSignal.aborted).toBe(false);
  expect(result.status.phase).toBe('ready');
  expect(io.prepare).toHaveBeenCalledTimes(2);

  // Resolving the held frame publishes once without abort; next RAF tick adopts the new window.
  await act(async () => {
    resolveInFlight(gpuOutput(inFlightFrame));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(releases[0]).toHaveBeenCalledOnce();

  // Advance into the future region on prepared-playing-frame (no setTimeout task needed).
  livePosition = {
    ...livePosition,
    resultTime: 47.5,
    source: { kind: 'video', sourceTime: 47.5, mediaTime: 47.5, segmentId: 'video:0' },
  };
  await frameOnly(80);
  expect(vi.getTimerCount()).toBe(0);
  expect(io.prepare).toHaveBeenCalledTimes(3);
  expect(io.prepare.mock.lastCall![0].zoomRegions[1].cursorFocus.path.segments[0].keys[1].x).toBe(
    0.95
  );
  expect(io.render).toHaveBeenCalledTimes(3);

  // Hard backward seek while another frame is draining immediately aborts it without leaking.
  let resolveSeeked!: (value: ReturnType<typeof gpuOutput>) => void;
  let seekedFrame!: { generation: number; sourceTime: number };
  io.render.mockImplementationOnce((_prepared, frame) => {
    seekedFrame = frame;
    return new Promise((resolve) => {
      resolveSeeked = resolve;
    });
  });
  await frameOnly(120);
  const seekedSignal = io.render.mock.calls[3]![2] as AbortSignal;
  props = {
    ...props,
    scene: {
      ...props.scene,
      zoomRegions: [makeFollowRegion('past', 15, 0.7), makeFollowRegion('future', 45, 0.95)],
    },
  };
  await render();
  expect(seekedSignal.aborted).toBe(false);
  livePosition = {
    epoch: 2,
    mapRevision: 2,
    resultTime: 18,
    source: { kind: 'video', sourceTime: 18, mediaTime: 18, segmentId: 'video:0' },
    media: { sourceId: 'source', time: 18 },
  };
  props = { ...props, seekRevision: 1 };
  await render();
  expect(seekedSignal.aborted).toBe(true);
  await act(async () => {
    resolveSeeked(gpuOutput(seekedFrame));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(releases.at(-1)).toHaveBeenCalledOnce();
  await step(160);
  expect(io.prepare.mock.lastCall![0].zoomRegions[0].cursorFocus.path.segments[0].keys[1].x).toBe(
    0.7
  );
  expect(io.render.mock.lastCall![1].resultTime).toBe(18);

  const visibleGpu = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  const fallbackOutput = (frame: { generation: number; sourceTime: number }) => ({
    ...gpuOutput(frame),
    outputKind: 'canvas2d' as const,
    renderer: { backend: 'legacy' as const, fallbackReason: 'gpu-device' },
  });
  let fallbackFrame!: { generation: number; sourceTime: number };
  let resolveFallback!: (value: ReturnType<typeof fallbackOutput>) => void;
  io.render.mockImplementationOnce((_prepared, frame) => {
    fallbackFrame = frame;
    return new Promise((resolve) => {
      resolveFallback = resolve;
    });
  });
  await frameOnly(200);
  const fallbackSignal = io.render.mock.lastCall![2] as AbortSignal;
  props = {
    ...props,
    scene: {
      ...props.scene,
      zoomRegions: [makeFollowRegion('past', 15, 0.7), makeFollowRegion('future', 45, 0.85)],
    },
  };
  await render();
  expect(fallbackSignal.aborted).toBe(false);
  const previousFallback = fallbackOutput(fallbackFrame);
  await act(async () => {
    resolveFallback(previousFallback);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(visibleGpu);
  expect(previousFallback.release).toHaveBeenCalledOnce();
  io.render.mockImplementation((_prepared, frame) => fallbackOutput(frame));
  await frameOnly(240);
  expect(io.prepare.mock.lastCall![0].zoomRegions[1].cursorFocus.path.segments[0].keys[1].x).toBe(
    0.85
  );
  const latestFallback = io.render.mock.results.at(-1)?.value;
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(
    latestFallback.canvas
  );
});

it('records explicit Start with FPS off and no per-sample editor renders', async () => {
  const reports: PreviewDiagnosticReport[] = [];
  const diagnostics = createReviewPreviewPerformance({
    now: () => time,
    autoSample: false,
    save: async (report, onState) => {
      reports.push(report);
      onState('complete');
    },
  });
  props = {
    ...props,
    playing: true,
    diagnostics,
    preferences: { ...props.preferences, showFrameRate: false },
  };
  await render();
  await step(0);
  await step(50);
  expect(diagnostics.active()).toBe(false);
  await act(async () => diagnostics.start());
  await step(100);
  await step(1200);
  diagnostics.sample();
  const renderCount = io.hookRender.mock.calls.length;
  await step(2400);
  diagnostics.sample();
  expect(io.hookRender).toHaveBeenCalledTimes(renderCount);
  props = { ...props, playing: false };
  await render();
  await step(5000);
  diagnostics.sample();
  expect(diagnostics.readStatus()).toBe('recording');
  await act(async () => diagnostics.stop());
  expect(reports[0]?.samples.length).toBeGreaterThanOrEqual(2);
  expect(
    reports[0]?.samples.some(
      (sample) => sample.publications > 0 && sample.phases.render.completed > 0
    )
  ).toBe(true);
  expect(diagnostics.active()).toBe(false);
  diagnostics.dispose();
});

it('records native presented frames with FPS off and removes the callback on Stop', async () => {
  const reports: PreviewDiagnosticReport[] = [];
  const diagnostics = createReviewPreviewPerformance({
    now: () => time,
    autoSample: false,
    save: async (report, onState) => {
      reports.push(report);
      onState('complete');
    },
  });
  const video = props.video.current!;
  const callbacks: VideoFrameRequestCallback[] = [];
  video.requestVideoFrameCallback = vi.fn((callback) => {
    callbacks.push(callback);
    return callbacks.length;
  });
  video.cancelVideoFrameCallback = vi.fn();
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 });
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 360 });
  props = {
    ...props,
    diagnostics,
    playing: true,
    sourceFrameRate: 30,
    preferences: {
      ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
      frameRate: 'current',
      showFrameRate: false,
    },
  };
  await render();
  expect(result.active).toBe(false);
  expect(callbacks).toHaveLength(0);
  await act(async () => diagnostics.start());
  expect(callbacks).toHaveLength(1);
  const notify = (at: number, frames: number) => {
    time = at;
    act(() =>
      callbacks.at(-1)!(at, {
        presentationTime: at,
        expectedDisplayTime: at,
        width: 640,
        height: 360,
        mediaTime: at / 1000,
        presentedFrames: frames,
      })
    );
  };
  notify(100, 1);
  notify(600, 16);
  notify(1000, 31);
  diagnostics.sample();
  await act(async () => diagnostics.stop());
  expect(reports[0]?.samples[0]).toMatchObject({
    publications: 31,
    context: { route: 'native', backend: 'legacy', width: 640, height: 360 },
  });
  expect(video.cancelVideoFrameCallback).toHaveBeenCalledOnce();
  expect(result.frameStatistics.read().nativeVideoFPS).toBeNull();
  expect(io.render).not.toHaveBeenCalled();
  diagnostics.dispose();
});
