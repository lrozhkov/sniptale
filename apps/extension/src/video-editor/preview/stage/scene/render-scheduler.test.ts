// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const admit = () => vi.advanceTimersByTimeAsync(20);
const settle = () => vi.advanceTimersByTimeAsync(0);
import { createPreviewSceneRenderScheduler, type PreviewSceneRenderJob } from './render-scheduler';
import {
  createProject,
  createShapeClip,
} from '../../../../features/video/project/timeline/project-meta.test.helpers';
import { resolveVideoCompositionRenderPasses } from '../../../../features/video/composition/timeline/render';

it('lets a drawing frame finish reading its inputs before the next capture can replace them', async () => {
  const firstOutput = Promise.withResolvers<void>();
  const release = vi.fn();
  const onError = vi.fn();
  const onSuccess = vi.fn();
  const first = { ...createJob(1, true), sourceRuntime: { selected: true, acquire: vi.fn() } };
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => ({ input, release })
  );
  const render = vi.fn().mockReturnValueOnce(firstOutput.promise).mockResolvedValue(undefined);
  const scheduler = createPreviewSceneRenderScheduler({ prepare, render, onError, onSuccess });
  scheduler.enqueue(first);
  await admit();
  expect(render).toHaveBeenCalledOnce();
  scheduler.enqueue({ ...first, currentTime: 2, controller: new AbortController() });
  await admit();
  expect(prepare.mock.calls.map(([job]) => job.currentTime)).toEqual([1]);
  firstOutput.resolve();
  await admit();
  expect(prepare.mock.calls.map(([job]) => job.currentTime)).toEqual([1, 2]);
  expect(onSuccess.mock.calls.map(([job]) => job.currentTime)).toEqual([1, 2]);
  expect(onError).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledTimes(2);
  scheduler.dispose();
});

it('prepares one reserved frame before the active GPU render completes and releases it afterward', async () => {
  const firstCompletion = Promise.withResolvers<void>();
  const secondCompletion = Promise.withResolvers<void>();
  const render = vi
    .fn()
    .mockReturnValueOnce(firstCompletion.promise)
    .mockReturnValueOnce(secondCompletion.promise);
  const release = vi.fn();
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => ({ input, release })
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError: vi.fn() });
  const first = createJob(1, true);
  const second = { ...first, currentTime: 2, controller: new AbortController() };
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  scheduler.enqueue(second);
  await settle();
  expect(prepare).toHaveBeenCalledOnce();
  expect(prepare.mock.calls[0]![0].currentTime).toBe(2);
  expect(prepare.mock.calls[0]![0]).not.toHaveProperty('controller');
  expect(render).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
  firstCompletion.resolve();
  await admit();
  expect(render).toHaveBeenCalledTimes(2);
  expect(render.mock.calls[1]![0].currentTime).toBe(2);
  expect(release).not.toHaveBeenCalled();
  secondCompletion.resolve();
  await admit();
  expect(release).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it('keeps one recent reserved frame and does not prepare every incoming playback tick', async () => {
  const completion = Promise.withResolvers<void>();
  const release = vi.fn();
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => ({ input, release })
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError: vi.fn() });
  const first = createJob(1, true);
  const second = { ...first, currentTime: 1 + 1 / 60, controller: new AbortController() };
  const third = { ...first, currentTime: 1 + 2 / 60, controller: new AbortController() };
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  scheduler.enqueue(second);
  await settle();
  scheduler.enqueue(third);
  expect(prepare).toHaveBeenCalledOnce();
  expect(third.controller.signal.aborted).toBe(true);
  expect(second.controller.signal.aborted).toBe(false);
  completion.resolve();
  await admit();
  expect(render).toHaveBeenCalledTimes(2);
  expect(render.mock.calls[1]![0].currentTime).toBe(second.currentTime);
  expect(release).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it('releases an expired ready frame and prepares the newer playback snapshot', async () => {
  const completion = Promise.withResolvers<void>();
  const releases = [vi.fn(), vi.fn()];
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => ({ input, release: releases[input.currentTime === 2 ? 0 : 1]! })
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError: vi.fn() });
  const first = createJob(1, true);
  const second = { ...first, currentTime: 2, controller: new AbortController() };
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  scheduler.enqueue(second);
  await admit();
  scheduler.enqueue({ ...first, currentTime: 2.2, controller: new AbortController() });
  await admit();
  expect(second.controller.signal.aborted).toBe(true);
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(prepare).toHaveBeenCalledTimes(2);
  completion.resolve();
  await admit();
  expect(render.mock.calls[1]![0].currentTime).toBe(2.2);
  expect(releases[1]).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it('admits a seek while cancelled preparation settles and never renders its stale result', async () => {
  const completion = Promise.withResolvers<void>();
  const prepared = Promise.withResolvers<void>();
  const release = vi.fn();
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => {
      await prepared.promise;
      return { input, release };
    }
  );
  const onError = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError });
  const first = createJob(1, true);
  const second = { ...first, currentTime: 2, controller: new AbortController() };
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  scheduler.enqueue(second);
  await settle();
  scheduler.enqueue({
    ...first,
    currentTime: 0.5,
    renderGeneration: 1,
    isPlaybackFrame: false,
    controller: new AbortController(),
  });
  expect(second.controller.signal.aborted).toBe(true);
  completion.resolve();
  await admit();
  expect(render).toHaveBeenCalledTimes(2);
  expect(render.mock.calls[1]![0].currentTime).toBe(0.5);
  prepared.resolve();
  await admit();
  expect(release).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledTimes(2);
  expect(onError).not.toHaveBeenCalled();
  scheduler.dispose();
});

it.each(['ready', 'pending'] as const)(
  'drains %s preparation on disposal without publishing stale results',
  async (phase) => {
    const completion = Promise.withResolvers<void>();
    const ready = Promise.withResolvers<void>();
    const release = vi.fn();
    const render = vi.fn(
      (_input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]) =>
        completion.promise
    );
    const prepare = vi.fn(
      async (
        input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
      ) => {
        await ready.promise;
        return { input, release };
      }
    );
    const onSuccess = vi.fn();
    const scheduler = createPreviewSceneRenderScheduler({
      render,
      prepare,
      onSuccess,
      onError: vi.fn(),
    });
    const first = createJob(1, true);
    const second = { ...first, currentTime: 2, controller: new AbortController() };
    scheduler.enqueue(first);
    await settle();
    render.mock.calls[0]![0].onGpuSubmitted?.();
    scheduler.enqueue(second);
    await settle();
    if (phase === 'ready') {
      ready.resolve();
      await admit();
    }
    scheduler.dispose();
    expect(second.controller.signal.aborted).toBe(true);
    ready.resolve();
    completion.resolve();
    await admit();
    expect(release).toHaveBeenCalledOnce();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledOnce();
    const late = createJob(3, true);
    scheduler.enqueue(late);
    expect(late.controller.signal.aborted).toBe(true);
    expect(render).toHaveBeenCalledOnce();
  }
);

