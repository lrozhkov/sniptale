import { createDiagnostics } from './diagnostics.mjs';
import { createServer } from 'node:http';
import { Socket } from 'node:net';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchEditorBrowser, outputSink } from './browser.mjs';
import { connect, listen, createDispatcher } from './service.mjs';

const request = { type: 'text.create', requestId: 'a' };
function setup(execute, active = () => true) {
  return createDispatcher({ execute, active, parse: (value) => value, validate: () => true });
}
test('joins pending calls and replays lost replies only within the active session', async () => {
  let count = 0;
  let active = true;
  const gate = Promise.withResolvers();
  const dispatch = setup(
    async () => {
      count++;
      await gate.promise;
      return count;
    },
    () => active
  );
  const a = dispatch(request),
    b = dispatch(request);
  gate.resolve();
  assert.deepEqual(await Promise.all([a, b, dispatch(request)]), [1, 1, 1]);
  await assert.rejects(dispatch({ ...request, text: 'changed' }), /request-conflict/);
  active = false;
  await assert.rejects(dispatch(request), /closed/);
});
test('requires a new inspection and operation ID after an ambiguous failure', async () => {
  let failed = false;
  const dispatch = setup(async () => {
    if (!failed) {
      failed = true;
      throw new Error('unknown-result');
    }
    return true;
  });
  const next = { ...request, requestId: 'b' };
  await assert.rejects(dispatch(request), /unknown-result/);
  await assert.rejects(dispatch(next), /inspect-required/);
  await dispatch({ type: 'project.inspect' });
  await assert.rejects(dispatch(request), /unknown-result/);
  assert.equal(await dispatch(next), true);
});

test('rejects an old connection after replacement on the same socket', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  let calls = 0;
  const inspect = { type: 'project.inspect' };
  const dispatch = () => ({ id: 'same', calls: ++calls });
  let stop = await listen(socket, dispatch);
  try {
    const old = await connect(socket);
    assert.deepEqual(await old(inspect), { id: 'same', calls: 1 });
    await stop();
    stop = await listen(socket, dispatch);
    await assert.rejects(old(inspect), /closed/);
    await assert.rejects(old(request), /closed/);
    const fresh = await connect(socket);
    assert.deepEqual(await fresh(inspect), { id: 'same', calls: 2 });
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});

for (const type of ['voice.attach', 'voice.generate'])
  test('retries only the original pending publication for ' + type, async () => {
    let calls = 0;
    const attach = { ...request, type };
    const dispatch = setup(async () => {
      if (++calls === 1) throw new Error('retry-publication');
      return calls;
    });
    await assert.rejects(dispatch(attach), /retry-publication/);
    await assert.rejects(dispatch(request), /request-conflict/);
    assert.deepEqual(await Promise.all([dispatch(attach), dispatch(attach)]), [2, 2]);
    assert.equal(await dispatch(attach), 2);
  });

test('retries local attachment only with the identical generated cue', async () => {
  let calls = 0;
  const dispatch = setup(async () => {
    if (++calls === 1) throw new Error('retry-attachment');
    return calls;
  });
  const cue = { ...request, type: 'voice.generate', textId: 'first' };
  await assert.rejects(dispatch(cue), /retry-attachment/);
  await assert.rejects(dispatch({ ...cue, textId: 'changed' }), /request-conflict/);
  assert.equal(await dispatch(cue), 2);
  assert.equal(await dispatch(cue), 2);
});

test('requires a fresh inspection before resuming an ambiguous voice commit', async () => {
  let calls = 0;
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const attach = { ...request, type: 'voice.attach' };
  const dispatch = setup(async (command) => {
    if (command.type === 'project.inspect') {
      started.resolve();
      return gate.promise;
    }
    if (++calls === 1) throw new Error('voice-commit-unknown');
    return 'recovered';
  });
  const inspect = { type: 'project.inspect' };
  const old = dispatch(inspect);
  await started.promise;
  await assert.rejects(dispatch(attach), /voice-commit-unknown/);
  gate.resolve(true);
  await old;
  await dispatch({ ...inspect, at: 0 });
  await assert.rejects(dispatch(attach), /inspect-required/);
  await assert.rejects(dispatch({ ...request, requestId: 'b' }), /inspect-required/);
  await dispatch(inspect);
  await assert.rejects(dispatch({ ...attach, volume: 0.6 }), /request-conflict/);
  assert.equal(await dispatch(attach), 'recovered');
  assert.equal(await dispatch(attach), 'recovered');
  assert.equal(calls, 2);
});

