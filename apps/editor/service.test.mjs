import { createDiagnostics } from './diagnostics.mjs';
import { createServer, request as ipcRequest } from 'node:http';
import { createHash } from 'node:crypto';
import { Socket } from 'node:net';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, open, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchEditorBrowser, outputSink } from './browser.mjs';
import { connect, listen, createDispatcher } from './service.mjs';
import { bindReviewClient } from './wake.mjs';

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

function endpoint(socket, instance) {
  return process.platform === 'win32'
    ? '\\\\.\\pipe\\sniptale-' + createHash('sha256').update(instance).digest('hex')
    : socket;
}

async function exchange(socketPath, path, headers, input) {
  const req = ipcRequest({ socketPath, path, headers, method: headers ? 'POST' : 'GET' });
  const response = once(req, 'response');
  req.end(JSON.stringify(input));
  const [stream] = await response;
  const parts = [];
  for await (const part of stream) parts.push(part);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

test('requires a supported Editor API before commands, grants and private routes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  let calls = 0;
  const dispatch = (command) => (command.type ? ++calls : null);
  const journal = createDiagnostics({ buildId: 'b'.repeat(64), version: '4.3.2', protocol: 1 });
  let stop;
  t.after(async () => {
    await stop?.();
    await rm(dir, { recursive: true, force: true });
  });
  stop = await listen(socket, dispatch, undefined, undefined, journal, dispatch, new Map());
  const instance =
    process.platform === 'win32'
      ? await readFile(socket, 'utf8')
      : (await exchange(socket, '/session')).value;
  const send = (path, headers, input) => exchange(endpoint(socket, instance), path, headers, input);
  const identity = { 'x-sniptale-instance': instance };
  const verified = { ...identity, 'x-sniptale-editor-api': '1' };
  assert.deepEqual(await send('/editor-api', { 'x-sniptale-editor-api': '1' }), {
    error: 'closed',
  });
  assert.deepEqual(await send('/editor-api', verified), {
    value: { instance, editorApiVersion: 1 },
  });
  for (const header of [undefined, '2', '01', '1, 2']) {
    const headers = header ? { ...identity, 'x-sniptale-editor-api': header } : identity;
    for (const path of [
      '/',
      '/mcp',
      '/grant',
      '/mcp-grant',
      '/audio-grants',
      '/media',
      '/import',
      '/preview',
      '/desktop',
      '/heartbeat',
      '/ticket',
      '/url',
      '/ai',
      '/show',
      '/settings',
      '/signal',
    ])
      assert.deepEqual(await send(path, headers, request), { error: 'incompatible-editor-api' });
    const doctor = await send('/', headers, { type: 'diagnostics.doctor' });
    assert.equal(doctor.value.server, true);
    assert.equal(doctor.value.editorApiVersion, header ? 1 : undefined);
    assert.deepEqual(
      await send('/mcp', headers, { type: 'diagnostics.doctor', path: 'unexpected' }),
      {
        error: 'invalid-request',
      }
    );
    assert.equal(
      (await send('/mcp', headers, { type: 'diagnostics.logs' })).value.entries.length,
      1
    );
  }
  assert.equal(calls, 0);
  // The earlier v1 client already sends an explicit version on each working request.
  assert.deepEqual(await send('/', verified, request), { value: 1 });
});

