// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  EFFECT_RUNTIME_SANDBOX_READY_MESSAGE,
  type EffectRuntimeFrameResult,
  type EffectRuntimeRenderCommand,
  type EffectRuntimeRenderMessage,
  type EffectRuntimeSceneResult,
} from '../../contracts/effect-runtime/types';
import { isRecord } from '../../contracts/effect-runtime/identity';
import { createEffectRuntimeSandboxExecutor } from './effect-runtime-sandbox';
import { EffectRuntimeSandboxSessionManager } from './effect-runtime-sandbox-session';
import {
  createSandboxInputBitmap,
  createSandboxRenderRequest,
  FakeImageBitmap,
  installSandboxResponder,
  installSynchronousMessageChannel,
} from './effect-runtime-sandbox.test-support';

const runtimeInfoGetUrlMock = vi.hoisted(() => vi.fn());

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: { getURL: runtimeInfoGetUrlMock },
}));

function frameResponse(
  request: EffectRuntimeRenderMessage,
  bitmap = new FakeImageBitmap(request.renderWidth, request.renderHeight)
): EffectRuntimeFrameResult {
  return {
    acknowledged: {
      assetSelectionId: request.assetSelectionRef.id,
      documentId: request.documentRef.id,
    },
    bitmap,
    effectInstanceId: request.effectInstanceId,
    height: request.renderHeight,
    kind: 'frame',
    requestId: request.requestId,
    sequenceId: request.sequenceId,
    snapshotId: request.snapshotId,
    width: request.renderWidth,
  };
}

function failureResponse(
  request: EffectRuntimeRenderMessage,
  code: 'cacheMiss' | 'resourceLimit',
  missingRef?: 'assetSelection' | 'document'
): EffectRuntimeFrameResult {
  if (code === 'cacheMiss') {
    if (!missingRef) throw new Error('Expected a missing immutable reference');
    return {
      code,
      effectInstanceId: request.effectInstanceId,
      kind: 'error',
      missingRef,
      retryInputs: request.inputFrames,
      requestId: request.requestId,
      sequenceId: request.sequenceId,
      snapshotId: request.snapshotId,
    };
  }
  return {
    code,
    effectInstanceId: request.effectInstanceId,
    kind: 'error',
    requestId: request.requestId,
    sequenceId: request.sequenceId,
    snapshotId: request.snapshotId,
  };
}

function id(index: number): string {
  return index.toString(16).padStart(64, '0');
}

function commandWithRefs(index: number, bitmap?: ImageBitmap): EffectRuntimeRenderCommand {
  return {
    ...createSandboxRenderRequest(bitmap),
    assetSelectionRef: { id: id(index + 32) },
    documentRef: { id: id(index) },
    requestId: `request-${index}`,
  };
}

function installBitmapClone(): void {
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn((bitmap: ImageBitmap) =>
      Promise.resolve(new FakeImageBitmap(bitmap.width, bitmap.height))
    )
  );
}

async function materializeImmutablePayloads() {
  return {
    assets: [
      {
        byteLength: 3,
        bytes: new Uint8Array([1, 2, 3]).buffer,
        id: 'asset',
        kind: 'image' as const,
        mimeType: 'image/png',
        sha256: id(48),
      },
    ],
    documentSource: '{}',
  };
}