test('distinguishes OS refusal from a closed session without exposing the endpoint', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const stop = await listen(socket, () => 'unused');
  try {
    const client = await connect(socket);
    for (const code of ['EPERM', 'EACCES']) {
      const mock = t.mock.method(Socket.prototype, 'connect', function () {
        process.nextTick(() =>
          this.destroy(Object.assign(new Error('private endpoint'), { code }))
        );
        return this;
      });
      try {
        await assert.rejects(client(request), { message: 'editor-access-denied' });
        assert.equal(mock.mock.callCount(), 1);
      } finally {
        mock.mock.restore();
      }
    }
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('keeps window commands separate from project requests', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const shown = [];
  const stop = await listen(
    socket,
    () => 'project',
    (settings) => shown.push(settings),
    () => 'reusable',
    undefined,
    undefined,
    undefined,
    undefined,
    { ticket: () => 'one-time' }
  );
  try {
    const client = await connect(socket);
    const threadId = crypto.randomUUID();
    const open = { name: 'session.open', _meta: { threadId } };
    assert.deepEqual(await client.desktopMcp(open), { url: 'one-time' });
    assert.throws(() => client.desktopMcp({ name: 'session.attach' }), /missing-thread/);
    assert.throws(() => client.desktopMcp({ ...open, arguments: { threadId } }), /invalid-request/);
    await assert.rejects(
      client.desktopMcp({ ...open, _meta: { threadId: 'bad' } }),
      /missing-thread/
    );
    assert.equal(client.desktopMcp({ name: 'project.list' }), undefined);
    assert.equal(await client.ticket(), 'one-time');
    assert.equal(await client.url(), 'reusable');
    assert.equal(await client.mcp({ type: 'session.open' }), 'project');
    await client.show(false);
    await client.show(true);
    await assert.rejects(client.mcp({ type: 'session.show', url: 'forbidden' }), /invalid-request/);
    assert.deepEqual(await client.mcp({ type: 'session.show' }), { requested: true });
    assert.deepEqual(shown, [false, true, false]);
    assert.equal(await client({ type: 'settings' }), 'project');
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('accepts Mac and Windows profiles without path aliases', async () => {
  const { validateProfile } = await import('./profile.mjs');
  for (const platform of ['darwin', 'win32', 'linux']) {
    validateProfile('demo-01', platform);
    for (const bad of ['..', '../profile', '', 'x'.repeat(33)]) {
      assert.throws(() => validateProfile(bad, platform), /invalid-profile/);
    }
  }
  for (const bad of ['CON', 'Lpt1', 'COM7', 'nul'])
    assert.throws(() => validateProfile(bad, 'win32'), /invalid-profile/);
});

test('revokes cached commands across document sessions with the same project ID', async () => {
  let generation = 'first';
  const dispatch = setup(
    async () => generation,
    () => generation
  );
  assert.equal(await dispatch(request), 'first');
  generation = 'second';
  await assert.rejects(dispatch(request), /closed/);
  assert.equal(await dispatch({ ...request, requestId: 'next' }), 'second');
});

test('browser downloads keep their names and survive shutdown without overwriting files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'editor-download-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, 'chromium', 'Default');
  const downloads = join(directory, 'Downloads');
  await mkdir(profile, { recursive: true });
  await mkdir(downloads);
  await writeFile(
    join(profile, 'Preferences'),
    JSON.stringify({ download: { default_directory: downloads } })
  );
  await writeFile(join(downloads, 'clip.mp4'), 'original');
  const context = await launchEditorBrowser({ directory, headless: true });
  try {
    const page = context.pages()[0];
    for (const [name, expected] of [
      ['clip.mp4', 'clip (1).mp4'],
      ['Проект.zip', 'Проект.zip'],
    ]) {
      await page.evaluate((filename) => {
        const link = globalThis.document.createElement('a');
        link.download = filename;
        link.href = URL.createObjectURL(new Blob([filename]));
        link.click();
      }, name);
      const file = join(downloads, expected);
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !(await readFile(file).catch(() => null))) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(await readFile(file, 'utf8'), name);
    }
  } finally {
    await context.close();
  }
  assert.equal(await readFile(join(downloads, 'clip.mp4'), 'utf8'), 'original');
  assert.equal(await readFile(join(downloads, 'clip (1).mp4'), 'utf8'), 'clip.mp4');
  assert.equal(await readFile(join(downloads, 'Проект.zip'), 'utf8'), 'Проект.zip');
});

test('refuses live IPC replacement and keeps a stable browser origin', async (t) => {
  const { browserPort } = await import('./profile.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const binding = await browserPort(dir, 'test', '45420');
  await binding.remember();
  assert.equal((await browserPort(dir, 'test')).port, 45420);
  await assert.rejects(browserPort(dir, 'test', '45421'), /profile-port-conflict/);
  const stop = await listen(socket, () => 'original');
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  await assert.rejects(
    listen(socket, () => 'replacement'),
    /profile-in-use/
  );
  assert.equal(await (await connect(socket))(request), 'original');
});

test('loopback admits one paired tab and revokes its file access when disconnected', async (t) => {
  const { serveBrowser } = await import('./http.mjs');
  const { WebSocket } = await import('ws');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const journal = createDiagnostics();
  const track = join(dir, 'voice.wav');
  await writeFile(track, 'voice');
  const host = await serveBrowser({
    directory: dir,
    profile: 'test',
    port: 0,
    audio: [track],
    journal,
    archives: [],
    dispatch: () => () => 'connected',
  });
  t.after(async () => {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  });
  const origin = new URL(host.url).origin;
  const token = new URL(host.link()).hash.slice(1);
  const ws = origin.replace('http:', 'ws:') + '/session';
  const pair = (key = token, source = origin) =>
    new WebSocket(ws, ['sniptale', key], { origin: source });
  const refuse = async (socket) => {
    await assert.rejects(once(socket, 'open'));
  };
  await refuse(pair('wrong'));
  await refuse(pair(token, 'https://example.org'));
  await assert.rejects(async () => host.dispatch(request), /closed/);
  const socket = pair();
  const [message] = await once(socket, 'message');
  const { id, payload } = JSON.parse(message.toString());
  await refuse(pair());
  const get = (key) =>
    fetch(origin + '/audio/voice.wav', {
      headers: { 'sec-fetch-site': 'same-origin', 'x-sniptale-session': key },
    });
  assert.equal((await get('bad')).status, 403);
  assert.equal(await (await get(payload.resource)).text(), 'voice');
  socket.send(JSON.stringify({ id, value: null }));
  const failed = await fetch(origin + '/provider/invalid', {
    headers: { 'sec-fetch-site': 'same-origin', 'x-sniptale-session': payload.resource },
  });
  assert.equal(failed.status, 502);
  const upstream = createServer((_, res) => res.writeHead(403).end('private refusal'));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => upstream.close());
  const baseUrl = 'http://127.0.0.1:' + upstream.address().port + '/api';
  const ask = once(socket, 'message');
  const refused = fetch(origin + '/provider/' + crypto.randomUUID(), {
    headers: { 'sec-fetch-site': 'same-origin', 'x-sniptale-session': payload.resource },
  });
  const [query] = await ask;
  const grant = JSON.parse(query.toString());
  assert.equal(grant.type, 'provider');
  socket.send(
    JSON.stringify({ id: grant.id, value: { baseUrl, url: baseUrl + '/speech', limit: 1024 } })
  );
  assert.equal((await refused).status, 403);
  const log = await journal.query({ type: 'diagnostics.logs', source: 'ai' }, async () => []);
  assert.deepEqual(
    log.entries.map((e) => e.message),
    ['provider-relay-failed', 'provider-http-403']
  );
  assert.ok(!JSON.stringify(log).includes('private refusal'));
  socket.close();
  await once(socket, 'close');
  await t.waitFor(() => assert.throws(() => host.dispatch(request), /closed/));
  assert.equal((await get(payload.resource)).status, 403);
  await refuse(pair(token));
  const next = pair(payload.reconnect);
  const [nextMessage] = await once(next, 'message');
  const nextPayload = JSON.parse(nextMessage.toString()).payload;
  assert.notEqual(nextPayload.resource, payload.resource);
  assert.equal((await get(payload.resource)).status, 403);
  assert.notEqual(nextPayload.reconnect, payload.reconnect);
  next.close();
  await once(next, 'close');
  await t.waitFor(() => assert.throws(() => host.dispatch(request), /closed/));
  await refuse(pair(payload.reconnect));
});

test('revokes a pending export open before the first write and removes the partial file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-export-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const gate = Promise.withResolvers();
  let writes = 0;
  let closed = false;
  const sink = outputSink(dir, async (...args) => {
    await gate.promise;
    const file = await open(...args);
    return {
      writeFile() {
        writes++;
      },
      async close() {
        await file.close();
        closed = true;
      },
    };
  });
  const route = {
    request: () => ({ postDataBuffer: () => Buffer.from('archive') }),
    fulfill: ({ status }) => status ?? 200,
    abort: () => 403,
  };
  sink.grant({ requestId: 'pending', format: 'archive' });
  const writing = sink.receive(route, '/output/pending/write');
  const closing = sink.close();
  gate.resolve();
  await closing;
  assert.notEqual(await writing, 200);
  assert.equal(writes, 0);
  assert.equal(closed, true);
  assert.deepEqual(await readdir(dir), []);
});

