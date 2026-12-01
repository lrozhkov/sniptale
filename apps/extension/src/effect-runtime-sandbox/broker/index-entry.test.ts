import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { verifyRuntimeAnimationSource } from '../../contracts/effect-runtime/animation';
import { createEffectRuntimeAssetSelectionId } from '../../contracts/effect-runtime/immutable-refs';

import {
  EFFECT_RUNTIME_PROTOCOL_VERSION,
  EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_READY_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
} from '../../contracts/effect-runtime/types';
import { createAnimationDocument } from './request-boundary.test-support';
import { finishWorkerStartupOnFirstListener } from './worker.test-support';

const entryControl = vi.hoisted(() => ({
  failVerifierPostMessage: false,
  verifierConstructed: 0,
  workerConstructed: 0,
}));

vi.mock('../worker/index?worker&inline', () => ({
  default: class FakeWorker {
    onerror = null;
    onmessage = null;
    onmessageerror = null;
    constructor() {
      entryControl.workerConstructed += 1;
      finishWorkerStartupOnFirstListener(this);
    }
    postMessage(): void {
      throw new Error('worker unavailable');
    }
    terminate(): void {}
  },
}));

vi.mock('../verifier/index?worker&inline', () => ({
  default: class FakeVerifierWorker {
    onerror = null;
    onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
    onmessageerror = null;
    constructor() {
      entryControl.verifierConstructed += 1;
      finishWorkerStartupOnFirstListener(this);
    }
    postMessage(message: { digest: string; job: number; source: string }): void {
      if (entryControl.failVerifierPostMessage) throw new Error('verifier unavailable');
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
    }
    terminate(): void {}
  },
}));

const CONNECTION_NONCE = '133a130d-543f-4b31-a4ba-52ec1c16505d';
type SandboxListener = (event: {
  data: unknown;
  ports: readonly MessagePort[];
  source: MessageEventSource | null;
}) => void;

afterEach(() => {
  entryControl.failVerifierPostMessage = false;
  entryControl.verifierConstructed = 0;
  entryControl.workerConstructed = 0;
  vi.unstubAllGlobals();
});

it('installs the guarded broker entrypoint on the sandbox window', async () => {
  vi.resetModules();
  const parent = new MessageChannel();
  const listeners: SandboxListener[] = [];
  const addEventListener = vi.fn((_type, next) => {
    listeners.push(next);
  });
  const sandboxWindow = {
    addEventListener,
    location: { hash: `#connectionNonce=${CONNECTION_NONCE}` },
    parent: parent.port1,
  };
  vi.stubGlobal('window', sandboxWindow);

  await import('../index');

  expect(addEventListener).toHaveBeenCalledWith('message', expect.any(Function));
  expect(() => Reflect.get(sandboxWindow, 'fetch')).toThrow(
    'SNIPTALE_EFFECT_RUNTIME_API_DENIED:fetch'
  );
  await connectAndExecute(listeners[0]!, parent);
  expect(entryControl.verifierConstructed).toBe(1);
  expect(entryControl.workerConstructed).toBe(1);
});

it('does not attach a broker when the URL capability is absent', async () => {
  vi.resetModules();
  const parent = new MessageChannel();
  const addEventListener = vi.fn();
  const sandboxWindow = {
    addEventListener,
    location: { hash: '' },
    parent: parent.port1,
  };
  vi.stubGlobal('window', sandboxWindow);

  await import('../index');

  expect(addEventListener).not.toHaveBeenCalled();
  expect(() => Reflect.get(sandboxWindow, 'fetch')).toThrow(
    'SNIPTALE_EFFECT_RUNTIME_API_DENIED:fetch'
  );
  parent.port1.close();
  parent.port2.close();
});

it('fails closed without broker-thread fallback when the bundled verifier worker refuses postMessage', async () => {
  vi.resetModules();
  entryControl.failVerifierPostMessage = true;
  const parent = new MessageChannel();
  const listeners: SandboxListener[] = [];
  const sandboxWindow = {
    addEventListener: vi.fn((_type, next) => {
      listeners.push(next);
    }),
    location: { hash: `#connectionNonce=${CONNECTION_NONCE}` },
    parent: parent.port1,
  };
  vi.stubGlobal('window', sandboxWindow);

  await import('../index');
  await connectAndExecute(listeners[0]!, parent);
  expect(entryControl.verifierConstructed).toBe(1);
  expect(entryControl.workerConstructed).toBe(0);
});

async function connectAndExecute(listener: SandboxListener, parent: MessageChannel): Promise<void> {
  const control = new MessageChannel();
  listener({
    data: { connectionNonce: CONNECTION_NONCE, type: EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE },
    ports: [control.port1],
    source: parent.port1,
  });
  const response = new MessageChannel();
  const ready = new Promise<unknown>((resolve) => {
    control.port2.onmessage = ({ data }) => resolve(data);
  });
  await expect(ready).resolves.toEqual({
    connectionNonce: CONNECTION_NONCE,
    type: EFFECT_RUNTIME_SANDBOX_READY_MESSAGE,
  });
  const result = new Promise<unknown>((resolve) => {
    response.port2.onmessage = ({ data }) => resolve(data);
  });
  control.port2.postMessage(
    { request: await createMessage(), type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE },
    [response.port1]
  );
  await expect(result).resolves.toMatchObject({ code: 'crashed' });
  control.port2.close();
  response.port2.close();
  parent.port1.close();
  parent.port2.close();
}

async function createMessage() {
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
