// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { ReviewSequenceContext } from './use-sequence';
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

it('reads only the newest hover and its edit after opening a cold session', async () => {
  const picture = frame();
  const renderer = { renderAtTime: vi.fn(async () => picture), dispose: vi.fn() };
  const opening = deferred<typeof renderer>();
  const open = vi.fn(() => opening.promise);
  const present = vi.fn();
  const queue = createReviewLiveSeekQueue(open, present, vi.fn());
  queue.request(1.089, {});
  await settle();
  expect(open).toHaveBeenCalledOnce();
  queue.request(4, {});
  const latest = { zoomRegions: [] };
  queue.request(6, latest);
  opening.resolve(renderer);
  await settle();
  expect(renderer.renderAtTime).toHaveBeenCalledExactlyOnceWith(6, expect.any(AbortSignal), latest);
  expect(present).toHaveBeenCalledExactlyOnceWith(picture, 6);
  expect(picture.release).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledOnce();
  queue.dispose();
});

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

it('retargets a distant initial decode but bounds cancellation during continuous movement', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const first = deferred<ReturnType<typeof frame>>();
  const second = deferred<ReturnType<typeof frame>>();
  const output = frame();
  const renderer = {
    readingSource: true,
    renderAtTime: vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockResolvedValue(output),
    dispose: vi.fn(),
  };
  const open = vi.fn(async () => renderer);
  const present = vi.fn();
  const queue = createReviewLiveSeekQueue(open, present, vi.fn());
  try {
    queue.prime();
    await settle();
    expect(open).toHaveBeenCalledOnce();
    expect(renderer.renderAtTime).not.toHaveBeenCalled();
    queue.request(1);
    await settle();
    queue.request(1.05);
    expect(renderer.renderAtTime.mock.calls[0]![1].aborted).toBe(false);
    queue.request(3);
    expect(renderer.renderAtTime.mock.calls[0]![1].aborted).toBe(true);
    const stale = frame();
    first.resolve(stale);
    await settle();
    expect(stale.release).toHaveBeenCalledOnce();
    expect(present).not.toHaveBeenCalled();
    now.mockReturnValue(100);
    queue.request(6);
    expect(renderer.renderAtTime.mock.calls[1]![1].aborted).toBe(false);
    const intermediate = frame();
    second.resolve(intermediate);
    await settle();
    expect(present.mock.calls).toEqual([
      [intermediate, 3],
      [output, 6],
    ]);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    queue.dispose();
    now.mockRestore();
  }
});

