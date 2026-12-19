// @vitest-environment jsdom
import { DEFAULT_CAMERA_DEPTH } from '../../../features/video/project/motion/spatial';
import { createDefaultCameraState } from '../../../features/video/composition/motion/defaults';
import { createHash } from 'node:crypto';
import { animationRuntimeDuration } from '../../../contracts/effect-runtime/animation';
import { createEffectRuntimeFailure } from '../../../contracts/effect-runtime/identity';
import type {
  EffectRuntimeSceneResult,
  EffectRuntimeRenderCommand,
} from '../../../contracts/effect-runtime/types';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { windowHeaderImageKey } from '../../../features/video/composition/draw/window-header';
import * as timeline from '../../../features/video/composition/timeline/render';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseEffectRuntimeSnapshotDocument } from '../../../features/video/composition/effect-runtime/runtime/snapshot-document';
import { createEffectHostClip } from '../../../features/video/project/factories/overlay-clip';
import { scaleEffectRuntimeFramePlan } from '../../../features/video/composition/effect-runtime/render/wave';
import {
  createProject,
  createVideoClip,
} from '../../../features/video/project/timeline/project-meta.test.helpers';
import { resolveVideoCompositionRenderPasses } from '../../../features/video/composition/timeline/render';
import {
  nativeCameraUsesDepth,
  captureNativePreviewSources,
  prepareNativePreviewSceneFrame,
  type NativeAnnotationPreparation,
} from './frame-plan';
import type { PreviewSceneRenderInput, NativeGpuPreviewRenderer } from './types';
import { renderNativeCompositionScene as renderPreviewScene } from './render-scene';
import { createNativeCompositionPreparation } from './materializer-join-plan';
import {
  createReviewFramePreparationScheduler,
  type ReviewFramePreparation,
} from '../preview-frame-preparation';
import { resolvePreviewEffectRuntimeRasterScale } from './canvas';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function fixture() {
  const clip = createVideoClip({ id: 'source', startTime: 0, duration: 5, sourceDuration: 5 });
  const project = createProject([clip]);
  const video = document.createElement('video');
  Object.defineProperties(video, {
    readyState: { configurable: true, value: 4 },
    videoWidth: { value: 1904 },
    videoHeight: { value: 984 },
  });
  video.currentTime = 1.033;
  const frames: CapturedFrame[] = [];
  class CapturedFrame {
    timestamp: number;
    duration = 33333;
    displayWidth = 1904;
    displayHeight = 984;
    close = vi.fn();
    constructor(source: HTMLVideoElement | CapturedFrame) {
      this.timestamp =
        source instanceof HTMLVideoElement
          ? Math.round(source.currentTime * 1e6)
          : source.timestamp;
      frames.push(this);
    }
    clone() {
      return new CapturedFrame(this);
    }
  }
  vi.stubGlobal('VideoFrame', CapturedFrame);
  const input: PreviewSceneRenderInput = {
    project,
    canvas: document.createElement('canvas'),
    currentTime: 1,
    imageBank: {},
    stage: null,
    videoRefs: { current: { source: video } },
    previewRenderer: 'gpu',
  };
  return { input, video, frames };
}