test('browser launch keeps tickets out of process arguments and removes private redirects', async (t) => {
  const { serveBrowser } = await import('./http.mjs');
  const { WebSocket } = await import('ws');
  const { stat } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(), 'editor-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let argument;
  const host = await serveBrowser({
    directory,
    profile: 'launch',
    port: 0,
    audio: [],
    archives: [],
    dispatch: () => () => 'connected',
    opener: (url) => {
      argument = url;
    },
  });
  const origin = new URL(host.url).origin;
  async function launch() {
    await host.present(false);
    const file = new URL(argument);
    assert.equal(file.protocol, 'file:');
    const ticket = (await readFile(file, 'utf8')).match(/#([a-f0-9]{64})/)[1];
    assert.ok(!argument.includes(ticket));
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0);
    return { file, ticket };
  }
  let pending;
  try {
    const first = await launch();
    host.link();
    await assert.rejects(stat(first.file), { code: 'ENOENT' });
    const active = await launch();
    const socket = new WebSocket(
      origin.replace('http:', 'ws:') + '/session',
      ['sniptale', active.ticket],
      { origin }
    );
    await once(socket, 'message');
    await assert.rejects(stat(active.file), { code: 'ENOENT' });
    socket.close();
    await once(socket, 'close');
    await t.waitFor(() => assert.throws(() => host.dispatch(request), /closed/));
    pending = await launch();
  } finally {
    await host.close();
  }
  await assert.rejects(stat(pending.file), { code: 'ENOENT' });
});

test('serializes competing restarts after abrupt endpoint loss', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  t.after(() => rm(dir, { recursive: true, force: true }));
  if (process.platform === 'win32') {
    await writeFile(socket, crypto.randomUUID());
  } else {
    execFileSync(process.execPath, [
      '-e',
      "require('node:net').createServer().listen(process.argv[1], () => process.exit(0))",
      socket,
    ]);
  }
  // Start both before either async endpoint probe can finish. Hold the winner until both settle.
  const starts = await Promise.allSettled([
    listen(socket, () => 'first'),
    listen(socket, () => 'second'),
  ]);
  try {
    assert.equal(starts[0].status, 'fulfilled');
    assert.equal(starts[1].status, 'rejected');
    assert.equal(starts[1].reason.message, 'profile-in-use');
    assert.equal(await (await connect(socket))(request), 'first');
  } finally {
    for (const result of starts) if (result.status === 'fulfilled') await result.value();
  }
  const retry = await listen(socket, () => 'retry');
  try {
    assert.equal(await (await connect(socket))(request), 'retry');
  } finally {
    await retry();
  }
});

test(
  'reclaims an empty Windows marker left before the instance was published',
  {
    skip: process.platform !== 'win32',
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'editor-'));
    const socket = join(dir, 'api.sock');
    t.after(() => rm(dir, { recursive: true, force: true }));
    await writeFile(socket, '');
    for (const id of ['first', 'second']) {
      const stop = await listen(socket, () => id);
      try {
        assert.equal(await (await connect(socket))(request), id);
      } finally {
        await stop();
      }
    }
  }
);

