import { expect, it } from 'vitest';
import {
  incomingServerResponseSchema,
  serverHelloSchema,
  serverOffer,
  serverMp4Offer,
  serverSizeOffer,
  serverPairSchema,
  serverRequestSchema,
  serverResponseSchema,
  sealedRenderSchema,
  supportsServerOffer,
} from './local-server';

it('admits only bounded IPv4 handshakes and the verified server offer', () => {
  const hello = {
    extensionId: 'a'.repeat(32),
    port: 1024,
    protocol: 'render-jobs-v1',
    challenge: crypto.randomUUID(),
    clientPublic: 'B' + 'A'.repeat(86),
  };
  expect(serverHelloSchema.parse(hello)).toEqual(hello);
  expect(serverPairSchema.safeParse(hello).success).toBe(false);
  for (const change of [
    { url: 'http://localhost' },
    { extensionId: 'q'.repeat(32) },
    { port: 1023 },
    { port: 65536 },
    { clientPublic: 'B'.repeat(87) },
  ])
    expect(serverHelloSchema.safeParse({ ...hello, ...change }).success).toBe(false);
  expect(supportsServerOffer(serverOffer)).toBe(true);
  expect(supportsServerOffer({ ...serverOffer, resume: false })).toBe(false);
});

it('declines mixed commands, unbounded blocks and cleartext transport state', () => {
  const id = crypto.randomUUID();
  const ticket = 'A'.repeat(43);
  const bytes = 'A'.repeat(87382);
  const digest = '0'.repeat(64);
  const request = { id, expiresAt: 123, body: { op: 'upload', ticket, bytes, digest } };
  expect(serverRequestSchema.parse(request)).toEqual(request);
  for (const change of [
    { digest: undefined },
    { op: 'download' },
    { path: '/file' },
    { bytes: bytes + 'A' },
    { ticket: 'X'.repeat(43) },
  ])
    expect(
      serverRequestSchema.safeParse({ ...request, body: { ...request.body, ...change } }).success
    ).toBe(false);
  expect(serverResponseSchema.safeParse({ id, body: request.body }).success).toBe(false);
  expect(sealedRenderSchema.safeParse(request).success).toBe(false);
});

it('keeps the WebM offer strict and limits the separate MP4 request and reply', () => {
  const id = crypto.randomUUID();
  const expiresAt = Date.now() + 30000;
  const request = { id, expiresAt, body: { op: 'mp4-v1' } };
  expect(serverRequestSchema.parse(request)).toEqual(request);
  expect(
    serverRequestSchema.safeParse({ ...request, body: { ...request.body, data: 'x' } }).success
  ).toBe(false);
  expect(supportsServerOffer(serverMp4Offer)).toBe(false);
  const body = { op: 'mp4-v1', expiresAt, offer: serverMp4Offer };
  expect(serverResponseSchema.parse({ id, body })).toEqual({ id, body });
  for (const offer of [
    serverOffer,
    { ...serverMp4Offer, maxChunkBytes: 42 },
    {
      ...serverMp4Offer,
      profiles: [...serverMp4Offer.profiles, ...serverOffer.profiles],
    },
  ])
    expect(serverResponseSchema.safeParse({ id, body: { ...body, offer } }).success).toBe(false);
});

it('retains the response binding when discovery reports an incompatible render version', () => {
  const id = crypto.randomUUID();
  const envelope = {
    protocol: 'render-jobs-v1',
    protocolVersion: 2,
    type: 'app.render.reply',
    connectionId: 'approved',
    requestId: crypto.randomUUID(),
  };
  const capabilities = (offer: unknown) => ({
    id,
    body: { op: 'reply', message: { ...envelope, reply: { op: 'capabilities', offer } } },
  });
  const current = capabilities(serverOffer);
  expect(incomingServerResponseSchema.parse(current)).toEqual(current);
  const other = capabilities({ ...serverOffer, recipeVersion: 2 });
  expect(serverResponseSchema.safeParse(other).success).toBe(false);
  expect(incomingServerResponseSchema.parse(other)).toEqual(capabilities(null));
  for (const invalid of [
    capabilities(null),
    capabilities({ ...serverOffer, recipeVersion: 0 }),
    capabilities({ ...serverOffer, protocol: 'unrelated' }),
    { ...other, id: 'foreign' },
    { ...other, body: { ...other.body, ticket: 'extra' } },
  ]) {
    expect(incomingServerResponseSchema.safeParse(invalid).success).toBe(false);
  }
});