it('holds the captured source PTS while asynchronous dependencies and the media clock advance', async () => {
  const f = fixture();
  const images = Promise.withResolvers<void>();
  const prepareImages = vi.fn((_frames: unknown, _signal?: AbortSignal) => images.promise);
  const controller = new AbortController();
  const pending = prepareNativePreviewSceneFrame({
    ...f.input,
    prepareImages,
    signal: controller.signal,
  });
  expect(prepareImages.mock.calls[0]?.[1]).toBe(controller.signal);
  expect(f.frames).toHaveLength(1);
  f.video.currentTime = 2;
  images.resolve();
  const prepared = await pending;
  if (!prepared) throw new Error('Expected prepared scene.');
  const data = prepared.input.preparedFrame;
  expect(data?.compositionTime).toBe(1);
  expect(data?.sourcePresentation.get('source')).toEqual({
    timestampUs: 1033000,
    durationUs: 33333,
  });
  const clone = prepared.input.decodedVideoFrames?.get('source')?.toVideoFrame?.();
  expect(clone?.timestamp).toBe(1033000);
  expect(f.frames).toHaveLength(2);
  expect(f.frames[0]!.close).not.toHaveBeenCalled();
  prepared.release();
  prepared.release();
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
  expect(f.frames[1]!.close).not.toHaveBeenCalled();
  clone?.close();
  expect(f.frames[1]!.close).toHaveBeenCalledOnce();
  expect(prepareImages).toHaveBeenCalledOnce();
});

it('releases captured inputs when cancelled during asynchronous preparation', async () => {
  const f = fixture();
  const images = Promise.withResolvers<void>();
  const controller = new AbortController();
  const pending = prepareNativePreviewSceneFrame({
    ...f.input,
    signal: controller.signal,
    prepareImages: () => images.promise,
  });
  expect(f.frames).toHaveLength(1);
  controller.abort();
  images.resolve();
  await expect(pending).rejects.toThrow();
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
});

it('releases captured inputs after failed dependency preparation', async () => {
  const f = fixture();
  const failure = new Error('image preparation failed');
  await expect(
    prepareNativePreviewSceneFrame({
      ...f.input,
      prepareImages: async () => {
        throw failure;
      },
    })
  ).rejects.toThrow(failure);
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
});

it('does not capture an unready or legacy source', () => {
  const f = fixture();
  expect(prepareNativePreviewSceneFrame({ ...f.input, previewRenderer: 'legacy' })).toBeUndefined();
  Object.defineProperty(f.video, 'readyState', { value: 1 });
  expect(prepareNativePreviewSceneFrame(f.input)).toBeUndefined();
  expect(f.frames).toHaveLength(0);
});

it('rolls back partial captures when a later source is unavailable', () => {
  const f = fixture();
  const second = createVideoClip({ id: 'unready', startTime: 0, duration: 5, sourceDuration: 5 });
  const project = { ...f.input.project, clips: [...f.input.project.clips, second] };
  const video = document.createElement('video');
  const input = {
    ...f.input,
    project,
    videoRefs: { current: { source: f.video, unready: video } },
  };
  const result = captureNativePreviewSources(
    input,
    resolveVideoCompositionRenderPasses(project, 1)
  );
  expect(result).toBeNull();
  expect(f.frames).toHaveLength(1);
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
});

function futureFixture() {
  const f = fixture();
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/title.sniptale-animation.json',
    'utf8'
  );
  const document = parseEffectRuntimeSnapshotDocument({ source });
  const id = createHash('sha256').update(source).digest('hex');
  f.input.project.effectSnapshots = [
    {
      id: `effect:${id}`,
      source,
      sha256: id,
      documentId: document.id,
      assets: [],
      kind: 'standalone',
      schemaVersion: 'sniptale.animation.v1',
      retainedByteLength: new TextEncoder().encode(source).byteLength,
    },
  ];
  f.input.project.effectInstances = [
    {
      id: 'future',
      snapshotId: `effect:${id}`,
      controls: {},
      duration: animationRuntimeDuration(document),
      enabled: true,
      kind: 'standalone',
      playbackRate: 1,
      startTime: 2,
      target: { kind: 'scene' },
    },
  ];
  const host = createEffectHostClip({
    effectInstanceId: 'future',
    name: 'Future',
    startTime: 2,
    duration: animationRuntimeDuration(document),
    trackId: f.input.project.tracks[0]!.id,
    projectWidth: f.input.project.width,
    projectHeight: f.input.project.height,
  });
  f.input.project.clips.push(host);
  f.input.currentTime = 1.1;
  f.input.previewRasterSize = { width: 640, height: 360 };
  Object.defineProperties(f.input.canvas, {
    clientWidth: { value: 640 },
    clientHeight: { value: 360 },
  });
  return { ...f, host };
}

