import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRenderIdentity, openRenderLink } from '@sniptale/platform/security/render-link';
import {
  serverOffer,
  serverMp4Offer,
  renderServerLimits as paths,
} from '@sniptale/runtime-contracts/video/render-server';
import { startRenderHost } from './render-host.mjs';
import { createRenderService } from './render-service.mjs';

async function webmPreparation() {
  const { request } = JSON.parse(
    await readFile('packages/runtime-contracts/src/video/render-jobs/fixtures/prepare.json', 'utf8')
  );
  request.plan.profileId = 'webcodecs-vp9-opus';
  return request;
}

test('admits only a paired extension on the exact listener before revealing capabilities', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'render-service-'));
  let question;
  let probes = 0;
  const host = await startRenderHost({
    home,
    createRenderService: ({ storage }) =>
      createRenderService({
        storage,
        engine: {
          ready: async () => true,
          async probeSystemMp4() {
            probes++;
            return { status: 'verified', encode: async () => {} };
          },
        },
        confirmPairing(input) {
          question = input;
          return true;
        },
      }),
  });
  t.after(async () => {
    await host.close();
    await rm(home, { recursive: true, force: true });
  });
  const identity = await createRenderIdentity();
  const hello = {
    protocol: 'render-jobs-v1',
    port: host.port,
    clientPublic: identity.publicKey,
    challenge: crypto.randomUUID(),
    extensionId: 'b'.repeat(32),
  };
  function post(path, value, headers = {}) {
    return fetch('http://127.0.0.1:' + host.port + path, {
      method: 'POST',
      headers: {
        origin: 'chrome-extension://' + hello.extensionId,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(value),
      redirect: 'error',
      credentials: 'omit',
    });
  }
  for (const response of [
    await post(paths.pair, hello, { origin: 'https://example.invalid' }),
    await post(paths.pair, hello, { cookie: 'no' }),
    await post(paths.pair + '?a=1', hello),
    await post(paths.pair, { ...hello, port: 1 }),
    await post(paths.pair, { ...hello, protocol: 'render-jobs-v2' }),
    await post(paths.pair, { ...hello, secret: 'none' }),
    await post(paths.exchange, { op: 'capabilities' }),
    await post(paths.pair, 'x'.repeat(paths.maxHandshake)),
  ]) {
    assert.equal(response.status, 403);
    assert.equal(await response.text(), '');
  }
  assert.equal(question, undefined);
  const response = await post(paths.pair, hello);
  assert.equal(response.status, 200);
  const pair = await response.json();
  const client = await openRenderLink(pair, identity.privateKey, 'client');
  assert.equal(question.comparison, client.comparison);
  async function send(body, expected = 200) {
    const id = crypto.randomUUID();
    const box = await client.seal({ id, body, expiresAt: Date.now() + 30000 });
    const answer = await post(paths.exchange, box);
    assert.equal(answer.status, expected);
    if (expected !== 200) return assert.equal(await answer.text(), '');
    const result = await client.open(await answer.json());
    assert.equal(result.id, id);
    return result.body;
  }
  assert.equal((await send({ op: 'approve' })).op, 'approved');
  const command = (request, changes) => ({
    op: 'command',
    message: {
      type: 'extension.render.request',
      requestId: crypto.randomUUID(),
      protocol: hello.protocol,
      protocolVersion: 2,
      connectionId: pair.connectionId,
      request,
      ...changes,
    },
  });
  const { message } = await send(command({ op: 'capabilities' }));
  assert.deepEqual(message.reply, { op: 'capabilities', offer: serverOffer });
  assert.equal(probes, 0);
  const approved = await send({ op: 'mp4-v1' });
  assert.equal(approved.op, 'mp4-v1');
  assert.deepEqual(approved.offer, serverMp4Offer);
  assert.ok(approved.expiresAt > Date.now() && approved.expiresAt <= Date.now() + paths.mp4Ms);
  assert.equal(probes, 1);
  // No isolated browser here. A size probe cannot borrow the successful system check.
  assert.deepEqual(
    await send({
      op: 'size-v1',
      plan: {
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
      },
      bitrate: 2190973,
    }),
    { op: 'denied' }
  );
  assert.equal(probes, 1);
  const job = await webmPreparation();
  await send(command(job, { protocolVersion: 3 }), 403);
  await send(command(job, { protocol: 'render-jobs-v2' }), 403);
  await send(command({ ...job, snapshot: { ...job.snapshot, recipeVersion: 2 } }), 403);
  for (const mismatch of [
    { ...job, snapshot: { ...job.snapshot, engine: 'other' } },
    { ...job, plan: { ...job.plan, profileId: 'avc-mf' } },
  ]) {
    const result = await send(command(mismatch));
    assert.deepEqual(result.message.reply, { op: 'error', code: 'unsupported', retryable: false });
  }
  const accepted = await send(command(job));
  assert.equal(accepted.message.reply.op, 'prepared');
  assert.equal(accepted.message.reply.missing.length, 2);
  assert.equal((await send({ op: 'revoke' })).op, 'revoked');
  assert.equal(question.signal.aborted, true);
});

