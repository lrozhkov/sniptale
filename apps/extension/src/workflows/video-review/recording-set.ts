import { BlobSource, EncodedPacketSink, Input, MP4, type InputTrack } from 'mediabunny';
import { NATIVE_RECORDING_SETS_V1 } from '@sniptale/runtime-contracts/native-app/platform-types';
import type { RecordingSetMember } from '../../contracts/native-app/recording-set-manifest';
import { isIndependentReviewPacket } from '../../features/video/review/random-access';

function check(value: unknown): asserts value {
  if (!value) throw new Error('Unsupported recording set source.');
}

function type(data: DataView, at: number) {
  return String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + at + 4, 4));
}

function fields(data: DataView, allowed: string[], at = 0) {
  const values = new Map<string, DataView>();
  const tracks: DataView[] = [];
  while (at < data.byteLength) {
    const length = data.getUint32(at);
    const name = type(data, at);
    check(
      length >= 8 && length <= data.byteLength - at && allowed.includes(name) && !values.has(name)
    );
    const content = new DataView(data.buffer, data.byteOffset + at + 8, length - 8);
    if (name === 'trak') {
      check(tracks.length < 2);
      tracks.push(content);
    } else values.set(name, content);
    at += length;
  }
  return {
    tracks,
    has: (name: string) => values.has(name),
    read(name: string) {
      const field = values.get(name);
      check(field);
      return field;
    },
  };
}

function rows(data: DataView, stride: number, limit: number) {
  const count = data.getUint32(4);
  check(count > 0 && count <= limit && data.byteLength === 8 + count * stride);
  return count;
}

type Tables = ReturnType<typeof fields>;
interface Payload {
  start: number;
  end: number;
}

/** Bound sample expansion before the demuxer reads any compact timing runs. */
function checkTables(tables: Tables, payload: Payload, max: number) {
  const sizes = tables.read('stsz');
  const fixed = sizes.getUint32(4);
  const count = sizes.getUint32(8);
  check(count > 0 && count <= max && sizes.byteLength === 12 + (fixed ? 0 : count * 4));
  let ticks = 0;
  for (const name of ['stts', 'ctts']) {
    if (name === 'ctts' && !tables.has(name)) continue;
    const table = tables.read(name);
    check(table.getUint8(0) <= (name === 'ctts' ? 1 : 0));
    const entries = rows(table, 8, count);
    let total = 0;
    for (let i = 0; i < entries; i++) {
      const n = table.getUint32(8 + 8 * i);
      check(n > 0 && (name === 'ctts' || table.getUint32(12 + 8 * i) > 0));
      total += n;
      if (name === 'stts') ticks += n * table.getUint32(12 + 8 * i);
    }
    check(total === count);
  }
  check(tables.has('stco') !== tables.has('co64'));
  const wide = tables.has('co64');
  const offsets = tables.read(wide ? 'co64' : 'stco');
  const chunks = rows(offsets, wide ? 8 : 4, count);
  const grouping = tables.read('stsc');
  const groups = rows(grouping, 12, chunks);
  check(grouping.getUint32(8) === 1);
  let sample = 0;
  let end = payload.start;
  for (let i = 0; i < groups; i++) {
    const at = 8 + 12 * i;
    const start = grouping.getUint32(at);
    const next = i + 1 < groups ? grouping.getUint32(at + 12) : chunks + 1;
    const size = grouping.getUint32(at + 4);
    check(start < next && next <= chunks + 1 && grouping.getUint32(at + 8) === 1);
    check(size > 0 && (next - start) * size <= count - sample);
    for (let j = start; j < next; j++) {
      const offset = wide ? Number(offsets.getBigUint64(8 * j)) : offsets.getUint32(4 + 4 * j);
      check(offset >= end);
      end = offset;
      for (let k = 0; k < size; k++) {
        const bytes = fixed || sizes.getUint32(12 + 4 * sample);
        check(bytes > 0 && bytes <= 64 * 1024 * 1024);
        end += bytes;
        sample++;
      }
      check(end <= payload.end);
    }
  }
  check(sample === count);
  if (tables.has('stss')) {
    const keys = tables.read('stss');
    rows(keys, 4, count);
    check(keys.getUint32(8) === 1);
  }
  check(Number.isSafeInteger(ticks));
  return { count, ticks };
}