function declaredAnnotations(input: PreviewSceneRenderInput): NativeAnnotationPreparation | null {
  const owner = createNativeCompositionPreparation();
  const abort = new AbortController();
  const offers: ReviewFramePreparation[] = [];
  try {
    owner.observe(
      {
        ...input,
        isPlaybackFrame: true,
        gpuPreview: {
          render: vi.fn(),
          dispose: vi.fn(),
          prepareAnnotation: vi.fn(),
          acquireCompositionBackend: vi.fn(),
        },
        effectPreparation: {
          project: input.project,
          time: input.currentTime,
          context: {
            project: input.project,
            signal: abort.signal,
            queue: { offer: (demand) => offers.push(demand) },
          },
        },
      },
      []
    );
    return (
      (offers.find(({ key }) => 'startupBatch' in key)?.key as
        | NativeAnnotationPreparation
        | undefined) ?? null
    );
  } finally {
    abort.abort();
    owner.clear();
  }
}

it('selects the actual scaled future standalone plan without capturing or seeking media', () => {
  const f = futureFixture(),
    before = f.video.currentTime;
  const candidate = declaredAnnotations(f.input);
  expect(candidate).not.toBeNull();
  if (!candidate) throw new Error('Expected future effect');
  expect(candidate.onset).toBe(2);
  expect(candidate.time).toBeGreaterThan(2);
  expect(candidate.time).toBeLessThanOrEqual(2 + 2 / f.input.project.fps);
  const expected = resolveVideoCompositionRenderPasses(
    f.input.project,
    candidate.time
  ).overlayFrame.effectRuntimePlans!.find((plan) => plan.effectInstanceId === 'future')!;
  const scale = Math.min(640 / f.input.project.width, 360 / f.input.project.height);
  expect(candidate.plan).toEqual(scaleEffectRuntimeFramePlan(expected, scale));
  expect(candidate.layer.clipId).toBe(f.host.id);
  expect(candidate.plan.target).toMatchObject({ kind: 'scene', clipId: f.host.id });
  expect(candidate.fullFrame).toBe(false);
  expect(candidate.logical).toEqual({
    width: f.input.project.width,
    height: f.input.project.height,
  });
  expect(candidate.output).toEqual({ width: 640, height: 360 });
  expect(f.frames).toEqual([]);
  expect(f.video.currentTime).toBe(before);
});

it.each(['hidden', 'disabled', 'unreferenced', 'outside'] as const)(
  'does not select an ineligible future standalone effect (%s)',
  (reason) => {
    const f = futureFixture();
    if (reason === 'hidden') f.input.project.tracks[0]!.visible = false;
    if (reason === 'disabled') f.input.project.effectInstances![0]!.enabled = false;
    if (reason === 'unreferenced')
      f.input.project.clips = f.input.project.clips.filter((clip) => clip.id !== f.host.id);
    if (reason === 'outside') f.input.currentTime = 0.5;
    expect(declaredAnnotations(f.input)).toBeNull();
    expect(f.frames).toEqual([]);
  }
);

it('releases captured sources without reserving a frame while its header is pending', async () => {
  const f = fixture();
  const clip = f.input.project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  clip.windowHeader = DEFAULT_WINDOW_HEADER;
  const notify = vi.fn();
  await expect(
    prepareNativePreviewSceneFrame({ ...f.input, onImageResourcesPrepared: notify })
  ).resolves.toBeUndefined();
  expect(notify).toHaveBeenCalledOnce();
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
});

