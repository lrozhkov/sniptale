import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEffectRuntimeAssetSelectionId } from '../../contracts/effect-runtime/immutable-refs';

import {
  EFFECT_RUNTIME_PROTOCOL_VERSION,
  EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL,
  EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE,
  EFFECT_RUNTIME_WORKER_MODEL_REQUEST,
  EFFECT_RUNTIME_WORKER_READY,
  EFFECT_RUNTIME_WORKER_REQUEST,
  EFFECT_RUNTIME_WORKER_RESPONSE,
  type EffectRuntimeRenderMessage,
  type EffectRuntimeWorkerMessage,
} from '../../contracts/effect-runtime/types';
import { verifyRuntimeAnimationSource } from '../../contracts/effect-runtime/animation';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime';
import { createAnimationDocument } from './request-boundary.test-support';
import { EffectRuntimePreparationError, prepareEffectRuntimeWorkerRequest } from './prepare-frame';
import { createEffectRuntimeBrokerSession } from './session';
import { attachEffectRuntimeSandbox, type EffectRuntimeSandboxWindow } from './runtime';
import { PendingEffectRuntimeRequest } from '../../workflows/video/effect-runtime-sandbox-request';
import { getEffectRuntimeIdentity } from '../../contracts/effect-runtime/identity';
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
  constructor(
    ready = true,
    private readonly echoRequest = false
  ) {
    if (ready) finishWorkerStartupOnFirstListener(this);
  }
  postMessage(message?: EffectRuntimeWorkerMessage): void {
    const request = (this.echoRequest && message) || createWorkerRequest();
    const output =
      request.type === EFFECT_RUNTIME_WORKER_MODEL_REQUEST
        ? { kind: 'model-ready' }
        : {
            bitmap: new FakeBitmap(request.renderWidth, request.renderHeight),
            height: request.renderHeight,
            kind: 'frame',
            width: request.renderWidth,
          };
    this.onmessage?.(
      new MessageEvent('message', {
        data: {
          result: {
            ...output,
            acknowledged: {
              assetSelectionId: request.assetSelectionRef.id,
              documentId: request.documentRef.id,
            },
            effectInstanceId: request.effectInstanceId,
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

it('rechecks Gallery interest on native ports after verification and before renderer dispatch', async () => {
  const [modelInput, frameInput] = await Promise.all([
    createMessage('Advisory effect'),
    createMessage('Required effect'),
  ]);
  const verifying = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const worker = new ReplyWorker(true, true);
  const dispatched = vi.spyOn(worker, 'postMessage').mockImplementation((request) => {
    worker.onmessage?.(
      new MessageEvent('message', {
        data: {
          result: { ...getEffectRuntimeIdentity(request), kind: 'error', code: 'outputRejected' },
          type: EFFECT_RUNTIME_WORKER_RESPONSE,
        },
      })
    );
  });
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    verifierWorkerFactory: () => {
      const verifier = new VerifierWorkerStub();
      const dispatch = verifier.postMessage.getMockImplementation()!;
      verifier.postMessage.mockImplementation((message) => {
        if (message.digest !== modelInput.documentRef.id) dispatch(message);
        else {
          verifying.resolve();
          void release.promise.then(() => dispatch(message));
        }
      });
      return verifier;
    },
  });
  const control = new MessageChannel();
  const nonce = '3afcbe8c-1224-4d43-aff0-8f38f58d2903';
  let connect!: Parameters<EffectRuntimeSandboxWindow['addEventListener']>[1];
  attachEffectRuntimeSandbox(
    {
      parent: null,
      addEventListener: (_type, listener) => {
        connect = listener;
      },
    },
    session,
    nonce
  );
  connect({
    data: { type: EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE, connectionNonce: nonce },
    ports: [control.port1],
    source: null,
  });
  const interest = new AbortController();
  const active = new Set<PendingEffectRuntimeRequest>();
  const request = (message: EffectRuntimeRenderMessage, signal?: AbortSignal) =>
    new PendingEffectRuntimeRequest({
      active,
      current: { controlPort: control.port2 },
      request: message,
      timeoutMs: 2000,
      clearSession: vi.fn(),
      ...(signal ? { signal } : {}),
    });
  const originalPost = MessagePort.prototype.postMessage;
  let heldCancel = false;
  const delayed = vi.spyOn(MessagePort.prototype, 'postMessage').mockImplementation(function (
    this: MessagePort,
    data: unknown,
    transfer?: Transferable[] | StructuredSerializeOptions
  ) {
    if (data === EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL && !heldCancel) {
      heldCancel = true;
      return;
    }
    Reflect.apply(originalPost, this, transfer ? [data, transfer] : [data]);
  });
  const pending = request(
    { ...modelInput, kind: 'prepareModel', requestId: 'obsolete' },
    interest.signal
  );
  const model = pending.start();
  try {
    await verifying.promise;
    interest.abort();
    expect(heldCancel).toBe(true);
    release.resolve();
    await expect(model).resolves.toMatchObject({ kind: 'error', code: 'stale' });
    expect(dispatched).not.toHaveBeenCalled();
    const frame = request({ ...frameInput, requestId: 'required' });
    await expect(frame.start()).resolves.toMatchObject({
      kind: 'error',
      code: 'outputRejected',
      requestId: 'required',
    });
    expect(dispatched).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ requestId: 'required', type: EFFECT_RUNTIME_WORKER_REQUEST }),
      expect.any(Array)
    );
    expect(active.size).toBe(0);
  } finally {
    release.resolve();
    delayed.mockRestore();
    control.port1.close();
    control.port2.close();
    await model;
  }
});

it('verifies upcoming immutable inputs while a required frame owns the renderer', async () => {
  const [requiredInput, upcomingInput] = await Promise.all([
    createMessage('Current frame'),
    createMessage('Upcoming model'),
  ]);
  const worker = new ReplyWorker(true, true);
  const submitted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const dispatch = worker.postMessage.bind(worker);
  const send = vi.spyOn(worker, 'postMessage').mockImplementation((request) => {
    if (request?.requestId === 'required') {
      submitted.resolve();
      void release.promise.then(() => dispatch(request));
    } else dispatch(request);
  });
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    verifierWorkerFactory: () => new VerifierWorkerStub(),
  });
  const frame = session.execute({ ...requiredInput, requestId: 'required' });
  await submitted.promise;
  try {
    await expect(session.execute({ ...upcomingInput, kind: 'verifyModelInputs' })).resolves.toEqual(
      {
        requestId: upcomingInput.requestId,
        sequenceId: upcomingInput.sequenceId,
        snapshotId: upcomingInput.snapshotId,
        effectInstanceId: upcomingInput.effectInstanceId,
        kind: 'model-inputs-verified',
        acknowledged: {
          documentId: upcomingInput.documentRef.id,
          assetSelectionId: upcomingInput.assetSelectionRef.id,
        },
      }
    );
    expect(send).toHaveBeenCalledOnce();
    expect(session.snapshot()).toMatchObject({ activeRequests: 1, consecutiveFailures: 0 });
  } finally {
    release.resolve();
    await frame;
  }
  const model = await session.execute({
    ...upcomingInput,
    kind: 'prepareModel',
    documentRef: { id: upcomingInput.documentRef.id },
    assetSelectionRef: { id: upcomingInput.assetSelectionRef.id },
  });
  expect(model).toMatchObject({ kind: 'model-ready' });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]![0]).toMatchObject({
    type: EFFECT_RUNTIME_WORKER_MODEL_REQUEST,
    documentRef: {
      id: upcomingInput.documentRef.id,
      document: expect.objectContaining({ animation: expect.any(Object) }),
    },
    assetSelectionRef: { id: upcomingInput.assetSelectionRef.id, assets: {} },
  });
});

