// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createReviewLiveSeekQueue } from './use-live-seek';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function frame() {
  return { canvas: document.createElement('canvas'), release: vi.fn() };
}
const settle = async () => {
  for (let i = 0; i < 24; ++i) await Promise.resolve();
};

it('publishes intermediate samples while moving and renders only the newest pending hover', async () => {
  const first = deferred<ReturnType<typeof frame>>(),
    last = deferred<ReturnType<typeof frame>>();
  const renderAtTime = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => last.promise);
  const renderer = { renderAtTime, dispose: vi.fn() },
    present = vi.fn(),
    clear = vi.fn();
  const open = vi.fn(async () => renderer);
  const queue = createReviewLiveSeekQueue(open, present, clear);
  queue.request(1);
  await settle();
  queue.request(2);
  queue.request(3);
  expect(renderAtTime.mock.calls).toEqual([[1, expect.any(AbortSignal)]]);
  const a = frame();
  first.resolve(a);
  await settle();
  expect(present).toHaveBeenCalledExactlyOnceWith(a, 1);
  expect(a.release).toHaveBeenCalledOnce();
  expect(renderAtTime.mock.calls).toEqual([
    [1, expect.any(AbortSignal)],
    [3, expect.any(AbortSignal)],
  ]);
  const b = frame();
  last.resolve(b);
  await settle();
  expect(present.mock.calls).toEqual([
    [a, 1],
    [b, 3],
  ]);
  expect(b.release).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledOnce();
  queue.dispose();
  expect(renderer.dispose).toHaveBeenCalledOnce();
});

it('rejects the obsolete direction on reversal and displays the final exact sample', async () => {
  const outgoing = deferred<ReturnType<typeof frame>>();
  const incoming = deferred<ReturnType<typeof frame>>();
  const renderer = {
    renderAtTime: vi
      .fn()
      .mockImplementationOnce(() => outgoing.promise)
      .mockImplementationOnce(() => incoming.promise),
    dispose: vi.fn(),
  };
  const present = vi.fn();
  const queue = createReviewLiveSeekQueue(async () => renderer, present, vi.fn());
  queue.request(1);
  await settle();
  queue.request(3);
  queue.request(2);
  const stale = frame();
  outgoing.resolve(stale);
  await settle();
  expect(present).not.toHaveBeenCalled();
  expect(stale.release).toHaveBeenCalledOnce();
  expect(renderer.renderAtTime.mock.calls).toEqual([
    [1, expect.any(AbortSignal)],
    [2, expect.any(AbortSignal)],
  ]);
  expect(renderer.renderAtTime.mock.calls[0]![1].aborted).toBe(true);
  const exact = frame();
  incoming.resolve(exact);
  await settle();
  expect(present).toHaveBeenCalledExactlyOnceWith(exact, 2);
  expect(exact.release).toHaveBeenCalledOnce();
  queue.dispose();
});

it('clears immediately on leave and never publishes a late frame', async () => {
  const job = deferred<ReturnType<typeof frame>>();
  const present = vi.fn(),
    clear = vi.fn();
  const queue = createReviewLiveSeekQueue(
    async () => ({ renderAtTime: async () => job.promise, dispose: vi.fn() }),
    present,
    clear
  );
  queue.request(1);
  await settle();
  queue.request(null);
  expect(clear).toHaveBeenCalledOnce();
  const output = frame();
  job.resolve(output);
  await settle();
  expect(present).not.toHaveBeenCalled();
  expect(output.release).toHaveBeenCalledOnce();
  queue.dispose();
});

it('aborts disposal and releases a renderer that opens after cancellation', async () => {
  const opening = deferred<{
    renderAtTime: (time: number) => Promise<ReturnType<typeof frame>>;
    dispose(): void;
  }>();
  let signal: AbortSignal | undefined;
  const renderer = { renderAtTime: vi.fn(async (_time: number) => frame()), dispose: vi.fn() };
  const queue = createReviewLiveSeekQueue(
    async (value) => {
      signal = value;
      return opening.promise;
    },
    vi.fn(),
    vi.fn()
  );
  queue.request(1);
  await settle();
  expect(signal).toBeDefined();
  queue.dispose();
  queue.dispose();
  expect(signal?.aborted).toBe(true);
  opening.resolve(renderer);
  await settle();
  expect(renderer.dispose).toHaveBeenCalledOnce();
  expect(renderer.renderAtTime).not.toHaveBeenCalled();
});

