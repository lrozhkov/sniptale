import { spawn } from 'node:child_process';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { isolatedRenderProfile as profile } from '@sniptale/runtime-contracts/video/render-jobs';

const ffmpeg = '/usr/bin/ffmpeg';
const ffprobe = '/usr/bin/ffprobe';
const maxFile = 1024 * 1024;
const maxOutput = 2 * maxFile;
const samples = 48_000 * profile.seconds;
const frames = profile.sourceFps * profile.seconds;
const pixels = profile.width * profile.height;
const digest = /^SHA256:[a-f0-9]{64}$/;
const failed = Object.freeze({ status: 'unavailable' });

function requireProof(ok) {
  if (!ok) throw new Error('incompatible');
}

async function checkPrograms(stat) {
  const identity = [];
  for (const path of ['/usr', '/usr/bin', ffmpeg, ffprobe]) {
    const entry = await stat(path);
    const binary = path === ffmpeg || path === ffprobe;
    if (binary) identity.push(entry.dev, entry.ino, entry.ctimeMs, entry.size);
    requireProof(
      entry.uid === 0 &&
        (entry.mode & 0o6022) === 0 &&
        (binary ? entry.isFile() && (entry.mode & 0o111) !== 0 : entry.isDirectory())
    );
  }
  return identity.join(':');
}

// Wait for close, including after an abort. Do not retain stderr or inherit host credentials.
function run(launch, signal, file, args, input) {
  signal.throwIfAborted();
  const child = launch(file, args, {
    cwd: '/',
    env: { LC_ALL: 'C' },
    shell: false,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  return new Promise((resolve, reject) => {
    let size = 0;
    let refused = false;
    const chunks = [];
    function stop() {
      if (refused) return;
      refused = true;
      child.kill('SIGKILL');
    }
    child.on('error', stop);
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (refused || code !== 0 || signal.aborted) reject(new Error('process-failed'));
      else resolve(Buffer.concat(chunks, size));
    });
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('error', stop);
    child.stdout.on('data', (data) => {
      if (refused) return;
      size += data.length;
      if (size > maxOutput) stop();
      else chunks.push(data);
    });
    child.stdin.on('error', stop);
    if (signal.aborted) stop();
    else child.stdin.end(input);
  });
}

function version(bytes, name) {
  const text = bytes.toString('utf8');
  const [tool, label, build] = text.split(' ', 3);
  requireProof(
    tool === name && label === 'version' && build && /^[A-Za-z0-9.~+_-]{1,60}$/.test(build)
  );
  const [release] = build.split(/[-+~]/, 1);
  const fields = release.split('.');
  requireProof(
    (fields.length === 2 || fields.length === 3) && fields.every((part) => /^\d{1,4}$/.test(part))
  );
  const configuration = /^configuration: (.+)$/m.exec(text)?.[1];
  requireProof(configuration);
  const flags = new Set(configuration.split(/\s+/));
  requireProof(
    flags.has('--enable-gpl') && flags.has('--enable-libx264') && !flags.has('--enable-nonfree')
  );
  return { release, build, configuration };
}

function checkAudio(report) {
  const track = report.streams.find((s) => s.codec_type === 'audio');
  requireProof(
    track?.codec_name === 'aac' &&
      track.profile === 'LC' &&
      track.sample_rate === '48000' &&
      track.channels === 1 &&
      track.time_base === '1/48000' &&
      track.start_pts === 0 &&
      track.duration_ts === samples &&
      digest.test(track.extradata_hash)
  );
  const packets = report.packets.filter((packet) => packet.stream_index === track.index);
  requireProof(packets.length === 1 + Math.ceil(samples / 1024));
  for (const [index, packet] of packets.entries()) {
    const pts = (index - 1) * 1024;
    requireProof(
      packet.pts === pts &&
        packet.dts === pts &&
        packet.duration === Math.min(1024, samples - pts) &&
        Number(packet.size) > 0 &&
        digest.test(packet.data_hash)
    );
    const side = packet.side_data_list ?? [];
    if (!index) {
      requireProof(
        side.length === 1 &&
          side[0].side_data_type === 'Skip Samples' &&
          side[0].skip_samples === 1024 &&
          side[0].discard_padding === 0
      );
    } else requireProof(!side.length);
  }
  return { description: track.extradata_hash, packets };
}

function checkTracks(before, after) {
  requireProof(before.streams.length === 1 && after.streams.length === 2);
  const original = checkAudio(before);
  const audio = checkAudio(after);
  requireProof(original.description === audio.description);
  for (const [index, packet] of audio.packets.entries()) {
    const source = original.packets[index];
    requireProof(
      packet.data_hash === source.data_hash &&
        packet.size === source.size &&
        packet.flags === source.flags
    );
  }

  const track = after.streams.find((s) => s.codec_type === 'video');
  requireProof(
    track?.codec_name === 'h264' &&
      track.pix_fmt === 'yuv420p' &&
      track.width === profile.width &&
      track.height === profile.height &&
      track.color_space === 'bt709' &&
      track.color_range === 'tv' &&
      track.start_pts === 0
  );
  const timescale = Number(/^1\/(\d+)$/.exec(track.time_base)?.[1]);
  const step = timescale / profile.sourceFps;
  requireProof(Number.isSafeInteger(step) && step > 0 && track.duration_ts === frames * step);
  const video = after.packets.filter((packet) => packet.stream_index === track.index);
  requireProof(
    video.length === frames && video.length + audio.packets.length === after.packets.length
  );
  for (const [index, packet] of video.entries()) {
    requireProof(
      packet.pts === index * step && packet.dts === packet.pts && packet.duration === step
    );
  }
  return { videoFrames: video.length, audioPackets: audio.packets.length };
}

