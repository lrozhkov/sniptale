// @vitest-environment jsdom
import { resolveVideoCompositionFrame } from '../../../../features/video/composition/timeline/frame';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createImageClip,
  createProject,
  createTrack,
  createVideoClip,
} from '../../../../features/video/project/timeline/project-meta.test.helpers';
import type { VideoPreviewFrameMaterializer } from '../../cache/materializer';
import type { renderPreviewScene } from './render-preview';
import { createVideoPreviewCompositionJoinRenderer } from './joins';
import { createNativeCompositionPreparation } from '../../../../workflows/video/native-composition/materializer-join-plan';
import { resolveVideoProjectCompositionJoinPlans } from '../../../../features/video/project/scene/joins';
import { createReviewFramePreparationScheduler } from '../../../../workflows/video/preview-frame-preparation';
import { createVideoProjectMotionRegion } from '../../../../features/video/project/motion';
import { DEFAULT_CAMERA_DEPTH } from '../../../../features/video/project/motion/spatial';
import { createGlTransitionSelection } from '../../../../features/video/project/transition/gl-catalog';

const media = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('../../cache/materializer', () => ({ createVideoPreviewFrameMaterializer: media.create }));
const owners: ReturnType<typeof createVideoPreviewCompositionJoinRenderer>[] = [];
beforeEach(() => media.create.mockReset());
afterEach(() => {
  owners.splice(0).forEach((owner) => owner.dispose());
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
function fixture() {
  const project = createProject([
    createImageClip({ id: 'intro', duration: 1 }),
    createVideoClip({ id: 'underlay', startTime: 0, duration: 3, sourceDuration: 3 }),
  ]);
  project.duration = 3;
  project.width = 8;
  project.height = 4;
  project.backgroundColor = '#0000ff80';
  project.compositionJoins = [
    {
      id: 'join',
      clipId: 'intro',
      edge: 'end',
      transition: { type: 'dissolve', before: 0.2, after: 0.2 },
    },
  ];
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 12;
  const stage = document.createElement('div');
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 16, 12));
  const frame = document.createElement('canvas');
  frame.width = 16;
  frame.height = 8;
  const context = frame.getContext('2d')!;
  context.fillStyle = '#ff000080';
  context.fillRect(0, 0, 16, 8);
  const renderFrame = vi.fn<VideoPreviewFrameMaterializer['renderFrame']>(async () => frame);
  const preparation = createNativeCompositionPreparation();
  const dispose = vi.fn(() => preparation.clear());
  const updateProject = vi.fn(() => true);
  media.create.mockReturnValue({
    canvas: frame,
    renderFrame,
    dispose,
    updateProject,
    prepareFrame: vi.fn(async (input: Parameters<typeof renderPreviewScene>[0]) => {
      preparation.observe(input, resolveVideoProjectCompositionJoinPlans(input.project));
      return {
        draw: async (job: Parameters<typeof renderPreviewScene>[0]) => ({
          canvas: await renderFrame(job.currentTime, job.signal!, job.cameraOverride),
          presentation: {
            camera: resolveVideoCompositionFrame(input.project, job.currentTime).camera,
            time: job.currentTime,
          },
        }),
        release: vi.fn(),
      };
    }),
    renderFrameWithPresentation: vi.fn(
      async (
        time: number,
        signal: AbortSignal,
        camera?: import('../../../../features/video/composition/types').VideoCompositionCameraState
      ) => ({
        canvas: await renderFrame(time, signal, camera),
        presentation: {
          camera: camera ?? resolveVideoCompositionFrame(project, time).camera,
          time,
        },
      })
    ),
  });
  const live = document.createElement('video');
  live.src = 'blob:source-one';
  const raw = vi.fn<typeof renderPreviewScene>(async () => {});
  const owner = createVideoPreviewCompositionJoinRenderer(raw);
  owners.push(owner);
  const input: Parameters<typeof renderPreviewScene>[0] = {
    canvas,
    stage,
    project,
    currentTime: 1,
    assetUrls: { 'asset-video': live.src },
    imageBank: {},
    videoRefs: { current: { underlay: live } },
    signal: new AbortController().signal,
  };
  const pixel = (x: number, y: number) =>
    Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data);
  return { owner, input, raw, renderFrame, dispose, updateProject, frame, live, pixel };
}