it('drops failed preparation without a retry loop and accepts the next hover', async () => {
  const renderer = { renderAtTime: vi.fn(async (_time: number) => frame()), dispose: vi.fn() };
  const open = vi
    .fn()
    .mockRejectedValueOnce(new Error('decode unavailable'))
    .mockResolvedValueOnce(renderer);
  const present = vi.fn(),
    clear = vi.fn(),
    queue = createReviewLiveSeekQueue(open, present, clear);
  queue.request(1);
  await settle();
  expect(open).toHaveBeenCalledOnce();
  expect(clear).toHaveBeenCalledOnce();
  queue.request(2);
  await settle();
  expect(open).toHaveBeenCalledTimes(2);
  expect(present).toHaveBeenCalledOnce();
  queue.dispose();
});

it('releases an active frame after disposal without presenting or starting more work', async () => {
  const pending = deferred<ReturnType<typeof frame>>(),
    present = vi.fn();
  const renderer = { renderAtTime: vi.fn(async () => pending.promise), dispose: vi.fn() };
  const queue = createReviewLiveSeekQueue(async () => renderer, present, vi.fn());
  queue.request(1);
  await settle();
  queue.request(2);
  queue.dispose();
  const output = frame();
  pending.resolve(output);
  await settle();
  expect(present).not.toHaveBeenCalled();
  expect(output.release).toHaveBeenCalledOnce();
  expect(renderer.renderAtTime).toHaveBeenCalledOnce();
});

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useReviewLiveSeek } from './use-live-seek';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import { createVideoProjectFromRecording } from '../../features/video/project/factories/creation';
const io = vi.hoisted(() => ({ open: vi.fn(), history: vi.fn() }));
vi.mock('../../workflows/video-review/presentation-main', () => ({
  createReviewPresentationMain: io.open,
}));
vi.mock('../../workflows/video-review/recording-render', () => ({
  createReviewRecordingRenderSource: io.history,
}));