/**
 * With early AAC, Media Foundation can include the video lead in mdhd. Prove the
 * entire presentation grid in ticks before demuxing can turn gaps into longer frames.
 */
function checkVideoLead(tables: Tables, count: number, headerLead: number) {
  const decode = tables.read('stts');
  const offsets = tables.read('ctts');
  check(decode.getUint32(0) === 0 && offsets.getUint32(0) === 0);
  const step = decode.getUint32(12);
  for (let at = 20; at < decode.byteLength; at += 8) check(decode.getUint32(at) === step);
  let base = offsets.getUint32(12);
  for (let at = 20; at < offsets.byteLength; at += 8) base = Math.min(base, offsets.getUint32(at));
  check(base > 0 && (headerLead === base || headerLead === base - 1));

  // checkTables bounded both tables to exactly count samples. Each slot must occur once.
  const occupied = new Uint8Array(count);
  let index = 0;
  for (let at = 8; at < offsets.byteLength; at += 8) {
    const n = offsets.getUint32(at);
    // Mediabunny reads even version 0 offsets as signed 32-bit values.
    const offset = offsets.getUint32(at + 4);
    check(offset <= 0x7fff_ffff && (offset - base) % step === 0);
    const slot = index + (offset - base) / step - 1;
    check(slot >= 0 && slot + n <= count);
    for (let j = slot; j < slot + n; j++) {
      check(!occupied[j]);
      occupied[j] = 1;
    }
    index += n;
  }
}

type Clock = Pick<RecordingSetMember, 'fileDurationUs' | 'fpsNum' | 'fpsDen' | 'audio'>;

function checkTrack(track: DataView, member: Clock, payload: Payload, scale: number) {
  const box = fields(track, ['tkhd', 'edts', 'mdia', 'free']);
  const header = box.read('tkhd');
  check(header.getUint8(0) <= 1 && (header.getUint8(3) & 1) === 1);
  const end = header.getUint8(0) ? Number(header.getBigUint64(28)) : header.getUint32(20);
  const edited = box.has('edts');
  check(Number.isSafeInteger(end) && end > 0);
  if (edited) {
    const edits = fields(box.read('edts'), ['elst']).read('elst');
    check(edits.getUint8(0) <= 1);
    const wide = edits.getUint8(0) === 1;
    const stride = wide ? 20 : 12;
    const n = rows(edits, stride, 2);
    let ticks = 0;
    for (let i = 0; i < n; i++) {
      const at = 8 + stride * i;
      const duration = wide ? Number(edits.getBigUint64(at)) : edits.getUint32(at);
      const from = wide ? Number(edits.getBigInt64(at + 8)) : edits.getInt32(at + 4);
      check(duration > 0 && edits.getUint32(at + stride - 4) === 65536);
      check(i === n - 1 ? from >= 0 : from === -1);
      ticks += duration;
    }
    check(ticks === end);
  }
  const media = fields(box.read('mdia'), ['mdhd', 'hdlr', 'minf']);
  const handler = media.read('hdlr').getUint32(8);
  const video = handler === 0x76696465;
  check(video || handler === 0x736f756e);
  const info = fields(media.read('minf'), ['vmhd', 'smhd', 'dinf', 'stbl']);
  const reference = fields(info.read('dinf'), ['dref']).read('dref');
  check(
    reference.byteLength === 20 &&
      reference.getUint32(4) === 1 &&
      fields(reference, ['url '], 8).read('url ').getUint32(0) === 1
  );
  const tables = fields(info.read('stbl'), [
    'stsd',
    'stts',
    'ctts',
    'stsc',
    'stsz',
    'stco',
    'co64',
    'stss',
    'sgpd',
    'sbgp',
  ]);
  const description = tables.read('stsd');
  check(description.getUint32(4) === 1);
  const codec = video ? 'avc1' : 'mp4a';
  const entry = fields(description, [codec], 8).read(codec);
  check(entry.getUint16(6) === 1 && (video || entry.getUint16(8) === 0));
  const config = video
    ? fields(entry, ['avcC', 'pasp', 'btrt', 'colr'], 78).read('avcC')
    : fields(entry, ['esds', 'btrt'], 28).read('esds');
  check(config.byteLength > 4 && config.byteLength <= 65536);
  const seconds = member.fileDurationUs / 1e6;
  const max = video
    ? Math.ceil((seconds * member.fpsNum) / member.fpsDen) + 1
    : Math.ceil((seconds * 96_000) / 960) + 2;
  const { count, ticks } = checkTables(tables, payload, max);
  const mdhd = media.read('mdhd');
  check(mdhd.getUint8(0) <= 1);
  const wide = mdhd.getUint8(0) === 1;
  const rate = mdhd.getUint32(wide ? 20 : 12);
  const duration = wide ? Number(mdhd.getBigUint64(24)) : mdhd.getUint32(16);
  check(rate > 0 && Number.isSafeInteger(duration) && duration > 0);
  const shifted = !edited && Math.abs(ticks - duration) > 1;
  if (shifted) {
    check(video && member.audio === 'aac');
    checkVideoLead(tables, count, duration - ticks);
  }
  if (!edited) {
    const delta = BigInt(end) * BigInt(rate) - BigInt(duration) * BigInt(scale);
    check(delta >= -BigInt(rate) && delta <= BigInt(rate));
  }
  const editEnd = edited ? toUs(end, scale) : null;
  return { video, count, end, rate, editEnd, shifted };
}