it('reports preparation failure after the previous GPU job settles', async () => {
  const completion = Promise.withResolvers<void>();
  const failure = new Error('preparation failed');
  const render = vi.fn(
    (_input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]) =>
      completion.promise
  );
  const prepare = vi.fn(async () => {
    throw failure;
  });
  const onError = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError });
  const first = createJob(1, true);
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  scheduler.enqueue({ ...first, currentTime: 2, controller: new AbortController() });
  await admit();
  expect(onError).not.toHaveBeenCalled();
  completion.resolve();
  await admit();
  expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(render).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it('does not prepare the next frame until the active frame actually submits GPU work', async () => {
  const completion = Promise.withResolvers<void>();
  const render = vi.fn(
    (_input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]) =>
      completion.promise
  );
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => ({ input, release: vi.fn() })
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError: vi.fn() });
  const first = createJob(1, true);
  scheduler.enqueue(first);
  await settle();
  scheduler.enqueue({ ...first, currentTime: 2, controller: new AbortController() });
  await settle();
  expect(prepare).not.toHaveBeenCalled();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  await settle();
  expect(prepare).toHaveBeenCalledOnce();
  completion.resolve();
  await admit();
  scheduler.dispose();
});

it('invalidates a prepared frame when the effect runtime retries', async () => {
  const completion = Promise.withResolvers<void>();
  const release = vi.fn();
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => ({ input, release })
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, prepare, onError: vi.fn() });
  const first = { ...createJob(1, true), runtimeVersion: 0 };
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  const reserved = { ...first, currentTime: 1.01, controller: new AbortController() };
  scheduler.enqueue(reserved);
  await admit();
  scheduler.enqueue({
    ...first,
    currentTime: 1.02,
    runtimeVersion: 1,
    controller: new AbortController(),
  });
  await admit();
  expect(reserved.controller.signal.aborted).toBe(true);
  expect(release).toHaveBeenCalledOnce();
  completion.resolve();
  await admit();
  expect(render.mock.calls[1]![0].currentTime).toBe(1.02);
  expect(render.mock.calls[1]![0]).not.toHaveProperty('runtimeVersion');
  scheduler.dispose();
});

it('runs one preview render at a time and keeps only the latest pending frame', async () => {
  const releaseRender: Array<() => void> = [];
  const onError = vi.fn();
  const render = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        releaseRender.push(resolve);
      })
  );
  const scheduler = createPreviewSceneRenderScheduler({ onError, render });
  const first = createJob(1);
  const second = createJob(2);
  const third = createJob(3);

  const cleanupFirst = scheduler.enqueue(first);
  await admit();
  scheduler.enqueue(second);
  scheduler.enqueue(third);
  cleanupFirst();

  expect(render).toHaveBeenCalledTimes(1);
  expect(first.controller.signal.aborted).toBe(true);
  expect(second.controller.signal.aborted).toBe(true);
  expect(third.controller.signal.aborted).toBe(false);

  releaseRender[0]?.();
  await settle();

  await admit();
  expect(render).toHaveBeenCalledTimes(2);
  expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 3 }));
  expect(onError).not.toHaveBeenCalled();
});

it('coalesces playback frames to the latest pending frame cadence', async () => {
  vi.useFakeTimers();
  const releaseRender: Array<() => void> = [];
  const onError = vi.fn();
  const onSuccess = vi.fn();
  const render = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        releaseRender.push(resolve);
      })
  );
  const scheduler = createPreviewSceneRenderScheduler({ onError, onSuccess, render });
  const first = createJob(1, true);
  const second = { ...first, currentTime: 2, controller: new AbortController() };

  const cleanupFirst = scheduler.enqueue(first);
  await settle();
  cleanupFirst();
  scheduler.enqueue(second);
  expect(first.controller.signal.aborted).toBe(false);
  releaseRender[0]?.();
  await settle();

  expect(render).toHaveBeenCalledTimes(1);
  expect(onSuccess).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(15);
  expect(render).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(2);
  expect(render).toHaveBeenCalledTimes(2);
  expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 2 }));
  vi.useRealTimers();
});

it('uses the configured thirty FPS for effect playback', async () => {
  vi.useFakeTimers();
  const render = vi.fn(async () => undefined);
  const scheduler = createPreviewSceneRenderScheduler({ onError: vi.fn(), render });
  const first = createJob(1, true, true);
  const second = createJob(2, true, true);

  scheduler.enqueue(first);
  await settle();
  scheduler.enqueue(second);

  await vi.advanceTimersByTimeAsync(32);
  expect(render).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2);
  expect(render).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});

it('aborts an active playback render when a paused frame supersedes it', () => {
  const render = vi.fn(() => new Promise<void>(() => undefined));
  const scheduler = createPreviewSceneRenderScheduler({ onError: vi.fn(), render });
  const playbackFrame = createJob(1, true);
  const pausedFrame = createJob(2);

  scheduler.enqueue(playbackFrame);
  scheduler.enqueue(pausedFrame);

  expect(playbackFrame.controller.signal.aborted).toBe(true);
  expect(pausedFrame.controller.signal.aborted).toBe(false);
});

it('aborts and suppresses stale playback work when a playing seek changes generation', async () => {
  const releaseRender: Array<() => void> = [];
  const onSuccess = vi.fn();
  const render = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        releaseRender.push(resolve);
      })
  );
  const scheduler = createPreviewSceneRenderScheduler({
    onError: vi.fn(),
    onSuccess,
    render,
  });
  const playbackFrame = createJob(1, true, false, 0);
  const seekFrame = createJob(2, true, false, 1);

  scheduler.enqueue(playbackFrame);
  scheduler.enqueue(seekFrame);

  expect(playbackFrame.controller.signal.aborted).toBe(true);
  expect(seekFrame.controller.signal.aborted).toBe(false);
  releaseRender[0]?.();
  await settle();
  expect(onSuccess).not.toHaveBeenCalled();
  scheduler.dispose();
});