beforeEach(() => {
  document.body.replaceChildren();
  runtimeInfoGetUrlMock.mockReset().mockReturnValue('chrome-extension://test/sandbox.html');
  vi.stubGlobal('ImageBitmap', FakeImageBitmap);
  installSynchronousMessageChannel();
  installBitmapClone();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('replays inputs and fresh immutable bytes when only the document acknowledgement was evicted', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const first = manager.renderFrame(commandWithRefs(0));
  const iframe = document.querySelector('iframe');
  if (!iframe?.contentWindow) throw new Error('Expected sandbox iframe');
  const requests: EffectRuntimeRenderMessage[] = [];
  const ports: MessagePort[] = [];
  installSandboxResponder(iframe, requests, ports, (request, index) => {
    if (index <= 9) return frameResponse(request);
    return index === 10
      ? failureResponse(request, 'cacheMiss', 'assetSelection')
      : failureResponse(request, 'resourceLimit');
  });
  iframe.dispatchEvent(new Event('load'));
  await first;
  for (let index = 1; index < 9; index += 1) await manager.renderFrame(commandWithRefs(index));

  const bitmap = createSandboxInputBitmap();
  const command = commandWithRefs(0, bitmap);
  const materialize = vi.fn(materializeImmutablePayloads);
  command.materializeImmutablePayloads = materialize;

  await expect(manager.renderFrame(command)).resolves.toMatchObject({ code: 'resourceLimit' });
  expect(requests[9]).toMatchObject({
    assetSelectionRef: { id: command.assetSelectionRef.id },
    documentRef: { id: command.documentRef.id, source: '{}' },
    inputFrames: { source: expect.any(Object) },
  });
  expect(requests[10]).toMatchObject({
    assetSelectionRef: { assets: [expect.objectContaining({ byteLength: 3 })] },
    documentRef: { source: '{}' },
    inputFrames: { source: expect.any(Object) },
  });
  expect(requests[10]!.inputFrames.source?.bitmap).toBe(bitmap);
  expect(materialize).toHaveBeenCalledTimes(2);
  manager.dispose();
  ports.forEach((port) => port.close());
});

it('replays inputs when only the asset acknowledgement remains missing', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const first = manager.renderFrame(commandWithRefs(0));
  const iframe = document.querySelector('iframe');
  if (!iframe?.contentWindow) throw new Error('Expected sandbox iframe');
  const requests: EffectRuntimeRenderMessage[] = [];
  const ports: MessagePort[] = [];
  installSandboxResponder(iframe, requests, ports, (request, index) => {
    if (index === 1) return frameResponse(request);
    if (index === 2) return failureResponse(request, 'cacheMiss', 'assetSelection');
    if (index === 4) return failureResponse(request, 'cacheMiss', 'document');
    return failureResponse(request, 'resourceLimit');
  });
  iframe.dispatchEvent(new Event('load'));
  await first;
  await manager.renderFrame({ ...commandWithRefs(0), requestId: 'forget-asset' });

  const command = { ...commandWithRefs(0, createSandboxInputBitmap()), requestId: 'partial' };
  await expect(manager.renderFrame(command)).resolves.toMatchObject({ code: 'resourceLimit' });
  expect(requests[3]).toMatchObject({
    assetSelectionRef: { assets: [] },
    documentRef: { id: command.documentRef.id },
    inputFrames: { source: expect.any(Object) },
  });
  expect(requests[4]).toMatchObject({
    assetSelectionRef: { assets: [] },
    documentRef: { source: '{}' },
    inputFrames: { source: expect.any(Object) },
  });
  manager.dispose();
  ports.forEach((port) => port.close());
});

it('rejects and closes a late frame from a session cleared by another active request', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const first = manager.renderFrame(commandWithRefs(0));
  const second = manager.renderFrame({ ...commandWithRefs(0), requestId: 'request-late' });
  const iframe = document.querySelector('iframe');
  if (!iframe?.contentWindow) throw new Error('Expected sandbox iframe');
  const requests: EffectRuntimeRenderMessage[] = [];
  const ports: MessagePort[] = [];
  let latePort: MessagePort | undefined;
  installSandboxResponder(iframe, requests, ports, (_request, index, responsePort) => {
    if (index === 1) return {};
    latePort = responsePort;
    return undefined;
  });
  iframe.dispatchEvent(new Event('load'));

  await expect(first).resolves.toMatchObject({ code: 'malformed' });
  const lateBitmap = new FakeImageBitmap(1280, 720);
  if (!latePort || !requests[1]) throw new Error('Expected a pending late response port');
  latePort.postMessage(frameResponse(requests[1], lateBitmap));
  await expect(second).resolves.toMatchObject({ code: 'stale' });
  expect(lateBitmap.close).toHaveBeenCalledOnce();
  manager.dispose();
  ports.forEach((port) => port.close());
});