async function postJson(port, path, value, headers, expected = 200) {
  const data = JSON.stringify(value);
  const req = request({
    host: '127.0.0.1',
    port,
    path,
    method: 'POST',
    agent: false,
    headers: {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(data),
      ...headers,
    },
  });
  const reply = once(req, 'response');
  req.end(data);
  const [response] = await reply;
  let text = '';
  for await (const chunk of response) text += chunk;
  assert.equal(response.statusCode, expected);
  if (expected === 200) return JSON.parse(text);
  assert.equal(text, '');
}

test('isolates recovery and revocation by HTTPS origin on the same local port', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'render-proxy-'));
  let host;
  t.after(async () => {
    await host?.close();
    await rm(home, { recursive: true, force: true });
  });
  const identity = await createRenderIdentity();
  const extensionId = 'c'.repeat(32);
  const first = 'https://render.example:8443';
  const second = 'https://render.example:9443';
  const token = 'ab'.repeat(32);

  async function connect(httpsOrigin) {
    const port = host?.port ?? 0;
    await host?.close();
    let question;
    host = await startRenderHost({
      home,
      port,
      proxy: httpsOrigin && { httpsOrigin, token },
      createRenderService: (options) =>
        createRenderService({
          ...options,
          engine: { ready: async () => true },
          confirmPairing(input) {
            question = input;
            return true;
          },
        }),
    });
    const headers = { origin: 'chrome-extension://' + extensionId };
    if (httpsOrigin) {
      headers.host = new URL(httpsOrigin).host;
      headers['x-sniptale-render-proxy'] = token;
    }
    const hello = {
      protocol: 'render-jobs-v1',
      extensionId,
      clientPublic: identity.publicKey,
      challenge: crypto.randomUUID(),
    };
    const local = { ...hello, port: host.port };
    const remote = { ...hello, httpsOrigin: httpsOrigin ?? first };
    const post = (path, body, status) => postJson(host.port, path, body, headers, status);
    await post(paths.pair, httpsOrigin ? local : remote, 403);
    await post(paths.pair, { ...remote, port: host.port }, 403);
    if (httpsOrigin) {
      const other = httpsOrigin === first ? second : first;
      await post(paths.pair, { ...hello, httpsOrigin: other }, 403);
      await post('/editor', remote, 403);
      await post('/render-jobs-v1/block', remote, 403);
      await post(paths.exchange, { op: 'capabilities' }, 403);
      await postJson(host.port, paths.pair, remote, { ...headers, origin: first }, 403);
    }
    assert.equal(question, undefined);
    const pair = await post(paths.pair, httpsOrigin ? remote : local);
    assert.equal(pair.httpsOrigin, httpsOrigin);
    assert.equal(pair.port, host.port);
    assert.equal(JSON.stringify(pair).includes(token), false);
    const client = await openRenderLink(pair, identity.privateKey, 'client');
    assert.equal(client.comparison, question.comparison);
    async function send(body) {
      const id = crypto.randomUUID();
      const sealed = await client.seal({ id, body, expiresAt: Date.now() + 30000 });
      const result = await client.open(await post(paths.exchange, sealed));
      assert.equal(result.id, id);
      await post(paths.exchange, sealed, 403);
      return result.body;
    }
    assert.equal((await send({ op: 'approve' })).op, 'approved');
    return {
      async command(input) {
        const { message } = await send({
          op: 'command',
          message: {
            type: 'extension.render.request',
            requestId: crypto.randomUUID(),
            protocol: hello.protocol,
            protocolVersion: 2,
            connectionId: pair.connectionId,
            request: input,
          },
        });
        return message.reply;
      },
      async revoke() {
        assert.equal((await send({ op: 'revoke' })).op, 'revoked');
        assert.equal(question.signal.aborted, true);
      },
    };
  }

  const prepare = await webmPreparation();
  const original = await connect(first);
  const { jobId, op } = await original.command(prepare);
  assert.equal(op, 'prepared');
  for (const endpoint of [undefined, second]) {
    const other = await connect(endpoint);
    assert.equal((await other.command({ op: 'status', jobId })).code, 'missing');
    assert.equal((await other.command({ op: 'cancel', jobId })).code, 'missing');
    await other.revoke();
  }
  const recovered = await connect(first);
  assert.equal((await recovered.command(prepare)).jobId, jobId);
  assert.equal((await recovered.command({ op: 'cancel', jobId })).state.phase, 'cancelled');
  await recovered.revoke();
});
