import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { editingToolSchemas, parseEditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { connectMcp } from './mcp.mjs';
import { connect, createDispatcher, listen } from './service.mjs';

const VALID_PNG_BASE64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
const VALID_WAV_BASE64 = Buffer.from([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69]).toString(
  'base64'
);
const FIXED_WAKE_PROMPT =
  'Sniptale has work. Check review.next, process the queue, and stop when empty.';
const CLOSED_HINT =
  'closed: check diagnostics.doctor, then session.show if offline. Inspect before retrying.';
const PREVIEW_PNG_URI = 'sniptale://preview/00000000-0000-4000-8000-000000000001';
const PREVIEW_WAV_URI = 'sniptale://preview/00000000-0000-4000-8000-000000000002';
const PREVIEW_BAD_URI = 'sniptale://preview/00000000-0000-4000-8000-000000000003';
const PREVIEW_WEBM_URI = 'sniptale://preview/00000000-0000-4000-8000-000000000004';

function emitEvent(event) {
  process.stderr.write('EVENT ' + JSON.stringify(event) + '\n');
}

async function runFakeHarness(desktopCancel) {
  const tools = editingToolSchemas(true, true, false);
  const call = Object.assign(
    async (request, signal) => {
      emitEvent({ kind: 'call', type: request.type, hasSignal: Boolean(signal) });
      if (request.type === 'preview.range') {
        if (request.start === 9) {
          return await new Promise((resolve) => {
            const onAbort = () => {
              emitEvent({ kind: 'aborted', type: 'preview.range' });
              resolve({ jobId: 'cancelled', state: 'cancelled' });
            };
            if (signal?.aborted) onAbort();
            else signal?.addEventListener('abort', onAbort, { once: true });
          });
        }
        if (request.mode === 'sheet') {
          return {
            jobId: 'j1',
            state: 'ready',
            preview: { uri: PREVIEW_PNG_URI, mimeType: 'image/png', bytes: 8 },
          };
        }
        if (request.mode === 'audio') {
          return {
            jobId: 'j2',
            state: 'ready',
            preview: { uri: PREVIEW_WAV_URI, mimeType: 'audio/wav', bytes: 12 },
          };
        }
        if (request.mode === 'bad-base64') {
          return {
            jobId: 'j3',
            state: 'ready',
            preview: { uri: PREVIEW_BAD_URI, mimeType: 'image/png', bytes: 4 },
          };
        }
      }
      if (request.type === 'export.status') {
        if (request.jobId === 'audio-job') {
          return {
            jobId: 'audio-job',
            state: 'ready',
            preview: { uri: PREVIEW_WAV_URI, mimeType: 'audio/wav', bytes: 12 },
          };
        }
        if (request.jobId === 'video-job') {
          return {
            jobId: 'video-job',
            state: 'ready',
            preview: { uri: PREVIEW_WEBM_URI, mimeType: 'video/webm', bytes: 16 },
          };
        }
      }
      if (request.type === 'frames.render') {
        const png = request.times[0] === 99 ? 'not!valid@base64' : VALID_PNG_BASE64;
        return { version: request.version, fps: 24, frames: [{ time: request.times[0], png }] };
      }
      if (request.type === 'diagnostics.doctor')
        return { server: true, browser: false, session: null };
      if (request.type === 'project.inspect') {
        if (request.cursor === 'err-code')
          throw Object.assign(new Error('connect ECONNREFUSED /private/socket'), {
            code: 'ECONNREFUSED',
          });
        if (request.cursor === 'err-closed') throw new Error('closed');
        if (request.cursor === 'err-api') throw new Error('incompatible-editor-api');
        if (request.cursor === 'err-speed') throw new Error('speed-confirmation-required');
        if (request.cursor === 'err-fps') throw new Error('unsupported-frame-rate-mode');
        return { projectId: 'proj-1', version: 'v1', keys: Object.keys(request).sort() };
      }
      if (request.type === 'review.attach') {
        return {
          connectionId: '00000000-0000-4000-8000-0000000000aa',
          client: request.client,
        };
      }
      return { ok: true, type: request.type };
    },
    {
      preview: async (uri) => {
        if (uri === PREVIEW_PNG_URI) return { uri, mimeType: 'image/png', blob: VALID_PNG_BASE64 };
        if (uri === PREVIEW_WAV_URI) return { uri, mimeType: 'audio/wav', blob: VALID_WAV_BASE64 };
        if (uri === PREVIEW_BAD_URI)
          return { uri, mimeType: 'image/png', blob: 'not!valid@base64' };
        if (uri === PREVIEW_WEBM_URI) throw Error('incompatible-editor-api');
        throw new Error('unknown-resource');
      },
      heartbeat: async (connectionId, delivery) => {
        emitEvent({ kind: 'heartbeat', connectionId, delivery });
        return {
          connectionId,
          delivery,
          signal: 1,
          retry: 0,
          secretNote: 'TOP_SECRET_USER_TEXT',
        };
      },
      signal: async (code) => {
        emitEvent({ kind: 'signal', code });
      },
    }
  );
  const createProject = async (version) => {
    emitEvent({ kind: 'createProject', version });
    return { projectId: 'created-1', version };
  };
  const desktop = desktopCancel
    ? (params, signal) => {
        if (params.name !== 'project.inspect' || params.arguments?.cursor !== 'hold-desktop')
          return;
        emitEvent({ kind: 'call', type: 'desktop', hasSignal: Boolean(signal) });
        return new Promise((resolve) => {
          const onAbort = () => {
            emitEvent({ kind: 'aborted', type: 'desktop' });
            resolve({ cancelled: true });
          };
          if (signal?.aborted) onAbort();
          else signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
    : undefined;
  await connectMcp(tools, '4.3.2', call, createProject, desktop);
}

async function runDesktopHarness(useDesktop) {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-d-'));
  const socketPath = join(dir, 'api.sock');
  const projectVersion = process.env.SNIPTALE_MCP_PROJECT_VERSION || randomUUID();
  let activeReview;
  const dispatch = createDispatcher({
    active: async () => 'session-1',
    parse: parseEditingRequest,
    validate: () => true,
    execute: async (command) => {
      if (command.type === 'project.list')
        return { active: 'proj-1', version: projectVersion, projects: [] };
      if (command.type === 'project.inspect')
        return {
          projectId: 'proj-1',
          version: projectVersion,
          desktopOwner: command.desktopOwner ?? null,
        };
      if (command.type === 'text.create')
        return {
          id: 'txt-1',
          version: projectVersion,
          desktopOwner: command.desktopOwner ?? null,
        };
      if (command.type === 'review.attach') {
        if (activeReview && activeReview.requestId !== command.requestId)
          throw new Error('review-in-use:codex');
        if (!activeReview) {
          activeReview = {
            requestId: command.requestId,
            connectionId: randomUUID(),
            version: projectVersion,
            paused: true,
          };
        }
        return activeReview;
      }
      if (command.type === 'review.heartbeat') {
        if (!activeReview || command.input.connectionId !== activeReview.connectionId)
          throw new Error('review-closed');
        return { ...activeReview, signal: 0, retry: 0 };
      }
      if (['review.read', 'review.next', 'review.detach'].includes(command.type)) {
        if (!activeReview || command.connectionId !== activeReview.connectionId)
          throw new Error('review-closed');
        const current = { ...activeReview };
        if (command.type === 'review.detach') {
          activeReview = undefined;
          return { version: projectVersion, detached: true };
        }
        return current;
      }
      throw new Error('invalid-request');
    },
  });
  const stop = await listen(
    socketPath,
    dispatch,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      profile: 'default',
      ticket: async () => 'http://127.0.0.1/viewer#single-use',
      queue: (thread, message) => {
        const match = message.match(/MCP review\.next with tag ([0-9a-f-]+) /);
        emitEvent({ kind: 'tag', thread, tag: match?.[1] ?? null });
        return {
          attach: async () => 'idle',
          wake: async () => 'accepted',
          detach() {},
        };
      },
    }
  );
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    void stop().finally(() => rm(dir, { recursive: true, force: true }));
  };
  process.stdin.once('end', cleanup);
  process.stdin.once('close', cleanup);
  const send = await connect(socketPath);
  const tools = editingToolSchemas(false, true, useDesktop);
  await connectMcp(tools, '4.3.2', send.mcp, undefined, useDesktop ? send.desktopMcp : undefined);
}

function openMcp(mode, extraEnv = {}) {
  const env = { ...process.env, SNIPTALE_MCP_TEST_MODE: mode, ...extraEnv };
  if (!Object.hasOwn(extraEnv, 'SNIPTALE_CLAUDE_CHANNEL')) delete env.SNIPTALE_CLAUDE_CHANNEL;
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let nextId = 0;
  let closed = false;
  let exitInfo;
  const pending = new Map();
  const receivedIds = new Set();
  const notifications = [];
  const events = [];
  const stderrLines = [];
  const notificationWaiters = [];
  const eventWaiters = [];

  function flush(list, waiters) {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const hit = list.find(waiters[i].predicate);
      if (hit) {
        const waiter = waiters.splice(i, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(hit);
      }
    }
  }

  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    if (Object.hasOwn(message, 'id')) {
      receivedIds.add(message.id);
      const waiter = pending.get(message.id);
      if (waiter) {
        pending.delete(message.id);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    } else {
      notifications.push(message);
      flush(notifications, notificationWaiters);
    }
  });
  createInterface({ input: child.stderr }).on('line', (line) => {
    if (line.startsWith('EVENT ')) {
      events.push(JSON.parse(line.slice(6)));
      flush(events, eventWaiters);
    } else if (line.trim()) {
      stderrLines.push(line);
    }
  });
  child.once('close', (code, signal) => {
    closed = true;
    exitInfo = { code, signal };
    const error = new Error(
      `MCP child closed (${code}, ${signal}): ${stderrLines.join(' | ') || 'no stderr'}`
    );
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    pending.clear();
    for (const waiter of [...notificationWaiters, ...eventWaiters]) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    notificationWaiters.length = 0;
    eventWaiters.length = 0;
  });

  function sendRaw(message) {
    child.stdin.write(JSON.stringify(message) + '\n');
  }
  function request(method, params, explicitId) {
    const id = explicitId ?? ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method} (${id}): ${stderrLines.join(' | ')}`));
      }, 10000);
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      sendRaw({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
    });
  }
  function notify(method, params) {
    sendRaw({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) });
  }
  function waitFor(list, waiters, predicate, label) {
    const existing = list.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = waiters.findIndex((entry) => entry.resolve === resolve);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error(`timeout waiting for ${label}: ${stderrLines.join(' | ')}`));
      }, 10000);
      timer.unref();
      waiters.push({ predicate, resolve, reject, timer });
    });
  }
  async function initialize(protocolVersion = '2025-11-25') {
    const reply = await request('initialize', {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'mcp-test', version: '1' },
    });
    assert.equal(reply.error, undefined, JSON.stringify(reply));
    notify('notifications/initialized');
    return reply.result;
  }
  async function close() {
    if (closed) return exitInfo;
    const done = once(child, 'close');
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    timer.unref();
    try {
      const [code, signal] = await done;
      return { code, signal };
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    child,
    receivedIds,
    notifications,
    events,
    sendRaw,
    request,
    notify,
    initialize,
    close,
    waitNotification: (predicate, label = 'notification') =>
      waitFor(notifications, notificationWaiters, predicate, label),
    waitEvent: (predicate, label = 'event') => waitFor(events, eventWaiters, predicate, label),
  };
}

function registerTests(test) {
  test('negotiates legacy protocol versions and falls back on unknown versions', async () => {
    for (const [requested, negotiated] of [
      ['2024-10-07', '2024-10-07'],
      ['2024-11-05', '2024-11-05'],
      ['2025-03-26', '2025-03-26'],
      ['2025-06-18', '2025-06-18'],
      ['2025-11-25', '2025-11-25'],
      ['2024-01-01', '2025-11-25'],
    ]) {
      const mcp = openMcp('fake');
      try {
        const init = await mcp.initialize(requested);
        assert.equal(init.protocolVersion, negotiated);
        assert.deepEqual(init.serverInfo, {
          name: 'sniptale-editor',
          version: '4.3.2',
        });
        assert.deepEqual(init.capabilities, { tools: {}, resources: {} });
        const listed = await mcp.request('tools/list');
        assert.equal(listed.error, undefined);
        assert.ok(listed.result.tools.some((tool) => tool.name === 'project.inspect'));
      } finally {
        assert.deepEqual(await mcp.close(), { code: 0, signal: null });
      }
    }
  });

  test('serves tools, resources, previews, frames and rejects invalid base64', async () => {
    const mcp = openMcp('fake');
    const version = randomUUID();
    try {
      await mcp.initialize();
      const resList = await mcp.request('resources/list');
      assert.ok(resList.result.resources.some((r) => r.uri === 'sniptale://tools/index'));
      const indexRead = await mcp.request('resources/read', { uri: 'sniptale://tools/index' });
      assert.ok(JSON.parse(indexRead.result.contents[0].text).length > 0);
      const previewRead = await mcp.request('resources/read', { uri: PREVIEW_PNG_URI });
      assert.equal(previewRead.result.contents[0].blob, VALID_PNG_BASE64);
      const unknownRead = await mcp.request('resources/read', { uri: 'sniptale://tools/missing' });
      assert.match(unknownRead.error?.message ?? '', /unknown-resource/);

      const sheet = await mcp.request('tools/call', {
        name: 'preview.range',
        arguments: { mode: 'sheet' },
      });
      assert.deepEqual(
        sheet.result.content.map((b) => b.type),
        ['text', 'resource_link', 'image']
      );
      assert.equal(sheet.result.content[2].data, VALID_PNG_BASE64);

      const audioPreview = await mcp.request('tools/call', {
        name: 'preview.range',
        arguments: { mode: 'audio' },
      });
      assert.deepEqual(
        audioPreview.result.content.map((b) => b.type),
        ['text', 'resource_link', 'audio']
      );
      assert.equal(audioPreview.result.content[2].data, VALID_WAV_BASE64);

      const exportAudio = await mcp.request('tools/call', {
        name: 'export.status',
        arguments: { jobId: 'audio-job' },
      });
      assert.deepEqual(
        exportAudio.result.content.map((b) => b.type),
        ['text', 'resource_link']
      );

      const exportVideo = await mcp.request('tools/call', {
        name: 'export.status',
        arguments: { jobId: 'video-job' },
      });
      assert.deepEqual(
        exportVideo.result.content.map((b) => b.type),
        ['text', 'resource_link']
      );

      const frames = await mcp.request('tools/call', {
        name: 'frames.render',
        arguments: { version, times: [1] },
      });
      assert.equal(frames.result.isError, undefined);
      assert.equal(Object.hasOwn(frames.result.structuredContent.frames[0], 'png'), false);
      assert.equal(frames.result.content[1].type, 'image');
      assert.equal(frames.result.content[1].data, VALID_PNG_BASE64);

      const badFrame = await mcp.request('tools/call', {
        name: 'frames.render',
        arguments: { version, times: [99] },
      });
      assert.equal(badFrame.error?.code, -32602);
      assert.match(badFrame.error?.message ?? '', /Invalid tools\/call result/);

      const badPreview = await mcp.request('tools/call', {
        name: 'preview.range',
        arguments: { mode: 'bad-base64' },
      });
      assert.equal(badPreview.error?.code, -32602);

      const created = await mcp.request('tools/call', {
        name: 'project.new',
        arguments: { version },
      });
      assert.deepEqual(created.result.structuredContent, { projectId: 'created-1', version });

      const badNew = await mcp.request('tools/call', {
        name: 'project.new',
        arguments: { version: 'not-a-uuid' },
      });
      assert.equal(badNew.result.isError, true);
      assert.equal(badNew.result.content[0].text, 'invalid-request');

      const badDryRun = await mcp.request('tools/call', {
        name: 'edit.batch',
        arguments: { version: 'not-a-uuid', dryRun: true, operations: [] },
      });
      assert.equal(badDryRun.result.isError, true);
      assert.match(badDryRun.result.content[0].text, /^invalid-request /);
    } finally {
      assert.deepEqual(await mcp.close(), { code: 0, signal: null });
    }
  });

  test('propagates notifications/cancelled to ctx.mcpReq.signal', async () => {
    for (const [mode, params, expectedType] of [
      ['fake', { name: 'preview.range', arguments: { start: 9 } }, 'preview.range'],
      [
        'desktop-cancel',
        { name: 'project.inspect', arguments: { cursor: 'hold-desktop' } },
        'desktop',
      ],
    ]) {
      const mcp = openMcp(mode);
      try {
        await mcp.initialize();
        const cancelId = 42;
        mcp.sendRaw({ jsonrpc: '2.0', id: cancelId, method: 'tools/call', params });
        const started = await mcp.waitEvent(
          (event) => event.kind === 'call' && event.type === expectedType,
          'started call'
        );
        assert.equal(started.hasSignal, true);
        mcp.notify('notifications/cancelled', { requestId: cancelId, reason: 'cancelled' });
        await mcp.waitEvent(
          (event) => event.kind === 'aborted' && event.type === expectedType,
          'aborted signal'
        );
        const followUp = await mcp.request('tools/call', {
          name: 'project.inspect',
          arguments: {},
        });
        assert.equal(followUp.error, undefined);
        assert.equal(followUp.result.structuredContent.projectId, 'proj-1');
        assert.equal(mcp.receivedIds.has(cancelId), false);
      } finally {
        assert.deepEqual(await mcp.close(), { code: 0, signal: null });
      }
    }
  });

  test('rejects invalid inputs and maps operational and protocol errors safely', async () => {
    const mcp = openMcp('fake');
    try {
      await mcp.initialize();
      const doctor = await mcp.request('tools/call', { name: 'diagnostics.doctor', arguments: {} });
      assert.equal(doctor.result.structuredContent.server, true);
      assert.match(doctor.result.content[1].text, /Restart sniptale-editor serve/);
      const read = await mcp.request('resources/read', { uri: PREVIEW_WEBM_URI });
      assert.match(read.error.message, /Restart sniptale-editor serve/);
      const cases = [
        [{ name: 'does.not.exist', arguments: {} }, 'invalid-request'],
        [{ name: 'project.inspect', arguments: { type: 'project.list' } }, 'invalid-request'],
        [{ name: 'project.inspect', arguments: { cursor: 'err-code' } }, 'service-unavailable'],
        [{ name: 'project.inspect', arguments: { cursor: 'err-closed' } }, CLOSED_HINT],
        [
          { name: 'project.inspect', arguments: { cursor: 'err-api' } },
          /Restart sniptale-editor serve/,
        ],
        [{ name: 'project.inspect', arguments: { cursor: 'err-speed' } }, /confirmSpeed/],
        [
          { name: 'project.inspect', arguments: { cursor: 'err-fps' } },
          /omit settings\.frameRateMode/,
        ],
      ];
      for (const [params, expected] of cases) {
        const reply = await mcp.request('tools/call', params);
        assert.equal(reply.error, undefined);
        assert.equal(reply.result.isError, true);
        const text = reply.result.content[0].text;
        if (typeof expected === 'string') assert.equal(text, expected);
        else assert.match(text, expected);
        assert.ok(!text.includes('/private/socket'));
      }
    } finally {
      assert.deepEqual(await mcp.close(), { code: 0, signal: null });
    }
  });

  test('gates Claude channel capability and emits only the fixed wake prompt', async () => {
    const disabled = openMcp('fake');
    try {
      const init = await disabled.initialize();
      assert.equal(init.capabilities.experimental, undefined);
      await disabled.request('tools/call', {
        name: 'review.attach',
        arguments: { client: 'claude', version: randomUUID(), requestId: randomUUID() },
      });
      await disabled.waitEvent((e) => e.kind === 'heartbeat', 'heartbeat without channel');
      await disabled.request('tools/call', { name: 'project.inspect', arguments: {} });
      assert.equal(
        disabled.notifications.some((n) => n.method === 'notifications/claude/channel'),
        false
      );
    } finally {
      assert.deepEqual(await disabled.close(), { code: 0, signal: null });
    }

    const enabled = openMcp('fake', { SNIPTALE_CLAUDE_CHANNEL: '1' });
    try {
      const init = await enabled.initialize();
      assert.deepEqual(init.capabilities.experimental, { 'claude/channel': {} });
      await enabled.request('tools/call', {
        name: 'review.attach',
        arguments: { client: 'claude', version: randomUUID(), requestId: randomUUID() },
      });
      const note = await enabled.waitNotification(
        (n) => n.method === 'notifications/claude/channel',
        'claude channel notification'
      );
      assert.deepEqual(note.params, { content: FIXED_WAKE_PROMPT });
      assert.equal(JSON.stringify(note).includes('TOP_SECRET_USER_TEXT'), false);
    } finally {
      assert.deepEqual(await enabled.close(), { code: 0, signal: null });
    }
  });

  test('ignores _meta.threadId and blocks desktop tools without --desktop', async () => {
    const version = randomUUID();
    const thread = randomUUID();
    const mcp = openMcp('no-desktop', { SNIPTALE_MCP_PROJECT_VERSION: version });
    try {
      await mcp.initialize();
      for (const name of ['session.attach', 'session.open']) {
        const denied = await mcp.request('tools/call', {
          name,
          arguments: {},
          _meta: { threadId: thread },
        });
        assert.equal(denied.result.isError, true);
        assert.equal(denied.result.content[0].text, 'invalid-request');
      }
      const created = await mcp.request('tools/call', {
        name: 'text.create',
        arguments: { version, timeDomain: 'result', start: 0, end: 1, text: 'Plain' },
        _meta: { threadId: thread },
      });
      assert.equal(created.result.isError, undefined);
      assert.equal(created.result.structuredContent.desktopOwner, null);

      const injected = await mcp.request('tools/call', {
        name: 'project.inspect',
        arguments: { type: 'session.open' },
        _meta: { threadId: thread },
      });
      assert.equal(injected.result.isError, true);
      assert.equal(injected.result.content[0].text, 'invalid-request');
    } finally {
      assert.deepEqual(await mcp.close(), { code: 0, signal: null });
    }
  });

  test('enforces _meta.threadId ownership, tags and rejects spoofed desktop args', async () => {
    const version = randomUUID();
    const owner = randomUUID();
    const foreign = randomUUID();
    const mcp = openMcp('desktop', { SNIPTALE_MCP_PROJECT_VERSION: version });
    try {
      await mcp.initialize();
      const missingMeta = await mcp.request('tools/call', {
        name: 'session.attach',
        arguments: {},
      });
      assert.equal(missingMeta.result.isError, true);
      assert.equal(missingMeta.result.content[0].text, 'missing-thread');

      const badThread = await mcp.request('tools/call', {
        name: 'session.attach',
        arguments: {},
        _meta: { threadId: 'not-a-uuid' },
      });
      assert.equal(badThread.result.isError, true);
      assert.equal(badThread.result.content[0].text, 'missing-thread');

      const spoofedArgThread = await mcp.request('tools/call', {
        name: 'session.attach',
        arguments: { threadId: owner },
        _meta: { threadId: owner },
      });
      assert.equal(spoofedArgThread.result.isError, true);
      assert.equal(spoofedArgThread.result.content[0].text, 'invalid-request');

      const spoofedArgType = await mcp.request('tools/call', {
        name: 'session.attach',
        arguments: { type: 'session.open' },
        _meta: { threadId: owner },
      });
      assert.equal(spoofedArgType.result.isError, true);
      assert.equal(spoofedArgType.result.content[0].text, 'invalid-request');

      const attached = await mcp.request('tools/call', {
        name: 'session.attach',
        arguments: {},
        _meta: { threadId: owner },
      });
      assert.equal(attached.result.isError, undefined);
      const connectionId = attached.result.structuredContent.connectionId;
      assert.ok(connectionId);
      const issued = await mcp.waitEvent((e) => e.kind === 'tag', 'issued tag');
      assert.equal(issued.thread, owner);
      assert.ok(issued.tag);

      const viewer = await mcp.request('tools/call', {
        name: 'session.open',
        arguments: {},
        _meta: { threadId: owner },
      });
      assert.equal(viewer.result.structuredContent.url, 'http://127.0.0.1/viewer#single-use');

      const foreignAttach = await mcp.request('tools/call', {
        name: 'session.attach',
        arguments: {},
        _meta: { threadId: foreign },
      });
      assert.equal(foreignAttach.result.isError, true);
      assert.equal(foreignAttach.result.content[0].text, 'review-in-use:codex');

      const foreignNext = await mcp.request('tools/call', {
        name: 'review.next',
        arguments: { tag: issued.tag },
        _meta: { threadId: foreign },
      });
      assert.equal(foreignNext.result.isError, true);
      assert.equal(foreignNext.result.content[0].text, 'review-closed');

      const foreignDetach = await mcp.request('tools/call', {
        name: 'session.detach',
        arguments: {},
        _meta: { threadId: foreign },
      });
      assert.equal(foreignDetach.result.isError, true);
      assert.equal(foreignDetach.result.content[0].text, 'review-closed');

      const ownerWrite = await mcp.request('tools/call', {
        name: 'text.create',
        arguments: { version, timeDomain: 'result', start: 0, end: 1, text: 'Owner' },
        _meta: { threadId: owner },
      });
      assert.equal(ownerWrite.result.structuredContent.desktopOwner, connectionId);

      const foreignWrite = await mcp.request('tools/call', {
        name: 'text.create',
        arguments: { version, timeDomain: 'result', start: 0, end: 1, text: 'Foreign' },
        _meta: { threadId: foreign },
      });
      assert.equal(foreignWrite.result.structuredContent.desktopOwner, null);

      const wrongTag = await mcp.request('tools/call', {
        name: 'review.next',
        arguments: { tag: randomUUID() },
        _meta: { threadId: owner },
      });
      assert.equal(wrongTag.result.isError, true);
      assert.equal(wrongTag.result.content[0].text, 'review-closed');

      const goodNext = await mcp.request('tools/call', {
        name: 'review.next',
        arguments: { tag: issued.tag },
        _meta: { threadId: owner },
      });
      assert.equal(goodNext.result.structuredContent.connectionId, connectionId);

      const detached = await mcp.request('tools/call', {
        name: 'session.detach',
        arguments: {},
        _meta: { threadId: owner },
      });
      assert.equal(detached.result.structuredContent.detached, true);

      const afterDetach = await mcp.request('tools/call', {
        name: 'review.next',
        arguments: {},
        _meta: { threadId: owner },
      });
      assert.equal(afterDetach.result.isError, true);
      assert.equal(afterDetach.result.content[0].text, 'review-closed');
    } finally {
      assert.deepEqual(await mcp.close(), { code: 0, signal: null });
    }
  });

  test('aborts in-flight work and exits cleanly on stdin EOF', async () => {
    const mcp = openMcp('fake');
    try {
      await mcp.initialize();
      mcp.sendRaw({
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: { name: 'preview.range', arguments: { start: 9 } },
      });
      await mcp.waitEvent(
        (event) => event.kind === 'call' && event.type === 'preview.range',
        'in-flight preview before EOF'
      );
      const status = await mcp.close();
      assert.deepEqual(status, { code: 0, signal: null });
      assert.equal(
        mcp.events.some((event) => event.kind === 'aborted' && event.type === 'preview.range'),
        true
      );
      assert.equal(mcp.receivedIds.has(77), false);
    } finally {
      await mcp.close();
    }
  });
}

if (process.env.SNIPTALE_MCP_TEST_MODE === 'fake') {
  await runFakeHarness(false);
} else if (process.env.SNIPTALE_MCP_TEST_MODE === 'desktop-cancel') {
  await runFakeHarness(true);
} else if (process.env.SNIPTALE_MCP_TEST_MODE === 'desktop') {
  await runDesktopHarness(true);
} else if (process.env.SNIPTALE_MCP_TEST_MODE === 'no-desktop') {
  await runDesktopHarness(false);
} else {
  const { test } = await import('node:test');
  registerTests(test);
}
