import * as runtimeAnimation from '../../../../../contracts/effect-runtime/animation';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEffectControlValues } from '@sniptale/runtime-contracts/effect-controls';
import { resolveAnimationObjectRenderBounds } from '@sniptale/runtime-contracts/animation-template';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  parseRuntimeAnimationDocument,
  parseRuntimeAnimationFrame,
} from '../../../../../contracts/effect-runtime/animation';
import { createEffectRuntimeFailure } from '../../../../../contracts/effect-runtime/identity';
import type {
  EffectRuntimeRenderCommand,
  EffectRuntimeSceneResult,
} from '../../../../../contracts/effect-runtime/types';
import { createEffectRuntimeGpuFrameReuse } from './gpu-frame-reuse';
import { createEffectRuntimeGpuFrameLedger } from './resource-limits';
import type { EffectRuntimeFramePlan } from './types';

class Bitmap implements ImageBitmap {
  private closed = false;
  close = vi.fn(() => {
    this.closed = true;
  });
  constructor(
    private readonly w = 8,
    private readonly h = 8
  ) {}
  get width() {
    return this.closed ? 0 : this.w;
  }
  get height() {
    return this.closed ? 0 : this.h;
  }
}
const template = {
  format: 'sniptale-animation',
  version: 1,
  id: 'frame-reuse',
  label: { en: 'Reuse' },
  controls: [],
  bindings: [],
  resources: [],
  animation: { v: '5.12.2', w: 8, h: 8, fr: 30, ip: 0, op: 60, assets: [], layers: [] },
};
const source = JSON.stringify(template);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function plan(time = 0, id = 'effect'): EffectRuntimeFramePlan {
  return {
    effectInstanceId: id,
    snapshotId: 'snapshot',
    documentSha256: digest(source),
    documentSource: source,
    assets: [],
    controls: {},
    dimensions: { width: 8, height: 8 },
    renderDimensions: { width: 8, height: 8 },
    duration: 2,
    fps: 60,
    frameIndex: Math.floor(time * 60),
    progress: time / 2,
    time,
    kind: 'standalone',
    target: { kind: 'scene', clipId: id },
  };
}
function reply(request: EffectRuntimeRenderCommand, bitmap: Bitmap): EffectRuntimeSceneResult {
  return {
    kind: 'frame',
    requestId: request.requestId,
    sequenceId: request.sequenceId,
    effectInstanceId: request.effectInstanceId,
    snapshotId: request.snapshotId,
    width: bitmap.width,
    height: bitmap.height,
    bitmap,
    acknowledged: {
      documentId: request.documentRef.id,
      assetSelectionId: request.assetSelectionRef.id,
    },
  };
}
const owners: ReturnType<typeof createEffectRuntimeGpuFrameReuse>[] = [];
beforeEach(() => vi.stubGlobal('ImageBitmap', Bitmap));
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
  vi.unstubAllGlobals();
});
function fixture(enabled = true) {
  const owner = createEffectRuntimeGpuFrameReuse();
  owners.push(owner);
  const ledger = createEffectRuntimeGpuFrameLedger(undefined, 2);
  const bitmaps: Bitmap[] = [];
  let context: object | undefined = enabled ? {} : undefined;
  let disposed = false;
  const executor = {
    get gpuFrameReuseContext() {
      return context;
    },
    maximumConcurrentPreparationRequests: 2 as const,
    renderFrame: vi.fn(),
    prepareGpuFrame: vi.fn(
      async (
        request: EffectRuntimeRenderCommand,
        _signal?: AbortSignal
      ): Promise<EffectRuntimeSceneResult> => {
        if (disposed) return createEffectRuntimeFailure(request, 'crashed');
        const payload = await request.materializeImmutablePayloads();
        const document = parseRuntimeAnimationDocument(JSON.parse(payload.documentSource));
        if (!document || !parseRuntimeAnimationFrame({ ...request }, document))
          return createEffectRuntimeFailure(request, 'inputRejected');
        const bitmap = new Bitmap(request.renderWidth, request.renderHeight);
        bitmaps.push(bitmap);
        return reply(request, bitmap);
      }
    ),
    dispose() {
      disposed = true;
      context = undefined;
    },
  };
  const prepare = (p = plan(), signal?: AbortSignal) =>
    owner.prepare({ executor, ledger, plans: [p], ...(signal ? { signal } : {}) });
  return {
    owner,
    ledger,
    executor,
    bitmaps,
    prepare,
    rotate() {
      context = {};
    },
  };
}
function frame(map: Awaited<ReturnType<ReturnType<typeof fixture>['prepare']>>) {
  const result = map.values().next().value;
  if (!result) throw new Error('Expected prepared frame.');
  return result;
}
it('reuses a complete source frame across project ticks and returns current placement metadata', async () => {
  const f = fixture();
  const first = frame(await f.prepare(plan(0)));
  const next = {
    ...plan(0.01),
    snapshotId: 'updated',
    target: { kind: 'scene' as const, clipId: 'other' },
  };
  const second = frame(await f.prepare(next));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(1);
  expect(second.source).toBe(first.source);
  expect(second.target).toEqual(next.target);
  expect(second.snapshotId).toBe('updated');
  expect(second.rasterCache).toEqual(first.rasterCache);
  expect(second.rasterCache).toBeDefined();
  first.dispose();
  second.dispose();
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  f.owner.dispose();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});
it('keeps replaced contents alive until the last GPU lease returns', async () => {
  const f = fixture();
  const first = frame(await f.prepare());
  const lease = first.retain();
  first.dispose();
  const second = frame(await f.prepare(plan(0.04)));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
  expect(second.source).not.toBe(first.source);
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  lease.release();
  lease.release();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
  second.dispose();
  f.owner.dispose();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});
