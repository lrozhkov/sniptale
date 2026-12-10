// @vitest-environment jsdom
import type { GpuPreviewFramePresenter } from '../../../../features/video/composition/canvas/preview-presentation';
import { createVideoEditorEffectPreparationExecutor } from '../../../runtime/effect-runtime';
import { createEffectHostClip } from '../../../../features/video/project/factories/overlay-clip';
import { resolveVideoCompositionFrame } from '../../../../features/video/composition/timeline/frame';

import { act } from 'react';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import {
  createProject,
  createVideoClip,
} from '../../../../features/video/project/timeline/project-meta.test.helpers';
import type { PreviewStageCanvasSceneParams } from './types';

const schedulerMocks = vi.hoisted(() => ({
  disposeMock: vi.fn(),
  enqueueExecutorKinds: [] as string[],
  enqueueMock: vi.fn((job: { effectRuntimeExecutor?: unknown }) => {
    schedulerMocks.enqueueExecutorKinds.push(typeof job.effectRuntimeExecutor);
    return () => undefined;
  }),
}));

vi.mock('./render-scheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./render-scheduler')>()),
  createPreviewSceneRenderScheduler: vi.fn(() => ({
    dispose: schedulerMocks.disposeMock,
    enqueue: schedulerMocks.enqueueMock,
  })),
}));

