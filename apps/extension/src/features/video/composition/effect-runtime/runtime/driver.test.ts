import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import * as animationTemplate from '@sniptale/runtime-contracts/animation-template';
import { verifyRuntimeAnimationSource } from '../../../../../contracts/effect-runtime/animation';
import type { EffectRuntimeSandboxExecutor } from '../../../../../contracts/effect-runtime/types';
import { createEffectRuntimeRenderMessage } from './request';
import { createEffectRuntimeCompositionResourceLedger } from './resource-limits';
import { renderEffectRuntimeFramePlans } from './driver';
import type { EffectRuntimeFramePlan } from './types';
const source = readFileSync(
  'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
  'utf8'
);
const hash = createHash('sha256').update(source).digest('hex');
class FakeBitmap implements ImageBitmap {
  readonly close = vi.fn();
  constructor(
    readonly width = 10,
    readonly height = 10
  ) {}
}
function plan(id: string): EffectRuntimeFramePlan {
  return {
    assets: [],
    controls: {},
    dimensions: { width: 10, height: 10 },
    renderDimensions: { width: 10, height: 10 },
    documentSha256: hash,
    documentSource: source,
    duration: 2,
    effectInstanceId: id,
    fps: 30,
    frameIndex: 0,
    kind: 'standalone',
    progress: 0,
    snapshotId: hash,
    target: { kind: 'scene', clipId: id },
    time: 0,
  };
}
function fixture(onFrame?: (index: number) => void, failAt?: number, expectedSource = source) {
  const outputs: FakeBitmap[] = [];
  const requests: string[] = [];
  const inputMaterializer = {
    materializeTargetSource: vi.fn(),
    materializeTransitionInputs: vi.fn(),
  };
  const executor: EffectRuntimeSandboxExecutor = {
    dispose: vi.fn(),
    renderFrame: vi.fn(async (request) => {
      requests.push(request.effectInstanceId);
      onFrame?.(requests.length);
      if (requests.length === failAt)
        return {
          kind: 'error' as const,
          code: 'timeout' as const,
          effectInstanceId: request.effectInstanceId,
          requestId: request.requestId,
          sequenceId: request.sequenceId,
          snapshotId: request.snapshotId,
        };
      expect(request.inputFrames).toEqual({});
      await expect(request.materializeImmutablePayloads()).resolves.toEqual({
        assets: [],
        documentSource: expectedSource,
      });
      const bitmap = new FakeBitmap();
      outputs.push(bitmap);
      return {
        kind: 'frame' as const,
        bitmap,
        width: 10,
        height: 10,
        effectInstanceId: request.effectInstanceId,
        requestId: request.requestId,
        sequenceId: request.sequenceId,
        snapshotId: request.snapshotId,
        acknowledged: {
          documentId: request.documentRef.id,
          assetSelectionId: request.assetSelectionRef.id,
        },
      };
    }),
  };
  return { executor, inputMaterializer, requests, outputs };
}
it('keeps independent Lottie outputs in source order without materializing video inputs', async () => {
  const f = fixture();
  const frames = await renderEffectRuntimeFramePlans({ ...f, plans: [plan('a'), plan('b')] });
  expect(f.requests).toEqual(['a', 'b']);
  expect([...frames.keys()]).toEqual(['a', 'b']);
  expect(frames.get('a')?.bitmap).toBe(f.outputs[0]);
  expect(frames.get('b')?.bitmap).toBe(f.outputs[1]);
  f.outputs.forEach((bitmap) => expect(bitmap.close).not.toHaveBeenCalled());
  expect(f.inputMaterializer.materializeTargetSource).not.toHaveBeenCalled();
  expect(f.inputMaterializer.materializeTransitionInputs).not.toHaveBeenCalled();
});
it('keeps a typed sandbox failure explicit and disposes completed output authorities', async () => {
  const f = fixture(undefined, 2);
  await expect(
    renderEffectRuntimeFramePlans({ ...f, plans: [plan('a'), plan('b')] })
  ).rejects.toMatchObject({ name: 'EffectRuntimeFrameError', code: 'timeout' });
  expect(f.outputs).toHaveLength(1);
  expect(f.outputs[0]!.close).toHaveBeenCalledOnce();
});
it.each([1, 2, 3])('cancels after output %i and releases all completed frames', async (stopAt) => {
  const controller = new AbortController();
  const f = fixture((index) => {
    if (index === stopAt) controller.abort();
  });
  await expect(
    renderEffectRuntimeFramePlans({
      ...f,
      plans: ['a', 'b', 'c'].map(plan),
      signal: controller.signal,
    })
  ).rejects.toThrow();
  expect(f.requests).toHaveLength(stopAt);
  expect(f.outputs).toHaveLength(stopAt);
  f.outputs.forEach((bitmap) => expect(bitmap.close).toHaveBeenCalledOnce());
});
it('does not dispatch an already cancelled request', async () => {
  const f = fixture();
  await expect(
    renderEffectRuntimeFramePlans({ ...f, plans: [plan('a')], signal: AbortSignal.abort() })
  ).rejects.toThrow();
  expect(f.requests).toEqual([]);
});
it.each(['targetEffect', 'transition'])(
  'refuses retired %s plans before execution',
  async (kind) => {
    const f = fixture();
    const invalid = plan('a');
    Reflect.set(invalid, 'kind', kind);
    await expect(renderEffectRuntimeFramePlans({ ...f, plans: [invalid] })).rejects.toThrow(
      'EFFECT_RUNTIME_ANIMATION_INPUT_REJECTED'
    );
    expect(f.requests).toEqual([]);
  }
);
it('releases earlier output when request construction fails', async () => {
  const f = fixture(),
    invalid = plan('b');
  invalid.documentSource = '{}';
  await expect(
    renderEffectRuntimeFramePlans({ ...f, plans: [plan('a'), invalid] })
  ).rejects.toThrow('EFFECT_RUNTIME_REQUEST_BUILD_FAILED');
  expect(f.outputs).toHaveLength(1);
  expect(f.outputs[0]!.close).toHaveBeenCalledOnce();
});

