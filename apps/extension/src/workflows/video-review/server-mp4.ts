import {
  BlobSource,
  EncodedPacketSink,
  Input,
  MP4,
  type EncodedPacket,
  type InputTrack,
} from 'mediabunny';
import {
  managedMp4Profile as profile,
  sizeVideoFrames,
  type SizeMp4Plan,
} from '@sniptale/runtime-contracts/video/render-jobs';
import { createReviewMediaOutput } from './media-output';
import type { ReviewFrameExportInput } from './render-export-input';

function requireMedia(value: unknown): asserts value {
  if (!value) throw new Error('unsupported');
}

function open(file: Blob) {
  return new Input({ source: new BlobSource(file), formats: [MP4] });
}

function description(config: AudioDecoderConfig | VideoDecoderConfig) {
  const data = config.description;
  requireMedia(data && data.byteLength > 0);
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
}

function sameBytes(left: Uint8Array, right: Uint8Array) {
  return left.byteLength === right.byteLength && left.every((v, i) => right[i] === v);
}

async function packets(track: InputTrack, count: number, limit: number, signal: AbortSignal) {
  const result: EncodedPacket[] = [];
  let size = 0;
  for await (const packet of new EncodedPacketSink(track).packets()) {
    signal.throwIfAborted();
    size += packet.byteLength;
    requireMedia(result.length < count && packet.byteLength > 0 && size <= limit);
    result.push(packet);
  }
  requireMedia(result.length === count);
  return result;
}

// Preserve one full priming packet and the authored duration of the last packet.
async function audioPackets(input: Input, signal: AbortSignal, plan?: SizeMp4Plan) {
  const samples = plan ? sizeVideoFrames(plan.durationUs) * 1600 : profile.seconds * 48000;
  const count = Math.ceil(samples / 1024) + 1;
  const track = await input.getPrimaryAudioTrack();
  requireMedia(track?.codec === profile.audio && (await track.getTimeResolution()) === 48000);
  const decoderConfig = await track.getDecoderConfig();
  requireMedia(
    decoderConfig?.codec === 'mp4a.40.2' &&
      decoderConfig.numberOfChannels === 1 &&
      decoderConfig.sampleRate === 48000 &&
      (await track.canDecode())
  );
  const config = description(decoderConfig);
  const data = await packets(
    track,
    count,
    plan ? profile.maxBytes : profile.maxBytes - profile.maxVideoBytes - 65536,
    signal
  );
  for (const [index, packet] of data.entries()) {
    requireMedia(
      packet.timestamp === ((index - 1) * 1024) / 48000 &&
        packet.duration === Math.min(1024, samples - (index - 1) * 1024) / 48000
    );
  }
  return { decoderConfig, config, data };
}

/** Run locally after the common input admission, before granting a transfer. */
export async function inspectManagedAudio(file: Blob, signal: AbortSignal, plan?: SizeMp4Plan) {
  signal.throwIfAborted();
  const input = open(file);
  try {
    const audio = await audioPackets(input, signal, plan);
    return audio.data.reduce((bytes, packet) => bytes + packet.byteLength, 0);
  } finally {
    input.dispose();
  }
}

async function videoPackets(input: Input, signal: AbortSignal, tracks = 1, plan?: SizeMp4Plan) {
  const fps = plan?.fps.numerator ?? profile.fps;
  const track = await input.getPrimaryVideoTrack();
  requireMedia(
    track?.codec === profile.video &&
      (await input.getTracks()).length === tracks &&
      (await track.getDisplayWidth()) === (plan?.width ?? profile.width) &&
      (await track.getDisplayHeight()) === (plan?.height ?? profile.height) &&
      (await track.getRotation()) === 0 &&
      (await track.canDecode())
  );
  const decoderConfig = await track.getDecoderConfig();
  requireMedia(decoderConfig);
  const data = await packets(
    track,
    plan ? sizeVideoFrames(plan.durationUs) : profile.frames,
    plan ? profile.maxBytes : profile.maxVideoBytes,
    signal
  );
  for (const [index, packet] of data.entries()) {
    requireMedia(packet.timestamp === index / fps && packet.duration === 1 / fps);
  }
  return { decoderConfig, data, fps };
}