it('aborts superseded active work and suppresses its stale recovery signal', async () => {
  const releaseRender: Array<() => void> = [];
  const onError = vi.fn();
  const onSuccess = vi.fn();
  const render = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        releaseRender.push(resolve);
      })
  );
  const scheduler = createPreviewSceneRenderScheduler({ onError, onSuccess, render });
  const first = createJob(1);
  const second = createJob(2);

  const cleanupFirst = scheduler.enqueue(first);
  await admit();
  scheduler.enqueue(second);
  cleanupFirst();

  expect(first.controller.signal.aborted).toBe(true);
  expect(second.controller.signal.aborted).toBe(false);

  releaseRender[0]?.();
  await settle();

  await admit();
  expect(render).toHaveBeenCalledTimes(2);
  expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ currentTime: 2 }));
  expect(onError).not.toHaveBeenCalled();
  expect(onSuccess).not.toHaveBeenCalled();

  releaseRender[1]?.();
  await settle();
  expect(onSuccess).toHaveBeenCalledOnce();
});

it('suppresses errors from aborted preview renders', async () => {
  const onError = vi.fn();
  const render = vi.fn(async () => {
    throw new Error('renderer failed');
  });
  const scheduler = createPreviewSceneRenderScheduler({ onError, render });
  const job = createJob(1);

  scheduler.enqueue(job);
  scheduler.dispose();
  await settle();

  expect(onError).not.toHaveBeenCalled();
});

it('reports recovery only after a non-aborted render succeeds', async () => {
  const onError = vi.fn();
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    onError,
    onSuccess,
    render: vi.fn(async () => undefined),
  });

  scheduler.enqueue(createJob(1));
  await admit();
  await settle();

  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
});

function createJob(
  currentTime: number,
  isPlaybackFrame = false,
  isEffectRuntimeFrame = false,
  renderGeneration = 0
): PreviewSceneRenderJob {
  return {
    canvas: document.createElement('canvas'),
    controller: new AbortController(),
    currentTime,
    imageBank: {},
    isEffectRuntimeFrame,
    isPlaybackFrame,
    project: { fps: isEffectRuntimeFrame ? 30 : 60 } as PreviewSceneRenderJob['project'],
    renderGeneration,
    stage: null,
    videoRefs: { current: {} },
  };
}

it.each(['rejected', 'not-presented'])('does not count a %s playback render', async (outcome) => {
  const onSuccess = vi.fn();
  const onError = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    onSuccess,
    onError,
    render: async () => {
      if (outcome === 'rejected') throw new Error('failed');
      return false;
    },
  });
  scheduler.enqueue(createJob(1, true));
  await settle();
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledTimes(outcome === 'rejected' ? 1 : 0);
  scheduler.dispose();
});

it('returns before paused preparation and admits only the latest control snapshot', async () => {
  const render = vi.fn(async () => undefined);
  const scheduler = createPreviewSceneRenderScheduler({ onError: vi.fn(), render });
  const first = createJob(1),
    latest = createJob(2);
  scheduler.enqueue(first);
  scheduler.enqueue(latest);
  expect(render).not.toHaveBeenCalled();
  expect(first.controller.signal.aborted).toBe(true);
  await admit();
  expect(render).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledWith(expect.objectContaining({ currentTime: 2 }));
  scheduler.dispose();
});

it('forwards a completed rendered-camera receipt without evaluating a second frame', async () => {
  const job = createJob(1, true);
  const camera = {
    scale: 2,
    viewportX: 123,
    viewportY: 9,
    focusPoint: { x: 0, y: 0 },
    motionBlurAmount: 0,
    regionId: null,
    viewportHeight: 100,
    viewportWidth: 200,
  };
  const presentation = { camera, time: 1 };
  const onSuccess = vi.fn();
  const render = vi.fn(async () => presentation);
  const scheduler = createPreviewSceneRenderScheduler({ onError: vi.fn(), onSuccess, render });
  scheduler.enqueue(job);
  await admit();
  expect(onSuccess).toHaveBeenCalledWith(job, presentation);
  expect(render).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it('rejects an old backend publication while a playing renderer switch waits for completion', async () => {
  const firstCompletion = Promise.withResolvers<void>();
  const render = vi.fn().mockReturnValueOnce(firstCompletion.promise).mockResolvedValue(undefined);
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ render, onSuccess, onError: vi.fn() });
  const gpu = { ...createJob(1, true), previewRenderer: 'gpu' as const };
  const standard = { ...createJob(2, true), previewRenderer: 'legacy' as const };
  scheduler.enqueue(gpu);
  await settle();
  scheduler.enqueue(standard);
  expect(gpu.controller.signal.aborted).toBe(true);
  expect(render).toHaveBeenCalledOnce();
  firstCompletion.resolve();
  await vi.advanceTimersByTimeAsync(40);
  expect(onSuccess).toHaveBeenCalledExactlyOnceWith(standard, undefined);
  expect(render).toHaveBeenCalledTimes(2);
  scheduler.dispose();
});

function gpuPresentation() {
  return {
    camera: {
      scale: 2,
      viewportX: 123,
      viewportY: 9,
      focusPoint: { x: 0, y: 0 },
      motionBlurAmount: 0,
      regionId: null,
      viewportHeight: 100,
      viewportWidth: 200,
    },
    time: 1,
    output: { canvas: document.createElement('canvas'), release: vi.fn() },
  };
}

it.each(['aborted', 'disposed'] as const)(
  'releases a late completed GPU output after its job is %s',
  async (operation) => {
    const completion = Promise.withResolvers<ReturnType<typeof gpuPresentation>>();
    const presentation = gpuPresentation();
    const onSuccess = vi.fn(() => true),
      onError = vi.fn();
    const scheduler = createPreviewSceneRenderScheduler({
      render: () => completion.promise,
      onSuccess,
      onError,
    });
    const job = createJob(1, true);
    scheduler.enqueue(job);
    await settle();
    if (operation === 'aborted') job.controller.abort();
    else scheduler.dispose();
    expect(presentation.output.release).not.toHaveBeenCalled();
    completion.resolve(presentation);
    await admit();
    expect(presentation.output.release).toHaveBeenCalledOnce();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    scheduler.dispose();
  }
);

it.each(['no-handler', 'void', 'refused'] as const)(
  'releases a direct output without transfer acknowledgement: %s',
  async (kind) => {
    const presentation = gpuPresentation();
    const onSuccess =
      kind === 'no-handler' ? undefined : vi.fn(() => (kind === 'refused' ? false : undefined));
    const scheduler = createPreviewSceneRenderScheduler({
      render: async () => presentation,
      onError: vi.fn(),
      ...(onSuccess ? { onSuccess } : {}),
    });
    scheduler.enqueue(createJob(1, true));
    await admit();
    expect(presentation.output.release).toHaveBeenCalledOnce();
    scheduler.dispose();
  }
);

