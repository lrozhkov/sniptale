import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isolatedRenderProfile as profile } from '@sniptale/runtime-contracts/video/render-jobs';
import { bindRenderBridge } from './render-bridge.mjs';

const url = 'http://127.0.0.1:41419/gallery?managed';
const verified = { audio: true, duration: 12.02, samples: [0, 6, 11.86] };
const deny = { state: 'failed', code: 'unsupported' };

async function host(t, render, commit, mp4 = false, probeSystemMp4, openSnapshot) {
  const page = new EventEmitter();
  const context = {},
    frame = {};
  let binding;
  let location = url + '&mediaId=test';
  Object.assign(page, {
    mainFrame: () => frame,
    context: () => context,
    isClosed: () => false,
    url: () => location,
    async exposeBinding(name, callback) {
      assert.equal(name, '__sniptaleLocalRender');
      binding = callback;
    },
  });
  const command = {
    type: 'export.start',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    format: 'video',
    render: { provider: 'server' },
    settings: { frameRate: 30 },
  };
  const { request: prepare } = JSON.parse(
    readFileSync('packages/runtime-contracts/src/video/render-jobs/fixtures/prepare.json', 'utf8')
  );
  prepare.plan.profileId = profile.id;
  const actions = [];
  if (mp4) {
    command.container = 'mp4';
    command.render.codec = 'avc';
    command.settings.frameRate = 0;
    Object.assign(prepare.plan, {
      profileId: 'ffmpeg-avc-aac',
      audioMode: 'copy',
      fps: { numerator: 10, denominator: 1 },
    });
  }
  if (mp4 === 'size') {
    Object.assign(command.render, { targetBytes: 8874171, preset: 'size' });
    Object.assign(prepare.plan, {
      profileId: 'webcodecs-avc-aac',
      targetBytes: 8874171,
      preset: 'size',
      width: 1920,
      height: 1080,
      durationUs: 30000000,
      fps: { numerator: 30, denominator: 1 },
    });
  }
  const engine = { close: async () => {}, probeSystemMp4, openSnapshot };
  const output = {
    revoke: (id) => {
      assert.equal(id, command.requestId);
      actions.push('revoke');
    },
  };
  const dispatch = await bindRenderBridge(page, url, output, engine, render);
  t.after(() => page.emit('close'));
  let file;
  const publication = {
    async commit(data, signal) {
      actions.push('commit');
      await commit(data, signal, () => {
        file = 'result.webm';
      });
    },
    async read() {
      actions.push('read');
      return file;
    },
    forget() {
      actions.push('forget');
      file = undefined;
    },
  };
  let ticket;
  await dispatch(command, publication, async (request) => {
    ticket = request.renderTicket;
    return { state: 'running' };
  });
  assert.ok(ticket);
  const send = (message, source = {}) =>
    binding({ page, frame, context, ...source }, { ticket, ...message });
  const first = { op: 'prepare', version: command.version, requestId: command.requestId, prepare };
  const block = (role, offset, size) => ({ op: 'write', offset, role, data: new Uint8Array(size) });
  const upload = async () => {
    assert.deepEqual(await send(first), { state: 'receiving', offset: 0 });
    assert.deepEqual(await send({ op: 'start' }), deny);
    assert.deepEqual(await send(block('source', 0, 1)), deny);
    assert.deepEqual(await send(block('recipe', 1, 1)), deny);
    assert.deepEqual(await send(block('recipe', 0, 601)), { state: 'receiving', offset: 601 });
    assert.deepEqual(await send(block('recipe', 0, 601)), deny);
    for (let i = 0; i < 130293; i += profile.maxBlock) {
      const size = Math.min(profile.maxBlock, 130293 - i);
      assert.deepEqual(await send(block('source', i, size)), {
        state: 'receiving',
        offset: i + size,
      });
    }
    assert.deepEqual(await send({ op: 'start' }), { state: 'running' });
    assert.deepEqual(await send({ op: 'start' }), deny);
  };
  return {
    send,
    first,
    actions,
    ticket,
    upload,
    discover: (fn) =>
      dispatch(
        {
          type: 'export.capabilities',
          version: command.version,
          ...(mp4 === 'size' ? { container: 'mp4', render: command.render } : {}),
        },
        undefined,
        fn
      ),
    navigate() {
      page.emit('framenavigated', frame);
      location = url;
    },
  };
}