it('captures the prepared image snapshot from its one resolved pass set after image readiness', async () => {
  const f = fixture();
  const clip = f.input.project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  clip.windowHeader = DEFAULT_WINDOW_HEADER;
  const key = windowHeaderImageKey(clip.id, DEFAULT_WINDOW_HEADER);
  const image = document.createElement('img');
  Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 100 } });
  const bank = { [key]: image, unused: image };
  const gate = Promise.withResolvers<void>();
  const notify = vi.fn();
  const resolve = vi.spyOn(timeline, 'resolveVideoCompositionRenderPasses');
  const pending = prepareNativePreviewSceneFrame({
    ...f.input,
    imageBank: bank,
    prepareImages: () => gate.promise,
    onImageResourcesPrepared: notify,
  });
  expect(notify).not.toHaveBeenCalled();
  gate.resolve();
  const prepared = await pending;
  if (!prepared) throw new Error('Expected prepared frame');
  expect(resolve).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledOnce();
  expect(prepared.input.preparedFrame?.imageResources).toBe(notify.mock.calls[0]![0]);
  expect(prepared.input.imageBank[key]).toBe(image);
  expect(prepared.input.imageBank['unused']).toBeUndefined();
  expect(bank.unused).toBe(image);
  prepared.release();
  resolve.mockRestore();
});

it('reports the prepared resource snapshot before its SDK request completes and releases failure inputs', async () => {
  const f = futureFixture();
  f.input.currentTime = 2.1;
  const response = Promise.withResolvers<EffectRuntimeSceneResult>();
  const executor = {
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn((_request: EffectRuntimeRenderCommand) => response.promise),
  };
  const notify = vi.fn();
  const pending = prepareNativePreviewSceneFrame({
    ...f.input,
    effectRuntimeExecutor: executor,
    onImageResourcesPrepared: notify,
  });
  const rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(executor.prepareGpuFrame).toHaveBeenCalledOnce());
  expect(notify).toHaveBeenCalledOnce();
  const command = executor.prepareGpuFrame.mock.calls[0]?.[0];
  if (!command) throw new Error('Expected SDK request');
  response.resolve(createEffectRuntimeFailure(command, 'inputRejected'));
  await rejected;
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
});

it('describes at most four simultaneous startup annotations with one future composition sample', () => {
  const f = futureFixture(),
    project = f.input.project;
  const template = project.effectInstances![0]!,
    track = project.tracks[0]!;
  for (let index = 1; index <= 7; index++) {
    const id = 'cohort-' + index,
      trackId = 'cohort-track-' + index;
    const startTime = index === 5 ? 1 : index === 6 ? 3 : 2;
    project.tracks.push({ ...track, id: trackId, order: index, isRoot: false });
    project.clips.push({ ...f.host, id: id + '-host', trackId, effectInstanceId: id, startTime });
    project.effectInstances!.push({ ...template, id, startTime, enabled: index !== 7 });
  }
  const before = f.video.currentTime;
  const candidate = declaredAnnotations(f.input);
  expect(candidate?.startupBatch).toHaveLength(4);
  const ids = candidate!.startupBatch.map((entry) => entry.plan.effectInstanceId);
  expect(ids[0]).toBe('future');
  expect(ids).not.toContain('cohort-5');
  expect(ids).not.toContain('cohort-6');
  expect(ids).not.toContain('cohort-7');
  expect(new Set(ids).size).toBe(4);
  expect(f.frames).toEqual([]);
  expect(f.video.currentTime).toBe(before);
});

