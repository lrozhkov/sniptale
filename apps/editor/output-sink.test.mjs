import test from 'node:test';
import assert from 'node:assert/strict';
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { editorTools, parseEditingRequest } from '@sniptale/runtime-contracts/video/editing';
import { connect, createDispatcher, listen } from './service.mjs';
import { outputSink } from './browser.mjs';
import { saveOutput } from './requests.mjs';

const command = {
  type: 'export.start',
  requestId: crypto.randomUUID(),
  format: 'video',
  container: 'webm',
};

function barrier() {
  const entered = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  return {
    entered: entered.promise,
    resume: unblock.resolve,
    wait() {
      entered.resolve();
      return unblock.promise;
    },
  };
}

async function setup(t, createFile, publish) {
  const directory = await mkdtemp(join(tmpdir(), 'editor-output-'));
  const sink = outputSink(directory, createFile, publish);
  t.after(async () => {
    await sink.close();
    await rm(directory, { recursive: true, force: true });
  });
  const send = (action, data, fulfill = ({ status, body }) => status ?? body) =>
    sink.receive(
      {
        request: () => ({ postDataBuffer: () => Buffer.from(data) }),
        fulfill,
        abort: () => 403,
      },
      '/output/' + command.requestId + '/' + action
    );
  return { directory, sink, send };
}

test('keeps the first grant between chunks when a repeat fails', async (t) => {
  const gate = barrier();
  const { directory, sink, send } = await setup(t);
  sink.grant(command);
  const writer = (async () => {
    assert.equal(await send('write', 'first'), 'ok');
    await gate.wait();
    assert.equal(await send('write', 'second'), 'ok');
    return send('webm');
  })();
  await gate.entered;
  const revokeRepeat = sink.grant(command);
  await revokeRepeat?.();
  await assert.rejects(
    sink.withGrant(command, async () => {
      throw new Error('refused');
    }),
    /refused/
  );
  assert.equal(sink.grant({ ...command, container: 'mp4' }), undefined);
  gate.resume();
  const path = await writer;
  assert.equal(await readFile(path, 'utf8'), 'firstsecond');
  assert.deepEqual(await readdir(directory), [basename(path)]);
});

test('drains a revoked write before closing and rejects new writes', async (t) => {
  const gate = barrier();
  const events = [];
  const { directory, sink, send } = await setup(t, async (...args) => {
    const file = await open(...args);
    return {
      async writeFile(data) {
        await gate.wait();
        await file.writeFile(data);
        events.push('written');
      },
      async close() {
        events.push('closing');
        await file.close();
      },
    };
  });
  sink.grant(command);
  const writing = send('write', 'bytes');
  await gate.entered;
  const competing = send('write', 'other');
  const revoking = sink.revoke(command.requestId);
  const closing = sink.close().then(() => events.push('closed'));
  const late = send('write', 'late');
  gate.resume();
  assert.equal(await competing, 403);
  assert.equal(await late, 403);
  assert.equal(await writing, 403);
  await Promise.all([revoking, closing]);
  assert.deepEqual(events, ['written', 'closing', 'closed']);
  assert.deepEqual(await readdir(directory), []);
  assert.throws(() => sink.grant(command), /closed/);
});

test('ignores a stale command failure after a new grant for the same id', async (t) => {
  const { directory, sink, send } = await setup(t);
  const gate = barrier();
  const first = sink.withGrant(command, async () => {
    await gate.wait();
    throw new Error('unknown-result');
  });
  await gate.entered;
  assert.equal(await send('write', 'old'), 'ok');
  assert.equal(await send('abort'), 'ok');
  await sink.withGrant(command, async () => ({ state: 'running' }));
  assert.equal(await send('write', 'new'), 'ok');
  gate.resume();
  await assert.rejects(first, /unknown-result/);
  const path = await send('webm');
  assert.equal(await readFile(path, 'utf8'), 'new');
  assert.deepEqual(await readdir(directory), [basename(path)]);
});

test('prevents publication when revoked during sync', async (t) => {
  const gate = barrier();
  const { directory, sink, send } = await setup(t, async (...args) => {
    const file = await open(...args);
    return {
      writeFile: (data) => file.writeFile(data),
      async sync() {
        await gate.wait();
        await file.sync();
      },
      close: () => file.close(),
    };
  });
  const revoke = sink.grant(command);
  assert.equal(await send('write', 'bytes'), 'ok');
  const publishing = send('webm');
  await gate.entered;
  const done = revoke();
  const duplicate = send('webm');
  gate.resume();
  assert.equal(await duplicate, 403);
  assert.equal(await publishing, 403);
  await done;
  assert.deepEqual(await readdir(directory), []);
});