test('pins Editor API proof to the IPC connection and requires a complete legacy doctor', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const instance = crypto.randomUUID();
  if (process.platform === 'win32') await writeFile(socket, instance);
  const accepted = { instance, editorApiVersion: 1 };
  const health = { server: true, browser: false, session: null, buildId: 'f'.repeat(64) };
  const legacy = { ...health, packageVersion: '5.6.7', editorApiVersion: 1 };
  let probe,
    doctor = legacy;
  const seen = [];
  const checked = new WeakSet();
  const server = createServer(async (req, res) => {
    const reply = (value) => res.end(JSON.stringify({ value }));
    const refuse = () => res.writeHead(400).end(JSON.stringify({ error: 'invalid-request' }));
    if (req.url === '/session') return reply(instance);
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts).toString('utf8');
    assert.equal(req.headers['x-sniptale-instance'], instance);
    assert.equal(req.headers['x-sniptale-editor-api'], '1');
    if (req.url === '/editor-api') {
      assert.equal(body, '');
      assert.equal(req.headers['x-sniptale-thread'], undefined);
      if (!probe) return refuse();
      if (probe === 'disconnect') res.setHeader('connection', 'close');
      checked.add(req.socket);
      return reply(probe === 'disconnect' ? accepted : probe);
    }
    if (['/', '/mcp'].includes(req.url) && JSON.parse(body).type === 'diagnostics.doctor') {
      assert.deepEqual(JSON.parse(body), { type: 'diagnostics.doctor' });
      if (!doctor) return refuse();
      checked.add(req.socket);
      return reply(doctor);
    }
    seen.push({ path: req.url, body, checked: checked.has(req.socket) });
    return reply(true);
  });
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  server.listen(endpoint(socket, instance));
  await once(server, 'listening');
  const client = await connect(socket, { media: [join(dir, 'private.png')] });
  const grant = { type: 'media.import', file: 'private.png' };
  const incompatible = { message: 'incompatible-editor-api' };
  await assert.rejects(
    client.mcp({ type: 'diagnostics.doctor', path: 'unexpected' }),
    /invalid-request/
  );
  for (doctor of [
    undefined,
    health,
    { ...health, editorApiVersion: 1 },
    { ...legacy, server: false },
    { ...legacy, editorApiVersion: 2 },
    { ...legacy, editorApiVersion: '1' },
    { ...legacy, extra: true },
  ]) {
    await assert.rejects(client(request), incompatible);
    await assert.rejects(client.mcp(grant), incompatible);
  }
  doctor = health;
  for (const send of [client, client.mcp])
    assert.deepEqual(await send({ type: 'diagnostics.doctor' }), health);
  doctor = legacy;
  for (probe of [
    {},
    { ...accepted, instance: crypto.randomUUID() },
    { ...accepted, editorApiVersion: 2 },
  ]) {
    await assert.rejects(client.importVideo({ path: 'private' }), incompatible);
    await assert.rejects(client.preview('private'), incompatible);
    await assert.rejects(client.ai({ token: 'private' }), incompatible);
    await assert.rejects(client.mcp(request), incompatible);
  }
  for (const send of [client, client.mcp]) {
    let adapterCalls = 0;
    probe = { ...accepted, editorApiVersion: 2 };
    const binding = bindReviewClient(send, {}, null, undefined, () => ({
      attach() {
        adapterCalls++;
        probe = { ...accepted, editorApiVersion: 2 };
        return 'idle';
      },
      detach() {
        adapterCalls++;
      },
    }));
    const attach = { type: 'review.attach', requestId: 'attach', client: 'codex' };
    await assert.rejects(binding.invoke(attach), incompatible);
    assert.equal(adapterCalls, 0);
    probe = accepted;
    await assert.rejects(binding.invoke(attach), incompatible);
    assert.equal(adapterCalls, 2);
    binding.close();
  }
  probe = 'disconnect';
  await assert.rejects(client(grant), /closed/);
  assert.deepEqual(seen, []);
  probe = undefined;
  assert.equal(await client(request), true);
  assert.equal(await client.mcp(request), true);
  probe = accepted;
  assert.equal(await client(grant), true);
  assert.equal(await client.mcp(grant), true);
  assert.deepEqual(
    seen.map((row) => row.path),
    ['/', '/mcp', '/grant', '/mcp-grant']
  );
  assert(seen.every((row) => row.checked));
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

