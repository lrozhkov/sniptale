import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { REVIEW_SPEED_RATES } from '../../features/video/review/speed';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  BufferTarget,
  Output,
  WebMOutputFormat,
  Mp4OutputFormat,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
} from 'mediabunny';
import { expect, it, vi } from 'vitest';
import { inspectReviewMedia } from './media-index';
import * as audioRendering from './audio-render';
import { writeReviewPackets } from './packet-export';
import type { ReviewEdit } from '../../features/video/review/types';

async function silentVideo(name: string) {
  const input = new Input({
    source: new BlobSource(new Blob([await readFile(`tooling/test/e2e/fixtures/review-${name}`)])),
    formats: ALL_FORMATS,
  });
  const target = new BufferTarget();
  const output = new Output({
    target,
    format: name.endsWith('.mp4') ? new Mp4OutputFormat() : new WebMOutputFormat(),
  });
  try {
    const track = (await input.getPrimaryVideoTrack())!;
    const source = new EncodedVideoPacketSource(track.codec!);
    output.addVideoTrack(source);
    await output.start();
    const decoderConfig = (await track.getDecoderConfig())!;
    for await (const packet of new EncodedPacketSink(track).packets())
      await source.add(packet, { decoderConfig });
    source.close();
    await output.finalize();
    return new Blob([target.buffer!]);
  } finally {
    input.dispose();
  }
}

it.each(['avc-aac.mp4', 'hevc-aac.mp4', 'vp8-opus.webm', 'vp9-opus.webm', 'av1-opus.webm'])(
  'retimes every compressed video packet at all four speeds without adding audio: %s',
  async (name) => {
    const file = await silentVideo(name);
    const signal = new AbortController().signal;
    const index = await inspectReviewMedia(file, signal);
    const expected = await videoHashes(file);
    for (const rate of REVIEW_SPEED_RATES) {
      let bytes = new Uint8Array(0);
      const receipt = await writeReviewPackets({
        file,
        index,
        signal,
        edits: [
          {
            id: 'speed',
            kind: 'speed',
            start: 0,
            end: 12,
            requestedStart: 0,
            requestedEnd: 12,
            rate,
            audio: 'mute',
          },
        ],
        writer: {
          async writeAt(position, chunk) {
            const data = new Uint8Array(await chunk.arrayBuffer());
            const next = new Uint8Array(Math.max(bytes.length, position + data.length));
            next.set(bytes);
            next.set(data, position);
            bytes = next;
          },
        },
      });
      const result = await videoHashes(new Blob([bytes]));
      expect(result.hashes).toEqual(expected.hashes);
      expect(result.duration).toBeCloseTo(12 / rate, 2);
      expect(receipt.audioPackets).toBe(0);
      expect(receipt.audioReencoded).toBe(false);
    }
  }
);