it('verifies a model once and admits the later frame with references on the same GPU worker', async () => {
  const message = await createMessage();
  const worker = new ReplyWorker(true, true);
  const submit = vi.spyOn(worker, 'postMessage');
  const workerFactory = vi.fn(() => worker);
  const verifier = new VerifierWorkerStub();
  const modelVerifier = new VerifierWorkerStub();
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory,
    verifierWorkerFactory: vi.fn().mockReturnValueOnce(verifier).mockReturnValue(modelVerifier),
  });
  const model = await session.execute({ ...message, kind: 'prepareModel' });
  expect(model).toMatchObject({
    kind: 'model-ready',
    acknowledged: {
      documentId: message.documentRef.id,
      assetSelectionId: message.assetSelectionRef.id,
    },
  });
  expect(model).not.toHaveProperty('bitmap');
  expect(submit).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      type: EFFECT_RUNTIME_WORKER_MODEL_REQUEST,
      documentRef: { id: message.documentRef.id, document: createAnimationDocument(10, 10) },
    }),
    expect.any(Array)
  );
  const frame = await session.execute({
    ...message,
    requestId: 'actual-frame',
    documentRef: { id: message.documentRef.id },
    assetSelectionRef: { id: message.assetSelectionRef.id },
    renderWidth: 8,
    renderHeight: 8,
    time: 1.5,
    frameIndex: 45,
    progress: 0.75,
  });
  expect(frame).toMatchObject({ kind: 'frame', requestId: 'actual-frame', width: 8, height: 8 });
  expect(submit).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      type: EFFECT_RUNTIME_WORKER_REQUEST,
      documentRef: { id: message.documentRef.id },
      time: 1.5,
    }),
    expect.any(Array)
  );
  expect(workerFactory).toHaveBeenCalledOnce();
  expect(modelVerifier.postMessage).toHaveBeenCalledOnce();
  expect(verifier.postMessage).not.toHaveBeenCalled();
});

