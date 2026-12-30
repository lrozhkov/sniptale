// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { decimal, field, readS3Xml, s3Failure, s3Result } from './s3-xml';

const signal = new AbortController().signal;
it('decodes split UTF-8 bytes and XML entities in one S3 namespace', async () => {
  const bytes = new TextEncoder().encode(
    '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Prefix>С &amp; +%</Prefix></ListBucketResult>'
  );
  const response = new Response(
    new ReadableStream({
      start(out) {
        for (const byte of bytes) out.enqueue(Uint8Array.of(byte));
        out.close();
      },
    })
  );
  expect(field(await s3Result(response, 'ListBucketResult', signal), 'Prefix')).toBe('С & +%');
});
it('accepts 32 S3 namespace declarations and cancels an unfinished tag at 33', async () => {
  const uri = 'http://s3.amazonaws.com/doc/2006-03-01/';
  const aliases = Array.from({ length: 31 }, (_, i) => ` xmlns:p${i}="${uri}"`);
  const start = `<Result xmlns="${uri}"${aliases.join('')}`;
  const extra = ` xmlns:extra="${uri}"`;
  await expect(readS3Xml(new Response(start + '/>'), signal)).resolves.toMatchObject({
    name: 'Result',
  });
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(start));
        controller.enqueue(encoder.encode(extra));
      },
      cancel,
    })
  );
  await expect(readS3Xml(response, signal)).rejects.toMatchObject({ code: 'metadata-limit' });
  expect(cancel).toHaveBeenCalledOnce();
});
it.each([
  '<a/><a/>',
  '<a xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/" xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/"/>',
  '<?xml VERSION="1.0"?><a/>',
  '<?xml version="1.0" standalone="yes" encoding="UTF-8"?><a/>',
  '<?xml version="1.0" encoding="UTF-16"?><a/>',
  '<?xml version="1.0"?><?xml version="1.0"?><a/>',
  '<a>mixed<b/></a>',
  '<a><b></a>',
  '<a xmlns="urn:other"/>',
  '<a xmlns:p="urn:attr" xmlns:q="urn:attr" p:x="1" q:x="2"/>',
  '<a x="1" x="2"/>',
  '<a xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/" s:x:y="1"/>',
  '<s:a:b xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/"/>',
  '<s:1bad xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/"/>',
  '<a xmlns:9x="http://s3.amazonaws.com/doc/2006-03-01/"/>',
  '<a xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/"><s:.b/></a>',
  '<a xmlns:other="<malformed>"/>',
  '<a><b xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/></a>',
  '<!DOCTYPE a [<!ENTITY file "expanded">]><a>&file;</a>',
  '<a>&unknown;</a>',
  '<a><?other data?></a>',
  '<a>\u0001</a>',
  '<a>truncated',
])('rejects invalid or ambiguous S3 XML %#', async (xml) => {
  await expect(readS3Xml(new Response(xml), signal)).rejects.toMatchObject({
    code: 'invalid-response',
  });
});
it('refuses repeated fields, nested values, unsafe sizes and incomplete streams', async () => {
  const xml = await readS3Xml(new Response('<a><x>1</x><x>2</x><y><n/></y></a>'), signal);
  expect(() => field(xml, 'x')).toThrow('invalid-response');
  expect(() => field(xml, 'y')).toThrow('invalid-response');
  for (const size of ['1e4', '-1', '9007199254740992', ' 1', ''])
    expect(() => decimal(size)).toThrow('invalid-response');
  await expect(
    readS3Xml(new Response('<a/>', { headers: { 'content-length': '8' } }), signal)
  ).rejects.toMatchObject({ code: 'invalid-response' });
});
it('bounds length, nesting and text and cancels an oversized provider stream', async () => {
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }), {
    headers: { 'content-length': '4194305' },
  });
  await expect(readS3Xml(response, signal)).rejects.toMatchObject({ code: 'metadata-limit' });
  expect(cancel).toHaveBeenCalledOnce();
  for (const xml of ['<a>'.repeat(14), '<a>' + 'x'.repeat(16385) + '</a>']) {
    await expect(readS3Xml(new Response(xml), signal)).rejects.toMatchObject({
      code: 'metadata-limit',
    });
  }
});
it('distinguishes an embedded S3 error from success even under HTTP 200', async () => {
  const response = new Response(
    '  <Error><Code>InternalError</Code><Message>private</Message></Error>'
  );
  await expect(s3Result(response, 'CompleteMultipartUploadResult', signal)).rejects.toMatchObject({
    code: 'temporary',
    message: 'temporary',
    status: 200,
  });
});

it('reads S3 elements with an explicit namespace prefix', async () => {
  const xml =
    '<s:Result xmlns:s="http://s3.amazonaws.com/doc/2006-03-01/"><s:Name>library</s:Name></s:Result>';
  expect(field(await readS3Xml(new Response(xml), signal), 'Name')).toBe('library');
});

it.each([
  ['<', ' KeyCount>0</KeyCount>'],
  ['<KeyCount>0</', ' KeyCount>'],
  ['<Result xmlns="&#', 'X68;ttp://s3.amazonaws.com/doc/2006-03-01/"/>'],
  ['<Result>prefix&#x', '0;</Result>'],
  ['<Result>]]', '></Result>'],
])('rejects malformed XML split across transport chunks %#', async (first, second) => {
  const response = new Response(
    new ReadableStream({
      start(out) {
        out.enqueue(new TextEncoder().encode(first));
        out.enqueue(new TextEncoder().encode(second));
        out.close();
      },
    })
  );
  await expect(readS3Xml(response, signal)).rejects.toMatchObject({ code: 'invalid-response' });
});

it('preserves legal character references in S3 names and text', async () => {
  const raw =
    '<Result xmlns="&#x68;ttp://s3.amazonaws.com/doc/2006-03-01/"><Name>&#x41;&#66;</Name></Result>';
  expect(field(await readS3Xml(new Response(raw), signal), 'Name')).toBe('AB');
});

it('bounds markup before a document is allocated', async () => {
  const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    const raw = '<Result>' + '<!-- -->'.repeat(64000) + '</Result>';
    await expect(readS3Xml(new Response(raw), signal)).rejects.toMatchObject({
      code: 'metadata-limit',
    });
    expect(parse).not.toHaveBeenCalled();
  } finally {
    parse.mockRestore();
  }
});

it('classifies only known S3 codes and preserves HTTP precedence', () => {
  expect(s3Failure(403, 'InvalidAccessKeyId').code).toBe('authentication');
  expect(s3Failure(403, 'NoSuchBucket').code).toBe('access-denied');
  expect(s3Failure(400, 'NoSuchBucket').code).toBe('invalid-configuration');
  for (const code of ['constructor', '__proto__', 'toString', 'invalidaccesskeyid'])
    expect(s3Failure(400, code).code).toBe('invalid-response');
});