test('drains publication before close and keeps the committed file', async (t) => {
  const events = [];
  const gate = barrier();
  const create = async (...args) => {
    const file = await open(...args);
    return {
      async writeFile(data) {
        await file.writeFile(data);
        events.push('written');
      },
      async sync() {
        await file.sync();
        events.push('synced');
      },
      async close() {
        await file.close();
        events.push('closed');
      },
    };
  };
  const publish = async (from, to) => {
    events.push('link');
    await gate.wait();
    await link(from, to);
    events.push('committed');
  };
  const { directory, sink, send } = await setup(t, create, publish);
  sink.grant(command);
  assert.equal(await send('write', 'full'), 'ok');
  const publishing = send('webm', null, async ({ body }) => {
    events.push('reply');
    assert.equal((await stat(body)).nlink, 1);
    return body;
  });
  await gate.entered;
  const closing = sink.close().then(() => events.push('drained'));
  const revoked = sink.revoke(command.requestId);
  gate.resume();
  const path = await publishing;
  await Promise.all([closing, revoked]);
  assert.deepEqual(events.slice(0, 5), ['written', 'synced', 'closed', 'link', 'committed']);
  assert.deepEqual(events.slice(5).sort(), ['drained', 'reply']);
  assert.equal(await readFile(path, 'utf8'), 'full');
  assert.deepEqual(await readdir(directory), [basename(path)]);
});

test('preserves an existing destination and permits a fresh attempt', async (t) => {
  const { directory, sink, send } = await setup(t);
  sink.grant(command);
  assert.equal(await send('write', 'partial'), 'ok');
  const [part] = await readdir(directory);
  const existing = join(directory, part.replace(/\.part$/, '.webm'));
  await writeFile(existing, 'original', { flag: 'wx' });
  assert.equal(await send('webm'), 500);
  assert.equal(await send('write', 'late'), 403);
  assert.equal(await readFile(existing, 'utf8'), 'original');
  assert.deepEqual(await readdir(directory), [basename(existing)]);
  sink.grant(command);
  assert.equal(await send('write', 'retry'), 'ok');
  assert.equal(await readFile(await send('webm'), 'utf8'), 'retry');
  assert.equal(await readFile(existing, 'utf8'), 'original');
});

test('cleans up failed writes and sync without publishing', async (t) => {
  for (const stage of ['write', 'sync', 'close']) {
    let closes = 0;
    const { directory, sink, send } = await setup(t, async (...args) => {
      const file = await open(...args);
      return {
        async writeFile(data) {
          await file.writeFile(data);
          if (stage === 'write') throw new Error('write-failed');
        },
        async sync() {
          if (stage === 'sync') throw new Error('sync-failed');
          await file.sync();
        },
        async close() {
          closes++;
          await file.close();
          if (stage === 'close') throw new Error('close-failed');
        },
      };
    });
    sink.grant(command);
    const written = await send('write', 'partial');
    assert.equal(written, stage === 'write' ? 500 : 'ok');
    assert.equal(await send('webm'), stage === 'write' ? 403 : 500);
    assert.equal(closes, 1);
    assert.deepEqual(await readdir(directory), []);
  }
});

test('keeps the committed output when the reply is lost and abort arrives late', async (t) => {
  const { directory, sink, send } = await setup(t);
  sink.grant(command);
  assert.equal(await send('write', 'complete'), 'ok');
  let file;
  await assert.rejects(
    send('webm', null, async ({ body }) => {
      file = body;
      throw new Error('lost-reply');
    }),
    /lost-reply/
  );
  assert.equal(await send('abort'), 403);
  const ready = { state: 'ready', file };
  assert.deepEqual(await sink.withGrant(command, async () => ready), ready);
  assert.equal(await send('write', 'late'), 403);
  await sink.close();
  assert.deepEqual(await readdir(directory), [basename(file)]);
  const copy = join(directory, 'copy.webm');
  await saveOutput(undefined, ready, copy, directory);
  assert.equal(await readFile(copy, 'utf8'), 'complete');
  assert.equal(await readFile(file, 'utf8'), 'complete');
});

const localVideo = { ...command, render: { provider: 'server' } };
const localMp4 = {
  ...command,
  container: 'mp4',
  render: { provider: 'server', codec: 'avc' },
};
const sizeMp4 = {
  ...localMp4,
  destination: 'download',
  render: { ...localMp4.render, preset: 'size', targetBytes: 8874171 },
};

