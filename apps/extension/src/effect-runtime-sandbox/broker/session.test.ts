import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEffectRuntimeAssetSelectionId } from '../../contracts/effect-runtime/immutable-refs';

import {
  EFFECT_RUNTIME_PROTOCOL_VERSION,
  EFFECT_RUNTIME_WORKER_READY,
  EFFECT_RUNTIME_WORKER_REQUEST,
  EFFECT_RUNTIME_WORKER_RESPONSE,
  type EffectRuntimeRenderMessage,
  type EffectRuntimeWorkerMessage,
} from '../../contracts/effect-runtime/types';
import { verifyRuntimeAnimationSource } from '../../contracts/effect-runtime/animation';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime';
import { createAnimationDocument } from './request-boundary.test-support';
import { EffectRuntimePreparationError } from './prepare-frame';
import { createEffectRuntimeBrokerSession } from './session';
import type { EffectRuntimeWorkerLike } from './worker-startup';
import { finishWorkerStartupOnFirstListener } from './worker.test-support';

class FakeBitmap implements ImageBitmap {
  readonly close = vi.fn();
  constructor(
    readonly width: number,
    readonly height: number
  ) {}
}

class ReplyWorker implements EffectRuntimeWorkerLike {
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  readonly terminate = vi.fn();
  constructor(ready = true) {
    if (ready) finishWorkerStartupOnFirstListener(this);
  }
  postMessage(): void {
    const request = createWorkerRequest();
    this.onmessage?.(
      new MessageEvent('message', {
        data: {
          result: {
            acknowledged: {
              assetSelectionId: request.assetSelectionRef.id,
              documentId: request.documentRef.id,
            },
            bitmap: new FakeBitmap(request.width, request.height),
            effectInstanceId: request.effectInstanceId,
            height: request.height,
            kind: 'frame',
            requestId: request.requestId,
            sequenceId: request.sequenceId,
            snapshotId: request.snapshotId,
            width: request.width,
          },
          type: EFFECT_RUNTIME_WORKER_RESPONSE,
        },
      })
    );
  }
}

class ErrorWorker extends ReplyWorker {
  override postMessage(): void {
    const request = createWorkerRequest();
    this.onmessage?.(
      new MessageEvent('message', {
        data: {
          result: {
            code: 'outputRejected',
            effectInstanceId: request.effectInstanceId,
            kind: 'error',
            requestId: request.requestId,
            sequenceId: request.sequenceId,
            snapshotId: request.snapshotId,
          },
          type: EFFECT_RUNTIME_WORKER_RESPONSE,
        },
      })
    );
  }
}

class VerifierWorkerStub implements EffectRuntimeWorkerLike {
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  readonly postMessage = vi.fn((message: { digest: string; job: number; source: string }) => {
    void verifyRuntimeAnimationSource(message.source, message.digest).then((document) => {
      this.onmessage?.(
        new MessageEvent('message', {
          data: {
            digest: message.digest,
            document: document ? structuredClone(document) : null,
            job: message.job,
            type: 'sniptale:effect-runtime:verifier-response',
          },
        })
      );
    });
  });
  readonly terminate = vi.fn();
  constructor(ready = true) {
    if (ready) finishWorkerStartupOnFirstListener(this);
  }
}

beforeEach(() => {
  vi.stubGlobal('ImageBitmap', FakeBitmap);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('executes a parsed request and resets the failure circuit after a frame', async () => {
  const message = await createMessage();
  const prepare = vi.fn().mockResolvedValue(createWorkerRequest());
  const session = createEffectRuntimeBrokerSession({
    prepare,
    workerFactory: () => new ReplyWorker(),
  });

  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });
  expect(prepare).toHaveBeenCalledOnce();
  expect(session.snapshot()).toEqual({
    activeRequests: 0,
    circuitOpen: false,
    consecutiveFailures: 0,
  });
});

it('reuses one isolated worker across sequential playback frames', async () => {
  const message = await createMessage();
  const worker = new ReplyWorker();
  const workerFactory = vi.fn(() => worker);
  const session = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
    workerFactory,
  });

  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });
  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });

  expect(workerFactory).toHaveBeenCalledOnce();
  expect(worker.terminate).not.toHaveBeenCalled();
});

