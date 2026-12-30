import { bytesToHex } from '@noble/hashes/utils.js';
import type { RenderReceipt } from '@sniptale/runtime-contracts/video/render-jobs';
import { AudioSampleSink, BufferSource, Input, MP4, VideoSampleSink } from 'mediabunny';

const width = 160;
const height = 90;
const seconds = 12;
const fps = 30;
const videoFrames = seconds * fps;
const rate = 48_000;
const aacFrames = 1024;
const audioPackets = Math.ceil((seconds * rate) / aacFrames);
const audioFrames = audioPackets * aacFrames;

function verify(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid Desktop delivery');
}

// Bound the MF sample tables before demux. A small ctts can expand a single stts run into
// billions of timestamps. This profile has two ordinary tracks, no edits and no fragments.
function boxes(data: DataView, allowed: string[], offset = 0) {
  const values = new Map<string, DataView>();
  const tracks: DataView[] = [];
  while (offset < data.byteLength) {
    const length = data.getUint32(offset);
    verify(length >= 8 && length <= data.byteLength - offset);
    const start = data.byteOffset + offset;
    const type = String.fromCharCode(...new Uint8Array(data.buffer, start + 4, 4));
    verify(allowed.includes(type) && !values.has(type));
    const content = new DataView(data.buffer, start + 8, length - 8);
    if (type === 'trak') {
      verify(tracks.length < 2);
      tracks.push(content);
    } else values.set(type, content);
    offset += length;
  }
  return {
    tracks,
    has: (name: string) => values.has(name),
    read(name: string) {
      const field = values.get(name);
      verify(field);
      return field;
    },
  };
}

function table(data: DataView, stride: number, limit: number) {
  const length = data.getUint32(4);
  verify(data.getUint32(0) === 0 && length > 0 && length <= limit);
  verify(data.byteLength === 8 + length * stride);
  return length;
}

function checkLayout(tables: ReturnType<typeof boxes>, count: number, payload: DataView) {
  const sizes = tables.read('stsz');
  const fixed = sizes.getUint32(4);
  verify(
    sizes.getUint32(0) === 0 &&
      sizes.getUint32(8) === count &&
      sizes.byteLength === 12 + (fixed ? 0 : count * 4)
  );
  const offsets = tables.read('stco');
  const chunks = table(offsets, 4, count);
  const grouping = tables.read('stsc');
  const groups = table(grouping, 12, chunks);
  verify(grouping.getUint32(8) === 1);
  let sample = 0;
  let previousEnd = payload.byteOffset;
  for (let i = 0; i < groups; ++i) {
    const row = 8 + 12 * i;
    const first = grouping.getUint32(row);
    const next = i + 1 < groups ? grouping.getUint32(row + 12) : chunks + 1;
    const size = grouping.getUint32(row + 4);
    verify(first < next && next <= chunks + 1 && grouping.getUint32(row + 8) === 1);
    verify(size > 0 && (next - first) * size <= count - sample);
    for (let chunk = first; chunk < next; ++chunk) {
      let end = offsets.getUint32(4 + 4 * chunk);
      verify(end >= previousEnd);
      for (let j = 0; j < size; ++j) {
        const bytes = fixed || sizes.getUint32(12 + 4 * sample);
        verify(bytes > 0);
        end += bytes;
        ++sample;
      }
      verify(end <= payload.byteOffset + payload.byteLength);
      previousEnd = end;
    }
  }
  verify(sample === count);
  if (tables.has('stss')) {
    const keys = tables.read('stss');
    const entries = table(keys, 4, count);
    verify(keys.getUint32(8) === 1);
    for (let i = 1; i < entries; ++i) {
      const index = keys.getUint32(8 + 4 * i);
      verify(index > keys.getUint32(4 + 4 * i) && index <= count);
    }
  }
}

