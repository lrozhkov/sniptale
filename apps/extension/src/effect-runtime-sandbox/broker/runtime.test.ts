import { expect, it, vi } from 'vitest';

import {
  EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL,
  EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION,
  EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
  EFFECT_RUNTIME_SANDBOX_RUN_MODEL,
} from '../../contracts/effect-runtime/types';
import { attachEffectRuntimeSandbox, type EffectRuntimeSandboxWindow } from './runtime';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime';
import type { EffectRuntimeBrokerSession } from './session';

class FakeBitmap implements ImageBitmap {
  readonly close = vi.fn();
  constructor(
    readonly width: number,
    readonly height: number
  ) {}
}

const CONNECTION_NONCE = '133a130d-543f-4b31-a4ba-52ec1c16505d';

it('accepts one parent-owned control port and returns one typed response per request', async () => {
  const parentChannel = new MessageChannel();
  const listeners: Array<Parameters<EffectRuntimeSandboxWindow['addEventListener']>[1]> = [];
  const target: EffectRuntimeSandboxWindow = {
    addEventListener: (_type, next) => {
      listeners.push(next);
    },
    parent: parentChannel.port1,
  };
  const execute = vi.fn<EffectRuntimeBrokerSession['execute']>().mockResolvedValue({
    code: 'inputRejected',
    effectInstanceId: 'instance',
    kind: 'error',
    requestId: 'request',
    sequenceId: 1,
    snapshotId: 'snapshot',
  });
  attachEffectRuntimeSandbox(target, { execute, snapshot: vi.fn() }, CONNECTION_NONCE);
  const control = new MessageChannel();
  listeners[0]!({
    data: { connectionNonce: CONNECTION_NONCE, type: EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE },
    ports: [control.port1],
    source: parentChannel.port1,
  });
  const response = new MessageChannel();
  const result = new Promise<unknown>((resolve) => {
    response.port2.onmessage = ({ data }) => resolve(data);
  });

  control.port2.postMessage(
    { request: { requestId: 'request' }, type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE },
    [response.port1]
  );

  await expect(result).resolves.toMatchObject({ code: 'inputRejected', kind: 'error' });
  expect(execute).toHaveBeenCalledWith({ requestId: 'request' });
  control.port1.onmessage?.(new MessageEvent('message', { data: null }));
  control.port1.onmessageerror?.(new MessageEvent('messageerror'));
  control.port1.onmessageerror?.(new MessageEvent('messageerror'));
  control.port2.close();
  response.port2.close();
  parentChannel.port1.close();
  parentChannel.port2.close();
});

it('cancels only the model that owns the request port', async () => {
  const entered = Promise.withResolvers<AbortSignal | undefined>();
  const finish = Promise.withResolvers<void>();
  const { control, parent } = createConnectedRuntime(async (_request, admission) => {
    entered.resolve(admission?.signal);
    await finish.promise;
    return {
      kind: 'error',
      code: 'stale',
      effectInstanceId: 'instance',
      requestId: 'model',
      sequenceId: 1,
      snapshotId: 'snapshot',
    };
  });
  const reply = new MessageChannel();
  const foreign = new MessageChannel();
  try {
    control.port1.onmessage?.(
      new MessageEvent('message', {
        data: {
          request: { kind: 'prepareModel', requestId: 'model' },
          type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
        },
        ports: [reply.port1],
      })
    );
    const interest = await entered.promise;
    if (!interest) throw new Error('The model owns no cancellation signal');
    const cancellation = EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL;
    const close = vi.spyOn(foreign.port1, 'close');
    reply.port1.onmessage?.(
      new MessageEvent('message', { data: cancellation, ports: [foreign.port1] })
    );
    expect(close).toHaveBeenCalledOnce();
    expect(interest.aborted).toBe(false);
    const aborted = new Promise<void>((resolve) =>
      interest.addEventListener('abort', () => resolve(), { once: true })
    );
    reply.port2.postMessage(cancellation);
    await aborted;
    expect(interest.aborted).toBe(true);
  } finally {
    finish.resolve();
    control.port2.close();
    reply.port2.close();
    foreign.port2.close();
    parent.port1.close();
    parent.port2.close();
  }
});

