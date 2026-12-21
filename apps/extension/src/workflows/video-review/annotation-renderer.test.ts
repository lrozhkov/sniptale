import * as sandboxRuntime from '../video/effect-runtime-sandbox';
import { createReviewFramePreparationScheduler } from '../video/preview-frame-preparation';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  mapAnimationObjectPoint,
  resolveAnimationObjectBitmapBounds,
  resolveAnimationObjectRenderBounds,
} from '@sniptale/runtime-contracts/animation-template';
import {
  animationRuntimeDuration,
  parseRuntimeAnimationFrame,
} from '../../contracts/effect-runtime/animation';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import { createEffectRuntimeFailure } from '../../contracts/effect-runtime/identity';
import type {
  EffectRuntimeFrameResult,
  EffectRuntimeGpuPlanResult,
  EffectRuntimeRenderCommand,
  EffectRuntimeSandboxExecutor,
  EffectRuntimeWarmAdoptionGate,
} from '../../contracts/effect-runtime/types';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { initializeReviewAnnotationEffectAnchors } from '../../features/video/review/annotation-effects/layout';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewAnnotationEffect } from '../../features/video/review/annotation-effects/timing';
import { createEmptyVideoProject } from '../../features/video/project/factories/creation';
import { createEffectHostClip } from '../../features/video/project/factories/overlay-clip';
import { resolveEffectRuntimeFramePlans } from '../../features/video/composition/effect-runtime/frame/plan';
import {
  createReviewAnnotationRenderer,
  drawReviewAnnotationFrame,
  planReviewAnnotationFrame,
  reviewAnnotationPreparationBytes,
} from './annotation-renderer';
import type { ReviewAnnotationScene } from './annotation-scene';
import { PreviewRenderResourceError } from './preview-render-resources';

