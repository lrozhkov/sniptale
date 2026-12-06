import { ANIMATION_TEMPLATE_LIMITS } from '@sniptale/runtime-contracts/animation-template';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { verifyRuntimeAnimationSource } from '../../contracts/effect-runtime/animation';
import { createEffectRuntimeDocumentVerifier } from './document-verifier';
import {
  createAnimationDocument,
  FakeImageBitmap,
  sourceDigest,
} from './request-boundary.test-support';
import type { EffectRuntimeWorkerLike } from './worker-startup';
import { finishWorkerStartupOnFirstListener, workerReadyMessage } from './worker.test-support';

const VERIFIER_REQUEST_TYPE = 'sniptale:effect-runtime:verifier-request';
const VERIFIER_RESPONSE_TYPE = 'sniptale:effect-runtime:verifier-response';

class FakeErrorEvent extends Event implements ErrorEvent {
  readonly colno = 0;
  readonly error = null;
  readonly filename = '';
  readonly lineno = 0;
  readonly message = '';
}

class FakeVerifierWorker implements EffectRuntimeWorkerLike {
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  readonly postMessage = vi.fn();
  readonly terminate = vi.fn();

  constructor(ready = true) {
    if (ready) finishWorkerStartupOnFirstListener(this);
  }

  emit(data: unknown, init: Omit<MessageEventInit<unknown>, 'data'> = {}): void {
    this.onmessage?.(new MessageEvent('message', { data, ...init }));
  }
}

beforeEach(() => {
  vi.stubGlobal('ImageBitmap', FakeImageBitmap);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('waits for private readiness before posting and deep-freezes the verified document clone', async () => {
  const worker = new FakeVerifierWorker(false);
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory: () => worker });
  const source = JSON.stringify(createAnimationDocument(640, 360));
  const digest = await sourceDigest(source);
  const expected = await verifyRuntimeAnimationSource(source, digest);

  const pending = verifier.verify(source, digest);
  expect(worker.postMessage).not.toHaveBeenCalled();

  worker.onmessage?.(workerReadyMessage());
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
  expect(worker.postMessage).toHaveBeenCalledWith(
    { digest, job: 1, source, type: VERIFIER_REQUEST_TYPE },
    []
  );

  worker.emit({
    digest,
    document: structuredClone(expected),
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });

  const result = await pending;
  expect(result).toEqual({ document: expected, ok: true });
  if (result.ok) {
    expect(Object.isFrozen(result.document)).toBe(true);
    expect(Object.isFrozen(result.document.animation)).toBe(true);
    expect(Object.isFrozen(result.document.resources)).toBe(true);
  }
});

it('refuses oversized source strings and invalid digests before constructing or messaging a worker', async () => {
  const workerFactory = vi.fn(() => new FakeVerifierWorker());
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory });
  const oversized = 'x'.repeat(ANIMATION_TEMPLATE_LIMITS.jsonBytes + 1);

  await expect(verifier.verify(oversized, 'a'.repeat(64))).resolves.toEqual({
    code: 'inputRejected',
    ok: false,
  });
  await expect(verifier.verify('{}', 'not-a-sha256')).resolves.toEqual({
    code: 'inputRejected',
    ok: false,
  });
  expect(workerFactory).not.toHaveBeenCalled();
});

it('returns inputRejected for a null document without terminating the reusable worker', async () => {
  const worker = new FakeVerifierWorker();
  const workerFactory = vi.fn(() => worker);
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory });
  const source = JSON.stringify(createAnimationDocument(320, 180));
  const digest = await sourceDigest(source);
  const expected = await verifyRuntimeAnimationSource(source, digest);

  const rejected = verifier.verify('{invalid', 'b'.repeat(64));
  const joined = verifier.verify('{invalid', 'b'.repeat(64));
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
  worker.emit({ digest: 'b'.repeat(64), document: null, job: 1, type: VERIFIER_RESPONSE_TYPE });
  await expect(rejected).resolves.toEqual({ code: 'inputRejected', ok: false });
  await expect(joined).resolves.toEqual({ code: 'inputRejected', ok: false });
  expect(worker.terminate).not.toHaveBeenCalled();

  const accepted = verifier.verify(source, digest);
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
  worker.emit({
    digest,
    document: structuredClone(expected),
    job: 2,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(accepted).resolves.toEqual({ document: expected, ok: true });
  expect(workerFactory).toHaveBeenCalledOnce();
});

