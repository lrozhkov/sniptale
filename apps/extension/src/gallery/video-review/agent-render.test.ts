import { afterEach, expect, it, vi } from 'vitest';
import type { LocalRenderRequest } from '@sniptale/runtime-contracts/video/render-jobs';
import { localAgentProfile, renderAgentVideo } from './agent-render';

const hooks = vi.hoisted(() => ({
  prepare: vi.fn(),
  plan: vi.fn(),
  sizePlan: vi.fn(),
  sized: vi.fn(),
  audio: vi.fn(),
  inspect: vi.fn(),
  projection: vi.fn(),
  locked: false,
}));
vi.mock('../../composition/persistence/assets/resource-sessions', () => ({
  runWithAssetResourceRead: async (read: () => Promise<void>) => {
    hooks.locked = true;
    try {
      return await read();
    } finally {
      hooks.locked = false;
    }
  },
}));
vi.mock('../../composition/video-review/export-projection', () => ({
  reviewExportFacts: () => ({}),
}));
vi.mock('../../workflows/video-review/desktop-source', () => ({
  inspectDesktopSource: vi.fn(),
  inspectSizeSource: hooks.inspect,
}));
vi.mock('../../workflows/video-review/server-mp4', () => ({ inspectManagedAudio: hooks.audio }));
vi.mock('../../workflows/video-review/render-planner', () => ({
  planLocalRender: hooks.plan,
  localSizePlan: hooks.sizePlan,
  planLocalSize: hooks.sized,
}));
vi.mock('../../workflows/video-review/background-recipe', () => ({
  projectBackground: hooks.projection,
  prepareBackgroundRecipe: hooks.prepare,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function fixture(loseAck = false) {
  const context = { resource: {}, exporter: { index: {} } } as unknown as Parameters<
    typeof renderAgentVideo
  >[0];
  const state = {
    document: {},
    snapshot: { workspace: { source: { duration: 12 }, advanced: { ui: {} } } },
  } as unknown as Parameters<typeof renderAgentVideo>[1];
  const command = {
    type: 'export.start',
    requestId: crypto.randomUUID(),
    version: crypto.randomUUID(),
    format: 'video',
    render: { provider: 'server' },
  } as const;
  const controller = new AbortController();
  const ticket = crypto.randomUUID();
  const accepted = vi.fn();
  const run = () =>
    renderAgentVideo(
      context,
      state,
      command,
      crypto.randomUUID(),
      ticket,
      controller.signal,
      vi.fn(),
      accepted
    );
  const ready = {
    state: 'ready',
    file: 'result.webm',
    verification: { audio: true, duration: 12, samples: [0, 6, 11.86] },
  };
  hooks.projection.mockReturnValue({});
  hooks.plan.mockResolvedValue({});
  hooks.prepare.mockImplementation(async () => {
    expect(hooks.locked).toBe(true);
    return { recipe: new Blob(['ok']), source: new Blob([new Uint8Array(65538)]), prepare: {} };
  });
  const calls: string[] = [];
  const send = vi.fn(async (message: LocalRenderRequest): Promise<unknown> => {
    expect(message.ticket).toBe(ticket);
    calls.push(message.op);
    if (message.op === 'prepare') {
      expect(message.version).toBe(command.version);
      expect(message.requestId).toBe(command.requestId);
      return { state: 'receiving', offset: 0 };
    }
    if (message.op === 'write') {
      expect(hooks.locked).toBe(true);
      return { state: 'receiving', offset: message.offset + message.data.length };
    }
    expect(hooks.locked).toBe(false);
    if (message.op === 'start') throw new Error('lost');
    if (message.op === 'status') return ready;
    if (message.op === 'cancel') return { state: 'failed', code: 'cancelled' };
    expect(accepted).toHaveBeenCalledWith(ready);
    if (loseAck) {
      if (calls.indexOf('ack') === calls.length - 1) throw Error('lost acknowledgement');
      return { state: 'failed', code: 'unsupported' };
    }
    return { state: 'acknowledged' };
  });
  vi.stubGlobal('__sniptaleLocalRender', send);
  return { context, state, controller, accepted, send, calls, ready, run, ticket, command };
}

it('uses only the saved projection at discovery and sends no media for an unsupported scene', async () => {
  const { context, state, controller, send } = fixture();
  const profile = () => localAgentProfile(context, state, controller.signal);
  expect(await profile()).toEqual({
    provider: 'server',
    status: 'available',
    profiles: [{ container: 'webm', codec: 'vp9', audio: 'opus' }],
  });
  hooks.projection.mockReturnValue(null);
  expect(await profile()).toMatchObject({ status: 'unavailable', reason: 'unsupported' });
  expect(hooks.plan).toHaveBeenCalledOnce();
  expect(hooks.prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('recovers a lost start reply and assigns the saved path before ACK without another upload', async () => {
  const { calls, run, accepted, ready } = fixture();
  await run();
  expect(calls).toEqual(['prepare', 'write', 'write', 'write', 'start', 'status', 'ack']);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(ready);
});

it('keeps one accepted file when the ACK reply is lost and the ticket has retired', async () => {
  const { calls, run, accepted, ready } = fixture(true);
  await run();
  expect(calls).toEqual(['prepare', 'write', 'write', 'write', 'start', 'status', 'ack', 'ack']);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(ready);
});

it('revokes an interrupted upload and never starts the renderer', async () => {
  const { run, accepted, controller, send } = fixture();
  const waiting = Promise.withResolvers<unknown>();
  const started = Promise.withResolvers<void>();
  send.mockImplementationOnce(async () => {
    started.resolve();
    return waiting.promise;
  });
  const result = run();
  await started.promise;
  controller.abort();
  waiting.resolve({ state: 'receiving', offset: 0 });
  await expect(result).rejects.toThrow();
  expect(send.mock.calls.map(([arg]) => arg.op)).toEqual(['prepare', 'cancel']);
  expect(accepted).not.toHaveBeenCalled();
  expect(hooks.locked).toBe(false);
});

it('keeps WebM without the system pair and declines an explicit MP4 before reading the upload', async () => {
  const { context, state, send, ticket, command, controller, accepted } = fixture();
  const { signal } = controller;
  Object.assign(context.resource, { file: new Blob(['already loaded']) });
  hooks.plan.mockImplementation(
    async (_facts, _projected, _fps, _probe, system?: () => Promise<boolean>) =>
      !system || (await system()) ? {} : null
  );
  const discovery = () => localAgentProfile(context, state, signal, ticket);
  send.mockResolvedValueOnce({ state: 'failed', code: 'unsupported' });
  expect(await discovery()).toMatchObject({
    status: 'available',
    profiles: [{ container: 'webm', codec: 'vp9', audio: 'opus' }],
  });
  expect(send).toHaveBeenCalledExactlyOnceWith({ op: 'probe', ticket });
  send.mockResolvedValueOnce({ state: 'verified' });
  expect(await discovery()).toMatchObject({
    status: 'available',
    profiles: [{ container: 'webm' }, { container: 'mp4', codec: 'avc', audio: 'aac' }],
  });
  send.mockClear().mockResolvedValueOnce({ state: 'failed', code: 'unsupported' });
  await expect(
    renderAgentVideo(
      context,
      state,
      { ...command, container: 'mp4', render: { provider: 'server', codec: 'avc' } },
      crypto.randomUUID(),
      ticket,
      signal,
      vi.fn(),
      accepted
    )
  ).rejects.toThrow('unsupported');
  expect(send.mock.calls.map(([m]) => m.op)).toEqual(['probe', 'cancel']);
  expect(hooks.prepare).not.toHaveBeenCalled();
  expect(accepted).not.toHaveBeenCalled();
});

it('probes only the target AVC settings, rechecks at start and recovers one committed path', async () => {
  const { context, state, controller, accepted, send, calls, ready, run, ticket, command } =
    fixture(true);
  const targetBytes = 8874171;
  const plan = { profileId: 'webcodecs-avc-aac', targetBytes, durationUs: 30000000 };
  const media = new Blob(['complete']);
  Object.assign(context.resource, { file: media });
  Object.assign(command, {
    container: 'mp4',
    render: { provider: 'server', preset: 'size', codec: 'avc', targetBytes },
  });
  Object.assign(ready, {
    file: 'result.mp4',
    verification: { audio: true, duration: 30, samples: [0, 15, 29.7] },
  });
  hooks.sizePlan.mockReturnValue(plan);
  hooks.projection.mockReturnValue({ original: { size: media.size } });
  hooks.audio.mockResolvedValue(54001);
  const settings = { op: 'probe-size', plan, bitrate: 2190973 };
  hooks.sized.mockImplementation(async (_facts, _plan, bytes, probe) => {
    expect(bytes).toBe(54001);
    return (await probe(settings)) ? plan : null;
  });
  const read = () => localAgentProfile(context, state, controller.signal, ticket, targetBytes);
  hooks.inspect.mockRejectedValueOnce(Error('timing'));
  expect(await read()).toMatchObject({ status: 'unavailable', reason: 'unsupported' });
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce({ state: 'verified' });
  expect(await read()).toEqual({
    provider: 'server',
    status: 'available',
    profiles: [{ container: 'mp4', codec: 'avc', audio: 'aac' }],
  });
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...settings, ticket });
  expect(hooks.prepare).not.toHaveBeenCalled();
  send.mockResolvedValueOnce({ state: 'verified' });
  await run();
  expect(hooks.inspect).toHaveBeenCalledTimes(3);
  expect(hooks.sizePlan).toHaveBeenLastCalledWith(context.exporter.index, targetBytes);
  expect(hooks.plan).not.toHaveBeenCalled();
  expect(accepted).toHaveBeenCalledExactlyOnceWith(ready);
  expect(hooks.prepare.mock.calls[0]?.[4]).toEqual(plan);
  expect(calls).toEqual(['prepare', 'write', 'write', 'write', 'start', 'status', 'ack', 'ack']);
});

it('refuses size without an eligible retained source and revokes an interrupted encoder probe', async () => {
  const { context, state, controller, ticket, send, command, run, accepted } = fixture();
  const targetBytes = 8874171;
  const read = () => localAgentProfile(context, state, controller.signal, ticket, targetBytes);
  expect(await read()).toMatchObject({ status: 'unavailable' });
  Object.assign(context.resource, { file: new Blob(['ok']) });
  hooks.sizePlan.mockReturnValue({ targetBytes });
  expect(await read()).toMatchObject({ status: 'unavailable' });
  expect(send).not.toHaveBeenCalled();
  hooks.projection.mockReturnValue({ original: { size: 2 } });
  hooks.sized.mockImplementation(async (_facts, _plan, _bytes, probe) =>
    probe({ op: 'probe-size' })
  );
  Object.assign(command, {
    container: 'mp4',
    render: { provider: 'server', preset: 'size', codec: 'avc', targetBytes },
  });
  const checking = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<unknown>();
  send.mockImplementationOnce(async () => {
    checking.resolve();
    return gate.promise;
  });
  const job = run();
  await checking.promise;
  controller.abort();
  gate.resolve({ state: 'verified' });
  await expect(job).rejects.toThrow();
  expect(send.mock.calls.map(([m]) => m.op)).toEqual(['probe-size', 'cancel', 'cancel']);
  expect(accepted).not.toHaveBeenCalled();
  expect(hooks.prepare).not.toHaveBeenCalled();
});