it('maps preparation errors and opens a bounded circuit after repeated malformed input', async () => {
  const message = await createMessage();
  const session = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockRejectedValue(new EffectRuntimePreparationError('timeout')),
    workerFactory: () => new ReplyWorker(),
  });

  await expect(session.execute(message)).resolves.toMatchObject({ code: 'timeout' });
  await expect(session.execute(null)).resolves.toMatchObject({ code: 'malformed' });
  await expect(session.execute(null)).resolves.toMatchObject({ code: 'malformed' });
  expect(session.snapshot()).toMatchObject({ circuitOpen: true, consecutiveFailures: 3 });
  await expect(session.execute(null)).resolves.toMatchObject({ code: 'circuitOpen' });
});

it('records worker failures and generic preparation rejection', async () => {
  const message = await createMessage();
  const workerFailure = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
    workerFactory: () => new ErrorWorker(),
  });
  await expect(workerFailure.execute(message)).resolves.toMatchObject({ code: 'outputRejected' });
  expect(workerFailure.snapshot().consecutiveFailures).toBe(1);

  const preparationFailure = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockRejectedValue(new Error('decode')),
    workerFactory: () => new ReplyWorker(),
  });
  await expect(preparationFailure.execute(message)).resolves.toMatchObject({
    code: 'inputRejected',
  });
});

it('rejects requests beyond the active queue depth without cancelling active work', async () => {
  const message = await createMessage();
  const pending: Array<(request: EffectRuntimeWorkerMessage) => void> = [];
  const session = createEffectRuntimeBrokerSession({
    prepare: () => new Promise((resolve) => pending.push(resolve)),
    workerFactory: () => new ReplyWorker(),
  });
  const first = session.execute(message);
  const second = session.execute(message);
  await vi.waitFor(() => expect(pending).toHaveLength(2));

  await expect(session.execute(message)).resolves.toMatchObject({ code: 'queueDepthExceeded' });
  for (const resolve of pending) resolve(createWorkerRequest());
  await expect(Promise.all([first, second])).resolves.toEqual([
    expect.objectContaining({ kind: 'frame' }),
    expect.objectContaining({ kind: 'frame' }),
  ]);
});

it('rejects detached SVG clone amplification before constructing or messaging a worker', async () => {
  const message = await createSvgAmplificationMessage();
  const workerFactory = vi.fn(() => new ReplyWorker());
  const session = createEffectRuntimeBrokerSession({ workerFactory });

  await expect(session.execute(message)).resolves.toMatchObject({ code: 'inputRejected' });
  expect(workerFactory).not.toHaveBeenCalled();
});

async function createMessage(): Promise<EffectRuntimeRenderMessage> {
  const documentSource = JSON.stringify(createAnimationDocument(10, 10));
  const documentSha256 = await createHash('sha256')
    .update(new TextEncoder().encode(documentSource))
    .digest('hex');
  const assetSelectionId = await createEffectRuntimeAssetSelectionId([]);
  return {
    assetSelectionRef: { assets: [], id: assetSelectionId },
    controls: {},
    documentRef: { id: documentSha256, source: documentSource },
    duration: 2,
    effectInstanceId: 'instance',
    fps: 30,
    frameIndex: 30,
    height: 10,
    inputFrames: {},
    kind: 'renderFrame',
    progress: 0.5,
    protocolVersion: EFFECT_RUNTIME_PROTOCOL_VERSION,
    renderHeight: 10,
    renderWidth: 10,
    requestId: 'request',
    sequenceId: 1,
    snapshotId: `effect:${documentSha256}`,
    time: 1,
    width: 10,
  };
}

function createWorkerRequest(): EffectRuntimeWorkerMessage {
  const documentId = 'c'.repeat(64);
  return {
    assetSelectionRef: { assets: {}, id: 'd'.repeat(64) },
    controls: {},
    documentRef: { document: createAnimationDocument(10, 10), id: documentId },
    duration: 2,
    effectInstanceId: 'instance',
    fps: 30,
    frameIndex: 30,
    height: 10,
    inputFrames: {},
    progress: 0.5,
    protocolVersion: EFFECT_RUNTIME_PROTOCOL_VERSION,
    renderHeight: 10,
    renderWidth: 10,
    requestId: 'request',
    sequenceId: 1,
    snapshotId: `effect:${documentId}`,
    time: 1,
    type: EFFECT_RUNTIME_WORKER_REQUEST,
    width: 10,
  };
}