it.each(['clip', 'track', 'video-group', 'transition'] as const)(
  'refuses a valid-prefix batch with non-scene %s before any dispatch',
  async (kind) => {
    const f = fixture();
    const invalid = plan('invalid');
    Reflect.set(invalid, 'target', {
      kind,
      clipId: 'clip',
      trackId: 'track',
      transitionId: 'join',
    });
    await expect(
      renderEffectRuntimeFramePlans({ ...f, plans: [plan('valid'), invalid] })
    ).rejects.toThrow('EFFECT_RUNTIME_ANIMATION_INPUT_REJECTED');
    expect(f.requests).toEqual([]);
    expect(f.inputMaterializer.materializeTargetSource).not.toHaveBeenCalled();
    expect(f.inputMaterializer.materializeTransitionInputs).not.toHaveBeenCalled();
  }
);
it('uses unique request identities and batch-local sequences in source order', async () => {
  const f = fixture();
  await renderEffectRuntimeFramePlans({ ...f, plans: [plan('a'), plan('b')] });
  const requests = vi.mocked(f.executor.renderFrame).mock.calls.map(([request]) => request);
  expect(requests.map((request) => request.sequenceId)).toEqual([0, 1]);
  expect(new Set(requests.map((request) => request.requestId)).size).toBe(2);
});
it('closes rejected output and earlier retained output when output admission refuses', async () => {
  const f = fixture();
  const ledger = createEffectRuntimeCompositionResourceLedger();
  const scope = ledger.createFrameScope();
  const retain = scope.retainBitmap.bind(scope);
  vi.spyOn(scope, 'retainBitmap')
    .mockImplementationOnce(retain)
    .mockImplementationOnce(() => {
      throw new Error('Resource scope refusal');
    });
  await expect(
    renderEffectRuntimeFramePlans({ ...f, resourceScope: scope, plans: [plan('a'), plan('b')] })
  ).rejects.toMatchObject({ code: 'resourceLimit' });
  expect(f.outputs).toHaveLength(2);
  f.outputs.forEach((bitmap) => expect(bitmap.close).toHaveBeenCalledOnce());
  expect(ledger.snapshot()).toEqual({ liveDecodedRasterBytes: 0, liveRasterResources: 0 });
});
it('releases completed output when a later executor rejects', async () => {
  const f = fixture();
  const original = vi.mocked(f.executor.renderFrame).getMockImplementation()!;
  vi.spyOn(f.executor, 'renderFrame')
    .mockImplementationOnce(original)
    .mockRejectedValueOnce(new Error('Executor failed'));
  const ledger = createEffectRuntimeCompositionResourceLedger();
  await expect(
    renderEffectRuntimeFramePlans({
      ...f,
      resourceScope: ledger.createFrameScope(),
      plans: [plan('a'), plan('b')],
    })
  ).rejects.toThrow('Executor failed');
  expect(f.outputs).toHaveLength(1);
  expect(f.outputs[0]!.close).toHaveBeenCalledOnce();
  expect(ledger.snapshot()).toEqual({ liveDecodedRasterBytes: 0, liveRasterResources: 0 });
});
it('captures plan membership before awaiting the first executor', async () => {
  const plans = [plan('a'), plan('b')];
  const f = fixture((index) => {
    if (index === 1) plans.push(plan('late'));
  });
  await renderEffectRuntimeFramePlans({ ...f, plans });
  expect(f.requests).toEqual(['a', 'b']);
});

