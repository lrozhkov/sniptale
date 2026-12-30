import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { Input } from 'mediabunny';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RenderReceipt } from '@sniptale/runtime-contracts/video/render-jobs';
import { verifyDesktopDelivery } from './desktop-delivery';

const decoded = vi.hoisted(() => ({
  videoCount: 360,
  audioCount: 563,
  videoOffset: 0,
  audioOffset: 0,
  width: 160,
  channels: 2,
  closeVideo: vi.fn(),
  closeAudio: vi.fn(),
}));

// Use the real MP4 demuxer. Substitute only WebCodecs samples in the Node test environment.
vi.mock('mediabunny', async (load) => ({
  ...(await load<typeof import('mediabunny')>()),
  VideoSampleSink: class {
    *samples() {
      for (let i = 0; i < decoded.videoCount; ++i) {
        yield {
          timestamp: i / 30 + (i === 180 ? decoded.videoOffset : 0),
          displayWidth: decoded.width,
          displayHeight: 90,
          close: decoded.closeVideo,
        };
      }
    }
  },
  AudioSampleSink: class {
    *samples() {
      for (let i = 0; i < decoded.audioCount; ++i) {
        yield {
          timestamp: (i * 1024 + (i === 10 ? decoded.audioOffset : 0)) / 48000,
          numberOfChannels: decoded.channels,
          numberOfFrames: 1024,
          sampleRate: 48000,
          close: decoded.closeAudio,
        };
      }
    }
  },
}));

function words(...values: number[]) {
  const result = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => result.writeUInt32BE(value, i * 4));
  return result;
}

function box(type: string, ...content: Uint8Array[]) {
  const size = content.reduce((length, part) => length + part.byteLength, 8);
  return Buffer.concat([words(size), Buffer.from(type), ...content]);
}

const identity = words(65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30);

function description(video: boolean) {
  const entry = Buffer.alloc(video ? 78 : 28);
  entry.writeUInt16BE(1, 6);
  if (video) {
    entry.writeUInt16BE(160, 24);
    entry.writeUInt16BE(90, 26);
    const config = box('avcC', Buffer.from([1, 77, 64, 21, 255, 224, 0]));
    return box('avc1', entry, config);
  }
  entry.writeUInt16BE(2, 16);
  entry.writeUInt16BE(16, 18);
  entry.writeUInt32BE(48000 * 65536, 24);
  const aac = box(
    'esds',
    words(0),
    Buffer.from([3, 25, 0, 1, 0, 4, 17, 64, 21]),
    Buffer.alloc(11),
    Buffer.from([5, 2, 0x11, 0x90, 6, 1, 2])
  );
  return box('mp4a', entry, aac);
}

function track(video: boolean, start: number) {
  const count = video ? 360 : 563;
  const header = Buffer.alloc(84);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(video ? 1 : 2, 12);
  header.writeUInt32BE(video ? 576000 : 576511, 20);
  identity.copy(header, 40);
  if (video) {
    header.writeUInt32BE(160 * 65536, 76);
    header.writeUInt32BE(90 * 65536, 80);
  }
  const clock = words(0, 0, 0, video ? 30000 : 48000, video ? 360000 : 576511, 0);
  const table = box(
    'stbl',
    box('stsd', words(0, 1), description(video)),
    box('stts', words(0, 1, count, video ? 1000 : 1024)),
    video ? box('stss', words(0, 1, 1)) : box('ctts', words(0, 1, count, 0)),
    box('stsc', words(0, 1, 1, count, 1)),
    box('stsz', words(0, 1, count)),
    box('stco', words(0, 1, start))
  );
  const reference = box('dinf', box('dref', words(0, 1), box('url ', words(1))));
  const media = box(
    'mdia',
    box('mdhd', clock),
    box('hdlr', words(0, 0), Buffer.from(video ? 'vide' : 'soun'), Buffer.alloc(12)),
    box('minf', box(video ? 'vmhd' : 'smhd', Buffer.alloc(video ? 12 : 8)), reference, table)
  );
  return box('trak', box('tkhd', header), media);
}

// The MF headers are one tick short of the end of the last complete AAC packet.
function movie() {
  const header = Buffer.alloc(100);
  header.writeUInt32BE(48000, 12);
  header.writeUInt32BE(576511, 16);
  header.writeUInt32BE(65536, 20);
  identity.copy(header, 36);
  const type = box('ftyp', Buffer.from('mp42'), words(0), Buffer.from('isom'));
  const start = type.length + 8;
  return Buffer.concat([
    type,
    box('mdat', Buffer.alloc(360 + 563)),
    box('moov', box('mvhd', header), track(true, start), track(false, start + 360)),
  ]);
}

