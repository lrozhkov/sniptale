// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { s3RootUrl, type S3Location } from '../../contracts/sync-s3';
import { createS3Transport } from './s3-transport';
import { SyncRemoteError } from './remote-store';

const s3: S3Location = {
  endpoint: 'https://storage.example:9443',
  bucket: 'sample',
  region: 'eu-west-2',
  addressing: 'path',
};
const credentials = {
  kind: 's3',
  accessKeyId: 'sample-id',
  secretAccessKey: 'test-only',
  sessionToken: 'test-token',
};
const signal = new AbortController().signal;
function setup(location = s3, prefix = 'Фото 1/100% + other/') {
  const request = vi.fn(
    async (abort: AbortSignal, issue: (current: AbortSignal) => Promise<Response>) => issue(abort)
  );
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));
  vi.stubGlobal('fetch', send);
  const authentication = vi.fn(async () => credentials);
  const transport = createS3Transport({
    s3: location,
    rootUrl: s3RootUrl(location, prefix)!,
    authentication,
    request,
  });
  return { transport, request, send, authentication };
}
beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
});
afterEach(() => vi.unstubAllGlobals());

it.each(['path', 'virtual'] as const)(
  'signs the exact %s target and streams the payload digest before admission',
  async (addressing) => {
    const location = { ...s3, addressing };
    const f = setup(location);
    const key = 'File + 10%.txt';
    const body = new Blob(['abc']);
    await f.transport.send({ kind: 'put', key, body }, signal);
    const [url, init] = f.send.mock.calls[0]!;
    expect(url).toBe(s3RootUrl(location, 'Фото 1/100% + other/') + 'File%20%2B%2010%25.txt');
    expect(init).toMatchObject({
      method: 'PUT',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(init.body).toBe(body);
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toContain('AWS4-HMAC-SHA256 Credential=sample-id/');
    expect(headers.get('Authorization')).toContain('/eu-west-2/s3/aws4_request');
    expect(headers.get('Authorization')).toContain('host;');
    expect(headers.get('x-amz-security-token')).toBe('test-token');
    expect(headers.get('x-amz-content-sha256')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(headers.get('if-none-match')).toBe('*');
    expect(f.authentication).toHaveBeenCalledBefore(f.request);
    expect(f.request).toHaveBeenCalledBefore(f.send);
    expect(f.send).toHaveBeenCalledTimes(1);
  }
);

it('limits listing to the bound prefix and signs an opaque token once', async () => {
  const f = setup();
  const cursor = 'a&other=1+ %/??';
  await f.transport.send({ kind: 'list', prefix: '.sniptale/', cursor }, signal);
  const url = new URL(f.send.mock.calls[0]![0]);
  expect(url.pathname).toBe('/sample/');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    'list-type': '2',
    prefix: 'Фото 1/100% + other/.sniptale/',
    delimiter: '/',
    'max-keys': '1000',
    'continuation-token': cursor,
  });
  expect(url.search).not.toContain('+');
});

it('maps only long or ambiguous logical filenames to a stable versioned physical key', async () => {
  const f = setup(s3, 'p/');
  const base = 'Files/' + 'a'.repeat(64) + '/10000000-0000-4000-8000-000000000001/id/';
  const key = base + 'Б'.repeat(512);
  const first = await f.transport.send({ kind: 'head', key }, signal);
  const second = await f.transport.send({ kind: 'get', key }, signal);
  expect(first.full).toMatch(/^p\/Files\/[0-9a-f]{64}\/v1-[0-9a-f]{64}$/u);
  expect(first.full).toBe(second.full);
  const literal = await f.transport.send({ kind: 'head', key: base + '100%2f.jpg' }, signal);
  expect(literal.full).not.toBe(first.full);
  expect(literal.full).not.toContain('100%2f');
  for (const bad of ['../other', 'x//y', 'x/%252f', '.sniptale/' + 'Б'.repeat(510)]) {
    await expect(f.transport.send({ kind: 'get', key: bad }, signal)).rejects.toMatchObject({
      code: 'invalid-key',
    });
  }
  expect(f.send).toHaveBeenCalledTimes(3);
});

it('does not send after cancellation, admission refusal or an invalid root', async () => {
  const f = setup();
  const abort = new AbortController();
  f.authentication.mockImplementationOnce(async () => {
    abort.abort();
    return credentials;
  });
  await expect(f.transport.send({ kind: 'get', key: 'key' }, abort.signal)).rejects.toMatchObject({
    code: 'cancelled',
  });
  f.request.mockRejectedValueOnce(new SyncRemoteError('access-denied'));
  await expect(f.transport.send({ kind: 'get', key: 'key' }, signal)).rejects.toMatchObject({
    code: 'access-denied',
  });
  expect(() =>
    createS3Transport({
      s3,
      rootUrl: 'https://other.example/sample/',
      request: f.request,
      authentication: f.authentication,
    })
  ).toThrow('invalid-configuration');
  expect(f.send).not.toHaveBeenCalled();
});

it.each([
  [403, 'AccessDenied', 'access-denied'],
  [403, 'ExpiredToken', 'authentication'],
  [403, 'SignatureDoesNotMatch', 'authentication'],
  [403, 'InvalidAccessKeyId', 'authentication'],
  [400, 'AuthorizationHeaderMalformed', 'invalid-configuration'],
  [404, 'NoSuchBucket', 'invalid-configuration'],
  [409, 'ConditionalRequestConflict', 'collision'],
  [412, 'PreconditionFailed', 'collision'],
  [503, 'SlowDown', 'temporary'],
  [307, 'TemporaryRedirect', 'invalid-configuration'],
] as const)('reduces %s %s to a fixed failure without retries', async (status, code, failure) => {
  const f = setup();
  f.send.mockResolvedValueOnce(
    new Response('<Error><Code>' + code + '</Code><Message>private</Message></Error>', { status })
  );
  await expect(f.transport.send({ kind: 'head', key: 'item' }, signal)).rejects.toMatchObject({
    code: failure,
    message: failure,
    status,
  });
  expect(f.send).toHaveBeenCalledOnce();
});

it('requires a current operation after signing before completing an upload', async () => {
  const f = setup();
  const recheck = vi.fn(async () => {
    throw new Error('Queue paused');
  });
  await expect(
    f.transport.send(
      {
        kind: 'complete',
        key: 'Files/movie.mp4',
        uploadId: 'upload',
        body: new Blob(['done']),
      },
      signal,
      recheck
    )
  ).rejects.toMatchObject({ code: 'cancelled' });
  expect(f.authentication).toHaveBeenCalledBefore(recheck);
  expect(f.request).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

it('signs the multipart key, method, part and upload ID and keeps abort behind permission', async () => {
  const f = setup();
  const key = 'Files/movie.mp4';
  const uploadId = 'id+/=';
  const body = new Blob(['sample']);
  const recheck = vi.fn(async (_purpose?: 'abort') => undefined);
  const call = f.transport.send;
  await call({ kind: 'initiate', key }, signal, recheck);
  await call({ kind: 'part', key, uploadId, body, partNumber: 2 }, signal, recheck);
  await call({ kind: 'parts', key, uploadId, after: 2 }, signal, recheck);
  await call({ kind: 'complete', key, uploadId, body }, signal, recheck);
  f.request.mockRejectedValueOnce(new SyncRemoteError('access-denied'));
  await expect(call({ kind: 'abort', key, uploadId }, signal, recheck)).rejects.toMatchObject({
    code: 'access-denied',
  });
  expect(recheck).toHaveBeenLastCalledWith('abort');
  expect(f.request).toHaveBeenCalledTimes(5);
  expect(
    f.send.mock.calls.map(([url, init]) => [
      init.method,
      Object.fromEntries(new URL(url).searchParams),
    ])
  ).toEqual([
    ['POST', { uploads: '' }],
    ['PUT', { uploadId, partNumber: '2' }],
    ['GET', { uploadId, 'part-number-marker': '2' }],
    ['POST', { uploadId }],
  ]);
  expect(new Headers(f.send.mock.calls[3]![1].headers).get('if-none-match')).toBe('*');
});