it('transfers a direct output only after an explicit frontend acknowledgement', async () => {
  const presentation = gpuPresentation();
  const onSuccess = vi.fn(() => true);
  const scheduler = createPreviewSceneRenderScheduler({
    render: async () => presentation,
    onSuccess,
    onError: vi.fn(),
  });
  const job = createJob(1, true);
  scheduler.enqueue(job);
  await admit();
  expect(onSuccess).toHaveBeenCalledWith(job, presentation);
  expect(presentation.output.release).not.toHaveBeenCalled();
  scheduler.dispose();
  expect(presentation.output.release).not.toHaveBeenCalled();
  presentation.output.release();
});

it('releases rejected frontend publication, reports its error and admits the queued job', async () => {
  const failure = new Error('publication rejected');
  const first = gpuPresentation(),
    second = gpuPresentation();
  const completion = Promise.withResolvers<typeof first>();
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValueOnce(second);
  const onSuccess = vi
    .fn()
    .mockImplementationOnce(() => {
      throw failure;
    })
    .mockReturnValueOnce(true);
  const onError = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ render, onSuccess, onError });
  const job = createJob(1, true);
  scheduler.enqueue(job);
  await settle();
  scheduler.enqueue({ ...job, currentTime: 2, controller: new AbortController() });
  completion.resolve(first);
  await admit();
  expect(first.output.release).toHaveBeenCalledOnce();
  expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  expect(render).toHaveBeenCalledTimes(2);
  expect(second.output.release).not.toHaveBeenCalled();
  scheduler.dispose();
  second.output.release();
});

it('forwards acquisition without exposing the frontend owner to the renderer', async () => {
  const framePresenter = { acquire: vi.fn(), publish: vi.fn() };
  const render = vi.fn(
    async (
      _input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => undefined
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, onError: vi.fn() });
  scheduler.enqueue({
    ...createJob(1, true),
    framePresenter,
    acquireGpuOutput: framePresenter.acquire,
  });
  await admit();
  expect(render.mock.calls[0]![0]).not.toHaveProperty('framePresenter');
  expect(render.mock.calls[0]![0]).toHaveProperty('acquireGpuOutput', framePresenter.acquire);
  scheduler.dispose();
});

function pipelineFixture(retrySerial?: (error: unknown) => boolean) {
  const acquire = vi.fn();
  const first = { ...createJob(1, true), project: createProject([]), acquireGpuOutput: acquire };
  first.project.fps = 60;
  const requests: Array<
    Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
  > = [];
  const completions: Array<
    ReturnType<typeof Promise.withResolvers<ReturnType<typeof gpuPresentation>>>
  > = [];
  const releases: Array<ReturnType<typeof vi.fn>> = [];
  const render = vi.fn((input: (typeof requests)[number]) => {
    requests.push(input);
    const completion = Promise.withResolvers<ReturnType<typeof gpuPresentation>>();
    completions.push(completion);
    return completion.promise;
  });
  const prepare = vi.fn(async (input: (typeof requests)[number]) => {
    const release = vi.fn();
    releases.push(release);
    return {
      input: {
        ...input,
        preparedFrame: {
          passes: resolveVideoCompositionRenderPasses(input.project, input.currentTime),
          rasterScale: 1,
          compositionTime: input.currentTime,
          sourcePresentation: new Map(),
        },
      },
      release,
    };
  });
  const success = vi.fn((_job: PreviewSceneRenderJob) => false);
  const error = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    maximumInFlight: 2,
    ...(retrySerial ? { retrySerial } : {}),
    render,
    prepare,
    onSuccess: success,
    onError: error,
  });
  const enqueue = (time: number) =>
    scheduler.enqueue({ ...first, currentTime: time, controller: new AbortController() });
  return {
    first,
    requests,
    completions,
    releases,
    render,
    prepare,
    success,
    error,
    scheduler,
    enqueue,
  };
}

it('submits two independently prepared jobs before prior completion and publishes FIFO', async () => {
  const f = pipelineFixture();
  f.scheduler.enqueue(f.first);
  await settle();
  f.requests[0]!.onGpuSubmitted?.();
  f.enqueue(2);
  await admit();
  expect(f.render).toHaveBeenCalledTimes(1); // Cold job has no independent preparation.
  f.completions[0]!.resolve(gpuPresentation());
  await admit();
  f.requests[1]!.onGpuSubmitted?.();
  f.enqueue(3);
  await admit();
  expect(f.render).toHaveBeenCalledTimes(3);
  f.requests[2]!.onGpuSubmitted?.();
  f.enqueue(4);
  await admit();
  expect(f.prepare).toHaveBeenCalledTimes(3);
  expect(f.render).toHaveBeenCalledTimes(3);
  const later = gpuPresentation();
  f.completions[2]!.resolve(later);
  await admit();
  expect(f.success).toHaveBeenCalledTimes(1);
  expect(later.output.release).not.toHaveBeenCalled();
  const earlier = gpuPresentation();
  f.completions[1]!.resolve(earlier);
  await admit();
  expect(f.success.mock.calls.map(([job]) => job.currentTime)).toEqual([1, 2, 3]);
  expect(earlier.output.release).toHaveBeenCalledOnce();
  expect(later.output.release).toHaveBeenCalledOnce();
  f.scheduler.dispose();
  f.completions[3]!.resolve(gpuPresentation());
  await admit();
  for (const release of f.releases) expect(release).toHaveBeenCalledOnce();
});

async function startOverlapped(f: ReturnType<typeof pipelineFixture>) {
  f.scheduler.enqueue(f.first);
  await settle();
  f.requests[0]!.onGpuSubmitted?.();
  f.enqueue(2);
  await admit();
  f.completions[0]!.resolve(gpuPresentation());
  await admit();
  f.requests[1]!.onGpuSubmitted?.();
  f.enqueue(3);
  await admit();
  expect(f.requests).toHaveLength(3);
}

it('drains both GPU jobs before retrying the latest raw request with a fresh signal', async () => {
  const failure = new Error('GPU unavailable');
  const retry = vi.fn((error: unknown) => error === failure);
  const f = pipelineFixture(retry);
  await startOverlapped(f);
  f.requests[2]!.onGpuSubmitted?.();
  f.enqueue(4);
  await admit();
  f.completions[2]!.reject(failure);
  await admit();
  expect(f.render).toHaveBeenCalledTimes(3);
  expect(f.requests[1]!.signal?.aborted).toBe(true);
  const stale = gpuPresentation();
  f.completions[1]!.resolve(stale);
  await admit();
  expect(stale.output.release).toHaveBeenCalledOnce();
  expect(f.render).toHaveBeenCalledTimes(4);
  expect(f.requests[3]!.currentTime).toBe(4);
  expect(f.requests[3]!.preparedFrame).toBeUndefined();
  expect(f.requests[3]!.signal?.aborted).toBe(false);
  expect(f.error).not.toHaveBeenCalled();
  f.completions[3]!.resolve(gpuPresentation());
  await admit();
  expect(f.success.mock.calls.map(([job]) => job.currentTime)).toEqual([1, 4]);
  for (const release of f.releases) expect(release).toHaveBeenCalledOnce();
  f.scheduler.dispose();
});

