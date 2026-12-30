import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openRenderStorage } from './render-storage.mjs';
import { createRenderState } from './render-state.mjs';

const day = 86400000;
const descriptor = (bytes) => ({
  sha256: createHash('sha256').update(bytes).digest('hex'),
  bytes: bytes.length,
});
const output = Buffer.from('encoded');
const receipt = {
  container: 'webm',
  video: 'vp9',
  audio: 'opus',
  videoReencoded: true,
  audioReencoded: true,
  width: 160,
  height: 90,
  durationUs: 12000000,
  ...descriptor(output),
};

async function fixture(t, engine) {
  const home = await mkdtemp(join(tmpdir(), 'render-state-'));
  const storage = openRenderStorage({ home });
  const access = { connectionId: randomUUID(), port: 3121, owner: randomUUID() };
  const prepare = JSON.parse(
    await readFile('packages/runtime-contracts/src/video/render-jobs/fixtures/prepare.json', 'utf8')
  ).request;
  prepare.plan.profileId = 'webcodecs-vp9-opus';
  const data = [Buffer.from('recipe'), Buffer.alloc(65542, 8)];
  prepare.snapshot.recipe = descriptor(data[0]);
  prepare.snapshot.resources = [descriptor(data[1])];
  const pending = Promise.withResolvers();
  let time = Date.now();
  let selected;
  let received;
  function open() {
    return createRenderState({
      storage: storage.storage,
      engine,
      run: (_engine, input, _signal, encode) => {
        received = input;
        selected = encode;
        return pending.promise;
      },
      now: () => time,
    });
  }
  let state = open();
  t.after(async () => {
    pending.resolve({ receipt, data: output });
    await state.close();
    storage.close();
    await rm(home, { recursive: true, force: true });
  });
  const command = (request, session = access, bitrate) =>
    state.exchange(session, {
      op: 'command',
      bitrate,
      message: { connectionId: session.connectionId, request },
    }).message.reply;
  const grant = (jobId, index, offset) =>
    command({
      op: 'grant',
      jobId,
      direction: 'upload',
      sha256: descriptor(data[index]).sha256,
      offset,
      length: Math.min(65536, data[index].length - offset),
    });
  function upload(ticket, index, offset, damaged = false) {
    const bytes = data[index].subarray(offset, offset + 65536);
    return state.exchange(access, {
      op: 'upload',
      ticket,
      bytes: bytes.toString('base64url'),
      digest: damaged ? '0'.repeat(64) : descriptor(bytes).sha256,
    });
  }
  function start() {
    const { jobId } = command(prepare);
    for (const [index, pos] of [
      [0, 0],
      [1, 0],
      [1, 65536],
    ])
      assert.equal(upload(grant(jobId, index, pos).ticket, index, pos).op, 'stored');
    assert.equal(command({ op: 'start', jobId }).state.phase, 'running');
    return jobId;
  }
  return {
    access,
    get received() {
      return received;
    },
    size: (settings, session = access, until = time + day) =>
      state.checkMp4(session, new AbortController().signal, time + 30000, until, settings),
    get selected() {
      return selected;
    },
    check: (session = access) =>
      state.checkMp4(session, new AbortController().signal, time + 30000, time + day),
    prepare,
    command,
    upload,
    start,
    grant,
    time(ms) {
      time += ms;
    },
    revoke() {
      state.revoke(access);
    },
    block(ticket, session = access) {
      return state.exchange(session, { op: 'download', ticket });
    },
    async finish(result = receipt) {
      pending.resolve({ receipt: result, data: output });
      await new Promise((resolve) => setImmediate(resolve));
    },
    async reopen() {
      const id = state.serverId;
      await state.close();
      state = open();
      assert.equal(state.serverId, id);
    },
  };
}