test('publishes once and recovers the committed path before acknowledgement', async (t) => {
  const linked = Promise.withResolvers();
  const lose = Promise.withResolvers();
  const data = new Uint8Array([2, 4, 8]);
  const { send, upload, actions } = await host(
    t,
    async (_engine, input) => {
      assert.equal(input.source.length, 130293);
      return { data, verification: verified };
    },
    async (bytes, _signal, link) => {
      assert.equal(bytes, data);
      link();
      linked.resolve();
      await lose.promise;
      throw Error('private');
    }
  );
  await upload();
  await linked.promise;
  assert.deepEqual(await send({ op: 'status' }), { state: 'running' });
  assert.deepEqual(await send({ op: 'ack' }), deny);
  const late = send({ op: 'cancel' });
  lose.resolve();
  const ready = { state: 'ready', file: 'result.webm', verification: verified };
  assert.deepEqual(await late, ready);
  assert.deepEqual(await send({ op: 'status' }), ready);
  assert.deepEqual(actions, ['commit', 'read']);
  assert.deepEqual(await send({ op: 'ack' }), { state: 'acknowledged' });
  assert.deepEqual(actions, ['commit', 'read', 'revoke', 'forget']);
  assert.deepEqual(await send({ op: 'status' }), deny);
  assert.deepEqual(await send({ op: 'ack' }), deny);
});

test('aborts an accepted render before publication and rejects a retired document', async (t) => {
  const stopped = Promise.withResolvers();
  const { send, upload, actions, navigate } = await host(t, async (_engine, _input, signal) => {
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    stopped.resolve();
    return { data: new Uint8Array([1]), verification: verified };
  });
  await upload();
  assert.deepEqual(await send({ op: 'cancel' }), { state: 'failed', code: 'cancelled' });
  await stopped.promise;
  assert.deepEqual(actions, ['revoke']);
  navigate();
  assert.deepEqual(await send({ op: 'status' }), deny);
  assert.ok(!actions.includes('commit'));
});

test('does not grant a stale ticket access to another session', async (t) => {
  const old = await host(t);
  const { first, send, navigate, actions } = await host(t);
  for (const source of [{ context: {} }, { page: {} }, { frame: {} }])
    assert.deepEqual(await send(first, source), deny);
  for (const change of [
    { ticket: old.ticket },
    { requestId: crypto.randomUUID() },
    { version: crypto.randomUUID() },
    {
      prepare: {
        ...first.prepare,
        plan: { ...first.prepare.plan, fps: { numerator: 10, denominator: 1 } },
      },
    },
    { path: 'other' },
  ])
    assert.deepEqual(await send({ ...first, ...change }), deny);
  assert.deepEqual(await send(first), { state: 'receiving', offset: 0 });
  navigate();
  assert.deepEqual(await send(first), deny);
  assert.deepEqual(await send({ op: 'cancel' }), deny);
  assert.ok(actions.includes('revoke'));
});

test('does not leak exceptions or publish when the isolated result is refused', async (t) => {
  const { send, upload, actions } = await host(t, async () => {
    throw Error('private');
  });
  await upload();
  assert.deepEqual(await send({ op: 'status' }), { state: 'failed', code: 'render-failed' });
  assert.ok(!actions.includes('commit'));
});

test('denies MP4 before upload when no pair is installed and never probes on WebM', async (t) => {
  let probes = 0;
  const probe = async () => {
    probes++;
    return { status: 'unavailable' };
  };
  const mp4 = await host(t, assert.fail, assert.fail, true, probe);
  assert.deepEqual(await mp4.send(mp4.first), deny);
  assert.deepEqual(await mp4.send({ op: 'probe' }), deny);
  assert.deepEqual(await mp4.send(mp4.first), deny);
  assert.deepEqual(
    await mp4.send({ op: 'write', role: 'recipe', offset: 0, data: new Uint8Array(601) }),
    deny
  );
  assert.deepEqual(await mp4.send({ op: 'cancel' }), { state: 'failed', code: 'cancelled' });
  const webm = await host(t, assert.fail, assert.fail, false, probe);
  assert.deepEqual(await webm.send({ op: 'probe' }), deny);
  assert.deepEqual(await webm.send(webm.first), { state: 'receiving', offset: 0 });
  assert.equal(probes, 1);
});