it('shares an in-flight check only for the same digest and source', async () => {
  const worker = new FakeVerifierWorker(false);
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory: () => worker });
  const document = createAnimationDocument(320, 180);
  const source = JSON.stringify(document);
  const digest = await sourceDigest(source);

  const first = verifier.verify(source, digest);
  const joined = verifier.verify(source, digest);
  const modified = verifier.verify(source + ' ', digest);
  worker.onmessage?.(workerReadyMessage());
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(worker.postMessage).toHaveBeenNthCalledWith(
    2,
    { digest, job: 2, source: source + ' ', type: VERIFIER_REQUEST_TYPE },
    []
  );
  worker.emit({ digest, document: null, job: 2, type: VERIFIER_RESPONSE_TYPE });
  worker.emit({ digest, document, job: 1, type: VERIFIER_RESPONSE_TYPE });

  await expect(modified).resolves.toEqual({ code: 'inputRejected', ok: false });
  const result = await first;
  expect(result).toEqual({ document, ok: true });
  await expect(joined).resolves.toBe(result);
});

it('handles two simultaneous independent requests out of order and bounds queue depth', async () => {
  const worker = new FakeVerifierWorker();
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory: () => worker });
  const firstDoc = createAnimationDocument(320, 180);
  const secondDoc = createAnimationDocument(640, 360);
  const firstSource = JSON.stringify(firstDoc);
  const secondSource = JSON.stringify(secondDoc);
  const firstDigest = await sourceDigest(firstSource);
  const secondDigest = await sourceDigest(secondSource);

  const first = verifier.verify(firstSource, firstDigest);
  const second = verifier.verify(secondSource, secondDigest);
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));

  await expect(verifier.verify(firstSource + ' ', firstDigest)).resolves.toEqual({
    code: 'queueDepthExceeded',
    ok: false,
  });

  worker.emit({
    digest: secondDigest,
    document: structuredClone(secondDoc),
    job: 2,
    type: VERIFIER_RESPONSE_TYPE,
  });
  worker.emit({
    digest: firstDigest,
    document: structuredClone(firstDoc),
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });

  await expect(Promise.all([first, second])).resolves.toEqual([
    { document: firstDoc, ok: true },
    { document: secondDoc, ok: true },
  ]);
  expect(worker.terminate).not.toHaveBeenCalled();
});

it('accepts a verified package with a default control preset and control groups', async () => {
  const worker = new FakeVerifierWorker();
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory: () => worker });
  const source = JSON.stringify({
    ...createAnimationDocument(10, 10),
    controlGroups: [],
    controls: [{ id: 'strength', kind: 'number', group: 'appearance', defaultValue: 1 }],
    controlPresets: [
      {
        id: 'standard',
        label: { en: 'Standard' },
        theme: { id: 'default', label: { en: 'Default' } },
        style: { id: 'original', label: { en: 'Original' } },
        values: { strength: 2 },
      },
    ],
    defaultControlPresetId: 'standard',
  });
  const digest = await sourceDigest(source);
  const document = await verifyRuntimeAnimationSource(source, digest);
  expect(document?.defaultControlPresetId).toBe('standard');

  const result = verifier.verify(source, digest);
  worker.emit({
    digest,
    document: structuredClone(document),
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(result).resolves.toEqual({ document, ok: true });
  expect(worker.terminate).not.toHaveBeenCalled();
});