async function createSvgAmplificationMessage(): Promise<EffectRuntimeRenderMessage> {
  const groupCount = 63;
  const source = `<svg viewBox="0 0 1 1" fill="#fff">${Array.from(
    { length: groupCount },
    (_, index) => `<g id="g${index}-${'x'.repeat(500)}">`
  ).join('')}${'<rect width="1" height="1"/>'.repeat(64)}${'</g>'.repeat(groupCount)}</svg>`;
  const bytes = new TextEncoder().encode(source);
  const document = createAnimationDocument(10, 10);
  const assetSha256 = await createHash('sha256').update(bytes).digest('hex');
  // Foreign standalone SVG resources are refused before any decoder or worker.
  const documentSource = JSON.stringify(document);
  const documentSha256 = await createHash('sha256')
    .update(new TextEncoder().encode(documentSource))
    .digest('hex');
  const assetSelectionId = await createEffectRuntimeAssetSelectionId([
    { id: 'svg', sha256: assetSha256 },
  ]);
  return {
    ...(await createMessage()),
    assetSelectionRef: {
      assets: [
        {
          byteLength: bytes.byteLength,
          bytes: bytes.slice().buffer,
          id: 'svg',
          kind: 'svg',
          mimeType: 'image/svg+xml',
          sha256: assetSha256,
        },
      ],
      id: assetSelectionId,
    },
    documentRef: { id: documentSha256, source: documentSource },
    snapshotId: `effect:${documentSha256}`,
  };
}

it('rejects scene preparation before worker or document work on an unnegotiated connection', async () => {
  const workerFactory = vi.fn(() => new ReplyWorker());
  const session = createEffectRuntimeBrokerSession({ workerFactory });
  const result = await session.execute({ ...(await createMessage()), kind: 'prepareGpuFrame' });
  expect(result).toMatchObject({ kind: 'error', code: 'inputRejected' });
  expect(workerFactory).not.toHaveBeenCalled();
});

it.each([undefined, 'gpu-scene', 'gpu-scene-plan'] as const)(
  'preloads a worker only for GPU scene sessions (%s)',
  (compositionBackend) => {
    const worker = new ReplyWorker(),
      post = vi.spyOn(worker, 'postMessage');
    const workerFactory = vi.fn(() => worker);
    const session = createEffectRuntimeBrokerSession({
      workerFactory,
      ...(compositionBackend ? { compositionBackend } : {}),
    });
    expect(workerFactory).toHaveBeenCalledTimes(compositionBackend ? 1 : 0);
    expect(post).not.toHaveBeenCalled();
    expect(session.snapshot()).toEqual({
      activeRequests: 0,
      consecutiveFailures: 0,
      circuitOpen: false,
    });
  }
);

it('retains idle GPU startup refusal without admitting or charging a frame', () => {
  const worker = new ReplyWorker(false);
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
  });
  worker.onmessageerror?.(new MessageEvent('messageerror'));
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(session.snapshot()).toEqual({
    activeRequests: 0,
    consecutiveFailures: 0,
    circuitOpen: true,
  });
});

it('retains worker constructor refusal across broker frames while a new broker can recover', async () => {
  const workerFactory = vi.fn(() => {
    throw new Error('startup');
  });
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory,
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
  });
  const message = await createMessage();
  await expect(session.execute(message)).resolves.toMatchObject({
    code: 'circuitOpen',
    startupFailureCode: 'crashed',
  });
  await expect(session.execute(message)).resolves.toMatchObject({ code: 'circuitOpen' });
  expect(workerFactory).toHaveBeenCalledOnce();
  const recovered = createEffectRuntimeBrokerSession({
    workerFactory: () => new ReplyWorker(),
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
  });
  await expect(recovered.execute(message)).resolves.toMatchObject({ kind: 'frame' });
});