const density = { content: { width: 0.5, height: 0.5 }, viewport: { width: 0.5, height: 0.5 } };
async function fixture(names = ['title']) {
  const plane = { width: 1920, height: 1080 };
  const snapshots: ReviewAnnotationEffectSnapshot[] = [];
  const documents = new Map<
    string,
    NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>
  >();
  const instances: ReviewAnnotationScene['lane']['instances'] = [];
  for (const name of names) {
    const source = readFileSync(
      name === 'callout'
        ? 'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json'
        : `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
      'utf8'
    );
    const document = readReviewAnnotationEffectDocument(source)!;
    const hash = createHash('sha256').update(source).digest('hex');
    const snapshot: ReviewAnnotationEffectSnapshot = {
      id: `effect:${hash}`,
      sha256: hash,
      source,
      documentId: document.id,
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      retainedByteLength: new TextEncoder().encode(source).byteLength,
      assets: [],
    };
    snapshots.push(snapshot);
    documents.set(snapshot.id, document);
    const layout = document.objectLayout;
    const transform = {
      x: 0.2,
      y: 0.3,
      width: document.animation.w / plane.width,
      height: document.animation.h / plane.height,
      rotation: 0.2,
    };
    const controls = Object.fromEntries(
      document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'en')])
    );
    const anchors = initializeReviewAnnotationEffectAnchors(document, transform, controls, plane);
    for (const handle of layout?.handles ?? []) {
      delete controls[handle.xControl];
      delete controls[handle.yControl];
    }
    instances.push({
      id: `instance-${name}`,
      snapshotId: snapshot.id,
      start: 2,
      end: 10,
      enabled: true,
      attachment: instances.length % 2 === 0 ? 'content' : 'viewport',
      order: instances.length,
      transform,
      controls,
      ...(anchors ? { anchors } : {}),
    });
  }
  const scene: ReviewAnnotationScene = {
    lane: { enabled: true, instances },
    snapshots,
    segments: buildReviewTimeMap(12, []),
    planes: { content: plane, viewport: plane },
  };
  let managed = 0;
  const resources = {
    canvas: vi.fn(),
    bytes: vi.fn((_role: string, count: number) => {
      managed += count;
      let released = false;
      return {
        release: vi.fn(() => {
          if (!released) {
            released = true;
            managed -= count;
          }
        }),
      };
    }),
  };
  const bitmaps: { width: number; height: number; close: ReturnType<typeof vi.fn<() => void>> }[] =
    [];
  const success = (
    request: EffectRuntimeRenderCommand
  ): Extract<EffectRuntimeFrameResult, { kind: 'frame' }> => {
    const bitmap = {
      width: request.renderWidth,
      height: request.renderHeight,
      close: vi.fn<() => void>(),
    };
    bitmaps.push(bitmap);
    return {
      kind: 'frame',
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
  };
  const executor = {
    renderFrame: vi.fn<EffectRuntimeSandboxExecutor['renderFrame']>(async (request) =>
      success(request)
    ),
    dispose: vi.fn(),
  } satisfies EffectRuntimeSandboxExecutor;
  const deps = {
    resources,
    readAsset: vi.fn(async () => null),
    signal: new AbortController().signal,
    createExecutor: vi.fn(() => executor),
  };
  return { scene, deps, executor, success, bitmaps, documents, managed: () => managed };
}

it('renders six real definitions in order through the standalone driver and closes outputs', async () => {
  const f = await fixture(['lower-third', 'title', 'chapters', 'callout', 'frame', 'corners']);
  f.scene.lane.instances.reverse();
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const held = f.managed();
  expect(held).toBe(reviewAnnotationPreparationBytes(f.scene));
  const batch = await renderer.render(6, density, 30, f.deps.signal);
  expect(f.executor.renderFrame.mock.calls.map(([request]) => request.effectInstanceId)).toEqual([
    'instance-lower-third',
    'instance-title',
    'instance-chapters',
    'instance-callout',
    'instance-frame',
    'instance-corners',
  ]);
  expect(batch.entries.map(({ instance }) => instance.attachment)).toEqual([
    'content',
    'viewport',
    'content',
    'viewport',
    'content',
    'viewport',
  ]);
  for (const [request] of f.executor.renderFrame.mock.calls) {
    const snapshot = f.scene.snapshots.find((item) => item.id === request.snapshotId)!;
    const document = f.documents.get(snapshot.id)!;
    const duration = animationRuntimeDuration(document);
    const expectedTime = Math.min(duration, 4);
    expect(request).toMatchObject({
      duration,
      progress: expectedTime / duration,
      time: expectedTime,
      frameIndex: expectedTime * 30,
      inputFrames: {},
    });
    expect((await request.materializeImmutablePayloads()).documentSource).toContain(
      'sniptale-animation'
    );
  }
  expect(renderer.counters().liveRasterResources).toBe(6);
  await expect(renderer.render(6, density, 30, f.deps.signal)).rejects.toThrow('already admitted');
  batch.release();
  batch.release();
  expect(renderer.counters()).toEqual({ liveDecodedRasterBytes: 0, liveRasterResources: 0 });
  expect(f.managed()).toBe(held);
  for (const bitmap of f.bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
  renderer.dispose();
  renderer.dispose();
  expect(f.managed()).toBe(0);
  expect(f.executor.dispose).toHaveBeenCalledOnce();
});

it('keeps the full main animation clock after cuts/speed and does not restart at a fragment boundary', async () => {
  const f = await fixture();
  f.scene.segments = buildReviewTimeMap(12, [
    { id: 'cut', kind: 'cut', start: 5, end: 7, requestedStart: 5, requestedEnd: 7 },
    {
      id: 'speed',
      kind: 'speed',
      start: 7,
      end: 10,
      requestedStart: 7,
      requestedEnd: 10,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const frame = await renderer.render(5.5, density, 30, f.deps.signal);
  const duration = animationRuntimeDuration(
    readReviewAnnotationEffectDocument(f.scene.snapshots[0]!.source)!
  );
  expect(f.executor.renderFrame.mock.calls[0]![0].time).toBeCloseTo(3.5);
  expect(f.executor.renderFrame.mock.calls[0]![0].progress).toBeCloseTo(3.5 / duration);
  frame.release();
  renderer.dispose();
});

it('grows external callout bounds and separates source coordinates from physical body dimensions', async () => {
  const f = await fixture(['callout', 'frame']);
  const callout = f.scene.lane.instances[0]!;
  const document = readReviewAnnotationEffectDocument(f.scene.snapshots[0]!.source)!;
  const handle = document.objectLayout!.handles![0]!;
  callout.anchors = { [handle.id]: { x: -0.1, y: 0.05 } };
  const frame = f.scene.lane.instances[1]!;
  frame.transform = { ...frame.transform, width: 0.6, height: 0.3 };
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const plans = renderer.describe(6, density, 30);
  expect(plans[0]!.bitmapBounds.x).toBeLessThan(0);
  expect(plans[0]!.bitmapBounds.width).toBeGreaterThan(1);
  expect(plans[1]!.plan.dimensions).toEqual({ width: 640, height: 360 });
  expect(plans[1]!.plan.renderDimensions).toEqual({ width: 576, height: 162 });
  renderer.dispose();
});

it('scale-body aspect and fixed handles agree with shared animation source bounds', async () => {
  const f = await fixture(['callout']);
  const instance = f.scene.lane.instances[0]!;
  instance.transform = { x: 0.1, y: 0.2, width: 0.5, height: 0.1, rotation: 0 };
  const document = readReviewAnnotationEffectDocument(f.scene.snapshots[0]!.source)!;
  const layout = document.objectLayout!;
  const plane = f.scene.planes.content;
  const planned = planReviewAnnotationFrame({
    snapshot: f.scene.snapshots[0]!,
    document,
    instance,
    plane,
    density: density.content,
    segments: f.scene.segments,
    time: 6,
    fps: 30,
  })!;
  const bounds = resolveAnimationObjectRenderBounds(document, planned.plan.controls);
  expect(planned.plan.dimensions).toEqual({ width: bounds.width, height: bounds.height });
  const { box, bitmapBounds, plan } = planned;
  for (const point of [
    { x: 0, y: 0 },
    { x: document.animation.w, y: document.animation.h },
    ...layout.handles!.map((handle) => ({
      x: Number(plan.controls[handle.xControl]),
      y: Number(plan.controls[handle.yControl]),
    })),
  ]) {
    const mapped = mapAnimationObjectPoint(document, box, point);
    const painted = {
      x:
        box.x +
        bitmapBounds.x * box.width +
        ((point.x - bounds.x) / plan.dimensions.width) * bitmapBounds.width * box.width,
      y:
        box.y +
        bitmapBounds.y * box.height +
        ((point.y - bounds.y) / plan.dimensions.height) * bitmapBounds.height * box.height,
    };
    expect(painted.x).toBeCloseTo(mapped.x);
    expect(painted.y).toBeCloseTo(mapped.y);
  }
});

it.each(['enabled', 'disabled'] as const)(
  'captures only admitted sources for an %s lane and drops capture on disposal',
  async (state) => {
    const f = await fixture(['title', 'chapters']);
    const ignored = f.scene.snapshots[1]!;
    f.scene.lane.instances[1]!.enabled = false;
    if (state === 'disabled') f.scene.lane.enabled = false;
    const clone = vi.spyOn(globalThis, 'structuredClone');
    try {
      const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
      const firstCapture = clone.mock.calls[0]![0] as ReviewAnnotationScene;
      expect(firstCapture.snapshots).toEqual(state === 'enabled' ? [f.scene.snapshots[0]] : []);
      expect(firstCapture.snapshots).not.toContain(ignored);
      expect(f.managed()).toBe(state === 'enabled' ? f.scene.snapshots[0]!.retainedByteLength : 0);
      renderer.dispose();
      expect(f.managed()).toBe(0);
      expect(() => renderer.describe(6, density, 30)).toThrow('disposed');
    } finally {
      clone.mockRestore();
    }
  }
);

it.each(['lane', 'instance', 'outside'] as const)(
  'does not acquire a sandbox or paint outputs for %s suppression',
  async (kind) => {
    const f = await fixture();
    if (kind === 'lane') f.scene.lane.enabled = false;
    if (kind === 'instance') f.scene.lane.instances[0]!.enabled = false;
    const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
    const batch = await renderer.render(kind === 'outside' ? 10 : 6, density, 30, f.deps.signal);
    expect(batch.entries).toEqual([]);
    expect(f.deps.createExecutor).not.toHaveBeenCalled();
    expect(f.executor.renderFrame).not.toHaveBeenCalled();
    batch.release();
    renderer.dispose();
    expect(f.managed()).toBe(0);
  }
);

it('runtime failure closes earlier successes and releases all frame reservations without fallback', async () => {
  const f = await fixture(['title', 'chapters']);
  f.executor.renderFrame.mockImplementationOnce(async (request) => f.success(request));
  f.executor.renderFrame.mockImplementationOnce(async (request) => ({
    kind: 'error',
    code: 'timeout',
    requestId: request.requestId,
    effectInstanceId: request.effectInstanceId,
    snapshotId: request.snapshotId,
    sequenceId: request.sequenceId,
  }));
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const held = f.managed();
  await expect(renderer.render(6, density, 30, f.deps.signal)).rejects.toMatchObject({
    name: 'EffectRuntimeFrameError',
    code: 'timeout',
  });
  expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(renderer.counters().liveRasterResources).toBe(0);
  expect(f.managed()).toBe(held);
  const retry = await renderer.render(6, density, 30, f.deps.signal);
  retry.release();
  renderer.dispose();
  expect(f.managed()).toBe(0);
});

it.each(['abort', 'dispose'] as const)(
  'late bitmap after %s cannot survive or publish',
  async (kind) => {
    const f = await fixture();
    let finish!: (result: EffectRuntimeFrameResult) => void;
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    f.executor.renderFrame.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          finish = resolve;
          f.success(request);
          started();
        })
    );
    const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
    const controller = new AbortController();
    const rendering = renderer.render(6, density, 30, controller.signal);
    const rejected = expect(rendering).rejects.toThrow();
    await waiting;
    if (kind === 'abort') controller.abort();
    else renderer.dispose();
    const request = f.executor.renderFrame.mock.calls[0]![0];
    finish({
      kind: 'frame',
      bitmap: f.bitmaps[0]!,
      width: request.renderWidth,
      height: request.renderHeight,
      effectInstanceId: request.effectInstanceId,
      requestId: request.requestId,
      sequenceId: request.sequenceId,
      snapshotId: request.snapshotId,
      acknowledged: {
        documentId: request.documentRef.id,
        assetSelectionId: request.assetSelectionRef.id,
      },
    });
    await rejected;
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
    expect(renderer.counters().liveRasterResources).toBe(0);
    expect(f.executor.dispose).toHaveBeenCalledTimes(kind === 'abort' ? 0 : 1);
    if (kind === 'abort') {
      (await renderer.render(6, density, 30, f.deps.signal)).release();
      expect(f.deps.createExecutor).toHaveBeenCalledOnce();
    }
    renderer.dispose();
    expect(f.managed()).toBe(0);
  }
);

it('changed source fails verification before executor creation and releases preparation bytes', async () => {
  const f = await fixture();
  f.scene.snapshots[0]!.source += ' ';
  f.scene.snapshots[0]!.retainedByteLength++;
  await expect(createReviewAnnotationRenderer(f.scene, f.deps)).rejects.toMatchObject({
    code: 'source-integrity',
  });
  expect(f.deps.createExecutor).not.toHaveBeenCalled();
  expect(f.managed()).toBe(0);
});

it('pixel paint uses the same body centre/rotation and external bounds, without adding a body clip', async () => {
  const f = await fixture();
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const frame = await renderer.render(6, density, 30, f.deps.signal);
  const entry = frame.entries[0]!;
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage: vi.fn(),
  };
  const target = { x: 10, y: 20, width: 960, height: 540 };
  drawReviewAnnotationFrame(context, entry, target);
  const { transform } = entry.instance;
  expect(context.translate).toHaveBeenCalledWith(
    10 + (transform.x + transform.width / 2) * 960,
    20 + (transform.y + transform.height / 2) * 540
  );
  expect(context.rotate).toHaveBeenCalledWith(transform.rotation);
  expect(context.drawImage).toHaveBeenCalledWith(
    entry.bitmap,
    -0.5 * transform.width * 960,
    -0.5 * transform.height * 540,
    transform.width * 960,
    transform.height * 540
  );
  expect(context.restore).toHaveBeenCalledOnce();
  frame.release();
  renderer.dispose();
});

it('keeps Gallery annotation phase and anchors in ordinary Native cut and rate intervals', async () => {
  const f = await fixture(['title', 'callout', 'corners', 'frame']);
  const plane = f.scene.planes.content;
  const segments = buildReviewTimeMap(12, [
    { id: 'cut', kind: 'cut', start: 5, end: 7, requestedStart: 5, requestedEnd: 7 },
    {
      id: 'rate',
      kind: 'speed',
      start: 7,
      end: 10,
      requestedStart: 7,
      requestedEnd: 10,
      rate: 2,
      audio: 'speed',
    },
  ]);
  for (const rawInstance of f.scene.lane.instances) {
    const instance = { ...rawInstance, start: 4, end: 9 };
    const snapshot = f.scene.snapshots.find((entry) => entry.id === instance.snapshotId)!;
    const document = readReviewAnnotationEffectDocument(snapshot.source)!;
    const projection = projectReviewAnnotationEffect(instance, segments);
    const project = createEmptyVideoProject('Annotation parity', plane.width, plane.height);
    project.effectSnapshots = [{ ...snapshot, assets: [] }];
    project.effectInstances = [];
    project.clips = [];
    const playbackRate = 1;
    for (const [index, slice] of projection.slices.entries()) {
      const id = `${instance.id}:${index}`;
      const duration = slice.end - slice.start;
      const host = createEffectHostClip({
        duration,
        effectInstanceId: id,
        name: id,
        projectWidth: plane.width,
        projectHeight: plane.height,
        startTime: slice.start,
        trackId: project.tracks[0]!.id,
      });
      host.transform = {
        x: instance.transform.x * plane.width,
        y: instance.transform.y * plane.height,
        width: instance.transform.width * plane.width,
        height: instance.transform.height * plane.height,
        rotation: (instance.transform.rotation * 180) / Math.PI,
        opacity: 1,
      };
      project.clips.push(host);
      project.effectInstances.push({
        id,
        snapshotId: snapshot.id,
        enabled: instance.enabled,
        controls: instance.controls,
        kind: 'standalone',
        target: { kind: 'scene' },
        startTime: slice.start,
        duration,
        playbackRate,
        sourceStart: slice.offset * playbackRate,
        ...(instance.anchors
          ? {
              sceneAnchors: Object.fromEntries(
                Object.entries(instance.anchors).map(([key, point]) => [
                  key,
                  { x: point.x * plane.width, y: point.y * plane.height },
                ])
              ),
            }
          : {}),
      });
      for (const fraction of [0, 0.173, 0.619, 0.999]) {
        const time = slice.start + duration * fraction;
        const gallery = planReviewAnnotationFrame({
          snapshot,
          document,
          instance,
          segments,
          time,
          plane,
          density: { width: 1, height: 1 },
          fps: project.fps,
        })!;
        const native = resolveEffectRuntimeFramePlans(project, time).find(
          (entry) => entry.effectInstanceId === id
        )!;
        expect(native.time).toBeCloseTo(gallery.plan.time, 7);
        expect(native.progress).toBeCloseTo(gallery.plan.progress, 7);
        expect(native.frameIndex).toBe(gallery.plan.frameIndex);
        for (const [key, value] of Object.entries(gallery.plan.controls)) {
          if (typeof value === 'number') expect(native.controls[key]).toBeCloseTo(value, 7);
          else expect(native.controls[key]).toBe(value);
        }
        const bounds = native.bitmapBounds ?? { x: 0, y: 0, width: 1, height: 1 };
        for (const key of ['x', 'y', 'width', 'height'] as const)
          expect(bounds[key]).toBeCloseTo(gallery.bitmapBounds[key], 7);
      }
      expect(
        resolveEffectRuntimeFramePlans(project, slice.end).some(
          (entry) => entry.effectInstanceId === id
        )
      ).toBe(false);
    }
  }
});

it('updates callout anchor controls and body geometry without replacing verified resources', async () => {
  const f = await fixture(['callout']);
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  (await renderer.render(6, density, 30, f.deps.signal)).release();
  const original = f.executor.renderFrame.mock.calls[0]![0].controls;
  const instances = structuredClone(f.scene.lane.instances);
  const instance = instances[0]!;
  instance.transform.x += 0.1;
  instance.transform.width *= 0.8;
  instance.transform.rotation += 0.2;
  const anchor = Object.values(instance.anchors!)[0]!;
  anchor.x = 0.9;
  const batch = await renderer.render(6, density, 30, f.deps.signal, instances);
  expect(f.executor.renderFrame.mock.calls[1]![0].controls).not.toEqual(original);
  expect(batch.entries[0]!.instance).toEqual(instance);
  batch.release();
  expect(renderer.describe(6, density, 30)[0]!.instance.transform).toEqual(
    f.scene.lane.instances[0]!.transform
  );
  expect(f.deps.createExecutor).toHaveBeenCalledOnce();
  expect(f.executor.dispose).not.toHaveBeenCalled();
  renderer.dispose();
  expect(f.managed()).toBe(0);
});

it('defers prepared disposal and bitmap reservations until a GPU batch borrower releases after its fence', async () => {
  const f = await fixture();
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const batch = await renderer.render(6, density, 30, f.deps.signal);
  const retained = f.managed();
  const hold = batch.retain();
  const otherHold = batch.retain();
  batch.release();
  renderer.dispose();
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  expect(renderer.counters().liveRasterResources).toBe(1);
  expect(f.managed()).toBeGreaterThan(0);
  expect(f.managed()).toBeLessThan(retained);
  hold.release();
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  otherHold.release();
  hold.release();
  batch.release();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(renderer.counters().liveRasterResources).toBe(0);
  expect(f.managed()).toBe(0);
});
it('retains the one-batch admission guard until its last GPU borrower releases', async () => {
  const f = await fixture();
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  const batch = await renderer.render(6, density, 30, f.deps.signal);
  const hold = batch.retain();
  batch.release();
  await expect(renderer.render(6, density, 30, f.deps.signal)).rejects.toThrow('already admitted');
  hold.release();
  const next = await renderer.render(6, density, 30, f.deps.signal);
  next.release();
  renderer.dispose();
  expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
});

it('preserves the no-argument sandbox factory for default annotation consumers', async () => {
  const f = await fixture();
  const factory = vi
    .spyOn(sandboxRuntime, 'createEffectRuntimeSandboxExecutor')
    .mockReturnValue(f.executor);
  try {
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      resources: f.deps.resources,
      signal: f.deps.signal,
      readAsset: f.deps.readAsset,
    });
    const batch = await renderer.render(6, density, 30, f.deps.signal);
    expect(factory).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledWith();
    batch.release();
    renderer.dispose();
    expect(f.executor.dispose).toHaveBeenCalledOnce();
  } finally {
    factory.mockRestore();
  }
});

it.each([undefined, 2] as const)(
  'uses only the explicit executor capability %s after lazy initialization',
  async (maximumGpuFramesInFlight) => {
    const f = await fixture();
    const executor = {
      ...f.executor,
      ...(maximumGpuFramesInFlight ? { maximumGpuFramesInFlight } : {}),
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    };
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      ...f.deps,
      createExecutor: () => executor,
    });
    expect(renderer.maximumInFlight).toBe(1);
    const first = await renderer.prepareGpu(6, density, 30, f.deps.signal);
    expect(renderer.maximumInFlight).toBe(maximumGpuFramesInFlight ?? 1);
    const borrow = first.retain();
    first.release();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    renderer.dispose();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    borrow.release();
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
    expect(f.managed()).toBe(0);
  }
);

it.each([undefined, 2] as const)(
  'keeps full-size packet budgets through the last GPU borrow for executor capacity %s',
  async (maximumGpuFramesInFlight) => {
    const f = await fixture();
    const packets: { width: number; height: number; close: ReturnType<typeof vi.fn> }[][] = [];
    const executor = {
      ...f.executor,
      ...(maximumGpuFramesInFlight ? { maximumGpuFramesInFlight } : {}),
      prepareGpuFrame: async (
        request: EffectRuntimeRenderCommand
      ): Promise<EffectRuntimeGpuPlanResult> => {
        const masks = Array.from({ length: 9 }, () => ({
          width: 1904,
          height: 1072,
          close: vi.fn(),
        }));
        packets.push(masks);
        return {
          kind: 'gpu-plan',
          effectInstanceId: request.effectInstanceId,
          requestId: request.requestId,
          sequenceId: request.sequenceId,
          snapshotId: request.snapshotId,
          acknowledged: {
            documentId: request.documentRef.id,
            assetSelectionId: request.assetSelectionRef.id,
          },
          width: request.renderWidth,
          height: request.renderHeight,
          logicalWidth: request.width,
          logicalHeight: request.height,
          inputResources: {},
          rootPass: 0,
          resources: masks.map((bitmap, id) => ({
            bitmap,
            id,
            kind: 'coverage',
            width: bitmap.width,
            height: bitmap.height,
          })),
          passes: [
            {
              id: 0,
              width: request.renderWidth,
              height: request.renderHeight,
              logicalWidth: request.width,
              logicalHeight: request.height,
              operations: [],
            },
          ],
        };
      },
    };
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      ...f.deps,
      createExecutor: () => executor,
    });
    const immutableBytes = f.managed();
    const first = await renderer.prepareGpu(6, density, 30, f.deps.signal);
    const borrow = first.retain();
    first.release();
    const packetBytes = 9 * 1904 * 1072 * 4;
    expect(f.managed()).toBe(immutableBytes + packetBytes);
    if (maximumGpuFramesInFlight === 2) {
      const second = await renderer.prepareGpu(7, density, 30, f.deps.signal);
      expect(f.managed()).toBe(immutableBytes + packetBytes * 2);
      second.release();
    } else {
      await expect(renderer.prepareGpu(7, density, 30, f.deps.signal)).rejects.toThrow();
    }
    expect(f.managed()).toBe(immutableBytes + packetBytes);
    renderer.dispose();
    expect(f.managed()).toBe(packetBytes);
    for (const bitmap of packets[0]!) expect(bitmap.close).not.toHaveBeenCalled();
    for (const bitmap of packets[1]!) expect(bitmap.close).toHaveBeenCalledOnce();
    borrow.release();
    expect(f.managed()).toBe(0);
    for (const packet of packets)
      for (const bitmap of packet) expect(bitmap.close).toHaveBeenCalledOnce();
  }
);

it('warms one isolated future plan and closes packet sources before asynchronous compilation settles', async () => {
  const f = await fixture();
  let finish!: () => void;
  const compile = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const warm = {
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(
      async (request: EffectRuntimeRenderCommand): Promise<EffectRuntimeGpuPlanResult> => {
        const frame = f.success(request);
        return {
          ...frame,
          kind: 'gpu-plan',
          logicalWidth: request.width,
          logicalHeight: request.height,
          inputResources: {},
          rootPass: 0,
          resources: [
            {
              id: 0,
              kind: 'primitive',
              bitmap: frame.bitmap,
              width: frame.width,
              height: frame.height,
            },
          ],
          passes: [
            {
              id: 0,
              width: frame.width,
              height: frame.height,
              logicalWidth: request.width,
              logicalHeight: request.height,
              operations: [],
            },
          ],
        };
      }
    ),
  };
  const createWarmExecutor = vi.fn(() => warm);
  const renderer = await createReviewAnnotationRenderer(f.scene, { ...f.deps, createWarmExecutor });
  const held = f.managed(),
    context = {};
  const prepare = vi.fn(() => {
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    return compile;
  });
  const densityAt = vi.fn(() => density);
  const args = { time: 1.5, fps: 30, context, signal: f.deps.signal, densityAt, prepare };
  renderer.warmUpcomingGpu(args);
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(f.managed()).toBe(held);
  renderer.warmUpcomingGpu({ ...args, time: 1.6 });
  expect(createWarmExecutor).toHaveBeenCalledOnce();
  expect(densityAt).toHaveBeenCalledOnce();
  expect(f.executor.renderFrame).not.toHaveBeenCalled();
  expect(warm.renderFrame).not.toHaveBeenCalled();
  finish();
  renderer.dispose();
});

it('borrows both ready fixed cut samples at exact times and releases them after the last draw', async () => {
  const f = await fixture(['title', 'frame']);
  const foreground = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const standby = {
    ...foreground,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    maximumWarmFrames: 4 as const,
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor: () => standby,
  });
  const signal = f.deps.signal;
  const cutInputs = {
    cut: {},
    samples: [
      { time: 3, firstUse: 2.7 },
      { time: 2.9999999999999996, firstUse: 3 },
    ],
    mapRevision: 7,
  };
  const prepare = vi.fn();
  const args = {
    time: 2.4,
    fps: 30,
    context: {},
    signal,
    densityAt: () => density,
    prepare,
    cutInputs,
  };
  renderer.warmUpcomingGpu(args);
  await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
  expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(4);
  const first = await renderer.prepareGpu(cutInputs.samples[0]!.time, density, 30, signal);
  const second = await renderer.prepareGpu(cutInputs.samples[1]!.time, density, 30, signal);
  const again = renderer.borrowReadyCutGpu(cutInputs.samples[0]!.time, density, 30)!;
  for (const [index, entry] of first.entries.entries()) {
    const repeated = again.entries[index]!;
    const different = second.entries[index]!;
    const cache = 'rasterCache' in entry ? entry.rasterCache : undefined;
    expect(cache?.revision).toBe(entry.source);
    expect(repeated.rasterCache).toBe(cache);
    expect('rasterCache' in different ? different.rasterCache?.key : undefined).not.toBe(
      cache?.key
    );
  }
  again.release();
  expect(first.entries.map((entry) => entry.source)).toEqual(f.bitmaps.slice(0, 2));
  expect(second.entries.map((entry) => entry.source)).toEqual(f.bitmaps.slice(2, 4));
  expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
  const differentViewport = { ...density, viewport: { width: 0.8, height: 0.8 } };
  const resized = await renderer.prepareGpu(
    cutInputs.samples[0]!.time,
    differentViewport,
    30,
    signal
  );
  expect(foreground.prepareGpuFrame).toHaveBeenCalledTimes(2);
  resized.release();
  const fence = second.retain();
  second.release();
  renderer.cancelWarm(true);
  expect(f.bitmaps.slice(0, 4).every((bitmap) => bitmap.close.mock.calls.length === 0)).toBe(true);
  first.release();
  for (const bitmap of f.bitmaps.slice(0, 2)) expect(bitmap.close).toHaveBeenCalledOnce();
  fence.release();
  for (const bitmap of f.bitmaps.slice(2, 4)) expect(bitmap.close).toHaveBeenCalledOnce();
  const afterSeek = await renderer.prepareGpu(cutInputs.samples[1]!.time, density, 30, signal);
  expect(afterSeek.entries[0]!.source).not.toBe(f.bitmaps[2]);
  expect(afterSeek.entries[1]!.source).not.toBe(f.bitmaps[3]);
  afterSeek.release();
  renderer.dispose();
});

it('prepares each exact input once in earliest first-use order and retains a remaining consumer', async () => {
  const f = await fixture();
  const standby = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createWarmExecutor: () => standby,
  });
  const signal = f.deps.signal;
  const cut = {};
  const args = {
    time: 2.4,
    fps: 30,
    context: {},
    signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: {
      cut,
      samples: [
        { time: 3.1, firstUse: 2.9 },
        { time: 3, firstUse: 2.85 },
        { time: 3, firstUse: 2.6 },
      ],
      mapRevision: 7,
    },
  };
  try {
    renderer.warmUpcomingGpu(args);
    await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
    expect(standby.prepareGpuFrame.mock.calls.map(([request]) => request.time)).toEqual([
      renderer.describe(3, density, 30)[0]!.plan.time,
      renderer.describe(3.1, density, 30)[0]!.plan.time,
    ]);
    const first = renderer.borrowReadyCutGpu(3, density, 30)!;
    try {
      renderer.warmUpcomingGpu({
        ...args,
        time: 2.5,
        cutInputs: { cut, mapRevision: 7, samples: [{ time: 3, firstUse: 2.85 }] },
      });
      expect(renderer.borrowReadyCutGpu(3.1, density, 30)).toBeUndefined();
      const remaining = renderer.borrowReadyCutGpu(3, density, 30)!;
      try {
        expect(remaining.entries[0]!.source).toBe(first.entries[0]!.source);
        expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(2);
      } finally {
        remaining.release();
      }
    } finally {
      first.release();
    }
  } finally {
    renderer.dispose();
  }
});

it('returns admission to the shared scheduler between exact samples on one executor', async () => {
  const f = await fixture();
  const turns: (() => void)[] = [];
  let headroom = false;
  const scheduler = createReviewFramePreparationScheduler(
    (turn) => turns.push(turn),
    undefined,
    () => headroom
  );
  const firstDone = Promise.withResolvers<void>();
  const events: string[] = [];
  const standby = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => {
      events.push(standby.prepareGpuFrame.mock.calls.length === 1 ? 'first' : 'second');
      if (standby.prepareGpuFrame.mock.calls.length === 1) await firstDone.promise;
      return f.success(request);
    }),
  };
  const createWarmExecutor = vi.fn(() => standby);
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createWarmExecutor,
    scheduler,
  });
  const signal = f.deps.signal;
  try {
    renderer.warmUpcomingGpu({
      time: 2.4,
      fps: 30,
      context: {},
      signal,
      densityAt: () => density,
      prepare: vi.fn(),
      cutInputs: {
        cut: {},
        mapRevision: 7,
        samples: [
          { time: 3, firstUse: 2.6 },
          { time: 3.1, firstUse: 2.9 },
        ],
      },
    });
    scheduler.offer({
      key: {},
      scope: {},
      firstUse: 2.7,
      signal,
      rendersPixels: true,
      tryStart() {
        events.push('other-material');
        return Promise.resolve();
      },
    });
    turns.shift()?.();
    expect(events).toEqual([]);
    headroom = true;
    scheduler.retry();
    turns.shift()?.();
    await vi.waitFor(() => expect(events).toEqual(['first']));
    firstDone.resolve();
    await vi.waitFor(() => expect(turns.length).toBeGreaterThan(0));
    turns.shift()?.();
    await vi.waitFor(() => expect(events).toContain('other-material'));
    await vi.waitFor(() => expect(turns.length).toBeGreaterThan(0));
    turns.shift()?.();
    await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
    expect(events).toEqual(['first', 'other-material', 'second']);
    expect(createWarmExecutor).toHaveBeenCalledOnce();
  } finally {
    firstDone.resolve();
    renderer.dispose();
  }
});

it('borrows both admitted working rasters at the same fixed cut time', async () => {
  const f = await fixture();
  const standby = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const foreground = {
    ...standby,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor: () => standby,
  });
  const reduced = {
    content: { width: 0.25, height: 0.25 },
    viewport: { width: 0.25, height: 0.25 },
  };
  const signal = f.deps.signal;
  const args = {
    time: 2.4,
    fps: 30,
    context: {},
    signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: {
      cut: {},
      samples: [{ time: 3, firstUse: 2.7 }],
      mapRevision: 7,
      rasters: [
        { identity: {}, densityAt: () => density },
        { identity: {}, densityAt: () => reduced },
      ],
    },
  };
  renderer.warmUpcomingGpu(args);
  await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
  expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(2);
  const full = await renderer.prepareGpu(3, density, 30, signal, undefined, {
    advanceClock: false,
  });
  const scaled = await renderer.prepareGpu(3, reduced, 30, signal);
  expect(full.entries[0]!.source).toBe(f.bitmaps[0]);
  expect(scaled.entries[0]!.source).toBe(f.bitmaps[1]);
  expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
  full.release();
  scaled.release();
  renderer.dispose();
});

it.each(['ready', 'pending', 'discarded'] as const)(
  'keeps the scaled cut sample when a history-backed frame removes the full variant (%s)',
  async (state) => {
    const f = await fixture();
    const gate = Promise.withResolvers<void>();
    let preparationCount = 0;
    const standby = {
      ...f.executor,
      dispose: vi.fn(),
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand, _signal?: AbortSignal) => {
        preparationCount++;
        if (
          (state === 'discarded' && preparationCount === 1) ||
          (state === 'pending' && preparationCount === 2)
        )
          await gate.promise;
        return f.success(request);
      }),
    };
    const createWarmExecutor = vi.fn(() => standby);
    const foreground = {
      ...f.executor,
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    };
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      ...f.deps,
      createExecutor: () => foreground,
      createWarmExecutor,
    });
    const signal = f.deps.signal;
    const reduced = {
      content: { width: 0.25, height: 0.25 },
      viewport: { width: 0.25, height: 0.25 },
    };
    const scaled = { identity: {}, densityAt: () => reduced };
    const args = {
      time: 2.4,
      fps: 30,
      context: {},
      signal,
      densityAt: () => density,
      prepare: vi.fn(),
      cutInputs: {
        cut: {},
        samples: [{ time: 3, firstUse: 2.7 }],
        mapRevision: 7,
        rasters: [{ identity: {}, densityAt: () => density }, scaled],
      },
    };
    try {
      renderer.warmUpcomingGpu(args);
      await vi.waitFor(() =>
        expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(state === 'discarded' ? 1 : 2)
      );
      if (state === 'ready') await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
      const before =
        state === 'ready' ? await renderer.prepareGpu(3, reduced, 30, signal) : undefined;
      renderer.warmUpcomingGpu({
        ...args,
        time: 2.5,
        inputs: [{}],
        cutInputs: { ...args.cutInputs, rasters: [scaled] },
      });
      const discarded = state === 'discarded';
      expect(createWarmExecutor).toHaveBeenCalledTimes(discarded ? 2 : 1);
      if (discarded) {
        expect(standby.prepareGpuFrame.mock.calls[0]?.[1]?.aborted).toBe(true);
      } else gate.resolve();
      await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledTimes(discarded ? 2 : 1));
      const after = await renderer.prepareGpu(3, reduced, 30, signal);
      const retained = f.bitmaps[discarded ? 0 : 1]!;
      expect(after.entries[0]!.source).toBe(retained);
      if (before) expect(before.entries[0]!.source).toBe(after.entries[0]!.source);
      expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
      gate.resolve();
      await vi.waitFor(() => expect(f.bitmaps[discarded ? 1 : 0]?.close).toHaveBeenCalledOnce());
      expect(retained.close).not.toHaveBeenCalled();
      before?.release();
      after.release();
    } finally {
      gate.resolve();
      renderer.dispose();
    }
  }
);

it('shares the warm raster budget between retained cut packets and ordinary warm-up', async () => {
  const f = await fixture();
  const largeFrame = (request: EffectRuntimeRenderCommand) => {
    const frame = f.success(request);
    const size = { width: 3840, height: 2160 };
    return { ...frame, ...size, bitmap: Object.assign(frame.bitmap, size) };
  };
  const standby = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => largeFrame(request)),
  };
  const foreground = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => largeFrame(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor: () => standby,
  });
  const reduced = {
    content: { width: 0.25, height: 0.25 },
    viewport: { width: 0.25, height: 0.25 },
  };
  const prepare = vi.fn();
  const signal = f.deps.signal;
  const args = {
    time: 1.5,
    fps: 30,
    context: {},
    signal,
    densityAt: () => density,
    prepare,
    cutInputs: {
      cut: {},
      samples: [
        { time: 3, firstUse: 1.8 },
        { time: 3.01, firstUse: 1.9 },
        { time: 3.02, firstUse: 1.95 },
      ],
      mapRevision: 7,
      rasters: [
        { identity: {}, densityAt: () => density },
        { identity: {}, densityAt: () => reduced },
      ],
    },
  };
  try {
    renderer.warmUpcomingGpu(args);
    await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledTimes(2));
    expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(6);
    expect(prepare).not.toHaveBeenCalled();
    expect(f.bitmaps[4]!.close).toHaveBeenCalledOnce();
    expect(f.bitmaps[5]!.close).toHaveBeenCalledOnce();
    const live = await renderer.prepareGpu(2.1, density, 30, signal);
    const fixed = await renderer.prepareGpu(3, reduced, 30, signal);
    expect(foreground.prepareGpuFrame).toHaveBeenCalledOnce();
    // Both rasters of the earliest sample precede the later sample deadlines.
    expect(fixed.entries[0]!.source).toBe(f.bitmaps[1]);
    const required = await renderer.prepareGpu(3.02, reduced, 30, signal);
    expect(required.entries[0]!.source).toBe(f.bitmaps[7]);
    expect(foreground.prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(renderer.borrowReadyCutGpu(3.02, reduced, 30)).toBeUndefined();
    expect(f.bitmaps[7]!.close).not.toHaveBeenCalled();
    live.release();
    fixed.release();
    required.release();
  } finally {
    renderer.dispose();
  }
});

it('preserves pending exact input across an observation refresh and retires it when the montage changes', async () => {
  const f = await fixture();
  let deliver!: () => void;
  const standby = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(
      (request: EffectRuntimeRenderCommand) =>
        new Promise<EffectRuntimeFrameResult>((resolve) => {
          deliver = () => resolve(f.success(request));
        })
    ),
  };
  const createWarmExecutor = vi.fn(() => standby);
  const renderer = await createReviewAnnotationRenderer(f.scene, { ...f.deps, createWarmExecutor });
  const signal = f.deps.signal;
  const args = {
    time: 2.4,
    fps: 30,
    context: {},
    signal,
    inputs: [{}],
    instances: f.scene.lane.instances,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 7 },
  };
  renderer.warmUpcomingGpu(args);
  await vi.waitFor(() => expect(standby.prepareGpuFrame).toHaveBeenCalledOnce());
  renderer.warmUpcomingGpu({
    ...args,
    time: 2.5,
    inputs: [{}],
    instances: structuredClone(args.instances),
  });
  expect(createWarmExecutor).toHaveBeenCalledOnce();
  expect(standby.dispose).not.toHaveBeenCalled();
  deliver();
  await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
  renderer.warmUpcomingGpu({
    ...args,
    time: 2.6,
    inputs: [{}],
    cutInputs: { ...args.cutInputs, mapRevision: 8 },
  });
  expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  expect(createWarmExecutor).toHaveBeenCalledTimes(2);
  renderer.dispose();
});

it.each(['crashed', 'stale'] as const)(
  'retries a lost standby once while the sample is ahead (%s)',
  async (code) => {
    const f = await fixture();
    const first = {
      ...f.executor,
      dispose: vi.fn(),
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) =>
        createEffectRuntimeFailure(request, code)
      ),
    };
    const second = { ...first, dispose: vi.fn() };
    const createWarmExecutor = vi.fn().mockReturnValueOnce(first).mockReturnValue(second);
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      ...f.deps,
      createWarmExecutor,
    });
    const args = {
      time: 2.2,
      fps: 30,
      context: {},
      signal: f.deps.signal,
      densityAt: () => density,
      prepare: vi.fn(),
      cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 1 },
    };
    renderer.warmUpcomingGpu(args);
    await vi.waitFor(() => expect(first.dispose).toHaveBeenCalledOnce());
    renderer.warmUpcomingGpu({ ...args, time: 2.3 });
    await vi.waitFor(() => expect(second.dispose).toHaveBeenCalledOnce());
    renderer.warmUpcomingGpu({ ...args, time: 2.4 });
    expect(createWarmExecutor).toHaveBeenCalledTimes(2);
    renderer.dispose();
  }
);

it('retries only samples whose first screen use still has preparation time', async () => {
  const f = await fixture();
  const releaseFirstRetry = Promise.withResolvers<void>();
  const first = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) =>
      createEffectRuntimeFailure(request, 'crashed')
    ),
  };
  const second = {
    ...first,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => {
      await releaseFirstRetry.promise;
      return f.success(request);
    }),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createWarmExecutor: vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second),
  });
  const args = {
    time: 2.15,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: {
      cut: {},
      samples: [
        { time: 3, firstUse: 2.25 },
        { time: 3.1, firstUse: 2.6 },
        { time: 3.2, firstUse: 2.7 },
        { time: 3.3, firstUse: 2.95 },
      ],
      mapRevision: 7,
    },
  };
  try {
    renderer.warmUpcomingGpu(args);
    await vi.waitFor(() => expect(first.dispose).toHaveBeenCalledOnce());
    renderer.warmUpcomingGpu({ ...args, time: 2.3 });
    await vi.waitFor(() => expect(second.prepareGpuFrame).toHaveBeenCalledOnce());
    renderer.warmUpcomingGpu({ ...args, time: 2.72 });
    renderer.cancelWarm(true, { preserveCutInputs: true });
    releaseFirstRetry.resolve();
    await vi.waitFor(() => expect(second.dispose).toHaveBeenCalledOnce());
    expect(second.prepareGpuFrame.mock.calls.map(([request]) => request.time)).toEqual(
      [3.1, 3.3].map((time) => renderer.describe(time, density, 30)[0]!.plan.time)
    );
  } finally {
    releaseFirstRetry.resolve();
    renderer.dispose();
  }
});

it('admits annotation preparation by first use and starts the next job after it settles', async () => {
  const f = await fixture();
  const turns: (() => void)[] = [];
  const scheduler = createReviewFramePreparationScheduler((turn) => turns.push(turn));
  const prepareOtherInput = vi.fn(() => Promise.resolve());
  const finishOrdinary = Promise.withResolvers<void>();
  const finishCompilation = Promise.withResolvers<void>();
  const ordinary = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => {
      await finishOrdinary.promise;
      return f.success(request);
    }),
  };
  const exact = {
    ...f.executor,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const createWarmExecutor = vi.fn().mockReturnValueOnce(ordinary).mockReturnValueOnce(exact);
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createWarmExecutor,
    scheduler,
  });
  const args = {
    time: 1.5,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare: vi.fn(() => finishCompilation.promise),
    cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 7 },
  };
  try {
    renderer.warmUpcomingGpu(args);
    scheduler.offer({
      key: {},
      scope: {},
      firstUse: 1.8,
      signal: args.signal,
      tryStart: prepareOtherInput,
    });
    expect(createWarmExecutor).not.toHaveBeenCalled();
    turns.shift()?.();
    await vi.waitFor(() => expect(ordinary.prepareGpuFrame).toHaveBeenCalledOnce());
    expect(prepareOtherInput).toHaveBeenCalledBefore(createWarmExecutor);
    const firstPresentableTick = renderer.describe(2 + 1 / 30, density, 30)[0]!.plan.time;
    expect(ordinary.prepareGpuFrame.mock.calls[0]![0].time).toBe(firstPresentableTick);
    renderer.warmUpcomingGpu({ ...args, time: 1.6 });
    expect(createWarmExecutor).toHaveBeenCalledOnce();
    expect(ordinary.dispose).not.toHaveBeenCalled();

    finishOrdinary.resolve();
    await vi.waitFor(() => expect(ordinary.dispose).toHaveBeenCalledOnce());
    expect(args.prepare).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    turns.shift()?.();
    await vi.waitFor(() => expect(exact.dispose).toHaveBeenCalledOnce());
    expect(exact.prepareGpuFrame.mock.calls.map(([request]) => request.time)).toEqual([
      renderer.describe(3, density, 30)[0]!.plan.time,
    ]);
  } finally {
    finishOrdinary.resolve();
    finishCompilation.resolve();
    renderer.dispose();
  }
});

it.each([false, true])(
  'admits a later exact sample without a new frame when the earliest deadline expires (first admission refused: %s)',
  async (refused) => {
    const f = await fixture();
    const turns: (() => void)[] = [];
    const scheduler = createReviewFramePreparationScheduler((turn) => turns.push(turn));
    const standby = {
      ...f.executor,
      dispose: vi.fn(),
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    };
    const createWarmExecutor = vi.fn().mockReturnValue(standby);
    if (refused) createWarmExecutor.mockReturnValueOnce(undefined);
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      ...f.deps,
      scheduler,
      createWarmExecutor,
    });
    const args = {
      time: 2.1,
      fps: 30,
      context: {},
      signal: f.deps.signal,
      densityAt: () => density,
      prepare: vi.fn(),
      cutInputs: {
        cut: {},
        samples: [
          { time: 3, firstUse: 2.3 },
          { time: 3.1, firstUse: 2.8 },
        ],
        mapRevision: 7,
      },
    };
    try {
      scheduler.observe(args.time);
      renderer.warmUpcomingGpu(args);
      if (refused) {
        turns.shift()?.();
        expect(createWarmExecutor).toHaveBeenCalledOnce();
      }
      scheduler.observe(2.4);
      turns.shift()?.();
      await vi.waitFor(() => expect(standby.dispose).toHaveBeenCalledOnce());
      expect(standby.prepareGpuFrame.mock.calls.map(([request]) => request.time)).toEqual([
        renderer.describe(3.1, density, 30)[0]!.plan.time,
      ]);
    } finally {
      renderer.dispose();
    }
  }
);

it('retries admission when the executor was unavailable before its earlier foreground use', async () => {
  const f = await fixture();
  const completeFrame = async (request: EffectRuntimeRenderCommand) => f.success(request);
  const ordinary = {
    ...f.executor,
    prepareGpuFrame: vi.fn(completeFrame),
  };
  const exact = { ...ordinary, prepareGpuFrame: vi.fn(completeFrame) };
  const createWarmExecutor = vi
    .fn()
    .mockReturnValueOnce(ordinary)
    .mockReturnValueOnce(undefined)
    .mockReturnValueOnce(exact);
  const renderer = await createReviewAnnotationRenderer(f.scene, { ...f.deps, createWarmExecutor });
  const args = {
    time: 1.5,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 7 },
  };
  try {
    renderer.warmUpcomingGpu(args);
    await vi.waitFor(() => expect(createWarmExecutor).toHaveBeenCalledTimes(2));
    const adoption = createWarmExecutor.mock.calls[0]![1];
    expect(adoption()).toBe('reserved');

    const foreground = await renderer.prepareGpu(2.1, density, 30, f.deps.signal);
    foreground.release();
    expect(adoption()).toBe(true);
    renderer.warmUpcomingGpu({ ...args, time: 2.1 });
    await vi.waitFor(() => expect(exact.prepareGpuFrame).toHaveBeenCalledOnce());
    expect(exact.prepareGpuFrame.mock.calls[0]![0].time).toBe(
      renderer.describe(3, density, 30)[0]!.plan.time
    );
  } finally {
    renderer.dispose();
  }
});

it.each([1, 5])(
  'keeps ordinary annotation warm-up for an inadmissible future cut (%s packages)',
  async (count) => {
    const f = await fixture(
      count === 1 ? ['title'] : ['title', 'frame', 'lower-third', 'chapters', 'callout']
    );
    if (count === 1) f.scene.lane.instances[0]!.end = 2.8;
    const standby = {
      ...f.executor,
      prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
      maximumWarmFrames: 4 as const,
    };
    const renderer = await createReviewAnnotationRenderer(f.scene, {
      ...f.deps,
      createWarmExecutor: () => standby,
    });
    const prepare = vi.fn();
    renderer.warmUpcomingGpu({
      time: 1.5,
      fps: 30,
      context: {},
      signal: f.deps.signal,
      densityAt: () => density,
      prepare,
      cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 1.8 }], mapRevision: 7 },
    });
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(Math.min(count, 4)));
    expect(standby.prepareGpuFrame).toHaveBeenCalledTimes(Math.min(count, 4));
    for (const bitmap of f.bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
    renderer.dispose();
  }
);

it('retains the first required exact cut sample while the moving side advances', async () => {
  const f = await fixture();
  vi.stubGlobal(
    'ImageBitmap',
    class {
      static [Symbol.hasInstance](value: unknown) {
        return f.bitmaps.some((bitmap) => bitmap === value);
      }
    }
  );
  const foreground = {
    ...f.executor,
    gpuFrameReuseContext: {},
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor: () => undefined,
  });
  const lifetime = new AbortController();
  const signal = f.deps.signal;
  renderer.warmUpcomingGpu({
    time: 2.4,
    fps: 30,
    context: {},
    signal: lifetime.signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 7 },
  });
  try {
    expect(renderer.borrowReadyCutGpu(3, density, 30)).toBeUndefined();
    const fixed = await renderer.prepareGpu(3, density, 30, signal, undefined, {
      advanceClock: false,
    });
    const moving = await renderer.prepareGpu(2.92, density, 30, signal);
    moving.release();
    const repeated = await renderer.prepareGpu(3, density, 30, signal, undefined, {
      advanceClock: false,
    });
    expect(repeated.entries[0]!.source).toBe(fixed.entries[0]!.source);
    expect(foreground.prepareGpuFrame).toHaveBeenCalledTimes(2);
    const differentDensity = {
      content: { width: density.content.width * 2, height: density.content.height * 2 },
      viewport: { width: density.viewport.width * 2, height: density.viewport.height * 2 },
    };
    expect(renderer.borrowReadyCutGpu(3, differentDensity, 30)).toBeUndefined();
    const ready = renderer.borrowReadyCutGpu(3, density, 30);
    expect(ready?.entries[0]!.source).toBe(fixed.entries[0]!.source);
    lifetime.abort();
    expect(renderer.borrowReadyCutGpu(3, density, 30)).toBeUndefined();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    repeated.release();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    fixed.release();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    ready?.release();
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
});

it('keeps the first required exact raster when optional cut retention is refused', async () => {
  const f = await fixture();
  const required = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const allocate = f.deps.resources.bytes.getMockImplementation()!;
  f.deps.resources.bytes.mockImplementation((role, bytes) => {
    if (role === 'annotation-warm-plan-resources') throw new PreviewRenderResourceError();
    return allocate(role, bytes);
  });
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => required,
    createWarmExecutor: () => undefined,
  });
  const signal = f.deps.signal;
  renderer.warmUpcomingGpu({
    time: 2.4,
    fps: 30,
    context: {},
    signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 7 },
  });
  try {
    const batch = await renderer.prepareGpu(3, density, 30, signal, undefined, {
      advanceClock: false,
    });
    expect(batch.entries[0]!.source).toBe(f.bitmaps[0]);
    expect(required.prepareGpuFrame).toHaveBeenCalledOnce();
    expect(renderer.borrowReadyCutGpu(3, density, 30)).toBeUndefined();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    batch.release();
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
    expect(f.managed()).toBeGreaterThan(0);
  } finally {
    renderer.dispose();
  }
  expect(f.managed()).toBe(0);
});

it('keeps foreground preparation independent of a pending cut sample and closes its late reply', async () => {
  const f = await fixture();
  const foreground = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  let deliver!: () => void;
  const standby = {
    ...foreground,
    dispose: vi.fn(),
    prepareGpuFrame: vi.fn(
      (request: EffectRuntimeRenderCommand) =>
        new Promise<EffectRuntimeFrameResult>((resolve) => {
          deliver = () => resolve(f.success(request));
        })
    ),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor: () => standby,
  });
  const sceneLifetime = new AbortController();
  renderer.warmUpcomingGpu({
    time: 2.4,
    fps: 30,
    context: {},
    signal: sceneLifetime.signal,
    densityAt: () => density,
    prepare: vi.fn(),
    cutInputs: { cut: {}, samples: [{ time: 3, firstUse: 2.7 }], mapRevision: 7 },
  });
  await vi.waitFor(() => expect(standby.prepareGpuFrame).toHaveBeenCalledOnce());
  const batch = await renderer.prepareGpu(3, density, 30, f.deps.signal);
  expect(foreground.prepareGpuFrame).toHaveBeenCalledOnce();
  expect(batch.entries[0]!.source).toBe(f.bitmaps[0]);
  batch.release();
  sceneLifetime.abort();
  expect(standby.dispose).toHaveBeenCalledOnce();
  deliver();
  await vi.waitFor(() => expect(f.bitmaps[1]!.close).toHaveBeenCalledOnce());
  renderer.dispose();
});

it('does not speculate through a custom foreground executor without an explicit warm dependency', async () => {
  const f = await fixture(),
    renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  renderer.warmUpcomingGpu({
    time: 1.5,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare: vi.fn(),
  });
  expect(f.deps.createExecutor).not.toHaveBeenCalled();
  renderer.dispose();
});

it('cancels isolated execution before foreground admission and closes a late warm packet', async () => {
  const f = await fixture(['title', 'frame']);
  f.scene.lane.instances[1]!.start = 4;
  let deliver!: (result: EffectRuntimeGpuPlanResult) => void;
  let command!: EffectRuntimeRenderCommand;
  const warm = {
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn((request: EffectRuntimeRenderCommand) => {
      command = request;
      return new Promise<EffectRuntimeGpuPlanResult>((resolve) => {
        deliver = resolve;
      });
    }),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createWarmExecutor: () => warm,
  });
  const held = f.managed(),
    prepare = vi.fn();
  renderer.warmUpcomingGpu({
    time: 3.5,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare,
  });
  await vi.waitFor(() => expect(warm.prepareGpuFrame).toHaveBeenCalledOnce());
  const earlier = await renderer.prepareGpu(3.6, density, 30, f.deps.signal);
  expect(warm.dispose).not.toHaveBeenCalled();
  earlier.release();
  const foreground = await renderer.prepareGpu(4.1, density, 30, f.deps.signal);
  expect(warm.dispose).toHaveBeenCalledOnce();
  foreground.release();
  expect(f.managed()).toBe(held);
  const late = f.success(command);
  deliver({
    ...late,
    kind: 'gpu-plan',
    logicalWidth: command.width,
    logicalHeight: command.height,
    resources: [
      { id: 0, kind: 'primitive', bitmap: late.bitmap, width: late.width, height: late.height },
    ],
    inputResources: {},
    rootPass: 0,
    passes: [
      {
        id: 0,
        width: late.width,
        height: late.height,
        logicalWidth: command.width,
        logicalHeight: command.height,
        operations: [],
      },
    ],
  });
  await vi.waitFor(() => expect(late.bitmap.close).toHaveBeenCalledOnce());
  expect(warm.dispose).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
  expect(f.managed()).toBe(held);
  renderer.dispose();
});

it('contains advisory factory failure and attempts that event only once', async () => {
  const f = await fixture(),
    createWarmExecutor = vi.fn(() => {
      throw new Error('startup');
    });
  const renderer = await createReviewAnnotationRenderer(f.scene, { ...f.deps, createWarmExecutor });
  const args = {
    time: 1.5,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare: vi.fn(),
  };
  expect(() => renderer.warmUpcomingGpu(args)).not.toThrow();
  renderer.warmUpcomingGpu({ ...args, time: 1.7 });
  expect(createWarmExecutor).toHaveBeenCalledOnce();
  renderer.warmUpcomingGpu({ ...args, inputs: [{}] });
  expect(createWarmExecutor).toHaveBeenCalledTimes(2);
  renderer.dispose();
});

it('prepares four startup bitmap frames and releases outputs before async compilation', async () => {
  const f = await fixture(['title', 'callout', 'lower-third', 'frame', 'corners', 'chapters']);
  f.scene.lane.instances[5]!.start = 1;
  f.scene.lane.instances.push(
    { ...f.scene.lane.instances[0]!, id: 'later', start: 3, order: 6 },
    { ...f.scene.lane.instances[0]!, id: 'disabled', enabled: false, order: 7 }
  );
  let finish!: () => void;
  const compilation = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const warm: EffectRuntimeSandboxExecutor = {
    maximumWarmFrames: 4,
    dispose: vi.fn(),
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(async (request) => f.success(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createWarmExecutor: () => warm,
  });
  const held = f.managed();
  const prepare = vi.fn(
    (_entry: { instance: ReviewAnnotationScene['lane']['instances'][number] }) => compilation
  );
  renderer.warmUpcomingGpu({
    time: 1.5,
    fps: 30,
    context: {},
    signal: f.deps.signal,
    densityAt: () => density,
    prepare,
  });
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(4));
  expect(prepare.mock.calls.map(([entry]) => entry.instance.id)).toEqual([
    'instance-title',
    'instance-callout',
    'instance-lower-third',
    'instance-frame',
  ]);
  expect(f.bitmaps).toHaveLength(4);
  for (const bitmap of f.bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
  expect(f.managed()).toBe(held);
  finish();
  renderer.dispose();
});

it('reuses owned unchanged GPU contents across clock ticks and retires them after the last batch borrow', async () => {
  const f = await fixture();
  class Bitmap {
    static [Symbol.hasInstance](value: unknown) {
      return f.bitmaps.some((bitmap) => bitmap === value);
    }
  }
  vi.stubGlobal('ImageBitmap', Bitmap);
  const executor = {
    ...f.executor,
    gpuFrameReuseContext: {},
    maximumGpuFramesInFlight: 2 as const,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
  });
  try {
    const first = await renderer.prepareGpu(6, density, 30, f.deps.signal);
    const next = await renderer.prepareGpu(6.001, density, 30, f.deps.signal);
    expect(executor.prepareGpuFrame).toHaveBeenCalledOnce();
    const a = first.entries[0],
      b = next.entries[0];
    if (!a || !b || !('rasterCache' in a) || !('rasterCache' in b))
      throw new Error('Expected owned GPU metadata.');
    expect(b.source).toBe(a.source);
    expect(b.rasterCache).toEqual(a.rasterCache);
    const borrowed = next.retain();
    first.release();
    next.release();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    renderer.dispose();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    borrowed.release();
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
    expect(f.managed()).toBe(0);
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
});

it('derives sceneScale for scene-px arrows across scales independently of density', async () => {
  const f = await fixture(['title']);
  const snapshot = f.scene.snapshots[0]!;
  const baseDocument = readReviewAnnotationEffectDocument(snapshot.source)!;
  const instance = structuredClone(f.scene.lane.instances[0]!);
  const plane = f.scene.planes.content;

  const nonConnector = planReviewAnnotationFrame({
    snapshot,
    document: baseDocument,
    instance,
    segments: f.scene.segments,
    time: 6,
    plane,
    density: { width: 1, height: 1 },
    fps: 30,
  })!;
  expect('sceneScale' in nonConnector.plan).toBe(false);

  const arrowBase = {
    start: { xControl: 'tipX', yControl: 'tipY' },
    end: { xControl: 'boxX', yControl: 'boxY' },
    widthControl: 'strokeWidth',
    positionSlot: 'pos',
    rotationSlot: 'rot',
    shaftScaleSlot: 'shaft',
    headPositionSlot: 'headPos',
    headScaleSlot: 'headScale',
  };
  const connector = {
    sideControl: 'side',
    bendControl: 'bend',
    boxWidth: 160,
    boxHeight: 60,
    segment2PositionSlot: 'seg2Pos',
    segment2RotationSlot: 'seg2Rot',
    segment2ScaleSlot: 'seg2Scale',
  };
  const legacyConnectorDocument = {
    ...baseDocument,
    objectLayout: { arrow: { ...arrowBase, connector } },
  };
  const localConnectorDocument = {
    ...baseDocument,
    objectLayout: { arrow: { ...arrowBase, widthSpace: 'local' as const, connector } },
  };
  const scenePxConnectorDocument = {
    ...baseDocument,
    objectLayout: { arrow: { ...arrowBase, widthSpace: 'scene-px' as const, connector } },
  };
  const scenePxArrowDocument = {
    ...baseDocument,
    objectLayout: { arrow: { ...arrowBase, widthSpace: 'scene-px' as const } },
  };

  const planFor = (
    document: typeof baseDocument,
    scaleX: number,
    scaleY: number,
    rasterDensity = { width: 0.5, height: 0.5 }
  ) =>
    planReviewAnnotationFrame({
      snapshot,
      document,
      instance: {
        ...instance,
        transform: {
          ...instance.transform,
          width: (baseDocument.animation.w * scaleX) / plane.width,
          height: (baseDocument.animation.h * scaleY) / plane.height,
        },
      },
      segments: f.scene.segments,
      time: 6,
      plane,
      density: rasterDensity,
      fps: 30,
    })!;

  expect('sceneScale' in planFor(legacyConnectorDocument, 2, 0.5).plan).toBe(false);
  expect('sceneScale' in planFor(localConnectorDocument, 2, 0.5).plan).toBe(false);

  const plainArrow = planFor(scenePxArrowDocument, 2, 0.5);
  expect(plainArrow.plan.sceneScale?.x).toBeCloseTo(2, 8);
  expect(plainArrow.plan.sceneScale?.y).toBeCloseTo(0.5, 8);

  const at1x = planFor(scenePxConnectorDocument, 1, 1, { width: 0.5, height: 0.5 });
  const at1xHiDpi = planFor(scenePxConnectorDocument, 1, 1, { width: 2, height: 2 });
  const at2x = planFor(scenePxConnectorDocument, 2, 2, { width: 0.5, height: 0.5 });
  const unequal = planFor(scenePxConnectorDocument, 2, 0.5, { width: 0.5, height: 0.5 });

  expect(at1x.plan.sceneScale?.x).toBeCloseTo(1, 8);
  expect(at1x.plan.sceneScale?.y).toBeCloseTo(1, 8);
  expect(at1xHiDpi.plan.sceneScale?.x).toBeCloseTo(1, 8);
  expect(at1xHiDpi.plan.sceneScale?.y).toBeCloseTo(1, 8);
  expect(at1xHiDpi.plan.renderDimensions).not.toEqual(at1x.plan.renderDimensions);
  expect(at2x.plan.sceneScale?.x).toBeCloseTo(2, 8);
  expect(at2x.plan.sceneScale?.y).toBeCloseTo(2, 8);
  expect(unequal.plan.sceneScale?.x).toBeCloseTo(2, 8);
  expect(unequal.plan.sceneScale?.y).toBeCloseTo(0.5, 8);
});

it('expands scene-px leader-labels bounds for scaled ink and tiny transforms', async () => {
  const f = await fixture(['leader-labels']);
  const snapshot = f.scene.snapshots[0]!;
  const document = readReviewAnnotationEffectDocument(snapshot.source)!;
  const baseInstance = structuredClone(f.scene.lane.instances[0]!);
  const plane = { width: 2560, height: 1440 };
  const tipHandle = document.objectLayout!.handles!.find((handle) => handle.xControl === 'tipX')!;
  const labelHandle = document.objectLayout!.handles!.find(
    (handle) => handle.xControl === 'labelX'
  );

  for (const scale of [
    { x: 0.25, y: 0.25, expectedX: -156 },
    { x: 0.15, y: 0.5, expectedX: -194 },
  ]) {
    const transform = {
      x: 0.2,
      y: 0.2,
      width: (document.animation.w * scale.x) / plane.width,
      height: (document.animation.h * scale.y) / plane.height,
      rotation: 0,
    };
    const box = {
      x: transform.x * plane.width,
      y: transform.y * plane.height,
      width: transform.width * plane.width,
      height: transform.height * plane.height,
      rotation: 0,
    };
    const tipScene = mapAnimationObjectPoint(document, box, { x: -100, y: 160 });
    const labelScene = mapAnimationObjectPoint(document, box, { x: 400, y: 160 });
    const planned = planReviewAnnotationFrame({
      snapshot,
      document,
      instance: {
        ...baseInstance,
        transform,
        controls: {
          ...baseInstance.controls,
          side: 'left',
          bend: 50,
          lineWidth: 2,
          markerSize: 24,
        },
        anchors: {
          ...baseInstance.anchors,
          [tipHandle.id]: { x: tipScene.x / plane.width, y: tipScene.y / plane.height },
          ...(labelHandle
            ? {
                [labelHandle.id]: {
                  x: labelScene.x / plane.width,
                  y: labelScene.y / plane.height,
                },
              }
            : {}),
        },
      },
      segments: f.scene.segments,
      time: 6,
      plane,
      density: { width: 0.5, height: 0.5 },
      fps: 30,
    })!;
    const expectedBounds = resolveAnimationObjectRenderBounds(
      document,
      planned.plan.controls,
      planned.plan.sceneScale
    );
    expect(planned.plan.sceneScale?.x).toBeCloseTo(scale.x, 8);
    expect(planned.plan.sceneScale?.y).toBeCloseTo(scale.y, 8);
    expect(expectedBounds.x).toBe(scale.expectedX);
    expect(planned.plan.dimensions).toEqual({
      width: expectedBounds.width,
      height: expectedBounds.height,
    });
    expect(planned.bitmapBounds).toEqual(
      resolveAnimationObjectBitmapBounds(document, expectedBounds)
    );
    expect(
      parseRuntimeAnimationFrame(
        {
          width: planned.plan.dimensions.width,
          height: planned.plan.dimensions.height,
          inputFrames: {},
          controls: planned.plan.controls,
          sceneScale: planned.plan.sceneScale,
          duration: planned.plan.duration,
          time: planned.plan.time,
          progress: planned.plan.progress,
          fps: planned.plan.fps,
          frameIndex: planned.plan.frameIndex,
        },
        document
      )
    ).not.toBeNull();
  }

  // Tiny normalized Gallery transform (1e-6 on 2560x1440) saturates sceneScale to 1/8192 without failing
  const tinyTransform = { x: 0.2, y: 0.2, width: 1e-6, height: 1e-6, rotation: 0 };
  const tinyBox = {
    x: tinyTransform.x * plane.width,
    y: tinyTransform.y * plane.height,
    width: tinyTransform.width * plane.width,
    height: tinyTransform.height * plane.height,
    rotation: 0,
  };
  const tinyTip = mapAnimationObjectPoint(document, tinyBox, { x: -100, y: 160 });
  const tinyLabel = mapAnimationObjectPoint(document, tinyBox, { x: 400, y: 160 });
  const tinyPlanned = planReviewAnnotationFrame({
    snapshot,
    document,
    instance: {
      ...baseInstance,
      transform: tinyTransform,
      controls: {
        ...baseInstance.controls,
        side: 'left',
        bend: 50,
        lineWidth: 2,
        markerSize: 24,
      },
      anchors: {
        ...baseInstance.anchors,
        [tipHandle.id]: { x: tinyTip.x / plane.width, y: tinyTip.y / plane.height },
        ...(labelHandle
          ? {
              [labelHandle.id]: {
                x: tinyLabel.x / plane.width,
                y: tinyLabel.y / plane.height,
              },
            }
          : {}),
      },
    },
    segments: f.scene.segments,
    time: 6,
    plane,
    density: { width: 0.5, height: 0.5 },
    fps: 30,
  })!;
  expect(tinyPlanned.plan.sceneScale).toEqual({ x: 1 / 8192, y: 1 / 8192 });
  expect(tinyPlanned.plan.dimensions.width).toBeLessThanOrEqual(1_000_000);
  expect(tinyPlanned.plan.dimensions.height).toBeLessThanOrEqual(1_000_000);
  expect(
    parseRuntimeAnimationFrame(
      {
        width: tinyPlanned.plan.dimensions.width,
        height: tinyPlanned.plan.dimensions.height,
        inputFrames: {},
        controls: tinyPlanned.plan.controls,
        sceneScale: tinyPlanned.plan.sceneScale,
        duration: tinyPlanned.plan.duration,
        time: tinyPlanned.plan.time,
        progress: tinyPlanned.plan.progress,
        fps: tinyPlanned.plan.fps,
        frameIndex: tinyPlanned.plan.frameIndex,
      },
      document
    )
  ).not.toBeNull();
});

it('preserves documents, executor initialization, and warm cancellation on empty batches', async () => {
  const f = await fixture(['title', 'frame']);
  f.scene.lane.instances[1]!.start = 9;
  f.scene.lane.instances[1]!.end = 10;
  const context = {};
  vi.stubGlobal('ImageBitmap', class {});
  let contextReads = 0;
  const executor: EffectRuntimeSandboxExecutor = {
    maximumGpuFramesInFlight: 2,
    get gpuFrameReuseContext() {
      contextReads++;
      return context;
    },
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    dispose: vi.fn(),
  };
  const warm: EffectRuntimeSandboxExecutor = {
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(() => new Promise<EffectRuntimeGpuPlanResult>(() => {})),
    dispose: vi.fn(),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
    createWarmExecutor: vi.fn(() => warm),
  });
  try {
    expect(renderer.maximumInFlight).toBe(1);
    const empty = await renderer.prepareGpu(0.5, density, 30, f.deps.signal);
    expect(renderer.maximumInFlight).toBe(2);
    expect(empty.independent).toBe(true);
    expect(empty.entries).toEqual([]);
    expect(contextReads).toBe(0);
    const borrow = empty.retain();
    borrow.release();
    empty.release();
    expect(() => empty.retain()).toThrow('Annotation GPU batch is released.');

    const active = await renderer.prepareGpu(6, density, 30, f.deps.signal);
    expect(active.entries).toHaveLength(1);
    const readsAfterActive = contextReads;
    expect(readsAfterActive).toBeGreaterThan(0);

    const siblingEmpty = await renderer.prepareGpu(0.5, density, 30, f.deps.signal);
    expect(contextReads).toBe(readsAfterActive);
    siblingEmpty.release();
    active.release();

    renderer.warmUpcomingGpu({
      time: 8.1,
      fps: 30,
      context: {},
      signal: f.deps.signal,
      densityAt: () => density,
      prepare: vi.fn(),
    });
    const readsBeforePastEnd = contextReads;
    const pastEnd = await renderer.prepareGpu(11, density, 30, f.deps.signal);
    expect(warm.dispose).toHaveBeenCalledOnce();
    expect(contextReads).toBe(readsBeforePastEnd);
    pastEnd.release();
  } finally {
    renderer.dispose();
    vi.unstubAllGlobals();
  }
});

it('prepares an upcoming model on the current GPU executor and renders at the actual play time', async () => {
  await checkModelPreparation(await fixture());
});

it('prepares the model before a transparent opening without rasterizing the empty frame', async () => {
  await checkModelPreparation(await sparseShapeFixture(12), true);
});

async function checkModelPreparation(f: Awaited<ReturnType<typeof fixture>>, emptyStart = false) {
  vi.stubGlobal('ImageBitmap', class {});
  const modelPreparationContext = {};
  const foreground = {
    ...f.executor,
    modelPreparationContext,
    gpuFrameReuseContext: modelPreparationContext,
    observeModelUses: vi.fn<NonNullable<EffectRuntimeSandboxExecutor['observeModelUses']>>(),
    verifyModelInputs: vi.fn<NonNullable<EffectRuntimeSandboxExecutor['verifyModelInputs']>>(
      async (request) => ({
        requestId: request.requestId,
        sequenceId: request.sequenceId,
        effectInstanceId: request.effectInstanceId,
        snapshotId: request.snapshotId,
        acknowledged: {
          documentId: request.documentRef.id,
          assetSelectionId: request.assetSelectionRef.id,
        },
        kind: 'model-inputs-verified',
      })
    ),
    prepareModel: vi.fn<NonNullable<EffectRuntimeSandboxExecutor['prepareModel']>>(
      async (request) => ({
        requestId: request.requestId,
        sequenceId: request.sequenceId,
        effectInstanceId: request.effectInstanceId,
        snapshotId: request.snapshotId,
        acknowledged: {
          documentId: request.documentRef.id,
          assetSelectionId: request.assetSelectionRef.id,
        },
        kind: 'model-ready',
      })
    ),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const createWarmExecutor = vi.fn();
  const scheduler = createReviewFramePreparationScheduler((turn) => turn());
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor,
    scheduler,
  });
  const signal = f.deps.signal;
  const context = {};
  const args = { time: 1.5, fps: 30, context, signal, densityAt: () => density, prepare: vi.fn() };
  try {
    (await renderer.prepareGpu(args.time, density, 30, signal)).release();
    renderer.warmUpcomingGpu(args);
    await vi.waitFor(() => expect(foreground.verifyModelInputs).toHaveBeenCalledOnce());
    const uses = foreground.observeModelUses.mock.lastCall![0];
    expect(uses.uses).toEqual([
      { effectInstanceId: f.scene.lane.instances[0]!.id, start: 2, end: 10 },
    ]);
    scheduler.observe(1.8);
    expect(uses.observedTime()).toBe(1.8);
    scheduler.observe(1.2);
    expect(uses.observedTime()).toBe(1.2);
    expect(foreground.prepareModel).not.toHaveBeenCalled();
    const playing = { ...args, preparationSignal: new AbortController().signal };
    renderer.warmUpcomingGpu(playing);
    await vi.waitFor(() => expect(foreground.prepareModel).toHaveBeenCalledOnce());
    renderer.warmUpcomingGpu({ ...playing, time: 1.8 });
    expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
    expect(createWarmExecutor).not.toHaveBeenCalled();
    const [model] = foreground.prepareModel.mock.calls[0]!;
    expect(model).toMatchObject({
      effectInstanceId: f.scene.lane.instances[0]!.id,
      documentRef: { id: f.scene.snapshots[0]!.sha256 },
      progress: 0,
      inputFrames: {},
    });
    if (emptyStart) {
      const initial = await renderer.prepareGpu(2, density, 30, signal);
      expect(initial.entries).toHaveLength(0);
      initial.release();
      expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
    }
    const playTime = 2.5;
    const frame = await renderer.prepareGpu(playTime, density, 30, signal);
    try {
      expect(frame.entries).toHaveLength(1);
      expect(foreground.prepareGpuFrame).toHaveBeenCalledOnce();
      expect(foreground.prepareModel).toHaveBeenCalledOnce();
      const request = foreground.prepareGpuFrame.mock.calls[0]![0];
      expect(request.documentRef).toEqual(model.documentRef);
      expect(request.time).toBe(renderer.describe(playTime, density, 30)[0]!.plan.time);
      expect(request.time).toBeGreaterThan(model.time);
    } finally {
      frame.release();
    }
  } finally {
    renderer.dispose();
  }
}

it('keeps adoption and warm speculation monotonic until the playback clock resets', async () => {
  const f = await fixture(['title', 'frame']);
  f.scene.lane.instances[0]!.start = 2;
  f.scene.lane.instances[0]!.end = 3;
  f.scene.lane.instances[1]!.start = 5;
  f.scene.lane.instances[1]!.end = 8;
  const executor: EffectRuntimeSandboxExecutor = {
    maximumGpuFramesInFlight: 2,
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    dispose: vi.fn(),
  };
  const warmExecutors: EffectRuntimeSandboxExecutor[] = [];
  let latestCanAdopt: EffectRuntimeWarmAdoptionGate | undefined;
  const createWarmExecutor = vi.fn((_primary, canAdopt?: EffectRuntimeWarmAdoptionGate) => {
    latestCanAdopt = canAdopt;
    const isolated: EffectRuntimeSandboxExecutor = {
      renderFrame: vi.fn(),
      prepareGpuFrame: vi.fn(() => new Promise<EffectRuntimeGpuPlanResult>(() => {})),
      dispose: vi.fn(),
    };
    warmExecutors.push(isolated);
    return isolated;
  });
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
    createWarmExecutor,
  });
  const warmContext = {};
  try {
    renderer.warmUpcomingGpu({
      time: 1.5,
      fps: 30,
      context: warmContext,
      signal: f.deps.signal,
      densityAt: () => density,
      prepare: vi.fn(),
    });
    expect(createWarmExecutor).toHaveBeenCalledTimes(1);
    const firstCanAdopt = latestCanAdopt!;
    const later = await renderer.prepareGpu(2.2, density, 30, f.deps.signal);
    expect(firstCanAdopt()).toBe(true);
    const olderEndpoint = await renderer.prepareGpu(1.9, density, 30, f.deps.signal);
    expect(firstCanAdopt()).toBe(true);
    later.release();
    olderEndpoint.release();

    renderer.warmUpcomingGpu({
      time: 3.5,
      fps: 30,
      context: warmContext,
      signal: f.deps.signal,
      densityAt: () => density,
      prepare: vi.fn(),
    });
    expect(createWarmExecutor).toHaveBeenCalledTimes(2);
    const secondWarm = warmExecutors[1]!;
    renderer.warmUpcomingGpu({
      time: 2.5,
      fps: 30,
      context: warmContext,
      signal: f.deps.signal,
      densityAt: () => density,
      prepare: vi.fn(),
    });
    expect(secondWarm.dispose).not.toHaveBeenCalled();
    expect(createWarmExecutor).toHaveBeenCalledTimes(2);

    renderer.cancelWarm(true);
    expect(secondWarm.dispose).toHaveBeenCalledOnce();
    renderer.warmUpcomingGpu({
      time: 0.5,
      fps: 30,
      context: warmContext,
      signal: f.deps.signal,
      densityAt: () => ({
        content: { width: 2, height: 2 },
        viewport: { width: 2, height: 2 },
      }),
      prepare: vi.fn(),
    });
    expect(createWarmExecutor).toHaveBeenCalledTimes(3);
  } finally {
    renderer.dispose();
  }
});

it('waits for the resident model and raster headroom instead of creating a cold exact executor', async () => {
  const f = await fixture();
  const physical = Promise.withResolvers<void>();
  let resident = false;
  let headroom = false;
  const borrowed = {
    ...f.executor,
    dispose: vi.fn(),
    maximumWarmFrames: 4 as const,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => {
      await physical.promise;
      return f.success(request);
    }),
  };
  const foreground = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    borrowResidentFrameExecutor: vi.fn<
      NonNullable<EffectRuntimeSandboxExecutor['borrowResidentFrameExecutor']>
    >((_requests, admit) => (resident && admit() ? borrowed : undefined)),
  };
  const createWarmExecutor = vi.fn();
  const turns: (() => void)[] = [];
  const scheduler = createReviewFramePreparationScheduler(
    (turn) => turns.push(turn),
    undefined,
    () => headroom
  );
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor,
    scheduler,
  });
  const signal = f.deps.signal;
  const time = 3;
  try {
    (await renderer.prepareGpu(2.4, density, 30, signal)).release();
    foreground.prepareGpuFrame.mockClear();
    renderer.warmUpcomingGpu({
      time: 2.4,
      fps: 30,
      context: {},
      signal,
      densityAt: () => density,
      prepare: vi.fn(),
      cutInputs: { cut: {}, mapRevision: 1, samples: [{ time, firstUse: 2.8 }] },
    });
    turns.shift()?.();
    expect(foreground.borrowResidentFrameExecutor).not.toHaveBeenCalled();
    headroom = true;
    scheduler.retry();
    turns.shift()?.();
    await vi.waitFor(() => expect(turns.length).toBeGreaterThan(0));
    turns.shift()?.();
    expect(foreground.borrowResidentFrameExecutor).toHaveBeenCalledOnce();
    expect(borrowed.prepareGpuFrame).not.toHaveBeenCalled();
    expect(createWarmExecutor).not.toHaveBeenCalled();
    resident = true;
    scheduler.retry();
    turns.shift()?.();
    await vi.waitFor(() => expect(borrowed.prepareGpuFrame).toHaveBeenCalledOnce());
    const required = renderer.prepareGpu(time, density, 30, signal);
    expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
    physical.resolve();
    const visible = await required;
    visible.release();
    await vi.waitFor(() => expect(borrowed.dispose).toHaveBeenCalledOnce());
    expect(borrowed.prepareGpuFrame).toHaveBeenCalledOnce();
    expect(borrowed.prepareGpuFrame.mock.calls[0]![0].time).toBeCloseTo(1);
    const batch = renderer.borrowReadyCutGpu(time, density, 30);
    expect(batch?.entries).toHaveLength(1);
    batch?.release();
    expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
    expect(createWarmExecutor).not.toHaveBeenCalled();
  } finally {
    physical.resolve();
    renderer.dispose();
  }
});

it.each([false, true])('bounds speculative model work during playback (%s)', async (playback) => {
  const f = await fixture(['title', 'frame']);
  f.scene.lane.instances[1]!.start = 5;
  for (let index = 0; index < 9; index++)
    f.scene.lane.instances.push({
      ...f.scene.lane.instances[1]!,
      id: `future-${index}`,
      start: 6 + index * 0.25,
    });
  const prepared: string[] = [];
  const foreground = {
    ...f.executor,
    modelPreparationContext: {},
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
    verifyModelInputs: vi.fn<NonNullable<EffectRuntimeSandboxExecutor['verifyModelInputs']>>(
      async (request) => ({
        requestId: request.requestId,
        sequenceId: request.sequenceId,
        effectInstanceId: request.effectInstanceId,
        snapshotId: request.snapshotId,
        acknowledged: {
          documentId: request.documentRef.id,
          assetSelectionId: request.assetSelectionRef.id,
        },
        kind: 'model-inputs-verified',
      })
    ),
    prepareModel: vi.fn<NonNullable<EffectRuntimeSandboxExecutor['prepareModel']>>(
      async (request, _signal, schedule) => {
        prepared.push(`${request.effectInstanceId}:${schedule?.firstUse}`);
        return {
          requestId: request.requestId,
          sequenceId: request.sequenceId,
          effectInstanceId: request.effectInstanceId,
          snapshotId: request.snapshotId,
          acknowledged: {
            documentId: request.documentRef.id,
            assetSelectionId: request.assetSelectionRef.id,
          },
          kind: 'model-ready',
        };
      }
    ),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => foreground,
    createWarmExecutor: vi.fn(),
  });
  const signal = f.deps.signal;
  try {
    (await renderer.prepareGpu(1.5, density, 30, signal)).release();
    const measurements: string[] = [];
    const request = {
      time: 1.5,
      fps: 30,
      context: {},
      signal,
      preparationSignal: signal,
      playback,
      performanceObserver: (phase: string) => (outcome: string) =>
        measurements.push(`${phase}:${outcome}`),
      modelSamples: [{ time: 5, firstUse: 4.5 }],
      densityAt: () => density,
      prepare: vi.fn(),
    };
    renderer.warmUpcomingGpu(request);
    const expected = [
      'instance-title:2',
      'instance-frame:4.5',
      ...Array.from(
        { length: playback ? 0 : 6 },
        (_, index) => `future-${index}:${6 + index * 0.25}`
      ),
    ];
    await vi.waitFor(() => expect([...prepared].sort()).toEqual(expected.sort()));
    await vi.waitFor(() =>
      expect(measurements).toEqual(expected.map(() => 'annotationModel:completed'))
    );
    if (playback) {
      renderer.warmUpcomingGpu({ ...request, time: 3 });
      await vi.waitFor(() => expect(prepared).toContain('future-0:6'));
      expect(prepared).not.toContain('future-8:8');
    }
    expect(foreground.verifyModelInputs).not.toHaveBeenCalled();
    expect(foreground.prepareGpuFrame).not.toHaveBeenCalled();
  } finally {
    renderer.dispose();
  }
});

it('consumes the exact accepted GPU input without repeating a non-cacheable physical batch', async () => {
  const f = await fixture();
  vi.stubGlobal(
    'ImageBitmap',
    class {
      static [Symbol.hasInstance](value: unknown) {
        return f.bitmaps.some((bitmap) => bitmap === value);
      }
    }
  );
  const gate = Promise.withResolvers<void>();
  const executor = {
    ...f.executor,
    maximumGpuFramesInFlight: 2 as const,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => {
      await gate.promise;
      return f.success(request);
    }),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
  });
  const input = { time: 6, firstUse: 6, density, fps: 30 };
  const scope = renderer.createGpuFrameInputs([input], f.deps.signal)!;
  try {
    await vi.waitFor(() => expect(executor.prepareGpuFrame).toHaveBeenCalledOnce());
    const required = scope.prepareGpu(6, density, 30, f.deps.signal);
    gate.resolve();
    await scope.ready;
    const first = await required;
    const second = await scope.prepareGpu(6, density, 30, f.deps.signal);
    expect(executor.prepareGpuFrame).toHaveBeenCalledOnce();
    expect(first.entries[0]?.source).toBe(second.entries[0]?.source);
    first.release();
    second.release();
    expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    await scope.release();
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  } finally {
    gate.resolve();
    await scope.release();
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(f.managed()).toBe(0);
});

it('admits frame input scopes at the physical capacity and retires each before admitting the next', async () => {
  const f = await fixture();
  vi.stubGlobal(
    'ImageBitmap',
    class {
      static [Symbol.hasInstance](value: unknown) {
        return f.bitmaps.some((bitmap) => bitmap === value);
      }
    }
  );
  const executor = {
    ...f.executor,
    maximumGpuFramesInFlight: 2 as const,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
  });
  const begin = (time: number) =>
    renderer.createGpuFrameInputs([{ time, firstUse: time, density, fps: 30 }], f.deps.signal)!;
  const first = begin(6),
    second = begin(7),
    third = begin(8);
  try {
    await Promise.all([first.ready, second.ready]);
    expect(executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
    const view = await first.prepareGpu(6, density, 30, f.deps.signal);
    const held = view.retain();
    view.release();
    const retire = first.release();
    let retired = false;
    void retire.then(() => {
      retired = true;
    });
    try {
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      expect(retired).toBe(false);
      expect(executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
      expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
    } finally {
      held.release();
    }
    await retire;
    await third.ready;
    expect(executor.prepareGpuFrame).toHaveBeenCalledTimes(3);
    expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  } finally {
    await Promise.all([first.release(), second.release(), third.release()]);
    renderer.dispose();
    vi.unstubAllGlobals();
  }
  expect(f.managed()).toBe(0);
});

it('preserves the first physical input failure for the required consumer', async () => {
  const f = await fixture();
  const executor = {
    ...f.executor,
    maximumGpuFramesInFlight: 2 as const,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) =>
      createEffectRuntimeFailure(request, 'crashed')
    ),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
  });
  const scope = renderer.createGpuFrameInputs(
    [{ time: 6, firstUse: 6, density, fps: 30 }],
    f.deps.signal
  )!;
  try {
    await scope.ready;
    await expect(scope.prepareGpu(6, density, 30, f.deps.signal)).rejects.toMatchObject({
      code: 'crashed',
    });
    expect(executor.prepareGpuFrame).toHaveBeenCalledOnce();
  } finally {
    await scope.release();
    renderer.dispose();
  }
});

it('does not admit another frame while a canceled physical input is still settling', async () => {
  const f = await fixture();
  const pending = Promise.withResolvers<void>();
  const executor = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => {
      if (executor.prepareGpuFrame.mock.calls.length === 1) await pending.promise;
      return f.success(request);
    }),
  };
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => executor,
  });
  const begin = (time: number) =>
    renderer.createGpuFrameInputs([{ time, firstUse: time, density, fps: 30 }], f.deps.signal)!;
  const first = begin(6);
  const next = begin(7);
  try {
    await vi.waitFor(() => expect(executor.prepareGpuFrame).toHaveBeenCalledOnce());
    const retired = first.release();
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
    expect(executor.prepareGpuFrame).toHaveBeenCalledOnce();
    pending.resolve();
    await retired;
    await next.ready;
    expect(executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
    const batch = await next.prepareGpu(7, density, 30, f.deps.signal);
    batch.release();
  } finally {
    pending.resolve();
    await Promise.all([first.release(), next.release()]);
    renderer.dispose();
  }
});

it('keeps Lottie frame timing and playback tempo invariant when stretching an annotation clip', async () => {
  const f = await fixture(['title']);
  const snapshot = f.scene.snapshots[0]!;
  const document = f.documents.get(snapshot.id)!;
  const documentDuration = animationRuntimeDuration(document);
  const segments = buildReviewTimeMap(25, []);
  const baseInstance = { ...f.scene.lane.instances[0]!, start: 2, end: 2 + documentDuration };
  const stretchedInstance = { ...baseInstance, end: 2 + documentDuration * 3 };

  const basePlan = planReviewAnnotationFrame({
    snapshot,
    document,
    instance: baseInstance,
    segments,
    time: 3,
    plane: f.scene.planes.content,
    density: density.content,
    fps: 30,
  })!;
  const stretchedPlan = planReviewAnnotationFrame({
    snapshot,
    document,
    instance: stretchedInstance,
    segments,
    time: 3,
    plane: f.scene.planes.content,
    density: density.content,
    fps: 30,
  })!;
  expect(stretchedPlan.plan.time).toBeCloseTo(basePlan.plan.time, 7);
  expect(stretchedPlan.plan.progress).toBeCloseTo(basePlan.plan.progress, 7);
  expect(stretchedPlan.plan.frameIndex).toBe(basePlan.plan.frameIndex);
  expect(stretchedPlan.plan.time).toBeCloseTo(1, 7);
  expect(stretchedPlan.plan.frameIndex).toBe(30);

  f.scene.segments = segments;
  f.scene.lane.instances = [stretchedInstance];
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  try {
    const first = await renderer.render(3, density, 30, f.deps.signal);
    try {
      const request = f.executor.renderFrame.mock.calls[0]![0];
      expect(request.time).toBeCloseTo(1, 7);
      expect(request.frameIndex).toBe(30);
      expect(
        parseRuntimeAnimationFrame(request as unknown as Record<string, unknown>, document)
      ).not.toBeNull();
    } finally {
      first.release();
    }

    const extended = await renderer.render(2 + documentDuration + 2, density, 30, f.deps.signal);
    try {
      const request = f.executor.renderFrame.mock.calls[1]![0];
      expect(
        parseRuntimeAnimationFrame(request as unknown as Record<string, unknown>, document)
      ).not.toBeNull();
    } finally {
      extended.release();
    }
  } finally {
    renderer.dispose();
  }
});

it('applies piecewise phase tempo in plan, live render, GPU prepare, and end-hold', async () => {
  const timingModule =
    (await import('../../features/video/review/annotation-effects/timing')) as Record<
      string,
      unknown
    >;
  const resolvePhaseTiming = timingModule['resolveReviewAnnotationPhaseTiming'] as
    | ((
        document: NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>,
        tempo: { enter?: number; hold?: number; exit?: number } | undefined,
        sourceDigest?: string
      ) =>
        | {
            enterEnd: number;
            exitStart: number;
            tempo?: { enter?: number; hold?: number; exit?: number };
          }
        | undefined)
    | undefined;
  const sampleWithPhase = timingModule['sampleReviewAnnotationEffect'] as (
    projection: ReturnType<typeof projectReviewAnnotationEffect>,
    documentDuration: number,
    globalResultTime: number,
    phaseTiming?: {
      enterEnd: number;
      exitStart: number;
      tempo?: { enter?: number; hold?: number; exit?: number };
    }
  ) => { time: number; progress: number; playbackRate: number } | null;
  expect(typeof resolvePhaseTiming).toBe('function');

  const f = await fixture(['title']);
  const snapshot = f.scene.snapshots[0]!;
  const document = f.documents.get(snapshot.id)!;
  const documentDuration = animationRuntimeDuration(document);
  const tempo = { enter: 2, hold: 0.5, exit: 4 };
  const phaseTiming = resolvePhaseTiming!(document, tempo, snapshot.sha256);
  expect(phaseTiming).toBeDefined();

  const segments = buildReviewTimeMap(25, []);
  const pacedInstance = {
    ...f.scene.lane.instances[0]!,
    start: 2,
    end: 14,
    phaseTempo: tempo,
  } as ReviewAnnotationScene['lane']['instances'][number];
  const projection = projectReviewAnnotationEffect(pacedInstance, segments);

  const enterDuration = phaseTiming!.enterEnd / tempo.enter;
  const holdDuration = (phaseTiming!.exitStart - phaseTiming!.enterEnd) / tempo.hold;
  const exitDuration = (documentDuration - phaseTiming!.exitStart) / tempo.exit;
  const sampleTimes = [
    2 + enterDuration * 0.5,
    2 + enterDuration + holdDuration * 0.5,
    2 + enterDuration + holdDuration + exitDuration * 0.5,
    2 + enterDuration + holdDuration + exitDuration + 0.5,
  ];

  // Plan parity across enter, hold, exit, and end-hold, with no clip stretch past instance.end.
  for (const t of sampleTimes) {
    const expected = sampleWithPhase(projection, documentDuration, t, phaseTiming)!;
    const planned = planReviewAnnotationFrame({
      snapshot,
      document,
      instance: pacedInstance,
      segments,
      time: t,
      plane: f.scene.planes.content,
      density: density.content,
      fps: 30,
    })!;
    expect(planned.plan.time).toBeCloseTo(expected.time, 7);
    expect(planned.plan.progress).toBeCloseTo(expected.progress, 7);
    expect(planned.plan.frameIndex).toBe(Math.round(expected.time * 30));
  }
  expect(
    planReviewAnnotationFrame({
      snapshot,
      document,
      instance: pacedInstance,
      segments,
      time: 14,
      plane: f.scene.planes.content,
      density: density.content,
      fps: 30,
    })
  ).toBeNull();

  // Live render, GPU prepare, and live instance override all follow piecewise phase tempo without recreating executor.
  const gpuExecutor = {
    ...f.executor,
    prepareGpuFrame: vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request)),
  };
  f.scene.segments = segments;
  f.scene.lane.instances = [pacedInstance];
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: vi.fn(() => gpuExecutor),
  });
  try {
    const enterT = sampleTimes[0]!;
    const expectedEnter = sampleWithPhase(projection, documentDuration, enterT, phaseTiming)!;
    const batch = await renderer.render(enterT, density, 30, f.deps.signal);
    try {
      const request = f.executor.renderFrame.mock.calls[0]![0];
      expect(request.time).toBeCloseTo(expectedEnter.time, 7);
      expect(request.progress).toBeCloseTo(expectedEnter.progress, 7);
      expect(
        parseRuntimeAnimationFrame(request as unknown as Record<string, unknown>, document)
      ).not.toBeNull();
    } finally {
      batch.release();
    }

    const gpuBatch = await renderer.prepareGpu(sampleTimes[2]!, density, 30, f.deps.signal);
    try {
      const expectedExit = sampleWithPhase(
        projection,
        documentDuration,
        sampleTimes[2]!,
        phaseTiming
      )!;
      const gpuRequest = gpuExecutor.prepareGpuFrame.mock.calls[0]![0];
      expect(gpuRequest.time).toBeCloseTo(expectedExit.time, 7);
      expect(gpuRequest.progress).toBeCloseTo(expectedExit.progress, 7);
    } finally {
      gpuBatch.release();
    }

    // Live preview override with faster enter tempo updates frame time without recreating verified resources.
    const overrideTempo = { enter: 4, hold: 0.5, exit: 4 };
    const overrideTiming = resolvePhaseTiming!(document, overrideTempo, snapshot.sha256);
    const expectedOverride = sampleWithPhase(projection, documentDuration, enterT, overrideTiming)!;
    const overridden = await renderer.render(enterT, density, 30, f.deps.signal, [
      {
        ...pacedInstance,
        phaseTempo: overrideTempo,
      } as ReviewAnnotationScene['lane']['instances'][number],
    ]);
    try {
      const overrideRequest = f.executor.renderFrame.mock.calls[1]![0];
      expect(overrideRequest.time).toBeCloseTo(expectedOverride.time, 7);
      expect(overrideRequest.time).not.toBeCloseTo(expectedEnter.time, 3);
    } finally {
      overridden.release();
    }
  } finally {
    renderer.dispose();
  }
});

it('keeps piecewise phase tempo across cuts, speed, and freeze in renderer planning and execution', async () => {
  const timingModule =
    (await import('../../features/video/review/annotation-effects/timing')) as Record<
      string,
      unknown
    >;
  const resolvePhaseTiming = timingModule['resolveReviewAnnotationPhaseTiming'] as
    | ((
        document: NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>,
        tempo: { enter?: number; hold?: number; exit?: number } | undefined,
        sourceDigest?: string
      ) =>
        | {
            enterEnd: number;
            exitStart: number;
            tempo?: { enter?: number; hold?: number; exit?: number };
          }
        | undefined)
    | undefined;
  const sampleWithPhase = timingModule['sampleReviewAnnotationEffect'] as (
    projection: ReturnType<typeof projectReviewAnnotationEffect>,
    documentDuration: number,
    globalResultTime: number,
    phaseTiming?: {
      enterEnd: number;
      exitStart: number;
      tempo?: { enter?: number; hold?: number; exit?: number };
    }
  ) => { time: number; progress: number; playbackRate: number } | null;
  expect(typeof resolvePhaseTiming).toBe('function');

  const f = await fixture(['title']);
  const snapshot = f.scene.snapshots[0]!;
  const document = f.documents.get(snapshot.id)!;
  const documentDuration = animationRuntimeDuration(document);
  const tempo = { enter: 0.5, hold: 2, exit: 2 };
  const phaseTiming = resolvePhaseTiming!(document, tempo, snapshot.sha256);
  expect(phaseTiming).toBeDefined();

  f.scene.segments = buildReviewTimeMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
    },
    { id: 'cut', kind: 'cut', start: 4, end: 6, requestedStart: 4, requestedEnd: 6 },
    {
      id: 'speed',
      kind: 'speed',
      start: 6,
      end: 10,
      requestedStart: 6,
      requestedEnd: 10,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const pacedInstance = {
    ...f.scene.lane.instances[0]!,
    start: 1,
    end: 11,
    phaseTempo: tempo,
  } as ReviewAnnotationScene['lane']['instances'][number];
  f.scene.lane.instances = [pacedInstance];

  const projection = projectReviewAnnotationEffect(pacedInstance, f.scene.segments);
  const renderer = await createReviewAnnotationRenderer(f.scene, f.deps);
  try {
    for (const [index, t] of [2.5, 4.5, 5.25, 6.5].entries()) {
      const expected = sampleWithPhase(projection, documentDuration, t, phaseTiming)!;
      const frame = await renderer.render(t, density, 30, f.deps.signal);
      try {
        const request = f.executor.renderFrame.mock.calls[index]![0];
        expect(request.time).toBeCloseTo(expected.time, 7);
        expect(request.progress).toBeCloseTo(expected.progress, 7);
      } finally {
        frame.release();
      }
    }
  } finally {
    renderer.dispose();
  }
});

async function sparseShapeFixture(firstFrame: number) {
  const f = await fixture(['frame']);
  const layer = (ind: number, ip: number, op: number) => ({
    ty: 4,
    ind,
    ip,
    op,
    st: 0,
    sr: 1,
    ks: { o: { a: 0, k: 100 } },
    shapes: [],
  });
  const source = JSON.stringify({
    format: 'sniptale-animation',
    version: 1,
    id: 'sparse',
    label: { en: 'Sparse' },
    controls: [],
    bindings: [],
    resources: [],
    animation: {
      v: '5.12.2',
      w: 100,
      h: 100,
      ip: 0,
      op: 240,
      fr: 30,
      layers: [layer(1, 90, 120), layer(2, firstFrame, 30)],
    },
  });
  const sha256 = createHash('sha256').update(source).digest('hex');
  const id = 'effect:' + sha256;
  Object.assign(f.scene.snapshots[0]!, {
    id,
    documentId: 'sparse',
    source,
    sha256,
    retainedByteLength: source.length,
  });
  const instance = f.scene.lane.instances[0]!;
  instance.snapshotId = id;
  instance.controls = {};
  delete instance.anchors;
  return f;
}

it('omits empty shape intervals and restores the active layer at both edges after a seek', async () => {
  const f = await sparseShapeFixture(0);
  const prepareGpuFrame = vi.fn(async (request: EffectRuntimeRenderCommand) => f.success(request));
  const renderer = await createReviewAnnotationRenderer(f.scene, {
    ...f.deps,
    createExecutor: () => ({ ...f.executor, prepareGpuFrame }),
  });
  try {
    for (const [at, n] of [
      [3, 0],
      [4, 0],
      [5, 1],
      [6, 0],
      [2.9, 1],
      [3, 0],
    ] as const) {
      const batch = await renderer.render(at, density, 30, f.deps.signal);
      expect(batch.entries).toHaveLength(n);
      batch.release();
      const gpu = await renderer.prepareGpu(at, density, 30, f.deps.signal);
      expect(gpu.entries).toHaveLength(n);
      gpu.release();
    }
    expect(prepareGpuFrame).toHaveBeenCalledTimes(2);
    expect(f.executor.renderFrame).toHaveBeenCalledTimes(2);
  } finally {
    renderer.dispose();
  }
});