import { PreviewGpuSerialFallback, type renderPreviewScene } from './render-preview';
import * as nativeGpu from '../../../../workflows/video/native-composition/gpu-preview';
import { createPreviewSceneRenderScheduler } from './render-scheduler';
const composition = vi.hoisted(() => ({
  render: vi.fn<typeof renderPreviewScene>(async () => undefined),
  prepare: vi.fn((input: Parameters<typeof renderPreviewScene>[0]) =>
    Promise.resolve({ input, release: vi.fn() })
  ),
  clear: vi.fn(),
  dispose: vi.fn(),
  create: vi.fn(),
}));
vi.mock('./joins', () => ({
  createNativePreviewCompositionSession: () => {
    composition.create();
    return composition;
  },
}));
import { usePreviewStageCanvasRender } from './render';
import { createPreviewEffectRuntimeFeedbackTestStub } from './test-support';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function RenderHarness({
  retryVersion = 0,
  framePresenterRef,
  feedback = createPreviewEffectRuntimeFeedbackTestStub(),
}: {
  retryVersion?: number;
  feedback?: ReturnType<typeof createPreviewEffectRuntimeFeedbackTestStub>;
  framePresenterRef?: React.RefObject<GpuPreviewFramePresenter | null>;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);

  usePreviewStageCanvasRender({
    activeClips: [],
    canvasRef,
    ...(framePresenterRef ? { framePresenterRef } : {}),
    currentTime: 0,
    effectRuntimeFeedback: { ...feedback, retryVersion },
    imageBank: {},
    isPlaying: true,
    project: createEmptyVideoProject('Scene', 200, 100),
    resizeVersion: 0,
    stageRef,
    videoFrameState: { canRender: true, version: 0 },
    videoRefs: { current: {} },
  });

  return (
    <div ref={stageRef}>
      <canvas ref={canvasRef} />
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  schedulerMocks.enqueueExecutorKinds.length = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('keeps the EffectV1 executor available across StrictMode replayed render enqueue', async () => {
  await act(async () => {
    root?.render(
      <React.StrictMode>
        <RenderHarness />
      </React.StrictMode>
    );
  });

  expect(schedulerMocks.enqueueExecutorKinds.length).toBeGreaterThan(1);
  expect(schedulerMocks.enqueueExecutorKinds).toEqual(
    Array.from({ length: schedulerMocks.enqueueExecutorKinds.length }, () => 'function')
  );
});

it('owns one composition and GPU across frames and releases them on failure, retry and unmount', async () => {
  const gpu = { acceptsNativeFrames: true, render: vi.fn(async () => false), dispose: vi.fn() };
  const factory = vi.spyOn(nativeGpu, 'createNativeGpuPreviewRenderer').mockReturnValue(gpu);
  try {
    await act(async () => root?.render(<RenderHarness />));
    const options = vi.mocked(createPreviewSceneRenderScheduler).mock.lastCall![0];
    const job = {
      canvas: document.createElement('canvas'),
      currentTime: 0,
      imageBank: {},
      project: createEmptyVideoProject('Common composition owner'),
      stage: null,
      videoRefs: { current: {} },
    };
    expect(composition.create).not.toHaveBeenCalled();
    await options.render(job);
    await options.render({ ...job, currentTime: 1 });
    expect(composition.create).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledOnce();
    expect(composition.render).toHaveBeenLastCalledWith(
      expect.objectContaining({ gpuPreview: gpu })
    );
    options.onError(new Error('Preview failed'));
    expect(composition.clear).toHaveBeenCalledOnce();
    expect(gpu.dispose).toHaveBeenCalledOnce();
    await options.render(job);
    await act(async () => root?.render(<RenderHarness retryVersion={1} />));
    expect(composition.clear).toHaveBeenCalledTimes(2);
    expect(gpu.dispose).toHaveBeenCalledTimes(2);
    await options.render(job);
    await act(async () => root?.unmount());
    root = null;
    expect(composition.dispose).toHaveBeenCalledOnce();
    expect(gpu.dispose).toHaveBeenCalledTimes(3);
  } finally {
    factory.mockRestore();
  }
});

it('publishes the accepted job time with its camera receipt', async () => {
  await act(async () => root?.render(<RenderHarness />));
  const options = vi.mocked(createPreviewSceneRenderScheduler).mock.calls.at(-1)![0];
  const controller = new AbortController();
  const onCameraPresented = vi.fn();
  const camera = {
    ...resolveVideoCompositionFrame(createEmptyVideoProject(), 1.25).camera,
    scale: 2.4,
    viewportX: 123,
  };
  const frames = await import('../../../../features/video/composition/timeline/frame');
  const recompute = vi.spyOn(frames, 'resolveVideoCompositionFrame');
  options.onSuccess?.(
    {
      canvas: document.createElement('canvas'),
      controller,
      signal: controller.signal,
      currentTime: 1.25,
      imageBank: {},
      isEffectRuntimeFrame: false,
      isPlaybackFrame: false,
      project: { ...createEmptyVideoProject('Accepted camera'), duration: 4 },
      renderGeneration: 3,
      stage: null,
      videoRefs: { current: {} },
      onCameraPresented,
    },
    { camera, time: 1.25 }
  );
  expect(onCameraPresented).toHaveBeenCalledExactlyOnceWith(camera, 1.25);
  expect(recompute).not.toHaveBeenCalled();
  recompute.mockRestore();
});

it('reports accepted archive failures independently without recovering audio', async () => {
  const feedback = createPreviewEffectRuntimeFeedbackTestStub();
  await act(async () => root?.render(<RenderHarness feedback={feedback} />));
  const options = vi.mocked(createPreviewSceneRenderScheduler).mock.lastCall![0];
  const controller = new AbortController();
  const project = createEmptyVideoProject();
  const camera = resolveVideoCompositionFrame(project, 0).camera;
  const job = {
    canvas: document.createElement('canvas'),
    controller,
    signal: controller.signal,
    currentTime: 0,
    imageBank: {},
    isEffectRuntimeFrame: false,
    isPlaybackFrame: false,
    project,
    renderGeneration: 1,
    stage: null,
    videoRefs: { current: {} },
  };
  const cameraError = new Error('Camera archive missing');
  const eventError = new Error('Events archive missing');
  options.onSuccess?.(job, {
    camera,
    time: 0,
    historyFailures: { camera: { error: cameraError }, recording: { error: eventError } },
  });
  expect(feedback.onFailure).toHaveBeenCalledWith('camera-history', cameraError);
  expect(feedback.onFailure).toHaveBeenCalledWith('recording-history', eventError);
  expect(feedback.onRecovery).not.toHaveBeenCalledWith('camera-history');
  expect(feedback.onRecovery).not.toHaveBeenCalledWith('recording-history');
  options.onSuccess?.(job, { camera, time: 0 });
  expect(feedback.onRecovery).toHaveBeenCalledWith('camera-history');
  expect(feedback.onRecovery).toHaveBeenCalledWith('recording-history');
  expect(feedback.onRecovery).not.toHaveBeenCalledWith('audio');
});

it('captures the mounted presenter in the render job and defers its frame event', async () => {
  const presenter: GpuPreviewFramePresenter = {
    acquire: vi.fn<GpuPreviewFramePresenter['acquire']>(),
    publish: vi.fn(),
  };
  const framePresenterRef = React.createRef<GpuPreviewFramePresenter>();
  framePresenterRef.current = presenter;
  await act(async () => root?.render(<RenderHarness framePresenterRef={framePresenterRef} />));
  expect(schedulerMocks.enqueueMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      framePresenter: presenter,
      acquireGpuOutput: presenter.acquire,
      deferFrameEvent: true,
    })
  );
});