function checkDescription(data: DataView, video: boolean) {
  verify(data.getUint32(0) === 0 && data.getUint32(4) === 1);
  const codec = video ? 'avc1' : 'mp4a';
  const entry = boxes(data, [codec], 8).read(codec);
  verify(entry.getUint16(6) === 1);
  if (video) {
    verify(entry.getUint16(24) === width && entry.getUint16(26) === height);
  } else {
    verify(entry.getUint16(8) === 0 && entry.getUint16(16) === 2);
    verify(entry.getUint32(24) === rate * 65536);
  }
  const leaves = video
    ? boxes(entry, ['avcC', 'colr', 'pasp', 'btrt'], 78)
    : boxes(entry, ['esds', 'btrt'], 28);
  const config = leaves.read(video ? 'avcC' : 'esds');
  verify(config.byteLength >= (video ? 7 : 5) && config.byteLength <= 65536);
  if (leaves.has('btrt')) verify(leaves.read('btrt').byteLength === 12);
  if (leaves.has('colr')) verify(leaves.read('colr').byteLength <= 16);
  if (leaves.has('pasp')) {
    const aspect = leaves.read('pasp');
    verify(aspect.byteLength === 8 && aspect.getUint32(0) > 0);
    verify(aspect.getUint32(0) === aspect.getUint32(4));
  }
}

// MF writes 563 complete AAC-LC packets for a 12 s source, with 512 padding frames.
// The movie and audio headers can round the last packet end down by one 48 kHz tick.
function checkClock(
  tables: ReturnType<typeof boxes>,
  count: number,
  scale: number,
  video: boolean
) {
  const delta = tables.read('stts');
  const runs = table(delta, 8, count);
  let index = 0;
  let ticks = 0;
  for (let i = 0; i < runs; ++i) {
    const length = delta.getUint32(8 + i * 8);
    const duration = delta.getUint32(12 + i * 8);
    verify(length > 0 && length <= count - index && duration > 0);
    index += length;
    ticks += length * duration;
    // A run has constant slope, so the two endpoints bound the error throughout.
    const expected = video ? index / fps : (index * aacFrames) / rate;
    verify(Math.abs(ticks - expected * scale) <= 1);
  }
  verify(index === count);
  if (tables.has('ctts')) {
    const offsets = tables.read('ctts');
    const entries = table(offsets, 8, count);
    let total = 0;
    for (let i = 0; i < entries; ++i) {
      const length = offsets.getUint32(8 + i * 8);
      verify(length > 0 && offsets.getUint32(12 + i * 8) === 0);
      total += length;
    }
    verify(total === count);
  }
  return ticks;
}

// Some players apply the movie or track matrix after decode. The profile has no transforms.
function checkMatrix(header: DataView, offset: number) {
  const identity = [65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30];
  verify(identity.every((value, i) => header.getUint32(offset + i * 4) === value));
}

function checkTrack(data: DataView, movieScale: number, payload: DataView) {
  const track = boxes(data, ['tkhd', 'mdia']);
  const header = track.read('tkhd');
  verify(header.byteLength === 84 && header.getUint8(0) === 0 && (header.getUint8(3) & 1) === 1);
  const media = boxes(track.read('mdia'), ['mdhd', 'hdlr', 'minf']);
  const clock = media.read('mdhd');
  const scale = clock.getUint32(12);
  const handler = media.read('hdlr').getUint32(8);
  const video = handler === 0x76696465; // vide
  verify(video || handler === 0x736f756e); // soun
  checkMatrix(header, 40);
  if (video) {
    verify(header.getUint32(76) === width * 65536 && header.getUint32(80) === height * 65536);
  }
  const duration = video ? seconds : audioFrames / rate;
  verify(clock.byteLength === 24 && clock.getUint8(0) === 0 && scale >= (video ? 1000 : rate));
  verify(Math.abs(clock.getUint32(16) - duration * scale) <= 1);
  verify(Math.abs(header.getUint32(20) - duration * movieScale) <= 1);
  const info = boxes(media.read('minf'), [video ? 'vmhd' : 'smhd', 'dinf', 'stbl']);
  const reference = boxes(info.read('dinf'), ['dref']).read('dref');
  verify(reference.byteLength === 20 && reference.getUint32(4) === 1);
  const url = boxes(reference, ['url '], 8).read('url ');
  verify(url.byteLength === 4 && url.getUint32(0) === 1);
  const tables = boxes(info.read('stbl'), ['stsd', 'stts', 'ctts', 'stsz', 'stsc', 'stco', 'stss']);
  const count = video ? videoFrames : audioPackets;
  checkDescription(tables.read('stsd'), video);
  checkLayout(tables, count, payload);
  const end = checkClock(tables, count, scale, video);
  verify(Math.abs(end - clock.getUint32(16)) <= 1);
  return video;
}