it('does not clone input bitmaps on a successful warmed request', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const first = manager.renderFrame(commandWithRefs(0));
  const iframe = document.querySelector('iframe');
  if (!iframe?.contentWindow) throw new Error('Expected iframe');
  const requests: EffectRuntimeRenderMessage[] = [];
  const ports: MessagePort[] = [];
  installSandboxResponder(iframe, requests, ports, (request) => frameResponse(request));
  iframe.dispatchEvent(new Event('load'));
  await first;
  await expect(
    manager.renderFrame(commandWithRefs(0, createSandboxInputBitmap()))
  ).resolves.toMatchObject({ kind: 'frame' });
  expect(createImageBitmap).not.toHaveBeenCalled();
  manager.dispose();
  ports.forEach((port) => port.close());
});

it('closes returned inputs from a stale response instead of retrying another request', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const bitmap = createSandboxInputBitmap();
  const result = manager.renderFrame(commandWithRefs(0, bitmap));
  const iframe = document.querySelector('iframe');
  if (!iframe?.contentWindow) throw new Error('Expected iframe');
  const requests: EffectRuntimeRenderMessage[] = [];
  const ports: MessagePort[] = [];
  installSandboxResponder(iframe, requests, ports, (request) => ({
    ...failureResponse(request, 'cacheMiss', 'document'),
    requestId: 'unrelated',
  }));
  iframe.dispatchEvent(new Event('load'));
  await expect(result).resolves.toMatchObject({ code: 'stale' });
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(requests).toHaveLength(1);
  manager.dispose();
  ports.forEach((port) => port.close());
});

function installGpuSceneResponder(
  iframe: HTMLIFrameElement,
  ports: MessagePort[],
  respond: (request: EffectRuntimeRenderMessage, index: number) => unknown
): EffectRuntimeRenderMessage[] {
  const requests: EffectRuntimeRenderMessage[] = [];
  vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((message, options) => {
    if (!isRecord(message) || typeof message['connectionNonce'] !== 'string') {
      throw new Error('Expected sandbox connection nonce');
    }
    const transfer =
      isRecord(options) && Array.isArray(options['transfer']) ? options['transfer'] : [];
    const control = transfer[0] as MessagePort;
    ports.push(control);
    control.onmessage = (event) => {
      if (!isRecord(event.data) || !isRecord(event.data['request'])) {
        throw new Error('Expected sandbox render request');
      }
      const request = event.data['request'] as unknown as EffectRuntimeRenderMessage;
      requests.push(request);
      const response = respond(request, requests.length);
      if (response !== undefined) event.ports[0]?.postMessage(response);
    };
    control.start();
    control.postMessage({
      connectionNonce: message['connectionNonce'],
      type: EFFECT_RUNTIME_SANDBOX_READY_MESSAGE,
    });
  });
  return requests;
}

it('reuses loaded idle sessions across canAdopt and cache-miss retries', async () => {
  const primary = createEffectRuntimeSandboxExecutor({
    ownerDocument: document,
    compositionBackend: 'gpu-scene',
    timeoutMs: 100,
  });
  const ports: MessagePort[] = [];
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    const iframe0 = document.querySelectorAll('iframe')[0];
    if (!iframe0?.contentWindow) throw new Error('Expected foreground iframe');
    const r0 = installGpuSceneResponder(iframe0, ports, (request, index) =>
      index === 1 ? failureResponse(request, 'cacheMiss', 'document') : frameResponse(request)
    );
    iframe0.dispatchEvent(new Event('load'));
    const first = await primary.prepareGpuFrame!(commandWithRefs(0));
    expect(first.kind).toBe('frame');
    release(first);
    expect(r0).toHaveLength(2);
    const reuseContext = primary.gpuFrameReuseContext;

    const warm1 = primary.createWarmExecutor!(() => true)!;
    const iframe1 = document.querySelectorAll('iframe')[1];
    if (!iframe1?.contentWindow) throw new Error('Expected warm iframe');
    installGpuSceneResponder(iframe1, ports, (request) => frameResponse(request));
    iframe1.dispatchEvent(new Event('load'));
    release(await warm1.prepareGpuFrame!(commandWithRefs(1)));
    warm1.dispose();

    release(await primary.prepareGpuFrame!(commandWithRefs(2)));
    expect(primary.gpuFrameReuseContext).toBe(reuseContext);
    expect(document.querySelectorAll('iframe')).toHaveLength(2);
    expect(iframe0.isConnected).toBe(true);

    const warm2 = primary.createWarmExecutor!(() => true)!;
    expect(document.querySelectorAll('iframe')).toHaveLength(2);
    release(await warm2.prepareGpuFrame!(commandWithRefs(3)));
    warm2.dispose();
    expect(r0).toHaveLength(3);
    release(await primary.prepareGpuFrame!(commandWithRefs(4)));
    expect(primary.gpuFrameReuseContext).toBe(reuseContext);
  } finally {
    primary.dispose();
    ports.forEach((port) => port.close());
  }
  expect(document.querySelectorAll('iframe')).toHaveLength(0);
});

