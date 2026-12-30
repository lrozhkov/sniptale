import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  RenderCommand,
  RenderOffer,
  RenderReceipt,
  RenderReply,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { downloadRenderResult, uploadRenderInputs } from './render-transfer';

const io = vi.hoisted(() => ({
  permission: vi.fn(),
  admission: vi.fn(),
  create: vi.fn(),
  append: vi.fn(),
  abort: vi.fn(),
  finalize: vi.fn(),
  discard: vi.fn(),
}));
vi.mock('@sniptale/platform/browser/permissions', () => ({
  browserPermissions: { contains: io.permission },
}));
vi.mock('../../../composition/persistence/assets', () => ({
  assertAssetWriteAdmission: io.admission,
  createAssetObjectWriter: async (args: unknown) => {
    io.create(args);
    return { ...io, assetId: 'staged' };
  },
  discardPreparedAsset: io.discard,
}));

const jobId = '12345678-1234-4234-8333-123456789abc';
const bytes = Uint8Array.from({ length: 16 }, (_, i) => i);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const receipt: RenderReceipt = {
  container: 'mp4',
  video: 'avc',
  audio: 'aac',
  bytes: bytes.length,
  sha256,
  width: 160,
  height: 90,
  durationUs: 12_000_000,
  audioReencoded: true,
  videoReencoded: true,
};
const offer: RenderOffer = {
  protocol: 'render-jobs-v1',
  engine: 'sniptale-1',
  recipeVersion: 1,
  features: ['background'],
  maxBytes: 16_777_216,
  maxChunkBytes: 9,
  resume: true,
  profiles: [],
};

function data(block: Uint8Array) {
  return 'sha-256=:' + createHash('sha256').update(block).digest('base64') + ':';
}

function setup() {
  const controller = new AbortController();
  const request = vi.fn(async (command: RenderCommand): Promise<RenderReply['reply']> => {
    if (command.op !== 'grant') throw new Error();
    const ticket = Buffer.alloc(32, command.offset).toString('base64url');
    return {
      ...command,
      op: 'granted',
      ticket,
      port: 31722,
      expiresAtEpochMs: Date.now() + 30_000,
    };
  });
  const network = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', network);
  io.permission.mockResolvedValue(true);
  io.finalize.mockResolvedValue({ ref: { assetId: 'staged', size: bytes.length } });
  const { signal } = controller;
  const channel = {
    owner: 'test',
    assertLive: () => signal.throwIfAborted(),
    signal,
    offer,
    request,
  };
  return { transfer: { channel, offer, signal }, network, controller, request };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('uploads only the acknowledged suffix with a fresh one-use grant per exact block', async () => {
  const { transfer, network, request } = setup();
  network.mockImplementation(async () => new Response(null, { status: 204 }));
  await uploadRenderInputs(
    transfer,
    { op: 'prepared', key: jobId, jobId, missing: [{ sha256, offset: 2 }] },
    new Map([[sha256, new Blob([bytes])]])
  );
  expect(request.mock.calls.map(([value]) => value)).toEqual([
    { op: 'grant', jobId, sha256, direction: 'upload', offset: 2, length: 9 },
    { op: 'grant', jobId, sha256, direction: 'upload', offset: 11, length: 5 },
  ]);
  const grants = new Set<string>();
  for (const [i, [url, init]] of network.mock.calls.entries()) {
    expect(url).toBe('http://127.0.0.1:31722/render-jobs-v1/block');
    expect(init).toMatchObject({
      method: 'PUT',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const headers = new Headers(init?.headers);
    const part = i ? bytes.slice(11) : bytes.slice(2, 11);
    expect(init?.body).toEqual(part);
    expect(headers.get('Content-Digest')).toBe(data(part));
    expect(headers.has('Range')).toBe(false);
    grants.add(headers.get('Authorization') ?? '');
  }
  expect(grants.size).toBe(2);
});

function response(block: Uint8Array, digest = data(block), extra: HeadersInit = {}) {
  const headers = new Headers(extra);
  headers.set('Content-Digest', digest);
  headers.set('Content-Type', 'application/octet-stream');
  return new Response(new Uint8Array(block), { headers });
}

it('stages only consecutive verified blocks and checks the whole result before finalizing', async () => {
  const { transfer, network } = setup();
  network
    .mockResolvedValueOnce(response(bytes.slice(0, 9)))
    .mockResolvedValueOnce(response(bytes.slice(9)));
  await expect(downloadRenderResult(transfer, jobId, receipt)).resolves.toMatchObject({
    ref: { size: 16 },
  });
  expect(io.append.mock.calls.map(([block]) => block.size)).toEqual([9, 7]);
  expect(io.finalize).toHaveBeenCalledOnce();
  expect(io.abort).not.toHaveBeenCalled();
});

it.each([
  ['short', () => response(bytes.slice(0, 8))],
  ['oversize', () => response(bytes.slice(0, 10))],
  ['digest', () => response(bytes.slice(0, 9), data(bytes))],
  ['duplicate', () => response(bytes.slice(0, 9), data(bytes) + ', ' + data(bytes))],
  [
    'compression',
    () => response(bytes.slice(0, 9), data(bytes.slice(0, 9)), { 'Content-Encoding': 'gzip' }),
  ],
  [
    'range',
    () => response(bytes.slice(0, 9), data(bytes.slice(0, 9)), { 'Content-Range': 'bytes 0-8/16' }),
  ],
  ['redirect', () => new Response(null, { status: 307 })],
] as const)('rejects %s before the first write', async (_, result) => {
  const { transfer, network } = setup();
  network.mockResolvedValueOnce(result());
  await expect(downloadRenderResult(transfer, jobId, receipt)).rejects.toThrow();
  expect(io.append).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
});

it('discards the object when block hashes agree but the durable receipt differs', async () => {
  const { transfer, network } = setup();
  network
    .mockResolvedValueOnce(response(bytes.slice(0, 9)))
    .mockResolvedValueOnce(response(bytes.slice(8, 15)));
  await expect(downloadRenderResult(transfer, jobId, receipt)).rejects.toThrow();
  expect(io.finalize).not.toHaveBeenCalled();
  expect(io.abort).toHaveBeenCalledOnce();
});

it('withdraws a delayed grant without issuing a loopback request', async () => {
  const { transfer, network, controller } = setup();
  io.permission.mockImplementationOnce(async () => {
    controller.abort();
    return true;
  });
  await expect(downloadRenderResult(transfer, jobId, receipt)).rejects.toThrow();
  expect(network).not.toHaveBeenCalled();
});

it.each([
  ['empty browser stream', new Uint8Array(), true],
  ['unexpected byte', new Uint8Array([1]), false],
] as const)('checks the actual PUT 204 body for %s', async (_label, payload, allowed) => {
  const { transfer, network } = setup();
  const reply = new Response(null, { status: 204 });
  // Chromium 156 supplies a ReadableStream at EOF for an actual 204 response.
  Object.defineProperty(reply, 'body', { value: new Blob([payload]).stream() });
  network.mockResolvedValueOnce(reply);
  const upload = uploadRenderInputs(
    transfer,
    { op: 'prepared', key: jobId, jobId, missing: [{ sha256, offset: 7 }] },
    new Map([[sha256, new Blob([bytes])]])
  );
  if (allowed) await expect(upload).resolves.toBeUndefined();
  else await expect(upload).rejects.toThrow();
  expect(network).toHaveBeenCalledOnce();
});

it('uses only the paired channel for server blocks and stops when the origin is lost', async () => {
  const { transfer, network } = setup();
  const exchangeBlock = vi.fn().mockResolvedValue(null);
  const channel = { ...transfer.channel, server: { exchangeBlock, prepareCommand: vi.fn() } };
  const send = () =>
    uploadRenderInputs(
      { ...transfer, channel },
      { op: 'prepared', key: jobId, jobId, missing: [{ sha256, offset: 2 }] },
      new Map([[sha256, new Blob([bytes])]])
    );
  io.permission.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await expect(send()).rejects.toThrow();
  expect(io.permission).toHaveBeenCalledWith({ origins: ['http://127.0.0.1/*'] });
  expect(exchangeBlock).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ direction: 'upload', offset: 2, length: 9 }),
    bytes.slice(2, 11),
    transfer.signal
  );
  expect(network).not.toHaveBeenCalled();
});