it.each([undefined, 'gpu-scene-plan'] as const)(
  'refuses a model on a session without the playback capability (%s)',
  async (compositionBackend) => {
    const message = await createMessage();
    const worker = new ReplyWorker(true, true);
    const submit = vi.spyOn(worker, 'postMessage');
    const session = createEffectRuntimeBrokerSession({
      ...(compositionBackend ? { compositionBackend } : {}),
      workerFactory: () => worker,
    });
    await expect(session.execute({ ...message, kind: 'prepareModel' })).resolves.toMatchObject({
      kind: 'error',
      code: 'inputRejected',
    });
    expect(submit).not.toHaveBeenCalled();
  }
);

it('defers a model that is still in preparation when a real frame arrives', async () => {
  const message = await createMessage();
  const worker = new ReplyWorker(true, true);
  const submit = vi.spyOn(worker, 'postMessage');
  const modelStarted = Promise.withResolvers<void>();
  const frameStarted = Promise.withResolvers<void>();
  const releaseModel = Promise.withResolvers<void>();
  const releaseFrame = Promise.withResolvers<void>();
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    async prepare(request) {
      if (request.kind === 'prepareModel') {
        modelStarted.resolve();
        await releaseModel.promise;
      } else {
        frameStarted.resolve();
        await releaseFrame.promise;
      }
      return prepareEffectRuntimeWorkerRequest(request);
    },
  });
  const model = session.execute({ ...message, kind: 'prepareModel' });
  await modelStarted.promise;
  const frame = session.execute({ ...message, requestId: 'foreground' });
  await frameStarted.promise;
  releaseModel.resolve();
  await expect(model).resolves.toMatchObject({ kind: 'error', code: 'stale' });
  expect(submit).not.toHaveBeenCalled();
  expect(session.snapshot().consecutiveFailures).toBe(0);
  releaseFrame.resolve();
  await expect(frame).resolves.toMatchObject({ kind: 'frame', requestId: 'foreground' });
  expect(submit).toHaveBeenCalledOnce();
});

it('keeps both foreground admissions while a model is waiting for its inputs', async () => {
  const message = await createMessage();
  const modelStarted = Promise.withResolvers<void>();
  const bothFramesStarted = Promise.withResolvers<void>();
  const releaseModel = Promise.withResolvers<void>();
  const releaseFrames = Promise.withResolvers<void>();
  let required = 0;
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => new ReplyWorker(true, true),
    async prepare(request) {
      if (request.kind === 'prepareModel') {
        modelStarted.resolve();
        await releaseModel.promise;
      } else {
        if (++required === 2) bothFramesStarted.resolve();
        await releaseFrames.promise;
      }
      return prepareEffectRuntimeWorkerRequest(request);
    },
  });
  const model = session.execute({ ...message, kind: 'prepareModel' });
  await modelStarted.promise;
  const frames = [1, 2].map((n) => session.execute({ ...message, requestId: 'foreground-' + n }));
  try {
    const second = frames[1]!;
    await expect(
      Promise.race([
        bothFramesStarted.promise.then(() => 'admitted'),
        second.then((result) => (result.kind === 'error' ? result.code : result.kind)),
      ])
    ).resolves.toBe('admitted');
    await expect(session.execute({ ...message, kind: 'prepareModel' })).resolves.toMatchObject({
      code: 'stale',
    });
    releaseModel.resolve();
    await expect(model).resolves.toMatchObject({ code: 'stale' });
  } finally {
    releaseModel.resolve();
    releaseFrames.resolve();
    await Promise.allSettled([model, ...frames]);
  }
  await expect(Promise.all(frames)).resolves.toEqual([
    expect.objectContaining({ kind: 'frame', requestId: 'foreground-1' }),
    expect.objectContaining({ kind: 'frame', requestId: 'foreground-2' }),
  ]);
});