it('keeps sticky unhealthy foreground out of recycle and preserves first error', async () => {
  const primary = createEffectRuntimeSandboxExecutor({
    ownerDocument: document,
    compositionBackend: 'gpu-scene',
    timeoutMs: 100,
  });
  const ports: MessagePort[] = [];
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    const iframe0 = document.querySelectorAll('iframe')[0];
    if (!iframe0?.contentWindow) throw new Error('Expected foreground iframe');
    installGpuSceneResponder(iframe0, ports, (request, index) =>
      index === 1 ? failureResponse(request, 'resourceLimit') : frameResponse(request)
    );
    iframe0.dispatchEvent(new Event('load'));

    await expect(primary.prepareGpuFrame!(commandWithRefs(0))).resolves.toMatchObject({
      kind: 'error',
      code: 'resourceLimit',
    });
    const recovered = await primary.prepareGpuFrame!(commandWithRefs(1));
    expect(recovered.kind).toBe('frame');
    release(recovered);

    const warm1 = primary.createWarmExecutor!(() => true)!;
    const iframe1 = document.querySelectorAll('iframe')[1];
    if (!iframe1?.contentWindow) throw new Error('Expected warm iframe');
    installGpuSceneResponder(iframe1, ports, (request) => frameResponse(request));
    iframe1.dispatchEvent(new Event('load'));
    release(await warm1.prepareGpuFrame!(commandWithRefs(2)));
    warm1.dispose();

    release(await primary.prepareGpuFrame!(commandWithRefs(3)));
    expect(iframe0.isConnected).toBe(false);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);

    const warm2 = primary.createWarmExecutor!(() => true)!;
    const iframes = document.querySelectorAll('iframe');
    expect(iframes).toHaveLength(2);
    expect(iframes[1]).not.toBe(iframe0);
    warm2.dispose();
  } finally {
    primary.dispose();
    ports.forEach((port) => port.close());
  }
  expect(document.querySelectorAll('iframe')).toHaveLength(0);
});

it('does not recycle an unloaded session and preserves foreground circuitOpen', async () => {
  const primary = createEffectRuntimeSandboxExecutor({
    ownerDocument: document,
    compositionBackend: 'gpu-scene',
    timeoutMs: 100,
  });
  const ports: MessagePort[] = [];
  const release = (result: EffectRuntimeSceneResult) => {
    if (result.kind === 'frame') result.bitmap.close();
  };
  try {
    const iframe0 = document.querySelectorAll('iframe')[0];
    if (!iframe0) throw new Error('Expected unloaded foreground iframe');
    const warm1 = primary.createWarmExecutor!(() => true)!;
    const iframe1 = document.querySelectorAll('iframe')[1];
    if (!iframe1?.contentWindow) throw new Error('Expected warm iframe');
    installGpuSceneResponder(iframe1, ports, (request) => frameResponse(request));
    iframe1.dispatchEvent(new Event('load'));
    release(await warm1.prepareGpuFrame!(commandWithRefs(0)));
    warm1.dispose();

    release(await primary.prepareGpuFrame!(commandWithRefs(1)));
    expect(iframe0.isConnected).toBe(false);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
  } finally {
    primary.dispose();
    ports.forEach((port) => port.close());
  }
  expect(document.querySelectorAll('iframe')).toHaveLength(0);

  const failedPrimary = createEffectRuntimeSandboxExecutor({
    ownerDocument: document,
    compositionBackend: 'gpu-scene',
    timeoutMs: 100,
  });
  try {
    const brokenIframe = document.querySelectorAll('iframe')[0];
    if (!brokenIframe) throw new Error('Expected failing iframe');
    brokenIframe.dispatchEvent(new Event('error'));
    await Promise.resolve();
    await expect(failedPrimary.prepareGpuFrame!(commandWithRefs(2))).resolves.toMatchObject({
      kind: 'error',
      code: 'circuitOpen',
    });
  } finally {
    failedPrimary.dispose();
  }
  expect(document.querySelectorAll('iframe')).toHaveLength(0);
});

