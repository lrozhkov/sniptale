import { BlobSource, EncodedPacketSink, Input, MP4, type InputTrack } from 'mediabunny';

import {
  sizeMp4PlanSchema,
  sizeVideoFrames,
  type SizeMp4Plan,
} from '@sniptale/runtime-contracts/video/render-jobs';

const desktop = { width: 160, height: 90, fps: 10, frames: 120, seconds: 12, ordered: false };
type Source = typeof desktop;
const sampleRate = 48000;

function requireSource(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsupported Desktop source');
}

// The first MF profile admits only ordinary, non-fragmented, version-0 movie headers.
// Mediabunny applies media_time to PTS but does not enforce the displayed interval of an edit.
function children(data: DataView, allowed: readonly string[]) {
  const boxes = new Map<string, DataView[]>();
  let count = 0;
  for (let offset = 0; offset < data.byteLength;) {
    requireSource(++count <= 32 && data.byteLength - offset >= 8);
    const size = data.getUint32(offset);
    requireSource(size >= 8 && size <= data.byteLength - offset);
    const name = String.fromCharCode(
      ...new Uint8Array(data.buffer, data.byteOffset + offset + 4, 4)
    );
    requireSource(allowed.includes(name));
    const entries = boxes.get(name) ?? [];
    entries.push(new DataView(data.buffer, data.byteOffset + offset + 8, size - 8));
    boxes.set(name, entries);
    offset += size;
  }
  return boxes;
}

function one(boxes: ReturnType<typeof children>, name: string) {
  const entries = boxes.get(name);
  requireSource(entries?.length === 1 && entries[0]);
  return entries[0];
}

// Validate the compact run counts before the demuxer expands any table into individual samples.
function rows(data: DataView, stride: number, limit: number) {
  requireSource(data.byteLength >= 8 && data.getUint32(0) === 0);
  const count = data.getUint32(4);
  requireSource(count > 0 && count <= limit && data.byteLength === 8 + stride * count);
  return count;
}

function timingRuns(data: DataView, samples: number, decode: boolean) {
  const count = rows(data, 8, samples);
  let total = 0;
  let duration = 0;
  for (let i = 0; i < count; i++) {
    const run = data.getUint32(8 + 8 * i);
    const value = data.getUint32(12 + 8 * i);
    requireSource(run > 0 && run <= samples - total && (!decode || value > 0));
    total += run;
    duration += run * value;
  }
  requireSource(total === samples);
  return duration;
}

type Fields = ReturnType<typeof children>;

function sampleSizes(tables: Fields, limit: number) {
  const sizes = one(tables, 'stsz');
  requireSource(sizes.byteLength >= 12 && sizes.getUint32(0) === 0);
  const fixed = sizes.getUint32(4);
  const count = sizes.getUint32(8);
  requireSource(count > 0 && count <= limit && sizes.byteLength === 12 + (fixed ? 0 : 4 * count));
  return Array.from({ length: count }, (_, i) => fixed || sizes.getUint32(12 + 4 * i));
}

function checkChunks(tables: Fields, sizes: number[], payload: DataView) {
  const offsets = one(tables, 'stco');
  const chunks = rows(offsets, 4, sizes.length);
  const runs = one(tables, 'stsc');
  const count = rows(runs, 12, chunks);
  let sample = 0;
  requireSource(runs.getUint32(8) === 1);
  for (let i = 0; i < count; i++) {
    const start = runs.getUint32(8 + 12 * i);
    const end = i + 1 === count ? chunks + 1 : runs.getUint32(20 + 12 * i);
    const perChunk = runs.getUint32(12 + 12 * i);
    requireSource(
      start < end &&
        end <= chunks + 1 &&
        perChunk > 0 &&
        perChunk <= sizes.length &&
        runs.getUint32(16 + 12 * i) === 1 &&
        (end - start) * perChunk <= sizes.length - sample
    );
    for (let chunk = start; chunk < end; chunk++) {
      let offset = offsets.getUint32(8 + 4 * (chunk - 1));
      requireSource(offset >= payload.byteOffset);
      for (let j = 0; j < perChunk; j++) {
        const size = sizes[sample++];
        requireSource(size && size <= payload.byteOffset + payload.byteLength - offset);
        offset += size;
      }
    }
  }
  requireSource(sample === sizes.length);
}

const audioLimit = (seconds: number) => Math.ceil((seconds * sampleRate) / 960) + 1;

function tail(data: DataView, offset: number) {
  requireSource(offset <= data.byteLength);
  return new DataView(data.buffer, data.byteOffset + offset, data.byteLength - offset);
}

