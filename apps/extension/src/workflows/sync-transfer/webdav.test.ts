// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  allocateWebdavWorkspaceRoot,
  createWebdavRemoteStore,
  createWebdavWorkspaceWriter,
} from './webdav';
import { SyncRemoteError } from './remote-store';

const signal = () => new AbortController().signal;
const auth = { kind: 'basic' as const, username: 'alice', password: 'private-password' };
function entry(href: string, directory = true, size = '0'): string {
  return [
    `<d:response><d:href>${href}</d:href><d:propstat><d:prop>`,
    `<d:resourcetype>${directory ? '<d:collection/>' : ''}</d:resourcetype>`,
    `<d:getcontentlength>${size}</d:getcontentlength></d:prop>`,
    '<d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>',
  ].join('');
}
function xml(entries = entry('/root/')): Response {
  return new Response(`<d:multistatus xmlns:d="DAV:">${entries}</d:multistatus>`, {
    status: 207,
    headers: { 'content-type': 'application/xml' },
  });
}
function urlOf(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}
const fetchMock = vi.fn<typeof fetch>();
async function store(rootUrl = 'https://dav.example/root/') {
  return createWebdavRemoteStore(
    { rootUrl, authentication: auth, request: (requestSignal, issue) => issue(requestSignal) },
    signal()
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => xml(entry(new URL(urlOf(input)).pathname)));
  // Native fetch snapshots RequestInit headers before the caller releases temporary secrets.
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    fetchMock(input, init ? { ...init, headers: new Headers(init.headers) } : init)
  );
});
afterEach(() => vi.unstubAllGlobals());

it('probes through real DAV parsing and uploads the identical native Blob without materializing it', async () => {
  const remote = await store();
  const body = new Blob(['original bytes']);
  const materialize = vi.spyOn(body, 'arrayBuffer').mockRejectedValue(new Error('must not copy'));
  const cancelled = vi.fn();
  fetchMock.mockImplementation(async (_input, init) =>
    init?.method === 'PUT'
      ? new Response(new ReadableStream({ cancel: cancelled }), { status: 201 })
      : xml()
  );
  const requestSignal = signal();
  await remote.write('object.bin', body, requestSignal);
  const [, options] = fetchMock.mock.calls.at(-1)!;
  expect(options?.body).toBe(body);
  expect(options?.signal).toBe(requestSignal);
  expect(options?.credentials).toBe('omit');
  expect(options?.redirect).toBe('error');
  expect(new Headers(options?.headers).get('authorization')).toBe(
    `Basic ${btoa('alice:private-password')}`
  );
  expect(materialize).not.toHaveBeenCalled();
  expect(cancelled).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it('returns immediate objects and child prefixes through library XML parsing', async () => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(
    xml(entry('/root/') + entry('/root/a%20b.bin', false, '123') + entry('/root/nested/'))
  );
  await expect(remote.list('', { signal: signal() })).resolves.toEqual({
    objects: [{ key: 'a b.bin', size: 123 }],
    prefixes: ['nested/'],
    nextCursor: null,
  });
  fetchMock.mockResolvedValueOnce(
    xml(entry('/root/nested/') + entry('/root/nested/file', false, '4'))
  );
  await expect(remote.list('nested/', { signal: signal() })).resolves.toEqual({
    objects: [{ key: 'nested/file', size: 4 }],
    prefixes: [],
    nextCursor: null,
  });
  expect(fetchMock.mock.calls.every(([, init]) => init?.method === 'PROPFIND')).toBe(true);
});

it.each([
  '/root/../outside',
  '/root/%2e%2e/outside',
  '/root/a%2fb',
  '/root/a%252fb',
  'https://elsewhere.example/root/a',
  '/root2/a',
  '/root/a/b',
  '/root/a?token=private',
])('rejects untrusted href before library path normalization: %s', async (href) => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(xml(entry(href, false, '1')));
  await expect(remote.list('', { signal: signal() })).rejects.toMatchObject({
    code: 'invalid-response',
  });
});

it('rejects duplicate or conflicting entries and unsupported pagination', async () => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(xml(entry('/root/a', false, '1') + entry('/root/a/')));
  await expect(remote.list('', { signal: signal() })).rejects.toMatchObject({
    code: 'invalid-response',
  });
  const count = fetchMock.mock.calls.length;
  await expect(remote.list('', { signal: signal(), cursor: 'anything' })).rejects.toMatchObject({
    code: 'unsupported-cursor',
  });
  expect(fetchMock).toHaveBeenCalledTimes(count);
});

