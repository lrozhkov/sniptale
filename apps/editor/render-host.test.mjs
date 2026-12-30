import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startRenderHost } from './render-host.mjs';
import { openRenderStorage } from './render-storage.mjs';

async function temporaryHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'render-owner-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

async function request(port, host, target = '/', headers = []) {
  const socket = createConnection(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(
    ['GET ' + target + ' HTTP/1.1', 'Host: ' + host, ...headers, 'Connection: close', '', ''].join(
      '\r\n'
    )
  );
  let data = '';
  for await (const chunk of socket) data += chunk;
  return data;
}

test('dispatches only origin-form requests for one exact loopback host', async (t) => {
  const home = await temporaryHome(t);
  const calls = [];
  const host = await startRenderHost({
    home,
    createRenderService({ storage, engine }) {
      assert.deepEqual(Object.keys(engine), ['openSnapshot', 'ready', 'probeSystemMp4']);
      assert.equal(typeof engine.probeSystemMp4, 'function');
      assert.equal(typeof engine.ready, 'function');
      assert.deepEqual(storage, { root: join(home, '.sniptale-render', 'external', 'jobs') });
      return {
        handleJobRequest(req, res) {
          calls.push(req.url);
          if (req.url === '/fail') throw new Error('private-error');
          res.end('received');
        },
        close() {},
      };
    },
  });
  const { port } = host;
  const exact = '127.0.0.1:' + port;
  try {
    assert.match(await request(port, exact), /^HTTP\/1\.1 200/);
    for (const token of ['', 'ab'.repeat(32)]) {
      const viaProxy = await request(port, exact, '/', ['X-Sniptale-Render-Proxy: ' + token]);
      assert.match(viaProxy, /^HTTP\/1\.1 403/);
    }
    assert.match(await request(port, 'localhost:' + port), /^HTTP\/1\.1 403/);
    assert.match(await request(port, '127.0.0.1'), /^HTTP\/1\.1 403/);
    assert.match(await request(port, exact, '/', ['Host: ' + exact]), /^HTTP\/1\.1 40[03]/);
    assert.match(await request(port, exact, 'http://' + exact + '/'), /^HTTP\/1\.1 403/);
    assert.match(await request(port, exact, '//other'), /^HTTP\/1\.1 403/);
    const failure = await request(port, exact, '/fail');
    assert.match(failure, /^HTTP\/1\.1 500/);
    assert.doesNotMatch(failure, /private-error/);
    assert.deepEqual(calls, ['/', '/fail']);
  } finally {
    await host.close();
  }
});

test('refuses startup without a service and never interprets a port as a socket path', async (t) => {
  const home = await temporaryHome(t);
  const createRenderService = () => assert.fail('unexpected service');
  await assert.rejects(startRenderHost({ home }), /render-service-unavailable/);
  for (const port of ['api.sock', 1, -1, 2000.5, 65536])
    await assert.rejects(startRenderHost({ home, port, createRenderService }), /invalid-port/);
  assert.deepEqual(await readdir(home), []);
});

test('rejects a linked owner lock without modifying the target', async (t) => {
  const home = await temporaryHome(t);
  openRenderStorage({ home }).close();
  const lock = join(home, '.sniptale-render', 'external', 'owner.lock');
  const other = join(home, 'other');
  await writeFile(other, '', { mode: 0o600 });
  await rm(lock);
  await symlink(other, lock);
  assert.throws(() => openRenderStorage({ home }), /unsafe-render-storage/);
});

test('drains a partial service before reporting an invalid handler', async (t) => {
  const home = await temporaryHome(t);
  let closed = false;
  await assert.rejects(
    startRenderHost({
      home,
      createRenderService: () => ({
        close() {
          closed = true;
        },
      }),
    }),
    /render-startup-failed/
  );
  assert.equal(closed, true);
  openRenderStorage({ home }).close();
});

test('rejects incomplete proxy configuration before reserving storage', async (t) => {
  const home = await temporaryHome(t);
  const createRenderService = () => assert.fail('unexpected service');
  const httpsOrigin = 'https://render.example:8443';
  const token = 'ab'.repeat(32);
  for (const proxy of [
    null,
    { httpsOrigin },
    { token },
    { httpsOrigin: 'http://render.example', token },
    { httpsOrigin: httpsOrigin + '/file', token },
    { httpsOrigin, token: token.toUpperCase() },
    { httpsOrigin, token: token.slice(1) },
    { httpsOrigin, token: token + '0' },
  ])
    await assert.rejects(startRenderHost({ home, proxy, createRenderService }), {
      message: 'invalid-proxy',
    });
  assert.deepEqual(await readdir(home), []);
});

test('requires a single exact HTTPS host and proxy credential before dispatch', async (t) => {
  const home = await temporaryHome(t);
  const exact = 'render.example:8443';
  const httpsOrigin = 'https://' + exact;
  const token = 'ab'.repeat(32);
  const name = 'X-Sniptale-Render-Proxy: ';
  const valid = name + token;
  let calls = 0;
  const host = await startRenderHost({
    home,
    proxy: { httpsOrigin, token },
    createRenderService(options) {
      assert.deepEqual(Object.keys(options).sort(), ['engine', 'httpsOrigin', 'storage']);
      assert.equal(options.httpsOrigin, httpsOrigin);
      return {
        handleJobRequest(req, res) {
          calls++;
          assert.equal(req.socket.localAddress, '127.0.0.1');
          assert.equal(req.headers['x-sniptale-render-proxy'], undefined);
          assert.equal(req.headersDistinct['x-sniptale-render-proxy'], undefined);
          assert.equal(req.rawHeaders.includes(token), false);
          res.end('received');
        },
        close() {},
      };
    },
  });
  const { port } = host;
  try {
    for (const [authority, headers] of [
      [exact, []],
      [exact, ['Forwarded: proto=https;host=' + exact, 'X-Forwarded-Proto: https']],
      [exact, [name + token.slice(1)]],
      [exact, [name + token.toUpperCase()]],
      [exact, [name + 'cd'.repeat(32)]],
      [exact, [valid, valid.toLowerCase()]],
      [exact, [valid, 'Host: ' + exact]],
      ['127.0.0.1:' + port, [valid, 'X-Forwarded-Host: ' + exact]],
      ['render.example', [valid]],
      ['RENDER.example:8443', [valid]],
    ]) {
      const response = await request(port, authority, '/', headers);
      assert.match(response, /^HTTP\/1\.1 40[03]/);
      assert.equal(response.includes(token), false);
    }
    // Node can reject excess fields before the listener sees the duplicate.
    const excess = await request(port, exact, '/', [valid, ...Array(2000).fill('X: 1'), valid]);
    assert.match(excess, /^HTTP\/1\.1 (?:403|431) /);
    assert.equal(excess.includes(token), false);
    assert.equal(calls, 0);
    const response = await request(port, exact, '/', [valid]);
    assert.match(response, /^HTTP\/1\.1 200/);
    assert.equal(response.includes(token), false);
    assert.equal(calls, 1);
  } finally {
    await host.close();
  }
});
