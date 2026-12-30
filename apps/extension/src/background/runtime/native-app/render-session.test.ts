import { afterEach, expect, it, vi } from 'vitest';
import {
  renderRequestSchema,
  type RenderCommand,
  type RenderOffer,
  type RenderReply,
  type RenderRequest,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { createNativeHello, createNativeLease } from './service.test-support';
import { createNativeRenderSession } from './render-session';

const offer: RenderOffer = {
  protocol: 'render-jobs-v1',
  engine: 'sniptale-1',
  recipeVersion: 1,
  features: ['background'],
  maxBytes: 16 * 1024 * 1024,
  maxChunkBytes: 1024 * 1024,
  resume: true,
  profiles: [
    {
      profileId: 'avc-mf',
      encoder: 'media-foundation',
      control: 'vbr',
      video: 'avc',
      audio: 'aac',
      container: 'mp4',
      maxWidth: 160,
      maxHeight: 90,
      maxFps: 30,
    },
  ],
};
const jobId = '12345678-1234-4234-8333-123456789abc';
const key = '23456789-1234-4234-8333-123456789abc';
const status = { op: 'status', jobId } as const;
const state = {
  op: 'state',
  state: { phase: 'running', jobId, sequence: 4, progressPermille: 205 },
} satisfies RenderReply['reply'];
const grant = {
  op: 'grant',
  jobId,
  offset: 4,
  length: 10,
  direction: 'upload',
  sha256: 'b'.repeat(64),
} as const;

function setup() {
  const post = vi.fn<(request: RenderRequest) => void>();
  const onClose = vi.fn();
  const lease = createNativeLease();
  const getOwnedLease = vi.fn(() => lease);
  const hello = createNativeHello();
  hello.capabilities.renderJobs = offer;
  const session = createNativeRenderSession({
    hostName: 'host',
    hello,
    acquired: lease.controller,
    getOwnedLease,
    post,
    onClose,
  });
  if (!session) throw new Error('Missing selected channel');
  return { ...session, lease, post, onClose, getOwnedLease };
}

function answer(request: RenderRequest, reply: RenderReply['reply']): RenderReply {
  return {
    protocol: 'render-jobs-v1',
    protocolVersion: 2,
    type: 'app.render.reply',
    requestId: request.requestId,
    connectionId: request.connectionId,
    reply,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

it('posts synchronously and resolves only the matching request, lease, operation and job', async () => {
  const session = setup();
  expect(session.channel.server).toBeUndefined();
  const result = session.channel.request(status);
  expect(session.post).toHaveBeenCalledOnce();
  const first = renderRequestSchema.parse(session.post.mock.calls[0]?.[0]);
  expect(first).toMatchObject({ connectionId: 'conn-1', request: status });
  const reply = answer(first, state);
  session.accept({ ...reply, requestId: key });
  session.accept({ ...reply, connectionId: 'stale' });
  session.accept(answer(first, { op: 'capabilities', offer: null }));
  session.accept(answer(first, { op: 'released', jobId }));
  session.accept(answer(first, { ...state, state: { ...state.state, jobId: key } }));

  const ack = session.channel.request({
    op: 'ack',
    jobId,
    bytes: 42,
    sha256: 'a'.repeat(64),
    durable: true,
  });
  const second = renderRequestSchema.parse(session.post.mock.calls[1]?.[0]);
  expect(second.requestId).not.toBe(first.requestId);
  const refused = { op: 'error', code: 'denied', retryable: false } as const;
  session.accept(answer(second, refused));
  session.accept(reply);
  session.accept(answer(first, refused));
  await expect(ack).resolves.toEqual(refused);
  await expect(result).resolves.toEqual(state);
  session.close();
});

it('rejects a grant for different bytes before the transport receives its ticket', async () => {
  const session = setup();
  const result = session.channel.request(grant);
  const request = renderRequestSchema.parse(session.post.mock.calls[0]?.[0]);
  const granted = {
    ...grant,
    op: 'granted',
    ticket: 'A'.repeat(43),
    port: 23890,
    expiresAtEpochMs: Date.now() + 30_000,
  } as const;
  session.accept(answer(request, { ...granted, offset: 0 }));
  session.accept(answer(request, { ...granted, direction: 'download' }));
  session.accept(answer(request, { ...granted, sha256: 'c'.repeat(64) }));
  session.accept(answer(request, granted));
  await expect(result).resolves.toEqual(granted);
  await expect(session.channel.request({ ...grant, length: 0 })).rejects.toThrow('failed');
  expect(session.post).toHaveBeenCalledOnce();
  session.close();
});

it('preserves pending work on renewal and aborts at expiry without another event', async () => {
  vi.useFakeTimers();
  const session = setup();
  const result = session.channel.request(status);
  const reply = answer(renderRequestSchema.parse(session.post.mock.calls[0]?.[0]), state);
  session.getOwnedLease.mockReturnValue({ ...session.lease, expiresAtEpochMs: Date.now() + 500 });
  session.refresh();
  vi.advanceTimersByTime(250);
  session.getOwnedLease.mockReturnValue({ ...session.lease, expiresAtEpochMs: Date.now() + 900 });
  session.refresh();
  vi.advanceTimersByTime(400);
  expect(session.channel.signal.aborted).toBe(false);
  session.accept(reply);
  await expect(result).resolves.toEqual(state);
  const pending = session.channel.request(status);
  vi.advanceTimersByTime(500);
  expect(session.channel.signal.aborted).toBe(true);
  await expect(pending).rejects.toThrow('offline');
  await expect(session.channel.request(status)).rejects.toThrow('offline');
  expect(session.post).toHaveBeenCalledTimes(2);
  session.close();
  expect(session.onClose).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('gives both consent dialogs the full 30 seconds and retires timed out requests', async () => {
  vi.useFakeTimers();
  const session = setup();
  const prepare: RenderCommand = {
    op: 'prepare',
    key,
    snapshot: {
      generation: key,
      revision: 1,
      engine: offer.engine,
      recipeVersion: 1,
      features: ['background'],
      recipe: { bytes: 23, sha256: 'b'.repeat(64) },
      resources: [{ bytes: 100, sha256: 'c'.repeat(64) }],
    },
    plan: {
      durationUs: 12_000_000,
      fps: { numerator: 30, denominator: 1 },
      width: 160,
      height: 90,
      preset: 'balanced',
      presetVersion: 1,
      profileId: 'avc-mf',
      audioMode: 'process',
      videoMode: 'render',
    },
  };
  const confirmation = session.channel.request(prepare);
  const cancel = session.channel.request({ op: 'cancel', jobId });
  vi.advanceTimersByTime(30_500);
  const first = renderRequestSchema.parse(session.post.mock.calls[0]?.[0]);
  const second = renderRequestSchema.parse(session.post.mock.calls[1]?.[0]);
  const ready = { op: 'prepared', key, jobId, missing: [] } as const;
  session.accept(answer(first, { ...ready, missing: [{ sha256: 'a'.repeat(64), offset: 0 }] }));
  session.accept(answer(first, { ...ready, missing: [] }));
  session.accept(answer(second, state));
  await expect(confirmation).resolves.toEqual(ready);
  await expect(cancel).resolves.toEqual(state);
  const pending = session.channel.request(status);
  vi.advanceTimersByTime(15_000);
  await expect(pending).rejects.toThrow('offline');
  session.accept(answer(renderRequestSchema.parse(session.post.mock.calls[2]?.[0]), state));
  session.close();
  expect(vi.getTimerCount()).toBe(0);
});

it('invalidates every pending request on a synchronous send failure', async () => {
  const session = setup();
  const first = session.channel.request(status);
  session.post.mockImplementationOnce(() => {
    throw new Error('native transport details');
  });
  const second = session.channel.request({ op: 'capabilities' });
  expect(session.channel.signal.aborted).toBe(true);
  await expect(first).rejects.toThrow('offline');
  await expect(second).rejects.toThrow('offline');
  expect(session.onClose).toHaveBeenCalledOnce();
});

it('rejects a matching response past its deadline even when timers were suspended', async () => {
  vi.useFakeTimers();
  const session = setup();
  const result = session.channel.request(status);
  const request = renderRequestSchema.parse(session.post.mock.calls[0]?.[0]);
  vi.setSystemTime(Date.now() + 15_001);
  session.accept(answer(request, state));
  await expect(result).rejects.toThrow('offline');
  session.close();
  expect(vi.getTimerCount()).toBe(0);
});