test('keeps configuration off the editing path and masks invalid secret input', async () => {
  const { readConfiguration } = await import('./service.mjs');
  await assert.rejects(readConfiguration([Buffer.from('{"apiKey":"test-only",broken}')]), {
    message: 'expected-json-on-stdin',
  });
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  let calls = 0;
  const dispatch = createDispatcher({
    active: () => true,
    execute: ({ type }) => ({ type, calls: ++calls }),
    parse() {
      throw new Error('invalid-request');
    },
    validate: () => false,
  });
  const stop = await listen(socket, dispatch);
  try {
    const client = await connect(socket);
    const input = { operation: 'list', requestId: 'same' };
    await assert.rejects(client({ type: 'ai.settings', input }), /invalid-request/);
    assert.deepEqual(await client.ai(input), { type: 'ai.settings', calls: 1 });
    assert.deepEqual(await client.ai(input), { type: 'ai.settings', calls: 2 });
    await assert.rejects(client({ type: 'review.heartbeat', input }), /invalid-request/);
    assert.deepEqual(await client.heartbeat('id', 'wait'), { type: 'review.heartbeat', calls: 3 });
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('limits IPC diagnostics to known fields and keeps service events without Gallery', async () => {
  const journal = createDiagnostics();
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const history = [];
  let active = true;
  const dispatch = createDispatcher({
    active: () => active,
    parse() {
      throw new Error('invalid-request');
    },
    validate: () => false,
    execute: async ({ type, input }) => {
      if (type === 'ai.settings') throw new Error('SECRET token');
      assert.equal(type, 'editor.diagnostics');
      if (input === 'logs')
        return [
          ...history,
          { ...history[0], message: 'SECRET' },
          { ...history[0], path: 'SECRET' },
        ];
      if (input === 'health')
        return {
          project: true,
          client: 'codex',
          delivery: 'wait',
          paused: false,
          working: false,
          queued: 2,
        };
      history.push(...input);
      return true;
    },
  });
  const stop = await listen(socket, dispatch, undefined, undefined, journal);
  try {
    const client = await connect(socket);
    journal.connected(true);
    assert.equal((await client.mcp({ type: 'diagnostics.doctor' })).session.queued, 2);
    await assert.rejects(client({ type: 'editor.diagnostics', input: 'logs' }), /invalid-request/);
    await assert.rejects(client.ai({ token: 'SECRET' }));
    await assert.rejects(client.mcp({ type: 'SECRET' }));
    await assert.rejects(client.signal('SECRET'));
    await client.signal('accepted');
    const logs = { type: 'diagnostics.logs' };
    await assert.rejects(client({ ...logs, limit: 513 }));
    const result = await client.mcp(logs);
    assert(!JSON.stringify([result, history]).includes('SECRET'));
    assert(result.entries.some((row) => row.source === 'mcp' && row.level === 'error'));
    assert.equal((await client({ ...logs, level: 'error', source: 'ai' })).entries.length, 1);
    active = false;
    journal.connected(false);
    assert.deepEqual(await client({ type: 'diagnostics.doctor' }), {
      server: true,
      browser: false,
      session: null,
    });
    assert.equal((await client({ ...logs, limit: 1 })).entries[0].message, 'disconnected');
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
test('bounds diagnostics while Gallery is unavailable', async () => {
  const journal = createDiagnostics();
  for (let i = 0; i < 600; i++) journal.record('editor', 'saved', 'info', i);
  const { entries } = await journal.query({ type: 'diagnostics.logs', limit: 512 }, () => {
    throw Error('closed');
  });
  assert.equal(entries.length, 512);
  assert.equal(entries[0].context, '88 ms');
});

import {
  trackReadRequest,
  previewFile,
  savePreview,
  previewRequest,
  readRequest,
  runSequence,
  saveFrames,
  collectFrames,
} from './requests.mjs';
import { Readable } from 'node:stream';
test('reads UTF-8 BOM from stdin and files without leaking malformed requests', async () => {
  const raw = Buffer.from('\uFEFF{"text":"Привет"}');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  try {
    const file = join(dir, 'пример.json');
    await writeFile(file, raw);
    assert.deepEqual(await readRequest(undefined, file), { text: 'Привет' });
    assert.deepEqual(await readRequest(undefined, undefined, Readable.from([raw])), {
      text: 'Привет',
    });
    await assert.rejects(readRequest('SECRET'), (e) => !e.message.includes('SECRET'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('checks every step first, chains versions and stops on a stale manual edit', async () => {
  const version = crypto.randomUUID(),
    next = crypto.randomUUID();
  const seen = [];
  const send = async (request) => {
    seen.push(request.version);
    if (seen.length > 1) throw Error('stale');
    return { version: next };
  };
  const save = { type: 'project.save' };
  await assert.rejects(runSequence(send, { version, steps: [save, { type: 'timeline.edit' }] }));
  const title = {
    type: 'title.create',
    timeDomain: 'result',
    start: 0,
    end: 1,
    text: 'A',
    fontSize: 55,
  };
  await assert.rejects(
    runSequence(send, { version, steps: [save, { type: 'edit.batch', operations: [title] }] }),
    /step:1:operation:0:font-size-fraction.*No steps applied/
  );
  assert.equal(seen.length, 0);
  await assert.rejects(runSequence(send, { version, steps: [save, save, save] }), /step:1:stale/);
  assert.deepEqual(seen, [version, next]);
});
test('splits frame budgets without changing versions or writing provider-supplied paths', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  try {
    const send = async (request) => {
      if (request.type === 'project.inspect') return { version: 'v' };
      assert.equal(request.version, 'v');
      assert.deepEqual(request.settings, { frameRate: 30 });
      if (request.times.length > 1) throw Error('frame-budget');
      return { frames: [{ png: 'YQ==', time: request.times[0] }] };
    };
    const { frames } = await saveFrames(send, '3,1,3', dir, { settings: '{"frameRate":30}' });
    await assert.rejects(saveFrames(send, '1', dir, { settings: 'bad' }), /invalid-frame-settings/);
    await assert.rejects(
      saveFrames(send, '1', dir, { source: true, settings: '{}' }),
      /invalid-request/
    );
    assert.deepEqual(
      frames.map((f) => f.time),
      [3, 1, 3]
    );
    assert.equal(await readFile(frames[0].file, 'utf8'), 'a');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('keeps file grants on the private import path and refuses stale clients', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const grants = [];
  const start = () =>
    listen(
      socket,
      createDispatcher({
        active: () => true,
        parse() {
          throw new Error('invalid-request');
        },
        validate: () => false,
        execute: async (command) => command,
      }),
      undefined,
      undefined,
      undefined,
      async (input, use) => {
        grants.push(input.path);
        return use({ key: 'grant' });
      }
    );
  let stop = await start();
  try {
    const client = await connect(socket);
    const input = { path: 'private.mp4', version: 'v' };
    await assert.rejects(client.mcp({ type: 'editor.import', ...input }), /invalid-request/);
    assert.deepEqual(await client.importVideo(input), {
      type: 'editor.import',
      version: 'v',
      file: { key: 'grant' },
    });
    await stop();
    stop = await start();
    await assert.rejects(client.importVideo(input));
    assert.deepEqual(grants, ['private.mp4']);
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('check keeps the document version and forces fresh previews without admitting paid work', () => {
  const raw = {
    type: 'timeline.edit',
    version: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    dryRun: false,
    edit: { kind: 'cut', start: 1, end: 2 },
  };
  assert.throws(() => previewRequest({ ...raw, edit: { kind: 'cut' } }), /edit.start.*edit.end/);
  const first = previewRequest(raw);
  assert.equal(first.dryRun, true);
  const addressed = { ...raw.edit, clipId: 'repeat-2' };
  assert.deepEqual(previewRequest({ ...raw, edit: addressed }).edit, addressed);
  assert.equal(first.version, raw.version);
  assert.notEqual(first.requestId, raw.requestId);
  assert.notEqual(first.requestId, previewRequest(raw).requestId);
  assert.throws(() => previewRequest({ type: 'voice.generate' }), /check-requires/);
  assert.throws(() => previewRequest({ ...raw, edit: { kind: 'cut', end: 1 } }), /edit.start/);
});

test('reads member addresses as printed by tracks objects and preserves dotted paths', () => {
  for (const time of ['0', '1.25'])
    assert.deepEqual(trackReadRequest('objects', ['background', time]), {
      type: 'tracks.read',
      catalog: { kind: 'objects', id: 'background', at: Number(time) },
    });
  for (const time of ['', ' ', 'NaN', 'Infinity', '-1'])
    assert.throws(() => trackReadRequest('objects', ['background', time]));
  for (const id of ['edits/@a.b', 'actionAudio/#signal:1']) {
    assert.deepEqual(trackReadRequest(id, []), trackReadRequest('objects', [id]));
  }
  assert.deepEqual(trackReadRequest('zoom.regions.0', []).path, ['zoom', 'regions', 0]);
});

test('live grants are limited to requested basenames and revoked on failure or completion', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const audio = [join(dir, 'voice.wav'), join(dir, 'unused.wav')];
  const media = [join(dir, 'image.png')];
  await writeFile(audio[0], 'voice');
  await writeFile(media[0], 'image');
  const clips = new Map(),
    images = new Map();
  const stop = await listen(
    socket,
    (command) => {
      const data = (
        command.type === 'voice.attach' || command.type === 'audio.import' ? clips : images
      ).get(command.file ?? command.takes[0].file);
      if (!data) throw Error('missing');
      if (command.fail) throw Error('refused');
      return data.toString();
    },
    undefined,
    undefined,
    undefined,
    undefined,
    images,
    clips
  );
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const client = await connect(socket, { audio, media });
  const input = { type: 'voice.attach', takes: [{ file: 'voice.wav' }] };
  assert.equal(await client.mcp({ type: 'audio.import', file: 'voice.wav' }), 'voice');
  assert.equal(clips.size, 0);
  await assert.rejects(client.mcp({ type: 'audio.import', file: 'private.wav' }), /missing/);
  await assert.rejects(client.mcp({ ...input, fail: true }), /refused/);
  assert.equal(clips.size, 0);
  assert.equal(await client.mcp(input), 'voice');
  assert.equal(clips.size, 0);
  assert.equal(await client({ type: 'media.import', file: 'image.png' }), 'image');
  assert.equal(images.size, 0);
  clips.set('voice.wav', Buffer.from('prior'));
  await assert.rejects(client(input), /grant-conflict/);
  assert.equal(clips.get('voice.wav').toString(), 'prior');
  await assert.rejects(client.mcp({ type: 'media.import', file: media[0] }), /missing/);
});

test('ordinary and granted imports cannot share temporary files in either admission order', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const audio = [join(dir, 'take.wav')],
    media = [join(dir, 'img.png')];
  await writeFile(audio[0], 'voice');
  await writeFile(media[0], 'image');
  const images = new Map(),
    clips = new Map();
  let entered, release;
  const stop = await listen(
    socket,
    async (command) => {
      if (command.hold) {
        entered.resolve();
        await release.promise;
      }
      return (command.type === 'voice.attach' || command.type === 'audio.import' ? clips : images)
        .size;
    },
    undefined,
    undefined,
    undefined,
    undefined,
    images,
    clips
  );
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const plain = await connect(socket),
    granted = await connect(socket, { audio, media });
  for (const input of [
    { type: 'voice.attach', takes: [{ file: 'take.wav' }] },
    { type: 'media.import', file: 'img.png' },
  ]) {
    for (const [first, second, count] of [
      [plain, granted, 0],
      [granted, plain, 1],
    ]) {
      entered = Promise.withResolvers();
      release = Promise.withResolvers();
      const pending = first.mcp({ ...input, hold: true });
      await entered.promise;
      try {
        await assert.rejects(second(input), /grant-conflict/);
      } finally {
        release.resolve();
        assert.equal(await pending, count);
      }
      assert.equal(await granted(input), 1);
      assert.equal(await plain(input), 0);
    }
  }
});

test('the project endpoint rejects remote input before it reaches the editor', async () => {
  const { projectRequests } = await import('./project-clients.mjs');
  let calls = 0;
  const submit = projectRequests(() => {
    calls++;
  });
  for (const type of ['move', 'down', 'up', 'text', 'press', 'release', 'resize', 'evaluate']) {
    await assert.rejects(submit({ type, x: 0.25, y: 0.5, key: 'Control' }));
  }
  assert.equal(calls, 0);
});

test('viewer redirects never store the session key and expire on use or shutdown', async (t) => {
  const { viewerAccess } = await import('./http.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'viewer-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const access = viewerAccess(directory, (url) => new URL(url));
  const onceOnly = access.ticket();
  assert.notEqual(onceOnly, access.key);
  assert.equal(access.redeem(onceOnly), true);
  assert.equal(access.redeem(onceOnly), false);
  const launch = () => access.present('http://127.0.0.1:41419/?managed');
  try {
    const file = launch();
    const body = await readFile(file, 'utf8');
    assert.ok(!body.includes(access.key));
    const ticket = body.match(/#([a-f0-9]{64})/)[1];
    assert.equal(access.redeem(ticket), true);
    assert.equal(access.redeem(ticket), false);
    await assert.rejects(readFile(file), { code: 'ENOENT' });
    launch();
  } finally {
    access.close();
  }
  assert.deepEqual(await readdir(directory), []);
});

test('assigns ordinary IDs, preserves paid requests and waits for the same export job', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  let checks = 0;
  const stop = await listen(socket, (command) =>
    command.type === 'export.status'
      ? { state: ++checks === 1 ? 'running' : 'ready', jobId: command.jobId }
      : command
  );
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const send = await connect(socket);
  const a = await send.mcp({ type: 'text.create' });
  assert.match(a.requestId, /^[a-f0-9-]{36}$/);
  assert.notEqual((await send({ type: 'text.create' })).requestId, a.requestId);
  assert.deepEqual(await send(a), a);
  assert.equal((await send({ type: 'voice.generate' })).requestId, undefined);
  assert.deepEqual(await send.mcp({ type: 'export.status', jobId: 'same', waitMs: 1500 }), {
    state: 'ready',
    jobId: 'same',
  });
});

test('the media shortcut forwards only the attached CLI owner', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const path = join(dir, 'image.png');
  await writeFile(path, 'image');
  const connectionId = crypto.randomUUID();
  const thread = crypto.randomUUID();
  const previous = process.env.CODEX_THREAD_ID;
  const stop = await listen(
    socket,
    (cmd, owner) => {
      if (cmd.type === 'project.list') return { active: 'p', version: 'v' };
      if (cmd.type === 'media.import') return owner ?? 'unbound';
      return { connectionId, paused: false };
    },
    undefined,
    undefined,
    undefined,
    undefined,
    new Map(),
    new Map(),
    { queue: () => undefined }
  );
  t.after(async () => {
    if (previous === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = previous;
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const client = await connect(socket);
  process.env.CODEX_THREAD_ID = thread;
  await client.desktop('session.attach');
  const input = { path, target: 'background', version: 'v' };
  assert.equal(await client.media(input), connectionId);
  process.env.CODEX_THREAD_ID = crypto.randomUUID();
  assert.equal(await client.media(input), 'unbound');
});

test('guide combines startup and client grants without listing temporary imports', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const clips = new Map([['theme%20song.wav', Buffer.from('music')]]);
  const stop = await listen(
    socket,
    () => {},
    undefined,
    undefined,
    undefined,
    undefined,
    new Map(),
    clips
  );
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const catalog = () => [];
  const plain = await connect(socket, { catalog });
  const granted = await connect(socket, { catalog, audio: [join(dir, 'take.wav')] });
  clips.set('temporary.wav', Buffer.from('other'));
  assert.deepEqual((await plain.mcp({ type: 'editor.guide' })).audio, ['theme song.wav']);
  assert.deepEqual((await granted.mcp({ type: 'editor.guide' })).audio, [
    'theme song.wav',
    'take.wav',
  ]);
});

test('reads only opaque preview resources through the current session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const uri = 'sniptale://preview/' + crypto.randomUUID();
  let active = true;
  const calls = [];
  const stop = await listen(
    socket,
    setup(
      (command) => {
        calls.push(command);
        return { uri, mimeType: 'audio/wav', blob: 'YQ==' };
      },
      () => active
    )
  );
  try {
    const client = await connect(socket);
    for (const input of ['file:///private', uri + '/..', { uri }, 'sniptale://preview/name'])
      await assert.rejects(client.preview(input), /unknown-resource/);
    assert.deepEqual(calls, []);
    assert.equal((await client.mcp.preview(uri)).blob, 'YQ==');
    assert.deepEqual(calls, [{ type: 'preview.read', input: uri }]);
    active = false;
    await assert.rejects(client.preview(uri), /closed/);
    assert.equal(calls.length, 1);
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
test('requests music beats at a file offset without accepting file inputs', () => {
  const id = 'audio/music/@song';
  assert.deepEqual(trackReadRequest('beats', [id, '1.25']), {
    type: 'tracks.read',
    catalog: { kind: 'beats', id, start: 1.25 },
  });
  assert.deepEqual(trackReadRequest('beats', [id]).catalog, { kind: 'beats', id });
  for (const extra of [[], [id, '-1'], [id, 'song.wav'], [id, '1', '2']])
    assert.throws(() => trackReadRequest('beats', extra));
});

test('MCP frame batches retain the requested clock and order and stop on stale or oversized reads', async () => {
  const version = crypto.randomUUID();
  const settings = { frameRate: 30, frameRateMode: 'constant' };
  const request = { type: 'frames.render', times: [13, 14, 13], version, settings };
  const send = async (input) => {
    assert.equal(input.version, version);
    assert.deepEqual(input.settings, settings);
    if (input.times.length > 1) throw Error('frame-budget');
    return { version, fps: 30, frames: [{ time: input.times[0], png: 'YQ==' }] };
  };
  const result = await collectFrames(send, request);
  assert.deepEqual(
    result.frames.map((f) => f.time),
    request.times
  );
  await assert.rejects(
    collectFrames(async (input) => {
      if (input.times[0] === 14) throw Error('stale');
      return send(input);
    }, request),
    /stale/
  );
  await assert.rejects(
    collectFrames(async () => {
      throw Error('frame-budget');
    }, request),
    /frame-budget/
  );
  const large = 'A'.repeat(22 * 2 ** 20);
  await assert.rejects(
    collectFrames(async (input) => {
      const response = await send(input);
      response.frames[0].png = large;
      return response;
    }, request),
    /frame-budget/
  );
  await assert.rejects(
    collectFrames(async (input) => {
      const response = await send(input);
      return { ...response, fps: input.times[0] === 14 ? 60 : 30 };
    }, request),
    /stale/
  );
});

test('refuses a replaced video grant and admits an explicit retry', async (t) => {
  const { loadImages } = await import('./service.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'card-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'a.mp4');
  const size = 1024 * 1024;
  await writeFile(path, Buffer.alloc(size + 1, 7));
  const first = (await loadImages([path])).get('a.mp4');
  t.after(() => first.close());
  const part = await first.part('0');
  assert.equal(part.body.length, size);
  assert.equal(part.headers['x-sniptale-size'], String(size + 1));
  assert.equal((await first.part(String(size))).body[0], 7);
  for (const offset of ['-1', '1', String(size * 2), '', '01'])
    await assert.rejects(first.part(offset));
  await writeFile(path, 'changed');
  await assert.rejects(first.part('0'));
  const next = (await loadImages([path])).get('a.mp4');
  t.after(() => next.close());
  assert.equal((await next.part('0')).body.toString(), 'changed');
  await next.close();
  await assert.rejects(next.part('0'));
});

test('samples the full presentation independently of edit and source time', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'frames-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const timeline = { duration: 52 };
  const send = async (request) =>
    request.type === 'project.inspect'
      ? { version: 'v', duration: 16, resultDuration: 12, frameTimeline: timeline }
      : { frames: request.times.map((time) => ({ time, png: 'YQ==' })) };
  const times = async (source) =>
    (await saveFrames(send, undefined, dir, { sample: 2, source })).frames.map(
      (frame) => frame.time
    );
  assert.deepEqual(await times(false), [13, 39]);
  assert.deepEqual(await times(true), [4, 12]);
  timeline.error = 'indexing';
  await assert.rejects(times(false), /indexing/);
  assert.deepEqual(await times(true), [4, 12]);
});

test('waits for the exact preview, preserves async calls and cancels only the active job', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const version = crypto.randomUUID();
  const calls = [];
  const abort = new AbortController();
  const stop = await listen(socket, (command) => {
    calls.push(command);
    if (command.type === 'preview.range') {
      if (command.start === 5) throw Error('busy');
      if (command.start === 3) abort.abort();
      return { jobId: command.requestId, state: 'running', version };
    }
    return {
      jobId: command.jobId,
      state: command.type === 'export.cancel' ? 'cancelled' : 'ready',
      version,
    };
  });
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const send = await connect(socket);
  const request = { type: 'preview.range', version, start: 0, end: 4, mode: 'audio' };
  assert.equal((await send(request)).state, 'running');
  assert.equal(calls.length, 1);
  const ready = await send.mcp({ ...request, waitMs: 2000 });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.jobId, calls[1].requestId);
  assert.equal(calls[2].jobId, ready.jobId);
  await assert.rejects(send({ ...request, waitMs: 2000, start: 5, end: 6 }), /busy/);
  assert.equal(calls.length, 4);
  await assert.rejects(send.mcp({ ...request, waitMs: 2000, start: 3 }, abort.signal), /cancelled/);
  assert.equal(calls.at(-1).type, 'export.cancel');
  assert.equal(calls.at(-1).jobId, calls.at(-2).requestId);
});

test('publishes a complete CLI preview once, without touching files on refusal or cancellation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'sound.wav');
  const version = crypto.randomUUID();
  const request = { from: '1', to: '2', source: true };
  const preview = {
    uri: 'sniptale://preview/' + crypto.randomUUID(),
    bytes: 1,
    mimeType: 'audio/wav',
  };
  const calls = [];
  const send = async (input) => {
    calls.push(input);
    if (input.type === 'project.inspect') return { version };
    return { state: 'ready', version, jobId: input.requestId, preview };
  };
  send.preview = async (uri) => ({ uri, mimeType: 'audio/wav', blob: 'YQ==' });
  await assert.rejects(previewFile(send, 'video', file, request), /source-requires-audio/);
  await assert.rejects(previewFile(send, 'audio', file, { ...request, to: '12' }), /invalid-range/);
  assert.equal(calls.length, 0);
  await assert.rejects(
    savePreview(send, { state: 'running', jobId: 'pending' }, file),
    /preview-running/
  );
  await assert.rejects(savePreview(send, { state: 'failed', error: 'stale' }, file), /stale/);
  await assert.rejects(
    savePreview(send, { state: 'ready', preview: { ...preview, bytes: 2 } }, file),
    /invalid-preview/
  );
  await assert.rejects(
    savePreview(send, { state: 'ready', preview }, file, AbortSignal.abort()),
    /abort/i
  );
  assert.deepEqual(await readdir(dir), []);
  const result = await previewFile(send, 'audio', file, request);
  assert.equal(result.file, file);
  assert.equal(calls[1].version, version);
  assert.equal(calls[1].timeDomain, 'source');
  assert.equal(await readFile(file, 'utf8'), 'a');
  await writeFile(file, 'keep');
  await assert.rejects(previewFile(send, 'audio', file, { ...request, version }), {
    code: 'EEXIST',
  });
  assert.equal(await readFile(file, 'utf8'), 'keep');
  assert.deepEqual(await readdir(dir), ['sound.wav']);
});

test('offers discoverable, contract-valid recipes without adding editing tools', async () => {
  const { actionHelp, compactHelp } = await import('./requests.mjs');
  const { editingToolSchemas, parseEditingRequest } =
    await import('@sniptale/runtime-contracts/video/editing');
  const tools = editingToolSchemas();
  const index = actionHelp(tools, 'index');
  assert.deepEqual(
    index.map((item) => item.name),
    tools.map((tool) => tool.name)
  );
  const version = crypto.randomUUID();
  const check = (request) =>
    parseEditingRequest({ ...request, version, requestId: crypto.randomUUID() });
  for (const name of ['return', 'group', 'budget']) {
    const recipe = actionHelp(tools, name);
    assert.ok(index.some((item) => item.recipes?.includes(name)));
    assert.deepEqual(JSON.parse(compactHelp(recipe)), recipe);
    if (name === 'budget') {
      assert.equal(parseEditingRequest(recipe.inspect).type, 'project.inspect');
      for (const option of recipe.alternatives) assert.equal(check(option).dryRun, true);
    } else {
      const { operations } = check(recipe.example);
      if (name === 'return') {
        assert.equal(operations[0].preset, 'return');
        assert.equal(operations[1].id, '$' + operations[0].ref);
        assert.ok(
          operations[1].changes.some((c) => c.path.join('.') === 'enter.type' && c.value === 'none')
        );
      } else {
        const [shape, title, copy] = operations;
        assert.equal(title.parent.id, '$' + shape.ref);
        assert.equal(copy.id, title.parent.id);
        assert.equal(copy.group.titles[0].id, '$' + title.ref);
      }
    }
  }
  assert.throws(() => actionHelp(tools, 'unknown-example'), /unknown-tool/);
  assert.equal(actionHelp(tools, 'spatial.create').recipe, 'return');
  assert.equal(actionHelp(tools, 'title.create').recipe, 'group');
});

test('reads captured references by source window without changing document paths', () => {
  assert.deepEqual(trackReadRequest('captured', []), {
    type: 'tracks.read',
    catalog: { kind: 'captured', start: 0 },
  });
  assert.deepEqual(trackReadRequest('captured', ['16.5']), {
    type: 'tracks.read',
    catalog: { kind: 'captured', start: 16.5 },
  });
  for (const args of [[''], ['-1'], ['a'], ['1', '2']])
    assert.throws(() => trackReadRequest('captured', args), /invalid-input/);
});

test('routes editing tasks to available commands and checks the interaction example', async () => {
  const { actionHelp, compactHelp, previewRequest } = await import('./requests.mjs');
  const { editingToolSchemas } = await import('@sniptale/runtime-contracts/video/editing');
  const tools = editingToolSchemas();
  const index = actionHelp(tools, 'index');
  const topics = index.find((item) => item.name === 'tracks.read').topics;
  assert.ok(topics?.click);
  assert.ok(!JSON.stringify(index).includes('tap1'));
  for (const [topic, words] of Object.entries({
    click: ['tap', 'key', 'typing', 'cursor', 'clickAnimations'],
    follow: ['follow cursor'],
    filter: ['color', 'header'],
    webcam: ['split screen'],
    mute: ['volume'],
    comment: ['note'],
  })) {
    const route = actionHelp(tools, topic);
    assert.deepEqual(JSON.parse(compactHelp(route)), route);
    for (const word of words) assert.deepEqual(actionHelp(tools, word), route, word);
  }
  for (const name of Object.keys(topics)) {
    const route = actionHelp(tools, name);
    assert.equal(route.use, topics[name]);
    for (const [tool, actions] of Object.entries(route.tools)) {
      const current = index.find((item) => item.name === tool);
      assert.ok(current, tool);
      for (const action of actions) assert.ok(current.actions.includes(action), action);
    }
    if (route.example) {
      const request = previewRequest({ ...route.example, version: crypto.randomUUID() });
      assert.equal(request.dryRun, true);
    }
  }
  const restricted = tools.filter((item) => item.name !== 'edit.batch');
  assert.throws(() => actionHelp(restricted, 'click'), /unknown-tool/);
  assert.throws(() => actionHelp(tools, 'constructor'), /unknown-tool/);
  assert.equal(actionHelp(tools, 'track.patch').topic, 'click');
  assert.equal(actionHelp(tools, 'title.create').recipe, 'group');
});

test('checks layout inputs before a sequence and preserves replay identity after expansion', async () => {
  const { actionHelp } = await import('./requests.mjs');
  const { editingToolSchemas, parseEditingRequest } =
    await import('@sniptale/runtime-contracts/video/editing');
  const { default: Ajv } = await import('ajv/dist/2020.js');
  const tools = editingToolSchemas();
  const version = crypto.randomUUID();
  const { recipe } = actionHelp(tools, 'rows').example;
  const step = { type: 'edit.batch', recipe };
  const command = { ...step, version, requestId: crypto.randomUUID() };
  const bad = structuredClone(step);
  bad.recipe.groups[0].rows[1].color = '#12xxxx';
  assert.throws(() => previewRequest({ ...bad, version }), /recipe.groups.0.rows.1.color/);
  const sent = [];
  const send = async (request) => {
    sent.push(request);
    return { version };
  };
  await assert.rejects(
    runSequence(send, { version, steps: [{ type: 'project.save' }, bad] }),
    /step:1:invalid-request:recipe.groups.0.rows.1.color/
  );
  assert.equal(sent.length, 0);
  await runSequence(send, { version, steps: [step] });
  const canonical = parseEditingRequest(command);
  assert.deepEqual(parseEditingRequest(sent[0]).operations, canonical.operations);
  assert.deepEqual(parseEditingRequest(previewRequest(command)).operations, canonical.operations);
  for (const mcp of [true, false]) {
    const schema = editingToolSchemas(false, mcp).find((t) => t.name === 'edit.batch').inputSchema;
    const valid = new Ajv({ strict: false, validateFormats: false }).compile(schema);
    assert.ok(valid({ version, recipe }));
    assert.ok(valid({ version, operations: canonical.operations }));
    assert.ok(!valid({ version, recipe, operations: [] }));
    assert.ok(!valid({ version }));
    assert.ok(!valid({ version, recipe: bad.recipe }));
    assert.ok(!valid({ version, operations: [{ ...canonical.operations[0], color: '#xyxyxy' }] }));
  }
  let session = 'original';
  let calls = 0;
  const dispatch = createDispatcher({
    execute: async (value) => {
      calls++;
      assert.deepEqual(value, canonical);
      return { version };
    },
    active: () => session,
    parse: parseEditingRequest,
    validate: () => true,
  });
  assert.deepEqual(await dispatch(command), await dispatch(structuredClone(command)));
  const changed = structuredClone(command);
  changed.recipe.groups[0].rows[0].text = 'Different';
  await assert.rejects(dispatch(changed), /request-conflict/);
  session = 'reopened';
  await assert.rejects(dispatch(command), /closed/);
  assert.equal(calls, 1);
});

test('describeRates reads separate speed preset metadata, leaves edits.rate open, and fails closed', async () => {
  const { describeFields, describeRates } = await import('./requests.mjs');
  const { editingToolSchemas, parseEditingRequest } =
    await import('@sniptale/runtime-contracts/video/editing');
  const { describeEditorTracks } = await import('../../tooling/release/package/editor-tracks.mjs');
  const { default: Ajv } = await import('ajv/dist/2020.js');

  const legacyTypesOnly = [
    { type: 'ReviewDocument', fields: { edits: { ref: 1, optional: false, description: '' } } },
    { type: 'ReviewEdit[]', items: 2 },
    { type: 'ReviewEdit', fields: { rate: { ref: 3, optional: false, description: '' } } },
    { type: '0.5 | 2', values: [0.5, 2] },
  ];

  for (const badModel of [
    null,
    undefined,
    legacyTypesOnly,
    { types: legacyTypesOnly },
    { types: legacyTypesOnly, commands: {} },
    { types: legacyTypesOnly, commands: { speed: {} } },
    { types: legacyTypesOnly, commands: { speed: { rates: [] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: ['2', 4] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: [Number.NaN, 2] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: [Number.POSITIVE_INFINITY, 2] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: [0, 2] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: [-0.5, 2] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: [2, 2] } } },
    { types: legacyTypesOnly, commands: { speed: { rates: 'not-an-array' } } },
  ]) {
    assert.throws(() => describeRates(editingToolSchemas(), badModel), /missing-speed-rates/);
  }

  const model = describeEditorTracks();
  assert.deepEqual(describeFields(model, 'edits.rate'), [
    { type: 'number', values: undefined, additional: undefined, fields: undefined },
  ]);
  const tools = describeRates(editingToolSchemas(), model);
  const version = crypto.randomUUID();
  const timelineSchema = tools.find((t) => t.name === 'timeline.edit').inputSchema;
  const batchSchema = tools.find((t) => t.name === 'edit.batch').inputSchema;
  const ajv = new Ajv({ strict: false, validateFormats: false });
  const validateTimeline = ajv.compile(timelineSchema);
  const validateBatch = ajv.compile(batchSchema);

  const validEdit = { kind: 'speed', start: 0, end: 2, rate: 1.5, audio: 'speed' };
  const nonEnumEdit = { kind: 'speed', start: 0, end: 2, rate: 1.3, audio: 'speed' };
  const invalidZeroEdit = { kind: 'speed', start: 0, end: 2, rate: 0, audio: 'speed' };

  assert.ok(validateTimeline({ version, edit: validEdit }));
  assert.ok(!validateTimeline({ version, edit: nonEnumEdit }));
  assert.ok(!validateTimeline({ version, edit: invalidZeroEdit }));

  assert.ok(validateBatch({ version, timeline: [validEdit], operations: [] }));
  assert.ok(!validateBatch({ version, timeline: [nonEnumEdit], operations: [] }));
  assert.ok(!validateBatch({ version, timeline: [invalidZeroEdit], operations: [] }));

  // Runtime contracts and CLI previewRequest keep continuous positive rate validation.
  assert.equal(previewRequest({ type: 'timeline.edit', version, edit: validEdit }).edit.rate, 1.5);
  assert.equal(
    previewRequest({ type: 'timeline.edit', version, edit: nonEnumEdit }).edit.rate,
    1.3
  );
  assert.throws(
    () => previewRequest({ type: 'timeline.edit', version, edit: invalidZeroEdit }),
    /edit\.rate/
  );
  assert.equal(
    parseEditingRequest({
      type: 'timeline.edit',
      version,
      requestId: crypto.randomUUID(),
      edit: nonEnumEdit,
    }).edit.rate,
    1.3
  );
  assert.throws(
    () =>
      parseEditingRequest({
        type: 'timeline.edit',
        version,
        requestId: crypto.randomUUID(),
        edit: invalidZeroEdit,
      }),
    /invalid-request/
  );
});

test('every declared guide field resolves in ReviewDocument and routes every root field', async () => {
  const { actionHelp, describeFields } = await import('./requests.mjs');
  const { editingToolSchemas } = await import('@sniptale/runtime-contracts/video/editing');
  const { describeEditorTracks } = await import('../../tooling/release/package/editor-tracks.mjs');

  const types = describeEditorTracks();
  const tools = editingToolSchemas();
  const index = actionHelp(tools, 'index');
  const topics = index.find((item) => item.name === 'tracks.read').topics;
  const roots = new Set(Object.keys(describeFields(types, '', true)[0].fields));

  for (const topic of Object.keys(topics)) {
    const route = actionHelp(tools, topic);
    for (const field of Object.values(route.fields).flat()) {
      const nodes = describeFields(types, field, true);
      assert.ok(nodes.length > 0, topic + ' missing field ' + field);
      roots.delete(field.split('.')[0]);
    }
  }
  assert.deepEqual([...roots], [], 'Missing track routes: ' + [...roots].join(', '));

  const timing = actionHelp(tools, 'timing');
  assert.deepEqual(timing.fields.special, ['edits', 'sequence.tracks.clips']);
  for (const query of ['edits', 'sequence', 'sequence.tracks.clips', 'clips']) {
    assert.deepEqual(actionHelp(tools, query), timing, query);
  }
  assert.ok(describeFields(types, 'edits', true).length > 0);
  const clipFields = describeFields(types, 'sequence.tracks.clips', true)[0].fields;
  assert.ok(clipFields.id && clipFields.rate);
  assert.throws(
    () => describeFields(types, 'clips', true),
    /unknown-field:clips available: .*sequence.*edits/
  );
});
