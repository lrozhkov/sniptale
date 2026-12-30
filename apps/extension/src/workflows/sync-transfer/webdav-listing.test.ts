// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { MAX_CATALOG_METADATA_BYTES } from '../../composition/persistence/sync-catalog/limits';
import { SyncRemoteError } from './remote-store';
import { readWebdavListing } from './webdav-listing';

vi.mock('../../composition/persistence/sync-catalog/limits', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/sync-catalog/limits')>()),
  MAX_CATALOG_HISTORY_ENTRIES: 2,
}));

const encode = (text: string) => new TextEncoder().encode(text);
const open = '<multistatus xmlns="DAV:">';
const close = '</multistatus>';
const directory =
  '<response><href>/каталог/</href><propstat><prop><resourcetype><collection/>' +
  '</resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat>' +
  '<propstat><prop><getcontentlength/></prop><status>HTTP/1.1 404</status></propstat></response>';
const file =
  '<response><href>/каталог/a&amp;b</href><propstat><prop><resourcetype/>' +
  '<getcontentlength>42</getcontentlength></prop><status>HTTP/1.1 200 OK</status>' +
  '</propstat></response>';
const signal = new AbortController().signal;
function response(chunks: Uint8Array[]) {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    { status: 207, headers: { 'content-type': 'application/xml; charset=utf-8' } }
  );
}
function read(source: Response, accept = vi.fn()) {
  return readWebdavListing(source, signal, {
    accept,
    deny(status) {
      throw new SyncRemoteError('invalid-response', status);
    },
  });
}

it('preserves namespaces, entities and UTF-8 across arbitrary byte boundaries', async () => {
  const accept = vi.fn();
  const source = encode('<?xml version="1.0" encoding="UTF-8"?>' + open + directory + file + close);
  await read(response(Array.from(source, (byte) => Uint8Array.of(byte))), accept);
  expect(accept.mock.calls).toEqual([
    ['/каталог/', true, undefined],
    ['/каталог/a&b', false, '42'],
  ]);
});

it('charges UTF-8 bytes through each completed response including split characters', async () => {
  const header = encode(open);
  const entry = encode(directory);
  const split = entry.indexOf(0xd0) + 1;
  const padding = new Uint8Array(8 * 1024 * 1024 - header.length - entry.length).fill(32);
  const accept = vi.fn();
  const chunks = [header, padding, entry.subarray(0, split), entry.subarray(split)];
  await read(response([...chunks, encode(file + close)]), accept);
  expect(accept).toHaveBeenCalledTimes(2);
  await expect(
    read(response([...chunks.slice(0, 2), encode(' ' + directory + close)]))
  ).rejects.toMatchObject({ code: 'metadata-limit' });
});

it('counts only parsed DAV responses as a boundary even inside comments and CDATA', async () => {
  const bytes = 8 * 1024 * 1024;
  for (const fake of ['<!--</response>-->', '<![CDATA[</response>]]>']) {
    const header = encode(open + '<responsedescription>');
    const padding = new Uint8Array(bytes - header.length - encode(fake).length).fill(32);
    await expect(
      read(response([header, padding, encode(fake + '</responsedescription>' + directory + close)]))
    ).rejects.toMatchObject({ code: 'metadata-limit' });
  }
});

it('bounds child entries separately from the collection row and declared bytes', async () => {
  await read(response([encode(open + directory + file + file + close)]));
  await expect(
    read(response([encode(open + directory + file + file + file + close)]))
  ).rejects.toMatchObject({ code: 'metadata-limit' });
  const cancel = vi.fn();
  const source = new Response(new ReadableStream({ cancel }), {
    status: 207,
    headers: {
      'content-type': 'application/xml',
      'content-length': String(MAX_CATALOG_METADATA_BYTES + 1),
    },
  });
  await expect(read(source)).rejects.toMatchObject({ code: 'metadata-limit' });
  expect(cancel).toHaveBeenCalledOnce();
});

it('counts actual stream bytes even without a content length', async () => {
  const first = encode(open + directory);
  const overflow = new Uint8Array(MAX_CATALOG_METADATA_BYTES - first.byteLength + 1);
  await expect(read(response([first, overflow]))).rejects.toMatchObject({ code: 'metadata-limit' });
});