function createLargeSyntheticAnimationPackage(id: string) {
  const largeSource =
    JSON.stringify({
      format: 'sniptale-animation',
      version: 1,
      id,
      label: { en: `Synthetic ${id}` },
      controls: [],
      bindings: [],
      resources: [],
      animation: { v: '5.12.2', w: 10, h: 10, fr: 30, ip: 0, op: 60, assets: [], layers: [] },
    }) + ' '.repeat(2 * 1024 * 1024 + 64);
  const largeHash = createHash('sha256').update(largeSource).digest('hex');
  const buildPlan = (
    instanceId: string,
    overrides?: Partial<EffectRuntimeFramePlan>
  ): EffectRuntimeFramePlan => ({
    ...plan(instanceId),
    documentSha256: largeHash,
    documentSource: largeSource,
    snapshotId: largeHash,
    ...overrides,
  });
  return { source: largeSource, hash: largeHash, buildPlan };
}

it('reuses a retained verified >2MiB animation package without reparsing across runtime requests', async () => {
  const pkg = createLargeSyntheticAnimationPackage('driver-large-verified');
  expect(Buffer.byteLength(pkg.source, 'utf8')).toBeGreaterThan(2 * 1024 * 1024);
  const retained = await verifyRuntimeAnimationSource(pkg.source, pkg.hash);
  expect(retained).not.toBeNull();
  expect(Object.isFrozen(retained)).toBe(true);

  const f = fixture(undefined, undefined, pkg.source);
  const parse = vi.spyOn(animationTemplate, 'parseAnimationTemplateSource');
  try {
    const frames = await renderEffectRuntimeFramePlans({
      ...f,
      plans: [pkg.buildPlan('large-a'), pkg.buildPlan('large-b')],
    });
    expect([...frames.keys()]).toEqual(['large-a', 'large-b']);
    expect(parse).not.toHaveBeenCalled();
  } finally {
    parse.mockRestore();
  }
  expect(retained?.id).toBe('driver-large-verified');
});

it('retains unverified fallback parsing and refuses wrong digest or integrity mismatch for >2MiB packages', async () => {
  const unverified = createLargeSyntheticAnimationPackage('driver-large-unverified-fallback');
  expect(Buffer.byteLength(unverified.source, 'utf8')).toBeGreaterThan(2 * 1024 * 1024);
  const fallbackMessage = await createEffectRuntimeRenderMessage({
    inputFrames: {},
    plan: unverified.buildPlan('fallback-a'),
    requestId: 'req-fallback',
    sequenceId: 0,
  });
  await expect(fallbackMessage.materializeImmutablePayloads()).resolves.toEqual({
    assets: [],
    documentSource: unverified.source,
  });

  const verifiedPkg = createLargeSyntheticAnimationPackage('driver-large-integrity-check');
  const retained = await verifyRuntimeAnimationSource(verifiedPkg.source, verifiedPkg.hash);
  expect(retained).not.toBeNull();

  const wrongHash = `${verifiedPkg.hash[0] === '0' ? '1' : '0'}${verifiedPkg.hash.slice(1)}`;
  const parse = vi.spyOn(animationTemplate, 'parseAnimationTemplateSource');
  try {
    const wrongDigestMessage = await createEffectRuntimeRenderMessage({
      inputFrames: {},
      plan: verifiedPkg.buildPlan('wrong-digest', {
        documentSha256: wrongHash,
        snapshotId: wrongHash,
      }),
      requestId: 'req-wrong-digest',
      sequenceId: 1,
    });
    expect(parse).toHaveBeenCalledTimes(1);
    await expect(wrongDigestMessage.materializeImmutablePayloads()).rejects.toThrow(
      'EFFECT_RUNTIME_ANIMATION_INTEGRITY_FAILED'
    );

    const tamperedSource = `${verifiedPkg.source} `;
    parse.mockClear();
    const tamperedMessage = await createEffectRuntimeRenderMessage({
      inputFrames: {},
      plan: verifiedPkg.buildPlan('tampered-source', {
        documentSource: tamperedSource,
      }),
      requestId: 'req-tampered',
      sequenceId: 2,
    });
    expect(parse).toHaveBeenCalledTimes(1);
    await expect(tamperedMessage.materializeImmutablePayloads()).rejects.toThrow(
      'EFFECT_RUNTIME_ANIMATION_INTEGRITY_FAILED'
    );
  } finally {
    parse.mockRestore();
  }

  await expect(
    createEffectRuntimeRenderMessage({
      inputFrames: {},
      verifiedDocument: {
        source: verifiedPkg.source,
        sha256: wrongHash,
        document: retained!,
      },
      plan: verifiedPkg.buildPlan('prepared-mismatch'),
      requestId: 'req-prepared-mismatch',
      sequenceId: 3,
    })
  ).rejects.toThrow('EFFECT_RUNTIME_ANIMATION_SOURCE_REJECTED');
  expect(retained?.id).toBe('driver-large-integrity-check');
});