it.each([
  'http://dav.example/root',
  'https://u:p@dav.example/root',
  'https://dav.example/root?q=x',
  'https://dav.example/root#x',
  'https://dav.example/root/a%2fb',
  'https://dav.example/root/../outside',
  'https://dav.example/root/%2e%2e/outside',
])('rejects invalid root without a request: %s', async (root) => {
  await expect(store(root)).rejects.toMatchObject({ code: 'invalid-configuration' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  '',
  '../x',
  '/x',
  'x//y',
  'https://elsewhere/x',
  'a%2fb',
  'a%252fb',
  '%25252e%25252e/x',
  'a%255cb',
  'a%2500b',
  'a\\b',
  'x?secret',
  'x#fragment',
])('rejects unsafe object keys before IO: %s', async (key) => {
  const remote = await store();
  fetchMock.mockClear();
  await expect(remote.stat(key, signal())).rejects.toMatchObject({ code: 'invalid-key' });
  await expect(remote.read(key, signal())).rejects.toMatchObject({ code: 'invalid-key' });
  await expect(remote.write(key, new Blob(), signal())).rejects.toMatchObject({
    code: 'invalid-key',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  [401, 'authentication'],
  [403, 'access-denied'],
  [404, 'missing'],
  [412, 'collision'],
  [423, 'temporary'],
  [429, 'temporary'],
  [503, 'temporary'],
  [507, 'storage-full'],
])('maps refusal %s without raw response data or retry', async (status, code) => {
  const remote = await store();
  const cancelled = vi.fn();
  fetchMock.mockResolvedValueOnce(
    new Response(new ReadableStream({ cancel: cancelled }), { status: Number(status) })
  );
  const result = await remote
    .write('attempt', new Blob(['retained']), signal())
    .catch((error) => error);
  expect(result).toMatchObject({ code, status });
  expect(result.message).toBe(code);
  expect(result.cause).toBeUndefined();
  expect(cancelled).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it.each([null, '1', '9000000'])(
  'bounds metadata before XML parsing with content-length %s',
  async (length) => {
    const remote = await store();
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1));
        },
        cancel,
      }),
      { status: 207, headers: length === null ? {} : { 'content-length': length } }
    );
    fetchMock.mockResolvedValueOnce(response);
    await expect(remote.list('', { signal: signal() })).rejects.toMatchObject({
      code: 'metadata-limit',
    });
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
  }
);

it('keeps independent roots and auth while concurrent clients read streams', async () => {
  const [alice, bob] = await Promise.all([
    store(),
    createWebdavRemoteStore(
      {
        rootUrl: 'https://dav.example/bob/',
        authentication: { kind: 'bearer', accessToken: 'bob-token' },
        request: (requestSignal, issue) => issue(requestSignal),
      },
      signal()
    ),
  ]);
  fetchMock.mockImplementation(async () => new Response('streamed'));
  const [left, right] = await Promise.all([alice.read('x', signal()), bob.read('x', signal())]);
  expect(await new Response(left).text()).toBe('streamed');
  expect(await new Response(right).text()).toBe('streamed');
  const calls = fetchMock.mock.calls.slice(-2);
  expect(urlOf(calls[0]![0])).toBe('https://dav.example/root/x');
  expect(urlOf(calls[1]![0])).toBe('https://dav.example/bob/x');
  expect(new Headers(calls[0]![1]?.headers).get('authorization')).toMatch(/^Basic /);
  expect(new Headers(calls[1]![1]?.headers).get('authorization')).toBe('Bearer bob-token');
});

it('uses explicit cancellation during root discovery and every parent operation', async () => {
  const controller = new AbortController();
  fetchMock.mockImplementation(async (_input, init) => {
    expect(init?.signal).toBe(controller.signal);
    controller.abort();
    throw new Error('private URL');
  });
  await expect(
    createWebdavRemoteStore(
      {
        rootUrl: 'https://dav.example/root/',
        authentication: auth,
        request: (requestSignal, issue) => issue(requestSignal),
      },
      controller.signal
    )
  ).rejects.toMatchObject({ code: 'cancelled' });
  fetchMock.mockResolvedValue(xml());
  const remote = await store();
  const writeController = new AbortController();
  fetchMock.mockImplementation(async (_input, init) => {
    expect(init?.signal).toBe(writeController.signal);
    writeController.abort();
    return new Response(null, { status: 404 });
  });
  await expect(remote.write('a/b/x', new Blob(), writeController.signal)).rejects.toMatchObject({
    code: 'cancelled',
  });
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
});