const edits: ReviewEdit[] = [
  { id: 'one', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  { id: 'two', kind: 'cut', start: 6, end: 8, requestedStart: 6, requestedEnd: 8 },
];

async function delayedWebM(late: 'video' | 'audio') {
  const input = new Input({
    source: new BlobSource(
      new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')])
    ),
    formats: ALL_FORMATS,
  });
  const target = new BufferTarget();
  const output = new Output({ target, format: new WebMOutputFormat() });
  const video = new EncodedVideoPacketSource('vp8');
  const audio = new EncodedAudioPacketSource('opus');
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  try {
    const v = (await input.getPrimaryVideoTrack())!;
    const a = (await input.getPrimaryAudioTrack())!;
    const vc = (await v.getDecoderConfig())!;
    const ac = (await a.getDecoderConfig())!;
    await output.start();
    for await (const packet of new EncodedPacketSink(v).packets()) {
      await video.add(
        late === 'video' ? packet.clone({ timestamp: packet.timestamp + 0.025 }) : packet,
        { decoderConfig: vc }
      );
    }
    for await (const packet of new EncodedPacketSink(a).packets()) {
      const timestamp = packet.timestamp + (late === 'audio' ? 1 : 0);
      if (late === 'audio' && (timestamp >= 12 || (timestamp >= 6 && timestamp < 7))) continue;
      await audio.add(packet.clone({ timestamp }), { decoderConfig: ac });
    }
    video.close();
    audio.close();
    await output.finalize();
  } finally {
    input.dispose();
  }
  return new Blob([target.buffer!]);
}

it('refuses a selection containing audio but no video before the first picture', async () => {
  const file = await delayedWebM('video');
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  expect(index.boundaries.slice(0, 2)).toEqual([0, 0.025]);
  const start = index.boundaries[1]!;
  const end = index.duration;
  await expect(
    writeReviewPackets({
      file,
      index,
      signal,
      edits: [{ id: 'tail', kind: 'cut', start, end, requestedStart: start, requestedEnd: end }],
      writer: { async writeAt() {} },
    })
  ).rejects.toThrow('The edited video is empty.');
});

it('preserves delayed audio and retained gaps without copying audio across a source cut', async () => {
  const file = await delayedWebM('audio');
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  let bytes = new Uint8Array(0);
  const receipt = await writeReviewPackets({
    file,
    index,
    signal,
    edits: [edits[0]!],
    writer: {
      async writeAt(position, chunk) {
        const data = new Uint8Array(await chunk.arrayBuffer());
        const next = new Uint8Array(Math.max(bytes.length, position + data.length));
        next.set(bytes);
        next.set(data, position);
        bytes = next;
      },
    },
  });
  const result = new Input({ source: new BlobSource(new Blob([bytes])), formats: ALL_FORMATS });
  const original = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = (await result.getPrimaryAudioTrack())!;
    const timestamps: number[] = [];
    const hashes: string[] = [];
    for await (const packet of new EncodedPacketSink(track).packets()) {
      timestamps.push(packet.timestamp);
      hashes.push(createHash('sha256').update(packet.data).digest('hex'));
    }
    const expected: string[] = [];
    const expectedTimestamps: number[] = [];
    for await (const packet of new EncodedPacketSink(
      (await original.getPrimaryAudioTrack())!
    ).packets()) {
      // These 20 ms Opus packets straddle both cuts because of codec pre-skip.
      // Keep the packet on the side that owns most of its samples.
      const startMs = Math.round(packet.timestamp * 1000);
      const centerMs = startMs + 10;
      if (centerMs >= 2000 && centerMs < 4000) continue;
      expected.push(createHash('sha256').update(packet.data).digest('hex'));
      expectedTimestamps.push((centerMs < 2000 ? startMs : startMs - 2000) / 1000);
    }
    expect(hashes).toHaveLength(401);
    expect(hashes).toEqual(expected);
    expect(timestamps).toEqual(expectedTimestamps);
    expect(timestamps[0]).toBe(0.993);
    expect(timestamps.some((time) => time >= 4.02 && time < 4.98)).toBe(false);
    expect(receipt.audioRanges[0]!.sourceEnd).toBe(1.994);
    expect(receipt.audioRanges[0]!.resultStart).toBe(timestamps[0]);
    expect(receipt.audioRanges[1]!.sourceStart).toBe(3.994);
    expect(receipt.audioRanges.at(-1)!.sourceEnd).toBe(12.014);
  } finally {
    result.dispose();
    original.dispose();
  }
});
async function videoHashes(file: Blob, omitCuts = false) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = (await input.getPrimaryVideoTrack())!;
    const hashes: string[] = [];
    for await (const packet of new EncodedPacketSink(track).packets()) {
      if (
        omitCuts &&
        edits.some((edit) => packet.timestamp >= edit.start && packet.timestamp < edit.end)
      )
        continue;
      hashes.push(createHash('sha256').update(packet.data).digest('hex'));
    }
    return {
      hashes,
      duration: (await input.getDurationFromMetadata()) ?? (await track.computeDuration()),
    };
  } finally {
    input.dispose();
  }
}
it.each(['avc-aac.mp4', 'hevc-aac.mp4', 'vp8-opus.webm', 'vp9-opus.webm', 'av1-opus.webm'])(
  'copies unchanged compressed video packets through real %s cuts',
  async (name) => {
    const file = new Blob([await readFile(`tooling/test/e2e/fixtures/review-${name}`)]);
    const controller = new AbortController();
    const index = await inspectReviewMedia(file, controller.signal);
    let bytes = new Uint8Array(0);
    const receipt = await writeReviewPackets({
      file,
      index,
      edits,
      signal: controller.signal,
      writer: {
        async writeAt(position, chunk) {
          const data = new Uint8Array(await chunk.arrayBuffer());
          const next = new Uint8Array(Math.max(bytes.length, position + data.length));
          next.set(bytes);
          next.set(data, position);
          bytes = next;
        },
      },
    });
    const result = await videoHashes(new Blob([bytes]));
    expect(result.hashes).toEqual((await videoHashes(file, true)).hashes);
    expect(result.hashes).toHaveLength(80);
    if (name === 'av1-opus.webm') {
      const imported = await inspectReviewMedia(new Blob([bytes]), controller.signal);
      expect(imported).toMatchObject({
        videoCodec: 'av1',
        audioCodec: 'opus',
        container: 'webm',
        processedVideoCodec: null,
      });
    }
    expect(result.duration).toBeCloseTo(8, 2);
    expect(receipt.videoPackets).toBe(80);
    expect(receipt.audioPackets).toBeGreaterThan(0);
    expect(receipt.audioRanges).toHaveLength(3);
    expect(Math.abs(receipt.audioRanges.at(-1)!.resultEnd - receipt.resultDuration)).toBeLessThan(
      0.022
    );
  }
);
it('resolves exact cut boundaries when timestamp seeks return the preceding key packet', async () => {
  const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-vp9-opus.webm')]);
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  const getKeyPacket = EncodedPacketSink.prototype.getKeyPacket;
  const seek = vi.spyOn(EncodedPacketSink.prototype, 'getKeyPacket').mockImplementation(function (
    this: EncodedPacketSink,
    timestamp,
    options
  ) {
    return getKeyPacket.call(this, timestamp - 0.001, options);
  });
  let bytes = new Uint8Array(0);
  try {
    const receipt = await writeReviewPackets({
      file,
      index,
      edits,
      signal,
      writer: {
        async writeAt(position, chunk) {
          const data = new Uint8Array(await chunk.arrayBuffer());
          const next = new Uint8Array(Math.max(bytes.length, position + data.length));
          next.set(bytes);
          next.set(data, position);
          bytes = next;
        },
      },
    });
    expect((await videoHashes(new Blob([bytes]))).hashes).toEqual(
      (await videoHashes(file, true)).hashes
    );
    expect(receipt.resultDuration).toBeCloseTo(8, 2);
    expect(receipt.audioReencoded).toBe(false);
    expect(receipt.audioRanges).toHaveLength(3);
    await expect(
      writeReviewPackets({
        file,
        index: { ...index, boundaries: [...index.boundaries, 1] },
        edits: [{ ...edits[0]!, start: 1 }],
        signal,
        writer: { async writeAt() {} },
      })
    ).rejects.toThrow('boundary');
  } finally {
    seek.mockRestore();
  }
});