function checkMovie(data: ArrayBuffer) {
  const root = boxes(new DataView(data), ['ftyp', 'uuid', 'mdat', 'moov', 'free']);
  const type = root.read('ftyp');
  verify(type.byteLength >= 8 && type.byteLength % 4 === 0 && type.getUint32(0) === 0x6d703432); // mp42
  const movie = boxes(root.read('moov'), ['mvhd', 'trak', 'udta']);
  const header = movie.read('mvhd');
  const scale = header.getUint32(12);
  verify(header.byteLength === 100 && header.getUint8(0) === 0 && scale >= 1000);
  verify(header.getUint32(20) === 0x10000);
  checkMatrix(header, 36);
  verify(Math.abs(header.getUint32(16) - (audioFrames / rate) * scale) <= 1);
  if (movie.has('udta')) {
    const metadata = movie.read('udta');
    verify(metadata.byteLength <= 4096);
    const user = boxes(metadata, ['meta', 'Xtra']);
    if (user.has('meta')) {
      verify(user.read('meta').getUint32(0) === 0);
      const meta = boxes(user.read('meta'), ['hdlr', 'ilst'], 4);
      verify(meta.read('hdlr').getUint32(8) === 0x6d646972 && meta.read('ilst').byteLength === 0);
    }
    if (user.has('Xtra')) verify(user.read('Xtra').byteLength === 0);
  }
  const tracks = movie.tracks.map((track) => checkTrack(track, scale, root.read('mdat')));
  verify(tracks.length === 2 && tracks[0] !== tracks[1]);
}

async function decodeVideo(input: Input, signal: AbortSignal) {
  const track = await input.getPrimaryVideoTrack();
  verify(
    track &&
      (await track.getCodec()) === 'avc' &&
      (await track.getRotation()) === 0 &&
      !(await track.getFlip()) &&
      !(await track.hasHighDynamicRange()) &&
      (await track.getDisplayWidth()) === width &&
      (await track.getDisplayHeight()) === height
  );
  const scale = await track.getTimeResolution();
  let decoded = 0;
  for await (const sample of new VideoSampleSink(track).samples()) {
    try {
      signal.throwIfAborted();
      verify(
        decoded < videoFrames &&
          sample.displayWidth === width &&
          sample.displayHeight === height &&
          Math.abs(sample.timestamp * scale - (decoded / fps) * scale) <= 1
      );
      ++decoded;
    } finally {
      sample.close();
    }
  }
  verify(decoded === videoFrames);
}

async function decodeAudio(input: Input, signal: AbortSignal) {
  const track = await input.getPrimaryAudioTrack();
  verify(
    track &&
      (await track.getCodec()) === 'aac' &&
      (await track.getCodecParameterString()) === 'mp4a.40.2' &&
      (await track.getSampleRate()) === rate &&
      (await track.getNumberOfChannels()) === 2
  );
  let frames = 0;
  for await (const sample of new AudioSampleSink(track).samples()) {
    try {
      signal.throwIfAborted();
      verify(
        sample.numberOfChannels === 2 &&
          sample.sampleRate === rate &&
          sample.numberOfFrames > 0 &&
          Math.abs(sample.timestamp * rate - frames) <= 1
      );
      frames += sample.numberOfFrames;
      verify(frames <= audioFrames);
    } finally {
      sample.close();
    }
  }
  verify(frames === audioFrames);
}

/** Check the staged MP4 itself before confirming it for publication in the local Library. */
export async function verifyDesktopDelivery(
  file: Blob,
  receipt: RenderReceipt,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  verify(
    receipt.container === 'mp4' &&
      receipt.video === 'avc' &&
      receipt.audio === 'aac' &&
      receipt.videoReencoded &&
      receipt.audioReencoded &&
      receipt.width === width &&
      receipt.height === height &&
      receipt.durationUs === seconds * 1_000_000 &&
      file.size === receipt.bytes &&
      file.size > 0 &&
      file.size <= 16 * 1024 * 1024
  );
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  signal.throwIfAborted();
  verify(bytesToHex(digest) === receipt.sha256);
  checkMovie(data);
  const input = new Input({ source: new BufferSource(new Uint8Array(data)), formats: [MP4] });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    verify((await input.getTracks()).length === 2);
    signal.throwIfAborted();
    await decodeVideo(input, signal);
    signal.throwIfAborted();
    await decodeAudio(input, signal);
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}
