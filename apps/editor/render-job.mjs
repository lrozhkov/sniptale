import { createHash } from 'node:crypto';
import { BufferSource, EncodedPacketSink, Input, MP4, WEBM } from 'mediabunny';
import {
  isolatedExchangeSchema,
  localPreparationSchema,
  matchesSizeVerification,
  sizeProbeSchema,
  sizeOpeningSchema,
  sizeVideoFrames,
  sizeMp4Profile as sized,
  managedMp4Profile as mp4,
  isolatedRenderProfile as profile,
  parseIsolatedRecipe,
} from '@sniptale/runtime-contracts/video/render-jobs';

const digest = (data) => createHash('sha256').update(data).digest('hex');

function requireJob(ok) {
  if (!ok) throw new Error('invalid-render-job');
}

function verifiedCopy(bytes, descriptor) {
  requireJob(bytes instanceof Uint8Array && bytes.length === descriptor.bytes);
  const copy = new Uint8Array(bytes);
  requireJob(digest(copy) === descriptor.sha256);
  return copy;
}

// A fresh binding owns one verified snapshot. Neither side supplies paths or object names.
function createExchange(input, signal, encode) {
  const request = localPreparationSchema.parse(input.prepare);
  const size = request.plan.profileId === sized.id;
  const opening = size
    ? sizeOpeningSchema.parse({ prepare: request, bitrate: input.bitrate })
    : request;
  let progress = 0;
  const avc = request.plan.profileId === mp4.id;
  requireJob(avc ? typeof encode === 'function' : !encode);
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal]);
  let frames;
  let encoding;
  let video;
  const recipe = verifiedCopy(input.recipe, request.snapshot.recipe);
  parseIsolatedRecipe(request, recipe);
  const source = verifiedCopy(input.source, request.snapshot.resources[0]);
  const parts = [];
  let phase = 'open';
  let offset = 0;
  let result;

  function advance(next) {
    phase = next;
    offset = 0;
  }

  async function frame(message) {
    requireJob(phase === 'frames' && offset === message.index);
    for (let i = 3; i < message.data.length; i += 4) requireJob(message.data[i] === 255);
    frames ??= Buffer.alloc(mp4.frames * mp4.frameBytes);
    frames.set(message.data, offset * mp4.frameBytes);
    if (++offset < mp4.frames) return { reply: offset };
    advance('encoding');
    encoding = encode(frames, active);
    const bytes = await encoding;
    active.throwIfAborted();
    requireJob(
      phase === 'encoding' &&
        bytes instanceof Uint8Array &&
        bytes.length > 0 &&
        bytes.length <= mp4.maxVideoBytes
    );
    video = bytes;
    frames = undefined;
    advance('avc');
    return { reply: video.length };
  }

  function exchange(input) {
    const message = isolatedExchangeSchema.parse(input);
    switch (message.op) {
      case 'open':
        requireJob(phase === 'open');
        advance('recipe');
        return { reply: opening };
      case 'read': {
        requireJob(phase === message.role && message.offset === offset);
        const object = phase === 'recipe' ? recipe : source;
        const reply = object.slice(offset, offset + profile.maxBlock);
        offset += reply.length;
        if (offset === object.length)
          advance(phase === 'recipe' ? 'source' : avc ? 'frames' : 'output');
        return { reply };
      }
      case 'checked-size':
        throw Error('invalid-render-job');
      case 'progress':
        requireJob(
          size &&
            phase === 'output' &&
            !offset &&
            message.frames > progress &&
            message.frames <= sizeVideoFrames(request.plan.durationUs)
        );
        progress = message.frames;
        return { reply: progress };
      case 'frame':
        return frame(message);
      case 'avc': {
        requireJob(phase === 'avc' && message.offset === offset);
        const reply = new Uint8Array(video.subarray(offset, offset + profile.maxBlock));
        offset += reply.length;
        if (offset === video.length) advance('output');
        return { reply };
      }
      case 'write':
        requireJob(phase === 'output' && message.offset === offset);
        requireJob(message.data.length <= profile.maxBytes - offset);
        parts.push(Buffer.from(message.data));
        offset += message.data.length;
        // Only the last block can be short. Bound both byte count and part count.
        if (message.data.length < profile.maxBlock) phase = 'last';
        return { reply: offset };
      case 'complete-size':
      case 'complete': {
        const { receipt } = message;
        requireJob(
          (message.op === 'complete-size') === size &&
            receipt.container === (size ? sized : avc ? mp4 : profile).container
        );
        if (size)
          requireJob(
            receipt.durationUs === request.plan.durationUs &&
              matchesSizeVerification(request.plan, message.verification)
          );
        if (avc) requireJob(message.verification.duration === mp4.seconds);
        requireJob((phase === 'output' || phase === 'last') && offset === receipt.bytes);
        const data = Buffer.concat(parts, offset);
        requireJob(digest(data) === receipt.sha256);
        result = { data, receipt, verification: message.verification };
        advance('complete');
        return { reply: null, finished: 'complete' };
      }
      case 'failed':
        advance('failed');
        return { reply: null, finished: 'failed' };
    }
  }

  return {
    fps: request.plan.fps.numerator,
    sizedInput: size ? { source, plan: request.plan } : undefined,
    encodedVideo: () => video,
    job: {
      async exchange(message) {
        try {
          signal.throwIfAborted();
          requireJob(phase !== 'complete' && phase !== 'failed' && phase !== 'closed');
          return await exchange(message);
        } catch {
          advance('failed');
          throw new Error('render-exchange-failed');
        }
      },
    },
    finish() {
      requireJob(phase === 'complete' && result);
      return result;
    },
    async close() {
      advance('closed');
      controller.abort();
      await encoding?.catch(() => undefined);
      frames = undefined;
      video = undefined;
      parts.length = 0;
      result = undefined;
    },
  };
}