it('rechecks foreground priority after the renderer sends its ready reply', async () => {
  const message = await createMessage();
  const worker = new ReplyWorker(false, true);
  const submit = vi.spyOn(worker, 'postMessage');
  const modelPrepared = Promise.withResolvers<void>();
  const framePrepared = Promise.withResolvers<void>();
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    async prepare(request) {
      const prepared = await prepareEffectRuntimeWorkerRequest(request);
      queueMicrotask(
        request.kind === 'prepareModel' ? modelPrepared.resolve : framePrepared.resolve
      );
      return prepared;
    },
  });
  const model = session.execute({ ...message, kind: 'prepareModel' });
  await modelPrepared.promise;
  await new Promise<void>((resolve) => setImmediate(resolve));
  const frame = session.execute({ ...message, requestId: 'foreground' });
  await framePrepared.promise;
  expect(submit).not.toHaveBeenCalled();
  worker.onmessage?.(
    new MessageEvent('message', {
      data: { initialized: true, type: EFFECT_RUNTIME_WORKER_READY },
    })
  );
  await expect(model).resolves.toMatchObject({ code: 'stale' });
  await expect(frame).resolves.toMatchObject({ kind: 'frame', requestId: 'foreground' });
  expect(submit).toHaveBeenCalledOnce();
});

it('preserves the required verifier startup code after an already-posted model resets the renderer', async () => {
  const [modelInput, frameInput] = await Promise.all([
    createMessage('Advisory effect'),
    createMessage('Required effect'),
  ]);
  const requiredVerifier = new VerifierWorkerStub(false);
  const modelVerifier = new VerifierWorkerStub();
  const verifierWorkerFactory = vi.fn(() => modelVerifier).mockReturnValueOnce(requiredVerifier);
  const worker = new ReplyWorker(true, true);
  const posted = Promise.withResolvers<void>();
  const post = vi.spyOn(worker, 'postMessage').mockImplementation(() => posted.resolve());
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    verifierWorkerFactory,
  });
  const model = session.execute({ ...modelInput, kind: 'prepareModel' });
  await posted.promise;
  const frame = session.execute(frameInput);
  worker.onerror?.(new Event('error') as ErrorEvent);
  await expect(model).resolves.toMatchObject({ code: 'crashed' });
  requiredVerifier.onmessageerror?.(new MessageEvent('messageerror'));
  await expect(frame).resolves.toMatchObject({
    requestId: frameInput.requestId,
    code: 'circuitOpen',
    startupFailureCode: 'malformed',
  });
  expect(post).toHaveBeenCalledOnce();
});

it('retires a cancelled model after verifier completion without posting to the renderer', async () => {
  const [modelInput, frameInput] = await Promise.all([
    createMessage('Future model'),
    createMessage('Required frame'),
  ]);
  const verifying = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const worker = new ReplyWorker(true, true);
  const posted = vi.spyOn(worker, 'postMessage');
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    verifierWorkerFactory: () => {
      const verifier = new VerifierWorkerStub();
      const verify = verifier.postMessage.getMockImplementation()!;
      verifier.postMessage.mockImplementation((message) => {
        if (message.digest !== modelInput.documentRef.id) verify(message);
        else {
          verifying.resolve();
          void complete.promise.then(() => verify(message));
        }
      });
      return verifier;
    },
  });
  const interest = new AbortController();
  const model = session.execute(
    { ...modelInput, kind: 'prepareModel' },
    { signal: interest.signal }
  );
  await verifying.promise;
  interest.abort();
  complete.resolve();
  await expect(model).resolves.toMatchObject({ kind: 'error', code: 'stale' });
  expect(posted).not.toHaveBeenCalled();
  await expect(session.execute(frameInput)).resolves.toMatchObject({ kind: 'frame' });
  expect(posted).toHaveBeenCalledOnce();
});