interface CapturedSandboxRequest {
  port: MessagePort;
  request: EffectRuntimeRenderMessage;
}

function errorResponse(
  request: EffectRuntimeRenderMessage,
  code: 'crashed' | 'malformed' | 'outputRejected' | 'resourceLimit' | 'stale' | 'timeout',
  rendererReset?: true
): Record<string, unknown> {
  return {
    code,
    effectInstanceId: request.effectInstanceId,
    kind: 'error',
    ...(rendererReset ? { rendererReset } : {}),
    requestId: request.requestId,
    sequenceId: request.sequenceId,
    snapshotId: request.snapshotId,
  };
}

function installControlledSandbox(iframe: HTMLIFrameElement, ports: MessagePort[]) {
  const requests: EffectRuntimeRenderMessage[] = [];
  const captured = new Map<string, CapturedSandboxRequest>();
  const waiters = new Map<
    string,
    ReturnType<typeof Promise.withResolvers<CapturedSandboxRequest>>
  >();
  installSandboxResponder(iframe, requests, ports, (request, _index, responsePort) => {
    if (!responsePort) throw new Error('Expected per-request response port');
    const entry = { port: responsePort, request };
    captured.set(request.requestId, entry);
    const waiter = waiters.get(request.requestId);
    if (waiter) {
      waiters.delete(request.requestId);
      waiter.resolve(entry);
    }
    return undefined;
  });
  return {
    requests,
    waitFor(requestId: string): Promise<CapturedSandboxRequest> {
      const existing = captured.get(requestId);
      if (existing) return Promise.resolve(existing);
      let waiter = waiters.get(requestId);
      if (!waiter) {
        waiter = Promise.withResolvers<CapturedSandboxRequest>();
        waiters.set(requestId, waiter);
      }
      return waiter.promise;
    },
  };
}