it('invalidates the physical raster and verified source without mutating outstanding views', async () => {
  const f = fixture();
  const first = frame(await f.prepare());
  const resized = frame(
    await f.prepare({ ...plan(0.01), renderDimensions: { width: 16, height: 8 } })
  );
  const changedSource = JSON.stringify({ ...template, id: 'replacement' });
  const changed = frame(
    await f.prepare({
      ...plan(0.02),
      documentSource: changedSource,
      documentSha256: digest(changedSource),
    })
  );
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(3);
  expect(resized.width).toBe(16);
  expect(first.width).toBe(8);
  first.dispose();
  resized.dispose();
  changed.dispose();
  f.owner.dispose();
  expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
});
it('does not bypass source integrity or complete frame/control validation on a would-be hit', async () => {
  const f = fixture();
  const first = frame(await f.prepare());
  await expect(f.prepare({ ...plan(0.01), controls: { foreign: 1 } })).rejects.toThrow();
  await expect(f.prepare({ ...plan(0.01), progress: 0.5 })).rejects.toThrow();
  const poisoned = JSON.stringify({ ...template, animation: { ...template.animation, fr: 60 } });
  await expect(f.prepare({ ...plan(0.01), documentSource: poisoned })).rejects.toThrow();
  expect(f.bitmaps).toHaveLength(1);
  first.dispose();
});
it('retires successful contents when the owned runtime context changes or is disposed', async () => {
  const f = fixture();
  const first = frame(await f.prepare());
  f.rotate();
  const second = frame(await f.prepare(plan(0.01)));
  expect(second.source).not.toBe(first.source);
  first.dispose();
  f.executor.dispose();
  await expect(f.prepare(plan(0.02))).rejects.toThrow();
  second.dispose();
  f.owner.dispose();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});