test('separates a one-use discovery ticket from a confirmed per-job AVC encoder', async (t) => {
  let probes = 0;
  const encode = async () => {};
  const linked = Promise.withResolvers();
  const view = await host(
    t,
    async (_engine, _input, _signal, actual) => {
      assert.equal(actual, encode);
      return { data: new Uint8Array([5]), verification: verified };
    },
    async (_data, _signal, link) => {
      link();
      linked.resolve();
    },
    true,
    async () => {
      probes++;
      return { status: 'verified', encode };
    }
  );
  assert.deepEqual(await view.send({ op: 'probe' }), { state: 'verified' });
  assert.deepEqual(await view.send({ op: 'probe' }), deny);
  const wrong = structuredClone(view.first);
  Object.assign(wrong.prepare.plan, { profileId: profile.id, audioMode: 'process' });
  assert.deepEqual(await view.send(wrong), deny);
  await view.upload();
  await linked.promise;
  assert.equal((await view.send({ op: 'cancel' })).state, 'ready');
  assert.deepEqual(await view.send({ op: 'ack' }), { state: 'acknowledged' });
  assert.deepEqual(await view.send({ op: 'ack' }), deny);
  assert.deepEqual(view.actions, ['commit', 'read', 'revoke', 'forget']);
  let ticket;
  await view.discover(async ({ renderTicket }) => {
    ticket = renderTicket;
    assert.ok(ticket && ticket !== view.ticket);
    assert.deepEqual(await view.send({ ...view.first, ticket }), deny);
    assert.deepEqual(await view.send({ op: 'probe', ticket }), { state: 'verified' });
    assert.deepEqual(await view.send({ op: 'probe', ticket }), deny);
    assert.deepEqual(await view.send({ op: 'start', ticket }), deny);
  });
  assert.deepEqual(await view.send({ op: 'probe', ticket }), deny);
  assert.equal(probes, 2);
});

test('requires a separate size probe per grant and binds the plan before accepting any bytes', async (t) => {
  const opened = [];
  let closed = 0;
  let committed;
  const engine = async (job) => ({
    async run() {
      const { reply } = await job.exchange({ op: 'open' });
      opened.push(reply);
      assert.equal((await job.exchange({ op: 'checked-size' })).finished, 'complete');
    },
    async close() {
      closed++;
    },
  });
  const published = Promise.withResolvers();
  const view = await host(
    t,
    async (_engine, input, _signal, encode) => {
      assert.equal(encode, undefined);
      assert.equal(input.bitrate, 2190973);
      return {
        data: Buffer.from('video'),
        verification: { duration: 30, audio: true, samples: [0, 15, 29.7] },
      };
    },
    async (bytes, _signal, link) => {
      committed = bytes.toString();
      link();
      published.resolve();
      throw Error('lost');
    },
    'size',
    assert.fail,
    engine
  );
  const plan = view.first.prepare.plan;
  const probe = { op: 'probe-size', plan, bitrate: 2190973 };
  const change = (part) => ({
    ...view.first,
    prepare: { ...view.first.prepare, plan: { ...plan, ...part } },
  });
  assert.deepEqual(await view.send(view.first), deny);
  assert.deepEqual(await view.send({ op: 'probe' }), deny);
  assert.deepEqual(await view.send({ ...probe, plan: { ...plan, targetBytes: 9000000 } }), deny);
  assert.deepEqual(await view.send({ ...probe, extra: true }), deny);
  assert.deepEqual(opened, []);
  assert.deepEqual(await view.send(probe), { state: 'verified' });
  assert.deepEqual(await view.send(probe), deny);
  assert.deepEqual(await view.send(change({ durationUs: 12000000 })), deny);
  assert.deepEqual(await view.send(change({ targetBytes: 9000000 })), deny);
  await view.upload();
  await published.promise;
  assert.equal((await view.send({ op: 'cancel' })).state, 'ready');
  assert.equal(committed, 'video');
  assert.deepEqual(await view.send({ op: 'ack' }), { state: 'acknowledged' });
  assert.deepEqual(view.actions, ['commit', 'read', 'revoke', 'forget']);
  await view.discover(async ({ renderTicket: ticket }) => {
    assert.deepEqual(await view.send({ op: 'probe', ticket }), deny);
    assert.deepEqual(await view.send({ ...probe, ticket }), { state: 'verified' });
    assert.deepEqual(await view.send({ ...view.first, ticket }), deny);
    assert.deepEqual(
      await view.send({
        op: 'write',
        ticket,
        role: 'recipe',
        offset: 0,
        data: new Uint8Array(601),
      }),
      deny
    );
  });
  assert.equal(closed, 2);
  assert.deepEqual(opened, [probe, probe]);
});

test('rejects a synthetic size check that requests media or finishes after page revocation', async (t) => {
  const started = Promise.withResolvers();
  let closed = false;
  const view = await host(
    t,
    assert.fail,
    assert.fail,
    'size',
    assert.fail,
    async (job, signal) => ({
      async run() {
        await job.exchange({ op: 'open' });
        const unexpected = await job.exchange({ op: 'read', role: 'source', offset: 0 });
        assert.deepEqual(unexpected, { reply: null, finished: 'failed' });
        started.resolve();
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      },
      async close() {
        closed = true;
      },
    })
  );
  const probe = view.send({ op: 'probe-size', plan: view.first.prepare.plan, bitrate: 2190973 });
  await started.promise;
  view.navigate();
  assert.deepEqual(await probe, deny);
  assert.equal(closed, true);
  assert.deepEqual(await view.send(view.first), deny);
});