function hookFixture() {
  const source = { width: 64, height: 36, duration: 10, size: 10, mimeType: 'video/mp4' };
  const state: Parameters<typeof useReviewLiveSeek>[1] = {
    advanced: createQuickEditAdvancedState(),
    source,
    resultTime: 0,
    snapshot: {
      document: {
        edits: [
          { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
          {
            id: 'speed',
            kind: 'speed',
            start: 4,
            end: 6,
            requestedStart: 4,
            requestedEnd: 6,
            rate: 2,
            audio: 'speed',
          },
        ],
        annotations: [],
        canvasComments: [],
      },
      snapshot: { workspace: {} },
    },
    exporter: {
      index: {
        duration: 10,
        boundaries: [],
        videoCodec: 'avc',
        audioCodec: null,
        container: 'mp4',
        rotation: 0,
        frameRate: 30,
        width: 64,
        height: 36,
      },
      renderSettings: { frameRate: 0 },
    },
    keyCues: [],
    clickCues: [],
  };
  const resource: Parameters<typeof useReviewLiveSeek>[0] = {
    file: new File(['source'], 'source.mp4'),
    url: 'blob:source',
    telemetry: null,
    session: { readAnnotationResource: vi.fn(async () => new Blob(['asset'])) },
  };
  return { state, resource };
}

it('retains the accepted presentation canvas without copying pixels or rerendering the editor', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const outputs = Array.from({ length: 4 }, frame);
  let next = 0;
  const renderer = {
    renderAdvisoryAtTime: vi.fn(async (_time: number) => outputs[next++]!),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 },
    root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  let renders = 0;
  function Harness() {
    renders++;
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    const move = async (time: number) =>
      act(async () => {
        hook.hover(time, time);
        await settle();
      });
    await move(1);
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(outputs[0]!.canvas);
    expect(outputs[0]!.release).not.toHaveBeenCalled();
    const initial = renders;
    let previous = hook.host.current?.firstChild;
    for (const time of [1.5, 2, 2.5]) {
      await move(time);
      expect(hook.host.current?.dataset['time']).toBe(String(time));
      expect(hook.host.current?.firstChild).not.toBe(previous);
      expect(outputs[next - 2]!.release).toHaveBeenCalledOnce();
      expect(outputs[next - 1]!.release).not.toHaveBeenCalled();
      previous = hook.host.current?.firstChild;
    }
    expect(context.drawImage).not.toHaveBeenCalled();
    expect(renders).toBe(initial);
    await act(async () => hook.clear());
    expect(hook.visible).toBe(false);
    expect(outputs[3]!.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.children).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('hover uses shared cut/speed clocks, restores on leave/blur/seek and never mutates the project', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const renderer = {
    renderAdvisoryAtTime: vi.fn(async (_time: number) => frame()),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture(),
    original = structuredClone(state);
  const raster = { width: 64, height: 36 },
    root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness({ blocked = false }: { blocked?: boolean }) {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, blocked);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    expect(hook.available).toBe(true);
    expect(io.open).not.toHaveBeenCalled();
    await act(async () => hook.setEnabled(true));
    await act(async () => {
      hook.hover(5);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime).toHaveBeenLastCalledWith(
      2.5,
      expect.any(AbortSignal),
      expect.any(Function)
    );
    expect(hook.visible).toBe(true);
    expect(context.drawImage).not.toHaveBeenCalled();
    expect(state).toEqual(original);
    const args = io.open.mock.calls.at(-1)![0];
    expect(args).toMatchObject({
      advisorySourceUrl: resource.url,
      preparedScene: true,
      prepareTransitions: true,
    });
    await args.readAsset('asset');
    expect(resource.session.readAnnotationResource).toHaveBeenCalledWith('asset', args.signal);
    await act(async () => hook.hover(3));
    expect(hook.visible).toBe(false);
    await act(async () => {
      hook.hover(10);
      await settle();
    });
    const last = renderer.renderAdvisoryAtTime.mock.calls.at(-1)![0];
    expect(last).toBeLessThan(7);
    expect(last).toBeGreaterThan(6.99);
    await act(async () => window.dispatchEvent(new Event('blur')));
    expect(hook.visible).toBe(false);
    await act(async () => {
      hook.hover(1);
      await settle();
    });
    expect(hook.visible).toBe(true);
    state.resultTime = 1;
    await act(async () => root.render(<Harness />));
    expect(hook.visible).toBe(false);
    expect(args.signal.aborted).toBe(false);
    await act(async () => {
      hook.hover(1);
      await settle();
    });
    await act(async () => root.render(<Harness blocked />));
    expect(hook.visible).toBe(false);
    expect(args.signal.aborted).toBe(true);
    await act(async () => hook.setEnabled(false));
    expect(hook.visible).toBe(false);
  } finally {
    await act(async () => root.unmount());
    getContext.mockRestore();
    vi.unstubAllGlobals();
    io.open.mockReset();
  }
});

it('bounds archive history to its owned hover renderer and releases it after a failed open', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { state, resource } = hookFixture();
  resource.historyProject = createVideoProjectFromRecording({
    ...state.source,
    recordingId: 'recording',
    filename: 'source.mp4',
  });
  resource.telemetry = {
    recordingId: 'recording',
    createdAt: 1,
    updatedAt: 1,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    signals: [],
    actionEvents: [],
  };
  const history = { dispose: vi.fn() };
  io.history.mockReturnValue(history);
  io.open.mockRejectedValue(new Error('unsupported decoder'));
  const root = createRoot(document.createElement('div')),
    raster = { width: 64, height: 36 };
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return null;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => hook.setEnabled(true));
    await act(async () => {
      hook.hover(5);
      await settle();
    });
    expect(io.history).toHaveBeenCalledWith(
      expect.objectContaining({
        project: resource.historyProject,
        advanced: state.advanced,
        edits: state.snapshot.document.edits,
      })
    );
    expect(history.dispose).toHaveBeenCalledOnce();
    expect(hook.visible).toBe(false);
    expect(io.open).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    io.open.mockReset();
    io.history.mockReset();
    vi.unstubAllGlobals();
  }
});