it('keeps replaceable source lookahead free of deferred effect rendering', async () => {
  const f = futureFixture();
  f.input.currentTime = 2.1;
  f.video.currentTime = 2.1;
  const prepareGpuFrame = vi.fn(async (command: EffectRuntimeRenderCommand) =>
    createEffectRuntimeFailure(command, 'inputRejected')
  );
  const prepared = await prepareNativePreviewSceneFrame(
    {
      ...f.input,
      effectRuntimeExecutor: { prepareGpuFrame, renderFrame: vi.fn(), dispose: vi.fn() },
    },
    { deferEffectRendering: true }
  );
  if (!prepared) throw new Error('Expected source lookahead packet');
  expect(prepareGpuFrame).not.toHaveBeenCalled();
  expect(prepared.input.preparedFrame?.effects).toBeUndefined();
  expect(prepared.input.preparedFrame?.passes.overlayFrame.effectRuntimePlans).toHaveLength(1);
  expect(prepared.input.preparedFrame?.compositionTime).toBe(2.1);
  expect(prepared.input.preparedFrame?.sourcePresentation.get('source')?.timestampUs).toBe(2100000);
  const scale = prepared.input.preparedFrame?.rasterScale;
  expect(scale).toBeGreaterThan(0);
  f.video.currentTime = 4;
  const copy = prepared.input.decodedVideoFrames?.get('source')?.toVideoFrame?.();
  expect(copy?.timestamp).toBe(2100000);
  prepared.release();
  prepared.release();
  expect(f.frames[0]!.close).toHaveBeenCalledOnce();
  expect(prepareGpuFrame).not.toHaveBeenCalled();
  copy?.close();
});

it.each(['complete', 'abort', 'eager-resize'] as const)(
  'renders deferred annotations at the captured scale and releases after GPU %s',
  async (outcome) => {
    const f = futureFixture();
    f.input.currentTime = 2.1;
    f.video.currentTime = 2.1;
    class Bitmap implements ImageBitmap {
      readonly width = 32;
      readonly height = 16;
      close = vi.fn();
    }
    vi.stubGlobal('ImageBitmap', Bitmap);
    const bitmaps: Bitmap[] = [];
    const prepareGpuFrame = vi.fn(async (request: EffectRuntimeRenderCommand) => {
      const bitmap = new Bitmap();
      bitmaps.push(bitmap);
      return {
        kind: 'frame' as const,
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
        effectInstanceId: request.effectInstanceId,
        requestId: request.requestId,
        sequenceId: request.sequenceId,
        snapshotId: request.snapshotId,
        acknowledged: {
          documentId: request.documentRef.id,
          assetSelectionId: request.assetSelectionRef.id,
        },
      };
    });
    const controller = new AbortController();
    const prepared = await prepareNativePreviewSceneFrame(
      {
        ...f.input,
        signal: controller.signal,
        effectRuntimeExecutor: { prepareGpuFrame, renderFrame: vi.fn(), dispose: vi.fn() },
      },
      { deferEffectRendering: outcome !== 'eager-resize' }
    );
    if (!prepared) throw new Error('Expected source packet');
    expect(prepareGpuFrame).toHaveBeenCalledTimes(outcome === 'eager-resize' ? 1 : 0);
    const submitted = Promise.withResolvers<void>();
    const completed = Promise.withResolvers<void>();
    const render = vi.fn<NativeGpuPreviewRenderer['render']>(
      async (_input, passes, _finish, _invalidated, resolveEffects) => {
        expect(passes).toBe(prepared.input.preparedFrame?.passes);
        if (typeof resolveEffects !== 'function') throw new Error('Expected effect resolver');
        const effects = await resolveEffects(async () => {
          throw new Error('Dependent input');
        });
        expect(effects?.overlayFrames.size).toBe(1);
        expect(prepareGpuFrame).toHaveBeenCalledTimes(outcome === 'eager-resize' ? 2 : 1);
        expect(bitmaps.at(-1)!.close).not.toHaveBeenCalled();
        submitted.resolve();
        await completed.promise;
        expect(bitmaps.at(-1)!.close).not.toHaveBeenCalled();
        return true;
      }
    );
    const expectedPlan = prepared.input.preparedFrame?.passes.overlayFrame.effectRuntimePlans[0];
    if (!expectedPlan) throw new Error('Expected annotation plan');
    const rasterInput = { ...prepared.input, previewRasterSize: { width: 1280, height: 720 } };
    const expected = scaleEffectRuntimeFramePlan(
      expectedPlan,
      outcome === 'eager-resize'
        ? resolvePreviewEffectRuntimeRasterScale(rasterInput)
        : prepared.input.preparedFrame?.rasterScale
    );
    const result = renderPreviewScene({
      ...prepared.input,
      gpuPreview: { render, dispose: vi.fn() },
      ...(outcome !== 'complete' ? { previewRasterSize: { width: 1280, height: 720 } } : {}),
    });
    void result.catch(() => undefined);
    await vi.waitFor(() =>
      expect(prepareGpuFrame).toHaveBeenCalledTimes(outcome === 'eager-resize' ? 2 : 1)
    );
    await submitted.promise;
    expect(prepareGpuFrame.mock.calls.at(-1)?.[0]).toMatchObject({
      renderWidth: expected.renderDimensions.width,
      renderHeight: expected.renderDimensions.height,
    });
    if (outcome === 'abort') controller.abort();
    expect(bitmaps.at(-1)!.close).not.toHaveBeenCalled();
    completed.resolve();
    const presentation = await result;
    if (outcome === 'abort') expect(presentation).toBe(false);
    else expect(presentation).toMatchObject({ time: 2.1, renderer: { backend: 'gpu' } });
    expect(bitmaps.at(-1)!.close).toHaveBeenCalledOnce();
    expect(f.frames[0]!.close).not.toHaveBeenCalled();
    prepared.release();
    prepared.release();
    expect(f.frames[0]!.close).toHaveBeenCalledOnce();
    for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
  }
);