it('preserves uncached ownership for executors without an explicit reuse context', async () => {
  const f = fixture(false);
  const first = frame(await f.prepare());
  first.dispose();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
  const second = frame(await f.prepare(plan(0.01)));
  expect(first.rasterCache?.revision).toBe(first.source);
  expect(second.rasterCache?.revision).toBe(second.source);
  expect(second.rasterCache?.key).not.toBe(first.rasterCache?.key);
  second.dispose();
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
  expect(f.bitmaps[1]!.close).toHaveBeenCalledTimes(1);
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});
it('refuses an aborted cache hit while preserving valid completed contents', async () => {
  const f = fixture();
  const first = frame(await f.prepare());
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await expect(f.prepare(plan(0.01), controller.signal)).rejects.toThrow('cancelled');
  const next = frame(await f.prepare(plan(0.02)));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(1);
  first.dispose();
  next.dispose();
});
it.each([true, false])(
  'closes a delayed result after owner disposal (reuse %s)',
  async (enabled) => {
    const f = fixture(enabled);
    let complete: ((result: EffectRuntimeSceneResult) => void) | undefined;
    let started: ((request: EffectRuntimeRenderCommand) => void) | undefined;
    const gate = new Promise<EffectRuntimeRenderCommand>((resolve) => {
      started = resolve;
    });
    f.executor.prepareGpuFrame.mockImplementationOnce((request) => {
      started!(request);
      return new Promise((resolve) => {
        complete = resolve;
      });
    });
    const pending = f.prepare();
    const request = await gate;
    f.owner.dispose();
    const bitmap = new Bitmap();
    complete!(reply(request, bitmap));
    await expect(pending).rejects.toThrow();
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
  }
);

