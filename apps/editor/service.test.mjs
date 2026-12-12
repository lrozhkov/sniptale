import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('retries only the original pending publication', async () => {
  let calls = 0;
  const attach = { ...request, type: 'voice.attach' };
  const dispatch = setup(async () => {
    if (++calls === 1) throw new Error('retry-publication');
    return calls;
  });
  await assert.rejects(dispatch(attach), /retry-publication/);
  await assert.rejects(dispatch(request), /request-conflict/);
  assert.deepEqual(await Promise.all([dispatch(attach), dispatch(attach)]), [2, 2]);
  assert.equal(await dispatch(attach), 2);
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
  await assert.rejects(dispatch(attach), /inspect-required/);
  await assert.rejects(dispatch({ ...request, requestId: 'b' }), /inspect-required/);
  await dispatch(inspect);
  await assert.rejects(dispatch({ ...attach, volume: 0.6 }), /request-conflict/);
  assert.equal(await dispatch(attach), 'recovered');
  assert.equal(await dispatch(attach), 'recovered');
  assert.equal(calls, 2);
});

test('keeps window commands separate from project requests', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'editor-'));
  const socket = join(dir, 'api.sock');
  const shown = [];
  const stop = await listen(
    socket,
    () => 'project',
    (settings) => shown.push(settings)
  );
  try {
    const client = await connect(socket);
    await client.show(false);
    await client.show(true);
    assert.deepEqual(shown, [false, true]);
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