it.each([true, false])(
  'commits the surface and camera through one presenter, GPU=%s',
  async (gpu) => {
    await act(async () => root?.render(<RenderHarness />));
    const options = vi.mocked(createPreviewSceneRenderScheduler).mock.calls.at(-1)![0];
    const controller = new AbortController();
    const onCameraPresented = vi.fn();
    const camera = resolveVideoCompositionFrame(createEmptyVideoProject(), 1.25).camera;
    const output = { canvas: document.createElement('canvas'), release: vi.fn() };
    output.canvas.width = 1920;
    output.canvas.height = 1080;
    const fallback = document.createElement('canvas');
    fallback.width = 17;
    fallback.height = 19;
    const framePresenter: GpuPreviewFramePresenter = {
      acquire: vi.fn<GpuPreviewFramePresenter['acquire']>(),
      publish: vi.fn((_output, accept) => {
        expect(onCameraPresented).not.toHaveBeenCalled();
        expect(fallback.width).toBe(17);
        expect(fallback.height).toBe(19);
        accept();
      }),
    };
    const accepted = options.onSuccess?.(
      {
        canvas: fallback,
        controller,
        signal: controller.signal,
        currentTime: 1.25,
        imageBank: {},
        isEffectRuntimeFrame: false,
        isPlaybackFrame: false,
        project: createEmptyVideoProject('Accepted surface'),
        renderGeneration: 3,
        stage: null,
        videoRefs: { current: {} },
        onCameraPresented,
        framePresenter,
      },
      { camera, time: 1.25, ...(gpu ? { output } : {}) }
    );
    expect(framePresenter.publish).toHaveBeenCalledExactlyOnceWith(
      gpu ? output : null,
      expect.any(Function),
      1.25
    );
    expect(onCameraPresented).toHaveBeenCalledExactlyOnceWith(camera, 1.25);
    expect(accepted).toBe(gpu);
    expect([fallback.width, fallback.height]).toEqual(gpu ? [1920, 1080] : [17, 19]);
    expect(output.release).not.toHaveBeenCalled();
  }
);