it('invalidates an unheld hover after a result-only seek within the same freeze', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  io.open.mockResolvedValue({ renderAdvisoryAtTime: vi.fn(async () => frame()), dispose: vi.fn() });
  const { state, resource } = hookFixture();
  const input = Object.assign(state, { resultTime: 6.1 });
  input.snapshot.document.edits = [
    {
      id: 'freeze',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 3,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ];
  const root = createRoot(document.createElement('div')),
    raster = { width: 64, height: 36 };
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, input, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => {
      hook.hover(4, 6.9);
      await settle();
    });
    expect(hook.visible).toBe(true);
    input.resultTime = 6.5;
    await act(async () => root.render(<Harness />));
    expect(hook.visible).toBe(false);
  } finally {
    await act(async () => root.unmount());
    getContext.mockRestore();
    vi.unstubAllGlobals();
    io.open.mockReset();
  }
});

it('keeps freeze hover through cached and late wrong-result receipts; clears on exact completion or Play', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  io.open.mockResolvedValue({ renderAdvisoryAtTime: vi.fn(async () => frame()), dispose: vi.fn() });
  const { state, resource } = hookFixture();
  state.resultTime = 6.1;
  state.snapshot.document.edits = [
    {
      id: 'freeze',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 3,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ];
  const root = createRoot(document.createElement('div')),
    raster = { width: 64, height: 36 };
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness({ blocked = false }: { blocked?: boolean }) {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, blocked);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => hook.onPresentedTime(6.1));
    await act(async () => {
      hook.hover(4, 6.9);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => hook.hold());
    await act(async () => hook.commit(6.9));
    state.resultTime = 6.9;
    await act(async () => root.render(<Harness />));
    expect(hook.visible).toBe(true);
    await act(async () => hook.onPresentedTime(6.1));
    expect(hook.visible).toBe(true);
    await act(async () => hook.onPresentedTime(6.9));
    expect(hook.visible).toBe(false);
    await act(async () => {
      hook.hover(4, 6.4);
      await settle();
    });
    await act(async () => hook.hold());
    await act(async () => hook.finishIntent(() => 6.9));
    await act(async () => settle());
    expect(hook.visible).toBe(false);
    await act(async () => {
      hook.hover(4, 6.4);
      await settle();
    });
    await act(async () => {
      hook.hold();
      hook.commit(6.4);
    });
    expect(hook.visible).toBe(true);
    await act(async () => root.render(<Harness blocked />));
    expect(hook.visible).toBe(false);
  } finally {
    await act(async () => root.unmount());
    getContext.mockRestore();
    vi.unstubAllGlobals();
    io.open.mockReset();
  }
});

it('retains the live seek renderer across paused seeks and subsequent hovers without teardown', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const renderer = {
    renderAdvisoryAtTime: vi.fn(async (_time: number) => frame()),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => {
      hook.hover(1);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(io.open).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).not.toHaveBeenCalled();

    // Baseline before fix: anchorTime (state.resultTime) is in the queue useEffect deps,
    // so each seek tears down the live seek queue/renderer and reopens createReviewPresentationMain on the next hover.
    for (const [seekTime, hoverTime] of [
      [1, 5],
      [2, 7],
    ] as const) {
      state.resultTime = seekTime;
      await act(async () => root.render(<Harness />));
      expect(hook.visible).toBe(false);
      await act(async () => {
        hook.hover(hoverTime);
        await settle();
      });
      expect(hook.visible).toBe(true);
    }

    expect(io.open).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    getContext.mockRestore();
    vi.unstubAllGlobals();
    io.open.mockReset();
  }
  expect(renderer.dispose).toHaveBeenCalledTimes(1);
});