it.each(['sequence', 'peak'] as const)(
  'requires an encoder before copying video packets with %s processing',
  async (kind) => {
    const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')]);
    const signal = new AbortController().signal;
    const index = await inspectReviewMedia(file, signal);
    const probe = vi.spyOn(audioRendering, 'chooseReviewAudioCodec').mockResolvedValue(null);
    const writer = { writeAt: vi.fn(async () => {}) };
    try {
      await expect(
        writeReviewPackets({
          file,
          index,
          signal,
          writer,
          edits: [],
          exportAudio: {
            ...(kind === 'sequence'
              ? { sequenceMix: true as const, masterGain: 0.5 }
              : { peakDips: [{ start: 48_000, end: 48_480, db: 6 }] }),
            originalMuted: kind === 'sequence',
            originalVolume: kind === 'sequence' ? 0 : 1,
            entries: [],
            buffers: new Map(),
          },
        })
      ).rejects.toThrow('Audio processing is unavailable');
      expect(probe).toHaveBeenCalledWith(kind === 'sequence' ? null : expect.anything(), 'webm');
      expect(writer.writeAt).not.toHaveBeenCalled();
    } finally {
      probe.mockRestore();
    }
  }
);

it('rejects forged non-key cuts and propagates streamed quota failure', async () => {
  const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')]);
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  const writer = {
    async writeAt() {
      throw new Error('Quota exceeded');
    },
  };
  await expect(
    writeReviewPackets({ file, index, signal, writer, edits: [{ ...edits[0]!, start: 1 }] })
  ).rejects.toThrow('verified');
  const failed = writeReviewPackets({ file, index, signal, writer, edits });
  await expect(failed).rejects.toThrow('Quota');
  await expect(failed).rejects.toMatchObject({ stage: 'mux-finalize' });
});
it('copies packets when an off-keyframe speed edit is entirely inside a cut', async () => {
  const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')]);
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  const cut: ReviewEdit = {
    id: 'cut',
    kind: 'cut',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 2.25,
    end: 3.75,
    requestedStart: 2.25,
    requestedEnd: 3.75,
    rate: 2,
    audio: 'mute',
  };
  const receipt = await writeReviewPackets({
    file,
    index,
    signal,
    edits: [cut, speed],
    writer: { async writeAt() {} },
  });
  expect(receipt.videoPackets).toBeGreaterThan(0);
});
it('stops a real packet stream on cancellation', async () => {
  const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')]);
  const controller = new AbortController();
  const index = await inspectReviewMedia(file, controller.signal);
  await expect(
    writeReviewPackets({
      file,
      index,
      edits,
      signal: controller.signal,
      writer: {
        async writeAt() {
          controller.abort();
        },
      },
    })
  ).rejects.toThrow();
});