it('closes fresh contents after the runtime generation retires during preparation', async () => {
  const f = fixture();
  f.executor.prepareGpuFrame.mockImplementationOnce(async (request) => {
    f.rotate();
    const bitmap = new Bitmap();
    f.bitmaps.push(bitmap);
    return reply(request, bitmap);
  });
  await expect(f.prepare()).rejects.toThrow('CONTEXT_RETIRED');
  expect(f.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('rejects a late result from a different previous executor without retiring the current contents', async () => {
  const first = fixture();
  const second = fixture();
  let complete: ((result: EffectRuntimeSceneResult) => void) | undefined;
  let started: ((request: EffectRuntimeRenderCommand) => void) | undefined;
  const gate = new Promise<EffectRuntimeRenderCommand>((resolve) => {
    started = resolve;
  });
  first.executor.prepareGpuFrame.mockImplementationOnce((request) => {
    started!(request);
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  const old = first.prepare();
  const command = await gate;
  const current = frame(
    await first.owner.prepare({ executor: second.executor, ledger: first.ledger, plans: [plan()] })
  );
  const bitmap = new Bitmap();
  complete!(reply(command, bitmap));
  await expect(old).rejects.toThrow('CONTEXT_RETIRED');
  expect(bitmap.close).toHaveBeenCalledTimes(1);
  expect(second.bitmaps[0]!.width).toBe(8);
  current.dispose();
  first.owner.dispose();
  expect(first.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('evicts completed contents at the byte budget without closing outstanding GPU readers', async () => {
  const f = fixture();
  const plans = Array.from({ length: 4 }, (_, index) => ({
    ...plan(0, `large-${index}`),
    renderDimensions: { width: 3840, height: 2160 },
  }));
  const batch = await f.owner.prepare({ executor: f.executor, ledger: f.ledger, plans });
  const leases = [...batch.values()].map((item) => {
    const lease = item.retain();
    item.dispose();
    return lease;
  });
  const next = frame(await f.prepare({ ...plans[0]!, effectInstanceId: 'overflow' }));
  expect(f.bitmaps).toHaveLength(5);
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  leases[0]!.release();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
  next.dispose();
  f.owner.dispose();
  for (const lease of leases) lease.release();
  expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('bounds retained entries while preserving live views from an evicted entry', async () => {
  const f = fixture();
  const plans = Array.from({ length: 64 }, (_, index) => plan(0, `small-${index}`));
  const batch = await f.owner.prepare({ executor: f.executor, ledger: f.ledger, plans });
  const extra = frame(await f.prepare(plan(0, 'overflow')));
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  batch.get('small-0')!.dispose();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
  for (const item of batch.values()) item.dispose();
  extra.dispose();
  f.owner.dispose();
  expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('shares one physical canonical raster while cancelling only the departed consumer', async () => {
  const f = fixture();
  const started = Promise.withResolvers<EffectRuntimeRenderCommand>();
  const held = Promise.withResolvers<EffectRuntimeSceneResult>();
  const original = new Bitmap();
  const unexpected = new Bitmap();
  f.executor.prepareGpuFrame.mockImplementationOnce((request) => {
    started.resolve(request);
    return held.promise;
  });
  f.executor.prepareGpuFrame.mockImplementation(async (request) => reply(request, unexpected));
  const controller = new AbortController();
  const cancelled = f.prepare(plan(), controller.signal);
  const rejected = expect(cancelled).rejects.toThrow();
  const command = await started.promise;
  const verified = Promise.withResolvers<void>();
  const parse = runtimeAnimation.parseRuntimeAnimationFrame;
  const validation = vi
    .spyOn(runtimeAnimation, 'parseRuntimeAnimationFrame')
    .mockImplementationOnce((value, document) => {
      const result = parse(value, document);
      verified.resolve();
      return result;
    });
  const successful = f.prepare(plan(0.01));
  try {
    await verified.promise;
    await Promise.resolve();
    controller.abort();
    held.resolve(reply(command, original));
    const surviving = frame(await successful);
    await rejected;
    expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(1);
    expect(surviving.source).toBe(original);
    expect(original.close).not.toHaveBeenCalled();
    const hit = frame(await f.prepare(plan(0.02)));
    expect(hit.source).toBe(surviving.source);
    surviving.dispose();
    hit.dispose();
    f.owner.dispose();
    expect(original.close).toHaveBeenCalledOnce();
    expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
  } finally {
    held.resolve(reply(command, original));
    validation.mockRestore();
  }
});

it('keeps identical Lottie hold pixels while rendering the authored entrance and exit', async () => {
  const f = fixture();
  const animationSource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const document = parseRuntimeAnimationDocument(JSON.parse(animationSource));
  if (!document) throw new Error('Invalid animation fixture.');
  const controls = parseEffectControlValues(
    document,
    Object.fromEntries(document.controls.map((control) => [control.id, control.defaultValue]))
  );
  if (!controls) throw new Error('Invalid control fixture.');
  const bounds = resolveAnimationObjectRenderBounds(document, controls);
  const input = (time: number): EffectRuntimeFramePlan => ({
    ...plan(time),
    documentSource: animationSource,
    documentSha256: digest(animationSource),
    controls,
    dimensions: { width: bounds.width, height: bounds.height },
    renderDimensions: { width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) },
    duration: 3,
    progress: time / 3,
  });
  const views: ReturnType<typeof frame>[] = [];
  try {
    const first = frame(await f.prepare(input(0.3)));
    views.push(first);
    const held = frame(await f.prepare(input(0.6)));
    views.push(held);
    expect(held.source).toBe(first.source);
    expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(1);
    const edited = frame(
      await f.prepare({ ...input(0.7), controls: { ...controls, opacity: 50 } })
    );
    views.push(edited);
    expect(edited.source).not.toBe(first.source);
    const undone = frame(await f.prepare(input(0.8)));
    views.push(undone);
    expect(undone.source).not.toBe(edited.source);
    expect(undone.source).toBe(first.source);
    const retained = frame(await f.prepare(input(1.2)));
    views.push(retained);
    expect(retained.source).toBe(undone.source);
    const exit = frame(await f.prepare(input(2.8)));
    views.push(exit);
    expect(exit.source).not.toBe(first.source);
    const entrance = frame(await f.prepare(input(0.05)));
    views.push(entrance);
    expect(entrance.source).not.toBe(first.source);
    expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(4);
  } finally {
    for (const view of views) view.dispose();
    f.owner.dispose();
  }
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
  expect(f.bitmaps.every((bitmap) => bitmap.close.mock.calls.length === 1)).toBe(true);
});

it('shares the title raster at settled timestamps after a resize and draws the entrance and exit', async () => {
  const f = fixture();
  const documentSource = readFileSync(
    'apps/extension/public/video-effects/animations/title.sniptale-animation.json',
    'utf8'
  );
  const document = parseRuntimeAnimationDocument(JSON.parse(documentSource));
  if (!document) throw new Error('Invalid title fixture.');
  const controls = parseEffectControlValues(
    document,
    Object.fromEntries(document.controls.map((control) => [control.id, control.defaultValue]))
  );
  if (!controls) throw new Error('Invalid title controls.');
  const dimensions = resolveAnimationObjectRenderBounds(document, controls);
  const source = { documentSource, documentSha256: digest(documentSource), dimensions, controls };
  const views: ReturnType<typeof frame>[] = [];
  const draw = async (time: number, width: number, height: number) => {
    const view = frame(
      await f.prepare({
        ...plan(time),
        ...source,
        renderDimensions: { width, height },
        duration: 5,
        progress: time / 5,
      })
    );
    views.push(view);
    return view.source;
  };
  try {
    const small = await draw(1.7, 620, 230);
    expect(await draw(2.4, 620, 230)).toBe(small);
    const large = await draw(1.7, 840, 311);
    expect(large).not.toBe(small);
    expect(await draw(3.9, 840, 311)).toBe(large);
    expect(await draw(0.55, 840, 311)).not.toBe(large);
    expect(await draw(4.5, 840, 311)).not.toBe(large);
    expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(4);
  } finally {
    for (const view of views) view.dispose();
    f.owner.dispose();
  }
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('retains one admitted immutable document per cached source and re-admits changed sources or context', async () => {
  const read = vi.spyOn(runtimeAnimation, 'verifyRuntimeAnimationSource');
  const f = fixture();
  const sourcesRead = () => read.mock.calls.map(([value]) => value);
  try {
    const first = frame(await f.prepare());
    first.dispose();
    // Initial admission verifies metadata and payload. Hits verify neither; payload transfer remains guarded.
    expect(sourcesRead()).toEqual([source, source]);
    const moved = frame(await f.prepare(plan(0.01)));
    moved.dispose();
    expect(sourcesRead()).toEqual([source, source]);
    const changed = JSON.stringify({ ...template, id: 'changed-source' });
    const replacement = { ...plan(), documentSource: changed, documentSha256: digest(changed) };
    frame(await f.prepare(replacement)).dispose();
    expect(sourcesRead()).toEqual([source, source, changed, changed]);
    f.rotate();
    frame(await f.prepare(replacement)).dispose();
    expect(sourcesRead()).toEqual([source, source, changed, changed, changed, changed]);
  } finally {
    f.owner.dispose();
    read.mockRestore();
  }
});

it('separates reuse cache keys across different sceneScale values even with identical raster dimensions', async () => {
  const f = fixture();
  const resizedPlan = (time: number, sceneScale?: { x: number; y: number }) => ({
    ...plan(time),
    renderDimensions: { width: 16, height: 16 },
    ...(sceneScale ? { sceneScale } : {}),
  });
  const first = frame(await f.prepare(resizedPlan(0, { x: 1, y: 1 })));
  const hit = frame(await f.prepare(resizedPlan(0.005, { x: 1, y: 1 })));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(1);
  expect(hit.source).toBe(first.source);
  expect(f.executor.prepareGpuFrame.mock.calls[0]![0].sceneScale).toEqual({ x: 1, y: 1 });

  const scaled2x = frame(await f.prepare(resizedPlan(0.01, { x: 2, y: 2 })));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
  expect(scaled2x.source).not.toBe(first.source);
  expect(f.executor.prepareGpuFrame.mock.calls[1]![0].sceneScale).toEqual({ x: 2, y: 2 });

  const unequal = frame(await f.prepare(resizedPlan(0.015, { x: 2, y: 0.5 })));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(3);
  expect(unequal.source).not.toBe(scaled2x.source);
  expect(f.executor.prepareGpuFrame.mock.calls[2]![0].sceneScale).toEqual({ x: 2, y: 0.5 });

  await expect(f.prepare(resizedPlan(0.02, { x: 0, y: 1 }))).rejects.toThrow();

  const omitted = frame(await f.prepare(resizedPlan(0.025)));
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(5);
  expect('sceneScale' in f.executor.prepareGpuFrame.mock.calls[4]![0]).toBe(false);

  first.dispose();
  hit.dispose();
  scaled2x.dispose();
  unequal.dispose();
  omitted.dispose();
  f.owner.dispose();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('delivers a shared ready raster without waiting for an unrelated resource in its physical batch', async () => {
  const f = fixture();
  const first = Promise.withResolvers<EffectRuntimeRenderCommand>();
  const sibling = Promise.withResolvers<EffectRuntimeRenderCommand>();
  const firstResult = Promise.withResolvers<EffectRuntimeSceneResult>();
  const siblingResult = Promise.withResolvers<EffectRuntimeSceneResult>();
  f.executor.prepareGpuFrame.mockImplementation((request) => {
    if (request.effectInstanceId === 'sibling') {
      sibling.resolve(request);
      return siblingResult.promise;
    }
    first.resolve(request);
    return firstResult.promise;
  });
  const original = f.owner.prepare({
    executor: f.executor,
    ledger: f.ledger,
    plans: [plan(), plan(0, 'sibling')],
  });
  const [a, b] = await Promise.all([first.promise, sibling.promise]);
  const shared = f.prepare(plan(0.01));
  const bitmap = new Bitmap(),
    other = new Bitmap();
  try {
    firstResult.resolve(reply(a, bitmap));
    const result = frame(await shared);
    expect(result.source).toBe(bitmap);
    expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
    result.dispose();
    siblingResult.resolve(reply(b, other));
    for (const view of (await original).values()) view.dispose();
  } finally {
    firstResult.resolve(reply(a, bitmap));
    siblingResult.resolve(reply(b, other));
    f.owner.dispose();
  }
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(other.close).toHaveBeenCalledOnce();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('does not replace a later requested raster when an older physical result finishes last', async () => {
  const f = fixture();
  const entered = Promise.withResolvers<EffectRuntimeRenderCommand>();
  const held = Promise.withResolvers<EffectRuntimeSceneResult>();
  f.executor.prepareGpuFrame.mockImplementationOnce((request) => {
    entered.resolve(request);
    return held.promise;
  });
  const older = f.prepare(plan(0));
  const command = await entered.promise;
  const newer = frame(await f.prepare(plan(0.04)));
  const oldBitmap = new Bitmap();
  held.resolve(reply(command, oldBitmap));
  const oldView = frame(await older);
  const hit = frame(await f.prepare(plan(0.05)));
  expect(hit.source).toBe(newer.source);
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
  oldView.dispose();
  expect(oldBitmap.close).toHaveBeenCalledOnce();
  newer.dispose();
  hit.dispose();
  f.owner.dispose();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('retires a submitted canonical resource when its last consumer cancels and drains the reply', async () => {
  const f = fixture();
  const entered = Promise.withResolvers<EffectRuntimeRenderCommand>();
  const held = Promise.withResolvers<EffectRuntimeSceneResult>();
  const caller = new AbortController();
  let physical: AbortSignal | undefined;
  f.executor.prepareGpuFrame.mockImplementationOnce((request, signal?: AbortSignal) => {
    physical = signal;
    entered.resolve(request);
    return held.promise;
  });
  const cancelled = f.prepare(plan(), caller.signal);
  const rejected = expect(cancelled).rejects.toThrow();
  const command = await entered.promise;
  caller.abort();
  expect(physical?.aborted).toBe(true);
  const old = new Bitmap();
  held.resolve(reply(command, old));
  await rejected;
  expect(old.close).toHaveBeenCalledOnce();
  const fresh = frame(await f.prepare(plan(0.01)));
  expect(fresh.source).not.toBe(old);
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
  fresh.dispose();
  f.owner.dispose();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});

it('borrows an earlier canonical raster while an existing consumer is still holding it', async () => {
  const f = fixture();
  const old = frame(await f.prepare(plan(0)));
  const current = frame(await f.prepare(plan(0.04)));
  const shared = frame(await f.prepare(plan(0.01)));
  expect(shared.source).toBe(old.source);
  expect(shared.source).not.toBe(current.source);
  expect(f.executor.prepareGpuFrame).toHaveBeenCalledTimes(2);
  old.dispose();
  expect(f.bitmaps[0]!.close).not.toHaveBeenCalled();
  shared.dispose();
  expect(f.bitmaps[0]!.close).toHaveBeenCalledOnce();
  current.dispose();
  f.owner.dispose();
  expect(f.ledger.snapshot().liveDecodedRasterBytes).toBe(0);
});