async function admit(sink, request = localVideo) {
  let publication;
  await sink.withGrant(request, async (owner) => {
    publication = owner;
    return { state: 'running' };
  });
  assert.ok(publication, 'the admitted adapter needs a private publication handle');
  return publication;
}

test('recovers the committed path for the original owner after a lost reply', (t) =>
  recoverPublication(t, localVideo));

test('publishes only the admitted MP4 for its original owner after a lost reply', (t) =>
  recoverPublication(t, localMp4));

test('recovers one MP4 size export after a lost reply', (t) => recoverPublication(t, sizeMp4));

test('keeps MP4 size checks and unsupported exports outside the output grant', async (t) => {
  const { directory, sink, send } = await setup(t);
  const check = {
    type: 'export.capabilities',
    version: crypto.randomUUID(),
    container: sizeMp4.container,
    render: sizeMp4.render,
  };
  for (const request of [
    check,
    { ...sizeMp4, selection: { start: 0, end: 1 } },
    { ...sizeMp4, settings: { quality: 'HIGH' } },
    { ...sizeMp4, render: { ...sizeMp4.render, targetBytes: 16777217 } },
  ]) {
    await sink.withGrant(request, async (...args) => {
      assert.deepEqual(args, []);
      assert.equal(await send('write', 'refused'), 403);
      assert.equal(await send('mp4'), 403);
    });
  }
  assert.deepEqual(await readdir(directory), []);
});

async function recoverPublication(t, request) {
  const gate = barrier();
  let links = 0;
  const { directory, sink, send } = await setup(t, open, async (from, to) => {
    links++;
    await gate.wait();
    await link(from, to);
  });
  const input = structuredClone(request);
  const owner = await admit(sink, input);
  // Changes to the command after admission cannot redirect the original writer.
  Object.assign(input, request.container === 'mp4' ? localVideo : localMp4);
  const controller = new AbortController();
  const data = Buffer.from('complete');
  assert.equal(await owner.read(), undefined);
  for (const action of ['write', 'webm', 'mp4', 'abort'])
    assert.equal(await send(action, data), 403);

  // The consumer gets no path from the first reply or from its first recovery attempt.
  const lose = async (result) => {
    assert.ok(await result);
    throw new Error('lost-reply');
  };
  const lost = assert.rejects(lose(owner.commit(data, controller.signal)), /lost-reply/);
  data.fill(0);
  await gate.entered;
  const reading = assert.rejects(lose(owner.read()), /lost-reply/);
  const revoked = sink.revoke(command.requestId);
  controller.abort();
  try {
    await assert.rejects(owner.commit(data, controller.signal));
    await sink.withGrant(request, async (...args) => assert.deepEqual(args, []));
  } finally {
    gate.resume();
  }
  await Promise.all([lost, reading, revoked]);

  const file = await owner.read();
  assert.ok(file.endsWith('.' + request.container));
  assert.equal(await owner.read(), file);
  assert.equal(await send('abort'), 403);
  assert.equal(sink.grant(command), undefined);
  await assert.rejects(owner.commit(data, new AbortController().signal));
  assert.equal(links, 1);
  assert.deepEqual(await readdir(directory), [basename(file)]);
  assert.equal((await stat(file)).nlink, 1);
  const copy = join(directory, 'copy.' + request.container);
  await saveOutput(undefined, { state: 'ready', file }, copy, directory);
  assert.equal(await readFile(copy, 'utf8'), 'complete');
  owner.forget();
  assert.equal(await owner.read(), undefined);
  await sink.withGrant(request, async (...args) => assert.deepEqual(args, []));
  assert.equal(await readFile(file, 'utf8'), 'complete');
}

test('reserves local MP4 publication for an explicit source-rate AVC request', async (t) => {
  const { directory, sink, send } = await setup(t);
  for (const fields of [
    { container: undefined },
    { container: 'webm' },
    { render: { provider: 'server' } },
    { render: { provider: 'server', codec: 'vp9' } },
    { settings: { frameRate: 30 } },
    { destination: 'gallery' },
    { selection: { start: 0, end: 1 } },
  ]) {
    const denied = { ...localMp4, ...fields };
    assert.equal(sink.grant(denied), undefined);
    await sink.withGrant(denied, async (...args) => assert.deepEqual(args, []));
    assert.equal(await send('write', 'refused'), 403);
    assert.equal(await send('mp4'), 403);
  }

  const owner = await admit(sink, {
    ...localMp4,
    render: { ...localMp4.render, preset: 'balanced' },
    destination: 'download',
    settings: { frameRate: 0 },
  });
  const signal = new AbortController().signal;
  const file = await owner.commit(Buffer.from('verified'), signal);
  assert.match(file, /\.mp4$/);
  assert.deepEqual(await readdir(directory), [basename(file)]);
  assert.equal(await readFile(file, 'utf8'), 'verified');
});