/** Read the movie box only. Skip the potentially multi-gigabyte media payload. */
async function preflight(file: Blob, member: Clock, signal: AbortSignal) {
  let payload: Payload | undefined;
  let movie: Tables | undefined;
  let count = 0;
  for (let offset = 0; offset < file.size;) {
    signal.throwIfAborted();
    const root = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
    const name = type(root, 0);
    const wide = root.getUint32(0) === 1;
    const length = wide ? Number(root.getBigUint64(8)) : root.getUint32(0);
    const start = offset + (wide ? 16 : 8);
    const end = offset + length;
    check(++count <= 32 && end >= start && end <= file.size);
    if (name === 'mdat') {
      check(!payload);
      payload = { start, end };
    } else if (name === 'moov') {
      check(!movie && length <= 128 * 1024 * 1024);
      movie = fields(new DataView(await file.slice(start, end).arrayBuffer()), [
        'mvhd',
        'trak',
        'udta',
        'free',
      ]);
    } else check(['ftyp', 'wide', 'skip', 'uuid', 'free'].includes(name));
    offset = end;
  }
  check(movie && payload && movie.tracks.length === (member.audio === 'aac' ? 2 : 1));
  if (movie.has('udta')) check(movie.read('udta').byteLength <= 4096);
  const header = movie.read('mvhd');
  check(header.getUint8(0) <= 1);
  const wide = header.getUint8(0) === 1;
  const scale = header.getUint32(wide ? 20 : 12);
  const duration = wide ? Number(header.getBigUint64(24)) : header.getUint32(16);
  check(scale > 0 && Number.isSafeInteger(duration));
  const tracks = movie.tracks.map((track) => checkTrack(track, member, payload, scale));
  const video = tracks.find((t) => t.video);
  const audio = tracks.find((t) => !t.video);
  check(video && !!audio === (member.audio === 'aac'));
  check(!video.shifted || audio?.editEnd === null);
  check(duration === Math.max(...tracks.map((t) => t.end)));
  return { video, audio };
}

function toUs(ticks: number, scale: number) {
  check(Number.isSafeInteger(ticks));
  if (Number.isSafeInteger(ticks * 1e6)) return Math.floor((ticks * 1e6) / scale);
  const value = BigInt(ticks) * 1_000_000n;
  const whole = value / BigInt(scale);
  return Number(value < 0 && value % BigInt(scale) !== 0n ? whole - 1n : whole);
}