it.each(['project', 'layout', 'runtime', 'seek'] as const)(
  'discards stale images and geometry after %s invalidation',
  async (kind) => {
    const f = pipelineFixture();
    await startOverlapped(f);
    const next = {
      ...f.first,
      currentTime: 4,
      controller: new AbortController(),
      ...(kind === 'project' ? { project: { ...f.first.project } } : {}),
      ...(kind === 'layout'
        ? { layoutVersion: 1, previewRasterSize: { width: 1280, height: 720 } }
        : {}),
      ...(kind === 'runtime' ? { runtimeVersion: 1 } : {}),
      ...(kind === 'seek' ? { renderGeneration: 1 } : {}),
    };
    f.scheduler.enqueue(next);
    expect(f.requests[1]!.signal?.aborted).toBe(true);
    expect(f.requests[2]!.signal?.aborted).toBe(true);
    const a = gpuPresentation(),
      b = gpuPresentation();
    f.completions[2]!.resolve(b);
    await admit();
    expect(f.render).toHaveBeenCalledTimes(3);
    f.completions[1]!.resolve(a);
    await admit();
    expect(a.output.release).toHaveBeenCalledOnce();
    expect(b.output.release).toHaveBeenCalledOnce();
    expect(f.success).toHaveBeenCalledTimes(1);
    f.completions[3]!.resolve(gpuPresentation());
    await admit();
    expect(f.success.mock.calls.at(-1)?.[0]).toBe(next);
    f.scheduler.dispose();
  }
);

it('drains other active work before reporting an unexpected render error', async () => {
  const f = pipelineFixture();
  await startOverlapped(f);
  const failure = new Error('draw failed');
  f.completions[2]!.reject(failure);
  await admit();
  expect(f.error).not.toHaveBeenCalled();
  const output = gpuPresentation();
  f.completions[1]!.resolve(output);
  await admit();
  expect(output.output.release).toHaveBeenCalledOnce();
  expect(f.error).toHaveBeenCalledExactlyOnceWith(failure);
  f.scheduler.dispose();
});

it('waits for cancelled CPU preparation before shared error cleanup', async () => {
  const f = pipelineFixture();
  await startOverlapped(f);
  const originalPrepare = f.prepare.getMockImplementation()!;
  const reserve = Promise.withResolvers<Awaited<ReturnType<typeof f.prepare>>>();
  f.prepare.mockReturnValueOnce(reserve.promise);
  f.requests[2]!.onGpuSubmitted?.();
  f.enqueue(4);
  await admit();
  expect(f.prepare).toHaveBeenCalledTimes(3);
  const failure = new Error('draw failed');
  f.completions[2]!.reject(failure);
  await admit();
  expect(f.prepare.mock.calls[2]![0].signal?.aborted).toBe(true);
  f.completions[1]!.resolve(gpuPresentation());
  await admit();
  expect(f.error).not.toHaveBeenCalled();
  const prepared = await originalPrepare(f.prepare.mock.calls[2]![0]);
  reserve.resolve(prepared);
  await admit();
  expect(prepared.release).toHaveBeenCalledOnce();
  expect(f.error).toHaveBeenCalledExactlyOnceWith(failure);
  f.scheduler.dispose();
});

it('keeps one advisory context across admitted playback frames and retires it on seek', async () => {
  const render = vi.fn<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>(
    async () => {}
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, onError: vi.fn() });
  const source = { ...createProject([]), fps: 60 };
  const first = {
    ...createJob(1, true),
    project: source,
    effectPreparationProject: source,
    previewRasterSize: { width: 1904, height: 1072 },
    previewRenderer: 'gpu' as const,
  };
  scheduler.enqueue(first);
  await admit();
  const a = render.mock.calls[0]![0].effectPreparation;
  expect(a).toBeDefined();
  expect(a!.context.project).toBe(first.project);
  expect(a!.context.signal.aborted).toBe(false);
  const second = { ...first, currentTime: 1.1, controller: new AbortController() };
  scheduler.enqueue(second);
  await admit();
  const b = render.mock.calls[1]![0].effectPreparation;
  expect(b!.context).toBe(a!.context);
  expect(b!.time).toBe(1.1);
  second.controller.abort();
  expect(a!.context.signal.aborted).toBe(false);
  const seek = {
    ...first,
    currentTime: 0.5,
    renderGeneration: 1,
    controller: new AbortController(),
  };
  scheduler.enqueue(seek);
  expect(a!.context.signal.aborted).toBe(true);
  await admit();
  const c = render.mock.calls[2]![0].effectPreparation;
  expect(c!.context).not.toBe(a!.context);
  scheduler.dispose();
  expect(c!.context.signal.aborted).toBe(true);
});

it.each([
  'project',
  'layout',
  'logical',
  'fps',
  'document',
  'provenance',
  'runtime',
  'renderer',
  'cache',
  'paused',
] as const)('retires advisory context immediately for %s invalidation', async (kind) => {
  const render = vi.fn<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>(
    async () => {}
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, onError: vi.fn() });
  const source = { ...createProject([]), fps: 60 };
  const first = {
    ...createJob(1, true),
    project: source,
    effectPreparationProject: source,
    previewRasterSize: { width: 1904, height: 1072 },
    previewRenderer: 'gpu' as const,
  };
  scheduler.enqueue(first);
  await admit();
  const context = render.mock.calls[0]![0].effectPreparation!.context;
  const next: PreviewSceneRenderJob = {
    ...first,
    currentTime: 1.1,
    controller: new AbortController(),
    ...(kind === 'project'
      ? { project: { ...first.project }, effectPreparationProject: { ...source } }
      : {}),
    ...(kind === 'logical'
      ? { project: { ...first.project, width: first.project.width + 1 } }
      : {}),
    ...(kind === 'fps' ? { project: { ...first.project, fps: first.project.fps + 1 } } : {}),
    ...(kind === 'document'
      ? { canvas: document.implementation.createHTMLDocument().createElement('canvas') }
      : {}),
    ...(kind === 'provenance' ? { effectPreparationProject: undefined } : {}),
    ...(kind === 'layout'
      ? { layoutVersion: 1, previewRasterSize: { width: 1280, height: 720 } }
      : {}),
    ...(kind === 'runtime' ? { runtimeVersion: 1 } : {}),
    ...(kind === 'renderer' ? { previewRenderer: 'legacy' } : {}),
    ...(kind === 'cache' ? { previewMode: 'cache' } : {}),
    ...(kind === 'paused' ? { isPlaybackFrame: false } : {}),
  };
  scheduler.enqueue(next);
  expect(context.signal.aborted).toBe(true);
  await admit();
  if (kind === 'renderer' || kind === 'cache' || kind === 'paused')
    expect(render.mock.lastCall![0]).not.toHaveProperty('effectPreparation');
  scheduler.dispose();
});

