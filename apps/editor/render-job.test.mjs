import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isolatedRenderProfile as profile } from '@sniptale/runtime-contracts/video/render-jobs';
import { renderSnapshot } from './render-job.mjs';

const fixtures = 'packages/runtime-contracts/src/video/render-jobs/fixtures/';

function input() {
  const { request: prepare } = JSON.parse(readFileSync(fixtures + 'prepare.json', 'utf8'));
  prepare.plan.profileId = profile.id;
  return {
    prepare,
    recipe: readFileSync(fixtures + 'recipe.json'),
    source: readFileSync('tooling/test/e2e/fixtures/review-avc-aac.mp4'),
  };
}

async function readAll(job, id = profile.id) {
  const { reply } = await job.exchange({ op: 'open' });
  assert.equal(reply.plan.profileId, id);
  for (const [role, descriptor] of [
    ['recipe', reply.snapshot.recipe],
    ['source', reply.snapshot.resources[0]],
  ]) {
    const hash = createHash('sha256');
    for (let offset = 0; offset < descriptor.bytes; offset += profile.maxBlock) {
      const result = await job.exchange({ op: 'read', role, offset });
      hash.update(result.reply);
    }
    assert.equal(hash.digest('hex'), descriptor.sha256);
  }
}

test('rejects a changed revision, digest or unsupported plan before opening a page', async () => {
  let opened = false;
  const engine = {
    async openSnapshot() {
      opened = true;
    },
  };
  const stale = input();
  stale.prepare.snapshot.revision++;
  const changed = input();
  changed.source[0] ^= 1;
  const unsupported = input();
  unsupported.prepare.plan.profileId = 'avc-mf';
  for (const data of [stale, changed, unsupported])
    await assert.rejects(
      renderSnapshot(engine, data, new AbortController().signal),
      /render-failed/
    );
  assert.equal(opened, false);
});

test('pins the admitted bytes, rejects a replay and revokes a late exchange after shutdown', async () => {
  const original = input();
  const messages = [];
  let late;
  let closed = false;
  let refused = false;
  const engine = {
    async openSnapshot(job) {
      original.source.fill(0);
      late = job.exchange;
      return {
        async run() {
          await readAll(job);
          const data = new Uint8Array(profile.maxBlock);
          const write = { op: 'write', offset: 0, data };
          messages.push(await job.exchange(write));
          await assert.rejects(job.exchange(write), /render-exchange-failed/);
          await assert.rejects(
            job.exchange({ ...write, offset: data.length }),
            /render-exchange-failed/
          );
          refused = true;
        },
        async close() {
          closed = true;
        },
      };
    },
  };
  await assert.rejects(
    renderSnapshot(engine, original, new AbortController().signal),
    /render-failed/
  );
  assert.deepEqual(messages, [{ reply: profile.maxBlock }]);
  assert.equal(closed, true);
  assert.equal(refused, true);
  await assert.rejects(late({ op: 'open' }), /render-exchange-failed/);
});

function completeWebm(job, data, bytes) {
  return job.exchange({
    op: 'complete',
    verification: { duration: 12, audio: true, samples: [0, 6, 11.86] },
    receipt: {
      container: 'webm',
      video: 'vp9',
      audio: 'opus',
      videoReencoded: true,
      audioReencoded: true,
      width: 160,
      height: 90,
      durationUs: 12000000,
      bytes,
      sha256: createHash('sha256').update(data).digest('hex'),
    },
  });
}

test('checks the WebM packet grid against the declared Opus pre-skip', async () => {
  const data = readFileSync('tooling/test/e2e/fixtures/review-vp9-opus.webm');
  const source = input();
  source.prepare.plan.fps.numerator = profile.sourceFps;
  const render = () =>
    renderSnapshot(
      {
        async openSnapshot(job) {
          return {
            async run() {
              await readAll(job);
              for (let offset = 0; offset < data.length; offset += profile.maxBlock) {
                const block = data.subarray(offset, offset + profile.maxBlock);
                await job.exchange({ op: 'write', offset, data: block });
              }
              await completeWebm(job, data, data.length);
            },
            async close() {},
          };
        },
      },
      source,
      new AbortController().signal
    );
  const header = data.indexOf('OpusHead');
  assert.ok(header > 0);
  assert.equal(data.readUInt16LE(header + 10), 312);
  assert.deepEqual((await render()).data, data);
  // Keep the timestamps and a matching digest, but declare 5 ms instead of 6.5 ms.
  data.writeUInt16LE(240, header + 10);
  await assert.rejects(render(), /render-failed/);
});

test('discards an incomplete response and a digest-correct file without the promised tracks', async () => {
  for (const expected of [1, 2]) {
    let completed = false;
    const engine = {
      async openSnapshot(job) {
        return {
          async run() {
            await readAll(job);
            const data = new Uint8Array([99, 99]);
            await job.exchange({ op: 'write', offset: 0, data });
            await completeWebm(job, data, expected);
            completed = true;
          },
          async close() {},
        };
      },
    };
    await assert.rejects(
      renderSnapshot(engine, input(), new AbortController().signal),
      /render-failed/
    );
    assert.equal(completed, expected === 2);
  }
});