it('rejects bitmap commands on a plan-only connection before request admission', async () => {
  const worker = new ReplyWorker();
  const post = vi.spyOn(worker, 'postMessage');
  const prepare = vi.fn().mockResolvedValue(createWorkerRequest());
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene-plan',
    prepare,
    workerFactory: () => worker,
  });
  const bitmap = new FakeBitmap(10, 10);
  const message = await createMessage();
  message.inputFrames = { source: { bitmap, width: 10, height: 10 } };
  await expect(session.execute(message)).resolves.toMatchObject({
    kind: 'error',
    code: 'inputRejected',
  });
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(prepare).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(session.snapshot()).toEqual({
    activeRequests: 0,
    consecutiveFailures: 0,
    circuitOpen: false,
  });
});

it('refuses a retired oversized GPU plan and releases every transferred resource', async () => {
  const bitmaps = Array.from({ length: 513 }, () => new FakeBitmap(1, 1));
  class PlanWorker extends ReplyWorker {
    override postMessage(): void {
      const request = createWorkerRequest();
      this.onmessage?.(
        new MessageEvent('message', {
          data: {
            type: EFFECT_RUNTIME_WORKER_RESPONSE,
            result: {
              kind: 'gpu-plan',
              effectInstanceId: request.effectInstanceId,
              requestId: request.requestId,
              sequenceId: request.sequenceId,
              snapshotId: request.snapshotId,
              acknowledged: {
                documentId: request.documentRef.id,
                assetSelectionId: request.assetSelectionRef.id,
              },
              width: 10,
              height: 10,
              logicalWidth: 10,
              logicalHeight: 10,
              rootPass: 0,
              inputResources: {},
              resources: bitmaps.map((bitmap, id) => ({
                id,
                bitmap,
                kind: 'primitive',
                width: 1,
                height: 1,
              })),
              passes: [
                {
                  id: 0,
                  width: 10,
                  height: 10,
                  logicalWidth: 10,
                  logicalHeight: 10,
                  operations: [],
                },
              ],
            },
          },
        })
      );
    }
  }
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene-plan',
    workerFactory: () => new PlanWorker(),
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
  });
  await expect(
    session.execute({ ...(await createMessage()), kind: 'prepareGpuFrame' })
  ).resolves.toMatchObject({ kind: 'error', code: 'malformed' });
  for (const bitmap of bitmaps) expect(bitmap.close).toHaveBeenCalledOnce();
});

it('verifies cold packages through the off-main verifier worker and skips it on exact local cache hits', async () => {
  const message = await createMessage();
  const verifierWorker = new VerifierWorkerStub();
  const verifierWorkerFactory = vi.fn(() => verifierWorker);
  const session = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
    verifierWorkerFactory,
    workerFactory: () => new ReplyWorker(),
  });

  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });
  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });
  expect(verifierWorkerFactory).toHaveBeenCalledOnce();
  expect(verifierWorker.postMessage).toHaveBeenCalledOnce();
});

it('keeps idle verifier startup refusal local to cold verification', async () => {
  const verifierWorker = new VerifierWorkerStub(false);
  const verifierWorkerFactory = vi.fn(() => verifierWorker);
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
    verifierWorkerFactory,
    workerFactory: () => new ReplyWorker(),
  });
  expect(verifierWorkerFactory).toHaveBeenCalledOnce();

  verifierWorker.onmessageerror?.(new MessageEvent('messageerror'));
  expect(verifierWorker.terminate).toHaveBeenCalledOnce();
  expect(session.snapshot()).toEqual({
    activeRequests: 0,
    circuitOpen: false,
    consecutiveFailures: 0,
  });
  const message = await createMessage();
  await expect(session.execute(message)).resolves.toMatchObject({
    code: 'circuitOpen',
    startupFailureCode: 'malformed',
  });
  await expect(session.execute(message)).resolves.toEqual(
    expect.not.objectContaining({ startupFailureCode: expect.anything() })
  );
});

