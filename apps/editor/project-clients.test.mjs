import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectClients, projectRequests } from './project-clients.mjs';

test('subscribes before the first read and sends only the delta for a change during admission', async () => {
  const ready = Promise.withResolvers();
  const messages = [];
  const socket = { readyState: 1, send: (text) => messages.push(JSON.parse(text)) };
  const media = { grant: () => ({ url: 'original' }) };
  const clients = projectClients(async (cursor) => {
    if (!cursor) return ready.promise;
    assert.deepEqual(cursor, { generation: 'a', sequence: 1 });
    return { generation: 'a', update: { from: 1, sequence: 2 } };
  }, media);
  const joining = clients.join(socket, 'launch');
  clients.changed();
  ready.resolve({
    generation: 'a',
    sequence: 1,
    original: { size: 2 },
    view: { sequence: 1 },
    projectId: 'one',
  });
  await joining;
  assert.equal(messages.length, 2);
  assert.equal(messages[0].key, 'launch');
  assert.deepEqual(messages[1], { generation: 'a', update: { from: 1, sequence: 2 } });
});

test('renews only the live sequence grants without a primary video or Library access', async () => {
  const sent = [];
  const active = [];
  const client = { readyState: 1, send: (text) => sent.push(JSON.parse(text)) };
  const media = {
    grant: () => assert.fail(),
    library: (owner, generation, tab, project) =>
      assert.deepEqual([owner, generation, tab, project], [client, 'a', 'tab', true]),
    attach: (owner, item) => {
      assert.equal(owner, client);
      active.push(item);
    },
  };
  const clients = projectClients(
    async () => ({
      generation: 'a',
      projectId: 'timeline',
      original: null,
      sequence: 1,
      originals: [{ reference: 'sequence:b', size: 4, type: 'video/webm' }],
      view: { workspaceOnly: true, sequence: 1 },
    }),
    media
  );
  await clients.join(client, 'launch', 'tab');
  assert.equal(sent[0].view.workspaceOnly, true);
  assert.equal(sent[0].media, null);
  assert.deepEqual(active, [
    { generation: 'a', reference: 'sequence:b', size: 4, type: 'video/webm' },
  ]);
});

test('a late read cannot grant bytes to a disconnected client', async () => {
  const ready = Promise.withResolvers();
  const socket = { readyState: 1, send: () => assert.fail() };
  const media = { grant: () => assert.fail(), disconnect() {} };
  const clients = projectClients(() => ready.promise, media);
  const joining = clients.join(socket);
  clients.disconnect(socket);
  ready.resolve({
    generation: 'a',
    sequence: 1,
    original: { size: 2 },
    view: { sequence: 1 },
    projectId: 'one',
  });
  await joining;
});

test('replays a lost acknowledgement and refuses a changed payload', async () => {
  let count = 0;
  const gate = Promise.withResolvers();
  const call = projectRequests(async () => {
    count++;
    await gate.promise;
    return { accepted: { sequence: 2 } };
  });
  const packet = {
    type: 'edit',
    requestId: crypto.randomUUID(),
    generation: crypto.randomUUID(),
    version: crypto.randomUUID(),
    change: { kind: 'save' },
  };
  const first = call(packet);
  const second = call(packet);
  gate.resolve();
  assert.deepEqual(await first, await second);
  assert.deepEqual(await call(packet), await first);
  assert.equal((await call({ ...packet, change: { kind: 'history' } })).error, 'request-conflict');
  assert.equal(count, 1);
});

test('resumes history in the same generation and sends a fresh baseline after a switch', async (t) => {
  const { connectProjects } = await import('./project-clients.mjs');
  let generation = 'first';
  let views = 0;
  const messages = [];
  globalThis.sniptaleLibraryCommand = { session: () => generation };
  globalThis.sniptaleGalleryCommand = {
    projectId: 'one',
    source: () => ({ file: { size: 2 }, type: 'video/webm' }),
    view: () => {
      views++;
      return { sequence: 4 };
    },
    update: (from) => (from === 4 ? null : { from, sequence: 4 }),
  };
  t.after(() => {
    delete globalThis.sniptaleLibraryCommand;
    delete globalThis.sniptaleGalleryCommand;
  });
  const page = {
    evaluate: (fn, input) => (input !== undefined ? fn(input) : undefined),
    exposeBinding: () => {},
  };
  const socket = { readyState: 1, send: (raw) => messages.push(JSON.parse(raw)) };
  const clients = await connectProjects(page, {
    grant: () => ({ url: 'original' }),
    disconnect() {},
  });
  const join = async (sequence) => {
    await clients.join(socket, undefined, 'tab', { generation: 'first', sequence });
    clients.disconnect(socket);
    return messages.pop();
  };
  assert.deepEqual((await join(2)).resume, { from: 2, sequence: 4 });
  assert.equal((await join(4)).resume, null);
  assert.equal(views, 0);
  generation = 'second';
  assert.deepEqual((await join(4)).view, { sequence: 4 });
  assert.equal(views, 1);
});