it('cancels stale hover work and releases its lease on paused seek while retaining the renderer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const staleJob = deferred<ReturnType<typeof frame>>();
  const freshJob = deferred<ReturnType<typeof frame>>();
  const signals: AbortSignal[] = [];
  const renderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce((_time: number, signal: AbortSignal) => {
        signals.push(signal);
        return staleJob.promise;
      })
      .mockImplementationOnce((_time: number, signal: AbortSignal) => {
        signals.push(signal);
        return freshJob.promise;
      }),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => {
      hook.hover(1);
      await settle();
    });
    expect(io.open).toHaveBeenCalledTimes(1);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(false);

    // Seek while hover render is still in flight: abort stale work without disposing renderer.
    state.resultTime = 2;
    await act(async () => root.render(<Harness />));
    expect(hook.visible).toBe(false);
    expect(signals[0]!.aborted).toBe(true);
    expect(renderer.dispose).not.toHaveBeenCalled();

    // Late resolution of the stale render must not publish and must release its frame lease.
    const staleFrame = frame();
    await act(async () => {
      staleJob.resolve(staleFrame);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(staleFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.children).toHaveLength(0);

    // Subsequent hover reuses the retained renderer and publishes cleanly.
    const freshFrame = frame();
    await act(async () => {
      hook.hover(5);
      await settle();
    });
    expect(io.open).toHaveBeenCalledTimes(1);
    expect(signals).toHaveLength(2);
    expect(signals[1]!.aborted).toBe(false);
    await act(async () => {
      freshJob.resolve(freshFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(freshFrame.canvas);
    expect(freshFrame.release).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    getContext.mockRestore();
    vi.unstubAllGlobals();
    io.open.mockReset();
  }
  expect(renderer.dispose).toHaveBeenCalledTimes(1);
});

it('ignores repeated null requests when already cleared without invoking clear or opening the renderer', async () => {
  const renderer = { renderAtTime: vi.fn(async (_time: number) => frame()), dispose: vi.fn() };
  const open = vi.fn(async () => renderer);
  const present = vi.fn();
  const clear = vi.fn();
  const queue = createReviewLiveSeekQueue(open, present, clear);
  try {
    // Clearing before any active hover must not trigger clear() or open the renderer.
    queue.request(null);
    queue.request(null);
    await settle();
    expect(open).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();

    // After one active hover, only the first null request clears; repeated null requests are no-ops.
    queue.request(1);
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(present).toHaveBeenCalledTimes(1);

    queue.request(null);
    expect(clear).toHaveBeenCalledTimes(1);
    queue.request(null);
    queue.request(null);
    queue.request(null);
    await settle();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(renderer.renderAtTime).toHaveBeenCalledTimes(1);
  } finally {
    queue.dispose();
  }
});

it('publishes and clears hover frames without triggering parent React commits', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const outputs = Array.from({ length: 2 }, frame);
  let next = 0;
  const renderer = {
    renderAdvisoryAtTime: vi.fn(async (_time: number) => outputs[next++]!),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  let renders = 0;
  function Harness() {
    renders++;
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    const initial = renders;

    // Cycle 1: publish then clear must update the imperative host without committing the parent.
    await act(async () => {
      hook.hover(1, 1);
      await settle();
    });
    expect(hook.host.current?.firstChild).toBe(outputs[0]!.canvas);
    expect(outputs[0]!.release).not.toHaveBeenCalled();

    await act(async () => hook.clear());
    expect(hook.host.current?.children).toHaveLength(0);
    expect(outputs[0]!.release).toHaveBeenCalledOnce();

    // Cycle 2: second publish then clear must also avoid parent React commits.
    await act(async () => {
      hook.hover(2, 2);
      await settle();
    });
    expect(hook.host.current?.firstChild).toBe(outputs[1]!.canvas);
    expect(outputs[1]!.release).not.toHaveBeenCalled();

    await act(async () => hook.clear());
    expect(hook.host.current?.children).toHaveLength(0);
    expect(outputs[1]!.release).toHaveBeenCalledOnce();

    expect(renders).toBe(initial);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});