it('retires an in-flight verifier worker on render-worker reset without repopulating the document cache', async () => {
  const firstMessage = await createMessage();
  const secondDoc = createAnimationDocument(20, 20);
  const secondSource = JSON.stringify(secondDoc);
  const secondDigest = await createHash('sha256')
    .update(new TextEncoder().encode(secondSource))
    .digest('hex');
  const secondMessage: EffectRuntimeRenderMessage = {
    ...firstMessage,
    documentRef: { id: secondDigest, source: secondSource },
    height: 20,
    renderHeight: 20,
    renderWidth: 20,
    requestId: 'request-2',
    sequenceId: 2,
    snapshotId: `effect:${secondDigest}`,
    width: 20,
  };

  let holdSecond = false;
  const verifierWorker = new VerifierWorkerStub();
  verifierWorker.postMessage.mockImplementation(
    (message: { digest: string; job: number; source: string }) => {
      if (holdSecond) return;
      void verifyRuntimeAnimationSource(message.source, message.digest).then((document) => {
        verifierWorker.onmessage?.(
          new MessageEvent('message', {
            data: {
              digest: message.digest,
              document: document ? structuredClone(document) : null,
              job: message.job,
              type: 'sniptale:effect-runtime:verifier-response',
            },
          })
        );
      });
    }
  );
  const renderWorker = new ReplyWorker();
  renderWorker.postMessage = vi.fn();
  const session = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
    verifierWorkerFactory: () => verifierWorker,
    workerFactory: () => renderWorker,
  });

  const first = session.execute(firstMessage);
  await vi.waitFor(() => expect(renderWorker.postMessage).toHaveBeenCalledOnce());

  holdSecond = true;
  const second = session.execute(secondMessage);
  await vi.waitFor(() => expect(verifierWorker.postMessage).toHaveBeenCalledTimes(2));

  renderWorker.onmessageerror?.(new MessageEvent('messageerror'));
  const firstResult = await first;
  expect(firstResult).toMatchObject({ code: 'malformed' });
  expect(firstResult).not.toHaveProperty('rendererReset');
  await expect(second).resolves.toMatchObject({ code: 'malformed', rendererReset: true });
  expect(verifierWorker.terminate).toHaveBeenCalledOnce();
  expect(session.snapshot().consecutiveFailures).toBe(1);

  await expect(
    session.execute({
      ...secondMessage,
      documentRef: { id: secondDigest },
      requestId: 'request-3',
      sequenceId: 3,
    })
  ).resolves.toMatchObject({ code: 'cacheMiss', missingRef: 'document' });
});

it('renders an exact verified cache hit after the verifier startup circuit opens', async () => {
  const message = await createMessage();
  const verifier = new VerifierWorkerStub();
  const factory = vi.fn(() => {
    if (verifier.terminate.mock.calls.length > 0) throw new Error('worker construction blocked');
    return verifier;
  });
  const session = createEffectRuntimeBrokerSession({
    prepare: vi.fn().mockResolvedValue(createWorkerRequest()),
    verifierWorkerFactory: factory,
    workerFactory: () => new ReplyWorker(),
  });
  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });
  verifier.onmessageerror?.(new MessageEvent('messageerror'));

  const sameIdChangedSource = {
    ...message,
    documentRef: { ...message.documentRef, source: message.documentRef.source + ' ' },
  };
  await expect(session.execute(sameIdChangedSource)).resolves.toMatchObject({
    code: 'circuitOpen',
    startupFailureCode: 'crashed',
  });
  await expect(session.execute(sameIdChangedSource)).resolves.toMatchObject({
    code: 'circuitOpen',
  });
  expect(session.snapshot().circuitOpen).toBe(false);
  await expect(session.execute(message)).resolves.toMatchObject({ kind: 'frame' });
  await expect(
    session.execute({ ...message, documentRef: { id: message.documentRef.id } })
  ).resolves.toMatchObject({ kind: 'frame' });
  expect(factory).toHaveBeenCalledTimes(2);
  expect(verifier.postMessage).toHaveBeenCalledOnce();
});

