import { afterEach, expect, it, vi } from 'vitest';
import { createRenderIdentity, openRenderLink } from '@sniptale/platform/security/render-link';
import {
  serverRequestSchema,
  serverOffer,
  serverMp4Offer,
  serverSizeOffer,
  sealedRenderSchema,
  serverHelloSchema,
  serverPairSchema,
} from '@sniptale/runtime-contracts/video/render-server';
import { askRenderServer, openServerTransport } from './server-transport';

const contains = vi.hoisted(() => vi.fn());
vi.mock('@sniptale/platform/browser/permissions', () => ({ browserPermissions: { contains } }));
vi.mock('@sniptale/platform/browser/runtime', () => ({
  runtimeInfo: { getURL: () => 'chrome-extension://' + 'a'.repeat(32) + '/' },
}));

const port = 7133;
function reply(json: unknown, headers: HeadersInit = {}) {
  const value = JSON.stringify(json);
  return new Response(value, {
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': String(value.length),
      ...headers,
    },
  });
}
async function setup(endpoint: number | string = port, replyOrigin?: string) {
  const server = await createRenderIdentity();
  const io = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', io);
  contains.mockResolvedValue(true);
  const controller = new AbortController();
  const { signal } = controller;
  io.mockImplementationOnce(async (_url, init) => {
    const hello = serverHelloSchema.parse(JSON.parse(String(init?.body)));
    return reply(
      serverPairSchema.parse({
        ...hello,
        port,
        ...(replyOrigin ? { httpsOrigin: replyOrigin } : {}),
        serverPublic: server.publicKey,
        challenge: hello.challenge,
        serverId: crypto.randomUUID(),
        connectionId: crypto.randomUUID(),
        expiresAt: Date.now() + 50_000,
      })
    );
  });
  const trust = await askRenderServer(endpoint, null, signal);
  const peer = await openRenderLink(trust.pair, server.privateKey, 'server');
  const link = await openServerTransport(trust, signal);
  return { peer, link, trust, io, controller };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('binds control replies to each request and keeps commands out of headers and public bodies', async () => {
  const { peer, link, io } = await setup();
  expect(link.comparison).toBe(peer.comparison);
  let previous: unknown;
  io.mockImplementation(async (url, init) => {
    expect(url).toBe('http://127.0.0.1:7133/render-jobs-v1/exchange');
    expect(init).toMatchObject({
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      method: 'POST',
    });
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(String(init?.body)).not.toContain('approve');
    const envelope = sealedRenderSchema.parse(JSON.parse(String(init?.body)));
    const message = serverRequestSchema.parse(await peer.open(envelope));
    expect(message.body).toEqual({ op: 'approve' });
    previous ??= await peer.seal({ id: message.id, body: { op: 'approved' } });
    return reply(previous);
  });
  expect(await link.control('approve')).toBe('approved');
  await expect(link.control('approve')).rejects.toThrow('integrity');
});

it('rejects a damaged block and an invalid response length before handing data to storage', async () => {
  const { peer, link, io, controller } = await setup();
  const grant = {
    op: 'granted',
    jobId: crypto.randomUUID(),
    direction: 'download',
    sha256: 'a'.repeat(64),
    offset: 0,
    length: 1,
    ticket: 'A'.repeat(43),
    expiresAtEpochMs: Date.now() + 25_000,
    port,
  } as const;
  io.mockImplementationOnce(async (_url, init) => {
    const envelope = sealedRenderSchema.parse(JSON.parse(String(init?.body)));
    const { id } = serverRequestSchema.parse(await peer.open(envelope));
    return reply(
      await peer.seal({ id, body: { op: 'block', bytes: 'AA', digest: 'c'.repeat(64) } })
    );
  });
  const download = () => link.channel.server!.exchangeBlock(grant, undefined, controller.signal);
  await expect(download()).rejects.toThrow('integrity');
  io.mockResolvedValueOnce(reply({}, { 'Content-Length': '131073' }));
  await expect(download()).rejects.toThrow('offline');
});

it('never carries an old dispatch to a replacement port, revoked permission or invalidated lease', async () => {
  const { link, io, trust, controller } = await setup();
  await expect(askRenderServer(port + 1, trust, controller.signal)).rejects.toThrow('stale');
  const dispatch = await link.channel.server!.prepareCommand({ op: 'capabilities' });
  contains.mockResolvedValue(false);
  await expect(link.control('approve')).rejects.toThrow('denied');
  controller.abort();
  await expect(dispatch()).rejects.toThrow();
  expect(io).toHaveBeenCalledOnce();
});

it('preserves the WebM connection on an older server and checks MP4 offer, lifetime and binding', async () => {
  const { peer, link, io, controller } = await setup();
  const check = () => link.channel.server!.checkMp4!(controller.signal);
  io.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(check()).rejects.toThrow('unsupported');
  const expiresAt = Date.now() + 55000;
  for (const body of [
    { op: 'mp4-v1', offer: serverMp4Offer, expiresAt: Date.now() - 1 },
    { op: 'mp4-v1', offer: serverMp4Offer, expiresAt: Date.now() + 120000 },
    { op: 'denied' },
    { op: 'mp4-v1', offer: { ...serverMp4Offer, recipeVersion: 2 }, expiresAt },
    { op: 'mp4-v1', offer: { ...serverMp4Offer, engine: 'other' }, expiresAt },
    { op: 'mp4-v1', offer: serverOffer, expiresAt },
    { op: 'mp4-v1', offer: serverMp4Offer, expiresAt },
  ]) {
    io.mockImplementationOnce(async (_url, init) => {
      const sealed = sealedRenderSchema.parse(JSON.parse(String(init?.body)));
      const message = serverRequestSchema.parse(await peer.open(sealed));
      expect(message.body).toEqual({ op: 'mp4-v1' });
      return reply(await peer.seal({ id: message.id, body }));
    });
  }
  for (let i = 0; i < 6; i++) await expect(check()).rejects.toThrow('unsupported');
  expect(await check()).toBe(expiresAt);
  contains.mockResolvedValue(false);
  await expect(check()).rejects.toThrow('denied');
  expect(io).toHaveBeenCalledTimes(9);
});

it('sends only size parameters and rejects expired or crossed offers on the same connection', async () => {
  const { peer, link, io, controller } = await setup();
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
  const check = () => link.channel.server!.checkMp4!(controller.signal, size);
  io.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(check()).rejects.toThrow('unsupported');
  const expiresAt = Date.now() + 42000;
  for (const body of [
    { op: 'mp4-v1', offer: serverMp4Offer, expiresAt },
    { op: 'size-v1', offer: serverSizeOffer, expiresAt: Date.now() - 1 },
    { op: 'size-v1', offer: serverSizeOffer, expiresAt },
  ]) {
    io.mockImplementationOnce(async (_url, init) => {
      const sealed = sealedRenderSchema.parse(JSON.parse(String(init?.body)));
      const message = serverRequestSchema.parse(await peer.open(sealed));
      expect(message.body).toEqual({ ...size, op: 'size-v1' });
      return reply(await peer.seal({ id: message.id, body }));
    });
  }
  await expect(check()).rejects.toThrow('unsupported');
  await expect(check()).rejects.toThrow('unsupported');
  expect(await check()).toBe(expiresAt);
});

it('binds HTTPS permission, grant and recovery to the same authority without using its private port', async () => {
  const httpsOrigin = 'https://render.example:9443';
  const { peer, link, trust, io, controller } = await setup(httpsOrigin);
  expect(trust.pair.port).toBe(port);
  expect(io.mock.calls[0]?.[0]).toBe(httpsOrigin + '/render-jobs-v1/pair');
  const hello = JSON.parse(String(io.mock.calls[0]?.[1]?.body));
  expect(hello.httpsOrigin).toBe(httpsOrigin);
  expect(hello).not.toHaveProperty('port');
  for (const other of [port, 'https://render.example', 'https://other.example:9443'])
    await expect(askRenderServer(other, trust, controller.signal)).rejects.toThrow('stale');
  expect(io).toHaveBeenCalledOnce();
  const local = { ...trust, pair: { ...trust.pair } };
  delete local.pair.httpsOrigin;
  const old = await openServerTransport(local, controller.signal);
  expect(old.channel.owner).not.toBe(link.channel.owner);
  await expect(askRenderServer(httpsOrigin, local, controller.signal)).rejects.toThrow('stale');
  io.mockImplementationOnce(async (url, init) => {
    expect(url).toBe(httpsOrigin + '/render-jobs-v1/exchange');
    expect(init).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    const envelope = sealedRenderSchema.parse(JSON.parse(String(init?.body)));
    const message = serverRequestSchema.parse(await peer.open(envelope));
    expect(message.body).toEqual({ op: 'approve' });
    return reply(await peer.seal({ id: message.id, body: { op: 'approved' } }));
  });
  expect(await link.control('approve')).toBe('approved');
  contains.mockResolvedValue(false);
  await expect(link.control('revoke')).rejects.toThrow('denied');
  expect(contains.mock.calls.map(([p]) => p)).toEqual(
    Array(3).fill({ origins: ['https://render.example/*'] })
  );
  expect(io).toHaveBeenCalledTimes(2);
});

it('refuses another origin in a pairing response and never silently switches modes', async () => {
  await expect(setup('https://render.example', 'https://render.example:444')).rejects.toThrow(
    'stale'
  );
  await expect(setup(port, 'https://render.example')).rejects.toThrow('stale');
});