it('keeps advisory provenance while a hydrated view invalidates foreground rendering', async () => {
  const completion = Promise.withResolvers<void>();
  const render = vi
    .fn<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>()
    .mockReturnValueOnce(completion.promise)
    .mockResolvedValue(undefined);
  const scheduler = createPreviewSceneRenderScheduler({ render, onError: vi.fn() });
  const source = { ...createProject([]), fps: 60 };
  const first = {
    ...createJob(12, true),
    project: { ...source },
    effectPreparationProject: source,
    previewRenderer: 'gpu' as const,
    previewRasterSize: { width: 1904, height: 1072 },
  };
  scheduler.enqueue(first);
  await settle();
  const context = render.mock.calls[0]![0].effectPreparation!.context;
  const hydrated = {
    ...first,
    project: { ...first.project },
    previewRasterSize: { ...first.previewRasterSize },
    renderRevision: Promise.resolve('unchanged-content'),
    onCameraPresented: vi.fn(),
    currentTime: 12.15,
    controller: new AbortController(),
  };
  try {
    scheduler.enqueue(hydrated);
    expect(first.controller.signal.aborted).toBe(true);
    expect(context.signal.aborted).toBe(false);
    completion.resolve();
    await admit();
    const next = render.mock.lastCall![0].effectPreparation!;
    expect(next.context).toBe(context);
    expect(next.context.project).toBe(source);
    expect(next.project).toBe(hydrated.project);
  } finally {
    completion.resolve();
    scheduler.dispose();
  }
});

it('does not infer advisory provenance from an arbitrary render project', async () => {
  const render = vi.fn<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>(
    async () => {}
  );
  const scheduler = createPreviewSceneRenderScheduler({ render, onError: vi.fn() });
  scheduler.enqueue({ ...createJob(1, true), previewRenderer: 'gpu' });
  await admit();
  expect(render.mock.calls[0]![0]).not.toHaveProperty('effectPreparation');
  scheduler.dispose();
});

it('waits for the newest paused decoded-source preparation while the canceled predecessor settles', async () => {
  type Input = Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0];
  type Frame = { input: Input; release: () => void };
  const older = Promise.withResolvers<Frame>();
  const newest = Promise.withResolvers<Frame>();
  const oldRelease = vi.fn();
  const newRelease = vi.fn();
  const prepare = vi
    .fn((_input: Input): Promise<Frame> => older.promise)
    .mockImplementationOnce(() => older.promise)
    .mockImplementationOnce(() => newest.promise);
  const render = vi.fn(async (input: Input) => ({
    camera: resolveVideoCompositionRenderPasses(input.project, input.currentTime).overlayFrame
      .camera,
    time: input.currentTime,
  }));
  const onSuccess = vi.fn();
  const onError = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ prepare, render, onSuccess, onError });
  const first = {
    ...createJob(1, false),
    project: createProject([]),
    sourceRuntime: {
      selected: true,
      prepare: vi.fn(async () => 'ready' as const),
      acquire: vi.fn(async () => null),
    },
  };
  const second = { ...first, currentTime: 2, controller: new AbortController() };
  scheduler.enqueue(first);
  await settle();
  scheduler.enqueue(second);
  expect(first.controller.signal.aborted).toBe(true);
  await admit();
  expect(render).not.toHaveBeenCalled();
  expect(prepare).toHaveBeenCalledOnce();
  older.resolve({ input: prepare.mock.calls[0]![0], release: oldRelease });
  await admit();
  expect(oldRelease).toHaveBeenCalledOnce();
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[1]![0].currentTime).toBe(2);
  expect(render).not.toHaveBeenCalled();
  const readyInput = { ...prepare.mock.calls[1]![0], decodedVideoFrames: new Map() };
  newest.resolve({ input: readyInput, release: newRelease });
  await admit();
  expect(render).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ currentTime: 2, decodedVideoFrames: readyInput.decodedVideoFrames })
  );
  expect(onSuccess).toHaveBeenCalledExactlyOnceWith(second, expect.objectContaining({ time: 2 }));
  expect(newRelease).toHaveBeenCalledOnce();
  expect(onError).not.toHaveBeenCalled();
  scheduler.dispose();
});

it('publishes intermediate gesture poses while retaining only the latest pending pose', async () => {
  const completion = Promise.withResolvers<void>();
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ render, onSuccess, onError: vi.fn() });
  const first = {
    ...createJob(2.5),
    transformInteraction: { clipId: 'clip' },
    previewRenderer: 'gpu' as const,
    previewCacheBypass: true,
  };
  const cleanup = scheduler.enqueue(first);
  await admit();
  const second = { ...first, controller: new AbortController() };
  const third = { ...first, controller: new AbortController() };
  scheduler.enqueue(second);
  cleanup(); // The committed replacement decides whether this active pose remains valid.
  scheduler.enqueue(third);
  expect(first.controller.signal.aborted).toBe(false);
  expect(second.controller.signal.aborted).toBe(true);
  completion.resolve();
  await admit();
  expect(onSuccess.mock.calls.map(([job]) => job)).toEqual([first, third]);
  expect(render).toHaveBeenCalledTimes(2);
  scheduler.dispose();
});

it.each(['time', 'generation', 'gesture', 'end', 'layout', 'renderer'] as const)(
  'cancels an active gesture frame after a hard %s change',
  async (change) => {
    const completion = Promise.withResolvers<void>();
    const onSuccess = vi.fn();
    const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
    const scheduler = createPreviewSceneRenderScheduler({ render, onSuccess, onError: vi.fn() });
    const first = {
      ...createJob(2.5),
      transformInteraction: { clipId: 'clip' },
      previewRenderer: 'gpu' as const,
      previewCacheBypass: true,
    };
    scheduler.enqueue(first);
    await admit();
    const next = {
      ...first,
      controller: new AbortController(),
      ...(change === 'time' ? { currentTime: 3 } : {}),
      ...(change === 'generation' ? { renderGeneration: 1 } : {}),
      ...(change === 'gesture' ? { transformInteraction: { clipId: 'clip' } } : {}),
      ...(change === 'end' ? { transformInteraction: undefined } : {}),
      ...(change === 'layout' ? { layoutVersion: 1 } : {}),
      ...(change === 'renderer' ? { previewRenderer: 'legacy' as const } : {}),
    };
    scheduler.enqueue(next);
    expect(first.controller.signal.aborted).toBe(true);
    completion.resolve();
    await admit();
    expect(onSuccess.mock.calls.some(([job]) => job === first)).toBe(false);
    scheduler.dispose();
  }
);