async function checkAvc(video, audio, encoded, signal) {
  requireJob(
    video.codec === mp4.video &&
      audio.codec === mp4.audio &&
      (await audio.getNumberOfChannels()) === 1 &&
      (await audio.getTimeResolution()) === 48000
  );
  const original = new Input({ source: new BufferSource(encoded), formats: [MP4] });
  try {
    const track = await original.getPrimaryVideoTrack();
    requireJob(track?.codec === mp4.video);
    const packets = new EncodedPacketSink(track).packets();
    let i = 0;
    for await (const packet of new EncodedPacketSink(video).packets()) {
      signal.throwIfAborted();
      const expected = await packets.next();
      requireJob(
        i < mp4.frames &&
          !expected.done &&
          packet.timestamp === i / mp4.fps &&
          packet.duration === 1 / mp4.fps &&
          packet.byteLength &&
          Buffer.from(packet.data).equals(expected.value.data)
      );
      i++;
    }
    requireJob(i === mp4.frames && (await packets.next()).done);
  } finally {
    original.dispose();
  }
  let n = 0;
  for await (const packet of new EncodedPacketSink(audio).packets()) {
    signal.throwIfAborted();
    requireJob(
      n < 564 &&
        packet.byteLength &&
        packet.timestamp === ((n - 1) * 1024) / 48000 &&
        packet.duration === (n === 563 ? 512 : 1024) / 48000
    );
    n++;
  }
  requireJob(n === 564);
}

// The page decoded samples. Independently check the full CFR grid and every AAC packet
// against the verified source before giving the host writer any bytes.
async function checkSizeMedia(video, audio, original, plan, signal) {
  const count = sizeVideoFrames(plan.durationUs);
  const samples = count * 1600;
  requireJob(
    video.codec === sized.video &&
      audio.codec === sized.audio &&
      (await video.getRotation()) === 0 &&
      !(await video.getFlip()) &&
      !(await video.hasHighDynamicRange()) &&
      (await video.getCodedWidth()) === sized.width &&
      (await video.getCodedHeight()) === sized.height &&
      (await audio.getTimeResolution()) === 48000
  );
  let frame = 0;
  for await (const packet of new EncodedPacketSink(video).packets()) {
    signal.throwIfAborted();
    requireJob(
      frame < count &&
        packet.byteLength &&
        (frame > 0 || packet.type === 'key') &&
        packet.timestamp === frame / sized.fps &&
        packet.duration === 1 / sized.fps
    );
    frame++;
  }
  requireJob(frame === count);
  const input = new Input({ source: new BufferSource(original), formats: [MP4] });
  try {
    const source = await input.getPrimaryAudioTrack();
    requireJob(source?.codec === sized.audio && (await source.getTimeResolution()) === 48000);
    const config = await source.getDecoderConfig();
    const copy = await audio.getDecoderConfig();
    requireJob(
      config?.codec === 'mp4a.40.2' &&
        copy?.codec === config.codec &&
        config.numberOfChannels === 1 &&
        copy.numberOfChannels === 1 &&
        config.sampleRate === 48000 &&
        copy.sampleRate === 48000 &&
        config.description &&
        copy.description &&
        Buffer.from(config.description).equals(Buffer.from(copy.description))
    );
    const packets = new EncodedPacketSink(source).packets();
    let index = 0;
    for await (const packet of new EncodedPacketSink(audio).packets()) {
      signal.throwIfAborted();
      const original = await packets.next();
      const position = (index - 1) * 1024;
      requireJob(
        !original.done &&
          position < samples &&
          packet.byteLength &&
          packet.timestamp === position / 48000 &&
          packet.timestamp === original.value.timestamp &&
          packet.duration === Math.min(1024, samples - position) / 48000 &&
          packet.duration === original.value.duration &&
          packet.type === original.value.type &&
          Buffer.from(packet.data).equals(original.value.data)
      );
      index++;
    }
    requireJob(index === Math.ceil(samples / 1024) + 1 && (await packets.next()).done);
  } finally {
    input.dispose();
  }
}

