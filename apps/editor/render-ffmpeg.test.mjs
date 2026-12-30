import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { inspectSystemMp4 } from './render-ffmpeg.mjs';

const signal = new AbortController().signal;
const unavailable = { status: 'unavailable' };
const approved = {
  status: 'verified',
  release: '6.1.1',
  videoFrames: 120,
  audioPackets: 564,
  decodedSamples: 576512,
};
const stat = async (path) => ({
  uid: 0,
  mode: 0o755,
  isFile: () => path.startsWith('/usr/bin/'),
  isDirectory: () => path === '/usr' || path === '/usr/bin',
});

function metadata(complete) {
  const sha = (n) => 'SHA256:' + n.toString(16).padStart(64, '0');
  const track = {
    index: complete ? 1 : 0,
    codec_type: 'audio',
    codec_name: 'aac',
    profile: 'LC',
    channels: 1,
    sample_rate: '48000',
    time_base: '1/48000',
    start_pts: 0,
    duration_ts: 576000,
    extradata_hash: sha(564),
  };
  const packets = Array.from({ length: 564 }, (_, i) => ({
    stream_index: track.index,
    data_hash: sha(i),
    pts: (i - 1) * 1024,
    dts: (i - 1) * 1024,
    duration: i === 563 ? 512 : 1024,
    flags: i ? 'K__' : 'KD_',
    size: '234',
    ...(i
      ? {}
      : {
          side_data_list: [
            { side_data_type: 'Skip Samples', skip_samples: 1024, discard_padding: 0 },
          ],
        }),
  }));
  if (!complete) return { streams: [track], packets };
  const video = {
    index: 0,
    codec_type: 'video',
    codec_name: 'h264',
    pix_fmt: 'yuv420p',
    width: 160,
    height: 90,
    color_space: 'bt709',
    color_range: 'tv',
    time_base: '1/10240',
    start_pts: 0,
    duration_ts: 122880,
  };
  const pictures = Array.from({ length: 120 }, (_, i) => ({
    stream_index: 0,
    pts: i * 1024,
    dts: i * 1024,
    duration: 1024,
  }));
  return { streams: [video, track], packets: [...packets, ...pictures] };
}

// No installed codec or child process is needed for the deterministic refusal cases.
function fixture(change = {}) {
  const calls = [];
  let directory;
  let frames;
  let killed = false;
  function output(file, args) {
    if (args[0] === '-version') {
      const probe = file === '/usr/bin/ffprobe';
      const release = probe && change.release ? change.release : '6.1.1-3ubuntu5';
      const flags = change.flags ?? '--enable-gpl --enable-libx264';
      return Buffer.from(
        (probe ? 'ffprobe' : 'ffmpeg') +
          ' version ' +
          release +
          ' Copyright\nconfiguration: ' +
          flags +
          '\n'
      );
    }
    if (file === '/usr/bin/ffprobe') {
      const complete = args[args.indexOf('-i') + 1].endsWith('result.mp4');
      const report = metadata(complete);
      if (complete) change.mutate?.(report);
      return Buffer.from(JSON.stringify(report));
    }
    if (args.includes('libx264')) return Buffer.from('encoded');
    if (args.at(-1) === 'pipe:1') {
      if (args.includes('gray')) {
        const image = Buffer.alloc(120 * 160 * 90);
        for (let i = 0; i < image.length; ++i) image[i] = frames[4 * i];
        if (change.blank) image.fill(0);
        return image;
      }
      return Buffer.alloc(change.truncated ? 96 : 2 * 576512, 3);
    }
    const path = args.at(-1);
    directory = dirname(path);
    writeFileSync(path, 'synthetic', { flag: 'wx' });
    return Buffer.alloc(0);
  }
  function launch(file, args, options) {
    calls.push({ file, args, options });
    if (change.throw) throw new Error('confidential environment');
    const child = new EventEmitter();
    child.stdin = new Writable({
      write(bytes, _encoding, done) {
        if (args.includes('rgba')) frames = bytes;
        done();
      },
    });
    child.stdout = new PassThrough();
    child.kill = () => {
      killed = true;
      queueMicrotask(() => child.emit('close', null, 'SIGKILL'));
    };
    queueMicrotask(() => {
      if (change.hang) return change.hang();
      if (change.error) return child.emit('error', new Error('private cause'));
      child.stdout.end(change.large ? Buffer.alloc(2 * 1024 * 1024 + 1) : output(file, args));
      if (!killed) child.emit('close', change.exit ?? 0);
    });
    return child;
  }
  return {
    calls,
    killed: () => killed,
    async run(active = signal) {
      const result = await inspectSystemMp4(active, {
        launch,
        platform: 'linux',
        stat: change.stat ?? stat,
        scratchRoot: tmpdir(),
      });
      if (directory) assert.equal(existsSync(directory), false);
      return result;
    },
  };
}