it('drops prepared work when the renderer resets while preparation is pending', async () => {
  const message = await createMessage();
  const renderWorker = new ReplyWorker();
  const pendingPost = Promise.withResolvers<void>();
  renderWorker.postMessage = vi.fn(() => pendingPost.resolve());
  const pendingPrepare = Promise.withResolvers<EffectRuntimeWorkerMessage>();
  const prepareStarted = Promise.withResolvers<void>();
  const replacement = new ReplyWorker();
  const factory = vi.fn().mockReturnValueOnce(renderWorker).mockReturnValueOnce(replacement);
  const prepare = vi
    .fn()
    .mockResolvedValueOnce(createWorkerRequest())
    .mockImplementationOnce(() => {
      prepareStarted.resolve();
      return pendingPrepare.promise;
    });
  const session = createEffectRuntimeBrokerSession({
    prepare,
    verifierWorkerFactory: () => new VerifierWorkerStub(),
    workerFactory: factory,
  });
  const first = session.execute(message);
  await pendingPost.promise;
  const second = session.execute(message);
  await prepareStarted.promise;

  renderWorker.onmessageerror?.(new MessageEvent('messageerror'));
  const firstResult = await first;
  expect(firstResult).toMatchObject({ code: 'malformed' });
  expect(firstResult).not.toHaveProperty('rendererReset');
  const assetBitmap = new FakeBitmap(10, 10);
  const inputBitmap = new FakeBitmap(10, 10);
  const preparedRequest = createWorkerRequest();
  pendingPrepare.resolve({
    ...preparedRequest,
    assetSelectionRef: {
      ...preparedRequest.assetSelectionRef,
      assets: {
        img: {
          bitmap: assetBitmap,
          cacheKey: 'img-key',
          height: 10,
          id: 'img',
          kind: 'image',
          mimeType: 'image/png',
          width: 10,
        },
      },
    },
    inputFrames: { source: { bitmap: inputBitmap, height: 10, width: 10 } },
  });
  await expect(second).resolves.toMatchObject({ code: 'malformed', rendererReset: true });
  expect(assetBitmap.close).toHaveBeenCalledOnce();
  expect(inputBitmap.close).toHaveBeenCalledOnce();
  expect(factory).toHaveBeenCalledOnce();
  expect(session.snapshot().consecutiveFailures).toBe(1);
});

it('drops a verified frame queued before a renderer timeout', async () => {
  const firstMessage = await createMessage();
  const source = JSON.stringify({
    ...createAnimationDocument(10, 10),
    label: { en: 'Another effect' },
  });
  const id = createHash('sha256').update(source).digest('hex');
  const secondMessage = {
    ...firstMessage,
    documentRef: { id, source },
    snapshotId: `effect:${id}`,
  };
  const renderStarted = Promise.withResolvers<void>();
  const oldRenderer = new ReplyWorker();
  oldRenderer.postMessage = vi.fn(() => renderStarted.resolve());
  const replacementRenderer = new ReplyWorker();
  const factory = vi.fn().mockReturnValueOnce(oldRenderer).mockReturnValueOnce(replacementRenderer);
  const verifier = new VerifierWorkerStub();
  const prepared = Promise.withResolvers<void>();
  const bitmap = new FakeBitmap(10, 10);
  const prepare = vi
    .fn()
    .mockResolvedValueOnce(createWorkerRequest())
    .mockImplementationOnce(() => {
      queueMicrotask(prepared.resolve);
      return Promise.resolve({
        ...createWorkerRequest(),
        inputFrames: { source: { bitmap, width: bitmap.width, height: bitmap.height } },
      });
    });
  const session = createEffectRuntimeBrokerSession({
    prepare,
    verifierWorkerFactory: () => verifier,
    workerFactory: factory,
  });

  vi.useFakeTimers();
  try {
    const first = session.execute(firstMessage);
    await renderStarted.promise;
    const second = session.execute(secondMessage);
    await prepared.promise;
    // Let the broker enqueue the completed preparation while the first render still owns dispatch.
    await Promise.resolve();
    expect(verifier.postMessage).toHaveBeenCalledTimes(2);
    expect(oldRenderer.postMessage).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(EFFECT_RUNTIME_RESOURCE_LIMITS.renderTimeoutMs);
    const firstResult = await first;
    expect(firstResult).toMatchObject({ code: 'timeout' });
    expect(firstResult).not.toHaveProperty('rendererReset');
    await expect(second).resolves.toMatchObject({ code: 'timeout', rendererReset: true });
    expect(factory).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(session.snapshot()).toMatchObject({ activeRequests: 0, consecutiveFailures: 1 });
  } finally {
    vi.useRealTimers();
  }
});

