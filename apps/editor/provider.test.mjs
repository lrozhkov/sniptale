import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { forwardProvider, providerRelay } from './provider.mjs';

test('limits provider fetch to the approved API and credential headers', async (t) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers);
    if (req.url.endsWith('/redirect')) res.writeHead(302, { location: '/other' });
    res.end('hello');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
  const send = (url, limit = 5, base = baseUrl) =>
    forwardProvider(
      { baseUrl: base, url, limit },
      {
        method: () => 'POST',
        postDataBuffer: () => Buffer.from('test'),
        headers: () => ({ authorization: 'sample', cookie: 'omit', origin: 'omit' }),
      }
    );
  assert.equal((await send(baseUrl + '/speech')).body.toString(), 'hello');
  assert.equal(seen[0].authorization, 'sample');
  assert.equal(seen[0].cookie, undefined);
  assert.equal(seen[0].origin, undefined);
  for (const url of [baseUrl + 'x', baseUrl + '/../other', 'https://example.test/'])
    await assert.rejects(send(url), /invalid-provider/);
  await assert.rejects(send('http://example.test/', 5, 'http://example.test'), /invalid-provider/);
  await assert.rejects(send(baseUrl + '/redirect'));
  await assert.rejects(send(baseUrl, 4), /too-large/);
  assert.equal(seen.length, 3);
});

test('rejects ungranted, non-fetch and child frame requests', async () => {
  const frame = {};
  const relay = providerRelay({ once() {}, mainFrame: () => frame, evaluate: () => undefined });
  for (const [source, type] of [
    [{}, 'fetch'],
    [frame, 'document'],
    [frame, 'fetch'],
  ]) {
    let aborted = false;
    await relay(
      {
        request: () => ({ frame: () => source, resourceType: () => type }),
        abort: async () => {
          aborted = true;
        },
      },
      '/provider/' + crypto.randomUUID()
    );
    assert.equal(aborted, true);
  }
});

test('only the managed main frame can start Gallery and its secret owner', async () => {
  const { admittedDocument } = await import('./browser.mjs');
  const main = {};
  const page = { mainFrame: () => main };
  const frame = { page: () => page, parentFrame: () => main };
  const duplicate = { page: () => ({}) };
  const allow = (owner, path = 'gallery/index.html?managed') =>
    admittedDocument(
      {
        url: () => 'http://127.0.0.1:41419/apps/extension/src/' + path,
        frame: () => owner,
      },
      page
    );
  assert.equal(allow(main), true);
  assert.equal(allow(duplicate), false);
  assert.equal(allow(frame), false);
  assert.equal(allow(duplicate, 'Gallery/index.html?managed'), false);
  assert.equal(allow(undefined), false);
  assert.equal(allow(main, 'settings/index.html'), false);
  assert.equal(allow(frame, 'settings/index.html'), true);
  assert.equal(allow(frame, 'effect-runtime-sandbox/index.html'), true);
});