it('keeps the active sandbox and frame reuse after a collateral reset', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const ports: MessagePort[] = [];
  try {
    const warm = manager.renderFrame(commandWithRefs(0));
    const iframe = document.querySelector('iframe');
    if (!iframe?.contentWindow) throw new Error('Expected sandbox iframe');
    const sandbox = installControlledSandbox(iframe, ports);
    iframe.dispatchEvent(new Event('load'));
    const warmEntry = await sandbox.waitFor('request-0');
    warmEntry.port.postMessage(frameResponse(warmEntry.request));
    await expect(warm).resolves.toMatchObject({ kind: 'frame' });
    const contextBeforeTimeout = manager.gpuFrameReuseContext;

    const promiseA = manager.renderFrame(commandWithRefs(1));
    const promiseB = manager.renderFrame(commandWithRefs(2));
    const promiseC = manager.renderFrame(commandWithRefs(3));
    const entryA = await sandbox.waitFor('request-1');
    const entryB = await sandbox.waitFor('request-2');
    expect(sandbox.requests).toHaveLength(3);

    entryA.port.postMessage(errorResponse(entryA.request, 'timeout'));
    const resultA = await promiseA;
    expect(resultA).toMatchObject({ code: 'timeout', kind: 'error', requestId: 'request-1' });
    expect(resultA).not.toHaveProperty('rendererReset');
    const contextAfterA = manager.gpuFrameReuseContext;
    expect(contextAfterA).not.toBe(contextBeforeTimeout);

    const entryC = await sandbox.waitFor('request-3');
    expect(iframe.isConnected).toBe(true);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(entryC.request.documentRef.source).toBe('{}');
    entryC.port.postMessage(frameResponse(entryC.request));
    await expect(promiseC).resolves.toMatchObject({ kind: 'frame', requestId: 'request-3' });

    entryB.port.postMessage(errorResponse(entryB.request, 'timeout', true));
    await expect(promiseB).resolves.toMatchObject({
      code: 'timeout',
      kind: 'error',
      rendererReset: true,
      requestId: 'request-2',
    });
    expect(iframe.isConnected).toBe(true);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(manager.gpuFrameReuseContext).toBe(contextAfterA);

    const promiseD = manager.renderFrame({ ...commandWithRefs(3), requestId: 'request-4' });
    const entryD = await sandbox.waitFor('request-4');
    expect(entryD.request.documentRef.source).toBeUndefined();
    expect(entryD.request.assetSelectionRef.assets).toBeUndefined();
    entryD.port.postMessage(frameResponse(entryD.request));
    await expect(promiseD).resolves.toMatchObject({ kind: 'frame', requestId: 'request-4' });
    expect(manager.gpuFrameReuseContext).toBe(contextAfterA);
  } finally {
    manager.dispose();
    ports.forEach((port) => port.close());
  }
});

it('preserves initiating A diagnostic and active C when marked collateral B resolves first', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const ports: MessagePort[] = [];
  try {
    const warm = manager.renderFrame(commandWithRefs(0));
    const iframe = document.querySelector('iframe');
    if (!iframe?.contentWindow) throw new Error('Expected sandbox iframe');
    const sandbox = installControlledSandbox(iframe, ports);
    iframe.dispatchEvent(new Event('load'));
    const warmEntry = await sandbox.waitFor('request-0');
    warmEntry.port.postMessage(frameResponse(warmEntry.request));
    await expect(warm).resolves.toMatchObject({ kind: 'frame' });
    const contextBeforeTimeout = manager.gpuFrameReuseContext;

    const promiseA = manager.renderFrame(commandWithRefs(1));
    const promiseB = manager.renderFrame(commandWithRefs(2));
    const promiseC = manager.renderFrame(commandWithRefs(3));
    const entryA = await sandbox.waitFor('request-1');
    const entryB = await sandbox.waitFor('request-2');

    entryB.port.postMessage(errorResponse(entryB.request, 'timeout', true));
    await expect(promiseB).resolves.toMatchObject({
      code: 'timeout',
      kind: 'error',
      rendererReset: true,
      requestId: 'request-2',
    });
    expect(iframe.isConnected).toBe(true);
    expect(manager.gpuFrameReuseContext).toBe(contextBeforeTimeout);

    const entryC = await sandbox.waitFor('request-3');
    expect(document.querySelectorAll('iframe')).toHaveLength(1);

    entryA.port.postMessage(errorResponse(entryA.request, 'timeout'));
    const resultA = await promiseA;
    expect(resultA).toMatchObject({ code: 'timeout', kind: 'error', requestId: 'request-1' });
    expect(resultA).not.toHaveProperty('rendererReset');
    const contextAfterA = manager.gpuFrameReuseContext;
    expect(contextAfterA).not.toBe(contextBeforeTimeout);
    expect(iframe.isConnected).toBe(true);

    entryC.port.postMessage(frameResponse(entryC.request));
    await expect(promiseC).resolves.toMatchObject({ kind: 'frame', requestId: 'request-3' });
    expect(iframe.isConnected).toBe(true);
    expect(manager.gpuFrameReuseContext).toBe(contextAfterA);
  } finally {
    manager.dispose();
    ports.forEach((port) => port.close());
  }
});