it('publishes a completed viewport without duplicate alpha or live seeks', async () => {
  const f = fixture();
  const seek = vi.spyOn(f.live, 'currentTime', 'set');
  const target = f.input.canvas.getContext('2d')!;
  target.shadowColor = '#00ff00';
  target.shadowBlur = 0;
  await f.owner.render(f.input);
  expect(f.raw).not.toHaveBeenCalled();
  expect(f.renderFrame).toHaveBeenCalledWith(1, expect.any(AbortSignal), undefined);
  expect(media.create.mock.calls[0]![0]).toMatchObject({
    project: f.input.project,
    assetUrls: { 'asset-video': f.live.src },
    rasterSize: { width: 16, height: 8 },
  });
  expect(f.pixel(8, 5)).toEqual([255, 0, 0, 128]);
  expect(f.pixel(8, 0)).toEqual([0, 0, 255, 128]);
  expect(seek).not.toHaveBeenCalled();
  await f.owner.render({ ...f.input, currentTime: 1.1 });
  expect(media.create).toHaveBeenCalledOnce();
  await f.owner.render({ ...f.input, currentTime: 2 });
  expect(f.raw).toHaveBeenCalledOnce();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('declares held media before its bookend while the ordinary scene publishes', async () => {
  const f = fixture();
  const held = Promise.withResolvers<void>();
  const prepare = vi.fn(async () => undefined);
  const owner = createVideoPreviewCompositionJoinRenderer(f.raw, prepare);
  owners.push(owner);
  const controller = new AbortController();
  const prefetch = vi.fn<NonNullable<NonNullable<typeof f.input.sourceRuntime>['prefetch']>>(
    () => held.promise
  );
  const queue = createReviewFramePreparationScheduler();
  queue.observe(0.3);
  const input = {
    ...f.input,
    currentTime: 0.3,
    isPlaybackFrame: true,
    effectPreparation: {
      context: { project: f.input.project, signal: controller.signal, queue },
      project: f.input.project,
      time: 0.3,
    },
    sourceRuntime: { selected: true, acquire: vi.fn(), prefetch },
  };
  try {
    await owner.prepare(input);
    await owner.render(input);
    expect(f.raw).not.toHaveBeenCalled();
    expect(f.renderFrame).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(prefetch).toHaveBeenCalledOnce());
    const [demands, signal] = prefetch.mock.calls[0]!;
    expect(demands.map((demand) => demand.time)).toEqual([1 - 1 / input.project.fps, 1]);
    expect(demands.every((demand) => demand.url === f.live.src)).toBe(true);
    expect(media.create).toHaveBeenCalledOnce();
    await owner.prepare({ ...input, currentTime: 0.4 });
    expect(prefetch).toHaveBeenCalledOnce();
    controller.abort();
    expect(signal.aborted).toBe(true);
  } finally {
    held.resolve();
  }
});

it('offers the next placement at the end of a hold through the same first-use queue without a transition', async () => {
  const f = fixture();
  const held = createVideoClip({
    id: 'held',
    startTime: 0,
    duration: 1,
    sourceDuration: 1,
    playbackWindow: { offset: 0, holdAt: 0.6 },
  });
  const next = createVideoClip({
    id: 'next',
    startTime: 1,
    duration: 1,
    sourceDuration: 1,
    sourceStart: 4,
  });
  const project = createProject([held, next]);
  project.compositionJoins = [];
  const controller = new AbortController();
  const prefetch = vi.fn<NonNullable<NonNullable<typeof f.input.sourceRuntime>['prefetch']>>(
    async () => {}
  );
  const queue = createReviewFramePreparationScheduler();
  const offered = vi.spyOn(queue, 'offer');
  queue.observe(0.5);
  const input = {
    ...f.input,
    project,
    currentTime: 0.5,
    isPlaybackFrame: true,
    effectPreparation: {
      context: { project, signal: controller.signal, queue },
      project,
      time: 0.5,
    },
    sourceRuntime: { selected: true, acquire: vi.fn(), prefetch },
  };
  await f.owner.prepare(input);
  await f.owner.render(input);
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledOnce());
  expect(offered).toHaveBeenCalledWith(expect.objectContaining({ firstUse: 1 }));
  expect(prefetch.mock.calls[0]![2]).toBe(1);
  expect(prefetch.mock.calls[0]![0]).toMatchObject([
    { cursor: 'clip:next', time: 4, url: f.live.src },
  ]);
  expect(f.raw).not.toHaveBeenCalled();
  expect(f.renderFrame).toHaveBeenCalledOnce();
  expect(media.create).toHaveBeenCalledOnce();
});