it('verifies a concurrent MKCOL 405 once and never repeats PUT', async () => {
  const remote = await store();
  let stats = 0;
  fetchMock.mockImplementation(async (_input, init) => {
    if (init?.method === 'PROPFIND') {
      stats += 1;
      return stats === 1 ? new Response(null, { status: 404 }) : xml(entry('/root/a/'));
    }
    if (init?.method === 'MKCOL') expect(init.body).toBeUndefined();
    return new Response(null, { status: init?.method === 'MKCOL' ? 405 : 201 });
  });
  await remote.write('a/x', new Blob(['x']), signal());
  expect(fetchMock.mock.calls.slice(1).map(([, init]) => init?.method)).toEqual([
    'PROPFIND',
    'MKCOL',
    'PROPFIND',
    'PUT',
  ]);
});

it('cancels the streamed GET body on request abort and sanitizes stream failure', async () => {
  const remote = await store();
  const cancelled = vi.fn();
  fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ cancel: cancelled })));
  const controller = new AbortController();
  const stream = await remote.read('file', controller.signal);
  const pending = stream.getReader().read();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  expect(cancelled).toHaveBeenCalledOnce();
});

it('refuses a file selected as the root and a redirect response', async () => {
  fetchMock.mockResolvedValueOnce(xml(entry('/root/', false)));
  await expect(store()).rejects.toMatchObject({ code: 'collision' });
  fetchMock.mockResolvedValueOnce(
    new Response(null, {
      status: 302,
      headers: { location: 'https://elsewhere.example/private' },
    })
  );
  await expect(store()).rejects.toMatchObject({ code: 'invalid-response' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('does not start PUT after cancellation during parent creation', async () => {
  const remote = await store();
  const controller = new AbortController();
  fetchMock.mockImplementation(async (_input, init) => {
    expect(init?.signal).toBe(controller.signal);
    if (init?.method === 'PROPFIND') return new Response(null, { status: 404 });
    controller.abort();
    return new Response(null, { status: 201 });
  });
  await expect(remote.write('parent/file', new Blob(), controller.signal)).rejects.toMatchObject({
    code: 'cancelled',
  });
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0);
});

it('sanitizes a failure while reading GET bytes and cancels on consumer disposal', async () => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        pull(controller) {
          controller.error(new Error('private URL and token'));
        },
      })
    )
  );
  const stream = await remote.read('file', signal());
  await expect(stream.getReader().read()).rejects.toMatchObject({
    code: 'transport',
    message: 'transport',
  });
  const cancel = vi.fn();
  fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
  await (await remote.read('file', signal())).cancel();
  expect(cancel).toHaveBeenCalledOnce();
});

it('accepts directory metadata when only irrelevant content length has a failed propstat', async () => {
  const directoryWithMissingLength = (href: string) =>
    [
      `<d:response><d:href>${href}</d:href><d:propstat><d:prop>`,
      '<d:resourcetype><d:collection/></d:resourcetype></d:prop>',
      '<d:status>HTTP/1.1 200 OK</d:status></d:propstat>',
      '<d:propstat><d:prop><d:getcontentlength/></d:prop>',
      '<d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>',
    ].join('');
  fetchMock.mockResolvedValueOnce(xml(directoryWithMissingLength('/root/')));
  const remote = await store();
  const probeBody = fetchMock.mock.calls[0]?.[1]?.body;
  expect(typeof probeBody).toBe('string');
  expect(probeBody).toContain('resourcetype');
  expect(probeBody).not.toContain('getcontentlength');
  fetchMock.mockResolvedValueOnce(
    xml(
      directoryWithMissingLength('/root/') +
        directoryWithMissingLength('/root/child/') +
        entry('/root/file', false, '7')
    )
  );
  await expect(remote.list('', { signal: signal() })).resolves.toEqual({
    objects: [{ key: 'file', size: 7 }],
    prefixes: ['child/'],
    nextCursor: null,
  });
  fetchMock.mockResolvedValueOnce(
    xml(entry('/root/file', false).replace('<d:getcontentlength>0</d:getcontentlength>', ''))
  );
  await expect(remote.list('', { signal: signal() })).rejects.toMatchObject({
    code: 'invalid-response',
  });
});