const avc = () => {
  const data = input();
  Object.assign(data.prepare.plan, {
    profileId: 'ffmpeg-avc-aac',
    audioMode: 'copy',
    fps: { numerator: 10, denominator: 1 },
  });
  return data;
};

test('accepts only ordered opaque RGBA and drains the process on loss of the render page', async () => {
  const data = avc();
  const frame = { op: 'frame', index: 0, data: new Uint8Array(57600).fill(255) };
  const started = Promise.withResolvers();
  let stopped = false;
  async function encode(bytes, signal) {
    assert.equal(bytes.length, 6912000);
    started.resolve();
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    stopped = true;
    throw Error('private');
  }
  let pending;
  const engine = {
    async openSnapshot(job) {
      return {
        async run() {
          await readAll(job, data.prepare.plan.profileId);
          for (let index = 0; index < 119; index++)
            assert.equal((await job.exchange({ ...frame, index })).reply, index + 1);
          pending = assert.rejects(
            job.exchange({ ...frame, index: 119 }),
            /render-exchange-failed/
          );
          await started.promise;
          throw Error('closed page');
        },
        async close() {},
      };
    },
  };
  const signal = new AbortController().signal;
  await assert.rejects(renderSnapshot(engine, data, signal), /render-failed/);
  await assert.rejects(renderSnapshot(engine, data, signal, encode), /render-failed/);
  await pending;
  assert.ok(stopped);
  for (const wrong of [
    { ...frame, index: 1 },
    { ...frame, data: new Uint8Array(57600) },
    { op: 'avc', offset: 0 },
    { op: 'write', offset: 0, data: frame.data },
  ]) {
    let rejected = false;
    const host = {
      async openSnapshot(job) {
        return {
          async run() {
            await readAll(job, data.prepare.plan.profileId);
            await assert.rejects(job.exchange(wrong), /render-exchange-failed/);
            rejected = true;
          },
          async close() {},
        };
      },
    };
    await assert.rejects(renderSnapshot(host, data, signal, assert.fail), /render-failed/);
    assert.ok(rejected);
  }
});

function sized() {
  const data = input();
  const { plan, snapshot } = data.prepare;
  Object.assign(plan, {
    profileId: 'webcodecs-avc-aac',
    targetBytes: 8874171,
    preset: 'size',
    audioMode: 'copy',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
  });
  const value = JSON.parse(data.recipe);
  Object.assign(value.source, { width: 1920, height: 1080, durationUs: 30000000 });
  value.range.endUs = plan.durationUs;
  value.review.background.layout = { padding: 0, cornerRadius: 0 };
  data.recipe = Buffer.from(JSON.stringify(value));
  snapshot.recipe = {
    bytes: data.recipe.length,
    sha256: createHash('sha256').update(data.recipe).digest('hex'),
  };
  data.bitrate = 2190973;
  return data;
}

test('rejects size progress outside output, stale receipts and invalid MP4 before publication', async () => {
  for (const step of ['early', 'frames', 'repeat', 'after', 'wrong-duration', 'bad-file']) {
    const data = sized();
    let reached = false;
    const engine = {
      async openSnapshot(job) {
        return {
          async run() {
            const { reply } = await job.exchange({ op: 'open' });
            assert.deepEqual(reply, { prepare: data.prepare, bitrate: data.bitrate });
            const progress = { op: 'progress', frames: 30 };
            if (step !== 'early') {
              for (const [role, descriptor] of [
                ['recipe', reply.prepare.snapshot.recipe],
                ['source', reply.prepare.snapshot.resources[0]],
              ]) {
                for (let offset = 0; offset < descriptor.bytes; offset += profile.maxBlock)
                  await job.exchange({ op: 'read', role, offset });
              }
              assert.deepEqual(await job.exchange(progress), { reply: 30 });
            }
            if (step === 'early' || step === 'frames' || step === 'repeat') {
              await assert.rejects(
                job.exchange(
                  step === 'frames'
                    ? { op: 'frame', index: 0, data: new Uint8Array(57600).fill(255) }
                    : progress
                )
              );
            } else {
              const bytes = new Uint8Array([0, 2, 4, 8]);
              await job.exchange({ op: 'write', offset: 0, data: bytes });
              if (step === 'after')
                await assert.rejects(job.exchange({ op: 'progress', frames: 60 }));
              else {
                const last = job.exchange({
                  op: 'complete-size',
                  receipt: {
                    container: 'mp4',
                    video: 'avc',
                    audio: 'aac',
                    audioReencoded: false,
                    videoReencoded: true,
                    width: 1920,
                    height: 1080,
                    durationUs: 30000000,
                    bytes: bytes.length,
                    sha256: createHash('sha256').update(bytes).digest('hex'),
                  },
                  verification:
                    step === 'wrong-duration'
                      ? { audio: true, duration: 12, samples: [0, 6, 11.86] }
                      : { audio: true, duration: 30, samples: [0, 15, 29.7] },
                });
                if (step === 'wrong-duration') await assert.rejects(last);
                else assert.equal((await last).finished, 'complete');
              }
            }
            reached = true;
          },
          async close() {},
        };
      },
    };
    await assert.rejects(
      renderSnapshot(engine, data, new AbortController().signal),
      /render-failed/
    );
    assert.ok(reached, step);
  }
});