test('serializes competing preparations and resumes only committed bytes', async (t) => {
  const f = await fixture(t);
  const a = f.command(f.prepare);
  assert.equal(f.command({ ...f.prepare, key: randomUUID() }).code, 'busy');
  assert.equal(
    f.command({ ...f.prepare, snapshot: { ...f.prepare.snapshot, revision: 3 } }).code,
    'conflict'
  );
  assert.equal(
    f.command({ op: 'status', jobId: a.jobId }, { ...f.access, owner: 'other' }).code,
    'missing'
  );
  assert.equal(f.command({ op: 'start', jobId: a.jobId }).code, 'missing');
  const first = f.grant(a.jobId, 1, 0);
  assert.equal(f.upload(first.ticket, 1, 0, true).op, 'denied');
  assert.equal(f.upload(first.ticket, 1, 0).op, 'denied');
  const expired = f.grant(a.jobId, 1, 0);
  f.time(30000);
  assert.equal(f.upload(expired.ticket, 1, 0).op, 'denied');
  assert.equal(f.upload(f.grant(a.jobId, 1, 0).ticket, 1, 0).op, 'stored');
  await f.reopen();
  const b = f.command(f.prepare);
  assert.equal(a.jobId, b.jobId);
  assert.deepEqual(
    b.missing.map((item) => item.offset),
    [0, 65536]
  );
  f.time(day - 30000);
  assert.equal(f.command(f.prepare).code, 'expired');
  assert.equal(f.command({ ...f.prepare, key: randomUUID() }).op, 'prepared');
});

test('prevents late completion after cancellation or owner replacement', async (t) => {
  const f = await fixture(t);
  const jobId = f.start();
  f.revoke();
  await f.finish();
  assert.equal(f.command({ op: 'status', jobId }).state.phase, 'cancelled');
  assert.equal(f.command({ op: 'release', jobId }).op, 'released');
  const next = f.command({ ...f.prepare, key: randomUUID() });
  assert.equal(f.command({ op: 'cancel', jobId: next.jobId }).state.phase, 'cancelled');
});

test('recovers exact jobs on reopen and expires payloads without extending retention', async (t) => {
  const f = await fixture(t);
  const jobId = f.start();
  await f.finish();
  await f.reopen();
  const query = { op: 'status', jobId };
  const { state } = f.command(query);
  assert.deepEqual(state.result, receipt);
  f.time(day - 1);
  assert.equal(f.command(query).state.expiresAtEpochMs, state.expiresAtEpochMs);
  f.time(1);
  assert.equal(f.command(query).code, 'expired');
  f.time(7 * day);
  assert.equal(f.command(query).code, 'missing');
});

test('requires matching publication before release', async (t) => {
  const f = await fixture(t);
  const jobId = f.start();
  await f.finish();
  const ack = { op: 'ack', jobId, durable: true, bytes: receipt.bytes, sha256: receipt.sha256 };
  const release = { op: 'release', jobId };
  assert.equal(f.command(release).code, 'stale');
  const grant = f.command({
    op: 'grant',
    jobId,
    direction: 'download',
    sha256: receipt.sha256,
    length: receipt.bytes,
    offset: 0,
  });
  assert.equal(f.block(grant.ticket, { ...f.access }).op, 'denied');
  assert.equal(f.block(grant.ticket).digest, receipt.sha256);
  assert.equal(f.block(grant.ticket).op, 'denied');
  assert.equal(f.command({ ...ack, bytes: 42 }).code, 'integrity');
  assert.equal(f.command(ack).op, 'acknowledged');
  await f.reopen();
  assert.equal(f.command(ack).op, 'acknowledged');
  assert.equal(f.command(release).op, 'released');
  assert.equal(f.command(release).op, 'released');
});

const avc = {
  profileId: 'ffmpeg-avc-aac',
  audioMode: 'copy',
  fps: { numerator: 10, denominator: 1 },
};
const mp4Result = {
  ...receipt,
  container: 'mp4',
  video: 'avc',
  audio: 'aac',
  audioReencoded: false,
};
const encode = async () => {};
const installed = { probeSystemMp4: async () => ({ status: 'verified', encode }) };

test('binds MP4 preparation, blocks and start to one live session and an immutable profile', async (t) => {
  const f = await fixture(t, installed);
  const old = structuredClone(f.prepare);
  Object.assign(f.prepare.plan, avc);
  assert.deepEqual(f.command(f.prepare), { op: 'error', code: 'unsupported', retryable: false });
  assert.equal((await f.check()).op, 'mp4-v1');
  assert.equal(f.command(f.prepare, { ...f.access }).code, 'unsupported');
  const { jobId } = f.command(f.prepare);
  assert.equal(f.command(old).code, 'conflict');
  const first = f.grant(jobId, 0, 0);
  assert.equal(f.upload(first.ticket, 0, 0).op, 'stored');
  f.time(45000);
  const late = f.grant(jobId, 1, 0);
  f.time(15000);
  assert.equal(f.upload(late.ticket, 1, 0).op, 'denied');
  assert.equal(f.grant(jobId, 1, 0).code, 'unsupported');
  assert.equal(f.command({ op: 'start', jobId }).code, 'unsupported');
  assert.equal(f.command(f.prepare).code, 'unsupported');
  await f.reopen();
  assert.equal(f.command(f.prepare).code, 'unsupported');
  assert.equal((await f.check()).op, 'mp4-v1');
  assert.equal(f.grant(jobId, 1, 0).code, 'unsupported');
  assert.deepEqual(f.command(f.prepare).missing, [
    { sha256: f.prepare.snapshot.resources[0].sha256, offset: 0 },
  ]);
  for (const pos of [0, 65536])
    assert.equal(f.upload(f.grant(jobId, 1, pos).ticket, 1, pos).op, 'stored');
  assert.equal(f.command({ op: 'start', jobId }).state.phase, 'running');
  await f.finish(mp4Result);
  assert.equal(f.selected, encode);
  assert.equal(f.command({ op: 'status', jobId }).state.phase, 'ready');
});