it('latches startup constructor and handshake failures with first diagnostic and no broker fallback', async () => {
  const failingFactory = vi.fn(() => {
    throw new Error('blocked');
  });
  const ctorVerifier = createEffectRuntimeDocumentVerifier({ workerFactory: failingFactory });
  const source = JSON.stringify(createAnimationDocument(10, 10));
  const digest = await sourceDigest(source);
  ctorVerifier.preload();
  await expect(ctorVerifier.verify(source, digest)).resolves.toMatchObject({
    code: 'circuitOpen',
    startupFailureCode: 'crashed',
  });
  await expect(ctorVerifier.verify(source, digest)).resolves.toEqual(
    expect.not.objectContaining({ startupFailureCode: expect.anything() })
  );
  expect(failingFactory).toHaveBeenCalledOnce();

  const malformedWorker = new FakeVerifierWorker(false);
  const channel = new MessageChannel();
  const closePort = vi.spyOn(channel.port1, 'close');
  const handshakeVerifier = createEffectRuntimeDocumentVerifier({
    workerFactory: () => malformedWorker,
  });
  const pending = handshakeVerifier.verify(source, digest);
  const joined = handshakeVerifier.verify(source, digest);
  malformedWorker.emit(workerReadyMessage().data, { ports: [channel.port1] });

  await expect(pending).resolves.toEqual({
    code: 'circuitOpen',
    ok: false,
    startupFailureCode: 'malformed',
  });
  await expect(joined).resolves.toEqual({ code: 'circuitOpen', ok: false });
  await expect(handshakeVerifier.verify(source, digest)).resolves.toEqual({
    code: 'circuitOpen',
    ok: false,
  });
  expect(closePort).toHaveBeenCalledOnce();
  expect(malformedWorker.terminate).toHaveBeenCalledOnce();
  channel.port2.close();
});