it('retries a failed idle open on demand without clearing the paused frame', async () => {
  const picture = frame();
  const renderer = { renderAtTime: vi.fn(async () => picture), dispose: vi.fn() };
  const open = vi
    .fn()
    .mockRejectedValueOnce(new Error('idle open failed'))
    .mockResolvedValue(renderer);
  const present = vi.fn(),
    clear = vi.fn();
  const queue = createReviewLiveSeekQueue(open, present, clear);
  queue.prime();
  await settle();
  expect(clear).not.toHaveBeenCalled();
  queue.request(2);
  await settle();
  expect(present).toHaveBeenCalledExactlyOnceWith(picture, 2);
  expect(open).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenNthCalledWith(1, expect.any(AbortSignal), true);
  expect(open).toHaveBeenNthCalledWith(2, expect.any(AbortSignal), false);
  queue.dispose();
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

import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReviewTimeline } from './timeline';
import { useReviewEdits } from './use-edits';
import { useReviewGestureGuide, type ReviewKeyDragDraft } from './timeline-resize-guide';
import { useReviewLiveSeek } from './use-live-seek';
import type { ReviewAdvisorySceneOverride } from '../../workflows/video-review/presentation-main';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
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

it('prepares an idle hover session only after a current player picture and retires it on Play', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('navigator', { gpu: {} });
  let idle!: () => void;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
    idle = callback;
    return 1;
  });
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const renderer = { renderAdvisoryAtTime: vi.fn(), dispose: vi.fn() };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness({ blocked }: { blocked: boolean }) {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, blocked);
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness blocked={false} />));
    vi.advanceTimersByTime(300);
    idle();
    expect(io.open).not.toHaveBeenCalled();
    await act(async () => root.render(<Harness blocked />));
    await act(async () => root.render(<Harness blocked={false} />));
    hook.onPresentedTime(0, { resultTime: 0, currentScene: true });
    vi.advanceTimersByTime(300);
    idle();
    await settle();
    expect(io.open).toHaveBeenCalledOnce();
    expect(renderer.renderAdvisoryAtTime).not.toHaveBeenCalled();
    await act(async () => root.render(<Harness blocked />));
    expect(renderer.dispose).toHaveBeenCalledOnce();
    idle();
    expect(io.open).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    io.open.mockReset();
    visibility.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('requests the draft edge past the saved end only when live preview is enabled', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const renderer = { renderAdvisoryAtTime: vi.fn(async () => frame()), dispose: vi.fn() };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 };
  const sequence = sequenceFixture(10);
  const montage = prepareSequenceExecution(sequence, raster, { read: vi.fn() });
  const track = sequence.tracks[0]!;
  const draft = {
    trackId: track.id,
    clip: { ...track.clips[0]!, rate: 0.5 },
    edge: 'end' as const,
  };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness({ enabled }: { enabled: boolean }) {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false, {
      enabled,
      onChange: vi.fn(),
    });
    return <div ref={hook.host} />;
  }
  try {
    for (const enabled of [false, true]) {
      await act(async () =>
        root.render(
          <ReviewSequenceContext.Provider value={montage}>
            <Harness enabled={enabled} />
          </ReviewSequenceContext.Provider>
        )
      );
      await act(async () => {
        hook.resizePreview(10, 10, draft);
        await settle();
      });
      if (!enabled) expect(renderer.renderAdvisoryAtTime).not.toHaveBeenCalled();
      else
        expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledExactlyOnceWith(
          20 - 1e-6,
          expect.any(AbortSignal),
          expect.any(Function),
          { clipResize: draft }
        );
      await act(async () => hook.resizePreview(null));
      expect(hook.visible).toBe(false);
    }
  } finally {
    await act(async () => root.unmount());
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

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

it('supersedes hold for resizePreview, coalesces edges, ignores hover, and keeps click handoff', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const hoverJob = deferred<ReturnType<typeof frame>>();
  const firstResizeJob = deferred<ReturnType<typeof frame>>();
  const finalResizeJob = deferred<ReturnType<typeof frame>>();
  const handoffHoverJob = deferred<ReturnType<typeof frame>>();
  const signals: AbortSignal[] = [];
  const renderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce((_time: number, signal: AbortSignal) => {
        signals.push(signal);
        return hoverJob.promise;
      })
      .mockImplementationOnce((_time: number, signal: AbortSignal) => {
        signals.push(signal);
        return firstResizeJob.promise;
      })
      .mockImplementationOnce((_time: number, signal: AbortSignal) => {
        signals.push(signal);
        return finalResizeJob.promise;
      })
      .mockImplementationOnce((_time: number, signal: AbortSignal) => {
        signals.push(signal);
        return handoffHoverJob.promise;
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

    // Ordinary hover publishes a frame, then pointerdown hold() starts a pending click handoff.
    const hoverFrame = frame();
    await act(async () => {
      hook.hover(1);
      await settle();
      hoverJob.resolve(hoverFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.dataset['time']).toBe('1');

    await act(async () => {
      hook.hold();
      hook.hover(null);
    });
    expect(hook.visible).toBe(true);

    // Resize preview supersedes pointerdown hold() and maps source 5 through cut [2,4] + 2x speed [4,6] -> result 2.5.
    await act(async () => {
      hook.resizePreview(5);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime.mock.calls.map((call) => call[0])).toEqual([1, 2.5]);

    // While resize preview is active, hold() and interleaved hover(null)/hover(t) must not close or overwrite it.
    await act(async () => {
      hook.hold();
      hook.hover(null);
      hook.hover(1.5);
      hook.hover(null);
      // Coalesce obsolete intermediate edges (5.4 -> 6.0) while 2.5 is still in flight; 6.0 maps to result 3.0.
      hook.resizePreview(5.4);
      hook.resizePreview(6);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime.mock.calls.map((call) => call[0])).toEqual([1, 2.5]);

    // Intermediate ready frame publishes, then the coalesced final stationary edge (3.0) renders and publishes.
    const intermediateFrame = frame();
    await act(async () => {
      firstResizeJob.resolve(intermediateFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.dataset['time']).toBe('2.5');
    expect(hook.host.current?.firstChild).toBe(intermediateFrame.canvas);
    expect(hoverFrame.release).toHaveBeenCalledOnce();
    expect(renderer.renderAdvisoryAtTime.mock.calls.map((call) => call[0])).toEqual([1, 2.5, 3]);

    const exactFrame = frame();
    await act(async () => {
      finalResizeJob.resolve(exactFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.dataset['time']).toBe('3');
    expect(hook.host.current?.firstChild).toBe(exactFrame.canvas);
    expect(intermediateFrame.release).toHaveBeenCalledOnce();

    // Clearing resize preview releases the frame and restores normal hover + click handoff.
    await act(async () => {
      hook.resizePreview(null);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(exactFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.children).toHaveLength(0);

    const nextHoverFrame = frame();
    await act(async () => {
      hook.hover(1.2);
      await settle();
      handoffHoverJob.resolve(nextHoverFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      hook.hold();
      hook.commit(1.2);
    });
    expect(hook.visible).toBe(true);
    await act(async () => hook.onPresentedTime(1.2));
    expect(hook.visible).toBe(false);
    expect(nextHoverFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('clears resizePreview on option disable, resource change, and unmount while aborting late renders', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const freezeJob = deferred<ReturnType<typeof frame>>();
  const disableJob = deferred<ReturnType<typeof frame>>();
  const resourceJob = deferred<ReturnType<typeof frame>>();
  const unmountJob = deferred<ReturnType<typeof frame>>();
  const signals: AbortSignal[] = [];
  const createRenderer = (jobs: Array<ReturnType<typeof deferred<ReturnType<typeof frame>>>>) => ({
    renderAdvisoryAtTime: vi.fn((_time: number, signal: AbortSignal) => {
      signals.push(signal);
      return jobs.shift()!.promise;
    }),
    dispose: vi.fn(),
  });
  const firstRenderer = createRenderer([freezeJob, disableJob]);
  const secondRenderer = createRenderer([resourceJob]);
  const thirdRenderer = createRenderer([unmountJob]);
  io.open
    .mockResolvedValueOnce(firstRenderer)
    .mockResolvedValueOnce(secondRenderer)
    .mockResolvedValueOnce(thirdRenderer);
  const { state, resource } = hookFixture();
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
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  let activeResource = resource;
  function Harness() {
    hook = useReviewLiveSeek(
      activeResource,
      state,
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      raster,
      false
    );
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness />));

    // Hold/Freeze result-time mapping renders the exact result time inside the hold.
    const holdFrame = frame();
    await act(async () => {
      hook.resizePreview(4, 5.5);
      await settle();
      freezeJob.resolve(holdFrame);
      await settle();
    });
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenLastCalledWith(
      5.5,
      expect.any(AbortSignal),
      expect.any(Function)
    );
    expect(hook.visible).toBe(true);

    // Turning off the option while another resize frame is in flight clears immediately and drops late frames.
    await act(async () => {
      hook.resizePreview(4, 6.2);
      await settle();
    });
    await act(async () => hook.setEnabled(false));
    expect(hook.visible).toBe(false);
    expect(holdFrame.release).toHaveBeenCalledOnce();
    expect(firstRenderer.dispose).toHaveBeenCalledOnce();
    const lateDisableFrame = frame();
    await act(async () => {
      disableJob.resolve(lateDisableFrame);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(lateDisableFrame.release).toHaveBeenCalledOnce();

    // Re-enable, start resize, then switch resource while render is in flight.
    await act(async () => hook.setEnabled(true));
    await act(async () => {
      hook.resizePreview(4, 5.2);
      await settle();
    });
    activeResource = { ...resource, url: 'blob:next-source' };
    await act(async () => root.render(<Harness />));
    expect(hook.visible).toBe(false);
    expect(secondRenderer.dispose).toHaveBeenCalledOnce();
    const lateResourceFrame = frame();
    await act(async () => {
      resourceJob.resolve(lateResourceFrame);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(lateResourceFrame.release).toHaveBeenCalledOnce();

    // Unmounting while a resize render is in flight disposes and drops the late frame.
    await act(async () => {
      hook.resizePreview(4, 5.8);
      await settle();
    });
    await act(async () => root.unmount());
    expect(thirdRenderer.dispose).toHaveBeenCalledOnce();
    const lateUnmountFrame = frame();
    await act(async () => {
      unmountJob.resolve(lateUnmountFrame);
      await settle();
    });
    expect(lateUnmountFrame.release).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('previews resize edge during ReviewTimeline drag without blocking move/commit or playhead', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const hoverJob = deferred<ReturnType<typeof frame>>();
  const initialEdgeJob = deferred<ReturnType<typeof frame>>();
  const draggedEdgeJob = deferred<ReturnType<typeof frame>>();
  const renderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce(() => hoverJob.promise)
      .mockImplementationOnce(() => initialEdgeJob.promise)
      .mockImplementationOnce(() => draggedEdgeJob.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  state.snapshot.document.edits = [
    {
      id: 'speed-1',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
  ];
  const onSeek = vi.fn();
  const onChangeEdit = vi.fn();
  const raster = { width: 64, height: 36 };
  const host = document.createElement('div');
  const root = createRoot(host);
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return (
      <>
        <div ref={hook.host} />
        <ReviewTimeline
          sourceId="src-1"
          duration={10}
          time={0}
          playing={false}
          selection={{ kind: 'point', time: 0 }}
          edits={state.snapshot.document.edits}
          annotations={[]}
          markers={[]}
          onSeek={onSeek}
          onSelect={vi.fn()}
          onPlay={vi.fn()}
          onMarker={vi.fn()}
          onComment={vi.fn()}
          onChangeEdit={onChangeEdit}
          onHoverTime={hook.hover}
          onResizePreviewTime={hook.resizePreview}
          onHoverIntent={(starting) => {
            if (starting) hook.hold();
            else hook.finishIntent(() => state.resultTime ?? undefined);
          }}
        />
      </>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, gutter + 1000, 100));
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(gutter, 0, 1000, 48));
    const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;

    // 1. Hover before pointerdown so hold() activates on pointerdown.
    const hoverFrame = frame();
    await act(async () => {
      endHandle.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: gutter + 400, buttons: 0 })
      );
      await settle();
      hoverJob.resolve(hoverFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);

    // 2. Pointerdown on resize handle, drag past duration (clamped to accepted edge 10), and commit
    //    WITHOUT resolving the deferred resize render promises first.
    const dispatchPointer = (target: Element, type: string, clientX: number, buttons = 1) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        button: 0,
        buttons,
        clientX,
        altKey: true,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };
    act(() => {
      dispatchPointer(endHandle, 'pointerdown', gutter + 400, 1);
    });
    await act(async () => {
      await settle();
    });
    // Accepted edge at pointerdown is 4.0 -> result time 3.0 (speed [2,4] at 2x).
    expect(renderer.renderAdvisoryAtTime.mock.calls.at(-1)?.[0]).toBe(3);

    // Drag to source 6.0 (result 5.0) while initialEdgeJob is still pending, then resolve initial frame
    // and keep draggedEdgeJob pending across the pointerup commit.
    act(() => {
      dispatchPointer(block, 'pointermove', gutter + 600, 1);
    });
    const initialFrame = frame();
    await act(async () => {
      initialEdgeJob.resolve(initialFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.dataset['time']).toBe('3');
    expect(renderer.renderAdvisoryAtTime.mock.calls.at(-1)?.[0]).toBe(5);

    // Commit on pointerup happens immediately even while draggedEdgeJob is still unresolved.
    await act(async () => {
      dispatchPointer(block, 'pointerup', gutter + 600, 0);
      await settle();
    });
    expect(onChangeEdit).toHaveBeenCalledExactlyOnceWith(state.snapshot.document.edits[0], {
      kind: 'range',
      start: 2,
      end: 6,
    });
    expect(onSeek).not.toHaveBeenCalled();
    expect(hook.visible).toBe(false);
    expect(initialFrame.release).toHaveBeenCalledOnce();

    // Late resolution of the pending drag render must not publish and must release its frame.
    const lateFrame = frame();
    await act(async () => {
      draggedEdgeJob.resolve(lateFrame);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(lateFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('holds edge frame across commit while hover renders and clears on leave or cancel', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const edgeJob = deferred<ReturnType<typeof frame>>();
  const postCommitHoverJob = deferred<ReturnType<typeof frame>>();
  const movedHoverJob = deferred<ReturnType<typeof frame>>();
  const leaveEdgeJob = deferred<ReturnType<typeof frame>>();
  const leaveHoverJob = deferred<ReturnType<typeof frame>>();
  const cancelEdgeJob = deferred<ReturnType<typeof frame>>();
  const makeRenderer = (jobs: Array<ReturnType<typeof deferred<ReturnType<typeof frame>>>>) => ({
    renderAdvisoryAtTime: vi.fn(() => jobs.shift()!.promise),
    dispose: vi.fn(),
  });
  const firstRenderer = makeRenderer([edgeJob]);
  const secondRenderer = makeRenderer([postCommitHoverJob, movedHoverJob, leaveEdgeJob]);
  const thirdRenderer = makeRenderer([leaveHoverJob, cancelEdgeJob]);
  io.open
    .mockResolvedValueOnce(firstRenderer)
    .mockResolvedValueOnce(secondRenderer)
    .mockResolvedValueOnce(thirdRenderer);
  const { state, resource } = hookFixture();
  state.resultTime = 0.9;
  const initialEdits: typeof state.snapshot.document.edits = [
    {
      id: 'speed-1',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
  ];
  const onSeek = vi.fn();
  const raster = { width: 64, height: 36 };
  const host = document.createElement('div');
  const root = createRoot(host);
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    const [edits, setEdits] = useState(initialEdits);
    const currentState = {
      ...state,
      snapshot: {
        ...state.snapshot,
        document: { ...state.snapshot.document, edits },
      },
    };
    hook = useReviewLiveSeek(
      resource,
      currentState,
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      raster,
      false
    );
    return (
      <>
        <div ref={hook.host} />
        <ReviewTimeline
          sourceId="src-1"
          duration={10}
          time={0.9}
          resultTime={0.9}
          playing={false}
          selection={{ kind: 'point', time: 0.9 }}
          edits={edits}
          annotations={[]}
          markers={[]}
          onSeek={onSeek}
          onSelect={vi.fn()}
          onPlay={vi.fn()}
          onMarker={vi.fn()}
          onComment={vi.fn()}
          onChangeEdit={(edit, range) => {
            if (range.kind !== 'range') return;
            setEdits((current) =>
              current.map((item) =>
                item.id === edit.id
                  ? {
                      ...item,
                      start: range.start,
                      end: range.end,
                      requestedStart: range.start,
                      requestedEnd: range.end,
                    }
                  : item
              )
            );
          }}
          onHoverTime={hook.hover}
          onResizePreviewTime={hook.resizePreview}
          onResizePreviewRelease={hook.releaseResize}
          onHoverIntent={(starting) => {
            if (starting) hook.hold();
            else hook.finishIntent(() => currentState.resultTime ?? undefined);
          }}
        />
      </>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, gutter + 1000, 100));
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(gutter, 0, 1000, 48));
    const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
    const dispatchPointer = (target: Element, type: string, clientX: number, buttons = 1) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        button: 0,
        buttons,
        clientX,
        altKey: true,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };

    // Drag edge to source 6 (result 5) and accept the edge frame.
    await act(async () => {
      dispatchPointer(endHandle, 'pointerdown', gutter + 400, 1);
      dispatchPointer(block, 'pointermove', gutter + 600, 1);
      await settle();
    });
    const edgeFrame = frame();
    await act(async () => {
      edgeJob.resolve(edgeFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.hidden).toBe(false);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);

    // Accepted pointerup commits [2, 6] and starts a pending hover frame on the updated project.
    await act(async () => {
      dispatchPointer(block, 'pointerup', gutter + 600, 0);
      await settle();
    });
    expect(firstRenderer.dispose).toHaveBeenCalledOnce();
    expect(secondRenderer.renderAdvisoryAtTime).toHaveBeenCalledWith(
      4,
      expect.any(AbortSignal),
      expect.any(Function)
    );
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.hidden).toBe(false);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(onSeek).not.toHaveBeenCalled();

    // Moving immediately after release catches up to the cursor without flashing to playhead.
    await act(async () => {
      dispatchPointer(plane, 'pointermove', gutter + 700, 0);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);

    const postCommitFrame = frame();
    await act(async () => {
      postCommitHoverJob.resolve(postCommitFrame);
      await settle();
    });
    expect(edgeFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.firstChild).toBe(postCommitFrame.canvas);
    expect(hook.host.current?.dataset['time']).toBe('4');

    const movedFrame = frame();
    await act(async () => {
      movedHoverJob.resolve(movedFrame);
      await settle();
    });
    expect(postCommitFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.firstChild).toBe(movedFrame.canvas);
    expect(hook.host.current?.dataset['time']).toBe('5');

    // Pointer leave during pending post-release hover clears immediately and drops late frames.
    await act(async () => {
      dispatchPointer(endHandle, 'pointerdown', gutter + 600, 1);
      dispatchPointer(block, 'pointermove', gutter + 500, 1);
      await settle();
    });
    const leaveEdgeFrame = frame();
    await act(async () => {
      leaveEdgeJob.resolve(leaveEdgeFrame);
      await settle();
    });
    await act(async () => {
      dispatchPointer(block, 'pointerup', gutter + 500, 0);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(leaveEdgeFrame.canvas);

    await act(async () => {
      const leave = new MouseEvent('pointerout', {
        bubbles: true,
        relatedTarget: document.body,
      });
      Object.defineProperty(leave, 'pointerId', { value: 1 });
      plane.dispatchEvent(leave);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.hidden).toBe(true);
    expect(leaveEdgeFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.children).toHaveLength(0);

    const lateLeaveFrame = frame();
    await act(async () => {
      leaveHoverJob.resolve(lateLeaveFrame);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(lateLeaveFrame.release).toHaveBeenCalledOnce();

    // Escape cancel clears immediately without activating post-release continuity.
    await act(async () => {
      dispatchPointer(endHandle, 'pointerdown', gutter + 500, 1);
      dispatchPointer(block, 'pointermove', gutter + 700, 1);
      await settle();
    });
    const cancelEdgeFrame = frame();
    await act(async () => {
      cancelEdgeJob.resolve(cancelEdgeFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.hidden).toBe(true);
    expect(cancelEdgeFrame.release).toHaveBeenCalledOnce();
    expect(onSeek).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('coalesces exact time+candidate pairs in the queue and clears override on the next normal hover', async () => {
  const first = deferred<ReturnType<typeof frame>>();
  const last = deferred<ReturnType<typeof frame>>();
  const sameTime = deferred<ReturnType<typeof frame>>();
  const nextHover = deferred<ReturnType<typeof frame>>();
  const renderAtTime = vi
    .fn()
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => last.promise)
    .mockImplementationOnce(() => sameTime.promise)
    .mockImplementationOnce(() => nextHover.promise);
  const renderer = { renderAtTime, dispose: vi.fn() };
  const open = vi.fn(async () => renderer);
  const present = vi.fn();
  const clear = vi.fn();
  const queue = createReviewLiveSeekQueue(open, present, clear);
  const overrideA: ReviewAdvisorySceneOverride = { zoomRegions: [] };
  const overrideB: ReviewAdvisorySceneOverride = { cursorMotions: [] };
  const overrideC: ReviewAdvisorySceneOverride = { zoomRegions: [] };
  const overrideD: ReviewAdvisorySceneOverride = { cursorMotions: [] };
  try {
    queue.request(1, overrideA);
    await settle();
    queue.request(2, overrideB);
    queue.request(3, overrideC);
    expect(renderAtTime.mock.calls).toEqual([[1, expect.any(AbortSignal), overrideA]]);
    expect(renderAtTime.mock.calls[0]![1].aborted).toBe(false);

    const a = frame();
    first.resolve(a);
    await settle();
    expect(present).toHaveBeenCalledExactlyOnceWith(a, 1);
    expect(renderAtTime.mock.calls).toEqual([
      [1, expect.any(AbortSignal), overrideA],
      [3, expect.any(AbortSignal), overrideC],
    ]);

    const b = frame();
    last.resolve(b);
    await settle();
    expect(present.mock.calls).toEqual([
      [a, 1],
      [b, 3],
    ]);

    // Same timestamp with a new candidate override renders the updated candidate.
    queue.request(3, overrideD);
    await settle();
    expect(renderAtTime.mock.calls.at(-1)).toEqual([3, expect.any(AbortSignal), overrideD]);
    const c = frame();
    sameTime.resolve(c);
    await settle();

    // Ending key drag and starting normal hover passes no scene override.
    queue.request(null);
    expect(clear).toHaveBeenCalledOnce();
    queue.request(4);
    await settle();
    expect(renderAtTime.mock.calls.at(-1)).toEqual([4, expect.any(AbortSignal)]);
    const d = frame();
    nextHover.resolve(d);
    await settle();
    expect(open).toHaveBeenCalledOnce();
  } finally {
    queue.dispose();
  }
});

it('applies key-drag draft override via ReviewTimeline without reopening Main or release continuity', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const firstJob = deferred<ReturnType<typeof frame>>();
  const finalJob = deferred<ReturnType<typeof frame>>();
  const annotationJob = deferred<ReturnType<typeof frame>>();
  const hoverJob = deferred<ReturnType<typeof frame>>();
  const renderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce(() => firstJob.promise)
      .mockImplementationOnce(() => finalJob.promise)
      .mockImplementationOnce(() => annotationJob.promise)
      .mockImplementationOnce(() => hoverJob.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const baseRegion = {
    id: 'zoom-1',
    start: 1,
    end: 5,
    transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'ease-in-out' as const, duration: 0.2 },
    exit: { type: 'ease-in-out' as const, duration: 0.2 },
  };
  state.advanced = {
    ...state.advanced,
    ui: {
      ...state.advanced.ui,
      mode: 'advanced',
      tracks: { ...state.advanced.ui.tracks, zoom: true },
    },
    zoom: { ...state.advanced.zoom, enabled: true, regions: [baseRegion] },
    annotationEffects: { enabled: true, instances: [], shapeClips: [], textClips: [] },
  };
  state.snapshot.document.edits = [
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
    {
      id: 'freeze',
      kind: 'freeze',
      start: 6,
      end: 6,
      requestedStart: 6,
      requestedEnd: 6,
      duration: 2,
      frameTime: 5.98,
      frameDuration: 0.04,
    },
  ];
  const snapshots: NonNullable<typeof state.snapshot.snapshot.workspace.effectSnapshots> = [
    {
      id: 'snap-1',
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      documentId: 'doc-1',
      sha256: 'abc',
      source: '{}',
      retainedByteLength: 2,
      assets: [],
    },
  ];
  state.snapshot.snapshot.workspace.effectSnapshots = snapshots;
  const originalAdvanced = structuredClone(state.advanced);
  const raster = { width: 64, height: 36 };
  const host = document.createElement('div');
  const root = createRoot(host);
  const gesture = {};
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  const onRelease = vi.fn();
  function KeyProducer(props: {
    time: number | null;
    draft?: ReviewKeyDragDraft | null | undefined;
  }) {
    useReviewGestureGuide(gesture, props.time, props.draft);
    return null;
  }
  function Harness(props: { time: number | null; draft?: ReviewKeyDragDraft | null | undefined }) {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return (
      <>
        <div ref={hook.host} />
        <ReviewTimeline
          sourceId="src-1"
          duration={10}
          time={0}
          resultTime={0}
          playing={false}
          selection={{ kind: 'point', time: 0 }}
          edits={state.snapshot.document.edits}
          annotations={[]}
          markers={[]}
          zoomTrack={<KeyProducer time={props.time} draft={props.draft} />}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onPlay={vi.fn()}
          onMarker={vi.fn()}
          onComment={vi.fn()}
          onHoverTime={hook.hover}
          onResizePreviewTime={hook.resizePreview}
          onResizePreviewRelease={(time, resultTime) => {
            onRelease(time, resultTime);
            hook.releaseResize(time, resultTime);
          }}
        />
      </>
    );
  }
  const zoomDraft =
    (scale: number): ReviewKeyDragDraft =>
    (advanced) => ({
      ...advanced,
      zoom: {
        ...advanced.zoom,
        regions: advanced.zoom.regions.map((region) => ({
          ...region,
          transform: { ...region.transform, scale },
        })),
      },
    });
  const annotationDraft: ReviewKeyDragDraft = (advanced) => ({
    ...advanced,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [],
      textClips: [
        {
          id: 'txt-1',
          start: 0.5,
          end: 1.5,
          text: 'Draft',
          enabled: true,
          transform: { x: 0.25, y: 0.25, width: 0.5, height: 0.2, rotation: 0 },
          fontSize: 24,
          color: '#ffffff',
          order: 0,
          entrance: {
            preset: 'none',
            duration: 0.35,
            direction: 'up',
            distance: 0.15,
            stagger: 0.6,
          },
          loop: { preset: 'none', period: 1.6, amount: 0.35 },
          exit: { preset: 'none', duration: 0.35, direction: 'up', distance: 0.15, stagger: 0.6 },
        },
      ],
    },
  });
  try {
    await act(async () => root.render(<Harness time={null} />));

    // Display 5 maps through cut [2,4] + 2x speed [4,6] to result 2.5; override contains zoomRegions only.
    await act(async () => {
      root.render(<Harness time={5} draft={zoomDraft(1.8)} />);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);
    const firstCall = renderer.renderAdvisoryAtTime.mock.calls[0]!;
    expect(firstCall[0]).toBe(2.5);
    expect(Object.keys(firstCall[3])).toEqual(['zoomRegions']);
    expect(firstCall[3].zoomRegions[0].transform.scale).toBe(1.8);

    // Rapid moves inside freeze [6,8] coalesce to display 7.5 (result 4.5) without reopening Main.
    await act(async () => {
      root.render(<Harness time={7} draft={zoomDraft(2.0)} />);
      root.render(<Harness time={7.5} draft={zoomDraft(2.2)} />);
      await settle();
    });
    const firstFrame = frame();
    await act(async () => {
      firstJob.resolve(firstFrame);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(2);
    const secondCall = renderer.renderAdvisoryAtTime.mock.calls[1]!;
    expect(secondCall[0]).toBe(4.5);
    expect(Object.keys(secondCall[3])).toEqual(['zoomRegions']);
    expect(secondCall[3].zoomRegions[0].transform.scale).toBe(2.2);

    const finalFrame = frame();
    await act(async () => {
      finalJob.resolve(finalFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.dataset['time']).toBe('4.5');

    // Display 3 inside cut [2,4] dismisses without queuing a render.
    await act(async () => {
      root.render(<Harness time={3} draft={zoomDraft(2.4)} />);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(2);

    // AnnotationEffects draft carries the exact segments and snapshots and omits unchanged fields.
    await act(async () => {
      root.render(<Harness time={1} draft={annotationDraft} />);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(3);
    const annotationCall = renderer.renderAdvisoryAtTime.mock.calls[2]!;
    expect(annotationCall[0]).toBe(1);
    expect(Object.keys(annotationCall[3])).toEqual(['annotationEffects']);
    expect(annotationCall[3].annotationEffects).toEqual({
      lane: expect.objectContaining({ textClips: [expect.objectContaining({ id: 'txt-1' })] }),
      snapshots,
      segments: buildReviewTimeMap(state.exporter.index!.duration, state.snapshot.document.edits),
    });
    const annotationFrame = frame();
    await act(async () => {
      annotationJob.resolve(annotationFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);

    // Releasing pointer during a key guide must not activate releaseResize continuity.
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, gutter + 1000, 100));
    const pointerUp = new MouseEvent('pointerup', {
      bubbles: true,
      button: 0,
      buttons: 0,
      clientX: gutter + 100,
    });
    Object.defineProperty(pointerUp, 'pointerId', { value: 1 });
    await act(async () => {
      plane.dispatchEvent(pointerUp);
      await settle();
    });
    expect(onRelease).not.toHaveBeenCalled();

    // Clearing the key guide closes preview; the next normal hover renders with no scene override.
    await act(async () => {
      root.render(<Harness time={null} draft={null} />);
      await settle();
    });
    expect(hook.visible).toBe(false);

    const normalFrame = frame();
    await act(async () => {
      hook.hover(1);
      await settle();
      hoverJob.resolve(normalFrame);
      await settle();
    });
    expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(4);
    expect(renderer.renderAdvisoryAtTime.mock.calls[3]).toEqual([
      1,
      expect.any(AbortSignal),
      expect.any(Function),
    ]);
    expect(io.open).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).not.toHaveBeenCalled();
    expect(state.advanced).toEqual(originalAdvanced);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('holds key-drag frame through deferred admission and stale frames until accepted', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const dropJob = deferred<ReturnType<typeof frame>>();
  const noopJob = deferred<ReturnType<typeof frame>>();
  const deferredJob = deferred<ReturnType<typeof frame>>();
  const seekJob = deferred<ReturnType<typeof frame>>();
  const blockedJob = deferred<ReturnType<typeof frame>>();
  const swapJob = deferred<ReturnType<typeof frame>>();
  const jobs = [dropJob, noopJob, deferredJob, seekJob, blockedJob, swapJob];
  const renderer = {
    renderAdvisoryAtTime: vi.fn(() => jobs.shift()!.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  state.snapshot.document.edits = [];
  state.resultTime = 1;
  state.advanced = {
    ...state.advanced,
    ui: { ...state.advanced.ui, mode: 'advanced' },
  };
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  let currentBlocked = false;
  let currentResource = resource;
  function Harness() {
    hook = useReviewLiveSeek(
      currentResource,
      state,
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      raster,
      currentBlocked
    );
    return <div ref={hook.host} />;
  }
  const draft: ReviewKeyDragDraft = (advanced) => ({
    ...advanced,
    zoom: { ...advanced.zoom, enabled: true },
  });
  try {
    await act(async () => root.render(<Harness />));
    // Baseline main-stage publication before the key drag.
    await act(async () =>
      hook.onPresentedTime(1, { resultTime: 1, generation: 5, currentScene: true })
    );

    // 1. Accepted key drop holds the exact advisory canvas across guide cleanup, multiple input refreshes,
    // and stale-generation / non-current-scene publications at the SAME result time.
    const dropFrame = frame();
    await act(async () => {
      hook.resizePreview(4, 4, draft);
      await settle();
      dropJob.resolve(dropFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(dropFrame.canvas);

    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      hook.hover(2, 2);
      drop.accept(4);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: true } };
      state.resultTime = 4;
      root.render(<Harness />);
      await settle();
      // A subsequent autosave/document settlement refreshes input again before main GPU publication.
      state.snapshot = { ...state.snapshot, document: { ...state.snapshot.document } };
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(dropFrame.canvas);
    expect(dropFrame.release).not.toHaveBeenCalled();

    // An old generation at the same result time must NOT complete the handoff.
    await act(async () =>
      hook.onPresentedTime(4, { resultTime: 4, generation: 5, currentScene: true })
    );
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(dropFrame.canvas);
    expect(dropFrame.release).not.toHaveBeenCalled();

    // A superseded/non-current scene at the same result time must NOT complete the handoff.
    await act(async () =>
      hook.onPresentedTime(4, { resultTime: 4, generation: 6, currentScene: false })
    );
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(dropFrame.canvas);
    expect(dropFrame.release).not.toHaveBeenCalled();

    // Only the accepted new-generation current scene at resultTime=4 completes the handoff and releases front.
    await act(async () =>
      hook.onPresentedTime(4, { resultTime: 4, generation: 6, currentScene: true })
    );
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.firstChild).toBeNull();
    expect(dropFrame.release).toHaveBeenCalledOnce();

    // 2. Rejected / no-op drop clears immediately and releases its lease without hanging.
    const noopFrame = frame();
    await act(async () => {
      hook.resizePreview(5, 5, draft);
      await settle();
      noopJob.resolve(noopFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.reject();
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(noopFrame.release).toHaveBeenCalledOnce();

    // 3. Deferred asynchronous admission (e.g. performAction -> flush across an async barrier)
    // retains the dragged canvas until exact acceptance and new-generation main publication.
    const deferredFrame = frame();
    await act(async () => {
      hook.resizePreview(5, 5, draft);
      await settle();
      deferredJob.resolve(deferredFrame);
      await settle();
    });
    const admission = deferred<void>();
    let pendingDrop!: ReturnType<typeof hook.beginKeyDrop>;
    await act(async () => {
      pendingDrop = hook.beginKeyDrop();
      hook.resizePreview(null);
      hook.hover(3, 3);
      await settle();
    });
    // Still held while async admission is pending (no microtask-cap premature drop).
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(deferredFrame.canvas);
    expect(deferredFrame.release).not.toHaveBeenCalled();

    await act(async () => {
      admission.resolve();
      await admission.promise;
      pendingDrop.accept(6);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: false } };
      state.resultTime = 6;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(deferredFrame.canvas);
    expect(deferredFrame.release).not.toHaveBeenCalled();

    await act(async () =>
      hook.onPresentedTime(6, { resultTime: 6, generation: 6, currentScene: true })
    );
    expect(hook.visible).toBe(true);
    await act(async () =>
      hook.onPresentedTime(6, { resultTime: 6, generation: 7, currentScene: true })
    );
    expect(hook.visible).toBe(false);
    expect(deferredFrame.release).toHaveBeenCalledOnce();

    // 4. Seeking elsewhere while waiting for the committed main frame cancels the handoff.
    const seekFrame = frame();
    await act(async () => {
      hook.resizePreview(6, 6, draft);
      await settle();
      seekJob.resolve(seekFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.accept(6);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: true } };
      state.resultTime = 6;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      state.resultTime = 8;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(seekFrame.release).toHaveBeenCalledOnce();

    // 5. Blocked/failed state clears an active key-drop handoff immediately.
    const blockedFrame = frame();
    await act(async () => {
      hook.resizePreview(7, 7, draft);
      await settle();
      blockedJob.resolve(blockedFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.accept(7);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: false } };
      state.resultTime = 7;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      currentBlocked = true;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(blockedFrame.release).toHaveBeenCalledOnce();

    // 6. Resource swap cancels an active key-drop handoff and releases its retained lease.
    currentBlocked = false;
    await act(async () => root.render(<Harness />));
    const swapFrame = frame();
    await act(async () => {
      hook.resizePreview(5, 5, draft);
      await settle();
      swapJob.resolve(swapFrame);
      await settle();
    });
    await act(async () => {
      hook.beginKeyDrop();
      hook.resizePreview(null);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      currentResource = { ...resource, url: 'blob:next' };
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(swapFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('releases accepted key drop on terminal failure and ignores pending or stale status', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const failedJob = deferred<ReturnType<typeof frame>>();
  const successJob = deferred<ReturnType<typeof frame>>();
  const jobs = [failedJob, successJob];
  const renderer = {
    renderAdvisoryAtTime: vi.fn(() => jobs.shift()!.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  state.snapshot.document.edits = [];
  state.resultTime = 1;
  state.advanced = { ...state.advanced, ui: { ...state.advanced.ui, mode: 'advanced' } };
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  const draft: ReviewKeyDragDraft = (advanced) => ({
    ...advanced,
    zoom: { ...advanced.zoom, enabled: true },
  });
  try {
    await act(async () => root.render(<Harness />));
    await act(async () =>
      hook.onPresentedTime(1, { resultTime: 1, generation: 5, currentScene: true })
    );

    const failedFrame = frame();
    await act(async () => {
      hook.resizePreview(4, 4, draft);
      await settle();
      failedJob.resolve(failedFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.accept(4);
      // Pre-commit failure belongs to the prior scene and must not clear the drop.
      hook.onPresentationStatus({ phase: 'failed', currentScene: true }, resource.url);
    });
    expect(hook.visible).toBe(true);
    expect(failedFrame.release).not.toHaveBeenCalled();

    await act(async () => {
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: true } };
      state.resultTime = 4;
      root.render(<Harness />);
      await settle();
    });

    // Ordinary pending and stale source/generation/scene failures must keep the draft held.
    await act(async () => {
      hook.onPresentationStatus(
        { phase: 'pending', generation: 6, currentScene: true },
        resource.url
      );
      hook.onPresentationStatus(
        { phase: 'failed', generation: 6, currentScene: true },
        'blob:stale'
      );
      hook.onPresentationStatus(
        { phase: 'failed', generation: 5, currentScene: true },
        resource.url
      );
      hook.onPresentationStatus(
        { phase: 'failed', generation: 6, currentScene: false },
        resource.url
      );
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(failedFrame.canvas);
    expect(failedFrame.release).not.toHaveBeenCalled();

    // Terminal failure for the current main presentation releases the draft lease once.
    await act(async () =>
      hook.onPresentationStatus({ phase: 'failed', currentScene: true }, resource.url)
    );
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.hidden).toBe(true);
    expect(hook.host.current?.children).toHaveLength(0);
    expect(failedFrame.release).toHaveBeenCalledOnce();

    // Duplicate failure or delayed publish must not re-show or double-release.
    await act(async () => {
      hook.onPresentationStatus({ phase: 'failed', currentScene: true }, resource.url);
      hook.onPresentedTime(4, { resultTime: 4, generation: 6, currentScene: true });
    });
    expect(hook.visible).toBe(false);
    expect(failedFrame.release).toHaveBeenCalledOnce();

    // Ordinary pending followed by accepted main publication still completes normally.
    const successFrame = frame();
    await act(async () => {
      hook.resizePreview(5, 5, draft);
      await settle();
      successJob.resolve(successFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.accept(5);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: false } };
      state.resultTime = 5;
      root.render(<Harness />);
      await settle();
    });
    await act(async () =>
      hook.onPresentationStatus({ phase: 'pending', currentScene: true }, resource.url)
    );
    expect(hook.visible).toBe(true);
    expect(successFrame.release).not.toHaveBeenCalled();

    await act(async () =>
      hook.onPresentedTime(5, { resultTime: 5, generation: 7, currentScene: true })
    );
    expect(hook.visible).toBe(false);
    expect(successFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('cancels pending key drop on explicit seek without retargeting or leaking draft lease', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const seekAwayJob = deferred<ReturnType<typeof frame>>();
  const sameTimeJob = deferred<ReturnType<typeof frame>>();
  const unacceptedJob = deferred<ReturnType<typeof frame>>();
  const clickHoverJob = deferred<ReturnType<typeof frame>>();
  const jobs = [seekAwayJob, sameTimeJob, unacceptedJob, clickHoverJob];
  const renderer = {
    renderAdvisoryAtTime: vi.fn(() => jobs.shift()!.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  state.snapshot.document.edits = [];
  state.resultTime = 1;
  state.advanced = { ...state.advanced, ui: { ...state.advanced.ui, mode: 'advanced' } };
  const raster = { width: 64, height: 36 };
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(resource, state, DEFAULT_QUICK_PREVIEW_PREFERENCES, raster, false);
    return <div ref={hook.host} />;
  }
  const draft: ReviewKeyDragDraft = (advanced) => ({
    ...advanced,
    zoom: { ...advanced.zoom, enabled: true },
  });
  try {
    await act(async () => root.render(<Harness />));
    await act(async () =>
      hook.onPresentedTime(1, { resultTime: 1, generation: 5, currentScene: true })
    );

    // 1. Accepted drop then explicit ordinary seek cancels immediately and ignores delayed publish.
    const seekAwayFrame = frame();
    await act(async () => {
      hook.resizePreview(4, 4, draft);
      await settle();
      seekAwayJob.resolve(seekAwayFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.accept(4);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: true } };
      state.resultTime = 4;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(seekAwayFrame.release).not.toHaveBeenCalled();

    await act(async () => {
      hook.hold();
      hook.commit(8);
    });
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.hidden).toBe(true);
    expect(hook.host.current?.children).toHaveLength(0);
    expect(seekAwayFrame.release).toHaveBeenCalledOnce();

    await act(async () => {
      state.resultTime = 8;
      root.render(<Harness />);
      hook.onPresentedTime(4, { resultTime: 4, generation: 6, currentScene: true });
      hook.onPresentedTime(8, { resultTime: 8, generation: 7, currentScene: true });
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(seekAwayFrame.release).toHaveBeenCalledOnce();

    // 2. Explicit seek to the same time as an accepted drop still cancels without waiting to publish.
    const sameTimeFrame = frame();
    await act(async () => {
      hook.resizePreview(4, 4, draft);
      await settle();
      sameTimeJob.resolve(sameTimeFrame);
      await settle();
    });
    await act(async () => {
      const drop = hook.beginKeyDrop();
      hook.resizePreview(null);
      drop.accept(4);
      state.advanced = { ...state.advanced, zoom: { ...state.advanced.zoom, enabled: false } };
      state.resultTime = 4;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);

    await act(async () => hook.commit(4));
    expect(hook.visible).toBe(false);
    expect(sameTimeFrame.release).toHaveBeenCalledOnce();

    await act(async () =>
      hook.onPresentedTime(4, { resultTime: 4, generation: 8, currentScene: true })
    );
    expect(hook.visible).toBe(false);
    expect(sameTimeFrame.release).toHaveBeenCalledOnce();

    // 3. Explicit seek while key drop admission is still pending cancels and ignores late accept.
    const unacceptedFrame = frame();
    await act(async () => {
      hook.resizePreview(5, 5, draft);
      await settle();
      unacceptedJob.resolve(unacceptedFrame);
      await settle();
    });
    let pendingDrop!: ReturnType<typeof hook.beginKeyDrop>;
    await act(async () => {
      pendingDrop = hook.beginKeyDrop();
      hook.resizePreview(null);
      await settle();
    });
    expect(hook.visible).toBe(true);

    await act(async () => hook.commit(6));
    expect(hook.visible).toBe(false);
    expect(unacceptedFrame.release).toHaveBeenCalledOnce();

    await act(async () => {
      pendingDrop.accept(5);
      state.resultTime = 6;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(unacceptedFrame.release).toHaveBeenCalledOnce();

    // 4. Ordinary hover-click handoff still holds until matching main publication.
    const clickHoverFrame = frame();
    await act(async () => {
      hook.hover(7, 7);
      await settle();
      clickHoverJob.resolve(clickHoverFrame);
      await settle();
    });
    await act(async () => {
      hook.hold();
      hook.commit(7);
      state.resultTime = 7;
      root.render(<Harness />);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(clickHoverFrame.release).not.toHaveBeenCalled();

    await act(async () =>
      hook.onPresentedTime(7, { resultTime: 7, generation: 9, currentScene: true })
    );
    expect(hook.visible).toBe(false);
    expect(clickHoverFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('holds edge frame across async edit commits and releases on overlap refusal or no-op', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const context = { clearRect: vi.fn(), drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const overlapEdgeJob = deferred<ReturnType<typeof frame>>();
  const noopEdgeJob = deferred<ReturnType<typeof frame>>();
  const acceptEdgeJob = deferred<ReturnType<typeof frame>>();
  const postAcceptHoverJob = deferred<ReturnType<typeof frame>>();
  const cutEdgeJob = deferred<ReturnType<typeof frame>>();
  const postCutHoverJob = deferred<ReturnType<typeof frame>>();
  const makeRenderer = (jobs: Array<ReturnType<typeof deferred<ReturnType<typeof frame>>>>) => ({
    renderAdvisoryAtTime: vi.fn(() => jobs.shift()!.promise),
    dispose: vi.fn(),
  });
  const firstRenderer = makeRenderer([overlapEdgeJob, noopEdgeJob, acceptEdgeJob]);
  const secondRenderer = makeRenderer([postAcceptHoverJob, cutEdgeJob]);
  const thirdRenderer = makeRenderer([postCutHoverJob]);
  io.open
    .mockResolvedValueOnce(firstRenderer)
    .mockResolvedValueOnce(secondRenderer)
    .mockResolvedValueOnce(thirdRenderer);
  const { state, resource } = hookFixture();
  state.resultTime = 0.5;
  state.advanced = { ...state.advanced, ui: { ...state.advanced.ui, mode: 'advanced' } };
  const initialEdits: typeof state.snapshot.document.edits = [
    {
      id: 'cut-1',
      kind: 'cut',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      transition: { type: 'dissolve', before: 0.5, after: 0.5 },
    },
    {
      id: 'cut-2',
      kind: 'cut',
      start: 6,
      end: 7,
      requestedStart: 6,
      requestedEnd: 7,
    },
  ];
  let pendingCommit: ReturnType<typeof deferred<boolean>> | null = null;
  const raster = { width: 64, height: 36 };
  const host = document.createElement('div');
  const root = createRoot(host);
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    const [edits, setEdits] = useState(initialEdits);
    const currentState = {
      ...state,
      snapshot: {
        ...state.snapshot,
        document: { ...state.snapshot.document, edits },
      },
    };
    const editing = useReviewEdits({
      mode: 'advanced',
      duration: 10,
      boundaries: [0, 2, 4, 5, 6, 7, 10],
      snapToKeyframes: true,
      edits,
      selectedEditId: 'cut-1',
      pause: vi.fn(),
      seek: vi.fn(),
      setSelection: vi.fn(),
      commit: async (before, after) => {
        const job = pendingCommit;
        if (!job) return false;
        const accepted = await job.promise;
        if (accepted && after) {
          setEdits((current) => current.map((item) => (item.id === before?.id ? after : item)));
        }
        return accepted;
      },
    });
    hook = useReviewLiveSeek(
      resource,
      currentState,
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      raster,
      false
    );
    return (
      <>
        <div ref={hook.host} />
        <ReviewTimeline
          sourceId="src-1"
          duration={10}
          time={0.5}
          resultTime={0.5}
          playing={false}
          selection={{ kind: 'point', time: 0.5 }}
          edits={edits}
          selectedEditId="cut-1"
          annotations={[]}
          markers={[]}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onPlay={vi.fn()}
          onMarker={vi.fn()}
          onComment={vi.fn()}
          onChangeEdit={async (edit, range, placement) => {
            let changed = false;
            const committed = await editing.commitRange(
              range,
              edit,
              undefined,
              undefined,
              placement,
              () => {
                changed = true;
              }
            );
            return committed && changed;
          }}
          onChangeCutTransition={async (edit, transition) => {
            let changed = false;
            const committed = await editing.changeCutTransition(edit, transition, undefined, () => {
              changed = true;
            });
            return committed && changed;
          }}
          onHoverTime={hook.hover}
          onResizePreviewTime={hook.resizePreview}
          onResizePreviewRelease={hook.releaseResize}
        />
      </>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, gutter + 1000, 100));
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(gutter, 0, 1000, 48));
    const firstBlock = host.querySelector<HTMLElement>('[data-review-removal-key="edit:cut-1"]')!;
    const endHandle = firstBlock.querySelector<HTMLElement>('[data-edge="end"]')!;
    Object.assign(firstBlock, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const dispatch = (target: Element, type: string, clientX: number, buttons = 1) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        button: 0,
        buttons,
        clientX,
        clientY: 20,
        altKey: true,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };

    // 1. Alt-crossing cut-2 [6, 7] triggers overlap refusal in useReviewEdits without hover.
    const overlapFrame = frame();
    await act(async () => {
      dispatch(endHandle, 'pointerdown', gutter + 400, 1);
      dispatch(firstBlock, 'pointermove', gutter + 750, 1);
      await settle();
      overlapEdgeJob.resolve(overlapFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      dispatch(firstBlock, 'pointerup', gutter + 750, 0);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(overlapFrame.release).toHaveBeenCalledOnce();
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);

    // 2. Normalized keyframe no-op (4.2 -> 4) returns true to legacy callers and releases without hover.
    const noopFrame = frame();
    await act(async () => {
      dispatch(endHandle, 'pointerdown', gutter + 400, 1);
      dispatch(firstBlock, 'pointermove', gutter + 420, 1);
      await settle();
      noopEdgeJob.resolve(noopFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      dispatch(firstBlock, 'pointerup', gutter + 420, 0);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(noopFrame.release).toHaveBeenCalledOnce();
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(2);

    // 3. Pending async edit commit holds edge frame without hover, then hands off seamlessly on true.
    const acceptFrame = frame();
    pendingCommit = deferred<boolean>();
    await act(async () => {
      dispatch(endHandle, 'pointerdown', gutter + 400, 1);
      dispatch(firstBlock, 'pointermove', gutter + 500, 1);
      await settle();
      acceptEdgeJob.resolve(acceptFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      dispatch(firstBlock, 'pointerup', gutter + 500, 0);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(acceptFrame.canvas);
    expect(acceptFrame.release).not.toHaveBeenCalled();
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(3);

    await act(async () => {
      pendingCommit!.resolve(true);
      await settle();
    });
    // Edge frame stays continuously visible across edits/input rebuild until post-commit hover renders.
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(acceptFrame.canvas);
    expect(acceptFrame.release).not.toHaveBeenCalled();
    expect(secondRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);

    const postAcceptFrame = frame();
    await act(async () => {
      postAcceptHoverJob.resolve(postAcceptFrame);
      await settle();
    });
    expect(acceptFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.firstChild).toBe(postAcceptFrame.canvas);

    // 4. Async cut transition holds edge frame while pending and hands off cleanly after settlement.
    const cutBefore = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
    )!;
    Object.assign(cutBefore, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const cutEdgeFrame = frame();
    pendingCommit = deferred<boolean>();
    await act(async () => {
      dispatch(cutBefore, 'pointerdown', gutter + 150, 1);
      dispatch(cutBefore, 'pointermove', gutter + 100, 1);
      await settle();
      cutEdgeJob.resolve(cutEdgeFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () => {
      dispatch(cutBefore, 'pointerup', gutter + 100, 0);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(cutEdgeFrame.canvas);
    expect(cutEdgeFrame.release).not.toHaveBeenCalled();

    await act(async () => {
      pendingCommit!.resolve(true);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(cutEdgeFrame.canvas);
    expect(thirdRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);

    const postCutFrame = frame();
    await act(async () => {
      postCutHoverJob.resolve(postCutFrame);
      await settle();
    });
    expect(cutEdgeFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.firstChild).toBe(postCutFrame.canvas);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('holds active resize frame across own resizeBusy lock and cancels on hard block or clear', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const edgeJob = deferred<ReturnType<typeof frame>>();
  const postJob = deferred<ReturnType<typeof frame>>();
  const hardJob = deferred<ReturnType<typeof frame>>();
  const firstRenderer = {
    renderAdvisoryAtTime: vi.fn(() => edgeJob.promise),
    dispose: vi.fn(),
  };
  const secondRenderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce(() => postJob.promise)
      .mockImplementationOnce(() => hardJob.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValueOnce(firstRenderer).mockResolvedValueOnce(secondRenderer);
  const { state, resource } = hookFixture();
  const raster = { width: 64, height: 36 };
  const host = document.createElement('div');
  const root = createRoot(host);
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness({
    blocked,
    resizeBusy,
    edits,
  }: {
    blocked: boolean;
    resizeBusy: boolean;
    edits: typeof state.snapshot.document.edits;
  }) {
    hook = useReviewLiveSeek(
      resource,
      {
        ...state,
        snapshot: { ...state.snapshot, document: { ...state.snapshot.document, edits } },
      },
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      raster,
      blocked,
      undefined,
      resizeBusy
    );
    return <div ref={hook.host} />;
  }
  const initialEdits = state.snapshot.document.edits;
  const updatedEdits = initialEdits.map((item) =>
    item.id === 'cut' ? { ...item, end: 5, requestedEnd: 5 } : item
  );
  try {
    await act(async () =>
      root.render(<Harness blocked={false} resizeBusy={false} edits={initialEdits} />)
    );
    const edgeFrame = frame();
    await act(async () => {
      hook.resizePreview(4.5);
      await settle();
      edgeJob.resolve(edgeFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);

    // Own resizeBusy preserves the active edge frame and ignores unrelated hover requests.
    await act(async () =>
      root.render(<Harness blocked={false} resizeBusy={true} edits={initialEdits} />)
    );
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    await act(async () => {
      hook.hover(1);
      await settle();
    });
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);

    // Approved release before React clears resizeBusy keeps continuity until new input renders.
    await act(async () => {
      hook.releaseResize(5);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);

    await act(async () =>
      root.render(<Harness blocked={false} resizeBusy={false} edits={updatedEdits} />)
    );
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(secondRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);

    const postFrame = frame();
    await act(async () => {
      postJob.resolve(postFrame);
      await settle();
    });
    expect(edgeFrame.release).toHaveBeenCalledOnce();
    expect(hook.host.current?.firstChild).toBe(postFrame.canvas);

    // Hard block still cancels an active resize frame immediately even if resizeBusy is true.
    const hardFrame = frame();
    await act(async () => {
      hook.resizePreview(5.5);
      await settle();
      hardJob.resolve(hardFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    await act(async () =>
      root.render(<Harness blocked={true} resizeBusy={true} edits={updatedEdits} />)
    );
    expect(hook.visible).toBe(false);
    expect(hardFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('preserves resize lease across paused map remap beyond speed and cancels on explicit seek', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const edgeJob = deferred<ReturnType<typeof frame>>();
  const stalePreRemapJob = deferred<ReturnType<typeof frame>>();
  const postRemapJob = deferred<ReturnType<typeof frame>>();
  const seekEdgeJob = deferred<ReturnType<typeof frame>>();
  const lateSeekJob = deferred<ReturnType<typeof frame>>();
  const firstRenderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce(() => edgeJob.promise)
      .mockImplementationOnce(() => stalePreRemapJob.promise),
    dispose: vi.fn(),
  };
  const secondRenderer = {
    renderAdvisoryAtTime: vi
      .fn()
      .mockImplementationOnce(() => postRemapJob.promise)
      .mockImplementationOnce(() => seekEdgeJob.promise)
      .mockImplementationOnce(() => lateSeekJob.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValueOnce(firstRenderer).mockResolvedValueOnce(secondRenderer);
  const { state, resource } = hookFixture();
  const initialEdits: typeof state.snapshot.document.edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
      rate: 2,
      audio: 'speed',
    },
  ];
  const remappedEdits: typeof state.snapshot.document.edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 1,
      end: 2.5,
      requestedStart: 1,
      requestedEnd: 2.5,
      rate: 2,
      audio: 'speed',
    },
  ];
  const raster = { width: 64, height: 36 };
  const host = document.createElement('div');
  const root = createRoot(host);
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  type Props = {
    edits: typeof state.snapshot.document.edits;
    resultTime: number | null;
    transport: NonNullable<Parameters<typeof useReviewLiveSeek>[1]['transport']>;
  };
  function Harness({ edits, resultTime, transport }: Props) {
    hook = useReviewLiveSeek(
      resource,
      {
        ...state,
        resultTime,
        transport,
        snapshot: { ...state.snapshot, document: { ...state.snapshot.document, edits } },
      },
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      raster,
      false
    );
    return <div ref={hook.host} />;
  }
  try {
    await act(async () =>
      root.render(
        <Harness
          edits={initialEdits}
          resultTime={3}
          transport={{ navigationRevision: 1, mapRevision: 1, sourceTime: 3.5 }}
        />
      )
    );
    const edgeFrame = frame();
    await act(async () => {
      hook.resizePreview(2.25);
      await settle();
      edgeJob.resolve(edgeFrame);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledWith(
      1.75,
      expect.any(AbortSignal),
      expect.any(Function)
    );

    const visibilityHistory: boolean[] = [];
    const unsubscribe = hook.subscribeVisible(() => visibilityHistory.push(hook.visible));

    // Approved release before remap keeps edgeFrame visible until the new map renders 1.75.
    await act(async () => {
      hook.releaseResize(2.5);
      await settle();
    });
    expect(hook.visible).toBe(true);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(firstRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(2);

    // Accepted speed remap: paused source 3.5 stays fixed, result remaps 3.0 -> 2.75.
    await act(async () =>
      root.render(
        <Harness
          edits={remappedEdits}
          resultTime={2.75}
          transport={{ navigationRevision: 1, mapRevision: 2, sourceTime: 3.5 }}
        />
      )
    );
    expect(visibilityHistory).toEqual([]);
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(secondRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(1);
    expect(secondRenderer.renderAdvisoryAtTime).toHaveBeenLastCalledWith(
      1.75,
      expect.any(AbortSignal),
      expect.any(Function)
    );

    // Late invalid pre-remap frame must not publish and must release exactly once.
    const stalePreRemapFrame = frame();
    await act(async () => {
      stalePreRemapJob.resolve(stalePreRemapFrame);
      await settle();
    });
    expect(stalePreRemapFrame.release).toHaveBeenCalledOnce();
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();

    // Accepted post-remap pointer frame replaces edgeFrame and releases it once.
    const postRemapFrame = frame();
    await act(async () => {
      postRemapJob.resolve(postRemapFrame);
      await settle();
    });
    expect(edgeFrame.release).toHaveBeenCalledOnce();
    expect(postRemapFrame.release).not.toHaveBeenCalled();
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(postRemapFrame.canvas);
    expect(hook.host.current?.dataset['time']).toBe('1.75');
    unsubscribe();

    // Explicit seek at the exact same resultTime (navRev 1 -> 2) cancels resize continuity.
    const seekEdgeFrame = frame();
    await act(async () => {
      hook.resizePreview(2.75);
      await settle();
      seekEdgeJob.resolve(seekEdgeFrame);
      await settle();
    });
    expect(postRemapFrame.release).toHaveBeenCalledOnce();
    expect(hook.visible).toBe(true);
    await act(async () => {
      hook.releaseResize(3);
      await settle();
    });
    expect(seekEdgeFrame.release).not.toHaveBeenCalled();
    expect(secondRenderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(3);

    await act(async () =>
      root.render(
        <Harness
          edits={remappedEdits}
          resultTime={2.75}
          transport={{ navigationRevision: 2, mapRevision: 2, sourceTime: 3.5 }}
        />
      )
    );
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.children).toHaveLength(0);
    expect(seekEdgeFrame.release).toHaveBeenCalledOnce();

    // Late invalid post-seek frame must not publish and must release exactly once.
    const lateSeekFrame = frame();
    await act(async () => {
      lateSeekJob.resolve(lateSeekFrame);
      await settle();
    });
    expect(hook.visible).toBe(false);
    expect(hook.host.current?.children).toHaveLength(0);
    expect(lateSeekFrame.release).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('replays a held task marker time when preview inputs become ready, but never after release', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const renderer = {
    renderAdvisoryAtTime: vi.fn(async (_time: number) => frame()),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  const root = createRoot(document.createElement('div'));
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness({ width }: { width: number }) {
    hook = useReviewLiveSeek(
      resource,
      state,
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      width ? { width, height: 36 } : null,
      false
    );
    return <div ref={hook.host} />;
  }
  try {
    await act(async () => root.render(<Harness width={0} />));
    await act(async () => hook.resizePreview(1.5));
    await act(async () => root.render(<Harness width={64} />));
    expect(hook.host.current?.dataset['time']).toBe('1.5');
    await act(async () => root.render(<Harness width={72} />));
    expect(hook.host.current?.dataset['time']).toBe('1.5');
    await act(async () => hook.resizePreview(null));
    await act(async () => root.render(<Harness width={80} />));
    expect(hook.visible).toBe(false);
    expect(renderer.renderAdvisoryAtTime).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    io.open.mockReset();
    vi.unstubAllGlobals();
  }
});

it('keeps the task drag canvas until the frame under the released pointer is ready', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const dragged = frame();
  const next = deferred<ReturnType<typeof frame>>();
  const renderer = {
    renderAdvisoryAtTime: vi.fn().mockResolvedValueOnce(dragged).mockReturnValue(next.promise),
    dispose: vi.fn(),
  };
  io.open.mockResolvedValue(renderer);
  const { state, resource } = hookFixture();
  state.snapshot.document.edits = [];
  const host = document.createElement('div');
  const root = createRoot(host);
  const seek = vi.fn();
  let hook!: ReturnType<typeof useReviewLiveSeek>;
  function Harness() {
    hook = useReviewLiveSeek(
      resource,
      state,
      DEFAULT_QUICK_PREVIEW_PREFERENCES,
      { width: 64, height: 36 },
      false
    );
    return (
      <>
        <div ref={hook.host} />
        <ReviewTimeline
          sourceId="src-1"
          duration={10}
          time={0}
          playing={false}
          selection={{ kind: 'point', time: 0 }}
          edits={[]}
          annotations={[{ id: 't', text: 'Task', anchor: { kind: 'range', start: 1, end: 4 } }]}
          markers={[]}
          onSeek={seek}
          onSelect={vi.fn()}
          onPlay={vi.fn()}
          onMarker={vi.fn()}
          onComment={vi.fn()}
          onMoveComment={async () => true}
          onHoverTime={hook.hover}
          onResizePreviewTime={hook.resizePreview}
          onResizePreviewRelease={hook.releaseResize}
        />
      </>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, gutter + 1000, 100));
    const rail = host.querySelector<HTMLElement>('[data-review-task-rail]')!;
    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(gutter, 0, 1000, 24));
    const button = rail.querySelector('button')!;
    Object.assign(button, { setPointerCapture: vi.fn() });
    const send = (type: string, x: number, buttons: number) =>
      act(async () => {
        const event = new MouseEvent(type, { bubbles: true, clientX: gutter + x, buttons });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        button.dispatchEvent(event);
        await settle();
      });
    await send('pointerdown', 200, 1);
    await send('pointermove', 400, 1);
    expect(hook.host.current?.dataset['time']).toBe('3');
    await send('pointerup', 400, 0);
    await send('lostpointercapture', 400, 0);
    expect(hook.visible).toBe(true);
    expect(hook.host.current?.firstChild).toBe(dragged.canvas);
    expect(dragged.release).not.toHaveBeenCalled();
    await act(async () => {
      next.resolve(frame());
      await settle();
    });
    expect(hook.host.current?.dataset['time']).toBe('4');
    expect(dragged.release).toHaveBeenCalledOnce();
    expect(seek).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    io.open.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
