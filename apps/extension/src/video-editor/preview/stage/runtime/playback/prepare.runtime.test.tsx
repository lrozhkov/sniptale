// @vitest-environment jsdom

import * as revision from '../../../../preview/cache/revision';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createEmptyVideoProject } from '../../../../../features/video/project/factories/creation';
import type { VideoEditorPreviewPrepareRequest } from '../../../../contracts/preview-runtime';
import type { PlaybackPreviewRuntime } from '../../../../interaction/playback/types';

import { usePreviewStagePlaybackPreviewRuntime } from './prepare';

const project = createEmptyVideoProject('Runtime');
const registerPreviewRuntime = vi.fn();
const onPresentationTime = vi.fn();
const renderGenerationRef = { current: 0 };
let container: HTMLDivElement;
let root: Root;
let runtime: PlaybackPreviewRuntime | null;

function capturePreviewRuntime(next: PlaybackPreviewRuntime | null): void {
  runtime = next;
  registerPreviewRuntime(next);
}

function Harness({
  playbackRange = null,
  projectOverride = project,
  prepareSourceVoiceover,
}: {
  prepareSourceVoiceover?: (request: VideoEditorPreviewPrepareRequest) => Promise<void>;
  playbackRange?: { end: number; start: number } | null;
  projectOverride?: typeof project;
}) {
  usePreviewStagePlaybackPreviewRuntime({
    ...(prepareSourceVoiceover ? { prepareSourceVoiceover } : {}),
    assetUrls: {},
    audioBankClips: [],
    audioRefs: { current: {} },
    onPresentationTime,
    playbackRange,
    previewRasterSize: { height: 1440, width: 2560 },
    project: projectOverride,
    renderGenerationRef,
    registerPreviewRuntime: capturePreviewRuntime,
    videoBankClips: [],
    videoRefs: { current: {} },
  });
  return null;
}

beforeEach(() => {
  runtime = null;
  renderGenerationRef.current = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  registerPreviewRuntime.mockClear();
  onPresentationTime.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('forwards direct presentation and settle times through the mounted preview runtime', async () => {
  await act(async () => root.render(<Harness />));

  act(() => {
    runtime!.present(1 / 60);
    runtime!.settle(2 / 60);
  });

  expect(onPresentationTime.mock.calls.map(([time]) => time)).toEqual([1 / 60, 2 / 60]);
});

it('advances the render generation before preparing a playing seek', async () => {
  await act(async () => root.render(<Harness />));
  onPresentationTime.mockImplementationOnce(() => {
    expect(renderGenerationRef.current).toBe(1);
  });

  await act(async () => {
    await runtime!.prepare({
      generation: 1,
      isPlaying: true,
      playbackRange: null,
      reason: 'seek',
      signal: new AbortController().signal,
      time: 1,
    });
  });

  expect(renderGenerationRef.current).toBe(1);
});

it('waits for voice preparation before declaring the Native playback request ready', async () => {
  let resolve!: () => void;
  const prepareSourceVoiceover = vi.fn(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      })
  );
  await act(async () => root.render(<Harness prepareSourceVoiceover={prepareSourceVoiceover} />));
  const request: VideoEditorPreviewPrepareRequest = {
    generation: 1,
    isPlaying: true,
    playbackRange: null,
    reason: 'play',
    signal: new AbortController().signal,
    time: 0,
  };
  let complete = false;
  const pending = runtime!.prepare(request).then((outcome) => {
    complete = true;
    return outcome;
  });
  await act(async () => Promise.resolve());
  expect(prepareSourceVoiceover).toHaveBeenCalledWith(
    expect.objectContaining({ time: 0, isPlaying: true, signal: expect.any(AbortSignal) })
  );
  expect(complete).toBe(false);
  await act(async () => {
    resolve();
    await pending;
  });
  expect(await pending).toBe('live-ready');
  prepareSourceVoiceover.mockClear();
  await act(async () => {
    await runtime!.prepare({ ...request, generation: 2, isPlaying: false, reason: 'seek' });
  });
  expect(prepareSourceVoiceover).not.toHaveBeenCalled();
});

it('cancels pending voice preparation through the existing runtime cancellation owner', async () => {
  let signal!: AbortSignal;
  const prepareSourceVoiceover = vi.fn((request: VideoEditorPreviewPrepareRequest) => {
    signal = request.signal;
    return new Promise<void>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    );
  });
  await act(async () => root.render(<Harness prepareSourceVoiceover={prepareSourceVoiceover} />));
  const pending = runtime!.prepare({
    generation: 1,
    isPlaying: true,
    playbackRange: null,
    reason: 'play',
    signal: new AbortController().signal,
    time: 0,
  });
  await act(async () => Promise.resolve());
  runtime!.cancel(1);
  expect(signal.aborted).toBe(true);
  expect(await pending).toBe('cancelled');
});

it('rejects current voice preparation failure instead of starting silent playback', async () => {
  const prepareSourceVoiceover = vi.fn(async () => {
    throw new Error('Voice unavailable');
  });
  await act(async () => root.render(<Harness prepareSourceVoiceover={prepareSourceVoiceover} />));
  await expect(
    runtime!.prepare({
      generation: 1,
      isPlaying: true,
      playbackRange: null,
      reason: 'play',
      signal: new AbortController().signal,
      time: 0,
    })
  ).rejects.toThrow('Voice unavailable');
});

it.each(['resolve', 'reject'] as const)(
  'retries the current voice preparation when an older callback finishes by %s',
  async (finish) => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const old = vi.fn(
      () =>
        new Promise<void>((yes, no) => {
          resolve = yes;
          reject = no;
        })
    );
    const current = vi.fn(async () => undefined);
    await act(async () => root.render(<Harness prepareSourceVoiceover={old} />));
    const pending = runtime!.prepare({
      generation: 1,
      isPlaying: true,
      playbackRange: null,
      reason: 'play',
      signal: new AbortController().signal,
      time: 0,
    });
    await act(async () => Promise.resolve());
    await act(async () => root.render(<Harness prepareSourceVoiceover={current} />));
    await act(async () => {
      if (finish === 'resolve') resolve();
      else reject(new Error('Old voice failed'));
      await pending;
    });
    expect(current).toHaveBeenCalledOnce();
    expect(await pending).toBe('live-ready');
  }
);

it('does not serialize live project replacements and retries stale voice preparation once', async () => {
  const identity = vi.spyOn(revision, 'createVideoPreviewRenderIdentity');
  let firstSignal!: AbortSignal;
  const voice = vi
    .fn()
    .mockImplementationOnce((request: VideoEditorPreviewPrepareRequest) => {
      firstSignal = request.signal;
      return new Promise<void>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(request.signal.reason), {
          once: true,
        });
      });
    })
    .mockResolvedValue(undefined);
  try {
    await act(async () => root.render(<Harness prepareSourceVoiceover={voice} />));
    expect(identity).not.toHaveBeenCalled();
    const pending = runtime!.prepare({
      generation: 1,
      isPlaying: true,
      playbackRange: null,
      reason: 'play',
      signal: new AbortController().signal,
      time: 0,
    });
    await act(async () => Promise.resolve());
    await act(async () =>
      root.render(<Harness projectOverride={{ ...project }} prepareSourceVoiceover={voice} />)
    );
    expect(firstSignal.aborted).toBe(true);
    await expect(pending).resolves.toBe('live-ready');
    expect(voice).toHaveBeenCalledTimes(2);
    expect(identity).not.toHaveBeenCalled();
  } finally {
    identity.mockRestore();
  }
});