it('declares an annotation from the same future output graph with its first presentation deadline', async () => {
  const f = futureFixture();
  const controller = new AbortController();
  const queue = createReviewFramePreparationScheduler(undefined, undefined, () => true);
  const pending = Promise.withResolvers<void>();
  const compile = vi.fn<NonNullable<NativeGpuPreviewRenderer['prepareAnnotation']>>(
    () => pending.promise
  );
  const release = vi.fn();
  const renderer = { allocatedBytes: 0, render: vi.fn(), dispose: vi.fn() };
  const input: PreviewSceneRenderInput = {
    ...f.input,
    isPlaybackFrame: true,
    gpuPreview: {
      render: vi.fn(),
      dispose: vi.fn(),
      prepareAnnotation: compile,
      acquireCompositionBackend: vi.fn(async () => ({ renderer, release })),
    },
    effectPreparation: {
      project: f.input.project,
      time: f.input.currentTime,
      context: { project: f.input.project, queue, signal: controller.signal },
    },
  };
  const owner = createNativeCompositionPreparation();
  queue.observe(input.currentTime);
  try {
    owner.observe(input, []);
    await vi.waitFor(() => expect(compile).toHaveBeenCalledOnce());
    const [_, gpu, candidate, signal] = compile.mock.calls[0]!;
    expect(gpu).toBe(renderer);
    expect(candidate.onset).toBe(2);
    expect(candidate.time).toBeGreaterThan(2);
    const expected = resolveVideoCompositionRenderPasses(
      input.project,
      candidate.time
    ).overlayFrame.effectRuntimePlans.find((plan) => plan.effectInstanceId === 'future')!;
    expect(candidate.plan).toEqual(
      scaleEffectRuntimeFramePlan(expected, resolvePreviewEffectRuntimeRasterScale(input))
    );
    expect(signal.aborted).toBe(false);
    queue.observe(2);
    expect(signal.aborted).toBe(true);
    expect(release).not.toHaveBeenCalled();
  } finally {
    controller.abort();
    owner.clear();
    pending.resolve();
  }
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
});