it('marks collateral pending work with normalized crashed cause on cold worker init failure', async () => {
  const message = await createMessage();
  const coldWorker = new ReplyWorker(false);
  const replacement = new ReplyWorker();
  const factory = vi.fn().mockReturnValueOnce(coldWorker).mockReturnValueOnce(replacement);
  const pendingPrepare = Promise.withResolvers<EffectRuntimeWorkerMessage>();
  const prepareStarted = Promise.withResolvers<void>();
  const prepare = vi
    .fn()
    .mockResolvedValueOnce(createWorkerRequest())
    .mockImplementationOnce(() => {
      prepareStarted.resolve();
      return pendingPrepare.promise;
    });
  const session = createEffectRuntimeBrokerSession({
    prepare,
    verifierWorkerFactory: () => new VerifierWorkerStub(),
    workerFactory: factory,
  });

  const first = session.execute(message);
  await vi.waitFor(() => expect(factory).toHaveBeenCalledOnce());
  const second = session.execute(message);
  await prepareStarted.promise;

  coldWorker.onmessage?.(
    new MessageEvent('message', {
      data: { initialized: false, type: EFFECT_RUNTIME_WORKER_READY },
    })
  );
  const firstResult = await first;
  expect(firstResult).toMatchObject({ code: 'crashed' });
  expect(firstResult).not.toHaveProperty('rendererReset');

  const inputBitmap = new FakeBitmap(10, 10);
  pendingPrepare.resolve({
    ...createWorkerRequest(),
    inputFrames: { source: { bitmap: inputBitmap, height: 10, width: 10 } },
  });
  await expect(second).resolves.toMatchObject({ code: 'crashed', rendererReset: true });
  expect(inputBitmap.close).toHaveBeenCalledOnce();
  expect(factory).toHaveBeenCalledOnce();
  expect(session.snapshot()).toMatchObject({ activeRequests: 0, consecutiveFailures: 1 });
});

it.each([false, true])(
  'reports speculative renderer failure once before dispatch (new request first %s)',
  async (nextRequestFirst) => {
    const message = await createMessage();
    const renderer = new ReplyWorker(false);
    renderer.postMessage = vi.fn();
    const factory = vi.fn(() => renderer);
    const verifier = new VerifierWorkerStub();
    const bothVerifying = Promise.withResolvers<void>();
    let pendingChecks = 0;
    verifier.postMessage.mockImplementation(() => {
      if (++pendingChecks === 2) bothVerifying.resolve();
    });
    const prepare = vi.fn().mockResolvedValue(createWorkerRequest());
    const session = createEffectRuntimeBrokerSession({
      compositionBackend: 'gpu-scene',
      prepare,
      verifierWorkerFactory: () => verifier,
      workerFactory: factory,
    });

    const first = session.execute(message);
    const second = session.execute(message);
    await bothVerifying.promise;
    renderer.onmessageerror?.(new MessageEvent('messageerror'));
    const next = nextRequestFirst ? session.execute(message) : null;
    const primary = await (next ?? first);
    expect(primary).toMatchObject({ code: 'circuitOpen', startupFailureCode: 'malformed' });
    expect(primary).not.toHaveProperty('rendererReset');
    if (next)
      await expect(first).resolves.toMatchObject({ code: 'malformed', rendererReset: true });
    await expect(second).resolves.toMatchObject({ code: 'malformed', rendererReset: true });
    expect(await session.execute(message)).not.toHaveProperty('startupFailureCode');
    expect(prepare).not.toHaveBeenCalled();
    expect(renderer.postMessage).not.toHaveBeenCalled();
    expect(renderer.terminate).toHaveBeenCalledOnce();
    expect(verifier.terminate).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledOnce();
    expect(session.snapshot()).toMatchObject({ activeRequests: 0, circuitOpen: true });
  }
);