it('recovers after a verifier startup timeout or initialization failure', async () => {
  vi.useFakeTimers();
  const stalled = new FakeVerifierWorker(false);
  const uninitialized = new FakeVerifierWorker(false);
  const healthy = new FakeVerifierWorker();
  const workerFactory = vi
    .fn()
    .mockReturnValueOnce(stalled)
    .mockReturnValueOnce(uninitialized)
    .mockReturnValueOnce(healthy);
  const verifier = createEffectRuntimeDocumentVerifier({ workerFactory });
  const doc = createAnimationDocument(10, 10);
  const source = JSON.stringify(doc);
  const digest = await sourceDigest(source);

  const timedOut = verifier.verify(source, digest);
  await vi.advanceTimersByTimeAsync(3000);
  await expect(timedOut).resolves.toEqual({ code: 'timeout', ok: false });
  expect(stalled.terminate).toHaveBeenCalledOnce();

  const initFailed = verifier.verify(source, digest);
  uninitialized.onmessage?.(workerReadyMessage(false));
  await expect(initFailed).resolves.toEqual({ code: 'crashed', ok: false });
  expect(uninitialized.terminate).toHaveBeenCalledOnce();

  const recovered = verifier.verify(source, digest);
  await Promise.resolve();
  healthy.emit({
    digest,
    document: structuredClone(doc),
    job: 3,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(recovered).resolves.toEqual({ document: doc, ok: true });
});

it('terminates the worker on postMessage throw, onerror, onmessageerror, and malformed replies', async () => {
  const source = JSON.stringify(createAnimationDocument(10, 10));
  const digest = await sourceDigest(source);

  const postFailWorker = new FakeVerifierWorker();
  postFailWorker.postMessage.mockImplementation(() => {
    throw new Error('clone failed');
  });
  const postVerifier = createEffectRuntimeDocumentVerifier({
    workerFactory: () => postFailWorker,
  });
  await expect(postVerifier.verify(source, digest)).resolves.toEqual({
    code: 'crashed',
    ok: false,
  });
  expect(postFailWorker.terminate).toHaveBeenCalledOnce();

  const crashWorker = new FakeVerifierWorker();
  const crashVerifier = createEffectRuntimeDocumentVerifier({ workerFactory: () => crashWorker });
  const crashed = crashVerifier.verify(source, digest);
  crashWorker.onerror?.(new FakeErrorEvent('error'));
  await expect(crashed).resolves.toEqual({ code: 'crashed', ok: false });
  expect(crashWorker.terminate).toHaveBeenCalledOnce();

  const msgErrWorker = new FakeVerifierWorker();
  const msgErrVerifier = createEffectRuntimeDocumentVerifier({
    workerFactory: () => msgErrWorker,
  });
  const msgErr = msgErrVerifier.verify(source, digest);
  msgErrWorker.onmessageerror?.(new MessageEvent('messageerror'));
  await expect(msgErr).resolves.toEqual({ code: 'malformed', ok: false });
  expect(msgErrWorker.terminate).toHaveBeenCalledOnce();

  const badReplyWorker = new FakeVerifierWorker();
  const badReplyVerifier = createEffectRuntimeDocumentVerifier({
    workerFactory: () => badReplyWorker,
  });
  const badReply = badReplyVerifier.verify(source, digest);
  const leakedBitmap = new FakeImageBitmap(8, 8);
  badReplyWorker.emit({
    digest: 'e'.repeat(64),
    document: { bitmap: leakedBitmap },
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(badReply).resolves.toEqual({ code: 'malformed', ok: false });
  expect(leakedBitmap.close).toHaveBeenCalledOnce();
  expect(badReplyWorker.terminate).toHaveBeenCalledOnce();

  const dupWorker = new FakeVerifierWorker();
  const dupVerifier = createEffectRuntimeDocumentVerifier({ workerFactory: () => dupWorker });
  const doc = createAnimationDocument(10, 10);
  const secondSource = JSON.stringify(createAnimationDocument(20, 20));
  const secondDigest = await sourceDigest(secondSource);
  const first = dupVerifier.verify(source, digest);
  const second = dupVerifier.verify(secondSource, secondDigest);
  dupWorker.emit({
    digest,
    document: structuredClone(doc),
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(first).resolves.toEqual({ document: doc, ok: true });
  dupWorker.emit({
    digest,
    document: structuredClone(doc),
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(second).resolves.toEqual({ code: 'malformed', ok: false });
  expect(dupWorker.terminate).toHaveBeenCalledOnce();
});

it('enforces bounded deadlines on timer expiry and monotonic clock overrun, and cancels cleanly on reset', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const monotonic = vi.spyOn(performance, 'now').mockReturnValue(0);
  const doc = createAnimationDocument(10, 10);
  const source = JSON.stringify(doc);
  const digest = await sourceDigest(source);

  const overdueWorker = new FakeVerifierWorker();
  const overdueVerifier = createEffectRuntimeDocumentVerifier({
    timeoutMs: 25,
    workerFactory: () => overdueWorker,
  });
  const overdue = overdueVerifier.verify(source, digest);
  monotonic.mockReturnValue(30);
  vi.setSystemTime(Date.now() - 5000);
  overdueWorker.emit({
    digest,
    document: structuredClone(doc),
    job: 1,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(overdue).resolves.toEqual({ code: 'timeout', ok: false });
  expect(overdueWorker.terminate).toHaveBeenCalledOnce();

  const timerWorker = new FakeVerifierWorker();
  const timerVerifier = createEffectRuntimeDocumentVerifier({
    timeoutMs: 25,
    workerFactory: () => timerWorker,
  });
  const timedOut = timerVerifier.verify(source, digest);
  await vi.advanceTimersByTimeAsync(10);
  const timerFollower = timerVerifier.verify(source, digest);
  await vi.advanceTimersByTimeAsync(15);
  await expect(timedOut).resolves.toEqual({ code: 'timeout', ok: false });
  await expect(timerFollower).resolves.toEqual({ code: 'timeout', ok: false });
  expect(timerWorker.postMessage).toHaveBeenCalledOnce();
  expect(timerWorker.terminate).toHaveBeenCalledOnce();

  const resetWorker = new FakeVerifierWorker();
  const replacement = new FakeVerifierWorker();
  const factory = vi.fn().mockReturnValueOnce(resetWorker).mockReturnValueOnce(replacement);
  const resetVerifier = createEffectRuntimeDocumentVerifier({
    timeoutMs: 100,
    workerFactory: factory,
  });
  const stale = resetVerifier.verify(source, digest);
  const joined = resetVerifier.verify(source, digest);
  resetVerifier.reset();
  await expect(stale).resolves.toEqual({ code: 'stale', ok: false });
  await expect(joined).resolves.toEqual({ code: 'stale', ok: false });
  expect(resetWorker.terminate).toHaveBeenCalledOnce();

  const afterReset = resetVerifier.verify(source, digest);
  replacement.emit({
    digest,
    document: structuredClone(doc),
    job: 2,
    type: VERIFIER_RESPONSE_TYPE,
  });
  await expect(afterReset).resolves.toEqual({ document: doc, ok: true });
});