it.each(['pose', 'content', 'source', 'camera', 'raster', 'dispose'] as const)(
  'retains only transform changes within a gesture: %s',
  async (change) => {
    const completion = Promise.withResolvers<void>();
    const onSuccess = vi.fn();
    const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
    const scheduler = createPreviewSceneRenderScheduler({ render, onSuccess, onError: vi.fn() });
    const clip = createShapeClip();
    const first = {
      ...createJob(1),
      project: createProject([clip]),
      transformInteraction: { clipId: clip.id },
      previewRenderer: 'gpu' as const,
      previewCacheBypass: true,
      previewRasterSize: { width: 1904, height: 1072 },
    };
    scheduler.enqueue(first);
    await admit();
    const next = {
      ...first,
      controller: new AbortController(),
      project: {
        ...first.project,
        clips: [
          {
            ...clip,
            transform: { ...clip.transform, x: 50 },
            ...(change === 'content' ? { name: 'different content' } : {}),
          },
        ],
      },
      previewRasterSize: { width: change === 'raster' ? 960 : 1904, height: 1072 },
      renderRevision: Promise.resolve('new-pose'),
      ...(change === 'source' ? { assetUrls: { changed: 'blob:replacement' } } : {}),
    };
    if (change === 'camera')
      Object.defineProperty(next.project, Symbol('prepared-camera'), { value: {} });
    scheduler.enqueue(next);
    if (change === 'dispose') scheduler.dispose();
    expect(first.controller.signal.aborted).toBe(change !== 'pose');
    completion.resolve();
    await admit();
    expect(onSuccess.mock.calls.some(([job]) => job === first)).toBe(change === 'pose');
    scheduler.dispose();
  }
);

it('cancels gesture cleanup when no committed replacement was admitted', async () => {
  const completion = Promise.withResolvers<void>();
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    render: () => completion.promise,
    onSuccess,
    onError: vi.fn(),
  });
  const first = {
    ...createJob(2.5),
    transformInteraction: { clipId: 'clip' },
    previewRenderer: 'gpu' as const,
    previewCacheBypass: true,
  };
  const cleanup = scheduler.enqueue(first);
  await admit();
  cleanup();
  expect(first.controller.signal.aborted).toBe(true);
  completion.resolve();
  await admit();
  expect(onSuccess).not.toHaveBeenCalled();
  scheduler.dispose();
});

it('withdraws a retained active cohort when its latest pending replacement is cleaned up', async () => {
  const completion = Promise.withResolvers<void>();
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({ render, onSuccess, onError: vi.fn() });
  const first = {
    ...createJob(2.5),
    transformInteraction: { clipId: 'clip' },
    previewRenderer: 'gpu' as const,
    previewCacheBypass: true,
  };
  scheduler.enqueue(first);
  await admit();
  const second = { ...first, controller: new AbortController() };
  const cleanup = scheduler.enqueue(second);
  expect(first.controller.signal.aborted).toBe(false);
  cleanup();
  expect(first.controller.signal.aborted).toBe(true);
  expect(second.controller.signal.aborted).toBe(true);
  completion.resolve();
  await admit();
  expect(onSuccess).not.toHaveBeenCalled();
  expect(render).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it('publishes the completed exact playback frame while the next source preparation remains blocked', async () => {
  const firstDraw = Promise.withResolvers<void>();
  const nextInput = Promise.withResolvers<void>();
  const release = vi.fn();
  const render = vi
    .fn<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>()
    .mockReturnValueOnce(firstDraw.promise)
    .mockResolvedValue(undefined);
  const prepare = vi.fn(
    async (
      input: Parameters<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>[0]
    ) => {
      await nextInput.promise;
      return { input, release };
    }
  );
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    render,
    prepare,
    onSuccess,
    onError: vi.fn(),
  });
  const first = createJob(1, true);
  const second = {
    ...first,
    currentTime: 1 + 1 / first.project.fps,
    controller: new AbortController(),
  };
  scheduler.enqueue(first);
  await settle();
  render.mock.calls[0]![0].onGpuSubmitted?.();
  scheduler.enqueue(second);
  await settle();
  expect(prepare).toHaveBeenCalledOnce();
  firstDraw.resolve();
  await settle();
  expect(onSuccess).toHaveBeenCalledExactlyOnceWith(first, undefined);
  expect(render).toHaveBeenCalledOnce();
  nextInput.resolve();
  await admit();
  expect(onSuccess.mock.calls.map(([job]) => job.currentTime)).toEqual([
    first.currentTime,
    second.currentTime,
  ]);
  expect(release).toHaveBeenCalledOnce();
  scheduler.dispose();
});

it.each([false, true])(
  'does not restart withdrawn demand after failure drain (serial=%s)',
  async (serial) => {
    const failure = new Error('draw failed');
    const f = pipelineFixture(serial ? (error) => error === failure : undefined);
    await startOverlapped(f);
    f.completions[2]!.reject(failure);
    await admit();
    expect(f.error).not.toHaveBeenCalled();
    const withdraw = f.enqueue(4);
    withdraw();
    await admit();
    expect(f.render).toHaveBeenCalledTimes(3);
    f.completions[1]!.resolve(gpuPresentation());
    await admit();
    expect(f.render).toHaveBeenCalledTimes(3);
    expect(f.prepare).toHaveBeenCalledTimes(2);
    expect(f.success.mock.calls.map(([job]) => job.currentTime)).toEqual([1]);
    expect(f.error).toHaveBeenCalledTimes(serial ? 0 : 1);
    f.scheduler.dispose();
  }
);