test('restores a ready MP4 without a live encoder', async (t) => {
  let available = true;
  const f = await fixture(t, {
    probeSystemMp4: async () =>
      available ? installed.probeSystemMp4() : { status: 'unavailable' },
  });
  Object.assign(f.prepare.plan, avc);
  await f.check();
  const jobId = f.start();
  await f.finish(mp4Result);
  available = false;
  await f.reopen();
  assert.equal((await f.check()).op, 'denied');
  assert.deepEqual(f.command(f.prepare).missing, []);
  assert.deepEqual(f.command({ op: 'status', jobId }).state.result, mp4Result);
  const { bytes, sha256 } = mp4Result;
  const { ticket } = f.command({
    op: 'grant',
    direction: 'download',
    jobId,
    sha256,
    length: bytes,
    offset: 0,
  });
  assert.equal(f.block(ticket).digest, sha256);
  const ack = { op: 'ack', jobId, durable: true, bytes, sha256 };
  assert.equal(f.command(ack).op, 'acknowledged');
  assert.equal(f.command(ack).op, 'acknowledged');
  assert.equal(f.command({ op: 'release', jobId }).op, 'released');
  assert.equal(f.command({ ...f.prepare, key: randomUUID() }).code, 'unsupported');
});

test('discards a delayed system check on revoke or expiry', async (t) => {
  for (const reason of ['expire', 'revoke']) {
    const pending = Promise.withResolvers();
    const f = await fixture(t, { probeSystemMp4: () => pending.promise });
    Object.assign(f.prepare.plan, avc);
    const attempt = f.check();
    assert.equal((await f.check()).op, 'denied');
    if (reason === 'expire') f.time(30000);
    else f.revoke();
    pending.resolve(await installed.probeSystemMp4());
    assert.equal((await attempt).op, 'denied');
    assert.equal(f.command(f.prepare).code, 'unsupported');
  }
});

test('keeps the managed size profile outside both paired grants', async (t) => {
  const f = await fixture(t, installed);
  const plan = {
    ...f.prepare.plan,
    profileId: 'webcodecs-avc-aac',
    preset: 'size',
    targetBytes: 8874171,
    audioMode: 'copy',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
  };
  const denied = { op: 'error', code: 'unsupported', retryable: false };
  assert.deepEqual(f.command({ ...f.prepare, plan }), denied);
  assert.equal((await f.check()).op, 'mp4-v1');
  assert.deepEqual(f.command({ ...f.prepare, plan }), denied);
  assert.ok(f.command(f.prepare).jobId);
});

const sizedPlan = {
  profileId: 'webcodecs-avc-aac',
  width: 1920,
  height: 1080,
  durationUs: 30000000,
  fps: { numerator: 30, denominator: 1 },
  videoMode: 'render',
  audioMode: 'copy',
  preset: 'size',
  presetVersion: 1,
  targetBytes: 8874171,
};
const sizeProbe = { op: 'size-v1', plan: sizedPlan, bitrate: 2190973 };

function sizeEngine(onOpen = () => {}) {
  return {
    ...installed,
    async openSnapshot({ exchange }) {
      return {
        async run() {
          const { reply } = exchange({ op: 'open' });
          assert.deepEqual(reply, { ...sizeProbe, op: 'probe-size' });
          await onOpen();
          assert.equal(exchange({ op: 'checked-size' }).finished, 'complete');
        },
        async close() {},
      };
    },
  };
}