it('allows both required frames to finish while a model is waiting for authorization', async () => {
  const message = await createMessage();
  const offered = Promise.withResolvers<void>();
  const authorize = Promise.withResolvers<boolean>();
  const worker = new ReplyWorker(true, true);
  const posted = vi.spyOn(worker, 'postMessage');
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
  });
  const model = session.execute(
    { ...message, kind: 'prepareModel', requestId: 'future' },
    {
      signal: new AbortController().signal,
      authorize() {
        offered.resolve();
        return authorize.promise;
      },
    }
  );
  await offered.promise;
  expect(posted).not.toHaveBeenCalled();
  const required = ['first', 'second'].map((requestId) =>
    session.execute({ ...message, requestId })
  );
  try {
    await expect(Promise.all(required)).resolves.toEqual([
      expect.objectContaining({ kind: 'frame', requestId: 'first' }),
      expect.objectContaining({ kind: 'frame', requestId: 'second' }),
    ]);
    expect(posted).toHaveBeenCalledTimes(2);
  } finally {
    authorize.resolve(true);
    await Promise.allSettled([model, ...required]);
  }
  await expect(model).resolves.toMatchObject({ kind: 'model-ready', requestId: 'future' });
  expect(posted).toHaveBeenCalledTimes(3);
});

it('keeps the common renderer startup cause for the first required frame', async () => {
  const message = await createMessage();
  const requiredVerifier = new VerifierWorkerStub();
  const modelVerifier = new VerifierWorkerStub(false);
  const created = Promise.withResolvers<void>();
  const verifierWorkerFactory = vi
    .fn(() => {
      created.resolve();
      return modelVerifier;
    })
    .mockReturnValueOnce(requiredVerifier);
  const worker = new ReplyWorker(false, true);
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
    verifierWorkerFactory,
  });
  const firstModel = session.execute({
    ...message,
    kind: 'prepareModel',
    requestId: 'model-first',
  });
  await created.promise;
  modelVerifier.onerror?.(new Event('error') as ErrorEvent);
  await expect(firstModel).resolves.toMatchObject({ code: 'circuitOpen' });
  expect(await firstModel).not.toHaveProperty('startupFailureCode');
  worker.onmessageerror?.(new MessageEvent('messageerror'));
  const nextModel = await session.execute({
    ...message,
    kind: 'prepareModel',
    requestId: 'model-next',
  });
  expect(nextModel).toMatchObject({ code: 'circuitOpen' });
  expect(nextModel).not.toHaveProperty('startupFailureCode');
  await expect(session.execute(message)).resolves.toMatchObject({
    code: 'circuitOpen',
    startupFailureCode: 'malformed',
  });
  expect(await session.execute(message)).not.toHaveProperty('startupFailureCode');
});

it('counts failures only for the required frame circuit', async () => {
  const message = await createMessage();
  const worker = new ReplyWorker(true, true);
  const respond = worker.postMessage.bind(worker);
  vi.spyOn(worker, 'postMessage').mockImplementation((request) => {
    if (!request?.requestId.startsWith('refuse')) {
      respond(request);
      return;
    }
    worker.onmessage?.(
      new MessageEvent('message', {
        data: {
          type: EFFECT_RUNTIME_WORKER_RESPONSE,
          result: {
            kind: 'error',
            code: 'resourceLimit',
            effectInstanceId: request.effectInstanceId,
            requestId: request.requestId,
            sequenceId: request.sequenceId,
            snapshotId: request.snapshotId,
          },
        },
      })
    );
  });
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => worker,
  });
  await expect(
    session.execute({ ...message, requestId: 'refuse-advisory', kind: 'prepareModel' })
  ).resolves.toMatchObject({ code: 'resourceLimit' });
  await expect(
    session.execute({ ...message, requestId: 'refuse-required-1' })
  ).resolves.toMatchObject({ code: 'resourceLimit' });
  await expect(
    session.execute({ ...message, requestId: 'known-model', kind: 'prepareModel' })
  ).resolves.toMatchObject({ kind: 'model-ready' });
  expect(session.snapshot().consecutiveFailures).toBe(1);
  await expect(
    session.execute({ ...message, requestId: 'refuse-required-2' })
  ).resolves.toMatchObject({ code: 'resourceLimit' });
  expect(session.snapshot().consecutiveFailures).toBe(2);
  await expect(session.execute({ ...message, requestId: 'required' })).resolves.toMatchObject({
    kind: 'frame',
    requestId: 'required',
  });
});

it('verifies two distinct required documents while advisory verification is held', async () => {
  const [modelInput, firstInput, secondInput] = await Promise.all([
    createMessage('Advisory effect'),
    createMessage('First required effect'),
    createMessage('Second required effect'),
  ]);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: () => new ReplyWorker(true, true),
    verifierWorkerFactory: () => {
      const worker = new VerifierWorkerStub();
      const dispatch = worker.postMessage.getMockImplementation()!;
      worker.postMessage.mockImplementation((message) => {
        if (message.digest !== modelInput.documentRef.id) dispatch(message);
        else {
          entered.resolve();
          void release.promise.then(() => dispatch(message));
        }
      });
      return worker;
    },
  });
  const model = session.execute({ ...modelInput, requestId: 'advisory', kind: 'prepareModel' });
  await entered.promise;
  const first = session.execute({ ...firstInput, requestId: 'required-1' });
  const second = session.execute({ ...secondInput, requestId: 'required-2' });
  try {
    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ kind: 'frame', requestId: 'required-1' }),
      expect.objectContaining({ kind: 'frame', requestId: 'required-2' }),
    ]);
  } finally {
    release.resolve();
    await model;
  }
});