it('selects the staged MIME type from the verified server receipt', async () => {
  const { transfer, network } = setup();
  const exchangeBlock = vi.fn();
  const channel = { ...transfer.channel, server: { exchangeBlock, prepareCommand: vi.fn() } };
  for (const container of ['mp4', 'webm'] as const) {
    exchangeBlock.mockResolvedValueOnce(bytes.slice(0, 9)).mockResolvedValueOnce(bytes.slice(9));
    await downloadRenderResult(
      { ...transfer, channel },
      jobId,
      container === 'mp4'
        ? { ...receipt, audioReencoded: false }
        : { ...receipt, container, video: 'vp9', audio: 'opus' }
    );
    expect(io.create).toHaveBeenLastCalledWith({ mimeType: 'video/' + container });
  }
  expect(network).not.toHaveBeenCalled();
});

it('stops HTTPS transfer on permission loss even when loopback is still available', async () => {
  const { transfer, network } = setup();
  const httpsOrigin = 'https://render.example:8443';
  const exchangeBlock = vi.fn().mockResolvedValue(null);
  const channel = {
    ...transfer.channel,
    server: { httpsOrigin, exchangeBlock, prepareCommand: vi.fn() },
  };
  io.permission
    .mockResolvedValueOnce(true)
    .mockImplementation(async ({ origins }) => origins[0] === 'http://127.0.0.1/*');
  await expect(
    uploadRenderInputs(
      { ...transfer, channel },
      { op: 'prepared', key: jobId, jobId, missing: [{ sha256, offset: 2 }] },
      new Map([[sha256, new Blob([bytes])]])
    )
  ).rejects.toThrow();
  expect(io.permission).toHaveBeenCalledWith({ origins: ['https://render.example/*'] });
  expect(exchangeBlock).toHaveBeenCalledOnce();
  expect(network).not.toHaveBeenCalled();
});
