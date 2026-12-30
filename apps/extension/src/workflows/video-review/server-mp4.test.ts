import { readFile } from 'node:fs/promises';
import {
  BlobSource,
  BufferTarget,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
  Input,
  InputAudioTrack,
  InputVideoTrack,
  MP4,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import { sizeMp4PlanSchema } from '@sniptale/runtime-contracts/video/render-jobs';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewFrameExportInput } from './render-export-input';
import { inspectManagedAudio, packageServerMp4, verifyServerMp4Packets } from './server-mp4';

afterEach(() => vi.restoreAllMocks());

const source = async () =>
  new Blob([await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')]);

// Mux-only fixture. The installed pair separately checks real no-B AVC and decoding.
async function videoOnly(file: Blob) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  try {
    const track = (await input.getPrimaryVideoTrack())!;
    const target = new BufferTarget();
    const out = new Output({ format: new Mp4OutputFormat(), target });
    const video = new EncodedVideoPacketSource('avc');
    out.addVideoTrack(video, { frameRate: 10 });
    await out.start();
    const decoderConfig = (await track.getDecoderConfig())!;
    let i = 0;
    for await (const packet of new EncodedPacketSink(track).packets()) {
      await video.add(packet.clone({ timestamp: i++ / 10, duration: 1 / 10 }), { decoderConfig });
    }
    video.close();
    await out.finalize();
    return new Uint8Array(target.buffer!);
  } finally {
    input.dispose();
  }
}

it('keeps negative AAC priming, the final partial packet and the exact payload', async () => {
  const file = await source();
  const encoded = await videoOnly(file);
  const buffer = new Uint8Array(1024 * 1024);
  let length = 0;
  const args: ReviewFrameExportInput = {
    file,
    advanced: createQuickEditAdvancedState(),
    edits: [],
    fragmentOffset: 0,
    index: {
      duration: 12,
      boundaries: [0, 12],
      container: 'mp4',
      videoCodec: 'avc',
      audioCodec: 'aac',
      rotation: 0,
    },
    signal: new AbortController().signal,
    async readProjectAsset() {
      throw Error();
    },
    writer: {
      async writeAt(offset, chunk) {
        buffer.set(new Uint8Array(await chunk.arrayBuffer()), offset);
        length = Math.max(length, offset + chunk.size);
      },
    },
  };
  vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  vi.spyOn(InputAudioTrack.prototype, 'canDecode').mockResolvedValue(true);
  const result = await packageServerMp4(args, encoded, () => buffer.slice(0, length));
  const packetList = async (blob: Blob) => {
    const input = new Input({ source: new BlobSource(blob), formats: [MP4] });
    try {
      const data = [];
      const track = (await input.getPrimaryAudioTrack())!;
      for await (const packet of new EncodedPacketSink(track).packets()) {
        data.push({
          pts: packet.timestamp * 48000,
          length: packet.duration * 48000,
          bytes: Buffer.from(packet.data),
        });
      }
      return data;
    } finally {
      input.dispose();
    }
  };
  const packets = await packetList(new Blob([result]));
  expect(packets).toHaveLength(564);
  expect(packets[0]?.pts).toBe(-1024);
  expect(packets.at(-1)?.length).toBe(512);
  expect(packets).toEqual(await packetList(file));
  const offset = Buffer.from(result).indexOf(packets[0]!.bytes);
  expect(offset).toBeGreaterThan(0);
  const check = async (bytes: Uint8Array<ArrayBuffer>) => {
    const input = new Input({ source: new BlobSource(new Blob([bytes])), formats: [MP4] });
    try {
      await verifyServerMp4Packets(input, file, args.signal);
    } finally {
      input.dispose();
    }
  };
  await check(result);
  const damaged = result.slice();
  damaged[offset + 23] = damaged[offset + 23]! ^ 1;
  await expect(check(damaged)).rejects.toThrow('unsupported');
  await expect(check(encoded)).rejects.toThrow('unsupported');
  await expect(
    packageServerMp4(args, encoded, () => {
      const changed = result.slice();
      changed[offset + 23] = changed[offset + 23]! ^ 1;
      return changed;
    })
  ).rejects.toThrow('unsupported');
  await expect(packageServerMp4(args, new Uint8Array(1048577), () => result)).rejects.toThrow(
    'unsupported'
  );
  await expect(inspectManagedAudio(file, AbortSignal.abort(new Error('stop')))).rejects.toThrow(
    'stop'
  );
  await expect(inspectManagedAudio(new Blob([encoded]), args.signal)).rejects.toThrow(
    'unsupported'
  );
});

// A mux-only 12 s case. Use the existing packet fixture and three presentations per
// source frame. The managed pair checks the real 1080p decoder and the 30 s boundary.
it('restores priming and the last AAC packet from the original after a 30 fps render', async () => {
  const file = await source();
  const plan = sizeMp4PlanSchema.parse({
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 12000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  });
  const signal = new AbortController().signal;
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  const target = new BufferTarget();
  let total = 0;
  try {
    const track = (await input.getPrimaryVideoTrack())!;
    const audio = (await input.getPrimaryAudioTrack())!;
    const videoConfig = (await track.getDecoderConfig())!;
    const audioConfig = (await audio.getDecoderConfig())!;
    const mux = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const v = new EncodedVideoPacketSource('avc');
    const a = new EncodedAudioPacketSource('aac');
    mux.addVideoTrack(v, { frameRate: 30 });
    mux.addAudioTrack(a);
    await mux.start();
    let frame = 0;
    const audioPackets = new EncodedPacketSink(audio).packets();
    let next = await audioPackets.next();
    for await (const packet of new EncodedPacketSink(track).packets()) {
      for (let repeat = 0; repeat < 3; repeat++) {
        while (!next.done && next.value.timestamp <= frame / 30) {
          total += next.value.byteLength;
          if (next.value.timestamp >= 0) await a.add(next.value, { decoderConfig: audioConfig });
          next = await audioPackets.next();
        }
        await v.add(packet.clone({ timestamp: frame / 30, duration: 1 / 30 }), {
          decoderConfig: videoConfig,
        });
        frame++;
      }
    }
    while (!next.done) {
      total += next.value.byteLength;
      next = await audioPackets.next();
    }
    a.close();
    v.close();
    await mux.finalize();
  } finally {
    input.dispose();
  }
  vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  vi.spyOn(InputVideoTrack.prototype, 'getDisplayWidth').mockResolvedValue(1920);
  vi.spyOn(InputVideoTrack.prototype, 'getDisplayHeight').mockResolvedValue(1080);
  vi.spyOn(InputAudioTrack.prototype, 'canDecode').mockResolvedValue(true);
  expect(await inspectManagedAudio(file, signal, plan)).toBe(total);
  const staged = new Uint8Array(target.buffer!);
  await expect(inspectManagedAudio(new Blob([staged]), signal, plan)).rejects.toThrow(
    'unsupported'
  );
  const bytes = new Uint8Array(1024 * 1024);
  let length = 0;
  const result = await packageServerMp4(
    {
      signal,
      file,
      advanced: createQuickEditAdvancedState(),
      edits: [],
      fragmentOffset: 0,
      index: {
        width: 1920,
        height: 1080,
        duration: 12,
        rotation: 0,
        container: 'mp4',
        videoCodec: 'avc',
        audioCodec: 'aac',
        frameRate: 30,
        boundaries: [0, 12],
      },
      async readProjectAsset() {
        throw Error();
      },
      writer: {
        async writeAt(offset, chunk) {
          bytes.set(new Uint8Array(await chunk.arrayBuffer()), offset);
          length = Math.max(length, offset + chunk.size);
        },
      },
    },
    staged,
    () => bytes.subarray(0, length),
    plan
  );
  expect(await inspectManagedAudio(new Blob([result]), signal, plan)).toBe(total);
  const verified = new Input({ source: new BlobSource(new Blob([result])), formats: [MP4] });
  try {
    await verifyServerMp4Packets(verified, file, signal, plan);
    await expect(verifyServerMp4Packets(verified, file, signal)).rejects.toThrow('unsupported');
    await expect(
      verifyServerMp4Packets(verified, file, signal, { ...plan, durationUs: 30000000 })
    ).rejects.toThrow('unsupported');
  } finally {
    verified.dispose();
  }
  await expect(
    inspectManagedAudio(file, signal, { ...plan, durationUs: 30000000 })
  ).rejects.toThrow();
});