/** AVC packets arrive in decode order. Compare absolute PTS after edits on the file clock. */
async function coverage(
  track: InputTrack,
  { count, rate, editEnd }: ReturnType<typeof checkTrack>,
  runs: RecordingSetMember['runs'],
  signal: AbortSignal
) {
  check(runs.length && (editEnd === null || runs.at(-1)![3] <= editEnd));
  const scale = await track.getTimeResolution();
  check(scale === rate);
  const boundaries = new Float64Array(2 * count);
  let n = 0;
  for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, {
    metadataOnly: true,
  })) {
    signal.throwIfAborted();
    check(n < boundaries.length && packet.duration > 0 && packet.byteLength > 0);
    const start = toUs(Math.round(packet.timestamp * scale), scale);
    const end = toUs(Math.round((packet.timestamp + packet.duration) * scale), scale);
    check(start < end && Number.isSafeInteger(start * 2) && Number.isSafeInteger(end * 2 + 1));
    boundaries[n++] = start * 2;
    boundaries[n++] = end * 2 + 1;
  }
  check(n === boundaries.length);
  boundaries.sort();
  let active = 0;
  let index = 0;
  let from = 0;
  for (const point of boundaries) {
    if (point % 2 === 0) {
      if (active++ === 0) from = point / 2;
    } else if (--active === 0) {
      const end = (point - 1) / 2;
      while (index < runs.length && runs[index]![2] < end) {
        const run = runs[index++]!;
        check(run[2] >= from && run[3] <= end);
      }
    }
  }
  check(index === runs.length);
  const lastEnd = (boundaries.at(-1)! - 1) / 2;
  return editEnd === null ? lastEnd : Math.min(editEnd, lastEnd);
}

/** Re-read the packet clock of an admitted set without retaining its manifest or re-sorting spans. */
export async function recordingSetDuration(
  input: Input,
  file: File,
  signal: AbortSignal,
  duration: number,
  hasAudio: boolean
) {
  const fileDurationUs = Math.round(duration * 1e6);
  check(fileDurationUs > 0 && fileDurationUs <= NATIVE_RECORDING_SETS_V1.maxSessionUs);
  const tracks = await preflight(
    file,
    {
      fileDurationUs,
      fpsNum: 60,
      fpsDen: 1,
      audio: hasAudio ? 'aac' : 'none',
    },
    signal
  );
  async function end(track: InputTrack | null, table: ReturnType<typeof checkTrack>) {
    check(track && (await track.getTimeResolution()) === table.rate);
    let latest = 0;
    let count = 0;
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, {
      metadataOnly: true,
    })) {
      signal.throwIfAborted();
      check(++count <= table.count && packet.duration > 0 && packet.byteLength > 0);
      latest = Math.max(latest, Math.round((packet.timestamp + packet.duration) * table.rate));
    }
    check(count === table.count);
    return Math.min(toUs(latest, table.rate), table.editEnd ?? Infinity);
  }
  const video = await end(await input.getPrimaryVideoTrack(), tracks.video);
  const audio = tracks.audio ? await end(await input.getPrimaryAudioTrack(), tracks.audio) : 0;
  return Math.max(video, audio) / 1e6;
}

/** Worker-safe admission. Decode capability is checked by the existing editor on opening. */
export async function inspectRecordingSetSource(
  file: Blob,
  member: RecordingSetMember,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  check(file.size === member.totalBytes);
  const tracks = await preflight(file, member, signal);
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    check(
      video && video.codec === 'avc' && (await input.getTracks()).length === (tracks.audio ? 2 : 1)
    );
    check(
      (await video.getDisplayWidth()) === member.width &&
        (await video.getDisplayHeight()) === member.height &&
        (await video.getRotation()) === 0 &&
        !(await video.getFlip())
    );
    const config = await video.getDecoderConfig();
    const first = await new EncodedPacketSink(video).getFirstPacket();
    check(
      config &&
        first &&
        first.timestamp >= 0 &&
        isIndependentReviewPacket(
          'avc',
          first.data,
          config.description,
          await video.determinePacketType(first)
        )
    );
    let end = await coverage(video, tracks.video, member.runs, signal);
    if (tracks.audio) {
      check(
        audio?.codec === 'aac' &&
          (await audio.getDecoderConfig())?.codec === 'mp4a.40.2' &&
          (await audio.getSampleRate()) <= 96_000
      );
      end = Math.max(end, await coverage(audio, tracks.audio, member.audioRuns, signal));
    } else check(!audio);
    // Use the editor's presentation clock. HTML duration can precede the final frame's PTS.
    check(end === member.fileDurationUs);
    const mimeType = await input.getMimeType();
    check(mimeType.startsWith('video/mp4;'));
    return mimeType;
  } finally {
    input.dispose();
  }
}