test('CLI and MCP discover approved direct speech and share one private paid request', async (t) => {
  const { actionHelp, runSequence } = await import('./requests.mjs');
  const { editingToolSchemas, parseEditingRequest } =
    await import('@sniptale/runtime-contracts/video/editing');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const received = [];
  const version = crypto.randomUUID();
  const selection = {
    approvedDestination: 'sha256:' + 'b'.repeat(64),
    approvedModelCode: 'model',
    approvedProviderId: crypto.randomUUID(),
    modelId: crypto.randomUUID(),
  };
  const dispatch = createDispatcher({
    active: () => true,
    parse: parseEditingRequest,
    validate: () => true,
    execute: async (command) => {
      if (command.type === 'editor.diagnostics') return [];
      received.push(command);
      return { ids: ['take-1', 'take-2'], dirty: false, version: crypto.randomUUID() };
    },
  });
  const stop = await listen(socket, dispatch, undefined, undefined, createDiagnostics());
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const cli = await connect(socket, { catalog: () => editingToolSchemas(false, true) });
  const tools = editingToolSchemas();
  const recipe = actionHelp(tools, 'narration');
  const indexed = actionHelp(tools, 'index').find((entry) => entry.name === 'voice.generate');
  assert.equal(indexed.paid, true);
  assert(indexed.recipes.includes('narration'));
  const guide = await cli.mcp({ type: 'editor.guide', action: 'narration' });
  assert.deepEqual(JSON.parse(guide.guide), recipe);
  const draft = { ...recipe.example.draft, instructions: 'Private direction', speed: 0.8 };
  for (const [send, retry] of [
    [cli, cli.mcp],
    [cli.mcp, cli],
  ]) {
    const input = {
      ...recipe.example,
      draft,
      version,
      selection,
      requestId: crypto.randomUUID(),
      muteSource: true,
      volume: 0.8,
    };
    for (const invalid of [
      { requestId: undefined },
      { version: undefined },
      { selection: undefined },
      { selection: { ...selection, apiKey: 'secret' } },
      { textId: 'cue' },
      { draft: { ...draft, generateRemaining: 1 } },
      { draft: { ...draft, reuseRequestId: input.requestId } },
    ])
      await assert.rejects(send({ ...input, ...invalid }), /invalid-request/);
    const receipt = await send(input);
    assert.deepEqual(received.at(-1), input);
    assert.deepEqual(await retry(input), receipt);
    await assert.rejects(retry({ ...input, draft: { ...draft, at: 4 } }), /request-conflict/);
  }
  assert.equal(received.length, 2);
  const step = { type: 'voice.generate', draft: { text: 'Single', at: 0 }, selection };
  await assert.rejects(runSequence(cli, { version, steps: [step] }), /invalid-step:0/);
  await runSequence(cli, { version, steps: [{ ...step, requestId: crypto.randomUUID() }] });
  assert.equal(received.length, 3);
  assert.deepEqual(received[2].draft, step.draft);
  const logs = await cli.mcp({ type: 'diagnostics.logs' });
  assert(logs.entries.some((row) => row.message === 'voice.generate'));
  assert.doesNotMatch(JSON.stringify(logs), /Open settings|Private direction|secret/);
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
  // Linux Chromium uses the process locale to convert non-ASCII download names.
  if (process.platform === 'linux') {
    const locale = process.env.LC_ALL;
    process.env.LC_ALL = 'C.UTF-8';
    t.after(() => {
      if (locale === undefined) delete process.env.LC_ALL;
      else process.env.LC_ALL = locale;
    });
  }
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
test('reports the build of the running service without reading the current package again', async () => {
  const buildId = 'f'.repeat(64);
  const journal = createDiagnostics({ buildId, version: '4.3.2', protocol: 1 });
  const result = await journal.query({ type: 'diagnostics.doctor' }, async () => null);
  assert.deepEqual(result, { server: true, browser: false, session: null, buildId });
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const stop = await listen(socket, async () => null, undefined, undefined, journal);
  try {
    const client = await connect(socket);
    for (const send of [client, client.mcp]) {
      assert.deepEqual(await send({ type: 'diagnostics.doctor' }), {
        ...result,
        packageVersion: '4.3.2',
        editorApiVersion: 1,
      });
    }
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

async function exportClients(t, result) {
  const { editingToolSchemas, editorTools, parseEditingRequest } =
    await import('@sniptale/runtime-contracts/video/editing');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const received = [];
  const dispatch = createDispatcher({
    active: () => true,
    parse: parseEditingRequest,
    validate: (command, value) =>
      editorTools.find((tool) => tool.name === command.type).output.safeParse(value).success,
    execute: async (command) => {
      received.push(command);
      if (command.type === 'export.capabilities') return { version: command.version, ...result };
      return { jobId: command.requestId, version: command.version, ...result };
    },
  });
  const stop = await listen(socket, dispatch);
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const cli = await connect(socket, { catalog: () => editingToolSchemas(false, true) });
  return { cli, received, tools: editingToolSchemas() };
}

test('CLI and MCP discover saved export profiles without a job, file or grant', async (t) => {
  const { actionHelp } = await import('./requests.mjs');
  const providers = [
    {
      provider: 'browser',
      status: 'available',
      profiles: [{ container: 'webm', codec: 'av1', audio: 'opus' }],
    },
    { provider: 'server', status: 'unavailable', reason: 'not-configured' },
  ];
  const { cli, received, tools } = await exportClients(t, { providers });
  const type = 'export.capabilities';
  const version = crypto.randomUUID();
  const command = { type, version };
  const recipe = actionHelp(tools, 'render');
  assert.deepEqual(recipe.inspect, { type, version: 'VERSION' });
  assert.equal(
    actionHelp(
      tools.filter((tool) => tool.name !== type),
      'render'
    ).inspect,
    undefined
  );
  const guide = await cli.mcp({ type: 'editor.guide', action: 'render' });
  assert.deepEqual(JSON.parse(guide.guide), recipe);
  assert.deepEqual(actionHelp(tools, type).inputSchema.required, ['version']);
  for (const call of [cli, cli.mcp]) {
    assert.deepEqual(await call(command), { version, providers });
    for (const extra of [
      { version: 'latest' },
      { requestId: crypto.randomUUID() },
      { waitMs: 0 },
      { file: 'clip.wav' },
      { render: { provider: 'server' } },
      { destination: 'gallery' },
    ]) {
      await assert.rejects(call({ ...command, ...extra }), /invalid-request/);
    }
  }
  assert.deepEqual(received, [command, command]);
  const stale = await exportClients(t, { providers, version: crypto.randomUUID() });
  const malformed = await exportClients(t, { providers, token: 'private' });
  for (const useMcp of [false, true]) {
    await assert.rejects((useMcp ? stale.cli.mcp : stale.cli)(command), /stale/);
    await assert.rejects((useMcp ? malformed.cli.mcp : malformed.cli)(command), /unknown-result/);
  }
});

test('shows MP4 size examples only when both commands support the filter', async () => {
  const { editingToolSchemas } = await import('@sniptale/runtime-contracts/video/editing');
  const { actionHelp } = await import('./requests.mjs');
  const tools = editingToolSchemas();
  const { local } = actionHelp(tools, 'render');
  assert.ok(local.sizeInspect && local.size);
  assert.match(local.source, /full track covers the background/);
  assert.match(local.source, /montage\.edit position/);
  assert.notEqual(local.sizeInspect.render, local.size.render);
  for (const name of ['export.capabilities', 'export.start']) {
    const older = structuredClone(tools);
    const fields = older.find((tool) => tool.name === name).inputSchema.properties;
    delete fields.render;
    if (name === 'export.capabilities') delete fields.container;
    const previous = actionHelp(older, 'render').local;
    assert.deepEqual(previous.example, local.example);
    assert.deepEqual(previous.mp4, local.mp4);
    assert.equal(previous.sizeInspect, undefined);
    assert.equal(previous.size, undefined);
  }
});

test('CLI and MCP check an MP4 size target without starting a job', async (t) => {
  const { actionHelp } = await import('./requests.mjs');
  const profile = { container: 'mp4', codec: 'avc', audio: 'aac' };
  const providers = [{ provider: 'server', status: 'available', profiles: [profile] }];
  const { cli, received, tools } = await exportClients(t, { providers });
  const { local } = actionHelp(tools, 'render');
  const guide = await cli.mcp({ type: 'editor.guide', action: 'render' });
  assert.deepEqual(JSON.parse(guide.guide).local, local);
  const type = 'export.capabilities';
  const schema = actionHelp(tools, type).inputSchema;
  assert.deepEqual(Object.keys(schema.properties).sort(), ['container', 'render', 'version']);
  assert.deepEqual(schema.required, ['version']);
  const render = { provider: 'server', codec: 'avc', preset: 'size', targetBytes: 8874171 };
  assert.deepEqual(local.sizeInspect, { type, version: 'VERSION', container: 'mp4', render });
  const version = crypto.randomUUID();
  const input = { ...local.sizeInspect, version };
  for (const send of [cli, cli.mcp]) {
    assert.deepEqual(await send(input), { version, providers });
    for (const invalid of [
      { type, version, container: 'mp4' },
      { type, version, render },
      { ...input, render: { provider: 'server', codec: 'avc', preset: 'size' } },
      { ...input, render: { ...render, preset: 'balanced' } },
      { ...input, settings: { frameRate: 30 } },
      { ...input, waitMs: 0 },
      { ...input, renderTicket: crypto.randomUUID() },
    ]) {
      await assert.rejects(send(invalid), /invalid-request/);
    }
  }
  assert.deepEqual(received, [input, input]);
});

test('CLI and MCP share one MP4 size export and reject a changed target', async (t) => {
  const { actionHelp } = await import('./requests.mjs');
  const result = { state: 'ready', progress: 1 };
  const { cli, received, tools } = await exportClients(t, result);
  const { size, sizeInspect } = actionHelp(tools, 'render').local;
  const { waitMs, ...request } = size;
  assert.equal(waitMs, 30000);
  assert.deepEqual(request, {
    type: 'export.start',
    format: 'video',
    destination: 'download',
    container: sizeInspect.container,
    render: sizeInspect.render,
    verify: true,
  });
  const version = crypto.randomUUID();
  const expected = [];
  for (const [send, retry] of [
    [cli, cli.mcp],
    [cli.mcp, cli],
  ]) {
    const requestId = crypto.randomUUID();
    const input = { ...request, version, requestId };
    const ready = await send({ ...input, waitMs });
    assert.deepEqual(ready, { jobId: requestId, version, ...result });
    assert.deepEqual(await retry({ ...input, waitMs: 0 }), ready);
    const render = { ...request.render, targetBytes: request.render.targetBytes + 1 };
    await assert.rejects(retry({ ...input, render }), /request-conflict/);
    expected.push(input);
  }
  assert.deepEqual(received, expected);
});

test('CLI and MCP share one explicit AV1 export across retries', async (t) => {
  const { actionHelp } = await import('./requests.mjs');
  const result = {
    state: 'ready',
    progress: 1,
    verification: { duration: 2, audio: true, samples: [0, 1, 1.9] },
  };
  const { cli, received, tools } = await exportClients(t, result);
  const recipe = actionHelp(tools, 'render');
  const indexed = actionHelp(tools, 'index').find((entry) => entry.name === 'export.start');
  assert.ok(indexed.recipes.includes('render'));
  const guide = await cli.mcp({ type: 'editor.guide', action: 'render' });
  assert.deepEqual(JSON.parse(guide.guide), recipe);
  const { waitMs, ...example } = recipe.example;
  assert.equal(waitMs, 30000);
  assert.equal(example.verify, true);
  assert.equal(example.container, 'webm');
  assert.deepEqual(example.render, { provider: 'browser', codec: 'av1' });
  const version = crypto.randomUUID();
  const expected = [];
  for (const [send, retry, requestId] of [
    [cli, cli.mcp, '01948aa1-1234-7000-8000-0123456789ab'],
    [cli.mcp, cli, crypto.randomUUID()],
  ]) {
    const input = { ...example, version, requestId, settings: { frameRate: 30 } };
    expected.push(input);
    const ready = await send({ ...input, waitMs });
    assert.deepEqual(ready, { jobId: requestId, version, ...result });
    assert.deepEqual(await retry({ ...input, waitMs: 0 }), ready);
    await assert.rejects(
      retry({ ...input, render: { ...input.render, codec: 'vp9' } }),
      /request-conflict/
    );
  }
  assert.deepEqual(received, expected);
});

test('CLI and MCP reject invalid render options and preserve the first refusal', async (t) => {
  const failure = { state: 'failed', progress: 0, error: 'unsupported' };
  const { cli, received } = await exportClients(t, failure);
  const version = crypto.randomUUID();
  const expected = [];
  for (const send of [cli, cli.mcp]) {
    const requestId = crypto.randomUUID();
    const start = { type: 'export.start', version, requestId, format: 'video' };
    for (const invalid of [
      { ...start, render: { preset: 'size' } },
      { ...start, render: { targetBytes: 10485760 } },
      { ...start, render: { provider: 'server', url: 'https://example.invalid' } },
      { ...start, settings: { codec: 'av1' } },
      { ...start, format: 'archive', render: {} },
      { ...start, format: 'material', material: { kind: 'frame', time: 0 }, render: {} },
      { type: 'frames.render', version, times: [0], render: { codec: 'av1' } },
    ])
      await assert.rejects(send(invalid), /invalid-request/);
    const render = { provider: 'desktop', preset: 'size', targetBytes: 10485760 };
    expected.push({ ...start, render });
    const job = await send({ ...start, render, waitMs: 30000 });
    assert.deepEqual(job, { jobId: requestId, version, ...failure });
    assert.deepEqual(await send({ ...start, render }), job);
  }
  assert.deepEqual(received, expected);
});

test('waits for one admitted export without resubmitting or cancelling it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const version = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const start = { type: 'export.start', requestId, version, format: 'video' };
  const calls = [];
  const { parseEditingRequest } = await import('@sniptale/runtime-contracts/video/editing');
  const stop = await listen(socket, (command) => {
    calls.push(parseEditingRequest(command));
    const state = command.type === 'export.start' ? 'running' : 'ready';
    return { state, jobId: requestId, version };
  });
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  const send = await connect(socket);
  await assert.rejects(send({ ...start, waitMs: 30001 }), /invalid-request/);
  const settings = { frameRate: 60, frameRateMode: 'adaptive' };
  for (const call of [send, send.mcp]) {
    await assert.rejects(call({ ...start, settings }), /unsupported-frame-rate-mode/);
    await assert.rejects(
      call({ type: 'frames.render', times: [0], version, settings }),
      /unsupported-frame-rate-mode/
    );
  }
  assert.deepEqual(calls, []);
  assert.equal((await send(start)).state, 'running');
  assert.equal((await send.mcp({ ...start, waitMs: 0 })).state, 'running');
  assert.deepEqual(await send({ ...start, waitMs: 30000 }), {
    state: 'ready',
    jobId: requestId,
    version,
  });
  assert.deepEqual(calls, [
    start,
    start,
    start,
    { type: 'export.status', jobId: requestId, waitMs: 0 },
  ]);
});

test('uses only keys in the local input format for file imports', async () => {
  const { editorInputPath } = await import('./commands.mjs');
  const { secret } = await import('./connection.mjs');
  const key = secret();
  assert.equal(editorInputPath(key), '/input/' + key);
  for (const invalid of [null, 12, [key], '', key.slice(1), key + '0', 'A'.repeat(64), key + '\n'])
    assert.throws(() => editorInputPath(invalid), /input-unavailable/);
});

test('rejects a changed export before accepting the bytes and releases the input', async (t) => {
  const { withEditorInput } = await import('./file-input.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'editor-input-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'test.txt');
  await writeFile(file, 'first');
  let opened;
  await assert.rejects(
    withEditorInput(file, 'invalid-export', async (input) => {
      opened = input;
      const bytes = await input.readFile('utf8');
      await writeFile(file, 'changed');
      return bytes;
    }),
    /invalid-export/
  );
  assert.equal(opened.fd, -1);
  assert.equal(await readFile(file, 'utf8'), 'changed');
});

test('saves only complete profile exports without replacing another writer', async (t) => {
  const { saveOutput } = await import('./requests.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const profile = join(dir, 'profile');
  await mkdir(profile);
  const out = join(dir, 'copy.webm');
  const file = join(profile, crypto.randomUUID() + '.webm');
  const job = { state: 'ready', jobId: crypto.randomUUID(), file, progress: 1 };
  const save = (change = {}, path = out) => saveOutput({}, { ...job, ...change }, path, profile);
  const bytes = Buffer.alloc(1024 * 1024 + 19, 42);
  await writeFile(file, bytes, { mode: 0o600 });
  const results = await Promise.allSettled([save(), save()]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(results.find((item) => item.status === 'rejected').reason.code, 'EEXIST');
  assert.deepEqual(await readFile(out), bytes);
  await writeFile(out, 'other');
  await assert.rejects(save(), { code: 'EEXIST' });
  assert.deepEqual(await readFile(file), bytes);
  assert.equal(await readFile(out, 'utf8'), 'other');
  const wrong = join(profile, crypto.randomUUID() + '.webm');
  if (process.platform !== 'win32') {
    await symlink(out, wrong);
    await assert.rejects(save({ file: wrong }), /invalid-export/);
  }
  for (const path of [
    out,
    join(dir, crypto.randomUUID() + '.webm'),
    join(profile, 'settings.json'),
  ])
    await assert.rejects(save({ file: path }), /invalid-export/);
  await assert.rejects(save({ state: 'failed', error: 'audio-encoder' }), /audio-encoder/);
  assert.deepEqual(await save({ state: 'running', file: undefined }), {
    ...job,
    state: 'running',
    file: undefined,
  });
  const sink = outputSink(profile);
  const route = {
    request: () => ({ postDataBuffer: () => Buffer.from('encoded') }),
    fulfill: ({ status, body }) => status ?? body,
    abort: () => 403,
  };
  sink.grant({ requestId: 'published', format: 'video', destination: 'gallery' });
  assert.equal(await sink.receive(route, '/output/published/write'), 403);
  const grant = { format: 'material', material: { kind: 'audio', scope: 'full' } };
  sink.grant({ ...grant, requestId: 'wrong' });
  assert.equal(await sink.receive(route, '/output/wrong/write'), 'ok');
  assert.equal(await sink.receive(route, '/output/wrong/mp4'), 500);
  sink.grant({ ...grant, requestId: 'right' });
  assert.equal(await sink.receive(route, '/output/right/write'), 'ok');
  const wav = await sink.receive(route, '/output/right/wav');
  const saved = await save({ file: wav }, join(dir, 'mix.wav'));
  assert.equal(await readFile(saved.file, 'utf8'), 'encoded');
  assert.equal(
    (await readdir(profile)).some((name) => name.endsWith('.part')),
    false
  );
  assert.deepEqual((await readdir(dir)).sort(), ['copy.webm', 'mix.wav', 'profile']);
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
      if (['media.import', 'montage.source', 'templates.read', 'tracks.read'].includes(cmd.type))
        return owner ?? 'unbound';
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
  for (const name of ['montage.source', 'templates.read']) {
    assert.equal(await client.desktopMcp({ name, _meta: { threadId: thread } }), connectionId);
    assert.equal(
      await client.desktopMcp({ name, _meta: { threadId: crypto.randomUUID() } }),
      'unbound'
    );
    assert.equal(client.desktopMcp({ name }), undefined);
  }
  const fonts = { name: 'tracks.read', arguments: { catalog: { kind: 'fonts' } } };
  assert.equal(await client.desktopMcp({ ...fonts, _meta: { threadId: thread } }), connectionId);
  assert.equal(
    await client.desktopMcp({ ...fonts, _meta: { threadId: crypto.randomUUID() } }),
    'unbound'
  );
  assert.equal(
    client.desktopMcp({
      name: 'tracks.read',
      arguments: { path: ['audio'] },
      _meta: { threadId: thread },
    }),
    undefined
  );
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

test('waits for the admitted project after local navigation and forwards its owner', async (t) => {
  const { executeEditing, openedProject, waitForProject } = await import('./commands.mjs');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sniptaleLibraryCommand');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sniptaleLibraryCommand', previous);
    else delete globalThis.sniptaleLibraryCommand;
  });
  const calls = [];
  globalThis.sniptaleLibraryCommand = async (command, owner) => {
    calls.push({ command, owner });
    return { active: 'created' };
  };
  for (const type of ['project.copy', 'project.fromLibrary']) {
    const command = { type, version: crypto.randomUUID() };
    const { value } = await executeEditing({ ...command, desktopOwner: 'owner' });
    assert.deepEqual(calls.pop(), { command, owner: 'owner' });
    assert.equal(openedProject(command, value), 'created');
    assert.throws(() => openedProject(command, { active: null }), /unknown-result/);
    await assert.rejects(
      waitForProject(async () => ({ projectId: 'old' }), 'created'),
      /closed/
    );
    await waitForProject(async () => ({ projectId: 'created', mode: 'advanced' }), 'created');
  }
  assert.throws(
    () => openedProject({ type: 'project.open', projectId: 'one' }, { active: 'other' }),
    /unknown-result/
  );
  assert.equal(openedProject({ type: 'project.list' }, { active: 'current' }), undefined);
});

test('accepts a bounded local font grant and refuses unsupported files', async (t) => {
  const { loadImages } = await import('./service.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'font-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'title.woff2');
  await writeFile(path, Buffer.from([1, 2, 3]));
  const grant = await loadImages([path]);
  assert.deepEqual(grant.get('title.woff2'), Buffer.from([1, 2, 3]));
  const handle = await open(path, 'r+');
  try {
    await handle.truncate(12 * 2 ** 20 + 1);
  } finally {
    await handle.close();
  }
  await assert.rejects(loadImages([path]), /invalid-image-grant/);
  await assert.rejects(loadImages([path + '.txt']), /invalid-image/);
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
  for (const name of ['return', 'group', 'privacy', 'budget']) {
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
      } else if (name === 'privacy') {
        assert.deepEqual(operations[0].privacy, { mode: 'cover' });
        const plan = check({ ...recipe.example, operations: [recipe.update] });
        assert.deepEqual(plan.operations[0].changes, [
          { action: 'set', path: ['privacy', 'mode'], value: 'blur' },
          { action: 'set', path: ['privacy', 'blurRadius'], value: 18 },
        ]);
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

test('CLI and MCP expose both ramp locks and reserve preset rates for constant timeline speed', async () => {
  const { actionHelp, describeRates } = await import('./requests.mjs');
  const { editingToolSchemas, parseEditingRequest } =
    await import('@sniptale/runtime-contracts/video/editing');
  const { default: Ajv } = await import('ajv/dist/2020.js');
  const version = crypto.randomUUID();
  for (const mcp of [false, true]) {
    const tools = describeRates(editingToolSchemas(false, mcp), {
      commands: { speed: { rates: [2, 4] } },
    });
    const {
      examples: [fixedSpeed, fixedTime],
    } = actionHelp(tools, 'ramp');
    const custom = { ...fixedSpeed, rate: 1.3 };
    for (const [type, body] of [
      ['timeline.edit', { edit: custom }],
      ['montage.edit', { edit: fixedTime }],
      ['edit.batch', { timeline: [custom], operations: [] }],
    ]) {
      const schema = tools.find((tool) => tool.name === type).inputSchema;
      const validate = new Ajv({ strict: false, validateFormats: false }).compile(schema);
      const input = { version, dryRun: true, ...body };
      assert.ok(validate(input), JSON.stringify(validate.errors));
      const request = { ...input, type, requestId: crypto.randomUUID() };
      assert.deepEqual(parseEditingRequest(request), request);
      const invalid = structuredClone(input);
      const edit = invalid.edit ?? invalid.timeline[0];
      if (edit.rate === undefined) edit.rate = 2;
      else delete edit.rate;
      assert.ok(!validate(invalid));
      if (type === 'timeline.edit')
        assert.ok(!validate({ ...input, edit: { ...custom, ramp: undefined } }));
    }
  }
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
  assert.deepEqual(timing.fields.special, ['edits', 'clips', 'sequence.tracks.clips']);
  for (const query of ['edits', 'sequence', 'sequence.tracks.clips', 'clips']) {
    assert.deepEqual(actionHelp(tools, query), timing, query);
  }
  assert.ok(describeFields(types, 'edits', true).length > 0);
  const clipFields = describeFields(types, 'sequence.tracks.clips', true)[0].fields;
  assert.ok(clipFields.id && clipFields.rate);
  const targets = describeFields(types, 'clips', true)[0].fields;
  assert.ok(targets.id && targets.rate && targets.edits && targets.occurrenceId);
  assert.throws(() => describeFields(types, 'clips.assetId', true), /unknown-field:assetId/);
  assert.throws(
    () => describeFields(types, 'unknownTrack', true),
    /unknown-field:unknownTrack available: .*sequence.*edits/
  );
});

test('CLI and MCP use the same local example without a client-supplied ticket', async (t) => {
  const { actionHelp } = await import('./requests.mjs');
  const { cli, received, tools } = await exportClients(t, { state: 'running', progress: 0 });
  const help = actionHelp(tools, 'render');
  assert.equal(
    actionHelp(
      tools.filter((tool) => tool.name !== 'export.capabilities'),
      'render'
    ).local,
    undefined
  );
  const recipe = JSON.parse((await cli.mcp({ type: 'editor.guide', action: 'render' })).guide);
  assert.deepEqual(recipe.local, help.local);
  const expected = [];
  for (const [example, container, codec] of [
    [recipe.local.example, 'webm', 'vp9'],
    [recipe.local.mp4, 'mp4', 'avc'],
  ]) {
    const { waitMs, ...request } = example;
    assert.equal(waitMs, 30000);
    assert.deepEqual(request, {
      type: 'export.start',
      format: 'video',
      container,
      render: { provider: 'server', codec, preset: 'balanced' },
      verify: true,
    });
    for (const send of [cli, cli.mcp]) {
      const input = { ...request, version: crypto.randomUUID(), requestId: crypto.randomUUID() };
      await assert.rejects(
        send({ ...input, renderTicket: crypto.randomUUID() }),
        /invalid-request/
      );
      assert.equal((await send({ ...input, waitMs: 0 })).jobId, input.requestId);
      expected.push(input);
    }
  }
  assert.deepEqual(received, expected);
});