test('binds size, bitrate and session before upload and resumes only the approved snapshot', async (t) => {
  const f = await fixture(t, sizeEngine());
  f.prepare.plan = sizedPlan;
  f.prepare.snapshot.features = ['background', 'window'];
  const prepare = (plan = sizedPlan, bitrate = sizeProbe.bitrate, session = f.access) =>
    f.command({ ...f.prepare, plan }, session, bitrate);
  const changed = { ...sizedPlan, targetBytes: sizedPlan.targetBytes + 1 };
  assert.equal(prepare().code, 'unsupported');
  const approval = await f.size(sizeProbe);
  assert.equal(approval.op, 'size-v1');
  assert.equal(approval.offer.profiles[0].profileId, sizedPlan.profileId);
  assert.equal(f.command(f.prepare).code, 'unsupported');
  assert.equal(prepare(changed).code, 'unsupported');
  assert.equal(prepare({ ...sizedPlan, durationUs: 20000000 }).code, 'unsupported');
  assert.equal(prepare(sizedPlan, 2190974).code, 'unsupported');
  assert.equal(prepare(sizedPlan, 2190973, { ...f.access }).code, 'unsupported');
  assert.equal(f.command({ ...f.prepare, plan: { ...sizedPlan, ...avc } }).code, 'unsupported');
  const { jobId } = prepare();
  assert.ok(jobId);
  assert.equal(prepare(changed).code, 'conflict');
  assert.equal(prepare(sizedPlan, 2190974).code, 'conflict');
  assert.equal(f.upload(f.grant(jobId, 0, 0).ticket, 0, 0).op, 'stored');
  const ticket = f.grant(jobId, 1, 0).ticket;
  assert.equal((await f.check()).op, 'mp4-v1');
  assert.equal(f.upload(ticket, 1, 0).op, 'denied');
  assert.equal(f.grant(jobId, 1, 0).code, 'unsupported');
  assert.equal(prepare().code, 'unsupported');
  assert.equal((await f.size(sizeProbe)).op, 'size-v1');
  assert.equal(prepare().jobId, jobId);
  assert.equal(f.upload(f.grant(jobId, 1, 0).ticket, 1, 0).op, 'stored');
  f.time(45000);
  const late = f.grant(jobId, 1, 65536).ticket;
  f.time(15000);
  assert.equal(f.upload(late, 1, 65536).op, 'denied');
  assert.equal(f.command({ op: 'start', jobId }).code, 'unsupported');
  await f.reopen();
  assert.equal(prepare().code, 'unsupported');
  await f.size(sizeProbe);
  assert.equal(f.grant(jobId, 1, 65536).code, 'unsupported');
  assert.deepEqual(prepare().missing, [
    { sha256: f.prepare.snapshot.resources[0].sha256, offset: 65536 },
  ]);
  assert.equal(f.upload(f.grant(jobId, 1, 65536).ticket, 1, 65536).op, 'stored');
  assert.equal(f.command({ op: 'start', jobId }).state.phase, 'running');
  const result = { ...mp4Result, width: 1920, height: 1080, durationUs: 30000000 };
  await f.finish(result);
  assert.equal(f.selected, undefined);
  assert.equal(f.received.bitrate, sizeProbe.bitrate);
  assert.deepEqual(f.received.prepare, f.prepare);
  await f.reopen();
  assert.deepEqual(prepare().missing, []);
  assert.deepEqual(f.command({ op: 'status', jobId }).state.result, result);
  assert.equal(
    f.command({ op: 'ack', jobId, bytes: result.bytes, sha256: result.sha256, durable: true }).op,
    'acknowledged'
  );
  assert.equal(f.command({ op: 'release', jobId }).op, 'released');
});

test('refuses a late or unavailable size probe without changing the WebM route', async (t) => {
  const started = Promise.withResolvers();
  const waiting = Promise.withResolvers();
  const f = await fixture(
    t,
    sizeEngine(() => {
      started.resolve();
      return waiting.promise;
    })
  );
  const pending = f.size(sizeProbe);
  await started.promise;
  assert.equal((await f.check()).op, 'denied');
  f.revoke();
  waiting.resolve();
  assert.equal((await pending).op, 'denied');
  assert.equal(
    f.command({ ...f.prepare, plan: sizedPlan }, f.access, sizeProbe.bitrate).code,
    'unsupported'
  );
  assert.equal(f.command(f.prepare).op, 'prepared');
  const missing = await fixture(t, installed);
  assert.equal((await missing.size(sizeProbe)).op, 'denied');
  assert.equal(missing.command(missing.prepare).op, 'prepared');
});