it('waits for the owning reply even if the earlier cancellation has not reached the broker', async () => {
  const verifying = Promise.withResolvers<void>();
  const verified = Promise.withResolvers<void>();
  const postedToWorker = vi.fn();
  const { control, parent } = createConnectedRuntime(async (_request, admission) => {
    verifying.resolve();
    await verified.promise;
    const authorize = admission?.authorize;
    const allowed = authorize ? await authorize() : true;
    if (allowed) postedToWorker();
    return {
      kind: 'error',
      code: 'stale',
      effectInstanceId: 'instance',
      requestId: 'model',
      sequenceId: 1,
      snapshotId: 'snapshot',
    };
  });
  const reply = new MessageChannel();
  let current = true;
  const answer = new Promise<unknown>((resolve) => {
    reply.port2.onmessage = ({ data }) => {
      if (data === EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION) {
        reply.port2.postMessage(
          current ? EFFECT_RUNTIME_SANDBOX_RUN_MODEL : EFFECT_RUNTIME_SANDBOX_CANCEL_MODEL
        );
      } else {
        resolve(data);
      }
    };
  });
  try {
    control.port1.onmessage?.(
      new MessageEvent('message', {
        data: {
          request: { kind: 'prepareModel', requestId: 'model' },
          type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
        },
        ports: [reply.port1],
      })
    );
    await verifying.promise;
    reply.port1.onmessage?.(
      new MessageEvent('message', { data: EFFECT_RUNTIME_SANDBOX_RUN_MODEL })
    );
    current = false;
    verified.resolve();
    await expect(answer).resolves.toMatchObject({ kind: 'error', code: 'stale' });
    expect(postedToWorker).not.toHaveBeenCalled();
  } finally {
    control.port2.close();
    reply.port2.close();
    parent.port1.close();
    parent.port2.close();
  }
});

it('releases an unanswered model authorization at the broker deadline', async () => {
  const offered = Promise.withResolvers<void>();
  const result = Promise.withResolvers<unknown>();
  const { control, parent } = createConnectedRuntime(async (_request, admission) => {
    expect(await admission?.authorize?.()).toBe(false);
    expect(admission?.signal.aborted).toBe(true);
    return {
      kind: 'error',
      code: 'stale',
      effectInstanceId: 'instance',
      requestId: 'model',
      sequenceId: 1,
      snapshotId: 'snapshot',
    };
  });
  const reply = new MessageChannel();
  reply.port2.onmessage = ({ data }) => {
    if (data === EFFECT_RUNTIME_SANDBOX_MODEL_AWAITING_ADMISSION) offered.resolve();
    else result.resolve(data);
  };
  vi.useFakeTimers();
  try {
    control.port1.onmessage?.(
      new MessageEvent('message', {
        data: {
          type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE,
          request: { kind: 'prepareModel', requestId: 'model' },
        },
        ports: [reply.port1],
      })
    );
    await offered.promise;
    await vi.advanceTimersByTimeAsync(EFFECT_RUNTIME_RESOURCE_LIMITS.sandboxRequestTimeoutMs);
    await expect(result.promise).resolves.toMatchObject({ code: 'stale', kind: 'error' });
  } finally {
    vi.useRealTimers();
    control.port2.close();
    reply.port2.close();
    parent.port1.close();
    parent.port2.close();
  }
});

it('rejects invalid capability, repeated, and malformed connection attempts', () => {
  const parent = new MessageChannel();
  const listeners: Array<Parameters<EffectRuntimeSandboxWindow['addEventListener']>[1]> = [];
  const target: EffectRuntimeSandboxWindow = {
    addEventListener: (_type, next) => {
      listeners.push(next);
    },
    parent: parent.port1,
  };
  attachEffectRuntimeSandbox(target, { execute: vi.fn(), snapshot: vi.fn() }, CONNECTION_NONCE);
  const rejected = new MessageChannel();
  const close = vi.spyOn(rejected.port1, 'close');

  listeners[0]!({ data: { type: 'wrong' }, ports: [rejected.port1], source: parent.port2 });

  expect(close).toHaveBeenCalledOnce();
  rejected.port2.close();
  parent.port1.close();
  parent.port2.close();
});