type PlaybackRequest = (time: number) => void;
const bridgeProject = createEmptyVideoProject('Direct playback', 200, 100);
const bridgeFeedback = createPreviewEffectRuntimeFeedbackTestStub();
const bridgeImages = {};
const bridgeVideos: PreviewStageCanvasSceneParams['videoRefs'] = { current: {} };
const bridgeReady = { canRender: true, version: 0 };
let playbackRequest: PlaybackRequest | undefined;
const registerPlaybackRequest = vi.fn((request: PlaybackRequest) => {
  playbackRequest = request;
  return () => {
    if (playbackRequest === request) playbackRequest = undefined;
  };
});
function BridgeHarness({
  time = 0,
  playing = true,
  project = bridgeProject,
  resize = 0,
  ready = bridgeReady,
  registered = true,
  generation = 0,
  clips = [],
}: {
  time?: number;
  playing?: boolean;
  project?: typeof bridgeProject;
  resize?: number;
  ready?: typeof bridgeReady;
  registered?: boolean;
  generation?: number;
  clips?: PreviewStageCanvasSceneParams['activeClips'];
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const generationRef = React.useRef(generation);
  generationRef.current = generation;
  usePreviewStageCanvasRender({
    activeClips: clips,
    canvasRef,
    stageRef,
    currentTime: time,
    isPlaying: playing,
    project,
    effectRuntimeFeedback: bridgeFeedback,
    imageBank: bridgeImages,
    videoRefs: bridgeVideos,
    videoFrameState: ready,
    resizeVersion: resize,
    ...{
      registerPlaybackRequest: registered ? registerPlaybackRequest : undefined,
      renderGenerationRef: generationRef,
    },
  });
  return (
    <div ref={stageRef}>
      <canvas ref={canvasRef} />
    </div>
  );
}
it('requests playback directly without a React commit and ignores clock-only commits', async () => {
  await act(async () => {
    root?.render(<BridgeHarness />);
  });
  schedulerMocks.enqueueMock.mockClear();
  expect(playbackRequest).toBeTypeOf('function');
  playbackRequest?.(1.25);
  expect(schedulerMocks.enqueueMock).toHaveBeenCalledOnce();
  expect(schedulerMocks.enqueueMock.mock.calls[0]?.[0]).toMatchObject({
    currentTime: 1.25,
    project: bridgeProject,
  });
  await act(async () => {
    root?.render(<BridgeHarness time={1.25} />);
  });
  expect(schedulerMocks.enqueueMock).toHaveBeenCalledOnce();
  expect(registerPlaybackRequest).toHaveBeenCalledOnce();
});
it('refreshes committed edits, resize and readiness at the last direct time and unregisters on pause', async () => {
  await act(async () => {
    root?.render(<BridgeHarness />);
  });
  playbackRequest?.(2);
  const undoProject = { ...bridgeProject, name: 'Undo revision' };
  schedulerMocks.enqueueMock.mockClear();
  await act(async () => {
    root?.render(<BridgeHarness project={undoProject} generation={3} />);
  });
  expect(schedulerMocks.enqueueMock.mock.calls.at(-1)?.[0]).toMatchObject({
    project: undoProject,
    renderGeneration: 3,
  });
  playbackRequest?.(3);
  schedulerMocks.enqueueMock.mockClear();
  await act(async () => {
    root?.render(<BridgeHarness project={undoProject} generation={3} resize={1} />);
  });
  expect(schedulerMocks.enqueueMock.mock.calls.at(-1)?.[0]).toMatchObject({ currentTime: 3 });
  const stale = playbackRequest;
  await act(async () => {
    root?.render(<BridgeHarness project={undoProject} time={4} playing={false} />);
  });
  expect(playbackRequest).toBeUndefined();
  schedulerMocks.enqueueMock.mockClear();
  stale?.(9);
  expect(schedulerMocks.enqueueMock).not.toHaveBeenCalled();
  await act(async () => {
    root?.render(<BridgeHarness project={undoProject} time={5} playing={false} />);
  });
  expect(schedulerMocks.enqueueMock.mock.calls.at(-1)?.[0]).toMatchObject({ currentTime: 5 });
});
it('keeps unregistered previews on the React time path and rejects late unmounted requests', async () => {
  await act(async () => {
    root?.render(<BridgeHarness registered={false} />);
  });
  schedulerMocks.enqueueMock.mockClear();
  await act(async () => {
    root?.render(<BridgeHarness registered={false} time={1} />);
  });
  expect(schedulerMocks.enqueueMock.mock.calls.at(-1)?.[0]).toMatchObject({ currentTime: 1 });
  await act(async () => {
    root?.render(<BridgeHarness />);
  });
  const stale = playbackRequest;
  await act(async () => {
    root?.unmount();
  });
  root = null;
  schedulerMocks.enqueueMock.mockClear();
  stale?.(8);
  expect(schedulerMocks.enqueueMock).not.toHaveBeenCalled();
});

it('holds a dependency transition until the committed media is ready, then refreshes the requested time', async () => {
  const first = createVideoClip({ id: 'first', duration: 1 });
  const second = createVideoClip({ id: 'second', startTime: 1, duration: 2 });
  const project = createProject([first, second]);
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: 2 });
  bridgeVideos.current['first'] = video;
  await act(async () => {
    root?.render(<BridgeHarness project={project} clips={[first]} />);
  });
  schedulerMocks.enqueueMock.mockClear();
  playbackRequest?.(1.5);
  expect(schedulerMocks.enqueueMock).not.toHaveBeenCalled();
  await act(async () => {
    root?.render(<BridgeHarness project={project} clips={[second]} time={1.5} />);
  });
  expect(schedulerMocks.enqueueMock).not.toHaveBeenCalled();
  bridgeVideos.current['second'] = video;
  await act(async () => {
    root?.render(
      <BridgeHarness
        project={project}
        clips={[second]}
        time={1.5}
        ready={{ canRender: true, version: 1 }}
      />
    );
  });
  expect(schedulerMocks.enqueueMock).toHaveBeenCalledOnce();
  expect(schedulerMocks.enqueueMock.mock.calls.at(-1)?.[0]).toMatchObject({
    currentTime: 1.5,
    project,
  });
  delete bridgeVideos.current['first'];
  delete bridgeVideos.current['second'];
});
it('uses the same composition admission before GPU startup and after Canvas fallback', async () => {
  const gpu = { acceptsNativeFrames: true, render: vi.fn(async () => false), dispose: vi.fn() };
  const createGpu = vi.spyOn(nativeGpu, 'createNativeGpuPreviewRenderer').mockReturnValue(gpu);
  try {
    await act(async () => root?.render(<RenderHarness />));
    const options = vi.mocked(createPreviewSceneRenderScheduler).mock.lastCall![0];
    const input = {
      canvas: document.createElement('canvas'),
      currentTime: 0,
      imageBank: {},
      project: createEmptyVideoProject('Prepared source'),
      stage: null,
      videoRefs: { current: {} },
      sourceRuntime: { selected: true, acquire: vi.fn(async () => null) },
    };
    const prepared = await options.prepare?.(input);
    expect(createGpu).toHaveBeenCalledExactlyOnceWith(undefined, {
      maximumInFlight: 2,
      maximumPresentationSurfaces: 5,
      preparedScene: true,
      createPreparationExecutor: createVideoEditorEffectPreparationExecutor,
    });
    expect(options.maximumInFlight).toBe(2);
    expect(prepared?.input).toMatchObject({ gpuOnly: true, gpuPreview: gpu });
    await options.render(prepared!.input);
    prepared?.release();
    expect(composition.create).toHaveBeenCalledOnce();
    const legacy = await options.prepare?.({ ...input, previewRenderer: 'legacy' });
    expect(legacy?.input.gpuOnly).toBe(false);
    legacy?.release();
    expect(options.retrySerial?.(new Error('Other'))).toBe(false);
    expect(options.retrySerial?.(new PreviewGpuSerialFallback())).toBe(true);
    const serial = await options.prepare?.(input);
    expect(serial?.input.gpuOnly).toBe(false);
    await options.render(serial!.input);
    serial?.release();
    expect(composition.render.mock.lastCall?.[0].gpuOnly).toBe(false);
    expect(composition.create).toHaveBeenCalledOnce();
  } finally {
    createGpu.mockRestore();
  }
});