it.each([0, 0.5])('retains variable-rate silent video with timestamp origin %s', async (origin) => {
  const source = new Input({
    source: new BlobSource(
      new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')])
    ),
    formats: ALL_FORMATS,
  });
  const target = new BufferTarget();
  const output = new Output({ target, format: new WebMOutputFormat() });
  const video = new EncodedVideoPacketSource('vp8');
  output.addVideoTrack(video);
  try {
    const track = (await source.getPrimaryVideoTrack())!;
    const config = (await track.getDecoderConfig())!;
    let time = origin;
    let ordinal = 0;
    await output.start();
    for await (const packet of new EncodedPacketSink(track).packets()) {
      const duration = ordinal++ % 2 ? 0.15 : 0.05;
      await video.add(packet.clone({ timestamp: time, duration }), { decoderConfig: config });
      time += duration;
    }
    video.close();
    await output.finalize();
  } finally {
    source.dispose();
  }
  const file = new Blob([target.buffer!]);
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  expect(index.audioCodec).toBeNull();
  const start = index.boundaries.find((value) => value > origin + 1)!;
  const end = index.boundaries.at(-2)!;
  let bytes = new Uint8Array(0);
  const writer = {
    async writeAt(position: number, chunk: Blob) {
      const data = new Uint8Array(await chunk.arrayBuffer());
      const next = new Uint8Array(Math.max(bytes.length, position + data.length));
      next.set(bytes);
      next.set(data, position);
      bytes = next;
    },
  };
  const receipt = await writeReviewPackets({
    file,
    index,
    signal,
    writer,
    edits: [
      { id: 'first', kind: 'cut', start: 0, end: start, requestedStart: 0, requestedEnd: start },
      {
        id: 'last',
        kind: 'cut',
        start: end,
        end: index.duration,
        requestedStart: end,
        requestedEnd: index.duration,
      },
    ],
  });
  const result = new Blob([bytes]);
  expect((await videoHashes(result)).hashes).toEqual(
    (await videoHashes(file)).hashes.slice(20, 100)
  );
  expect((await videoHashes(result)).duration).toBeCloseTo(8, 2);
  expect(receipt.audioPackets).toBe(0);
  expect(receipt.audioRanges).toEqual([]);
  await expect(
    writeReviewPackets({
      file,
      index,
      signal,
      writer,
      edits: [
        {
          id: 'all',
          kind: 'cut',
          start: 0,
          end: index.duration,
          requestedStart: 0,
          requestedEnd: index.duration,
        },
      ],
    })
  ).rejects.toThrow('empty');
});

it('refuses to write constant-rate packets for a visible speed ramp', async () => {
  const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')]);
  const signal = new AbortController().signal;
  const index = await inspectReviewMedia(file, signal);
  const writeAt = vi.fn();
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 4, inSeconds: 0, outSeconds: 0.4, curve: 'smooth' },
    { mode: 'speed', rate: 2 }
  ).store();
  await expect(
    writeReviewPackets({
      file,
      index,
      signal,
      writer: { writeAt },
      edits: [
        {
          id: 'speed',
          kind: 'speed',
          start: 2,
          end: 4,
          requestedStart: 2,
          requestedEnd: 4,
          rate: 2,
          audio: 'mute',
          ramp,
        },
      ],
    })
  ).rejects.toThrow('requires frame rendering');
  expect(writeAt).not.toHaveBeenCalled();
});