test('limits local publication to the admitted full WebM export', async (t) => {
  const { directory, sink } = await setup(t);
  for (const fields of [
    { type: 'export.status' },
    { format: 'archive' },
    { render: undefined },
    { render: { provider: 'browser' } },
    { render: { provider: 'auto' } },
    { destination: 'gallery' },
    { destination: 'preview' },
    { container: 'mp4' },
    { selection: { start: 0, end: 1 } },
  ]) {
    await sink.withGrant({ ...localVideo, ...fields }, async (...args) => {
      assert.deepEqual(args, []);
    });
  }

  const owner = await admit(sink, { ...localVideo, container: undefined, destination: 'download' });
  const other = await setup(t);
  const peer = await admit(other.sink);
  const signal = new AbortController().signal;
  const bytes = new Uint8Array(16 * 1024 * 1024);
  const committing = owner.commit(bytes, signal);
  await assert.rejects(owner.commit(bytes, signal), /closed/);
  const file = await committing;
  assert.equal(await owner.read(), file);
  assert.match(file, /\.webm$/);
  assert.equal((await stat(file)).size, bytes.length);
  assert.equal(await peer.read(), undefined);
  assert.deepEqual(await readdir(directory), [basename(file)]);
  await sink.close();
  assert.equal(await owner.read(), undefined);
});

test('refuses invalid or cancelled local output before publication', async (t) => {
  const { directory, sink } = await setup(t);
  const signal = new AbortController().signal;
  for (const data of ['', new Uint8Array(), new Uint8Array(16 * 1024 * 1024 + 1)]) {
    const owner = await admit(sink, { ...localVideo, requestId: crypto.randomUUID() });
    await assert.rejects(owner.commit(data, signal), /invalid-output/);
    await assert.rejects(owner.commit(Buffer.from('retry'), signal), /closed/);
    assert.equal(await owner.read(), undefined);
  }
  const owner = await admit(sink);
  await assert.rejects(owner.commit(Buffer.from('late'), AbortSignal.abort()), {
    name: 'AbortError',
  });
  assert.equal(await owner.read(), undefined);
  assert.deepEqual(await readdir(directory), []);
});

test('revokes a local publication during sync without leaving a file', async (t) => {
  for (const [request, cancel] of [
    [localVideo, 'revoke'],
    [localVideo, 'signal'],
    [sizeMp4, 'revoke'],
    [sizeMp4, 'signal'],
  ]) {
    const gate = barrier();
    const { directory, sink } = await setup(t, async (...args) => {
      const file = await open(...args);
      return {
        writeFile: (data) => file.writeFile(data),
        async sync() {
          await gate.wait();
          await file.sync();
        },
        close: () => file.close(),
      };
    });
    const owner = await admit(sink, request);
    const controller = new AbortController();
    const saving = owner.commit(Buffer.from('cancel'), controller.signal);
    await gate.entered;
    const pending = owner.read();
    const cancelled = cancel === 'revoke' ? sink.revoke(command.requestId) : controller.abort();
    gate.resume();
    await assert.rejects(saving, cancel === 'revoke' ? /closed/ : { name: 'AbortError' });
    await cancelled;
    assert.equal(await pending, undefined);
    assert.deepEqual(await readdir(directory), []);
  }
});

test('closes a local publication during link without exposing the committed path', async (t) => {
  const gate = barrier();
  const { directory, sink } = await setup(t, open, async (from, to) => {
    await gate.wait();
    await link(from, to);
  });
  const owner = await admit(sink);
  const committing = owner.commit(Buffer.from('complete'), new AbortController().signal);
  await gate.entered;
  const reading = owner.read();
  const closing = sink.close();
  gate.resume();
  await assert.rejects(committing, /closed/);
  await closing;
  assert.equal(await reading, undefined);
  assert.equal(await owner.read(), undefined);
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  assert.match(files[0], /\.webm$/);
  assert.equal(await readFile(join(directory, files[0]), 'utf8'), 'complete');
});