it.each(['100%.png', 'literal%20.png', 'literal%2520.png'])(
  'preserves the literal filename through DAV requests and listings: %s',
  async (filename) => {
    const remote = await store();
    const encoded = encodeURIComponent(filename);
    const body = new Blob(['literal file']);
    fetchMock.mockImplementation(async (input, init) => {
      expect(urlOf(input)).toBe(`https://dav.example/root/${encoded}`);
      if (init?.method === 'PUT') return new Response(null, { status: 201 });
      return new Response('literal file');
    });
    await remote.write(filename, body, signal());
    expect(await new Response(await remote.read(filename, signal())).text()).toBe('literal file');
    fetchMock.mockResolvedValueOnce(xml(entry('/root/') + entry(`/root/${encoded}`, false, '12')));
    await expect(remote.list('', { signal: signal() })).resolves.toMatchObject({
      objects: [{ key: filename, size: 12 }],
    });
  }
);

it('admits an encoded literal percent in the configured root without changing that root', async () => {
  const remote = await store('https://dav.example/100%25/root/');
  fetchMock.mockResolvedValueOnce(new Response('file'));
  await remote.read('capture.png', signal());
  expect(urlOf(fetchMock.mock.calls.at(-1)![0])).toBe(
    'https://dav.example/100%25/root/capture.png'
  );
});

it.each(['0', '123', String(Number.MAX_SAFE_INTEGER)])(
  'observes an ordinary file size %s with one guarded depth-zero SDK request and no media IO',
  async (size) => {
    const remote = await store();
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(xml(entry('/root/nested/file', false, size)));
    const requestSignal = signal();
    await expect(remote.stat('nested/file', requestSignal)).resolves.toEqual({
      size: Number(size),
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [input, options] = fetchMock.mock.calls[0]!;
    expect(urlOf(input)).toBe('https://dav.example/root/nested/file');
    expect(options?.method).toBe('PROPFIND');
    expect(new Headers(options?.headers).get('depth')).toBe('0');
    expect(options?.body).toContain('resourcetype');
    expect(options?.body).toContain('getcontentlength');
    expect(options?.signal).toBe(requestSignal);
    expect(options?.credentials).toBe('omit');
    expect(options?.redirect).toBe('error');
    expect(new Headers(options?.headers).get('authorization')).toBe(
      `Basic ${btoa('alice:private-password')}`
    );
  }
);

it.each([
  '',
  entry('/root/file'),
  entry('/root/other', false, '1'),
  entry('https://elsewhere.example/root/file', false, '1'),
  entry('/root2/file', false, '1'),
  entry('/root/%2e%2e/file', false, '1'),
  entry('/root/file', false, '1') + entry('/root/file', false, '1'),
  entry('/root/file', false, '1') + entry('/root/other', false, '1'),
  entry('/root/file', false, '1').replace('<d:resourcetype></d:resourcetype>', ''),
  entry('/root/file', false, '1').replace('<d:getcontentlength>1</d:getcontentlength>', ''),
  entry('/root/file', false, '1').replace('200 OK', '206 Partial Content'),
  entry('/root/file', false, '1').replace('<d:resourcetype>', '<d:resourcetype><d:redirectref/>'),
  entry('/root/file', false, '1').replace(
    '<d:getcontentlength>1</d:getcontentlength>',
    '<x:getcontentlength xmlns:x="urn:foreign">1</x:getcontentlength>'
  ),
])('refuses incomplete, ambiguous or foreign stat metadata: %s', async (responseEntries) => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(xml(responseEntries));
  await expect(remote.stat('file', signal())).rejects.toMatchObject({ code: 'invalid-response' });
});

it.each(['-1', '1.5', 'NaN', '', '9007199254740992', ' 1', '1e2'])(
  'refuses an invalid file size in stat: %s',
  async (size) => {
    const remote = await store();
    fetchMock.mockResolvedValueOnce(xml(entry('/root/file', false, size)));
    await expect(remote.stat('file', signal())).rejects.toMatchObject({ code: 'invalid-response' });
  }
);

it.each([
  [401, 'authentication'],
  [403, 'access-denied'],
  [404, 'missing'],
  [429, 'temporary'],
  [503, 'temporary'],
  [302, 'invalid-response'],
])('preserves stat refusal %s without retry or raw diagnostics', async (status, code) => {
  const remote = await store();
  fetchMock.mockClear();
  const cancel = vi.fn();
  fetchMock.mockResolvedValueOnce(
    new Response(new ReadableStream({ cancel }), { status: Number(status) })
  );
  await expect(remote.stat('file', signal())).rejects.toMatchObject({ code, message: code });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
});

it.each([null, '1', '9000000'])('bounds stat metadata with content-length %s', async (length) => {
  const remote = await store();
  const cancel = vi.fn();
  fetchMock.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1));
        },
        cancel,
      }),
      { status: 207, headers: length === null ? {} : { 'content-length': length } }
    )
  );
  await expect(remote.stat('file', signal())).rejects.toMatchObject({ code: 'metadata-limit' });
  await Promise.resolve();
  expect(cancel).toHaveBeenCalledOnce();
});