it('keeps an ordinary frame available when a future bookend has no sample on the output grid', async () => {
  const f = fixture();
  const project = {
    ...f.input.project,
    duration: 1.45,
    clips: f.input.project.clips.map((clip) =>
      clip.id === 'intro' ? { ...clip, duration: 1.1 } : clip
    ),
  };
  const queue = createReviewFramePreparationScheduler();
  queue.observe(0);
  const input = {
    ...f.input,
    project,
    sampleFps: 1,
    currentTime: 0,
    isPlaybackFrame: true,
    effectPreparation: {
      context: { project, queue, signal: new AbortController().signal },
      project,
      time: 0,
    },
    sourceRuntime: { selected: true, acquire: vi.fn(), prefetch: vi.fn() },
  };
  await f.owner.prepare(input);
  await f.owner.render(input);
  expect(f.raw).not.toHaveBeenCalled();
  expect(f.renderFrame).toHaveBeenCalledOnce();
  expect(input.sourceRuntime.prefetch).not.toHaveBeenCalled();
  expect(media.create).toHaveBeenCalledOnce();
});

it('preserves the first use of a placement when a second overlay starts in the same lookahead', async () => {
  const f = fixture();
  const project = createProject([
    createVideoClip({ id: 'main' }),
    createVideoClip({ id: 'first', trackId: 'below', startTime: 0.4, sourceStart: 2 }),
    createVideoClip({ id: 'second', trackId: 'above', startTime: 0.8, sourceStart: 5 }),
  ]);
  project.tracks.push(createTrack('below', 2), createTrack('above', 3));
  const controller = new AbortController();
  const prefetch = vi.fn<NonNullable<NonNullable<typeof f.input.sourceRuntime>['prefetch']>>(
    async () => {}
  );
  const queue = createReviewFramePreparationScheduler();
  const input = {
    ...f.input,
    project,
    currentTime: 0,
    isPlaybackFrame: true,
    effectPreparation: { context: { project, signal: controller.signal, queue }, project, time: 0 },
    sourceRuntime: { selected: true, acquire: vi.fn(), prefetch },
  };
  queue.observe(0);
  try {
    await f.owner.prepare(input);
    await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2));
    expect(
      prefetch.mock.calls.map(([demands]) => demands.map(({ cursor, time }) => [cursor, time]))
    ).toEqual([[['clip:first', 2]], [['clip:second', 5]]]);
  } finally {
    controller.abort();
  }
});

it('prepares the declared transition program on the mounted device while its future media is blocked', async () => {
  const f = fixture();
  const selection = createGlTransitionSelection('BookFlip')!;
  f.input.project.compositionJoins![0]!.transition = {
    type: 'gl',
    selection,
    easing: 'LINEAR',
    before: 0.2,
    after: 0.2,
  };
  const controller = new AbortController();
  const mediaGate = Promise.withResolvers<void>();
  const programGate = Promise.withResolvers<void>();
  const release = vi.fn();
  const prefetch = vi.fn(() => mediaGate.promise);
  const prepareGlTransition = vi.fn(() => programGate.promise);
  const gpuPreview = {
    render: vi.fn(),
    dispose: vi.fn(),
    acquireCompositionBackend: vi.fn(async () => ({
      renderer: { prepareGlTransition, render: vi.fn(), allocatedBytes: 0, dispose: vi.fn() },
      release,
    })),
  };
  const queue = createReviewFramePreparationScheduler(undefined, undefined, () => true);
  queue.observe(0.3);
  const input = {
    ...f.input,
    currentTime: 0.3,
    isPlaybackFrame: true,
    gpuPreview,
    effectPreparation: {
      context: { project: f.input.project, signal: controller.signal, queue },
      project: f.input.project,
      time: 0.3,
    },
    sourceRuntime: { selected: true, acquire: vi.fn(), prefetch },
  };
  try {
    await f.owner.prepare(input);
    await f.owner.render(input);
    await vi.waitFor(() => {
      expect(prefetch).toHaveBeenCalledOnce();
      expect(prepareGlTransition).toHaveBeenCalledExactlyOnceWith(
        selection,
        expect.any(AbortSignal)
      );
    });
    expect(f.raw).not.toHaveBeenCalled();
    expect(f.renderFrame).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    controller.abort();
    programGate.resolve();
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  } finally {
    controller.abort();
    mediaGate.resolve();
    programGate.resolve();
  }
});