it('admits only a numeric size probe and its separate exact encoder offer', () => {
  const id = crypto.randomUUID();
  const expiresAt = 123;
  const plan = {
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
  };
  const probe = { op: 'size-v1', plan, bitrate: 2190973 };
  const request = (body: unknown) => serverRequestSchema.safeParse({ id, expiresAt, body }).success;
  expect(request(probe)).toBe(true);
  for (const change of [
    { bitrate: 0 },
    { bitrate: 1.5 },
    { bitrate: 2 ** 32 },
    { file: 'no' },
    { source: {} },
    { op: 'mp4-v1' },
  ])
    expect(request({ ...probe, ...change })).toBe(false);
  for (const change of [
    { targetBytes: 0 },
    { targetBytes: 16777217 },
    { durationUs: 1 },
    { profileId: 'avc-mf' },
    { fps: { numerator: 10, denominator: 1 } },
  ])
    expect(request({ ...probe, plan: { ...plan, ...change } })).toBe(false);
  expect(
    request({
      op: 'command',
      bitrate: 2190973,
      message: {
        type: 'extension.render.request',
        protocol: 'render-jobs-v1',
        protocolVersion: 2,
        requestId: id,
        connectionId: id,
        request: { op: 'capabilities' },
      },
    })
  ).toBe(false);
  const reply = (offer: unknown) =>
    serverResponseSchema.safeParse({ id, body: { op: 'size-v1', offer, expiresAt } }).success;
  expect(reply(serverSizeOffer)).toBe(true);
  expect(supportsServerOffer(serverSizeOffer)).toBe(false);
  for (const value of [
    serverOffer,
    serverMp4Offer,
    { ...serverSizeOffer, features: ['background'] },
    { ...serverSizeOffer, profiles: [...serverSizeOffer.profiles, ...serverOffer.profiles] },
  ])
    expect(reply(value)).toBe(false);
});

it('requires a single canonical HTTPS origin instead of a private listener port', () => {
  const hello = {
    extensionId: 'b'.repeat(32),
    protocol: 'render-jobs-v1',
    challenge: crypto.randomUUID(),
    clientPublic: 'B' + 'A'.repeat(86),
  };
  for (const httpsOrigin of [
    'https://example.org',
    'https://office.example:8443',
    'https://127.0.0.1:1024',
  ]) {
    const remote = { ...hello, httpsOrigin };
    expect(serverHelloSchema.parse(remote)).toEqual(remote);
    expect(serverHelloSchema.safeParse({ ...remote, port: 3121 }).success).toBe(false);
  }
  for (const httpsOrigin of [
    '',
    'http://example.org',
    'https://*.example.org',
    'https://example.org/',
    'https://example.org:443',
    'https://example.org:0',
    'https://example.org:65536',
    'https://example.org:01024',
    'https://Example.org',
    'https://example.org.',
    'https://_test.example',
    'https://a..test',
    'https://-a.test',
    'https://a-.test',
    'https://127.1',
    'https://example.org?x',
    'https://example.org#',
    'https://example.org/path',
    'https://user@example.org',
    'https://example.org\\x',
    'https://example.org\n',
    'https://' + 'x'.repeat(64) + '.test',
    'https://' + 'a.'.repeat(130) + 'test',
  ]) {
    expect(serverHelloSchema.safeParse({ ...hello, httpsOrigin }).success).toBe(false);
  }
});