it('fails closed on unmarked stale or invalid renderer-reset markers from the sandbox port', async () => {
  const manager = new EffectRuntimeSandboxSessionManager(document, {
    loadTimeoutMs: 100,
    requestTimeoutMs: 100,
  });
  const ports: MessagePort[] = [];
  try {
    const promiseA = manager.renderFrame(commandWithRefs(1));
    const promiseB = manager.renderFrame(commandWithRefs(2));
    const firstIframe = document.querySelector('iframe');
    if (!firstIframe?.contentWindow) throw new Error('Expected first sandbox iframe');
    const firstSandbox = installControlledSandbox(firstIframe, ports);
    firstIframe.dispatchEvent(new Event('load'));
    const entryA = await firstSandbox.waitFor('request-1');
    await firstSandbox.waitFor('request-2');

    entryA.port.postMessage(errorResponse(entryA.request, 'stale'));
    const resultA = await promiseA;
    expect(resultA).toMatchObject({ code: 'stale', kind: 'error', requestId: 'request-1' });
    expect(resultA).not.toHaveProperty('rendererReset');
    const resultB = await promiseB;
    expect(resultB).toMatchObject({ code: 'stale', requestId: 'request-2' });
    expect(resultB).not.toHaveProperty('rendererReset');
    expect(firstIframe.isConnected).toBe(false);

    const promiseInvalid = manager.renderFrame(commandWithRefs(3));
    const secondIframe = document.querySelector('iframe');
    if (!secondIframe?.contentWindow) throw new Error('Expected replacement sandbox iframe');
    const secondSandbox = installControlledSandbox(secondIframe, ports);
    secondIframe.dispatchEvent(new Event('load'));
    const entryInvalid = await secondSandbox.waitFor('request-3');

    entryInvalid.port.postMessage(errorResponse(entryInvalid.request, 'resourceLimit', true));
    const resultInvalid = await promiseInvalid;
    expect(resultInvalid).toMatchObject({
      code: 'malformed',
      kind: 'error',
      requestId: 'request-3',
    });
    expect(resultInvalid).not.toHaveProperty('rendererReset');
    expect(secondIframe.isConnected).toBe(false);
  } finally {
    manager.dispose();
    ports.forEach((port) => port.close());
  }
});

it('keeps warm requests live until the primary renderer failure arrives', async () => {
  const executor = createEffectRuntimeSandboxExecutor({
    ownerDocument: document,
    compositionBackend: 'gpu-scene',
    timeoutMs: 1000,
  });
  const ports: MessagePort[] = [];
  try {
    const warm = executor.createWarmExecutor?.(() => true);
    if (!warm?.prepareGpuFrame) throw new Error('Expected warm GPU preparation');
    const iframe = Array.from(document.querySelectorAll('iframe')).at(-1);
    if (!iframe?.contentWindow) throw new Error('Expected warm sandbox iframe');
    const sandbox = installControlledSandbox(iframe, ports);
    iframe.dispatchEvent(new Event('load'));
    const primary = warm.prepareGpuFrame(commandWithRefs(1));
    const collateral = warm.prepareGpuFrame(commandWithRefs(2));
    const current = warm.prepareGpuFrame(commandWithRefs(3));
    const entryA = await sandbox.waitFor('request-1');
    const entryB = await sandbox.waitFor('request-2');

    entryB.port.postMessage(errorResponse(entryB.request, 'timeout', true));
    await expect(collateral).resolves.toMatchObject({ code: 'timeout', rendererReset: true });
    expect(iframe.isConnected).toBe(true);
    const entryC = await sandbox.waitFor('request-3');
    entryC.port.postMessage(frameResponse(entryC.request));
    await expect(current).resolves.toMatchObject({ kind: 'frame', requestId: 'request-3' });

    entryA.port.postMessage(errorResponse(entryA.request, 'timeout'));
    const result = await primary;
    expect(result).toMatchObject({ code: 'timeout', requestId: 'request-1' });
    expect(result).not.toHaveProperty('rendererReset');
    expect(iframe.isConnected).toBe(false);
  } finally {
    executor.dispose();
    ports.forEach((port) => port.close());
  }
});