test('checks only fixed system programs with no shell or inherited environment', async () => {
  const probe = fixture();
  const { encode, ...facts } = await probe.run();
  assert.deepEqual(facts, approved);
  assert.equal(probe.calls.length, 9);
  const frameData = new Uint8Array(120 * 160 * 90 * 4);
  const video = await encode(frameData, signal);
  assert.equal(video.toString(), 'encoded');
  await assert.rejects(encode(frameData, signal));
  assert.equal(probe.calls.length, 10);
  for (const { file, options, args } of probe.calls) {
    assert.ok(['/usr/bin/ffmpeg', '/usr/bin/ffprobe'].includes(file));
    assert.deepEqual(options, {
      cwd: '/',
      env: { LC_ALL: 'C' },
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    assert.ok(!args.some((arg) => arg.includes('://')));
    if (args.includes('-i')) assert.ok(args.includes('-protocol_whitelist'));
  }
  const encoder = probe.calls.find(({ args }) => args.includes('libx264')).args;
  assert.deepEqual(probe.calls.at(-1).args, encoder);
  assert.equal(encoder[encoder.indexOf('-i') + 1], 'pipe:0');
  assert.equal(encoder.at(-1), 'pipe:1');
  assert.ok(encoder.includes('-an'));
  assert.ok(!encoder.includes('file'));
  assert.ok(!encoder.includes('-c:a'));
  const mux = probe.calls.find(({ args }) => args.at(-1).endsWith('result.mp4')).args;
  assert.equal(mux[mux.indexOf('-c:a') + 1], 'copy');
});

test('rejects missing, writable, linked and foreign installations before spawning', async () => {
  let starts = 0;
  const launch = () => {
    starts++;
  };
  for (const alter of [
    () => {
      throw new Error('private installation path');
    },
    () => ({ mode: 0o777 }),
    () => ({ mode: 0o4755 }),
    () => ({ uid: 1000 }),
    () => ({ isFile: () => false }),
    () => ({ isDirectory: () => false }),
  ]) {
    const checked = async (path) => ({ ...(await stat(path)), ...alter() });
    assert.deepEqual(
      await inspectSystemMp4(signal, { stat: checked, launch, platform: 'linux' }),
      unavailable
    );
  }
  assert.deepEqual(
    await inspectSystemMp4(signal, { stat, launch, platform: 'win32' }),
    unavailable
  );
  assert.equal(starts, 0);
});

test('refuses incomplete builds and child process errors without returning their private causes', async () => {
  for (const change of [
    { release: '7.0.1' },
    { release: '6.1.1-3ubuntu6' },
    { release: '6.1.1-3ubuntu5'.repeat(10) },
    { flags: '--enable-gpl' },
    { flags: '--enable-libx264' },
    { flags: '--enable-gpl --enable-libx264 --enable-nonfree' },
    { throw: true },
    { exit: 2 },
    { error: true },
    { large: true },
  ]) {
    const probe = fixture(change);
    assert.deepEqual(await probe.run(), unavailable);
    assert.ok(probe.calls.length <= 2);
    if (change.error || change.large) assert.equal(probe.killed(), true);
  }
});

test('requires every AAC packet, timing, priming, track metadata and complete decoded output', async () => {
  for (const mutate of [
    ({ packets }) => {
      packets[100].data_hash = packets[101].data_hash;
    },
    ({ packets }) => {
      packets.splice(45, 1);
    },
    ({ packets }) => {
      packets[60].pts++;
    },
    ({ packets }) => {
      packets[0].side_data_list[0].skip_samples--;
    },
    ({ packets }) => {
      packets[563].duration = 1024;
    },
    ({ streams }) => {
      streams[1].channels = 2;
    },
    ({ streams }) => {
      streams[1].extradata_hash = 'SHA256:' + 'b'.repeat(64);
    },
    ({ packets }) => {
      packets[640].dts--;
    },
    ({ streams }) => {
      streams[0].color_space = 'unknown';
    },
  ])
    assert.deepEqual(await fixture({ mutate }).run(), unavailable);
  assert.deepEqual(await fixture({ blank: true }).run(), unavailable);
  assert.deepEqual(await fixture({ truncated: true }).run(), unavailable);
});

test('terminates and drains the current process on cancellation', async () => {
  const controller = new AbortController();
  const ready = Promise.withResolvers();
  const probe = fixture({ hang: () => ready.resolve() });
  const result = probe.run(controller.signal);
  await ready.promise;
  controller.abort();
  assert.deepEqual(await result, unavailable);
  assert.equal(probe.killed(), true);
  assert.equal(probe.calls.length, 1);
});

test('rejects a replaced binary or malformed input after the synthetic check', async () => {
  let generation = 1;
  const system = fixture({ stat: async (p) => ({ ...(await stat(p)), ino: generation }) });
  const first = await system.run();
  assert.equal(first.status, 'verified');
  generation++;
  const length = system.calls.length;
  await assert.rejects(first.encode(new Uint8Array(6912000), signal), /incompatible/);
  assert.equal(system.calls.length, length);
  const second = await system.run();
  await assert.rejects(second.encode(new Uint8Array(1), signal), /incompatible/);
  assert.equal(system.calls.length, length * 2);
});