test('denies a settings flag and a cached privileged command after the settings frame closes', async (t) => {
  const { connectProjects } = await import('./project-clients.mjs');
  const { settingsAccess } = await import('./settings-access.mjs');
  const settings = settingsAccess();
  const generation = crypto.randomUUID();
  let writes = 0;
  globalThis.sniptaleLibraryCommand = {
    session: () => generation,
    configure: () => {
      writes++;
      return { success: true };
    },
  };
  t.after(() => {
    delete globalThis.sniptaleLibraryCommand;
  });
  const page = {
    evaluate: (fn, input) => (String(fn).includes('addEventListener') ? undefined : fn(input)),
    exposeBinding: () => {},
  };
  const clients = await connectProjects(page, {}, null, null, settings);
  const socket = { readyState: 1 };
  const input = { action: 'ai', settings: true, message: { type: 'AI_SETTINGS_MUTATION' } };
  const change = { kind: 'configure', input };
  const packet = {
    type: 'edit',
    requestId: crypto.randomUUID(),
    generation,
    version: generation,
    change,
  };
  assert.equal((await clients.request(socket, packet)).error, 'denied');
  const challenge = settings.challenge({
    headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'iframe' },
  });
  const grant = settings.enter(socket, generation, challenge);
  const authorized = { ...packet, change: { ...change, grant } };
  assert.equal((await clients.request(socket, authorized)).accepted.success, true);
  assert.equal((await clients.request({ readyState: 1 }, authorized)).error, 'denied');
  await clients.request(socket, {
    type: 'read',
    generation,
    requestId: crypto.randomUUID(),
    query: { kind: 'settings-close', grant },
  });
  assert.equal((await clients.request(socket, authorized)).error, 'denied');
  assert.equal(writes, 1);
});

test('reconnect cannot repeat an operation after receipt eviction', async () => {
  let runs = 0;
  const submit = projectRequests(async () => ({ accepted: ++runs }));
  const packet = {
    type: 'edit',
    requestId: crypto.randomUUID(),
    generation: crypto.randomUUID(),
    version: crypto.randomUUID(),
    change: { kind: 'video-start' },
  };
  const first = await submit(packet);
  assert.deepEqual(await submit({ ...packet, recover: true }), first);
  for (let i = 0; i < 256; i++) await submit({ ...packet, requestId: crypto.randomUUID() });
  assert.equal((await submit({ ...packet, recover: true })).error, 'unknown-result');
  assert.equal(runs, 257);
});

test('releases the correct navigation veto on disconnect and fences stale marks', async (t) => {
  const { connectProjects } = await import('./project-clients.mjs');
  const generation = crypto.randomUUID();
  const updates = [];
  globalThis.sniptaleLibraryCommand = { session: () => generation };
  globalThis.sniptaleGalleryCommand = { editing: (...args) => updates.push(args) };
  t.after(() => {
    delete globalThis.sniptaleLibraryCommand;
    delete globalThis.sniptaleGalleryCommand;
  });
  const clients = await connectProjects(
    {
      evaluate: async (fn, input) => (input === undefined ? undefined : fn(input)),
      exposeBinding: () => {},
    },
    { disconnect() {} }
  );
  const socket = { readyState: 1 };
  const packet = { generation, type: 'editing', active: false, navigation: true };
  await clients.request(socket, { ...packet, generation: crypto.randomUUID() });
  assert.equal(updates.length, 0);
  await clients.request(socket, packet);
  await clients.request(socket, { ...packet, generation: crypto.randomUUID() });
  clients.disconnect(socket);
  const owner = updates[0][0];
  assert.deepEqual(updates, [
    [owner, false, true],
    [owner, false, false],
  ]);
});
