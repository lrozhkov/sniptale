import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { deliveryLoop, wakeAdapter } from './wake.mjs';

test('Codex targets only a loaded thread, waits through busy, and coalesces one head', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  let state = 'active';
  let signal = 1;
  const turns = [];
  server.on('connection', (socket) =>
    socket.on('message', (raw) => {
      const { id, method, params } = JSON.parse(raw);
      if (!id) return;
      if (method === 'turn/start') turns.push(params);
      const result =
        method === 'thread/read'
          ? { thread: { id: params.threadId, status: { type: state } } }
          : method === 'turn/start'
            ? { turn: { id: 'accepted' } }
            : {};
      socket.send(JSON.stringify({ id, result }));
    })
  );
  const adapter = wakeAdapter('codex', {
    SNIPTALE_CODEX_THREAD_ID: 'chosen',
    SNIPTALE_CODEX_PORT: String(server.address().port),
  });
  const loop = deliveryLoop(adapter, async () => ({ signal, retry: 0, text: 'sensitive' }));
  try {
    await loop.tick();
    assert.equal(turns.length, 0);
    state = 'idle';
    await Promise.all([loop.tick(), loop.tick()]);
    await loop.tick();
    assert.equal(turns.length, 1);
    assert.equal(turns[0].threadId, 'chosen');
    assert.ok(!JSON.stringify(turns).includes('sensitive'));
    state = 'active';
    signal = 2;
    await loop.tick();
    signal = 3;
    state = 'idle';
    await loop.tick();
    assert.equal(turns.length, 2);
    state = 'notLoaded';
    signal = 4;
    await loop.tick();
    assert.equal(turns.length, 2);
  } finally {
    loop.stop();
    server.close();
  }
});
test('revocation, unknown outcome, retry and withdrawal use a fresh saved head', async () => {
  let retry = 0,
    signal = 1,
    count = 0;
  const read = async () => ({ signal, retry });
  const adapter = {
    attach: async () => 'idle',
    wake: async () => {
      count++;
      return 'unknown';
    },
    detach() {},
  };
  const loop = deliveryLoop(adapter, read);
  await loop.tick();
  await loop.tick();
  assert.equal(count, 1);
  retry++;
  await loop.tick();
  assert.equal(count, 2);
  loop.stop();
  const gate = Promise.withResolvers();
  const pending = deliveryLoop({ ...adapter, attach: () => gate.promise }, read);
  const tick = pending.tick();
  pending.stop();
  gate.resolve('idle');
  await tick;
  assert.equal(count, 2);
  const removed = deliveryLoop(
    {
      ...adapter,
      attach: async () => {
        signal = 0;
        return 'idle';
      },
    },
    read
  );
  await removed.tick();
  assert.equal(count, 2);
});
test('Claude requires an explicit channel and receives only the fixed prompt', async () => {
  const events = [];
  assert.equal(wakeAdapter('claude', {}), undefined);
  const adapter = wakeAdapter('claude', {}, (content) => events.push(content));
  await adapter.wake('secret');
  assert.equal(events.length, 1);
  assert.ok(!events[0].includes('secret'));
});
test('retries offline before sending, pauses denied delivery and rejects arbitrary addresses', async () => {
  assert.throws(
    () => wakeAdapter('codex', { CODEX_THREAD_ID: 't', SNIPTALE_CODEX_PORT: '1111@evil' }),
    /invalid-wake-port/
  );
  let error = 'offline',
    count = 0,
    retry = 0;
  const modes = [];
  const loop = deliveryLoop(
    {
      async attach() {
        if (error) throw new Error(error);
        return 'idle';
      },
      wake: async () => {
        count++;
        return 'accepted';
      },
      detach() {},
    },
    async (mode) => {
      modes.push(mode);
      return { signal: 1, retry };
    }
  );
  await loop.tick();
  error = 'wake-refused';
  await loop.tick();
  error = '';
  await loop.tick();
  assert.equal(count, 0);
  assert.deepEqual(modes, ['automatic', 'offline', 'denied']);
  retry++;
  await loop.tick();
  assert.equal(count, 1);
});
