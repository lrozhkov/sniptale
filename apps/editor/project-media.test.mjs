import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { projectMedia } from './project-media.mjs';

async function setup(t, beforeRead) {
  let generation = 'first';
  const reads = [];
  const size = 800000;
  const media = projectMedia(async (expected, start, end) => {
    reads.push([start, end]);
    await beforeRead?.();
    return expected === generation
      ? Uint8Array.from({ length: end - start }, (_, i) => (start + i) % 256)
      : null;
  });
  const server = createServer((req, res) => media.handle(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const host = 'http://127.0.0.1:' + server.address().port;
  const grant = (client) => media.grant(client, { generation, type: 'video/webm', size });
  const get = (path, range, headers, method = 'GET') =>
    fetch(host + path, {
      method,
      headers: { 'sec-fetch-site': 'same-origin', ...(range && { range }), ...headers },
    });
  return {
    grant,
    get,
    reads,
    media,
    reopen: () => {
      generation = 'second';
    },
  };
}

test('confines sequence video and microphone ranges to the attached tab and generation', async (t) => {
  const { get, media } = await setup(t);
  const first = {},
    other = {};
  const request = {
    generation: 'first',
    reference: 'sequence:clip',
    type: 'video/webm',
    size: 100,
  };
  media.library(first, 'first', 'tab-1', true);
  media.library(other, 'first', 'tab-2', true);
  const one = media.attach(first, request);
  const two = media.attach(other, request);
  assert.notEqual(one.url, two.url);
  const response = await get(one.url, 'bytes=1-3');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-type'), 'video/webm');
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  const mic = media.attach(first, { ...request, reference: 'sequence:mic', type: 'audio/webm' });
  assert.equal(
    (await get(mic.url, undefined, {}, 'HEAD')).headers.get('content-type'),
    'audio/webm'
  );
  const extra = media.attach(first, { ...request, reference: 'project-asset:a' });
  assert.equal(
    (await get(extra.url, undefined, {}, 'HEAD')).headers.get('content-type'),
    'application/octet-stream'
  );
  media.disconnect(first);
  assert.equal((await get(one.url)).status, 403);
  assert.equal((await get(two.url, 'bytes=2-3')).status, 206);
  media.library(first, 'first', 'tab-1', true);
  assert.equal(media.attach(first, request).url, one.url);
  media.library(first, 'second', 'tab-1', true);
  assert.equal(media.attach(first, request), null);
  assert.equal((await get(one.url)).status, 403);
});

test('serves bounded original bytes and rejects foreign and invalid requests before reading', async (t) => {
  const { get, grant, reads } = await setup(t);
  const { url } = grant({});
  assert.equal((await get(url, null, {}, 'HEAD')).headers.get('content-length'), '800000');
  assert.equal((await get(url, null, { origin: 'null' })).status, 403);
  assert.equal((await get(url, null, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await get(url, null, {}, 'POST')).status, 403);
  assert.equal((await get(url + '/extra')).status, 403);
  for (const range of ['bytes=800000-', 'bytes=10-5', 'bytes=-0', 'bytes=0-5,6-7']) {
    const result = await get(url, range);
    assert.equal(result.status, 416);
    assert.equal(result.headers.get('content-range'), 'bytes */800000');
  }
  assert.deepEqual(reads, []);
  for (const range of ['bytes=0-0', 'bytes=-1', 'bytes=799999-900000', 'bytes=799999-']) {
    const result = await get(url, range);
    const position = range === 'bytes=0-0' ? 0 : 799999;
    assert.equal(result.status, 206);
    assert.equal(
      result.headers.get('content-range'),
      'bytes ' + position + '-' + position + '/800000'
    );
    assert.deepEqual(await result.bytes(), Uint8Array.of(position % 256));
  }
  const whole = await get(url);
  assert.equal(whole.status, 200);
  assert.equal((await whole.bytes()).length, 800000);
  assert.ok(reads.every(([start, end]) => end - start <= 256 * 1024));
});

test('disconnect revokes only its own reads and reopening fences the same project', async (t) => {
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const { media, get, grant, reopen } = await setup(t, () => {
    started.resolve();
    return gate.promise;
  });
  const a = {};
  const b = {};
  const first = grant(a);
  const second = grant(b);
  const pending = get(first.url, 'bytes=0-3');
  await started.promise;
  media.disconnect(a);
  gate.resolve();
  assert.equal((await pending).status, 403);
  assert.equal((await get(first.url)).status, 403);
  assert.equal((await get(second.url, 'bytes=0-3')).status, 206);
  reopen();
  assert.equal((await get(second.url, 'bytes=0-3')).status, 403);
  assert.equal((await get(grant(b).url, 'bytes=0-3')).status, 206);
});

test('resuming a tab reuses the URL only in the same opening', () => {
  const media = projectMedia(() => null);
  const a = {},
    b = {};
  const source = { generation: 'first', type: 'video/webm', size: 10 };
  const first = media.grant(a, source, 'tab');
  media.disconnect(a);
  assert.equal(media.grant(b, source, 'tab').url, first.url);
  assert.notEqual(media.grant(a, source, 'other').url, first.url);
  assert.notEqual(media.grant(b, { ...source, generation: 'second' }, 'tab').url, first.url);
});

test('attachment grants coexist with the original and expire with its opening', async (t) => {
  const { media, get, grant } = await setup(t);
  const a = {};
  const original = grant(a);
  const file = { generation: 'first', size: 10, type: 'image/png', reference: 'project-asset:x' };
  assert.equal(media.attach({}, file), null);
  const descriptor = media.attach(a, file);
  assert.ok(descriptor);
  assert.equal(media.attach(a, { ...file, generation: 'second' }), null);
  assert.equal((await get(descriptor.url)).headers.get('content-type'), 'application/octet-stream');
  assert.equal((await get(original.url, 'bytes=0-9')).status, 206);
  media.disconnect(a);
  assert.equal((await get(descriptor.url)).status, 403);
});

test('bounds open ranges without gaps or truncating explicit reads', async (t) => {
  const { get, grant } = await setup(t);
  const { url } = grant({});
  const first = await get(url, 'bytes=0-');
  assert.equal(first.headers.get('content-range'), 'bytes 0-524287/800000');
  const second = await get(url, 'bytes=524288-');
  assert.equal(second.headers.get('content-range'), 'bytes 524288-799999/800000');
  const explicit = await get(url, 'bytes=0-799999');
  assert.equal(explicit.headers.get('content-length'), '800000');
  assert.deepEqual(
    Buffer.concat([await first.bytes(), await second.bytes()]),
    Buffer.from(await explicit.arrayBuffer())
  );
});

test('scopes library previews to the live tab and generation', async (t) => {
  const { media, get } = await setup(t);
  const tab = {};
  media.library(tab, 'first', 'tab');
  const source = { generation: 'first', size: 10, type: 'video/webm', reference: 'preview' };
  assert.equal(media.attach({}, source), null);
  assert.equal(media.attach(tab, { ...source, generation: 'other' }), null);
  const { url } = media.attach(tab, source);
  const result = await get(url, 'bytes=3-5');
  assert.equal(result.headers.get('content-type'), 'video/webm');
  assert.deepEqual([...new Uint8Array(await result.arrayBuffer())], [3, 4, 5]);
  const unsafe = media.attach(tab, { ...source, type: 'text/html' });
  assert.equal(
    (await get(unsafe.url, null, {}, 'HEAD')).headers.get('content-type'),
    'application/octet-stream'
  );
  media.disconnect(tab);
  assert.equal((await get(url)).status, 403);
});
