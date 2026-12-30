import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serverOffer } from '@sniptale/runtime-contracts/video/render-server';
import { createRenderServer } from './render-server';

const io = vi.hoisted(() => ({
  run: vi.fn(),
  stop: vi.fn(),
  revoke: vi.fn(),
  ask: vi.fn(),
  permission: vi.fn(),
  open: vi.fn(),
  control: vi.fn(),
  read: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('./render-job', () => ({
  serverJobs: {
    runNativeRender: io.run,
    interruptNativeRender: io.stop,
    revokeNativeRender: io.revoke,
  },
}));
vi.mock('./server-transport', () => ({
  askRenderServer: io.ask,
  openServerTransport: io.open,
  serverPermission: io.permission,
}));
vi.mock('../../../composition/persistence/recordings/render-trust', () => ({
  readRenderTrust: io.read,
  replaceRenderTrust: io.replace,
}));

const port = 3140;
const binding = crypto.randomUUID();
const decision = { op: 'approve', binding } as const;
const documentId = 'opening';
const trust = { pair: { challenge: binding, port, expiresAt: 0 } };
const channel = { owner: 'installation' };

beforeEach(() => {
  trust.pair.expiresAt = Date.now() + 55_000;
  io.ask.mockResolvedValue(trust);
  io.read.mockResolvedValue({ revision: null, value: null });
  io.open.mockResolvedValue({ control: io.control, comparison: '1234567890ABCDEF', channel });
  io.permission.mockResolvedValue(true);
  io.control.mockResolvedValue('approved');
  io.run.mockResolvedValue({ success: true, offer: serverOffer });
});
afterEach(() => vi.resetAllMocks());

it('binds confirmation to its initiating document and exposes only a verified profile', async () => {
  const { handle } = createRenderServer();
  const ask = { op: 'pair', port } as const;
  expect(await handle(ask, documentId)).toMatchObject({
    connection: { state: 'pairing', binding },
  });
  expect(await handle(ask, 'other')).toEqual({ success: false, error: 'busy' });
  expect(await handle(decision, 'other')).toEqual({ success: false, error: 'stale' });
  expect(io.control).not.toHaveBeenCalled();
  expect(await handle(decision, documentId)).toMatchObject({
    connection: { state: 'configured', binding },
  });
  expect(io.replace).toHaveBeenCalledExactlyOnceWith(null, trust, expect.any(AbortSignal));
  io.read.mockResolvedValue({ revision: 'r1', value: trust });
  await handle({ op: 'connection' }, 'new');
  expect(io.run).not.toHaveBeenCalled();
  expect(await handle({ op: 'probe' }, 'new')).toMatchObject({
    connection: { state: 'connected', binding },
  });
  expect(io.run).toHaveBeenCalledExactlyOnceWith({ op: 'check' }, channel);
  const target = { aggregateId: 'original', generation: 'r1', revision: 1 };
  const action = {
    op: 'start',
    target,
    sha256: 'a'.repeat(64),
    fps: 10,
    binding: crypto.randomUUID(),
  } as const;
  expect(await handle({ op: 'render', action }, 'new')).toMatchObject({ error: 'stale' });
  expect(io.run).toHaveBeenCalledOnce();
  expect(await handle({ op: 'revoke', binding }, 'new')).toMatchObject({
    connection: { state: 'unconfigured' },
  });
  expect(io.control).toHaveBeenLastCalledWith('revoke');
  expect(io.revoke).toHaveBeenCalledOnce();
});

it('withdraws local authority without contacting the listener after permission removal', async () => {
  const { handle } = createRenderServer();
  io.read.mockResolvedValue({ revision: 'r1', value: trust });
  io.permission.mockResolvedValue(false);
  expect(await handle({ op: 'render', action: { op: 'resume' } }, documentId)).toMatchObject({
    error: 'denied',
  });
  expect(io.stop).toHaveBeenCalledOnce();
  expect(io.revoke).toHaveBeenCalledOnce();
  expect(io.replace).toHaveBeenCalledExactlyOnceWith(undefined, null, expect.any(AbortSignal));
  expect(io.open).not.toHaveBeenCalled();
  expect(io.run).not.toHaveBeenCalled();
});

it('does not save a late approval after revocation', async () => {
  const { handle, revoke } = createRenderServer();
  const started = Promise.withResolvers<void>();
  const terminal = Promise.withResolvers<string>();
  io.control.mockImplementationOnce(() => {
    started.resolve();
    return terminal.promise;
  });
  await handle({ op: 'pair', port }, documentId);
  const waiting = handle(decision, documentId);
  await started.promise;
  await revoke();
  terminal.resolve('approved');
  expect(await waiting).toMatchObject({ success: false });
  expect(io.replace).toHaveBeenCalledExactlyOnceWith(undefined, null, expect.any(AbortSignal));
  expect(io.run).not.toHaveBeenCalled();
});

it('reads the original binding after cancelling a new attempt on an unavailable listener', async () => {
  const { handle } = createRenderServer();
  const previous = crypto.randomUUID();
  io.read.mockResolvedValue({
    revision: 'original',
    value: { pair: { challenge: previous, port } },
  });
  await handle({ op: 'pair', port }, documentId);
  io.control.mockRejectedValueOnce(new Error('offline'));
  expect(await handle({ op: 'decline', binding }, documentId)).toEqual({
    success: true,
    connection: { state: 'configured', binding: previous, port },
  });
  expect(io.replace).not.toHaveBeenCalled();
  expect(io.run).not.toHaveBeenCalled();
  expect(await handle(decision, documentId)).toMatchObject({ error: 'stale' });
});

it('requires the current Gallery binding and a verified connection for the separate MP4 check', async () => {
  const { handle } = createRenderServer();
  const check = (id: string) =>
    handle({ op: 'render', action: { op: 'probe-mp4', binding: id } }, documentId);
  const mp4Until = Date.now() + 55000;
  const checkMp4 = vi.fn().mockResolvedValue(mp4Until);
  io.open.mockResolvedValue({ channel: { ...channel, server: { checkMp4 } } });
  io.read.mockResolvedValue({ revision: 'active', value: trust });
  expect(await check(crypto.randomUUID())).toMatchObject({ error: 'stale' });
  io.run.mockResolvedValueOnce({ success: true });
  expect(await check(binding)).toMatchObject({ error: 'unsupported' });
  expect(checkMp4).not.toHaveBeenCalled();
  expect(await check(binding)).toEqual({ success: true, mp4Until });
  expect(checkMp4).toHaveBeenCalledOnce();
  expect(io.replace).not.toHaveBeenCalled();
});

it('binds size approval to one document, connection, revision and complete numeric choice', async () => {
  const { handle } = createRenderServer();
  const checkMp4 = vi.fn().mockResolvedValue(Date.now() + 30000);
  io.read.mockResolvedValue({ revision: 'r1', value: trust });
  io.open.mockResolvedValue({ channel: { ...channel, server: { checkMp4 } } });
  const target = { aggregateId: 'r', generation: crypto.randomUUID(), revision: 1 };
  const size = {
    op: 'probe-size',
    plan: {
      profileId: 'webcodecs-avc-aac',
      width: 1920,
      height: 1080,
      durationUs: 30000000,
      fps: { numerator: 30, denominator: 1 },
      videoMode: 'render',
      audioMode: 'copy',
      preset: 'size',
      presetVersion: 1,
      targetBytes: 8874171,
    },
    bitrate: 2190973,
  } as const;
  const start = { op: 'start', target, binding, size, fps: 30, sha256: '0'.repeat(64) } as const;
  const send = (action: Parameters<typeof handle>[0], document = documentId) =>
    handle(action, document);
  const request = { op: 'render', action: start } as const;
  const probe = { op: 'render', action: { op: 'probe-size', binding, size, target } } as const;
  const stale = { success: false, error: 'stale' };
  expect(await send(request)).toEqual(stale);
  expect(await send(probe)).toMatchObject({ success: true, sizeUntil: expect.any(Number) });
  expect(checkMp4).toHaveBeenCalledWith(expect.anything(), size);
  expect(await send(request, 'other')).toEqual(stale);
  for (const delta of [
    { binding: crypto.randomUUID() },
    { target: { ...target, revision: 2 } },
    { size: { ...size, bitrate: 2190974 } },
    { size: { ...size, plan: { ...size.plan, targetBytes: size.plan.targetBytes + 1 } } },
  ]) {
    expect(await send({ op: 'render', action: { ...start, ...delta } })).toEqual(stale);
  }
  expect(io.run).toHaveBeenCalledTimes(1);
  expect(await send(request)).toMatchObject({ success: true });
  expect(await send(request)).toEqual(stale);
  expect(io.run).toHaveBeenCalledTimes(2);
  await send(probe);
  io.read.mockResolvedValue({ revision: 'r2', value: trust });
  io.open.mockResolvedValue({ channel: { ...channel, server: { checkMp4 } } });
  expect(await send(request)).toEqual(stale);
});

it('interrupts only the affected HTTPS attempt and requires new consent after a rapid regrant', async () => {
  const { handle, permissionRemoved } = createRenderServer();
  const httpsOrigin = 'https://render.example:8443';
  const remote = { pair: { ...trust.pair, httpsOrigin } };
  io.ask.mockResolvedValue(remote);
  const started = Promise.withResolvers<void>();
  const terminal = Promise.withResolvers<string>();
  io.control.mockImplementationOnce(() => {
    started.resolve();
    return terminal.promise;
  });
  const ask = { op: 'pair', httpsOrigin } as const;
  expect(await handle(ask, documentId)).toMatchObject({
    connection: { state: 'pairing', httpsOrigin, port, binding },
  });
  const waiting = handle(decision, documentId);
  await started.promise;
  await permissionRemoved((origin) => !origin);
  await permissionRemoved((origin) => origin === 'https://other.example');
  expect(io.stop).not.toHaveBeenCalled();
  const revoke = permissionRemoved((origin) => origin === httpsOrigin);
  expect(io.stop).toHaveBeenCalledOnce();
  expect(io.open.mock.calls[0]?.[1].aborted).toBe(true);
  await revoke;
  terminal.resolve('approved');
  expect(await waiting).toMatchObject({ success: false });
  expect(io.replace).toHaveBeenCalledExactlyOnceWith(undefined, null, expect.any(AbortSignal));
  expect(await handle(decision, documentId)).toEqual({ success: false, error: 'stale' });
  expect(io.run).not.toHaveBeenCalled();
});

it('fences recovery on worker wake until the removed HTTPS authority is cleared', async () => {
  const { handle, permissionRemoved } = createRenderServer();
  const httpsOrigin = 'https://render.example:8443';
  const saved = { revision: 'r1', value: { pair: { ...trust.pair, httpsOrigin } } };
  const gate = Promise.withResolvers<typeof saved>();
  const read = Promise.withResolvers<void>();
  io.read
    .mockImplementationOnce(() => {
      read.resolve();
      return gate.promise;
    })
    .mockResolvedValue(saved);
  const removal = permissionRemoved((origin) => origin === httpsOrigin);
  await read.promise;
  const opening = handle({ op: 'render', action: { op: 'resume' } }, documentId);
  gate.resolve(saved);
  await removal;
  expect(await opening).toMatchObject({ success: false });
  expect(io.replace).toHaveBeenCalledExactlyOnceWith(undefined, null, expect.any(AbortSignal));
  expect(io.run).not.toHaveBeenCalled();
  expect(io.open).not.toHaveBeenCalled();
});

it('never upgrades a local identity or redials a remote identity on the same local port', async () => {
  const { handle, permissionRemoved } = createRenderServer();
  const httpsOrigin = 'https://render.example:8443';
  io.read.mockResolvedValueOnce({ revision: 'r1', value: trust });
  expect(await handle({ op: 'pair', httpsOrigin }, documentId)).toMatchObject({ error: 'stale' });
  const remote = { pair: { ...trust.pair, httpsOrigin } };
  io.read.mockResolvedValue({ revision: 'r2', value: remote });
  expect(await handle({ op: 'pair', port }, documentId)).toMatchObject({ error: 'stale' });
  expect(io.ask).not.toHaveBeenCalled();
  expect(await handle({ op: 'probe' }, documentId)).toMatchObject({
    connection: { state: 'connected', httpsOrigin, binding },
  });
  expect(io.permission).toHaveBeenCalledWith(httpsOrigin);
  await permissionRemoved((origin) => !origin);
  expect(io.stop).not.toHaveBeenCalled();
  await permissionRemoved((origin) => origin === httpsOrigin);
  expect(io.stop).toHaveBeenCalledOnce();
  expect(io.control).not.toHaveBeenCalled();
});