it('verifies uncompressed lengths without comparing decoded bytes to a compressed size', async () => {
  const body = encode(open + directory + close);
  const truncated = response([body]);
  truncated.headers.set('content-length', String(body.byteLength + 1));
  await expect(read(truncated)).rejects.toMatchObject({ code: 'invalid-response' });
  const decoded = response([body]);
  decoded.headers.set('content-length', '96');
  decoded.headers.set('content-encoding', 'gzip');
  await read(decoded);
});

it.each([
  '',
  open + close,
  open + directory,
  open + directory + close + open + directory + close,
  '<multistatus xmlns="other">' + directory + close,
  open + directory + '<response xmlns="other"/>' + close,
  open + directory + file.replace('<href>', '<href>/other</href><href>') + close,
  open + directory + file.replace('<resourcetype/>', '<resourcetype xmlns="fake"/>') + close,
  open + directory + file.replace('<resourcetype/>', '<resourcetype/><resourcetype/>') + close,
  open + directory + file.replace('200 OK', '206 Partial Content') + close,
  open + directory + file.replace('HTTP/1.1 200 OK', 'OK') + close,
  open + directory + file.replace('42', '<response/>') + close,
  open + directory + '<responsedescription>\u0000</responsedescription>' + close,
  open + directory + '<responsedescription id="x" id="y"/>' + close,
  open +
    directory +
    '<responsedescription xmlns:x="urn:test" xmlns:y="urn:test" x:id="1" y:id="2"/>' +
    close,
  '<?xml encoding="UTF-8"?>' + open + directory + close,
  '<?xml version="1.0" encoding="windows-1251"?>' + open + directory + close,
  '<![CDATA[ ]]>' + open + directory + close,
  open + directory + file.replace('&amp;', '&unknown;') + close,
  open + directory + '<wrapper>' + file + '</wrapper>' + close,
  '<!DOCTYPE multistatus [<!ENTITY token "private">]>' + open + directory + close,
  '<!DOCTYPE multistatus SYSTEM "https://private.test/">' + open + directory + close,
])('rejects invalid XML or ambiguous DAV structure at case %#', async (body) => {
  await expect(read(response([encode(body)]))).rejects.toMatchObject({
    code: 'invalid-response',
    message: 'invalid-response',
  });
});

it('accepts 256 DAV namespace declarations and rejects an unfinished tag at 257', async () => {
  const aliases = Array.from({ length: 255 }, (_, i) => ` xmlns:p${i}="urn:test"`);
  const start = encode(`<multistatus xmlns="DAV:"${aliases.join('')}`);
  const extra = encode(' xmlns:extra="urn:test"');
  const end = encode('>' + directory + close);
  const accept = vi.fn();
  await read(response([start, end]), accept);
  expect(accept).toHaveBeenCalledOnce();
  await expect(read(response([start, extra]))).rejects.toMatchObject({ code: 'metadata-limit' });
  await expect(read(response([start, extra, end]))).rejects.toMatchObject({
    code: 'metadata-limit',
  });
});

it('rejects truncated UTF-8 and cancels an unread response after a parser error', async () => {
  await expect(
    read(response([encode(open + directory), Uint8Array.of(0xd0)]))
  ).rejects.toMatchObject({ code: 'invalid-response' });
  const cancel = vi.fn();
  const source = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encode(open + directory + '<unexpected/>'));
      },
      cancel,
    }),
    { status: 207, headers: { 'content-type': 'application/xml' } }
  );
  await expect(read(source)).rejects.toMatchObject({ code: 'invalid-response' });
  expect(cancel).toHaveBeenCalledOnce();
});

it('rejects inherited names in the DAV response hierarchy', async () => {
  for (const tag of ['constructor', '__proto__', 'toString']) {
    const xml = open + directory + file.replace('<response>', `<response><${tag}/>`) + close;
    await expect(read(response([encode(xml)]))).rejects.toMatchObject({ code: 'invalid-response' });
  }
  const extension = file.replace('<prop>', '<prop><constructor/>');
  const accept = vi.fn();
  await read(response([encode(open + directory + extension + close)]), accept);
  expect(accept).toHaveBeenLastCalledWith('/каталог/a&b', false, '42');
});