it('does not lose an opaque sandbox connection when Chrome exposes a distinct parent proxy', () => {
  const parent = new MessageChannel();
  const listeners: Array<Parameters<EffectRuntimeSandboxWindow['addEventListener']>[1]> = [];
  const target: EffectRuntimeSandboxWindow = {
    addEventListener: (_type, next) => {
      listeners.push(next);
    },
    parent: parent.port1,
  };
  attachEffectRuntimeSandbox(target, { execute: vi.fn(), snapshot: vi.fn() }, CONNECTION_NONCE);
  const offered = new MessageChannel();
  const close = vi.spyOn(offered.port1, 'close');

  listeners[0]!({
    data: { connectionNonce: CONNECTION_NONCE, type: EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE },
    ports: [offered.port1],
    source: parent.port2,
  });

  expect(close).not.toHaveBeenCalled();
  offered.port1.close();
  offered.port2.close();
  parent.port1.close();
  parent.port2.close();
});

it('maps rejected sandbox sessions to a typed crash response', async () => {
  const execute = vi
    .fn<EffectRuntimeBrokerSession['execute']>()
    .mockRejectedValue(new Error('session'));
  const { control, parent } = createConnectedRuntime(execute);
  const rejected = new MessageChannel();
  const crashResult = new Promise<unknown>((resolve) => {
    rejected.port2.onmessage = ({ data }) => resolve(data);
  });
  control.port1.onmessage?.(
    new MessageEvent('message', {
      data: { request: {}, type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE },
      ports: [rejected.port1],
    })
  );

  await expect(crashResult).resolves.toMatchObject({ code: 'crashed' });
  control.port2.close();
  rejected.port2.close();
  parent.port1.close();
  parent.port2.close();
});

it('closes a rendered frame when its response port refuses transfer', async () => {
  const bitmap = new FakeBitmap(10, 10);
  const execute = vi.fn<EffectRuntimeBrokerSession['execute']>().mockResolvedValue({
    acknowledged: { assetSelectionId: 'b'.repeat(64), documentId: 'a'.repeat(64) },
    bitmap,
    effectInstanceId: 'instance',
    height: 10,
    kind: 'frame',
    requestId: 'request',
    sequenceId: 1,
    snapshotId: 'snapshot',
    width: 10,
  });
  const { control, parent } = createConnectedRuntime(execute);
  const refusing = new MessageChannel();
  vi.spyOn(refusing.port1, 'postMessage').mockImplementation(() => {
    throw new Error('closed');
  });
  control.port1.onmessage?.(
    new MessageEvent('message', {
      data: { request: {}, type: EFFECT_RUNTIME_SANDBOX_RENDER_MESSAGE },
      ports: [refusing.port1],
    })
  );

  await vi.waitFor(() => expect(bitmap.close).toHaveBeenCalledOnce());
  control.port2.close();
  refusing.port2.close();
  parent.port1.close();
  parent.port2.close();
});

function createConnectedRuntime(execute: EffectRuntimeBrokerSession['execute']) {
  const parent = new MessageChannel();
  const listeners: Array<Parameters<EffectRuntimeSandboxWindow['addEventListener']>[1]> = [];
  const target: EffectRuntimeSandboxWindow = {
    addEventListener: (_type, next) => {
      listeners.push(next);
    },
    parent: parent.port1,
  };
  attachEffectRuntimeSandbox(target, { execute, snapshot: vi.fn() }, CONNECTION_NONCE);
  const control = new MessageChannel();
  listeners[0]!({
    data: { connectionNonce: CONNECTION_NONCE, type: EFFECT_RUNTIME_SANDBOX_CONNECT_MESSAGE },
    ports: [control.port1],
    source: parent.port1,
  });
  return { control, parent };
}