it('cancels stat before dispatch and refuses a late metadata result after cancellation', async () => {
  const remote = await store();
  fetchMock.mockClear();
  const controller = new AbortController();
  controller.abort();
  await expect(remote.stat('file', controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect(fetchMock).not.toHaveBeenCalled();
  const active = new AbortController();
  fetchMock.mockImplementationOnce(async (_input, init) => {
    expect(init?.signal).toBe(active.signal);
    active.abort();
    return xml(entry('/root/file', false, '1'));
  });
  await expect(remote.stat('file', active.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect(fetchMock).toHaveBeenCalledOnce();
});

it.each(['100%.png', 'literal%20.png', 'literal%2520.png'])(
  'preserves literal percent names in stat: %s',
  async (filename) => {
    const remote = await store('https://dav.example/100%25/root/');
    const path = `/100%25/root/${encodeURIComponent(filename)}`;
    fetchMock.mockResolvedValueOnce(xml(entry(path, false, '12')));
    await expect(remote.stat(filename, signal())).resolves.toEqual({ size: 12 });
    expect(urlOf(fetchMock.mock.calls.at(-1)![0])).toBe(`https://dav.example${path}`);
  }
);

it('refuses a failed required size property even when the resource type succeeds', async () => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(
    xml(
      [
        '<d:response><d:href>/root/file</d:href><d:propstat><d:prop>',
        '<d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>',
        '<d:propstat><d:prop><d:getcontentlength/></d:prop>',
        '<d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>',
      ].join('')
    )
  );
  await expect(remote.stat('file', signal())).rejects.toMatchObject({ code: 'invalid-response' });
});

it('refuses malformed stat XML and sanitizes transport exceptions', async () => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(
    new Response('<d:multistatus xmlns:d="DAV:"><', {
      status: 207,
      headers: { 'content-type': 'application/xml' },
    })
  );
  await expect(remote.stat('file', signal())).rejects.toHaveProperty('name', 'SyncRemoteError');
  fetchMock.mockRejectedValueOnce(new Error('private URL and token'));
  await expect(remote.stat('file', signal())).rejects.toMatchObject({
    code: 'transport',
    message: 'transport',
  });
});

it('resolves credentials and admits every actual DAV subrequest including the initial probe', async () => {
  const authentication = vi.fn(async () => auth);
  const admitted = vi.fn(
    async (requestSignal: AbortSignal, issue: (signal: AbortSignal) => Promise<Response>) =>
      issue(requestSignal)
  );
  const remote = await createWebdavRemoteStore(
    {
      rootUrl: 'https://dav.example/root/',
      authentication,
      request: admitted,
    },
    signal()
  );
  expect(admitted).toHaveBeenCalledOnce();
  await remote.write('one/two/file.bin', new Blob(['bytes']), signal());
  expect(fetchMock.mock.calls.map(([, options]) => options?.method)).toEqual([
    'PROPFIND',
    'PROPFIND',
    'PROPFIND',
    'PUT',
  ]);
  expect(authentication).toHaveBeenCalledTimes(4);
  expect(admitted).toHaveBeenCalledTimes(4);
});

it('refuses the initial probe and later subrequests before native fetch when admission closes', async () => {
  let open = false;
  const request = async (
    requestSignal: AbortSignal,
    issue: (signal: AbortSignal) => Promise<Response>
  ) => {
    if (!open) throw new SyncRemoteError('authentication');
    return issue(requestSignal);
  };
  const options = { rootUrl: 'https://dav.example/root/', authentication: auth, request };
  await expect(createWebdavRemoteStore(options, signal())).rejects.toMatchObject({
    code: 'authentication',
  });
  expect(fetchMock).not.toHaveBeenCalled();
  open = true;
  const remote = await createWebdavRemoteStore(options, signal());
  fetchMock.mockImplementationOnce(async () => {
    open = false;
    return xml(entry('/root/one/'));
  });
  await expect(
    remote.write('one/two/file.bin', new Blob(['bytes']), signal())
  ).rejects.toMatchObject({ code: 'authentication' });
  expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['PROPFIND', 'PROPFIND']);
});

const allocationRoot = 'https://dav.example/root/Sniptale-10000000-0000-4000-8000-000000000001/';
function allocate(rootUrl = allocationRoot, requestSignal = signal()) {
  return allocateWebdavWorkspaceRoot(
    {
      rootUrl,
      authentication: auth,
      request: (admittedSignal, issue) => issue(admittedSignal),
    },
    requestSignal
  );
}

it('allocates only the planned final root with one library MKCOL and no parent or file writes', async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 201 }));
  await allocate();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe(allocationRoot);
  expect(init?.method).toBe('MKCOL');
  expect(init?.body).toBeUndefined();
  expect(init?.credentials).toBe('omit');
  expect(init?.redirect).toBe('error');
});