it('rebuilds only the private sampler when a borrowed source URL changes', async () => {
  const f = fixture();
  await f.owner.render(f.input);
  f.live.src = 'blob:source-two';
  f.input.assetUrls = { 'asset-video': f.live.src };
  await f.owner.render(f.input);
  expect(media.create).toHaveBeenCalledTimes(2);
  expect(media.create.mock.lastCall![0].assetUrls['asset-video']).toBe(f.live.src);
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('returns cancellation without publishing an obsolete frame or reporting a decoder failure', async () => {
  const f = fixture();
  const pending = Promise.withResolvers<HTMLCanvasElement>();
  f.renderFrame.mockReturnValueOnce(pending.promise);
  const context = f.input.canvas.getContext('2d')!;
  context.fillStyle = '#00ff00';
  context.fillRect(0, 0, 16, 12);
  const drawing = f.owner.render(f.input);
  const requestSignal = f.renderFrame.mock.calls[0]![1];
  f.owner.clear();
  expect(requestSignal.aborted).toBe(true);
  pending.resolve(f.frame);
  expect(await drawing).toBe(false);
  expect(f.pixel(8, 5)).toEqual([0, 255, 0, 255]);
  expect(f.dispose).toHaveBeenCalledOnce();
  await f.owner.render(f.input);
  expect(f.pixel(8, 5)).toEqual([255, 0, 0, 128]);
});

it('keeps the last frame on genuine sampling failure and permits a fresh retry', async () => {
  const f = fixture();
  f.renderFrame.mockRejectedValueOnce(new Error('decode failed'));
  const context = f.input.canvas.getContext('2d')!;
  context.fillStyle = '#00ff00';
  context.fillRect(0, 0, 16, 12);
  await expect(f.owner.render(f.input)).rejects.toThrow('decode failed');
  expect(f.pixel(8, 5)).toEqual([0, 255, 0, 255]);
  expect(f.dispose).toHaveBeenCalledOnce();
  await f.owner.render(f.input);
  expect(media.create).toHaveBeenCalledTimes(2);
  expect(f.pixel(8, 5)).toEqual([255, 0, 0, 128]);
});

it('borrows complete accepted source URLs when both endpoint media are outside the active banks', async () => {
  const f = fixture();
  await f.owner.render({
    ...f.input,
    imageBank: {},
    videoRefs: { current: {} },
    assetUrls: { 'asset-image': 'blob:inactive-intro', 'asset-video': 'blob:inactive-main' },
  });
  expect(media.create.mock.calls[0]![0].assetUrls).toEqual({
    'asset-image': 'blob:inactive-intro',
    'asset-video': 'blob:inactive-main',
  });
});

it('uses the exact sampler for an active windowed video outside a join and releases it on exit', async () => {
  const f = fixture();
  f.input.project.clips.find(({ id }) => id === 'underlay')!.playbackWindow = {
    offset: 0,
    holdAt: 2.9,
  };
  await f.owner.render({ ...f.input, currentTime: 2.95 });
  expect(f.renderFrame).toHaveBeenCalledWith(2.95, expect.any(AbortSignal), undefined);
  expect(f.raw).not.toHaveBeenCalled();
  await f.owner.render({ ...f.input, currentTime: 3.1 });
  expect(f.raw).toHaveBeenCalledOnce();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it.each(['join', 'window'] as const)(
  'retains admitted media for paused visual edits in a %s',
  async (kind) => {
    const f = fixture();
    if (kind === 'window') {
      f.input.project.compositionJoins = [];
      f.input.project.clips.find(({ id }) => id === 'underlay')!.playbackWindow = {
        offset: 0,
        holdAt: 2.9,
      };
    }
    await f.owner.render(f.input);
    const project = { ...f.input.project, backgroundColor: '#ffffff' };
    await f.owner.render({ ...f.input, project });
    expect(media.create).toHaveBeenCalledOnce();
    expect(f.dispose).not.toHaveBeenCalled();
    expect(f.updateProject).toHaveBeenCalledWith(project);
    expect(f.renderFrame).toHaveBeenCalledTimes(2);
  }
);

it('replaces an incompatible source snapshot and releases the old owner', async () => {
  const f = fixture();
  await f.owner.render(f.input);
  f.updateProject.mockReturnValueOnce(false);
  const project = { ...f.input.project, id: 'another-project' };
  await f.owner.render({ ...f.input, project });
  expect(f.dispose).toHaveBeenCalledOnce();
  expect(media.create).toHaveBeenCalledTimes(2);
  expect(media.create.mock.lastCall![0].project).toBe(project);
});

it('cannot publish a late frame after an incompatible snapshot replaces its owner', async () => {
  const f = fixture();
  const pending = Promise.withResolvers<HTMLCanvasElement>();
  f.renderFrame.mockReturnValueOnce(pending.promise);
  const old = f.owner.render(f.input);
  const oldSignal = f.renderFrame.mock.calls[0]![1];
  f.updateProject.mockReturnValueOnce(false);
  await f.owner.render({ ...f.input, project: { ...f.input.project, id: 'another-project' } });
  expect(oldSignal.aborted).toBe(true);
  const output = f.input.canvas.getContext('2d')!;
  output.fillStyle = '#00ff00';
  output.fillRect(0, 0, 16, 12);
  pending.resolve(f.frame);
  expect(await old).toBe(false);
  expect(f.pixel(8, 5)).toEqual([0, 255, 0, 255]);
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('returns the materialized pose only after final join publication', async () => {
  const f = fixture();
  const camera = {
    ...resolveVideoCompositionFrame(f.input.project, 1).camera,
    scale: 2.4,
    viewportX: 123,
  };
  const presentation = { camera, time: 1 };
  const materializer = media.create;
  const original = materializer.getMockImplementation();
  materializer.mockReturnValueOnce({
    canvas: f.frame,
    dispose: vi.fn(),
    updateProject: () => true,
    renderFrameWithPresentation: async () => ({ canvas: f.frame, presentation }),
  });
  await expect(f.owner.render(f.input)).resolves.toBe(presentation);
  expect(f.pixel(8, 5)).toEqual([255, 0, 0, 128]);
  if (original) materializer.mockImplementation(original);
});

it('prepares the ordinary scene while joins and held windows retain serial admission', async () => {
  const f = fixture();
  const release = vi.fn();
  const prepare = vi.fn(async (input: Parameters<typeof renderPreviewScene>[0]) => ({
    input,
    release,
  }));
  const owner = createVideoPreviewCompositionJoinRenderer(f.raw, prepare);
  owners.push(owner);
  expect(owner.prepare(f.input)).toBeUndefined();
  expect(prepare).not.toHaveBeenCalled();
  const body = { ...f.input, currentTime: 2 };
  const prepared = await owner.prepare(body);
  expect(prepared?.input).toBe(body);
  expect(prepare).toHaveBeenCalledOnce();
  const windowed = {
    ...body,
    project: {
      ...body.project,
      clips: body.project.clips.map((clip) =>
        clip.type === 'VIDEO' ? { ...clip, playbackWindow: { offset: 0, holdAt: 0.9 } } : clip
      ),
    },
  };
  expect(owner.prepare(windowed)).toBeUndefined();
  expect(prepare).toHaveBeenCalledOnce();
  expect(media.create).not.toHaveBeenCalled();
  prepared?.release();
  owner.dispose();
  expect(() => owner.prepare(body)).toThrow('disposed');
});

it('passes the original admitted preparation context through the materializer route', async () => {
  const f = fixture();
  const context = { project: f.input.project, signal: new AbortController().signal };
  const preparation = { context, project: f.input.project, time: f.input.currentTime };
  await f.owner.render({ ...f.input, effectPreparation: preparation });
  const materializer = media.create.mock.results[0]!.value;
  expect(materializer.renderFrameWithPresentation).toHaveBeenCalledWith(
    f.input.currentTime,
    expect.any(AbortSignal),
    undefined,
    undefined,
    preparation
  );
  expect(f.raw).not.toHaveBeenCalled();
});

it('hands off the exact final GPU receipt for a window without copying it to Canvas2D', async () => {
  const f = fixture();
  f.input.project.compositionJoins = [];
  f.input.project.clips.find(({ id }) => id === 'underlay')!.playbackWindow = {
    offset: 0,
    holdAt: 2.9,
  };
  vi.spyOn(f.input.stage!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 16, 8));
  const acquire = vi.fn<NonNullable<typeof f.input.acquireGpuOutput>>();
  const release = vi.fn();
  const camera = { ...resolveVideoCompositionFrame(f.input.project, 2.95).camera, scale: 1.4 };
  const presentation = {
    camera,
    time: 2.95,
    output: { canvas: f.frame, release },
    renderer: { backend: 'gpu' as const },
  };
  const render = vi.fn<VideoPreviewFrameMaterializer['renderFrameWithPresentation']>(async () => ({
    canvas: f.frame,
    presentation,
  }));
  media.create.mockReturnValueOnce({
    renderFrameWithPresentation: render,
    updateProject: f.updateProject,
    dispose: f.dispose,
  });
  const context = f.input.canvas.getContext('2d')!;
  const copy = vi.spyOn(context, 'drawImage');
  const result = await f.owner.render({
    ...f.input,
    currentTime: 2.95,
    cameraOverride: camera,
    acquireGpuOutput: acquire,
  });
  expect(render).toHaveBeenCalledWith(2.95, expect.any(AbortSignal), camera, acquire, undefined);
  expect(result).toBe(presentation);
  expect(copy).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
  f.owner.clear();
  expect(release).not.toHaveBeenCalled();
  presentation.output.release();
  expect(release).toHaveBeenCalledOnce();
});

it.each(['abort', 'clear', 'dispose', 'replace'] as const)(
  'releases an untransferred GPU receipt after late %s',
  async (reason) => {
    const f = fixture();
    const controller = new AbortController();
    const release = vi.fn();
    const pending =
      Promise.withResolvers<
        Awaited<ReturnType<VideoPreviewFrameMaterializer['renderFrameWithPresentation']>>
      >();
    media.create.mockReturnValueOnce({
      renderFrameWithPresentation: vi.fn(() => pending.promise),
      updateProject: f.updateProject,
      dispose: f.dispose,
    });
    const context = f.input.canvas.getContext('2d')!;
    const copy = vi.spyOn(context, 'drawImage');
    const job = f.owner.render({ ...f.input, signal: controller.signal });
    if (reason === 'abort') controller.abort();
    else if (reason === 'replace') {
      f.updateProject.mockReturnValueOnce(false);
      await f.owner.render({ ...f.input, project: { ...f.input.project, id: 'replacement' } });
      copy.mockClear();
    } else f.owner[reason]();
    pending.resolve({
      canvas: f.frame,
      presentation: {
        camera: resolveVideoCompositionFrame(f.input.project, 1).camera,
        time: 1,
        output: { canvas: f.frame, release },
      },
    });
    expect(await job).toBe(false);
    expect(copy).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  }
);

it('retains Canvas publication when the materializer declines direct GPU output', async () => {
  const f = fixture();
  const acquire = vi.fn<NonNullable<typeof f.input.acquireGpuOutput>>();
  const result = await f.owner.render({ ...f.input, acquireGpuOutput: acquire });
  expect(media.create.mock.results[0]!.value.renderFrameWithPresentation).toHaveBeenCalledWith(
    1,
    expect.any(AbortSignal),
    undefined,
    acquire,
    undefined
  );
  expect(result).toMatchObject({ time: 1 });
  expect(f.pixel(8, 5)).toEqual([255, 0, 0, 128]);
  expect(f.pixel(8, 0)).toEqual([0, 0, 255, 128]);
  expect(acquire).not.toHaveBeenCalled();
});

it('uses ordinary prepared frame ownership for an admitted windowed source', async () => {
  const f = fixture();
  f.input.project.compositionJoins = [];
  f.input.project.clips.find(({ id }) => id === 'underlay')!.playbackWindow = {
    offset: 0,
    holdAt: 2,
  };
  const input = {
    ...f.input,
    currentTime: 2.2,
    sourceRuntime: { selected: true, acquire: vi.fn(async () => null) },
  };
  const prepare = vi.fn();
  const owner = createVideoPreviewCompositionJoinRenderer(f.raw, prepare);
  owners.push(owner);
  const prepared = await owner.prepare(input);
  expect(prepare).not.toHaveBeenCalled();
  await owner.render(prepared!.input);
  expect(f.raw).not.toHaveBeenCalled();
  expect(media.create).toHaveBeenCalledOnce();
  expect(f.renderFrame).toHaveBeenCalledWith(2.2, expect.any(AbortSignal), undefined);
  prepared?.release();
});

it('captures direct cut requests with the current source owner and output deadline', async () => {
  const f = fixture();
  const frames = new Set<number>();
  const draw = vi.fn(async (input: typeof f.input) => ({
    canvas: f.frame,
    presentation: {
      time: input.currentTime,
      camera: resolveVideoCompositionFrame(input.project, input.currentTime).camera,
    },
  }));
  const release = vi.fn();
  const prepareFrame = vi.fn(async (input: typeof f.input) => {
    frames.add(input.currentTime);
    return { draw, release };
  });
  media.create.mockImplementation(() => ({
    prepareFrame,
    updateProject: f.updateProject,
    dispose: f.dispose,
  }));
  const runtime = { selected: true, acquire: vi.fn() };
  const input = { ...f.input, sourceRuntime: runtime, isPlaybackFrame: true };
  await f.owner.render(input);
  await f.owner.render({ ...input, currentTime: 1.1 });
  expect(media.create).toHaveBeenCalledOnce();
  expect([...frames]).toEqual([1, 1.1]);
  expect(prepareFrame.mock.calls[0]![0]).toMatchObject({
    sourceRuntime: runtime,
    isPlaybackFrame: true,
  });
  const replacement = { selected: true, acquire: vi.fn() };
  await f.owner.render({ ...input, sourceRuntime: replacement });
  expect(prepareFrame.mock.lastCall![0].sourceRuntime).toBe(replacement);
  expect(media.create).toHaveBeenCalledTimes(2);
  expect(draw).toHaveBeenCalledTimes(3);
  expect(release).toHaveBeenCalledTimes(3);
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('passes the mounted annotation executor lazily to both sides of the cut', async () => {
  const f = fixture();
  const executor = { renderFrame: vi.fn(), dispose: vi.fn() };
  const mounted = vi.fn(() => executor);
  await f.owner.render({ ...f.input, effectRuntimeExecutor: mounted });
  expect(media.create.mock.lastCall![0].effectRuntimeExecutor).toBe(mounted);
  expect(mounted).not.toHaveBeenCalled();
  f.owner.clear();
  expect(executor.dispose).not.toHaveBeenCalled();
});

it('captures a cut on the mounted session and keeps that session across an ordinary frame', async () => {
  const f = fixture();
  const result = {
    canvas: f.frame,
    presentation: { camera: resolveVideoCompositionFrame(f.input.project, 1).camera, time: 1 },
  };
  const capture = { draw: vi.fn(async () => result), release: vi.fn() };
  const prepareFrame = vi.fn(async () => capture);
  media.create.mockImplementation(() => ({
    prepareFrame,
    updateProject: f.updateProject,
    dispose: f.dispose,
  }));
  const context = { selected: true, acquire: vi.fn() };
  const input = { ...f.input, sourceRuntime: context, isPlaybackFrame: true };
  const prepared = await f.owner.prepare(input);
  try {
    expect(prepareFrame).toHaveBeenCalledOnce();
    expect(capture.draw).not.toHaveBeenCalled();
    await f.owner.render(prepared!.input);
    expect(capture.draw).toHaveBeenCalledOnce();
  } finally {
    prepared?.release();
  }
  expect(capture.release).toHaveBeenCalledOnce();
  await f.owner.render({ ...input, currentTime: 2 });
  expect(f.raw).not.toHaveBeenCalled();
  expect(prepareFrame).toHaveBeenCalledTimes(2);
  expect(f.dispose).not.toHaveBeenCalled();
  const next = await f.owner.prepare({ ...input, currentTime: 1.05 });
  expect(media.create).toHaveBeenCalledOnce();
  next?.release();
  f.owner.dispose();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('prepares and draws ordinary, transition and succeeding frames on one composition owner', async () => {
  const f = fixture();
  const capture = vi.fn(async (_input: typeof f.input) => ({
    draw: vi.fn(async (job: typeof f.input) => ({
      canvas: f.frame,
      presentation: {
        camera: resolveVideoCompositionFrame(job.project, job.currentTime).camera,
        time: job.currentTime,
      },
    })),
    release: vi.fn(),
  }));
  media.create.mockImplementation(() => ({
    prepareFrame: capture,
    updateProject: f.updateProject,
    dispose: f.dispose,
  }));
  const runtime = { selected: true, acquire: vi.fn() };
  const ordinary = vi.fn(async (input: typeof f.input) => ({ input, release: vi.fn() }));
  const owner = createVideoPreviewCompositionJoinRenderer(f.raw, ordinary);
  owners.push(owner);
  for (const time of [0.5, 0.8, 1, 1.15, 1.25, 2]) {
    const frame = { ...f.input, currentTime: time, sourceRuntime: runtime, isPlaybackFrame: true };
    const prepared = await owner.prepare(frame);
    try {
      const result = await owner.render(prepared!.input);
      expect(result).toMatchObject({ time });
    } finally {
      prepared?.release();
    }
  }
  expect(capture.mock.calls.map(([input]) => input.currentTime)).toEqual([
    0.5, 0.8, 1, 1.15, 1.25, 2,
  ]);
  expect(media.create).toHaveBeenCalledOnce();
  expect(ordinary).not.toHaveBeenCalled();
  expect(f.raw).not.toHaveBeenCalled();
  expect(f.dispose).not.toHaveBeenCalled();
  owner.dispose();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it('offers the actual first spatial program through the same composition dependency queue', async () => {
  const f = fixture();
  f.input.project.compositionJoins = [];
  f.input.project.motionRegions = [
    {
      ...createVideoProjectMotionRegion(f.input.project, 1),
      duration: 1,
      zoomInDuration: 0,
      zoomOutDuration: 0,
      depthOfField: { ...DEFAULT_CAMERA_DEPTH, enabled: true },
    },
  ];
  const controller = new AbortController();
  const pending = Promise.withResolvers<void>();
  const compile = vi.fn(() => pending.promise);
  const release = vi.fn();
  const queue = createReviewFramePreparationScheduler();
  const offered = vi.spyOn(queue, 'offer');
  queue.observe(0.4);
  const runtime = { selected: true, acquire: vi.fn() };
  const input = {
    ...f.input,
    currentTime: 0.4,
    isPlaybackFrame: true,
    sourceRuntime: runtime,
    gpuPreview: {
      render: vi.fn(),
      dispose: vi.fn(),
      acquireCompositionBackend: vi.fn(async () => ({
        renderer: {
          allocatedBytes: 0,
          render: vi.fn(),
          dispose: vi.fn(),
          prepareRasterProgram: compile,
        },
        release,
      })),
    },
    effectPreparation: {
      context: { project: f.input.project, signal: controller.signal, queue },
      project: f.input.project,
      time: 0.4,
    },
  };
  try {
    const frame = await f.owner.prepare(input);
    await f.owner.render(frame!.input);
    frame?.release();
    expect(f.renderFrame).toHaveBeenCalledOnce();
    expect(offered).toHaveBeenCalledWith(expect.objectContaining({ firstUse: 1 }));
    await vi.waitFor(() =>
      expect(compile).toHaveBeenCalledWith('raster-effects', expect.any(AbortSignal))
    );
    expect(release).not.toHaveBeenCalled();
  } finally {
    controller.abort();
    pending.resolve();
  }
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});