it('recovers a required frame when a model retires the renderer before that frame was sent', async () => {
  const [modelInput, frameInput] = await Promise.all([
    createMessage('Advisory effect'),
    createMessage('Required effect'),
  ]);
  const modelSent = Promise.withResolvers<void>();
  const requiredPrepared = Promise.withResolvers<void>();
  const initial = new ReplyWorker(true, true);
  const replacement = new ReplyWorker(true, true);
  initial.postMessage = vi.fn(() => modelSent.resolve());
  const submitRequired = vi.spyOn(replacement, 'postMessage');
  const factory = vi.fn().mockReturnValueOnce(initial).mockReturnValueOnce(replacement);
  const session = createEffectRuntimeBrokerSession({
    compositionBackend: 'gpu-scene',
    workerFactory: factory,
    async prepare(request) {
      const prepared = await prepareEffectRuntimeWorkerRequest(request);
      if (request.kind !== 'prepareModel') queueMicrotask(requiredPrepared.resolve);
      return prepared;
    },
  });
  vi.useFakeTimers();
  try {
    const model = session.execute({ ...modelInput, kind: 'prepareModel', requestId: 'advisory' });
    await modelSent.promise;
    const required = session.execute({ ...frameInput, requestId: 'required' });
    await requiredPrepared.promise;
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(EFFECT_RUNTIME_RESOURCE_LIMITS.renderTimeoutMs);
    await expect(model).resolves.toMatchObject({ kind: 'error', code: 'timeout' });
    await expect(required).resolves.toMatchObject({ kind: 'frame', requestId: 'required' });
    expect(initial.terminate).toHaveBeenCalledOnce();
    expect(submitRequired).toHaveBeenCalledOnce();
    expect(session.snapshot().consecutiveFailures).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

async function createMessage(label?: string): Promise<EffectRuntimeRenderMessage> {
  const document = createAnimationDocument(10, 10);
  const documentSource = JSON.stringify(label ? { ...document, label: { en: label } } : document);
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
  const following = { ...message, requestId: 'request-2', sequenceId: 2 };
  const verifierWorker = new VerifierWorkerStub();
  const verifierWorkerFactory = vi.fn(() => verifierWorker);
  const verification = Promise.withResolvers<{ digest: string; job: number; source: string }>();
  verifierWorker.postMessage.mockImplementation((request) => verification.resolve(request));
  const prepare = vi.fn(prepareEffectRuntimeWorkerRequest);
  const session = createEffectRuntimeBrokerSession({
    prepare,
    verifierWorkerFactory,
    workerFactory: () => new ReplyWorker(true, true),
  });

  const first = session.execute(message);
  const second = session.execute(following);
  const { digest, job, source } = await verification.promise;
  expect(session.snapshot().activeRequests).toBe(2);
  verifierWorker.onmessage?.(
    new MessageEvent('message', {
      data: {
        digest,
        document: await verifyRuntimeAnimationSource(source, digest),
        job,
        type: 'sniptale:effect-runtime:verifier-response',
      },
    })
  );
  await expect(first).resolves.toMatchObject({ kind: 'frame', requestId: message.requestId });
  await expect(second).resolves.toMatchObject({ kind: 'frame', requestId: following.requestId });
  expect(prepare.mock.calls[0]![0].document).toBe(prepare.mock.calls[1]![0].document);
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
    const verificationStarted = Promise.withResolvers<void>();
    verifier.postMessage.mockImplementation(() => verificationStarted.resolve());
    const prepare = vi.fn().mockResolvedValue(createWorkerRequest());
    const session = createEffectRuntimeBrokerSession({
      compositionBackend: 'gpu-scene',
      prepare,
      verifierWorkerFactory: () => verifier,
      workerFactory: factory,
    });

    const first = session.execute(message);
    const second = session.execute(message);
    await verificationStarted.promise;
    expect(session.snapshot().activeRequests).toBe(2);
    expect(verifier.postMessage).toHaveBeenCalledOnce();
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