// The demuxer visits sample extensions with its ordinary box reader. Only codec leaves belong here.
function checkDescription(description: DataView, video: boolean, source: Source) {
  requireSource(
    description.byteLength >= (video ? 94 : 44) &&
      description.getUint32(0) === 0 &&
      description.getUint32(4) === 1 &&
      description.getUint32(8) === description.byteLength - 8 &&
      description.getUint32(12) === (video ? 0x61766331 : 0x6d703461) &&
      description.getUint16(22) === 1
  );
  if (video) {
    requireSource(
      description.getUint16(40) === source.width && description.getUint16(42) === source.height
    );
  } else {
    // QuickTime versions 1 and 2 have extra fields and different child offsets.
    requireSource(description.getUint16(24) === 0);
  }
  const leaves = children(
    tail(description, video ? 94 : 44),
    video ? ['avcC', 'pasp', 'btrt', 'colr'] : ['esds', 'btrt']
  );
  const config = one(leaves, video ? 'avcC' : 'esds');
  requireSource(config.byteLength > 4 && config.byteLength <= 65536);
  if (leaves.has('btrt')) requireSource(one(leaves, 'btrt').byteLength === 12);
  if (leaves.has('pasp')) {
    const ratio = one(leaves, 'pasp');
    requireSource(
      ratio.byteLength === 8 && ratio.getUint32(0) > 0 && ratio.getUint32(0) === ratio.getUint32(4)
    );
  }
  if (leaves.has('colr')) requireSource(one(leaves, 'colr').byteLength <= 16);
}

// Allow only an optional encoder label. No nested metadata can introduce another track or table.
function checkMetadata(movie: Fields) {
  if (!movie.has('udta')) return;
  const meta = one(children(one(movie, 'udta'), ['meta']), 'meta');
  requireSource(meta.byteLength <= 4096 && meta.getUint32(0) === 0);
  const fields = children(tail(meta, 4), ['hdlr', 'ilst']);
  const handler = one(fields, 'hdlr');
  requireSource(handler.getUint32(8) === 0x6d646972);
  const encoder = one(children(one(fields, 'ilst'), ['©too']), '©too');
  one(children(encoder, ['data']), 'data');
}

function checkTables(media: DataView, payload: DataView, source: Source) {
  const { seconds, frames } = source;
  const fields = children(media, ['mdhd', 'hdlr', 'minf']);
  const header = one(fields, 'mdhd');
  requireSource(header.byteLength === 24 && header.getUint8(0) === 0);
  const scale = header.getUint32(12);
  const duration = header.getUint32(16);
  const handler = one(fields, 'hdlr').getUint32(8);
  const video = handler === 0x76696465; // vide
  requireSource(video || handler === 0x736f756e); // soun
  requireSource(
    scale > 0 &&
      Math.abs(duration - seconds * scale) <= (video ? 1 : 1 + (1024 * scale) / sampleRate)
  );
  const info = children(one(fields, 'minf'), ['vmhd', 'smhd', 'dinf', 'stbl']);
  const reference = one(children(one(info, 'dinf'), ['dref']), 'dref');
  requireSource(
    reference.byteLength === 20 &&
      reference.getUint32(4) === 1 &&
      reference.getUint32(8) === 12 &&
      reference.getUint32(12) === 0x75726c20 &&
      reference.getUint32(16) === 1
  ); // One self-contained url entry.
  const tables = children(one(info, 'stbl'), [
    'stsd',
    'stts',
    'ctts',
    'stsc',
    'stsz',
    'stco',
    'stss',
    'sgpd',
    'sbgp',
  ]);
  checkDescription(one(tables, 'stsd'), video, source);
  if (source.ordered) requireSource(!tables.has('ctts'));
  const sizes = sampleSizes(tables, video ? frames : audioLimit(seconds));
  requireSource(!video || sizes.length === frames);
  requireSource(Math.abs(timingRuns(one(tables, 'stts'), sizes.length, true) - duration) <= 1);
  if (tables.has('ctts')) timingRuns(one(tables, 'ctts'), sizes.length, false);
  if (tables.has('stss')) rows(one(tables, 'stss'), 4, sizes.length);
  checkChunks(tables, sizes, payload);
}

function checkTrackInterval(track: DataView, duration: number, payload: DataView, source: Source) {
  const fields = children(track, ['tkhd', 'edts', 'mdia', 'free']);
  checkTables(one(fields, 'mdia'), payload, source);
  const header = one(fields, 'tkhd');
  // Enabled and included in the movie. Durations use the movie timebase.
  requireSource(
    header.byteLength === 84 &&
      header.getUint8(0) === 0 &&
      (header.getUint32(0) & 3) === 3 &&
      header.getUint32(20) === duration
  );
  if (!fields.has('edts')) return;
  const edit = one(children(one(fields, 'edts'), ['elst']), 'elst');
  // Exactly one non-empty interval, playing at rate 1.0, with no dwell or reversal.
  requireSource(
    edit.byteLength === 20 &&
      edit.getUint32(0) === 0 &&
      edit.getUint32(4) === 1 &&
      edit.getUint32(8) === duration &&
      edit.getInt32(12) >= 0 &&
      edit.getUint32(16) === 0x10000
  );
}

