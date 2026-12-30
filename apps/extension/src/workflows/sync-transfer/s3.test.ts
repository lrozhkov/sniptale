// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createS3RemoteStore } from './s3';

const signal = new AbortController().signal;
function setup(...responses: Response[]) {
  const request = vi.fn(async () => responses.shift()!);
  const remote = createS3RemoteStore({
    s3: { endpoint: 'https://store.example', region: 'auto', bucket: 'sample', addressing: 'path' },
    rootUrl: 'https://store.example/sample/library/',
    authentication: async () => ({
      kind: 's3',
      accessKeyId: 'sample',
      secretAccessKey: 'test-only',
    }),
    request,
  });
  return { remote, request };
}
afterEach(() => vi.unstubAllGlobals());

const page =
  '<ListBucketResult><Name>sample</Name><Prefix>library/meta/</Prefix><Delimiter>/</Delimiter>' +
  '<MaxKeys>1000</MaxKeys><KeyCount>2</KeyCount><IsTruncated>true</IsTruncated>' +
  '<NextContinuationToken>next +/</NextContinuationToken>' +
  '<Contents><Key>library/meta/Фото + 10%.txt</Key><Size>5</Size></Contents>' +
  '<CommonPrefixes><Prefix>library/meta/child/</Prefix></CommonPrefixes></ListBucketResult>';

it('lists immediate objects and child prefixes and stops on a complete terminal page', async () => {
  const terminal = page
    .replace('<NextContinuationToken>next +/</NextContinuationToken>', '')
    .replace('true', 'false')
    .replace('Фото', 'next')
    .replace('child/', 'last/');
  const { remote } = setup(new Response(page), new Response(terminal));
  const result = await remote.list('meta/', { signal });
  expect(result).toEqual({
    objects: [{ key: 'meta/Фото + 10%.txt', size: 5 }],
    prefixes: ['meta/child/'],
    nextCursor: 'next +/',
  });
  expect(await remote.list('meta/', { signal, cursor: result.nextCursor! })).toEqual({
    objects: [{ key: 'meta/next + 10%.txt', size: 5 }],
    prefixes: ['meta/last/'],
    nextCursor: null,
  });
});
it.each([
  ['<Name>sample', '<Name>other'],
  ['<Prefix>library/meta/', '<Prefix>other/'],
  ['<Key>library/meta/', '<Key>library/metal/'],
  ['child/', 'child/descendant/'],
  ['<Key>library/meta/', '<Key>library/meta/../'],
  ['<Size>5', '<Size>-1'],
  ['<KeyCount>2</KeyCount>', ''],
  ['<KeyCount>2', '<KeyCount>1'],
  ['<IsTruncated>true</IsTruncated>', ''],
  ['true', 'false'],
  ['next +/', ''],
  ['<Size>5', '<Size>5</Size><Size>5'],
  ['<Delimiter>/', '<Delimiter>.'],
  ['<Size>5', '<Metadata><Contents/></Metadata><Size>5'],
])('rejects incomplete or out-of-scope S3 listings %#', async (from, to) => {
  const { remote } = setup(new Response(page.replace(from, to)));
  await expect(remote.list('meta/', { signal })).rejects.toMatchObject({
    code: 'invalid-response',
  });
});
it('does not convert repeated cursors, denied access or missing buckets into empty results', async () => {
  const { remote } = setup(
    new Response(page),
    new Response(null, { status: 403 }),
    new Response(null, { status: 404 }),
    new Response('<Error><Code>NoSuchUpload</Code></Error>')
  );
  await expect(remote.list('meta/', { signal, cursor: 'next +/' })).rejects.toMatchObject({
    code: 'invalid-response',
  });
  await expect(remote.list('', { signal })).rejects.toMatchObject({ code: 'access-denied' });
  await expect(remote.list('', { signal })).rejects.toMatchObject({
    code: 'invalid-configuration',
  });
  await expect(remote.list('', { signal })).rejects.toMatchObject({ code: 'invalid-response' });
});
it('keeps GET streaming and does not infer a size from ETag or grant file writes during discovery', async () => {
  const body = new Response('abc');
  const { remote, request } = setup(
    new Response(null, { headers: { etag: 'value' } }),
    new Response(null, { headers: { 'content-length': '3' } }),
    body
  );
  await expect(remote.stat('key', signal)).rejects.toMatchObject({ code: 'invalid-response' });
  expect(await remote.stat('key', signal)).toEqual({ size: 3 });
  const stream = await remote.read('key', signal);
  expect(stream).toBe(body.body);
  expect(await new Response(stream).text()).toBe('abc');
  await expect(remote.write('Files/key', new Blob(['x']), signal)).rejects.toMatchObject({
    code: 'invalid-key',
  });
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([
  'xmlns="urn:other" xmlns="http://s3.amazonaws.com/doc/2006-03-01/"',
  'xmlns="http://s3.amazonaws.com/doc/2006-03-01&#X2F;"',
  'xmlns:p="urn:attr" p:1="x"',
  'x="<Contents/>"',
  'xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/" s:1="x"',
])('refuses malformed empty list evidence before marker publication %#', async (attributes) => {
  const { remote, request } = setup(
    new Response(
      '<ListBucketResult ' +
        attributes +
        '>' +
        '<Name>sample</Name><Prefix>library/</Prefix><Delimiter>/</Delimiter>' +
        '<MaxKeys>1000</MaxKeys><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>'
    )
  );
  await expect(remote.list('', { signal })).rejects.toMatchObject({ code: 'invalid-response' });
  expect(request).toHaveBeenCalledOnce();
});

it('refuses whitespace before a field name in an otherwise empty list', async () => {
  const { remote, request } = setup(
    new Response(
      '<ListBucketResult><Name>sample</Name><Prefix>library/</Prefix><Delimiter>/</Delimiter>' +
        '<MaxKeys>1000</MaxKeys>< KeyCount>0</ KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>'
    )
  );
  await expect(remote.list('', { signal })).rejects.toMatchObject({ code: 'invalid-response' });
  expect(request).toHaveBeenCalledOnce();
});