it('prepares future effect transport and plans independently of GPU pixel admission', async () => {
  const f = futureFixture();
  const lifetime = new AbortController();
  const dispatches: Array<() => void> = [];
  const queue = createReviewFramePreparationScheduler(
    (dispatch) => dispatches.push(dispatch),
    undefined,
    () => false
  );
  const preload = vi.fn();
  const executor = vi.fn(() => ({ dispose: vi.fn(), renderFrame: vi.fn(), preload }));
  const compile = vi.fn(async () => undefined);
  const renderer = { allocatedBytes: 0, render: vi.fn(), dispose: vi.fn() };
  const acquire = vi.fn(async () => ({ renderer, release: vi.fn() }));
  const owner = createNativeCompositionPreparation();
  queue.observe(f.input.currentTime);
  try {
    owner.observe(
      {
        ...f.input,
        isPlaybackFrame: true,
        effectRuntimeExecutor: executor,
        gpuPreview: {
          render: vi.fn(),
          dispose: vi.fn(),
          prepareAnnotation: compile,
          acquireCompositionBackend: acquire,
        },
        effectPreparation: {
          project: f.input.project,
          time: f.input.currentTime,
          context: { project: f.input.project, queue, signal: lifetime.signal },
        },
      },
      []
    );
    dispatches.shift()?.();
    expect(executor).toHaveBeenCalledOnce();
    expect(preload).toHaveBeenCalledOnce();
    expect(acquire).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(compile).toHaveBeenCalledOnce());
  } finally {
    lifetime.abort();
    owner.clear();
  }
});

it('retains a later effect-plan dependency until the same preparation owner is available', async () => {
  const f = futureFixture();
  const instance = f.input.project.effectInstances![0]!;
  f.input.project.effectInstances!.push({ ...instance, id: 'later', startTime: 2.1 });
  f.input.project.clips.push({
    ...f.host,
    id: 'later-host',
    effectInstanceId: 'later',
    startTime: 2.1,
  });
  const lifetime = new AbortController();
  const queue = createReviewFramePreparationScheduler(undefined, undefined, () => false);
  const pending = Promise.withResolvers<void>();
  const compile = vi
    .fn<NonNullable<NativeGpuPreviewRenderer['prepareAnnotation']>>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(undefined);
  const renderer = { allocatedBytes: 0, render: vi.fn(), dispose: vi.fn() };
  const owner = createNativeCompositionPreparation();
  const input: PreviewSceneRenderInput = {
    ...f.input,
    isPlaybackFrame: true,
    gpuPreview: {
      render: vi.fn(),
      dispose: vi.fn(),
      prepareAnnotation: compile,
      acquireCompositionBackend: vi.fn(async () => ({ renderer, release: vi.fn() })),
    },
    effectPreparation: {
      project: f.input.project,
      time: f.input.currentTime,
      context: { project: f.input.project, queue, signal: lifetime.signal },
    },
  };
  queue.observe(input.currentTime);
  try {
    owner.observe(input, []);
    await vi.waitFor(() => expect(compile).toHaveBeenCalledOnce());
    expect(compile.mock.calls[0]![2].plan.effectInstanceId).toBe('future');
    pending.resolve();
    await vi.waitFor(() => expect(compile).toHaveBeenCalledTimes(2));
    expect(compile.mock.calls[1]![2].plan.effectInstanceId).toBe('later');
  } finally {
    lifetime.abort();
    pending.resolve();
    owner.clear();
  }
});

it('prepares depth when only a secondary source camera uses it', () => {
  const first = { ...createDefaultCameraState({ width: 200, height: 100 }), sourceClipId: 'main' };
  const second = {
    ...first,
    sourceClipId: 'secondary',
    spatial: {
      rotation: [0, 0, 0, 1] as const,
      perspective: 0.5,
      windowMotion: 1,
      lockBackground: true,
      reference: { x: 0, y: 0, width: 200, height: 100 },
      focus: [{ settings: { ...DEFAULT_CAMERA_DEPTH, enabled: true, strength: 0.4 }, weight: 1 }],
    },
  };
  expect(nativeCameraUsesDepth({ ...first, sourceCameras: [first, second] })).toBe(true);
  expect(nativeCameraUsesDepth(first)).toBe(false);
});
