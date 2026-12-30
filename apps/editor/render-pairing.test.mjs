import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createRenderIdentity, openRenderLink } from '@sniptale/platform/security/render-link';
import { createRenderPairing } from './render-pairing.mjs';

async function fixture(t) {
  const identity = await createRenderIdentity();
  const controller = new AbortController();
  const answer = Promise.withResolvers();
  let time = Date.now();
  let question;
  const state = {
    serverId: crypto.randomUUID(),
    calls: 0,
    exchange(access) {
      this.owner = access.owner;
      this.calls++;
      return { op: 'stored' };
    },
    revoke() {
      this.calls++;
    },
  };
  const host = createRenderPairing({
    state,
    now: () => time,
    confirmPairing(input) {
      question = input;
      return answer.promise;
    },
  });
  t.after(() => host.close());
  const hello = {
    challenge: crypto.randomUUID(),
    port: 2222,
    clientPublic: identity.publicKey,
    extensionId: 'a'.repeat(32),
    protocol: 'render-jobs-v1',
  };
  const pair = await host.begin(hello, controller.signal);
  const client = await openRenderLink(pair, identity.privateKey, 'client');
  assert.equal(question.comparison, client.comparison);
  const seal = (op) =>
    client.seal({
      id: crypto.randomUUID(),
      expiresAt: time + 30000,
      body: op === 'download' ? { op, ticket: 'A'.repeat(43) } : { op },
    });
  const send = async (data, id = hello.extensionId) => {
    const reply = await host.exchange(data, id, controller.signal);
    return (await client.open(reply)).body.op;
  };
  return {
    host,
    hello,
    question,
    answer,
    controller,
    send,
    seal,
    state,
    expire() {
      time += 60000;
    },
  };
}

test('requires two current confirmations, consumes each request and revokes the live session', async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.host.begin(f.hello, f.controller.signal));
  await assert.rejects(f.send(await f.seal('download')));
  const first = await f.seal('approve');
  assert.equal(await f.send(first), 'waiting');
  f.answer.resolve(true);
  await assert.rejects(f.send(first));
  assert.equal(await f.send(await f.seal('approve')), 'approved');
  const data = await f.seal('download');
  await assert.rejects(f.send(data, 'd'.repeat(32)));
  assert.equal(await f.send(data), 'stored');
  await assert.rejects(f.send(data));
  assert.equal(f.state.calls, 1);
  const { extensionId, clientPublic, port } = f.hello;
  const previous = JSON.stringify([f.state.serverId, extensionId, clientPublic, port]);
  assert.equal(f.state.owner, createHash('sha256').update(previous).digest('hex'));
  assert.equal(await f.send(await f.seal('revoke')), 'revoked');
  await assert.rejects(f.send(await f.seal('download')));
  assert.equal(f.state.calls, 2);
});

test('rejects late terminal consent after interruption, explicit refusal, timeout or shutdown', async (t) => {
  for (const reason of ['disconnect', 'decline', 'expire', 'close', 'refuse']) {
    const f = await fixture(t);
    if (reason === 'disconnect') f.controller.abort();
    if (reason === 'decline') assert.equal(await f.send(await f.seal('decline')), 'revoked');
    if (reason === 'expire') f.expire();
    if (reason === 'close') f.host.close();
    f.answer.resolve(reason !== 'refuse');
    await assert.rejects(f.send(await f.seal('approve')));
    assert.equal(f.question.signal.aborted, true);
    assert.equal(f.state.calls, 0);
  }
});

test('requires a current confirmed peer for an MP4 check and stops the check on revocation', async (t) => {
  const f = await fixture(t);
  const started = Promise.withResolvers();
  const end = Promise.withResolvers();
  f.state.checkMp4 = (_access, signal) => {
    started.resolve(signal);
    return end.promise;
  };
  await assert.rejects(f.send(await f.seal('mp4-v1')));
  f.answer.resolve(true);
  assert.equal(await f.send(await f.seal('approve')), 'approved');
  const attempt = f.send(await f.seal('mp4-v1'));
  const signal = await started.promise;
  assert.equal(signal.aborted, false);
  assert.equal(await f.send(await f.seal('revoke')), 'revoked');
  assert.equal(signal.aborted, true);
  end.resolve({ op: 'denied' });
  await assert.rejects(attempt);
});