it('withdraws a pending fresh-signal retry through its original caller handle', async () => {
  const failure = new Error('retry serial');
  const completion = Promise.withResolvers<void>();
  const retrySerial = vi.fn((error: unknown) => error === failure);
  const render = vi.fn().mockReturnValueOnce(completion.promise).mockResolvedValue(undefined);
  const onSuccess = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    render,
    retrySerial,
    onSuccess,
    onError: vi.fn(),
  });
  const withdraw = scheduler.enqueue(createJob(1, true));
  await settle();
  expect(render).toHaveBeenCalledOnce();
  completion.reject(failure);
  await settle();
  expect(retrySerial).toHaveBeenCalledExactlyOnceWith(failure);
  expect(render).toHaveBeenCalledOnce();
  withdraw();
  await admit();
  expect(render).toHaveBeenCalledOnce();
  expect(onSuccess).not.toHaveBeenCalled();
  scheduler.dispose();
});

it('publishes the finished cut while its next input is still being captured', async () => {
  const firstDraw = Promise.withResolvers<void>();
  const laterInput = Promise.withResolvers<void>();
  const release = vi.fn();
  const render = vi
    .fn<Parameters<typeof createPreviewSceneRenderScheduler>[0]['render']>()
    .mockReturnValueOnce(firstDraw.promise)
    .mockResolvedValue(undefined);
  const first = { ...createJob(1, true), sourceRuntime: { selected: true, acquire: vi.fn() } };
  const next = {
    ...first,
    currentTime: 1 + 1 / first.project.fps,
    controller: new AbortController(),
  };
  const prepare = vi.fn(async (input: Parameters<typeof render>[0]) => {
    if (input.currentTime !== first.currentTime) await laterInput.promise;
    return { input: { ...input, preparedMaterialization: { draw: vi.fn(), release } }, release };
  });
  const published = vi.fn();
  const scheduler = createPreviewSceneRenderScheduler({
    render,
    prepare,
    onSuccess: published,
    onError: vi.fn(),
  });
  try {
    scheduler.enqueue(first);
    await admit();
    expect(render).toHaveBeenCalledOnce();
    scheduler.enqueue(next);
    await settle();
    expect(prepare).toHaveBeenCalledTimes(2);
    firstDraw.resolve();
    await admit();
    expect(published).toHaveBeenCalledExactlyOnceWith(first, undefined);
    expect(render).toHaveBeenCalledOnce();
    laterInput.resolve();
    await admit();
    expect(published.mock.calls.map(([job]) => job.currentTime)).toEqual([
      first.currentTime,
      next.currentTime,
    ]);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    laterInput.resolve();
    firstDraw.resolve();
    scheduler.dispose();
  }
});

it.each([true, false])(
  'keeps completed Native samples publishable while a later exact capture waits, with independent=%s',
  async (independent) => {
    const framePresenter = { acquire: vi.fn(), publish: vi.fn(), maximumPendingFrames: 4 };
    const project = { ...createProject([]), fps: 30, duration: 1 };
    const first: PreviewSceneRenderJob = {
      ...createJob(0, true),
      project,
      transportTime: 0,
      transportEnd: 0.1,
      previewRasterSize: { width: 1280, height: 720 },
      previewRenderer: 'gpu',
      sourceRuntime: { selected: true, acquire: vi.fn() },
      framePresenter,
      acquireGpuOutput: framePresenter.acquire,
    };
    const stalled = Promise.withResolvers<void>();
    const preparedTimes: number[] = [];
    const publishedTimes: number[] = [];
    const error = vi.fn();
    const scheduler = createPreviewSceneRenderScheduler({
      maximumInFlight: 2,
      canBuffer: () => true,
      async prepare(input) {
        preparedTimes.push(input.currentTime);
        if (input.currentTime === 2 / 30) await stalled.promise;
        return {
          input: {
            ...input,
            preparedFrame: {
              passes: resolveVideoCompositionRenderPasses(input.project, input.currentTime),
              rasterScale: 1,
              compositionTime: input.currentTime,
              sourcePresentation: new Map(),
            },
            ...(independent
              ? {}
              : {
                  preparedMaterialization: { gpuIsolated: false, draw: vi.fn(), release: vi.fn() },
                }),
          },
          release: vi.fn(),
        };
      },
      async render(input) {
        input.onGpuSubmitted?.();
        return { ...gpuPresentation(), time: input.currentTime };
      },
      onSuccess(job) {
        publishedTimes.push(job.currentTime);
        return false;
      },
      onError: error,
    });
    try {
      scheduler.enqueue(first);
      await vi.advanceTimersByTimeAsync(16);
      expect(preparedTimes).toContain(1 / 30);
      await vi.advanceTimersByTimeAsync(34);
      expect(preparedTimes).toContain(2 / 30);
      expect(publishedTimes).toContain(1 / 30);
      expect(publishedTimes).not.toContain(2 / 30);
      stalled.resolve();
      await vi.advanceTimersByTimeAsync(100);
      expect(preparedTimes.every((time) => time < 0.1)).toBe(true);
      expect(error).not.toHaveBeenCalled();
    } finally {
      stalled.resolve();
      scheduler.dispose();
    }
  }
);

it('prepares future Native pixels while the measured audio output clock controls their visibility', async () => {
  const framePresenter = { acquire: vi.fn(), publish: vi.fn(), maximumPendingFrames: 4 };
  const project = { ...createProject([]), fps: 30, duration: 1 };
  const readAudioOutputDelay = vi.fn(() => 0.15);
  const first: PreviewSceneRenderJob = {
    ...createJob(0, true),
    project,
    transportTime: 0,
    transportEnd: 1,
    previewRasterSize: { width: 1280, height: 720 },
    previewRenderer: 'gpu',
    sourceRuntime: { selected: true, acquire: vi.fn() },
    framePresenter,
    acquireGpuOutput: framePresenter.acquire,
    readAudioOutputDelay,
  };
  const captured: number[] = [];
  const published: number[] = [];
  const scheduler = createPreviewSceneRenderScheduler({
    maximumInFlight: 2,
    canBuffer: () => true,
    async prepare(input) {
      captured.push(input.currentTime);
      return {
        input: {
          ...input,
          preparedFrame: {
            passes: resolveVideoCompositionRenderPasses(input.project, input.currentTime),
            rasterScale: 1,
            compositionTime: input.currentTime,
            sourcePresentation: new Map(),
          },
        },
        release: vi.fn(),
      };
    },
    async render(input) {
      input.onGpuSubmitted?.();
      return { ...gpuPresentation(), time: input.currentTime };
    },
    onSuccess(job) {
      published.push(job.currentTime);
      return false;
    },
    onError: vi.fn(),
  });
  try {
    scheduler.enqueue(first);
    await vi.advanceTimersByTimeAsync(100);
    expect(captured).toContain(2 / 30);
    expect(published).not.toContain(2 / 30);
    expect(readAudioOutputDelay).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(published.some((time) => time >= 2 / 30)).toBe(true);
  } finally {
    scheduler.dispose();
  }
});