// The WebM demuxer subtracts CodecDelay in track ticks. Derive the expected origin
// from OpusHead, independently of the timestamps. This profile permits one priming packet.
async function opusDelayMs(audio) {
  const config = await audio.getDecoderConfig();
  requireJob(config?.description && (await audio.getTimeResolution()) === 1000);
  const head = Buffer.from(config.description);
  requireJob(
    head.length === 19 &&
      head.subarray(0, 8).equals(Buffer.from('OpusHead')) &&
      head[8] === 1 &&
      head[9] === config.numberOfChannels &&
      head[18] === 0
  );
  const preSkip = head.readUInt16LE(10);
  requireJob(preSkip <= 960);
  return Math.round((preSkip * 1000) / 48000);
}

// Validate the bytes, independently of the page's receipt. Opus can have a partial final packet.
async function checkResult(data, fps, signal, encoded, sizedInput) {
  const dimensions = sizedInput?.plan ?? profile;
  const input = new Input({
    source: new BufferSource(data),
    formats: [encoded || sizedInput ? MP4 : WEBM],
  });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    requireJob(
      video &&
        audio &&
        (await input.getTracks()).length === 2 &&
        (await video.getDisplayWidth()) === dimensions.width &&
        (await video.getDisplayHeight()) === dimensions.height &&
        (await audio.getSampleRate()) === 48000
    );
    if (sizedInput)
      return await checkSizeMedia(video, audio, sizedInput.source, sizedInput.plan, signal);
    if (encoded) return await checkAvc(video, audio, encoded, signal);
    requireJob(video.codec === profile.video && audio.codec === profile.audio);
    const tick = 1 / (await video.getTimeResolution());
    let frames = 0;
    for await (const packet of new EncodedPacketSink(video).packets()) {
      signal.throwIfAborted();
      requireJob(packet.byteLength && Math.abs(packet.timestamp - frames / fps) <= tick);
      requireJob(++frames <= fps * profile.seconds);
    }
    requireJob(frames === fps * profile.seconds);
    // WebM SimpleBlock has no duration at cluster boundaries. Check the actual timeline
    // of this WebCodecs profile (20 ms Opus, one encoder priming packet, 1 ms ticks).
    const delay = await opusDelayMs(audio);
    let count = 0;
    for await (const packet of new EncodedPacketSink(audio).packets()) {
      signal.throwIfAborted();
      requireJob(packet.byteLength && count <= profile.seconds * 50);
      const ms = Math.round(packet.timestamp * 1000);
      requireJob(Math.abs(ms + delay - count * 20) <= 1);
      count++;
    }
    requireJob(count >= profile.seconds * 50 + (delay > 0 ? 1 : 0));
  } finally {
    input.dispose();
  }
}

/** Probe the packaged encoder in a disposable context. No source, names, write or frame operations. */
export async function probeSize(engine, settings, signal) {
  const request = sizeProbeSchema.parse(settings);
  const active = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  let session;
  let phase = 'open';
  try {
    active.throwIfAborted();
    session = await engine.openSnapshot(
      {
        exchange(value) {
          active.throwIfAborted();
          const message = isolatedExchangeSchema.parse(value);
          if (phase === 'open' && message.op === 'open') {
            phase = 'probe';
            return { reply: request };
          }
          const ok = phase === 'probe' && message.op === 'checked-size';
          phase = ok ? 'done' : 'failed';
          return { reply: null, finished: ok ? 'complete' : 'failed' };
        },
      },
      active
    );
    await session.run();
    active.throwIfAborted();
    requireJob(phase === 'done');
  } finally {
    await session?.close();
  }
}

/** Run an already authorized snapshot in a private context. No file or publication rights. */
export async function renderSnapshot(engine, input, signal, encode) {
  let operation;
  let session;
  let result;
  try {
    signal.throwIfAborted();
    const active =
      input.prepare?.plan?.profileId === sized.id
        ? AbortSignal.any([signal, AbortSignal.timeout(180000)])
        : signal;
    operation = createExchange(input, active, encode);
    session = await engine.openSnapshot(operation.job, active);
    signal.throwIfAborted();
    await session.run();
    signal.throwIfAborted();
    result = operation.finish();
    await checkResult(
      result.data,
      operation.fps,
      active,
      operation.encodedVideo(),
      operation.sizedInput
    );
    active.throwIfAborted();
  } catch {
    throw new Error(signal.aborted ? 'cancelled' : 'render-failed');
  } finally {
    await operation?.close();
    await session?.close();
  }
  signal.throwIfAborted();
  return result;
}
