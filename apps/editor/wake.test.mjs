import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { bindReviewClient, deliveryLoop, wakeAdapter } from './wake.mjs';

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

test('bounds failed probes after an ambiguous wake and retries only on explicit request', async () => {
  let probes = 0,
    signals = 0,
    retry = 0,
    mode;
  const loop = deliveryLoop(
    {
      async attach() {
        probes++;
        if (signals && !retry) throw new Error('wake-closed');
        return 'idle';
      },
      async wake() {
        signals++;
        throw new Error('wake-timeout');
      },
      detach() {},
    },
    async (delivery) => {
      mode = delivery;
      return { retry, signal: mode === 'offline' ? 0 : 7 };
    }
  );
  await loop.tick();
  for (let i = 0; i < 9; i++) await loop.tick();
  assert.equal(probes, 6);
  assert.equal(signals, 1);
  assert.equal(mode, 'offline');
  retry++;
  await loop.tick();
  await loop.tick();
  assert.equal(signals, 2);
  loop.stop();
});

test('rejecting an invalid detach preserves the existing binding', async () => {
  let status = 'wait';
  const call = Object.assign(
    async (request) => {
      if (request.type === 'review.detach') throw new Error('invalid-request');
      return { connectionId: 'c', mode: status };
    },
    { heartbeat: async (_, delivery) => ({ signal: 0, retry: 0, delivery }) }
  );
  const client = bindReviewClient(call, {}, null);
  const request = { type: 'review.attach', client: 'other', requestId: 'i' };
  try {
    await client.invoke(request);
    await assert.rejects(
      client.invoke({ type: 'review.detach', connectionId: 'c', extra: true }),
      /invalid-request/
    );
    status = 'retained';
    assert.equal((await client.invoke(request)).mode, 'retained');
  } finally {
    client.close();
  }
});

test('closing MCP during attach cannot start a background wake loop', async () => {
  const gate = Promise.withResolvers();
  let heartbeats = 0;
  const call = Object.assign(() => gate.promise, {
    heartbeat: async () => {
      heartbeats++;
      return { signal: 1, retry: 0 };
    },
  });
  const input = new PassThrough();
  input.resume();
  const client = bindReviewClient(call, {}, null, input);
  const attaching = client.invoke({ type: 'review.attach', client: 'other', requestId: 'a' });
  const ended = once(input, 'end');
  input.end();
  await ended;
  gate.resolve({ connectionId: 'c' });
  try {
    await assert.rejects(attaching, /closed/);
    assert.equal(heartbeats, 0);
  } finally {
    client.close();
  }
});

test('hiding the head during a save preserves the manual retry for an uncertain signal', async () => {
  let signal = 1,
    count = 0,
    shown;
  const loop = deliveryLoop(
    {
      attach: async () => 'idle',
      async wake() {
        count++;
        return 'unknown';
      },
      detach() {},
    },
    async (mode) => {
      shown = mode;
      return { signal, retry: 0 };
    }
  );
  await loop.tick();
  signal = 0;
  await loop.tick();
  signal = 1;
  await loop.tick();
  await loop.tick();
  assert.equal(count, 1);
  assert.equal(shown, 'unknown');
  loop.stop();
});

test('Desktop queue uses the current UUID only, no resume, no shell and no note data', async () => {
  const thread = '018b9d23-1024-7da5-a100-112233445566';
  const env = {
    SNIPTALE_CODEX_QUEUE: '1',
    CODEX_THREAD_ID: thread,
    SNIPTALE_CODEX_BIN: process.execPath,
  };
  const calls = [];
  let reply = 'Queued message item for thread ' + thread + '.\n';
  const execute = async (file, args, options) => {
    assert.equal(file, process.execPath);
    assert.equal(options.shell, false);
    calls.push(args);
    return {
      stdout: args.includes('--help')
        ? 'Usage: codex queue --thread <THREAD> --message <TEXT>'
        : reply,
    };
  };
  const adapter = wakeAdapter('codex', env, null, execute);
  await adapter.attach();
  await adapter.attach();
  assert.equal(await adapter.wake('private content'), 'accepted');
  assert.deepEqual(calls, [
    ['queue', '--help'],
    [
      'queue',
      '--thread',
      thread,
      '--message',
      'Sniptale has work. Check review.next, process the queue, and stop when empty.',
    ],
  ]);
  reply = 'Queued message wrong for thread another.';
  assert.equal(await adapter.wake(2), 'unknown');
  adapter.detach();
  await assert.rejects(adapter.wake(3));
  assert.equal(calls.length, 3);
  assert.throws(() => wakeAdapter('codex', { ...env, CODEX_THREAD_ID: 'latest' }));
  assert.throws(() => wakeAdapter('codex', { ...env, SNIPTALE_CODEX_BIN: './codex' }));
  assert.throws(() => wakeAdapter('codex', { ...env, SNIPTALE_CODEX_THREAD_ID: 'another' }));
  const unsupported = wakeAdapter('codex', env, null, async () => ({ stdout: 'unsupported' }));
  await assert.rejects(unsupported.attach(), /wake-unavailable/);
  assert.equal(wakeAdapter('codex', { ...env, SNIPTALE_CODEX_QUEUE: undefined }), undefined);
});