it.each([405, 412])(
  'refuses occupied allocation roots without adoption or cleanup (%s)',
  async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await expect(allocate()).rejects.toMatchObject({ code: 'collision', status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
);

it.each([200, 204, 207])(
  'does not turn other successful HTTP statuses into ownership (%s)',
  async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await expect(allocate()).rejects.toMatchObject({ code: 'invalid-response' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
);

it('does not retry or claim ownership after a lost allocation response', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('private upstream detail'));
  await expect(allocate()).rejects.toMatchObject({ code: 'transport', status: null });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  'https://dav.example/root/',
  'http://dav.example/root/',
  'https://dav.example/root/Sniptale-not-a-uuid/',
])('rejects allocation outside a generated workspace child (%s)', async (root) => {
  await expect(allocate(root)).rejects.toMatchObject({ code: 'invalid-configuration' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('refuses cancelled allocation without dispatch', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(allocate(allocationRoot, controller.signal)).rejects.toMatchObject({
    code: 'cancelled',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('retains a temporary lock failure without retry or ownership', async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 423 }));
  await expect(allocate()).rejects.toMatchObject({ code: 'temporary', status: 423 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

const markerText = JSON.stringify({
  format: 'sniptale-sync-workspace',
  version: 1,
  protocol: 'immutable-records-v1',
  protection: 'plaintext',
  spaceId: '20000000-0000-4000-8000-000000000002',
  bootstrapId: '10000000-0000-4000-8000-000000000001',
});
async function workspaceWriter() {
  return createWebdavWorkspaceWriter(
    {
      rootUrl: allocationRoot,
      authentication: auth,
      request: (requestSignal, issue) => issue(requestSignal),
    },
    signal()
  );
}

it('publishes only the fixed workspace marker through conditional library PUT', async () => {
  const writer = await workspaceWriter();
  fetchMock.mockClear();
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 201 }));
  await writer.publishMarker(markerText, signal());
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe(`${allocationRoot}.sniptale/workspace.json`);
  expect(init?.method).toBe('PUT');
  expect(new Headers(init?.headers).get('if-none-match')).toBe('*');
  expect(init?.body).toBeInstanceOf(Blob);
  expect(await new Response(init?.body).text()).toBe(markerText);
  expect(init?.credentials).toBe('omit');
  expect(init?.redirect).toBe('error');
});

it('refuses conditional marker collision without unconditional fallback or cleanup', async () => {
  const writer = await workspaceWriter();
  fetchMock.mockClear();
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 412 }));
  await expect(writer.publishMarker(markerText, signal())).rejects.toMatchObject({
    code: 'collision',
    status: 412,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([200, 204])(
  'does not accept marker update status %s as create acknowledgement',
  async (status) => {
    const writer = await workspaceWriter();
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await expect(writer.publishMarker(markerText, signal())).rejects.toMatchObject({
      code: 'invalid-response',
    });
  }
);

it('creates only the planned metadata directory and never treats MKCOL 405 as success', async () => {
  const writer = await workspaceWriter();
  fetchMock.mockClear();
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 201 }));
  await writer.createMetadataDirectory(signal());
  expect(fetchMock.mock.calls[0]?.[0]).toBe(`${allocationRoot}.sniptale/`);
  expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('MKCOL');
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 405 }));
  await expect(writer.createMetadataDirectory(signal())).rejects.toMatchObject({
    code: 'collision',
    status: 405,
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each(['{}', markerText.replace('10000000-', '30000000-'), `${markerText}\n`])(
  'refuses invalid or mismatched marker before dispatch %#',
  async (text) => {
    const writer = await workspaceWriter();
    fetchMock.mockClear();
    await expect(writer.publishMarker(text, signal())).rejects.toMatchObject({
      code: 'invalid-configuration',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  }
);

it('preserves secrets-locked through real WebDAV handling without dispatching HTTP', async () => {
  const attempt = createWebdavRemoteStore(
    {
      rootUrl: 'https://dav.example/root/',
      authentication: async () => {
        throw new SyncRemoteError('secrets-locked');
      },
      request: (requestSignal, issue) => issue(requestSignal),
    },
    signal()
  ).then((remote) => remote.read('object.bin', signal()));
  await expect(attempt).rejects.toMatchObject({ code: 'secrets-locked' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('requires a single matching collection entry in every successful listing', async () => {
  const remote = await store();
  const self = entry('/root/records/');
  const child = entry('/root/records/valid.json', false, '42');
  for (const response of [
    xml(''),
    xml(child),
    xml(self + child + self),
    xml(entry('/root/records', false, '0') + child),
    new Response(xml(self).body, { status: 200, headers: { 'content-type': 'application/xml' } }),
  ]) {
    fetchMock.mockResolvedValueOnce(response);
    await expect(remote.list('records/', { signal: signal() })).rejects.toMatchObject({
      code: 'invalid-response',
    });
  }
  fetchMock.mockResolvedValueOnce(xml(child + self));
  await expect(remote.list('records/', { signal: signal() })).resolves.toEqual({
    objects: [{ key: 'records/valid.json', size: 42 }],
    prefixes: [],
    nextCursor: null,
  });
});

it('refuses a child 404 inside a successful multistatus without reporting a missing collection', async () => {
  const remote = await store();
  fetchMock.mockResolvedValueOnce(
    xml(
      entry('/root/records/') +
        entry('/root/records/valid.json', false, '42') +
        '<d:response><d:href>/root/records/lost.json</d:href>' +
        '<d:status>HTTP/1.1 404 Not Found</d:status></d:response>'
    )
  );
  await expect(remote.list('records/', { signal: signal() })).rejects.toMatchObject({
    code: 'invalid-response',
  });
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(remote.list('records/', { signal: signal() })).rejects.toMatchObject({
    code: 'missing',
  });
});

const history = `.sniptale/${'a'.repeat(64)}/records/`;
const remoteHistory = `/root/${history}`;
it('checks the separate folder history with the streaming reader and rejects partial responses', async () => {
  const remote = await store();
  const prefix = history.replace('/records/', '/folders-v1/');
  const directory = '/root/' + prefix;
  const key = 'b'.repeat(64) + '.json';
  const self = entry(directory);
  const child = entry(directory + key, false, '42');
  const complete = xml(self + child);
  const text = vi.spyOn(complete, 'text').mockRejectedValue(new Error('Body was buffered'));
  fetchMock.mockResolvedValueOnce(complete);
  await expect(remote.list(prefix, { signal: signal() })).resolves.toEqual({
    objects: [{ key: prefix + key, size: 42 }],
    prefixes: [],
    nextCursor: null,
  });
  expect(text).not.toHaveBeenCalled();
  for (const body of [
    child,
    self + child + child,
    self + entry(remoteHistory + key, false, '42'),
  ]) {
    fetchMock.mockResolvedValueOnce(xml(body));
    await expect(remote.list(prefix, { signal: signal() })).rejects.toMatchObject({
      code: 'invalid-response',
    });
  }
});

it('streams a history listing larger than 8 MiB through one admitted PROPFIND', async () => {
  const remote = await store();
  fetchMock.mockClear();
  const padding = ' '.repeat(1024);
  const children = Array.from(
    { length: 6800 },
    (_, index) => entry(`${remoteHistory}${index}.json`, false, String(index)) + padding
  ).join('');
  const response = xml(entry(remoteHistory) + children);
  expect(children.length).toBeGreaterThan(8 * 1024 * 1024);
  const text = vi.spyOn(response, 'text').mockRejectedValue(new Error('Body was buffered'));
  fetchMock.mockResolvedValueOnce(response);
  const requestSignal = signal();
  const page = await remote.list(history, { signal: requestSignal });
  expect(page.objects).toHaveLength(6800);
  expect(page.objects[0]).toEqual({ key: `${history}0.json`, size: 0 });
  expect(page.objects.at(-1)).toEqual({ key: `${history}6799.json`, size: 6799 });
  expect(page.nextCursor).toBeNull();
  expect(text).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();
  const [input, init] = fetchMock.mock.calls[0]!;
  expect(urlOf(input)).toBe(`https://dav.example${remoteHistory.slice(0, -1)}`);
  expect(init?.method).toBe('PROPFIND');
  expect(init?.credentials).toBe('omit');
  expect(init?.redirect).toBe('error');
  expect(init?.signal).toBe(requestSignal);
  expect(new Headers(init?.headers).get('depth')).toBe('1');
  expect(new Headers(init?.headers).has('authorization')).toBe(true);
});

it.each([
  'records/',
  `.sniptale/${'a'.repeat(63)}/records/`,
  `.sniptale/${'g'.repeat(64)}/records/`,
  `${history}extra/`,
])('keeps the original full 8 MiB budget for %s', async (prefix) => {
  const remote = await store();
  const response = xml(entry(`/root/${prefix}`));
  response.headers.set('content-length', String(8 * 1024 * 1024 + 1));
  fetchMock.mockResolvedValueOnce(response);
  await expect(remote.list(prefix, { signal: signal() })).rejects.toMatchObject({
    code: 'metadata-limit',
  });
});

it('never returns a partial history after a failed child, missing self or wrong href', async () => {
  const remote = await store();
  const self = entry(remoteHistory);
  const valid = entry(`${remoteHistory}ok.json`, false, '2');
  for (const body of [
    valid,
    self + valid + self,
    self + valid + entry('/root/elsewhere', false, '1'),
    self + valid + entry(`${remoteHistory}a%252fb`, false, '1'),
    self + valid + entry(`${remoteHistory}missing.json`, false).replace('200 OK', '404 Not Found'),
    self +
      valid +
      '<d:response><d:href>/lost</d:href><d:status>HTTP/1.1 404</d:status></d:response>',
  ]) {
    fetchMock.mockResolvedValueOnce(xml(body));
    await expect(remote.list(history, { signal: signal() })).rejects.toMatchObject({
      code: 'invalid-response',
    });
  }
  fetchMock.mockResolvedValueOnce(xml(self));
  await expect(remote.list(history, { signal: signal() })).resolves.toEqual({
    objects: [],
    prefixes: [],
    nextCursor: null,
  });
});

it('keeps the original request owner and checks denied children on history reads', async () => {
  const issueRequest = (
    requestSignal: AbortSignal,
    issue: (signal: AbortSignal) => Promise<Response>
  ) => issue(requestSignal);
  const request = vi.fn(issueRequest);
  const options = { rootUrl: 'https://dav.example/root/', authentication: auth, request };
  const remote = await createWebdavRemoteStore(options, signal());
  options.request = vi.fn(issueRequest);
  fetchMock.mockResolvedValueOnce(
    xml(
      entry(remoteHistory) +
        '<d:response><d:href>/denied</d:href><d:status>HTTP/1.1 403</d:status></d:response>'
    )
  );
  await expect(remote.list(history, { signal: signal() })).rejects.toMatchObject({
    code: 'access-denied',
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(options.request).not.toHaveBeenCalled();
});

it('aborts and drains the open history body without publishing a partial page', async () => {
  const remote = await store();
  const abort = new AbortController();
  const cancel = vi.fn();
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(`<d:multistatus xmlns:d="DAV:">${entry(remoteHistory)}`)
      );
    },
    pull() {
      started();
    },
    cancel,
  });
  fetchMock.mockResolvedValueOnce(
    new Response(stream, { status: 207, headers: { 'content-type': 'application/xml' } })
  );
  const listing = remote.list(history, { signal: abort.signal });
  const rejected = expect(listing).rejects.toMatchObject({ code: 'cancelled' });
  await waiting;
  abort.abort();
  await rejected;
  expect(cancel).toHaveBeenCalledOnce();
});