it('admits the replacement composition only after the previous renderer context drains', async () => {
  await act(async () => {
    root?.render(<RenderHarness />);
  });
  const options = vi.mocked(createPreviewSceneRenderScheduler).mock.calls.at(-1)![0];
  const actual = await vi.importActual<typeof import('./render-scheduler')>('./render-scheduler');
  const scheduler = actual.createPreviewSceneRenderScheduler(options);
  let finish!: () => void;
  composition.render.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const project = createEmptyVideoProject('Future effect', 200, 100);
  project.effectInstances = [
    {
      id: 'future',
      snapshotId: 'snapshot',
      kind: 'standalone',
      enabled: true,
      controls: {},
      duration: 2,
      startTime: 10,
      playbackRate: 1,
      target: { kind: 'scene' },
    },
  ];
  project.clips.push(
    createEffectHostClip({
      effectInstanceId: 'future',
      name: 'future',
      trackId: project.tracks[0]!.id,
      startTime: 10,
      duration: 2,
      projectWidth: 200,
      projectHeight: 100,
    })
  );
  const controller = new AbortController(),
    callback = vi.fn();
  const first = {
    canvas: document.createElement('canvas'),
    currentTime: 0,
    imageBank: {},
    project,
    previewRenderer: 'legacy' as const,
    stage: null,
    videoRefs: { current: {} },
    effectRuntimeExecutor: callback,
    controller,
    signal: controller.signal,
    isEffectRuntimeFrame: true,
    isPlaybackFrame: true,
    renderGeneration: 1,
  };
  scheduler.enqueue(first);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  const nextController = new AbortController();
  scheduler.enqueue({
    ...first,
    controller: nextController,
    signal: nextController.signal,
    previewRenderer: 'gpu',
    renderGeneration: 2,
  });
  expect(controller.signal.aborted).toBe(true);
  expect(composition.render).toHaveBeenCalledOnce();
  finish();
  await vi.waitFor(() => expect(composition.render).toHaveBeenCalledTimes(2));
  scheduler.dispose();
});