test('an unclaimed queue receipt becomes uncertain without sending a second message', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let mode,
    sent = 0,
    signal = 1;
  const loop = deliveryLoop(
    {
      acknowledgementMs: 120000,
      attach: async () => 'idle',
      wake: async () => {
        sent++;
        return 'accepted';
      },
      detach() {},
    },
    async (delivery) => {
      mode = delivery;
      return { signal, retry: 0 };
    }
  );
  await loop.tick();
  t.mock.timers.tick(120000);
  await loop.tick();
  await loop.tick();
  assert.equal(mode, 'unknown');
  assert.equal(sent, 1);
  signal = 2;
  await loop.tick();
  assert.equal(mode, 'automatic');
  assert.equal(sent, 2);
  loop.stop();
});

test('Desktop keeps polling available on permission denial', async () => {
  const env = {
    SNIPTALE_CODEX_QUEUE: '1',
    CODEX_THREAD_ID: '018b9d23-1024-7da5-a100-112233445566',
    SNIPTALE_CODEX_BIN: process.execPath,
  };
  const help = 'Usage: codex queue --thread <THREAD> --message <TEXT>';
  const denied =
    'WARNING: proceeding, even though we could not create PATH aliases: access denied (os error 5)';
  const blocked = wakeAdapter('codex', env, null, async () => ({ stdout: help, stderr: denied }));
  assert.equal(await blocked.attach(), 'wait');
  let error = Object.assign(new Error('private'), { code: 'EACCES' });
  const adapter = wakeAdapter('codex', env, null, async (_file, args) => {
    if (args.includes('--help')) return { stdout: help };
    throw error;
  });
  const reports = [];
  let mode;
  const loop = deliveryLoop(
    adapter,
    async (delivery) => {
      mode = delivery;
      return { signal: 1, retry: 0 };
    },
    (code) => reports.push(code)
  );
  await loop.tick();
  await loop.tick();
  assert.equal(mode, 'wait');
  assert.deepEqual(reports, ['queue-denied']);
  loop.stop();
  error = new Error('timeout');
  const lost = wakeAdapter('codex', env, null, async () => {
    throw error;
  });
  await assert.rejects(lost.wake(), /timeout/);
});

test('Desktop keeps the same lease across calls and rejects foreign and retired threads', async () => {
  const { desktopSession } = await import('./wake.mjs');
  const thread = crypto.randomUUID();
  const foreign = crypto.randomUUID();
  let active;
  let attaches = 0;
  let stopped = 0;
  const call = Object.assign(
    async (request) => {
      if (request.type === 'project.list') return { version: 'v', active: 'p' };
      if (request.type === 'review.attach') {
        if (active && active.requestId !== request.requestId) throw Error('review-in-use:codex');
        if (!active) {
          attaches++;
          active = {
            requestId: request.requestId,
            connectionId: crypto.randomUUID(),
            paused: true,
          };
        }
        if (request.resume) active.paused = false;
        return active;
      }
      if (!active || request.connectionId !== active.connectionId) throw Error('review-closed');
      if (request.type === 'review.detach') active = undefined;
      return active;
    },
    { heartbeat: async () => ({ ...active, signal: 0, retry: 0 }) }
  );
  const tags = [];
  assert.throws(() => desktopSession(call, 'demo --bad'), /invalid-profile/);
  const owner = desktopSession(call, 'demo', (_, message) => {
    const command =
      tags.length === 2
        ? message.match(/MCP review.next with tag ([0-9a-f-]+) /)
        : message.match(/review.next ([0-9a-f-]+) --profile=demo /);
    assert.ok(command);
    tags.push(command[1]);
    return {
      attach: async () => 'idle',
      detach: () => stopped++,
    };
  });
  const run = (action, id = thread) => owner.invoke({ action, thread: id });
  try {
    await assert.rejects(run('session.attach', 'bad'), /missing-thread/);
    const first = await run('session.attach');
    assert.equal(owner.owner(thread), first.connectionId);
    assert.equal(owner.owner(foreign), undefined);
    assert.equal(first.paused, true);
    assert.equal((await run('session.attach')).connectionId, first.connectionId);
    await assert.rejects(run('review.next', foreign), /review-closed/);
    await assert.rejects(run('session.attach', foreign), /review-in-use/);
    assert.equal((await run('session.resume')).paused, false);
    assert.equal((await run('review.next')).connectionId, first.connectionId);
    assert.equal(attaches, 1);
    await run('session.detach');
    await assert.rejects(run('review.next'), /review-closed/);
    await assert.rejects(run('session.resume'), /review-closed/);
    assert.equal(attaches, 1);
    assert.equal(stopped, 1);
    await run('session.attach');
    await assert.rejects(
      owner.invoke({ action: 'review.next', thread, tag: tags[0] }),
      /review-closed/
    );
    assert.equal(
      (await owner.invoke({ action: 'review.next', thread, tag: tags[1] })).connectionId,
      active.connectionId
    );
    active = undefined;
    await assert.rejects(run('review.next'), /review-closed/);
    await assert.rejects(
      owner.invoke({ action: 'review.next', thread, tag: tags[0] }),
      /review-closed/
    );
    assert.equal(attaches, 2);
    const mcp = await owner.invoke({ action: 'session.attach', thread, mcp: true });
    assert.notEqual(mcp.connectionId, first.connectionId);
    assert.equal(
      (await owner.invoke({ action: 'review.next', thread, mcp: true, tag: tags[2] })).connectionId,
      mcp.connectionId
    );
  } finally {
    owner.close();
  }
});