async function assemble(
  args: ReviewFrameExportInput,
  video: Awaited<ReturnType<typeof videoPackets>>,
  audio: Awaited<ReturnType<typeof audioPackets>>
) {
  const { signal } = args;
  const tracks = createReviewMediaOutput({
    index: args.index,
    container: 'mp4',
    writer: args.writer,
    signal,
    packetVideo: { codec: profile.video, frameRate: video.fps, completeMp4: true },
    processedAudio: null,
    onAudioPacket() {},
  });
  const { output } = tracks;
  try {
    requireMedia(tracks.audio?.kind === 'copy' && tracks.video.kind === 'copy');
    await output.start();
    // Interleave on the original timeline. No retiming, decoding or resampling of the AAC.
    let a = 0;
    for (const frame of video.data) {
      signal.throwIfAborted();
      while (audio.data[a] && audio.data[a]!.timestamp <= frame.timestamp) {
        await tracks.audio.source.add(audio.data[a++]!, { decoderConfig: audio.decoderConfig });
      }
      await tracks.video.source.add(frame, { decoderConfig: video.decoderConfig });
    }
    tracks.video.source.close();
    for (; a < audio.data.length; a++) {
      signal.throwIfAborted();
      await tracks.audio.source.add(audio.data[a]!, { decoderConfig: audio.decoderConfig });
    }
    tracks.audio.source.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  }
}

async function checkAudioCopy(
  audio: Awaited<ReturnType<typeof audioPackets>>,
  result: Input,
  signal: AbortSignal,
  plan?: SizeMp4Plan
) {
  const copy = await audioPackets(result, signal, plan);
  requireMedia(
    sameBytes(audio.config, copy.config) &&
      audio.data.every((packet, i) => sameBytes(packet.data, copy.data[i]!.data))
  );
  signal.throwIfAborted();
}

/** Check the staged MP4 against the local source before acknowledging delivery. */
export async function verifyServerMp4Packets(
  result: Input,
  original: Blob,
  signal: AbortSignal,
  plan?: SizeMp4Plan
) {
  signal.throwIfAborted();
  const source = open(original);
  try {
    await videoPackets(result, signal, 2, plan);
    await checkAudioCopy(await audioPackets(source, signal, plan), result, signal, plan);
  } finally {
    source.dispose();
  }
}

/** Package the returned AVC with the admitted AAC. Reopen the result before releasing the source. */
export async function packageServerMp4(
  args: ReviewFrameExportInput,
  encoded: Uint8Array<ArrayBuffer>,
  written: () => Uint8Array<ArrayBuffer>,
  plan?: SizeMp4Plan
) {
  args.signal.throwIfAborted();
  requireMedia(
    encoded.length > 0 && encoded.length <= (plan ? profile.maxBytes : profile.maxVideoBytes)
  );
  const source = open(args.file);
  const avc = open(new Blob([encoded], { type: 'video/mp4' }));
  try {
    const audio = await audioPackets(source, args.signal, plan);
    const video = await videoPackets(avc, args.signal, plan ? 2 : 1, plan);
    await assemble(args, video, audio);
    const data = written();
    requireMedia(data.length > 0 && data.length <= profile.maxBytes);
    const result = open(new Blob([data], { type: 'video/mp4' }));
    try {
      await checkAudioCopy(audio, result, args.signal, plan);
      if (plan) {
        const copy = await videoPackets(result, args.signal, 2, plan);
        requireMedia(
          sameBytes(description(video.decoderConfig), description(copy.decoderConfig)) &&
            video.data.every((packet, i) => sameBytes(packet.data, copy.data[i]!.data))
        );
      }
      return data;
    } finally {
      result.dispose();
    }
  } finally {
    source.dispose();
    avc.dispose();
  }
}