function checkMovieInterval(bytes: ArrayBuffer, source: Source) {
  const root = children(new DataView(bytes), ['ftyp', 'moov', 'free', 'wide', 'skip', 'mdat']);
  one(root, 'ftyp');
  const payload = one(root, 'mdat');
  const movie = children(one(root, 'moov'), ['mvhd', 'trak', 'udta', 'free']);
  checkMetadata(movie);
  const header = one(movie, 'mvhd');
  requireSource(
    header.byteLength === 100 && header.getUint8(0) === 0 && header.getUint32(20) === 0x10000
  );
  const duration = header.getUint32(16);
  requireSource(duration > 0 && duration === Math.round(header.getUint32(12) * source.seconds));
  const tracks = movie.get('trak');
  requireSource(tracks?.length === 2);
  for (const track of tracks) checkTrackInterval(track, duration, payload, source);
}

async function packets(track: InputTrack, limit: number, signal: AbortSignal) {
  const list = [];
  for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, {
    metadataOnly: true,
  })) {
    signal.throwIfAborted();
    requireSource(list.length < limit && packet.byteLength > 0 && packet.duration > 0);
    list.push(packet);
  }
  return list;
}

async function checkDeclaredEnd(track: InputTrack, cap: number, seconds: number) {
  const end = await track.getDurationFromMetadata();
  requireSource(
    end !== null && Math.abs(end - seconds) <= Math.min(cap, 1 / (await track.getTimeResolution()))
  );
}

async function checkVideoTimes(track: InputTrack, signal: AbortSignal, source: Source) {
  const { frames: count, fps: frameRate, seconds } = source;
  const samples = await packets(track, count, signal);
  requireSource(samples.length === count);
  await checkDeclaredEnd(track, 0.001, seconds);
  // AVC with B frames arrives in decode order. Check every presentation boundary, not estimated FPS.
  if (!source.ordered) samples.sort((a, b) => a.timestamp - b.timestamp);
  const tick = Math.min(1 / (await track.getTimeResolution()), 0.001);
  for (const [i, sample] of samples.entries()) {
    requireSource(
      Math.abs(sample.timestamp - i / frameRate) <= tick &&
        Math.abs(sample.timestamp + sample.duration - (i + 1) / frameRate) <= tick
    );
  }
}

async function checkAudioTimes(track: InputTrack, signal: AbortSignal, seconds: number) {
  await checkDeclaredEnd(track, 1 / sampleRate, seconds);
  // AAC allows one frame of encoder priming. Bound the packet count even for 960-sample frames.
  const samples = await packets(track, audioLimit(seconds), signal);
  let next = samples[0]?.timestamp;
  const tick = Math.min(1 / (await track.getTimeResolution()), 1 / sampleRate);
  requireSource(next !== undefined && next >= -1024 / sampleRate - tick && next <= tick);
  for (const sample of samples) {
    requireSource(
      Math.abs(sample.timestamp - next) <= tick && sample.duration <= 1024 / sampleRate + tick
    );
    next = sample.timestamp + sample.duration;
  }
  requireSource(Math.abs(next - seconds) <= tick);
}

/** Shared admission for the tested avc-mf profile. Never infer track coverage from the movie end. */
export function inspectDesktopSource(file: Blob, signal: AbortSignal) {
  return inspectSource(file, signal, desktop);
}

/** Size-target MP4 keeps the source frame grid and disallows reordered video. */
export function inspectSizeSource(file: Blob, signal: AbortSignal, plan: SizeMp4Plan) {
  const { width, height, fps, durationUs } = sizeMp4PlanSchema.parse(plan);
  const frames = sizeVideoFrames(durationUs);
  return inspectSource(file, signal, {
    width,
    height,
    fps: fps.numerator,
    frames,
    seconds: frames / fps.numerator,
    ordered: true,
  });
}

async function inspectSource(file: Blob, signal: AbortSignal, source: Source) {
  const { width, height } = source;
  signal.throwIfAborted();
  requireSource(file.size > 0 && file.size <= 16 * 1024 * 1024);
  checkMovieInterval(await file.arrayBuffer(), source);
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    requireSource(video && audio && (await input.getTracks()).length === 2);
    requireSource(
      video.codec === 'avc' &&
        (await video.getRotation()) === 0 &&
        (await video.getDisplayWidth()) === width &&
        (await video.getDisplayHeight()) === height &&
        (await video.getCodedWidth()) === width &&
        (await video.getCodedHeight()) === height &&
        (!source.ordered || !(await video.getFlip())) &&
        !(await video.hasHighDynamicRange()) &&
        (await video.canDecode())
    );
    requireSource(
      audio.codec === 'aac' &&
        (await audio.getSampleRate()) === sampleRate &&
        (await audio.getNumberOfChannels()) === 1
    );
    await checkVideoTimes(video, signal, source);
    await checkAudioTimes(audio, signal, source.seconds);
  } finally {
    input.dispose();
  }
}