function brightness(frame) {
  return 32 + (frame % 8) * 24;
}

function rgba() {
  const result = Buffer.alloc(pixels * frames * 4);
  for (let frame = 0; frame < frames; frame++) {
    const level = brightness(frame);
    result.fill(
      Buffer.from([level, level, level, 255]),
      frame * pixels * 4,
      (frame + 1) * pixels * 4
    );
  }
  return result;
}

// Only a fixed-size sequence of RGBA frames crosses the native boundary. No user container or audio.
async function encodeAvc(execute, framesData) {
  requireProof(framesData instanceof Uint8Array && framesData.length === frames * pixels * 4);
  const bytes = await execute(
    ffmpeg,
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-threads',
      '2',
      '-filter_threads',
      '1',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-video_size',
      profile.width + 'x' + profile.height,
      '-framerate',
      String(profile.sourceFps),
      '-i',
      'pipe:0',

      '-map',
      '0:v:0',
      '-an',
      '-map_metadata',
      '-1',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-colorspace',
      'bt709',
      '-color_range',
      'tv',
      '-c:v',
      'libx264',
      '-threads:v',
      '2',
      '-bf',
      '0',
      '-preset',
      'medium',
      '-crf',
      '18',

      '-fs',
      String(maxFile),
      '-movflags',
      '+empty_moov+frag_keyframe+default_base_moof',
      '-f',
      'mp4',
      'pipe:1',
    ],
    framesData
  );
  requireProof(bytes.length > 0 && bytes.length <= maxFile);
  return bytes;
}

async function checkSample(directory, execute) {
  const source = join(directory, 'audio.mp4');
  const output = join(directory, 'result.mp4');
  const encode = (args, path, input) =>
    execute(
      ffmpeg,
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-n',
        '-filter_threads',
        '1',
        ...args,
        '-fs',
        String(maxFile),
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        path,
      ],
      input
    );
  const inspect = async (path) => {
    const file = await lstat(path);
    requireProof(file.isFile() && file.size > 0 && file.size <= maxFile);
    const bytes = await execute(ffprobe, [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-i',
      path,
      '-show_packets',
      '-show_streams',
      '-show_data_hash',
      'sha256',
      '-of',
      'json',
    ]);
    return JSON.parse(bytes.toString('utf8'));
  };
  // Encode a short pulse once per AAC block. The test has both priming and a partial last packet.
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1024) pcm.writeInt16LE(1024 + (i / 1024) * 24, i * 2);
  await encode(
    [
      '-protocol_whitelist',
      'pipe',
      '-f',
      's16le',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-threads',
      '1',
    ],
    source,
    pcm
  );
  const original = await inspect(source);
  const avc = await encodeAvc(execute, rgba());
  await encode(
    [
      '-protocol_whitelist',
      'pipe',
      '-f',
      'mov',
      '-i',
      'pipe:0',
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-i',
      source,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-map_metadata',
      '-1',
      '-c:v',
      'copy',
      '-c:a',
      'copy',
    ],
    output,
    avc
  );
  const proof = checkTracks(original, await inspect(output));
  const decode = (args) =>
    execute(ffmpeg, [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-filter_threads',
      '1',
      '-threads',
      '2',
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-i',
      output,
      ...args,
      '-threads',
      '1',
      'pipe:1',
    ]);
  const pictures = await decode([
    '-map',
    '0:v:0',
    '-fps_mode',
    'passthrough',
    '-pix_fmt',
    'gray',
    '-f',
    'rawvideo',
  ]);
  requireProof(pictures.length === frames * pixels);
  // Allow rounding through limited-range YUV and lossy AVC. Adjacent gray levels differ by 24.
  for (let i = 0; i < frames; i++) {
    const midpoint = pictures[i * pixels + pixels / 2 + profile.width / 2];
    requireProof(Math.abs(midpoint - brightness(i)) <= 6);
  }
  const audio = await decode(['-map', '0:a:0', '-f', 's16le']);
  requireProof(
    audio.length % 2 === 0 &&
      audio.length / 2 >= samples &&
      audio.length / 2 <= Math.ceil(samples / 1024) * 1024 &&
      audio.some((value) => value !== 0)
  );
  return { ...proof, decodedSamples: audio.length / 2 };
}

/** Internal proof for this host only. It never accepts a project, executable path or command line. */
export async function inspectSystemMp4(
  signal,
  { launch = spawn, stat = lstat, platform = process.platform, scratchRoot = '/tmp' } = {}
) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  const execute = (file, args, input) => run(launch, deadline, file, args, input);
  try {
    requireProof(platform === 'linux');
    deadline.throwIfAborted();
    const identity = await checkPrograms(stat);
    const encoder = version(await execute(ffmpeg, ['-version']), 'ffmpeg');
    const reader = version(await execute(ffprobe, ['-version']), 'ffprobe');
    requireProof(encoder.build === reader.build && encoder.configuration === reader.configuration);
    const directory = await mkdtemp(join(scratchRoot, 'sniptale-mp4-'));
    try {
      const proof = await checkSample(directory, execute);
      deadline.throwIfAborted();
      // Only this host can use the proof. A replacement installation needs a fresh check.
      let used = false;
      async function encode(data, jobSignal) {
        requireProof(!used);
        used = true;
        const lifetime = AbortSignal.any([jobSignal, AbortSignal.timeout(15000)]);
        lifetime.throwIfAborted();
        requireProof((await checkPrograms(stat)) === identity);
        return encodeAvc((file, args, input) => run(launch, lifetime, file, args, input), data);
      }
      return Object.freeze({ status: 'verified', release: encoder.release, ...proof, encode });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  } catch {
    return failed;
  }
}