it('withdraws retained gesture work when media admission rejects the next committed request', async () => {
  vi.useFakeTimers();
  const real = await vi.importActual<typeof import('./render-scheduler')>('./render-scheduler');
  const completion = Promise.withResolvers<void>();
  const render = vi.fn((_input: Parameters<typeof renderPreviewScene>[0]) => completion.promise);
  const onSuccess = vi.fn();
  vi.mocked(createPreviewSceneRenderScheduler).mockImplementationOnce((options) => {
    const { prepare: _prepare, ...rest } = options;
    return real.createPreviewSceneRenderScheduler({ ...rest, render, onSuccess });
  });
  const clip = createVideoClip();
  const project = createProject([clip]);
  const interaction = { clipId: clip.id };
  const images = {};
  const feedback = createPreviewEffectRuntimeFeedbackTestStub();
  function GestureHarness({ x, blocked = false }: { x: number; blocked?: boolean }) {
    const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
    const stageRef = React.useRef<HTMLDivElement | null>(null);
    const videoRefs = React.useRef({});
    const next = React.useMemo(
      () => ({ ...project, clips: [{ ...clip, transform: { ...clip.transform, x } }] }),
      [x]
    );
    usePreviewStageCanvasRender({
      activeClips: [],
      canvasRef,
      stageRef,
      videoRefs,
      currentTime: 2.5,
      effectRuntimeFeedback: feedback,
      imageBank: images,
      isPlaying: false,
      project: next,
      previewRenderer: 'gpu',
      previewInteractionActive: true,
      transformInteraction: interaction,
      resizeVersion: 0,
      videoFrameState: { canRender: !blocked, version: 0 },
    });
    return (
      <div ref={stageRef}>
        <canvas ref={canvasRef} />
      </div>
    );
  }
  try {
    await act(async () => {
      root?.render(<GestureHarness x={10} />);
      await vi.advanceTimersByTimeAsync(20);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(render).toHaveBeenCalledOnce();
    const signal = render.mock.calls[0]![0].signal!;
    await act(async () => root?.render(<GestureHarness x={20} />));
    expect(signal.aborted).toBe(false);
    await act(async () => root?.render(<GestureHarness x={30} blocked />));
    expect(signal.aborted).toBe(true);
    completion.resolve();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(onSuccess).not.toHaveBeenCalled();
  } finally {
    completion.resolve();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    vi.useRealTimers();
  }
});