function delivery(bytes = movie()) {
  const file = new Blob([Uint8Array.from(bytes)], { type: 'video/mp4' });
  const receipt: RenderReceipt = {
    video: 'avc',
    audio: 'aac',
    container: 'mp4',
    width: 160,
    height: 90,
    durationUs: 12_000_000,
    audioReencoded: true,
    videoReencoded: true,
    bytes: file.size,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
  return { file, receipt, signal: new AbortController().signal };
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(decoded, {
    videoCount: 360,
    audioCount: 563,
    videoOffset: 0,
    audioOffset: 0,
    width: 160,
    channels: 2,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('decodes all 360 frames and 563 AAC packets including 512 frames of tail padding', async () => {
  const { file, receipt, signal } = delivery();
  const dispose = vi.spyOn(Input.prototype, 'dispose');
  await verifyDesktopDelivery(file, receipt, signal);
  expect(decoded.closeVideo).toHaveBeenCalledTimes(360);
  expect(decoded.closeAudio).toHaveBeenCalledTimes(563);
  expect(dispose).toHaveBeenCalledOnce();
});

it('rejects a wrong size, digest, codec, duration or operation before decoding', async () => {
  const { file, receipt, signal } = delivery();
  for (const change of [
    { bytes: receipt.bytes - 1 },
    { sha256: 'a'.repeat(64) },
    { video: 'hevc' },
    { audio: 'opus' },
    { durationUs: 12_010_646 },
    { audioReencoded: false },
    { videoReencoded: false },
  ] as const)
    await expect(verifyDesktopDelivery(file, { ...receipt, ...change }, signal)).rejects.toThrow();
  expect(decoded.closeVideo).not.toHaveBeenCalled();
});

const corruptions: [string, number, number][] = [
  ['ftyp', 0, 0x71742020],
  ['mvhd', 16, 576509],
  ['mvhd', 36, 32768],
  ['tkhd', 20, 576010],
  ['tkhd', 64, 65536],
  ['tkhd', 76, 80 * 65536],
  ['mp4a', 24, 44100 * 65536],
  ['mdhd', 16, 359990],
  ['avc1', 24, 320 * 65536 + 90],
  ['stts', 8, 0xffff_ffff],
  ['stts', 12, 1001],
  ['ctts', 12, 48000],
  ['stco', 8, 0],
  ['stsc', 12, 0xffff_ffff],
  ['stsz', 8, 359],
  ['stss', 8, 2],
];

it.each(corruptions)(
  'rejects a corrupt %s field at %d with a matching file digest',
  async (name, at, n) => {
    const bytes = movie();
    const index = bytes.indexOf(name);
    expect(index).toBeGreaterThan(0);
    bytes.writeUInt32BE(n, index + 4 + at);
    const { file, receipt, signal } = delivery(bytes);
    await expect(verifyDesktopDelivery(file, receipt, signal)).rejects.toThrow();
    expect(decoded.closeVideo).not.toHaveBeenCalled();
  }
);

it.each([
  { videoCount: 359 },
  { videoCount: 361 },
  { videoOffset: 2 / 30000 },
  { audioCount: 562 },
  { audioCount: 564 },
  { audioOffset: -2 },
  { width: 320 },
  { channels: 1 },
])('refuses incomplete or inconsistent decoded media %j', async (change) => {
  Object.assign(decoded, change);
  const { file, receipt, signal } = delivery();
  const dispose = vi.spyOn(Input.prototype, 'dispose');
  await expect(verifyDesktopDelivery(file, receipt, signal)).rejects.toThrow();
  expect(dispose).toHaveBeenCalledOnce();
  expect(decoded.closeVideo).toHaveBeenCalled();
});

it('closes the live sample and input when verification is cancelled', async () => {
  const controller = new AbortController();
  decoded.closeVideo.mockImplementationOnce(() => controller.abort());
  const dispose = vi.spyOn(Input.prototype, 'dispose');
  const { file, receipt } = delivery();
  await expect(verifyDesktopDelivery(file, receipt, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(dispose).toHaveBeenCalled();
  expect(decoded.closeVideo).toHaveBeenCalled();
  expect(decoded.closeAudio).not.toHaveBeenCalled();
});