test('keeps the local receipt if temporary name cleanup fails after link', async (t) => {
  const { sink } = await setup(t, open, async (from, to) => {
    await link(from, to);
    await rm(from);
    await mkdir(from);
  });
  const owner = await admit(sink);
  await assert.rejects(owner.commit(Buffer.from('linked'), new AbortController().signal), {
    code: 'ERR_FS_EISDIR',
  });
  const file = await owner.read();
  assert.equal(await readFile(file, 'utf8'), 'linked');
  owner.forget();
  assert.equal(await owner.read(), undefined);
});

test('does not recover a local file when the exclusive link fails', async (t) => {
  const { directory, sink } = await setup(t, open, async (from, to) => {
    await writeFile(to, 'existing', { flag: 'wx' });
    await link(from, to);
  });
  const owner = await admit(sink);
  await assert.rejects(owner.commit(Buffer.from('new'), new AbortController().signal), {
    code: 'EEXIST',
  });
  assert.equal(await owner.read(), undefined);
  const files = await readdir(directory);
  assert.equal(files.length, 1);
  assert.equal(await readFile(join(directory, files[0]), 'utf8'), 'existing');
});

test('does not remove a partial file owned by another writer', async (t) => {
  const { directory, sink, send } = await setup(t, async (path, flags, mode) => {
    await writeFile(path, 'existing', { flag: 'wx' });
    return open(path, flags, mode);
  });
  sink.grant(command);
  assert.equal(await send('write', 'unexpected'), 500);
  const [part] = await readdir(directory);
  assert.equal(await readFile(join(directory, part), 'utf8'), 'existing');
});

test('drains the pending open on revocation without writing the first chunk', async (t) => {
  const opening = barrier();
  const events = [];
  const { directory, sink, send } = await setup(t, async (...args) => {
    const file = await open(...args);
    await opening.wait();
    events.push('opened');
    return {
      writeFile: () => events.push('unexpected write'),
      async close() {
        await file.close();
        events.push('closed');
      },
    };
  });
  const revoke = sink.grant(command);
  const writing = send('write', 'bytes');
  await opening.entered;
  const revoked = revoke();
  const closed = sink.close().then(() => events.push('drained'));
  opening.resume();
  assert.equal(await writing, 403);
  await Promise.all([revoked, closed]);
  assert.deepEqual(events, ['opened', 'closed', 'drained']);
  assert.deepEqual(await readdir(directory), []);
});

test('grants no profile file for Gallery and only the requested material extension', async (t) => {
  const { directory, sink, send } = await setup(t);
  const start = async () => ({ state: 'running' });
  await sink.withGrant({ ...command, destination: 'gallery' }, start);
  assert.equal(await send('write', 'gallery'), 403);
  const audio = {
    type: 'export.start',
    requestId: command.requestId,
    format: 'material',
    material: { kind: 'audio', scope: 'full' },
  };
  await sink.withGrant(audio, start);
  assert.equal(await send('write', 'wrong'), 'ok');
  assert.equal(await send('mp4'), 500);
  assert.deepEqual(await readdir(directory), []);
  await sink.withGrant(audio, start);
  assert.equal(await send('write', 'audio'), 'ok');
  const path = await send('wav');
  assert.match(path, /\.wav$/);
  assert.equal(await readFile(path, 'utf8'), 'audio');
});

test('CLI and MCP retries reach the file grant once across two chunks', async (t) => {
  const { directory, sink, send } = await setup(t);
  const socket = join(directory, 'api.sock');
  let session = 'one';
  let calls = 0;
  const dispatch = createDispatcher({
    active: () => session,
    parse: parseEditingRequest,
    validate: (input, value) =>
      editorTools.find((tool) => tool.name === input.type).output.safeParse(value).success,
    execute: (input) => {
      calls++;
      return sink.withGrant(input, async () => ({
        version: input.version,
        jobId: input.requestId,
        state: 'running',
        progress: 0,
      }));
    },
  });
  const stop = await listen(socket, dispatch);
  try {
    const cli = await connect(socket);
    const start = { ...command, version: crypto.randomUUID() };
    const accepted = await cli({ ...start, waitMs: 0 });
    assert.equal(accepted.jobId, start.requestId);
    assert.equal(await send('write', 'first'), 'ok');
    assert.deepEqual(await cli.mcp(start), accepted);
    await assert.rejects(cli.mcp({ ...start, container: 'mp4' }), /request-conflict/);
    assert.equal(await send('write', 'second'), 'ok');
    assert.equal(await readFile(await send('webm'), 'utf8'), 'firstsecond');
    session = 'two';
    await assert.rejects(cli(start), /closed/);
    assert.equal(calls, 1);
  } finally {
    await stop();
  }
});
